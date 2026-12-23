#!/usr/bin/env node
// Pemeriksa mekanis kerangka panduan DOC0.
// Memeriksa: cakupan 39 panel, keunikan dan kelengkapan ID tangkapan layar,
// status yang diizinkan, konsistensi ringkasan, dan penanda bukti per bab.
// Keluar 0 bila semua lulus, 1 bila ada yang gagal.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const KERANGKA = path.join(here, "KERANGKA-PANDUAN.md");
const DAFTAR = path.join(here, "DAFTAR-TANGKAPAN-LAYAR.md");
const META = path.join(root, "app", "next", "src", "registry", "meta.ts");

const STATUS = new Set(["SIAP", "REKAM ULANG", "BELUM ADA"]);
const results = [];
const check = (ok, label, detail = "") => {
  results.push({ ok, label, detail });
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
};

const read = (p) => fs.readFileSync(p, "utf8");
const kerangka = read(KERANGKA);
const daftar = read(DAFTAR);
const meta = read(META);

// 1. Semua panel dari registry muncul di kerangka.
const panelIds = [...meta.matchAll(/\{ id: "([^"]+)"/g)].map((m) => m[1]);
const panelMissing = panelIds.filter((id) => !kerangka.includes(id));
check(panelMissing.length === 0, `Cakupan panel ${panelIds.length - panelMissing.length}/${panelIds.length}`, panelMissing.join(", "));

// 2. Baris inventaris: ID unik dan status diizinkan.
const rows = [...daftar.matchAll(/^\|\s*(SHOT-\d{2})\s*\|[^\n]*$/gm)].map((m) => m[0]);
const rowIds = rows.map((r) => r.match(/^\|\s*(SHOT-\d{2})/)[1]);
const statusOf = (row) => {
  const cells = row.split("|").map((c) => c.trim());
  return cells[5];
};
const dup = rowIds.filter((id, i) => rowIds.indexOf(id) !== i);
check(rows.length > 0 && dup.length === 0, `ID tangkapan layar unik (${rows.length} baris)`, dup.join(", "));
const badStatus = rows.filter((r) => !STATUS.has(statusOf(r))).map((r) => `${r.match(/SHOT-\d{2}/)[0]}=${statusOf(r)}`);
check(badStatus.length === 0, "Status tangkapan layar diizinkan", badStatus.join(", "));

// 3. Setiap SHOT yang dirujuk kerangka ada di inventaris.
const refs = [...new Set([...kerangka.matchAll(/SHOT-\d{2}/g)].map((m) => m[0]))];
const refMissing = refs.filter((id) => !rowIds.includes(id));
check(refMissing.length === 0, `Rujukan kerangka → inventaris (${refs.length} unik)`, refMissing.join(", "));

// 4. Setiap SHOT inventaris dirujuk minimal sekali oleh kerangka.
const unreferenced = rowIds.filter((id) => !refs.includes(id));
check(unreferenced.length === 0, "Semua tangkapan layar dirujuk kerangka", unreferenced.join(", "));

// 5. Ringkasan inventaris cocok dengan isi tabel.
const count = (s) => rows.filter((r) => statusOf(r) === s).length;
const summaryChecks = [
  ["Total rencana", rows.length, (daftar.match(/Total rencana: (\d+) gambar/) ?? [])[1]],
  ["REKAM ULANG", count("REKAM ULANG"), (daftar.match(/- REKAM ULANG: (\d+)/) ?? [])[1]],
  ["BELUM ADA", count("BELUM ADA"), (daftar.match(/- BELUM ADA: (\d+)/) ?? [])[1]],
  ["SIAP", count("SIAP"), (daftar.match(/- SIAP: (\d+)/) ?? [])[1]],
];
for (const [label, actual, written] of summaryChecks) {
  check(String(actual) === String(written), `Ringkasan ${label}`, `tabel=${actual} tertulis=${written}`);
}

// 6. Setiap bab punya penanda status bukti dan kerangka menyatakan bukan PASS produk.
const blocks = kerangka.split(/^## /m).slice(1);
const chapters = blocks
  .map((b) => ({ n: Number((b.match(/^(\d+)\./) ?? [])[1]), body: b }))
  .filter((b) => Number.isInteger(b.n) && b.n >= 1 && b.n <= 16);
const noStatus = chapters.filter((b) => !b.body.includes("Status bukti:")).map((b) => `Bab ${b.n}`);
check(chapters.length === 16 && noStatus.length === 0, `Penanda "Status bukti" per bab (${chapters.length - noStatus.length}/${chapters.length})`, noStatus.join(", "));
check(/bukan PASS produk/i.test(kerangka), "Pernyataan bukan PASS produk");

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} pemeriksaan lulus`);
process.exit(failed ? 1 : 0);
