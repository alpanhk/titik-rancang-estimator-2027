// Fixture uji P9 (A9) — proyek bentuk 02 (tunggal lama), O (multi) dan P (data volume).
// Data sintetis; tidak ada data proyek nyata.
import type { Project, ProjectInfo, VolRow, VolumeTable, WorkItem } from "@/domain/types";

export const info = (name = "Proyek Uji P9"): ProjectInfo => ({
  name,
  lokasi: "Lampung",
  tahun: 2026,
  pemilik: "",
  sumberHarga: "",
  acuan: "",
  overhead: 0,
  profit: 0,
  ppn: 11,
  durasi: 7,
  minggu: 0,
  luas: 0,
  lantai: 1,
});

export const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project => ({
  id: "P-P9",
  info: info(),
  items,
  notes: {},
  sched: {},
  prog: {},
  act: {},
  hasModel: false,
  ...extra,
});

export const item = (extra: Partial<WorkItem> = {}): WorkItem => ({
  id: "WI-1",
  level: 0,
  type: "item",
  name: "Dinding",
  unit: "m²",
  ...extra,
});

export const volRow = (extra: Partial<VolRow> = {}): VolRow => ({
  id: "VR-1",
  ket: "Dinding bersih",
  kind: "pl",
  n: 1,
  p: 10,
  l: 3.5,
  ...extra,
});

/** Tabel 3 kolom dengan satu baris: P 10 × L 3,5 = 35 m². */
export const tabel = (extra: Partial<VolumeTable> = {}): VolumeTable => ({
  id: "VT-1",
  name: "Tabel Dinding",
  schema: 1,
  columns: [
    { id: "VC-P", name: "P", type: "number", unit: "m", role: "dimension" },
    { id: "VC-L", name: "L", type: "number", unit: "m", role: "dimension" },
    { id: "VC-OUT", name: "Volume", type: "formula", unit: "m²", role: "output" },
  ],
  rows: [
    {
      id: "VTR-1",
      cells: {
        "VC-P": { raw: "10", value: 10 },
        "VC-L": { raw: "3,5", value: 3.5 },
        "VC-OUT": { raw: "=VC-P*VC-L", value: 35 },
      },
    },
  ],
  outputColumnId: "VC-OUT",
  ...extra,
});

/** Bentuk "proyek 02": tunggal lama, tanpa data volume P. */
export const proyek02 = (): Project =>
  proj([item({ id: "WI-02", name: "Pekerjaan 02", vol: [volRow()], qty: 0 })]);

/** Bentuk O: multi-RAB dua sheet (SHT-A aktif di root, SHT-B nonaktif). */
export const proyekO = (): Project => {
  const sheetB = proj([item({ id: "WI-B", name: "Pekerjaan Sheet B" })], { id: "SHT-B", info: info("RAB B") });
  return {
    ...proj([item({ id: "WI-A", name: "Pekerjaan Sheet A" })], { id: "P-MULTI", info: info("Proyek Multi") }),
    multiRab: {
      version: 1,
      activeId: "SHT-A",
      nodes: [
        { id: "SHT-A", parentId: null, kind: "rab", name: "RAB A" },
        { id: "SHT-B", parentId: null, kind: "rab", name: "RAB B" },
      ],
      sheets: { "SHT-B": sheetB },
    },
  };
};

/** Bentuk P: tabel fleksibel aktif + pengaturan volume → berkas skema 8. */
export const proyekP = (): Project =>
  proj([item({ volTables: [tabel()], activeVolTableId: "VT-1" })], { volume: { unit: "m", dec: 2 } });
