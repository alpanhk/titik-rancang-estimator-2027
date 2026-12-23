// P8 (A8) — Ekspor dokumen 08/09 ke XLSX dan PDF dari SATU model P7.
// Kontrak: P/agen/1/api.md §7.6 (API wajib) dan P/agen/P7/api.md §9 (aturan cetak).
//
// - XLSX: satu lembar per sheet RAB + satu lembar Rekap; 12 kolom KOLOM; pita bab/subbab;
//   formula tertelusur (ISI = LUAS/ISI × JML × KOEFISIEN; VOLUME item = SUM(ISI rincian))
//   yang SELALU membawa nilai cache dari model; aman injeksi; nama lembar unik;
//   header cetak berulang lewat defined name _xlnm.Print_Titles.
// - PDF: A4/F4(210×330)/A3 potret/lanskap, header kolom berulang tiap halaman,
//   grup pekerjaan utuh bila muat, halaman lanjutan bertanda, footer + nomor halaman,
//   teks dibungkus penuh (tidak pernah dipotong dengan elipsis).
// Murni: tanpa store/React/DOM, tanpa menulis proyek, tanpa menghitung ulang angka RAB.
import { crc32, colLetter } from "@/domain/reports/xlsxEmit";
import { textWidth, wrapTextLines } from "@/panels/printPdf";
import { paperDimsMm } from "@/panels/exportFiles";
import { defaultVolumeDocOptions, fmtVolumeNumber, flattenVolumeDoc, normalizeVolumeDocOptions, volumeDocCellsFor, VOLUME_DOC_COLUMNS } from "@/domain/volumeP7";
import type { VolumeDocBlock, VolumeDocColumn, VolumeDocModel, VolumeDocOptions, VolumeDocRow } from "@/domain/volumeP7";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// =====================================================================================
// 1. Opsi ekspor
// =====================================================================================

export const VOLUME_EXPORT_FORMATS = ["xlsx", "pdf"] as const;
export type VolumeExportFormat = (typeof VOLUME_EXPORT_FORMATS)[number];
export const VOLUME_EXPORT_PAPERS = ["A4", "F4", "A3"] as const;
export type VolumeExportPaper = (typeof VOLUME_EXPORT_PAPERS)[number];
export const VOLUME_EXPORT_ORIENTATIONS = ["portrait", "landscape"] as const;
export type VolumeExportOrientation = (typeof VOLUME_EXPORT_ORIENTATIONS)[number];

/** Kontrak P1 §7.6: format + opsi dokumen A7 + kertas/orientasi/nama berkas. */
export interface VolumeExportOptions {
  format: VolumeExportFormat;
  doc: VolumeDocOptions;
  paper?: VolumeExportPaper;
  orientation?: VolumeExportOrientation;
  filename?: string;
}

export function defaultVolumeExportOptions(format: VolumeExportFormat = "xlsx"): VolumeExportOptions {
  return {
    format: format === "pdf" ? "pdf" : "xlsx",
    doc: defaultVolumeDocOptions("konvensional"),
    paper: "A4",
    orientation: "portrait",
  };
}

/** Normalisasi opsi ekspor (nilai asing jatuh ke bawaan; tidak pernah melempar). */
export function normalizeVolumeExportOptions(raw?: Partial<VolumeExportOptions> | null): VolumeExportOptions {
  const format: VolumeExportFormat = raw?.format === "pdf" ? "pdf" : "xlsx";
  const paper = (VOLUME_EXPORT_PAPERS as readonly string[]).includes(String(raw?.paper))
    ? (raw?.paper as VolumeExportPaper)
    : "A4";
  const orientation: VolumeExportOrientation = raw?.orientation === "landscape" ? "landscape" : "portrait";
  const filename = typeof raw?.filename === "string" && raw.filename.trim() ? raw.filename.trim() : undefined;
  return {
    format,
    doc: normalizeVolumeDocOptions(raw?.doc),
    paper,
    orientation,
    ...(filename ? { filename } : {}),
  };
}

/** Nama berkas aman (tanpa pemisah path/karakter terlarang Windows), berekstensi sesuai format. */
export function volumeExportFilename(doc: VolumeDocModel, opts: Pick<VolumeExportOptions, "filename" | "format">): string {
  const raw = (opts.filename?.trim() || `${doc.header.project || "Proyek"} - 08 Back Up Data Volume`).replace(/\.(xlsx|pdf)$/i, "");
  const clean = raw
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim()
    .slice(0, 120);
  return `${clean || "Back Up Data Volume"}.${opts.format === "pdf" ? "pdf" : "xlsx"}`;
}

// =====================================================================================
// 2. Util nama lembar & teks sel
// =====================================================================================

const BANNED_SHEET_CHARS = /[:\\/?*[\]]/g;

/**
 * Nama lembar Excel yang sah: ≤31 karakter, tanpa : \ / ? * [ ], unik tanpa peduli huruf besar/kecil.
 * Nama kosong menjadi "Sheet"; nama tercadang Excel ("History") digeser.
 */
