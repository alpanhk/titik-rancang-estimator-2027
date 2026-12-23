"use client";
// Store mini (tanpa dependensi) + persistensi localStorage + pemulihan posisi scroll.
// Dipakai oleh Layout State, Project State, dan Document State secara terpisah.
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

/**
 * Status penulisan ke localStorage. "ok" hanya setelah isi yang ditulis dibaca
 * kembali dan cocok persis; "failed" berarti penulisan terakhir gagal
 * (mis. kuota penuh, atau konflik revisi dengan tab lain) sehingga data TIDAK
 * boleh diklaim tersimpan. Konflik revisi terperinci ada di `conflict`.
 */
export type PersistStatus = "none" | "idle" | "pending" | "ok" | "failed";

/**
 * Konflik revisi: tab ini mencoba menulis di atas revisi yang bukan dasarnya.
 * Muatan lokal TIDAK dibuang; salinannya disimpan di `draftKey` (bila dapat ditulis).
 */
export interface PersistConflict {
  key: string;
  /** Isi penyimpanan yang menjadi dasar state tab ini saat konflik terdeteksi. */
  base: string | null;
  /** Muatan lokal yang tidak jadi ditimpa (perubahan pengguna di tab ini). */
  local: string;
  /** Isi penyimpanan saat konflik terdeteksi (versi yang lebih baru dari tab lain). */
  remote: string | null;
  /** Lokasi salinan darurat muatan lokal; null bila salinan gagal ditulis. */
  draftKey: string | null;
  at: number;
  /** Dari mana konflik diketahui. */
  cause: "precheck" | "verify" | "storage-event" | "unload" | "draft-recovery";
}

export interface PersistState {
  status: PersistStatus;
  error: string | null;
  /** Waktu penulisan berhasil terakhir pada sesi ini; null bila dimuat dari simpanan lama. */
  at: number | null;
  conflict?: PersistConflict | null;
}

/** Kunci silang-tab opsional (mis. Web Locks) agar banding-lalu-tulis berjalan atomik antar tab. */
export interface PersistLock {
  run<R>(fn: () => R | Promise<R>): Promise<R>;
  /**
   * Klaim kunci tanpa menunggu; dipakai jalur tulis sinkron (autosave/unload) agar
   * tidak menimpa penulis lain. Bila kunci sedang dipegang, kembalikan ok:false
   * dan penulisan ditunda, bukan dilakukan tanpa perlindungan.
   */
  tryRun?<R>(fn: () => R): { ok: true; value: R } | { ok: false };
}

export interface StoreOptions {
  /** Kunci lintas-tab; default Web Locks bila tersedia. */
  lock?: PersistLock | null;
  /** Identitas jendela untuk nama draf darurat; default unik per instance. */
  writerId?: string;
  /** Dengarkan event `storage` untuk sinkronisasi antarjendela (default true di browser). */
  crossTab?: boolean;
}

/** Ringkasan konflik untuk ditinjau pengguna; dibuat dari basis/lokal/remote. */
export interface PersistReview {
  key: string;
  base: string | null;
  local: string;
  remote: string | null;
  /** Jalur bidang yang berubah di tab ini. */
  localChanged: string[];
  /** Jalur bidang yang berubah di tab lain. */
  remoteChanged: string[];
  /** Jalur yang diubah kedua pihak dengan nilai berbeda — tidak aman digabung otomatis. */
  conflicting: string[];
  canReconcile: boolean;
  summary: string;
}

export interface PersistActionResult {
  ok: boolean;
  message: string;
}
/**
 * Potret keadaan persist internal + draf darurat milik store ini. Dipakai transaksi
 * pemanggil (mis. impor proyek) yang wajib rollback penuh saat gagal: status persist,
 * basis revisi, penanda tulisan tertunda, dan isi draf darurat dikembalikan seperti
 * sebelum transaksi, tanpa menyentuh draf jendela lain.
 */
export interface PersistTransactionSnapshot {
  persist: PersistState;
  persistedRaw: string | null;
  pendingWrite: boolean;
  wroteByUs: boolean;
  /** Semua draf darurat saat potret diambil (kunci → isi mentah). */
  drafts: Record<string, string>;
}
export interface PersistCopyResult extends PersistActionResult {
  key?: string;
}
/** Draf darurat yang ditemukan di penyimpanan (sisa konflik yang belum diputuskan). */
export interface PersistDraft {
  key: string;
  base: string | null;
  local: string;
  at: number;
  writerId: string;
}

export interface Store<T> {
  get(): T;
  set(u: Partial<T> | ((s: T) => Partial<T>)): void;
  subscribe(fn: () => void): () => void;
  flush(): void;
  /** Transaksi tulis di bawah kunci lintas-tab (atomik banding-lalu-tulis bila kunci tersedia). */
  flushLocked(): Promise<void>;
  persistState(): PersistState;
  /** Buang state lokal dan muat revisi tersimpan terbaru (pilihan eksplisit pengguna). */
  reloadLatest(): PersistActionResult;
  /** Tulis muatan lokal yang berkonflik sebagai salinan mandiri (tidak menimpa revisi tab lain). */
  saveConflictCopy(): PersistCopyResult;
  /** Tinjau perbedaan basis → lokal dan basis → remote tanpa mengubah apa pun. */
  reviewConflict(): PersistReview | null;
  /** Gabungkan perubahan yang tidak bertabrakan lalu simpan hasilnya. */
  reconcileConflict(): PersistActionResult;
  /** Tulis paksa versi lokal di atas revisi remote (keputusan eksplisit pengguna). */
  overwriteWithLocal(): PersistActionResult;
  /** Semua draf darurat yang tersisa di penyimpanan untuk kunci ini (terbaru dulu). */
  drafts(): PersistDraft[];
  /** Pulihkan satu draf darurat ke state tab ini; menulis bila basisnya masih mutakhir. */
  recoverDraft(key: string): PersistActionResult;
  /** Potret status persist + draf darurat untuk rollback transaksi pemanggil. */
  snapshotTransaction(): PersistTransactionSnapshot;
  /** Kembalikan status persist + draf darurat ke potret (rollback transaksi pemanggil). */
  restoreTransaction(snap: PersistTransactionSnapshot): void;
}

