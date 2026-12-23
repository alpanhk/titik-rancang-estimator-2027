#!/usr/bin/env node
// Penjaga identitas produk Titik Rancang Estimator 2027 (mandat R8).
//
// Mode:
//   node scripts/identity/identity.mjs [--check] [--root <dir>] [--manifest <berkas>]
//       Memeriksa register identitas (docs/identitas-produk.json) terhadap sumber
//       nyata di repo: string nama/versi/identifier, status aset, dan penandaan
//       placeholder. Exit 1 bila ada penyimpangan.
//   node scripts/identity/identity.mjs --release <dir>
//       Gerbang paket komersial: menolak penanda/gradasi placeholder dan
//       mewajibkan aset splash resmi (SHA-256 disetujui) ada di dalam bundel.
//       Dipakai installer/build-installer.ps1 sebelum build Tauri.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PLACEHOLDER_MARKER = "data-identity-placeholder";
export const PLACEHOLDER_GRADIENT = "linear-gradient(110deg,#fff3ed,#edb595)";
export const APPROVED_SPLASH_REF = 'url("./assets/estimator-2027.png")';
export const SPLASH_CSS = "app/next/src/startup/EstimatorSplash.css";
export const STARTUP_GATE = "app/next/src/startup/StartupGate.tsx";
export const MANIFEST_PATH = "docs/identitas-produk.json";
const TEXT_EXT = new Set([".html", ".css", ".js", ".mjs", ".cjs", ".json", ".txt", ".svg"]);

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

/** Keadaan aset splash dari CSS: gradasi placeholder, rujukan aset resmi, dan penandaan. */
export function placeholderState(css) {
  return {
    gradient: css.includes(PLACEHOLDER_GRADIENT),
    approvedRef: css.includes(APPROVED_SPLASH_REF),
    marked: css.includes("PLACEHOLDER"),
  };
}

/**
 * Memindai teks paket rilis. Mengembalikan pelanggaran (penanda/gradasi
 * placeholder) dan jumlah kemunculan PNG dengan SHA-256 yang disetujui.
 */
export function scanReleaseText(text, approvedSha) {
  const problems = [];
  if (text.includes(PLACEHOLDER_MARKER)) problems.push(`penanda placeholder "${PLACEHOLDER_MARKER}"`);
  if (text.includes(PLACEHOLDER_GRADIENT)) problems.push("gradasi placeholder splash");
  let approvedHits = 0;
  for (const match of text.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)) {
    if (sha256(Buffer.from(match[1], "base64")) === approvedSha) approvedHits += 1;
  }
  return { problems, approvedHits };
}

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** Memindai seluruh berkas teks pada direktori paket rilis. */
export function scanReleaseDir(dir, approvedSha) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return { ok: false, problems: [`direktori rilis tidak ada: ${dir}`], approvedHits: 0 };
  }
  const problems = [];
  let approvedHits = 0;
  for (const file of walkFiles(dir)) {
    if (!TEXT_EXT.has(extname(file).toLowerCase())) continue;
    const result = scanReleaseText(readFileSync(file, "utf8"), approvedSha);
    approvedHits += result.approvedHits;
    for (const problem of result.problems) problems.push(`${file}: ${problem}`);
  }
  if (approvedHits === 0) problems.push("aset splash resmi (SHA-256 disetujui) tidak ditemukan di paket");
  return { ok: problems.length === 0, problems, approvedHits };
}

/**
 * Memeriksa manifest terhadap sumber di root. Tidak membaca asumsi tersembunyi:
 * setiap string yang didaftarkan harus benar-benar ada pada berkas sumbernya.
 */
