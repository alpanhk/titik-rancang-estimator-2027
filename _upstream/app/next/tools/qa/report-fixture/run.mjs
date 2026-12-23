#!/usr/bin/env node
// Selftest fixture laporan: buktikan pembaca PDF/XLSX, pembanding unit dan
// pemeriksaan semua halaman bekerja pada fixture sintetis, termasuk kontrol
// negatif (cache rusak, halaman kosong, penanda UI, CRC rusak).
//
// Jalankan dari mana saja:
//   node app/next/tools/qa/report-fixture/run.mjs --out <direktori-bukti>
// Keluar 1 bila ada pemeriksaan gagal.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PdfDocument, pdfStructure, pdfTextPages } from "./lib/pdf.mjs";
import { openXlsx, verifyFormulaCaches } from "./lib/xlsx.mjs";
import { readZip, writeZip } from "./lib/zip.mjs";
import { checkPdfPages, checkWorkbook } from "./lib/pages.mjs";
import { compareQuantity, extractQuantities, formatId, parseNumberId, parseQuantity, unitFromNumberFormat } from "./lib/units.mjs";
import { encodeFixtureText, makeClassicPdf, makeXlsxFixture, makeXrefStreamPdf } from "./fixtures/make.mjs";

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const outDir = outIdx >= 0 ? args[outIdx + 1] : join(tmpdir(), "report-fixture");
mkdirSync(outDir, { recursive: true });

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const checks = [];
function check(id, fn) {
  try {
    const detail = fn();
    checks.push({ id, pass: true, detail: detail ?? "" });
    console.log(`[PASS] ${id}${detail ? ` - ${detail}` : ""}`);
  } catch (e) {
    checks.push({ id, pass: false, detail: e.message });
    console.log(`[FAIL] ${id} - ${e.message}`);
  }
}
const fixtures = [];
function keep(name, data) {
  const path = join(outDir, name);
  writeFileSync(path, data);
  fixtures.push({ name, bytes: data.length, sha256: sha256(data) });
  return data;
}

// --- fixture -----------------------------------------------------------------
const classicPdf = keep("fixture-classic.pdf", makeClassicPdf({ pages: ["Pekerjaan A Rp 1.234.567,89", "Pekerjaan B 2 m2"] }));
const cleanPdf = keep(
  "fixture-clean.pdf",
  makeXrefStreamPdf({
    pages: [
      { text: "Pekerjaan A Rp 1.234.567,89" },
      { text: "Pekerjaan B 2 m2" },
      { text: "Total Rp 1.234.567,89" },
    ],
  }),
);
const dirtyPdf = keep(
  "fixture-dirty.pdf",
  makeXrefStreamPdf({
    pages: [
      { text: "Pekerjaan A Rp 1.234.567,89" },
      { text: "Navigator Database Master" },
      { ops: "q Q" },
    ],
  }),
);
const splitPdf = keep(
  "fixture-split.pdf",
  makeXrefStreamPdf({
    pages: [
      {
        ops: `BT /F1 12 Tf 72 720 Td <${encodeFixtureText("Rp 1.234.")}> Tj 54 0 Td <${encodeFixtureText("567,89")}> Tj ET`,
      },
    ],
  }),
);
const xlsx = keep("fixture-laporan.xlsx", makeXlsxFixture());

// --- PDF ---------------------------------------------------------------------
check("pdf-classic-struktur-dan-teks", () => {
  const s = pdfStructure(classicPdf);
  assert.deepEqual([s.header, s.eof, s.xrefOk], [true, true, true]);
  const pages = pdfTextPages(classicPdf);
  assert.equal(pages.length, 2);
  assert.match(pages[0], /Rp 1\.234\.567,89/);
  assert.match(pages[1], /Pekerjaan B/);
  return `2 halaman, xref klasik`;
});

check("pdf-xref-stream-object-stream-semua-halaman", () => {
  const doc = new PdfDocument(cleanPdf);
  const s = doc.structure();
  assert.deepEqual([s.header, s.eof, s.xrefOk, s.encrypted], [true, true, true, false]);
  const pages = doc.textPages();
  assert.equal(pages.length, 3, "tiga halaman");
  assert.match(pages[0], /Pekerjaan A Rp 1\.234\.567,89/);
  assert.match(pages[1], /2 m2/);
  assert.match(pages[2], /Total/);
  return `xref stream + object stream, ${pages.length} halaman`;
});