const quotaMessage = (e: unknown) => {
  const name = e instanceof Error ? e.name : "";
  if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" || /quota/i.test(name)) {
    return "Kuota penyimpanan browser penuh";
  }
  return e instanceof Error && e.message ? e.message : "Penyimpanan browser tidak tersedia";
};

/**
 * True bila pesan galat penyimpanan menandakan AKSES TULIS ditolak (izin/lokasi),
 * bukan kuota. Hanya untuk pesan/alternatif UI: aplikasi tidak pernah mengubah izin.
 */
export function isAccessDeniedError(message: string | null | undefined): boolean {
  return /akses ditolak|access is denied|access denied|permission denied|os error 5\b|0x80070005|unauthorized|forbidden/i.test(message ?? "");
}

const isBrowser = typeof window !== "undefined";
let frozen = false;
/** Hentikan seluruh penulisan localStorage (dipakai sebelum reset simulasi + reload). */
export const freezePersist = () => {
  frozen = true;
};

// ---------- util revisi, draf darurat dan penggabungan ----------

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const isPlainRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** FNV-1a 32-bit: identitas revisi pendek untuk pesan/UI (bukan kriptografi). */
function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
const revisionId = (raw: string | null | undefined) => (raw === null || raw === undefined ? "kosong" : shortHash(raw));

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Bentuk draf darurat: basis revisi + muatan lokal, agar konflik dapat dilanjutkan setelah reload. */
interface DraftRecord {
  v: 1;
  base: string | null;
  local: string;
  at: number;
  writerId: string;
}
function parseDraft(raw: string | null): DraftRecord | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (!isPlainRecord(v) || v.v !== 1 || typeof v.local !== "string") return null;
    if (!(v.base === null || typeof v.base === "string")) return null;
    return {
      v: 1,
      base: v.base,
      local: v.local,
      at: typeof v.at === "number" ? v.at : 0,
      writerId: typeof v.writerId === "string" ? v.writerId : "",
    };
  } catch {
    return null;
  }
}

/** Daftar kunci localStorage berprefiks; defensif terhadap implementasi uji yang minimal. */
function storageKeysWithPrefix(prefix: string): string[] {
  const out: string[] = [];
  try {
    const ls = localStorage as Storage;
    if (typeof ls.length === "number" && typeof ls.key === "function") {
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (k && k.startsWith(prefix)) out.push(k);
      }
      return out;
    }
  } catch {
    /* jatuh ke enumerasi objek */
  }
  try {
    for (const k of Object.keys(localStorage as unknown as Record<string, unknown>)) if (k.startsWith(prefix)) out.push(k);
  } catch {
    /* penyimpanan tidak dapat dibaca */
  }
  return out;
}

interface WebLocksLike {
  request(name: string, callback: () => unknown): Promise<unknown>;
}

interface LockRegister {
  choosing: boolean;
  ticket: number;
  at: number;
  writerId: string;
}

/**
 * Kunci cadangan bila Web Locks tidak tersedia (mis. lingkungan uji/Node):
 * algoritma bakery Lamport di atas localStorage. Setiap penulis hanya menulis
 * register miliknya sendiri lalu membaca register penulis lain; operasi
 * localStorage per kunci bersifat atomik, sehingga paling banyak satu penulis
 * lolos. Register kedaluwarsa setelah LEASE_MS agar tab yang mati tidak
 * memblokir selamanya. Bagian kritis selalu pendek (satu transaksi localStorage).
 */
function localStorageLock(name: string, writerId: string): PersistLock {
  const prefix = `${name}.reg.`;
  const own = `${prefix}${writerId}`;
  const LEASE_MS = 30_000;
  const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  const readRegisters = (): Array<[string, LockRegister]> => {
    const out: Array<[string, LockRegister]> = [];
    for (const key of storageKeysWithPrefix(prefix)) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const v: unknown = JSON.parse(raw);
        if (!isPlainRecord(v)) continue;
        if (typeof v.ticket !== "number" || typeof v.at !== "number" || typeof v.writerId !== "string") continue;
        out.push([key, { choosing: v.choosing === true, ticket: v.ticket, at: v.at, writerId: v.writerId }]);
      } catch {
        /* register rusak/terpotong diabaikan; pemiliknya akan menimpanya sendiri */
      }
    }
    return out;
  };

  /** Satu percobaan masuk (doorway bakery + pemeriksaan semua pesaing). */
  const claim = (): boolean => {
    localStorage.setItem(own, JSON.stringify({ choosing: true, ticket: 0, at: Date.now(), writerId }));
    let max = 0;
    for (const [key, r] of readRegisters()) {
      if (key === own) continue;
      // Selisih absolut: register bertanggal masa depan (jam mundur) juga dianggap kedaluwarsa.
      if (Math.abs(Date.now() - r.at) > LEASE_MS) {
        try {
          localStorage.removeItem(key);
        } catch {
          /* abaikan */
        }
        continue;
      }
      if (r.ticket > max) max = r.ticket;
    }
    const ticket = max + 1;
    localStorage.setItem(own, JSON.stringify({ choosing: false, ticket, at: Date.now(), writerId }));
    for (const [key, r] of readRegisters()) {
      if (key === own) continue;
      if (Math.abs(Date.now() - r.at) > LEASE_MS) continue;
      // Pesaing yang masih memilih nomor harus ditunggu; bila tidak, urutkan (tiket, id).
      if (r.choosing) return false;
      if (r.ticket < ticket || (r.ticket === ticket && r.writerId < writerId)) return false;
    }
    return true;
  };

  const release = () => {
    try {
      localStorage.removeItem(own);
    } catch {
      /* abaikan: register kedaluwarsa membersihkan diri */
    }
  };

  return {
    tryRun<R>(fn: () => R) {
      try {
        if (!claim()) return { ok: false as const };
      } catch {
        return { ok: false as const };
      }
      try {
        return { ok: true as const, value: fn() };
      } finally {
        release();
      }
    },
    async run<R>(fn: () => R | Promise<R>): Promise<R> {
      let wait = 5;
      for (;;) {
        let held = false;
        try {
          held = claim();
        } catch {
          held = false;
        }
        if (held) {
          try {
            return await fn();
          } finally {
            release();
          }
        }
        release();
        await delay(wait);
        wait = Math.min(80, wait * 2);
      }
    },
  };
}

