// Pembaca XLSX independen: ZIP + OOXML mentah, tanpa pustaka spreadsheet.
// Mendukung shared strings, inline string, formula + cache <v>, dan numFmt.
import { readZip } from "./zip.mjs";

const dec = new TextDecoder();

export function decodeXml(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function colOf(ref) {
  let n = 0;
  for (const ch of String(ref).replace(/\d+/g, "").toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function rowOf(ref) {
  return Number(/\d+/.exec(String(ref))?.[0] ?? 0);
}
export function colLetter(idx) {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const BUILTIN_NUMFMT = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  14: "mm-dd-yy",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  49: "@",
};

function textOfSi(xml) {
  return [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join("");
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  for (const m of xml.matchAll(/<si\b[^>]*(?:\/>|>([\s\S]*?)<\/si>)/g)) out.push(m[1] ? textOfSi(m[1]) : "");
  return out;
}

function parseStyles(xml) {
  const numFmts = new Map();
  const cellXfs = [];
  if (!xml) return { numFmts, cellXfs };
  for (const m of xml.matchAll(/<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]*)"[^>]*\/>/g)) {
    numFmts.set(Number(m[1]), decodeXml(m[2]));
  }
  const xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? "";
  for (const m of xfsBlock.matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)) {
    const id = /numFmtId="(\d+)"/.exec(m[1])?.[1];
    cellXfs.push(id === undefined ? 0 : Number(id));
  }
  return { numFmts, cellXfs };
}

function parseRelationships(xml) {
  const rels = new Map();
  for (const m of String(xml).matchAll(/<Relationship\b([^>]*?)\/>/g)) {
    const attrs = m[1];
    const id = /\bId="([^"]+)"/.exec(attrs)?.[1];
    const target = /\bTarget="([^"]+)"/.exec(attrs)?.[1];
    if (id && target) rels.set(id, target);
  }
  return rels;
}

function resolvePart(target, base = "xl") {
  if (!target) return null;
  if (target.startsWith("/")) return target.slice(1);
  const parts = `${base}/${target}`.split("/");
  const out = [];
  for (const p of parts) {
    if (p === "." || p === "") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

/**
 * Buka .xlsx dari byte.
 * @returns {{entries:Map<string,Uint8Array>, sheets:Array, sheetNames:string[],
 *            sharedStrings:string[], styles:{numFmts:Map,cellXfs:number[]}}}
 */
export function openXlsx(bytes) {
  const entries = new Map();
  const zipEntries = readZip(bytes);
  for (const e of zipEntries) entries.set(e.name, e.bytes);
  const badCrc = zipEntries.filter((e) => !e.crcOk).map((e) => e.name);
  const get = (name) => {
    const b = entries.get(name);
    if (!b) throw new Error(`bagian XLSX hilang: ${name}`);
    return dec.decode(b);
  };
  const workbookXml = get("xl/workbook.xml");
  const rels = parseRelationships(get("xl/_rels/workbook.xml.rels"));
  const sharedStrings = parseSharedStrings(entries.has("xl/sharedStrings.xml") ? get("xl/sharedStrings.xml") : null);
  const styles = parseStyles(entries.has("xl/styles.xml") ? get("xl/styles.xml") : null);

  const sheets = [];
  for (const m of workbookXml.matchAll(/<sheet\b([^>]*?)\/>/g)) {
    const attrs = m[1];
    const name = decodeXml(/\bname="([^"]*)"/.exec(attrs)?.[1] ?? "");
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1];
    const part = resolvePart(rels.get(rid));
    if (!part) throw new Error(`relasi sheet ${name} tidak ada`);
    const xml = get(part);
    sheets.push({ name, part, xml, ...parseSheet(xml, { sharedStrings, styles }) });
  }
  return { entries, zipEntries, badCrc, sheets, sheetNames: sheets.map((s) => s.name), sharedStrings, styles };
}

function numFmtCode(styles, styleIdx) {
  const id = styles.cellXfs[styleIdx ?? 0] ?? 0;
  return styles.numFmts.get(id) ?? BUILTIN_NUMFMT[id] ?? `numFmt#${id}`;
}

