// Builder murni ekspor browser/cetak (L96, penerapan usulan L42 T1–T5 + CSV).
// Tanpa DOM/React agar dapat diuji node langsung. Jalur xlsx desktop
// (adapters/xlsx.ts -> next_export_xlsx) TIDAK memakai berkas ini.
import { hasNonppnSource } from "@/domain/n3canonical";

/** Karakter yang dilarang XML 1.0 (kontrol C0 selain tab/LF/CR, FFFE/FFFF) dibuang sebelum escape. */
export const stripXmlInvalid = (s: unknown): string =>
  String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");

export const escapeXmlText = (v: unknown): string =>
  stripXmlInvalid(v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Marker kolom Pajak ekspor: token persis `[NONPPN]` pada Item.source (kanonis K2),
 * bukan substring pada uraian. Token lama di uraian tetap pajak sampai dikonfirmasi pengguna. */
export const exportTaxMarker = (item: { source?: string | null }): "NONPPN" | "PPN" =>
  hasNonppnSource(item.source ?? "") ? "NONPPN" : "PPN";

export interface RabSummaryLike {
  a: number; x: number; dpp: number; ppnRate: number; pajak: number;
  totalAkhir: number; bulat: number; pembulatan: number;
}

/** Footer ringkasan 7 baris yang sama untuk XLS, CSV, dan cetak RAB (L42 T1). */
export function rabSummaryFooterRows(sum: RabSummaryLike): [string, number][] {
  return [
    ["Jumlah", sum.a],
    ["NONPPN", sum.x],
    ["DPP", sum.dpp],
    [`PPN ${sum.ppnRate}%`, sum.pajak],
    ["Total akhir", sum.totalAkhir],
    ["Dibulatkan", sum.bulat],
    ["Pembulatan", sum.pembulatan],
  ];
}

export interface SpreadsheetSheet {
  name: string;
  rows: (string | number)[][];
  widths?: number[];
  /** Indeks kolom yang diberi gaya WrapText (baris data). */
  wrapColumn?: number;
}

export function buildSpreadsheetMl(sheets: SpreadsheetSheet[]): string {
  const sheetXml = (s: SpreadsheetSheet) => {
    const cols = (s.widths ?? []).map((w) => `<Column ss:Width="${w}"/>`).join("");
    const rows = s.rows.map((r, i) =>
      `<Row>${r.map((v, ci) => {
        const style = i === 0 ? "h" : ci === s.wrapColumn ? "wrap" : "";
        return `<Cell${style ? ` ss:StyleID="${style}"` : ""}><Data ss:Type="${typeof v === "number" ? "Number" : "String"}">${escapeXmlText(v)}</Data></Cell>`;
      }).join("")}</Row>`).join("");
    return `<Worksheet ss:Name="${escapeXmlText(s.name).slice(0, 31)}"><Table>${cols}${rows}</Table>` +
      `<WorksheetOptions><PageSetup ss:PaperSize="9" ss:Orientation="Portrait"/>` +
      `<PageMargins ss:Top="0.5" ss:Bottom="0.5" ss:Left="0.4" ss:Right="0.4"/></WorksheetOptions></Worksheet>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>` +
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
    `<Styles><Style ss:ID="h"><Font ss:Bold="1"/><Interior ss:Color="#DCE6F1" ss:Pattern="Solid"/></Style>` +
    `<Style ss:ID="wrap"><Alignment ss:Vertical="Top" ss:WrapText="1"/></Style></Styles>` +
    `${sheets.map(sheetXml).join("")}</Workbook>`;
}

export type RabCsvRow = [string, string, string, string, number | null, number | null, number];

/** Baris minimal untuk CSV RAB (Row compute() cukup). */
export interface RabCsvSourceRow {
  id: string;
  type: "group" | "item";
  no: string;
  path: string;
  name: string;
  ahsp: string;
  unit: string;
  volume: number;
  price: number;
  total: number;
}
export interface CanonRowValue {
  qty: number;
  hsp: number;
  amount: number;
}

/**
 * I-PF-04 (J): baris CSV RAB memakai basis kanonis yang SAMA dengan footer.
 * Markup proyek dialokasikan per baris (faktor yang sama dengan laporan Dokumen60,
 * contract.canonFactor) supaya Σ baris item = footer A; tanpa kanon memakai baris legacy
 * apa adanya (jujur, bukan mengarang).
 */
export function rabCsvRows(rows: readonly RabCsvSourceRow[], canonById: Map<string, CanonRowValue> | null, markupPct: number): RabCsvRow[] {
  const factor = 1 + (isFinite(markupPct) ? markupPct : 0) / 100;
  return rows.map((r) => {
    const cr = canonById?.get(r.id);
    const qty = r.type === "item" ? (cr?.qty ?? r.volume) : null;
    const hsp = r.type === "item" ? (cr?.hsp ?? r.price) * factor : null;
    const amount = (cr?.amount ?? r.total) * factor;
    return [r.type === "group" ? r.no : r.path, r.name, r.ahsp, r.unit, qty, hsp, amount];
  });
}

/** CSV RAB terkoreksi (L42 lanjutan): semua medan dikutip, angka String(number) lossless
 * (bukan fmt 2dp), footer summarize 7 baris. BOM + CRLF dipertahankan. */
export function buildRabCsv(rows: RabCsvRow[], sum: RabSummaryLike): string {
  const q = (v: string | number | null): string => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const line = (f: (string | number | null)[]) => f.map(q).join(";");
  const lines = [line(["No", "Uraian Pekerjaan", "Kode AHSP", "Satuan", "Volume", "Harga Satuan", "Jumlah Harga"])];
  for (const r of rows) lines.push(line([r[0], r[1], r[2], r[3], r[4], r[5], r[6]]));
  lines.push(line(["", "", "", "", "", "", ""]));
  for (const [label, v] of rabSummaryFooterRows(sum)) lines.push(line([label, "", "", "", "", "", v]));
  return "\ufeff" + lines.join("\r\n");
}

/** Ukuran kertas cetak Dokumen60 (dari parameter Laporan yang ada): A4/F4/A3/custom dalam mm + orientasi.
 *  F4/Folio mengikuti pakai 210x330 mm. Nilai tak sah/kustom di luar 50-1000mm jatuh ke A4 (tidak pernah mengarang ukuran lain). */
export interface PaperOpts { paper?: string; orient?: string; widthMm?: number; heightMm?: number }
/** Dimensi kertas potret (mm) sebelum orientasi diterapkan (mendukung A0..A6, B4/B5, Letter/Legal/Executive, F4 210x330 & 215x330, Custom). */
export function paperDimsMm(o: PaperOpts = {}): [number, number] {
  const base: Record<string, [number, number]> = {
    A0: [841, 1189], A1: [594, 841], A2: [420, 594], A3: [297, 420], A4: [210, 297], A5: [148, 210], A6: [105, 148],
    B4: [250, 353], B5: [176, 250],
    LETTER: [215.9, 279.4], LEGAL: [215.9, 355.6], EXECUTIVE: [184.15, 266.7],
    F4: [210, 330], F4_210: [210, 330], F4_215: [215, 330],
  };
  let [w, h] = base[String(o.paper ?? "A4").toUpperCase()] ?? base.A4;
  if (String(o.paper ?? "").toLowerCase() === "custom") {
    const cw = Number(o.widthMm), ch = Number(o.heightMm);
    if (isFinite(cw) && isFinite(ch) && cw >= 50 && cw <= 1500 && ch >= 50 && ch <= 1500) { w = cw; h = ch; }
  }
  return [w, h];
}
export function buildPrintCss(o: PaperOpts = {}): string {
  let [w, h] = paperDimsMm(o);
  if (String(o.orient ?? "").toLowerCase() === "landscape" && h > w) [w, h] = [h, w];
  return `@page{size:${w}mm ${h}mm;margin:12mm 10mm}`;
}

/** I-PF-11 (J): bila isi lebih lebar dari area cetak potret, pilih lanskap otomatis
 *  dan beri pemberitahuan (bukan memotong kolom diam-diam). Pilihan pengguna lanskap dihormati. */
export function choosePrintOrientation(contentWidthPx: number, o: PaperOpts = {}): { orient: "portrait" | "landscape"; notice: string } {
  const requested = String(o.orient ?? "").toLowerCase() === "landscape" ? "landscape" : "portrait";
  const [pw, ph] = paperDimsMm(o);
  const printableMm = Math.max(50, (requested === "landscape" ? Math.max(pw, ph) : Math.min(pw, ph)) - 20);
  const printablePx = (printableMm * 96) / 25.4;
  if (requested === "portrait" && isFinite(contentWidthPx) && contentWidthPx > printablePx + 1) {
    return { orient: "landscape", notice: `Laporan lebih lebar dari area cetak potret (${Math.round(contentWidthPx)} px > ${Math.round(printablePx)} px) — dicetak lanskap otomatis agar kolom tidak terpotong.` };
  }
  return { orient: requested, notice: "" };
}

/** I-PF-06 (J): footer dokumen final netral; label data contoh hanya untuk proyek contoh. */
export const reportFooterText = (sample: boolean): string => `Titik Rancang Estimator NEXT${sample ? " · data contoh" : ""}`;

/** CSS jendela cetak (L42 T5): @page A4/A3, thead/tfoot berulang, baris tak terbelah,
 * wrap sel, warna latar dipertahankan. Kop berulang lewat baris thead (panels/laporan.tsx). */
export const PRINT_CSS = `@page{size:A4 portrait;margin:12mm 10mm}@page a3{size:A3 landscape;margin:12mm}body{font:11px 'Segoe UI',Arial,sans-serif;color:#111;margin:0}table{border-collapse:collapse;width:100%}thead{display:table-header-group}tfoot{display:table-footer-group}tr,.blk{break-inside:avoid}th,td{border:1px solid #999;padding:3px 6px;vertical-align:top}td{overflow-wrap:anywhere}th{background:#eee}.num{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}h1{font-size:15px;margin:0}h2{font-size:12px;margin:2px 0 10px;font-weight:400}.g0 td{font-weight:700;background:#f3f3f3}.g1 td{font-weight:600}.kop{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:10px}.koprow td{border:none;padding-left:0;padding-right:0}.meta{font-size:10px;color:#444}.paper{box-shadow:none!important;margin:0!important;width:auto!important;padding:0!important}tfoot td{font-weight:700}.sim{font-size:9px;color:#666;margin-top:10px}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}`;
