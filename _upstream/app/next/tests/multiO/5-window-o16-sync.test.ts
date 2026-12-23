// Uji O16 (A5) mesin sinkronisasi antarjendela: pemilihan otoritas tunggal, balapan
// edit (target sama/terpisah), ACK hilang, undo/redo terpadu, HSD, tutup/gabung ulang,
// pemulihan crash dan autosave tunggal. Jalankan dari app/next:
// node tests/run-report-group.mjs tests/multiO/5-window-o16-sync.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import ahspUniversalJson from "@/data/ahspUniversal.json";
import { RES_MAP, RESOURCES } from "@/data/master";
import { normalizeIdentityText, normalizeIdentityUnit } from "@/domain/catalogMatch";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";
import { o16Target, type O16Intent, type O16Message } from "@/domain/windowO16";
import { hsdReducer } from "@/domain/windowO16hsd";
import {
  createMemoryAutosavePort,
  createMemoryJournalStore,
  createMemoryOutboxStore,
  createMemorySharedStore,
  createReducerRegistry,
  createWindowO16,
  type O16Handle,
  type O16MemoryAutosavePort,
  type O16Options,
  type O16OutboxStore,
  type O16Reducer,
  type O16ReducerRegistry,
  type O16SharedStore,
  type O16Transport,
} from "@/state/windowO16";

// ---------- harness hub multi-jendela deterministik ----------

interface HubWindow {
  id: string;
  handler: ((m: O16Message) => void) | null;
}

class Hub {
  private wins = new Map<string, HubWindow>();
  private queue: { to: string; msg: O16Message }[] = [];
  sent: { from: string; msg: O16Message }[] = [];
  autoFlush = true;
  dropKinds = new Set<string>();

  connect(id: string): O16Transport {
    const w: HubWindow = { id, handler: null };
    this.wins.set(id, w);
    return {
      send: (msg) => {
        this.sent.push({ from: id, msg });
        for (const other of this.wins.values()) if (other.id !== id) this.queue.push({ to: other.id, msg });
        if (this.autoFlush) this.flush();
      },
      onMessage: (fn) => {
        w.handler = fn;
        return () => {
          if (w.handler === fn) w.handler = null;
        };
      },
    };
  }

  flush(): void {
    let guard = 0;
    while (this.queue.length) {
      if (++guard > 50000) throw new Error("Hub berputar tanpa henti");
      const { to, msg } = this.queue.shift()!;
      if (this.dropKinds.has(msg.kind)) continue;
      this.wins.get(to)?.handler?.(msg);
    }
  }

  sentOf(kind: string): O16Message[] {
    return this.sent.filter((s) => s.msg.kind === kind).map((s) => s.msg);
  }
}

const T0 = 1_000_000;

interface Env {
  hub: Hub;
  shared: O16SharedStore;
  journal: ReturnType<typeof createMemoryJournalStore>;
  autosave: O16MemoryAutosavePort;
  outboxes: Record<string, O16OutboxStore>;
  reducers: O16ReducerRegistry;
  initial: Project;
  clock: { t: number };
  handles: Record<string, O16Handle>;
}

const info = (name = "Proyek Uji O16"): ProjectInfo => ({
  name,
  lokasi: "",
  tahun: 2026,
  pemilik: "Uji",
  sumberHarga: "Sintetis",
  acuan: "Uji",
  overhead: 0,
  profit: 0,
  ppn: 11,
  durasi: 1,
  minggu: 0,
  luas: 0,
  lantai: 1,
});

const wi = (id: string, price = 1000): WorkItem => ({ id, level: 0, type: "item", name: `Item ${id}`, unit: "m3", qty: 1, price });

function project(items: WorkItem[] = [wi("a"), wi("b")]): Project {
  return { id: "P-UJI", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false };
}