export function safeSheetName(name: string, used?: Set<string>): string {
  const baseRaw = String(name ?? "")
    .replace(BANNED_SHEET_CHARS, " ")
    .replace(/[\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "")
    .trim();
  let base = baseRaw || "Sheet";
  if (/^history$/i.test(base)) base = "History 1";
  const cut = (s: string, n: number): string => [...s].slice(0, n).join("").trimEnd();
  base = cut(base, 31) || "Sheet";
  const taken = (n: string): boolean => {
    if (!used) return false;
    for (const u of used) if (u.toLowerCase() === n.toLowerCase()) return true;
    return false;
  };
  let out = base;
  let i = 2;
  while (taken(out)) {
    const suffix = ` (${i++})`;
    out = `${cut(base, 31 - suffix.length)}${suffix}`;
  }
  used?.add(out);
  return out;
}

/**
 * Teks sel aman dari injeksi formula: sel yang dimulai = + - @ (juga tab/CR) diberi awalan `'`.
 * Angka dikirim sebagai sel numerik oleh pemanggil, bukan lewat fungsi ini.
 */
export function sanitizeCellText(text: string): string {
  const s = String(text ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

// =====================================================================================
// 3. Ringkasan ekspor (dipakai panel & uji tanpa React)
// =====================================================================================

export interface VolumeExportSummary {
  mode: string;
  sheets: number;
  chapters: number;
  groups: number;
  itemRows: number;
  detailRows: number;
  units: { unit: string; total: number; items: number }[];
  totalMixed: boolean;
  total?: number;
  totalUnit?: string;
  issues: number;
  errors: number;
  warnings: number;
}

export function volumeExportSummary(doc: VolumeDocModel): VolumeExportSummary {
  const rows = doc.groups.flatMap((g) => g.rows);
  return {
    mode: doc.mode,
    sheets: doc.sheets.length,
    chapters: doc.chapters.length,
    groups: doc.groups.length,
    itemRows: rows.filter((r) => r.kind === "item").length,
    detailRows: rows.filter((r) => r.kind === "detail").length,
    units: doc.units.map((u) => ({ ...u })),
    totalMixed: doc.totalMixed === true,
    ...(!doc.totalMixed && doc.totalUnit ? { total: doc.total, totalUnit: doc.totalUnit } : {}),
    issues: doc.issues.length,
    errors: doc.issues.filter((i) => i.sev === "error").length,
    warnings: doc.issues.filter((i) => i.sev === "warn").length,
  };
}

/** Medan lampiran kolom khusus di luar 12 kolom standar (tanpa mengarang nilai). */
export function volumeRowAppendix(r: VolumeDocRow): [string, string][] {
  const out: [string, string][] = [];
  if (r.dimUnit) out.push(["satuan dimensi", r.dimUnit]);
  if (isNum(r.l2)) out.push(["L2", fmtVolumeNumber(r.l2, 6)]);
  if (r.unit) out.push(["satuan hasil", r.unit]);
  if (r.ref) {
    const f = r.ref.factor !== undefined && r.ref.factor !== 1 ? ` ×${fmtVolumeNumber(r.ref.factor, 6)}` : "";
    out.push(["referensi", `${r.ref.kind}:${r.ref.id}${f}${r.ref.op ? ` (${r.ref.op})` : ""}${r.ref.sheetId ? ` @${r.ref.sheetId}` : ""}`]);
  }
  if (r.bim) out.push(["BIM", "ya"]);
  if (r.status) out.push(["status", r.status]);
  if (r.msg) out.push(["pesan", r.msg]);
  if (r.sourceIds.length) out.push(["ID sumber", r.sourceIds.join(", ")]);
  return out;
}

// =====================================================================================
// 4. XLSX (OOXML ZIP stored; formula aktif + nilai cache)
// =====================================================================================

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** ZIP stored sederhana (pola xlsxEmit; CRC dibagi lewat crc32 yang sama). */
function zipStored(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (b: Uint8Array): void => {
    chunks.push(b);
    offset += b.length;
  };
  for (const e of entries) {
    const nameB = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, nameB.length, true);
    push(new Uint8Array(local.buffer));
    push(nameB);
    push(e.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, e.data.length, true);
    cen.setUint32(24, e.data.length, true);
    cen.setUint16(28, nameB.length, true);
    cen.setUint32(42, offset - 30 - nameB.length - e.data.length, true);
    central.push(new Uint8Array(cen.buffer), nameB);
  }
  const centralStart = offset;
  let centralSize = 0;
  for (const b of central) {
    push(b);
    centralSize += b.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));
  const out = new Uint8Array(offset);
  let o = 0;
  for (const b of chunks) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

const xmlEsc = (s: unknown): string =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Angka f64 sebagai literal XML (presisi penuh; bukan pembulatan tampilan). */
const numLit = (v: number): string => String(v);

interface XCell {
  v: number | string;
  f?: string;
  s?: number;
}

function xlsxCellXml(ref: string, c: XCell): string {
  const sAttr = c.s ? ` s="${c.s}"` : "";
  if (typeof c.v === "number" && Number.isFinite(c.v)) {
    const f = c.f ? `<f>${xmlEsc(c.f)}</f>` : "";
    return `<c r="${ref}"${sAttr}>${f}<v>${numLit(c.v)}</v></c>`;
  }
  const text = sanitizeCellText(String(c.v ?? ""));
  if (!text) return "";
  return `<c r="${ref}" t="inlineStr"${sAttr}><is><t xml:space="preserve">${xmlEsc(text)}</t></is></c>`;
}

/** Penulis baris satu lembar; nomor baris dipakai formula antar sel. */
class SheetWriter {
  readonly rows: string[] = [];
  r = 0;
  add(cells: (XCell | null | undefined)[]): number {
    this.r += 1;
    const body = cells.map((c, i) => (c ? xlsxCellXml(`${colLetter(i)}${this.r}`, c) : "")).join("");
    this.rows.push(`<row r="${this.r}">${body}</row>`);
    return this.r;
  }
  text(v: string, s?: number): number {
    return this.add([{ v, ...(s ? { s } : {}) }]);
  }
  blank(): number {
    return this.add([]);
  }
}

function sheetXml(rows: string[], maxRow: number, o: { widths: number[]; freezeRow?: number; landscape?: boolean }): string {
  const maxCol = Math.max(1, o.widths.length);
  const cols = o.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  const pane = o.freezeRow
    ? `<pane ySplit="${o.freezeRow}" topLeftCell="A${o.freezeRow + 1}" activePane="bottomLeft" state="frozen"/>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colLetter(maxCol - 1)}${Math.max(maxRow, 1)}"/><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows.join("")}</sheetData><pageSetup paperSize="9" orientation="${o.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/></worksheet>`;
}

const XLSX_WIDTH_BY_COLUMN: Record<VolumeDocColumn, number> = {
  NO: 7, "URAIAN PEKERJAAN": 34, KET: 40, PJG: 8, LBR: 8, TINGGI: 8,
  "LUAS/ISI": 11, JML: 8, KOEFISIEN: 10, ISI: 11, VOLUME: 11, SAT: 7,
};

/** Satu lembar dokumen 08 untuk satu sheet RAB (kolom standar/kustom + lampiran kolom khusus). */
function buildMainSheet(doc: VolumeDocModel, sheet: { id: string; name: string }, used: Set<string>): { name: string; xml: string } {
  const name = safeSheetName(sheet.name, used);
  const w = new SheetWriter();
  const columns = doc.columns;
  const colIdx = (c: VolumeDocColumn): number => columns.indexOf(c);
  const allBlocks = flattenVolumeDoc(doc);
  const blocks: VolumeDocBlock[] = sheet.id ? allBlocks.filter((b) => b.sheetId === sheet.id) : allBlocks;
  const totals = doc.totalMixed
    ? doc.units.map((u) => `${u.unit} ${fmtVolumeNumber(u.total, 6)}`).join(" · ")
    : doc.totalUnit
      ? `${fmtVolumeNumber(doc.total, 6)} ${doc.totalUnit}`
      : "";
  w.text("BACK UP DATA VOLUME", 1);
  w.text(`Proyek: ${doc.header.project}${doc.header.lokasi ? ` · ${doc.header.lokasi}` : ""}`);
  w.text(doc.header.gedung.length ? `Gedung: ${doc.header.gedung.join(" · ")}` : "");
  w.text(`Sheet: ${sheet.name} · Mode: ${doc.mode} · ${columns.length === VOLUME_DOC_COLUMNS.length ? "12 kolom standar KOLOM" : `kolom kustom: ${columns.join(", ")}`}`);
  w.text(totals ? `Total${doc.totalMixed ? " per satuan" : ""}: ${totals}` : "");
  // Baris 6 = header kolom (dirujuk _xlnm.Print_Titles agar berulang saat dicetak).
  w.add(columns.map((c) => ({ v: c, s: 1 })));

  const dataRows: { row: VolumeDocRow }[] = [];
  for (const b of blocks) {
    if (b.kind === "chapter") {
      w.add([{ v: b.chapter.no, s: 1 }, { v: b.chapter.name, s: 1 }]);
      continue;
    }
    const row = b.row;
    const n = w.r + 1;
    const cells: (XCell | null)[] = volumeDocCellsFor(row, columns).map((v, i) => {
      if (v === undefined || v === "") return null;
      const s = row.kind === "item" ? 1 : i === colIdx("KET") ? 2 : undefined;
      return { v, ...(s ? { s } : {}) };
    });
    if (row.kind === "item") {
      const details = b.group.rows.filter((r) => r.kind === "detail").length;
      const cVol = colIdx("VOLUME");
      const cIsi = colIdx("ISI");
      if (!row.empty && isNum(row.volume) && details > 0 && cVol >= 0 && cIsi >= 0) {
        // Formula tertelusur: subtotal item = jumlah ISI rinciannya (cache tetap dari model).
        cells[cVol] = { v: row.volume, f: `SUM(${colLetter(cIsi)}${n + 1}:${colLetter(cIsi)}${n + details})`, s: 1 };
      }
    } else {
      const cLuas = colIdx("LUAS/ISI"), cJml = colIdx("JML"), cKoef = colIdx("KOEFISIEN"), cIsi = colIdx("ISI");
      if (isNum(row.luasIsi) && isNum(row.jml) && isNum(row.koef) && isNum(row.isi) && cLuas >= 0 && cJml >= 0 && cKoef >= 0 && cIsi >= 0) {
        // Identitas rincian: ISI = LUAS/ISI × JML × KOEFISIEN (cache dari model).
        cells[cIsi] = { v: row.isi, f: `${colLetter(cLuas)}${n}*${colLetter(cJml)}${n}*${colLetter(cKoef)}${n}` };
      }
    }
    w.add(cells);
    dataRows.push({ row });
  }

  const extras = dataRows.map((x) => ({ row: x.row, fields: volumeRowAppendix(x.row) })).filter((x) => x.fields.length > 0);
  if (extras.length) {
    w.blank();
    w.text("Lampiran kolom khusus (di luar 12 kolom)", 1);
    w.add([{ v: "ID baris", s: 1 }, { v: "Uraian", s: 1 }, { v: "Medan", s: 1 }, { v: "Nilai", s: 1 }]);
    for (const x of extras) {
      for (const [field, value] of x.fields) {
        w.add([{ v: x.row.sourceIds[0] ?? "" }, { v: x.row.uraian }, { v: field }, { v: value }]);
      }
    }
  }
  return { name, xml: sheetXml(w.rows, w.r, { widths: columns.map((c) => XLSX_WIDTH_BY_COLUMN[c]), freezeRow: 6, landscape: true }) };
}

/** Lembar ringkasan: total per satuan (tanpa menjumlah beda satuan), gambar, dan daftar masalah. */
function buildRekapSheet(doc: VolumeDocModel, used: Set<string>): { name: string; xml: string } {
  const name = safeSheetName("Rekap", used);
  const w = new SheetWriter();
  const rows = doc.groups.flatMap((g) => g.rows);
  w.text("REKAP DOKUMEN 08 · BACK UP DATA VOLUME", 1);
  w.text(`Proyek: ${doc.header.project}${doc.header.lokasi ? ` · ${doc.header.lokasi}` : ""}`);
  w.text(`Sheet: ${doc.sheets.map((s) => s.name).join(" · ") || "(tanpa sheet)"}`);
  w.text(`Mode: ${doc.mode} · ${doc.groups.length} pekerjaan · ${rows.filter((r) => r.kind === "item").length} baris item · ${rows.filter((r) => r.kind === "detail").length} rincian`);
  w.blank();
  w.text("Total per satuan (beda satuan tidak dijumlahkan)", 1);
  w.add([{ v: "Satuan", s: 1 }, { v: "Total", s: 1 }, { v: "Pekerjaan", s: 1 }]);
  for (const u of doc.units) w.add([{ v: u.unit || "(tanpa satuan)" }, { v: u.total }, { v: u.items }]);
  if (!doc.units.length) w.text("Belum ada volume.");
  if (doc.totalMixed) w.text("Satuan campuran: angka total lintas satuan tidak diterbitkan — pakai tabel per satuan di atas.");
  else if (doc.totalUnit) w.add([{ v: `Total (${doc.totalUnit})`, s: 1 }, { v: doc.total, s: 1 }, { v: doc.units[0]?.items ?? 0 }]);
  w.blank();
  w.text("Gambar & revisi", 1);
  if (doc.header.drawings.length) for (const d of doc.header.drawings) w.text(d);
  else w.text("(tidak ada metadata gambar)");
  w.blank();
  w.text(`Masalah data (${doc.issues.length})`, 1);
  if (doc.issues.length) {
    w.add([{ v: "Tingkat", s: 1 }, { v: "Kode", s: 1 }, { v: "Pesan", s: 1 }, { v: "Lokasi", s: 1 }]);
    for (const i of doc.issues) w.add([{ v: i.sev }, { v: i.code }, { v: i.msg }, { v: [i.sheetId, i.itemId, i.rowId].filter(Boolean).join(" / ") }]);
  } else {
    w.text("Tidak ada masalah data.");
  }
  return { name, xml: sheetXml(w.rows, w.r, { widths: [26, 16, 70, 30] }) };
}

interface PackSheet {
  name: string;
  xml: string;
  main: boolean;
  /** Jumlah kolom header cetak (baris 6) untuk _xlnm.Print_Titles. */
  cols?: number;
}

function packWorkbook(sheets: PackSheet[]): Uint8Array {
  const enc = new TextEncoder();
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const defined = sheets
    .map((s, i) => (s.main ? `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xmlEsc(s.name).replace(/'/g, "''")}'!$A$6:$${colLetter(Math.max(0, (s.cols ?? 12) - 1))}$6</definedName>` : ""))
    .join("");
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ""}</workbook>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return zipStored([
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rels) },
    { name: "xl/workbook.xml", data: enc.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(wbRels) },
    { name: "xl/styles.xml", data: enc.encode(styles) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(s.xml) })),
  ]);
}