/** Kunci lintas-tab default: Web Locks bila tersedia, selain itu bakery localStorage. */
function defaultPersistLock(name: string, writerId: string): PersistLock | null {
  const locks = (globalThis as { navigator?: { locks?: WebLocksLike } }).navigator?.locks;
  if (locks && typeof locks.request === "function") {
    return {
      run<R>(fn: () => R | Promise<R>): Promise<R> {
        return locks.request(name, fn as () => unknown).then((v) => v as R);
      },
    };
  }
  if (!isBrowser) return null;
  try {
    localStorage.getItem(name); // pastikan penyimpanan memang dapat dipakai
    return localStorageLock(name, writerId);
  } catch {
    return null;
  }
}

/** Ratakan JSON menjadi peta jalur → nilai daun; array dan primitif dianggap daun utuh. */
function flattenJson(v: unknown, path: string[] = [], out = new Map<string, unknown>()): Map<string, unknown> {
  if (isPlainRecord(v) && Object.keys(v).length > 0) {
    for (const k of Object.keys(v)) flattenJson((v as Record<string, unknown>)[k], [...path, k], out);
  } else {
    out.set(JSON.stringify(path), v);
  }
  return out;
}
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Tulis nilai pada jalur; undefined menghapus kunci. Menolak kunci berbahaya. */
function setJsonPath(root: unknown, path: string[], value: unknown): boolean {
  if (!path.length || !isPlainRecord(root)) return false;
  let cur: Record<string, unknown> = root;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (DANGEROUS_KEYS.has(k)) return false;
    const next = cur[k];
    if (!isPlainRecord(next)) cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  const last = path[path.length - 1];
  if (DANGEROUS_KEYS.has(last)) return false;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  return true;
}

