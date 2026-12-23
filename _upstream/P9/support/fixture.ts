// Fixture sintetis P9 (pendamping regresi) untuk proyek Multi-RAB DUA GEDUNG.
// Semua data sintetis; tidak ada data proyek pengguna.
//
// Isi:
// - Gedung A (sheet MN-1, aktif): rincian lama dinding 25,82 m²; tabel TA dengan
//   rujukan antarbaris A1 (C1, C2) + rujukan bernama (VC-A-P/VC-A-L); qty langsung;
//   baris lama yang merujuk pekerjaan di Gedung B.
// - Gedung B (sheet SHT-B, nonaktif): qty 2,5; tabel TB yang merujuk pekerjaan
//   Gedung A lewat kolom referensi (faktor 2 -> 51,64).
//
// Angka tangan:
// - IA-1 = 10×3,5 − 2×(0,9×2,1) − 3×(1,5×1,2) = 25,82
// - TA   = 35 + (35 − 1,8) + (33,2×0,5) = 35 + 33,2 + 16,6 = 84,8
// - IA-3 = qty 4,32
// - IA-4 = ref item IB-1 = 2,5
// - IB-1 = qty 2,5
// - IB-2 = ref item IA-1 × 2 = 51,64
// - m²   = 25,82 + 84,8 + 51,64 = 162,26 ; m³ = 4,32 + 2,5 + 2,5 = 9,32
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { addNode, enableMulti, moveNode, replaceSheet } from "@/domain/multiO";

export const SHEET_A = "MN-1";
export const SHEET_B = "SHT-B";

export const info = (name = "Proyek Regresi P9"): ProjectInfo => ({
  name,
  lokasi: "Lampung Selatan",
  tahun: 2026,
  pemilik: "Uji Sintetis",
  sumberHarga: "Survei sintetis",
  acuan: "Acuan uji",
  overhead: 5,
  profit: 5,
  ppn: 11,
  durasi: 20,
  minggu: 1,
  luas: 100,
  lantai: 2,
});

export const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project => ({
  id: "P-P9-REG",
  info: info(),
  items,
  notes: {},
  sched: {},
  prog: {},
  act: {},
  hasModel: false,
  ...extra,
});

/** Tabel pembanding: rumus hanya memakai ID kolom (bukan alamat A1), aman saat kolom digeser. */
export const tableNamed = (): VolumeTable => ({
  id: "VT-N",
  name: "Tabel bernama",
  schema: 1,
  columns: [
    { id: "VC-N-P", name: "Nilai P", type: "number", unit: "m" },
    { id: "VC-N-L", name: "Nilai L", type: "number", unit: "m" },
    { id: "VC-N-ISI", name: "Hasil", type: "formula", unit: "m²", role: "output" },
  ],
  rows: [{ id: "VTR-N1", cells: { "VC-N-P": { raw: "6", value: 6 }, "VC-N-L": { raw: "7", value: 7 }, "VC-N-ISI": { raw: "=VC-N-P*VC-N-L", value: 42 } } }],
  outputColumnId: "VC-N-ISI",
});

/** Tabel Gedung A: kolom [P, L, ISI, REF, CAT]; rujukan antarbaris A1 pada ISI. */
export const tableA = (): VolumeTable => ({
  id: "VT-A",
  name: "Dinding A",
  schema: 1,
  columns: [
    { id: "VC-A-P", name: "Panjang", type: "number", unit: "m", role: "dimension" },
    { id: "VC-A-L", name: "Lebar", type: "number", unit: "m", role: "dimension" },
    { id: "VC-A-ISI", name: "Isi", type: "formula", unit: "m²", role: "output" },
    { id: "VC-A-REF", name: "Ref dinding", type: "reference" },
    { id: "VC-A-CAT", name: "Catatan", type: "text" },
  ],
  rows: [
    {
      id: "VTR-A1",
      cells: {
        "VC-A-P": { raw: "10", value: 10 },
        "VC-A-L": { raw: "3,5", value: 3.5 },
        "VC-A-ISI": { raw: "=VC-A-P*VC-A-L", value: 35 },
        "VC-A-REF": { value: 25.82, refIds: ["IA-1"] },
        "VC-A-CAT": { value: "baris-1" },
      },
    },
    {
      id: "VTR-A2",
      cells: {
        "VC-A-P": { raw: "2", value: 2 },
        "VC-A-L": { raw: "0,9", value: 0.9 },
        "VC-A-ISI": { raw: "=C1-VC-A-P*VC-A-L", value: 33.2 },
        "VC-A-CAT": { value: "baris-2" },
      },
    },
    {
      id: "VTR-A3",
      cells: {
        "VC-A-P": { raw: "4", value: 4 },
        "VC-A-L": { raw: "0,5", value: 0.5 },
        "VC-A-ISI": { raw: "=C2*0,5", value: 16.6 },
        "VC-A-CAT": { value: "baris-3" },
      },
    },
  ],
  outputColumnId: "VC-A-ISI",
});

