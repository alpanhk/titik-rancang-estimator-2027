// UNIFIED PROFESSIONAL PAGE LAYOUT, INTELLIGENT PAGINATION & BOOKBINDING ENGINE (Requirement 10, TEST 15 & TEST 16)
// Satu sumber kebenaran tata letak halaman untuk Pratinjau WYSIWYG, PDF Multi-Halaman, Cetak, dan Excel.

import { pdfTextString, textWidth, wrapTextLines } from "@/panels/printPdf";
import type { BindingSide, DocumentPageSetup, PrintHeaderMode } from "./types";

export interface PaperSpec {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  excelPaperCode: number; // OOXML ST_PaperSize (9=A4, 8=A3, 1=Letter, 5=Legal, 14=Folio, dst.)
}

export const PAPER_SIZES: PaperSpec[] = [
  { id: "A0", label: "A0 (841 × 1189 mm)", widthMm: 841, heightMm: 1189, excelPaperCode: 9 },
  { id: "A1", label: "A1 (594 × 841 mm)", widthMm: 594, heightMm: 841, excelPaperCode: 9 },
  { id: "A2", label: "A2 (420 × 594 mm)", widthMm: 420, heightMm: 594, excelPaperCode: 66 },
  { id: "A3", label: "A3 (297 × 420 mm)", widthMm: 297, heightMm: 420, excelPaperCode: 8 },
  { id: "A4", label: "A4 (210 × 297 mm)", widthMm: 210, heightMm: 297, excelPaperCode: 9 },
  { id: "A5", label: "A5 (148 × 210 mm)", widthMm: 148, heightMm: 210, excelPaperCode: 11 },
  { id: "A6", label: "A6 (105 × 148 mm)", widthMm: 105, heightMm: 148, excelPaperCode: 70 },
  { id: "B4", label: "B4 ISO (250 × 353 mm)", widthMm: 250, heightMm: 353, excelPaperCode: 12 },
  { id: "B5", label: "B5 ISO (176 × 250 mm)", widthMm: 176, heightMm: 250, excelPaperCode: 13 },
  { id: "LETTER", label: "Letter (215,9 × 279,4 mm)", widthMm: 215.9, heightMm: 279.4, excelPaperCode: 1 },
  { id: "LEGAL", label: "Legal (215,9 × 355,6 mm)", widthMm: 215.9, heightMm: 355.6, excelPaperCode: 5 },
  { id: "EXECUTIVE", label: "Executive (184,15 × 266,7 mm)", widthMm: 184.15, heightMm: 266.7, excelPaperCode: 7 },
  { id: "F4", label: "F4 / Folio (210 × 330 mm)", widthMm: 210, heightMm: 330, excelPaperCode: 14 },
  { id: "F4_215", label: "F4 / Folio Lebar (215 × 330 mm)", widthMm: 215, heightMm: 330, excelPaperCode: 14 },
  { id: "CUSTOM", label: "Ukuran Kustom (mm)", widthMm: 210, heightMm: 297, excelPaperCode: 9 },
];

export const PAPER_MAP = new Map(PAPER_SIZES.map((p) => [p.id, p]));

export interface MarginPreset {
  id: string;
  name: string;
  desc: string;
  patch: Partial<DocumentPageSetup>;
}

