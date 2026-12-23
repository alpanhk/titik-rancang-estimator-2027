// Dipakai ulang dari P13 (QA swarm P): ../Swarm-Dinamis-OP/P/agen/P13/support/pdf.ts
// Disalin ke P9/support agar bukti mandiri; isi logika tidak diubah.
// Ekstraktor teks PDF independen untuk mengaudit keluaran app:
// membaca content stream (mentah atau FlateDecode), mengambil literal string
// dari operator Tj/TJ, mengurai escape PDF dan memetakan byte WinAnsi (cp1252).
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
    else if (nx === "b") out += "\b";
    else if (nx === "f") out += "\f";
    else if (nx === "(" || nx === ")" || nx === "\\") out += nx;
    else if (/[0-7]/.test(nx)) {
      let oct = nx;
      while (oct.length < 3 && /[0-7]/.test(src[i + 1] ?? "")) oct += src[++i];
      out += byteToChar(parseInt(oct, 8) & 0xff);
    } else out += nx;
  }
  return out;
}

/** Ambil semua literal string dari satu content stream (Tj dan array TJ). */
function stringsOf(content: string): string[] {
  const out: string[] = [];
  // Literal string dengan paren seimbang dan escape.
  const re = /\((?:[^()\\]|\\.|\((?:[^()\\]|\\.)*\))*\)/g;
  for (const m of content.matchAll(re)) {
    // Hanya ambil string yang diikuti operator teks (Tj atau bagian array TJ).
    const after = content.slice((m.index ?? 0) + m[0].length).trimStart();
    const before = content.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0);
    if (after.startsWith("Tj") || after.startsWith("]") || before === "[") {
      out.push(unescapePdf(m[0].slice(1, -1)));
    }
  }
  return out;
}

/** Pisahkan PDF menjadi content stream per halaman (urutan stream = urutan halaman pada penulis app). */
export function pdfTextPages(bytes: Uint8Array): string[] {
  const raw = latin1(bytes);
  const pages: string[] = [];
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
    if (!/\bTj\b|\bTJ\b/.test(content)) continue;
    pages.push(stringsOf(content).join("\n"));
  }
  return pages;
}

/** Seluruh teks PDF, halaman demi halaman. */
export function pdfText(bytes: Uint8Array): string {
  return pdfTextPages(bytes).join("\n");
}

/** Jumlah halaman dari objek /Type /Page. */
export function pdfPageCount(bytes: Uint8Array): number {
  const raw = latin1(bytes);
  return [...raw.matchAll(/\/Type\s*\/Page\b(?!s)/g)].length;
}

/** Validasi struktur dasar: header, trailer, dan offset xref yang menunjuk "xref". */
export function pdfStructure(bytes: Uint8Array): { header: boolean; eof: boolean; xrefOk: boolean } {
  const raw = latin1(bytes);
  const header = raw.startsWith("%PDF-");
  const eof = raw.trimEnd().endsWith("%%EOF");
  const m = /startxref\s+(\d+)\s+%%EOF/.exec(raw);
  const xrefOk = !!m && raw.slice(Number(m[1]), Number(m[1]) + 4) === "xref";
  return { header, eof, xrefOk };
}