/** Tabel Gedung B: kolom referensi (keluaran) merujuk item IA-1 di sheet MN-1, faktor 2. */
export const tableB = (): VolumeTable => ({
  id: "VT-B",
  name: "Plesteran B",
  schema: 1,
  columns: [
    {
      id: "VC-B-REF",
      name: "Ref dinding A",
      type: "reference",
      unit: "m²",
      ref: { kind: "item", id: "IA-1", sheetId: SHEET_A, factor: 2 },
    },
    { id: "VC-B-KET", name: "Keterangan", type: "text" },
  ],
  rows: [{ id: "VTR-B1", cells: { "VC-B-REF": { value: 51.64, refIds: ["IA-1"] }, "VC-B-KET": { value: "2 sisi" } } }],
  outputColumnId: "VC-B-REF",
});

export const itemsA = (): WorkItem[] => [
  { id: "GA-BAB", level: 0, type: "group", name: "BAB I PEKERJAAN DINDING", meta: { lantai: "1", grid: "A-1", gambar: "A-05", revisi: "2" } },
  {
    id: "IA-1",
    level: 1,
    type: "item",
    name: "Dinding pasangan",
    unit: "m²",
    vol: [
      { id: "VA-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
      { id: "VA-2", ket: "Dikurangi pintu", kind: "pl", n: -2, p: 0.9, l: 2.1 },
      { id: "VA-3", ket: "Dikurangi jendela", kind: "pl", n: -3, p: 1.5, l: 1.2 },
    ],
  },
  {
    id: "IA-2",
    level: 1,
    type: "item",
    name: "Plesteran tabel A",
    unit: "m²",
    volTables: [tableA()],
    activeVolTableId: "VT-A",
  },
  { id: "GA-BAB2", level: 0, type: "group", name: "BAB II PEKERJAAN KOLOM" },
  { id: "IA-3", level: 1, type: "item", name: "Kolom K1", unit: "m³", qty: 4.32, qtyExpr: "=0,3*0,3*4*12" },
  {
    id: "IA-4",
    level: 1,
    type: "item",
    name: "Ambil galian B",
    unit: "m³",
    vol: [{ id: "VA-4", ket: "Ref galian B", kind: "n", n: 1, ref: { kind: "item", id: "IB-1", sheetId: SHEET_B } }],
  },
];

export const itemsB = (): WorkItem[] => [
  { id: "GB-BAB", level: 0, type: "group", name: "BAB I PEKERJAAN GALIAN" },
  { id: "IB-1", level: 1, type: "item", name: "Galian tanah", unit: "m³", qty: 2.5 },
  { id: "IB-2", level: 1, type: "item", name: "Plesteran ref A", unit: "m²", volTables: [tableB()], activeVolTableId: "VT-B" },
];

/** Proyek Multi-RAB dua gedung: gedung A berisi sheet aktif MN-1, gedung B berisi SHT-B. */
export function multiTwoBuildings(): Project {
  let p = enableMulti(proj(itemsA()), "RAB Gedung A");
  p = addNode(p, { id: "LOK-1", parentId: null, kind: "lokasi", name: "Lokasi Uji" });
  p = addNode(p, { id: "GDG-A", parentId: "LOK-1", kind: "gedung", name: "Gedung A" });
  p = addNode(p, { id: "GDG-B", parentId: "LOK-1", kind: "gedung", name: "Gedung B" });
  p = moveNode(p, SHEET_A, "GDG-A", 0);
  p = addNode(p, { id: SHEET_B, parentId: "GDG-B", kind: "rab", name: "RAB Gedung B" });
  p = replaceSheet(p, SHEET_B, proj(itemsB()));
  return p;
}

/** Angka tangan fixture utama. */
export const EXPECT = {
  IA_1: 25.82,
  IA_2: 84.8,
  IA_3: 4.32,
  IA_4: 2.5,
  IB_1: 2.5,
  IB_2: 51.64,
  unitM2: 25.82 + 84.8 + 51.64,
  unitM3: 4.32 + 2.5 + 2.5,
} as const;
