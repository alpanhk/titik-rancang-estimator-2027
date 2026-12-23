// p2-j-1 · Agen 1 tahap J: termin berbasis opname kanonis (I-PF-01) dan
// bagian klien laporan 27/35/42/50 tanpa ID internal (I-PF-05).
// Fixture sintetis terisolasi; tidak memakai data pengguna/katalog produksi.
import test from "node:test";
import assert from "node:assert/strict";
import { makeTerm } from "@/domain/integration";
import { canonicalTotalsForRevision } from "@/domain/catalogProject";
import { ctxOf60, REPORT_BUILDERS } from "@/domain/reports";
import { G4 } from "@/domain/reports/g4";
import { G5 } from "@/domain/reports/g5";
import { G6 } from "@/domain/reports/g6";
import type { Project } from "@/domain/types";

const info = (o: Partial<Project["info"]> = {}): Project["info"] => ({
  name: "Uji J", lokasi: "Uji", tahun: 2026, pemilik: "Uji",
  sumberHarga: "Survei uji", acuan: "AHSP uji", overhead: 0, profit: 0, ppn: 0,
  durasi: 4, minggu: 0, luas: 0, lantai: 1, rounding: 1000, ...o,
});
const proj = (o: Partial<Project>): Project => ({
  id: "P-J", hasModel: false, info: info({}), items: [], notes: {}, sched: {}, prog: {}, act: {}, ...o,
});

/** K1: satu pekerjaan 12 × 10000, overhead 5% + profit 10%, PPN 11%, opname 100% minggu 1. */
function satu(): Project {
  return proj({
    id: "P-J1-SATU",
    info: info({ overhead: 5, profit: 10, ppn: 11, durasi: 2, minggu: 1 }),
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB I" },
      { id: "i1", level: 1, type: "item", name: "Pekerjaan langsung uji", unit: "ls", qty: 12, price: 10000 },
    ] as any,
    sched: { g1: { start: 0, dur: 2 } },
    commercial: {
      retentionPct: 5, downPaymentPct: 0,
      opname: [{ id: "OP1", week: 1, activityId: "g1", pct: 100, note: "" }],
      terms: [], payments: [], actualEntries: [],
    },
  });
}

/** K2: tiga pekerjaan 10 + 120 + 152,5 m² @ 12000 = 3.390.000, opname bertahap. */
function tiga(): Project {
  return proj({
    id: "P-J1-TIGA",
    info: info({ overhead: 5, profit: 10, ppn: 11, durasi: 4, minggu: 3 }),
    items: [
      { id: "gA", level: 0, type: "group", name: "Pekerjaan A" },
      { id: "iA", level: 1, type: "item", name: "Item A", unit: "m²", qty: 10, price: 12000 },
      { id: "gB", level: 0, type: "group", name: "Pekerjaan B" },
      { id: "iB", level: 1, type: "item", name: "Item B", unit: "m²", qty: 120, price: 12000 },
      { id: "gC", level: 0, type: "group", name: "Pekerjaan C" },
      { id: "iC", level: 1, type: "item", name: "Item C", unit: "m²", qty: 152.5, price: 12000 },
    ] as any,
    sched: { gA: { start: 0, dur: 2 }, gB: { start: 1, dur: 3 }, gC: { start: 2, dur: 4 } },
    commercial: {
      retentionPct: 5, downPaymentPct: 0,
      opname: [
        { id: "OP1", week: 1, activityId: "gA", pct: 100, note: "" },
        { id: "OP2", week: 3, activityId: "gB", pct: 50, note: "" },
      ],
      terms: [], payments: [], actualEntries: [],
    },
  });
}

