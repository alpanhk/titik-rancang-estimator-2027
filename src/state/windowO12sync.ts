"use client";
// Integrasi O12 untuk O16: transport antarjendela, port autosave O11, cermin store
// tanpa riwayat ganda, dan jembatan handle O16 per jendela.
//
// Prinsip:
// - Tidak ada penyimpanan sendiri: autosave HANYA memanggil jalur simpan O11 yang
//   disuntikkan (saveProjectNow / saveProjectDesktop) dan tidak pernah menulis berkas
//   atau kunci O11 (tr.project.v1).
// - Kunci O16 berada di namespace tr.o12.o16.* sehingga terpisah dari penyimpanan O11.
// - Cermin hasil commit ke projectStore TIDAK menambah undo/dirty/log lokal; riwayat
//   tunggal tetap milik O16.
// - Hasil asinkron tidak pernah diklaim sukses sebelum benar-benar selesai.

import type { Project } from "@/domain/types";
import { createStore } from "@/core/store";
import type { O16Conflict, O16Message } from "@/domain/windowO16";
import {
  createLocalStorageJournalStore, createLocalStorageOutboxStore, createLocalStorageSharedStore,
  createWindowO16, publishO16Status,
  type O16AutosaveInput, type O16AutosaveOutcome, type O16AutosavePort, type O16AutosaveSnapshot,
  type O16Handle, type O16JournalStore, type O16OutboxStore,
  type O16ReducerRegistry, type O16SharedStore, type O16Status, type O16Transport,
} from "./windowO16";

// ---------- transport BroadcastChannel ----------

