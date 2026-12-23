// O5 · uji domain Multi-RAB: salin item, duplikat sheet/gedung, template & override, validasi.
// Fixture sintetis sendiri (tanpa bergantung pada multiO.ts milik A1) mengikuti kontrak O1.
import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server.edge";
import type { Project, WorkItem } from "../../src/domain/types";
import {
  areaOf5,
  duplikatGedung5,
  duplikatSheet5,
  listSheets5,
  lockedOf5,
  salinItem5,
  sheetOf5,
  sinkronTemplate5,
  ubahOverride5,
  validate5,
  pratinjauPropagasi5,
  type Hasil5,
  type MultiNode5,
  type MultiProject5,
} from "../../src/domain/multiO5";
import { MultiSalin } from "../../src/panels/MultiSalin";
import { validateMulti } from "../../src/domain/multiO";
import { multiBlockStore, mutateMulti, projectStore } from "../../src/state/project";

// ---------- fixture sintetis ----------

const info = (name: string) => ({
  name,
  lokasi: "Lampung",
  tahun: 2026,
  pemilik: "Uji",
  sumberHarga: "",
  acuan: "",
  overhead: 0,
  profit: 0,
  ppn: 11,
  durasi: 30,
  minggu: 4,
  luas: 0,
  lantai: 1,
});

const it = (id: string, level: number, type: "group" | "item", name: string, extra: Partial<WorkItem> = {}): WorkItem => ({
  id,
  level,
  type,
  name,
  ...(type === "item" ? { unit: "m3", qty: 1, price: 1000 } : {}),
  ...extra,
});

const proyek = (id: string, name: string, items: WorkItem[], extra: Partial<Project> = {}): Project => ({
  id,
  hasModel: false,
  info: info(name),
  items,
  notes: {},
  sched: {},
  prog: {},
  act: {},
  ...extra,
});

const itemsInti = (): WorkItem[] => [
  it("A1", 0, "group", "PEKERJAAN STRUKTUR"),
  it("A2", 1, "item", "Beton K-300", { code: "A.01", ahsp: "AHSP-1", qty: 2, price: 500000 }),
  it("A3", 1, "item", "Besi tulangan", { code: "A.02", qty: 10, price: 12000 }),
  it("B1", 0, "group", "PEKERJAAN ARSITEKTUR"),
  it("B2", 1, "item", "Pasangan dinding", { code: "B.01", qty: 5, price: 90000 }),
];

