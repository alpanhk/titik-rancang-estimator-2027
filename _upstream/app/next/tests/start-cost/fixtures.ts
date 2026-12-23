// START_COST — fixture sintetis untuk peta kasus Kurva S dan M01.
//
// Prinsip: seluruh angka dipilih agar dapat dihitung tangan, dan nilai
// pembandingnya ditulis eksplisit sebagai konstanta (bukan diambil dari kode
// aplikasi). Berkas ini hanya DATA + nilai acuan; tidak mengimpor logika domain.
import type {
  OpnameEntry,
  Project,
  ProjectInfo,
  Resource,
  SnapshotProyek,
  WorkItem,
} from "../../src/domain/types";
import type { UniversalEntry } from "../../src/domain/universalHsd";
import type { PriceDecisionInput } from "../../src/domain/catalogProject";

/** Info proyek netral; field lain diisi 0 agar tidak ada faktor tersembunyi. */
export function costInfo(over: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    schema: 8,
    name: "Proyek Sintetis START_COST",
    lokasi: "3175",
    tahun: 2026,
    pemilik: "Pemilik Uji",
    sumberHarga: "Fixture sintetis START_COST",
    acuan: "START_COST",
    overhead: 0,
    profit: 0,
    ppn: 0,
    durasi: 4,
    minggu: 2,
    luas: 0,
    lantai: 1,
    ...over,
  };
}

/** Proyek minimal dengan field wajib; `over` menimpa bagian yang relevan. */
export function costProject(items: WorkItem[], over: Partial<Project> = {}): Project {
  return {
    id: "P-START-COST",
    info: costInfo(),
    items,
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
    ...over,
  };
}

// ---------------------------------------------------------------------------
// Kurva S
// ---------------------------------------------------------------------------

export interface KurvaFixture {
  project: Project;
  durasi: number;
  week: number;
  /** Rencana kumulatif % t=0..4 (hitung tangan). */
  plan: number[];
  /** Aktual kumulatif % pada minggu laporan 2 (bobot progres efektif). */
  actual: number[];
  /** PV kumulatif Rp t=0..4 (basis totalDirect). */
  pv: number[];
  evm: {
    bac: number;
    pv: number;
    ev: number;
    ac: number;
    cpi: number;
    spi: number;
    forecast: number;
    pctComplete: number;
  };
}

/**
 * Hitung tangan:
 *   a1 = item i1 3 × 200 = 600 ; a2 = item i2 2 × 100 = 200 ; total bobot 800.
 *   Jadwal a1 [0,2) ; a2 [1,4) ; minggu laporan 2 ; durasi 4.
 *   Rencana(t) = (600·clamp(t/2) + 200·clamp((t-1)/3)) / 800 × 100
 *              = [0 ; 37,5 ; 83,333… ; 91,666… ; 100]
 *   Opname: a1 50% minggu 1, a2 100% minggu 2.
 *   Aktual(t) = bobot progres efektif pada min(t,2) / 800 × 100
 *              = [0 ; 37,5 ; 62,5 ; 62,5 ; 62,5]
 *   PV(t) = 600·clamp(t/2) + 200·clamp((t-1)/3)
 *         = [0 ; 300 ; 666,666… ; 733,333… ; 800]
 *   EVM minggu 2: BAC 800 ; PV 666,666… ; EV 500 ; AC 50.000.
 */
export function kurvaSFixture(): KurvaFixture {
  const items: WorkItem[] = [
    { id: "g0", level: 0, type: "group", name: "BAB KS" },
    { id: "a1", level: 1, type: "group", name: "Aktivitas A" },
    { id: "i1", level: 2, type: "item", name: "Pekerjaan A", unit: "m²", qty: 3, price: 200 },
    { id: "a2", level: 1, type: "group", name: "Aktivitas B" },
    { id: "i2", level: 2, type: "item", name: "Pekerjaan B", unit: "m²", qty: 2, price: 100 },
  ];
  const opname: OpnameEntry[] = [
    { id: "OP-A1-W1", week: 1, activityId: "a1", pct: 50, note: "" },
    { id: "OP-A2-W2", week: 2, activityId: "a2", pct: 100, note: "" },
  ];
  const project = costProject(items, {
    info: costInfo({ durasi: 4, minggu: 2 }),
    sched: { a1: { start: 0, dur: 2 }, a2: { start: 1, dur: 3 } },
    act: { a1: 50000 },
    commercial: { opname },
    schedule: { calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5], holidays: [] } },
  });
  return {
    project,
    durasi: 4,
    week: 2,
    plan: [0, 37.5, 250 / 3, 275 / 3, 100],
    actual: [0, 37.5, 62.5, 62.5, 62.5],
    pv: [0, 300, 2000 / 3, 2200 / 3, 800],
    evm: {
      bac: 800,
      pv: 2000 / 3,
      ev: 500,
      ac: 50000,
      cpi: 0.01,
      spi: 0.75,
      forecast: 16 / 3,
      pctComplete: 62.5,
    },
  };
}

