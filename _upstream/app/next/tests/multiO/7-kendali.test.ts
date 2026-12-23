// Uji terarah O7 MultiKendali: beda tanggal, progres, agregasi biaya & bobot,
// tanpa hitung ganda, identitas kegiatan per sheet, tanggal tidak sah.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/multiO/7-kendali.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { activities, compute, sCurve } from "@/domain/compute";
import { activityKeyO, detailO, kendaliO, sCurveO, type O7Issue, type O7Node } from "@/domain/multiO7";
import { ctxOf60 } from "@/domain/reports";
import { G4 } from "@/domain/reports/g4";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { openXlsx, parseCells } from "../../../../P9/support/xlsx";
import { switchSheet } from "@/domain/multiO";
import { rekapO } from "@/domain/rekapO";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: number | null | undefined, b: number, eps = 1e-9) => {
  assert.ok(a !== null && a !== undefined, `nilai kosong, diharapkan ${b}`);
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
};

interface GroupSpec {
  id: string;
  name?: string;
  start: number;
  dur: number;
  items: { id?: string; qty: number; price: number }[];
}
interface SheetOpts {
  info?: Partial<ProjectInfo>;
  calendar?: string | null;
  prog?: Record<string, number>;
  act?: Record<string, number>;
  opname?: [number, string, number][];
  actual?: [number, string, number][];
}

function mkSheet(id: string, groups: GroupSpec[], o: SheetOpts = {}): Project {
  const items: WorkItem[] = [];
  const sched: Project["sched"] = {};
  for (const g of groups) {
    items.push({ id: g.id, level: 0, type: "group", name: g.name ?? g.id });
    sched[g.id] = { start: g.start, dur: g.dur };
    g.items.forEach((it, i) =>
      items.push({ id: it.id ?? `${g.id}-I${i + 1}`, level: 1, type: "item", name: `Item ${g.id}-${i + 1}`, unit: "m2", qty: it.qty, price: it.price }),
    );
  }
  const p: Project = {
    id,
    info: {
      name: `Sheet ${id}`, lokasi: "Sintetis", tahun: 2026, pemilik: "Uji", sumberHarga: "Sintetis", acuan: "Uji",
      overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 2, luas: 0, lantai: 1, ...o.info,
    },
    items, notes: {}, sched, prog: o.prog ?? {}, act: o.act ?? {}, hasModel: false,
  };
  if (o.calendar !== null) p.schedule = { calendar: { startDate: o.calendar ?? "2026-01-05", workdays: [1, 2, 3, 4, 5, 6], holidays: [] } };
  if (o.opname?.length) p.commercial = { ...(p.commercial ?? {}), opname: o.opname.map(([week, activityId, pct], i) => ({ id: `OP-${id}-${i}`, week, activityId, pct, note: "" })) };
  if (o.actual?.length) p.commercial = { ...(p.commercial ?? {}), actualEntries: o.actual.map(([week, activityId, amount], i) => ({ id: `AC-${id}-${i}`, week, activityId, amount, category: "Material", note: "" })) };
  return p;
}

const node = (id: string, kind: O7Node["kind"], parentId: string | null, name: string, extra: Partial<O7Node> = {}): O7Node => ({ id, kind, parentId, name, ...extra });
function multi(root: Project, activeId: string, nodes: O7Node[], sheets: Record<string, Project>): Project {
  return { ...root, multiRab: { version: 1, activeId, nodes, sheets } } as Project;
}
const codes = (issues: O7Issue[]) => issues.map((i) => i.code);

test("O7.01 proyek tunggal: kurva rencana identik dengan sCurve lama", () => {
  const p = mkSheet("P1", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 2, price: 50000 }] }]);
  const k = kendaliO(p, { week: 2 });
  assert.equal(k.sheets.length, 1);
  assert.equal(k.anchorDate, "2026-01-05");
  const lama = sCurve(p);
  assert.equal(k.points.length, lama.length);
  k.points.forEach((pt, i) => approx(pt.planPct, lama[i]));
  approx(k.totals.planPct, 50);
  approx(k.totals.progressPct, 0);
  approx(k.totals.dasar, 100000);
  approx(k.totals.rap, 100000);
  assert.deepEqual(sCurveO(p, { week: 2 }), k.points);
});