export const MARGIN_PRESETS: MarginPreset[] = [
  {
    id: "standard",
    name: "Standar (Kiri 20 · Kanan 20 mm)",
    desc: "Margin rata umum laporan teknis A4/F4",
    patch: {
      presetName: "standard",
      marginLeftMm: 20,
      marginRightMm: 20,
      marginTopMm: 20,
      marginBottomMm: 20,
      headerMm: 10,
      footerMm: 10,
      gutterMm: 0,
      bindingSide: "left",
      mirrorMargins: false,
    },
  },
  {
    id: "professional",
    name: "Profesional (Kiri 30 · Kanan 20 mm)",
    desc: "Ruang jilid standar dokumen tender & kontrak",
    patch: {
      presetName: "professional",
      marginLeftMm: 30,
      marginRightMm: 20,
      marginTopMm: 20,
      marginBottomMm: 20,
      headerMm: 10,
      footerMm: 10,
      gutterMm: 0,
      bindingSide: "left",
      mirrorMargins: false,
    },
  },
  {
    id: "book-binding",
    name: "Jilid Buku / Book Binding (Kiri 35 · Kanan 20 · Atas 25 · Bawah 20 mm)",
    desc: "Penjilidan lakban/hardcover satu sisi",
    patch: {
      presetName: "book-binding",
      marginLeftMm: 35,
      marginRightMm: 20,
      marginTopMm: 25,
      marginBottomMm: 20,
      headerMm: 12,
      footerMm: 12,
      gutterMm: 0,
      bindingSide: "left",
      mirrorMargins: false,
    },
  },
  {
    id: "double-sided-book",
    name: "Buku Bolak-Balik (Mirrored Dalam 35 · Luar 20 mm)",
    desc: "Margin dalam & luar otomatis bercermin pada halaman ganjil–genap",
    patch: {
      presetName: "double-sided-book",
      marginLeftMm: 35,
      marginRightMm: 20,
      marginTopMm: 25,
      marginBottomMm: 20,
      headerMm: 12,
      footerMm: 12,
      gutterMm: 0,
      bindingSide: "left",
      mirrorMargins: true,
    },
  },
];

export function defaultPageSetup(): DocumentPageSetup {
  return {
    paper: "A4",
    orient: "portrait",
    widthMm: 210,
    heightMm: 297,
    marginTopMm: 20,
    marginBottomMm: 20,
    marginLeftMm: 20,
    marginRightMm: 20,
    headerMm: 10,
    footerMm: 10,
    gutterMm: 0,
    bindingSide: "left",
    mirrorMargins: false,
    presetName: "standard",
    docHeaderMode: "first-page",
    customHeaderPages: "1",
    repeatTableHeader: true,
    signatureLastPageOnly: true,
    showPageNumbers: true,
    footerText: "Titik Rancang Estimator 2027",
    companyName: "PT TITIK RANCANG STUDIO KONSULTAN",
    companySubtitle: "Konsultan Perencana, Quantity Surveyor & Manajemen Konstruksi",
    scaleMode: "fit-width",
    customScalePct: 100,
    manualBreaks: [],
  };
}

/** Hitung dimensi fisik halaman (mm) sesudah orientasi diterapkan. */
export function resolvePaperDimensionsMm(setup: Partial<DocumentPageSetup>): { widthMm: number; heightMm: number; spec: PaperSpec } {
  const key = (setup.paper || "A4").toUpperCase();
  const spec = PAPER_MAP.get(key) ?? PAPER_MAP.get("A4")!;
  let baseW = spec.widthMm;
  let baseH = spec.heightMm;
  if (key === "CUSTOM") {
    baseW = Math.max(60, Math.min(1500, Number(setup.widthMm) || 210));
    baseH = Math.max(60, Math.min(1500, Number(setup.heightMm) || 297));
  }
  if (setup.orient === "landscape") {
    return { widthMm: Math.max(baseW, baseH), heightMm: Math.min(baseW, baseH), spec };
  }
  return { widthMm: Math.min(baseW, baseH), heightMm: Math.max(baseW, baseH), spec };
}

export interface EffectivePageMargins {
  topMm: number;
  bottomMm: number;
  leftMm: number;
  rightMm: number;
  bindingEdge: BindingSide;
  visualGutterMm: number;
}

