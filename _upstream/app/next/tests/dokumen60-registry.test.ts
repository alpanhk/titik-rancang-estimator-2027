// Uji registri integrator Dokumen60: 60 builder terdaftar, judul = mandat, aman pada proyek kosong & sintetis.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPORT_BUILDERS, REPORT60_META, reportIdOf, reportKeyOf } from "@/domain/reports";
import { cellVal, type ReportCtx } from "@/domain/reports/contract";
import { compute, summarize } from "@/domain/compute";
import type { Project } from "@/domain/types";

const proyek = (items: Project["items"]): Project => ({
  id: "P-REG",
  info: { name: "Proyek Registri", lokasi: "Uji", tahun: 2026, pemilik: "Dinas Uji", sumberHarga: "", acuan: "", overhead: 10, profit: 5, ppn: 11, durasi: 4, minggu: 2, luas: 100, lantai: 2 },
  items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
});
const sintetis = () => proyek([
  { id: "B1", level: 0, type: "group", name: "Bab Satu" },
  { id: "I1", level: 1, type: "item", name: "Item A", unit: "m3", qty: 2, price: 100000 },
  { id: "I2", level: 1, type: "item", name: "Item B", unit: "m2", qty: 3, price: 50000 },
]);
const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 2 });

test("REG-01 tepat 60 ID berurutan, meta & builder cocok judul mandat", () => {
  assert.equal(REPORT60_META.length, 60);
  REPORT60_META.forEach((m, i) => {
    assert.equal(m.id, String(i + 1).padStart(2, "0"));
    assert.equal(m.key, `r${m.id}`);
    assert.equal(reportIdOf(m.key), m.id);
    assert.equal(reportIdOf(reportKeyOf(m.id)), m.id, `kunci pemilih ${m.id} harus kembali ke ID yang sama`);
    assert.equal(typeof REPORT_BUILDERS[m.id], "function", `builder ${m.id} hilang`);
  });
  assert.deepEqual(Object.keys(REPORT_BUILDERS).sort(), REPORT60_META.map((m) => m.id).sort());
});

test("REG-02 semua builder jalan di proyek sintetis: id/judul cocok, seksi berkolom, tanpa NaN/Infinity", () => {
  const ctx = ctxOf(sintetis());
  const titleMismatch: string[] = [];
  const phaseMismatch: string[] = [];
  for (const m of REPORT60_META) {
    const d = REPORT_BUILDERS[m.id](ctx);
    assert.equal(d.id, m.id, m.id);
    if (d.title !== m.title) titleMismatch.push(`${m.id}: builder="${d.title}" meta="${m.title}"`);
    if (d.phase !== m.phase) phaseMismatch.push(`${m.id}: builder="${d.phase}" meta="${m.phase}"`);
    assert.ok(d.sections.length >= 1, `${m.id} tanpa seksi`);
    for (const s of d.sections) assert.ok(s.columns.length >= 1, `${m.id} seksi tanpa kolom`);
    assert.ok(Array.isArray(d.blockers) && Array.isArray(d.traces));
    const nums = d.sections.flatMap((s) => [...s.rows, ...(s.foot ?? [])].flat());
    for (const c of nums) {
      const v = cellVal(c);
      if (typeof v === "number") assert.ok(isFinite(v), `${m.id} nilai tak hingga/NaN: ${v}`);
    }
  }
  assert.deepEqual(titleMismatch, [], "judul builder harus persis judul mandat");
  assert.deepEqual(phaseMismatch, [], "fase builder harus persis fase meta");
});

test("REG-03 proyek kosong: tidak crash, dokumen tetap punya penahan/seksi catatan (bukan templat kosong)", () => {
  const ctx = ctxOf(proyek([]));
  for (const m of REPORT60_META) {
    const d = REPORT_BUILDERS[m.id](ctx);
    assert.equal(d.id, m.id);
    const hasNote = d.blockers.length > 0 || d.sections.some((s) => s.rows.length > 0);
    assert.ok(hasNote, `${m.id} proyek kosong harus punya blockers atau baris catatan`);
  }
});
