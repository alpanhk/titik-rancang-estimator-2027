#!/usr/bin/env node
// Inspeksi artefak nyata (PDF/XLSX) dengan pembaca independen:
//   node inspect.mjs --pdf laporan.pdf --required "Rp 1.234,00" --forbidden Navigator
//   node inspect.mjs --xlsx laporan.xlsx --verify-formulas --json hasil.json
// Keluar 0 bila artefak berhasil dibaca (temuan dilaporkan), 1 dengan --strict
// bila ada pemeriksaan gagal, 2 bila artefak tidak dapat dibaca.
import { readFileSync, writeFileSync } from "node:fs";
import { PdfDocument } from "./lib/pdf.mjs";
import { openXlsx } from "./lib/xlsx.mjs";
import { checkPdfPages, checkWorkbook } from "./lib/pages.mjs";

const argv = process.argv.slice(2);
const opts = { pdf: [], xlsx: [], required: [], forbidden: [], expectedPages: undefined, json: null, strict: false, verifyFormulas: false };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--pdf") opts.pdf.push(argv[++i]);
  else if (a === "--xlsx") opts.xlsx.push(argv[++i]);
  else if (a === "--required") opts.required.push(argv[++i]);
  else if (a === "--forbidden") opts.forbidden.push(argv[++i]);
  else if (a === "--expected-pages") opts.expectedPages = Number(argv[++i]);
  else if (a === "--json") opts.json = argv[++i];
  else if (a === "--strict") opts.strict = true;
  else if (a === "--verify-formulas") opts.verifyFormulas = true;
  else {
    console.error(`argumen tidak dikenal: ${a}`);
    process.exit(2);
  }
}
if (!opts.pdf.length && !opts.xlsx.length) {
  console.error("butuh minimal satu --pdf atau --xlsx");
  process.exit(2);
}

const report = { tool: "report-fixture/inspect", version: 1, generatedAt: new Date().toISOString(), node: process.version, pdf: [], xlsx: [] };
let readError = false;
try {
  for (const path of opts.pdf) {
    const bytes = readFileSync(path);
    const doc = new PdfDocument(bytes);
    const structure = doc.structure();
    const pages = doc.textPages();
    const check = checkPdfPages(pages, {
      required: opts.required,
      forbidden: opts.forbidden.length ? opts.forbidden : undefined,
      expectedPages: opts.expectedPages,
    });
    report.pdf.push({
      path,
      bytes: bytes.length,
      structure,
      pages: pages.map((text, i) => ({ page: i + 1, chars: text.length, blank: !text.trim() })),
      check,
    });
    console.log(`${path}: ${pages.length} halaman; header=${structure.header} eof=${structure.eof} xref=${structure.xrefOk}`);
    for (const p of report.pdf.at(-1).pages) console.log(`  halaman ${p.page}: ${p.chars} karakter${p.blank ? " (KOSONG)" : ""}`);
    if (check.forbiddenPages.length) console.log(`  penanda terlarang: ${JSON.stringify(check.forbiddenPages)}`);
    if (check.blankPagesFound.length) console.log(`  halaman kosong: ${JSON.stringify(check.blankPagesFound)}`);
    if (check.missingAnywhere.length) console.log(`  angka tidak ditemukan: ${JSON.stringify(check.missingAnywhere)}`);
  }
  for (const path of opts.xlsx) {
    const bytes = readFileSync(path);
    const wb = openXlsx(bytes);
    const check = checkWorkbook(wb, {
      required: opts.required,
      forbidden: opts.forbidden,
      verifyFormulas: opts.verifyFormulas,
    });
    report.xlsx.push({
      path,
      bytes: bytes.length,
      sheetNames: wb.sheetNames,
      badCrc: wb.badCrc,
      sheets: wb.sheets.map((s) => ({ name: s.name, cells: s.cells.length, maxRow: s.maxRow, maxCol: s.maxCol })),
      check,
    });
    console.log(`${path}: ${wb.sheetNames.length} sheet ${JSON.stringify(wb.sheetNames)}; CRC=${wb.badCrc.length ? "RUSAK" : "ok"}`);
    for (const s of report.xlsx.at(-1).sheets) console.log(`  sheet ${s.name}: ${s.cells} sel (maks ${s.maxRow} baris x ${s.maxCol} kolom)`);
    if (check.formula) {
      for (const f of check.formula) console.log(`  formula ${f.sheet}: ${f.checked} diperiksa, ${f.mismatches.length} tidak cocok, ${f.unverifiable.length} tak terverifikasi`);
    }
    if (check.missingAnywhere.length) console.log(`  angka tidak ditemukan: ${JSON.stringify(check.missingAnywhere)}`);
    if (check.forbiddenHits.length) console.log(`  penanda terlarang: ${JSON.stringify(check.forbiddenHits)}`);
  }
} catch (e) {
  readError = true;
  report.error = e.message;
  console.error(`GAGAL membaca artefak: ${e.message}`);
}

report.ok = !readError && !(opts.strict && [...report.pdf.map((p) => p.check.ok), ...report.xlsx.map((x) => x.check.ok)].some((v) => v === false));
if (opts.json) writeFileSync(opts.json, `${JSON.stringify(report, null, 2)}\n`);
console.log(`ringkasan: baca=${readError ? "GAGAL" : "ok"}${opts.strict ? ` strict=${report.ok ? "lulus" : "gagal"}` : ""}`);
process.exit(readError ? 2 : opts.strict && !report.ok ? 1 : 0);
