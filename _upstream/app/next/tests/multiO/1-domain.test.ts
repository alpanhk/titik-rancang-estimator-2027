// Uji A1 (O1) — kontrak domain multiO: CRUD pohon, area, kunci, validasi, siklus.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/1-domain.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MULTI_SCHEMA,
  addNode,
  areaOf,
  enableMulti,
  listSheets,
  lockedO,
  moveNode,
  removeNode,
  replaceSheet,
  switchSheet,
  updateNode,
  validateMulti,
  type MultiNode,
  type MultiRab,
} from "@/domain/multiO";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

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

const multi = (p: Project): MultiRab => {
  const m = p.multiRab;
  assert.ok(m, "multiRab harus ada");
  return m;
};
const kids = (p: Project, parent: string | null) => multi(p).nodes.filter((n) => n.parentId === parent).map((n) => n.id);
const node = (p: Project, id: string): MultiNode => {
  const n = multi(p).nodes.find((x) => x.id === id);
  assert.ok(n, `node ${id}`);
  return n;
};

test("proyek tunggal lama tetap persis perilaku 02 (tanpa multi)", () => {
  const p = proj([wi("a")]);
  assert.equal(p.multiRab, undefined);
  assert.deepEqual(validateMulti(p), []);
  assert.equal(areaOf(p, "apa saja"), "");
  assert.equal(lockedO(p, "apa saja"), false);
  assert.equal(switchSheet(p, p.id), p);
  assert.throws(() => switchSheet(p, "L-AIN"), /tunggal/);
  const ls = listSheets(p);
  assert.equal(ls.length, 1);
  assert.equal(ls[0].node.id, p.id);
  assert.equal(ls[0].node.kind, "rab");
  assert.equal(ls[0].project, p);
});

test("enableMulti mengaktifkan satu RAB aktif, idempoten, tidak mengubah isi", () => {
  const p = proj([wi("a")]);
  const m = enableMulti(p, "  RAB Utama  ");
  assert.equal(m.info.schema, MULTI_SCHEMA);
  assert.equal(m.items, p.items); // isi tidak disalin/diubah
  const mr = multi(m);
  assert.deepEqual(Object.keys(mr.sheets), []);
  assert.equal(mr.activeId, "MN-1");
  assert.equal(mr.nodes.length, 1);
  assert.equal(mr.nodes[0].name, "RAB Utama");
  assert.equal(mr.nodes[0].parentId, null);
  assert.equal(enableMulti(m, "lain"), m); // idempoten
  assert.equal(listSheets(m).length, 1);
  // nama kosong jatuh ke nama proyek
  assert.equal(multi(enableMulti(proj())).nodes[0].name, "Proyek Uji");
});

test("addNode: lokasi/gedung/RAB, urutan saudara, area warisan, sheet terpisah", () => {
  let p = enableMulti(proj([wi("a")]), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "3604" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Struktur" });
  p = addNode(p, { id: "R3", parentId: "G1", kind: "rab", name: "MEP" });
  assert.deepEqual(kids(p, null), ["MN-1", "L1"]);
  assert.deepEqual(kids(p, "L1"), ["G1"]);
  assert.deepEqual(kids(p, "G1"), ["R2", "R3"]);
  assert.deepEqual(listSheets(p).map((s) => s.node.name), ["RAB Utama", "Struktur", "MEP"]);
  assert.equal(areaOf(p, "R2"), "3604");
  assert.equal(areaOf(p, "G1"), "3604");
  const sh = multi(p).sheets["R2"];
  assert.equal(sh.id, p.id);
  assert.equal(sh.multiRab, undefined);
  assert.equal(sh.items.length, 0);
  assert.equal(multi(p).activeId, "MN-1"); // RAB baru tidak mencuri tab aktif
  // batasi ke subtree
  assert.deepEqual(listSheets(p, "G1").map((s) => s.node.id), ["R2", "R3"]);
  assert.deepEqual(listSheets(p, "L1").map((s) => s.node.id), ["R2", "R3"]);
  assert.throws(() => listSheets(p, "TIDAK-ADA"), /tidak ditemukan/);
});

test("addNode menolak id ganda, induk RAB, area salah, induk terkunci", () => {
  let p = enableMulti(proj());
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "L" });
  p = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "R" });
  assert.throws(() => addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "x" }), /sudah dipakai/);
  assert.throws(() => addNode(p, { id: "X", parentId: "R2", kind: "gedung", name: "x" }), /tidak boleh punya anak/);
  assert.throws(() => addNode(p, { id: "Y", parentId: null, kind: "lokasi", name: "y", area: "36" }), /empat digit/);
  assert.throws(() => addNode(p, { id: "Z", parentId: "HILANG", kind: "gedung", name: "z" }), /tidak ditemukan/);
  const locked = updateNode(p, "L1", { locked: true });
  assert.throws(() => addNode(locked, { id: "Z", parentId: "L1", kind: "gedung", name: "z" }), /terkunci/);
  assert.throws(() => addNode(proj(), { id: "A", parentId: null, kind: "rab", name: "a" }), /belum aktif/);
});

