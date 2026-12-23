// REF comparator 3/4 — KURVA S.
//
// Jadwal eksplisit dua aktivitas dengan bobot yang dapat dihitung tangan.
// sCurve() dan laporan 29 dibandingkan terhadap oracle kurva independen dan
// terhadap nilai acuan; EVM/SPI memakai oracle yang sama.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, sCurve, summarize } from "@/domain/compute";
import { evmAt } from "@/domain/evm";
import { G4 } from "@/domain/reports/g4";
import type { ReportCtx } from "@/domain/reports/contract";
import { kurvaFixture } from "./fixture";
import { evmOracle, kurvaSAktual, kurvaSRencana, pvKumulatif } from "./oracle";
import { approx } from "./util";

const ctxOf = (week: number): ReportCtx => {
  const f = kurvaFixture();
  return { p: f.project, c: compute(f.project), sum: summarize(f.project), week };
};

test("S REF: sCurve = hitung tangan = oracle, monoton dan berakhir 100%", () => {
  const f = kurvaFixture();
  const got = sCurve(f.project);
  const oracle = kurvaSRencana(f.activities, f.durasi);
  assert.equal(got.length, f.durasi + 1);
  for (let t = 0; t <= f.durasi; t++) {
    approx(got[t], f.plan[t], 1e-12, `sCurve t=${t}`);
    approx(oracle[t], f.plan[t], 1e-12, `oracle t=${t}`);
  }
  for (let t = 1; t < got.length; t++) assert.ok(got[t] >= got[t - 1] - 1e-12, `monoton t=${t}`);
  approx(got[f.durasi], 100, 1e-12, "akhir kurva");
});

test("S REF: laporan 29 rencana/aktual/PV = nilai acuan", () => {
  const f = kurvaFixture();
  const d = G4["29"](ctxOf(f.week));
  assert.deepEqual(d.blockers, []);
  const sec = d.sections[0];
  assert.equal(sec.rows.length, f.durasi + 1);
  for (let t = 0; t <= f.durasi; t++) {
    const row = sec.rows[t];
    approx(Number(row[0]), t, 1e-12, `minggu t=${t}`);
    approx(Number(row[1]), f.plan[t], 1e-12, `rencana t=${t}`);
    approx(Number(row[2]), f.actual[t], 1e-12, `aktual t=${t}`);
    approx(Number(row[3]), f.pv[t], 1e-12, `PV t=${t}`);
    // Oracle dihitung ulang dari jadwal + register opname.
    approx(kurvaSAktual(f.activities, f.opname, t, f.week), f.actual[t], 1e-12, `oracle aktual t=${t}`);
    approx(pvKumulatif(f.activities, t), f.pv[t], 1e-12, `oracle PV t=${t}`);
  }
  assert.deepEqual(sec.foot?.[0]?.slice(-1), [f.pv[f.durasi]]);
});

test("S REF: EVM/SPI minggu 2 = oracle", () => {
  const f = kurvaFixture();
  const v = evmAt(f.project, f.week);
  const o = evmOracle(f.activities, f.opname, f.actualById, f.week, f.durasi);
  approx(v.bac, f.evm.bac, 1e-12, "BAC acuan");
  approx(v.pv, f.evm.pv, 1e-12, "PV acuan");
  approx(v.ev, f.evm.ev, 1e-12, "EV acuan");
  approx(v.ac, f.evm.ac, 1e-12, "AC acuan");
  approx(v.bac, o.bac, 1e-12, "BAC oracle");
  approx(v.pv, o.pv, 1e-12, "PV oracle");
  approx(v.ev, o.ev, 1e-12, "EV oracle");
  approx(v.ac, o.ac, 1e-12, "AC oracle");
  approx(v.cpiMeasured, o.cpi, 1e-12, "CPI");
  approx(v.spiMeasured, o.spi, 1e-12, "SPI");
  approx(v.forecastMeasured, o.forecast, 1e-12, "forecast");
  approx(v.pctCompleteMeasured, o.pctComplete, 1e-12, "persen selesai");
  approx(v.spiMeasured, f.evm.spi, 1e-12, "SPI acuan");
  assert.equal(v.acSource, "legacy");
  assert.deepEqual(v.missing, []);
});
