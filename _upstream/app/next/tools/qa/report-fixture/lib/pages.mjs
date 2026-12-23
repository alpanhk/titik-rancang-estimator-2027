// Pemeriksaan "semua halaman" untuk PDF dan XLSX:
// - setiap halaman PDF diperiksa (tidak ada yang dilewati),
// - setiap sheet/sel XLSX diperiksa,
// - angka wajib dicari dengan pembanding unit, penanda terlarang dengan pola,
// - halaman kosong dilaporkan.
import { verifyFormulaCaches } from "./xlsx.mjs";
import { compareQuantity, extractQuantities, parseQuantity } from "./units.mjs";

export const DEFAULT_CHROME = [
  "Navigator",
  "Database Master",
  "Properties",
  "Pratinjau Laporan",
  "Cetak / PDF",
];

export function toRegExp(pattern, { caseInsensitive = true } = {}) {
  if (pattern instanceof RegExp) return pattern;
  const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, caseInsensitive ? "i" : "");
}

function hits(text, patterns) {
  const out = [];
  for (const p of patterns ?? []) {
    const re = toRegExp(p);
    const m = re.exec(text);
    if (m) out.push({ pattern: String(p), match: m[0] });
  }
  return out;
}

function quantityFound(text, required, opts) {
  const target = parseQuantity(required);
  if (!target.valid) throw new Error(`acuan kuantitas tidak dapat diurai: ${JSON.stringify(required)}`);
  const found = extractQuantities(text);
  const hit = found.find((q) => compareQuantity(q, target, opts).ok);
  return hit ? { required: String(required), found: hit.raw, value: hit.value, unit: hit.unit } : null;
}

/**
 * Periksa seluruh halaman PDF.
 * @param {string[]} pages teks per halaman, urut
 * @param {{required?:Array, requiredEveryPage?:Array, forbidden?:Array,
 *          allowBlank?:boolean, expectedPages?:number, abs?:number, rel?:number}} opts
 */
export function checkPdfPages(pages, opts = {}) {
  const forbidden = opts.forbidden ?? DEFAULT_CHROME;
  const tol = { abs: opts.abs ?? 0.005, rel: opts.rel ?? 1e-9 };
  const pageReports = pages.map((text, i) => {
    const blank = !String(text).trim();
    const forbiddenHits = hits(text, forbidden);
    const requiredHits = (opts.required ?? []).map((r) => quantityFound(text, r, tol)).filter(Boolean);
    const everyHits = (opts.requiredEveryPage ?? []).map((r) => quantityFound(text, r, tol)).filter(Boolean);
    return { page: i + 1, chars: String(text).length, blank, forbiddenHits, requiredHits, everyPageHits: everyHits };
  });
  const blankPages = pageReports.filter((p) => p.blank).map((p) => p.page);
  const forbiddenPages = pageReports.filter((p) => p.forbiddenHits.length).map((p) => ({ page: p.page, hits: p.forbiddenHits }));
  const missingAnywhere = (opts.required ?? []).filter((r) => !pageReports.some((p) => p.requiredHits.some((h) => h.required === String(r))));
  const missingEveryPage = (opts.requiredEveryPage ?? []).flatMap((r) =>
    pageReports.filter((p) => !p.everyPageHits.some((h) => h.required === String(r))).map((p) => ({ page: p.page, required: String(r) })),
  );
  const expectedPages = opts.expectedPages;
  const pageCountOk = expectedPages === undefined || pages.length === expectedPages;
  const ok =
    pageCountOk &&
    (opts.allowBlank ? true : blankPages.length === 0) &&
    forbiddenPages.length === 0 &&
    missingAnywhere.length === 0 &&
    missingEveryPage.length === 0;
  return {
    kind: "pdf",
    pages: pages.length,
    expectedPages: expectedPages ?? null,
    pageCountOk,
    allPagesChecked: pageReports.length === pages.length,
    blankPages: opts.allowBlank ? [] : blankPages,
    blankPagesFound: blankPages,
    forbiddenPages,
    missingAnywhere,
    missingEveryPage,
    required: opts.required ?? [],
    requiredEveryPage: opts.requiredEveryPage ?? [],
    forbidden: forbidden.map(String),
    pageReports,
    ok,
  };
}

/**
 * Periksa seluruh sheet dan sel XLSX.
 * @param {object} wb hasil openXlsx
 * @param {{required?:Array, forbidden?:Array, expectedSheets?:string[],
 *          verifyFormulas?:boolean, abs?:number, rel?:number}} opts
 */
export function checkWorkbook(wb, opts = {}) {
  const forbidden = opts.forbidden ?? [];
  const tol = { abs: opts.abs ?? 0.005, rel: opts.rel ?? 1e-9 };
  const sheetReports = wb.sheets.map((sheet) => {
    const texts = [];
    for (const c of sheet.cells) {
      const t = c.text === null || c.text === undefined ? "" : String(c.text);
      texts.push(t);
    }
    const allText = texts.join("\n");
    const forbiddenHits = [];
    for (const c of sheet.cells) {
      const t = c.text === null || c.text === undefined ? "" : String(c.text);
      for (const h of hits(t, forbidden)) forbiddenHits.push({ ref: c.ref, ...h });
    }
    const requiredHits = (opts.required ?? []).map((r) => quantityFound(allText, r, tol)).filter(Boolean);
    return {
      sheet: sheet.name,
      cells: sheet.cells.length,
      maxRow: sheet.maxRow,
      maxCol: sheet.maxCol,
      forbiddenHits,
      requiredHits,
    };
  });
  const expectedSheets = opts.expectedSheets;
  const sheetNames = wb.sheetNames;
  const sheetsOk =
    expectedSheets === undefined ||
    (sheetNames.length === expectedSheets.length && expectedSheets.every((n, i) => sheetNames[i] === n));
  const missingAnywhere = (opts.required ?? []).filter((r) => !sheetReports.some((s) => s.requiredHits.some((h) => h.required === String(r))));
  const forbiddenHits = sheetReports.flatMap((s) => s.forbiddenHits.map((h) => ({ sheet: s.sheet, ...h })));
  let formula = null;
  if (opts.verifyFormulas) {
    formula = wb.sheets.map((s) => ({ sheet: s.name, ...verifyFormulaCaches(s) }));
  }
  const formulaMismatches = (formula ?? []).flatMap((f) => f.mismatches.map((m) => ({ sheet: f.sheet, ...m })));
  const ok =
    sheetsOk &&
    missingAnywhere.length === 0 &&
    forbiddenHits.length === 0 &&
    formulaMismatches.length === 0 &&
    wb.badCrc.length === 0;
  return {
    kind: "xlsx",
    sheets: sheetNames.length,
    sheetNames,
    expectedSheets: expectedSheets ?? null,
    sheetsOk,
    badCrc: wb.badCrc,
    required: opts.required ?? [],
    missingAnywhere,
    forbiddenHits,
    formula,
    formulaMismatches,
    sheetReports,
    ok,
  };
}