test("switchSheet menukar isi tanpa kehilangan data dan tidak menyimpan sheet aktif dua kali", () => {
  let p = enableMulti(proj([wi("a1", 100)]));
  p = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "RAB 2" });
  p = replaceSheet(p, "R2", { ...proj([wi("b1", 200)]), id: p.id, info: p.info });
  const p2 = switchSheet(p, "R2");
  assert.equal(multi(p2).activeId, "R2");
  assert.deepEqual(p2.items.map((i) => i.id), ["b1"]);
  assert.deepEqual(multi(p2).sheets["MN-1"].items.map((i) => i.id), ["a1"]);
  assert.equal(multi(p2).sheets["R2"], undefined);
  assert.equal(p2.id, p.id);
  assert.equal(p2.info.name, p.info.name);
  const back = switchSheet(p2, "MN-1");
  assert.deepEqual(back.items.map((i) => i.id), ["a1"]);
  assert.deepEqual(multi(back).sheets["R2"].items.map((i) => i.id), ["b1"]);
  assert.equal(switchSheet(p, "MN-1"), p); // sudah aktif = no-op
  assert.throws(() => switchSheet(p, "L-AIN"), /bukan node RAB/);
  // revisi & pin ikut sheet-nya, tidak hilang
  const pinned: Project = { ...p, revision: 7, snapshotProyek: { datasetId: "d", versiDatasetDipin: "v", priceBookId: "b", faktorSaatPin: 1, schemaVersion: "1", hargaEfektif: [{ resourceId: "r", datasetId: "d", versiDataset: "v", satuan: "kg", hargaDasarSaatPin: 1, faktorSaatPin: 1, hargaEfektif: 1, statusVerifikasiSaatPin: "x" }], dikunciPada: "t", hashSnapshot: "h" } };
  const sw = switchSheet(pinned, "R2");
  assert.equal(sw.revision, undefined);
  const balik = switchSheet(sw, "MN-1");
  assert.equal(balik.revision, 7);
  assert.equal(balik.snapshotProyek?.priceBookId, "b");
});

test("replaceSheet menormalkan identitas kontainer dan menolak multi bersarang", () => {
  let p = enableMulti(proj([wi("a")]));
  p = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "R2" });
  const asing: Project = { ...proj([wi("x")]), id: "P-LAIN", info: info("Nama Asing") };
  const p2 = replaceSheet(p, "R2", asing);
  assert.equal(multi(p2).sheets["R2"].id, p.id);
  assert.equal(multi(p2).sheets["R2"].info.name, p.info.name);
  assert.deepEqual(multi(p2).sheets["R2"].items.map((i) => i.id), ["x"]);
  assert.throws(() => replaceSheet(p, "R2", { ...asing, multiRab: p.multiRab }), /bersarang/);
  const p3 = replaceSheet(p, multi(p).activeId, asing);
  assert.equal(multi(p3).activeId, multi(p).activeId);
  assert.deepEqual(p3.items.map((i) => i.id), ["x"]);
  assert.throws(() => replaceSheet(p, "TIDAK-ADA", asing), /tidak ditemukan/);
  const locked = updateNode(p, "R2", { locked: true });
  assert.throws(() => replaceSheet(locked, "R2", asing), /terkunci/);
});