const setItem: O16Reducer = (p, cmd) => {
  const payload = cmd.payload as { id?: unknown; patch?: unknown };
  if (typeof payload.id !== "string" || typeof payload.patch !== "object" || payload.patch === null)
    return { project: p, changed: false, reason: "payload item/set tidak sah" };
  const patch = payload.patch as Partial<WorkItem>;
  let changed = false;
  const items = p.items.map((it) => {
    if (it.id !== payload.id) return it;
    const next = { ...it, ...patch };
    changed = changed || JSON.stringify(next) !== JSON.stringify(it);
    return next;
  });
  return { project: changed ? { ...p, items } : p, changed, ...(changed ? {} : { reason: "Item tidak berubah" }) };
};

const setPrice: O16Reducer = (p, cmd) => {
  const payload = cmd.payload as { resourceId?: unknown; after?: unknown };
  if (typeof payload.resourceId !== "string" || typeof payload.after !== "number" || !Number.isFinite(payload.after) || payload.after < 0)
    return { project: p, changed: false, reason: "payload price/set tidak sah" };
  if ((p.priceOv ?? {})[payload.resourceId] === payload.after) return { project: p, changed: false, reason: "Harga sama" };
  return { project: { ...p, priceOv: { ...(p.priceOv ?? {}), [payload.resourceId]: payload.after } }, changed: true };
};

function makeEnv(initial: Project = project(), autoFlush = true): Env {
  const hub = new Hub();
  hub.autoFlush = autoFlush;
  return {
    hub,
    shared: createMemorySharedStore(),
    journal: createMemoryJournalStore(),
    autosave: createMemoryAutosavePort(),
    outboxes: {},
    reducers: createReducerRegistry({ "item/set": setItem, "price/set": setPrice, "hsd/apply": hsdReducer }),
    initial,
    clock: { t: T0 },
    handles: {},
  };
}

function open(env: Env, id: string, over: Partial<O16Options> = {}): O16Handle {
  const outbox = env.outboxes[id] ?? (env.outboxes[id] = createMemoryOutboxStore());
  const h = createWindowO16({
    projectId: "P-UJI",
    windowId: id,
    project: env.initial,
    transport: env.hub.connect(id),
    shared: env.shared,
    journal: env.journal,
    outbox,
    autosave: env.autosave,
    reducers: env.reducers,
    now: () => env.clock.t,
    ...over,
  });
  env.handles[id] = h;
  h.start();
  return h;
}
const advance = (env: Env, ms: number) => { env.clock.t += ms; };
const itemPrice = (h: O16Handle, id: string) => h.snapshot().project.items.find((i) => i.id === id)?.price;

// ---------- tes ----------

test("pemilihan otoritas tunggal untuk satu proyek", () => {
  const env = makeEnv();
  const ids = ["w1", "w2", "w3", "w4"];
  for (const id of ids) open(env, id);
  const roles = ids.map((id) => env.handles[id].status().role);
  assert.equal(roles.filter((r) => r === "authority").length, 1);
  assert.equal(roles.filter((r) => r === "follower").length, ids.length - 1);
  assert.equal(env.shared.read()?.lease.holder, "w1");
});

test("edit dari pengikut diterapkan otoritas lalu disiarkan ke semua jendela", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  const res = w2.submit({ label: "Ubah a", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(res.ok, true);
  assert.equal(w1.snapshot().revision, 1);
  assert.equal(w2.snapshot().revision, 1);
  assert.equal(itemPrice(w1, "a"), 2000);
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.equal(w2.status().pendingOutbox, 0);
  assert.equal(w1.status().unacked.includes("w2"), false);
});

test("balapan target terpisah: keduanya diterapkan (rebase), tidak ada yang hilang", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.autoFlush = false;
  w2.submit({ label: "Ubah b", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 3000 } } } });
  assert.equal(w1.submit({ label: "Ubah a", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } }).ok, true);
  env.hub.flush();
  assert.equal(w1.snapshot().revision, 2);
  assert.equal(w2.snapshot().revision, 2);
  assert.equal(itemPrice(w1, "a"), 2000);
  assert.equal(itemPrice(w1, "b"), 3000);
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.equal(itemPrice(w2, "b"), 3000);
  // commit kedua berbasis revisi lama → bukti jalur rebase
  const commits = env.hub.sentOf("commit") as Extract<O16Message, { kind: "commit" }>[];
  assert.equal(commits.length, 2);
  assert.equal(commits[1].baseRevision, 0);
});