/** Urai satu worksheet menjadi sel-sel mentah (tidak memotong jumlah baris/kolom). */
export function parseSheet(xml, { sharedStrings = [], styles = { numFmts: new Map(), cellXfs: [] } } = {}) {
  const cells = [];
  const dimension = /<dimension\b[^>]*ref="([^"]+)"/.exec(xml)?.[1] ?? null;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowAttr = /\br="(\d+)"/.exec(rm[1])?.[1];
    const rowNo = rowAttr ? Number(rowAttr) : cells.length + 1;
    const body = rm[2] ?? "";
    let seq = 0;
    for (const cm of body.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const inner = cm[2] ?? "";
      const ref = /\br="([^"]+)"/.exec(attrs)?.[1] ?? `${colLetter(seq)}${rowNo}`;
      seq = colOf(ref) + 1;
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const s = /\bs="(\d+)"/.exec(attrs)?.[1];
      const styleIdx = s === undefined ? 0 : Number(s);
      const f = /<f\b[^>]*>([\s\S]*?)<\/f>/.exec(inner)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      const inline = /<is>([\s\S]*?)<\/is>/.exec(inner)?.[1];
      let text = null;
      let value = null;
      if (t === "inlineStr") {
        text = inline === undefined ? "" : textOfSi(inline);
        value = text;
      } else if (t === "s") {
        text = v === undefined ? "" : (sharedStrings[Number(v)] ?? "");
        value = text;
      } else if (t === "str") {
        text = v === undefined ? "" : decodeXml(v);
        value = text;
      } else if (t === "b") {
        value = v === "1";
        text = value ? "TRUE" : "FALSE";
      } else if (t === "e") {
        value = v === undefined ? null : decodeXml(v);
        text = String(value);
      } else if (v !== undefined) {
        value = Number(v);
        text = v;
      }
      const numFmt = numFmtCode(styles, styleIdx);
      cells.push({
        ref,
        row: rowOf(ref),
        col: colOf(ref),
        t,
        s: styleIdx,
        numFmt,
        formula: f === undefined ? undefined : decodeXml(f),
        cached: v === undefined ? undefined : decodeXml(v),
        value,
        text,
      });
    }
  }
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  const maxRow = cells.reduce((n, c) => Math.max(n, c.row), 0);
  const maxCol = cells.reduce((n, c) => Math.max(n, c.col), 0);
  return { cells, dimension, maxRow, maxCol };
}

// ---------------------------------------------------------------------------
// Evaluasi formula sederhana (independen dari aplikasi)
// ---------------------------------------------------------------------------

function rangeRefs(a, b) {
  const c1 = colOf(a);
  const r1 = rowOf(a);
  const c2 = colOf(b);
  const r2 = rowOf(b);
  const out = [];
  for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
    for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push(`${colLetter(c)}${r}`);
  return out;
}

/**
 * Hitung satu formula terhadap peta sel (Map ref -> sel).
 * Mendukung angka, referensi sel, + - * /, tanda kurung, SUM rentang,
 * ROUND/ROUNDDOWN. Mengembalikan null bila formula memakai hal di luar itu.
 */
