// QA agen 5 (P2) — marshalling QA-F8b atas bukti AKTUAL agen 4:
// koordinasi/native/p2-parity.json (PDF/XLSX WebView2 + dialog B-07) dan shell.json
// (fase A/B/C EXE asli). Verifikasi file fisik + sha256 + angka KONTRAK 352000/385000.
// Klasifikasi jujur dipertahankan: installerEkstrak=BLOKIR_ALAT, portabel=SIMULASI.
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
const repoRoot = join(nextRoot, "..");
const nativeDir = join(repoRoot, "koordinasi", "native");
const buktiNativeAda = existsSync(join(nativeDir, "p2-parity.json")) && existsSync(join(nativeDir, "shell.json"));
const lewatiTanpaBukti = buktiNativeAda ? false : `MISSING_FIXTURE: bukti native tidak tersedia di ${nativeDir} (arsip koordinasi privat)`;
const buktiRcAda = existsSync(join(repoRoot, "koordinasi", "rc-bundle.ready")) && existsSync(join(repoRoot, "koordinasi", "rc-native", "arsip", "tr_studio-ea7ffa49.exe"));
const lewatiTanpaRc = buktiRcAda ? false : `MISSING_FIXTURE: rc-bundle.ready/arsip EXE tidak tersedia di ${join(repoRoot, "koordinasi")}`;
const repoPath = (p: string) => join(repoRoot, ...p.split(/[\\/]/));
const shaOf = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");

type Kasus = { nama: string; nilaiHarapan: number; pdf: { salinan: string; bytes: number; sha256: string; pages?: number }; xlsx: { salinan: string; bytes: number; sha256: string; selTotalAda: boolean } };

test("P2-S1 p2-parity: EXE + PDF/XLSX fisik cocok hash, angka KONTRAK ada di PDF dan sel XLSX", { skip: lewatiTanpaBukti }, () => {
  const p2 = JSON.parse(readFileSync(join(nativeDir, "p2-parity.json"), "utf8")) as {
    exe: { path: string; bytes: number; sha256: string };
    kasus: Kasus[];
    dialog: Record<string, boolean>;
    proyekTersimpanDialog: { file: string; bytes: number; sha256: string; schema: number };
    profilUji: string;
  };
  const exePath = repoPath(p2.exe.path);
  assert.ok(existsSync(exePath), `EXE bukti hilang: ${exePath}`);
  assert.equal(shaOf(exePath), p2.exe.sha256, "sha256 EXE cocok p2-parity");
  assert.equal(readFileSync(exePath).length, p2.exe.bytes, "ukuran EXE cocok");
  const expected: Record<string, number> = { baseline: pilot.expected.withMarkup, manual: pilot.expected.withManual };
  for (const kas of p2.kasus) {
    assert.equal(kas.nilaiHarapan, expected[kas.nama], `${kas.nama} nilaiHarapan = KONTRAK`);
    for (const kind of ["pdf", "xlsx"] as const) {
      const f = kas[kind];
      const path = repoPath(f.salinan);
      assert.ok(existsSync(path), `${kas.nama}/${kind} hilang: ${f.salinan}`);
      assert.equal(readFileSync(path).length, f.bytes, `${kas.nama}/${kind} ukuran`);
      assert.equal(shaOf(path), f.sha256, `${kas.nama}/${kind} sha256`);
    }
    const pdfEx = spawnSync("py", [join(nextRoot, "tools/qa/pdf-extract.py"), repoPath(kas.pdf.salinan), String(kas.nilaiHarapan)], { encoding: "utf8" });
    assert.match(pdfEx.stdout || "", new RegExp(`digits${kas.nilaiHarapan}=true`), `${kas.nama} angka PDF fisik`);
    const xEx = spawnSync("py", [join(nextRoot, "tools/qa/xlsx-check.py"), repoPath(kas.xlsx.salinan), String(kas.nilaiHarapan)], { encoding: "utf8" });
    assert.match(xEx.stdout || "", /found=true/, `${kas.nama} sel total XLSX fisik`);
    assert.equal(kas.xlsx.selTotalAda, true);
  }
  for (const [k, v] of Object.entries(p2.dialog)) assert.equal(v, true, `dialog ${k} harus true (batal/simpan/gagal-timpa B-07)`);
  const tersimpan = join(repoPath(p2.profilUji), "berkas-uji", p2.proyekTersimpanDialog.file);
  assert.ok(existsSync(tersimpan), "proyek tersimpan dialog hilang");
  assert.equal(shaOf(tersimpan), p2.proyekTersimpanDialog.sha256, "sha256 proyek tersimpan");
  assert.equal(p2.proyekTersimpanDialog.schema, 6, "skema proyek tersimpan tetap 6");
});