test("balapan target sama: yang kalah jadi konflik utuh, proyek tidak tertimpa diam-diam", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.autoFlush = false;
  w2.submit({ label: "Harga b 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  w1.submit({ label: "Harga a 3000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 3000 } } } });
  env.hub.flush();
  assert.equal(itemPrice(w1, "a"), 3000);
  assert.equal(itemPrice(w2, "a"), 3000);
  assert.equal(w1.snapshot().revision, 1);
  const parked = w2.outbox().parked;
  assert.equal(parked.length, 1);
  assert.deepEqual((parked[0].command?.payload as { patch: { price: number } }).patch.price, 2000);
  const c = w2.conflicts()[0];
  assert.equal(c.code, "CONFLICT");
  assert.equal(c.incoming.opId, parked[0].opId);
  assert.deepEqual(c.overlapping, [o16Target("item", "a")]);
  assert.equal(w1.conflicts().length, 1);
});

test("konflik klaim harga: dua jendela mengubah sumber daya sama dari dasar sama", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.autoFlush = false;
  const cmd = (after: number) => ({ type: "price/set", payload: { resourceId: "R1", after } });
  w2.submit({ label: "Harga R1 2000", targets: [o16Target("price", "R1")], priceClaims: [{ resourceId: "R1", after: 2000 }], command: cmd(2000) });
  w1.submit({ label: "Harga R1 3000", targets: [o16Target("price", "R1")], priceClaims: [{ resourceId: "R1", after: 3000 }], command: cmd(3000) });
  env.hub.flush();
  assert.equal(w1.snapshot().project.priceOv?.R1, 3000);
  assert.equal(w2.snapshot().project.priceOv?.R1, 3000);
  const c = w2.conflicts()[0];
  assert.equal(c.priceConflicts.length, 1);
  assert.equal(c.priceConflicts[0].resourceId, "R1");
  assert.equal(c.priceConflicts[0].incoming, 2000);
  assert.equal(c.priceConflicts[0].current, 3000);
  assert.equal(w2.outbox().parked.length, 1);
});

test("HSD nyata: terapkan, undo, redo; konflik harga antarjendela terdeteksi", () => {
  const universal = ahspUniversalJson as unknown as { code: string; kind: "upah" | "bahan" | "alat"; name: string; unit: string; legacyId: string | null; ref: string }[];
  const norm = (s: string) => normalizeIdentityText(s);
  const normU = (s: string) => normalizeIdentityUnit(s);
  const ref = universal.find((e) => {
    if (!e.legacyId || !RES_MAP.get(e.legacyId)) return false;
    const sameRefs = universal.filter((x) => x.kind === e.kind && normU(x.unit) === normU(e.unit) && norm(x.name) === norm(e.name));
    const sameMasters = RESOURCES.filter((r) => r.kind === e.kind && normU(r.unit) === normU(e.unit) && norm(r.name) === norm(e.name));
    return sameRefs.length === 1 && sameMasters.length === 1;
  });
  assert.ok(ref, "Referensi universal yang dapat dipetakan tunggal tidak ditemukan");
  const resourceId = RES_MAP.get(ref!.legacyId!)!.id;
  const doc = (value: number) =>
    JSON.stringify({
      format: "TR-HSD/1",
      area: "3374",
      period: "Uji O16",
      rows: [{ code: ref!.code, kind: ref!.kind, name: ref!.name, unit: ref!.unit, value, sourceId: "tenaga:1" }],
    });
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  const r = w1.submitHsd({ text: doc(123456), label: "HSD awal" });
  assert.equal(r.ok, true, r.reason);
  assert.equal(w1.snapshot().project.priceOv?.[resourceId], 123456);
  assert.equal(w2.snapshot().project.priceOv?.[resourceId], 123456);
  assert.equal((w2.snapshot().project.priceTraces ?? []).length, 1);

  // undo harga HSD lintas jendela
  assert.equal(w2.undo().ok, true);
  assert.equal(w1.snapshot().project.priceOv?.[resourceId], undefined);
  assert.equal(w2.snapshot().project.priceOv?.[resourceId], undefined);

  // redo mengembalikan harga
  assert.equal(w2.redo().ok, true);
  assert.equal(w1.snapshot().project.priceOv?.[resourceId], 123456);
  assert.equal(w2.snapshot().project.priceOv?.[resourceId], 123456);

  // konflik harga HSD: dasar sama, nilai berbeda
  env.hub.autoFlush = false;
  const r2 = w2.submitHsd({ text: doc(111111) });
  assert.equal(r2.ok, true, r2.reason);
  const r3 = w1.submitHsd({ text: doc(222222) });
  assert.equal(r3.ok, true, r3.reason);
  env.hub.flush();
  assert.equal(w1.snapshot().project.priceOv?.[resourceId], 222222);
  assert.equal(w2.snapshot().project.priceOv?.[resourceId], 222222);
  const c = w2.conflicts()[0];
  assert.equal(c.priceConflicts[0]?.resourceId, resourceId);
  assert.equal(c.priceConflicts[0]?.incoming, 111111);
  assert.equal(c.priceConflicts[0]?.current, 222222);
});