/** Bentuk minimal BroadcastChannel yang dipakai (Node & WebView2 sama-sama punya). */
export interface BroadcastLikeO12 {
  postMessage(data: unknown): void;
  close?(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
}
type BroadcastCtor = new (name: string) => BroadcastLikeO12;

const defaultBroadcastFactory = (name: string): BroadcastLikeO12 | null => {
  const C = (globalThis as { BroadcastChannel?: BroadcastCtor }).BroadcastChannel;
  if (!C) return null;
  try {
    return new C(name);
  } catch {
    return null;
  }
};

export interface BroadcastTransportO12 {
  transport: O16Transport;
  available: boolean;
  close(): void;
}

/**
 * Transport O16 di atas BroadcastChannel. Pengirim tidak menerima pesannya sendiri
 * (sifat BroadcastChannel). Tanpa BroadcastChannel = transport kosong yang jujur,
 * bukan sukses palsu.
 */
export function createBroadcastTransportO12(
  name: string,
  factory: (name: string) => BroadcastLikeO12 | null = defaultBroadcastFactory,
): BroadcastTransportO12 {
  const channel = factory(name);
  if (!channel) {
    return { available: false, close: () => undefined, transport: { send: () => undefined, onMessage: () => () => undefined } };
  }
  // Satu kanal fisik dapat punya lebih dari satu pendengar logis (dua handle
  // pada proyek yang sama): semuanya menerima, dan melepas satu tidak mematikan
  // pendengar lain.
  const listeners = new Set<(message: O16Message) => void>();
  const handler = (e: { data: unknown }) => {
    // Satu pendengar yang gagal tidak boleh memutus pendengar lain atau kanal.
    for (const fn of [...listeners]) {
      try {
        fn(e.data as O16Message);
      } catch {
        /* galat dilaporkan oleh pemilik pendengar lewat status O16 */
      }
    }
  };
  return {
    available: true,
    transport: {
      send(message) {
        try {
          channel.postMessage(message);
        } catch {
          /* kanal sudah ditutup: pesan hilang harus terlihat lewat status ACK */
        }
      },
      onMessage(fn) {
        listeners.add(fn);
        channel.onmessage = handler;
        return () => {
          listeners.delete(fn);
          if (!listeners.size && channel.onmessage === handler) channel.onmessage = null;
        };
      },
    },
    close: () => {
      listeners.clear();
      if (channel.onmessage === handler) channel.onmessage = null;
      channel.close?.();
    },
  };
}

// ---------- kunci penyimpanan terpisah dari O11 ----------

export interface WindowO12SyncKeys {
  channel: string;
  shared: string;
  journal: string;
  outbox: string;
}

/**
 * Satu segmen kunci tanpa titik: id "a.b" + "c" tidak boleh bertabrakan dengan
 * "a" + "b.c" (outbox proyek/jendela lain tidak saling menimpa draf).
 */
function keySegmentO12(raw: string): string {
  // encodeURIComponent melempar pada surrogate tunggal (string JS sah). Enkode
  // per code unit dengan penanda %uXXXX agar kunci tetap unik dan tidak crash.
  const enc = (s: string): string => {
    try {
      return encodeURIComponent(s);
    } catch {
      return `%u${s.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
    }
  };
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < raw.length) {
      const lo = raw.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        out += enc(raw.slice(i, i + 2));
        i++;
        continue;
      }
    }
    out += enc(raw[i]);
  }
  return out.replace(/\./g, "%2E");
}

/** Kunci O16 milik integrasi O12; tidak pernah memakai kunci penyimpanan O11. */
export function windowO12SyncKeys(projectId: string, windowId: string): WindowO12SyncKeys {
  const base = `tr.o12.o16.${keySegmentO12(projectId)}`;
  return {
    channel: base,
    shared: `${base}.shared`,
    journal: `${base}.journal`,
    outbox: `${base}.outbox.${keySegmentO12(windowId)}`,
  };
}

/**
 * Format kunci sebelum segmen di-encode (id mentah). Dibaca untuk migrasi:
 * memperketat pemisah tidak boleh membuat outbox/draf pengguna lama hilang.
 */
export function legacyWindowO12SyncKeys(projectId: string, windowId: string): WindowO12SyncKeys {
  const base = `tr.o12.o16.${projectId}`;
  return {
    channel: base,
    shared: `${base}.shared`,
    journal: `${base}.journal`,
    outbox: `${base}.outbox.${windowId}`,
  };
}

/**
 * Salin isi kunci lama ke kunci baru bila kunci baru belum ada.
 * Best-effort: penyimpanan yang tidak tersedia/penuh tidak boleh menggagalkan
 * pembukaan jendela, dan kunci baru tidak pernah ditimpa data lama.
 */
function migrateKeyO12(from: string, to: string): boolean {
  if (from === to) return false;
  try {
    if (typeof localStorage === "undefined") return false;
    if (localStorage.getItem(to) !== null) return false;
    const raw = localStorage.getItem(from);
    if (raw === null) return false;
    localStorage.setItem(to, raw);
    // Jangan anggap migrasi berhasil tanpa bukti isi benar-benar tertulis.
    return localStorage.getItem(to) === raw;
  } catch {
    return false;
  }
}

export interface WindowO12SyncStores {
  keys: WindowO12SyncKeys;
  shared: O16SharedStore;
  journal: O16JournalStore;
  outbox: O16OutboxStore;
}

/** Store O16 di localStorage bergaya O5, dengan kunci O12 sendiri. */
export function createWindowO12SyncStores(projectId: string, windowId: string): WindowO12SyncStores {
  const keys = windowO12SyncKeys(projectId, windowId);
  const lama = legacyWindowO12SyncKeys(projectId, windowId);
  // Data versi lama (terutama outbox = draf belum terkonfirmasi) dibaca sebelum
  // store baru dibuat; kunci yang sudah ada di format baru tidak pernah ditimpa.
  migrateKeyO12(lama.shared, keys.shared);
  migrateKeyO12(lama.journal, keys.journal);
  migrateKeyO12(lama.outbox, keys.outbox);
  return {
    keys,
    shared: createLocalStorageSharedStore(keys.shared),
    journal: createLocalStorageJournalStore(keys.journal),
    outbox: createLocalStorageOutboxStore(keys.outbox),
  };
}

// ---------- port autosave O11 ----------

export interface O11SaveOutcome {
  ok: boolean;
  message: string;
  sha256?: string;
  at?: number;
}

export interface O11AutosavePort extends O16AutosavePort {
  /** Tunggu penyimpanan asinkron yang sedang berjalan (untuk uji/indikator). */
  whenIdle(): Promise<void>;
}

/**
 * Port autosave yang mendelegasikan ke jalur simpan O11 (tanpa menulis sendiri).
 * Simpan yang belum selesai (Promise) TIDAK pernah dilaporkan sukses; hasilnya
 * dikenang per proyek+jendela+revisi+epoch sehingga percobaan berikutnya membaca
 * hasil nyata.
 */
export function createO11AutosavePort(
  save: (input: O16AutosaveInput) => O11SaveOutcome | Promise<O11SaveOutcome>,
  load?: () => O16AutosaveSnapshot | null,
): O11AutosavePort {
  const done = new Map<string, O16AutosaveOutcome>();
  let inFlight: Promise<void> | null = null;
  // Proyek/jendela ikut kunci: port yang dipakai ulang tidak boleh menganggap
  // revisi proyek lain sudah tersimpan. JSON array mencegah tabrakan pemisah
  // bila id sendiri memuat titik dua.
  const keyOf = (i: O16AutosaveInput) => JSON.stringify([i.projectId, i.windowId, i.revision, i.epoch]);
  const map = (r: O11SaveOutcome): O16AutosaveOutcome =>
    r.ok
      ? { ok: true, savedAt: r.at ?? Date.now(), ...(r.sha256 ? { sha256: r.sha256 } : {}) }
      : { ok: false, error: r.message || "Penyimpanan gagal" };
  return {
    save(input) {
      const key = keyOf(input);
      const prev = done.get(key);
      if (prev) return prev;
      if (inFlight) return { ok: false, error: "Penyimpanan sebelumnya masih berjalan" };
      let r: O11SaveOutcome | Promise<O11SaveOutcome>;
      try {
        r = save(input);
      } catch (e) {
        // Port yang melempar sinkron tetap harus menjawab gagal, bukan
        // menjatuhkan pemanggil di tengah penutupan jendela.
        const gagal: O16AutosaveOutcome = { ok: false, error: e instanceof Error ? e.message : String(e) };
        done.set(key, gagal);
        return gagal;
      }
      if (typeof (r as Promise<O11SaveOutcome>)?.then === "function") {
        // Promise.resolve juga menerima thenable buatan uji, bukan hanya Promise asli.
        inFlight = Promise.resolve(r as PromiseLike<O11SaveOutcome>)
          .then((v) => {
            done.set(key, map(v));
          })
          .catch((e: unknown) => {
            done.set(key, { ok: false, error: e instanceof Error ? e.message : String(e) });
          })
          .finally(() => {
            inFlight = null;
          });
        return { ok: false, error: "Penyimpanan asinkron masih berjalan — belum terverifikasi" };
      }
      const out = map(r as O11SaveOutcome);
      done.set(key, out);
      return out;
    },
    load,
    async whenIdle() {
      // Tunggu rantai yang mungkin memulai penyimpanan berikutnya saat selesai.
      while (inFlight) await inFlight;
    },
  };
}

// ---------- cermin ke store proyek ----------

export interface ProjectMirrorStore {
  get(): { projects: Record<string, Project> };
  set(u: { projects: Record<string, Project> }): void;
}

/**
 * Salin proyek hasil O16 ke store proyek sebagai cermin lokal.
 * Hanya `projects` yang diganti: undo, redo, dirty, log, savedAt O11 tidak disentuh.
 */
export function mirrorProjectO12(store: ProjectMirrorStore, project: Project): boolean {
  const s = store.get();
  if (s.projects[project.id] === project) return false;
  store.set({ projects: { ...s.projects, [project.id]: project } });
  return true;
}

// ---------- store UI konflik ----------

export interface WindowO12SyncState {
  conflicts: Record<string, O16Conflict[]>;
  lastError: string | null;
}

export const windowO12SyncStore = createStore<WindowO12SyncState>({ conflicts: {}, lastError: null });

function simpanKonflik(c: O16Conflict): void {
  const cur = windowO12SyncStore.get();
  const list = cur.conflicts[c.projectId] ?? [];
  // Penolakan yang dikirim ulang untuk opId sama bukan konflik baru.
  if (list.some((x) => x.opId === c.opId)) return;
  windowO12SyncStore.set({
    conflicts: { ...cur.conflicts, [c.projectId]: [...list, c].slice(-50) },
    lastError: c.reason,
  });
}

// ---------- jembatan handle O16 ----------

export interface WindowO12SyncOptions {
  projectId: string;
  windowId: string;
  project: Project;
  transport: O16Transport;
  shared: O16SharedStore;
  journal?: O16JournalStore;
  outbox?: O16OutboxStore;
  autosave?: O16AutosavePort;
  reducers?: O16ReducerRegistry;
  mirror?: (project: Project) => void;
  onStatus?: (status: O16Status) => void;
  onConflict?: (conflict: O16Conflict) => void;
  now?: () => number;
  revision?: number;
  epoch?: number;
  savedRevision?: number;
}

export interface WindowO12Sync {
  handle: O16Handle;
  close(): void;
}

/**
 * Handle O16 yang masih terpasang di realm jendela ini. Setiap jendela OS
 * punya realm sendiri, jadi handle ini adalah milik jendela ini sendiri —
 * bukan milik jendela anak/induk lain yang membuka proyek yang sama.
 */
const liveHandlesO12 = new Set<O16Handle>();

/**
 * True bila handle sinkron milik jendela ini untuk proyek tersebut masih
 * punya pekerjaan yang belum aman ditutup: intent pending (belum ACK)
 * atau intent terparkir karena kalah konflik/Stale. Konflik yang sudah
 * selesai ditangani tercermin sebagai parked == 0, jadi riwayat konflik
 * saja tidak mengunci jendela selamanya. Tanpa handle terpasang di realm
 * ini hasilnya false: tidak mengarang bahaya untuk jendela lain.
 */
export function hasUnsafeSyncO12(projectId: string | null | undefined): boolean {
  if (!projectId) return false;
  for (const h of liveHandlesO12) {
    if (h.projectId !== projectId) continue;
    try {
      const s = h.status();
      if (s.pendingOutbox > 0 || s.parked > 0) return true;
    } catch {
      // Status yang gagal dibaca diperlakukan belum aman untuk proyek itu.
      return true;
    }
  }
  return false;
}

/** Buat handle O16 untuk satu jendela: cermin ke store, status UI, konflik utuh. */
export function attachWindowO12Sync(o: WindowO12SyncOptions): WindowO12Sync {
  const handle = createWindowO16({
    projectId: o.projectId,
    windowId: o.windowId,
    project: o.project,
    revision: o.revision,
    epoch: o.epoch,
    savedRevision: o.savedRevision,
    transport: o.transport,
    shared: o.shared,
    journal: o.journal,
    outbox: o.outbox,
    autosave: o.autosave,
    reducers: o.reducers,
    now: o.now,
    onProject: (project) => {
      o.mirror?.(project);
    },
    onStatus: (status) => {
      publishO16Status(status);
      o.onStatus?.(status);
    },
    onConflict: (conflict) => {
      simpanKonflik(conflict);
      o.onConflict?.(conflict);
    },
  });
  handle.start();
  liveHandlesO12.add(handle);
  return {
    handle,
    close: () => {
      liveHandlesO12.delete(handle);
      handle.close();
    },
  };
}