test("O7.02 progres: opname per minggu, entri masa depan tidak bocor, entri minggu sama terakhir menang", () => {
  const p = mkSheet("P1", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], {
    prog: { g1: 40 },
    opname: [[1, "g1", 50], [1, "g1", 60], [3, "g1", 100]],
  });
  approx(kendaliO(p, { week: 0 }).sheets[0].progressPct, 40); // legacy sebelum entri
  approx(kendaliO(p, { week: 1 }).sheets[0].progressPct, 60); // entri minggu sama terakhir
  approx(kendaliO(p, { week: 2 }).sheets[0].progressPct, 60); // belum ada entri minggu 2
  approx(kendaliO(p, { week: 3 }).sheets[0].progressPct, 100);
  // Tanpa opname pada minggu laporan, entri minggu 3 tidak boleh muncul di minggu 2.
  assert.ok(kendaliO(p, { week: 2 }).sheets[0].progressPct < 100);
});

test("O7.03 beda tanggal: sheet bergeser pecahan minggu, bukan dipaksa mulai minggu 0", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], { calendar: "2026-01-05" });
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], { calendar: "2026-01-08" });
  const p = multi(a, "R1", [node("R1", "rab", null, "RAB A"), node("R2", "rab", null, "RAB B")], { R2: b });
  const k = kendaliO(p, { week: 1 });
  assert.equal(k.anchorDate, "2026-01-05");
  const sa = k.sheets.find((s) => s.id === "R1")!;
  const sb = k.sheets.find((s) => s.id === "R2")!;
  approx(sb.offsetWeeks, 3 / 7);
  approx(sa.planPct, 25);
  approx(sb.planPct, (100 / 7)); // x = 1 − 3/7 = 4/7; 4/7 ÷ 4 = 1/7
  approx(k.points[1].planPct, (25 + 100 / 7) / 2);
  assert.equal(k.points[1].startDate, "2026-01-12");
  assert.equal(k.points[1].endDate, "2026-01-18");
});

test("O7.04 agregasi bobot: porsi A4 dan kurva berbobot, bukan rata-rata sederhana", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }]);
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const k = kendaliO(p, { week: 2 });
  approx(k.sheets.find((s) => s.id === "R1")!.weight, 0.25);
  approx(k.sheets.find((s) => s.id === "R2")!.weight, 0.75);
  // A selesai (100%), B separuh (50%) → 0,25×100 + 0,75×50 = 62,5
  approx(k.points[2].planPct, 62.5);
  approx(k.totals.dasar, 400000);
  approx(k.points[4].planPct, 100);
});

test("O7.05 agregasi biaya: aktual tiap sheet dijumlah sekali (sheet aktif tidak ganda)", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], {
    act: { gA: 50 },
    actual: [[0, "gA", 100]],
  });
  const b = mkSheet("PB", [{ id: "gB", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }], {
    actual: [[1, "gB", 200]],
  });
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const k = kendaliO(p, { week: 1 });
  assert.equal(k.sheets.length, 2);
  approx(k.points[0].actualCost, 150); // legacy 50 + entri minggu 0 (100)
  approx(k.points[1].actualCost, 350); // + entri B minggu 1 (200), bukan 500
  approx(k.totals.ac, 350);
  approx(k.totals.rap, 400000);
  approx(k.totals.cv, k.totals.ev - 350);
});