test("kiriman ganda opId sama: diterapkan tepat sekali", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.autoFlush = false;
  w2.submit({ label: "Ubah a", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  const intent = w2.outbox().pending[0];
  assert.ok(intent);
  w1.receive(intent);
  w1.receive(intent);
  env.hub.flush();
  assert.equal(w1.snapshot().revision, 1);
  assert.equal(itemPrice(w1, "a"), 2000);
  assert.equal(w2.snapshot().revision, 1);
  assert.equal(w2.outbox().pending.length, 0);
  assert.equal(w2.conflicts().length, 0, "duplikat bukan konflik data");
});

test("ACK hilang: otoritas mengirim ulang delta, bukan menganggap terkirim", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.dropKinds.add("ack");
  w2.submit({ label: "Ubah a", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(w1.status().unacked.includes("w2"), true);
  const statesBefore = env.hub.sentOf("state").length;
  advance(env, 5000);
  w1.tick();
  const states = env.hub.sentOf("state") as Extract<O16Message, { kind: "state" }>[];
  assert.equal(states.length, statesBefore + 1);
  assert.equal(states.at(-1)?.targetWindowId, "w2");
  assert.equal(states.at(-1)?.mode, "delta");
  env.hub.dropKinds.delete("ack");
  advance(env, 5000);
  w1.tick();
  assert.deepEqual(w1.status().unacked, []);
});

test("undo/redo terpadu lintas jendela; edit baru membersihkan redo; undo basi ditolak", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  w2.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(w1.undo().ok, true);
  assert.equal(itemPrice(w1, "a"), 1000);
  assert.equal(itemPrice(w2, "a"), 1000);
  assert.equal(w2.redo().ok, true);
  assert.equal(itemPrice(w1, "a"), 2000);
  assert.equal(itemPrice(w2, "a"), 2000);

  // edit baru setelah undo → redo dibersihkan
  assert.equal(w1.undo().ok, true);
  w1.submit({ label: "b 5000", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 5000 } } } });
  const redo = w2.redo();
  assert.equal(redo.ok, true);
  assert.equal(w2.outbox().parked.length, 1);
  assert.equal(w2.conflicts().at(-1)?.code, "NO_HISTORY");
  assert.equal(itemPrice(w1, "a"), 1000, "redo basi tidak boleh membatalkan edit baru");

  // undo basi saat jendela lain mengedit lebih dulu
  env.hub.autoFlush = false;
  w2.undo();
  w1.submit({ label: "b 6000", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 6000 } } } });
  env.hub.flush();
  assert.equal(itemPrice(w1, "b"), 6000);
  assert.equal(w2.conflicts().at(-1)?.code, "STALE");
});