export function createStore<T extends object>(init: T, persistKey?: string, pick?: (s: T) => Partial<T>, opts: StoreOptions = {}): Store<T> {
  let state = init;
  /** Isi penyimpanan yang menjadi dasar state saat ini (revisi terakhir yang dibaca/ditulis tab ini). */
  let persistedRaw: string | null = null;
  /** Ada perubahan lokal yang belum tertulis terverifikasi. */
  let pendingWrite = false;
  /** Tab ini pernah menulis sukses: tulisan yang kemudian ditimpa tab lain diselamatkan. */
  let wroteByUs = false;
  const writerId = opts.writerId ?? uid("w");
  // Status persist awal: "idle" = belum pernah tertulis pada sesi ini,
  // "ok" hanya bila simpanan lama berhasil dimuat, "failed" bila simpanan rusak.
  let persist: PersistState = { status: persistKey && isBrowser ? "idle" : "none", error: null, at: null, conflict: null };
  if (persistKey && isBrowser) {
    try {
      const raw = localStorage.getItem(persistKey);
      persistedRaw = raw;
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw);
        if (!isPlainRecord(parsed)) throw new Error("bentuk data tidak dikenal");
        state = { ...init, ...(parsed as Partial<T>) };
        persist = { status: "ok", error: null, at: null, conflict: null };
      }
    } catch {
      persist = { status: "failed", error: "Data tersimpan di browser rusak dan tidak dimuat", at: null, conflict: null };
    }
  }
  const subs = new Set<() => void>();
  const notify = () => subs.forEach((f) => f());
  const setPersist = (next: PersistState) => {
    persist = next;
    notify();
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const lock = opts.lock !== undefined ? opts.lock : persistKey ? defaultPersistLock(`${persistKey}.lock`, writerId) : null;

  const serialize = (): { ok: true; payload: string } | { ok: false; error: string } => {
    try {
      return { ok: true, payload: JSON.stringify(pick ? pick(state) : state) };
    } catch (e) {
      return { ok: false, error: quotaMessage(e) };
    }
  };

  /** Simpan muatan lokal + basisnya ke slot draf darurat per jendela; null bila gagal terverifikasi. */
  const preserveLocal = (payload: string, base: string | null): string | null => {
    if (!persistKey) return null;
    const key = `${persistKey}.draft.${writerId}`;
    try {
      // Batasi jumlah draf lama dari jendela lain; yang TERBARU (berdasarkan waktu
      // penulisan draf, bukan urutan nama kunci) dipertahankan.
      const lain = storageKeysWithPrefix(`${persistKey}.draft.`)
        .filter((k) => k !== key)
        .map((k) => ({ k, at: parseDraft(safeGet(k))?.at ?? 0 }))
        .sort((x, y) => x.at - y.at);
      while (lain.length > 7) localStorage.removeItem((lain.shift() as { k: string }).k);
      const record: DraftRecord = { v: 1, base, local: payload, at: Date.now(), writerId };
      const text = JSON.stringify(record);
      localStorage.setItem(key, text);
      return localStorage.getItem(key) === text ? key : null;
    } catch {
      return null;
    }
  };

  /** Semua draf darurat yang tersisa untuk kunci ini (terbaru dulu). */
  const drafts = (): PersistDraft[] => {
    if (!persistKey || !isBrowser) return [];
    const out: PersistDraft[] = [];
    for (const key of storageKeysWithPrefix(`${persistKey}.draft.`)) {
      const rec = parseDraft(safeGet(key));
      if (rec) out.push({ key, base: rec.base, local: rec.local, at: rec.at, writerId: rec.writerId });
    }
    return out.sort((x, y) => y.at - x.at);
  };

  const conflictError = (c: PersistConflict) =>
    `Proyek tersimpan berubah di tab lain (revisi ${revisionId(c.remote)} berbeda dari dasar ${revisionId(c.base)}). Perubahan tab ini TIDAK ditimpa` +
    (c.draftKey ? ` dan disalin ke draf darurat ${c.draftKey}.` : " tetapi salinan darurat gagal ditulis — ekspor proyek sekarang juga.") +
    " Pilihan pemulihan: muat ulang versi terbaru, simpan salinan, atau rekonsiliasi.";

  const declareConflict = (
    cause: PersistConflict["cause"],
    remote: string | null,
    local: string,
    base: string | null,
    draftKey: string | null,
  ): PersistConflict => {
    const conflict: PersistConflict = { key: persistKey as string, base, local, remote, draftKey, at: Date.now(), cause };
    setPersist({ status: "failed", error: conflictError(conflict), at: persist.at, conflict });
    return conflict;
  };

  const raiseConflict = (
    cause: PersistConflict["cause"],
    remote: string | null,
    local: string,
    reuse?: { base: string | null; draftKey: string | null },
  ): PersistConflict => {
    const prev = persist.conflict;
    const base = prev ? prev.base : reuse ? reuse.base : persistedRaw;
    const draftKey = reuse ? reuse.draftKey : (preserveLocal(local, base) ?? prev?.draftKey ?? null);
    return declareConflict(cause, remote, local, base, draftKey);
  };

  /** Hapus draf yang sudah diputuskan (dipanggil hanya setelah resolusi eksplisit berhasil). */
  const dropDraft = (key: string | null): void => {
    if (!key) return;
    try {
      localStorage.removeItem(key);
    } catch {
      /* abaikan: draf lama yang tak terhapus tidak menghalangi */
    }
  };

  type TxOutcome = "skipped" | "ok" | "conflict" | "failed";

  /** Satu transaksi banding-lalu-tulis: periksa revisi, tulis, verifikasi baca-balik, selamatkan bila kalah. */
  const runTransaction = (cause: PersistConflict["cause"]): TxOutcome => {
    if (!persistKey || !isBrowser || frozen) return "skipped";
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const ser = serialize();
    if (!ser.ok) {
      setPersist({ status: "failed", error: `Data tidak dapat ditulis: ${ser.error}`, at: persist.at, conflict: persist.conflict ?? null });
      return "failed";
    }
    const payload = ser.payload;
    let current: string | null;
    try {
      // Periksa revisi dasarnya pada setiap penulisan: autosave, Ctrl+S, beforeunload.
      current = localStorage.getItem(persistKey);
    } catch (e) {
      setPersist({ status: "failed", error: quotaMessage(e), at: persist.at, conflict: persist.conflict ?? null });
      return "failed";
    }
    if (current !== persistedRaw && current !== payload) {
      raiseConflict(cause, current, payload);
      return "conflict";
    }
    if (current === payload) {
      persistedRaw = payload;
      pendingWrite = false;
      setPersist({ status: "ok", error: null, at: Date.now(), conflict: null });
      return "ok";
    }
    try {
      localStorage.setItem(persistKey, payload);
    } catch (e) {
      setPersist({ status: "failed", error: quotaMessage(e), at: persist.at, conflict: persist.conflict ?? null });
      return "failed";
    }
    let back: string | null;
    try {
      back = localStorage.getItem(persistKey);
    } catch (e) {
      setPersist({ status: "failed", error: quotaMessage(e), at: persist.at, conflict: persist.conflict ?? null });
      return "failed";
    }
    if (back !== payload) {
      // Tab lain menulis di antara periksa dan tulis: jangan klaim sukses.
      raiseConflict("verify", back, payload);
      return "conflict";
    }
    persistedRaw = payload;
    pendingWrite = false;
    wroteByUs = true;
    setPersist({ status: "ok", error: null, at: Date.now(), conflict: null });
    return "ok";
  };

  const flush = () => {
    // Jalur sinkron tanpa kunci asinkron: bila kunci menyediakan klaim sinkron,
    // jangan menulis saat penulis lain memegangnya (cegah compare-and-write balapan).
    if (lock?.tryRun) {
      const attempt = lock.tryRun(() => runTransaction("precheck"));
      if (!attempt.ok) {
        // Ada perubahan tertunda yang belum boleh ditulis: coba lagi setelah kunci lepas.
        if (pendingWrite) {
          if (!persist.conflict) setPersist({ status: "pending", error: null, at: persist.at, conflict: null });
          scheduleRetry();
        }
      }
      return;
    }
    runTransaction("precheck");
  };

  /** Coba lagi penulisan yang tertunda karena kunci dipegang penulis lain. */
  const scheduleRetry = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (lock) void flushLocked();
      else flush();
    }, 150);
  };

  const flushLocked = async (): Promise<void> => {
    if (!persistKey || !isBrowser || frozen) return;
    if (!lock) {
      flush();
      return;
    }
    await lock.run(() => {
      runTransaction("precheck");
    });
  };

  const parseStored = (raw: string): { ok: true; value: Partial<T> } | { ok: false; message: string } => {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainRecord(parsed)) return { ok: false, message: "Data tersimpan rusak (bentuk tidak dikenal) — tidak dimuat" };
      return { ok: true, value: parsed as Partial<T> };
    } catch {
      return { ok: false, message: "Data tersimpan rusak (bukan JSON) — tidak dimuat" };
    }
  };

  /** Terima isi penyimpanan sebagai dasar baru. True bila berhasil diurai. */
  const adoptRaw = (raw: string): boolean => {
    const parsed = parseStored(raw);
    if (!parsed.ok) return false;
    state = { ...init, ...parsed.value };
    persistedRaw = raw;
    pendingWrite = false;
    wroteByUs = false;
    setPersist({ status: "ok", error: null, at: Date.now(), conflict: null });
    return true;
  };

  /** Event `storage`: sinkronkan bila aman, selamatkan/nyatakan konflik bila tidak. */
  const onExternalWrite = (raw: string | null): void => {
    if (!persistKey || frozen) return;
    if (raw === persistedRaw) return;
    const ser = serialize();
    const local = ser.ok ? ser.payload : null;
    // "Kotor" hanya bila ada perubahan tab ini yang belum tertulis; state bawaan
    // tab baru bukan perubahan pengguna sehingga aman diadopsi.
    const dirty = pendingWrite;
    if (!dirty) {
      if (raw === null) {
        persistedRaw = null;
        setPersist({ status: "idle", error: null, at: persist.at, conflict: null });
        return;
      }
      // Tulisan tab ini digantikan revisi lain: jangan klaim aman diam-diam.
      // Versi kita diselamatkan sebagai draf dan pengguna memutuskan lewat konflik.
      if (wroteByUs) {
        raiseConflict("storage-event", raw, persistedRaw ?? "");
        return;
      }
      adoptRaw(raw);
      return;
    }
    if (local === null) {
      setPersist({ status: "failed", error: "Tab lain menulis revisi baru dan data lokal tidak dapat diserialisasi", at: persist.at, conflict: persist.conflict ?? null });
      return;
    }
    raiseConflict("storage-event", raw, local);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (lock) void flushLocked();
      else flush();
    }, 200);
  };

  if (persistKey && isBrowser) {
    window.addEventListener("beforeunload", flush);
    window.addEventListener("pagehide", flush);
    if (opts.crossTab !== false) {
      try {
        window.addEventListener("storage", ((e: StorageEvent) => {
          if (e.key === persistKey) onExternalWrite(e.newValue);
        }) as EventListener);
      } catch {
        /* lingkungan tanpa event storage */
      }
    }
  }

  const reloadLatest = (): PersistActionResult => {
    if (!persistKey || !isBrowser) return { ok: false, message: "Penyimpanan tidak tersedia" };
    let raw: string | null;
    try {
      raw = localStorage.getItem(persistKey);
    } catch (e) {
      return { ok: false, message: quotaMessage(e) };
    }
    if (raw === null) return { ok: false, message: "Tidak ada data tersimpan untuk dimuat" };
    // Sebelum membuang state lokal, selamatkan versi terbarunya bila berbeda dari draf terakhir.
    const draftKey = persist.conflict?.draftKey ?? null;
    if (persist.conflict) {
      const ser = serialize();
      if (ser.ok && ser.payload !== persist.conflict.local) preserveLocal(ser.payload, persist.conflict.base);
    }
    if (!adoptRaw(raw)) return { ok: false, message: "Data tersimpan rusak — tidak dimuat" };
    // Pilihan eksplisit "muat ulang versi terbaru": draf lokal yang ditinggalkan sudah tidak diperlukan.
    dropDraft(draftKey);
    return { ok: true, message: `Dimuat ulang dari revisi tersimpan ${revisionId(raw)}` };
  };

  const saveConflictCopy = (): PersistCopyResult => {
    if (!persistKey) return { ok: false, message: "Store tanpa penyimpanan" };
    const ser = serialize();
    const local = (ser.ok ? ser.payload : null) ?? persist.conflict?.local ?? null;
    if (local === null) return { ok: false, message: "Data lokal tidak dapat diserialisasi" };
    try {
      // Nama unik: dua salinan pada milidetik yang sama tidak boleh saling menimpa.
      const stem = `${persistKey}.copy.${writerId}.${Date.now().toString(36)}`;
      let key = stem;
      for (let n = 1; localStorage.getItem(key) !== null; n++) key = `${stem}.${n}`;
      localStorage.setItem(key, local);
      if (localStorage.getItem(key) !== local) throw new Error("verifikasi baca-balik gagal");
      return { ok: true, key, message: `Salinan mandiri tersimpan di ${key}` };
    } catch (e) {
      return { ok: false, message: `Gagal menulis salinan: ${quotaMessage(e)}` };
    }
  };

  const reviewConflict = (): PersistReview | null => {
    const c = persist.conflict;
    if (!c) return null;
    const parse = (raw: string | null): { ok: true; value: unknown } | { ok: false } => {
      if (raw === null) return { ok: true, value: {} };
      try {
        return { ok: true, value: JSON.parse(raw) as unknown };
      } catch {
        return { ok: false };
      }
    };
    const b = parse(c.base), l = parse(c.local), r = parse(c.remote);
    if (!b.ok || !l.ok || !r.ok) {
      return { key: c.key, base: c.base, local: c.local, remote: c.remote, localChanged: [], remoteChanged: [], conflicting: [], canReconcile: false, summary: "Data konflik tidak dapat diurai sebagai JSON" };
    }
    const fb = flattenJson(b.value), fl = flattenJson(l.value), fr = flattenJson(r.value);
    const paths = new Set([...fb.keys(), ...fl.keys(), ...fr.keys()]);
    const localChanged: string[] = [], remoteChanged: string[] = [], conflicting: string[] = [];
    for (const k of paths) {
      const vb = fb.get(k), vl = fl.get(k), vr = fr.get(k);
      const cl = !sameJson(vb, vl), cr = !sameJson(vb, vr);
      const label = (JSON.parse(k) as string[]).join(".") || "(akar)";
      if (cl) localChanged.push(label);
      if (cr) remoteChanged.push(label);
      if (cl && cr && !sameJson(vl, vr)) conflicting.push(label);
    }
    localChanged.sort();
    remoteChanged.sort();
    conflicting.sort();
    const canReconcile = conflicting.length === 0;
    const summary = canReconcile
      ? `Aman digabung: ${localChanged.length} bidang lokal, ${remoteChanged.length} bidang dari tab lain, tanpa tabrakan.`
      : `Tidak dapat digabung otomatis: ${conflicting.length} bidang bertabrakan (${conflicting.slice(0, 5).join(", ")}${conflicting.length > 5 ? "…" : ""}).`;
    return { key: c.key, base: c.base, local: c.local, remote: c.remote, localChanged, remoteChanged, conflicting, canReconcile, summary };
  };

  const reconcileConflict = (): PersistActionResult => {
    const c = persist.conflict;
    if (!c) return { ok: false, message: "Tidak ada konflik untuk direkonsiliasi" };
    const review = reviewConflict();
    if (!review) return { ok: false, message: "Tidak ada konflik untuk direkonsiliasi" };
    if (!review.canReconcile) return { ok: false, message: review.summary };
    const parse = (raw: string | null): unknown => (raw === null ? {} : (JSON.parse(raw) as unknown));
    let b: unknown, l: unknown, r: unknown;
    try {
      b = parse(c.base);
      l = parse(c.local);
      r = parse(c.remote);
    } catch {
      return { ok: false, message: "Data konflik tidak dapat diurai" };
    }
    const fb = flattenJson(b), fl = flattenJson(l), fr = flattenJson(r);
    const merged: unknown = isPlainRecord(r) ? JSON.parse(JSON.stringify(r)) : {};
    const paths = new Set([...fb.keys(), ...fl.keys(), ...fr.keys()]);
    for (const k of paths) {
      const vb = fb.get(k), vl = fl.get(k), vr = fr.get(k);
      const cl = !sameJson(vb, vl), cr = !sameJson(vb, vr);
      if (cl && !cr) {
        const path = JSON.parse(k) as string[];
        if (!setJsonPath(merged, path, vl)) return { ok: false, message: `Jalur rekonsiliasi tidak sah: ${path.join(".")}` };
      }
    }
    // Adopsi remote sebagai dasar lalu tulis hasil gabungan di atasnya.
    const draftKey = c.draftKey;
    persistedRaw = c.remote;
    state = { ...state, ...(merged as Partial<T>) };
    pendingWrite = true;
    setPersist({ status: "pending", error: null, at: persist.at, conflict: null });
    flush();
    if (persist.status !== "ok") return { ok: false, message: `Rekonsiliasi gagal disimpan: ${persist.error ?? "tidak terverifikasi"}` };
    dropDraft(draftKey);
    return { ok: true, message: "Rekonsiliasi digabung dan tersimpan terverifikasi" };
  };

  const overwriteWithLocal = (): PersistActionResult => {
    const c = persist.conflict;
    if (!c) return { ok: false, message: "Tidak ada konflik" };
    // Keputusan eksplisit: jadikan remote sebagai dasar agar tulisan lokal menggantikannya.
    persistedRaw = c.remote;
    pendingWrite = true;
    setPersist({ status: "pending", error: null, at: persist.at, conflict: null });
    flush();
    if (persist.status !== "ok") return { ok: false, message: `Gagal menulis versi lokal: ${persist.error ?? "tidak terverifikasi"}` };
    dropDraft(c.draftKey);
    return { ok: true, message: "Versi lokal ditulis di atas revisi tab lain" };
  };

  const recoverDraft = (key: string): PersistActionResult => {
    if (!persistKey || !isBrowser) return { ok: false, message: "Penyimpanan tidak tersedia" };
    const rec = parseDraft(safeGet(key));
    if (!rec) return { ok: false, message: "Draf darurat tidak ditemukan atau rusak" };
    let parsed: unknown;
    try {
      parsed = JSON.parse(rec.local);
    } catch {
      return { ok: false, message: "Draf darurat rusak (bukan JSON)" };
    }
    if (!isPlainRecord(parsed)) return { ok: false, message: "Draf darurat rusak (bentuk tidak dikenal)" };
    state = { ...init, ...(parsed as Partial<T>) };
    // Basis asli draf: bila remote masih sama, tulisan langsung aman; bila tidak, konflik jujur.
    persistedRaw = rec.base;
    pendingWrite = true;
    setPersist({ status: "pending", error: null, at: persist.at, conflict: null });
    flush();
    if (persist.status === "ok") {
      dropDraft(key);
      return { ok: true, message: "Draf darurat dipulihkan dan tersimpan terverifikasi" };
    }
    return {
      ok: false,
      message: persist.conflict
        ? "Draf dipulihkan ke tab ini, tetapi proyek tersimpan lebih baru: tinjau konflik lalu pilih tindakan"
        : `Draf dipulihkan tetapi gagal disimpan: ${persist.error ?? "tidak terverifikasi"}`,
    };
  };

  /**
   * Potret keadaan persist internal + draf darurat. Rollback transaksi pemanggil
   * (mis. impor proyek yang gagal) memakai ini agar status simpan dan draf tidak
   * berubah hanya karena percobaan yang dibatalkan.
   */
  const snapshotTransaction = (): PersistTransactionSnapshot => {
    const draftsSnap: Record<string, string> = {};
    if (persistKey && isBrowser) {
      for (const key of storageKeysWithPrefix(`${persistKey}.draft.`)) {
        const raw = safeGet(key);
        if (raw !== null) draftsSnap[key] = raw;
      }
    }
    return { persist, persistedRaw, pendingWrite, wroteByUs, drafts: draftsSnap };
  };

  /**
   * Pulihkan status persist dan draf darurat ke potret. Draf jendela lain tidak
   * dihapus; draf jendela ini yang baru dibuat transaksi dibuang bila memang belum
   * ada saat potret. Timer autosave diselaraskan ulang dengan penanda tulisan tertunda.
   */
  const restoreTransaction = (snap: PersistTransactionSnapshot): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    persist = snap.persist;
    persistedRaw = snap.persistedRaw;
    pendingWrite = snap.pendingWrite;
    wroteByUs = snap.wroteByUs;
    if (persistKey && isBrowser) {
      // Kembalikan draf yang ada saat potret (termasuk yang sempat dipangkas), lalu
      // buang slot draf jendela ini bila belum ada. Draf baru jendela lain dibiarkan.
      for (const [key, raw] of Object.entries(snap.drafts)) {
        try {
          if (localStorage.getItem(key) !== raw) localStorage.setItem(key, raw);
        } catch {
          /* draf lama yang tak dapat dipulihkan dilaporkan lewat status, bukan dilempar */
        }
      }
      const own = `${persistKey}.draft.${writerId}`;
      if (!(own in snap.drafts)) {
        try {
          localStorage.removeItem(own);
        } catch {
          /* abaikan: draf yang tak terhapus tidak menghalangi */
        }
      }
      if (pendingWrite) schedule();
    }
    notify();
  };

  // Konflik yang belum diputuskan tetap muncul setelah reload: draf darurat terbaru
  // dengan basis berbeda dari revisi tersimpan dipulihkan sebagai konflik.
  if (persistKey && isBrowser && !frozen && !persist.conflict) {
    const terbaru = drafts().find((d) => d.local !== persistedRaw);
    if (terbaru && terbaru.base !== persistedRaw) {
      raiseConflict("draft-recovery", persistedRaw, terbaru.local, { base: terbaru.base, draftKey: terbaru.key });
    }
  }

  return {
    get: () => state,
    set(u) {
      const p = typeof u === "function" ? u(state) : u;
      state = { ...state, ...p };
      if (persistKey && isBrowser && !frozen) {
        pendingWrite = true;
        // Konflik yang belum diputuskan tidak diturunkan menjadi "pending".
        if (!persist.conflict) persist = { status: "pending", error: null, at: persist.at, conflict: null };
        schedule();
      }
      notify();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    flush,
    flushLocked,
    persistState: () => persist,
    reloadLatest,
    saveConflictCopy,
    reviewConflict,
    reconcileConflict,
    overwriteWithLocal,
    drafts,
    recoverDraft,
    snapshotTransaction,
    restoreTransaction,
  };
}

