// Modul PDF offline L6/A15: menulis berkas PDF laporan sungguhan tanpa jaringan,
// tanpa printer dan tanpa dialog global. Dipakai jalur "Simpan PDF" desktop
// (Tauri next_pdf_save) maupun unduhan browser. Tata letak tabel dipaginasi,
// header tabel diulang, dan teks tidak pernah dipotong: kata panjang dipecah
// per karakter bila perlu sehingga seluruh nilai tetap terbaca.
import { getInvoke } from "@/adapters/desktop";
import { choosePrintOrientation, paperDimsMm, type PaperOpts } from "./exportFiles";

const PT_PER_MM = 72 / 25.4;
const MARGIN_X_MM = 10;
const MARGIN_Y_MM = 12;

export type PdfAlign = "left" | "right" | "center";
export interface PdfColumn {
  label: string;
  /** Bobot/lebar relatif. Bila kosong dihitung dari panjang isi. */
  width?: number;
  align?: PdfAlign;
}
export interface PdfCell {
  text: string;
  align?: PdfAlign;
  bold?: boolean;
}
export interface PdfTable {
  columns: PdfColumn[];
  rows: PdfCell[][];
  foot?: PdfCell[][];
}
export type PdfBlock =
  | { kind: "title"; text: string }
  | { kind: "subtitle"; text: string }
  | { kind: "meta"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; text: string }
  | { kind: "notice"; text: string }
  | { kind: "table"; table: PdfTable };

export interface PdfInput extends PaperOpts {
  title: string;
  subtitle?: string;
  meta?: string[];
  blocks: PdfBlock[];
  /** Lebar isi nyata (px) untuk memilih potret/lanskap otomatis. */
  contentWidthPx?: number;
  footer?: string;
}

// ---------- lebar teks Helvetica (AFM ringkas; cukup untuk pembungkusan) ----------
const HELV_W: Record<string, number> = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333,
  "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278, ":": 278, ";": 278, "<": 584, "=": 584,
  ">": 584, "?": 556, "@": 1015, "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333, "{": 334,
  "|": 260, "}": 334, "~": 584,
};
const HELV_UPPER: Record<string, number> = { A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611 };
const HELV_LOWER: Record<string, number> = { a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500, y: 500, z: 500 };

function glyphWidth(ch: string): number {
  if (ch >= "0" && ch <= "9") return 556;
  const known = HELV_W[ch] ?? HELV_UPPER[ch] ?? HELV_LOWER[ch];
  if (known !== undefined) return known;
  const sub = WIN_ANSI_FALLBACK[ch.codePointAt(0) ?? 0];
  if (sub) return [...sub].reduce((w, c) => w + (HELV_W[c] ?? HELV_UPPER[c] ?? HELV_LOWER[c] ?? 556), 0);
  return 556;
}
/** Perkiraan lebar teks (pt) font Helvetica pada ukuran size. */
export function textWidth(s: string, size: number, bold = false): number {
  let w = 0;
  for (const ch of String(s)) w += glyphWidth(ch);
  const scale = size / 1000;
  return w * scale * (bold ? 1.05 : 1);
}
/** Bungkus teks ke baris <= maxWidth. Tidak memotong: token tanpa spasi
 *  dipecah per karakter sehingga seluruh nilai tetap ada. */
export function wrapTextLines(text: string, maxWidth: number, size: number, bold = false): string[] {
  const src = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!src) return [""];
  const limit = Math.max(6, maxWidth);
  const lines: string[] = [];
  let cur = "";
  const flush = () => { if (cur) { lines.push(cur); cur = ""; } };
  for (const word of src.split(" ")) {
    const test = cur ? `${cur} ${word}` : word;
    if (textWidth(test, size, bold) <= limit) { cur = test; continue; }
    flush();
    let rest = word;
    while (textWidth(rest, size, bold) > limit && rest.length > 1) {
      let i = 1;
      while (i < rest.length && textWidth(rest.slice(0, i + 1), size, bold) <= limit) i++;
      lines.push(rest.slice(0, i));
      rest = rest.slice(i);
    }
    cur = rest;
  }
  flush();
  return lines.length ? lines : [""];
}