/**
 * Buku kerja XLSX dokumen 08: satu lembar per sheet RAB + lembar Rekap.
 * Formula selalu membawa nilai cache dari model (tidak menghitung ulang angka RAB).
 */
export function buildVolumeXlsx(doc: VolumeDocModel): Uint8Array {
  const used = new Set<string>();
  const sheetList = doc.sheets.length ? doc.sheets : [{ id: "", name: "Volume" }];
  const main = sheetList.map((s) => buildMainSheet(doc, s, used));
  const rekap = buildRekapSheet(doc, used);
  return packWorkbook([
    ...main.map((m) => ({ name: m.name, xml: m.xml, main: true, cols: doc.columns.length })),
    { name: rekap.name, xml: rekap.xml, main: false },
  ]);
}

// =====================================================================================
// 5. PDF (tata letak 12 kolom; grup utuh; header kolom berulang)
// =====================================================================================

const PT_PER_MM = 72 / 25.4;
const MARGIN_X_MM = 10;
const MARGIN_Y_MM = 12;
const TABLE_FONT = 7;
const LINE_H = TABLE_FONT * 1.3;
/** Bobot lebar per kolom KOLOM (dokumen standar 12 kolom maupun format kustom). */
const COL_WEIGHT_BY_NAME: Record<VolumeDocColumn, number> = {
  NO: 0.75, "URAIAN PEKERJAAN": 3.0, KET: 3.2, PJG: 0.8, LBR: 0.8, TINGGI: 0.8,
  "LUAS/ISI": 1.0, JML: 0.7, KOEFISIEN: 0.85, ISI: 1.0, VOLUME: 1.1, SAT: 0.65,
};
/** Kolom angka rata kanan di PDF. */
const NUMERIC_COLUMNS = new Set<VolumeDocColumn>(["PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME"]);