test("O7.06 progres lintas sheet: bobot dasar, beda minggu laporan", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], { opname: [[1, "g1", 50]] });
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }], { opname: [[2, "g1", 100]] });
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  approx(kendaliO(p, { week: 0 }).points[0].progressPct, 0);
  approx(kendaliO(p, { week: 1 }).points[1].progressPct, 12.5);
  approx(kendaliO(p, { week: 2 }).points[2].progressPct, 87.5);
  approx(kendaliO(p, { week: 3 }).points[3].progressPct, 87.5);
  // Minggu laporan default = laporan terakhir sheet (minggu 2).
  assert.equal(kendaliO(p).week, 2);
});

test("O7.07 tanggal tidak sah: sheet dikecualikan dengan alasan, bukan dipaksa minggu 0", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], { calendar: "2026-01-05" });
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }], { calendar: "2026-02-31" });
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const k = kendaliO(p, { week: 1 });
  assert.deepEqual(k.excluded, ["R2"]);
  assert.ok(codes(k.issues).includes("tanggal-tidak-sah"));
  assert.equal(k.totals.included, 1);
  assert.equal(k.totals.excluded, 1);
  approx(k.sheets.find((s) => s.id === "R1")!.weight, 1); // bobot dinormalkan ke sheet bertanggal
  approx(k.totals.dasar, 400000); // nilai uang semua sheet tetap dilaporkan
});

test("O7.08 kalender kosong: tanggal bawaan dipakai dengan peringatan eksplisit", () => {
  const p = mkSheet("P1", [{ id: "g1", start: 0, dur: 2, items: [{ qty: 1, price: 1000 }] }], { calendar: null });
  const k = kendaliO(p);
  assert.ok(codes(k.issues).includes("kalender-bawaan"));
  assert.equal(k.anchorDate, "2026-08-03"); // calendarOf() bawaan aplikasi
});

test("O7.09 pohon: jalur lokasi/gedung/RAB, area diwariskan, terkunci diwariskan, sheet ganda ditolak", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const c = mkSheet("PC", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  // Urutan saudara = urutan array: G2 dibaca sebelum G1 agar R2 (B) lebih dulu dari R4 (B).
  const nodes = [
    node("L1", "lokasi", null, "Lampung Selatan", { area: "1801" }),
    node("G2", "gedung", "L1", "Gedung Serbaguna", { locked: true }),
    node("R2", "rab", "G2", "Arsitektur"),
    node("G1", "gedung", "L1", "Gedung Gedung Simulasi A"),
    node("R1", "rab", "G1", "Struktur"),
    node("R3", "rab", "G1", "MEP"),
    node("R4", "rab", "G1", "Duplikat"),
  ];
  const p = multi(a, "R1", nodes, { R2: b, R3: c, R4: b });
  const k = kendaliO(p, { week: 2 });
  assert.equal(k.sheets.length, 3); // R4 memakai objek B yang sama dengan R2 → ditolak
  assert.ok(codes(k.issues).includes("sheet-ganda"));
  const s1 = k.sheets.find((s) => s.id === "R1")!;
  const s2 = k.sheets.find((s) => s.id === "R2")!;
  const s3 = k.sheets.find((s) => s.id === "R3")!;
  assert.equal(s1.path, "Lampung Selatan / Gedung Gedung Simulasi A / Struktur");
  assert.equal(s2.path, "Lampung Selatan / Gedung Serbaguna / Arsitektur");
  assert.equal(s3.path, "Lampung Selatan / Gedung Gedung Simulasi A / MEP");
  assert.equal(s1.area, "1801");
  assert.equal(s2.area, "1801"); // warisan dari L1
  assert.equal(s1.locked, false);
  assert.equal(s2.locked, true);
  assert.equal(s1.active, true);
});

