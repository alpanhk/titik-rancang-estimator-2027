// P0-04 · transaksi penyimpanan aman-revisi: dua tab, autosave, Ctrl+S,
// penulisan simultan, muat ulang, draf darurat dan rekonsiliasi.
// Lingkungan localStorage palsu dipasang sekali sebelum modul store dimuat.
import assert from "node:assert/strict";
import test from "node:test";
import type { PersistLock } from "../src/core/store";

interface Env {
  data: Map<string, string>;
  events: Record<string, ((e: { key: string | null; newValue: string | null }) => void)[]>;
}
let env: Env | null = null;
const originalInterval = globalThis.setInterval;

function setupEnv(): Env {
  if (env) return env;
  // Interval pemulihan scroll di store harus tidak menahan proses uji.
  globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => originalInterval(...args).unref()) as typeof setInterval;
  const e: Env = { data: new Map(), events: {} };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      addEventListener(name: string, fn: (ev: { key: string | null; newValue: string | null }) => void) {
        (e.events[name] ??= []).push(fn);
      },
    },
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => e.data.get(k) ?? null,
      setItem: (k: string, v: string) => void e.data.set(k, v),
      removeItem: (k: string) => void e.data.delete(k),
    },
  });
  env = e;
  return e;
}

function installStandardStorage(e: Env): void {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return e.data.size;
      },
      key: (i: number) => [...e.data.keys()][i] ?? null,
      getItem: (k: string) => e.data.get(k) ?? null,
      setItem: (k: string, v: string) => void e.data.set(k, v),
      removeItem: (k: string) => void e.data.delete(k),
    },
  });
}

function freshEnv(): Env {
  const e = setupEnv();
  e.data.clear();
  e.events = {};
  installStandardStorage(e);
  return e;
}

function fireStorage(e: Env, key: string, newValue: string | null): void {
  for (const fn of e.events.storage ?? []) fn({ key, newValue });
}

/** Ambil muatan lokal dari berkas draf darurat (amplop {base,local,...}). */
function draftLocal(e: Env, key: string | null | undefined): string | null {
  if (!key) return null;
  const raw = e.data.get(key);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { local?: unknown };
    return typeof v.local === "string" ? v.local : null;
  } catch {
    return null;
  }
}

/** Kunci dalam memori bersama dua store: meniru semantik Web Locks (serialisasi). */
function memoryLock(): PersistLock {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    run<R>(fn: () => R | Promise<R>): Promise<R> {
      const next = queue.then(() => fn());
      queue = next.catch(() => undefined);
      return next as Promise<R>;
    },
  };
}

const storeModule = () => import("../src/core/store");

test("P0-04·S1 dua tab menulis serentak di bawah kunci: satu menang, yang kalah berkonflik dan drafnya selamat", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.simultan";
  const lock = memoryLock();
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock });
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock });
  a.set({ items: 2 });
  b.set({ items: 1 });
  let ready = 0;
  let release!: () => void;
  const barrier = new Promise<void>((r) => (release = r));
  const arrive = async () => {
    ready++;
    if (ready === 2) release();
    await barrier;
  };
  await Promise.all([arrive().then(() => a.flushLocked()), arrive().then(() => b.flushLocked())]);
  const stored = e.data.get(key);
  assert.ok(stored === '{"items":2}' || stored === '{"items":1}', `isi tersimpan: ${stored}`);
  const menang = stored === '{"items":2}' ? a : b;
  const kalah = menang === a ? b : a;
  assert.equal(menang.persistState().status, "ok");
  assert.equal(kalah.persistState().status, "failed");
  assert.match(kalah.persistState().error ?? "", /tab lain/);
  const konflik = kalah.persistState().conflict;
  assert.ok(konflik?.draftKey, "draf darurat wajib tercatat");
  assert.equal(draftLocal(e, konflik.draftKey), stored === '{"items":2}' ? '{"items":1}' : '{"items":2}');
  assert.equal(konflik.base, null, "basis konflik adalah snapshot yang dibaca tab kalah");
  assert.equal(kalah.get().items, kalah === a ? 2 : 1, "state lokal tidak dibuang");
  const info = kalah.reviewConflict();
  assert.ok(info);
  assert.equal(info.canReconcile, false, "perubahan pada bidang yang sama bertabrakan");
  a.flush();
  b.flush();
});