// ---------------------------------------------------------------------------
// M01
// ---------------------------------------------------------------------------

export const M01_MASTER_PRICE = 1500; // master: M01 Semen Portland kg = 1.500
export const M01_OVERRIDE = 4000; // harga SSH sintetis yang dipetakan
export const M01_BASE_TOTAL = 345000; // (3×1.500 + 0,25×80.000)×10 + 2×50.000
export const M01_OVERRIDE_TOTAL = 420000; // (3×4.000 + 0,25×80.000)×10 + 2×50.000

export const M01_CUSTOM: Resource = { id: "M01", kind: "bahan", name: "Semen Portland proyek", unit: "kg", price: M01_MASTER_PRICE };
export const SYN_L: Resource = { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 };

/** Proyek sintetis M01: satu AHSP memakai M01×3 + SYN-L×0,25, plus baris harga langsung. */
export function m01Project(opts: {
  priceOv?: Record<string, number>;
  snapshot?: SnapshotProyek;
  /** Singkirkan custom M01 agar identitas master (Semen Portland) yang berlaku. */
  tanpaCustomM01?: boolean;
  revision?: number;
} = {}): Project {
  const customResources: Resource[] = [...(opts.tanpaCustomM01 ? [] : [M01_CUSTOM]), SYN_L];
  return costProject(
    [
      { id: "row-A", level: 1, type: "item", name: "Pasangan uji", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-D", level: 1, type: "item", name: "Langsung uji", unit: "OH", qty: 2, price: 50000 },
    ],
    {
      info: costInfo({ durasi: 1, minggu: 0 }),
      customResources,
      customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", comps: [["M01", 3], ["SYN-L", 0.25]] }],
      revision: opts.revision ?? 0,
      ...(opts.priceOv ? { priceOv: opts.priceOv } : {}),
      ...(opts.snapshot ? { snapshotProyek: opts.snapshot } : {}),
    },
  );
}

/** Referensi universal sintetis: kode M.01 adalah padanan legacy M01 (Semen Portland kg). */
export function m01Refs(): UniversalEntry[] {
  return [{ code: "M.01", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "SE47|bidang:C|kode:M.01|hal:30" }];
}

/** Dokumen TR-HSD/1 satu baris untuk M.01. */
export function m01Doc(value = M01_OVERRIDE): string {
  return JSON.stringify({
    format: "TR-HSD/1",
    area: "3374",
    period: "2026",
    rows: [{ code: "M.01", kind: "bahan", name: "Semen Portland", unit: "kg", value, sourceId: "bahan:0001", note: "fixture START_COST" }],
  });
}

/** Snapshot pin harga M01 (untuk kasus perlindungan pin). */
export function m01Pin(harga: number): SnapshotProyek {
  return {
    datasetId: "UJI",
    versiDatasetDipin: "UJI-1",
    priceBookId: "SMG-2026-S2",
    faktorSaatPin: 1,
    schemaVersion: "6",
    hargaEfektif: [{
      resourceId: "M01",
      datasetId: "UJI",
      versiDataset: "UJI-1",
      satuan: "kg",
      hargaDasarSaatPin: harga,
      faktorSaatPin: 1,
      hargaEfektif: harga,
      statusVerifikasiSaatPin: "uji",
    }],
    dikunciPada: "2026-12-18",
    hashSnapshot: "catalog-pin:uji",
  };
}

/** Keputusan harga eksplisit: katalog SSH-SEMEN dipetakan ke sumber daya proyek M01. */
export function m01Decision(over: Partial<PriceDecisionInput> = {}): PriceDecisionInput {
  return {
    resourceId: "M01",
    targetResourceId: "M01",
    catalogResourceId: "SSH-SEMEN",
    mappingExplicit: true,
    rowIds: ["row-A"],
    unit: "kg",
    effective: M01_OVERRIDE,
    observationId: "O1",
    verificationStatus: "verified",
    sourceId: "SRC-SSH",
    sourceLocator: "halaman 12",
    sourceHash: "a".repeat(64),
    kelas: "SSH",
    period: "2026-II",
    region: "3175",
    edition: "PAKET-1",
    taxIncluded: null,
    shippingIncluded: false,
    source: "SRC-SSH",
    context: { catalogVersion: "PAKET-1", region: "3175", period: "2026-II", source: "SRC-SSH" },
    ...over,
  };
}

/** Opsi pratinjau katalog: satu sumber katalog sintetis. */
export const M01_PREVIEW_OPTS = {
  catalogVersion: "PAKET-1",
  resources: [{ id: "SSH-SEMEN", name: "Semen SSH", unit: "kg", kind: "bahan" as const }],
};