/** Hitung margin efektif satu nomor halaman (1-based), termasuk pencerminan bolak-balik & binding gutter. */
export function computeEffectivePageMargins(setup: DocumentPageSetup, pageNumber: number): EffectivePageMargins {
  const isEven = pageNumber % 2 === 0;
  let left = setup.marginLeftMm;
  let right = setup.marginRightMm;
  let top = setup.marginTopMm;
  const bottom = setup.marginBottomMm;
  let bindingEdge: BindingSide = setup.bindingSide;

  if (setup.mirrorMargins && setup.bindingSide !== "top") {
    // Halaman ganjil (kanan bukaan): jilid di kiri (margin dalam = marginLeftMm, luar = marginRightMm).
    // Halaman genap (kiri bukaan): jilid di kanan (margin dalam pindah ke kanan, luar di kiri).
    if (isEven) {
      left = setup.marginRightMm;
      right = setup.marginLeftMm;
      bindingEdge = setup.bindingSide === "left" ? "right" : "left";
    }
  }

  const gutter = Math.max(0, setup.gutterMm || 0);
  if (bindingEdge === "left") left += gutter;
  else if (bindingEdge === "right") right += gutter;
  else if (bindingEdge === "top") top += gutter;

  const extraInsideDiff = Math.max(0, Math.abs(setup.marginLeftMm - setup.marginRightMm));
  const visualGutterMm = gutter > 0 ? gutter : extraInsideDiff > 0 ? extraInsideDiff : 0;

  return { topMm: top, bottomMm: bottom, leftMm: left, rightMm: right, bindingEdge, visualGutterMm };
}

/** Apakah Kop Dokumen Utama (Logo, Kop Perusahaan, Judul, Identitas Proyek) ditampilkan pada halaman ke-N? */
export function shouldShowMainDocHeader(setup: DocumentPageSetup, pageNumber: number): boolean {
  const mode: PrintHeaderMode = setup.docHeaderMode ?? "first-page";
  if (mode === "disabled") return false;
  if (mode === "every-page") return true;
  if (mode === "first-page") return pageNumber === 1;
  // custom-pages, mis. "1,3,5-7"
  const raw = (setup.customHeaderPages ?? "1").trim();
  for (const part of raw.split(",")) {
    const t = part.trim();
    if (!t) continue;
    if (t.includes("-")) {
      const [a, b] = t.split("-").map((x) => Number(x.trim()));
      if (Number.isFinite(a) && Number.isFinite(b) && pageNumber >= Math.min(a, b) && pageNumber <= Math.max(a, b)) return true;
    } else if (Number(t) === pageNumber) {
      return true;
    }
  }
  return false;
}

export interface PrintableRowItem {
  id: string;
  cells: string[];
  aligns?: ("left" | "right" | "center")[];
  isGroupHeading?: boolean;
  isSubtotal?: boolean;
  bold?: boolean;
  /** Kunci kelompok analisa/rincian yang dijaga tetap utuh sebisa mungkin dalam satu halaman. */
  keepTogetherGroup?: string;
}

export interface PrintableDocModel {
  docId: string;
  docTitle: string;
  projectName: string;
  projectMetaLines: string[];
  columns: { label: string; widthWeight: number; align: "left" | "right" | "center"; timeline?: boolean }[];
  rows: PrintableRowItem[];
  /** Garis waktu: batang di kolom bertanda timeline + grafik Kurva S di halaman akhir. */
  timeline?: { weeks: number; bars: Record<string, { start: number; dur: number; sum?: boolean }>; weekly: number[]; cumulative: number[] };
  summaryRows?: { label: string; value: string; bold?: boolean }[];
  terbilangText?: string;
  signatureBlocks?: { role: string; name: string; title?: string }[];
}

/** Perintah gambar dalam pt dari kiri-atas. PDF dan pratinjau memakai daftar yang sama, jadi keduanya selalu identik. */
export type DrawOp = { t: "text"; x: number; y: number; size: number; bold: boolean; s: string } | { t: "line"; x1: number; y1: number; x2: number; y2: number; w: number } | { t: "rect"; x: number; y: number; w: number; h: number; gray: number };
export interface DrawnPage { page: PaginatedPage; wPt: number; hPt: number; ops: DrawOp[] }