interface PdfPage {
  w: number;
  h: number;
  ops: string[];
}

const CP1252: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
function winAnsiByte(code: number): number {
  if (code >= 0xa0 && code <= 0xff) return code;
  return CP1252[code] ?? 0x3f; // "?" untuk glyph di luar Helvetica standar (sama dengan printPdf)
}
/** Teks untuk font standar: minus matematis dinormalkan agar tidak hilang. */
function pdfSafeText(s: string): string {
  return String(s ?? "").replace(/\u2212/g, "-").replace(/\u00a0/g, " ");
}
function pdfString(s: string): string {
  let out = "(";
  for (const ch of pdfSafeText(s)) {
    const code = ch.codePointAt(0) ?? 0x3f;
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (code >= 32 && code <= 126) out += ch;
    else out += `\\${winAnsiByte(code).toString(8).padStart(3, "0")}`;
  }
  return `${out})`;
}
const pdfNum = (n: number): string => (Math.round(n * 100) / 100).toString();

type Band = { kind: "sheet" | "chapter"; text: string; depth: number };
interface RowSpec {
  cells: (string | number | undefined)[];
  bold: boolean;
}

/**
 * Tata letak PDF khusus dokumen volume:
 * - header identitas + header 12 kolom digambar ulang setiap halaman;
 * - satu grup pekerjaan dipertahankan utuh bila muat satu halaman;
 * - baris yang lebih tinggi dari halaman dipecah per baris teks, bukan dipotong.
 */
