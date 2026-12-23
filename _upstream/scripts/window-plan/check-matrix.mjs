// Pemeriksa silang matriks perangkat WINDOW_PLAN terhadap harness dan lingkungan nyata.
// Tanpa dependensi. Exit 0 hanya bila matriks konsisten; tidak pernah menyatakan PASS produk.
import { readFileSync } from "node:fs";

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
const envPath = arg("--env");
const harnessPath = arg("--harness", true);
const tsHarnessPath = arg("--ts-harness");

const errors = [];
const warns = [];
const gagal = (pesan) => errors.push(pesan);

let matrix;
try {
  matrix = JSON.parse(readFileSync(matrixPath, "utf8"));
} catch (err) {
  console.error(`Matriks tidak dapat dibaca: ${err.message}`);
  process.exit(2);
}

const env = envPath ? JSON.parse(readFileSync(envPath, "utf8")) : null;
const rustSrc = readFileSync(harnessPath, "utf8");
const rustIds = [...rustSrc.matchAll(/^fn (s\d{2})_/gm)].map((m) => m[1]);
const tsIds = tsHarnessPath ? [...readFileSync(tsHarnessPath, "utf8").matchAll(/jalankan\("(g\d{2})"/g)].map((m) => m[1]) : [];
const semuaId = new Set([...rustIds, ...tsIds]);

// ---------- struktur ----------
if (matrix.schema !== 1) gagal("schema harus 1");
if (matrix.task !== "WINDOW_PLAN") gagal("task harus WINDOW_PLAN");
if (matrix.klaim !== "TIDAK_ADA_PASS_PRODUK") gagal("klaim harus TIDAK_ADA_PASS_PRODUK (persiapan tidak memberi PASS produk)");
const statusSah = new Set(Object.keys(matrix.status_nilai ?? {}));
if (!statusSah.size) gagal("status_nilai kosong");
for (const s of statusSah) if (/pass|lulus_fisik|terverifikasi/i.test(s)) gagal(`status '${s}' tidak boleh menyiratkan PASS/verifikasi fisik`);
if (!Array.isArray(matrix.baris) || !matrix.baris.length) gagal("baris kosong");
if (!Array.isArray(matrix.prosedur_manual) || !matrix.prosedur_manual.length) gagal("prosedur_manual kosong");

const manualIds = new Set((matrix.prosedur_manual ?? []).map((p) => p.id));
if (manualIds.size !== (matrix.prosedur_manual ?? []).length) gagal("id prosedur manual ganda");

const idBaris = new Set();
const dipakai = new Set();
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
    if (!semuaId.has(id)) gagal(`${label}: skenario otomatis '${id}' tidak ada di harness`);
    dipakai.add(id);
  }
  for (const id of b.uji_manual ?? []) {
    if (!manualIds.has(id)) gagal(`${label}: prosedur manual '${id}' tidak ada`);
  }
}
for (const id of semuaId) if (!dipakai.has(id)) gagal(`skenario harness '${id}' tidak dirujuk matriks`);

// ---------- silang dengan lingkungan nyata ----------
let jumlahLayar = null;
if (env) {
  jumlahLayar = Array.isArray(env.displays) ? env.displays.length : env.displayCount ?? 0;
  const multi = env.capabilities?.multiMonitor === true || jumlahLayar > 1;
  const polaFisik = /\b2 monitor\b|\bdua monitor\b|monitor kedua|monitor dilepas|dicabut|\bdock\b|portrait|\bRDP\b|tutup lid|DPI campuran|laptop/i;
  if (!multi) {
    for (const b of matrix.baris ?? []) {
      if (b.kelas === "monitor" && polaFisik.test(b.konfigurasi) && b.status !== "BLOKIR_PERANGKAT" && b.status !== "KEPUTUSAN") {
        gagal(`${b.id}: konfigurasi fisik '${b.konfigurasi}' tidak boleh berstatus ${b.status} saat host hanya ${jumlahLayar} monitor`);
      }
    }
    warns.push(`Host melaporkan ${jumlahLayar} monitor: semua baris dua-monitor/lepas-monitor harus tetap BLOKIR_PERANGKAT sampai diuji di perangkat nyata.`);
  }
  if (!env.webView2?.present) warns.push("WebView2 tidak terdeteksi: uji GUI nyata akan terblokir.");
} else {
  warns.push("--env tidak diberikan: konsistensi dengan perangkat nyata tidak diperiksa.");
}

// ---------- ringkasan ----------
const hitung = {};
for (const b of matrix.baris ?? []) hitung[b.status] = (hitung[b.status] ?? 0) + 1;
console.log(`MATRIKS ${matrix.task}: ${(matrix.baris ?? []).length} baris`);
console.log(`Status: ${Object.entries(hitung).map(([k, v]) => `${k}=${v}`).join(", ")}`);
console.log(`Skenario Rust: ${rustIds.length} (${rustIds.join(", ")})`);
if (tsIds.length) console.log(`Skenario TS: ${tsIds.length} (${tsIds.join(", ")})`);
console.log(`Prosedur manual: ${manualIds.size}`);
if (env) console.log(`Host: ${env.os?.caption ?? "?"} build ${env.os?.build ?? "?"}; monitor=${jumlahLayar}; WebView2=${(env.webView2?.versions ?? []).join(",") || "TIDAK ADA"}`);
console.log("");
console.log("| ID | Konfigurasi | Status | Otomatis |");
console.log("|---|---|---|---|");
for (const b of matrix.baris ?? []) console.log(`| ${b.id} | ${b.konfigurasi} | ${b.status} | ${(b.uji_otomatis ?? []).join(", ") || "-"} |`);
console.log("");
for (const w of warns) console.log(`PERINGATAN: ${w}`);
if (errors.length) {
  console.error(`MATRIKS GAGAL: ${errors.length} masalah`);
  for (const e of errors) console.error(`- ${e}`);
  process.exit(1);
}
console.log("MATRIKS OK: konsisten dengan harness dan lingkungan; TIDAK ADA PASS PRODUK.");