const CURVE_H = 150;
const pageScale = (s: DocumentPageSetup) => (s.scaleMode === "custom" ? Math.max(0.4, Math.min(1.6, (s.customScalePct || 100) / 100)) : 1);
/** Kop: kolom kiri (perusahaan + judul) dan kanan (identitas) dibungkus terpisah agar tidak pernah bertumpuk. */
function headerBlock(model: PrintableDocModel, setup: DocumentPageSetup, contentW: number) {
  const L = contentW * 0.56, R = contentW * 0.4;
  const left: { s: string; size: number; bold: boolean }[] = [];
  const add = (txt: string | undefined, size: number, bold: boolean) => { if (txt) for (const s of wrapTextLines(txt, L, size, bold)) left.push({ s, size, bold }); };
  add(setup.companyName, 8.5, true); add(setup.companySubtitle, 7, false); add(model.docTitle.toUpperCase(), 11.5, true); add(model.projectName, 9, true);
  const right = model.projectMetaLines.flatMap((m) => wrapTextLines(m, R, 7.2, false));
  const h = Math.max(left.reduce((a, x) => a + x.size * 1.3, 0), right.length * 9.4);
  return { left, right, height: h + 14 };
}
function summaryHeight(model: PrintableDocModel, contentW: number, sc: number) {
  const f = 7.8 * sc, ln = f * 1.38;
  return (model.timeline ? CURVE_H + 12 : 0) + (model.summaryRows?.length ? 5 + model.summaryRows.length * (ln + 3) : 0) + (model.terbilangText ? 12 + wrapTextLines(`Terbilang: ${model.terbilangText}`, contentW - 8, f, true).length * ln : 0) + (model.signatureBlocks?.length ? 14 + f + 60 : 0);
}

export interface PaginatedPage {
  pageNumber: number;
  totalPages: number;
  widthMm: number;
  heightMm: number;
  margins: EffectivePageMargins;
  showMainHeader: boolean;
  showTableHeader: boolean;
  showSummaryAndSignature: boolean;
  rows: PrintableRowItem[];
}

const PT_PER_MM = 72 / 25.4;