check("pdf-semua-halaman-diperiksa-bersih", () => {
  const pages = pdfTextPages(cleanPdf);
  const r = checkPdfPages(pages, { required: ["Rp 1.234.567,89"], forbidden: ["Navigator"], expectedPages: 3 });
  assert.equal(r.allPagesChecked, true);
  assert.equal(r.pageCountOk, true);
  assert.deepEqual(r.blankPagesFound, []);
  assert.deepEqual(r.forbiddenPages, []);
  assert.deepEqual(r.missingAnywhere, []);
  assert.equal(r.ok, true);
  return `3/3 halaman diperiksa`;
});

check("pdf-halaman-kosong-dan-penanda-ui-terdeteksi", () => {
  const pages = pdfTextPages(dirtyPdf);
  const r = checkPdfPages(pages, { required: ["Rp 1.234.567,89"], forbidden: ["Navigator"], expectedPages: 3 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.blankPagesFound, [3]);
  assert.deepEqual(r.forbiddenPages.map((p) => p.page), [2]);
  assert.deepEqual(r.missingAnywhere, []);
  return `halaman kosong=${JSON.stringify(r.blankPagesFound)} penanda=${JSON.stringify(r.forbiddenPages.map((p) => p.page))}`;
});

check("pdf-teks-terpecah-digabung", () => {
  const pages = pdfTextPages(splitPdf);
  assert.equal(pages.length, 1);
  assert.match(pages[0], /Rp 1\.234\.567,89/);
  const r = checkPdfPages(pages, { required: ["Rp 1.234.567,89"], forbidden: [] });
  assert.equal(r.ok, true);
  return pages[0];
});

check("pdf-struktur-rusak-ditolak", () => {
  const truncated = classicPdf.subarray(0, classicPdf.length - 30);
  assert.throws(() => new PdfDocument(truncated), /startxref|EOF|xref/i);
  return "PDF terpotong ditolak";
});

// --- XLSX --------------------------------------------------------------------
check("xlsx-zip-ooxml-sel-dan-numfmt", () => {
  const wb = openXlsx(xlsx);
  assert.deepEqual(wb.sheetNames, ["Laporan", "Satuan"]);
  assert.deepEqual(wb.badCrc, []);
  const cells = new Map(wb.sheets[0].cells.map((c) => [c.ref, c]));
  assert.equal(cells.get("A1").text, "Laporan QA");
  assert.equal(cells.get("A2").text, "Pekerjaan", "shared string");
  assert.equal(cells.get("B2").text, "Jumlah");
  assert.equal(cells.get("B3").value, 583000);
  assert.equal(cells.get("B3").numFmt, '"Rp"#,##0.00');
  assert.equal(cells.get("C3").numFmt, '0.00" m2"');
  assert.equal(unitFromNumberFormat(cells.get("B3").numFmt), "Rp");
  assert.equal(unitFromNumberFormat(cells.get("C3").numFmt), "m²");
  return `${wb.sheets.length} sheet, ${wb.sheets.reduce((n, s) => n + s.cells.length, 0)} sel`;
});

check("xlsx-formula-cache-diverifikasi", () => {
  const wb = openXlsx(xlsx);
  const v = verifyFormulaCaches(wb.sheets[0]);
  assert.deepEqual(v.mismatches, []);
  assert.equal(v.checked, 3);
  return `${v.checked} formula cocok dengan hitung ulang`;
});

check("xlsx-cache-rusak-terdeteksi-kontrol-negatif", () => {
  const wb = openXlsx(xlsx);
  const sheet = wb.sheets[0];
  const target = sheet.cells.find((c) => c.ref === "B6");
  assert.ok(target?.formula);
  const broken = { ...sheet, cells: sheet.cells.map((c) => (c.ref === "B6" ? { ...c, cached: String(Number(c.cached) + 1) } : c)) };
  const v = verifyFormulaCaches(broken);
  assert.equal(v.mismatches.length, 1);
  assert.equal(v.mismatches[0].ref, "B6");
  return `B6 rusak terdeteksi (${v.mismatches[0].expected} vs ${v.mismatches[0].cached})`;
});

check("xlsx-semua-sheet-diperiksa", () => {
  const wb = openXlsx(xlsx);
  const r = checkWorkbook(wb, { required: ["583.000", "1.234,56"], expectedSheets: ["Laporan", "Satuan"], verifyFormulas: true });
  assert.equal(r.expectedSheets.length, r.sheetNames.length);
  assert.deepEqual(r.missingAnywhere, []);
  assert.deepEqual(r.formulaMismatches, []);
  assert.equal(r.ok, true);
  return `${r.sheets} sheet, semua sel dibaca`;
});

check("xlsx-penanda-terlarang-terdeteksi", () => {
  const wb = openXlsx(xlsx);
  wb.sheets[0].cells.push({ ref: "Z99", row: 99, col: 25, text: "Navigator", value: "Navigator" });
  const r = checkWorkbook(wb, { forbidden: ["Navigator"] });
  assert.equal(r.ok, false);
  assert.equal(r.forbiddenHits.length, 1);
  assert.equal(r.forbiddenHits[0].ref, "Z99");
  return "Navigator di Z99 terdeteksi";
});

check("zip-crc-rusak-terdeteksi", () => {
  const zip = writeZip([{ name: "a.txt", bytes: new TextEncoder().encode("hello") }]);
  assert.deepEqual(readZip(zip).map((e) => e.crcOk), [true]);
  const dataOff = 30 + "a.txt".length;
  zip[dataOff] ^= 0xff;
  assert.deepEqual(readZip(zip).map((e) => e.crcOk), [false]);
  return "satu byte diubah, CRC tidak cocok";
});

// --- unit --------------------------------------------------------------------
check("unit-parse-angka-indonesia", () => {
  const cases = [
    ["1.234.567,89", 1234567.89],
    ["790.000", 790000],
    ["2.5", 2.5],
    ["1.234", 1234],
    ["0,25", 0.25],
    ["-12.500,5", -12500.5],
  ];
  for (const [text, expected] of cases) assert.equal(parseNumberId(text), expected, text);
  assert.equal(formatId(1234567.89), "1.234.567,89");
  assert.equal(parseNumberId(formatId(1234567.89)), 1234567.89);
  return `${cases.length} format`;
});

check("unit-bandingkan-satuan", () => {
  const same = compareQuantity("Rp 1.234,00", "Rp 1.234");
  assert.equal(same.ok, true);
  assert.equal(same.code, "MATCH");
  const alias = compareQuantity("2 m2", "2 m²");
  assert.equal(alias.ok, true);
  assert.equal(alias.code, "MATCH");
  const convert = compareQuantity("100 cm", "1 m");
  assert.equal(convert.ok, true);
  const mass = compareQuantity("1 kg", "1000 g");
  assert.equal(mass.ok, true);
  const beda = compareQuantity("3 m³", "3 m2");
  assert.equal(beda.ok, false);
  assert.equal(beda.code, "UNIT_MISMATCH");
  const nilai = compareQuantity("25%", "0,25");
  assert.equal(nilai.ok, false);
  assert.equal(nilai.code, "VALUE_MISMATCH");
  const tanpaSatuan = compareQuantity("1.234", "Rp 1.234");
  assert.equal(tanpaSatuan.ok, true);
  assert.equal(tanpaSatuan.code, "VALUE_ONLY");
  return "MATCH, alias m2/m², konversi cm->m & g->kg, tolak m³ vs m² dan 25% vs 0,25";
});

check("unit-ekstraksi-dari-teks", () => {
  const q = extractQuantities("Beton 2 m3 seharga Rp 583.000,00 atau 25% dari total 1.234,56");
  const raws = q.map((x) => x.raw);
  assert.ok(raws.includes("Rp 583.000,00"));
  assert.ok(raws.includes("2 m3"));
  assert.ok(raws.includes("25%"));
  assert.ok(raws.includes("1.234,56"));
  const parsed = q.map((x) => parseQuantity(x.raw));
  assert.ok(parsed.every((x) => x.valid));
  return raws.join(" | ");
});

// --- ringkasan ---------------------------------------------------------------
const summary = { total: checks.length, pass: checks.filter((c) => c.pass).length, fail: checks.filter((c) => !c.pass).length };
const result = {
  tool: "report-fixture",
  version: 1,
  generatedAt: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
  outDir,
  fixtures,
  checks,
  summary,
  ok: summary.fail === 0,
};
writeFileSync(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
console.log(`\nringkasan: ${summary.pass}/${summary.total} lulus, ${summary.fail} gagal -> ${outDir}`);
process.exit(summary.fail === 0 ? 0 : 1);