/** Riwayat U06 tanpa markup: aktivitas 120.000, opname 100%, termin 120.000/6.000/114.000. */
function riwayat(): Project {
  const p = proj({
    id: "P-J1-RIWAYAT",
    info: info({ durasi: 4, minggu: 0 }),
    items: [
      { id: "ACT1", level: 0, type: "group", name: "Pekerjaan utama" },
      { id: "row-A", level: 1, type: "item", name: "Pekerjaan A", unit: "m2", qty: 10, price: 12000 },
    ] as any,
    sched: { ACT1: { start: 0, dur: 4 } },
    commercial: {
      retentionPct: 5, downPaymentPct: 0,
      opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "opname awal" }],
      terms: [], payments: [], actualEntries: [],
    },
  });
  const basis = { ACT1: { pct: 100, amount: 120000 } };
  return {
    ...p,
    commercial: {
      ...p.commercial,
      terms: [{ id: "TRM-1", name: "Termin 1", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000, basis }],
      payments: [{ id: "PAY-1", week: 0, termId: "TRM-1", amount: 114000, note: "" }],
    },
  };
}

/** Proyek kecil untuk memindai bagian klien 27/35/42/50. */
function laporanIds(): Project {
  return proj({
    id: "P-J5-IDS",
    info: info({ durasi: 3, minggu: 2 }),
    items: [
      { id: "g1", level: 0, type: "group", name: "Pekerjaan A" },
      { id: "i1", level: 1, type: "item", name: "Item A", unit: "m2", qty: 10, price: 1000 },
      { id: "g2", level: 0, type: "group", name: "Pekerjaan B" },
      { id: "i2", level: 1, type: "item", name: "Item B", unit: "m2", qty: 5, price: 2000 },
    ] as any,
    sched: { g1: { start: 0, dur: 2 }, g2: { start: 1, dur: 2 } },
    commercial: {
      retentionPct: 5, downPaymentPct: 0,
      opname: [
        { id: "OP-1", week: 1, activityId: "g1", pct: 100, note: "" },
        { id: "OP-2", week: 2, activityId: "g2", pct: 50, note: "" },
      ],
      terms: [
        { id: "TRM-1", name: "Termin 1", week: 1, gross: 10000, retention: 500, downPayment: 0, previous: 0, net: 9500 },
        { id: "TRM-2", name: "Termin 2", week: 2, gross: 5000, retention: 250, downPayment: 0, previous: 10000, net: 4750 },
      ],
      payments: [{ id: "PAY-1", week: 2, termId: "TRM-1", amount: 9500, note: "" }],
      actualEntries: [],
    },
  });
}

const clientText = (d: any): string =>
  d.sections
    .flatMap((s: any) => [
      ...s.columns.map((c: any) => String(c.label)),
      ...s.rows.flat(),
      ...(s.foot ?? []).flat(),
    ])
    .map((x: any) => (typeof x === "object" && x !== null ? String(x.v) : String(x ?? "")))
    .join("\n");

const approx = (a: number, b: number, eps = 1e-6): void =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

// ---------------- I-PF-01 ----------------
test("J1 makeTerm satu pekerjaan: gross 138000, retensi 6900, neto 131100, contract 138000", () => {
  const p = satu();
  assert.equal(canonicalTotalsForRevision(p)!.summary.a, 138000);
  const t = makeTerm(p, "Termin 1", 1);
  assert.equal(t.gross, 138000);
  assert.equal(t.retention, 6900);
  assert.equal(t.net, 131100);
  assert.equal(t.previous, 0);
  assert.equal(t.cumulative, 138000);
  assert.equal(t.contract, 138000);
});

test("J1 makeTerm tiga pekerjaan: termin-2 melanjutkan basis kanonis tanpa menulis ulang termin-1", () => {
  const p = tiga();
  const t1 = makeTerm(p, "Termin 1", 1);
  assert.equal(t1.gross, 138000);
  const stored = { id: "TRM-1", name: "Termin 1", week: 1, gross: t1.gross, retention: t1.retention, downPayment: t1.downPayment, previous: t1.previous, net: t1.net };
  const p2 = { ...p, commercial: { ...p.commercial, terms: [stored] } };
  const before = JSON.stringify(p2.commercial!.terms);
  const t2 = makeTerm(p2, "Termin 2", 3);
  assert.equal(t2.previous, 138000);
  approx(t2.gross, 828000);
  approx(t2.retention, 41400);
  approx(t2.net, 786600);
  approx(t2.cumulative, 966000);
  assert.equal(t2.contract, 3898500);
  assert.equal(JSON.stringify(p2.commercial!.terms), before, "makeTerm murni: termin tersimpan tidak berubah");
});

