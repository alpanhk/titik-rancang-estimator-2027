#!/usr/bin/env node
// Pemeriksa mekanis panduan pengguna R7.
// Memeriksa: 16 bab berlabel bukti, rujukan tangkapan layar, kelengkapan pintasan
// dari registry perintah, batasan wajib, tautan relatif, dan alat diagnostik.
// Keluar 0 bila semua lulus, 1 bila ada yang gagal.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const PANDUAN = path.join(here, "PANDUAN-PENGGUNA.md");
const CEPAT = path.join(here, "PANDUAN-CEPAT.md");
const DAFTAR = path.join(here, "DAFTAR-TANGKAPAN-LAYAR.md");
const COMMANDS = path.join(root, "app", "next", "src", "registry", "commands.tsx");
const DIAG = path.join(here, "tools", "ekspor-diagnostik.mjs");
const DIAG_TEST = path.join(here, "tools", "ekspor-diagnostik.test.mjs");
const FIXTURE = path.join(root, "docs", "beta", "fixtures", "B01-gedung-tunggal.json");

const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
};

const read = (p) => fs.readFileSync(p, "utf8");
const panduan = read(PANDUAN);
const cepat = read(CEPAT);
const daftar = read(DAFTAR);
const commands = read(COMMANDS);

// 1. Enam belas bab, masing-masing dengan penanda status bukti.
const blocks = panduan.split(/^## /m).slice(1);
const chapters = blocks
  .map((b) => ({ n: Number((b.match(/^(\d+)\./) ?? [])[1]), body: b }))
  .filter((b) => Number.isInteger(b.n) && b.n >= 1 && b.n <= 16);
const noStatus = chapters.filter((b) => !b.body.includes("Status bukti:"));
check(chapters.length === 16 && noStatus.length === 0, `16 bab berlabel "Status bukti" (${chapters.length - noStatus.length}/${chapters.length})`, noStatus.map((b) => `Bab ${b.n}`).join(", "));

// 2. Pernyataan bukan PASS produk, tanpa klaim rilis.
check(/bukan PASS produk/i.test(panduan), "Pernyataan bukan PASS produk");
const forbidden = ["siap rilis", "lulus penuh", '"status": "PASS"'].filter((s) => panduan.toLowerCase().includes(s.toLowerCase()));
check(forbidden.length === 0, "Tidak ada klaim rilis/PASS", forbidden.join(", "));

// 3. Tangkapan layar: setiap rujukan ada di inventaris; bab 1-15 minimal satu.
const rowIds = [...daftar.matchAll(/^\|\s*(SHOT-\d{2})\s*\|/gm)].map((m) => m[1]);
const refs = [...new Set([...panduan.matchAll(/SHOT-\d{2}/g)].map((m) => m[0]))];
const refMissing = refs.filter((id) => !rowIds.includes(id));
check(refMissing.length === 0, `Rujukan tangkapan layar ada di inventaris (${refs.length} unik)`, refMissing.join(", "));
const noShot = chapters.filter((b) => b.n <= 15 && !/SHOT-\d{2}/.test(b.body));
check(noShot.length === 0, "Setiap bab 1-15 merujuk tangkapan layar", noShot.map((b) => `Bab ${b.n}`).join(", "));
check(/SIAP: 0|Belum ada satu pun tangkapan layar/i.test(panduan), "Panduan menyatakan belum ada tangkapan layar siap");

// 4. Semua pintasan statis registry muncul di panduan.
const staticKeys = [...commands.matchAll(/keys:\s*"([^"]+)"/g)].map((m) => m[1]);
const keyMissing = staticKeys.filter((k) => !panduan.includes(k));
check(keyMissing.length === 0, `Pintasan registry tercakup (${staticKeys.length - keyMissing.length}/${staticKeys.length})`, keyMissing.join(", "));
const pkey = ["Alt+1", "Alt+2", "Alt+3", "Alt+4", "Alt+5", "Alt+6", "Alt+7", "F1"];
const pkeyMissing = pkey.filter((k) => !panduan.includes(k));
check(pkeyMissing.length === 0, "Pintasan panel cepat (PKEY) tercakup", pkeyMissing.join(", "));

// 5. Batasan wajib dinyatakan.
const limits = ["bukan rilis", "simulasi", "browser", "IFC", "Kurva S", "Windows", "lisensi", "penawaran"];
const missingLimits = limits.filter((k) => !panduan.toLowerCase().includes(k.toLowerCase()));
check(missingLimits.length === 0, "Batasan wajib dinyatakan", missingLimits.join(", "));

// 6. Alat diagnostik tersaring tersedia dan dirujuk.
check(fs.existsSync(DIAG) && fs.existsSync(DIAG_TEST), "Alat ekspor diagnostik + tes ada");
check(panduan.includes("ekspor-diagnostik.mjs"), "Panduan merujuk alat diagnostik");

// 7. Proyek contoh sintetis dirujuk dan ada.
check(fs.existsSync(FIXTURE), "Fixture proyek contoh B01 ada");
check(panduan.includes("B01-gedung-tunggal.json"), "Panduan merujuk proyek contoh B01");

// 8. Semua tautan relatif Markdown menunjuk berkas/direktori yang ada.
const linkTargets = (text) => [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]).filter((t) => !/^(https?:|#|mailto:)/.test(t));
const broken = [];
for (const [file, text] of [[PANDUAN, panduan], [CEPAT, cepat]]) {
  for (const target of linkTargets(text)) {
    const clean = decodeURIComponent(target.split("#")[0]);
    const resolved = path.resolve(path.dirname(file), clean);
    if (!fs.existsSync(resolved)) broken.push(`${path.basename(file)} → ${target}`);
  }
}
check(broken.length === 0, "Tautan relatif menunjuk berkas yang ada", broken.join(", "));

// 9. Panduan cepat siap dipakai.
check(cepat.includes("Alt+N") && cepat.includes("Ctrl+P"), "Panduan cepat memuat pintasan inti (Alt+N, Ctrl+P)");
check(/bukan rilis/i.test(cepat), "Panduan cepat menyatakan bukan rilis");

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} pemeriksaan lulus`);
process.exit(failed ? 1 : 0);
