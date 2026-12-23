// Emitter .xlsx asli Dokumen60 (integrator): OOXML ZIP stored tanpa dependensi baru.
// Sel turunan memakai FORMULA AKTIF Excel (<f>) dengan nilai cache (= hasil hitung domain),
// sehingga membuka ulang di Excel/LibreOffice menghitung ulang dari sel sumbernya.
// Bentuk formula kontrak: "sum:<kol>" | "prod:i,j" | "div:i,j" | "pct:i,j" (kolom 0-based dalam seksi).
// Pembulatan G1 membawa kebijakan proyeknya secara eksplisit pada sel:
// "fround:<kol>:<barisFoot>:<kelipatan>:<nearest|down|none>" (vround analog per baris data),
// sehingga formula hitung-ulang selalu memakai kelipatan/arah yang sama dengan cache
// tersimpan — bukan ROUNDDOWN(-3) tetap. Bentuk lama tanpa sufiks tetap diterima dan
// kebijakannya diturunkan dari Project yang diekspor (default paritas nextRequest).
import { terbilang } from "../../core/format";
import type { Project } from "../types";
import { cellVal, isFCell, type Cell, type ReportDoc, type Section } from "./contract";

const esc = (s: unknown): string =>
  String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const colLetter = (idx: number): string => {
  let s = "";
  let n = idx + 1;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};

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

interface ZipEntry { name: string; data: Uint8Array }
function zipStored(entries: ZipEntry[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (b: Uint8Array) => { chunks.push(b); offset += b.length; };
  for (const e of entries) {
    const nameB = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 flag
    local.setUint16(8, 0, true); // stored
    local.setUint16(10, 0, true); local.setUint16(12, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, nameB.length, true);
    local.setUint16(28, 0, true);
    push(new Uint8Array(local.buffer)); push(nameB); push(e.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true); cen.setUint16(10, 0, true);
    cen.setUint16(12, 0, true); cen.setUint16(14, 0, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, e.data.length, true);
    cen.setUint32(24, e.data.length, true);
    cen.setUint16(28, nameB.length, true);
    cen.setUint32(42, offset - 30 - nameB.length - e.data.length, true);
    central.push(new Uint8Array(cen.buffer), nameB);
  }
  const centralStart = offset;
  let centralSize = 0;
  for (const b of central) { push(b); centralSize += b.length; }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));
  const out = new Uint8Array(offset);
  let o = 0;
  for (const b of chunks) { out.set(b, o); o += b.length; }
  return out;
}

