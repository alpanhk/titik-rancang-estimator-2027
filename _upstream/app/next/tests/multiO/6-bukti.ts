// Penghasil bukti ekspor O6 dari FIXTURE SINTETIS (bukan data pengguna).
// Jalankan: node tests/run-report-group.mjs tests/multiO/6-bukti.ts
// Berkas ditulis ke O/agen/6/bukti untuk dibuka ulang oleh verifikasi Python
// (openpyxl/pypdf/fitz) dan direkam di hasil-1.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { buildMultiXlsx } from "@/domain/multiO6xlsx";
import { buildBuildingPdfs, buildMultiPdf } from "@/panels/multiO6pdf";
import { multiFixture } from "./6-fixture";

const out = "./test-tmp/bukti";
mkdirSync(out, { recursive: true });
const p = multiFixture();

const xlsx = buildMultiXlsx(p, "semua");
writeFileSync(`${out}/multi.xlsx`, xlsx.bytes);

const pdf = buildMultiPdf(p, "semua");
writeFileSync(`${out}/multi-gabungan.pdf`, pdf.bytes);

const buildings = buildBuildingPdfs(p, "semua");
buildings.forEach((b, i) => writeFileSync(`${out}/multi-gedung-${i + 1}.pdf`, b.bytes));

console.log(JSON.stringify({
  xlsxFile: "multi.xlsx",
  xlsxSheets: xlsx.sheetNames.length,
  xlsxDetails: xlsx.detailSheetNames.length,
  xlsxGrand: xlsx.grand,
  pdfFile: "multi-gabungan.pdf",
  pdfPages: pdf.pageCount,
  pdfBookmarks: pdf.bookmarks.length,
  pdfTocPages: pdf.tocPages,
  buildingPdfs: buildings.map((b) => ({ name: b.name, pages: b.pageCount, sheets: b.sheetCount })),
}));
