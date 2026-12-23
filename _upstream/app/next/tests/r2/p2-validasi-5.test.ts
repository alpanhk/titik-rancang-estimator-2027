// QA agen 5 (validasi) — koreksi audit aktual + verifier per-observasi + regresi U08.
// Audit/validator independen di tools/audit_actual (tanpa impor kode builder).
// Angka U08 manual dibaca dari berkas keluaran lama dengan pembaca independen python.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compute } from "../../src/domain/compute";
import { ctxOf60, REPORT_BUILDERS } from "../../src/domain/reports";
import { summarizeVersionedSync } from "../../src/adapters/compute";
import type { Project } from "../../src/domain/types";

const here = dirname(fileURLToPath(import.meta.url));
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const nextRoot = findNextRoot();
const repoRoot = join(nextRoot, "..");
const qaDir = join(repoRoot, "koordinasi", "validasi-5");

test("V1 audit terkoreksi: Metro 1872, Tulang Bawang 1805, sha dekompresi cocok, delta tarif", { timeout: 900000 }, () => {
  const r = spawnSync("py", [join(repoRoot, "tools", "audit_actual", "audit.py")], { cwd: repoRoot, encoding: "utf8", timeout: 850000 });
  assert.equal(r.status, 0, `audit.py gagal: ${(r.stderr || "").slice(0, 400)}`);
  const audit = JSON.parse(readFileSync(join(repoRoot, "koordinasi", "aktual-qa", "audit.json"), "utf8")) as {
    fokus: Record<string, { harga_resmi: { total: number } }>;
    artefak: { cek_silang_sha: Record<string, { sha_distinct_db: number; sha_ditemukan_di_artefak: number }> };
    plesteran: { status: string; delta_semen_direct?: number; delta_semen_7722_aktual?: number; delta_cocok_roadmap?: boolean; komponen: Record<string, { koefisien: number }> };
  };
  assert.equal(audit.fokus["1872"].harga_resmi.total, 474, "Metro kode benar 1872 (bukan 1873)");
  assert.equal(audit.fokus["1805"].harga_resmi.total, 805, "Tulang Bawang 1805");
  assert.equal(audit.artefak.cek_silang_sha["3374"].sha_ditemukan_di_artefak, 7, "sha Semarang cocok sesudah dekompresi gz");
  assert.equal(audit.artefak.cek_silang_sha["1872"].sha_ditemukan_di_artefak, 1, "sha Metro cocok HTML HSD-Metro");
  assert.equal(audit.plesteran.status, "TERHITUNG");
  assert.equal(audit.plesteran.delta_semen_direct, 7020, "delta semen langsung 12,5x6,24x90");
  assert.equal(audit.plesteran.delta_semen_7722_aktual, 7722, "delta sesudah tarif 10% sekali = target roadmap");
  assert.equal(audit.plesteran.delta_cocok_roadmap, true);
});

test("V2 mode rilis: registry hilang = GAGAL_RILIS (exit 1), mode biasa informatif", () => {
  const missing = join(qaDir, "tidak-ada-registry.json");
  const biasa = spawnSync("py", [join(repoRoot, "tools", "audit_actual", "validate.py"), "--registry", missing], { encoding: "utf8" });
  assert.equal(biasa.status, 0);
  assert.match(biasa.stdout || "", /BELUM_ADA/);
  const rilis = spawnSync("py", [join(repoRoot, "tools", "audit_actual", "validate.py"), "--registry", missing, "--release"], { encoding: "utf8" });
  assert.equal(rilis.status, 1, "mode rilis wajib gagal bila registry hilang");
  assert.match(rilis.stdout || "", /GAGAL_RILIS/);
});

test("V3 verify_v V1: klasifikasi per-observasi deterministik (idempoten) atas 51 paket", { timeout: 1200000 }, () => {
  const reportPath = join(qaDir, "verify-v1.json");
  const r = spawnSync("py", [join(repoRoot, "tools", "audit_actual", "verify_v.py"), "--report", reportPath], { cwd: repoRoot, encoding: "utf8", timeout: 1100000 });
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { status: string; idempoten: boolean; packages: { paket: string; verified_total: number; kelas: Record<string, number> }[]; total: Record<string, number> };
  assert.equal(r.status, 0, `verify_v gagal jalan: ${(r.stderr || "").slice(0, 300)}`);
  assert.equal(report.idempoten, true, "klasifikasi deterministik dua putaran");
  assert.ok(report.packages.length >= 40, `semua paket diperiksa (${report.packages.length})`);
  const verifiedSum = report.packages.reduce((a, p) => a + p.verified_total, 0);
  const kelasSum = Object.values(report.total).reduce((a, b) => a + b, 0);
  assert.equal(kelasSum, verifiedSum, "setiap verified terklasifikasi tepat satu");
});