test("O7.10 identitas kegiatan per sheet: kunci gabungan, bukan ID item telanjang", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ id: "i1", qty: 1, price: 100000 }] }], { opname: [[1, "g1", 50]] });
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ id: "i1", qty: 1, price: 300000 }] }], { opname: [[1, "g1", 100]] });
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const da = detailO(p, "R1", 1);
  const db = detailO(p, "R2", 1);
  assert.equal(da.rows.length, 1);
  assert.equal(da.rows[0].key, "R1::g1");
  assert.equal(db.rows[0].key, "R2::g1");
  assert.notEqual(da.rows[0].key, db.rows[0].key);
  assert.equal(activityKeyO("R1", "g1"), "R1::g1");
  approx(da.rows[0].progressPct, 50);
  approx(db.rows[0].progressPct, 100);
  approx(da.rows[0].weightPct, 100);
});

test("O7.11 activeId bukan RAB: proyek akar tetap tampil sekali sebagai sheet aktif", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const p = multi(a, "L1", [node("L1", "lokasi", null, "Lokasi Uji"), node("R1", "rab", "L1", "RAB B")], { R1: b });
  const k = kendaliO(p, { week: 1 });
  assert.equal(k.sheets.length, 2);
  assert.equal(k.sheets.filter((s) => s.active).length, 1);
  assert.ok(k.issues.some((i) => i.code === "sheet-aktif-tidak-rab" && i.level === "error"));
  approx(k.totals.dasar, 200000);
});

test("O7.12 sheet hilang dan sheet yatim dilaporkan, bukan dikarang", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const p = multi(a, "R1", [node("R1", "rab", null, "Aktif"), node("R2", "rab", null, "Hilang")], { R3: b });
  const k = kendaliO(p);
  assert.equal(k.sheets.length, 1);
  const pesan = k.issues.filter((i) => i.code === "multi-tidak-sah").map((i) => i.message).join(" | ");
  assert.match(pesan, /tanpa sheet/); // node R2 tanpa isi
  assert.match(pesan, /tanpa node/); // sheets.R3 tanpa node
});

test("O7.13 node ganda dan siklus pohon: peringatan eksplisit, tidak berputar", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const dup = multi(a, "R1", [node("R1", "rab", null, "Satu"), node("R1", "rab", null, "Duplikat")], {});
  const kd = kendaliO(dup);
  assert.ok(kd.issues.some((i) => i.code === "multi-tidak-sah" && /id node ganda/i.test(i.message)));
  const cyc = multi(a, "R1", [node("C1", "lokasi", "C2", "C1"), node("C2", "lokasi", "C1", "C2")], {});
  const kc = kendaliO(cyc);
  assert.ok(kc.issues.some((i) => i.code === "multi-tidak-sah" && /siklus induk/i.test(i.message)));
  assert.equal(kc.sheets.filter((s) => s.active).length, 1);
});

test("O7.14 kebijakan rekap A4 dapat dipasang tanpa mengubah modul", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }]);
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const k = kendaliO(p, {
    week: 1,
    rekapOf: (q) => (q.id === "PA" ? { dasar: 50, ppn: 5, total: 55 } : { dasar: 150, ppn: 15, total: 165 }),
  });
  approx(k.sheets.find((s) => s.id === "R1")!.weight, 0.25);
  approx(k.sheets.find((s) => s.id === "R2")!.weight, 0.75);
  approx(k.totals.dasar, 200);
  approx(k.totals.ppn, 20);
  approx(k.totals.total, 220);
});

test("O7.15 murni: proyek tidak diubah oleh agregasi", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 100000 }] }], { opname: [[1, "g1", 50]] });
  const b = mkSheet("PB", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }], { actual: [[1, "g1", 10]] });
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const before = JSON.stringify(p);
  kendaliO(p, { week: 3 });
  detailO(p, "R1", 3);
  assert.equal(JSON.stringify(p), before);
});

test("O7.16 horizon dibatasi keras dengan alasan, minggu terpilih dijepit", () => {
  const p = mkSheet("P1", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 1, price: 1000 }] }], { info: { durasi: 5000 } });
  const k = kendaliO(p, { maxWeeks: 10, week: 999 });
  assert.equal(k.horizon, 10);
  assert.equal(k.points.length, 11);
  assert.equal(k.week, 10);
  assert.ok(codes(k.issues).includes("horizon-dipotong"));
});