export function useStore<T, R>(store: Store<T>, sel: (s: T) => R): R {
  return useSyncExternalStore(
    store.subscribe,
    () => sel(store.get()),
    () => sel(store.get()),
  );
}

/** Berlangganan status persist; objeknya stabil sampai status berubah sehingga perubahan status memicu render ulang. */
export function usePersistState<T extends object>(store: Store<T>): PersistState {
  return useSyncExternalStore(
    store.subscribe,
    () => store.persistState(),
    () => store.persistState(),
  );
}

export type SaveKind = "saved" | "auto" | "saving" | "dirty" | "cancelled" | "failed" | "memory";

export interface SaveIndicatorResult {
  label: string;
  short: string;
  tone: "ok" | "warn" | "err";
  kind: SaveKind;
  title: string;
}

export interface DesktopSaveInfo {
  status: "idle" | "saving" | "ok" | "cancelled" | "failed";
  path?: string;
  fileName?: string;
  atLabel?: string;
  rev?: number;
  sha256?: string;
  error?: string;
}

/**
 * Label indikator simpan yang jujur (A17/A18/A19):
 * - "Tersimpan" hanya bila penulisan terverifikasi baca-balik (localStorage di browser,
 *   atau rename atomik + SHA-256 baca-balik di shell desktop) dan tidak ada ubahan tertunda.
 * - Membedakan jelas: tersimpan, otomatis (draf), menyimpan, belum tersimpan, dibatalkan, gagal.
 */
