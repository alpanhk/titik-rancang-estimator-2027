// REF comparator — pembaca ulang independen.
//
// Artefak aplikasi dibaca dari bentuk tersimpannya (ZIP+OOXML untuk .xlsx,
// content stream PDF untuk .pdf) tanpa memakai modul pembaca aplikasi.
// Formula Excel yang tertulis di sel dihitung ulang dari sel sumbernya, lalu
// nilai cache <v> dibandingkan — bukti bahwa laporan dapat dibaca ulang dan
// konsisten secara internal.
import { inflateRawSync, inflateSync } from "node:zlib";

// ---------------------------------------------------------------------------
// ZIP (spesifikasi PKZIP: central directory + local header)
// ---------------------------------------------------------------------------

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
  crcOk: boolean;
  method: number;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export function readZip(buf: Uint8Array): ZipEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (u32(buf, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("EOCD ZIP tidak ditemukan");
  const count = u16(buf, eocd + 10);
  const cdSize = u32(buf, eocd + 12);
  const cdOff = u32(buf, eocd + 16);
  if (cdOff + cdSize > buf.length) throw new Error("central directory ZIP di luar berkas");
  const out: ZipEntry[] = [];
  let off = cdOff;
  for (let n = 0; n < count; n++) {
    if (u32(buf, off) !== 0x02014b50) throw new Error(`signature central #${n} salah`);
    const method = u16(buf, off + 10);
    const crc = u32(buf, off + 16);
    const compSize = u32(buf, off + 20);
    const nameLen = u16(buf, off + 28);
    const extraLen = u16(buf, off + 30);
    const commentLen = u16(buf, off + 32);
    const localOff = u32(buf, off + 42);
    const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nameLen));
    if (u32(buf, localOff) !== 0x04034b50) throw new Error(`signature local ${name} salah`);
    const lNameLen = u16(buf, localOff + 26);
    const lExtraLen = u16(buf, localOff + 28);
    const dataOff = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataOff, dataOff + compSize);
    const bytes =
      method === 0
        ? raw
        : method === 8
          ? new Uint8Array(inflateRawSync(raw))
          : (() => {
              throw new Error(`metode ZIP ${method} tidak didukung: ${name}`);
            })();
    out.push({ name, bytes, crcOk: crc32(bytes) === crc, method });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ---------------------------------------------------------------------------
// XLSX (OOXML)
// ---------------------------------------------------------------------------

const dec = new TextDecoder();

export interface XlsxSheet {
  name: string;
  part: string;
  xml: string;
}
export interface XlsxPackage {
  entries: Map<string, Uint8Array>;
  sheets: XlsxSheet[];
  sheetNames: string[];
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
  const relsXml = get("xl/_rels/workbook.xml.rels");
  const rels = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/>/g)) rels.set(m[1], m[2]);
  const sheets: XlsxSheet[] = [];
  for (const m of workbookXml.matchAll(/<sheet\b[^>]*name="([^"]*)"[^>]*r:id="([^"]+)"[^>]*\/>/g)) {
    const name = decodeXml(m[1]);
    const target = rels.get(m[2]);
    if (!target) throw new Error(`relasi sheet ${name} tidak ada`);
    const part = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    sheets.push({ name, part, xml: get(part) });
  }
  return { entries, sheets, sheetNames: sheets.map((s) => s.name) };
}

export function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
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
      f: f === undefined ? undefined : decodeXml(f),
      v: v === undefined ? undefined : decodeXml(v),
      text: inline === undefined ? undefined : decodeXml(inline),
    });
  }
  return out;
}

export function cellMap(xml: string): Map<string, Cell> {
  return new Map(parseCells(xml).map((c) => [c.ref, c]));
}

export function cellNumber(c: Cell | undefined): number | null {
  if (!c || c.v === undefined || c.v === "") return null;
  const n = Number(c.v);
  return Number.isFinite(n) ? n : null;
}
export function cellText(c: Cell | undefined): string {
  if (!c) return "";
  return c.text ?? (c.t === "str" ? (c.v ?? "") : "");
}

/** Keseimbangan tag XML sederhana (setiap tag ditutup tepat). */
export function xmlBalanced(xml: string): boolean {
  const stack: string[] = [];
  for (const m of xml.matchAll(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!(?:[^>]*)>|<\/?([A-Za-z][\w:.-]*)(?:\s[^>]*?)?(\/?)>/g)) {
    const name = m[1];
    if (!name) continue;
    if (m[0].startsWith("</")) {
      if (stack.pop() !== name) return false;
    } else if (m[2] !== "/") stack.push(name);
  }
  return stack.length === 0;
}

// ---------------------------------------------------------------------------
// Formula Excel: AST + evaluasi dari sel sumber
// ---------------------------------------------------------------------------

type XNode =
  | { k: "num"; v: number }
  | { k: "ref"; ref: string }
  | { k: "range"; a: string; b: string }
  | { k: "bin"; op: string; a: XNode; b: XNode }
  | { k: "neg"; a: XNode }
  | { k: "fn"; name: string; args: XNode[] };

type XTok = { t: "num" | "ref" | "range" | "fn" | "op" | "lp" | "rp" | "comma"; v?: string };

