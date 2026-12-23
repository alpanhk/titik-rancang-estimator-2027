// O6 MultiEkspor — PDF offline dengan daftar isi dan bookmark.
//
// Memakai modul offline yang ada: pembungkusan teks & lebar Helvetica dari
// ./printPdf (textWidth/wrapTextLines) dan ukuran kertas dari ./exportFiles.
// Tata letak di sini milik O6 karena PDF bawaan tidak punya outline/bookmark.
//
// Aturan penting:
// - Tidak ada halaman kosong: halaman baru hanya dibuat bila ada isi yang akan
//   digambar; halaman tanpa isi di ekor dibuang.
// - Footer (judul pendek + "Halaman i / n") dipasang sesudah tata letak.
// - Nomor halaman daftar isi = halaman bookmark sebenarnya (dihitung iteratif
//   sampai stabil, bukan ditebak).
// - Angka RAB dari jalur kanonis per sheet (totalsOf); tidak dikarang.
//   Total resmi = bulat kanonis; dasar (totalAkhir) dan selisih pembulatan
//   ditampilkan terpisah, terbilang mengikuti bulat.
// - Jalur langsung buildMultiPdf/buildBuildingPdfs menolak SELURUH ekspor
//   (assertExportable) bila lembar dalam lingkup pilihan hilang/tidak dapat
//   dihitung kanonis; lembar di luar lingkup tidak menahan.
import { rp, terbilang } from "@/core/format";
import { compute } from "@/domain/compute";
import type { CanonicalTotals } from "@/domain/catalogProject";
import {
  allocationFactor,
  assertExportable,
  buildingGroups,
  multiOf,
  sheetsForScope,
  totalsOf,
  type SheetRef,
} from "@/domain/multiO6model";
import type { Project } from "@/domain/types";
import { paperDimsMm, type PaperOpts } from "./exportFiles";
import { pdfTextString, textWidth, wrapTextLines } from "./printPdf";

const PT_PER_MM = 72 / 25.4;
const MARGIN_X_MM = 10;
const MARGIN_Y_MM = 12;

// ===================== blok dokumen =====================
export interface O6Column {
  label: string;
  width?: number;
  align?: "left" | "right" | "center";
}
export type O6Row = (string | number | null)[];
export type O6Block =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  | { kind: "meta"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "notice"; text: string }
  | { kind: "table"; columns: O6Column[]; rows: O6Row[]; foot?: O6Row[] }
  | { kind: "tocLine"; title: string; page: number; level: number };

export interface O6Section {
  key: string;
  /** Ada = heading + bookmark + entri daftar isi. */
  title?: string;
  level?: number;
  blocks: O6Block[];
}

export interface PdfBookmark {
  title: string;
  page: number;
  level: number;
}

export interface MultiPdfResult {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
  bookmarks: PdfBookmark[];
  tocPages: number;
  sheetCount: number;
}

export interface BuildingPdf {
  id: string;
  name: string;
  fileName: string;
  bytes: Uint8Array;
  pageCount: number;
  bookmarks: PdfBookmark[];
  sheetCount: number;
}

// ===================== tata letak =====================
interface PdfPage {
  w: number;
  h: number;
  ops: string[];
}

const num = (n: number): string => (Math.round(n * 100) / 100).toString();

function fitOneLine(s: string, maxWidth: number, size: number, bold = false): string {
  const src = String(s ?? "").replace(/\s+/g, " ").trim();
  if (textWidth(src, size, bold) <= maxWidth) return src;
  let out = src;
  while (out.length > 1 && textWidth(`${out}...`, size, bold) > maxWidth) out = out.slice(0, -1);
  return `${out.trimEnd()}...`;
}

interface Bm {
  title: string;
  level: number;
  page: number;
}

