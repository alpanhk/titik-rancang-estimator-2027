// Uji integrasi O12: transport BroadcastChannel, port autosave O11, cermin store
// tanpa riwayat ganda, kunci penyimpanan terpisah, dan sesi O16 dua jendela.
// Data sintetis; tanpa jaringan, tanpa GUI, tanpa penyimpanan nyata.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/12-sync-store.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project } from "@/domain/types";
import { o16Target, type O16Conflict, type O16Message } from "@/domain/windowO16";
import {
  createMemoryJournalStore, createMemoryOutboxStore, createMemorySharedStore,
  createReducerRegistry, type O16AutosaveInput, type O16AutosavePort,
  type O16Reducer, type O16Status,
} from "@/state/windowO16";
import {
  attachWindowO12Sync, createBroadcastTransportO12, createO11AutosavePort,
  mirrorProjectO12, windowO12SyncKeys, windowO12SyncStore,
  type BroadcastLikeO12, type O11SaveOutcome,
} from "@/state/windowO12sync";

// ---------- fixture ----------

const info = { name: "Uji Sinkron O12", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 11, durasi: 1, minggu: 0, luas: 0, lantai: 1 };
const wi = (id: string, price = 1000) => ({ id, level: 0, type: "item" as const, name: `Item ${id}`, unit: "m3", qty: 1, price });
const project = (items = [wi("a"), wi("b")]): Project => ({ id: "P-UJI", info, items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false });

const setItem: O16Reducer = (p, cmd) => {
  const payload = cmd.payload as { id?: unknown; patch?: { price?: unknown } };
  const price = payload.patch?.price;
  if (typeof payload.id !== "string" || typeof price !== "number")
    return { project: p, changed: false, reason: "payload item/set tidak sah" };
  let changed = false;
  const items = p.items.map((it) => {
    if (it.id !== payload.id) return it;
    changed = true;
    return { ...it, price };
  });
  return changed ? { project: { ...p, items }, changed } : { project: p, changed: false, reason: "Item tidak berubah" };
};

const ping = (windowId: string): O16Message => ({ protocol: 1, kind: "ping", projectId: "P-UJI", windowId, at: 1 });

/** Kanal broadcast palsu terhubung lewat hub: pengirim tidak menerima pesannya sendiri. */
interface FakeChannel extends BroadcastLikeO12 { name: string }
class Hub {
  private chans: { name: string; ch: FakeChannel }[] = [];
  private queue: { to: FakeChannel; data: unknown }[] = [];
  autoFlush = true;
  sent: { from: string; data: unknown }[] = [];

  make(name: string): BroadcastLikeO12 {
    const ch: FakeChannel = {
      name,
      onmessage: null,
      postMessage: (data) => {
        this.sent.push({ from: name, data });
        for (const other of this.chans) if (other.ch !== ch && other.name === name) this.queue.push({ to: other.ch, data });
        if (this.autoFlush) this.flush();
      },
    };
    this.chans.push({ name, ch });
    return ch;
  }

  flush(): void {
    let guard = 0;
    while (this.queue.length) {
      if (++guard > 50000) throw new Error("Hub berputar tanpa henti");
      const { to, data } = this.queue.shift()!;
      to.onmessage?.({ data });
    }
  }
}

// ---------- transport ----------

test("transport: pesan sampai ke kanal lain dan tidak digemakan ke pengirim", () => {
  const hub = new Hub();
  const a = createBroadcastTransportO12("tr.o12.o16.P-UJI", (n) => hub.make(n));
  const b = createBroadcastTransportO12("tr.o12.o16.P-UJI", (n) => hub.make(n));
  assert.equal(a.available, true);
  const got: O16Message[] = [];
  a.transport.onMessage((m) => got.push(m));
  b.transport.send(ping("w2"));
  assert.equal(got.length, 1);
  assert.equal(got[0].kind, "ping");
  a.transport.send(ping("w1"));
  assert.equal(got.length, 1, "pengirim tidak menerima pesannya sendiri");
});

test("transport: tanpa BroadcastChannel tidak melempar dan ditandai tidak tersedia", () => {
  const a = createBroadcastTransportO12("kanal", () => null);
  assert.equal(a.available, false);
  a.transport.send(ping("w1"));
  const off = a.transport.onMessage(() => undefined);
  off();
});

// ---------- namespace penyimpanan ----------

