// START_COST — peta kasus KURVA S.
//
// Setiap kasus memiliki ID yang sama dengan README. Nilai pembanding adalah
// hitung tangan pada fixture (fixtures.ts) atau kontrak audit yang dinyatakan
// eksplisit; temuan dicatat apa adanya, bukan dinyatakan lulus.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, effectiveProgressAt, sCurve, summarize } from "../../src/domain/compute";
import { evmAt } from "../../src/domain/evm";
import { G4 } from "../../src/domain/reports/g4";
import type { ReportCtx } from "../../src/domain/reports/contract";
import type { Project } from "../../src/domain/types";
import { kurvaSFixture } from "./fixtures";
import { sama, temuan } from "./map";

const ctxOf = (project: Project, week: number): ReportCtx => ({
  p: project,
  c: compute(project),
  sum: summarize(project),
  week,
});

test("KS-01 sCurve rencana = hitung tangan, monoton, berakhir 100%", () => {
  const f = kurvaSFixture();
  const got = sCurve(f.project);
  sama("KS-01.panjang", f.durasi + 1, got.length);
  for (let t = 0; t <= f.durasi; t++) sama(`KS-01.t${t}`, f.plan[t], got[t], 1e-9);
  for (let t = 1; t < got.length; t++) assert.ok(got[t] >= got[t - 1] - 1e-12, `monoton t=${t}`);
  sama("KS-01.akhir", 100, got[f.durasi], 1e-9);
});

test("KS-02 Dokumen 29: rencana, aktual, PV per minggu = hitung tangan; foot PV akhir", () => {
  const f = kurvaSFixture();
  const d = G4["29"](ctxOf(f.project, f.week));
  assert.deepEqual(d.blockers, []);
  const sec = d.sections[0];
  sama("KS-02.baris", f.durasi + 1, sec.rows.length);
  for (let t = 0; t <= f.durasi; t++) {
    sama(`KS-02.minggu.t${t}`, t, Number(sec.rows[t][0]));
    sama(`KS-02.rencana.t${t}`, f.plan[t], Number(sec.rows[t][1]), 1e-9);
    sama(`KS-02.aktual.t${t}`, f.actual[t], Number(sec.rows[t][2]), 1e-9);
    sama(`KS-02.pv.t${t}`, f.pv[t], Number(sec.rows[t][3]), 1e-9);
  }
  sama("KS-02.footPV", f.pv[f.durasi], Number(sec.foot?.[0]?.[3]), 1e-9);
});

test("KS-03 opname sesudah minggu laporan tidak bocor ke minggu lampau", () => {
  const f = kurvaSFixture();
  const p: Project = {
    ...f.project,
    commercial: {
      opname: [
        ...(f.project.commercial?.opname ?? []),
        { id: "OP-A1-W5", week: 5, activityId: "a1", pct: 90, note: "" },
      ],
    },
  };
  const e2 = effectiveProgressAt(p, "a1", 2);
  sama("KS-03.minggu2.pct", 50, e2.pct);
  sama("KS-03.minggu2.sumber", "opname", e2.source);
  const e5 = effectiveProgressAt(p, "a1", 5);
  sama("KS-03.minggu5.pct", 90, e5.pct);
  sama("KS-03.minggu5.entri", "OP-A1-W5", e5.entryId);
});

test("KS-04 entri opname minggu sama: entri terakhir dalam register menang", () => {
  const f = kurvaSFixture();
  const p: Project = {
    ...f.project,
    commercial: {
      opname: [
        { id: "OP-A2-W2a", week: 2, activityId: "a2", pct: 40, note: "" },
        { id: "OP-A2-W2b", week: 2, activityId: "a2", pct: 100, note: "" },
      ],
    },
  };
  const e = effectiveProgressAt(p, "a2", 2);
  sama("KS-04.pct", 100, e.pct);
  sama("KS-04.entri", "OP-A2-W2b", e.entryId);
});

test("KS-05 progres lama menjadi fallback sebelum entri opname", () => {
  const f = kurvaSFixture();
  const p: Project = { ...f.project, prog: { a1: 25 } };
  const e0 = effectiveProgressAt(p, "a1", 0);
  sama("KS-05.minggu0.pct", 25, e0.pct);
  sama("KS-05.minggu0.sumber", "legacy", e0.source);
  const e1 = effectiveProgressAt(p, "a1", 1);
  sama("KS-05.minggu1.pct", 50, e1.pct);
  sama("KS-05.minggu1.sumber", "opname", e1.source);
});

test("KS-06 EVM minggu laporan = hitung tangan", () => {
  const f = kurvaSFixture();
  const v = evmAt(f.project, f.week);
  sama("KS-06.bac", f.evm.bac, v.bac, 1e-9);
  sama("KS-06.pv", f.evm.pv, v.pv, 1e-9);
  sama("KS-06.ev", f.evm.ev, v.ev, 1e-9);
  sama("KS-06.ac", f.evm.ac, v.ac, 1e-9);
  sama("KS-06.cpi", f.evm.cpi, v.cpiMeasured ?? NaN, 1e-9);
  sama("KS-06.spi", f.evm.spi, v.spiMeasured ?? NaN, 1e-9);
  sama("KS-06.forecast", f.evm.forecast, v.forecastMeasured ?? NaN, 1e-9);
  sama("KS-06.pctSelesai", f.evm.pctComplete, v.pctCompleteMeasured ?? NaN, 1e-9);
  sama("KS-06.sumberAC", "legacy", v.acSource);
  assert.deepEqual(v.missing, []);
});

test("KS-07 tanpa aktivitas terjadwal: Dokumen 29 menahan dengan alasan jujur", () => {
  const f = kurvaSFixture();
  const p: Project = { ...f.project, sched: {} };
  const d = G4["29"](ctxOf(p, f.week));
  sama("KS-07.jumlahBlocker", 1, d.blockers.length);
  sama("KS-07.blocker", true, /Belum ada aktivitas terjadwal/.test(d.blockers[0]));
});

test("KS-08 TEMUAN P0-05: pekerjaan bebas bernilai di RAB tidak masuk Kurva S dan tidak diberi peringatan", () => {
  const f = kurvaSFixture();
  const p: Project = {
    ...f.project,
    items: [
      ...f.project.items,
      { id: "i3", level: 0, type: "item", name: "Pekerjaan bebas", unit: "ls", qty: 1, price: 400 },
    ],
  };
  const c = compute(p);
  sama("KS-08.totalRAB", 1200, c.total);
  const kurva = sCurve(p);
  const d = G4["29"](ctxOf(p, f.week));
  const pvAkhir = Number(d.sections[0].foot?.[0]?.[3]);
  temuan(
    "KS-08",
    { akhirKurva: "di bawah 100% ATAU ada peringatan cakupan", pvAkhir: 1200 },
    { akhirKurva: kurva[f.durasi], pvAkhir, blockers: d.blockers.length },
    "pekerjaan bebas Rp400 tidak terjadwal tidak menambah PV (800) dan kurva tetap 100%",
  );
  sama("KS-08.akhirKurva", 100, kurva[f.durasi], 1e-9);
  sama("KS-08.pvAkhir", 800, pvAkhir, 1e-9);
  sama("KS-08.blockers", 0, d.blockers.length);
});