test("O7.17 identitas kontainer sama (kontrak A1): semua sheet dihitung sekali, tidak dedup per id", () => {
  const a = mkSheet("PA", [{ id: "g1", start: 0, dur: 4, items: [{ qty: 2, price: 50000 }] }], { info: { ppn: 11 }, calendar: "2026-01-05" });
  const b0 = mkSheet("PB", [{ id: "g1", start: 1, dur: 3, items: [{ qty: 1, price: 300000 }] }], { info: { ppn: 0 }, calendar: "2026-01-12" });
  const c0 = mkSheet("PC", [{ id: "g1", start: 2, dur: 2, items: [{ qty: 5, price: 20000 }] }], { info: { ppn: 11 }, calendar: "2026-01-05" });
  // Kontrak A1: sheet nonaktif berbagi id/nama kontainer dengan proyek induk.
  const b: Project = { ...b0, id: a.id, info: { ...b0.info, name: a.info.name } };
  const c: Project = { ...c0, id: a.id, info: { ...c0.info, name: a.info.name } };
  const p = multi(
    a,
    "R1",
    [
      node("L1", "lokasi", null, "Lampung Tengah", { area: "1802" }),
      node("G1", "gedung", "L1", "Gedung Gedung Simulasi A"),
      node("R1", "rab", "G1", "Struktur"),
      node("R2", "rab", "G1", "Arsitektur"),
      node("R3", "rab", "L1", "MEP"),
    ],
    { R2: b, R3: c },
  );
  const k = kendaliO(p, { week: 2 });
  assert.equal(k.sheets.length, 3); // bukan 1 walau id kontainer sama
  assert.deepEqual([...new Set(k.sheets.map((s) => s.projectId))], [a.id]); // memang berbagi id
  const perSheet = k.sheets.reduce((s, x) => s + x.dasar, 0);
  approx(k.totals.dasar, perSheet);
  assert.ok(k.totals.dasar > k.sheets[0].dasar); // bukti tidak kolaps ke sheet pertama
  assert.ok(!k.issues.some((i) => i.code === "rekap-tidak-konsisten"));
  // rekapO A4 saat ini men-dedup sheet per project.id (cacat integrasi A4, dilaporkan):
  // bandingkan total pohon hanya bila A4 sudah menghitung semua sheet.
  const tree = rekapO(p);
  if (tree.sheetCount === 3) {
    approx(k.totals.dasar, tree.dasar);
    approx(k.totals.ppn, tree.ppn);
    approx(k.totals.total, tree.total);
  }
});

test("O7.19 penerimaan audit: PV = Σ RAP × fraksi (rupiah), EV = Σ RAP × fraksi progres", () => {
  const a = mkSheet("PA", [{ id: "GA", start: 0, dur: 2, items: [{ id: "A1", qty: 1, price: 1000 }, { id: "A2", qty: 1, price: 3000 }] }], {
    info: { durasi: 5, minggu: 1, overhead: 0, profit: 0, ppn: 0 },
    prog: { GA: 50 },
    act: { GA: 500 },
    opname: [[1, "GA", 80]],
    actual: [[1, "GA", 700]],
  });
  const b = mkSheet("PB", [{ id: "GB", start: 1, dur: 3, items: [{ id: "B1", qty: 1, price: 6000 }] }], {
    info: { durasi: 5, minggu: 1, overhead: 0, profit: 0, ppn: 0 },
  });
  const p = multi(a, "R1", [node("R1", "rab", null, "A"), node("R2", "rab", null, "B")], { R2: b });
  const k = kendaliO(p, { week: 1 });
  const pt = k.points[1];
  assert.equal(pt.planCost, 2000); // 4.000 × 0,5 + 6.000 × 0
  assert.equal(k.totals.pv, 2000);
  assert.equal(pt.earnedCost, 3200); // 4.000 × 80%
  assert.equal(k.totals.ev, 3200);
  assert.equal(k.totals.ac, 1200); // 500 legacy + 700 entri minggu 1
  approx(k.totals.spi, 1.6);
  approx(k.totals.cpi, 3200 / 1200);
  const sa = k.sheets.find((s) => s.id === "R1")!;
  assert.equal(sa.pv, 2000);
  assert.equal(sa.ev, 3200);
  assert.equal(sa.ac, 1200);
  assert.equal(k.sheets.find((s) => s.id === "R2")!.pv, 0);
  // detailO memakai rumus EV yang sama per kegiatan.
  approx(detailO(p, "R1", 1).rows[0].ev, 3200);
});