test("tutup lalu gabung ulang: intent tertunda dikirim ulang dengan opId sama, tepat sekali", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.autoFlush = false;
  w2.submit({ label: "Ubah a", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  const opId = w2.outbox().pending[0].opId;
  w2.close();
  env.hub.flush(); // intent sampai otoritas, commit ke w2 diabaikan (jendela tertutup), bye diproses
  assert.equal(w1.snapshot().revision, 1);
  assert.equal(itemPrice(w1, "a"), 2000);
  const before = w2.snapshot();
  open(env, "w2", { project: before.project, revision: before.revision, epoch: before.epoch });
  env.hub.flush();
  assert.equal(w1.snapshot().revision, 1, "kiriman ulang tidak menambah revisi");
  assert.equal(env.handles.w2.snapshot().revision, 1);
  assert.equal(itemPrice(env.handles.w2, "a"), 2000);
  assert.equal(env.handles.w2.outbox().pending.length, 0);
  const dup = env.hub.sentOf("reject") as Extract<O16Message, { kind: "reject" }>[];
  assert.equal(dup.some((r) => r.opId === opId && r.code === "DUPLICATE"), true);
});

test("crash otoritas: jurnal lengkap diputar ulang, ekor robek dipotong, undo tak terpulihkan dilaporkan", () => {
  // A: jurnal lengkap tanpa autosave
  const a = makeEnv();
  const wa = open(a, "w1");
  wa.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  wa.submit({ label: "b 3000", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 3000 } } } });
  assert.equal(a.journal.current()?.entries.length, 2);
  advance(a, 20000);
  const wa2 = open(a, "w2");
  assert.equal(wa2.status().role, "authority");
  assert.equal(wa2.snapshot().revision, 2);
  assert.equal(itemPrice(wa2, "a"), 2000);
  assert.equal(itemPrice(wa2, "b"), 3000);
  assert.equal(wa2.autosaveNow().ok, true);
  assert.equal(a.journal.current()?.entries.length, 0);
  assert.equal(a.journal.current()?.baseRevision, 2);

  // B: ekor robek setelah autosave
  const b = makeEnv();
  const wb = open(b, "w1");
  wb.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(wb.autosaveNow().ok, true);
  wb.submit({ label: "a 2500", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2500 } } } });
  const j = b.journal.current();
  assert.ok(j && j.entries.length === 1);
  const torn = { ...j!, entries: [{ ...j!.entries[0], checksum: "deadbeef" }] };
  b.journal.save(torn);
  advance(b, 20000);
  const wb2 = open(b, "w2");
  assert.equal(wb2.snapshot().revision, 1);
  assert.equal(itemPrice(wb2, "a"), 2000);
  assert.match(wb2.status().lastError ?? "", /robek|dipotong|rusak/i);

  // C: undo di bawah dasar snapshot tidak dapat diputar ulang → pending, bukan dibuang
  const c = makeEnv();
  const wc = open(c, "w1");
  wc.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(wc.autosaveNow().ok, true);
  assert.equal(wc.undo().ok, true);
  assert.equal(c.journal.current()?.entries.length, 1);
  advance(c, 20000);
  const wc2 = open(c, "w2");
  assert.equal(wc2.snapshot().revision, 1);
  assert.equal(itemPrice(wc2, "a"), 2000);
  assert.match(wc2.status().lastError ?? "", /tidak dapat diputar ulang/i);
  assert.equal(c.journal.current()?.pending?.length, 1);
});

test("autosave tunggal: hanya pemegang lease, tanpa tumpang tindih, gagal tidak menaikkan savedRevision", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  assert.equal(w2.autosaveNow().ran, false);
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  const first = w1.autosaveNow();
  assert.equal(first.ran, true);
  assert.equal(first.ok, true);
  assert.equal(w1.status().savedRevision, 1);
  assert.equal(env.autosave.calls(), 1);
  assert.equal(w1.autosaveNow().ran, false, "tidak ada perubahan baru");
  assert.equal(env.autosave.calls(), 1);

  w1.submit({ label: "a 2500", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2500 } } } });
  advance(env, 1500);
  env.autosave.failNext("disk penuh");
  const failed = w1.autosaveNow();
  assert.equal(failed.ran, true);
  assert.equal(failed.ok, false);
  assert.equal(w1.status().savedRevision, 1, "gagal tulis tidak boleh diklaim tersimpan");
  assert.equal(w1.autosaveNow().ran, false, "backoff setelah gagal");
  advance(env, 2500);
  const retry = w1.autosaveNow();
  assert.equal(retry.ok, true);
  assert.equal(w1.status().savedRevision, 2);
  assert.equal(env.autosave.calls(), 3);
});