class PdfLayout {
  pages: PdfPage[] = [];
  page: PdfPage | null = null;
  y = 0;
  bookmarks: Bm[] = [];
  constructor(public w: number, public h: number, public runningTitle: string) {}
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
  newPage(): void {
    this.page = { w: this.w, h: this.h, ops: [] };
    this.pages.push(this.page);
    this.y = this.my;
    if (this.pages.length > 1) {
      this.text(this.mx, 7 * PT_PER_MM, 7, false, this.runningTitle);
      this.line(this.mx, 9 * PT_PER_MM, this.w - this.mx, 9 * PT_PER_MM, 0.4);
    }
  }
  /** Jamin ruang; halaman baru hanya bila halaman sekarang sudah berisi (tanpa halaman kosong). */
  ensure(height: number): boolean {
    if (!this.page) {
      this.newPage();
      return true;
    }
    if (this.y + height > this.bottom && this.page.ops.length > 0) {
      this.newPage();
      return true;
    }
    return false;
  }
  bookmark(key: string, title: string, level: number): void {
    void key;
    if (!this.page) this.newPage();
    this.bookmarks.push({ title, level, page: this.pages.length });
  }
  text(x: number, yTop: number, size: number, bold: boolean, s: string): void {
    if (!s || !this.page) return;
    this.page.ops.push(`BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(this.h - yTop)} Td ${pdfTextString(s)} Tj ET`);
  }
  line(x1: number, y1: number, x2: number, y2: number, width = 0.5): void {
    if (!this.page) return;
    this.page.ops.push(`${num(width)} w 0 G ${num(x1)} ${num(this.h - y1)} m ${num(x2)} ${num(this.h - y2)} l S`);
  }
  rect(x: number, yTop: number, w: number, h: number, gray: number): void {
    if (!this.page) return;
    this.page.ops.push(`q ${num(gray)} g ${num(x)} ${num(this.h - yTop - h)} ${num(w)} ${num(h)} re f Q`);
  }
  heading(text: string, size: number, bm?: { title: string; level: number }): void {
    this.ensure(size * 2 + 10);
    if (bm) this.bookmark("", bm.title, bm.level);
    this.y += 6;
    this.text(this.mx, this.y + size, size, true, text);
    this.y += size * 1.5;
  }
  para(text: string, size = 8.5): void {
    for (const line of wrapTextLines(text, this.contentW, size)) {
      this.ensure(size * 1.4);
      this.text(this.mx, this.y + size, size, false, line);
      this.y += size * 1.4;
    }
  }
  tocLine(title: string, page: number, level: number, size = 9): void {
    this.ensure(size * 1.6);
    const indent = level > 0 ? 14 : 0;
    const maxTitle = this.contentW - indent - 44;
    const t = fitOneLine(title, maxTitle, size, level === 0);
    this.text(this.mx + indent, this.y + size, size, level === 0, t);
    const ps = String(page);
    this.text(this.w - this.mx - textWidth(ps, size), this.y + size, size, false, ps);
    this.y += size * 1.6;
  }
  table(columns: O6Column[], rows: O6Row[], foot?: O6Row[], size = 7.5): void {
    const widths = resolveWidths(columns, rows, foot, this.contentW, size);
    const lineH = size * 1.3;
    const drawHeader = () => {
      if (!columns.some((c) => c.label)) return;
      this.ensure(lineH + 4);
      this.segments(
        columns.map((c, i) => fitOneLine(c.label, Math.max(8, widths[i] - 4), size, true)),
        widths, size, true, lineH,
      );
    };
    drawHeader();
    for (const r of rows) this.tableRow(r, columns, widths, size, false, lineH, drawHeader);
    for (const r of foot ?? []) this.tableRow(r, columns, widths, size, true, lineH, drawHeader);
    this.y += 4;
  }
  private tableRow(row: O6Row, columns: O6Column[], widths: number[], size: number, bold: boolean, lineH: number, repeatHeader: () => void): void {
    const cells = widths.map((_, i) => String(row[i] ?? ""));
    const wrapped = widths.map((w, i) => wrapTextLines(cells[i], Math.max(8, w - 4), size, bold));
    const maxLines = Math.max(1, ...wrapped.map((l) => l.length));
    let start = 0;
    while (start < maxLines) {
      const avail = this.bottom - this.y;
      let fit = Math.floor((avail - 4) / lineH);
      if (fit < 1) {
        if (this.page && this.page.ops.length > 0) {
          this.newPage();
          repeatHeader();
          continue;
        }
        fit = Math.max(1, Math.floor((this.bottom - this.my - 4) / lineH));
      }
      const take = Math.min(maxLines - start, fit);
      const segH = take * lineH + 4;
      if (bold) this.rect(this.mx, this.y, widths.reduce((a, b) => a + b, 0), segH, 0.92);
      let x = this.mx;
      for (let i = 0; i < widths.length; i++) {
        const w = widths[i];
        this.line(x, this.y, x + w, this.y);
        this.line(x, this.y + segH, x + w, this.y + segH);
        this.line(x, this.y, x, this.y + segH);
        this.line(x + w, this.y, x + w, this.y + segH);
        const lines = wrapped[i] ?? [];
        for (let li = start; li < Math.min(start + take, lines.length); li++) {
          const s = lines[li];
          const tw = textWidth(s, size, bold);
          const align = columns[i]?.align ?? "left";
          const tx = align === "right" ? x + w - 2 - tw : align === "center" ? x + (w - tw) / 2 : x + 2;
          this.text(tx, this.y + 2 + (li - start) * lineH + size, size, bold, s);
        }
        x += w;
      }
      this.y += segH;
      start += take;
      if (start < maxLines) {
        if (this.page && this.page.ops.length > 0) {
          this.newPage();
          repeatHeader();
        }
      }
    }
  }
  /** Satu baris sel tanpa pemecahan (dipakai header tabel). */
  private segments(texts: string[], widths: number[], size: number, bold: boolean, lineH: number): void {
    const segH = lineH + 4;
    if (bold) this.rect(this.mx, this.y, widths.reduce((a, b) => a + b, 0), segH, 0.92);
    let x = this.mx;
    for (let i = 0; i < widths.length; i++) {
      const w = widths[i];
      this.line(x, this.y, x + w, this.y);
      this.line(x, this.y + segH, x + w, this.y + segH);
      this.line(x, this.y, x, this.y + segH);
      this.line(x + w, this.y, x + w, this.y + segH);
      this.text(x + 2, this.y + 2 + size, size, bold, texts[i] ?? "");
      x += w;
    }
    this.y += segH;
  }
  footer(note: string | undefined): void {
    const total = this.pages.length;
    this.pages.forEach((p, i) => {
      const right = `Halaman ${i + 1} / ${total}`;
      p.ops.push(`BT /F1 7 Tf ${num(p.w - this.mx - textWidth(right, 7))} ${num(6 * PT_PER_MM)} Td ${pdfTextString(right)} Tj ET`);
      if (note) p.ops.push(`BT /F1 7 Tf ${num(this.mx)} ${num(6 * PT_PER_MM)} Td ${pdfTextString(note)} Tj ET`);
    });
  }
  trimEmptyTrailing(): void {
    while (this.pages.length > 1 && this.pages[this.pages.length - 1].ops.length === 0) this.pages.pop();
  }
}

