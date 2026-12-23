// SMART SINGLE-WORKBOOK EXCEL (.XLSX) EXPORT ENGINE — Titik Rancang Estimator 2027 (Requirements 8 & 9, TEST 12–14)
// Menghasilkan satu buku kerja .xlsx OOXML standar industri konstruksi Indonesia dengan rumus hidup berantai:
//   HSD -> AHSP -> HARGA SATUAN -> RAB -> REKAP GEDUNG -> REKAP PROYEK -> TERBILANG (rumus asli Excel tanpa makro!)
//   BACKUP VOLUME -> KUANTITAS RAB -> JUMLAH HARGA
//   RAB -> JADWAL PELAKSANAAN -> KURVA-S -> PROYEKSI ARUS KAS (CASH FLOW)
// Tiga mode ekspor:
//   1. "full-formula"    : Seluruh dokumen pendukung & terpilih tampil dengan rumus hidup.
//   2. "compact-formula" : Hanya sheet terpilih yang tampil; sheet hulu yang dibutuhkan rumus disertakan sebagai hidden sheet (nol #REF!).
//   3. "values-only"     : Hanya sheet terpilih berisi nilai statis final tanpa rumus maupun sheet pendukung rahasia.

import { terbilang } from "@/core/format";
import { ahspByCode, ahspCalc, effPriceOfResource, ohpPct, projectAhsp, projectResources } from "./compute";
import { evaluateExcelFormula } from "./excelFormulaEngine";
import { normalizeNumberToken } from "./formula";
import { kurvaDari } from "./siklus/hitung";
import { cashPolicy, isSmkkRow, projectCashFlow, projectSchedule, sheetModels, totalsFor, weekShare, type SheetModel } from "./projectModel";
import { crc32 } from "./reports/xlsxEmit";
import { defaultPageSetup, resolvePaperDimensionsMm } from "./printLayout";
import { safeSheetName } from "./multiO6xlsx";
import type { DocumentPageSetup, Project, Resource, VolRow } from "./types";
import { volSum } from "./volume";

export type SmartExportMode = "full-formula" | "compact-formula" | "values-only";

export type WorkbookSheetKind =
  | "COVER"
  | "INFO"
  | "REKAP_PROYEK"
  | "REKAP_GEDUNG"
  | "RAB_ALL"
  | "BACKUP_VOL"
  | "AHSP"
  | "HSD"
  | "KEB_BAHAN"
  | "KEB_UPAH"
  | "KEB_ALAT"
  | "ANALISA_KUSTOM"
  | "RAP"
  | "SMKK_K3"
  | "JADWAL"
  | "KURVA_S"
  | "CASH_FLOW";

export const WORKBOOK_SHEET_CATALOG: { id: WorkbookSheetKind; defaultName: string; desc: string; deps: WorkbookSheetKind[] }[] = [
  { id: "COVER", defaultName: "COVER", desc: "Sampul Dokumen Proyek & Nilai Kontrak", deps: ["REKAP_PROYEK", "INFO"] },
  { id: "INFO", defaultName: "INFO PROYEK", desc: "Identitas Proyek & Kebijakan Keuangan (OHP, PPN, Pembulatan)", deps: [] },
  { id: "REKAP_PROYEK", defaultName: "REKAP PROYEK", desc: "Rekapitulasi Konsolidasi Multi-RAB, Pajak & Terbilang Hidup", deps: ["INFO", "RAB_ALL"] },
  { id: "REKAP_GEDUNG", defaultName: "REKAP GEDUNG", desc: "Rekapitulasi Biaya per Bangunan / Zona", deps: ["RAB_ALL"] },
  { id: "RAB_ALL", defaultName: "RAB", desc: "Lembar Rencana Anggaran Biaya per Gedung/Disiplin", deps: ["INFO", "AHSP", "BACKUP_VOL"] },
  { id: "BACKUP_VOL", defaultName: "BACKUP VOLUME", desc: "Perhitungan Rincian Kuantitas / Backup Data Volume", deps: [] },
  { id: "AHSP", defaultName: "AHSP", desc: "Analisa Harga Satuan Pekerjaan Terhubung ke HSD", deps: ["INFO", "HSD"] },
  { id: "HSD", defaultName: "HSD", desc: "Daftar Harga Satuan Dasar Tenaga, Bahan & Alat (Input Hidup)", deps: [] },
  { id: "KEB_BAHAN", defaultName: "KEB BAHAN", desc: "Rekapitulasi Kebutuhan Material Konstruksi", deps: ["HSD", "AHSP", "RAB_ALL"] },
  { id: "KEB_UPAH", defaultName: "KEB TENAGA", desc: "Rekapitulasi Kebutuhan Tenaga Kerja (OH)", deps: ["HSD", "AHSP", "RAB_ALL"] },
  { id: "KEB_ALAT", defaultName: "KEB ALAT", desc: "Rekapitulasi Kebutuhan Peralatan", deps: ["HSD", "AHSP", "RAB_ALL"] },
  { id: "ANALISA_KUSTOM", defaultName: "ANALISA KUSTOM", desc: "Daftar AHSP Kustom Proyek & Harga Langsung Manual", deps: ["HSD"] },
  { id: "RAP", defaultName: "RAP", desc: "Rencana Anggaran Pelaksanaan (Biaya Langsung vs Kontrak)", deps: ["INFO", "RAB_ALL"] },
  { id: "SMKK_K3", defaultName: "BIAYA SMKK K3", desc: "Rincian Biaya Penerapan SMKK / K3 Konstruksi", deps: ["RAB_ALL"] },
  { id: "JADWAL", defaultName: "JADWAL KERJA", desc: "Jadwal Pelaksanaan Pekerjaan & Bobot Mingguan", deps: ["RAB_ALL"] },
  { id: "KURVA_S", defaultName: "KURVA S", desc: "Rencana Progres Mingguan & Kumulatif Kurva-S", deps: ["JADWAL"] },
  { id: "CASH_FLOW", defaultName: "CASH FLOW", desc: "Proyeksi Arus Kas Masuk, Keluar & Saldo Kumulatif", deps: ["INFO", "JADWAL", "RAP", "KURVA_S"] },
];

export interface SmartWorkbookConfig {
  mode: SmartExportMode;
  selectedKinds: WorkbookSheetKind[];
  /** Urutan tampilan jenis sheet (kosong = urutan standar katalog). */
  sheetOrder?: WorkbookSheetKind[];
  /** Penggantian nama tampilan sheet per jenis atau per ID sheet RAB ("RAB:<sheetId>"). */
  sheetRenames?: Record<string, string>;
  /** Filter ID gedung Multi-RAB opsional (kosong = semua gedung). */
  buildingIds?: string[];
  /** Filter ID sheet RAB spesifik opsional (kosong = semua sheet dalam cakupan). */
  rabSheetIds?: string[];
  /** Pengaturan halaman cetak & penjilidan yang ditanamkan ke setiap worksheet. */
  pageSetup?: DocumentPageSetup;
}

export interface SmartWorkbookResult {
  bytes: Uint8Array;
  visibleSheets: string[];
  hiddenSheets: string[];
  formulaCount: number;
  /** Sel yang terpaksa berupa nilai statis pada mode berformula; ditampilkan ke pengguna, tidak disembunyikan. */
  staticNotes: string[];
  summaryTotals: {
    subtotalBeforeTax: number;
    nonPpnTotal: number;
    dpp: number;
    ppn: number;
    totalWithTax: number;
    roundedContract: number;
    terbilang: string;
  };
}