/** Mesin paginasi cerdas: cegah judul bab yatim (orphan heading), cegah subtotal terisolasi, & jaga grup analisa utuh. */
export function paginateDocumentModel(model: PrintableDocModel, setup: DocumentPageSetup): PaginatedPage[] {
  const { widthMm, heightMm } = resolvePaperDimensionsMm(setup);
  const scaleFactor =
    setup.scaleMode === "custom" ? Math.max(0.4, Math.min(1.6, (setup.customScalePct || 100) / 100)) : 1;
  const baseFontPt = 8 * scaleFactor;
  const lineH = baseFontPt * 1.42;

  const totalWeight = model.columns.reduce((s, c) => s + Math.max(1, c.widthWeight), 0) || 1;
  const sampleMargins = computeEffectivePageMargins(setup, 1);
  const contentWidthPt = Math.max(80, (widthMm - sampleMargins.leftMm - sampleMargins.rightMm) * PT_PER_MM);
  const colWidthsPt = model.columns.map((c) => (contentWidthPt * Math.max(1, c.widthWeight)) / totalWeight);

  const estimateRowHeightPt = (r: PrintableRowItem): number => {
    let maxLines = 1;
    r.cells.forEach((txt, ci) => {
      const cw = Math.max(18, (colWidthsPt[ci] ?? 60) - 8);
      const ls = wrapTextLines(txt, cw, baseFontPt, Boolean(r.bold || r.isGroupHeading || r.isSubtotal));
      if (ls.length > maxLines) maxLines = ls.length;
    });
    return maxLines * lineH + 4;
  };

  const mainHeaderHeightPt = headerBlock(model, setup, contentWidthPt).height;
  const tableHeaderHeightPt = Math.max(1, ...model.columns.map((c, i) => wrapTextLines(c.label, colWidthsPt[i] - 6, 7.8 * scaleFactor, true).length)) * 7.8 * scaleFactor * 1.38 + 6;
  const summaryHeightPt = summaryHeight(model, contentWidthPt, scaleFactor);

  const manualSet = new Set(setup.manualBreaks ?? []);
  const rawPages: { showMainHeader: boolean; showTableHeader: boolean; rows: PrintableRowItem[]; usedPt: number; availPt: number }[] = [];

  const openNewPage = (pageNum: number) => {
    const m = computeEffectivePageMargins(setup, pageNum);
    const availPt = Math.max(120, (heightMm - m.topMm - m.bottomMm - 10) * PT_PER_MM);
    const showMain = shouldShowMainDocHeader(setup, pageNum);
    const showTbl = pageNum === 1 || setup.repeatTableHeader;
    const initialUsed = (showMain ? mainHeaderHeightPt : 0) + (showTbl ? tableHeaderHeightPt : 0);
    const pg = { showMainHeader: showMain, showTableHeader: showTbl, rows: [] as PrintableRowItem[], usedPt: initialUsed, availPt };
    rawPages.push(pg);
    return pg;
  };

  let curPage = openNewPage(1);
  const rowHeights = model.rows.map(estimateRowHeightPt);

  let i = 0;
  while (i < model.rows.length) {
    if (i > 0 && manualSet.has(i) && curPage.rows.length > 0) {
      curPage = openNewPage(rawPages.length + 1);
    }

    const row = model.rows[i];
    const h = rowHeights[i];

    // Aturan 1: Jangan pisahkan judul Bab/Sub-bab di bagian paling bawah halaman dari item pertamanya!
    if (row.isGroupHeading && i + 1 < model.rows.length) {
      const nextH = rowHeights[i + 1];
      if (curPage.rows.length > 0 && curPage.usedPt + h + nextH > curPage.availPt) {
        curPage = openNewPage(rawPages.length + 1);
      }
    }

    // Aturan 2: Jaga kelompok analisa / perhitungan (keepTogetherGroup) tetap bersama bila muat dalam 1 halaman!
    if (row.keepTogetherGroup) {
      let grpEnd = i;
      let grpH = 0;
      while (grpEnd < model.rows.length && model.rows[grpEnd].keepTogetherGroup === row.keepTogetherGroup) {
        grpH += rowHeights[grpEnd];
        grpEnd++;
      }
      const blankPageBody = curPage.availPt - tableHeaderHeightPt;
      if (curPage.rows.length > 0 && curPage.usedPt + grpH > curPage.availPt && grpH <= blankPageBody) {
        curPage = openNewPage(rawPages.length + 1);
      }
    }

    if (curPage.rows.length > 0 && curPage.usedPt + h > curPage.availPt) {
      // Aturan 3: Cegah baris subtotal terisolasi sendirian di puncak halaman baru!
      if (row.isSubtotal && curPage.rows.length >= 2) {
        const prevRow = curPage.rows.pop()!;
        const prevIdx = i - 1;
        curPage = openNewPage(rawPages.length + 1);
        curPage.rows.push(prevRow);
        curPage.usedPt += rowHeights[prevIdx] ?? h;
      } else {
        curPage = openNewPage(rawPages.length + 1);
      }
    }

    curPage.rows.push(row);
    curPage.usedPt += h;
    i++;
  }

  // Pastikan blok ringkasan akhir & tanda tangan muat di halaman terakhir (dan tidak membuat halaman kosong tak perlu)
  if (summaryHeightPt > 0 && curPage.rows.length > 0 && curPage.usedPt + summaryHeightPt > curPage.availPt) {
    // Pindahkan 1 baris terakhir bersama blok pengesahan bila memungkinkan agar halaman penutup tidak yatim tanpa konteks tabel
    const carried = curPage.rows.length >= 2 ? curPage.rows.pop() : undefined;
    curPage = openNewPage(rawPages.length + 1);
    if (carried) curPage.rows.push(carried);
  }

  // Buang halaman ekor kosong bila terjadi
  while (rawPages.length > 1 && rawPages[rawPages.length - 1].rows.length === 0 && summaryHeightPt === 0) {
    rawPages.pop();
  }

  const totalPages = rawPages.length;
  return rawPages.map((pg, idx) => {
    const pageNum = idx + 1;
    return {
      pageNumber: pageNum,
      totalPages,
      widthMm,
      heightMm,
      margins: computeEffectivePageMargins(setup, pageNum),
      showMainHeader: pg.showMainHeader,
      showTableHeader: pg.showTableHeader,
      showSummaryAndSignature: setup.signatureLastPageOnly ? pageNum === totalPages : true,
      rows: pg.rows,
    };
  });
}