test("P0-04·S2 verifikasi baca-balik menangkap penulisan yang ditimpa di sela periksa–tulis", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.sela";
  const pesaing = '{"items":9}';
  // Penyimpanan yang menyisipkan tulisan tab lain tepat setelah setItem kita.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => e.data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        e.data.set(k, v);
        if (k === key && v === '{"items":2}') e.data.set(k, pesaing);
      },
      removeItem: (k: string) => void e.data.delete(k),
    },
  });
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null, crossTab: false });
  a.set({ items: 2 });
  a.flush();
  assert.equal(a.persistState().status, "failed");
  assert.equal(a.persistState().conflict?.cause, "verify");
  assert.equal(a.persistState().conflict?.remote, pesaing);
  assert.equal(e.data.get(key), pesaing);
  const draft = a.persistState().conflict?.draftKey;
  assert.ok(draft);
  assert.equal(draftLocal(e, draft), '{"items":2}', "tulisan yang kalah tersimpan sebagai draf");
  // Kembalikan penyimpanan normal untuk tes berikutnya.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => e.data.get(k) ?? null,
      setItem: (k: string, v: string) => void e.data.set(k, v),
      removeItem: (k: string) => void e.data.delete(k),
    },
  });
});

test("P0-04·S3 event storage: tulisan tab ini yang digantikan dinyatakan konflik dan versinya diselamatkan", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.event";
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null });
  a.set({ items: 2 });
  a.flush();
  assert.equal(e.data.get(key), '{"items":2}');
  const dariTabLain = '{"items":7}';
  e.data.set(key, dariTabLain);
  fireStorage(e, key, dariTabLain);
  assert.equal(a.persistState().status, "failed");
  assert.equal(a.persistState().conflict?.cause, "storage-event");
  const draft = a.persistState().conflict?.draftKey;
  assert.ok(draft);
  assert.equal(draftLocal(e, draft), '{"items":2}', "versi yang digantikan tidak hilang");
  assert.equal(a.get().items, 2, "state lokal dipertahankan sampai pengguna memutuskan");
  const r = a.reloadLatest();
  assert.equal(r.ok, true);
  assert.equal(a.get().items, 7, "muat ulang eksplisit mengadopsi revisi terbaru");
});

test("P0-04·S4 muat ulang versi terbaru menyelesaikan konflik dan menolak data rusak", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.reload";
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null });
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock: null });
  a.set({ items: 2 });
  a.flush();
  b.set({ items: 1 });
  b.flush();
  assert.equal(b.persistState().status, "failed");
  assert.equal(e.data.get(key), '{"items":2}');
  // Data rusak: ditolak jujur, state tidak berubah.
  e.data.set(key, "{bukan json");
  const rusak = b.reloadLatest();
  assert.equal(rusak.ok, false);
  assert.equal(b.get().items, 1);
  // Revisi sah: dipulihkan.
  e.data.set(key, '{"items":2}');
  const ok = b.reloadLatest();
  assert.equal(ok.ok, true);
  assert.equal(b.persistState().conflict, null);
  assert.equal(b.get().items, 2);
  b.set({ items: 3 });
  b.flush();
  assert.equal(e.data.get(key), '{"items":3}');
});

test("P0-04·S5 tinjau + salinan mandiri + rekonsiliasi perubahan yang tidak bertabrakan", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.rekon";
  const a = createStore({ a: 1, b: 1, c: 1 }, key, undefined, { writerId: "tab-a", lock: null });
  a.set({ a: 1, b: 1, c: 1 });
  a.flush();
  const b = createStore({ a: 1, b: 1, c: 1 }, key, undefined, { writerId: "tab-b", lock: null });
  b.set({ b: 2 });
  a.set({ a: 2 });
  a.flush();
  b.flush();
  const konflik = b.persistState().conflict;
  assert.ok(konflik);
  const tinjau = b.reviewConflict();
  assert.ok(tinjau);
  assert.deepEqual(tinjau.localChanged, ["b"]);
  assert.deepEqual(tinjau.remoteChanged, ["a"]);
  assert.deepEqual(tinjau.conflicting, []);
  assert.equal(tinjau.canReconcile, true);
  const salinan = b.saveConflictCopy();
  assert.equal(salinan.ok, true);
  assert.equal(e.data.get(salinan.key!), '{"a":1,"b":2,"c":1}');
  const rekon = b.reconcileConflict();
  assert.equal(rekon.ok, true, rekon.message);
  assert.deepEqual(JSON.parse(e.data.get(key)!), { a: 2, b: 2, c: 1 });
  assert.equal(b.persistState().conflict, null);
  assert.equal(b.get().b, 2);
});