// ---------- WinAnsi (cp1252) untuk font standar Helvetica ----------
const CP1252: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
  0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91,
  0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98,
  0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
};
/** Glyph di luar WinAnsi yang lazim muncul di laporan (matematika/panah/notasi).
 *  Diganti padanan ASCII terdekat agar dokumen tidak memuat "?"; lebar dihitung
 *  dari padanan yang sama sehingga pembungkusan tetap konsisten. */
const WIN_ANSI_FALLBACK: Record<number, string> = {
  0x00a0: " ", 0x2010: "-", 0x2011: "-", 0x2012: "-", 0x2212: "-",
  0x2190: "<", 0x2191: "^", 0x2192: ">", 0x2193: "v", 0x2194: "<>", 0x21c4: ">",
  0x0394: "D", 0x03a3: "S", 0x2229: "n", 0x2260: "!", 0x2264: "<", 0x2265: ">",
  0x22ee: ":", 0x22ef: "...", 0x2318: "Cmd",
};
function winAnsiByte(code: number): number | null {
  if (code >= 0xa0 && code <= 0xff) return code;
  return CP1252[code] ?? null;
}
/** Teks aman untuk string PDF Helvetica/WinAnsi; karakter tak terwakili memakai
 *  padanan ASCII, bukan "?" yang menyembunyikan makna. */
export function pdfTextString(s: string): string {
  let out = "(";
  const push = (chunk: string) => {
    for (const ch of chunk) {
      if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
      else if ((ch.codePointAt(0) ?? 0) >= 32 && (ch.codePointAt(0) ?? 0) <= 126) out += ch;
      else out += `\\${(ch.codePointAt(0) ?? 0x3f).toString(8).padStart(3, "0")}`;
    }
  };
  for (const ch of String(s ?? "")) {
    const code = ch.codePointAt(0) ?? 0x3f;
    if (ch === "(" || ch === ")" || ch === "\\") out += `\\${ch}`;
    else if (code >= 32 && code <= 126) out += ch;
    else {
      const byte = winAnsiByte(code);
      if (byte !== null) out += `\\${byte.toString(8).padStart(3, "0")}`;
      else push(WIN_ANSI_FALLBACK[code] ?? "?");
    }
  }
  return `${out})`;
}
function num(n: number): string {
  return (Math.round(n * 100) / 100).toString();
}

// ---------- tata letak halaman ----------
interface PdfPage { w: number; h: number; ops: string[] }