function lexExcel(src: string): XTok[] {
  const out: XTok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ t: "num", v: src.slice(i, j) });
      i = j;
      continue;
    }
    if (/[A-Za-z$]/.test(ch)) {
      const m = /^\$?[A-Za-z]{1,3}\$?[0-9]+(?::\$?[A-Za-z]{1,3}\$?[0-9]+)?/.exec(src.slice(i));
      if (m) {
        const text = m[0].replace(/\$/g, "").toUpperCase();
        out.push(text.includes(":") ? { t: "range", v: text } : { t: "ref", v: text });
        i += m[0].length;
        continue;
      }
      let j = i;
      while (j < src.length && /[A-Za-z]/.test(src[j])) j++;
      out.push({ t: "fn", v: src.slice(i, j).toUpperCase() });
      i = j;
      continue;
    }
    if (ch === "<" || ch === ">") {
      const two = src.slice(i, i + 2);
      if (two === "<=" || two === ">=" || two === "<>") {
        out.push({ t: "op", v: two });
        i += 2;
        continue;
      }
    }
    if ("+-*/=<>".includes(ch)) {
      out.push({ t: "op", v: ch });
      i++;
      continue;
    }
    if (ch === "(") out.push({ t: "lp" });
    else if (ch === ")") out.push({ t: "rp" });
    else if (ch === ",") out.push({ t: "comma" });
    else throw new Error(`token formula tidak dikenal: ${ch}`);
    i++;
  }
  return out;
}

function parseExcel(src: string): XNode {
  const ts = lexExcel(src);
  let i = 0;
  const peek = (): XTok | undefined => ts[i];
  const cmp = (): XNode => {
    const a = add();
    const t = peek();
    if (t?.t === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(t.v!)) {
      i++;
      return { k: "bin", op: t.v!, a, b: add() };
    }
    return a;
  };
  const add = (): XNode => {
    let a = mul();
    for (;;) {
      const t = peek();
      if (t?.t === "op" && (t.v === "+" || t.v === "-")) {
        i++;
        a = { k: "bin", op: t.v, a, b: mul() };
      } else break;
    }
    return a;
  };
  const mul = (): XNode => {
    let a = unary();
    for (;;) {
      const t = peek();
      if (t?.t === "op" && (t.v === "*" || t.v === "/")) {
        i++;
        a = { k: "bin", op: t.v, a, b: unary() };
      } else break;
    }
    return a;
  };
  const unary = (): XNode => {
    const t = peek();
    if (t?.t === "op" && t.v === "-") {
      i++;
      return { k: "neg", a: unary() };
    }
    return primary();
  };
  const primary = (): XNode => {
    const t = ts[i++];
    if (!t) throw new Error("formula terpotong");
    if (t.t === "num") return { k: "num", v: Number(t.v) };
    if (t.t === "ref") return { k: "ref", ref: t.v! };
    if (t.t === "range") {
      const [a, b] = t.v!.split(":");
      return { k: "range", a, b };
    }
    if (t.t === "fn") {
      const open = ts[i++];
      if (!open || open.t !== "lp") throw new Error(`fungsi ${t.v} tanpa '('`);
      const args: XNode[] = [];
      if (peek()?.t !== "rp") {
        args.push(cmp());
        while (peek()?.t === "comma") {
          i++;
          args.push(cmp());
        }
      }
      const close = ts[i++];
      if (!close || close.t !== "rp") throw new Error(`fungsi ${t.v} tanpa ')'`);
      return { k: "fn", name: t.v!, args };
    }
    if (t.t === "lp") {
      const e = cmp();
      const close = ts[i++];
      if (!close || close.t !== "rp") throw new Error("kurung formula tidak seimbang");
      return e;
    }
    throw new Error(`token formula tak terduga: ${t.t}`);
  };
  const ast = cmp();
  if (i !== ts.length) throw new Error("formula Excel bersisa token");
  return ast;
}

/**
 * Hitung satu formula Excel terhadap peta sel. Sel berformula dihitung rekursif
 * dari formula aslinya (dengan penjaga siklus), bukan dari cache <v>-nya.
 */