// ---------- Utilitas XML & Sel OOXML ----------
const escXml = (s: unknown): string =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const colLet = (idx: number): string => {
  let n = idx + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

/** Kutip nama sheet untuk rumus Excel: 'Nama Sheet'!A1 (menggandakan kutip tunggal bila ada). */
export const qSheet = (sheetName: string): string => `'${sheetName.replace(/'/g, "''")}'`;

interface FormulaCell {
  kind: "f";
  f: string;
  v: number | string;
  strResult?: boolean;
}
type RawCellVal = string | number | null | FormulaCell;

interface StyledCell {
  val: RawCellVal;
  style?: number;
}

// Indeks cellXfs pada xl/styles.xml:
export const ST_BAR = 14;       // Sel bobot mingguan: nol disembunyikan, rata tengah
const ST_STD = 0;
const ST_HEAD = 1;       // Header tabel gelap-lembut
const ST_MONEY = 2;      // #,##0.00
const ST_QTY = 3;        // #,##0.000
const ST_PCT = 4;        // 0.00%
const ST_TITLE = 5;      // Judul besar tebal
const ST_SUB = 6;        // Subjudul abu
const ST_GROUP = 7;      // Baris Bab tebal berlatar abu muda
const ST_LINK = 8;       // Hyperlink biru bergaris bawah
const ST_TOTAL = 9;      // Baris Total tebal berlatar hijau toska lembut (#E4F2F0)
const ST_INPUT_NUM = 10; // Sel Input Editable angka berlatar kuning gading lembut (#FFF8E1)
const ST_INPUT_DEC = 11; // Sel Input Editable desimal (#FFF8E1)
const ST_COEF = 13;     // #,##0.0000## — koefisien AHSP tidak boleh tampak nol
const ST_WRAP = 12;      // Teks bungkus (wrapText)

/** Grafik garis transparan yang ditumpangkan di atas sel (kurva S di atas bar time schedule). */
export interface GrafikGaris {
  dari: [kolom: number, baris: number]; ke: [kolom: number, baris: number]; kategori: string;
  seri: { nama: string; ref: string; warna: string; tebal: number; titik: boolean; nilai: (number | null)[] }[];
}

export class SheetBuilder {
  /** Rentang sel yang diarsir bila nilainya lebih dari nol (bar jadwal). */
  arsir?: string;
  grafik?: GrafikGaris;
  rowsXml: string[] = [];
  links: { ref: string; location: string; display: string }[] = [];
  rowCount = 0;
  formulaCount = 0;

  constructor(public mode: SmartExportMode) {}

  addRow(cells: (RawCellVal | StyledCell)[], opts?: { outlineLevel?: number; hidden?: boolean }): number {
    this.rowCount += 1;
    const r = this.rowCount;
    const xmlCells = cells
      .map((entry, ci) => {
        const sc: StyledCell =
          entry !== null && typeof entry === "object" && "val" in entry
            ? entry
            : { val: entry as RawCellVal, style: ST_STD };
        const ref = `${colLet(ci)}${r}`;
        const stAttr = sc.style ? ` s="${sc.style}"` : "";
        const v = sc.val;
        if (v === null || v === "") return `<c r="${ref}"${stAttr}/>`;
        if (typeof v === "object" && v.kind === "f") {
          if (this.mode === "values-only") {
            if (typeof v.v === "number") return `<c r="${ref}"${stAttr}><v>${Number.isFinite(v.v) ? v.v : 0}</v></c>`;
            return `<c r="${ref}" t="inlineStr"${stAttr}><is><t>${escXml(v.v)}</t></is></c>`;
          }
          this.formulaCount += 1;
          if (v.strResult || typeof v.v === "string") {
            return `<c r="${ref}" t="str"${stAttr}><f>${escXml(v.f)}</f><v>${escXml(v.v)}</v></c>`;
          }
          const nv = Number.isFinite(v.v) ? v.v : 0;
          return `<c r="${ref}"${stAttr}><f>${escXml(v.f)}</f><v>${nv}</v></c>`;
        }
        if (typeof v === "number") {
          return `<c r="${ref}"${stAttr}><v>${Number.isFinite(v) ? v : 0}</v></c>`;
        }
        const strV = String(v);
        const preserve = /^\s|\s$/.test(strV) ? ' xml:space="preserve"' : "";
        return `<c r="${ref}" t="inlineStr"${stAttr}><is><t${preserve}>${escXml(strV)}</t></is></c>`;
      })
      .join("");
    const outAttr = opts?.outlineLevel ? ` outlineLevel="${opts.outlineLevel}"` : "";
    const hidAttr = opts?.hidden ? ` hidden="1"` : "";
    this.rowsXml.push(`<row r="${r}"${outAttr}${hidAttr}>${xmlCells}</row>`);
    return r;
  }

  addLink(ref: string, location: string, display: string): void {
    if (this.mode === "values-only") return;
    this.links.push({ ref, location, display });
  }

  toXml(widths: number[], setup: DocumentPageSetup, freezeRow = 0, landscapeOverride?: boolean): string {
    const colsXml = widths
      .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
      .join("");
    const paneXml = freezeRow
      ? `<pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/>`
      : "";
    const linksXml = this.links.length
      ? `<hyperlinks>${this.links
          .map((l) => `<hyperlink ref="${l.ref}" location="${escXml(l.location)}" display="${escXml(l.display)}"/>`)
          .join("")}</hyperlinks>`
      : "";
    const dims = resolvePaperDimensionsMm(setup);
    const isLand = landscapeOverride ?? setup.orient === "landscape";
    const mmToIn = (mm: number) => (Math.round((mm / 25.4) * 100) / 100).toString();
    const leftMm = setup.marginLeftMm + (setup.bindingSide === "left" ? setup.gutterMm : 0);
    const topMm = setup.marginTopMm + (setup.bindingSide === "top" ? setup.gutterMm : 0);
    const rightMm = setup.marginRightMm + (setup.bindingSide === "right" ? setup.gutterMm : 0);
    const fitAttr = setup.scaleMode === "fit-width" ? `fitToWidth="1" fitToHeight="0"` : `scale="${setup.customScalePct || 100}"`;
    const sheetPrFit = setup.scaleMode === "fit-width" ? `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` : `<sheetPr><outlinePr summaryBelow="0"/></sheetPr>`;
    const footerTxt = setup.showPageNumbers ? `&amp;L${escXml(setup.footerText ?? "Titik Rancang Estimator 2027")}&amp;RHalaman &amp;P dari &amp;N` : `&amp;L${escXml(setup.footerText ?? "")}`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheetPrFit}<dimension ref="A1:${colLet(Math.max(0, widths.length - 1))}${Math.max(1, this.rowCount)}"/><sheetViews><sheetView workbookViewId="0">${paneXml}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15.5"/><cols>${colsXml}</cols><sheetData>${this.rowsXml.join("")}</sheetData>${this.arsir ? `<conditionalFormatting sqref="${this.arsir}"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>0</formula></cfRule></conditionalFormatting>` : ""}${linksXml}<pageMargins left="${mmToIn(leftMm)}" right="${mmToIn(rightMm)}" top="${mmToIn(topMm)}" bottom="${mmToIn(setup.marginBottomMm)}" header="${mmToIn(setup.headerMm)}" footer="${mmToIn(setup.footerMm)}"/><pageSetup paperSize="${dims.spec.excelPaperCode}" orientation="${isLand ? "landscape" : "portrait"}" ${fitAttr}/><headerFooter differentFirst="1"><oddFooter>${footerTxt}</oddFooter><firstFooter>${footerTxt}</firstFooter></headerFooter>${this.grafik ? `<drawing r:id="rId1"/>` : ""}</worksheet>`;
  }
}

export const C = (val: RawCellVal, style = ST_STD): StyledCell => ({ val, style });
export const CF = (f: string, v: number, style = ST_MONEY): StyledCell => ({ val: { kind: "f", f, v }, style });
const CFS = (f: string, v: string, style = ST_STD): StyledCell => ({ val: { kind: "f", f, v, strResult: true }, style });

/** Kumpulkan dependensi rekursif untuk mode compact-formula supaya nol referensi rusak. */
export function resolveRequiredSheets(selected: readonly WorkbookSheetKind[], mode: SmartExportMode): {
  visible: Set<WorkbookSheetKind>;
  hidden: Set<WorkbookSheetKind>;
} {
  const vis = new Set<WorkbookSheetKind>(selected.length ? selected : WORKBOOK_SHEET_CATALOG.map((x) => x.id));
  if (mode === "values-only") return { visible: vis, hidden: new Set() };
  const depMap = new Map(WORKBOOK_SHEET_CATALOG.map((x) => [x.id, x.deps]));
  const allNeeded = new Set<WorkbookSheetKind>(vis);
  const queue = [...vis];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const d of depMap.get(cur) ?? []) {
      if (!allNeeded.has(d)) {
        allNeeded.add(d);
        queue.push(d);
      }
    }
  }
  if (mode === "full-formula") {
    return { visible: allNeeded, hidden: new Set() };
  }
  // compact-formula: yang tidak dipilih pengguna tetapi dibutuhkan rumus menjadi hidden!
  const hid = new Set<WorkbookSheetKind>();
  for (const k of allNeeded) {
    if (!vis.has(k)) hid.add(k);
  }
  return { visible: vis, hidden: hid };
}

/** Bangun rumus Excel asli (tanpa VBA/makro!) untuk mengubah angka 3-digit (0..999) menjadi teks Terbilang Bahasa Indonesia! */
function buildExcel3DigitWordsFormula(triadCellRef: string): string {
  // triadCellRef berisi angka bulat 0..999, mis. VALUE(MID($B$40,1,3))
  const R = `INT((${triadCellRef})/100)`;
  const P = `INT(MOD(${triadCellRef},100)/10)`;
  const S = `MOD(${triadCellRef},10)`;
  const ratusan = `IF(${R}=0,"",IF(${R}=1,"Seratus ",CHOOSE(${R},"Satu ","Dua ","Tiga ","Empat ","Lima ","Enam ","Tujuh ","Delapan ","Sembilan ")&"Ratus "))`;
  const puluhanSatuan = `IF(${P}=1,CHOOSE(${S}+1,"Sepuluh ","Sebelas ","Dua Belas ","Tiga Belas ","Empat Belas ","Lima Belas ","Enam Belas ","Tujuh Belas ","Delapan Belas ","Sembilan Belas "),IF(${P}>1,CHOOSE(${P}-1,"Dua Puluh ","Tiga Puluh ","Empat Puluh ","Lima Puluh ","Enam Puluh ","Tujuh Puluh ","Delapan Puluh ","Sembilan Puluh "),"")&IF(${S}>0,CHOOSE(${S},"Satu ","Dua ","Tiga ","Empat ","Lima ","Enam ","Tujuh ","Delapan ","Sembilan "),""))`;
  return `(${ratusan}&${puluhanSatuan})`;
}

interface RabSheetTarget {
  sheetId: string;
  buildingId: string;
  buildingName: string;
  rabTitle: string;
  excelSheetName: string;
  project: Project;
  model: SheetModel;
}

/** Bentuk geometri rincian volume → [rumus LUAS/ISI, faktor KOEF]. Harus identik dengan VOL_KINDS. */
export function volRowGeometry(v: VolRow, r: number): { p: number | null; l: number | FormulaCell | null; t: number | null; f: string; koef: number } {
  const u = v.unit === "mm" ? 1000 : v.unit === "cm" ? 100 : 1;
  const m = (x?: number) => (x === undefined ? null : x / u);
  const p = m(v.p), l = m(v.l), t = m(v.t), E = `E${r}`, L = `F${r}`, T = `G${r}`;
  switch (v.kind) {
    case "n": return { p: null, l: null, t: null, f: "1", koef: 1 };
    case "p": return { p, l: null, t: null, f: E, koef: 1 };
    case "pl": return { p, l, t: null, f: `${E}*${L}`, koef: 1 };
    case "trap": return { p, l: { kind: "f", f: `(${l ?? 0}+${m(v.l2) ?? 0})/2`, v: ((l ?? 0) + (m(v.l2) ?? 0)) / 2 }, t, f: `${E}*${L}*${T}`, koef: 1 };
    case "keliling": return { p, l, t, f: `2*(${L}+${T})*${E}`, koef: 1 };
    case "sisi2": return { p, l: null, t, f: `2*${T}*${E}`, koef: 1 };
    case "balok3": return { p, l, t, f: `(${L}+2*${T})*${E}`, koef: 1 };
    case "faktor": return { p, l, t, f: `${E}*${L}*${T}`, koef: v.k ?? 0 };
    default: return { p, l, t, f: `${E}*${L}*${T}`, koef: 1 };
  }
}

/** Rumus volume pengguna → rumus Excel; null bila memakai parameter/alamat sel aplikasi yang tidak ada di Excel. */
export function toExcelExpr(expr: string): string | null {
  if (!evaluateExcelFormula(expr).ok) return null;
  const semi = expr.includes(";");
  const body = expr.trim().replace(/^=/, "").replace(semi || !/[A-Za-z]/.test(expr) ? /\d[\d.,]*/g : /\d[\d.]*/g, (n) => { const v = normalizeNumberToken(n); return v === null ? n : String(v); });
  return body.replace(/;/g, ",").replace(/×/g, "*").replace(/:/g, "/");
}