class PdfLayout {
  pages: PdfPage[] = [];
  page!: PdfPage;
  y = 0;
  constructor(public w: number, public h: number, public title: string) {}
  get marginX(): number { return MARGIN_X_MM * PT_PER_MM; }
  get marginY(): number { return MARGIN_Y_MM * PT_PER_MM; }
  get contentW(): number { return this.w - 2 * this.marginX; }
  get contentBottom(): number { return this.h - this.marginY; }
  newPage(): void {
    this.page = { w: this.w, h: this.h, ops: [] };
    this.pages.push(this.page);
    this.y = this.marginY;
    if (this.pages.length > 1) {
      this.text(this.marginX, 7 * PT_PER_MM, 7, false, this.title);
      this.line(this.marginX, 9 * PT_PER_MM, this.w - this.marginX, 9 * PT_PER_MM, 0.4);
    }
  }
  ensure(height: number): boolean {
    if (this.y + height > this.contentBottom) { this.newPage(); return true; }
    return false;
  }
  text(x: number, yTop: number, size: number, bold: boolean, s: string): void {
    if (!s) return;
    this.page.ops.push(`BT /${bold ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(this.h - yTop)} Td ${pdfTextString(s)} Tj ET`);
  }
  line(x1: number, y1Top: number, x2: number, y2Top: number, width = 0.5): void {
    this.page.ops.push(`${num(width)} w 0 G ${num(x1)} ${num(this.h - y1Top)} m ${num(x2)} ${num(this.h - y2Top)} l S`);
  }
  rect(x: number, yTop: number, w: number, h: number, gray: number): void {
    this.page.ops.push(`q ${num(gray)} g ${num(x)} ${num(this.h - yTop - h)} ${num(w)} ${num(h)} re f Q`);
  }
  heading(text: string): void {
    const size = 10;
    this.ensure(size * 1.5 + 6);
    this.y += 4;
    this.text(this.marginX, this.y + size, size, true, text);
    this.y += size * 1.5;
  }
  para(text: string, size = 8.5): void {
    for (const line of wrapTextLines(text, this.contentW, size)) {
      this.ensure(size * 1.4);
      this.text(this.marginX, this.y + size, size, false, line);
      this.y += size * 1.4;
    }
  }
  notice(text: string): void {
    this.para(text, 7.5);
  }
  table(t: PdfTable, size = 7.5): void {
    this.y += 3;
    const widths = resolveWidths(t, this.contentW, size);
    const drawHeader = () => {
      if (!t.columns.some((c) => c.label)) return;
      this.tableRow(t.columns.map((c) => ({ text: c.label, align: c.align, bold: true })), widths, size, true, false, drawHeader);
    };
    drawHeader();
    for (const r of t.rows) this.tableRow(r, widths, size, false, true, drawHeader);
    for (const r of t.foot ?? []) this.tableRow(r, widths, size, true, true, drawHeader);
    this.y += 4;
  }
  private tableRow(cells: PdfCell[], widths: number[], size: number, bold: boolean, repeatHeader: boolean, drawHeader: () => void): void {
    const wrapped = widths.map((w, i) => wrapTextLines(cells[i]?.text ?? "", Math.max(8, w - 4), size, bold || !!cells[i]?.bold));
    const maxLines = Math.max(1, ...wrapped.map((l) => l.length));
    const lineH = size * 1.3;
    let start = 0;
    while (start < maxLines) {
      const avail = this.contentBottom - this.y;
      const fit = Math.floor((avail - 4) / lineH);
      if (fit < 1) { this.newPage(); if (repeatHeader) drawHeader(); continue; }
      const take = Math.min(maxLines - start, fit);
      const segH = take * lineH + 4;
      if (bold) this.rect(this.marginX, this.y, widths.reduce((a, b) => a + b, 0), segH, 0.9);
      let x = this.marginX;
      for (let i = 0; i < widths.length; i++) {
        const w = widths[i];
        this.line(x, this.y, x + w, this.y);
        this.line(x, this.y + segH, x + w, this.y + segH);
        this.line(x, this.y, x, this.y + segH);
        this.line(x + w, this.y, x + w, this.y + segH);
        const lines = wrapped[i] ?? [];
        for (let li = start; li < Math.min(start + take, lines.length); li++) {
          const s = lines[li];
          const tw = textWidth(s, size, bold || !!cells[i]?.bold);
          const align = cells[i]?.align ?? "left";
          const tx = align === "right" ? x + w - 2 - tw : align === "center" ? x + (w - tw) / 2 : x + 2;
          this.text(tx, this.y + 2 + (li - start) * lineH + size, size, bold || !!cells[i]?.bold, s);
        }
        x += w;
      }
      this.y += segH;
      start += take;
      if (start < maxLines) { this.newPage(); if (repeatHeader) drawHeader(); }
    }
  }
  footer(note: string | undefined): void {
    const n = this.pages.length;
    this.pages.forEach((p, i) => {
      const right = `Halaman ${i + 1} / ${n}`;
      p.ops.push(`BT /F1 7 Tf ${num(p.w - this.marginX - textWidth(right, 7))} ${num(6 * PT_PER_MM)} Td ${pdfTextString(right)} Tj ET`);
      if (note) p.ops.push(`BT /F1 7 Tf ${num(this.marginX)} ${num(6 * PT_PER_MM)} Td ${pdfTextString(note)} Tj ET`);
    });
  }
}

/** Lebar kolom: bobot eksplisit atau dari panjang isi; minimum 18pt. */
function resolveWidths(t: PdfTable, avail: number, size: number): number[] {
  const n = Math.max(1, t.columns.length, ...t.rows.map((r) => r.length), ...(t.foot ?? []).map((r) => r.length));
  const cols = Array.from({ length: n }, (_, i) => t.columns[i] ?? { label: "" });
  const weights = cols.map((c, i) => {
    if (c.width && isFinite(c.width) && c.width > 0) return c.width;
    const lens = [c.label, ...t.rows.map((r) => r[i]?.text ?? ""), ...(t.foot ?? []).map((r) => r[i]?.text ?? "")].map((s) => String(s).length);
    const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length);
    return Math.max(0.6, Math.min(2.4, Math.sqrt(Math.max(1, avg)) / 2));
  });
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const widths = weights.map((w) => (w / sum) * avail);
  const min = Math.min(18, avail / n);
  let debt = widths.reduce((a, w) => a + Math.max(0, min - w), 0);
  if (debt > 0) {
    const donors = widths.map((w, i) => ({ i, spare: Math.max(0, w - min) })).filter((d) => d.spare > 0);
    const spare = donors.reduce((a, d) => a + d.spare, 0) || 1;
    for (const d of donors) widths[d.i] -= (d.spare / spare) * debt;
    widths.forEach((w, i) => { if (w < min) widths[i] = min; });
  }
  return widths.map((w) => Math.max(8, (w / widths.reduce((a, b) => a + b, 0)) * avail));
}

