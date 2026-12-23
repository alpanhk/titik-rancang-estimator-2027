// Uji integrasi O6 dengan pemilik lain (bukan cermin):
// - A1 domain/multiO.ts: fixture sah, listSheets = urutan O6, area/kunci sama.
// - A4 domain/rekapO.ts: angka O6 == angka rekap resmi, per sheet dan seluruh pohon.
import { test } from "node:test";
import assert from "node:assert/strict";
import { listSheets, validateMulti } from "@/domain/multiO";
import { rekapO, sheetRekapO } from "@/domain/rekapO";
import { listSheetRefs, scopeSummary, sheetsForScope, totalsOf } from "@/domain/multiO6model";
import { multiFixture } from "./6-fixture";

const dekat = (a: number, b: number, label: string) => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} != ${b}`);

test("O6-I01 kontrak A1: fixture sah dan urutan sheet sama dengan listSheets", () => {
  const p = multiFixture();
  assert.deepEqual(validateMulti(p), [], "tidak ada masalah struktur");
  const a1 = listSheets(p);
  const o6 = listSheetRefs(p);
  assert.deepEqual(o6.map((r) => r.node?.id), a1.map((s) => s.node.id));
  assert.deepEqual(o6.map((r) => r.title), a1.map((s) => s.node.name));
  assert.equal(o6[0].project, p, "sheet aktif memakai objek root (cache tetap)");
});

test("O6-I02 angka O6 == rekapO A4 per sheet dan seluruh pohon (tidak dijumlah ganda)", () => {
  const p = multiFixture();
  for (const ref of listSheetRefs(p)) {
    const t = totalsOf(ref.project);
    assert.ok(t);
    const a4 = sheetRekapO(ref.project);
    dekat(t.summary.a, a4.summary.a, `dasar ${ref.title}`);
    dekat(t.summary.pajak, a4.summary.pajak, `ppn ${ref.title}`);
    dekat(t.summary.totalAkhir, a4.summary.totalAkhir, `total ${ref.title}`);
  }
  const a4 = rekapO(p);
  const o6 = scopeSummary(sheetsForScope(p, "semua"));
  dekat(o6.dasar, a4.dasar, "dasar seluruh pohon");
  dekat(o6.ppn, a4.ppn, "ppn seluruh pohon");
  dekat(o6.total, a4.total, "total seluruh pohon");
  assert.equal(o6.sheets, 4);
});

test("O6-I03 area dan kunci dari A1 dipakai apa adanya", () => {
  const p = multiFixture();
  const r4 = listSheetRefs(p).find((r) => r.node?.id === "R4");
  assert.ok(r4);
  assert.equal(r4.area, "1802");
  assert.equal(r4.locked, false);
});

test("O6-I04 total resmi O6 == bulat rekapO A4 per sheet dan seluruh pohon", () => {
  const p = multiFixture();
  for (const ref of listSheetRefs(p)) {
    const t = totalsOf(ref.project);
    assert.ok(t);
    dekat(t.summary.bulat, sheetRekapO(ref.project).summary.bulat, `bulat ${ref.title}`);
    dekat(t.summary.pembulatan, sheetRekapO(ref.project).summary.pembulatan, `pembulatan ${ref.title}`);
  }
  const a4 = rekapO(p);
  const o6 = scopeSummary(sheetsForScope(p, "semua"));
  dekat(o6.basis, a4.total, "basis sebelum pembulatan == total rekapO");
  dekat(o6.bulat, a4.bulat, "bulat seluruh pohon == rekapO.bulat");
  dekat(o6.totalResmi, a4.bulat, "total resmi O6 == rekapO.bulat");
  dekat(o6.pembulatan, a4.pembulatan, "selisih agregat == rekapO.pembulatan");
  dekat(o6.totalResmi, o6.basis + o6.pembulatan, "resmi = basis + selisih");
});
