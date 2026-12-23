// Pemeriksa silang matriks RECOVERY_PLAN terhadap kode produk, harness, dan runbook.
// Tanpa dependensi. Exit 0 hanya bila konsisten; TIDAK PERNAH menyatakan PASS produk.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const arg = (nama, wajib = false) => {
  const i = process.argv.indexOf(nama);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  if (wajib && !v) {
    console.error(`Argumen ${nama} wajib.`);
    process.exit(2);
  }
  return v;
};

const matrixPath = arg("--matrix", true);
const harnessPath = arg("--harness", true);
const runbookPath = arg("--runbook", true);
const repoRoot = resolve(arg("--repo-root") ?? ".");

const errors = [];
const warns = [];
const gagal = (pesan) => errors.push(pesan);
const normal = (s) => String(s).replace(/\s+/g, " ").trim();
const baca = (rel) => readFileSync(join(repoRoot, rel), "utf8");

let matrix;
try {
  matrix = JSON.parse(readFileSync(matrixPath, "utf8"));
} catch (err) {
  console.error(`Matriks tidak dapat dibaca: ${err.message}`);
  process.exit(2);
}
const runbook = normal(readFileSync(runbookPath, "utf8"));
const harnessSrc = readFileSync(harnessPath, "utf8");

// ---------- struktur ----------
if (matrix.schema !== 1) gagal("schema harus 1");
if (matrix.task !== "RECOVERY_PLAN") gagal("task harus RECOVERY_PLAN");
if (matrix.klaim !== "TIDAK_ADA_PASS_PRODUK") gagal("klaim harus TIDAK_ADA_PASS_PRODUK (persiapan tidak memberi PASS produk)");
const statusSah = new Set(Object.keys(matrix.status_nilai ?? {}));
if (!statusSah.size) gagal("status_nilai kosong");
for (const s of statusSah) {
  if (/pass|terverifikasi|lulus_produk|produk_lulus/i.test(s)) gagal(`status '${s}' tidak boleh menyiratkan PASS/verifikasi produk`);
}
for (const [s, arti] of Object.entries(matrix.status_nilai ?? {})) {
  if (/SINTETIS/i.test(s) && !/bukan PASS produk/i.test(arti)) gagal(`arti status '${s}' harus menyatakan bukan PASS produk`);
}
if (!Array.isArray(matrix.baris) || !matrix.baris.length) gagal("baris kosong");
if (!Array.isArray(matrix.prosedur_manual) || !matrix.prosedur_manual.length) gagal("prosedur_manual kosong");

