// QA agen 5 (P1-E) — validasi QA-F8b terhadap bukti native agen 4:
// bukti-paritas.json (XLSX fisik + hash) dicocokkan dengan pilot KONTRAK
// (352000 baseline / 385000 manual) dan PDF fisik Edge skenario identik
// (tools/qa/p1-native.mjs). shell.json bila ada divalidasi angkanya;
// bila tidak ada, klasifikasi jujur: PDF = Edge, BUKAN shell.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pilot from "./pilot.json";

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
const nativeDir = join(nextRoot, "..", "koordinasi", "native");
const buktiPath = join(nativeDir, "bukti-paritas.json");

test("P1-N1 bukti paritas native: status, angka KONTRAK, hash berkas fisik", () => {
  assert.ok(existsSync(buktiPath), "koordinasi/native/bukti-paritas.json tidak ada");
  const bukti = JSON.parse(readFileSync(buktiPath, "utf8")) as {
    status: string; profilUji: string;
    berkas: { kasus: string; file: string; bytes: number; sha256: string; totalHarapan: number; totalCompute: number; totalExport: number; totalPreview: number; sheets: string[] }[];
    draf: { draft: boolean; problemCount: number; totalExport: number };
  };
  assert.equal(bukti.status, "PARITAS_OK");
  const byKasus = new Map(bukti.berkas.map((b) => [b.kasus, b]));
  assert.equal(byKasus.get("baseline-352000")?.totalHarapan, pilot.expected.withMarkup);
  assert.equal(byKasus.get("manual-385000")?.totalHarapan, pilot.expected.withManual);
  for (const [kasus, b] of byKasus) {
    assert.equal(b.totalCompute, b.totalHarapan, `${kasus} compute`);
    assert.equal(b.totalExport, b.totalHarapan, `${kasus} export XLSX`);
    assert.equal(b.totalPreview, b.totalHarapan, `${kasus} preview`);
    assert.ok(b.sheets.length >= 40, `${kasus} jumlah lembar ekspor nyata (${b.sheets.length})`);
    const path = join(bukti.profilUji, b.file);
    assert.ok(existsSync(path), `berkas fisik hilang: ${path}`);
    const buf = readFileSync(path);
    assert.equal(buf.length, b.bytes, `${kasus} ukuran berkas`);
    assert.equal(createHash("sha256").update(buf).digest("hex"), b.sha256, `${kasus} sha256 cocok JSON`);
  }
  assert.equal(bukti.draf.draft, true);
  assert.ok(bukti.draf.problemCount >= 1);
  assert.ok(Math.abs(bukti.draf.totalExport - 132000) <= 0.01);
});

test("P1-N2 XLSX fisik dibaca balik independen (openpyxl): total KONTRAK ada di sel", () => {
  const bukti = JSON.parse(readFileSync(buktiPath, "utf8")) as { profilUji: string; berkas: { kasus: string; file: string; totalHarapan: number }[] };
  for (const b of bukti.berkas) {
    if (b.kasus === "desimal-88000") continue;
    const r = spawnSync("py", [join(nextRoot, "tools/qa/xlsx-check.py"), join(bukti.profilUji, b.file), String(b.totalHarapan)], { encoding: "utf8" });
    assert.match(r.stdout || "", /found=true/, `${b.kasus}: sel total ${b.totalHarapan} ditemukan (${(r.stdout || "").trim()} ${r.stderr || ""})`);
  }
});

test("P1-N3 PDF fisik Edge skenario identik 352000/385000 (bukan shell)", () => {
  const r = spawnSync(process.execPath, [join(nextRoot, "tools/qa/p1-native.mjs")], { cwd: nextRoot, encoding: "utf8", timeout: 1200000 });
  const jsonPath = join(nextRoot, "..", "koordinasi", "qa", "p1", "p1-native.json");
  assert.ok(existsSync(jsonPath), `laporan p1-native tidak ada (status=${r.status}): ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(jsonPath, "utf8")) as { checks: { id: string; pass: boolean; detail: string }[] };
  const fails = report.checks.filter((c) => !c.pass && c.id !== "BD1-bundle-resmi");
  assert.deepEqual(fails.map((c) => `${c.id}: ${c.detail}`), [], "cek PDF pilot gagal");
  for (const id of ["N1-ui-352000", "N-352000-pdf", "N2-ui-385000", "N-385000-pdf"]) {
    const c = report.checks.find((x) => x.id === id);
    assert.ok(c?.pass, `${id} harus lolos`);
  }
  // Klasifikasi shell: hanya diklaim bila shell.json agen 4 ada dan angkanya cocok.
  const shellPath = join(nativeDir, "shell.json");
  if (existsSync(shellPath)) {
    const shellText = readFileSync(shellPath, "utf8");
    assert.ok(shellText.includes("352000") && shellText.includes("385000"), "shell.json harus memuat angka paritas 352000/385000");
  }
});