function resolveWidths(columns: O6Column[], rows: O6Row[], foot: O6Row[] | undefined, avail: number, size: number): number[] {
  void size;
  const n = Math.max(1, columns.length, ...rows.map((r) => r.length), ...(foot ?? []).map((r) => r.length));
  const cols = Array.from({ length: n }, (_, i) => columns[i] ?? { label: "" });
  const weights = cols.map((c, i) => {
    if (c.width && isFinite(c.width) && c.width > 0) return c.width;
    const lens = [c.label, ...rows.map((r) => String(r[i] ?? "")), ...(foot ?? []).map((r) => String(r[i] ?? ""))].map((s) => s.length);
    const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length);
    return Math.max(0.6, Math.min(2.4, Math.sqrt(Math.max(1, avg)) / 2));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => (w / sum) * avail);
}

// ===================== perakitan PDF =====================
interface OutlineNode {
  title: string;
  page: number;
  children: OutlineNode[];
  id?: number;
  parentId?: number;
  prevId?: number;
  nextId?: number;
  firstId?: number;
  lastId?: number;
}

function outlineTree(bookmarks: PdfBookmark[]): OutlineNode[] {
  const roots: OutlineNode[] = [];
  const stack: { node: OutlineNode; level: number }[] = [];
  for (const b of bookmarks) {
    const node: OutlineNode = { title: b.title, page: b.page, children: [] };
    while (stack.length && stack[stack.length - 1].level >= b.level) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ node, level: b.level });
  }
  return roots;
}