// ---------- perakitan PDF ----------
function buildBytes(pages: PdfPage[]): Uint8Array {
  const objects: string[] = [];
  const n = pages.length;
  const pageId = (i: number) => 3 + i * 2;
  const contentId = (i: number) => 4 + i * 2;
  const font1 = 3 + n * 2;
  const font2 = font1 + 1;
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] /Count ${n} >>`;
  pages.forEach((p, i) => {
    const stream = p.ops.join("\n");
    objects[pageId(i)] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.w)} ${num(p.h)}] /Resources << /Font << /F1 ${font1} 0 R /F2 ${font2} 0 R >> >> /Contents ${contentId(i)} 0 R >>`;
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

/** Bangun berkas PDF laporan (A4/A3/F4/kustom, potret/lanskap otomatis). */
export function buildReportPdf(input: PdfInput): Uint8Array {
  const orient = choosePrintOrientation(input.contentWidthPx ?? 0, input).orient;
  const [pw, ph] = paperDimsMm(input);
  const w = (orient === "landscape" ? Math.max(pw, ph) : Math.min(pw, ph)) * PT_PER_MM;
  const h = (orient === "landscape" ? Math.min(pw, ph) : Math.max(pw, ph)) * PT_PER_MM;
  const L = new PdfLayout(w, h, input.title || "Laporan");
  L.newPage();
  const size = 14;
  L.text(L.marginX, L.y + size, size, true, input.title || "Laporan");
  L.y += size * 1.5;
  if (input.subtitle) { L.text(L.marginX, L.y + 10, 10, false, input.subtitle); L.y += 14; }
  for (const m of input.meta ?? []) { L.text(L.marginX, L.y + 7.5, 7.5, false, m); L.y += 9.5; }
  L.y += 4;
  for (const b of input.blocks) {
    if (b.kind === "title") { L.y += 2; L.text(L.marginX, L.y + 12, 12, true, b.text); L.y += 16; }
    else if (b.kind === "subtitle") { L.text(L.marginX, L.y + 10, 10, false, b.text); L.y += 14; }
    else if (b.kind === "meta") { L.text(L.marginX, L.y + 7.5, 7.5, false, b.text); L.y += 9.5; }
    else if (b.kind === "heading") L.heading(b.text);
    else if (b.kind === "para") L.para(b.text);
    else if (b.kind === "notice") L.notice(b.text);
    else if (b.kind === "table") L.table(b.table);
  }
  L.footer(input.footer);
  return buildBytes(L.pages);
}

// ---------- ekstraksi isi .paper menjadi blok PDF ----------
function blockText(el: Element | null): string {
  if (!el) return "";
  let out = "";
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out += n.nodeValue ?? ""; return; }
    if (n.nodeType !== 1) return;
    const e = n as Element;
    if (e.tagName.toLowerCase() === "br") { out += "\n"; return; }
    for (const c of Array.from(e.childNodes)) walk(c);
    if (/^(p|div|tr|li|h\d)$/i.test(e.tagName)) out += "\n";
  };
  walk(el);
  return out.split("\n").map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}
