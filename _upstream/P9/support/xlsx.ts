// Dipakai ulang dari P13 (QA swarm P): ../Swarm-Dinamis-OP/P/agen/P13/support/xlsx.ts
// Disalin ke P9/support agar bukti mandiri; isi logika tidak diubah.
// Pembaca OOXML .xlsx independen: buka ZIP (support/zip), petakan sheet dari
// workbook.xml + rels, lalu urai sel (ref, tipe, formula, nilai cache, teks inline).
import { readZip } from "./zip";

export interface XlsxSheet {
  name: string;
  part: string;
  xml: string;
}

export interface XlsxPackage {
  entries: Map<string, Uint8Array>;
  sheets: XlsxSheet[];
  workbookXml: string;
  contentTypesXml: string;
  sheetNames: string[];
}

const dec = new TextDecoder();

export function decodeXmlText(s: string): string {
  return String(s)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function openXlsx(bytes: Uint8Array): XlsxPackage {
  const entries = new Map<string, Uint8Array>();
  for (const e of readZip(bytes)) entries.set(e.name, e.bytes);
  const get = (name: string): string => {
    const b = entries.get(name);
    if (!b) throw new Error(`bagian XLSX hilang: ${name}`);
    return dec.decode(b);
  };
  const workbookXml = get("xl/workbook.xml");
  const contentTypesXml = get("[Content_Types].xml");
  const relsXml = get("xl/_rels/workbook.xml.rels");
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/>/g)) rels.set(m[1], m[2]);
  const sheets: XlsxSheet[] = [];
  for (const m of workbookXml.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"[^>]*\/>/g)) {
    const name = decodeXmlText(m[1]);
    const target = rels.get(m[2]);
    if (!target) throw new Error(`relasi sheet ${name} tidak ada`);
    const part = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    sheets.push({ name, part, xml: get(part) });
  }
  return { entries, sheets, workbookXml, contentTypesXml, sheetNames: sheets.map((s) => s.name) };
}

export interface Cell {
  ref: string;
  row: number;
  col: number;
  t?: string;
  f?: string;
  v?: string;
  text?: string;
}

export function colOf(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function rowOf(ref: string): number {
  return Number(/\d+/.exec(ref)?.[0] ?? 0);
}
export function colLetter(idx: number): string {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Urai seluruh sel dalam satu sheet XML. */
export function parseCells(xml: string): Cell[] {
  const out: Cell[] = [];
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = m[1];
    const body = m[2] ?? "";
    const ref = /\br="([^"]+)"/.exec(attrs)?.[1];
    if (!ref) continue;
    const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
    const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(body)?.[1];
    const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    const inline = /<is>[\s\S]*?<t[^>]*>([\s\S]*?)<\/t>[\s\S]*?<\/is>/.exec(body)?.[1];
    out.push({
      ref,
      row: rowOf(ref),
      col: colOf(ref),
      t,
      f: f === undefined ? undefined : decodeXmlText(f),
      v: v === undefined ? undefined : decodeXmlText(v),
      text: inline === undefined ? undefined : decodeXmlText(inline),
    });
  }
  return out;
}

/** Nilai tampil sel: teks inline/str atau angka dari cache. */
export function cellNumber(c: Cell): number | null {
  if (c.v === undefined || c.v === "") return null;
  const n = Number(c.v);
  return Number.isFinite(n) ? n : null;
}

/** Sel teks: inlineStr atau t="str". */
export function cellText(c: Cell): string | null {
  if (c.text !== undefined) return c.text;
  if (c.t === "str" && c.v !== undefined) return c.v;
  return null;
}

/** Peta ref -> sel untuk satu sheet. */
export function cellMap(xml: string): Map<string, Cell> {
  return new Map(parseCells(xml).map((c) => [c.ref, c]));
}

/** Keseimbangan tag XML sederhana (tanpa DOM): true bila setiap tag ditutup tepat. */
export function xmlBalanced(xml: string): boolean {
  const stack: string[] = [];
  for (const m of xml.matchAll(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!(?:[^>]*)>|<\/?([A-Za-z][\w:.-]*)(?:\s[^>]*?)?(\/?)>/g)) {
    const name = m[1];
    if (!name) continue; // deklarasi/komentar
    if (m[0].startsWith("</")) {
      if (stack.pop() !== name) return false;
    } else if (m[2] !== "/") {
      stack.push(name);
    }
  }
  return stack.length === 0;
}

/** Referensi sel polos dalam formula (tanpa bagian nama sheet dan tanpa rentang). */
export function plainRefs(formula: string): string[] {
  const withoutRanges = formula.replace(/\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+/g, "");
  return [...withoutRanges.matchAll(/(?<![A-Za-z0-9_'!])\$?([A-Z]{1,3})\$?(\d+)/g)].map((m) => `${m[1]}${m[2]}`);
}

/** Rentang sel "D5:D7" (mendukung $) menjadi daftar ref. */
export function expandRange(range: string): string[] {
  const m = /^\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)$/.exec(range);
  if (!m) return [];
  const c1 = colOf(m[1]);
  const r1 = Number(m[2]);
  const c2 = colOf(m[3]);
  const r2 = Number(m[4]);
  const out: string[] = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push(`${colLetter(c)}${r}`);
  }
  return out;
}