test("P0-04·S6 rekonsiliasi ditolak bila bidang yang sama diubah berbeda; paksa tulis lokal eksplisit", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.rekon2";
  const a = createStore({ x: 1 }, key, undefined, { writerId: "tab-a", lock: null });
  a.set({ x: 1 });
  a.flush();
  const b = createStore({ x: 1 }, key, undefined, { writerId: "tab-b", lock: null });
  b.set({ x: 5 });
  a.set({ x: 9 });
  a.flush();
  b.flush();
  assert.ok(b.persistState().conflict);
  const tinjau = b.reviewConflict();
  assert.ok(tinjau);
  assert.equal(tinjau.canReconcile, false);
  assert.deepEqual(tinjau.conflicting, ["x"]);
  const rekon = b.reconcileConflict();
  assert.equal(rekon.ok, false);
  assert.match(rekon.message, /bertabrakan/);
  const paksa = b.overwriteWithLocal();
  assert.equal(paksa.ok, true, paksa.message);
  assert.equal(e.data.get(key), '{"x":5}');
});

test("P0-04·S7 autosave (timer) menulis di bawah kunci dan tidak menimpa revisi tab lain", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.autosave";
  const lock = memoryLock();
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock });
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock });
  a.set({ items: 2 });
  a.flush();
  b.set({ items: 1 });
  // b's autosave berjalan otomatis (bukan Ctrl+S) setelah jeda debounce.
  await new Promise((r) => setTimeout(r, 350));
  assert.equal(e.data.get(key), '{"items":2}', "autosave tab basi tidak menimpa");
  assert.equal(b.persistState().status, "failed");
  assert.match(b.persistState().error ?? "", /tab lain/);
});

test("P0-04·S8 kegagalan kuota saat konflik dilaporkan jujur tanpa klaim draf tersimpan", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.kuota";
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return e.data.size;
      },
      key: (i: number) => [...e.data.keys()][i] ?? null,
      getItem: (k: string) => e.data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (k.includes(".draft.")) throw new DOMException("penuh", "QuotaExceededError");
        e.data.set(k, v);
      },
      removeItem: (k: string) => void e.data.delete(k),
    },
  });
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null });
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock: null });
  a.set({ items: 2 });
  a.flush();
  b.set({ items: 1 });
  b.flush();
  assert.equal(b.persistState().status, "failed");
  assert.equal(b.persistState().conflict?.draftKey, null);
  assert.match(b.persistState().error ?? "", /salinan darurat gagal ditulis/);
  assert.equal(b.get().items, 1, "perubahan lokal tetap di memori");
});

test("P0-04·S9 skenario audit 2→1: proyek dari tab basi tidak menimpa; versi kalah tersimpan sebagai draf", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.project.v1";
  type Proj = { projects: Record<string, { items: string[] }>; order: string[]; activeId: string };
  const pick = (s: Proj) => s;
  const lock = memoryLock();
  const tabA = createStore<Proj>({ projects: { P: { items: ["1"] } }, order: ["P"], activeId: "P" }, key, pick, { writerId: "tab-a", lock });
  const tabB = createStore<Proj>({ projects: { P: { items: ["1"] } }, order: ["P"], activeId: "P" }, key, pick, { writerId: "tab-b", lock });
  // Tab A menambah pekerjaan kedua lalu menyimpan.
  tabA.set({ projects: { P: { items: ["1", "2"] } } });
  tabA.flush();
  // Tab B masih memegang proyek lama (1 pekerjaan) dan mencoba menyimpan.
  tabB.set({ projects: { P: { items: ["1"] } } });
  await tabB.flushLocked();
  assert.equal(tabB.persistState().status, "failed");
  const tersimpan = JSON.parse(e.data.get(key)!) as Proj;
  assert.deepEqual(tersimpan.projects.P.items, ["1", "2"], "pekerjaan tab A tidak boleh hilang diam-diam");
  const draft = tabB.persistState().conflict?.draftKey;
  assert.ok(draft);
  const draftRaw = draftLocal(e, draft);
  assert.ok(draftRaw);
  assert.deepEqual((JSON.parse(draftRaw) as Proj).projects.P.items, ["1"], "versi tab B tetap dapat dipulihkan");
});