export function evalExcelFormula(formula: string, cells: Map<string, Cell>): number | null {
  const memo = new Map<string, number | null>();
  const visiting = new Set<string>();
  const refValue = (ref: string): number | null => {
    const key = ref.toUpperCase();
    if (memo.has(key)) return memo.get(key) ?? null;
    if (visiting.has(key)) return null;
    const c = cells.get(key);
    if (!c) return 0; // sel kosong bernilai 0 dalam aritmetika Excel
    if (c.f) {
      visiting.add(key);
      let v: number | null = null;
      try {
        v = evalText(c.f);
      } finally {
        visiting.delete(key);
      }
      memo.set(key, v);
      return v;
    }
    if (c.v === undefined || c.v === "") return 0;
    const n = Number(c.v);
    return Number.isFinite(n) ? n : null;
  };
  const rangeRefs = (a: string, b: string): string[] => {
    const c1 = colOf(a), r1 = rowOf(a), c2 = colOf(b), r2 = rowOf(b);
    const out: string[] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push(`${colLetter(c)}${r}`);
    return out;
  };
  const evalNode = (n: XNode): number | null => {
    switch (n.k) {
      case "num":
        return n.v;
      case "ref":
        return refValue(n.ref);
      case "range":
        return null; // rentang hanya bermakna di dalam fungsi
      case "neg": {
        const a = evalNode(n.a);
        return a === null ? null : -a;
      }
      case "bin": {
        const a = evalNode(n.a);
        const b = evalNode(n.b);
        if (a === null || b === null) return null;
        switch (n.op) {
          case "+":
            return a + b;
          case "-":
            return a - b;
          case "*":
            return a * b;
          case "/":
            return b === 0 ? null : a / b;
          case "=":
            return a === b ? 1 : 0;
          case "<>":
            return a !== b ? 1 : 0;
          case "<":
            return a < b ? 1 : 0;
          case ">":
            return a > b ? 1 : 0;
          case "<=":
            return a <= b ? 1 : 0;
          case ">=":
            return a >= b ? 1 : 0;
          default:
            return null;
        }
      }
      case "fn": {
        const name = n.name;
        if (name === "IF") {
          const cond = evalNode(n.args[0]);
          if ((cond ?? 0) !== 0) return n.args[1] ? evalNode(n.args[1]) : 1;
          return n.args[2] ? evalNode(n.args[2]) : 0;
        }
        if (name === "SUM") {
          let s = 0;
          for (const arg of n.args) {
            if (arg.k === "range") for (const ref of rangeRefs(arg.a, arg.b)) s += refValue(ref) ?? 0;
            else s += evalNode(arg) ?? 0;
          }
          return s;
        }
        if (name === "ROUNDDOWN") {
          const v = evalNode(n.args[0]);
          const d = evalNode(n.args[1]);
          if (v === null || d === null) return null;
          const p = 10 ** d;
          return Math.trunc(v * p) / p;
        }
        return null;
      }
    }
  };
  const evalText = (src: string): number | null => evalNode(parseExcel(src));
  return evalText(formula);
}

export interface FormulaMismatch {
  ref: string;
  formula: string;
  expected: number | null;
  cached: number | null;
}

/** Semua sel berformula: hitung ulang dari sel sumber dan bandingkan dengan cache <v>. */
export function verifyFormulaCaches(cells: Map<string, Cell>): FormulaMismatch[] {
  const out: FormulaMismatch[] = [];
  for (const [ref, c] of cells) {
    if (!c.f) continue;
    const expected = evalExcelFormula(c.f, cells);
    const cached = c.v === undefined || c.v === "" ? null : Number(c.v);
    const ok = expected !== null && cached !== null && Math.abs(expected - cached) <= 1e-9 * Math.max(1, Math.abs(cached));
    if (!ok) out.push({ ref, formula: c.f, expected, cached });
  }
  return out;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

function latin1(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function unescapePdf(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const n = src[++i];
    if (n === undefined) break;
    if (n === "n") out += "\n";
    else if (n === "r") out += "\r";
    else if (n === "t") out += "\t";
    else if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(src[i + 1] ?? "")) oct += src[++i];
      out += String.fromCharCode(parseInt(oct, 8) & 0xff);
    } else out += n;
  }
  return out;
}

/** Teks per halaman: urai content stream (mentah/FlateDecode), ambil literal Tj/TJ. */
export function pdfTextPages(bytes: Uint8Array): string[] {
  const raw = latin1(bytes);
  const pages: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const dictStart = raw.lastIndexOf("<<", m.index ?? 0);
    const dict = raw.slice(dictStart, m.index ?? 0);
    let data: Uint8Array = Uint8Array.from(m[1], (ch) => ch.charCodeAt(0) & 0xff);
    if (/\/FlateDecode/.test(dict)) {
      try {
        data = new Uint8Array(inflateSync(data));
      } catch {
        continue;
      }
    }
    const content = latin1(data);
    if (!/\bTj\b|\bTJ\b/.test(content)) continue;
    const parts: string[] = [];
    for (const s of content.matchAll(/\((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*\)/g)) {
      const after = content.slice((s.index ?? 0) + s[0].length).trimStart();
      const before = content.slice(Math.max(0, (s.index ?? 0) - 1), s.index ?? 0);
      if (after.startsWith("Tj") || after.startsWith("]") || before === "[") parts.push(unescapePdf(s[0].slice(1, -1)));
    }
    pages.push(parts.join("\n"));
  }
  return pages;
}

export function pdfText(bytes: Uint8Array): string {
  return pdfTextPages(bytes).join("\n");
}

export function pdfStructure(bytes: Uint8Array): { header: boolean; eof: boolean; xrefOk: boolean } {
  const raw = latin1(bytes);
  const header = raw.startsWith("%PDF-");
  const eof = raw.trimEnd().endsWith("%%EOF");
  const m = /startxref\s+(\d+)\s+%%EOF/.exec(raw);
  const xrefOk = !!m && raw.slice(Number(m[1]), Number(m[1]) + 4) === "xref";
  return { header, eof, xrefOk };
}