test("kunci: seluruh kunci O12 berawalan sendiri, tidak menabrak penyimpanan O11", () => {
  const k = windowO12SyncKeys("P-UJI", "w1");
  for (const v of Object.values(k)) assert.ok(v.startsWith("tr.o12.o16."), v);
  for (const v of Object.values(k)) {
    assert.ok(!v.startsWith("tr.project."), v);
    assert.ok(!v.startsWith("tr.layout."), v);
    assert.ok(!v.startsWith("tr.ui."), v);
  }
  assert.notEqual(k.outbox, windowO12SyncKeys("P-UJI", "w2").outbox);
  assert.notEqual(k.outbox, k.journal);
});

// ---------- cermin store ----------

test("cermin: mengganti proyek tanpa menyentuh undo, dirty, log, atau savedAt", () => {
  const p0 = project();
  const p1 = project([wi("a", 777)]);
  const s0 = { projects: { "P-UJI": p0 } as Record<string, Project>, order: ["P-UJI"], activeId: "P-UJI", dirty: { "P-UJI": 3 }, savedAt: { "P-UJI": 5 }, log: [{ n: 1 }], undo: [{ n: 1 }, { n: 2 }], redo: [{ n: 3 }] };
  let s = s0;
  const store = { get: () => s, set: (u: Partial<typeof s0>) => { s = { ...s, ...u }; } };
  const changed = mirrorProjectO12(store, p1);
  assert.equal(changed, true);
  assert.equal(s.projects["P-UJI"], p1);
  assert.deepEqual(s.undo, s0.undo);
  assert.deepEqual(s.redo, s0.redo);
  assert.deepEqual(s.dirty, s0.dirty);
  assert.deepEqual(s.log, s0.log);
  assert.deepEqual(s.savedAt, s0.savedAt);
  assert.equal(mirrorProjectO12(store, p1), false, "objek yang sama tidak memicu tulis ulang");
});

// ---------- port autosave O11 ----------

const autosaveInput = (rev = 1): O16AutosaveInput => ({ projectId: "P-UJI", windowId: "w1", revision: rev, epoch: 1, project: project() });

test("autosave: hasil penyimpanan O11 diteruskan apa adanya", () => {
  const calls: O16AutosaveInput[] = [];
  const port: O16AutosavePort = createO11AutosavePort((input) => {
    calls.push(input);
    return { ok: true, message: "Tersimpan", sha256: "abc123", at: 1234 };
  });
  const out = port.save(autosaveInput());
  assert.equal(out.ok, true);
  assert.equal((out as { savedAt: number }).savedAt, 1234);
  assert.equal((out as { sha256?: string }).sha256, "abc123");
  assert.equal(calls.length, 1);
});

test("autosave: gagal tidak pernah mengaku tersimpan", () => {
  const port = createO11AutosavePort(() => ({ ok: false, message: "disk penuh" }));
  const out = port.save(autosaveInput());
  assert.equal(out.ok, false);
  assert.match((out as { error: string }).error, /disk penuh/);
});

test("autosave: asinkron belum selesai bukan sukses; setelah selesai hasil nyata dikenang", async () => {
  let finish!: (v: O11SaveOutcome) => void;
  let calls = 0;
  const port = createO11AutosavePort(() => {
    calls++;
    return new Promise<O11SaveOutcome>((r) => { finish = r; });
  });
  const first = port.save(autosaveInput(7));
  assert.equal(first.ok, false, "belum boleh mengaku tersimpan sebelum berkas terverifikasi");
  finish({ ok: true, message: "ok", sha256: "hash7", at: 70 });
  await port.whenIdle();
  const second = port.save(autosaveInput(7));
  assert.equal(second.ok, true);
  assert.equal((second as { sha256?: string }).sha256, "hash7");
  assert.equal(calls, 1, "penyimpanan yang sudah selesai tidak diulang");
});

test("autosave: kegagalan asinkron tetap gagal, bukan sukses", async () => {
  let finish!: (v: O11SaveOutcome) => void;
  const port = createO11AutosavePort(() => new Promise<O11SaveOutcome>((r) => { finish = r; }));
  assert.equal(port.save(autosaveInput(8)).ok, false);
  finish({ ok: false, message: "akses ditolak" });
  await port.whenIdle();
  const out = port.save(autosaveInput(8));
  assert.equal(out.ok, false);
  assert.match((out as { error: string }).error, /akses ditolak/);
});

// ---------- sesi O16 dua jendela lewat jembatan O12 ----------

function makeStore(p: Project) {
  let s = {
    projects: { [p.id]: p } as Record<string, Project>,
    order: [p.id],
    activeId: p.id as string | null,
    dirty: { [p.id]: 2 } as Record<string, number>,
    savedAt: {} as Record<string, number>,
    log: [] as unknown[],
    undo: [] as unknown[],
    redo: [] as unknown[],
  };
  return {
    get: () => s,
    set: (u: Partial<typeof s>) => { s = { ...s, ...u }; },
    state: () => s,
  };
}