test("P0-04·S10 konflik yang belum diputuskan muncul lagi setelah reload dari draf darurat", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.reload-draf";
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null });
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock: null });
  a.set({ items: 2 });
  a.flush();
  b.set({ items: 1 });
  b.flush();
  const draftKey = b.persistState().conflict?.draftKey;
  assert.ok(draftKey);
  // "Reload": instance baru membaca penyimpanan yang sama.
  const c = createStore({ items: 0 }, key, undefined, { writerId: "tab-c", lock: null });
  assert.equal(c.get().items, 2, "state awal dari revisi tersimpan");
  const konflik = c.persistState().conflict;
  assert.ok(konflik, "konflik belum diputuskan harus muncul lagi");
  assert.equal(konflik.cause, "draft-recovery");
  assert.equal(konflik.base, null, "basis asli draf dipertahankan");
  assert.equal(draftLocal(e, konflik.draftKey), '{"items":1}');
  assert.equal(c.drafts().length, 1);
  // Pulihkan draf: karena remote lebih baru, konflik tetap jujur (tidak menimpa).
  const pulih = c.recoverDraft(konflik.draftKey as string);
  assert.equal(pulih.ok, false);
  assert.match(pulih.message, /lebih baru/);
  assert.equal(c.get().items, 1, "isi draf kembali ke tab");
  assert.equal(e.data.get(key), '{"items":2}', "remote tidak ditimpa diam-diam");
  // Keputusan eksplisit pengguna: tulis versi draf.
  const tulis = c.overwriteWithLocal();
  assert.equal(tulis.ok, true, tulis.message);
  assert.equal(JSON.parse(e.data.get(key)!).items, 1);
});

test("P0-04·S11 draf dengan basis masih mutakhir dapat ditemukan dan dipulihkan tanpa konflik", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.draf-mutakhir";
  const awal = createStore({ items: 3 }, key, undefined, { writerId: "tab-a", lock: null });
  awal.set({ items: 3 });
  awal.flush();
  // Draf dari sesi lama yang belum sempat ditulis, basisnya = revisi tersimpan sekarang.
  e.data.set("tr.uji.draf-mutakhir.draft.lama", JSON.stringify({ v: 1, base: e.data.get(key), local: '{"items":4}', at: Date.now(), writerId: "lama" }));
  const baru = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock: null });
  assert.equal(baru.persistState().conflict, null, "basis mutakhir tidak perlu konflik");
  const daftar = baru.drafts();
  assert.equal(daftar.length, 1);
  const pulih = baru.recoverDraft(daftar[0].key);
  assert.equal(pulih.ok, true, pulih.message);
  assert.equal(baru.get().items, 4);
  assert.equal(e.data.get(key), '{"items":4}');
  assert.equal(baru.drafts().length, 0, "draf terhapus setelah diputuskan");
});

test("P0-04·S12 tab bersih tanpa perubahan mengadopsi revisi tab lain tanpa konflik palsu", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.adopsi";
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null });
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock: null });
  a.set({ items: 2 });
  a.flush();
  fireStorage(e, key, e.data.get(key) ?? null);
  assert.equal(b.persistState().status, "ok");
  assert.equal(b.persistState().conflict, null);
  assert.equal(b.get().items, 2, "sinkronisasi antarjendela yang aman");
  // Setelah adopsi, tab b dapat menulis di atas revisi terbaru.
  b.set({ items: 5 });
  b.flush();
  assert.equal(e.data.get(key), '{"items":5}');
});

test("P0-04·S13 pemangkasan draf darurat mempertahankan yang TERBARU menurut waktu, bukan urutan nama kunci", async () => {
  const e = freshEnv();
  const { createStore } = await storeModule();
  const key = "tr.uji.pangkas";
  const a = createStore({ items: 0 }, key, undefined, { writerId: "tab-a", lock: null });
  a.set({ items: 1 });
  a.flush();
  // Sembilan draf lama; nama kunci sengaja berbanding TERBALIK dengan waktu penulisan,
  // sehingga pemangkasan berdasarkan urutan nama akan membuang draf terbaru.
  for (let i = 0; i < 9; i++) {
    e.data.set(
      `${key}.draft.z${8 - i}`,
      JSON.stringify({ v: 1, base: '{"items":0}', local: `{"items":${100 + i}}`, at: 1000 + i, writerId: `lama-${i}` }),
    );
  }
  const b = createStore({ items: 0 }, key, undefined, { writerId: "tab-b", lock: null });
  a.set({ items: 2 });
  a.flush();
  b.set({ items: 3 });
  b.flush();
  const konflik = b.persistState().conflict;
  assert.ok(konflik, "flush B harus berkonflik dan menulis draf darurat");
  const tersisa = [...e.data.keys()].filter((k) => k.startsWith(`${key}.draft.`) && k !== konflik.draftKey);
  assert.equal(tersisa.length, 7, "maksimal 7 draf jendela lain dipertahankan");
  assert.ok(!tersisa.includes(`${key}.draft.z8`), "draf paling tua (nama z8) dibuang");
  assert.ok(tersisa.includes(`${key}.draft.z0`), "draf terbaru (nama z0, waktu tertinggi) dipertahankan");
});