test("pemimpin crash: lease kedaluwarsa, pengikut mengambil alih epoch baru, yang lama menyerah", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  assert.equal(w1.status().role, "authority");
  advance(env, 20000);
  w2.tick();
  assert.equal(w2.status().role, "authority");
  assert.equal(w1.status().role, "follower");
  assert.equal(env.shared.read()?.lease.holder, "w2");
  assert.equal(env.shared.read()?.lease.epoch, 2);
  assert.equal(w1.autosaveNow().ran, false);
  w2.submit({ label: "b 9000", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 9000 } } } });
  assert.equal(itemPrice(w1, "b"), 9000);
});

test("gabung ulang tertinggal jauh: snapshot penuh menggantikan delta yang tidak mungkin", () => {
  const env = makeEnv();
  const w1 = open(env, "w1", { maxDelta: 1 });
  const w2 = open(env, "w2");
  w2.stop();
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  w1.submit({ label: "b 3000", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 3000 } } } });
  w2.rejoin();
  assert.equal(w2.snapshot().revision, 2);
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.equal(itemPrice(w2, "b"), 3000);
});

test("intent ditolak diparkir (tidak hilang), bertahan saat jendela dibuka ulang, lalu dapat diulang", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.autoFlush = false;
  w2.submit({ label: "Harga b 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  w1.submit({ label: "Harga a 3000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 3000 } } } });
  env.hub.flush();
  const parked = w2.outbox().parked[0];
  assert.ok(parked);
  const before = w2.snapshot();
  w2.close();
  const w2b = open(env, "w2", { project: before.project, revision: before.revision, epoch: before.epoch });
  assert.equal(w2b.outbox().parked.length, 1, "intent parkir tidak boleh dibuang saat buka ulang");
  env.hub.autoFlush = true;
  env.hub.flush();
  // Batalkan edit yang menang, lalu coba ulang intent parkir.
  assert.equal(w1.undo().ok, true);
  assert.equal(itemPrice(w1, "a"), 1000);
  const retry = w2b.retryParked(parked.opId);
  assert.equal(retry.ok, true);
  assert.equal(itemPrice(w1, "a"), 2000);
  assert.equal(w2b.outbox().parked.length, 0);
});

test("pemulihan tidak menurunkan salinan lokal yang lebih baru dari jurnal", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(env.journal.current()?.entries.length, 1);
  advance(env, 20000);
  // Salinan lokal jendela ini lebih baru (mis. sesi sebelumnya sempat maju tanpa jurnal tertulis).
  const newer: Project = { ...env.initial, items: env.initial.items.map((it) => (it.id === "a" ? { ...it, price: 9999 } : it)) };
  const w2 = open(env, "w2", { project: newer, revision: 5 });
  assert.equal(w2.status().role, "authority");
  assert.equal(w2.snapshot().revision, 5);
  assert.equal(itemPrice(w2, "a"), 9999);
  assert.match(w2.status().lastError ?? "", /lebih lama dari salinan lokal/);
  assert.equal(env.journal.current()?.pending?.length, 1, "entri jurnal lama dipertahankan sebagai pending");
});