test("updateNode: metadata saja; identitas lewat moveNode; kunci hanya bisa dibuka", () => {
  let p = enableMulti(proj());
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "L" });
  p = addNode(p, { id: "R2", parentId: "L1", kind: "rab", name: "R2" });
  const p2 = updateNode(p, "L1", { name: "Lampung", area: "3604", mode: "terhubung", overrides: ["a"], templateId: "t1" });
  assert.equal(node(p2, "L1").name, "Lampung");
  assert.equal(node(p2, "L1").area, "3604");
  assert.deepEqual(node(p2, "L1").overrides, ["a"]);
  assert.equal(areaOf(p2, "R2"), "3604");
  const p3 = updateNode(p2, "L1", { area: "" });
  assert.equal(node(p3, "L1").area, undefined);
  assert.equal(areaOf(p3, "R2"), "");
  assert.throws(() => updateNode(p, "L1", { id: "X" }), /ID node/);
  assert.throws(() => updateNode(p, "L1", { parentId: "R2" }), /moveNode/);
  assert.throws(() => updateNode(p, "L1", { kind: "gedung" }), /Jenis node/);
  assert.throws(() => updateNode(p, "L1", { area: "360" }), /empat digit/);
  const locked = updateNode(p, "L1", { locked: true });
  assert.throws(() => updateNode(locked, "L1", { name: "x" }), /terkunci/);
  assert.throws(() => updateNode(locked, "R2", { name: "x" }), /terkunci/); // warisan
  assert.equal(node(updateNode(locked, "L1", { locked: false }), "L1").locked, false);
});

test("moveNode: urutan saudara, ganti induk, jepit indeks, tolak siklus", () => {
  let p = enableMulti(proj());
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "L1" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "G1" });
  p = addNode(p, { id: "G2", parentId: "L1", kind: "gedung", name: "G2" });
  p = addNode(p, { id: "R1", parentId: "G1", kind: "rab", name: "R1" });
  assert.equal(moveNode(p, "G1", "L1", 0), p); // sudah di posisi 0 = no-op
  const p2 = moveNode(p, "G2", "L1", 0);
  assert.deepEqual(kids(p2, "L1"), ["G2", "G1"]);
  assert.deepEqual(multi(p2).nodes.filter((n) => n.parentId === "L1").map((n) => n.id), ["G2", "G1"]);
  const p3 = moveNode(p2, "G2", null, 0);
  assert.deepEqual(kids(p3, null), ["G2", "MN-1", "L1"]);
  const p4 = moveNode(p3, "G2", "L1", 99); // jepit ke ujung
  assert.deepEqual(kids(p4, "L1"), ["G1", "G2"]);
  assert.throws(() => moveNode(p, "L1", "G1", 0), /keturunannya/);
  assert.throws(() => moveNode(p, "L1", "L1", 0), /dirinya/);
  assert.throws(() => moveNode(p, "R1", "R1", 0), /dirinya/);
  assert.throws(() => moveNode(p, "TIDAK-ADA", null, 0), /tidak ditemukan/);
  assert.throws(() => moveNode(p, "G1", "TIDAK-ADA", 0), /tidak ditemukan/);
});