test("J1 riwayat tanpa markup tetap: 120000 / 6000 / 114000 (jangkar U06)", () => {
  const t = makeTerm(riwayat(), "Termin berikutnya", 0);
  assert.equal(t.cumulative, 120000);
  assert.equal(t.previous, 120000);
  assert.equal(t.gross, 0, "opname 100% sudah tertagih termin tersimpan 120000");
  const t2 = makeTerm({ ...riwayat(), commercial: { ...riwayat().commercial, terms: [] } }, "Termin 1", 0);
  assert.equal(t2.gross, 120000);
  assert.equal(t2.retention, 6000);
  assert.equal(t2.net, 114000);
  assert.equal(t2.contract, 120000);
});

test("J1 DTO kanonis gagal: makeTerm menahan dengan alasan, bukan angka legacy", () => {
  const p = satu();
  const rusak = { ...p, items: [...p.items, { ...p.items[1] }] }; // ID item ganda -> DTO ditolak
  assert.equal(canonicalTotalsForRevision(rusak), null, "DTO memang gagal pada fixture ini");
  const t = makeTerm(rusak, "Termin 1", 1);
  assert.ok(t.blockers.length >= 1, "penahan wajib beralasan");
  assert.match(t.blockers.join("; "), /kanonis|ditahan/i);
  assert.equal(t.gross, 0);
  assert.equal(t.retention, 0);
  assert.equal(t.net, 0);
  assert.equal(t.contract, 0);
  assert.equal(t.cumulative, 0);
  assert.notEqual(t.gross, 120000, "bukan basis legacy");
  assert.deepEqual(makeTerm(p, "Termin 1", 1).blockers, [], "kasus sehat tanpa penahan");
});

// ---------------- I-PF-05 ----------------
test("J5 bagian klien 27/35/42/50 tanpa ID internal; jejak audit tetap ada", () => {
  const p = laporanIds();
  const ctx = ctxOf60(p);
  const docs: Record<string, any> = {
    "27": G4["27"](ctx), "35": G5["35"](ctx), "42": G5["42"](ctx), "50": G6["50"](ctx),
  };
  const ids = ["g1", "i1", "g2", "i2", "OP-1", "OP-2", "TRM-1", "TRM-2", "PAY-1"];
  for (const [id, d] of Object.entries(docs)) {
    const text = clientText(d);
    for (const internal of ids) {
      assert.ok(!text.split("\n").includes(internal), `${id} memuat ID internal "${internal}" di bagian klien`);
    }
    assert.doesNotMatch(text, /\b(?:WI|OP|TRM|PAY)-[A-Za-z0-9-]+/, `${id} memuat pola ID internal`);
    assert.ok(d.traces.length > 0 && d.traces.join("\n").length > 0, `${id} tanpa jejak audit`);
  }
  assert.match(docs["35"].traces.join("\n"), /audit|ID internal/i);
  assert.match(docs["42"].traces.join("\n"), /audit|ID internal/i);
  assert.match(docs["50"].traces.join("\n"), /audit|ID internal/i);
});

test("J5 seluruh 60 laporan: bagian klien tanpa ID internal proyek", () => {
  const p = laporanIds();
  const ctx = ctxOf60(p);
  const internal = ["g1", "i1", "g2", "i2", "OP-1", "OP-2", "TRM-1", "TRM-2", "PAY-1"];
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const token = (s: string) => new RegExp(`(^|[^A-Za-z0-9_-])${esc(s)}($|[^A-Za-z0-9_-])`);
  const gagal: string[] = [];
  for (const [id, build] of Object.entries(REPORT_BUILDERS)) {
    const d = build(ctx);
    const text = clientText(d);
    for (const x of internal) if (token(x).test(text)) gagal.push(`${id}: ${x}`);
    if (/\b(?:WI|OP|TRM|PAY)-[A-Za-z0-9-]+/.test(text)) gagal.push(`${id}: pola ID internal`);
  }
  assert.deepEqual(gagal, [], `laporan bocor ID internal: ${gagal.join(", ")}`);
});
