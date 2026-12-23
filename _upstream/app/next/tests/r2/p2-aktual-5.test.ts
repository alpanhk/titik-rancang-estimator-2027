// QA agen 5 (aktual) — audit independen basis riil + validator paket v1.
// Audit (tools/audit_actual/audit.py) baca-saja mode=ro atas database terpadu;
// validator (validate.py) diuji pada fixture sintetis bersih/kotor di folder QA.
// UI katalog riil tidak diuji di sini: paket agen 3 belum ada (klasifikasi BELUM_ADA).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
const qaDir = join(repoRoot, "koordinasi", "aktual-qa");
const auditPy = join(repoRoot, "tools", "audit_actual", "audit.py");
const validatePy = join(repoRoot, "tools", "audit_actual", "validate.py");
const fixturePy = join(repoRoot, "tools", "audit_actual", "make_fixture.py");

test("P2-A1 audit basis: snapshot fokus, kelengkapan, karantina, cek silang artefak", { timeout: 900000 }, () => {
  const r = spawnSync("py", [auditPy], { encoding: "utf8", timeout: 850000 });
  assert.equal(r.status, 0, `audit.py gagal: ${(r.stderr || "").slice(0, 400)}`);
  const audit = JSON.parse(readFileSync(join(qaDir, "audit.json"), "utf8")) as {
    fokus: Record<string, { harga_resmi: { total: number; harga_semua_kosong: number; locator_kosong: number }; harga_pasar: { total: number }; ahsp_wilayah_masp: { total: number } }>;
    karantina: { total: number };
    artefak: { cek_silang_sha: Record<string, { sha_distinct_db: number; sha_ditemukan_di_artefak: number }> };
  };
  assert.equal(audit.fokus["1802"].harga_resmi.total, 484, "Lampung Tengah SSH resmi");
  assert.equal(audit.fokus["1872"].harga_resmi.total, 474, "Metro kode resmi 1872 (koreksi validasi; 1873 tidak ada)");
  assert.equal(audit.fokus["1805"].harga_resmi.total, 805, "Tulang Bawang 1805");
  assert.equal(audit.fokus["3374"].harga_resmi.total, 3960, "Semarang resmi");
  assert.equal(audit.fokus["3374"].ahsp_wilayah_masp.total, 6615, "Semarang AHSP wilayah MASP terverifikasi");
  assert.equal(audit.fokus["1802"].harga_resmi.harga_semua_kosong, 0);
  assert.equal(audit.fokus["1802"].harga_resmi.locator_kosong, 0);
  assert.ok(audit.karantina.total > 0, "karantina tercatat");
  assert.ok(audit.artefak.cek_silang_sha["3374"].sha_distinct_db > 0, "cek silang sha berjalan");
});

test("P2-A2 paritas plesteran independen: terhitung dua metode, target roadmap tercatat", { timeout: 900000 }, () => {
  const audit = JSON.parse(readFileSync(join(qaDir, "audit.json"), "utf8")) as {
    plesteran: { status: string; metode_komponen_total?: number; metode_hspk_total?: number; delta_semen_direct?: number; delta_semen_7722_aktual?: number; delta_cocok_roadmap?: boolean; cocok?: boolean; komponen?: Record<string, { koefisien: number }> };
  };
  assert.equal(audit.plesteran.status, "TERHITUNG");
  assert.equal(typeof audit.plesteran.metode_komponen_total, "number");
  const semen = Object.entries(audit.plesteran.komponen ?? {}).find(([u]) => u.toLowerCase().includes("semen"))?.[1];
  assert.ok(semen, "komponen semen ada");
  assert.equal(audit.plesteran.delta_semen_direct, Math.round(semen.koefisien * 90 * 12.5), "delta semen langsung konsisten internal (koef x 90 x 12,5)");
  assert.equal(audit.plesteran.delta_semen_7722_aktual, Math.round(semen.koefisien * 90 * 12.5 * 1.1), "delta sesudah tarif 10% sekali konsisten");
  assert.equal(audit.plesteran.delta_cocok_roadmap, true, "delta tarif cocok target roadmap 7722 pada basis kini");
  assert.equal(typeof audit.plesteran.cocok, "boolean", "status cocok roadmap tercatat apa adanya (basis kini berbeda dari snapshot roadmap)");
});

test("P2-A3 validator v1: fixture bersih lulus, fixture kotor ditolak per aturan", () => {
  const cleanDir = join(qaDir, "tmp-clean");
  const dirtyDir = join(qaDir, "tmp-dirty");
  rmSync(cleanDir, { recursive: true, force: true });
  rmSync(dirtyDir, { recursive: true, force: true });
  const mkClean = spawnSync("py", [fixturePy, cleanDir, "clean"], { encoding: "utf8" });
  assert.equal(mkClean.status, 0, mkClean.stderr);
  const vClean = spawnSync("py", [validatePy, "--registry", join(cleanDir, "registry.json")], { encoding: "utf8" });
  assert.equal(vClean.status, 0, `validator clean harus lulus: ${vClean.stdout}`);
  const cleanReport = JSON.parse((vClean.stdout || "").trim()) as { status: string; totalPelanggaran: number };
  assert.equal(cleanReport.status, "OK");
  assert.equal(cleanReport.totalPelanggaran, 0);
  const mkDirty = spawnSync("py", [fixturePy, dirtyDir, "dirty"], { encoding: "utf8" });
  assert.equal(mkDirty.status, 0, mkDirty.stderr);
  const vDirty = spawnSync("py", [validatePy, "--registry", join(dirtyDir, "registry.json")], { encoding: "utf8" });
  assert.equal(vDirty.status, 1, "validator kotor harus menolak");
  const dirtyReport = JSON.parse((vDirty.stdout || "").trim()) as { status: string; totalPelanggaran: number; packages: { pelanggaran: Record<string, number> }[] };
  assert.equal(dirtyReport.status, "PELANGGARAN");
  const rules = dirtyReport.packages[0].pelanggaran;
  for (const rule of ["R2_sumber_sintetis_terverifikasi", "R3_verified_tanpa_bukti_utuh", "R4_region_bukan_4digit", "R6_edition_tidak_sama_versi"]) {
    assert.ok((rules[rule] ?? 0) > 0, `aturan ${rule} terpicu`);
  }
  rmSync(cleanDir, { recursive: true, force: true });
  rmSync(dirtyDir, { recursive: true, force: true });
});

test("P2-A4 klasifikasi katalog riil: registry agen 3 belum/telah ada dinyatakan eksplisit", () => {
  const r = spawnSync("py", [validatePy], { encoding: "utf8" });
  const report = JSON.parse((r.stdout || "").trim()) as { status: string };
  assert.ok(["BELUM_ADA", "OK", "PELANGGARAN"].includes(report.status), `status katalog dikenal: ${report.status}`);
  if (report.status === "BELUM_ADA") assert.equal(r.status, 0, "BELUM_ADA bukan kegagalan validator");
});