class VolumePdfLayout {
  readonly pages: PdfPage[] = [];
  page!: PdfPage;
  y = 0;
  tableTop = 0;
  readonly colW: number[];
  constructor(
    readonly w: number,
    readonly h: number,
    readonly title: string,
    readonly meta: string[],
    readonly footer: string,
    readonly columns: readonly VolumeDocColumn[] = VOLUME_DOC_COLUMNS,
  ) {
    const sum = columns.reduce((a, c) => a + COL_WEIGHT_BY_NAME[c], 0);
    this.colW = columns.map((c) => (COL_WEIGHT_BY_NAME[c] / sum) * this.contentW);
  }
  get mx(): number {
    return MARGIN_X_MM * PT_PER_MM;
  }
  get my(): number {
    return MARGIN_Y_MM * PT_PER_MM;
  }
  get contentW(): number {
    return this.w - 2 * this.mx;
  }
  get bottom(): number {
    return this.h - this.my;
  }
  get capacity(): number {
    return this.bottom - this.tableTop;
  }

  text(x: number, yTop: number, size: number, bold: boolean, s: string): void {
    if (!s) return;
    this.page.ops.push(`BT /${bold ? "F2" : "F1"} ${pdfNum(size)} Tf ${pdfNum(x)} ${pdfNum(this.h - yTop)} Td ${pdfString(s)} Tj ET`);
  }
  line(x1: number, y1Top: number, x2: number, y2Top: number, width = 0.4): void {
    this.page.ops.push(`${pdfNum(width)} w 0 G ${pdfNum(x1)} ${pdfNum(this.h - y1Top)} m ${pdfNum(x2)} ${pdfNum(this.h - y2Top)} l S`);
  }
  rect(x: number, yTop: number, rw: number, rh: number, gray: number): void {
    this.page.ops.push(`q ${pdfNum(gray)} g ${pdfNum(x)} ${pdfNum(this.h - yTop - rh)} ${pdfNum(rw)} ${pdfNum(rh)} re f Q`);
  }