// ---------- versi acuan vs repo ----------
const ver = matrix.versi_acuan ?? {};
const tauriConf = JSON.parse(baca("app/studio/src-tauri/tauri.conf.json"));
if (ver.gui_kandidat_n !== tauriConf.version) gagal(`versi GUI matriks ${ver.gui_kandidat_n} != tauri.conf ${tauriConf.version}`);
const paketCargo = (rel) => {
  const m = baca(rel).match(/\[package\]([\s\S]*?)(?:\n\[|$)/);
  const body = m ? m[1] : "";
  return {
    name: (body.match(/^\s*name\s*=\s*"([^"]+)"/m) || [])[1],
    version: (body.match(/^\s*version\s*=\s*"([^"]+)"/m) || [])[1],
  };
};
const gui = paketCargo("app/studio/src-tauri/Cargo.toml");
const pendamping = paketCargo("app/Cargo.toml");
if (gui.version !== ver.gui_kandidat_n) gagal(`versi tr_studio ${gui.version} != matriks ${ver.gui_kandidat_n}`);
if (pendamping.version !== ver.pendamping_kandidat_n) gagal(`versi tr_estimator ${pendamping.version} != matriks ${ver.pendamping_kandidat_n}`);
const lock = baca("app/studio/src-tauri/Cargo.lock").replace(/\r\n/g, "\n");
const tauriLock = (lock.match(/\[\[package\]\]\nname = "tauri"\nversion = "([^"]+)"/) || [])[1];
if (tauriLock !== ver.tauri) gagal(`tauri terkunci ${tauriLock} != matriks ${ver.tauri}`);
const angka = (rel, pola) => Number((baca(rel).match(pola) || [])[1]);
const skemaDasar = angka("app/next/src/state/project.ts", /export const SCHEMA = (\d+)/);
const skemaMulti = angka("app/next/src/domain/multiO.ts", /export const MULTI_SCHEMA = (\d+)/);
const skemaVolume = angka("app/next/src/domain/volumeP1.ts", /export const VOLUME_SCHEMA = (\d+)/);
if (skemaDasar !== ver.skema_dasar) gagal(`SCHEMA ${skemaDasar} != matriks ${ver.skema_dasar}`);
if (skemaMulti !== ver.skema_multi) gagal(`MULTI_SCHEMA ${skemaMulti} != matriks ${ver.skema_multi}`);
if (skemaVolume !== ver.skema_volume) gagal(`VOLUME_SCHEMA ${skemaVolume} != matriks ${ver.skema_volume}`);
if (ver.kandidat_n_min_1 !== "BELUM_DIPUTUSKAN" && !/^\d+\.\d+\.\d+$/.test(ver.kandidat_n_min_1)) {
  gagal("kandidat_n_min_1 harus BELUM_DIPUTUSKAN atau versi semver yang diputuskan pemilik");
}
if (!runbook.includes(normal(ver.kandidat_n_min_1))) gagal(`runbook tidak menyebut kandidat N-1 '${ver.kandidat_n_min_1}'`);
for (const v of [ver.gui_kandidat_n, ver.pendamping_kandidat_n, ver.tauri]) {
  if (!runbook.includes(v)) gagal(`runbook tidak menyebut versi acuan ${v}`);
}
for (const s of [ver.skema_dasar, ver.skema_multi, ver.skema_volume]) {
  if (!raguRunbookAngka(s)) gagal(`runbook tidak menyebut skema ${s}`);
}
function raguRunbookAngka(n) {
  return new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(runbook);
}
if (!/tidak ada pass produk/i.test(runbook)) gagal("runbook harus menyatakan TIDAK ADA PASS PRODUK");

// ---------- id harness ----------
const harnessIds = [...harnessSrc.matchAll(/jalankan\("(D\d{2})"/g)].map((m) => m[1]);
const dipakai = new Set();
const idBaris = new Set();
for (const [i, b] of (matrix.baris ?? []).entries()) {
  const label = b.id ?? `baris#${i + 1}`;
  if (!b.id) gagal(`${label}: id kosong`);
  if (idBaris.has(b.id)) gagal(`${label}: id ganda`);
  idBaris.add(b.id);
  if (!b.kelas) gagal(`${label}: kelas kosong`);
  if (!b.konfigurasi) gagal(`${label}: konfigurasi kosong`);
  if (!statusSah.has(b.status)) gagal(`${label}: status '${b.status}' tidak dikenal`);
  if (!Array.isArray(b.uji_otomatis)) gagal(`${label}: uji_otomatis harus array`);
  if (!Array.isArray(b.uji_manual)) gagal(`${label}: uji_manual harus array`);
  if (!b.bukti) gagal(`${label}: bukti kosong`);
  for (const id of b.uji_otomatis ?? []) {
    if (!harnessIds.includes(id)) gagal(`${label}: skenario otomatis '${id}' tidak ada di harness`);
    if (dipakai.has(id)) gagal(`${label}: skenario '${id}' dirujuk lebih dari sekali`);
    dipakai.add(id);
  }
  if (b.status === "SINTETIS_LULUS" && !(b.uji_otomatis ?? []).length) gagal(`${label}: status SINTETIS_LULUS butuh uji_otomatis`);
  if (b.status !== "SINTETIS_LULUS" && !b.catatan) gagal(`${label}: status ${b.status} butuh catatan alasan`);
  if (b.kelas === "installer-rollback") {
    if (!Array.isArray(b.perintah) || !b.perintah.length) gagal(`${label}: baris installer butuh perintah`);
    if ((b.uji_otomatis ?? []).length) gagal(`${label}: installer tidak boleh diklaim otomatis pada host ini`);
  }
  for (const cmd of b.perintah ?? []) {
    if (!runbook.includes(normal(cmd))) gagal(`${label}: perintah tidak ditemukan di runbook: ${normal(cmd).slice(0, 90)}...`);
  }
}
for (const id of harnessIds) if (!dipakai.has(id)) gagal(`skenario harness '${id}' tidak dirujuk matriks`);

// ---------- prosedur manual ----------
const manualIds = new Set();
for (const p of matrix.prosedur_manual ?? []) {
  if (!p.id) gagal("prosedur manual tanpa id");
  if (manualIds.has(p.id)) gagal(`prosedur manual ganda: ${p.id}`);
  manualIds.add(p.id);
  if (!p.judul) gagal(`${p.id}: judul kosong`);
  if (!Array.isArray(p.langkah) || !p.langkah.length) gagal(`${p.id}: langkah kosong`);
}
for (const b of matrix.baris ?? []) {
  for (const id of b.uji_manual ?? []) if (!manualIds.has(id)) gagal(`${b.id}: prosedur manual '${id}' tidak ada`);
}

// ---------- ringkasan ----------
const hitung = {};
for (const b of matrix.baris ?? []) hitung[b.status] = (hitung[b.status] ?? 0) + 1;
console.log(`MATRIKS ${matrix.task}: ${(matrix.baris ?? []).length} baris`);
console.log(`Status: ${Object.entries(hitung).map(([k, v]) => `${k}=${v}`).join(", ")}`);
console.log(`Skenario harness: ${harnessIds.length} (${harnessIds.join(", ")})`);
console.log(`Prosedur manual: ${manualIds.size} (${[...manualIds].join(", ")})`);
console.log(`Versi diperiksa: GUI ${ver.gui_kandidat_n}, pendamping ${ver.pendamping_kandidat_n}, Tauri ${ver.tauri}, skema ${ver.skema_dasar}/${ver.skema_multi}/${ver.skema_volume}`);
console.log("");
console.log("| ID | Kelas | Status | Otomatis | Manual |");
console.log("|---|---|---|---|---|");
for (const b of matrix.baris ?? []) {
  console.log(`| ${b.id} | ${b.kelas} | ${b.status} | ${(b.uji_otomatis ?? []).join(", ") || "-"} | ${(b.uji_manual ?? []).join(", ") || "-"} |`);
}
console.log("");
for (const w of warns) console.log(`PERINGATAN: ${w}`);
if (errors.length) {
  console.error(`MATRIKS GAGAL: ${errors.length} masalah`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log("MATRIKS OK: konsisten dengan kode produk, harness, dan runbook; TIDAK ADA PASS PRODUK.");