test("intent dari jendela tertinggal di luar riwayat ditolak STALE dan dicatat sebagai konflik", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(w1.autosaveNow().ok, true); // dasar jurnal = 1
  env.hub.autoFlush = false;
  // Intent dari revisi 0 (di luar riwayat yang dipertahankan otoritas) dikirim terlambat.
  const stale: O16Intent = {
    protocol: 1,
    kind: "intent",
    projectId: "P-UJI",
    windowId: "w2",
    opId: "O16:w2:1:9",
    baseRevision: 0,
    intent: "edit",
    label: "Basi",
    targets: [o16Target("item", "b")],
    command: { type: "item/set", payload: { id: "b", patch: { price: 777 } } },
    at: T0,
  };
  w2.receive(stale); // melalui transport nyata, semua jendela menerima; w2 hanya meneruskan
  w1.receive(stale);
  env.hub.flush();
  assert.equal(itemPrice(w1, "b"), 1000);
  const reject = (env.hub.sentOf("reject") as Extract<O16Message, { kind: "reject" }>[]).at(-1);
  assert.equal(reject?.code, "STALE");
  assert.equal(w2.conflicts().at(-1)?.code, "STALE");
  assert.equal(w2.conflicts().at(-1)?.incoming.opId, stale.opId);
});

// ---------- regresi temuan QA independen A9 (audit-16) ----------

test("regresi O9-04/O9-07: split-brain mempertahankan kedua edit dan revisi jurnal unik", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.dropKinds.add("lease");
  env.hub.dropKinds.add("welcome");
  env.hub.dropKinds.add("commit");
  advance(env, 20000);
  w2.tick(); // epoch 2 tanpa diketahui w1
  w2.submit({ label: "b 3000", targets: [o16Target("item", "b")], command: { type: "item/set", payload: { id: "b", patch: { price: 3000 } } } });
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(w1.snapshot().revision, 1);
  assert.equal(w2.snapshot().revision, 1);
  env.hub.dropKinds.clear();
  w1.tick(); // menyerah pada lease epoch 2, hello memicu rekonsiliasi
  env.hub.flush();
  assert.equal(w1.status().role, "follower");
  assert.equal(w2.status().role, "authority");
  for (const h of [w1, w2]) {
    assert.equal(itemPrice(h, "a"), 2000, "edit a dari otoritas lama dipertahankan");
    assert.equal(itemPrice(h, "b"), 3000, "edit b dari otoritas baru dipertahankan");
  }
  const revs = (env.journal.current()?.entries ?? []).map((e) => e.revision);
  assert.equal(new Set(revs).size, revs.length, "tidak ada revisi jurnal ganda");
});

test("regresi O9-06: ACK setelah demosi tidak membuat otoritas sah menyerah", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const w2 = open(env, "w2");
  env.hub.dropKinds.add("lease");
  env.hub.dropKinds.add("welcome");
  advance(env, 20000);
  w2.tick();
  assert.equal(w2.status().role, "authority");
  assert.equal(w1.status().role, "authority", "w1 belum tahu");
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  env.hub.dropKinds.clear();
  w1.tick(); // melihat lease epoch 2 dan menyerah; retry ACK tidak boleh mengaku otoritas
  assert.equal(w1.status().role, "follower");
  assert.equal(w2.status().role, "authority", "otoritas sah tidak ikut menyerah");
});

test("regresi O9-08: opId baru setelah buka ulang tidak bentrok dengan jurnal lama", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  w1.close();
  const s = w1.snapshot();
  const w1b = open(env, "w1", { project: s.project, revision: s.revision, epoch: s.epoch });
  const lama = new Set((env.journal.current()?.entries ?? []).map((e) => e.opId));
  const undo = w1b.undo();
  assert.equal(undo.ok, true);
  assert.equal(lama.has(undo.opId ?? ""), false, "opId undo tidak boleh sama dengan jurnal lama");
  assert.equal(itemPrice(w1b, "a"), 1000, "undo benar-benar diterapkan");
});

test("regresi O9-10: entri jurnal setelah kerusakan tengah disimpan pending, bukan dibuang", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  const setA = (price: number) => w1.submit({ label: `a ${price}`, targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price } } } });
  setA(2000);
  setA(3000);
  setA(4000);
  const j = env.journal.current()!;
  assert.equal(j.entries.length, 3);
  env.journal.save({ ...j, entries: j.entries.map((e, i) => (i === 1 ? { ...e, label: "diubah" } : e)) });
  advance(env, 20000);
  const w2 = open(env, "w2");
  assert.equal(w2.status().role, "authority");
  assert.equal(w2.snapshot().revision, 1, "hanya prefiks sah yang diputar");
  assert.match(w2.status().lastError ?? "", /Jurnal rusak/);
  assert.equal(env.journal.current()?.pending?.length, 2, "dua entri setelah kerusakan dipertahankan");
});