// Bukti audit perilaku sekarang, bukan kontrak penerimaan perbaikan.
test("AUDIT Kurva S: Jadwal dan Dokumen 29 mengikuti sheet aktif; Kendali mencakup dua gedung", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "gB", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }]);
  const p = multi(a, "RA", [node("GA", "gedung", null, "Gedung A"), node("GB", "gedung", null, "Gedung B"), node("RA", "rab", "GA", "RAB A"), node("RB", "rab", "GB", "RAB B")], { RB: b });
  const switched = switchSheet(p, "RB");
  const pv = (project: Project) => G4["29"](ctxOf60(project)).sections[0].rows.at(-1)?.[3];
  assert.deepEqual(activities(p).filter(a => !a.summary).map(a => a.id), ["gA"]);
  approx(sCurve(p)[2], 100);
  approx(sCurve(switched)[2], 50);
  assert.equal(pv(p), 100000);
  assert.equal(pv(switched), 300000);
  for (const project of [p, switched]) {
    const all = kendaliO(project);
    approx(all.points[2].planPct, 62.5);
    approx(all.points.at(-1)?.planCost, 400000);
  }
});

test("AUDIT Kurva S: pekerjaan bebas tanpa bab hilang meski bernilai di RAB", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const p: Project = { ...a, items: [...a.items, { id: "FREE", level: 0, type: "item", name: "Pekerjaan bebas", qty: 1, price: 300000 }] };
  approx(compute(p).totalDirect, 400000);
  assert.equal(activities(p).filter(a => !a.summary).length, 1);
  approx(sCurve(p)[2], 100);
  const k = kendaliO(p);
  approx(k.points.at(-1)?.planCost, 100000);
  assert.ok(!codes(k.issues).includes("tanpa-jadwal"));
});

test("AUDIT Kurva S: gedung lain belum dijadwalkan tidak menambah PV dan diberi peringatan", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PB", [{ id: "gB", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }]);
  const p = multi(a, "RA", [node("RA", "rab", null, "A"), node("RB", "rab", null, "B")], { RB: { ...b, sched: {} } });
  const k = kendaliO(p);
  approx(k.points.at(-1)?.planPct, 25);
  approx(k.points.at(-1)?.planCost, 100000);
  assert.ok(k.issues.some(i => i.code === "tanpa-jadwal" && i.sheetId === "RB"));
});

test("cakupan memisahkan Rp100.000 terjadwal dan Rp300.000 pekerjaan bebas", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const p: Project = { ...a, items: [...a.items, { id: "FREE", level: 0, type: "item", name: "Pekerjaan bebas", qty: 1, price: 300000 }] };
  const coverage = kendaliO(p).coverage[0];
  assert.equal(coverage.budget, 400000);
  assert.equal(coverage.scheduled, 100000);
  assert.equal(coverage.unscheduled, 300000);
  assert.equal(coverage.scheduled / coverage.budget, 0.25);
  assert.deepEqual(coverage.unscheduledItems.map((i) => i.itemId), ["FREE"]);
});

