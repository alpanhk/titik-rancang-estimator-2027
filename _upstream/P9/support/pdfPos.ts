// Ekstraktor teks PDF berposisi (x, y) untuk dokumen keluaran volumeP8.
// Penulis PDF app memakai pola operator: BT /F1 <size> Tf <x> <y> Td (<teks>) Tj ET.
// Setiap Tj pada stream wajib tertangkap pola ini; bila tidak, fungsi melempar galat
// (bukti kelengkapan, bukan asumsi).
import { inflateSync } from "node:zlib";

const CP1252: Record<number, number> = {
  0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x0192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021,
  0x88: 0x02c6, 0x89: 0x2030, 0x8a: 0x0160, 0x8b: 0x2039, 0x8c: 0x0152, 0x8e: 0x017d, 0x91: 0x2018,
  0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02dc,
  0x99: 0x2122, 0x9a: 0x0161, 0x9b: 0x203a, 0x9c: 0x0153, 0x9e: 0x017e, 0x9f: 0x0178,
};
function byteToChar(b: number): string {
  if (b >= 0x20 && b <= 0x7e) return String.fromCharCode(b);
  if (b >= 0xa0) return String.fromCharCode(b);
  return String.fromCharCode(CP1252[b] ?? 0x3f);
}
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
      out += byteToChar(src.charCodeAt(i) & 0xff);
      continue;
    }
    const nx = src[++i];
    if (nx === undefined) break;
    if (nx === "n") out += "\n";
    else if (nx === "r") out += "\r";
    else if (nx === "t") out += "\t";
    else if (nx === "(" || nx === ")" || nx === "\\") out += nx;
    else if (/[0-7]/.test(nx)) {
      let oct = nx;
      while (oct.length < 3 && /[0-7]/.test(src[i + 1] ?? "")) oct += src[++i];
      out += byteToChar(parseInt(oct, 8) & 0xff);
    } else out += nx;
  }
  return out;
}

export interface PosText {
  page: number;
  font: string;
  size: number;
  x: number;
  y: number;
  text: string;
}

/** Semua Tj berposisi; halaman 1-based mengikuti urutan content stream. */
export function pdfPositioned(bytes: Uint8Array): PosText[] {
  const raw = latin1(bytes);
  const items: PosText[] = [];
  let page = 0;
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (const m of raw.matchAll(re)) {
    const dictStart = raw.lastIndexOf("<<", m.index ?? 0);
    const dict = raw.slice(dictStart, m.index ?? 0);
    let data: Uint8Array = Uint8Array.from(m[1], (ch) => ch.charCodeAt(0) & 0xff);
    if (/\/FlateDecode/.test(dict)) {
      try {
        data = new Uint8Array(inflateSync(data));
      } catch {
        continue; // stream bukan konten teks
      }
    }
    const content = latin1(data);
    if (!/\bTj\b/.test(content)) continue;
    page++;
    const opRe = /BT \/(F\d) ([\d.]+) Tf ([\d.]+) ([\d.]+) Td \(((?:[^()\\]|\\.)*)\) Tj ET/g;
    const all = [...content.matchAll(opRe)];
    const tjCount = (content.match(/\bTj\b/g) ?? []).length;
    if (all.length !== tjCount) throw new Error(`pola Tj tidak lengkap: ${all.length}/${tjCount} pada halaman ${page}`);
    for (const o of all) {
      items.push({ page, font: o[1], size: Number(o[2]), x: Number(o[3]), y: Number(o[4]), text: unescapePdf(o[5]) });
    }
  }
  return items;
}

export interface PosLine {
  page: number;
  y: number;
  items: PosText[];
}

/** Kelompokkan item per baris visual (halaman + y dibulatkan 2 desimal), urut x. */
export function pdfLines(items: PosText[]): PosLine[] {
  const map = new Map<string, PosLine>();
  for (const it of items) {
    const key = `${it.page}\u0000${it.y.toFixed(2)}`;
    let ln = map.get(key);
    if (!ln) {
      ln = { page: it.page, y: it.y, items: [] };
      map.set(key, ln);
    }
    ln.items.push(it);
  }
  const out = [...map.values()];
  for (const ln of out) ln.items.sort((a, b) => a.x - b.x);
  return out.sort((a, b) => a.page - b.page || b.y - a.y);
}
