// Fixture dan pembaca independen untuk uji penerimaan Q7 (III-D PROFESSIONAL CONSTRUCTION DOCUMENTS).
// Data sintetis berlabel uji; semua angka dihitung tangan di komentar.
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { addNode, enableMulti, replaceSheet } from "@/domain/multiO";
import { compute, summarize } from "@/domain/compute";
import type { ReportCtx } from "@/domain/reports/contract";

export const approx = (a: number, b: number, eps = 1e-9) =>
  Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

export const info = (over: Partial<ProjectInfo> = {}): ProjectInfo => ({
  name: "Proyek Q7 Sintetis", lokasi: "Lampung Selatan", tahun: 2026, pemilik: "Dinas Pekerjaan Uji",
  sumberHarga: "Survei sintetis Q7", acuan: "AHSP uji Q7", overhead: 5, profit: 5, ppn: 11,
  durasi: 20, minggu: 4, luas: 120, lantai: 2, ...over,
});

export const proj = (items: WorkItem[], extra: Partial<Project> = {}): Project => ({
  id: "P-Q7", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
});

export const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });

/**
 * Tabel dinding: 2 baris.
 * QR-1: 10 × 3,5 × 1 × 1 = 35 m²
 * QR-2: 2 × 1 × 2 × 1,5 = 6 m²  → total keluaran 41 m²
 */
export const tDinding = (): VolumeTable => ({
  id: "VT-Q7",
  name: "Tabel Dinding Q7",
  schema: 1,
  columns: [
    { id: "Q-P", name: "Panjang", type: "number", unit: "m", role: "dimension" },
    { id: "Q-L", name: "Lebar", type: "number", unit: "m", role: "dimension" },
    { id: "Q-JML", name: "Jumlah", type: "number" },
    { id: "Q-KOEF", name: "Koefisien", type: "number" },
    { id: "Q-KET", name: "Keterangan", type: "text" },
    { id: "Q-ISI", name: "Isi", type: "formula", role: "output" },
  ],
  rows: [
    { id: "QR-1", cells: { "Q-P": { raw: "10", value: 10 }, "Q-L": { raw: "3,5", value: 3.5 }, "Q-JML": { value: 1 }, "Q-KOEF": { value: 1 }, "Q-KET": { value: "Sisi luar" }, "Q-ISI": { raw: "=Q-P*Q-L", value: 35 } } },
    { id: "QR-2", cells: { "Q-P": { value: 2 }, "Q-L": { value: 1 }, "Q-JML": { value: 2 }, "Q-KOEF": { value: 1.5 }, "Q-KET": { value: "Sisi dalam" }, "Q-ISI": { raw: "=Q-P*Q-L*Q-JML*Q-KOEF", value: 6 } } },
  ],
  outputColumnId: "Q-ISI",
});

/**
 * I1 Dinding pasangan m²: 10×3,5 − 2×0,9×2,1 = 35 − 3,78 = 31,22
 * I2 Plesteran tabel   m²: keluaran tabel 41 (rincian lama 999 diabaikan)
 * I3 Galian manual     m³: qty langsung 4,32
 */
export const sheetItems = (): WorkItem[] => [
  { id: "GB1", level: 0, type: "group", name: "BAB I PEKERJAAN DINDING", meta: { lantai: "1", grid: "A-1", gambar: "A-05", revisi: "2" } },
  { id: "GS1", level: 1, type: "group", name: "Sub Dinding", meta: { zona: "A" } },
  {
    id: "I1", level: 2, type: "item", name: "Dinding pasangan", unit: "m²",
    vol: [
      { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
      { id: "VR-2", ket: "Dikurangi pintu", kind: "pl", n: -2, p: 0.9, l: 2.1 },
    ],
  },
  {
    id: "I2", level: 2, type: "item", name: "Plesteran tabel", unit: "m²",
    vol: [{ id: "VR-OLD", ket: "Rincian lama", kind: "n", n: 999 }],
    volTables: [tDinding()], activeVolTableId: "VT-Q7",
  },
  { id: "GB2", level: 0, type: "group", name: "BAB II PEKERJAAN GALIAN" },
  { id: "I3", level: 1, type: "item", name: "Galian manual", unit: "m³", qty: 4.32, qtyExpr: "=0,3*0,3*4*12" },
];

export const mainProject = (): Project => proj(sheetItems());

/** Varian bersih: item bertabel tanpa rincian lama (tidak ada potensi hitung ganda). */
export function cleanProject(): Project {
  const p = mainProject();
  const i2 = p.items.find((x) => x.id === "I2")!;
  delete i2.vol;
  return p;
}

/** Dua gedung: Gedung A (sheet RA berisi data utama) dan Gedung B (sheet R2 berisi I-B m³ qty 2,5). */
export function multiProject(): Project {
  let p = enableMulti(proj(sheetItems()), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "3604" });
  p = addNode(p, { id: "GED-A", parentId: "L1", kind: "gedung", name: "Gedung A" });
  p = addNode(p, { id: "GED-B", parentId: "L1", kind: "gedung", name: "Gedung B" });
  p = addNode(p, { id: "RA", parentId: "GED-A", kind: "rab", name: "RAB Gedung A" });
  p = addNode(p, { id: "R2", parentId: "GED-B", kind: "rab", name: "RAB Gedung B" });
  p = replaceSheet(p, "RA", { ...proj(sheetItems()), id: p.id, info: p.info });
  const bItems: WorkItem[] = [
    { id: "GB-B", level: 0, type: "group", name: "BAB B PEKERJAAN GALIAN" },
    { id: "I-B", level: 1, type: "item", name: "Galian B", unit: "m³", qty: 2.5 },
  ];
  p = replaceSheet(p, "R2", { ...proj(bItems), id: p.id, info: p.info });
  return p;
}

