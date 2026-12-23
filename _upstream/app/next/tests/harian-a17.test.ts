// A17 L6 — uji khusus catatan harian bertanggal untuk laporan 34 (harian/mingguan/bulanan).
// Data sintetis deterministik; kalender proyek bawaan mulai 2026-08-03 (Senin), minggu laporan 5.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, reportWeekOf, summarize } from "@/domain/compute";
import { cellVal } from "@/domain/reports/contract";
import { G5 } from "@/domain/reports/g5";
import { emitReportsXlsx } from "@/domain/reports/xlsxEmit";
import {
  HARIAN_EMPTY_MSG,
  harianFinalBlockers,
  isIsoDate,
  recapHarian,
  sortHarian,
  validateHarianDraft,
  validateHarianNotes,
  weekOfDate,
  type HarianNote,
} from "@/domain/harianNotes";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";
import { HarianInputs } from "@/panels/HarianInputs";

const val = (c: unknown): string | number | null => cellVal(c as never);
const fOf = (c: unknown): string | undefined =>
  typeof c === "object" && c !== null && "f" in (c as object) ? String((c as { f?: unknown }).f) : undefined;

function makeP(over: Partial<Project> = {}): Project {
  const info: ProjectInfo = {
    name: "Proyek Uji Harian A17", lokasi: "Uji", tahun: 2026, pemilik: "Pemilik Uji",
    sumberHarga: "Master uji", acuan: "Uji", overhead: 0, profit: 0, ppn: 0,
    durasi: 8, minggu: 5, luas: 0, lantai: 1,
  };
  const it = (x: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...x });
  return {
    id: "P-A17-HARIAN",
    info,
    items: [
      it({ id: "gA", type: "group", name: "Aktivitas A" }),
      it({ id: "iA", level: 1, type: "item", name: "Pekerjaan A", unit: "unit", qty: 1, price: 100000 }),
    ],
    notes: {},
    sched: { gA: { start: 0, dur: 4 } },
    prog: {},
    act: {},
    hasModel: false,
    ...over,
  };
}
const ctxOf = (p: Project, week = 5) => ({ p, c: compute(p), sum: summarize(p), week: reportWeekOf(p, week) });
const OPT = { startDate: "2026-08-03", reportWeek: 5 };

const NOTES: HarianNote[] = [
  { id: "HD-1", tanggal: "2026-08-03", catatan: "Galian tanah", cuaca: "Cerah", tenaga: 4 },
  { id: "HD-2", tanggal: "2026-08-05", catatan: "Cor beton", cuaca: "Hujan", tenaga: 6 },
  { id: "HD-3", tanggal: "2026-08-12", catatan: "Pasangan bata", tenaga: 5 },
  { id: "HD-4", tanggal: "2026-09-08", catatan: "Plester", tenaga: 3 },
  { id: "HD-5", tanggal: "2026-09-10", catatan: "Pengecatan" },
];

test("A17 harian: tanggal ISO nyata dan pemetaan minggu dari kalender proyek", () => {
  assert.equal(isIsoDate("2026-08-03"), true);
  assert.equal(isIsoDate("2024-02-29"), true); // tahun kabisat
  assert.equal(isIsoDate("2026-02-29"), false);
  assert.equal(isIsoDate("2026-02-31"), false);
  assert.equal(isIsoDate("03-08-2026"), false);
  assert.equal(weekOfDate("2026-08-03", "2026-08-03"), 0);
  assert.equal(weekOfDate("2026-08-03", "2026-08-09"), 0);
  assert.equal(weekOfDate("2026-08-03", "2026-08-10"), 1);
  assert.equal(weekOfDate("2026-08-03", "2026-09-08"), 5);
  assert.equal(weekOfDate("2026-08-03", "2026-08-02"), null); // sebelum mulai
  assert.equal(weekOfDate("2026-08-03", "2026-02-31"), null);
});