/** Bangun satu buku kerja Excel (.xlsx) cerdas berformula hidup dari proyek aktif. */
export function buildSmartSingleWorkbookXlsx(p: Project, config: Partial<SmartWorkbookConfig> = {}): SmartWorkbookResult {
  const mode: SmartExportMode = config.mode ?? "full-formula";
  const setup: DocumentPageSetup = config.pageSetup ?? p.printSettings?.defaultSetup ?? defaultPageSetup();
  const renames = config.sheetRenames ?? {};
  const selectedKinds = config.selectedKinds?.length ? config.selectedKinds : WORKBOOK_SHEET_CATALOG.map((x) => x.id);
  const { visible: visKinds, hidden: hidKinds } = resolveRequiredSheets(selectedKinds, mode);
  const activeKinds = new Set<WorkbookSheetKind>([...visKinds, ...hidKinds]);

  // 1. Tentukan daftar sheet RAB sesuai cakupan gedung & sheet pilihan pengguna
  const usedSheetNames = new Set<string>();
  const allocName = (key: string, fallback: string) => safeSheetName(renames[key] || fallback, usedSheetNames);

  const sheetNames: Partial<Record<WorkbookSheetKind, string>> = {};
  for (const cat of WORKBOOK_SHEET_CATALOG) {
    if (cat.id === "RAB_ALL") continue;
    if (activeKinds.has(cat.id)) {
      sheetNames[cat.id] = allocName(cat.id, cat.defaultName);
    }
  }

  const rabTargets: RabSheetTarget[] = sheetModels(p)
    .filter((m) => !p.multiRab || ((!config.buildingIds?.length || config.buildingIds.includes(m.buildingId)) && (!config.rabSheetIds?.length || config.rabSheetIds.includes(m.sheetId))))
    .map((m) => ({
      sheetId: m.sheetId, buildingId: m.buildingId, buildingName: m.buildingName, project: m.project, model: m,
      rabTitle: p.multiRab ? `${m.buildingName} — ${m.name}` : m.name,
      excelSheetName: activeKinds.has("RAB_ALL") ? allocName(`RAB:${m.sheetId}`, p.multiRab ? `RAB ${m.buildingName.slice(0, 12).trim()} - ${m.name}` : "RAB UTAMA") : "",
    }));
  if (!rabTargets.length) throw new Error("Tidak ada lembar RAB pada gedung/RAB yang dipilih. Ubah saringan ekspor.");
  const staticNotes: string[] = [];
  const cash = cashPolicy(p);

  const builtSheets: { kindKey: WorkbookSheetKind; name: string; xml: string; hidden: boolean; grafik?: GrafikGaris }[] = [];
  let totalFormulaCount = 0;

  const registerSheet = (kindKey: WorkbookSheetKind, name: string, sb: SheetBuilder, widths: number[], freeze = 0, land?: boolean) => {
    totalFormulaCount += sb.formulaCount;
    builtSheets.push({
      kindKey,
      name,
      xml: sb.toXml(widths, setup, freeze, land),
      hidden: hidKinds.has(kindKey),
      grafik: sb.grafik,
    });
  };

  // ==================== A. SHEET INFO PROYEK ====================
  const infoName = sheetNames.INFO ?? "INFO PROYEK";
  let infoOverheadRef = "5";
  let infoProfitRef = "10";
  let infoPpnRef = "11";
  let infoRoundRef = "1000";
  let infoUmRef = String(cash.downPct);
  let infoRetRef = String(cash.retentionPct);

  if (activeKinds.has("INFO")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("INFORMASI PROYEK & KEBIJAKAN KEUANGAN", ST_TITLE)]);
    sb.addRow([C("Sel berlatar kuning gading dapat diubah langsung di Microsoft Excel untuk simulasi finansial otomatis.", ST_SUB)]);
    sb.addRow([]);
    sb.addRow([C("Parameter", ST_HEAD), C("Nilai / Kebijakan", ST_HEAD), C("Satuan / Keterangan", ST_HEAD)]);
    sb.addRow([C("Nama Proyek"), C(p.info.name, ST_WRAP), C("Identitas kontrak")]);
    sb.addRow([C("Lokasi Proyek"), C(p.info.lokasi || "Kota Metro, Provinsi Lampung"), C("Wilayah pelaksanaan")]);
    sb.addRow([C("Tahun Anggaran"), C(p.info.tahun || 2027), C("Tahun")]);
    sb.addRow([C("Pemilik / Pengguna Jasa"), C(p.info.pemilik || "Dinas Pendidikan & Kebudayaan"), C("Pemberi tugas")]);
    sb.addRow([C("Sumber Harga (HSD)"), C(p.info.sumberHarga || "HSD Kota Metro, Provinsi Lampung"), C("Basis perhitungan")]);
    const rOh = sb.addRow([C("Biaya Umum (Overhead)"), C(p.info.overhead ?? 5, ST_INPUT_DEC), C("% terhadap Biaya Langsung AHSP")]);
    const rPr = sb.addRow([C("Keuntungan / Jasa (Profit)"), C(p.info.profit ?? 10, ST_INPUT_DEC), C("% terhadap Biaya Langsung AHSP")]);
    const rPpn = sb.addRow([C("Tarif Pajak PPN"), C(p.info.ppn ?? 11, ST_INPUT_DEC), C("% terhadap DPP")]);
    const rRnd = sb.addRow([C("Kelipatan Pembulatan Akhir"), C(p.info.rounding ?? 1000, ST_INPUT_NUM), C("Rupiah (pembulatan kontrak)")]);
    sb.addRow([C("Durasi Pelaksanaan"), C(p.info.durasi || 32, ST_INPUT_NUM), C("Minggu kalender")]);

    const rUm = sb.addRow([C("Uang Muka"), C(cash.downPct, ST_INPUT_DEC), C("% nilai pekerjaan sebelum PPN (asumsi arus kas)")]);
    const rRet = sb.addRow([C("Retensi"), C(cash.retentionPct, ST_INPUT_DEC), C("% ditahan dari tiap termin sampai FHO (asumsi arus kas)")]);
    infoUmRef = `${qSheet(infoName)}!$B$${rUm}`;
    infoRetRef = `${qSheet(infoName)}!$B$${rRet}`;
    infoOverheadRef = `${qSheet(infoName)}!$B$${rOh}`;
    infoProfitRef = `${qSheet(infoName)}!$B$${rPr}`;
    infoPpnRef = `${qSheet(infoName)}!$B$${rPpn}`;
    infoRoundRef = `${qSheet(infoName)}!$B$${rRnd}`;
    registerSheet("INFO", infoName, sb, [32, 44, 38], 4, false);
  }

  // ==================== B. SHEET HSD (SUMBER DAYA MASTER) ====================
  const hsdName = sheetNames.HSD ?? "HSD";
  const hsdRowByResId = new Map<string, number>();
  const allResources = projectResources(p).filter((r) => r.id !== "T01");

  if (activeKinds.has("HSD")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("DAFTAR HARGA SATUAN DASAR (HSD) — TENAGA, BAHAN & PERALATAN", ST_TITLE)]);
    sb.addRow([C(`Wilayah: ${p.hsdMeta?.kabupatenKota ?? (p.info.lokasi || "Kota Metro")} · Ubah kolom Harga Satuan (kuning) untuk menghitung ulang AHSP, RAB & Rekap otomatis.`, ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([
      C("No", ST_HEAD),
      C("ID Permanen", ST_HEAD),
      C("Kategori", ST_HEAD),
      C("Uraian Sumber Daya & Spesifikasi", ST_HEAD),
      C("Satuan", ST_HEAD),
      C("Harga Satuan (Rp)", ST_HEAD),
      C("Status / Sumber Harga", ST_HEAD),
    ]);
    let seq = 0;
    for (const kind of ["upah", "bahan", "alat"] as Resource["kind"][]) {
      const label = kind === "upah" ? "A. TENAGA KERJA (UPAH)" : kind === "bahan" ? "B. BAHAN / MATERIAL" : "C. PERALATAN KONSTRUKSI";
      sb.addRow([C(""), C(""), C(label, ST_GROUP), C("", ST_GROUP), C("", ST_GROUP), C("", ST_GROUP), C("", ST_GROUP)]);
      for (const r of allResources.filter((x) => x.kind === kind)) {
        seq++;
        const eff = effPriceOfResource(p, r);
        const statusLabel = p.lockedResources?.[r.id]
          ? "Manual Terkunci"
          : r.priceStatus === "terverifikasi-aktual"
            ? "Terverifikasi Aktual"
            : "Simulasi Demonstrasi";
        const rowNum = sb.addRow([
          C(seq),
          C(r.id),
          C(r.kind.toUpperCase()),
          C(r.spec && r.spec !== r.name ? `${r.name} — ${r.spec}` : r.name, ST_WRAP),
          C(r.unit),
          C(eff, ST_INPUT_NUM),
          C(statusLabel),
        ]);
        hsdRowByResId.set(r.id, rowNum);
      }
    }
    registerSheet("HSD", hsdName, sb, [6, 14, 12, 48, 10, 18, 24], head, false);
  }

  // ==================== C. SHEET AHSP (LIVE FORMULA KE HSD & INFO) ====================
  const ahspSheetName = sheetNames.AHSP ?? "AHSP";
  const ahspTotalRowByCode = new Map<string, number>();
  const ahspDirectRowByCode = new Map<string, number>();
  const ahspTotalValByCode = new Map<string, number>();
  let ahspLastRow = 5;
  const volumeOfAhsp = (code: string) => rabTargets.reduce((a, rt) => a + rt.model.rows.reduce((b, m) => b + (m.row.type === "item" && m.row.ahsp === code ? m.qty : 0), 0), 0);
  const usedAhspCodes = new Set<string>();
  for (const rt of rabTargets) {
    for (const it of rt.project.items) {
      if (it.type === "item" && it.ahsp && ahspByCode(rt.project, it.ahsp)) {
        usedAhspCodes.add(it.ahsp);
      }
    }
  }
  const ahspToExport = projectAhsp(p).filter((a) => a.code !== "TST.01" && (usedAhspCodes.size === 0 || usedAhspCodes.has(a.code)));

  if (activeKinds.has("AHSP")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("ANALISA HARGA SATUAN PEKERJAAN (AHSP)", ST_TITLE)]);
    sb.addRow([C("Setiap komponen terhubung hidup ke sheet HSD; Overhead & Profit terhubung ke sheet INFO PROYEK.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([
      C("Kode", ST_HEAD),
      C("Uraian Komponen / Analisa", ST_HEAD),
      C("Satuan", ST_HEAD),
      C("Koefisien", ST_HEAD),
      C("Harga Satuan (Rp)", ST_HEAD),
      C("Jumlah Harga (Rp)", ST_HEAD),
      C("Total Volume / Kebutuhan", ST_HEAD),
    ]);

    const pctOhp = ohpPct(p);
    for (const a of ahspToExport) {
      const calc = ahspCalc(a.code, pctOhp, p.priceOv, p);
      if (!calc) continue;
      sb.addRow([C(a.code, ST_GROUP), C(`${a.name} (per ${a.unit})`, ST_GROUP), C(a.unit, ST_GROUP), C("", ST_GROUP), C("", ST_GROUP), C("", ST_GROUP), activeKinds.has("RAB_ALL")
        ? CF(rabTargets.map((rt) => `SUMIF(${qSheet(rt.excelSheetName)}!$C:$C,"${a.code}",${qSheet(rt.excelSheetName)}!$E:$E)`).join("+"), volumeOfAhsp(a.code), ST_QTY)
        : C(volumeOfAhsp(a.code), ST_QTY)]);
      const groupRow = sb.rowCount;

      const compRows: number[] = [];
      for (const ln of calc.lines) {
        const hsdR = hsdRowByResId.get(ln.r.id);
        const rNum = sb.rowCount + 1;
        const priceCell = hsdR
          ? CF(`${qSheet(hsdName)}!F${hsdR}`, ln.effPrice, ST_MONEY)
          : C(ln.effPrice, ST_MONEY);
        const amtCell = CF(`D${rNum}*E${rNum}`, ln.amount, ST_MONEY);
        sb.addRow([C(ln.r.id), C(ln.r.name), C(ln.r.unit), C(ln.coef, ST_COEF), priceCell, amtCell, CF(`D${rNum}*$G$${groupRow}`, ln.coef * volumeOfAhsp(a.code), ST_QTY)], { outlineLevel: 1 });
        compRows.push(rNum);
      }

      const sumFormula = compRows.length ? `SUM(F${compRows[0]}:F${compRows[compRows.length - 1]})` : "0";
      const directRow = sb.addRow([C(""), C("Jumlah Biaya Langsung (Upah + Bahan + Alat)"), C(""), C(""), C(""), CF(sumFormula, calc.direct, ST_MONEY)]);
      const ohpExpr = activeKinds.has("INFO")
        ? `F${directRow}*(${infoOverheadRef}+${infoProfitRef})/100`
        : `F${directRow}*${pctOhp / 100}`;
      const ohpRow = sb.addRow([C(""), C(`Biaya Umum (Overhead) & Keuntungan`), C(""), C(""), C(""), CF(ohpExpr, calc.ohp, ST_MONEY)]);
      const hspRow = sb.addRow([
        C(a.code, ST_TOTAL),
        C(`Harga Satuan Pekerjaan (HSP) — ${a.name}`, ST_TOTAL),
        C(a.unit, ST_TOTAL),
        C("", ST_TOTAL),
        C("", ST_TOTAL),
        CF(`F${directRow}+F${ohpRow}`, calc.total, ST_TOTAL),
      ]);
      sb.addRow([]);
      ahspDirectRowByCode.set(a.code, directRow);
      ahspTotalRowByCode.set(a.code, hspRow);
      ahspTotalValByCode.set(a.code, calc.total);
    }
    ahspLastRow = sb.rowCount;
    registerSheet("AHSP", ahspSheetName, sb, [14, 48, 10, 13, 18, 20, 20], head, false);
  }

  // ==================== D. SHEET BACKUP DATA VOLUME ====================
  const volSheetName = sheetNames.BACKUP_VOL ?? "BACKUP VOLUME";
  // Kunci: `${sheetId}:${itemId}` -> nomor baris total volume pada sheet BACKUP VOLUME
  const volTotalRowByItem = new Map<string, number>();

  if (activeKinds.has("BACKUP_VOL")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("BACKUP DATA PERHITUNGAN VOLUME PEKERJAAN", ST_TITLE)]);
    sb.addRow([C("Ubah dimensi PJG / LBR / TINGGI / JML / KOEFISIEN (kuning) untuk memperbarui kuantitas RAB & Total Biaya otomatis.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([
      C("No", ST_HEAD),
      C("Gedung / Lembar RAB", ST_HEAD),
      C("Uraian Pekerjaan", ST_HEAD),
      C("Keterangan Rincian", ST_HEAD),
      C("PJG", ST_HEAD),
      C("LBR", ST_HEAD),
      C("TINGGI", ST_HEAD),
      C("LUAS/ISI", ST_HEAD),
      C("JML", ST_HEAD),
      C("KOEF", ST_HEAD),
      C("VOLUME", ST_HEAD),
      C("SAT", ST_HEAD),
    ]);

    for (const rt of rabTargets) {
      sb.addRow([C("", ST_GROUP), C(rt.rabTitle, ST_GROUP), ...Array.from({ length: 10 }, () => C("", ST_GROUP))]);
      for (const m of rt.model.rows) {
        const r = m.row;
        if (r.type !== "item") continue;
        const it = r.item, vRows = it.vol ?? [], key = `${rt.sheetId}:${it.id}`;
        // Rincian hanya boleh menjadi rumus bila jumlahnya memang sumber volume efektif (bukan tabel kustom/referensi).
        if (vRows.length && Math.abs(volSum(vRows) - m.qty) <= Math.max(1e-6, Math.abs(m.qty) * 1e-9)) {
          const first = sb.rowCount + 1;
          for (const vr of vRows) {
            const rn = sb.rowCount + 1, g = volRowGeometry(vr, rn);
            const dim = (x: number | FormulaCell | null) => C(x, x === null ? ST_STD : ST_INPUT_DEC);
            const isi = volSum([vr]), div = vr.n * g.koef;
            sb.addRow([C(r.path), C(rt.rabTitle), C(it.name), C(vr.ket), dim(g.p), dim(g.l), dim(g.t), CF(g.f, div ? isi / div : 0, ST_QTY), C(vr.n, ST_INPUT_DEC), C(g.koef, ST_INPUT_DEC), CF(`H${rn}*I${rn}*J${rn}`, isi, ST_QTY), C(it.unit ?? "")], { outlineLevel: 1 });
          }
          volTotalRowByItem.set(key, sb.addRow([C(r.path, ST_TOTAL), C(rt.rabTitle, ST_TOTAL), C(`Total Volume — ${it.name}`, ST_TOTAL), C(`${vRows.length} rincian`, ST_TOTAL), ...Array.from({ length: 6 }, () => C("", ST_TOTAL)), CF(`SUM(K${first}:K${sb.rowCount})`, m.qty, ST_TOTAL), C(it.unit ?? "", ST_TOTAL)]));
          continue;
        }
        const expr = !vRows.length && it.qtyExpr ? toExcelExpr(it.qtyExpr) : null;
        const isStatic = !expr && Boolean(it.qtyExpr || vRows.length || it.volTables?.length);
        if (isStatic && mode !== "values-only") staticNotes.push(`${rt.rabTitle} · ${r.path} ${it.name}: volume memakai parameter/tabel aplikasi, diekspor sebagai nilai ${m.qty}`);
        volTotalRowByItem.set(key, sb.addRow([C(r.path), C(rt.rabTitle), C(it.name), C(expr ? `Rumus: ${it.qtyExpr}` : isStatic ? `Nilai hasil aplikasi${it.qtyExpr ? `: ${it.qtyExpr}` : ""}` : "Input langsung"), ...Array.from({ length: 6 }, () => C(null)), expr ? CF(expr, m.qty, ST_INPUT_DEC) : C(m.qty, ST_INPUT_DEC), C(it.unit ?? "")]));
      }
    }
    registerSheet("BACKUP_VOL", volSheetName, sb, [9, 24, 38, 22, 10, 10, 10, 12, 9, 9, 14, 8], head, true);
  }

  // ==================== E. SHEET RAB PER GEDUNG / DISIPLIN ====================
  interface BuiltRabMeta {
    target: RabSheetTarget;
    subtotalRow: number;
    nonPpnRow: number;
    subtotalVal: number;
    nonPpnVal: number;
    directSubtotalVal: number;
    smkkRows: { name: string; unit: string; volRef: string; volVal: number; priceRef: string; priceVal: number; totalRef: string; totalVal: number }[];
  }
  const builtRabs: BuiltRabMeta[] = [];
  const rabRowRef = new Map<string, string>();
  const rekapProyekName = sheetNames.REKAP_PROYEK ?? "REKAP PROYEK";

  if (activeKinds.has("RAB_ALL")) {
    for (const rt of rabTargets) {
      const sb = new SheetBuilder(mode);
      const model = rt.model;
      const sheetOhp = 1 + ohpPct(rt.project) / 100;
      sb.addRow([C(`RENCANA ANGGARAN BIAYA (RAB) — ${rt.rabTitle.toUpperCase()}`, ST_TITLE)]);
      if (activeKinds.has("REKAP_PROYEK")) {
        const backR = sb.addRow([C("← Kembali ke Rekapitulasi Proyek", ST_LINK)]);
        sb.addLink(`A${backR}`, `${qSheet(rekapProyekName)}!A1`, rekapProyekName);
      } else {
        sb.addRow([C(`Lokasi: ${rt.project.info.lokasi || p.info.lokasi || "Kota Metro, Lampung"}`, ST_SUB)]);
      }
      sb.addRow([]);
      const head = sb.addRow([
        C("No", ST_HEAD),
        C("Uraian Pekerjaan", ST_HEAD),
        C("Kode AHSP", ST_HEAD),
        C("Satuan", ST_HEAD),
        C("Volume", ST_HEAD),
        C("Harga Satuan (Rp)", ST_HEAD),
        C("Jumlah Harga (Rp)", ST_HEAD),
        C("Pajak", ST_HEAD),
      ]);

      const firstDataRow = head + 1;
      const excelRowOfId = new Map<string, number>();
      model.rows.forEach((m, idx) => { excelRowOfId.set(m.row.id, firstDataRow + idx); rabRowRef.set(`${rt.sheetId}::${m.row.id}`, `${qSheet(rt.excelSheetName)}!G${firstDataRow + idx}`); });

      const kidsMap = new Map<string, string[]>();
      const topGroups: string[] = [];
      for (const { row: r } of model.rows) {
        if (r.parent) {
          kidsMap.set(r.parent, [...(kidsMap.get(r.parent) ?? []), r.id]);
        } else {
          topGroups.push(r.id);
        }
      }

      const smkkMeta: BuiltRabMeta["smkkRows"] = [];

      for (const m of model.rows) {
        const r = m.row;
        const er = excelRowOfId.get(r.id)!;
        if (r.type === "group") {
          const kids = (kidsMap.get(r.id) ?? []).map((kid) => excelRowOfId.get(kid)).filter((x): x is number => x !== undefined);
          const gFormula = kids.length ? `SUM(${kids.map((kr) => `G${kr}`).join(",")})` : "0";
          sb.addRow(
            [
              C(r.no, ST_GROUP),
              C(`${"  ".repeat(r.level)}${r.name}`, ST_GROUP),
              C("", ST_GROUP),
              C("", ST_GROUP),
              C("", ST_GROUP),
              C("", ST_GROUP),
              CF(gFormula, m.total, ST_GROUP),
              C("", ST_GROUP),
            ],
            { outlineLevel: Math.min(2, r.level) },
          );
        } else {
          const it = r.item;
          const isNonPpn = (it.source ?? "").includes("[NONPPN]");

          const volRowNum = volTotalRowByItem.get(`${rt.sheetId}:${it.id}`);
          const volCell = volRowNum
            ? CF(`${qSheet(volSheetName)}!K${volRowNum}`, m.qty, ST_QTY)
            : C(m.qty, ST_INPUT_DEC);

          const ahspRowNum = it.ahsp ? ahspTotalRowByCode.get(it.ahsp) : undefined;
          const listed = it.ahsp ? (ahspTotalValByCode.get(it.ahsp) ?? 0) : 0;
          const ratio = listed > 0 ? m.price / listed : 1;
          const base = m.price / sheetOhp;
          const ohpCell = activeKinds.has("INFO") ? `(1+(${infoOverheadRef}+${infoProfitRef})/100)` : String(sheetOhp);
          // Harga langsung = harga dasar + OHP proyek, sama dengan mesin kanonis aplikasi.
          const priceCell = ahspRowNum
            ? CF(`${qSheet(ahspSheetName)}!F${ahspRowNum}${Math.abs(ratio - 1) > 1e-9 ? `*${ratio}` : ""}`, m.price, ST_MONEY)
            : CF(`${Math.round(base * 1e6) / 1e6}*${ohpCell}`, m.price, ST_INPUT_NUM);

          sb.addRow(
            [
              C(r.path),
              C(`${"  ".repeat(r.level)}${r.name}`, ST_WRAP),
              C(r.ahsp || "MANUAL"),
              C(r.unit),
              volCell,
              priceCell,
              CF(`E${er}*F${er}`, m.total, ST_MONEY),
              C(isNonPpn ? "NONPPN" : "PPN"),
            ],
            { outlineLevel: Math.min(3, r.level) },
          );

          if (isSmkkRow(r)) {
            smkkMeta.push({
              name: `${rt.buildingName} — ${r.name}`,
              unit: r.unit,
              volRef: `${qSheet(rt.excelSheetName)}!E${er}`,
              volVal: m.qty,
              priceRef: `${qSheet(rt.excelSheetName)}!F${er}`,
              priceVal: m.price,
              totalRef: `${qSheet(rt.excelSheetName)}!G${er}`,
              totalVal: m.total,
            });
          }
        }
      }

      sb.addRow([]);
      const topRefs = topGroups.map((gid) => excelRowOfId.get(gid)).filter((x): x is number => x !== undefined);
      const subExpr = topRefs.length ? `SUM(${topRefs.map((kr) => `G${kr}`).join(",")})` : `SUM(G${firstDataRow}:G${Math.max(firstDataRow, sb.rowCount - 1)})`;
      const subtotalRow = sb.addRow([
        C("", ST_TOTAL),
        C("JUMLAH HARGA PEKERJAAN (SEBELUM PAJAK)", ST_TOTAL),
        C("", ST_TOTAL),
        C("", ST_TOTAL),
        C("", ST_TOTAL),
        C("", ST_TOTAL),
        CF(subExpr, model.total, ST_TOTAL),
        C("", ST_TOTAL),
      ]);
      const lastItemRow = Math.max(firstDataRow, subtotalRow - 2);
      const nonPpnRow = sb.addRow([
        C(""),
        C("Komponen Non-PPN (Bila Ada)"),
        C(""),
        C(""),
        C(""),
        C(""),
        CF(`SUMIF(H${firstDataRow}:H${lastItemRow},"NONPPN",G${firstDataRow}:G${lastItemRow})`, model.nonPpn, ST_MONEY),
        C(""),
      ]);

      builtRabs.push({
        target: rt,
        subtotalRow,
        nonPpnRow,
        subtotalVal: model.total,
        nonPpnVal: model.nonPpn,
        directSubtotalVal: model.direct,
        smkkRows: smkkMeta,
      });

      registerSheet("RAB_ALL", rt.excelSheetName, sb, [10, 48, 13, 9, 13, 18, 20, 10], head, false);
    }
  }

  // Hitung ringkasan konsolidasi
  const { subtotal: subtotalBeforeTax, nonPpn: nonPpnTotal, dpp, ppnRate, ppn, total: totalWithTax, rounded: roundedContract } = totalsFor(p, rabTargets.map((r) => r.model));
  const titleCase = (x: string) => x.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const terbilangStr = titleCase(terbilang(roundedContract));

  // ==================== F. SHEET REKAP GEDUNG ====================
  if (activeKinds.has("REKAP_GEDUNG")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("REKAPITULASI ANGGARAN BIAYA PER GEDUNG / ZONA", ST_TITLE)]);
    sb.addRow([C(p.info.name, ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("No", ST_HEAD), C("Gedung / Zona Bangunan", ST_HEAD), C("Jumlah Lembar Disiplin", ST_HEAD), C("Subtotal Sebelum PPN (Rp)", ST_HEAD), C("Bobot (%)", ST_HEAD)]);

    const byBuilding = new Map<string, BuiltRabMeta[]>();
    for (const br of builtRabs) {
      byBuilding.set(br.target.buildingName, [...(byBuilding.get(br.target.buildingName) ?? []), br]);
    }
    const bRows: number[] = [];
    const totalRowExpected = head + byBuilding.size + 1;
    let idx = 0;
    for (const [bName, list] of byBuilding.entries()) {
      idx++;
      const bSumVal = list.reduce((s, x) => s + x.subtotalVal, 0);
      const bExpr = list.map((x) => `${qSheet(x.target.excelSheetName)}!G${x.subtotalRow}`).join("+") || "0";
      const rn = sb.addRow([
        C(idx),
        C(bName),
        C(list.length),
        CF(bExpr, bSumVal, ST_MONEY),
        CF(`IF($D$${totalRowExpected}>0,D${head + idx}/$D$${totalRowExpected},0)`, subtotalBeforeTax > 0 ? bSumVal / subtotalBeforeTax : 0, ST_PCT),
      ]);
      bRows.push(rn);
    }
    sb.addRow([
      C("", ST_TOTAL),
      C("TOTAL KONSOLIDASI SELURUH GEDUNG", ST_TOTAL),
      C(builtRabs.length, ST_TOTAL),
      CF(bRows.length ? `SUM(D${bRows[0]}:D${bRows[bRows.length - 1]})` : "0", subtotalBeforeTax, ST_TOTAL),
      CF(bRows.length ? `SUM(E${bRows[0]}:E${bRows[bRows.length - 1]})` : "0", 1, ST_PCT),
    ]);
    registerSheet("REKAP_GEDUNG", sheetNames.REKAP_GEDUNG!, sb, [8, 44, 22, 24, 14], head, false);
  }

  // ==================== G. SHEET REKAPITULASI PROYEK & LIVE TERBILANG ====================
  let rekapRoundedCellRef = `${roundedContract}`;
  let rekapTerbilangRef = "";
  if (activeKinds.has("REKAP_PROYEK")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("REKAPITULASI KONSOLIDASI RENCANA ANGGARAN BIAYA (MULTI-RAB)", ST_TITLE)]);
    sb.addRow([C(`${p.info.name} · Lokasi: ${p.info.lokasi || "Kota Metro, Provinsi Lampung"}`, ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([
      C("No", ST_HEAD),
      C("Gedung / Zona", ST_HEAD),
      C("Disiplin / Lembar RAB", ST_HEAD),
      C("Subtotal Sebelum PPN (Rp)", ST_HEAD),
      C("Non-PPN (Rp)", ST_HEAD),
      C("Bobot (%)", ST_HEAD),
    ]);

    const itemRows: number[] = [];
    const subRowExpected = head + builtRabs.length + 2;
    builtRabs.forEach((br, idx) => {
      const rn = sb.addRow([
        C(idx + 1),
        C(br.target.buildingName),
        C(br.target.rabTitle, ST_LINK),
        CF(`${qSheet(br.target.excelSheetName)}!G${br.subtotalRow}`, br.subtotalVal, ST_MONEY),
        CF(`${qSheet(br.target.excelSheetName)}!G${br.nonPpnRow}`, br.nonPpnVal, ST_MONEY),
        CF(`IF($D$${subRowExpected}>0,D${head + idx + 1}/$D$${subRowExpected},0)`, subtotalBeforeTax > 0 ? br.subtotalVal / subtotalBeforeTax : 0, ST_PCT),
      ]);
      sb.addLink(`C${rn}`, `${qSheet(br.target.excelSheetName)}!A1`, br.target.rabTitle);
      itemRows.push(rn);
    });

    sb.addRow([]);
    const rSub = sb.addRow([
      C(""),
      C(""),
      C("A. JUMLAH BIAYA KONSTRUKSI (SEBELUM PPN)", ST_TOTAL),
      CF(itemRows.length ? `SUM(D${itemRows[0]}:D${itemRows[itemRows.length - 1]})` : "0", subtotalBeforeTax, ST_TOTAL),
      CF(itemRows.length ? `SUM(E${itemRows[0]}:E${itemRows[itemRows.length - 1]})` : "0", nonPpnTotal, ST_TOTAL),
      CF(itemRows.length ? `SUM(F${itemRows[0]}:F${itemRows[itemRows.length - 1]})` : "0", 1, ST_PCT),
    ]);
    const rDpp = sb.addRow([C(""), C(""), C("B. Dasar Pengenaan Pajak (DPP = A − Non-PPN)"), CF(`D${rSub}-E${rSub}`, dpp, ST_MONEY), C(""), C("")]);
    const ppnFormula = activeKinds.has("INFO") ? `D${rDpp}*${infoPpnRef}/100` : `D${rDpp}*${ppnRate / 100}`;
    const rPpn = sb.addRow([C(""), C(""), C(`C. Pajak Pertambahan Nilai (PPN ${ppnRate}%)`), CF(ppnFormula, ppn, ST_MONEY), C(""), C("")]);
    const rTot = sb.addRow([C(""), C(""), C("D. TOTAL BIAYA TERMASUK PAJAK (A + C)"), CF(`D${rSub}+D${rPpn}`, totalWithTax, ST_MONEY), C(""), C("")]);
    const rndFormula = activeKinds.has("INFO")
      ? p.info.roundDown !== false
        ? `ROUNDDOWN(D${rTot}/${infoRoundRef},0)*${infoRoundRef}`
        : `ROUND(D${rTot}/${infoRoundRef},0)*${infoRoundRef}`
      : `${roundedContract}`;
    const rRound = sb.addRow([
      C("", ST_TOTAL),
      C("", ST_TOTAL),
      C("E. DIBULATKAN (NILAI AKHIR KONTRAK)", ST_TOTAL),
      CF(rndFormula, roundedContract, ST_TOTAL),
      C("", ST_TOTAL),
      C("", ST_TOTAL),
    ]);
    sb.addRow([C(""), C(""), C("Selisih Pembulatan"), CF(`D${rRound}-D${rTot}`, roundedContract - totalWithTax, ST_MONEY), C(""), C("")]);
    sb.addRow([]);

    // Baris bantu tersembunyi untuk rumus TERBILANG hidup murni Excel (0..999.999.999.999.999) tanpa VBA!
    const paddedStr = String(Math.max(0, Math.round(roundedContract))).padStart(15, "0");
    const triad = (i: number, unit: string) => { const v = Number(paddedStr.slice(i, i + 3)); if (!v) return ""; return v === 1 && unit === "Ribu" ? "Seribu " : `${titleCase(terbilang(v)).replace(/ Rupiah$/, "")} ${unit ? `${unit} ` : ""}`; };
    // Baris bantu tersembunyi: kelompok tiga digit sebagai angka, lalu kata. Tanpa VBA.
    const scales: [string, number, number][] = [["Triliun", 1e12, 0], ["Miliar", 1e9, 3], ["Juta", 1e6, 6], ["Ribu", 1e3, 9], ["", 1, 12]];
    const [t1, t2, t3, t4, t5] = scales.map(([unit, div, at]) => {
      const rn = sb.rowCount + 1;
      const words = `${buildExcel3DigitWordsFormula(`A${rn}`)}&"${unit ? `${unit} ` : ""}"`;
      return sb.addRow([CF(`MOD(INT(ROUND(D${rRound},0)/${div}),1000)`, Number(paddedStr.slice(at, at + 3))), CFS(`IF(A${rn}=0,"",${unit === "Ribu" ? `IF(A${rn}=1,"Seribu ",${words})` : words})`, triad(at, unit))], { hidden: true });
    });

    sb.addRow([
      C("TERBILANG:", ST_GROUP),
      CFS(`IF(ROUND(D${rRound},0)=0,"Nol Rupiah",TRIM(B${t1}&B${t2}&B${t3}&B${t4}&B${t5})&" Rupiah")`, terbilangStr, ST_GROUP),
      C("", ST_GROUP),
      C("", ST_GROUP),
      C("", ST_GROUP),
      C("", ST_GROUP),
    ]);

    rekapTerbilangRef = `${qSheet(rekapProyekName)}!B${sb.rowCount}`;
    rekapRoundedCellRef = `${qSheet(rekapProyekName)}!D${rRound}`;
    registerSheet("REKAP_PROYEK", rekapProyekName, sb, [8, 28, 42, 22, 18, 12], head, false);
  }

  // ==================== H. COVER / SAMPUL DOKUMEN ====================
  if (activeKinds.has("COVER")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([]);
    sb.addRow([C("DOKUMEN RENCANA ANGGARAN BIAYA (RAB)", ST_TITLE)]);
    sb.addRow([C("PEKERJAAN KONSTRUKSI TERINTEGRASI", ST_SUB)]);
    sb.addRow([]);
    sb.addRow([C("NAMA PROYEK"), C(p.info.name, ST_TITLE)]);
    sb.addRow([C("LOKASI"), C(p.info.lokasi || "Kota Metro, Provinsi Lampung")]);
    sb.addRow([C("TAHUN ANGGARAN"), C(p.info.tahun || 2027)]);
    sb.addRow([C("PEMILIK PROYEK"), C(p.info.pemilik || "Pemerintah / Pengguna Jasa")]);
    sb.addRow([C("JUMLAH LEMBAR RAB"), C(rabTargets.length)]);
    sb.addRow([
      C("NILAI ESTIMASI AKHIR (TERMASUK PPN)", ST_TOTAL),
      activeKinds.has("REKAP_PROYEK") ? CF(rekapRoundedCellRef, roundedContract, ST_TOTAL) : C(roundedContract, ST_TOTAL),
    ]);
    sb.addRow([C("TERBILANG"), rekapTerbilangRef ? CFS(rekapTerbilangRef, terbilangStr, ST_WRAP) : C(terbilangStr, ST_WRAP)]);
    registerSheet("COVER", sheetNames.COVER!, sb, [36, 58], 0, false);
  }

  // ==================== I. KEBUTUHAN BAHAN, TENAGA & ALAT ====================
  const allNeedsMap = new Map<string, { r: Resource; qty: number }>();
  for (const a of ahspToExport) {
    const vol = volumeOfAhsp(a.code);
    for (const ln of ahspCalc(a.code, 0, p.priceOv, p)?.lines ?? []) {
      const cur = allNeedsMap.get(ln.r.id) ?? { r: ln.r, qty: 0 };
      cur.qty += ln.coef * vol;
      allNeedsMap.set(ln.r.id, cur);
    }
  }

  const buildNeedSheet = (kindKey: WorkbookSheetKind, resKind: Resource["kind"], title: string) => {
    if (!activeKinds.has(kindKey)) return;
    const sb = new SheetBuilder(mode);
    sb.addRow([C(title, ST_TITLE)]);
    sb.addRow([C("Harga satuan terhubung hidup ke sheet HSD.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("No", ST_HEAD), C("ID Sumber Daya", ST_HEAD), C("Uraian", ST_HEAD), C("Satuan", ST_HEAD), C("Total Kuantitas", ST_HEAD), C("Harga Satuan (Rp)", ST_HEAD), C("Total Biaya (Rp)", ST_HEAD)]);
    const items = [...allNeedsMap.values()].filter((x) => x.r.kind === resKind && x.qty > 0);
    const dataRows: number[] = [];
    items.forEach((it, idx) => {
      const rn = sb.rowCount + 1;
      const hsdR = hsdRowByResId.get(it.r.id);
      const eff = effPriceOfResource(p, it.r);
      sb.addRow([
        C(idx + 1),
        C(it.r.id),
        C(it.r.name),
        C(it.r.unit),
        activeKinds.has("AHSP") ? CF(`SUMIF(${qSheet(ahspSheetName)}!$A$5:$A$${ahspLastRow},B${rn},${qSheet(ahspSheetName)}!$G$5:$G$${ahspLastRow})`, it.qty, ST_QTY) : C(it.qty, ST_QTY),
        hsdR ? CF(`${qSheet(hsdName)}!F${hsdR}`, eff, ST_MONEY) : C(eff, ST_MONEY),
        CF(`E${rn}*F${rn}`, it.qty * eff, ST_MONEY),
      ]);
      dataRows.push(rn);
    });
    const sumCost = items.reduce((s, x) => s + x.qty * effPriceOfResource(p, x.r), 0);
    sb.addRow([
      C("", ST_TOTAL),
      C("", ST_TOTAL),
      C(`TOTAL ${title}`, ST_TOTAL),
      C("", ST_TOTAL),
      C("", ST_TOTAL),
      C("", ST_TOTAL),
      CF(dataRows.length ? `SUM(G${dataRows[0]}:G${dataRows[dataRows.length - 1]})` : "0", sumCost, ST_TOTAL),
    ]);
    registerSheet(kindKey, sheetNames[kindKey]!, sb, [7, 15, 44, 10, 16, 18, 22], head, false);
  };

  buildNeedSheet("KEB_BAHAN", "bahan", "DAFTAR KEBUTUHAN MATERIAL / BAHAN KONSTRUKSI");
  buildNeedSheet("KEB_UPAH", "upah", "DAFTAR KEBUTUHAN TENAGA KERJA");
  buildNeedSheet("KEB_ALAT", "alat", "DAFTAR KEBUTUHAN PERALATAN");

  // ==================== J. ANALISA KUSTOM & HARGA LANGSUNG ====================
  if (activeKinds.has("ANALISA_KUSTOM")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("DAFTAR ANALISA KUSTOM PROYEK & PEKERJAAN HARGA LANGSUNG MANUAL", ST_TITLE)]);
    sb.addRow([]);
    const head = sb.addRow([C("No", ST_HEAD), C("Gedung / RAB", ST_HEAD), C("Uraian Pekerjaan", ST_HEAD), C("Jenis Harga", ST_HEAD), C("Satuan", ST_HEAD), C("Harga Satuan (Rp)", ST_HEAD), C("Status Proteksi", ST_HEAD)]);
    let seq = 0;
    for (const rt of rabTargets) {
      for (const m of rt.model.rows) {
        const r = m.row;
        if (r.type !== "item") continue;
        const isCustomAhsp = Boolean(r.ahsp && rt.project.customAhsp?.some((ca) => ca.code === r.ahsp));
        const isManualDirect = !r.ahsp && (r.item.price !== undefined || r.item.priceExpr !== undefined);
        if (!isCustomAhsp && !isManualDirect) continue;
        seq++;
        sb.addRow([
          C(seq),
          C(rt.rabTitle),
          C(r.name),
          C(isCustomAhsp ? `AHSP Kustom (${r.ahsp})` : "Harga Langsung Non-AHSP"),
          C(r.unit),
          C(m.price, ST_MONEY),
          C(r.item.lockedPrice ? "Terkunci Manual" : "Aktif"),
        ]);
      }
    }
    if (seq === 0) sb.addRow([C(1), C("—"), C("Tidak ada item kustom/manual"), C("—"), C("—"), C(0, ST_MONEY), C("—")]);
    registerSheet("ANALISA_KUSTOM", sheetNames.ANALISA_KUSTOM!, sb, [7, 26, 44, 24, 10, 18, 18], head, false);
  }

  // ==================== K. RAP (RENCANA ANGGARAN PELAKSANAAN) ====================
  let rapTotalCellRef = "0";
  let rapTotalDirectVal = 0;
  if (activeKinds.has("RAP")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("RENCANA ANGGARAN PELAKSANAAN (RAP) — BIAYA LANGSUNG VS RAB KONTRAK", ST_TITLE)]);
    sb.addRow([C("Memisahkan Biaya Langsung Lapangan (RAP) dari Overhead & Keuntungan Kontraktor.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("No", ST_HEAD), C("Gedung / Lembar RAB", ST_HEAD), C("Nilai RAB Sebelum PPN (Rp)", ST_HEAD), C("Estimasi RAP / Biaya Langsung (Rp)", ST_HEAD), C("Overhead & Margin (Rp)", ST_HEAD)]);
    const rList: number[] = [];
    const ohpRatio = 1 + ohpPct(p) / 100;
    builtRabs.forEach((br, idx) => {
      const rn = sb.rowCount + 1;
      const rabRef = `${qSheet(br.target.excelSheetName)}!G${br.subtotalRow}`;
      const rapExpr = activeKinds.has("INFO") ? `${rabRef}/(1+(${infoOverheadRef}+${infoProfitRef})/100)` : `${rabRef}/${ohpRatio}`;
      const rapVal = br.subtotalVal / ohpRatio;
      rapTotalDirectVal += rapVal;
      sb.addRow([
        C(idx + 1),
        C(br.target.rabTitle),
        CF(rabRef, br.subtotalVal, ST_MONEY),
        CF(rapExpr, rapVal, ST_MONEY),
        CF(`C${rn}-D${rn}`, br.subtotalVal - rapVal, ST_MONEY),
      ]);
      rList.push(rn);
    });
    const totR = sb.addRow([
      C("", ST_TOTAL),
      C("TOTAL RAP PROYEK", ST_TOTAL),
      CF(rList.length ? `SUM(C${rList[0]}:C${rList[rList.length - 1]})` : "0", subtotalBeforeTax, ST_TOTAL),
      CF(rList.length ? `SUM(D${rList[0]}:D${rList[rList.length - 1]})` : "0", rapTotalDirectVal, ST_TOTAL),
      CF(rList.length ? `SUM(E${rList[0]}:E${rList[rList.length - 1]})` : "0", subtotalBeforeTax - rapTotalDirectVal, ST_TOTAL),
    ]);
    rapTotalCellRef = `${qSheet(sheetNames.RAP!)}!D${totR}`;
    registerSheet("RAP", sheetNames.RAP!, sb, [7, 42, 22, 24, 22], head, false);
  }

  // ==================== L. BIAYA PENERAPAN SMKK / K3 ====================
  if (activeKinds.has("SMKK_K3")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("RINCIAN BIAYA PENERAPAN SISTEM MANAJEMEN KESELAMATAN KONSTRUKSI (SMKK / K3)", ST_TITLE)]);
    sb.addRow([C("Terhubung langsung ke item pekerjaan K3/SMKK pada lembar RAB.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("No", ST_HEAD), C("Komponen Pekerjaan SMKK / K3", ST_HEAD), C("Satuan", ST_HEAD), C("Volume", ST_HEAD), C("Harga Satuan (Rp)", ST_HEAD), C("Jumlah Biaya (Rp)", ST_HEAD)]);
    const allSmkk = builtRabs.flatMap((b) => b.smkkRows);
    const smkkRowsNums: number[] = [];
    allSmkk.forEach((sm, idx) => {
      const rn = sb.addRow([
        C(idx + 1),
        C(sm.name),
        C(sm.unit),
        CF(sm.volRef, sm.volVal, ST_QTY),
        CF(sm.priceRef, sm.priceVal, ST_MONEY),
        CF(sm.totalRef, sm.totalVal, ST_MONEY),
      ]);
      smkkRowsNums.push(rn);
    });
    const smkkSum = allSmkk.reduce((s, x) => s + x.totalVal, 0);
    sb.addRow([
      C("", ST_TOTAL),
      C("TOTAL BIAYA PENERAPAN SMKK / K3", ST_TOTAL),
      C("", ST_TOTAL),
      C("", ST_TOTAL),
      C("", ST_TOTAL),
      CF(smkkRowsNums.length ? `SUM(F${smkkRowsNums[0]}:F${smkkRowsNums[smkkRowsNums.length - 1]})` : "0", smkkSum, ST_TOTAL),
    ]);
    registerSheet("SMKK_K3", sheetNames.SMKK_K3!, sb, [7, 48, 10, 12, 18, 20], head, false);
  }

  // ==================== M. JADWAL PELAKSANAAN, KURVA-S & CASH FLOW ====================
  const sch = projectSchedule(p, { sheetIds: rabTargets.map((r) => r.sheetId) });
  const flow = projectCashFlow(p, sch);
  const N = sch.horizon;
  const jadwalName = sheetNames.JADWAL ?? "JADWAL KERJA";
  const kurvaName = sheetNames.KURVA_S ?? "KURVA S";
  let jFirst = 5, jLast = 5;
  if (sch.unscheduled > 0.5) staticNotes.push(`Jadwal: ${sch.rows.filter((r) => r.start === null).length} kegiatan belum dijadwalkan; Kurva-S berhenti di ${Math.round((sch.scheduled / Math.max(1, sch.total)) * 1000) / 10}%`);

  if (activeKinds.has("JADWAL")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("JADWAL PELAKSANAAN PEKERJAAN (TIME SCHEDULE) — SELURUH GEDUNG TERPILIH", ST_TITLE)]);
    sb.addRow([C(`Horizon ${N} minggu. Nilai pekerjaan terhubung ke RAB; ubah Mulai/Durasi (kuning) untuk memperbarui Kurva-S dan Cash Flow.`, ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("Gedung", ST_HEAD), C("Lembar RAB · Kegiatan", ST_HEAD), C("Nilai Pekerjaan (Rp)", ST_HEAD), C("Bobot (%)", ST_HEAD), C("Mulai (Mgg)", ST_HEAD), C("Durasi (Mgg)", ST_HEAD), ...Array.from({ length: N }, (_, w) => C(`M${w + 1}`, ST_HEAD))]);
    jFirst = head + 1; jLast = head + Math.max(1, sch.rows.length);
    const tot = jLast + 1;
    for (const r of sch.rows) {
      const rn = sb.rowCount + 1, ref = rabRowRef.get(`${r.sheetId}::${r.activityId}`);
      sb.addRow([C(r.buildingName), C(`${r.sheetName} · ${r.name}${r.start === null ? " (BELUM DIJADWALKAN)" : ""}`), ref ? CF(ref, r.value, ST_MONEY) : C(r.value, ST_MONEY), CF(`IF($C$${tot}>0,C${rn}/$C$${tot}*100,0)`, r.weight, ST_QTY), C(r.start === null ? null : r.start + 1, ST_INPUT_DEC), C(r.dur, ST_INPUT_DEC),
        ...sch.weekly.map((_, w) => CF(`IF($F${rn}>0,$D${rn}*MAX(0,MIN(${w + 1},$E${rn}-1+$F${rn})-MAX(${w},$E${rn}-1))/$F${rn},0)`, r.start === null ? 0 : r.weight * weekShare(r.start, r.dur, w), ST_BAR))]);
    }
    if (!sch.rows.length) sb.addRow([C("Belum ada kegiatan")]);
    sb.addRow([C("", ST_TOTAL), C("JUMLAH", ST_TOTAL), CF(`SUM(C${jFirst}:C${jLast})`, sch.total, ST_TOTAL), CF(`SUM(D${jFirst}:D${jLast})`, sch.total > 0 ? 100 : 0, ST_TOTAL), C("", ST_TOTAL), C("", ST_TOTAL), ...sch.weekly.map((x, w) => { const c = colLet(6 + w); return CF(`SUM(${c}${jFirst}:${c}${jLast})`, x, ST_TOTAL); })]);
    const nyata = kurvaDari(p, sch).slice(1).map((k) => k.real), kum = sb.rowCount + 1;
    sb.addRow([C(""), C("RENCANA KUMULATIF (%)", ST_TOTAL), C(""), C(""), C(""), C(""), ...sch.weekly.map((_, w) => CF(w ? `${colLet(5 + w)}${kum}+${colLet(6 + w)}${tot}` : `${colLet(6 + w)}${tot}`, sch.cumulative[w], ST_QTY))]);
    sb.addRow([C(""), C("REALISASI KUMULATIF (%)", ST_TOTAL), C(""), C(""), C(""), C(""), ...sch.weekly.map((_, w) => (nyata[w] == null ? C("") : C(nyata[w]!, ST_QTY)))]);
    if (sch.rows.length && N > 1) {
      sb.arsir = `G${jFirst}:${colLet(5 + N)}${jLast}`;
      const ref = (baris: number) => `${qSheet(jadwalName)}!$G$${baris}:$${colLet(5 + N)}$${baris}`;
      sb.grafik = { dari: [6, jFirst - 1], ke: [6 + N, jLast], kategori: ref(head), seri: [{ nama: "Rencana", ref: ref(kum), warna: "1F5FBF", tebal: 2.25, titik: false, nilai: sch.cumulative }, { nama: "Realisasi", ref: ref(kum + 1), warna: "D9532F", tebal: 2.75, titik: true, nilai: nyata }] };
    }
    registerSheet("JADWAL", jadwalName, sb, [30, 48, 20, 11, 11, 11, ...Array.from({ length: N }, () => 7)], head, true);
  }
  const jadwalTotalRef = `${qSheet(jadwalName)}!$C$${jLast + 1}`;
  const kFirst = 5;
  if (activeKinds.has("KURVA_S")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("KURVA-S RENCANA (MINGGUAN & KUMULATIF) — SELURUH GEDUNG TERPILIH", ST_TITLE)]);
    sb.addRow([C("Dijumlahkan dari sheet JADWAL. Nilai di luar PPN.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("Minggu", ST_HEAD), C("Rencana Mingguan (%)", ST_HEAD), C("Rencana Kumulatif (%)", ST_HEAD), C("Nilai Mingguan (Rp)", ST_HEAD), C("Nilai Kumulatif (Rp)", ST_HEAD)]);
    sch.weekly.forEach((x, w) => {
      const rn = sb.rowCount + 1, col = colLet(6 + w);
      sb.addRow([C(w + 1), CF(`${qSheet(jadwalName)}!${col}${jLast + 1}`, x, ST_QTY), CF(w ? `C${rn - 1}+B${rn}` : `B${rn}`, sch.cumulative[w], ST_QTY), CF(`${jadwalTotalRef}*B${rn}/100`, (sch.total * x) / 100, ST_MONEY), CF(w ? `E${rn - 1}+D${rn}` : `D${rn}`, (sch.total * sch.cumulative[w]) / 100, ST_MONEY)]);
    });
    registerSheet("KURVA_S", kurvaName, sb, [12, 24, 24, 24, 24], head, false);
  }
  if (activeKinds.has("CASH_FLOW")) {
    const sb = new SheetBuilder(mode);
    sb.addRow([C("PROYEKSI ARUS KAS (CASH FLOW) MINGGUAN — DI LUAR PPN", ST_TITLE)]);
    sb.addRow([C("Uang muka diterima minggu 1; termin tiap 4 minggu dikurangi uang muka dan retensi (sheet INFO); retensi cair setelah FHO, di luar tabel. Kas keluar = RAP × progres rencana.", ST_SUB)]);
    sb.addRow([]);
    const head = sb.addRow([C("Minggu", ST_HEAD), C("Progres Kumulatif (%)", ST_HEAD), C("Kas Masuk (Rp)", ST_HEAD), C("Kas Keluar / RAP (Rp)", ST_HEAD), C("Arus Kas Bersih (Rp)", ST_HEAD), C("Saldo Kumulatif (Rp)", ST_HEAD)]);
    const K = qSheet(kurvaName);
    flow.forEach((f, i) => {
      const rn = sb.rowCount + 1, kr = kFirst + i, parts: string[] = [];
      if (f.week === 1) parts.push(`${jadwalTotalRef}*${infoUmRef}/100`);
      if (f.prevTerm !== null) parts.push(`${jadwalTotalRef}*(${K}!C${kr}-${f.prevTerm ? `${K}!C${kFirst + f.prevTerm - 1}` : "0"})/100*(1-(${infoUmRef}+${infoRetRef})/100)`);
      sb.addRow([C(f.week), CF(`${K}!C${kr}`, f.cumPct, ST_QTY), CF(parts.join("+") || "0", f.cashIn, ST_MONEY), CF(`${activeKinds.has("RAP") ? rapTotalCellRef : String(rapTotalDirectVal)}*${K}!B${kr}/100`, f.cashOut, ST_MONEY), CF(`C${rn}-D${rn}`, f.net, ST_MONEY), CF(i ? `F${rn - 1}+E${rn}` : `E${rn}`, f.balance, ST_MONEY)]);
    });
    registerSheet("CASH_FLOW", sheetNames.CASH_FLOW!, sb, [12, 20, 22, 22, 22, 24], head, true);
  }

  // Urutkan sheet sesuai preferensi sheetOrder pengguna (sheet hidden diletakkan di belakang agar rapi)
  const orderPref = config.sheetOrder ?? WORKBOOK_SHEET_CATALOG.map((x) => x.id);
  builtSheets.sort((a, b) => {
    if (a.hidden !== b.hidden) return a.hidden ? 1 : -1;
    return orderPref.indexOf(a.kindKey) - orderPref.indexOf(b.kindKey);
  });

  // Pastikan minimal ada 1 sheet visible (syarat wajib Microsoft Excel)
  if (builtSheets.length > 0 && builtSheets.every((s) => s.hidden)) {
    builtSheets[0].hidden = false;
  }

  const zipBytes = packXlsxArchive(builtSheets);
  return {
    bytes: zipBytes,
    visibleSheets: builtSheets.filter((s) => !s.hidden).map((s) => s.name),
    hiddenSheets: builtSheets.filter((s) => s.hidden).map((s) => s.name),
    formulaCount: totalFormulaCount,
    staticNotes,
    summaryTotals: {
      subtotalBeforeTax,
      nonPpnTotal,
      dpp,
      ppn,
      totalWithTax,
      roundedContract,
      terbilang: terbilangStr,
    },
  };
}


const SMART_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="5">
    <numFmt numFmtId="180" formatCode="#,##0.00;-#,##0.00;;"/>
    <numFmt numFmtId="167" formatCode="#,##0.0000##"/>
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0.000"/>
    <numFmt numFmtId="166" formatCode="#,##0"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="10"/><color rgb="FF18222E"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FF152230"/><name val="Segoe UI"/></font>
    <font><b/><sz val="12"/><color rgb="FF0D6861"/><name val="Segoe UI"/></font>
    <font><i/><sz val="9.5"/><color rgb="FF526071"/><name val="Segoe UI"/></font>
    <font><u/><sz val="10"/><color rgb="FF0D6861"/><name val="Segoe UI"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Segoe UI"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF152230"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0F4F7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE4F2F0"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF8E1"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD0D7DE"/></left>
      <right style="thin"><color rgb="FFD0D7DE"/></right>
      <top style="thin"><color rgb="FFD0D7DE"/></top>
      <bottom style="thin"><color rgb="FFD0D7DE"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="15">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>
    <xf numFmtId="0" fontId="5" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"><alignment vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="164" fontId="1" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="1" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="166" fontId="1" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="165" fontId="1" fillId="5" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="180" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" shrinkToFit="1"/></xf>
  </cellXfs>
  <dxfs count="1"><dxf><fill><patternFill patternType="solid"><bgColor rgb="FF9FC7E8"/></patternFill></fill></dxf></dxfs>
</styleSheet>`;

function gambarXml(g: GrafikGaris): string {
  const titik = (tag: string, [c, r]: [number, number]) => `<xdr:${tag}><xdr:col>${c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor editAs="twoCell">${titik("from", g.dari)}${titik("to", g.ke)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Kurva S"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
}
function grafikXml(g: GrafikGaris): string {
  const kosong = `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>`;
  const seri = g.seri.map((x, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${escXml(x.nama)}</c:v></c:tx><c:spPr><a:ln w="${Math.round(x.tebal * 12700)}" cap="rnd"><a:solidFill><a:srgbClr val="${x.warna}"/></a:solidFill></a:ln></c:spPr>${x.titik ? `<c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr><a:solidFill><a:srgbClr val="${x.warna}"/></a:solidFill></c:spPr></c:marker>` : `<c:marker><c:symbol val="none"/></c:marker>`}<c:val><c:numRef><c:f>${escXml(x.ref)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${x.nilai.length}"/>${x.nilai.map((v, k) => (v === null ? "" : `<c:pt idx="${k}"><c:v>${Math.round(v * 1000) / 1000}</c:v></c:pt>`)).join("")}</c:numCache></c:numRef></c:val><c:smooth val="0"/></c:ser>`).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout><c:manualLayout><c:layoutTarget val="inner"/><c:xMode val="edge"/><c:yMode val="edge"/><c:x val="0"/><c:y val="0"/><c:w val="1"/><c:h val="1"/></c:manualLayout></c:layout><c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${seri}<c:marker val="1"/><c:axId val="5001"/><c:axId val="5002"/></c:lineChart><c:catAx><c:axId val="5001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/><c:crossAx val="5002"/></c:catAx><c:valAx><c:axId val="5002"/><c:scaling><c:orientation val="minMax"/><c:max val="100"/><c:min val="0"/></c:scaling><c:delete val="1"/><c:axPos val="l"/><c:crossAx val="5001"/><c:crossBetween val="between"/></c:valAx>${kosong}</c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>${kosong}</c:chartSpace>`;
}

export function packXlsxArchive(sheets: { name: string; xml: string; hidden: boolean; grafik?: GrafikGaris }[]): Uint8Array {
  const enc = new TextEncoder();
  const files: { path: string; data: Uint8Array }[] = [];
  const addXml = (path: string, xml: string) => files.push({ path, data: enc.encode(xml) });

  const sheetEntries = sheets
    .map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`)
    .join("");
  const relEntries = [
    ...sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`),
    `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ].join("");
  const contentOverrides = sheets
    .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
    .join("");

  const grafikOverrides = sheets.filter((s) => s.grafik).map((_, i) => `<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join("");
  addXml(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${contentOverrides}${grafikOverrides}</Types>`,
  );
  addXml(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );
  addXml(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetEntries}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
  );
  addXml(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relEntries}</Relationships>`,
  );
  addXml("xl/styles.xml", SMART_STYLES_XML);
  sheets.forEach((s, i) => addXml(`xl/worksheets/sheet${i + 1}.xml`, s.xml));
  let nomor = 0;
  sheets.forEach((s, i) => {
    if (!s.grafik) return;
    nomor++;
    const rel = (target: string, tipe: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${tipe}" Target="${target}"/></Relationships>`;
    addXml(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rel(`../drawings/drawing${nomor}.xml`, "drawing"));
    addXml(`xl/drawings/drawing${nomor}.xml`, gambarXml(s.grafik));
    addXml(`xl/drawings/_rels/drawing${nomor}.xml.rels`, rel(`../charts/chart${nomor}.xml`, "chart"));
    addXml(`xl/charts/chart${nomor}.xml`, grafikXml(s.grafik));
  });

  // Tulis ZIP Stored (kompatibel 100% Microsoft Excel, LibreOffice Calc & Google Sheets)
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

  for (const f of files) {
    const nameBytes = enc.encode(f.path);
    const crc = crc32(f.data);
    const size = f.data.length;
    const lh = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x5421),
      ...u32(crc), ...u32(size), ...u32(size), ...u16(nameBytes.length), ...u16(0),
    ]);
    localParts.push(lh, nameBytes, f.data);

    const ch = new Uint8Array([
      0x50, 0x4b, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x5421),
      ...u32(crc), ...u32(size), ...u32(size), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(0), ...u32(offset),
    ]);
    centralParts.push(ch, nameBytes);
    offset += lh.length + nameBytes.length + size;
  }

  const cdSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array([
    0x50, 0x4b, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(cdSize), ...u32(offset), ...u16(0),
  ]);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/** Pemeriksa integritas buku kerja .xlsx untuk pengujian penerimaan otomatis (TEST 12 & TEST 13). */
export function verifySmartWorkbookIntegrity(bytes: Uint8Array): {
  validZip: boolean;
  sheetNames: string[];
  hiddenSheetNames: string[];
  formulaCells: number;
  brokenSheetRefs: string[];
  externalWorkbookRefs: string[];
  errorLiterals: string[];
} {
  const dec = new TextDecoder("utf-8");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const xmlFiles = new Map<string, string>();
  let off = 0;
  while (off + 30 <= bytes.length && view.getUint32(off, true) === 0x04034b50) {
    const size = view.getUint32(off + 18, true);
    const nLen = view.getUint16(off + 26, true);
    const xLen = view.getUint16(off + 28, true);
    const path = dec.decode(bytes.subarray(off + 30, off + 30 + nLen));
    const start = off + 30 + nLen + xLen;
    xmlFiles.set(path, dec.decode(bytes.subarray(start, start + size)));
    off = start + size;
  }

  const wbXml = xmlFiles.get("xl/workbook.xml") ?? "";
  const sheetNames: string[] = [];
  const hiddenSheetNames: string[] = [];
  const shRe = /<sheet\b([^>]*)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = shRe.exec(wbXml)) !== null) {
    const nm = /\bname="([^"]+)"/.exec(m[1])?.[1]?.replace(/&amp;/g, "&").replace(/&quot;/g, '"') ?? "";
    if (nm) {
      sheetNames.push(nm);
      if (/\bstate="hidden"/.test(m[1])) hiddenSheetNames.push(nm);
    }
  }
  const knownSet = new Set(sheetNames);

  let formulaCells = 0;
  const brokenSheetRefs: string[] = [];
  const externalWorkbookRefs: string[] = [];
  const errorLiterals: string[] = [];

  for (const [path, xml] of xmlFiles.entries()) {
    if (!path.startsWith("xl/worksheets/sheet")) continue;
    const fRe = /<f>([\s\S]*?)<\/f>/g;
    let fm: RegExpExecArray | null;
    while ((fm = fRe.exec(xml)) !== null) {
      formulaCells++;
      const fTxt = fm[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
      if (/\[[^\]]+\]/.test(fTxt)) externalWorkbookRefs.push(fTxt);
      if (/#REF!|#NAME\?|#VALUE!|#N\/A/.test(fTxt)) errorLiterals.push(fTxt);
      const refRe = /'((?:[^']|'')+)'!/g;
      let rm: RegExpExecArray | null;
      while ((rm = refRe.exec(fTxt)) !== null) {
        const targetSheet = rm[1].replace(/''/g, "'");
        if (!knownSet.has(targetSheet)) brokenSheetRefs.push(`${targetSheet} dalam ${fTxt}`);
      }
    }
  }

  return {
    validZip: xmlFiles.has("xl/workbook.xml") && sheetNames.length > 0,
    sheetNames,
    hiddenSheetNames,
    formulaCells,
    brokenSheetRefs,
    externalWorkbookRefs,
    errorLiterals,
  };
}