  newPage(): void {
    this.page = { w: this.w, h: this.h, ops: [] };
    this.pages.push(this.page);
    this.y = this.my;
    const t = this.pages.length > 1 ? `${this.title} · lanjutan` : this.title;
    this.text(this.mx, this.y + 10, 11, true, t);
    this.y += 14;
    for (const m of this.meta) {
      if (!m) continue;
      for (const line of wrapTextLines(m, this.contentW, 7.5)) {
        this.text(this.mx, this.y + 7.5, 7.5, false, line);
        this.y += 9;
      }
    }
    this.y += 3;
    this.drawColumnHeader();
  }

  private drawColumnHeader(): void {
    const labels = this.columns.map(String);
    const wrapped = labels.map((l, i) => wrapTextLines(l, Math.max(6, this.colW[i] - 2), TABLE_FONT, true));
    const maxLines = Math.max(1, ...wrapped.map((x) => x.length));
    const rowH = maxLines * LINE_H + 2;
    this.rect(this.mx, this.y, this.contentW, rowH, 0.88);
    let x = this.mx;
    for (let i = 0; i < this.colW.length; i++) {
      (wrapped[i] ?? []).forEach((l, li) => this.text(x + 1, this.y + 1 + li * LINE_H + TABLE_FONT, TABLE_FONT, true, l));
      this.line(x, this.y, x, this.y + rowH);
      x += this.colW[i];
    }
    this.line(x, this.y, x, this.y + rowH);
    this.line(this.mx, this.y, this.mx + this.contentW, this.y);
    this.line(this.mx, this.y + rowH, this.mx + this.contentW, this.y + rowH);
    this.y += rowH;
    this.tableTop = this.y;
  }

  private bandLines(b: Band): { lines: string[]; lh: number; height: number } {
    const size = b.kind === "sheet" ? 8 : 7.5;
    const indent = b.kind === "sheet" ? 0 : Math.min(b.depth, 3) * 8;
    const lines = wrapTextLines(b.text, this.contentW - indent - 4, size, true);
    const lh = size * 1.3;
    return { lines, lh, height: lines.length * lh + 3 };
  }

  private drawBand(b: Band): void {
    const { lines, lh, height } = this.bandLines(b);
    if (this.bottom - this.y < height) this.newPage();
    const size = b.kind === "sheet" ? 8 : 7.5;
    const indent = b.kind === "sheet" ? 0 : Math.min(b.depth, 3) * 8;
    this.rect(this.mx, this.y, this.contentW, height, b.kind === "sheet" ? 0.82 : 0.92);
    lines.forEach((l, i) => this.text(this.mx + 2 + indent, this.y + 2 + i * lh + size, size, true, l));
    this.y += height;
  }

  private measureCells(cells: (string | number | undefined)[], bold: boolean): { lines: string[][]; h: number } {
    const texts = this.colW.map((_, i) => {
      const v = cells[i];
      if (v === undefined || v === null || v === "") return "";
      return typeof v === "number" ? fmtVolumeNumber(v, 6) : String(v);
    });
    const lines = texts.map((t, i) => wrapTextLines(t, Math.max(6, this.colW[i] - 2), TABLE_FONT, bold));
    const maxLines = Math.max(1, ...lines.map((l) => l.length));
    return { lines, h: maxLines * LINE_H + 2 };
  }