test("Dokumen 29 seluruh proyek memakai titik Kendali yang sama setelah pindah sheet", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("PA", [{ id: "gB", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }]);
  const p = multi(a, "RA", [node("RA", "rab", null, "A"), node("RB", "rab", null, "B")], { RB: b });
  const build = (project: Project) => G4["29"]({ ...ctxOf60(project), scheduleScope: "semua" });
  const doc = build(p);
  assert.deepEqual(doc.blockers, []);
  assert.deepEqual(doc.sections, build(switchSheet(p, "RB")).sections);
  const rows = doc.sections[0].rows;
  assert.equal(rows[2][2], 62.5);
  assert.equal(rows.at(-1)?.[4], 400000);
  assert.deepEqual(doc.sections[1].rows.map(row => row.slice(1)), [[100000, 100000, 0, 0], [300000, 300000, 0, 0]]);
});

test("Dokumen 29 gedung terpilih tidak memasukkan RAB aktif di luar gedung", () => {
  const a = mkSheet("P", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 100000 }] }]);
  const b = mkSheet("P", [{ id: "gB", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }], { calendar: "2026-01-12" });
  const p = multi(a, "RA", [node("GA", "gedung", null, "Gedung A"), node("GB", "gedung", null, "Gedung B"), node("RA", "rab", "GA", "RAB A"), node("RB", "rab", "GB", "RAB B")], { RB: b });
  const k = kendaliO(p, { rootId: "GB" });
  assert.deepEqual(k.sheets.map(s => s.id), ["RB"]);
  assert.equal(k.anchorDate, "2026-01-12");
  const build = (project: Project) => G4["29"]({ ...ctxOf60(project), scheduleScope: "gedung:GB" });
  const result = build(p);
  assert.deepEqual(result.blockers, []);
  assert.deepEqual(result.sections, build(switchSheet(p, "RB")).sections);
  const activeBuilding = (project: Project) => G4["29"]({ ...ctxOf60(project), scheduleScope: "gedung-aktif" });
  assert.equal(activeBuilding(p).sections[0].rows.at(-1)?.[4], 100000);
  assert.deepEqual(activeBuilding(switchSheet(p, "RB")).sections, result.sections);
  assert.equal(result.sections[0].rows[2][2], 50);
  assert.equal(result.sections[0].rows.at(-1)?.[4], 300000);
  const invalid = G4["29"]({ ...ctxOf60(p), scheduleScope: "gedung:hilang" });
  assert.match(invalid.blockers[0], /tidak ditemukan/);
  assert.deepEqual(kendaliO(p, { rootId: "hilang" }).sheets, []);
});

test("XLSX Dokumen 29 membaca kembali PV dan pekerjaan bebas dalam gedung terpilih", () => {
  const a = mkSheet("P", [{ id: "gA", start: 0, dur: 2, items: [{ qty: 1, price: 900000 }] }]);
  const b = mkSheet("P", [{ id: "gB", start: 0, dur: 4, items: [{ qty: 1, price: 300000 }] }]);
  b.items.push({ id: "B-FREE", level: 0, type: "item", name: "Pekerjaan bebas B", qty: 1, price: 120000 });
  const p = multi(a, "RA", [node("GA", "gedung", null, "Gedung A"), node("GB", "gedung", null, "Gedung B"), node("RA", "rab", "GA", "RAB A"), node("RB", "rab", "GB", "RAB B")], { RB: b });
  const report = G4["29"]({ ...ctxOf60(p), scheduleScope: "gedung:GB" });
  const cells = openXlsx(emitReportXlsx(report, p)).sheets.flatMap(sheet => parseCells(sheet.xml));
  assert.ok(cells.some(cell => cell.col === 4 && Number(cell.v) === 300000), "PV Rp300.000 masuk kolom nilai rencana");
  assert.ok(cells.some(cell => cell.text === "Pekerjaan bebas B"));
  assert.ok(cells.some(cell => Number(cell.v) === 120000));
  assert.ok(!cells.some(cell => Number(cell.v) === 900000 || cell.text?.includes("Gedung A")));
});