test("A17 harian: validasi draf penulisan (tanggal, uraian, tenaga)", () => {
  assert.deepEqual(validateHarianDraft({ tanggal: "2026-08-03", catatan: "Aman", tenaga: 3 }), []);
  assert.deepEqual(validateHarianDraft({ tanggal: "2026-08-03", catatan: "Tanpa tenaga", tenaga: null }), []);
  const bad = validateHarianDraft({ tanggal: "2026-02-31", catatan: "   ", tenaga: -1 });
  assert.equal(bad.length, 3);
  assert.match(bad.join(" "), /tanggal/i);
  assert.match(bad.join(" "), /uraian/i);
  assert.match(bad.join(" "), /tenaga/i);
});

test("A17 harian: validasi entri tersimpan memisahkan galat dan peringatan", () => {
  const notes: HarianNote[] = [
    { id: "HD-1", tanggal: "2026-08-03", catatan: "Galian", tenaga: 4 },
    { id: "HD-1", tanggal: "2026-08-04", catatan: "", tenaga: -2 },
    { id: "HD-2", tanggal: "2026-07-31", catatan: "Sebelum mulai" },
    { id: "HD-3", tanggal: "2026-12-01", catatan: "Setelah minggu laporan" },
    { id: "HD-4", tanggal: "2026-08-03", catatan: "Tanggal ganda" },
  ];
  const issues = validateHarianNotes(notes, OPT);
  const err = issues.filter((i) => i.level === "error").map((i) => i.message).join("\n");
  const warn = issues.filter((i) => i.level === "warning").map((i) => i.message).join("\n");
  assert.match(err, /ID ganda/);
  assert.match(err, /uraian/i);
  assert.match(err, /tenaga/i);
  assert.match(err, /sebelum tanggal mulai/i);
  assert.match(warn, /setelah minggu laporan/i);
  assert.match(warn, /lebih dari satu|ganda/i);
});

test("A17 harian: rekap minggu dan bulan menjumlah tenaga tanpa mengarang yang kosong", () => {
  const recap = recapHarian(NOTES, OPT);
  assert.equal(recap.weeks.length, 6); // minggu 0..5
  const w0 = recap.weeks[0];
  assert.equal(w0.entries.length, 2);
  assert.equal(w0.tenaga, 10);
  assert.equal(w0.tenagaMissing, 0);
  assert.deepEqual(w0.dates, ["2026-08-03", "2026-08-05"]);
  const w5 = recap.weeks[5];
  assert.equal(w5.entries.length, 2);
  assert.equal(w5.tenaga, 3);
  // HD-5 tanpa tenaga tidak dianggap 0 orang
  assert.equal(w5.tenagaMissing, 1);
  const m1 = recap.months.find((m) => m.month === 1)!;
  assert.equal(m1.entries.length, 3);
  assert.equal(m1.tenaga, 15);
  const m2 = recap.months.find((m) => m.month === 2)!;
  assert.equal(m2.entries.length, 2);
  assert.equal(m2.tenaga, 3);
  assert.equal(m2.tenagaMissing, 1);
  assert.equal(recap.totalTenaga, 18);
  assert.equal(recap.tenagaMissing, 1);
  assert.deepEqual(recap.outside, []);
  assert.deepEqual(recap.invalid, []);

  const far = recapHarian(
    [
      { id: "X", tanggal: "2026-12-01", catatan: "Minggu depan" },
      { id: "Y", tanggal: "2026-02-31", catatan: "Tanggal salah" },
    ],
    OPT,
  );
  assert.equal(far.outside.length, 1);
  assert.equal(far.invalid.length, 1);
});

test("A17 harian: urutan entri stabil menurut tanggal lalu ID", () => {
  const sorted = sortHarian([
    { id: "b", tanggal: "2026-08-05", catatan: "B" },
    { id: "a", tanggal: "2026-08-03", catatan: "A" },
    { id: "c", tanggal: "2026-08-05", catatan: "C" },
  ]);
  assert.deepEqual(sorted.map((x) => x.id), ["a", "b", "c"]);
  const desc = sortHarian(
    [
      { id: "b", tanggal: "2026-08-05", catatan: "B" },
      { id: "a", tanggal: "2026-08-03", catatan: "A" },
    ],
    true,
  );
  assert.deepEqual(desc.map((x) => x.id), ["b", "a"]);
});