  private drawCells(lines: string[][], bold: boolean): void {
    const maxLines = Math.max(1, ...lines.map((l) => l.length));
    let start = 0;
    this.line(this.mx, this.y, this.mx + this.contentW, this.y);
    while (start < maxLines) {
      let fit = Math.floor((this.bottom - this.y - 2) / LINE_H);
      if (fit < 1) {
        this.newPage();
        fit = Math.floor((this.bottom - this.y - 2) / LINE_H);
        if (fit < 1) fit = 1; // jaring aman kertas sangat kecil: tetap progres
      }
      const take = Math.min(maxLines - start, fit);
      const segH = take * LINE_H + 2;
      let x = this.mx;
      for (let i = 0; i < this.colW.length; i++) {
        const cw = this.colW[i];
        this.line(x, this.y, x, this.y + segH);
        const ls = lines[i] ?? [];
        for (let li = start; li < Math.min(start + take, ls.length); li++) {
          const s = ls[li];
          const tw = textWidth(s, TABLE_FONT, bold);
          const right = NUMERIC_COLUMNS.has(this.columns[i]);
          const tx = right ? x + cw - 1 - tw : x + 1;
          this.text(tx, this.y + 1 + (li - start) * LINE_H + TABLE_FONT, TABLE_FONT, bold, s);
        }
        x += cw;
      }
      this.line(this.mx + this.contentW, this.y, this.mx + this.contentW, this.y + segH);
      this.line(this.mx, this.y + segH, this.mx + this.contentW, this.y + segH);
      this.y += segH;
      start += take;
      if (start < maxLines) this.newPage();
    }
  }

  /** Satu unit = pita (sheet/bab/subbab) + baris grup; utuh bila muat. */
  drawUnit(u: { bands: Band[]; rows: RowSpec[] }): void {
    const bandsH = u.bands.reduce((s, b) => s + this.bandLines(b).height, 0);
    const measured = u.rows.map((r) => this.measureCells(r.cells, r.bold));
    const rowsH = measured.reduce((s, m) => s + m.h, 0);
    const cap = this.capacity;
    const remaining = this.bottom - this.y;
    if (bandsH + rowsH <= cap) {
      if (remaining < bandsH + rowsH) this.newPage();
    } else if (remaining < bandsH + (measured[0]?.h ?? 0)) {
      this.newPage();
    }
    for (const b of u.bands) this.drawBand(b);
    for (let i = 0; i < u.rows.length; i++) {
      const m = measured[i];
      if (this.bottom - this.y < m.h && m.h <= this.capacity) this.newPage();
      this.drawCells(m.lines, u.rows[i].bold);
    }
  }

  para(text: string, size = 7.5, bold = false): void {
    const lh = size * 1.35;
    for (const line of wrapTextLines(text, this.contentW, size, bold)) {
      if (this.bottom - this.y < lh) this.newPage();
      this.text(this.mx, this.y + size, size, bold, line);
      this.y += lh;
    }
  }

  sectionTitle(text: string): void {
    if (this.bottom - this.y < 16) this.newPage();
    this.y += 6;
    this.text(this.mx, this.y + 9, 9, true, text);
    this.y += 13;
  }

  finish(): void {
    const n = this.pages.length;
    this.pages.forEach((p, i) => {
      const right = `Halaman ${i + 1} / ${n}`;
      p.ops.push(`BT /F1 7 Tf ${pdfNum(p.w - this.mx - textWidth(right, 7))} ${pdfNum(6 * PT_PER_MM)} Td ${pdfString(right)} Tj ET`);
      if (this.footer) p.ops.push(`BT /F1 7 Tf ${pdfNum(this.mx)} ${pdfNum(6 * PT_PER_MM)} Td ${pdfString(this.footer)} Tj ET`);
    });
  }
}

function assemblePdf(pages: PdfPage[]): Uint8Array {
  const objects: string[] = [];
  const n = pages.length;
  const pageId = (i: number): number => 3 + i * 2;
  const contentId = (i: number): number => 4 + i * 2;
  const font1 = 3 + n * 2;
  const font2 = font1 + 1;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${n} >>`;
  pages.forEach((p, i) => {
    const stream = p.ops.join("\n");
    objects[pageId(i)] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pdfNum(p.w)} ${pdfNum(p.h)}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> >> /Contents ${contentId(i)} 0 R >>`;
    objects[contentId(i)] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  objects[font1] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[font2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  let out = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (ch) => ch.charCodeAt(0) & 0xff);
}

/** Opsi PDF wajib: kertas A4/F4/A3 + orientasi; judul dan footer opsional. */
export interface VolumePdfOpts {
  paper: VolumeExportPaper;
  orientation: VolumeExportOrientation;
  title?: string;
  footer?: string;
}

interface PdfUnit {
  bands: Band[];
  rows: RowSpec[];
}