export function evalFormula(formula, cells) {
  const src = String(formula).trim().replace(/^=/, "");
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const memo = new Map();
  const visiting = new Set();
  const cellValue = (ref) => {
    const key = ref.toUpperCase();
    if (memo.has(key)) return memo.get(key);
    if (visiting.has(key)) return null;
    const c = cells.get(key);
    if (!c) return 0;
    if (c.formula) {
      visiting.add(key);
      const v = evalFormula(c.formula, cells);
      visiting.delete(key);
      memo.set(key, v);
      return v;
    }
    const n = Number(c.cached ?? c.value);
    return Number.isFinite(n) ? n : null;
  };
  const toNum = (x) => (typeof x === "number" ? x : null);
  const parseCmp = () => {
    ws();
    let a = parseAdd();
    ws();
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      i += 2;
      const b = parseAdd();
      const an = toNum(a);
      const bn = toNum(b);
      return an === null || bn === null ? null : two === "<=" ? Number(an <= bn) : two === ">=" ? Number(an >= bn) : Number(an !== bn);
    }
    if (src[i] === "=" || src[i] === "<" || src[i] === ">") {
      const op = src[i++];
      const b = parseAdd();
      const an = toNum(a);
      const bn = toNum(b);
      if (an === null || bn === null) return null;
      return Number(op === "=" ? an === bn : op === "<" ? an < bn : an > bn);
    }
    return a;
  };
  const parseAdd = () => {
    let a = parseMul();
    for (;;) {
      ws();
      const ch = src[i];
      if (ch !== "+" && ch !== "-") return a;
      i++;
      const b = parseMul();
      const an = toNum(a);
      const bn = toNum(b);
      if (an === null || bn === null) a = null;
      else a = ch === "+" ? an + bn : an - bn;
    }
  };
  const parseMul = () => {
    let a = parseUnary();
    for (;;) {
      ws();
      const ch = src[i];
      if (ch !== "*" && ch !== "/") return a;
      i++;
      const b = parseUnary();
      const an = toNum(a);
      const bn = toNum(b);
      if (an === null || bn === null) a = null;
      else a = ch === "*" ? an * bn : bn === 0 ? null : an / bn;
    }
  };
  const parseUnary = () => {
    ws();
    if (src[i] === "-") {
      i++;
      const a = toNum(parseUnary());
      return a === null ? null : -a;
    }
    return parsePrimary();
  };
  const parsePrimary = () => {
    ws();
    if (src[i] === "(") {
      i++;
      const v = parseCmp();
      ws();
      if (src[i] !== ")") throw new Error("kurung tidak seimbang");
      i++;
      return v;
    }
    const num = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      return Number(num[0]);
    }
    const fn = /^([A-Za-z][A-Za-z0-9.]*)\(/.exec(src.slice(i));
    if (fn) {
      i += fn[0].length;
      const name = fn[1].toUpperCase();
      const args = [];
      ws();
      if (src[i] !== ")") {
        for (;;) {
          args.push(parseCmp());
          ws();
          if (src[i] === ",") {
            i++;
            continue;
          }
          break;
        }
      }
      ws();
      if (src[i] !== ")") throw new Error(`fungsi ${name} tanpa ')'`);
      i++;
      if (name === "SUM") {
        let s = 0;
        for (const arg of args) {
          if (arg && typeof arg === "object" && arg.range) {
            for (const ref of rangeRefs(arg.range[0], arg.range[1])) s += cellValue(ref) ?? 0;
          } else s += arg ?? 0;
        }
        return s;
      }
      if (name === "ROUND" || name === "ROUNDDOWN") {
        const [v, d] = args;
        if (v === null || d === null || d === undefined) return null;
        const p = 10 ** d;
        return name === "ROUND" ? Math.round(v * p) / p : Math.trunc(v * p) / p;
      }
      return null;
    }
    const ref = /^\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?/.exec(src.slice(i));
    if (ref) {
      i += ref[0].length;
      if (ref[3]) return { range: [`${ref[1]}${ref[2]}`, `${ref[3]}${ref[4]}`] };
      return cellValue(`${ref[1]}${ref[2]}`);
    }
    throw new Error(`token formula tak dikenal di ${i}: ${src.slice(i, i + 12)}`);
  };
  try {
    const v = parseCmp();
    ws();
    return i === src.length ? v : null;
  } catch {
    return null;
  }
}

/**
 * Periksa setiap sel berformula: hitung ulang dari sel sumber, bandingkan cache.
 * @returns {{mismatches:Array, unverifiable:Array, checked:number}}
 */
export function verifyFormulaCaches(sheet) {
  const cells = new Map(sheet.cells.map((c) => [c.ref, c]));
  const mismatches = [];
  const unverifiable = [];
  let checked = 0;
  for (const c of sheet.cells) {
    if (!c.formula) continue;
    const expected = evalFormula(c.formula, cells);
    if (expected === null) {
      unverifiable.push({ ref: c.ref, formula: c.formula, cached: c.cached });
      continue;
    }
    checked++;
    const cached = c.cached === undefined || c.cached === "" ? null : Number(c.cached);
    const ok = cached !== null && Number.isFinite(cached) && Math.abs(expected - cached) <= 1e-9 * Math.max(1, Math.abs(cached));
    if (!ok) mismatches.push({ ref: c.ref, formula: c.formula, expected, cached: c.cached });
  }
  return { mismatches, unverifiable, checked };
}