/** Gambar seluruh halaman. Kop hanya sesuai docHeaderMode, kolom tabel berulang, pengesahan di halaman akhir. */
export function drawDocument(model: PrintableDocModel, setup: DocumentPageSetup): DrawnPage[] {
  const pages = paginateDocumentModel(model, setup);
  const scaleFactor = pageScale(setup);
  const fontPt = 7.8 * scaleFactor;
  const linePt = fontPt * 1.38;
  const drawn: DrawnPage[] = [];

  for (const pg of pages) {
    const wPt = pg.widthMm * PT_PER_MM;
    const hPt = pg.heightMm * PT_PER_MM;
    const mxLeft = pg.margins.leftMm * PT_PER_MM;
    const mxRight = pg.margins.rightMm * PT_PER_MM;
    const myTop = pg.margins.topMm * PT_PER_MM;
    const myBottom = pg.margins.bottomMm * PT_PER_MM;
    const contentW = Math.max(72, wPt - mxLeft - mxRight);
    const ops: DrawOp[] = [];

    const drawText = (x: number, yTop: number, sz: number, bold: boolean, s: string) => {
      if (s) ops.push({ t: "text", x, y: yTop, size: sz, bold, s });
    };
    const drawLine = (x1: number, y1: number, x2: number, y2: number, w = 0.5) => { ops.push({ t: "line", x1, y1, x2, y2, w }); };
    const drawRect = (x: number, yTop: number, w: number, h: number, gray: number) => { ops.push({ t: "rect", x, y: yTop, w, h, gray }); };

    let y = myTop;

    // 1. Kop Dokumen Utama (Logo/Perusahaan + Judul + Info Proyek) — HANYA bila pg.showMainHeader true!
    if (pg.showMainHeader) {
      const hb = headerBlock(model, setup, contentW);
      let ly = y;
      for (const t of hb.left) { ly += t.size * 1.3; drawText(mxLeft, ly - t.size * 0.25, t.size, t.bold, t.s); }
      hb.right.forEach((t, i) => drawText(mxLeft + contentW - textWidth(t, 7.2, false), y + 8 + i * 9.4, 7.2, false, t));
      y += hb.height - 7;
      drawLine(mxLeft, y, mxLeft + contentW, y, 1.1);
      y += 7;
    }

    // Lebar kolom proporsional
    const totalWeight = model.columns.reduce((s, c) => s + Math.max(1, c.widthWeight), 0) || 1;
    const colW = model.columns.map((c) => (contentW * Math.max(1, c.widthWeight)) / totalWeight);

    // 2. Header Kolom Tabel (dapat berulang independen di setiap halaman!)
    if (pg.showTableHeader && model.columns.length > 0) {
      const heads = model.columns.map((c, ci) => wrapTextLines(c.label, colW[ci] - 6, fontPt, true));
      const thH = Math.max(1, ...heads.map((h) => h.length)) * linePt + 6;
      drawRect(mxLeft, y, contentW, thH, 0.91);
      drawLine(mxLeft, y, mxLeft + contentW, y, 0.7);
      drawLine(mxLeft, y + thH, mxLeft + contentW, y + thH, 0.7);
      let cx = mxLeft;
      model.columns.forEach((col, ci) => {
        const w = colW[ci];
        if (col.timeline && model.timeline) {
          const n = model.timeline.weeks, step = Math.max(1, Math.ceil((n * 11) / w));
          for (let k = 1; k <= n; k++) if (k % step === 0 || k === 1) { const s = String(k); drawText(cx + ((k - 0.5) / n) * w - textWidth(s, 6, false) / 2, y + thH / 2 + 2, 6, false, s); }
        } else heads[ci].forEach((label, li) => { const tw = textWidth(label, fontPt, true); drawText(col.align === "right" ? cx + w - 3 - tw : col.align === "center" ? cx + (w - tw) / 2 : cx + 3, y + fontPt + 2 + li * linePt, fontPt, true, label); });
        drawLine(cx, y, cx, y + thH, 0.45);
        cx += w;
      });
      drawLine(mxLeft + contentW, y, mxLeft + contentW, y + thH, 0.45);
      y += thH;
    }

    // 3. Baris Tabel Halaman Ini
    for (const r of pg.rows) {
      const bold = Boolean(r.bold || r.isGroupHeading || r.isSubtotal);
      const wrappedCols = model.columns.map((_, ci) => wrapTextLines(r.cells[ci] ?? "", Math.max(12, colW[ci] - 6), fontPt, bold));
      const nLines = Math.max(1, ...wrappedCols.map((w) => w.length));
      const rh = nLines * linePt + 4;
      if (r.isGroupHeading || r.isSubtotal) {
        drawRect(mxLeft, y, contentW, rh, 0.95);
      }
      let cx = mxLeft;
      model.columns.forEach((col, ci) => {
        const w = colW[ci];
        const align = r.aligns?.[ci] ?? col.align;
        wrappedCols[ci].forEach((ln, li) => {
          const tw = textWidth(ln, fontPt, bold);
          const tx = align === "right" ? cx + w - 3 - tw : align === "center" ? cx + (w - tw) / 2 : cx + 3;
          drawText(tx, y + (li + 1) * linePt - 1, fontPt, bold, ln);
        });
        const bar = col.timeline ? model.timeline?.bars[r.id] : undefined;
        if (bar && model.timeline) { const n = model.timeline.weeks, bh = bar.sum ? 2.5 : Math.min(7, rh - 3); drawRect(cx + (bar.start / n) * w, y + (rh - bh) / 2, Math.max(1.5, (bar.dur / n) * w), bh, bar.sum ? 0.2 : 0.45); }
        drawLine(cx, y, cx, y + rh, 0.35);
        cx += w;
      });
      drawLine(mxLeft + contentW, y, mxLeft + contentW, y + rh, 0.35);
      drawLine(mxLeft, y + rh, mxLeft + contentW, y + rh, 0.35);
      y += rh;
    }

    // 4. Ringkasan Keuangan, Terbilang & Blok Tanda Tangan (HANYA di halaman terakhir secara default!)
    if (pg.showSummaryAndSignature) {
      if (model.timeline) {
        const { weeks: n, weekly, cumulative } = model.timeline, x0 = mxLeft + 26, w = contentW - 30, y0 = y + 16, h = CURVE_H - 28;
        const px = (k: number) => x0 + (k / n) * w, py = (v: number) => y0 + h - (Math.min(100, v) / 100) * h, mx = Math.max(1e-9, ...weekly);
        drawText(mxLeft, y + 11, 8, true, "KURVA S — RENCANA KUMULATIF (%)");
        for (const v of [0, 25, 50, 75, 100]) { drawLine(x0, py(v), x0 + w, py(v), 0.25); drawText(mxLeft, py(v) + 2, 6.5, false, `${v}%`); }
        weekly.forEach((v, k) => drawRect(px(k) + 0.5, y0 + h - (v / mx) * h * 0.4, w / n - 1, (v / mx) * h * 0.4, 0.82));
        cumulative.forEach((v, k) => drawLine(px(k), py(k ? cumulative[k - 1] : 0), px(k + 1), py(v), 1.4));
        const step = Math.max(1, Math.ceil(n / 24));
        for (let k = 1; k <= n; k++) if (k % step === 0 || k === 1) { const s = String(k); drawText(px(k - 0.5) - textWidth(s, 6, false) / 2, y0 + h + 8, 6, false, s); }
        y += CURVE_H;
      }
      if (model.summaryRows?.length) {
        y += 5;
        const boxW = Math.min(contentW, 250);
        const boxX = mxLeft + contentW - boxW;
        for (const sr of model.summaryRows) {
          const rh = linePt + 3;
          if (sr.bold) drawRect(boxX, y, boxW, rh, 0.92);
          drawText(boxX + 4, y + fontPt + 1, fontPt, Boolean(sr.bold), sr.label);
          const vw = textWidth(sr.value, fontPt, Boolean(sr.bold));
          drawText(boxX + boxW - 4 - vw, y + fontPt + 1, fontPt, Boolean(sr.bold), sr.value);
          drawLine(boxX, y + rh, boxX + boxW, y + rh, 0.4);
          y += rh;
        }
      }
      if (model.terbilangText) {
        y += 6;
        const lines = wrapTextLines(`Terbilang: ${model.terbilangText}`, contentW - 8, fontPt, true);
        const bh = lines.length * linePt + 6;
        drawRect(mxLeft, y, contentW, bh, 0.95);
        lines.forEach((ln, li) => drawText(mxLeft + 4, y + (li + 1) * linePt, fontPt, true, ln));
        y += bh;
      }
      if (model.signatureBlocks?.length) {
        y += 14;
        const cols = model.signatureBlocks.length;
        const sw = contentW / cols;
        model.signatureBlocks.forEach((sb, si) => {
          const sx = mxLeft + si * sw;
          const rw = textWidth(sb.role, fontPt, false);
          drawText(sx + (sw - rw) / 2, y + fontPt, fontPt, false, sb.role);
          const nw = textWidth(sb.name, fontPt, true);
          drawText(sx + (sw - nw) / 2, y + fontPt + 42, fontPt, true, sb.name);
          if (sb.title) {
            const tw = textWidth(sb.title, 7, false);
            drawText(sx + (sw - tw) / 2, y + fontPt + 52, 7, false, sb.title);
          }
        });
      }
    }

    // 5. Footer & Penomoran Halaman
    const footerY = hPt - Math.max(12, Math.min(myBottom * 0.55, (setup.footerMm || 10) * PT_PER_MM));
    drawLine(mxLeft, footerY - 8, mxLeft + contentW, footerY - 8, 0.35);
    if (setup.footerText) {
      drawText(mxLeft, footerY, 6.8, false, setup.footerText);
    }
    if (setup.showPageNumbers) {
      const pLabel = `Halaman ${pg.pageNumber} dari ${pg.totalPages}`;
      const pw = textWidth(pLabel, 6.8, false);
      drawText(mxLeft + contentW - pw, footerY, 6.8, false, pLabel);
    }

    drawn.push({ page: pg, wPt, hPt, ops });
  }
  return drawn;
}