/** Susun unit cetak: pita sheet (multi) + pita bab/subbab + seluruh baris satu grup. */
function volumePdfUnits(doc: VolumeDocModel): PdfUnit[] {
  const blocks = flattenVolumeDoc(doc);
  const sheetName = new Map(doc.sheets.map((s) => [s.id, s.name]));
  const multiSheet = doc.sheets.length > 1;
  const units: PdfUnit[] = [];
  let prevSheet = "";
  let i = 0;
  while (i < blocks.length) {
    const bands: Band[] = [];
    const sheetBand = (sheetId: string): void => {
      if (sheetId === prevSheet) return;
      prevSheet = sheetId;
      if (multiSheet) bands.push({ kind: "sheet", text: `SHEET: ${sheetName.get(sheetId) ?? sheetId}`, depth: 0 });
    };
    while (i < blocks.length && blocks[i].kind === "chapter") {
      const b = blocks[i] as Extract<VolumeDocBlock, { kind: "chapter" }>;
      sheetBand(b.sheetId);
      bands.push({ kind: "chapter", text: `${b.chapter.no ? `${b.chapter.no}  ` : ""}${b.chapter.name}`, depth: b.depth });
      i++;
    }
    if (i >= blocks.length) {
      if (bands.length) units.push({ bands, rows: [] });
      break;
    }
    const first = blocks[i] as Extract<VolumeDocBlock, { kind: "row" }>;
    const group = first.group;
    const rows: RowSpec[] = [];
    while (i < blocks.length && blocks[i].kind === "row" && (blocks[i] as Extract<VolumeDocBlock, { kind: "row" }>).group === group) {
      const b = blocks[i] as Extract<VolumeDocBlock, { kind: "row" }>;
      sheetBand(b.sheetId);
      rows.push({ cells: volumeDocCellsFor(b.row, doc.columns), bold: b.row.kind === "item" });
      i++;
    }
    units.push({ bands, rows });
  }
  return units;
}

/**
 * PDF dokumen 08 (A4/F4 210×330/A3, potret/lanskap):
 * header kolom berulang, grup pekerjaan utuh bila muat, halaman lanjutan bertanda,
 * footer + nomor halaman, teks dibungkus penuh.
 */
export function buildVolumePdf(doc: VolumeDocModel, opts: VolumePdfOpts): Uint8Array {
  const paper: VolumeExportPaper = (VOLUME_EXPORT_PAPERS as readonly string[]).includes(String(opts.paper)) ? opts.paper : "A4";
  const [pw, ph] = paperDimsMm({ paper });
  const landscape = opts.orientation === "landscape";
  const w = (landscape ? Math.max(pw, ph) : Math.min(pw, ph)) * PT_PER_MM;
  const h = (landscape ? Math.min(pw, ph) : Math.max(pw, ph)) * PT_PER_MM;
  const title = opts.title?.trim() || "BACK UP DATA VOLUME";
  const meta: string[] = [`Proyek: ${doc.header.project}${doc.header.lokasi ? ` · ${doc.header.lokasi}` : ""}`];
  if (doc.header.gedung.length) meta.push(`Gedung: ${doc.header.gedung.join(" · ")}`);
  if (doc.header.sheets.length) meta.push(`Sheet: ${doc.header.sheets.join(" · ")}`);
  if (doc.header.drawings.length) meta.push(`Gambar: ${doc.header.drawings.join(" · ")}`);
  meta.push(`Mode: ${doc.mode} · ${doc.columns.length === VOLUME_DOC_COLUMNS.length ? "12 kolom standar KOLOM" : `kolom kustom: ${doc.columns.join(", ")}`} · ${doc.groups.length} pekerjaan`);
  if (doc.totalMixed) meta.push(`Total per satuan: ${doc.units.map((u) => `${u.unit || "(tanpa satuan)"} ${fmtVolumeNumber(u.total, 6)}`).join(" · ")}`);
  else if (doc.totalUnit) meta.push(`Total: ${fmtVolumeNumber(doc.total, 6)} ${doc.totalUnit}`);
  const footer = opts.footer?.trim() || "Back Up Data Volume (08) · Titik Rancang Estimator NEXT";

  const L = new VolumePdfLayout(w, h, title, meta, footer, doc.columns);
  L.newPage();
  for (const u of volumePdfUnits(doc)) L.drawUnit(u);

  if (doc.units.length) {
    L.sectionTitle("Rekap satuan (beda satuan tidak dijumlahkan)");
    for (const u of doc.units) L.para(`${u.unit || "(tanpa satuan)"}: ${fmtVolumeNumber(u.total, 6)} · ${u.items} pekerjaan`, 7.5);
    if (doc.totalMixed) L.para("Satuan campuran: angka total lintas satuan tidak diterbitkan.", 7);
  }

  const extras = doc.groups.flatMap((g) => g.rows).map((r) => ({ r, fields: volumeRowAppendix(r) })).filter((x) => x.fields.length > 0);
  if (extras.length) {
    L.sectionTitle("Lampiran kolom khusus");
    for (const x of extras) L.para(`${x.r.no ? `${x.r.no} · ` : ""}${x.r.uraian}: ${x.fields.map(([k, v]) => `${k}=${v}`).join(" · ")}`, 7);
  }

  if (doc.issues.length) {
    L.sectionTitle(`Masalah data (${doc.issues.length})`);
    for (const i of doc.issues) {
      const loc = [i.sheetId, i.itemId, i.rowId].filter(Boolean).join(" / ");
      L.para(`[${i.sev}] ${i.code}: ${i.msg}${loc ? ` (${loc})` : ""}`, 7);
    }
  }

  L.finish();
  return assemblePdf(L.pages);
}