const sheetName = (doc: ReportDoc): string => {
  const s = `${doc.id} ${doc.title}`.replace(/[\\/?*\[\]:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31);
  return s || doc.id;
};

type RoundMode = "nearest" | "down" | "none";
interface RoundPolicy {
  multiple: number;
  mode: RoundMode;
}

/** Kebijakan cadangan untuk bentuk lama fround/vround tanpa sufiks: default paritas
 * 1000/ke bawah, setelan eksplisit proyek (termasuk kelipatan 0 dan roundDown=false
 * untuk terdekat) dihormati. Nilai tidak sah jatuh ke default paritas lama. */
const projectRoundPolicy = (p: Project): RoundPolicy => {
  const r = p.info?.rounding;
  const multiple = typeof r === "number" && Number.isFinite(r) && r >= 0 ? r : 1000;
  if (multiple === 0) return { multiple, mode: "none" };
  const rd = p.info?.roundDown;
  return { multiple, mode: typeof rd === "boolean" ? (rd ? "down" : "nearest") : "down" };
};

/** Sufiks eksplisit sel menang atas kebijakan cadangan proyek; sufiks tidak sah -> null (tanpa formula). */
const parseRoundSuffix = (parts: string[], fallback: RoundPolicy): RoundPolicy | null => {
  const multS = parts[3];
  const modeS = parts[4];
  if (multS === undefined && modeS === undefined) return fallback;
  const multiple = Number(multS);
  if (!Number.isFinite(multiple) || multiple < 0) return null;
  if (multiple === 0 || modeS === "none") return { multiple, mode: "none" };
  if (modeS === "nearest" || modeS === "down") return { multiple, mode: modeS };
  return null;
};

/**
 * Formula pembulatan satu sel. Sengaja hanya memakai ROUNDDOWN/IF/aritmetika —
 * fungsi yang sama yang sudah dipakai emitter lama dan yang dapat dihitung ulang
 * evaluator independen di repo — dengan makna setara ROUND/INT Excel untuk semua tanda:
 * - down (Math.floor ke kelipatan): ROUNDDOWN memotong ke nol, jadi koreksi -1 unit
 *   hanya bila hasil potong itu masih di atas nilai asal (hanya mungkin untuk negatif
 *   bukan-kelipatan), sehingga hasilnya lantai matematis, bukan potong ke nol.
 * - nearest (setengah menjauhi nol, seperti Excel ROUND/Rust): potong(|q| ditambah
 *   0,5 searah tanda) — tanda negatif memakai -0,5 agar titik tengah tepat menjauhi nol.
 * - none: identitas ke sel dasar sebelum pembulatan.
 */
const roundFormula = (ref: string, pol: RoundPolicy): string => {
  if (pol.mode === "none" || pol.multiple === 0) return ref;
  const m = String(pol.multiple);
  if (pol.mode === "down") {
    return `(ROUNDDOWN(${ref}/${m},0)-IF(ROUNDDOWN(${ref}/${m},0)*${m}>${ref},1,0))*${m}`;
  }
  return `ROUNDDOWN(${ref}/${m}+IF(${ref}<0,-0.5,0.5),0)*${m}`;
};

function resolveFormula(f: string, selfCol: number, row: number, firstData: number, lastData: number, footFirst?: number, fallbackRound: RoundPolicy = { multiple: 1000, mode: "down" }): string | null {
  const L = (i: number, r: number) => `${colLetter(i)}${r}`;
  if (f.startsWith("sumidx:")) {
    const [, colS, idxS] = f.split(":");
    const col = Number(colS);
    const idxs = String(idxS ?? "").split(",").map(Number).filter((n) => isFinite(n));
    if (!isFinite(col) || !idxs.length) return null;
    return `SUM(${idxs.map((i) => L(col, firstData + i)).join(",")})`;
  }
  if (f.startsWith("pctsum:")) {
    const col = Number(f.slice("pctsum:".length));
    if (!isFinite(col) || lastData < firstData) return null;
    const range = `${L(col, firstData)}:${L(col, lastData)}`;
    return `IF(SUM(${range})=0,0,${L(col, row)}/SUM(${range})*100)`;
  }
  const vert = (kind: string, base: number): string | null => {
    const m = f.slice(kind.length + 1).split(":");
    const col = Number(m[0]);
    const [a, b] = String(m[1] ?? "").split(",").map(Number);
    if (!isFinite(col) || !isFinite(a)) return null;
    const ca = L(col, base + a);
    if (kind.startsWith("v") || kind.startsWith("f")) {
      if (kind.endsWith("sub")) return `${ca}-${L(col, base + b)}`;
      if (kind.endsWith("add")) return `${ca}+${L(col, base + b)}`;
      if (kind.endsWith("pct")) return `${ca}*${b}/100`;
    }
    return null;
  };
  if (f.startsWith("vround:")) {
    const parts = f.split(":");
    const col = Number(parts[1]), idx = Number(parts[2]);
    if (!isFinite(col) || !isFinite(idx)) return null;
    const pol = parseRoundSuffix(parts, fallbackRound);
    return pol ? roundFormula(L(col, firstData + idx), pol) : null;
  }
  if (f.startsWith("vsub:") || f.startsWith("vadd:")) return vert(f.slice(0, 4), firstData);
  if (f.startsWith("vpct:")) return vert("vpct", firstData);
  if (footFirst !== undefined) {
    if (f.startsWith("fsub:") || f.startsWith("fadd:")) return vert(f.slice(0, 4), footFirst);
    if (f.startsWith("fpct:")) return vert("fpct", footFirst);
    if (f.startsWith("fround:")) {
      const parts = f.split(":");
      const col = Number(parts[1]), idx = Number(parts[2]);
      if (!isFinite(col) || !isFinite(idx)) return null;
      const pol = parseRoundSuffix(parts, fallbackRound);
      return pol ? roundFormula(L(col, footFirst + idx), pol) : null;
    }
  }
  const [kind, rest] = f.split(":");
  if (kind === "sum") {
    const col = Number(rest);
    if (!isFinite(col) || lastData < firstData) return null;
    return `SUM(${L(col, firstData)}:${L(col, lastData)})`;
  }
  const [a, b] = String(rest ?? "").split(",").map(Number);
  if (!isFinite(a) || !isFinite(b)) return null;
  if (kind === "prod") return `${L(a, row)}*${L(b, row)}`;
  if (kind === "div") return `IF(${L(b, row)}=0,0,${L(a, row)}/${L(b, row)})`;
  if (kind === "pct") return `IF(${L(b, row)}=0,0,${L(a, row)}/${L(b, row)}*100)`;
  void selfCol;
  return null;
}

const styleFor = (kind?: string): number => (kind === "money" ? 2 : kind === "pct" ? 3 : kind === "num" ? 4 : 0);

function cellXml(cell: Cell, col: number, row: number, ctx: { first: number; last: number; kind?: string; head?: boolean; footFirst?: number; round?: RoundPolicy }): string {
  const ref = `${colLetter(col)}${row}`;
  const style = ctx.head ? 1 : styleFor(ctx.kind);
  const sAttr = style ? ` s="${style}"` : "";
  const v = cellVal(cell);
  if (v === null || v === "") return `<c r="${ref}"${sAttr}/>`;
  if (typeof v === "number") {
    if (isFCell(cell) && cell.f) {
      const f = resolveFormula(cell.f, col, row, ctx.first, ctx.last, ctx.footFirst, ctx.round);
      if (f) return `<c r="${ref}"${sAttr}><f>${esc(f)}</f><v>${v}</v></c>`;
    }
    return `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${sAttr}><is><t>${esc(v)}</t></is></c>`;
}

function sheetXml(doc: ReportDoc, p: Project, paper: string, orient: string): string {
  const roundPol = projectRoundPolicy(p);
  let r = 0;
  const rows: string[] = [];
  const row = (cells: string[]) => { r++; rows.push(`<row r="${r}">${cells.join("")}</row>`); };
  const textRow = (txt: string, col = 0, styleHead = false) => row([cellXml(txt, col, r + 1, { first: 0, last: -1, head: styleHead })]);
  textRow(doc.title.toUpperCase(), 0, true);
  textRow(p.info.name);
  textRow(`${doc.id} · ${doc.phase} · ${doc.purpose}`);
  row([]);
  for (const sec of doc.sections) {
    if (sec.title) textRow(sec.title, 0, true);
    if (sec.note) textRow(sec.note);
    const headRow = r + 1;
    row(sec.columns.map((c, i) => cellXml(c.unit ? `${c.label} (${c.unit})` : c.label, i, headRow, { first: 0, last: -1, head: true })));
    const first = r + 1;
    const last = first + sec.rows.length - 1;
    sec.rows.forEach((cells, ri) => {
      const thisRow = first + ri;
      row(sec.columns.map((_, ci) => cellXml(cells[ci] ?? null, ci, thisRow, { first, last, kind: sec.columns[ci]?.kind, round: roundPol })));
    });
    const footFirst = (sec.foot && sec.foot.length ? r + 1 : undefined);
    for (const cells of sec.foot ?? []) {
      const thisRow = r + 1;
      row(sec.columns.map((_, ci) => cellXml(cells[ci] ?? null, ci, thisRow, { first, last, kind: sec.columns[ci]?.kind, footFirst, round: roundPol })));
    }
    row([]);
  }
  // U11: jejak teknis adalah lampiran audit terpisah di akhir lembar, bukan isi laporan klien.
  if (doc.traces.length) {
    textRow("Lampiran audit — jejak sumber perhitungan", 0, true);
    for (const t of doc.traces) textRow(t);
  }
  if (doc.terbilang != null) textRow(`Terbilang: ${terbilang(doc.terbilang)}`);
  for (const b of doc.blockers) textRow(`PENAHAN FINAL: ${b}`);
  if (doc.signRole) {
    textRow(`Mengetahui, ${doc.signRole}`);
    textRow(p.info.pemilik || "(nama belum diisi di Info Proyek)");
  }
  const maxCol = Math.max(1, ...doc.sections.map((s) => s.columns.length));
  const widths = new Map<number, number>();
  for (const s of doc.sections) s.columns.forEach((c, i) => { if (c.width && !widths.has(i)) widths.set(i, c.width); });
  const cols = Array.from({ length: maxCol }, (_, i) =>
    `<col min="${i + 1}" max="${i + 1}" width="${widths.get(i) ?? (i === 0 ? 34 : 16)}" customWidth="1"/>`).join("");
  const paperSize = paper === "A3" ? 8 : 9; // 9=A4 (OOXML tidak mengenal F4/kustom — ukuran eksak F4/kustom berlaku pada jalur PDF/cetak)
  const orientXml = orient === "landscape" ? "landscape" : "portrait";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colLetter(maxCol - 1)}${Math.max(r, 1)}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${rows.join("")}</sheetData><pageSetup paperSize="${paperSize}" orientation="${orientXml}" fitToWidth="1" fitToHeight="0"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/></worksheet>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** Satu dokumen laporan -> satu lembar .xlsx formula-aktif. */
export function emitReportXlsx(doc: ReportDoc, p: Project, opts?: { paper?: string; orient?: string }): Uint8Array<ArrayBuffer> {
  return emitReportsXlsx([doc], p, opts);
}

/** Paket ekspor: beberapa dokumen -> beberapa lembar dalam satu .xlsx. */
export function emitReportsXlsx(docs: ReportDoc[], p: Project, opts?: { paper?: string; orient?: string }): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const sheetNames = docs.map(sheetName);
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${docs.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${docs.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${docs.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${docs.map((_, i) => `<sheet name="${esc(sheetNames[i])}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`;
  return zipStored([
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rels) },
    { name: "xl/workbook.xml", data: enc.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(wbRels) },
    { name: "xl/styles.xml", data: enc.encode(STYLES) },
    ...docs.map((d, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(sheetXml(d, p, opts?.paper ?? "A4", opts?.orient ?? "portrait")) })),
  ]);
}
