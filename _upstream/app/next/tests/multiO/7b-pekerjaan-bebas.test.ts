// Uji pemetaan kegiatan pekerjaan bebas (P0-05): item akar tanpa bab dapat
// dijadwalkan sebagai aktivitas independen lewat p.sched, tanpa hitung ganda
// dengan bab induk dan tanpa durasi yang dikarang otomatis.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/multiO/7b-pekerjaan-bebas.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { activities, compute, sCurve } from "@/domain/compute";
import { kendaliO, type O7Node } from "@/domain/multiO7";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: number | null | undefined, b: number, eps = 1e-9) => {
  assert.ok(a !== null && a !== undefined, `nilai kosong, diharapkan ${b}`);
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
};

const info: ProjectInfo = {
  name: "Sintetis", lokasi: "Sintetis", tahun: 2026, pemilik: "Uji", sumberHarga: "Sintetis", acuan: "Uji",
  overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 4, luas: 0, lantai: 1,
};

function sheet(items: WorkItem[], sched: Project["sched"]): Project {
  return {
    id: "P1", info: { ...info }, items, notes: {}, sched, prog: {}, act: {}, hasModel: false,
    schedule: { calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5, 6], holidays: [] } },
  };
}

const group = (id: string, level = 0): WorkItem => ({ id, level, type: "group", name: `Bab ${id}` });
const work = (id: string, level: number, price: number): WorkItem =>
  ({ id, level, type: "item", name: `Pekerjaan ${id}`, unit: "m2", qty: 1, price });
const node = (id: string, kind: O7Node["kind"], parentId: string | null, name: string): O7Node => ({ id, kind, parentId, name });
const multi = (root: Project, sheets: Record<string, Project>): Project => ({
  ...root,
  multiRab: { version: 1, activeId: "RA", nodes: [node("RA", "rab", null, "RAB A"), node("RB", "rab", null, "RAB B")], sheets },
});

test("P0-05: pekerjaan bebas tanpa bab dapat dijadwalkan sendiri dan masuk PV", () => {
  const p = sheet([group("gA"), work("iA", 1, 100000), work("FREE", 0, 300000)], {
    gA: { start: 0, dur: 2 },
    FREE: { start: 2, dur: 2 },
  });
  assert.equal(compute(p).totalDirect, 400000);
  assert.deepEqual(activities(p).filter((a) => !a.summary).map((a) => a.id), ["gA", "FREE"]);
  approx(sCurve(p).at(-1), 100);
  const k = kendaliO(p);
  const cov = k.coverage[0];
  assert.equal(cov.budget, 400000);
  assert.equal(cov.scheduled, 400000);
  assert.equal(cov.unscheduled, 0);
  assert.deepEqual(cov.unscheduledItems, []);
  approx(k.points.at(-1)?.planCost, 400000);
});

test("P0-05: pekerjaan di bawah bab terjadwal tidak dihitung dua kali walau punya sched sendiri", () => {
  const p = sheet([group("gA"), work("iA", 1, 100000)], {
    gA: { start: 0, dur: 2 },
    iA: { start: 1, dur: 1 },
  });
  assert.deepEqual(activities(p).filter((a) => !a.summary).map((a) => a.id), ["gA"]);
  approx(sCurve(p).at(-1), 100); // bukan 200
  const cov = kendaliO(p).coverage[0];
  assert.equal(cov.budget, 100000);
  assert.equal(cov.scheduled, 100000);
  assert.equal(cov.unscheduled, 0);
});

test("P0-05: pekerjaan bebas tanpa jadwal tetap belum terjadwal dengan alasan jelas", () => {
  const p = sheet([group("gA"), work("iA", 1, 100000), work("FREE", 0, 300000)], { gA: { start: 0, dur: 2 } });
  const cov = kendaliO(p).coverage[0];
  assert.equal(cov.budget, 400000);
  assert.equal(cov.scheduled, 100000);
  assert.equal(cov.unscheduled, 300000);
  approx(cov.scheduled / cov.budget, 0.25);
  assert.deepEqual(cov.unscheduledItems.map((i) => i.itemId), ["FREE"]);
  assert.match(cov.unscheduledItems[0].reason, /Pekerjaan bebas/);
});

test("P0-05: jadwal pekerjaan bebas yang tidak sah dilaporkan, bukan dianggap terjadwal", () => {
  const p = sheet([group("gA"), work("iA", 1, 100000), work("FREE", 0, 300000)], {
    gA: { start: 0, dur: 2 },
    FREE: { start: -1, dur: 2 },
  });
  const cov = kendaliO(p).coverage[0];
  assert.equal(cov.scheduled, 100000);
  assert.equal(cov.unscheduled, 300000);
  assert.match(cov.unscheduledItems[0].reason, /tidak sah/);
});

test("P0-05: pekerjaan bebas dua gedung dihitung sekali per sheet", () => {
  const a: Project = { ...sheet([group("gA"), work("iA", 1, 100000), work("FA", 0, 300000)], { gA: { start: 0, dur: 2 }, FA: { start: 2, dur: 2 } }), id: "PA" };
  const b: Project = { ...sheet([group("gB"), work("iB", 1, 200000), work("FB", 0, 100000)], { gB: { start: 0, dur: 2 } }), id: "PB" };
  const k = kendaliO(multi(a, { RB: b }));
  assert.deepEqual(k.coverage.map((c) => [c.sheetId, c.budget, c.scheduled, c.unscheduled]), [
    ["RA", 400000, 400000, 0],
    ["RB", 300000, 200000, 100000],
  ]);
  approx(k.points.at(-1)?.planCost, 600000); // 400.000 + 200.000 terjadwal, sekali per sheet
});

test("P0-05: progres pekerjaan bebas memakai ID itemnya sendiri", () => {
  const p: Project = {
    ...sheet([group("gA"), work("iA", 1, 100000), work("FREE", 0, 300000)], {
      gA: { start: 0, dur: 2 },
      FREE: { start: 0, dur: 2 },
    }),
    prog: { FREE: 50 },
  };
  const k = kendaliO(p, { week: 4 });
  approx(k.sheets[0].progressPct, 37.5); // 300.000 × 50% dari nilai 400.000
  approx(k.sheets[0].ev, 150000);
});