export function saveIndicator(
  dirty: number,
  persist: PersistState,
  savedLabel?: string | null,
  desktop?: DesktopSaveInfo | null,
): SaveIndicatorResult {
  if (persist.conflict) {
    const c = persist.conflict;
    return {
      label: dirty > 0 ? `Konflik simpan · ${dirty} ubahan` : "Konflik simpan",
      short: "Konflik!",
      tone: "err",
      kind: "failed",
      title:
        `Tab lain menyimpan revisi ${revisionId(c.remote)} sementara tab ini berbasis ${revisionId(c.base)}. ` +
        (c.draftKey ? `Perubahan tab ini disalin ke draf darurat ${c.draftKey}. ` : "PERINGATAN: salinan darurat gagal ditulis. ") +
        "Klik untuk memilih: muat ulang versi terbaru, simpan salinan, rekonsiliasi, atau paksa tulis versi lokal.",
    };
  }
  if (desktop) {
    const fname = desktop.fileName ?? "berkas proyek";
    const loc = desktop.path ? `Berkas: ${desktop.path}` : "Belum tertaut ke berkas di disk";
    const meta = [
      desktop.rev ? `revisi #${desktop.rev}` : "",
      desktop.sha256 ? `SHA-256 ${desktop.sha256.slice(0, 12)}…` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (desktop.status === "saving") {
      return {
        label: "Menyimpan ke berkas…",
        short: "Menyimpan…",
        tone: "warn",
        kind: "saving",
        title: `Menulis atomik & memverifikasi baca-balik ke ${fname}…`,
      };
    }
    if (desktop.status === "failed") {
      return {
        label: dirty > 0 ? `Gagal simpan ke disk · ${dirty} ubahan` : "Gagal simpan ke disk",
        short: "Gagal simpan!",
        tone: "err",
        kind: "failed",
        title: `Penyimpanan berkas GAGAL${desktop.error ? `: ${desktop.error}` : ""}. ${loc}. Berkas lama (bila ada) tidak diubah.${
          isAccessDeniedError(desktop.error)
            ? " Akses tulis ke lokasi ini ditolak sistem — pilih Simpan Sebagai ke folder yang dapat ditulis (izin Windows tidak diubah aplikasi)."
            : ""
        } Perubahan tidak dihapus dan draf tetap tersimpan di profil lokal aplikasi. Klik untuk mencoba lagi atau Simpan Sebagai.`,
      };
    }
    if (desktop.status === "cancelled") {
      return {
        label: dirty > 0 ? `Simpan dibatalkan · ${dirty} belum disimpan` : "Simpan dibatalkan",
        short: "Dibatalkan",
        tone: "warn",
        kind: "cancelled",
        title: `Dialog penyimpanan dibatalkan pengguna — tidak ada berkas yang ditulis. ${dirty > 0 ? `Masih ada ${dirty} perubahan belum disimpan ke berkas.` : ""} Klik atau tekan Ctrl+S untuk menyimpan.`,
      };
    }
    if (desktop.status === "ok" && dirty === 0) {
      return {
        label: desktop.atLabel ? `Tersimpan ${desktop.atLabel} · ${fname}` : `Tersimpan · ${fname}`,
        short: desktop.atLabel ? `Tersimpan ${desktop.atLabel}` : "Tersimpan",
        tone: "ok",
        kind: "saved",
        title: `Terverifikasi baca-balik di disk. ${loc}${meta ? ` (${meta})` : ""}.`,
      };
    }
    if (persist.status === "failed") {
      return {
        label: dirty > 0 ? `Gagal simpan draf · ${dirty} ubahan` : "Gagal simpan draf",
        short: "Gagal simpan!",
        tone: "err",
        kind: "failed",
        title: `Gagal menulis draf lokal${persist.error ? `: ${persist.error}` : ""}. Klik atau tekan Ctrl+S untuk langsung menyimpan ke berkas .trnext.json di disk.`,
      };
    }
    if (!desktop.path) {
      return {
        label: dirty > 0 ? `Belum disimpan ke berkas · ${dirty} ubahan` : "Belum ada berkas disk",
        short: dirty > 0 ? `${dirty} belum disimpan` : "Belum ada berkas",
        tone: "warn",
        kind: "dirty",
        title: "Proyek belum disimpan ke berkas .trnext.json di disk (draf sementara tersimpan di profil lokal aplikasi). Klik atau tekan Ctrl+S untuk memilih lokasi berkas.",
      };
    }
    return {
      label: dirty > 0 ? `Belum disimpan · ${dirty} ubahan (${fname})` : `Siap simpan · ${fname}`,
      short: dirty > 0 ? `${dirty} belum disimpan` : "Siap simpan",
      tone: "warn",
      kind: "dirty",
      title: `${dirty > 0 ? `${dirty} perubahan belum ditulis ke ${desktop.path}. ` : ""}Draf otomatis aman di profil aplikasi. Klik atau tekan Ctrl+S untuk menulis atomik.`,
    };
  }

  if (persist.status === "failed") {
    return {
      label: dirty > 0 ? `Gagal simpan · ${dirty} ubahan` : "Gagal simpan",
      short: "Gagal simpan!",
      tone: "err",
      kind: "failed",
      title: `Gagal menulis ke penyimpanan browser lokal${persist.error ? `: ${persist.error}` : ""}. Data belum aman — klik untuk mencoba lagi atau ekspor Proyek (JSON) sebagai cadangan offline.`,
    };
  }
  if (persist.status === "pending") {
    return {
      label: dirty > 0 ? `Menyimpan otomatis… (${dirty} ubahan)` : "Menyimpan otomatis…",
      short: "Menyimpan…",
      tone: "warn",
      kind: "saving",
      title: "Perubahan sedang ditulis ke penyimpanan browser lokal…",
    };
  }
  if (persist.status === "ok") {
    return dirty > 0
      ? {
          label: `Otomatis tersimpan · ${dirty} belum ditandai`,
          short: `Otomatis · ${dirty} ubahan`,
          tone: "warn",
          kind: "auto",
          title: `Draf sudah tertulis dan terverifikasi otomatis di browser (${dirty} perubahan sejak simpan manual terakhir). Klik atau tekan Ctrl+S untuk menandai titik simpan.`,
        }
      : {
          label: savedLabel ? `Tersimpan ${savedLabel}` : "Tersimpan",
          short: savedLabel ? `Tersimpan ${savedLabel}` : "Tersimpan",
          tone: "ok",
          kind: "saved",
          title: "Semua perubahan tertulis dan terverifikasi di penyimpanan browser lokal.",
        };
  }
  return {
    label: dirty > 0 ? `Belum tersimpan · ${dirty} ubahan` : persist.status === "none" ? "Memori saja (ekspor JSON)" : "Belum tersimpan",
    short: persist.status === "none" ? "Memori saja" : "Belum tersimpan",
    tone: "warn",
    kind: persist.status === "none" ? "memory" : "dirty",
    title:
      persist.status === "none"
        ? "Penyimpanan lokal tidak tersedia di lingkungan ini. Gunakan File › Ekspor Proyek (JSON) sebagai cadangan offline."
        : "Data masih di memori aplikasi dan belum tertulis ke penyimpanan browser. Klik atau tekan Ctrl+S untuk menyimpan.",
  };
}

let uidSeq = 0;
export const uid = (p = "n") => `${p}${Date.now().toString(36)}${(uidSeq++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

// ---- Pemulihan scroll (non-reaktif, disimpan per kunci panel) ----
const SCROLL_KEY = "tr.scroll.v1";
let scrollMap: Record<string, [number, number]> = {};
if (isBrowser) {
  try {
    scrollMap = JSON.parse(localStorage.getItem(SCROLL_KEY) || "{}");
  } catch {
    scrollMap = {};
  }
  const save = () => {
    if (frozen) return;
    try {
      localStorage.setItem(SCROLL_KEY, JSON.stringify(scrollMap));
    } catch {
      /* noop */
    }
  };
  window.addEventListener("beforeunload", save);
  window.addEventListener("pagehide", save);
  setInterval(save, 1500);
}
export const hasSavedScroll = (key: string) => !!scrollMap[key];
export const clearScroll = () => {
  scrollMap = {};
};

/** Mengembalikan ref untuk kontainer scroll; posisi dipulihkan saat mount (pindah dock, ganti workspace, reload). */
export function usePersistScroll<E extends HTMLElement = HTMLDivElement>(key: string) {
  const ref = useRef<E>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const s = scrollMap[key];
    if (s) {
      el.scrollTop = s[0];
      el.scrollLeft = s[1];
    }
    let ready = false;
    const t = setTimeout(() => (ready = true), 60);
    const on = () => {
      if (ready && el.isConnected && el.clientHeight > 0) scrollMap[key] = [el.scrollTop, el.scrollLeft];
    };
    el.addEventListener("scroll", on, { passive: true });
    return () => {
      clearTimeout(t);
      el.removeEventListener("scroll", on);
    };
  }, [key]);
  return ref;
}