/** Tabel dengan cache keluaran basi (999) tetapi masukan segar 10 × 3,5 = 35. */
export function staleProject(): Project {
  const t = tDinding();
  const table: VolumeTable = {
    ...t,
    id: "VT-S",
    name: "Basi Q7",
    rows: [{ id: "SR1", cells: { "Q-P": { raw: "10", value: 10 }, "Q-L": { raw: "3,5", value: 3.5 }, "Q-JML": { value: 1 }, "Q-KOEF": { value: 1 }, "Q-ISI": { raw: "=Q-P*Q-L", value: 999 } } }],
  };
  return proj([{ id: "SI", level: 0, type: "item", name: "Basi", unit: "m²", volTables: [table], activeVolTableId: "VT-S" }]);
}

/** Proyek panjang untuk membuktikan page break: n item berurutan, volume langsung. */
export function bigProject(n: number): Project {
  const items: WorkItem[] = [{ id: "GB-BIG", level: 0, type: "group", name: "BAB BESAR" }];
  for (let i = 1; i <= n; i++) {
    items.push({ id: `BIG-${i}`, level: 1, type: "item", name: `Pekerjaan panjang ${i} untuk uji halaman`, unit: "m²", qty: i });
  }
  return proj(items);
}

// ---------- pembaca XLSX (ZIP stored + OOXML) ----------

const xmlUnesc = (s: string): string =>
  s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');

export interface XCell {
  col: string;
  row: number;
  v?: string;
  f?: string;
  text?: string;
}

/** Baca entri ZIP stored sebagai teks (emitter menulis tanpa kompresi). */
export function unzipStored(bytes: Uint8Array): Map<string, string> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  let off = 0;
  while (off + 30 <= bytes.length && dv.getUint32(off, true) === 0x04034b50) {
    const size = dv.getUint32(off + 18, true);
    const nameLen = dv.getUint16(off + 26, true);
    const extraLen = dv.getUint16(off + 28, true);
    const name = dec.decode(bytes.subarray(off + 30, off + 30 + nameLen));
    const data = bytes.subarray(off + 30 + nameLen + extraLen, off + 30 + nameLen + extraLen + size);
    out.set(name, dec.decode(data));
    off += 30 + nameLen + extraLen + size;
  }
  return out;
}

/** Sel satu lembar XML: nilai numerik/teks dan formula aktif. */
export function sheetCells(xml: string): XCell[] {
  const out: XCell[] = [];
  for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*)>(.*?)<\/c>/g)) {
    const inner = m[4];
    const f = /<f>([^<]*)<\/f>/.exec(inner)?.[1];
    const v = /<v>([^<]*)<\/v>/.exec(inner)?.[1];
    const t = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner)?.[1];
    out.push({
      col: m[1],
      row: Number(m[2]),
      ...(v !== undefined ? { v: xmlUnesc(v) } : {}),
      ...(f !== undefined ? { f: xmlUnesc(f) } : {}),
      ...(t !== undefined ? { text: xmlUnesc(t) } : {}),
    });
  }
  return out;
}

/** Baris per nomor: kolom -> sel. */
export function sheetRows(xml: string): Map<number, Map<string, XCell>> {
  const rows = new Map<number, Map<string, XCell>>();
  for (const c of sheetCells(xml)) {
    const r = rows.get(c.row) ?? new Map<string, XCell>();
    r.set(c.col, c);
    rows.set(c.row, r);
  }
  return rows;
}

// ---------- pembaca PDF (content stream per halaman) ----------

function decodePdfString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const n = raw[i + 1] ?? "";
    if (/[0-7]/.test(n)) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (n === "n") {
      out += "\n";
      i++;
    } else if (n === "r") {
      out += "\r";
      i++;
    } else if (n === "t") {
      out += "\t";
      i++;
    } else {
      out += n;
      i++;
    }
  }
  return out;
}

export interface PdfPageText {
  w: number;
  h: number;
  ops: string;
  texts: string[];
}

/** Halaman PDF: MediaBox + semua string Tj pada content stream-nya. */
export function pdfPages(bytes: Uint8Array): PdfPageText[] {
  const s = Buffer.from(bytes).toString("latin1");
  const boxes = [...s.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  const streams = [...s.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]);
  return streams.map((ops, i) => ({
    w: boxes[i]?.[0] ?? 0,
    h: boxes[i]?.[1] ?? 0,
    ops,
    texts: [...ops.matchAll(/\(((?:[^()\\]|\\.)*)\)\s*Tj/g)].map((m) => decodePdfString(m[1])),
  }));
}

/** Posisi Td (x,y) pada satu halaman - untuk memeriksa margin. */
export function tdPositions(ops: string): { x: number; y: number }[] {
  return [...ops.matchAll(/([\d.]+) ([\d.]+) Td/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
}

/** Semua teks PDF tergambar. */
export const pdfTexts = (bytes: Uint8Array): string[] => pdfPages(bytes).flatMap((p) => p.texts);