test("P2-S2 shell.json: fase A/B/C EXE asli, sumber+bundel hash (drift hanya main.rs), klasifikasi jujur", { skip: lewatiTanpaBukti }, () => {
  const shell = JSON.parse(readFileSync(join(nativeDir, "shell.json"), "utf8")) as {
    sumber: Record<string, { path: string; bytes: number; sha256: string }>;
    bundleFrontend: Record<string, { path: string; sha256: string }>;
    exe: { path: string; sha256: string };
    profilUji: string;
    langkah: Record<string, unknown>;
    ringkasan: { exeAsliDiluncurkan: boolean; pdfWebView2: string; installerEkstrak: string };
    portabelDanRollback: { status: string };
    installerQA: { kompilasiExit: number };
  };
  const drift: string[] = [];
  for (const [rel, meta] of Object.entries(shell.sumber)) {
    const p = repoPath(meta.path);
    assert.ok(existsSync(p), `sumber bukti hilang: ${rel}`);
    if (shaOf(p) !== meta.sha256) drift.push(rel);
  }
  assert.deepEqual(drift.sort(), ["studio/src-tauri/src/main.rs", "studio/src-tauri/src/national.rs"], "drift hash sumber sejak bukti agen 4 (main.rs + national.rs berubah sesudahnya, mis. RC)");
  // Bundel frontend adalah artefak hidup: kode berubah sesudah bukti agen 4 sehingga
  // app.css/app.js memang drift (terverifikasi: bukti 88364/920455 B vs bundel gerbang
  // kini lebih besar). Drift dicatat eksplisit; index.html statis wajib tetap cocok.
  const bundleDrift: string[] = [];
  for (const [name, meta] of Object.entries(shell.bundleFrontend)) {
    if (shaOf(repoPath(meta.path)) !== meta.sha256) bundleDrift.push(name);
  }
  assert.deepEqual(bundleDrift.sort(), ["app.css", "app.js"], "drift bundel hanya app.css/app.js pasca-bukti (index.html statis cocok)");
  const L = shell.langkah as {
    faseA: { step?: string; ok?: boolean; detail?: Record<string, unknown> }[];
    faseB_hashRusak: { step?: string; ok?: boolean; detail?: Record<string, unknown> }[];
    faseC_pulih: { step?: string; ok?: boolean; detail?: Record<string, unknown> }[];
    eksporXlsx: Record<string, { bytes: number; sha256: string }>;
    pdfWebView2: { bytes: number; sha256: string; status: string };
  };
  assert.ok(L.faseA.every((s) => !s.step || s.ok === true), "semua langkah faseA ok");
  assert.equal(L.faseA.find((s) => s.step === "ekspor_xlsx_352000")?.detail?.total, pilot.expected.withMarkup);
  assert.equal(L.faseA.find((s) => s.step === "ekspor_xlsx_385000_manual")?.detail?.total, pilot.expected.withManual);
  assert.equal(L.faseB_hashRusak.find((s) => s.step === "catalog_status_hash_rusak")?.detail?.available, false, "hash rusak ditolak jujur");
  assert.equal(L.faseC_pulih.find((s) => s.step === "catalog_status_pulih")?.detail?.available, true, "pulih sesudah hash benar");
  for (const [name, meta] of Object.entries(L.eksporXlsx)) {
    const path = join(repoPath(shell.profilUji), "berkas-uji", name);
    assert.ok(existsSync(path), `XLSX shell hilang: ${name}`);
    assert.equal(shaOf(path), meta.sha256, `sha256 XLSX shell ${name}`);
  }
  assert.equal(L.pdfWebView2.status, "BUKTI_ASLI");
  assert.equal(shell.ringkasan.exeAsliDiluncurkan, true);
  assert.equal(shell.ringkasan.installerEkstrak, "BLOKIR_ALAT", "ekstraksi installer belum terbukti — jangan naikkan klasifikasi");
  assert.equal(shell.portabelDanRollback.status, "SIMULASI", "portabel/rollback masih simulasi agen 4");
  assert.equal(shell.installerQA.kompilasiExit, 0, "kompilasi installer staging berhasil");
});

test("P2-S3 rc-bundle.ready (agen 4): hash bundel RC + arsip EXE historis cocok berkas", { skip: lewatiTanpaRc }, () => {
  const readyPath = join(repoRoot, "koordinasi", "rc-bundle.ready");
  assert.ok(existsSync(readyPath), "koordinasi/rc-bundle.ready belum ada");
  const ready = readFileSync(readyPath, "utf8");
  const grab = (name: string) => {
    const m = ready.match(new RegExp(name.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&") + "\\s+\\d+\\s+([0-9a-f]{64})"));
    assert.ok(m, `hash ${name} ditemukan di rc-bundle.ready`);
    return m[1];
  };
  for (const name of ["app.js", "app.css", "index.html"]) {
    assert.equal(shaOf(join(repoRoot, "studio", "dist-desktop", name)), grab(name), `bundel RC ${name} cocok ready`);
  }
  const arsipExe = join(repoRoot, "koordinasi", "rc-native", "arsip", "tr_studio-ea7ffa49.exe");
  assert.ok(existsSync(arsipExe), "arsip EXE historis hilang");
  assert.equal(shaOf(arsipExe), grab("tr_studio-ea7ffa49.exe"), "arsip EXE lama hash-identik p2-parity (ea7ffa49...)");
});
