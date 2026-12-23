// REF comparator 1/4 — HARGA.
//
// Membandingkan jalur harga aplikasi (compute/ahspCalc/summarize/resourceNeeds)
// terhadap (a) nilai acuan hitung tangan dan (b) implementasi acuan independen
// di oracle.ts yang hanya membaca data mentah fixture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ahspCalc, compute, resourceNeeds, summarize } from "@/domain/compute";
import type { Ahsp } from "@/domain/types";
import { hargaFixture, refSnapshot } from "./fixture";
import { hargaAhsp } from "./oracle";
import { approx } from "./util";

test("harga REF: AHSP sintetis = oracle independen = nilai acuan", () => {
  const { project, resources, ahsp, expected } = hargaFixture();
  const calc = ahspCalc(ahsp.code, expected.ohpPct, undefined, project);
  assert.ok(calc, "AHSP fixture harus dapat dihitung");
  const byId = new Map(resources.map((r) => [r.id, r]));
  const oracle = hargaAhsp(
    ahsp.comps.map(([id, coef]) => ({ id, kind: byId.get(id)!.kind, price: byId.get(id)!.price, coef })),
    expected.ohpPct,
  );

  // Nilai acuan hitung tangan.
  approx(calc.upah, expected.ahsp.upah, 1e-12, "upah");
  approx(calc.bahan, expected.ahsp.bahan, 1e-12, "bahan");
  approx(calc.alat, expected.ahsp.alat, 1e-12, "alat");
  approx(calc.direct, expected.ahsp.direct, 1e-12, "langsung");
  approx(calc.ohp, expected.ahsp.ohp, 1e-12, "OHP");
  approx(calc.total, expected.ahsp.total, 1e-12, "harga satuan");

  // Oracle independen (jumlah komponen per jenis, tanpa kode aplikasi).
  approx(calc.upah, oracle.upah, 1e-12, "oracle upah");
  approx(calc.bahan, oracle.bahan, 1e-12, "oracle bahan");
  approx(calc.alat, oracle.alat, 1e-12, "oracle alat");
  approx(calc.direct, oracle.direct, 1e-12, "oracle langsung");
  approx(calc.ohp, oracle.ohp, 1e-12, "oracle OHP");
  approx(calc.total, oracle.total, 1e-12, "oracle total");
  for (const line of oracle.lines) {
    const app = calc.lines.find((l) => l.r.id === line.id);
    assert.ok(app, `komponen ${line.id} harus ada`);
    approx(app.amount, line.amount, 1e-12, `komponen ${line.id}`);
  }
  assert.deepEqual(calc.missing, []);
  assert.deepEqual(calc.badCoef, []);
  assert.deepEqual(calc.badPrice, []);
});

test("harga REF: baris RAB, agregat bab dan ringkasan proyek = nilai acuan", () => {
  const { project, expected } = hargaFixture();
  const c = compute(project);
  approx(c.total, expected.summary.a, 1e-12, "total proyek");
  for (const [id, e] of Object.entries(expected.item)) {
    const r = c.byId.get(id);
    assert.ok(r, `baris ${id} harus ada`);
    approx(r.price, e.price, 1e-12, `${id} harga`);
    approx(r.volume, e.volume, 1e-12, `${id} volume`);
    approx(r.total, e.total, 1e-12, `${id} total`);
    approx(r.totalDirect, e.totalDirect, 1e-12, `${id} total langsung`);
  }
  const bab = c.byId.get("g1");
  assert.ok(bab);
  approx(bab.total, expected.summary.a, 1e-12, "agregat bab");

  const s = summarize(project);
  const e = expected.summary;
  approx(s.a, e.a, 1e-12, "A");
  approx(s.x, e.x, 1e-12, "NONPPN");
  approx(s.dpp, e.dpp, 1e-12, "DPP");
  approx(s.ppnRate, e.ppnRate, 1e-12, "tarif PPN");
  approx(s.pajak, e.pajak, 1e-12, "PPN");
  approx(s.totalAkhir, e.totalAkhir, 1e-12, "total akhir");
  approx(s.bulat, e.bulat, 1e-12, "pembulatan");
  approx(s.pembulatan, e.pembulatan, 1e-12, "koreksi pembulatan");
  approx(s.rap, e.rap, 1e-12, "RAP");
  assert.equal(s.taxableItems, e.taxableItems);
  assert.equal(s.nonTaxItems, e.nonTaxItems);
});

test("harga REF: urutan harga override > snapshot > master", () => {
  const { project, ahsp, expected } = hargaFixture();
  // Override U1 100.000 -> 120.000: langsung 275.000, OHP 10% = 27.500.
  const withOv = { ...project, priceOv: { U1: 120000 } };
  approx(ahspCalc(ahsp.code, expected.ohpPct, withOv.priceOv, withOv)!.total, 302500, 1e-12, "override");
  // Snapshot U1 90.000: langsung 260.000, OHP 26.000.
  const withSnap = { ...project, snapshotProyek: refSnapshot([["U1", 90000]]) };
  approx(ahspCalc(ahsp.code, expected.ohpPct, undefined, withSnap)!.total, 286000, 1e-12, "snapshot");
  // Override tetap menang atas snapshot.
  const both = { ...withSnap, priceOv: { U1: 120000 } };
  approx(ahspCalc(ahsp.code, expected.ohpPct, both.priceOv, both)!.total, 302500, 1e-12, "override > snapshot");
});

test("harga REF: komponen hilang dilaporkan, bukan dilewati diam-diam", () => {
  const { project } = hargaFixture();
  const missingAhsp: Ahsp = { code: "REF.MISS", name: "AHSP komponen hilang", unit: "m³", comps: [["TIDAK-ADA", 1]] };
  const p = { ...project, customAhsp: [...(project.customAhsp ?? []), missingAhsp] };
  const calc = ahspCalc(missingAhsp.code, 0, undefined, p);
  assert.ok(calc);
  assert.deepEqual(calc.missing, ["TIDAK-ADA"]);
});

test("harga REF: kebutuhan sumber daya = volume × koefisien × harga", () => {
  const { project, expected } = hargaFixture();
  const needs = resourceNeeds(project);
  assert.deepEqual(needs.map((n) => n.r.id), expected.needs.map((n) => n.id));
  for (const e of expected.needs) {
    const n = needs.find((x) => x.r.id === e.id)!;
    approx(n.qty, e.qty, 1e-12, `${e.id} qty`);
    approx(n.amount, e.amount, 1e-12, `${e.id} amount`);
  }
});
