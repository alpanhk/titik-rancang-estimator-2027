// Uji A1 (O1/O9 inti) — state multi: mutateMulti, kunci, undo, serialize/validate skema 7,
// duplikat, dan performa dasar. Jalankan dari app/next:
// node tests/run-report-group.mjs tests/multiO/1-state.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MULTI_SCHEMA,
  addNode,
  enableMulti,
  listSheets,
  moveNode,
  replaceSheet,
  switchSheet,
  updateNode,
  validateMulti,
  type MultiNode,
} from "@/domain/multiO";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";
import {
  MAX_SCHEMA,
  SCHEMA,
  duplicateProject,
  getProject,
  multiBlockStore,
  mutate,
  mutateMulti,
  projectStore,
  redo,
  serializeProjectPayload,
  undo,
  validateImported,
} from "@/state/project";

const info = (name = "Proyek Uji"): ProjectInfo => ({
  name,
  lokasi: "",
  tahun: 2026,
  pemilik: "",
  sumberHarga: "",
  acuan: "",
  overhead: 0,
  profit: 0,
  ppn: 11,
  durasi: 10,
  minggu: 0,
  luas: 0,
  lantai: 1,
});

const wi = (id: string, price = 1000, qty = 1): WorkItem => ({
  id,
  level: 0,
  type: "item",
  name: `Item ${id}`,
  unit: "m²",
  qty,
  price,
});

function proj(items: WorkItem[] = [], extra: Partial<Project> = {}): Project {
  return { id: "P-UJI", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra };
}

function install(p: Project): Project {
  projectStore.set({
    projects: { [p.id]: p },
    order: [p.id],
    activeId: p.id,
    dirty: {},
    savedAt: {},
    log: [],
    undo: [],
    redo: [],
  });
  const cur = getProject();
  assert.ok(cur);
  return cur;
}