function buildBytes(pages: PdfPage[], bookmarks: PdfBookmark[]): Uint8Array {
  const n = pages.length;
  const pageId = (i: number) => 3 + i * 2;
  const contentId = (i: number) => 4 + i * 2;
  const font1 = 3 + n * 2;
  const font2 = font1 + 1;
  let nextId = font2 + 1;
  const outlineRootId = nextId++;
  const roots = outlineTree(bookmarks);
  const assign = (nodes: OutlineNode[], parentId: number | null): void => {
    for (const node of nodes) {
      node.id = nextId++;
      if (parentId !== null) node.parentId = parentId;
    }
    nodes.forEach((node, i) => {
      if (i > 0) node.prevId = nodes[i - 1].id;
      if (i < nodes.length - 1) node.nextId = nodes[i + 1].id;
    });
    for (const node of nodes) {
      if (!node.children.length) continue;
      assign(node.children, node.id!);
      node.firstId = node.children[0].id;
      node.lastId = node.children[node.children.length - 1].id;
    }
  };
  assign(roots, outlineRootId);
  const totalBookmarks = bookmarks.length;

  const objects: string[] = [];
  objects[1] = `<< /Type /Catalog /Pages 2 0 R${roots.length ? ` /Outlines ${outlineRootId} 0 R /PageMode /UseOutlines` : ""} >>`;
  objects[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${n} >>`;
  pages.forEach((p, i) => {
    objects[pageId(i)] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.w)} ${num(p.h)}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> >> /Contents ${contentId(i)} 0 R >>`;
    const stream = p.ops.join("\n");
    objects[contentId(i)] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  objects[font1] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[font2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  objects[outlineRootId] = roots.length
    ? `<< /Type /Outlines /First ${roots[0].id} 0 R /Last ${roots[roots.length - 1].id} 0 R /Count ${totalBookmarks} >>`
    : "<< /Type /Outlines /Count 0 >>";
  const writeNode = (node: OutlineNode): void => {
    const bits = [
      `/Title ${pdfTextString(node.title)}`,
      node.parentId !== undefined ? `/Parent ${node.parentId} 0 R` : "",
      `/Dest [${pageId(node.page - 1)} 0 R /XYZ null null null]`,
      node.prevId !== undefined ? `/Prev ${node.prevId} 0 R` : "",
      node.nextId !== undefined ? `/Next ${node.nextId} 0 R` : "",
      node.firstId !== undefined ? `/First ${node.firstId} 0 R /Last ${node.lastId} 0 R /Count ${node.children.length}` : "",
    ].filter(Boolean);
    objects[node.id!] = `<< ${bits.join(" ")} >>`;
    node.children.forEach(writeNode);
  };
  roots.forEach(writeNode);

  let out = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets: number[] = [];
  for (let i = 1; i < objects.length; i++) {
    offsets[i] = out.length;
    out += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i++) out += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (ch) => ch.charCodeAt(0) & 0xff);
}

// ===================== dokumen =====================
function drawSection(L: PdfLayout, sec: O6Section): void {
  if (sec.title) {
    const size = (sec.level ?? 0) === 0 ? 12 : 10;
    L.heading(sec.title, size, { title: sec.title, level: sec.level ?? 0 });
  }
  for (const b of sec.blocks) {
    if (b.kind === "title") {
      L.ensure(34);
      L.y += 4;
      L.text(L.mx, L.y + 16, 16, true, b.text);
      L.y += 22;
    } else if (b.kind === "subtitle") {
      L.ensure(18);
      L.text(L.mx, L.y + 11, 11, false, b.text);
      L.y += 15;
    } else if (b.kind === "meta") {
      L.ensure(11);
      L.text(L.mx, L.y + 7.5, 7.5, false, b.text);
      L.y += 9.5;
    } else if (b.kind === "heading") {
      L.heading(b.text, 9.5);
    } else if (b.kind === "para") {
      L.para(b.text);
    } else if (b.kind === "notice") {
      L.para(b.text, 7.5);
    } else if (b.kind === "tocLine") {
      L.tocLine(b.title, b.page, b.level);
    } else if (b.kind === "table") {
      L.table(b.columns, b.rows, b.foot);
    }
  }
}

function layoutAll(sections: O6Section[], w: number, h: number, runningTitle: string): PdfLayout {
  const L = new PdfLayout(w, h, runningTitle);
  L.newPage();
  for (const sec of sections) drawSection(L, sec);
  L.trimEmptyTrailing();
  return L;
}

/** Tata letak dengan TOC opsional di depan; tocPages dihitung tepat setelah TOC digambar. */
function layoutWithToc(toc: O6Section | null, sections: O6Section[], w: number, h: number, runningTitle: string): { L: PdfLayout; tocPages: number } {
  const L = new PdfLayout(w, h, runningTitle);
  L.newPage();
  let tocPages = 0;
  if (toc) {
    drawSection(L, toc);
    tocPages = L.pages.length;
    L.newPage(); // daftar isi selalu punya halaman sendiri
  }
  for (const sec of sections) drawSection(L, sec);
  L.trimEmptyTrailing();
  return { L, tocPages };
}

function paperOf(opts?: PaperOpts): { w: number; h: number } {
  const [pw, ph] = paperDimsMm(opts);
  const landscape = String(opts?.orient ?? "").toLowerCase() === "landscape";
  const w = (landscape ? Math.max(pw, ph) : Math.min(pw, ph)) * PT_PER_MM;
  const h = (landscape ? Math.min(pw, ph) : Math.max(pw, ph)) * PT_PER_MM;
  return { w, h };
}

function tocSection(entries: { title: string; level: number }[], pagesOf: (i: number) => number): O6Section {
  return {
    key: "__toc",
    blocks: [
      { kind: "heading", text: "Daftar Isi" },
      ...entries.map((e, i) => ({ kind: "tocLine" as const, title: e.title, page: pagesOf(i), level: e.level })),
    ],
  };
}

interface RenderedPdf {
  bytes: Uint8Array;
  pageCount: number;
  bookmarks: PdfBookmark[];
  tocPages: number;
}

function renderDocument(sections: O6Section[], title: string, opts?: PaperOpts): RenderedPdf {
  const { w, h } = paperOf(opts);
  const entries = sections.filter((s) => s.title).map((s) => ({ title: s.title!, level: s.level ?? 0 }));
  const withToc = entries.length > 1;
  const base = layoutWithToc(null, sections, w, h, title);
  let out = { L: base.L, tocPages: 0 };
  if (withToc) {
    // Iterasi: nomor daftar isi = halaman bookmark nyata; menambah halaman TOC
    // menggeser isi, jadi diulang sampai stabil (monoton naik, selalu konvergen).
    let guess = base.L.bookmarks.map((b) => b.page);
    for (let iter = 0; iter < 10; iter++) {
      const toc = tocSection(entries, (i) => guess[i] ?? 1);
      const next = layoutWithToc(toc, sections, w, h, title);
      const actual = next.L.bookmarks.map((b) => b.page);
      out = next;
      if (actual.length === guess.length && actual.every((v, i) => v === guess[i])) break;
      guess = actual;
    }
  }
  out.L.footer(title);
  const bookmarks = out.L.bookmarks.map((b) => ({ title: b.title, page: b.page, level: b.level }));
  return { bytes: buildBytes(out.L.pages, bookmarks), pageCount: out.L.pages.length, bookmarks, tocPages: out.tocPages };
}

// ===================== isi proyek =====================
function fmt(n: number): string {
  return rp(n);
}

function sheetBlocks(ref: SheetRef, t: CanonicalTotals | null): O6Block[] {
  const p = ref.project;
  const blocks: O6Block[] = [];
  const meta = [
    `Lokasi: ${(ref.lokasi?.name ?? p.info.lokasi) || "\u2014"}`,
    `Area: ${ref.area || "\u2014"}`,
    ref.locked ? "Status: TERKUNCI" : ref.active ? "Status: sheet aktif" : "Status: sheet nonaktif",
    `Pemilik: ${p.info.pemilik || "\u2014"}`,
    `Sumber harga: ${p.info.sumberHarga || "\u2014"} \u00b7 Acuan: ${p.info.acuan || "\u2014"}`,
  ].join(" \u00b7 ");
  blocks.push({ kind: "meta", text: meta });
  const factor = t ? allocationFactor(t) : 1;
  if (t) {
    blocks.push({
      kind: "table",
      columns: [{ label: "Ringkasan", width: 2 }, { label: "Nilai (Rp)", width: 1.4, align: "right" }],
      rows: [
        ["Jumlah sebelum PPN", fmt(t.summary.a)],
        ["NONPPN", fmt(t.summary.x)],
        ["DPP", fmt(t.summary.dpp)],
        [`PPN ${t.summary.ppnRate}%`, fmt(t.summary.pajak)],
        ["Total sebelum pembulatan", fmt(t.summary.totalAkhir)],
        ["Pembulatan (selisih)", fmt(t.summary.pembulatan)],
        ["Total resmi setelah pembulatan (Dibulatkan)", fmt(t.summary.bulat)],
      ],
    });
    blocks.push({ kind: "notice", text: `Dasar sebelum pembulatan dan selisih ditampilkan terpisah; total resmi = dasar + selisih. Terbilang: ${terbilang(t.summary.bulat)}.` });
  } else {
    // Hanya pertahanan lapis kedua: jalur ekspor resmi sudah menolak lembar
    // tanpa total kanonis lewat assertExportable sebelum rendering.
    blocks.push({ kind: "notice", text: "Total kanonis tidak tersedia untuk RAB ini \u2014 angka tidak dikarang; rincian baris tetap ditampilkan." });
  }
  const c = compute(p);
  let missingPrice = 0;
  const rows: O6Row[] = c.rows.map((r) => {
    const cr = t?.byId.get(r.id);
    if (r.type === "group") {
      const kids = c.rows.filter((x) => x.parent === r.id);
      const amount = kids.reduce((s, k) => s + rowAmount(k.id, c, t, factor), 0);
      return [r.no, `${"  ".repeat(r.level)}${r.name}`, "", "", "", fmt(amount)];
    }
    const qty = cr?.qty ?? r.volume;
    const price = (cr?.hsp ?? r.price) * factor;
    if (!(price > 0) && qty > 0) missingPrice += 1;
    return [r.path, `${"  ".repeat(r.level)}${r.name}`, r.unit, qty ? String(qty) : "", price > 0 ? fmt(price) : "\u2014", fmt(qty * price)];
  });
  if (missingPrice) blocks.push({ kind: "notice", text: `${missingPrice} baris pekerjaan belum punya harga satuan \u2014 harga ditampilkan "\u2014" dan TIDAK diisi nol."` });
  blocks.push({
    kind: "table",
    columns: [
      { label: "No", width: 0.8 },
      { label: "Uraian", width: 3.4 },
      { label: "Sat", width: 0.7 },
      { label: "Volume", width: 0.9, align: "right" },
      { label: "Harga", width: 1.4, align: "right" },
      { label: "Jumlah", width: 1.6, align: "right" },
    ],
    rows,
  });
  return blocks;
}

function rowAmount(id: string, c: ReturnType<typeof compute>, t: CanonicalTotals | null, factor: number): number {
  const r = c.byId.get(id);
  if (!r) return 0;
  if (r.type === "group") return c.rows.filter((x) => x.parent === id).reduce((s, k) => s + rowAmount(k.id, c, t, factor), 0);
  const cr = t?.byId.get(id);
  return (cr?.qty ?? r.volume) * ((cr?.hsp ?? r.price) * factor);
}

function readTotals(ref: SheetRef): CanonicalTotals | null {
  return totalsOf(ref.project);
}

function coverBlocks(p: Project, refs: SheetRef[], groups: { name: string; refs: SheetRef[] }[]): O6Block[] {
  const blocks: O6Block[] = [
    { kind: "title", text: "LAPORAN MULTI RAB" },
    { kind: "subtitle", text: p.info.name || p.id },
    { kind: "meta", text: `Lokasi: ${p.info.lokasi || "\u2014"} \u00b7 Tahun: ${p.info.tahun} \u00b7 Pemilik: ${p.info.pemilik || "\u2014"}` },
    { kind: "meta", text: `${refs.length} RAB \u00b7 ${groups.length} gedung/kelompok \u00b7 dibuat ${new Date().toISOString().slice(0, 16).replace("T", " ")}` },
  ];
  const rows: O6Row[] = [];
  let dasar = 0;
  let ppn = 0;
  let basis = 0;
  let pembulatan = 0;
  let total = 0;
  for (const g of groups) {
    let gDasar = 0;
    let gPpn = 0;
    let gBasis = 0;
    let gPembulatan = 0;
    let gTotal = 0;
    for (const r of g.refs) {
      const t = readTotals(r);
      if (!t) continue;
      gDasar += t.summary.a;
      gPpn += t.summary.pajak;
      gBasis += t.summary.totalAkhir;
      gPembulatan += t.summary.pembulatan;
      gTotal += t.summary.bulat;
    }
    dasar += gDasar;
    ppn += gPpn;
    basis += gBasis;
    pembulatan += gPembulatan;
    total += gTotal;
    rows.push([g.name, g.refs.length, fmt(gDasar), fmt(gPpn), fmt(gBasis), fmt(gPembulatan), fmt(gTotal)]);
  }
  blocks.push({
    kind: "table",
    columns: [
      { label: "Gedung / kelompok", width: 2.2 },
      { label: "RAB", width: 0.5, align: "right" },
      { label: "Jumlah", width: 1.2, align: "right" },
      { label: "PPN", width: 1, align: "right" },
      { label: "Sebelum pembulatan", width: 1.3, align: "right" },
      { label: "Pembulatan", width: 1, align: "right" },
      { label: "Total resmi", width: 1.3, align: "right" },
    ],
    rows,
    foot: [["TOTAL (tiap RAB sekali)", refs.length, fmt(dasar), fmt(ppn), fmt(basis), fmt(pembulatan), fmt(total)]],
  });
  blocks.push({ kind: "notice", text: `Angka dari mesin kanonis per RAB; tiap sheet dihitung sekali. Total resmi = sebelum pembulatan + selisih pembulatan (tidak ada pembulatan per baris). Terbilang total resmi: ${terbilang(total)}. Rincian dan tautan ada di daftar isi.` });
  return blocks;
}

function sectionsFor(p: Project, refs: SheetRef[], groups: { id: string; name: string; refs: SheetRef[] }[]): O6Section[] {
  const sections: O6Section[] = [{ key: "__cover", blocks: coverBlocks(p, refs, groups) }];
  const multi = !!multiOf(p);
  for (const g of groups) {
    if (multi) {
      sections.push({
        key: `G:${g.id}`,
        title: g.name,
        level: 0,
        blocks: [{ kind: "meta", text: `${g.refs.length} RAB dalam kelompok ini` }],
      });
    }
    for (const ref of g.refs) {
      const t = readTotals(ref);
      const title = multi ? ref.title : p.info.name || ref.title;
      sections.push({ key: `S:${ref.node?.id ?? "__root"}`, title, level: multi ? 1 : 0, blocks: sheetBlocks(ref, t) });
    }
  }
  return sections;
}

const fileSafe = (s: string): string => String(s || "Proyek").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim() || "Proyek";

/**
 * PDF gabungan untuk satu lingkup: daftar isi (bila >1 bagian), bookmark
 * bertingkat, footer bernomor, tanpa halaman kosong.
 */
export function buildMultiPdf(p: Project, scopeId = "semua", opts?: PaperOpts): MultiPdfResult {
  const refs = sheetsForScope(p, scopeId);
  // assertExportable lebih dulu: bila satu-satunya RAB dalam lingkup hilang
  // dari pohon, refs kosong — penahannya harus menyebut lembar itu (intended
  // node), bukan berhenti pada pesan lingkup kosong yang generik.
  assertExportable(p, refs, scopeId);
  if (!refs.length) throw new Error(`Tidak ada RAB dalam lingkup "${scopeId || "semua"}" \u2014 PDF dibatalkan.`);
  const groups = buildingGroups(p, scopeId);
  const title = `Multi RAB - ${p.info.name || p.id}`;
  const r = renderDocument(sectionsFor(p, refs, groups), title, opts);
  return { bytes: r.bytes, fileName: `${fileSafe(title)}.pdf`, pageCount: r.pageCount, bookmarks: r.bookmarks, tocPages: r.tocPages, sheetCount: refs.length };
}

/** Satu PDF per gedung/kelompok (berisi hanya RAB kelompok itu). onlyId = satu kelompok saja. */
export function buildBuildingPdfs(p: Project, scopeId = "semua", onlyId?: string): BuildingPdf[] {
  const groups = buildingGroups(p, scopeId).filter((g) => !onlyId || g.id === onlyId);
  // Validasi intended node SEMUA kelompok yang diminta SEBELUM satu pun PDF
  // dirender. buildingGroups hanya memuat kelompok yang masih punya refs,
  // sehingga kelompok yang satu-satunya RAB-nya hilang dari pohon tidak ada
  // di `groups` — memvalidasi `groups` saja akan melewatkannya diam-diam dan
  // mengembalikan daftar parsial/kosong. assertExportable memeriksa intended
  // node lingkup (bukan hanya refs yang berhasil dimuat), jadi:
  // - tanpa onlyId: validasi seluruh lingkup, termasuk kelompok kosong itu;
  // - dengan onlyId: validasi kelompok itu dengan refs-nya (atau [] bila
  //   kelompoknya kosong/tidak terdaftar di `groups`) dibatasi ke onlyGroupId
  //   tersebut, sehingga node hilang di gedung yang diminta menahan dan
  //   menyebut lembarnya, sedangkan gedung lain di luar onlyId tidak menahan.
  // onlyId yang memang tidak dimaksudkan lingkup tidak menghasilkan penahan
  // dan panggilan tetap mengembalikan daftar kosong (gedung tidak ditemukan).
  if (onlyId) {
    assertExportable(p, groups[0]?.refs ?? [], scopeId, onlyId);
  } else {
    assertExportable(p, sheetsForScope(p, scopeId), scopeId);
    for (const g of groups) assertExportable(p, g.refs, scopeId, g.id);
  }
  return groups.map((g) => {
    const title = `RAB ${g.name} - ${p.info.name || p.id}`;
    const r = renderDocument(sectionsFor(p, g.refs, [g]), title);
    return {
      id: g.id,
      name: g.name,
      fileName: `${fileSafe(title)}.pdf`,
      bytes: r.bytes,
      pageCount: r.pageCount,
      bookmarks: r.bookmarks,
      sheetCount: g.refs.length,
    };
  });
}