/* ---------- Tabel sederhana bergaya sama (analisis, evaluasi penawaran, banding revisi) ---------- */
export type TableStyle = "text" | "head" | "money" | "qty" | "title" | "sub" | "group" | "total" | "input";
export type TableCell = string | number | null | { v: string | number | null; s: TableStyle } | { f: string; v: number; s?: TableStyle };
export interface TableSheet { name: string; widths: number[]; rows: TableCell[][]; freeze?: number }
const TABLE_STYLE: Record<TableStyle, number> = { text: ST_STD, head: ST_HEAD, money: ST_MONEY, qty: ST_QTY, title: ST_TITLE, sub: ST_SUB, group: ST_GROUP, total: ST_TOTAL, input: ST_INPUT_DEC };

export function buildTableXlsx(sheets: readonly TableSheet[]): Uint8Array {
  const used = new Set<string>();
  return packXlsxArchive(sheets.map((s) => {
    const base = s.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 28) || "Lembar";
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    const sb = new SheetBuilder("full-formula");
    for (const r of s.rows) sb.addRow(r.map((c) => {
      if (c === null || typeof c === "string") return C(c);
      if (typeof c === "number") return C(c, ST_MONEY);
      if ("f" in c) return CF(c.f, c.v, TABLE_STYLE[c.s ?? "money"]);
      return C(c.v, TABLE_STYLE[c.s]);
    }));
    return { name, xml: sb.toXml(s.widths, defaultPageSetup(), s.freeze ?? 0, true), hidden: false };
  }));
}