function fixture(): MultiProject5 {
  const r1 = proyek("R1", "Struktur A", itemsInti(), {
    notes: { A2: "catatan A2" },
    sched: { A2: { start: 0, dur: 2 } },
    prog: { A2: 10 },
    act: { A2: 1 },
    bbs: [{ id: "BBS1", itemId: "A2", mark: "M1", diameter: 10, shape: "S", a: 1, b: 2, c: 0, hook: 0, lap: 0, qty: 2 }],
    schedule: {
      dependencies: [{ id: "DEP1", from: "A2", to: "A3", type: "FS", lag: 0 }],
      crew: { A2: 2 },
      baseline: { createdAt: 1, total: 2, sched: { A2: { start: 0, dur: 2 } }, prog: { A2: 10 } },
    },
    commercial: {
      retentionPct: 5,
      actualEntries: [{ id: "AK1", week: 1, activityId: "A2", category: "material", amount: 100, note: "" }],
      opname: [],
      terms: [{ id: "T1", name: "Termin 1", week: 1, gross: 1, retention: 0, downPayment: 0, previous: 0, net: 1, basis: { A2: { pct: 10, amount: 100 } } }],
    },
    priceTraces: [
      { resourceId: "RES1", catalogVersion: "1", unit: "kg", effectiveBefore: null, effectiveAfter: 100, origin: "manual", replacedOrigin: null, reason: "x", decidedAt: "2026", rowIds: ["A2"] },
    ],
  });
  const r2 = proyek("R2", "Arsitektur A", itemsInti());
  const r3 = proyek("R3", "Struktur B", itemsInti().map((x) => (x.id === "A3" ? { ...x, price: 999 } : x)));
  const nodes: MultiNode5[] = [
    { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" },
    { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Asrama A" },
    { id: "R1", parentId: "G1", kind: "rab", name: "Struktur A" },
    { id: "R2", parentId: "G1", kind: "rab", name: "Arsitektur A" },
    { id: "G2", parentId: "L1", kind: "gedung", name: "Gedung Asrama B" },
    { id: "R3", parentId: "G2", kind: "rab", name: "Struktur B" },
  ];
  return { ...r1, multiRab: { version: 1, activeId: "R1", nodes, sheets: { R2: r2, R3: r3 } } };
}

function denganNode(p: MultiProject5, id: string, patch: Partial<MultiNode5>): MultiProject5 {
  return { ...p, multiRab: { ...p.multiRab!, nodes: p.multiRab!.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) } };
}

function denganSheet(p: MultiProject5, id: string, fn: (s: Project) => Project): MultiProject5 {
  return { ...p, multiRab: { ...p.multiRab!, sheets: { ...p.multiRab!.sheets, [id]: fn(p.multiRab!.sheets[id]) } } };
}

function harusOk(h: Hasil5): Extract<Hasil5, { ok: true }> {
  if (!h.ok) assert.fail(h.alasan);
  return h;
}

const nodeBaru = (p: MultiProject5, id: string) => p.multiRab!.nodes.find((n) => n.id === id)!;

// ---------- salin item ----------

test("salin bebas: ID baru, relasi jadwal/progres/BBS/komersial/jejak harga ikut, kode bentrok diganti, input utuh", () => {
  const p = fixture();
  const sebelum = JSON.stringify(p);
  const hasil = harusOk(salinItem5(p, { dari: "R1", ke: "R3", itemIds: ["A1"] }));
  assert.equal(JSON.stringify(p), sebelum, "input tidak boleh berubah");
  assert.notEqual(hasil.project, p);

  const r3 = sheetOf5(hasil.project, "R3")!;
  const baruA2 = r3.items.find((x) => x.id.endsWith("-A2"))!;
  const baruA3 = r3.items.find((x) => x.id.endsWith("-A3"))!;
  assert.ok(baruA2 && baruA3, "item salinan harus ada");
  assert.notEqual(baruA2.id, "A2", "ID item harus baru");
  assert.equal(baruA2.code, "A.01-2", "kode bentrok di tujuan diganti");
  assert.equal(r3.notes[baruA2.id], "catatan A2");
  assert.deepEqual(r3.sched[baruA2.id], { start: 0, dur: 2 });
  assert.equal(r3.prog[baruA2.id], 10);
  assert.equal(r3.act[baruA2.id], 1);
  assert.equal(r3.bbs!.find((b) => b.itemId === baruA2.id)!.id, "M51-BBS-1");
  const dep = r3.schedule!.dependencies!.find((d) => d.from === baruA2.id)!;
  assert.equal(dep.to, baruA3.id, "dependensi dipetakan ke ID baru");
  assert.equal(r3.commercial!.actualEntries![0].activityId, baruA2.id);
  assert.deepEqual(r3.priceTraces![0].rowIds, [baruA2.id]);
  assert.ok(hasil.peringatan.some((w) => w.includes("Termin")), "data kontrak tidak disalin dilaporkan");
  // sheet lain tidak tersentuh
  assert.deepEqual(sheetOf5(hasil.project, "R2"), sheetOf5(p, "R2"));
});

test("salin terhubung: menolak bentrok ID, mencatat template & override, kode tetap", () => {
  const p = fixture();
  const bentrok = salinItem5(p, { dari: "R1", ke: "R2", itemIds: ["A2"], mode: "terhubung" });
  assert.equal(bentrok.ok, false);
  if (!bentrok.ok) assert.match(bentrok.alasan, /bentrok/i);

  const denganR4 = {
    ...p,
    multiRab: {
      ...p.multiRab!,
      nodes: [...p.multiRab!.nodes, { id: "R4", parentId: "G2", kind: "rab" as const, name: "MEP B" }],
      sheets: { ...p.multiRab!.sheets, R4: proyek("R4", "MEP B", []) },
    },
  };
  const hasil = harusOk(salinItem5(denganR4, { dari: "R1", ke: "R4", itemIds: ["A2"], mode: "penyesuaian", overrides: ["A2"] }));
  const r4 = sheetOf5(hasil.project, "R4")!;
  assert.equal(r4.items.length, 1);
  assert.equal(r4.items[0].id, "A2", "mode template mempertahankan ID item");
  const n = nodeBaru(hasil.project as MultiProject5, "R4");
  assert.equal(n.templateId, "R1");
  assert.equal(n.mode, "penyesuaian");
  assert.deepEqual(n.overrides, ["A2"]);
});

// ---------- template dua gedung ----------

test("perubahan template dua gedung: pratinjau dua baris, sinkron memperbarui keduanya, override terlindungi", () => {
  let p = fixture();
  p = denganNode(p, "R2", { templateId: "R1", mode: "terhubung" });
  p = denganNode(p, "R3", { templateId: "R1", mode: "penyesuaian", overrides: ["A3"] });
  const sebelum = JSON.stringify(p);
  const ubah = { ...p, items: p.items.map((x) => (x.id === "A2" ? { ...x, price: 777777 } : x)) };

  const preview = pratinjauPropagasi5(ubah, "R1");
  assert.equal(preview.ok, true);
  if (!preview.ok) return;
  assert.equal(preview.baris.length, 2, "dua gedung tertaut");
  assert.deepEqual(preview.baris.map((b) => b.targetId), ["R2", "R3"]);
  assert.equal(preview.total.diperbarui, 2);
  assert.equal(preview.total.dilewatiOverride, 1);
  assert.ok(preview.baris.find((b) => b.targetId === "R3")!.rinci.some((r) => r.id === "A3" && r.status === "override"));

  const hasil = harusOk(sinkronTemplate5(ubah, "R1"));
  assert.equal(JSON.stringify(p), sebelum, "input tidak berubah");
  assert.equal(sheetOf5(hasil.project, "R2")!.items.find((x) => x.id === "A2")!.price, 777777);
  assert.equal(sheetOf5(hasil.project, "R3")!.items.find((x) => x.id === "A2")!.price, 777777);
  assert.equal(sheetOf5(hasil.project, "R3")!.items.find((x) => x.id === "A3")!.price, 999, "override tidak ditimpa");
  assert.match(hasil.pesan, /1 override dilindungi/);
});

test("penyesuaian: override baru ditambahkan saat sinkron dan dipakai berikutnya", () => {
  let p = fixture();
  p = denganNode(p, "R3", { templateId: "R1", mode: "penyesuaian" });
  const hasil = harusOk(sinkronTemplate5(p, "R1", { overrideBaru: { R3: ["A3"] } }));
  assert.deepEqual(nodeBaru(hasil.project as MultiProject5, "R3").overrides, ["A3"]);
  const lepas = harusOk(ubahOverride5(hasil.project, "R3", ["A3"], "lepas"));
  assert.equal(nodeBaru(lepas.project as MultiProject5, "R3").overrides, undefined);
});

// ---------- duplikasi sheet ----------

test("duplikat sheet: salinan mandiri penuh, asal utuh; mode terhubung mempertahankan ID", () => {
  const p = fixture();
  const sebelum = JSON.stringify(p);
  const hasil = harusOk(duplikatSheet5(p, "R1", { mode: "bebas", name: "Struktur A2" }));
  assert.equal(JSON.stringify(p), sebelum);
  const idBaru = hasil.nodeBaru!;
  assert.ok(idBaru, "node baru dilaporkan");
  assert.equal(nodeBaru(hasil.project as MultiProject5, idBaru).name, "Struktur A2");
  const salinan = sheetOf5(hasil.project, idBaru)!;
  const asal = sheetOf5(p, "R1")!;
  assert.equal(salinan.items.length, asal.items.length);
  assert.equal(salinan.items[0].id.startsWith("M5"), true, "ID item baru pada mode bebas");
  assert.deepEqual(salinan.notes, { "M51-A2": "catatan A2" });
  assert.notEqual(salinan.items, asal.items);
  assert.equal(listSheets5(hasil.project).length, listSheets5(p).length + 1);

  const hasil2 = harusOk(duplikatSheet5(p, "R1", { mode: "terhubung" }));
  const id2 = hasil2.nodeBaru!;
  const n2 = nodeBaru(hasil2.project as MultiProject5, id2);
  assert.equal(n2.templateId, "R1");
  assert.equal(n2.mode, "terhubung");
  assert.deepEqual(sheetOf5(hasil2.project, id2)!.items.map((x) => x.id), asal.items.map((x) => x.id));
});

// ---------- duplikasi gedung lintas wilayah ----------

test("duplikat gedung lintas wilayah: area baru diwarisi, node/ID baru, tanpa rujukan bersama, template internal dipetakan", () => {
  let p = fixture();
  p = denganNode(p, "R2", { area: "1801", templateId: "R1", mode: "terhubung" });
  const sebelum = JSON.stringify(p);
  const hasil = harusOk(duplikatGedung5(p, "G1", { area: "1802", name: "Gedung Asrama A2" }));
  assert.equal(JSON.stringify(p), sebelum);
  const baru = hasil.nodeBaru!;
  assert.notEqual(baru, "G1");
  assert.equal(areaOf5(hasil.project, baru), "1802");
  const sheetBaru = hasil.sheetBaru!;
  assert.equal(sheetBaru.length, 2);
  for (const id of sheetBaru) assert.equal(areaOf5(hasil.project, id), "1802", "anak mewarisi wilayah baru");
  const [rab1, rab2] = sheetBaru;
  assert.equal(nodeBaru(hasil.project as MultiProject5, rab2).templateId, rab1, "template internal dipetakan ke salinan");
  // tidak ada rujukan objek bersama
  const asal = sheetOf5(p, "R1")!;
  const salinan = sheetOf5(hasil.project, rab1)!;
  assert.notEqual(salinan.items, asal.items);
  assert.notEqual(salinan.items[0], asal.items[0]);
  salinan.items[0].name = "DIUBAH";
  assert.notEqual(asal.items[0].name, "DIUBAH");
  salinan.notes["A2"] = "DIUBAH";
  assert.equal(asal.notes["A2"], "catatan A2");
  assert.deepEqual(sheetOf5(hasil.project, "R1"), asal, "sheet aktif asal tetap");
  assert.deepEqual(sheetOf5(hasil.project, "R2"), p.multiRab!.sheets.R2);
});

// ---------- proteksi terkunci ----------

test("terkunci: duplikat sheet di bawah induk terkunci ditolak, salin & sinkron melewati target terkunci tanpa perubahan", () => {
  let p = fixture();
  p = denganNode(p, "G2", { locked: true });
  p = denganNode(p, "R2", { templateId: "R1", mode: "terhubung" });
  p = denganNode(p, "R3", { templateId: "R1", mode: "terhubung" });
  assert.equal(lockedOf5(p, "R3"), true, "kunci induk diwarisi");
  const dup = duplikatSheet5(p, "R3", { mode: "bebas" });
  assert.equal(dup.ok, false);
  if (!dup.ok) assert.match(dup.alasan, /terkunci/i);

  const salin = salinItem5(p, { dari: "R1", ke: "R3", itemIds: ["A2"] });
  assert.equal(salin.ok, false);

  const ubah = { ...p, items: p.items.map((x) => (x.id === "A2" ? { ...x, name: "Beton BARU" } : x)) };
  const r3Sebelum = JSON.stringify(sheetOf5(ubah, "R3"));
  const hasil = harusOk(sinkronTemplate5(ubah, "R1"));
  assert.equal(JSON.stringify(sheetOf5(hasil.project, "R3")), r3Sebelum, "target terkunci tidak berubah");
  assert.ok(hasil.peringatan.some((w) => /terkunci/i.test(w)));
  assert.equal(sheetOf5(hasil.project, "R2")!.items.find((x) => x.id === "A2")!.name, "Beton BARU");
});

// ---------- validasi ----------

test("validasi: siklus template, rujukan yatim, sheet hilang, override yatim dilaporkan", () => {
  let p = fixture();
  p = denganNode(p, "R2", { templateId: "R3", mode: "terhubung" });
  p = denganNode(p, "R3", { templateId: "R2", mode: "terhubung", overrides: ["TIDAK-ADA"] });
  p = {
    ...p,
    multiRab: {
      ...p.multiRab!,
      nodes: p.multiRab!.nodes.filter((n) => n.id !== "R1"),
      sheets: { ...p.multiRab!.sheets, HANTU: proyek("HANTU", "Hantu", []), R2: { ...p.multiRab!.sheets.R2, notes: { YATIM: "x" } } },
    },
  };
  const err = validate5(p);
  assert.ok(err.some((e) => /siklus/i.test(e)), "siklus template");
  assert.ok(err.some((e) => /tidak punya node|tidak ada di pohon/i.test(e)), "sheet hantu/aktif hilang");
  assert.ok(err.some((e) => /catatan.*yatim|yatim.*YATIM/i.test(e)), "rujukan catatan yatim");
  assert.ok(err.some((e) => /override.*TIDAK-ADA/i.test(e)), "override yatim");
  assert.deepEqual(validate5(fixture()), [], "fixture sehat tanpa galat");
});

// ---------- regresi audit-4: identitas kontainer sheet ----------

/** Fixture dengan kontrak O1 §2.5: setiap sheet tersimpan ber-id & info.name = proyek induk. */
function fixtureKontrak(): MultiProject5 {
  const p = fixture();
  const m = p.multiRab!;
  const sheets = Object.fromEntries(
    Object.entries(m.sheets).map(([k, s]) => [k, { ...s, id: p.id, info: { ...s.info, name: p.info.name } }]),
  );
  return { ...p, multiRab: { ...m, sheets } };
}

test("regresi audit-4: sheet hasil duplikat memakai identitas kontainer; mutateMulti menerapkan dengan satu undo", () => {
  const p = fixtureKontrak();
  assert.deepEqual(validateMulti(p), [], "fixture kontrak sehat");

  const ds = harusOk(duplikatSheet5(p, "R1", {}));
  assert.deepEqual(validateMulti(ds.project), [], "validateMulti kosong setelah duplikat sheet");
  const sheetSheet = ds.project.multiRab!.sheets[ds.nodeBaru!];
  assert.equal(sheetSheet.id, ds.project.id, "id sheet = id kontainer");
  assert.equal(sheetSheet.info.name, ds.project.info.name, "info.name sheet = nama kontainer");
  assert.equal(ds.project.multiRab!.nodes.find((n) => n.id === ds.nodeBaru)!.name, "Struktur A (salinan)", "judul tampilan tetap dari node");

  const dg = harusOk(duplikatGedung5(p, "G1", { area: "1802" }));
  assert.deepEqual(validateMulti(dg.project), [], "validateMulti kosong setelah duplikat gedung");
  for (const id of dg.sheetBaru!) {
    const s = sheetOf5(dg.project, id)!;
    assert.equal(s.id, dg.project.id);
    assert.equal(s.info.name, dg.project.info.name);
  }

  projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
  const undo0 = projectStore.get().undo.length;
  const h1 = harusOk(duplikatSheet5(projectStore.get().projects[p.id], "R1", {}));
  assert.equal(mutateMulti("Duplikat sheet regresi", () => h1.project), true, multiBlockStore.get().reason ?? "tanpa alasan");
  assert.equal(projectStore.get().undo.length, undo0 + 1, "satu undo untuk duplikat sheet");
  const h2 = harusOk(duplikatGedung5(projectStore.get().projects[p.id], "G1", { area: "1802" }));
  assert.equal(mutateMulti("Duplikat gedung regresi", () => h2.project), true, multiBlockStore.get().reason ?? "tanpa alasan");
  assert.equal(projectStore.get().undo.length, undo0 + 2, "satu undo untuk duplikat gedung");
});

// ---------- UI ----------

test("UI MultiSalin: kontrol uji tampil untuk multi; proyek tunggal menampilkan pemberitahuan", () => {
  const multi = fixture();
  const html = renderToStaticMarkup(createElement(MultiSalin, { p: multi }));
  for (const id of ["multi-salin", "multi-salin-dari", "multi-salin-ke", "multi-salin-mode", "multi-salin-daftar", "multi-salin-terapkan", "multi-salin-dup-sheet-terapkan", "multi-salin-dup-gedung-terapkan", "multi-salin-template", "multi-salin-sinkron-terapkan"]) {
    assert.ok(html.includes(`data-testid="${id}"`), `kontrol ${id} harus ada`);
  }
  assert.ok(html.includes("Gedung Asrama A"), "nama gedung tampil");
  assert.ok(!html.includes('data-testid="multi-salin-tanpa-multi"'));

  const tunggal = renderToStaticMarkup(createElement(MultiSalin, { p: proyek("P-SATU", "Tunggal", itemsInti()) }));
  assert.ok(tunggal.includes('data-testid="multi-salin-tanpa-multi"'));
  assert.ok(tunggal.includes("Perlu Multi-RAB aktif."));
});
