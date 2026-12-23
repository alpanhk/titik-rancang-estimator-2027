// P1-06: bahasa dokumen pelanggan profesional — tidak ada istilah internal rekayasa
// (nama fungsi/field, wiring, fixture, debug, placeholder pengembang) pada teks pelanggan.
// Jejak audit (traces) sengaja TIDAK dipindai: istilah teknis diizinkan di sana.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { REPORT_BUILDERS, ctxOf60 } from "@/domain/reports";
import { rekapVolumeWith } from "@/domain/reports/g1";
import { cellVal } from "@/domain/reports/contract";
import type { ReportDoc } from "@/domain/reports/contract";
import type { Project } from "@/domain/types";

function fixture(): Project {
  return {
    id: "P-LANG", hasModel: false,
    info: {
      name: "Uji Bahasa Dokumen", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Survei uji",
      acuan: "AHSP uji", overhead: 5, profit: 10, ppn: 11, durasi: 4, minggu: 3, luas: 0, lantai: 1, rounding: 1000,
    },
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB I" },
      { id: "iA", level: 1, type: "item", name: "Langsung A", unit: "m²", qty: 2, price: 80000 },
      { id: "iB", level: 1, type: "item", name: "AHSP pembagi", unit: "m²", qty: 3, ahsp: "SYN-D" },
      { id: "iC", level: 1, type: "item", name: "Tanpa pajak", unit: "m²", qty: 1, price: 40000, source: "[NONPPN]" },
      { id: "g2", level: 0, type: "group", name: "BAB II" },
      { id: "iD", level: 1, type: "item", name: "Pin pekerjaan", unit: "kg", qty: 3, ahsp: "SYN-PIN" },
    ],
    customResources: [
      { id: "RM1", kind: "bahan", name: "Material uji", unit: "kg", price: 5000 },
      { id: "RPIN", kind: "bahan", name: "Material pin", unit: "kg", price: 9999 },
    ],
    customAhsp: [
      { code: "SYN-D", name: "Analisa pembagi", unit: "m²", comps: [["RM1", 4, 2] as unknown as [string, number]] },
      { code: "SYN-PIN", name: "Analisa pin", unit: "kg", comps: [["RPIN", 1]] },
    ],
    snapshotProyek: {
      datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
      schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "uji",
      hargaEfektif: [{ resourceId: "RPIN", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 33333, faktorSaatPin: 1, hargaEfektif: 33333, statusVerifikasiSaatPin: "uji" }],
    },
    sched: { g1: { start: 0, dur: 3 }, g2: { start: 2, dur: 2 } },
    commercial: { retentionPct: 10, downPaymentPct: 0, opname: [], terms: [], payments: [], actualEntries: [] },
    notes: {}, prog: {}, act: {},
  };
}

// Istilah internal rekayasa: nama fungsi/field kode, istilah pengembangan, penanda tempat.
// Sengaja tidak memuat istilah produk yang sah (RAB, AHSP, sheet RAB, WBS, BIM).
const INTERNAL = [
  /compute\s*\(/i, /summarize\s*\(/i, /ahspCalc/i, /resourceNeeds\s*\(/i, /earnedValue\s*\(/i,
  /cashFlow\s*\(/i, /\bctx\.[a-z]/i, /\bsum\.[a-z]/i, /reportWeekOf/i, /totalDirect/i,
  /\bwiring\b/i, /\bfixture\b/i, /\bdebug\b/i, /\bplaceholder\b/i, /\bmock\b/i, /\bstub\b/i,
  /\bdummy\b/i, /\bTODO\b/, /\bFIXME\b/, /\bdeveloper\b/i, /\bconsole\.log\b/i, /\bundefined\b/i,
  /\bNaN\b/, /\bnull\b/i,
];

function clientTexts(d: ReportDoc): string[] {
  const out: string[] = [d.title, d.purpose, ...d.blockers];
  for (const sec of d.sections) {
    if (sec.title) out.push(sec.title);
    if (sec.note) out.push(sec.note);
    for (const c of sec.columns) out.push(c.label, ...(c.unit ? [c.unit] : []));
    for (const r of [...(sec.rows ?? []), ...(sec.foot ?? [])]) {
      for (const cell of r) {
        const v = cellVal(cell);
        if (typeof v === "string") out.push(v);
      }
    }
  }
  return out;
}

test("P1-06 Dokumen 09: deskripsi sesuai isi nyata dan memakai istilah konstruksi profesional", () => {
  const ctx = ctxOf60(fixture());
  const kon = REPORT_BUILDERS["09"](ctx);
  // Purpose mencerminkan ketiga isi dokumen, bukan hanya rekap satuan.
  assert.match(kon.purpose, /satuan/);
  assert.match(kon.purpose, /bab/);
  assert.match(kon.purpose, /rekonsiliasi/i);
  assert.match(kon.purpose, /dokumen 08/i);
  // Rekap satuan: campuran satuan tidak pernah dijumlahkan.
  assert.match(kon.sections[0].note ?? "", /satuan berbeda tidak dijumlahkan/i);
  // Rekonsiliasi: selisih ada di kolom Selisih, alasan di kolom Catatan (bukan sebaliknya).
  const rec = kon.sections[2];
  assert.equal(rec.title, "Rekonsiliasi volume RAB dengan dokumen 08 per pekerjaan");
  assert.match(rec.note ?? "", /kolom Selisih/);
  assert.match(rec.note ?? "", /kolom Catatan/);
  assert.doesNotMatch(rec.note ?? "", /selisih ditampilkan pada kolom catatan/i);
  assert.deepEqual(rec.columns.map((c) => c.label),
    ["Lembar", "No", "Uraian", "Satuan", "Volume RAB", "Volume Dokumen 08", "Selisih", "Catatan"]);
  // Mode ringkas: hanya yang belum cocok, dan note menyatakannya.
  const ring = rekapVolumeWith({ mode: "ringkas" })(ctx);
  assert.equal(ring.sections.length, 2);
  assert.match(ring.sections[1].note ?? "", /Mode ringkas hanya menampilkan pekerjaan yang belum cocok/i);
  // Jejak audit tetap memuat istilah teknis untuk diagnosis (bukan teks pelanggan).
  assert.ok(kon.traces.some((t) => t.includes("compute()")), "jejak teknis hilang dari lampiran audit");
});

test("P1-06: seluruh 60 dokumen pelanggan bebas istilah internal rekayasa", () => {
  const projects: [string, Project][] = [["sintetis", fixture()]];
  // Paket beta: proyek sintetis lengkap (bukan data pelanggan) untuk menempuh lebih banyak cabang dokumen.
  const betaDir = resolve(process.cwd(), "..", "..", "docs", "beta", "fixtures");
  try {
    for (const f of readdirSync(betaDir).filter((x) => x.endsWith(".json")).sort()) {
      const raw = JSON.parse(readFileSync(join(betaDir, f), "utf8")) as { project?: Project };
      if (raw.project) projects.push([f, raw.project]);
    }
  } catch {
    // Direktori paket beta tidak tersedia: tetap periksa proyek sintetis.
  }
  const offenders: string[] = [];
  for (const [label, p] of projects) {
    const ctx = ctxOf60(p);
    for (const [id, builder] of Object.entries(REPORT_BUILDERS)) {
      const d = builder(ctx);
      assert.ok(d.traces.length > 0, `${label} ${id} jejak audit hilang`);
      for (const t of clientTexts(d)) {
        for (const re of INTERNAL) if (re.test(t)) offenders.push(`${label} ${id} [${re}] ${t.slice(0, 140)}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});