test("removeNode: anak dipromosikan, sheet dihapus, RAB aktif diganti, RAB terakhir ditolak", () => {
  let p = enableMulti(proj([wi("a")]));
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "L1" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "G1" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "R2" });
  p = addNode(p, { id: "R3", parentId: "G1", kind: "rab", name: "R3" });
  const p2 = removeNode(p, "G1");
  assert.equal(node(p2, "R2").parentId, "L1");
  assert.equal(node(p2, "R3").parentId, "L1");
  assert.deepEqual(kids(p2, "L1"), ["R2", "R3"]);
  const p3 = removeNode(p2, "R2");
  assert.equal(multi(p3).sheets["R2"], undefined);
  assert.equal(multi(p3).nodes.some((n) => n.id === "R2"), false);
  // hapus RAB aktif: pengganti terdekat diaktifkan dari sheets
  const p4 = removeNode(p, "MN-1");
  assert.equal(multi(p4).activeId, "R2");
  assert.equal(multi(p4).sheets["R2"], undefined);
  assert.deepEqual(p4.items, []); // isi R2 kosong
  // satu-satunya RAB tidak boleh dihapus
  assert.throws(() => removeNode(enableMulti(proj()), "MN-1"), /satu-satunya RAB/);
  // terkunci
  const locked = updateNode(p, "L1", { locked: true });
  assert.throws(() => removeNode(locked, "R2"), /terkunci/);
});

test("area berharga: pindah wilayah butuh konfirmasi eksplisit (update & move)", () => {
  let p = enableMulti(proj([wi("a")]));
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lamsel", area: "3604" });
  p = addNode(p, { id: "R2", parentId: "L1", kind: "rab", name: "R2" });
  p = replaceSheet(p, "R2", { ...proj([wi("b", 7000)]), id: p.id, info: p.info });
  assert.throws(() => updateNode(p, "L1", { area: "3605" }), /konfirmasi/i);
  const ok = updateNode(p, "L1", { area: "3605" }, { izinkanPindahWilayah: true });
  assert.equal(areaOf(ok, "R2"), "3605");
  // override area anak menang (konfirmasi eksplisit karena sheet berharga)
  const ov = updateNode(p, "R2", { area: "3606" }, { izinkanPindahWilayah: true });
  assert.equal(areaOf(ov, "R2"), "3606");
  // pindah R2 ke root (area kosong) = ganti wilayah → tolak, lalu boleh dengan konfirmasi
  assert.throws(() => moveNode(p, "R2", null, 0), /konfirmasi/i);
  const moved = moveNode(p, "R2", null, 0, { izinkanPindahWilayah: true });
  assert.equal(areaOf(moved, "R2"), "");
  // sheet tanpa harga bebas dipindah
  let q = enableMulti(proj());
  q = addNode(q, { id: "L1", parentId: null, kind: "lokasi", name: "L1", area: "3604" });
  q = addNode(q, { id: "G1", parentId: "L1", kind: "gedung", name: "G1" });
  assert.doesNotThrow(() => moveNode(q, "G1", null, 0));
});

test("lockedO warisan dan areaOf aman untuk data siklus/asing", () => {
  let p = enableMulti(proj());
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "L1" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "G1" });
  p = updateNode(p, "L1", { locked: true });
  assert.equal(lockedO(p, "G1"), true);
  assert.equal(lockedO(p, "MN-1"), false);
  assert.equal(lockedO(p, "HILANG"), false);
  const cyclic: Project = {
    ...enableMulti(proj()),
    multiRab: {
      version: 1,
      activeId: "A",
      nodes: [
        { id: "A", parentId: "B", kind: "rab", name: "A", area: "3604" },
        { id: "B", parentId: "A", kind: "lokasi", name: "B" },
      ],
      sheets: {},
    },
  };
  assert.equal(areaOf(cyclic, "B"), "3604"); // berhenti aman, tidak menggantung
  assert.equal(lockedO(cyclic, "B"), false);
});

