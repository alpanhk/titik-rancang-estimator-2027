// QA agen 5 (bukti3) — verifier bukti multi-cacat atas V2 beku + fixture negatif.
// Verifier independen: tools/audit_actual/verify_bukti.py (tanpa impor kode builder).
// Tanpa harga mentah di asersi: hanya kelas cacat, hitungan, dan contoh ID.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
const verifier = join(repoRoot, "tools", "audit_actual", "verify_bukti.py");
const fixturePy = join(repoRoot, "tools", "audit_actual", "make_fixture_bukti.py");
const outDir = join(repoRoot, "koordinasi", "bukti3-5");

type PaketHasil = { verified_total: number; verified_sah: number; verified_palsu: number; kelas: Record<string, number>; contoh?: Record<string, string[]> };

test("B3-N1 fixture negatif: setiap kelas cacat terpicu, hanya O-OK yang sah", { timeout: 600000 }, () => {
  const fxDir = join(outDir, "fixture-negatif");
  rmSync(fxDir, { recursive: true, force: true });
  const mk = spawnSync("py", [fixturePy, fxDir], { encoding: "utf8", timeout: 300000 });
  assert.equal(mk.status, 0, `make_fixture_bukti gagal: ${(mk.stderr || "").slice(0, 400)}`);
  const reportPath = join(outDir, "verify-fixture.json");
  const r = spawnSync("py", [verifier, "--catalogs", fxDir, "--artifacts-extra", fxDir, "--report", reportPath], { cwd: repoRoot, encoding: "utf8", timeout: 550000 });
  assert.equal(r.status, 0, `verify_bukti gagal jalan: ${(r.stderr || "").slice(0, 400)}`);
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { packages: PaketHasil[]; verified_palsu_total: number; idempoten: boolean };
  assert.equal(report.packages.length, 1);
  const p = report.packages[0];
  assert.equal(p.verified_sah, 1, `hanya O-OK sah (sah=${p.verified_sah}, kelas=${JSON.stringify(p.kelas)})`);
  assert.equal(p.verified_palsu, p.verified_total - 1);
  for (const cls of ["harga_antarbaris", "artefak_angka_di_luar_rentang", "satuan_mismatch", "wilayah_mismatch", "periode_mismatch", "prov_sha_rusak", "duplikat", "prov_locator_kosong", "prov_sintetis", "prov_belum_lengkap"]) {
    assert.ok((p.kelas[cls] ?? 0) > 0, `kelas ${cls} terpicu (kelas=${JSON.stringify(p.kelas)})`);
    assert.ok((p.contoh?.[cls] ?? []).length > 0, `contoh ID untuk ${cls}`);
  }
  assert.equal(report.idempoten, true);
});

test("B3-N2 V2 beku: sha registry cocok instruksi, verified terklasifikasi penuh", { timeout: 1200000 }, () => {
  const v2Dir = join(repoRoot, "koordinasi", "aktual-v2", "Catalogs");
  const regPath = join(v2Dir, "registry.json");
  assert.ok(existsSync(regPath), "registry V2 tidak ada");
  const regSha = createHash("sha256").update(readFileSync(regPath)).digest("hex");
  assert.equal(regSha, "767fd9c8f73fedd2dd67d5db5c2604c985b8e6b680f8bf05172cbea8911c22ca", "SHA registry V2 beku harus persis instruksi (berhenti bila berubah)");
  const reportPath = join(outDir, "verify-v2.json");
  const r = spawnSync("py", [verifier, "--catalogs", v2Dir, "--expect-registry-sha", regSha, "--report", reportPath], { cwd: repoRoot, encoding: "utf8", timeout: 1100000 });
  assert.equal(r.status, 0, `verify_bukti V2 gagal jalan: ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { registry_sha256: string; beku_cocok_expectation: boolean; packages: PaketHasil[] };
  assert.equal(report.registry_sha256, regSha);
  assert.equal(report.beku_cocok_expectation, true);
  const verifiedSum = report.packages.reduce((a, p) => a + p.verified_total, 0);
  assert.equal(verifiedSum, 110576, "verified V2 beku sesuai instruksi");
  const sahSum = report.packages.reduce((a, p) => a + p.verified_sah, 0);
  const palsuSum = report.packages.reduce((a, p) => a + p.verified_palsu, 0);
  assert.equal(sahSum + palsuSum, verifiedSum, "setiap verified berkeputusan sah/palsu");
});

test("B3-N3 V3 kondisional: bila READY ada, sha registry cocok marker dan paket terverifikasi", { timeout: 1200000 }, () => {
  const v3Root = join(repoRoot, "koordinasi", "aktual-v3");
  const readyPath = join(v3Root, "READY");
  if (!existsSync(readyPath)) {
    assert.ok(true, "V3 belum READY — verifier siap sekali jalan saat marker muncul");
    return;
  }
  const readyText = readFileSync(readyPath, "utf8");
  const m = readyText.match(/registry_sha256\s*[:=]\s*([0-9a-f]{64})/i) || readyText.match(/([0-9a-f]{64})/);
  assert.ok(m, "READY memuat registry_sha256");
  const v3Dir = join(v3Root, "Catalogs");
  const regPath = join(v3Dir, "registry.json");
  const regSha = createHash("sha256").update(readFileSync(regPath)).digest("hex");
  assert.equal(regSha, m[1].toLowerCase(), "SHA registry V3 cocok READY (berhenti bila berubah sesudahnya)");
  const reportPath = join(outDir, "verify-v3.json");
  const r = spawnSync("py", [verifier, "--catalogs", v3Dir, "--expect-registry-sha", regSha, "--report", reportPath], { cwd: repoRoot, encoding: "utf8", timeout: 1100000 });
  assert.equal(r.status, 0, `verify_bukti V3 gagal jalan: ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(reportPath, "utf8")) as { packages: PaketHasil[] };
  const verifiedSum = report.packages.reduce((a, p) => a + p.verified_total, 0);
  assert.ok(verifiedSum > 0, "V3 memiliki observasi verified untuk diverifikasi");
});
