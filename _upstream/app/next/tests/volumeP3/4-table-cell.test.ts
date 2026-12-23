// Uji P3 (A3) bagian 4 — sel tabel fleksibel dan kumpulan rumus saling
// bergantung (deteksi siklus; kontrak bersama graf A4).
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/volumeP3/4-table-cell.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { VolumeCell, VolumeColumn } from "@/domain/types";
import { evaluateFormulaSet, evaluateTableCell, type FormulaContext } from "@/domain/volumeP3";

const col = (type: VolumeColumn["type"], x: Partial<VolumeColumn> = {}): VolumeColumn => ({ id: `VC-${type}`, name: `Kolom ${type}`, type, ...x });
const cells = (entries: Record<string, number | string>) => new Map(Object.entries(entries));

test("evaluateTableCell: rumus mempertahankan raw dan status ok", () => {
  const cell: VolumeCell = { raw: "=B2*2", dec: 2, value: 999, status: "stale", msg: "lama" };
  const out = evaluateTableCell(cell, col("formula"), { cells: cells({ B2: 3 }) });
  assert.equal(out.raw, "=B2*2");
  assert.equal(out.value, 6);
  assert.equal(out.status, "ok");
  assert.equal(out.msg, undefined);
  assert.equal(out.dec, 2);
  // Masukan tidak berubah.
  assert.equal(cell.value, 999);
  assert.equal(cell.status, "stale");
});

test("evaluateTableCell: galat rumus → status error, raw tetap", () => {
  const out = evaluateTableCell({ raw: "=1/0" }, col("formula"));
  assert.equal(out.raw, "=1/0");
  assert.equal(out.value, null);
  assert.equal(out.status, "error");
  assert.match(out.msg ?? "", /pembagian dengan nol/);
});

test("evaluateTableCell: kosong bukan nol (tidak menimpa nilai lama)", () => {
  assert.deepEqual(evaluateTableCell({}, col("number")), {});
  const withValue: VolumeCell = { value: 7, status: "ok" };
  assert.deepEqual(evaluateTableCell(withValue, col("number")), withValue);
});

test("evaluateTableCell: teks, pilihan, angka, persen, satuan, referensi, BIM", () => {
  assert.deepEqual(evaluateTableCell({ raw: "halo" }, col("text")), { raw: "halo", value: "halo", status: "ok" });
  assert.equal(evaluateTableCell({ raw: "dinding" }, col("choice", { options: ["dinding", "kolom"] })).status, "ok");
  const badChoice = evaluateTableCell({ raw: "atap" }, col("choice", { options: ["dinding", "kolom"] }));
  assert.equal(badChoice.status, "error");
  assert.match(badChoice.msg ?? "", /tidak ada di daftar/);
  assert.equal(evaluateTableCell({ raw: "1.250,5" }, col("number")).value, 1250.5);
  assert.equal(evaluateTableCell({ raw: "12,5" }, col("percent")).value, 12.5);
  assert.equal(evaluateTableCell({ raw: "abc" }, col("number")).status, "error");
  const satuan = evaluateTableCell({ raw: "12" }, col("unit", { unit: "m²" }));
  assert.deepEqual([satuan.value, satuan.unit, satuan.status], [12, "m²", "ok"]);
  const satuanKosong = evaluateTableCell({ raw: "12" }, col("unit"));
  assert.equal(satuanKosong.status, "warn");
  assert.match(satuanKosong.msg ?? "", /satuan/);
  const ref: VolumeCell = { value: 25.82, refIds: ["VR-1"] };
  assert.deepEqual(evaluateTableCell(ref, col("reference")), ref);
  const bim: VolumeCell = { value: 35, refIds: ["EL-1"] };
  assert.deepEqual(evaluateTableCell(bim, col("bim")), bim);
});

test("evaluateFormulaSet: rantai rumus saling bergantung dihitung sekali", () => {
  const r = evaluateFormulaSet(
    [
      { key: "A1", expr: "=B1+1" },
      { key: "B1", expr: "=C1*2" },
      { key: "D1", expr: "=SUM(A1:B1)" },
    ],
    { cells: cells({ C1: 5 }) },
  );
  assert.equal(r.cycles.length, 0);
  const val = (k: string) => {
    const x = r.results.get(k);
    assert.ok(x && x.ok, `${k} gagal`);
    return (x as { ok: true; value: number }).value;
  };
  assert.equal(val("B1"), 10);
  assert.equal(val("A1"), 11);
  assert.equal(val("D1"), 21);
});

test("evaluateFormulaSet: siklus terdeteksi tanpa rekursi tak berujung", () => {
  const r = evaluateFormulaSet([
    { key: "A1", expr: "=B1" },
    { key: "B1", expr: "=A1" },
    { key: "C1", expr: "=1+2" },
  ]);
  assert.deepEqual(r.cycles, [["A1", "B1", "A1"]]);
  assert.equal(r.results.get("A1")?.ok, false);
  assert.equal(r.results.get("B1")?.ok, false);
  assert.match((r.results.get("A1") as { ok: false; error: string }).error, /melingkar/);
  // Entri bebas tetap dihitung.
  assert.deepEqual(r.results.get("C1"), { ok: true, value: 3 });
});

test("evaluateFormulaSet: siklus diri dan rantai panjang", () => {
  const self = evaluateFormulaSet([{ key: "X1", expr: "=X1+1" }]);
  assert.deepEqual(self.cycles, [["X1", "X1"]]);
  const chain = evaluateFormulaSet([
    { key: "A1", expr: "=B1" },
    { key: "B1", expr: "=C1" },
    { key: "C1", expr: "=A1" },
  ]);
  assert.deepEqual(chain.cycles, [["A1", "B1", "C1", "A1"]]);
});

test("evaluateFormulaSet: teks sel tetap tidak dieksekusi", () => {
  const r = evaluateFormulaSet([{ key: "A1", expr: "=C1" }], { cells: cells({ C1: "=1+1" }) });
  assert.equal(r.results.get("A1")?.ok, false);
});

test("evaluateFormulaSet: rentang ikut menyelesaikan rumus di dalamnya", () => {
  const r = evaluateFormulaSet([
    { key: "A1", expr: "=SUM(B1:B2)" },
    { key: "B1", expr: "=1+1" },
    { key: "B2", expr: "=3" },
  ]);
  assert.deepEqual(r.results.get("A1"), { ok: true, value: 5 });
});

test("evaluateFormulaSet: konteks sheet statis tetap bisa dirujuk", () => {
  const ctx: FormulaContext = { sheets: { S2: { cells: cells({ B2: 4 }) } } };
  const r = evaluateFormulaSet([{ key: "A1", expr: "=S2!B2*2" }], ctx);
  assert.deepEqual(r.results.get("A1"), { ok: true, value: 8 });
});

test("evaluateFormulaSet: rantai sangat panjang dibatasi, bukan stack overflow", () => {
  const entries = Array.from({ length: 300 }, (_, i) => ({ key: `K${i + 1}`, expr: `=K${i + 2}` }));
  entries.push({ key: "K301", expr: "=1" });
  const r = evaluateFormulaSet(entries);
  assert.equal(r.results.get("K1")?.ok, false);
  assert.match((r.results.get("K1") as { ok: false; error: string }).error, /terlalu panjang/);
  assert.deepEqual(r.results.get("K301"), { ok: true, value: 1 });
});