/** PDF multi-halaman dengan ukuran kertas & margin jilid presisi. */
export function buildBookbindingPdfBytes(model: PrintableDocModel, setup: DocumentPageSetup): { bytes: Uint8Array; pageCount: number; pages: PaginatedPage[] } {
  const drawn = drawDocument(model, setup);
  const pages = drawn.map((d) => d.page);
  const f = (n: number) => (Math.round(n * 100) / 100).toString();
  const pageOpsList = drawn.map(({ wPt, hPt, ops }) => ({ wPt, hPt, ops: ops.map((o) =>
    o.t === "text" ? `BT /${o.bold ? "F2" : "F1"} ${f(o.size)} Tf ${f(o.x)} ${f(hPt - o.y)} Td ${pdfTextString(o.s)} Tj ET`
    : o.t === "line" ? `${f(o.w)} w 0.25 G ${f(o.x1)} ${f(hPt - o.y1)} m ${f(o.x2)} ${f(hPt - o.y2)} l S`
    : `q ${f(o.gray)} g ${f(o.x)} ${f(hPt - o.y - o.h)} ${f(o.w)} ${f(o.h)} re f Q`) }));

  // Serialisasi PDF 1.4 standar (F1 = Helvetica, F2 = Helvetica-Bold)
  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const fontReg = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const fontBold = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pagesPlaceholder = addObj(""); // akan diisi sesudah objek halaman dibuat
  const pageIds: number[] = [];

  for (const po of pageOpsList) {
    const stream = po.ops.join("\n");
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesPlaceholder} 0 R /MediaBox [0 0 ${f(po.wPt)} ${f(po.hPt)}] /Resources << /Font << /F1 ${fontReg} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }
  objects[pagesPlaceholder - 1] = `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] >>`;
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholder} 0 R >>`);

  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((body, idx) => {
    offsets.push(out.length);
    out += `${idx + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  const enc = new TextEncoder();
  return { bytes: enc.encode(out), pageCount: pages.length, pages };
}