test("validateMulti melaporkan yatim, siklus, id ganda, RAB beranak, activeId, sheet bocor/hilang/bersarang", () => {
  const base = enableMulti(proj());
  const bad = (m: MultiRab) => validateMulti({ ...base, multiRab: m });
  assert.deepEqual(bad(base.multiRab as MultiRab), []);

  const v2 = bad({ ...(base.multiRab as MultiRab), version: 2 as unknown as 1 });
  assert.ok(v2.some((x) => /version/.test(x)), v2.join(" | "));

  const orphan = bad({ version: 1, activeId: "A", nodes: [{ id: "A", parentId: "X", kind: "lokasi", name: "a" }], sheets: {} });
  assert.ok(orphan.some((x) => /yatim/.test(x)), orphan.join(" | "));

  const cyc = bad({
    version: 1,
    activeId: "A",
    nodes: [
      { id: "A", parentId: "B", kind: "lokasi", name: "a" },
      { id: "B", parentId: "A", kind: "lokasi", name: "b" },
    ],
    sheets: {},
  });
  assert.ok(cyc.some((x) => /siklus/.test(x)), cyc.join(" | "));

  const dup = bad({
    version: 1,
    activeId: "A",
    nodes: [
      { id: "A", parentId: null, kind: "lokasi", name: "a" },
      { id: "A", parentId: null, kind: "lokasi", name: "b" },
    ],
    sheets: {},
  });
  assert.ok(dup.some((x) => /ganda/.test(x)), dup.join(" | "));

  const rabChild = bad({
    version: 1,
    activeId: "R1",
    nodes: [
      { id: "R1", parentId: null, kind: "rab", name: "r" },
      { id: "G1", parentId: "R1", kind: "gedung", name: "g" },
    ],
    sheets: {},
  });
  assert.ok(rabChild.some((x) => /tidak boleh punya anak/.test(x)), rabChild.join(" | "));

  const activeLeak = bad({ version: 1, activeId: "R1", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "r" }], sheets: { R1: proj() } });
  assert.ok(activeLeak.some((x) => /tidak boleh disimpan/.test(x)), activeLeak.join(" | "));

  const missing = bad({
    version: 1,
    activeId: "R1",
    nodes: [
      { id: "R1", parentId: null, kind: "rab", name: "r" },
      { id: "R2", parentId: null, kind: "rab", name: "r2" },
    ],
    sheets: {},
  });
  assert.ok(missing.some((x) => /tanpa sheet/.test(x)), missing.join(" | "));

  const nested = bad({
    version: 1,
    activeId: "R1",
    nodes: [
      { id: "R1", parentId: null, kind: "rab", name: "r" },
      { id: "R2", parentId: null, kind: "rab", name: "r2" },
    ],
    sheets: { R2: { ...proj(), multiRab: { version: 1, activeId: "R1", nodes: [], sheets: {} } } },
  });
  assert.ok(nested.some((x) => /bersarang/.test(x)), nested.join(" | "));

  const foreign = bad({
    version: 1,
    activeId: "R1",
    nodes: [
      { id: "R1", parentId: null, kind: "rab", name: "r" },
      { id: "R2", parentId: null, kind: "rab", name: "r2" },
    ],
    sheets: { R2: { ...proj(), id: "P-LAIN" } },
  });
  assert.ok(foreign.some((x) => /berbeda dari proyek induk/.test(x)), foreign.join(" | "));

  const badArea = bad({
    version: 1,
    activeId: "R1",
    nodes: [{ id: "R1", parentId: null, kind: "rab", name: "r", area: "36" }],
    sheets: {},
  });
  assert.ok(badArea.some((x) => /empat digit/.test(x)), badArea.join(" | "));

  const noActive = bad({ version: 1, activeId: "X", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "r" }], sheets: { R1: proj() } });
  assert.ok(noActive.some((x) => /activeId/.test(x)), noActive.join(" | "));
});

test("operasi murni: masukan tidak pernah berubah", () => {
  const p0 = enableMulti(proj([wi("a")]));
  const snapshot = JSON.stringify(p0);
  let p = addNode(p0, { id: "L1", parentId: null, kind: "lokasi", name: "L1", area: "3604" });
  p = addNode(p, { id: "R2", parentId: "L1", kind: "rab", name: "R2" });
  updateNode(p, "L1", { name: "baru" });
  moveNode(p, "R2", null, 0);
  switchSheet(p, "R2");
  removeNode(p, "R2");
  assert.equal(JSON.stringify(p0), snapshot);
});
