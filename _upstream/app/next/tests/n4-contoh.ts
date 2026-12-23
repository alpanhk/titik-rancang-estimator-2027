// Pembuat contoh laporan N4 (lot L30): fixture SINTETIS saja di <folder-lot>/tmp.
// Pemakaian: node bundle.js <folder-lot> (lihat buat-contoh.mjs di folder lot).
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { convertJsonCopyFile } from "@/adapters/n4JsonConverterNode";

const lotDir = process.argv[2];
if (!lotDir) throw new Error("argumen folder lot wajib");

const sourceText = JSON.stringify({
  app: "Titik Rancang Estimator NEXT",
  schema: 6,
  exportedAt: "2026-12-16T00:00:00.000Z",
  generator: "Next Putaran 6",
  note: "Format simulasi — bukan berkas .tre3 produksi",
  project: {
    id: "P-SINTETIS-CONTOH",
    info: {
      schema: 6, name: "Proyek Sintetis Contoh L30", lokasi: "", tahun: 2026, pemilik: "",
      sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 11, durasi: 10, minggu: 0, luas: 0, lantai: 1,
    },
    items: [
      { id: "WI-CONTOH-1", level: 0, type: "item", name: "Galian trap contoh", unit: "m³", price: 1000,
        vol: [{ id: "v1", ket: "galian", kind: "trap", n: 1, p: 10, l: 2, l2: 1, t: 3 }] },
      { id: "WI-CONTOH-2", level: 0, type: "item", name: "Pekerjaan contoh NONPPN", unit: "ls", qty: 1, price: 100000 },
    ],
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    schedule: {
      calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5], holidays: [] },
      dependencies: [{ id: "D1", from: "WI-CONTOH-1", to: "WI-CONTOH-2", type: "FS", lag: 2 }],
      crew: { "WI-CONTOH-1": 3 },
      baseline: { createdAt: 1, total: 45000, sched: {}, prog: {} },
    },
    commercial: {
      retentionPct: 5, downPaymentPct: 20,
      opname: [{ id: "OP1", week: 1, activityId: "WI-CONTOH-1", pct: 50, note: "contoh sintetis" }],
      actualEntries: [{ id: "AC1", week: 1, activityId: "WI-CONTOH-1", category: "upah", amount: 1000, note: "" }],
      terms: [{ id: "TM1", name: "Termin 1", week: 2, gross: 45000, retention: 0, downPayment: 0, previous: 0, net: 45000 }],
      payments: [{ id: "PY1", week: 2, termId: "TM1", amount: 45000, note: "" }],
    },
    bim: {
      source: "simulated", revision: 1,
      elements: [{ id: 1, cat: "Kolom", type: "K1", level: "L1", mark: "K1", x: 0, y: 0, z: 0, dx: 1, dy: 1, dz: 3, b: 0.3, h: 0.3, len: 3 }],
      snapshot: { revision: 1, signatures: { "1": "abc" }, takenAt: 1 },
    },
  },
}, null, 1);

const tmpDir = join(lotDir, "tmp");
mkdirSync(tmpDir, { recursive: true });
const srcPath = join(tmpDir, "contoh-asal.json");
const tgtPath = join(tmpDir, "contoh-hasil.json");
writeFileSync(srcPath, sourceText, "utf8");
for (const p of [tgtPath, `${tgtPath}.tmp-n4`]) if (existsSync(p)) rmSync(p, { force: true });

const r = convertJsonCopyFile(srcPath, tgtPath, {
  scenarioId: "N4-T09",
  generatedAt: "2026-12-16T00:00:00.000Z",
});
if (!r.ok) throw new Error(`konversi contoh gagal: ${r.error}`);

writeFileSync(join(lotDir, "contoh-laporan-kesetaraan.json"), `${JSON.stringify(r.equivalenceReport, null, 2)}\n`, "utf8");
writeFileSync(join(lotDir, "contoh-loss-report.json"), `${JSON.stringify(r.lossReport, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  ok: r.ok,
  verdict: r.equivalenceReport.verdict,
  totalsHasil: { a: r.equivalenceReport.totals.a.hasil, x: r.equivalenceReport.totals.x.hasil, totalAkhir: r.equivalenceReport.totals.totalAkhir.hasil },
  lossCount: r.lossReport.summary.lossCount,
  warningCount: r.lossReport.summary.warningCount,
  sourceSha256: r.lossReport.source.sha256,
  targetSha256: r.lossReport.target.sha256,
  sourceUnchanged: r.rollback.sourceUnchanged,
}, null, 2));