function oneLine(el: Element | null): string {
  return blockText(el).replace(/\n+/g, " ").trim();
}
function styleWidth(el: Element): number | undefined {
  const raw = (el as HTMLElement).style?.width ?? "";
  const v = parseFloat(raw);
  return isFinite(v) && v > 0 ? v : undefined;
}
function tableOf(table: HTMLTableElement): PdfTable | null {
  const headerRow = Array.from(table.querySelectorAll("thead tr")).find((tr) => !tr.classList.contains("koprow") && tr.querySelector("th"));
  const ths = headerRow ? Array.from(headerRow.querySelectorAll("th")) : [];
  const columns: PdfColumn[] = ths.map((th) => ({
    label: oneLine(th),
    width: styleWidth(th),
    align: th.classList.contains("num") ? "right" : undefined,
  }));
  const toCells = (tr: HTMLTableRowElement): PdfCell[] => {
    const cells: PdfCell[] = [];
    for (const td of Array.from(tr.querySelectorAll("td,th"))) {
      const span = Math.max(1, (td as HTMLTableCellElement).colSpan || 1);
      cells.push({ text: oneLine(td), align: td.classList.contains("num") ? "right" : undefined, bold: td.tagName.toLowerCase() === "th" });
      for (let i = 1; i < span; i++) cells.push({ text: "" });
    }
    return cells;
  };
  const rows = Array.from(table.querySelectorAll<HTMLTableRowElement>("tbody tr")).map(toCells).filter((r) => r.some((c) => c.text));
  const foot = Array.from(table.querySelectorAll<HTMLTableRowElement>("tfoot tr")).map(toCells).filter((r) => r.some((c) => c.text));
  if (!columns.length && rows.length) {
    const n = Math.max(...rows.map((r) => r.length), ...foot.map((r) => r.length));
    for (let i = 0; i < n; i++) columns.push({ label: "", align: rows.some((r) => r[i]?.align === "right") ? "right" : undefined });
  }
  if (!columns.length && !rows.length && !foot.length) return null;
  return { columns, rows, foot: foot.length ? foot : undefined };
}

/** Ubah elemen .paper menjadi masukan PDF. Nilai diambil dari textContent penuh
 *  (bukan potongan visual), urutan blok sama dengan pratinjau cetak. */
export function paperToPdfInput(paper: HTMLElement, o: PaperOpts & { contentWidthPx?: number; footer?: string } = {}): PdfInput {
  const title = oneLine(paper.querySelector(".kop h1")) || oneLine(paper.querySelector("h1")) || "Laporan";
  const subtitle = oneLine(paper.querySelector(".kop h2"));
  const meta = blockText(paper.querySelector(".kop .meta")).split("\n").filter(Boolean);
  const blocks: PdfBlock[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName.toLowerCase();
      const cls = (child as HTMLElement).classList;
      if (cls.contains("kop")) continue;
      if (tag === "table") { const t = tableOf(child as HTMLTableElement); if (t) blocks.push({ kind: "table", table: t }); continue; }
      if (tag === "h1" || tag === "h2" || tag === "h3") { const s = oneLine(child); if (s) blocks.push({ kind: "heading", text: s }); continue; }
      if (tag === "p") { const s = oneLine(child); if (s) blocks.push({ kind: cls.contains("sim") ? "notice" : "para", text: s }); continue; }
      if (tag === "details") { const s = oneLine(child.querySelector("summary")); if (s) blocks.push({ kind: "notice", text: s }); continue; }
      if (tag === "div" || tag === "section" || tag === "article") {
        if (child.children.length === 0) {
          const s = oneLine(child);
          if (s) blocks.push({ kind: cls.contains("sim") ? "notice" : "para", text: s });
        } else walk(child);
        continue;
      }
      const s = oneLine(child);
      if (s) blocks.push({ kind: "para", text: s });
    }
  };
  walk(paper);
  return { title, subtitle, meta, blocks, ...o, footer: o.footer };
}

/** Simpan PDF: desktop lewat dialog OS (next_pdf_save), browser lewat unduhan. */
export async function savePdfFile(bytes: Uint8Array, defaultName: string): Promise<{ ok: boolean; message: string; path?: string }> {
  const name = defaultName.toLowerCase().endsWith(".pdf") ? defaultName : `${defaultName}.pdf`;
  const invoke = getInvoke();
  if (invoke) {
    try {
      const res = await invoke<{ cancelled?: boolean; path?: string | null }>("next_pdf_save", { bytes: Array.from(bytes), defaultName: name });
      if (res?.cancelled || !res?.path) return { ok: false, message: "Simpan PDF dibatalkan — tidak ada berkas ditulis" };
      return { ok: true, message: `PDF tersimpan: ${res.path}`, path: res.path };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { ok: false, message: `Gagal menyimpan PDF: ${msg}` };
    }
  }
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof Blob === "undefined") {
    return { ok: false, message: "Tidak ada jalur simpan PDF di lingkungan ini" };
  }
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy.buffer as ArrayBuffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return { ok: true, message: `PDF diunduh: ${name} (folder Unduhan)` };
}