test("A17 harian: penghalang final tunggal sumber dengan laporan", () => {
  assert.deepEqual(harianFinalBlockers([], OPT), [HARIAN_EMPTY_MSG]);
  assert.deepEqual(harianFinalBlockers(NOTES, OPT), []);
  const blocked = harianFinalBlockers([{ id: "X", tanggal: "2026-02-31", catatan: "", tenaga: -1 }], OPT);
  assert.ok(blocked.length >= 2);
  assert.ok(blocked.every((b) => b.startsWith("Catatan harian ditahan:")));
});

test("A17 laporan 34: catatan harian tampil di harian, minggu dan bulan tanpa menahan final", () => {
  const d = G5["34"](ctxOf(makeP({ harian: NOTES })));
  assert.equal(d.blockers.some((b) => b === HARIAN_EMPTY_MSG), false);
  assert.equal(d.blockers.some((b) => /Catatan harian ditahan/.test(b)), false);
  const w0 = d.sections[0].rows.find((r) => val(r[0]) === 0)!;
  assert.equal(val(w0[6]), 2);
  assert.equal(val(w0[7]), 10);
  assert.match(String(val(w0[8])), /2026-08-03/);
  const m1 = d.sections[1].rows.find((r) => val(r[0]) === "Bulan 1")!;
  assert.equal(val(m1[7]), 3);
  assert.equal(val(m1[8]), 15);
  const daily = d.sections[2];
  assert.match(daily.title ?? "", /Harian \(5 catatan\)/);
  const galian = daily.rows.find((r) => val(r[2]) === "Galian tanah")!;
  assert.equal(val(galian[0]), "2026-08-03");
  assert.equal(val(galian[1]), 0);
  assert.equal(val(galian[4]), 4);
  assert.equal(fOf(daily.foot![0][4]), "sum:4");
});

test("A17 laporan 34: tanpa catatan harian tetap jujur ditahan dengan pesan lama", () => {
  const d = G5["34"](ctxOf(makeP()));
  assert.ok(d.blockers.includes(HARIAN_EMPTY_MSG));
  assert.match(d.sections[2].title ?? "", /Harian/);
  assert.match(d.sections[2].title ?? "", /Ditahan/);
  assert.equal(val(d.sections[0].rows[0][6]), 0);
  assert.equal(val(d.sections[0].rows[0][7]), 0);
});

test("A17 laporan 34: entri rusak ditampilkan apa adanya dan menahan final dengan alasan", () => {
  const bad: HarianNote[] = [{ id: "HD-X", tanggal: "2026-02-31", catatan: "  ", tenaga: -2 }];
  const d = G5["34"](ctxOf(makeP({ harian: bad })));
  assert.ok(d.blockers.some((b) => /Catatan harian ditahan/.test(b)));
  const daily = d.sections[2];
  assert.match(daily.title ?? "", /Harian/);
  const row = daily.rows[0];
  assert.equal(val(row[0]), "2026-02-31");
  assert.equal(val(row[1]), "—");
  assert.equal(val(row[2]), "(uraian kosong)");
  assert.equal(val(row[4]), "—");
  const v = d.sections.find((s) => /Validasi catatan harian/.test(s.title ?? ""))!;
  assert.ok(v.rows.some((r) => /tanggal/i.test(String(val(r[2])))));
  assert.ok(v.rows.some((r) => /uraian/i.test(String(val(r[2])))));
});

test("A17 laporan 34: ekspor .xlsx memuat uraian harian nyata", () => {
  const p = makeP({ harian: NOTES });
  const d = G5["34"](ctxOf(p));
  const bytes = emitReportsXlsx([d], p);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 2)), "PK");
  const raw = Buffer.from(bytes).toString("latin1");
  assert.match(raw, /Galian tanah/);
  assert.match(raw, /Harian \(5 catatan\)/);
});

test("A17 panel: HarianInputs diekspor bernama tanpa props", () => {
  // Panel tidak dapat dirender tanpa DOM di runner node ini; yang dibuktikan di sini adalah
  // modul panel beserta seluruh impornya ter-resolve dan komponennya berparameter nol (tanpa props).
  assert.equal(typeof HarianInputs, "function");
  assert.equal(HarianInputs.length, 0);
});