export function verifyManifest(manifest, root) {
  const problems = [];
  const lines = [];
  const read = (rel) => {
    const path = join(root, rel);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  };

  for (const item of manifest.nama?.teramati ?? []) {
    const text = read(item.sumber);
    if (text === null) problems.push(`sumber nama hilang: ${item.sumber}`);
    else if (!text.includes(item.nilai)) problems.push(`nama "${item.nilai}" tidak ditemukan di ${item.sumber}`);
    else lines.push(`nama "${item.nilai}" @ ${item.sumber}`);
  }
  for (const item of manifest.versi?.teramati ?? []) {
    const text = read(item.sumber);
    if (text === null) problems.push(`sumber versi hilang: ${item.sumber}`);
    else if (!text.includes(item.nilai)) problems.push(`versi "${item.nilai}" tidak ditemukan di ${item.sumber}`);
    else lines.push(`versi "${item.nilai}" @ ${item.sumber}`);
  }
  if (manifest.identifier?.nilai) {
    const text = read(manifest.identifier.sumber);
    if (text === null) problems.push(`sumber identifier hilang: ${manifest.identifier.sumber}`);
    else if (!text.includes(manifest.identifier.nilai)) problems.push(`identifier "${manifest.identifier.nilai}" tidak ditemukan di ${manifest.identifier.sumber}`);
    else lines.push(`identifier ${manifest.identifier.nilai} @ ${manifest.identifier.sumber}`);
  }

  const loading = manifest.aset?.loading;
  if (!loading) {
    problems.push("manifest tidak memuat aset.loading");
  } else {
    const css = read(SPLASH_CSS);
    const gate = read(STARTUP_GATE);
    if (css === null) problems.push(`CSS splash hilang: ${SPLASH_CSS}`);
    if (gate === null) problems.push(`gerbang startup hilang: ${STARTUP_GATE}`);
    if (css !== null && gate !== null) {
      const state = placeholderState(css);
      const pngPath = join(root, loading.berkasPublik);
      const pngExists = existsSync(pngPath);
      if (pngExists) {
        const actual = sha256(readFileSync(pngPath));
        if (actual !== loading.sha256Disetujui) problems.push(`PNG splash tidak sah: sha256 ${actual} != disetujui ${loading.sha256Disetujui}`);
        if (!state.approvedRef) problems.push(`CSS splash wajib merujuk ${APPROVED_SPLASH_REF} saat aset resmi tersedia`);
        if (gate.includes(PLACEHOLDER_MARKER)) problems.push(`penanda placeholder masih ada padahal aset resmi tersedia (${STARTUP_GATE})`);
        else lines.push("aset splash resmi dipakai tanpa penanda placeholder");
      } else {
        if (loading.statusPublik !== "PLACEHOLDER") problems.push("PNG splash tidak ada tetapi status manifest bukan PLACEHOLDER");
        if (!state.gradient) problems.push("PNG splash tidak ada dan CSS tidak memakai gradasi placeholder");
        if (!state.marked) problems.push("gradasi placeholder tidak ditandai komentar PLACEHOLDER pada CSS");
        if (!gate.includes(PLACEHOLDER_MARKER)) problems.push(`versi publik wajib menandai placeholder "${PLACEHOLDER_MARKER}" di ${STARTUP_GATE}`);
        else lines.push("placeholder publik ditandai (CSS + atribut DOM)");
      }
    }
  }

  const icon = manifest.aset?.ikon;
  if (!icon) {
    problems.push("manifest tidak memuat aset.ikon");
  } else {
    const exists = existsSync(join(root, icon.berkas));
    if (exists && icon.status !== "ADA") problems.push(`ikon ada di ${icon.berkas} tetapi manifest menulis "${icon.status}"`);
    if (!exists && icon.status !== "TIDAK_ADA") problems.push(`ikon tidak ada tetapi manifest menulis "${icon.status}"`);
    if (!exists) lines.push(`ikon belum tersedia: ${icon.berkas} (hambatan pemilik)`);
    else lines.push(`ikon tersedia: ${icon.berkas}`);
  }

  if (!(manifest.keputusanPemilik?.length > 0)) problems.push("keputusan pemilik yang terbuka harus dicatat, bukan disembunyikan");
  else lines.push(`${manifest.keputusanPemilik.length} keputusan pemilik tercatat terbuka`);

  return { ok: problems.length === 0, problems, lines };
}

function print(result) {
  for (const line of result.lines ?? []) console.log(`OK   ${line}`);
  for (const problem of result.problems ?? []) console.error(`FAIL ${problem}`);
  if (result.ok) console.log("PASS identitas produk konsisten dan placeholder ditandai");
  else console.error(`GAGAL: ${result.problems.length} masalah identitas`);
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const root = resolve(opt("--root") ?? join(dirname(fileURLToPath(import.meta.url)), "..", ".."));
  const manifestPath = resolve(opt("--manifest") ?? join(root, MANIFEST_PATH));
  if (!existsSync(manifestPath)) {
    console.error(`GAGAL: manifest tidak ada: ${manifestPath}`);
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const approvedSha = manifest.aset?.loading?.sha256Disetujui ?? "";

  const release = opt("--release");
  if (release !== undefined) {
    const result = scanReleaseDir(resolve(release), approvedSha);
    if (result.ok) console.log(`PASS paket komersial bebas placeholder; splash resmi ditemukan ${result.approvedHits}x`);
    else {
      for (const problem of result.problems) console.error(`FAIL ${problem}`);
      console.error("GAGAL: paket komersial tidak boleh memuat placeholder identitas");
    }
    process.exit(result.ok ? 0 : 1);
  }

  const result = verifyManifest(manifest, root);
  print(result);
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