interface SyncEnv {
  hub: Hub;
  shared: ReturnType<typeof createMemorySharedStore>;
  journal: ReturnType<typeof createMemoryJournalStore>;
  reducers: ReturnType<typeof createReducerRegistry>;
  statuses: O16Status[];
  conflicts: O16Conflict[];
  clock: { t: number };
}

const syncEnv = (): SyncEnv => ({
  hub: new Hub(),
  shared: createMemorySharedStore(),
  journal: createMemoryJournalStore(),
  reducers: createReducerRegistry({ "item/set": setItem }),
  statuses: [],
  conflicts: [],
  clock: { t: 1_000_000 },
});

interface Pair {
  a: ReturnType<typeof attachWindowO12Sync>;
  b: ReturnType<typeof attachWindowO12Sync>;
  storeA: ReturnType<typeof makeStore>;
  storeB: ReturnType<typeof makeStore>;
}

function pair(env: SyncEnv): Pair {
  const ta = createBroadcastTransportO12("tr.o12.o16.P-UJI", (n) => env.hub.make(n));
  const tb = createBroadcastTransportO12("tr.o12.o16.P-UJI", (n) => env.hub.make(n));
  const storeA = makeStore(project());
  const storeB = makeStore(project());
  const common = { projectId: "P-UJI", shared: env.shared, journal: env.journal, reducers: env.reducers, now: () => env.clock.t };
  const mk = (id: string, transport: typeof ta.transport, store: typeof storeA) =>
    attachWindowO12Sync({
      ...common, windowId: id, project: project(), transport,
      outbox: createMemoryOutboxStore(),
      mirror: (p) => mirrorProjectO12(store, p),
      onStatus: (s) => env.statuses.push(s),
      onConflict: (c) => env.conflicts.push(c),
    });
  return { a: mk("w1", ta.transport, storeA), b: mk("w2", tb.transport, storeB), storeA, storeB };
}

const hargaA = (p: Project) => p.items.find((i) => i.id === "a")!.price;

test("sesi: dua jendela O16 lewat jembatan O12 menyinkronkan edit dan mencerminkan ke store", () => {
  const env = syncEnv();
  const { a, b, storeA, storeB } = pair(env);
  assert.equal(a.handle.status().role, "authority");
  assert.equal(b.handle.status().role, "follower");
  const res = b.handle.submit({ label: "Ubah a", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2222 } } } });
  assert.equal(res.ok, true, res.reason);
  assert.equal(hargaA(a.handle.snapshot().project), 2222);
  assert.equal(hargaA(storeA.state().projects["P-UJI"]), 2222);
  assert.equal(hargaA(storeB.state().projects["P-UJI"]), 2222);
  assert.deepEqual(storeB.state().undo, [], "cermin tidak menambah riwayat undo lokal");
  assert.deepEqual(storeB.state().dirty, { "P-UJI": 2 }, "cermin tidak menaikkan dirty");
  a.close();
  b.close();
});

test("sesi: konflik target sama dilaporkan utuh ke callback, bukan ditimpa diam-diam", () => {
  const env = syncEnv();
  const { a, b } = pair(env);
  env.hub.autoFlush = false;
  b.handle.submit({ label: "Harga a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  a.handle.submit({ label: "Harga a 3000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 3000 } } } });
  env.hub.flush();
  assert.equal(hargaA(a.handle.snapshot().project), 3000);
  assert.equal(hargaA(b.handle.snapshot().project), 3000);
  assert.equal(env.conflicts.length >= 1, true);
  assert.equal(b.handle.outbox().parked.length, 1, "intent kalah disimpan, tidak dibuang");
  a.close();
  b.close();
});

test("sesi: status O16 dipublikasikan per proyek lewat store UI", () => {
  const env = syncEnv();
  const { a } = pair(env);
  assert.ok(env.statuses.length >= 1);
  assert.equal(env.statuses[env.statuses.length - 1].projectId, "P-UJI");
  a.close();
});

test("sesi: nilai konflik dipelihara di store UI O12", () => {
  assert.ok(windowO12SyncStore.get());
  const cur = windowO12SyncStore.get().conflicts;
  windowO12SyncStore.set({ conflicts: { ...cur, "P-UJI": [] } });
  assert.deepEqual(windowO12SyncStore.get().conflicts["P-UJI"], []);
});
