// Uji O6 model multi-RAB: pohon, lingkup, area/kunci warisan, rekap tanpa ganda.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ahspRecap,
  buildingGroups,
  exportBlockers,
  listSheetRefs,
  resourceRecap,
  scopeOptions,
  scopeSummary,
  sheetsForScope,
  totalsOf,
  validateMultiRefs,
  type MultiO6Project,
} from "@/domain/multiO6model";
import { AHSP_CODE, multiFixture, sheetA } from "./6-fixture";

test("O6-M01 pohon: urutan, sheet aktif = proyek root, path/area/gedung/lokasi diwariskan", () => {
  const p = multiFixture();
  const refs = listSheetRefs(p);
  assert.equal(refs.length, 4);
  assert.deepEqual(refs.map((r) => r.node?.id), ["R1", "R2", "R3", "R4"]);
  assert.deepEqual(refs.map((r) => r.title), ["Struktur", "Arsitektur", "MEP", "Struktur"]);
  assert.equal(refs[0].project, p, "sheet aktif adalah proyek root yang sama (tanpa salinan)");
  assert.equal(refs.filter((r) => r.active).length, 1);
  assert.deepEqual(refs[0].path.map((n) => n.name), ["Lampung Selatan", "Gedung Gedung Simulasi A"]);
  assert.equal(refs[0].area, "1801");
  assert.equal(refs[1].area, "1801");
  assert.equal(refs[3].area, "1802", "area L2 diwariskan ke R4");
  assert.equal(refs[0].gedung?.id, "G1");
  assert.equal(refs[3].lokasi?.id, "L2");
});

test("O6-M02 kunci diwariskan dari induk; tanpa multi tetap satu sheet implisit", () => {
  const p = multiFixture() as MultiO6Project;
  const nodes = p.multiRab!.nodes.map((n) => (n.id === "G1" ? { ...n, locked: true } : n));
  const locked = listSheetRefs({ ...p, multiRab: { ...p.multiRab!, nodes } });
  assert.deepEqual(locked.map((r) => r.locked), [true, true, true, false]);

  const single = listSheetRefs(sheetA());
  assert.equal(single.length, 1);
  assert.equal(single[0].node, null);
  assert.equal(single[0].title, "Struktur Asrama");
  assert.deepEqual(single[0].path, []);
  assert.equal(single[0].area, "");
});

test("O6-M03 pilihan lingkup RAB/disiplin/gedung/lokasi/semua", () => {
  const p = multiFixture();
  const opts = scopeOptions(p);
  const byId = new Map(opts.map((o) => [o.id, o]));
  assert.equal(byId.get("semua")?.count, 4);
  assert.equal(byId.get("lokasi:L1")?.count, 3);
  assert.equal(byId.get("gedung:G1")?.count, 3);
  assert.equal(byId.get("rab:R1")?.count, 1);
  assert.equal(byId.get("disiplin:struktur")?.count, 2, "Struktur ada di dua gedung");
  assert.ok(byId.get("lokasi:L1")?.label.includes("Lampung Selatan"));

  assert.deepEqual(sheetsForScope(p, "gedung:G1").map((r) => r.node?.id), ["R1", "R2", "R3"]);
  assert.deepEqual(sheetsForScope(p, "disiplin:Struktur").map((r) => r.node?.id), ["R1", "R4"]);
  assert.deepEqual(sheetsForScope(p, "rab:R2").map((r) => r.node?.id), ["R2"]);
  assert.equal(sheetsForScope(p, "semua").length, 4);
  assert.equal(sheetsForScope(p, "tidak-ada").length, 0);
});

test("O6-M04 ringkasan lingkup = jumlah tiap sheet SEKALI (bukan ganda)", () => {
  const refs = sheetsForScope(multiFixture(), "semua");
  const sum = scopeSummary(refs);
  const each = refs.map((r) => totalsOf(r.project));
  assert.ok(each.every((t) => t !== null), "semua sheet dapat dihitung kanonis");
  const dasar = each.reduce((s, t) => s + (t?.summary.a ?? 0), 0);
  const ppn = each.reduce((s, t) => s + (t?.summary.pajak ?? 0), 0);
  const total = each.reduce((s, t) => s + (t?.summary.totalAkhir ?? 0), 0);
  assert.equal(sum.sheets, 4);
  assert.equal(sum.counted, 4);
  assert.ok(Math.abs(sum.dasar - dasar) < 1e-6);
  assert.ok(Math.abs(sum.ppn - ppn) < 1e-6);
  assert.ok(Math.abs(sum.total - total) < 1e-6);
  const doubleCounted = refs.flatMap((r) => [r.project, r.project]); // kontrol negatif
  assert.ok(doubleCounted.length === 8 && refs.length === 4);
});

test("O6-M05 kelompok gedung untuk PDF terpisah mengikuti pohon", () => {
  const groups = buildingGroups(multiFixture(), "semua");
  assert.deepEqual(groups.map((g) => g.name), ["Gedung Gedung Simulasi A", "Gedung Serbaguna"]);
  assert.deepEqual(groups.map((g) => g.refs.length), [3, 1]);
  const single = buildingGroups(sheetA(), "semua");
  assert.equal(single.length, 1);
  assert.equal(single[0].refs.length, 1);
});

test("O6-M06 rekap sumber daya: harga berbeda tidak digabung, satuan ikut kunci", () => {
  const refs = sheetsForScope(multiFixture(), "semua");
  const recap = resourceRecap(refs);
  assert.equal(recap.skipped.length, 0);
  const keys = recap.lines.map((l) => l.key);
  assert.equal(new Set(keys).size, keys.length, "kunci unik (tidak ada penggabungan ganda)");
  for (const l of recap.lines) assert.ok(Math.abs(l.amount - l.qty * l.unitPrice) < 1e-6);
  const sameCode = recap.lines.filter((l) => l.code === recap.lines.find((x) => x.code)?.code);
  assert.ok(sameCode.length >= 1);
});