/** Multi 5 node: MN-1(aktif, 1 item) → L1(3604) → G1 → R2(2 item), R3(aktif setelah switch). */
function buildMulti(): Project {
  let p = enableMulti(proj([wi("a1", 100)]), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "3604" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Struktur" });
  p = replaceSheet(p, "R2", { ...proj([wi("b1", 200), wi("b2", 300)]), id: p.id, info: p.info });
  p = addNode(p, { id: "R3", parentId: "G1", kind: "rab", name: "MEP" });
  return switchSheet(p, "R3");
}

test("navigasi tab lewat mutateMulti: isi bertukar, tanpa undo/dirty/log", () => {
  const m = install(buildMulti());
  assert.equal(m.multiRab?.activeId, "R3");
  const before = projectStore.get();
  assert.equal(mutateMulti("Buka R2", (p) => switchSheet(p, "R2")), true);
  const s = projectStore.get();
  const cur = getProject();
  assert.ok(cur);
  assert.equal(cur.multiRab?.activeId, "R2");
  assert.deepEqual(cur.items.map((i) => i.id), ["b1", "b2"]);
  assert.deepEqual(cur.multiRab?.sheets["R3"].items, []);
  assert.deepEqual(cur.multiRab?.sheets["MN-1"].items.map((i) => i.id), ["a1"]);
  assert.equal(cur.multiRab?.sheets["R2"], undefined);
  assert.equal(s.undo.length, before.undo.length);
  assert.equal(s.dirty[cur.id], undefined);
  assert.equal(s.log.length, before.log.length);
  assert.equal(undo(), null); // tidak ada langkah undo untuk kunjungan tab
});

test("kunci: mutate ditolak, buka kunci lewat mutateMulti, lalu edit jalan", () => {
  let m = install(buildMulti());
  assert.equal(mutateMulti("Kunci sheet", (p) => updateNode(p, p.multiRab?.activeId ?? "", { locked: true })), true);
  const before = getProject();
  assert.ok(before);
  assert.equal(mutate("Ubah harga", (p) => ({ ...p, items: p.items.map((it) => ({ ...it, price: 9 })) })), false);
  assert.equal(getProject(), before); // tidak ada perubahan
  assert.match(multiBlockStore.get().reason ?? "", /terkunci/);
  // navigasi ke sheet lain tetap boleh walau sheet aktif terkunci
  assert.equal(mutateMulti("Pindah tab", (p) => switchSheet(p, "MN-1")), true);
  // buka kunci R3 (nonaktif sekarang)
  assert.equal(mutateMulti("Buka kunci", (p) => updateNode(p, "R3", { locked: false })), true);
  // edit sheet aktif (MN-1 tidak terkunci)
  assert.equal(mutate("Ubah harga", (p) => ({ ...p, items: p.items.map((it) => ({ ...it, price: 9 })) })), true);
  m = getProject() as Project;
  assert.equal(m.items[0].price, 9);
});

test("transaksi pohon: satu undo, redo mengembalikan; navigasi tidak menimpa redo", () => {
  install(buildMulti());
  assert.equal(mutateMulti("Ganti nama R2", (p) => updateNode(p, "R2", { name: "R2 baru" })), true);
  assert.equal(projectStore.get().undo.length, 1);
  assert.equal(projectStore.get().dirty["P-UJI"], 1);
  assert.equal(undo(), "Ganti nama R2");
  assert.equal(getProject()?.multiRab?.nodes.find((n) => n.id === "R2")?.name, "Struktur");
  assert.equal(redo(), "Ganti nama R2");
  assert.equal(getProject()?.multiRab?.nodes.find((n) => n.id === "R2")?.name, "R2 baru");
  // navigasi tidak membersihkan tumpukan redo
  mutateMulti("Buka R2", (p) => switchSheet(p, "R2"));
  assert.equal(undo(), "Ganti nama R2");
});

test("mutateMulti atomik: hasil tidak sah atau fn melempar tidak mengubah state", () => {
  const m = install(buildMulti());
  const ok = mutateMulti("Node ganda", (p) => ({
    ...p,
    multiRab: { ...p.multiRab!, nodes: [...p.multiRab!.nodes, { id: "MN-1", parentId: null, kind: "rab", name: "dup" }] },
  }));
  assert.equal(ok, false);
  assert.equal(getProject(), m);
  assert.match(multiBlockStore.get().reason ?? "", /ganda/);
  assert.equal(
    mutateMulti("Lempar", () => {
      throw new Error("ditolak uji");
    }),
    false,
  );
  assert.match(multiBlockStore.get().reason ?? "", /ditolak uji/);
  const { multiRab: _drop, ...tanpaMulti } = m;
  void _drop;
  assert.equal(mutateMulti("Hapus multi", () => tanpaMulti), false);
  assert.match(multiBlockStore.get().reason ?? "", /tidak boleh menghapus/);
});

test("JSON roundtrip multi: skema 7, semua sheet & item utuh, aktif tidak dobel", () => {
  const m = buildMulti();
  const payload = JSON.parse(serializeProjectPayload(m)) as { schema: number; project: Project };
  assert.equal(payload.schema, MULTI_SCHEMA);
  const v = validateImported(payload);
  assert.ok(typeof v !== "string", typeof v === "string" ? v : "");
  if (typeof v === "string") return;
  const q = v.project;
  assert.deepEqual(validateMulti(q), []);
  assert.equal(q.info.schema, MULTI_SCHEMA);
  assert.equal(q.multiRab?.activeId, "R3");
  assert.deepEqual(q.multiRab?.nodes.map((n) => n.id), ["MN-1", "L1", "G1", "R2", "R3"]);
  assert.deepEqual(q.items, []);
  assert.deepEqual(q.multiRab?.sheets["MN-1"].items.map((i) => i.id), ["a1"]);
  assert.deepEqual(q.multiRab?.sheets["R2"].items.map((i) => i.id), ["b1", "b2"]);
  assert.equal(q.multiRab?.sheets["R3"], undefined);
  for (const sh of Object.values(q.multiRab?.sheets ?? {})) {
    assert.equal(sh.multiRab, undefined);
    assert.equal(sh.id, q.id);
  }
  // urutan sheet = urutan pohon, jumlah = RAB nonaktif + aktif
  assert.equal(listSheets(q).length, 3);
});

test("berkas lama tanpa multi tetap skema 6 dan perilaku tunggal", () => {
  const legacy = proj([wi("a"), wi("b")]);
  const payload = JSON.parse(serializeProjectPayload(legacy)) as { schema: number; project: Project };
  assert.equal(payload.schema, SCHEMA);
  const v = validateImported(payload);
  assert.ok(typeof v !== "string", typeof v === "string" ? v : "");
  if (typeof v === "string") return;
  assert.equal(v.project.multiRab, undefined);
  assert.equal(v.project.items.length, 2);
  assert.equal(listSheets(v.project).length, 1);
});

test("gerbang skema: multi wajib skema 7; skema 7 tanpa multi, skema masa depan, multi bersarang, activeId rusak ditolak", () => {
  const legacy = proj([wi("a")]);
  const multiPayload = () => JSON.parse(serializeProjectPayload(buildMulti())) as { schema?: number; project: Project };
  const legacyPayload = () => JSON.parse(serializeProjectPayload(legacy)) as { schema?: number; project: Project };
  const msg = (x: unknown) => {
    const r = validateImported(x);
    assert.equal(typeof r, "string");
    return r as string;
  };
  let x = multiPayload();
  x.schema = SCHEMA;
  x.project.info.schema = SCHEMA;
  assert.match(msg(x), /hanya boleh dibuka dari berkas skema 7/);
  x = multiPayload();
  delete x.schema;
  assert.match(msg(x), /hanya boleh dibuka dari berkas skema 7/);
  x = legacyPayload();
  x.schema = MULTI_SCHEMA;
  assert.match(msg(x), /tidak berisi data multi/);
  x = legacyPayload();
  x.schema = MAX_SCHEMA + 1;
  assert.match(msg(x), /lebih baru/);
  x = multiPayload();
  x.project.multiRab!.sheets["R2"].multiRab = { version: 1, activeId: "X", nodes: [], sheets: {} };
  assert.match(msg(x), /bersarang/);
  x = multiPayload();
  x.project.multiRab!.activeId = "TIDAK-ADA";
  assert.match(msg(x), /activeId/);
  x = multiPayload();
  x.project.multiRab!.nodes.push({ ...x.project.multiRab!.nodes[0] });
  assert.match(msg(x), /ganda/);
  x = multiPayload();
  x.project.multiRab!.nodes[1].parentId = "HILANG";
  assert.match(msg(x), /yatim/);
  x = multiPayload();
  x.project.multiRab!.nodes[1].area = "36";
  assert.match(msg(x), /empat digit/);
});

test("duplikat proyek multi: id item baru per sheet, identitas baru, sumber utuh", () => {
  const m = install(switchSheet(buildMulti(), "R2"));
  const snapshot = JSON.stringify(m);
  const nid = duplicateProject(m.id);
  assert.ok(nid);
  const np = projectStore.get().projects[nid];
  assert.ok(np);
  assert.notEqual(np.id, m.id);
  assert.deepEqual(validateMulti(np), []);
  assert.equal(np.multiRab?.activeId, "R2");
  assert.equal(np.multiRab?.sheets["MN-1"].id, nid);
  assert.equal(np.multiRab?.sheets["MN-1"].info.name, np.info.name);
  assert.ok(np.multiRab?.sheets["MN-1"].items.every((it) => it.id.startsWith(`${nid}-`)));
  assert.ok(np.multiRab?.sheets["R3"]);
  assert.equal(np.items.length, 2);
  assert.ok(np.items.every((it, i) => it.id !== m.items[i].id));
  assert.equal(JSON.stringify(m), snapshot); // sumber tidak berubah
});

test("performa dasar: 50 lokasi, 500 gedung, 1000 sheet, 100.000 item", () => {
  const mkItems = (prefix: string, n: number): WorkItem[] =>
    Array.from({ length: n }, (_, i) => ({ id: `${prefix}-${i}`, level: 0, type: "item", name: `Pekerjaan ${prefix} ${i}`, unit: "m²", qty: 2, price: 100000 + i }));
  const nodes: MultiNode[] = [{ id: "MN-1", parentId: null, kind: "rab", name: "RAB aktif" }];
  const sheets: Record<string, Project> = {};
  let rab = 0;
  for (let l = 0; l < 50; l++) {
    const lid = `L-${l}`;
    nodes.push({ id: lid, parentId: null, kind: "lokasi", name: `Lokasi ${l}`, area: String(3600 + (l % 10)).padStart(4, "0") });
    for (let g = 0; g < 10; g++) {
      const gid = `G-${l}-${g}`;
      nodes.push({ id: gid, parentId: lid, kind: "gedung", name: `Gedung ${l}-${g}` });
      for (let r = 0; r < 2; r++) {
        const rid = `R-${l}-${g}-${r}`;
        rab++;
        nodes.push({ id: rid, parentId: gid, kind: "rab", name: `RAB ${rid}` });
        sheets[rid] = { ...proj(mkItems(rid, 100)), info: info("Proyek Uji") };
      }
    }
  }
  assert.equal(rab, 1000);
  const m: Project = { ...proj(mkItems("AKTIF", 100)), multiRab: { version: 1, activeId: "MN-1", nodes, sheets } };
  assert.equal(m.items.length + Object.values(sheets).reduce((s, x) => s + x.items.length, 0), 100100);
  assert.deepEqual(validateMulti(m), []);

  const t0 = performance.now();
  const ls = listSheets(m);
  const tList = performance.now() - t0;
  assert.equal(ls.length, 1001);

  const t1 = performance.now();
  const s1 = switchSheet(m, "R-0-0-0");
  const tSwitch = performance.now() - t1;
  assert.equal(s1.multiRab?.activeId, "R-0-0-0");
  assert.equal(s1.items.length, 100);

  const t2 = performance.now();
  const back = switchSheet(s1, "MN-1");
  const tBack = performance.now() - t2;
  assert.equal(back.multiRab?.activeId, "MN-1");

  const t3 = performance.now();
  const moved = moveNode(m, "G-0-1", "L-0", 0);
  const tMove = performance.now() - t3;
  assert.equal(moved.multiRab?.nodes.find((n) => n.id === "G-0-1")?.parentId, "L-0");

  const t4 = performance.now();
  validateMulti(m);
  const tVal = performance.now() - t4;

  console.log(`[perf multi] listSheets=${tList.toFixed(1)}ms switch=${tSwitch.toFixed(1)}ms switchBalik=${tBack.toFixed(1)}ms move=${tMove.toFixed(1)}ms validate=${tVal.toFixed(1)}ms`);
  assert.ok(tList < 200, `listSheets ${tList.toFixed(1)}ms`);
  assert.ok(tSwitch < 200, `switch ${tSwitch.toFixed(1)}ms`);
  assert.ok(tBack < 200, `switch balik ${tBack.toFixed(1)}ms`);
  assert.ok(tMove < 200, `move ${tMove.toFixed(1)}ms`);
  assert.ok(tVal < 1000, `validate ${tVal.toFixed(1)}ms`);
});