test("regresi UAT03-JOURNAL: peringatan ekor robek tetap terlihat setelah welcome otoritas lama diterima berulang", () => {
  const env = makeEnv();
  const w1 = open(env, "w1");
  w1.submit({ label: "a 2000", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2000 } } } });
  assert.equal(w1.autosaveNow().ok, true);
  w1.submit({ label: "a 2500", targets: [o16Target("item", "a")], command: { type: "item/set", payload: { id: "a", patch: { price: 2500 } } } });
  const j = env.journal.current();
  assert.ok(j && j.entries.length === 1);
  env.journal.save({ ...j!, entries: [{ ...j!.entries[0], checksum: "deadbeef" }] });
  advance(env, 20000);
  const w2 = open(env, "w2");
  assert.equal(w2.status().role, "authority");
  assert.equal(w2.snapshot().revision, 1, "hanya prefiks sah yang diputar, tepat sekali");
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.match(w2.status().lastError ?? "", /Jurnal rusak/);
  assert.match(w2.status().lastError ?? "", /robek/);
  assert.equal(env.journal.current()?.entries.length, 0, "ekor robek tidak ditambahkan kembali sebagai entri aktif");

  // Welcome dari otoritas dengan epoch lebih tinggi (demosi sah) tetapi
  // revisi lebih lama dari salinan lokal hasil pemulihan. Sebelum perbaikan,
  // pesan "salinan lokal lebih maju" di jalur ini menimpa lastError sehingga
  // peringatan ekor robek (yang tidak tersisa sebagai pending) hilang.
  const welcomeLama: O16Message = { protocol: 1, kind: "welcome", projectId: "P-UJI", authorityId: "w1", epoch: 99, revision: 0, at: env.clock.t };
  w2.receive(welcomeLama);
  assert.equal(w2.snapshot().revision, 1, "salinan lokal yang lebih baru tidak ditimpa welcome lama");
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.match(w2.status().lastError ?? "", /Jurnal rusak/);
  assert.match(w2.status().lastError ?? "", /robek/);
  assert.match(w2.status().lastError ?? "", /Salinan lokal \(revisi 1\) lebih maju dari otoritas w1 \(revisi 0\)/);
  assert.equal(env.journal.current()?.entries.length, 0, "ekor robek tetap tidak menjadi entri aktif setelah welcome");

  const helloSetelahWelcomePertama = env.hub.sentOf("hello").length;
  w2.receive(welcomeLama);
  env.hub.flush();
  assert.equal(env.hub.sentOf("hello").length, helloSetelahWelcomePertama, "welcome sama yang diterima berulang tidak memicu hello baru");
  assert.equal(w2.snapshot().revision, 1);
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.match(w2.status().lastError ?? "", /Jurnal rusak/);
  assert.match(w2.status().lastError ?? "", /Salinan lokal \(revisi 1\) lebih maju/);

  // Pemulihan kedua lewat pengambilan alih lagi harus idempoten: revisi dan
  // isi tidak berubah, ekor robek tidak muncul kembali sebagai entri aktif,
  // dan kedua peringatan tetap terlihat.
  advance(env, 20000);
  w2.tick();
  assert.equal(w2.status().role, "authority");
  assert.equal(w2.snapshot().revision, 1);
  assert.equal(itemPrice(w2, "a"), 2000);
  assert.match(w2.status().lastError ?? "", /Jurnal rusak/);
  assert.match(w2.status().lastError ?? "", /robek/);
  assert.match(w2.status().lastError ?? "", /Salinan lokal \(revisi 1\) lebih maju/);
  assert.equal(env.journal.current()?.entries.length, 0);
});
