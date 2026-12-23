// Ringkasan PDF independen untuk QA E2E: jumlah halaman, angka wajib,
// penanda UI yang tidak boleh tercetak, dan halaman kosong.
// Memakai pembaca PDF Node mandiri report-fixture (tanpa Python/PyMuPDF).
import { readFileSync } from "node:fs";
import { pdfTextPages } from "./report-fixture/lib/pdf.mjs";

const CHROME = /Navigator|Database Master|Properties|Pratinjau Laporan|Cetak\s*\/\s*PDF/i;

/** Regex angka gaya Indonesia: 790000 -> 790[.\s]?000, toleran nol desimal ,00. */
function amountRe(n) {
  const digits = String(n).replace(/[^\d]/g, "");
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, "[.\\s]?");
  return new RegExp(`(?<!\\d)${grouped}(?:,00)?(?!\\d)`);
}

/**
 * @param {string} path berkas PDF
 * @param {number} amount angka wajib (default 790000)
 * @returns {{pages:number, hasAmount:boolean, chromePages:number[], blankPages:number[]}}
 */
export function ringkasPdf(path, amount = 790000) {
  const pages = pdfTextPages(readFileSync(path));
  const re = amountRe(amount);
  return {
    pages: pages.length,
    hasAmount: pages.some((t) => re.test(t)),
    chromePages: pages.flatMap((t, i) => (CHROME.test(t) ? [i + 1] : [])),
    blankPages: pages.flatMap((t, i) => (t.trim() ? [] : [i + 1])),
  };
}