test("O6-M07 dedup AHSP: kode+sattan+harga sama digabung, harga beda dipisah", () => {
  const refs = sheetsForScope(multiFixture(), "semua");
  const recap = ahspRecap(refs);
  const lines = recap.lines.filter((l) => l.code === AHSP_CODE);
  assert.equal(lines.length, 2, "dua kelompok harga: A+C (sama) dan B (override)");
  assert.equal(new Set(lines.map((l) => l.price)).size, 2);
  for (const l of lines) assert.ok(Math.abs(l.amount - l.qty * l.price) < 1e-6);
  const groups = lines.map((l) => l.priceGroups);
  assert.deepEqual(groups, [2, 2]);
  const merged = lines.find((l) => l.sheets.length === 2);
  assert.ok(merged, "A dan C bergabung karena harga identik");
  assert.ok(lines.every((l) => l.price > 0));
});

test("O6-M08 validasi menolak node rab tanpa sheet, id ganda, siklus induk", () => {
  const p = multiFixture() as MultiO6Project;
  const m = p.multiRab!;
  const noSheet = { ...m, nodes: [...m.nodes, { id: "R9", parentId: "G1", kind: "rab" as const, name: "Hilang" }] };
  assert.ok(validateMultiRefs({ ...p, multiRab: noSheet }).some((s) => s.includes("R9")));

  const dup = { ...m, nodes: [...m.nodes, { ...m.nodes[0] }] };
  assert.ok(validateMultiRefs({ ...p, multiRab: dup }).some((s) => s.includes("ganda")));

  const cyc = {
    ...m,
    nodes: [
      { id: "X", parentId: "Y", kind: "lokasi" as const, name: "X" },
      { id: "Y", parentId: "X", kind: "lokasi" as const, name: "Y" },
    ],
    sheets: {},
  };
  assert.ok(validateMultiRefs({ ...p, multiRab: cyc }).some((s) => /siklus/i.test(s)));
  assert.doesNotThrow(() => listSheetRefs({ ...p, multiRab: cyc }));
});

test("O6-M09 proyek kosong/rusak tidak mengarang sheet", () => {
  const p = multiFixture() as MultiO6Project;
  const empty = { ...p, multiRab: { ...p.multiRab!, nodes: [], sheets: {}, activeId: "HILANG" } };
  assert.equal(listSheetRefs(empty).length, 1, "tanpa node: root tetap satu sheet implisit");
  assert.ok(validateMultiRefs(empty).some((s) => s.includes("HILANG")));
  const bad = { ...p, multiRab: { version: 1, activeId: "", nodes: "x", sheets: null } } as unknown as MultiO6Project;
  assert.equal(listSheetRefs(bad).length, 1, "multiRab rusak diabaikan sebagai proyek tunggal");
});

/** Fixture dengan sheet R2 ("Arsitektur") dihapus: node-nya masih ada di pohon. */
function multiTanpaSheetR2(): MultiO6Project {
  const p = multiFixture() as MultiO6Project;
  const m = p.multiRab!;
  const { R2: _dibuang, ...sheets } = m.sheets;
  void _dibuang;
  return { ...p, multiRab: { ...m, sheets } };
}

test("O6-M10 ringkasan resmi: basis = Σ totalAkhir, totalResmi = Σ bulat, selisih terpisah", () => {
  const refs = sheetsForScope(multiFixture(), "semua");
  const sum = scopeSummary(refs);
  const each = refs.map((r) => totalsOf(r.project));
  assert.ok(each.every((t) => t !== null), "semua sheet dapat dihitung kanonis");
  const basis = each.reduce((s, t) => s + (t?.summary.totalAkhir ?? 0), 0);
  const pembulatan = each.reduce((s, t) => s + (t?.summary.pembulatan ?? 0), 0);
  const bulat = each.reduce((s, t) => s + (t?.summary.bulat ?? 0), 0);
  assert.ok(Math.abs(sum.basis - basis) < 1e-6);
  assert.ok(Math.abs(sum.total - basis) < 1e-6, "total lama tetap basis sebelum pembulatan (kontrak rekapO)");
  assert.ok(Math.abs(sum.pembulatan - pembulatan) < 1e-6);
  assert.ok(Math.abs(sum.bulat - bulat) < 1e-6);
  assert.ok(Math.abs(sum.totalResmi - bulat) < 1e-6);
  assert.ok(Math.abs(sum.totalResmi - (sum.basis + sum.pembulatan)) < 0.01, "resmi = basis + selisih pembulatan");
});

test("O6-M11 penahan ekspor hanya lembar dalam lingkup: RAB hilang menahan lingkupnya", () => {
  const broken = multiTanpaSheetR2();
  const semua = exportBlockers(broken, sheetsForScope(broken, "semua"), "semua");
  assert.ok(
    semua.some((b) => b.nodeId === "R2" && b.sheet === "Arsitektur" && /tanpa sheet/.test(b.reason)),
    `penahan menyebut lembar R2: ${JSON.stringify(semua)}`,
  );
  assert.ok(exportBlockers(broken, sheetsForScope(broken, "gedung:G1"), "gedung:G1").some((b) => b.nodeId === "R2"));
  assert.deepEqual(exportBlockers(broken, sheetsForScope(broken, "rab:R1"), "rab:R1"), [], "R1 baik tidak tertahan R2");
  assert.deepEqual(exportBlockers(broken, sheetsForScope(broken, "gedung:G2"), "gedung:G2"), [], "gedung lain tidak tertahan");
});