test("V3b verify_v V2 (bila READY agen 3 ada): klasifikasi deterministik atas kandidat V2", { timeout: 1200000 }, () => {
  const v2Dir = join(repoRoot, "koordinasi", "aktual-v2", "Catalogs");
  if (!existsSync(join(repoRoot, "koordinasi", "aktual-v2", "READY")) || !existsSync(v2Dir)) {
    assert.ok(true, "V2 belum READY — cabang dilewati jujur (skrip verify_v siap sekali jalan)");
    return;
  }
  const reportPath = join(qaDir, "verify-v2.json");
  const r = spawnSync("py", [join(repoRoot, "tools", "audit_actual", "verify_v.py"), "--catalogs", v2Dir, "--report", reportPath], { cwd: repoRoot, encoding: "utf8", timeout: 1100000 });
  assert.equal(r.status, 0, `verify_v V2 gagal jalan: ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { idempoten: boolean; packages: { verified_total: number }[]; total: Record<string, number> };
  assert.equal(report.idempoten, true);
  const verifiedSum = report.packages.reduce((a, p) => a + p.verified_total, 0);
  assert.equal(Object.values(report.total).reduce((a, b) => a + b, 0), verifiedSum, "V2: setiap verified terklasifikasi");
});

function collectNumbers(v: unknown, out: number[]): void {
  if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  else if (typeof v === "string") {
    for (const m of v.matchAll(/-?[\d.]+(?:,\d+)?/g)) {
      const n = parseFloat(m[0].replace(/\./g, "").replace(",", "."));
      if (Number.isFinite(n)) out.push(n);
    }
  } else if (Array.isArray(v)) for (const x of v) collectNumbers(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) collectNumbers(x, out);
}

test("V4 U08: berkas manual lama 120000/13200/133200; builder kini = kanonis layar", () => {
  const manualXlsx = join(nextRoot, "..", "..", "..", "Uji-Manual-Estimator-1712", "Berkas", "Dokumen-Awal", "Laporan 02 Rekap RAB - LATIHAN - Renovasi Ruang Kerja 3x4 m.xlsx");
  assert.ok(existsSync(manualXlsx), `berkas keluaran manual U08 tidak ditemukan pada path=${manualXlsx} cwd=${process.cwd()} nextRoot=${nextRoot}`);
  const rd = spawnSync("py", [join(nextRoot, "tools", "qa", "aktual", "u08-read.py"), manualXlsx], { encoding: "utf8" });
  assert.equal(rd.status, 0, rd.stderr);
  const read = JSON.parse((rd.stdout || "").trim()) as { totals: Record<string, number>; angkaBesarUnik: number[] };
  assert.equal(read.totals.jumlah, 120000, "berkas lama: jumlah tanpa tarif (cacat U08 historis)");
  assert.ok(read.angkaBesarUnik.includes(13200) && read.angkaBesarUnik.includes(133200), "berkas lama: pajak/total konsisten versi lama");

  const p: Project = {
    id: "QA-U08", hasModel: false,
    info: { name: "Uji U08", lokasi: "", tahun: 2026, pemilik: "QA", sumberHarga: "", acuan: "", overhead: 5, profit: 10, ppn: 11, durasi: 1, minggu: 0, luas: 12, lantai: 1, rounding: 1 },
    items: [{ id: "u08-1", type: "item", level: 0, name: "Renovasi ruang kerja", unit: "ls", qty: 1, price: 120000 }],
    notes: {}, sched: {}, prog: {}, act: {},
  };
  const sync = summarizeVersionedSync(p);
  assert.equal(sync.status, "ok");
  if (sync.status !== "ok") return;
  assert.equal(sync.summary.a, 138000, "kanonis layar: 120000 x 1,15");
  assert.equal(sync.summary.totalAkhir, 153180, "kanonis total incl PPN 11%");
  const doc = REPORT_BUILDERS["02"](ctxOf60(p, compute(p)));
  const nums: number[] = [];
  collectNumbers(doc, nums);
  assert.ok(nums.some((n) => Math.abs(n - 138000) < 0.5), `builder 02 memuat subtotal kanonis 138000 (bukan 120000 legacy): ${JSON.stringify(nums.slice(0, 20))}`);
  assert.ok(nums.some((n) => Math.abs(n - 153180) < 0.5), "builder 02 memuat total kanonis 153180");
});

// bersihkan fixture sementara bila tes lain meninggalkannya
test("V5 bersihkan direktori validasi sementara", () => {
  rmSync(join(repoRoot, "koordinasi", "aktual-qa", "tmp-clean"), { recursive: true, force: true });
  rmSync(join(repoRoot, "koordinasi", "aktual-qa", "tmp-dirty"), { recursive: true, force: true });
});
