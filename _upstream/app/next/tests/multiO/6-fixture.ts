// Fixture sintetis O6 (MultiEkspor) — TIDAK memakai data pengguna.
// Pohon mengikuti kontrak O1 secara struktural karena domain/multiO.ts (A1)
// belum ada pada gelombang ini; saat A1 tersedia, uji integrasi diulang dengan
// listSheets()/areaOf()/lockedO() miliknya.
import { AHSP_MAP } from "@/data/master";
import { defaultInfo } from "@/data/sample";
import type { MultiO6Node, MultiO6Rab } from "@/domain/multiO6model";
import type { Project, WorkItem } from "@/domain/types";

export const AHSP_CODE = "T.01";
export const AHSP_RES = AHSP_MAP.get(AHSP_CODE)?.comps[0]?.[0] ?? "R-TIDAK-ADA";

const item = (id: string, level: number, name: string, extra: Partial<WorkItem>): WorkItem => ({
  id,
  level,
  type: "item",
  name,
  unit: "m3",
  qty: 1,
  ...extra,
});

export function projectOf(id: string, name: string, items: WorkItem[], extra: Partial<Project> = {}): Project {
  return {
    id,
    info: { ...defaultInfo(name, "Lampung"), ppn: 11 },
    items,
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
    ...extra,
  };
}

export const sheetA = (): Project =>
  projectOf("P-A", "Struktur Asrama", [
    { id: "A-G1", level: 0, type: "group", name: "Pekerjaan Struktur" },
    item("A-I1", 1, "Beton uji A", { qty: 2, price: 100000 }),
    item("A-I2", 1, `Analisa ${AHSP_CODE} A`, { ahsp: AHSP_CODE, qty: 1, unit: "m2" }),
  ]);

export const sheetB = (): Project =>
  projectOf(
    "P-B",
    "Arsitektur Asrama",
    [
      { id: "B-G1", level: 0, type: "group", name: "Pekerjaan Arsitektur" },
      item("B-I1", 1, `Analisa ${AHSP_CODE} B (harga beda)`, { ahsp: AHSP_CODE, qty: 2, unit: "m2" }),
      item("B-I2", 1, "Pekerjaan bebas PPN", { qty: 1, price: 50000, unit: "ls", source: "[NONPPN]" }),
    ],
    { priceOv: { [AHSP_RES]: 999999 }, info: { ...defaultInfo("Arsitektur Asrama", "Lampung"), ppn: 12 } },
  );

export const sheetC = (): Project =>
  projectOf("P-C", "MEP Asrama", [
    { id: "C-G1", level: 0, type: "group", name: "Pekerjaan MEP" },
    item("C-I1", 1, `Analisa ${AHSP_CODE} C`, { ahsp: AHSP_CODE, qty: 3, unit: "m2" }),
  ]);

export const sheetD = (): Project =>
  projectOf("P-D", "Struktur Gedung B", [
    { id: "D-G1", level: 0, type: "group", name: "Pekerjaan Struktur" },
    item("D-I1", 1, "Beton uji D", { qty: 4, price: 75000 }),
    item("D-I2", 1, "Analisa salah kode", { qty: 1, ahsp: "ZZZ.99", unit: "kg" }),
  ]);

export function nodesFixture(): MultiO6Node[] {
  return [
    { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" },
    { id: "L2", parentId: null, kind: "lokasi", name: "Lampung Tengah", area: "1802" },
    { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Gedung Simulasi A" },
    { id: "G2", parentId: "L2", kind: "gedung", name: "Gedung Serbaguna" },
    { id: "R1", parentId: "G1", kind: "rab", name: "Struktur" },
    { id: "R2", parentId: "G1", kind: "rab", name: "Arsitektur" },
    { id: "R3", parentId: "G1", kind: "rab", name: "MEP" },
    { id: "R4", parentId: "G2", kind: "rab", name: "Struktur" },
  ];
}

/** Proyek multi: sheet aktif R1 = proyek root (dengan multiRab), sisanya di sheets.
 *  Identitas kontainer dinormalkan (id + info.name sama dengan root) sesuai
 *  invarian O1 §5; judul sheet tetap dari nama node. */
export function multiFixture(): Project {
  const root = sheetA();
  const normalize = (s: Project): Project => ({ ...s, id: root.id, info: { ...s.info, name: root.info.name } });
  const multi: MultiO6Rab = {
    version: 1,
    activeId: "R1",
    nodes: nodesFixture(),
    sheets: { R2: normalize(sheetB()), R3: normalize(sheetC()), R4: normalize(sheetD()) },
  };
  return { ...root, multiRab: multi };
}

export const SHEET_TITLES = ["Struktur", "Arsitektur", "MEP", "Struktur"] as const;
