// REF comparator — fixture sintetis.
//
// Prinsip: seluruh angka fixture dipilih agar dapat dihitung tangan, dan nilai
// acuannya ditulis eksplisit sebagai konstanta (bukan diambil dari kode aplikasi).
// Berkas ini hanya berisi DATA; tidak mengimpor logika domain.
import type {
  Ahsp,
  OpnameEntry,
  Project,
  ProjectInfo,
  Resource,
  SnapshotProyek,
  VolumeTable,
  WorkItem,
} from "@/domain/types";

/** Info proyek netral; field lain diisi 0 agar tidak ada faktor tersembunyi. */
export function refInfo(over: Partial<ProjectInfo> = {}): ProjectInfo {
  return {
    schema: 8,
    name: "Proyek Sintetis REF",
    lokasi: "Lokasi Uji",
    tahun: 2026,
    pemilik: "Pemilik Uji",
    sumberHarga: "Fixture sintetis REF",
    acuan: "REF",
    overhead: 0,
    profit: 0,
    ppn: 0,
    durasi: 10,
    minggu: 0,
    luas: 0,
    lantai: 1,
    ...over,
  };
}

/** Proyek minimal dengan field wajib; `over` menimpa bagian yang relevan. */
export function refProject(items: WorkItem[], over: Partial<Project> = {}): Project {
  return {
    id: "P-REF",
    info: refInfo(),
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
// Harga
// ---------------------------------------------------------------------------

export interface HargaExpected {
  /** overhead 8 + profit 2. */
  ohpPct: number;
  ahsp: { upah: number; bahan: number; alat: number; direct: number; ohp: number; total: number };
  item: Record<string, { price: number; volume: number; total: number; direct: number; totalDirect: number }>;
  summary: {
    a: number;
    x: number;
    dpp: number;
    ppnRate: number;
    pajak: number;
    totalAkhir: number;
    bulat: number;
    pembulatan: number;
    rap: number;
    taxableItems: number;
    nonTaxItems: number;
  };
  /** Kebutuhan sumber daya item i1 (qty = volume × koefisien). */
  needs: { id: string; qty: number; amount: number }[];
}

export interface HargaFixture {
  project: Project;
  resources: Resource[];
  ahsp: Ahsp;
  expected: HargaExpected;
}

/**
 * Hitung tangan:
 *   U1 0,5 × 100.000 = 50.000 | U2 0,1 × 150.000 = 15.000
 *   M1 2   ×  60.000 = 120.000 | M2 0,3 × 250.000 = 75.000
 *   A1 0,25 ×  20.000 = 5.000
 *   langsung = 265.000 ; OHP 10% = 26.500 ; harga satuan = 291.500
 */
export function hargaFixture(): HargaFixture {
  const resources: Resource[] = [
    { id: "U1", kind: "upah", name: "Tukang uji", unit: "OH", price: 100000 },
    { id: "U2", kind: "upah", name: "Mandor uji", unit: "OH", price: 150000 },
    { id: "M1", kind: "bahan", name: "Semen uji", unit: "sak", price: 60000 },
    { id: "M2", kind: "bahan", name: "Pasir uji", unit: "m³", price: 250000 },
    { id: "A1", kind: "alat", name: "Mixer uji", unit: "jam", price: 20000 },
  ];
  const ahsp: Ahsp = {
    code: "REF.1",
    name: "AHSP sintetis REF",
    unit: "m³",
    comps: [["U1", 0.5], ["U2", 0.1], ["M1", 2], ["M2", 0.3], ["A1", 0.25]],
  };
  const items: WorkItem[] = [
    { id: "g1", level: 0, type: "group", name: "BAB REF" },
    { id: "i1", level: 1, type: "item", name: "Beton sintetis", unit: "m³", ahsp: "REF.1", qty: 2 },
    { id: "i2", level: 1, type: "item", name: "Pasangan sintetis", unit: "m²", price: 110000, qty: 1.5 },
    // Token NONPPN lama pada uraian: item ini keluar dari dasar PPN.
    { id: "i3", level: 1, type: "item", name: "Pekerjaan bebas NONPPN", unit: "ls", price: 55000, qty: 2 },
  ];
  const project = refProject(items, {
    info: refInfo({ overhead: 8, profit: 2, ppn: 11, durasi: 10 }),
    customResources: resources,
    customAhsp: [ahsp],
  });
  const expected: HargaExpected = {
    ohpPct: 10,
    ahsp: { upah: 65000, bahan: 195000, alat: 5000, direct: 265000, ohp: 26500, total: 291500 },
    item: {
      i1: { price: 291500, volume: 2, total: 583000, direct: 265000, totalDirect: 530000 },
      i2: { price: 110000, volume: 1.5, total: 165000, direct: 100000, totalDirect: 150000 },
      i3: { price: 55000, volume: 2, total: 110000, direct: 50000, totalDirect: 100000 },
    },
    summary: {
      a: 858000,
      x: 110000,
      dpp: 748000,
      ppnRate: 11,
      pajak: 82280,
      totalAkhir: 940280,
      bulat: 940000,
      pembulatan: -280,
      rap: 780000,
      taxableItems: 2,
      nonTaxItems: 1,
    },
    needs: [
      { id: "A1", qty: 0.5, amount: 10000 },
      { id: "M1", qty: 4, amount: 240000 },
      { id: "M2", qty: 0.6, amount: 150000 },
      { id: "U1", qty: 1, amount: 100000 },
      { id: "U2", qty: 0.2, amount: 30000 },
    ],
  };
  return { project, resources, ahsp, expected };
}

/** Snapshot harga beku sintetis untuk menguji urutan priceOv > snapshot > master. */
export function refSnapshot(entries: [string, number][]): SnapshotProyek {
  return {
    datasetId: "DS-REF",
    versiDatasetDipin: "REF-1",
    priceBookId: "SMG-2026-S2",
    faktorSaatPin: 1,
    schemaVersion: "8",
    hargaEfektif: entries.map(([resourceId, hargaEfektif]) => ({
      resourceId,
      datasetId: "DS-REF",
      versiDataset: "REF-1",
      satuan: "OH",
      hargaDasarSaatPin: 100000,
      faktorSaatPin: 1,
      hargaEfektif,
      statusVerifikasiSaatPin: "belum-diverifikasi",
    })),
    dikunciPada: "2026-12-19T00:00:00+07:00",
    hashSnapshot: "sha256:ref-fixture",
  };
}

// ---------------------------------------------------------------------------
// Rumus
// ---------------------------------------------------------------------------

export interface RumusCase {
  expr: string;
  expected: number;
  note: string;
}
export interface RumusErrorCase {
  expr: string;
  error: string;
}

/** Kasus dengan nilai matematis jelas (bukan kasus ambigu unary setelah operator). */
export function rumusCases(): RumusCase[] {
  return [
    { expr: "=2*3,5+1", expected: 8, note: "desimal koma + presedensi" },
    { expr: "=(2+3)*4", expected: 20, note: "kurung" },
    { expr: "=10%*200", expected: 20, note: "persen = 0,10" },
    { expr: "=1.250,50+0,5", expected: 1251, note: "ribuan titik + desimal koma" },
    { expr: "=-2+3", expected: 1, note: "negasi di awal" },
    { expr: "=-(2+3)", expected: -5, note: "negasi kurung" },
    { expr: "=100/4/5", expected: 5, note: "asosiasi kiri pembagian" },
    { expr: "=2+3*4", expected: 14, note: "kali sebelum tambah" },
    { expr: "=1,5×4", expected: 6, note: "simbol kali" },
    { expr: "=10:4", expected: 2.5, note: "simbol bagi" },
    { expr: "=50%", expected: 0.5, note: "persen tunggal" },
    { expr: "=2*(3+4)-5", expected: 9, note: "campuran" },
    { expr: "=((1+2)*(3+4))/7", expected: 3, note: "kurung bersarang" },
  ];
}

export function rumusErrorCases(): RumusErrorCase[] {
  return [
    { expr: "=1/0", error: "nol" },
    { expr: "=(2+3", error: "kurung" },
    { expr: "=2+*3", error: "operator" },
    { expr: "=abc", error: "token" },
    { expr: "=", error: "kosong" },
    { expr: "=1/(2-2)", error: "nol" },
  ];
}

/** Pembacaan angka/rumus mentah (parseNumeric). */
export function numericCases(): { raw: string; expected: number | null }[] {
  return [
    { raw: "1.250,50", expected: 1250.5 },
    { raw: "12,5", expected: 12.5 },
    { raw: "", expected: 0 },
    { raw: "=3*4", expected: 12 },
    { raw: "bukan-angka", expected: null },
  ];
}

/**
 * Tabel rumus A12: LUAS = P*L, VOL = LUAS*T (rumus merujuk kolom lain), KEL = 2*(P+L).
 * Hitung tangan: baris 1 = 10×2×1,5 = 30 ; baris 2 = 5×3×2 = 30 ; keluaran VOL = 60.
 */
export function volumeTableFixture(): { table: VolumeTable; expectedOutput: number } {
  return {
    expectedOutput: 60,
    table: {
      id: "T-REF",
      name: "Tabel rumus REF",
      schema: 8,
      columns: [
        { id: "cP", name: "P", type: "number", role: "input" },
        { id: "cL", name: "L", type: "number", role: "input" },
        { id: "cT", name: "T", type: "number", role: "input" },
        { id: "cLuas", name: "LUAS", type: "formula", role: "output" },
        { id: "cVol", name: "VOL", type: "formula", role: "output" },
        { id: "cKel", name: "KEL", type: "formula", role: "output" },
      ],
      rows: [
        {
          id: "r1",
          cells: {
            cP: { value: 10 },
            cL: { value: 2 },
            cT: { value: 1.5 },
            cLuas: { raw: "=P*L" },
            cVol: { raw: "=LUAS*T" },
            cKel: { raw: "=2*(P+L)" },
          },
        },
        {
          id: "r2",
          cells: {
            cP: { value: 5 },
            cL: { value: 3 },
            cT: { value: 2 },
            cLuas: { raw: "=P*L" },
            cVol: { raw: "=LUAS*T" },
            cKel: { raw: "=2*(P+L)" },
          },
        },
      ],
      outputColumnId: "cVol",
    },
  };
}

// ---------------------------------------------------------------------------
// Kurva S + laporan
// ---------------------------------------------------------------------------

export interface BobotAktivitas {
  id: string;
  start: number;
  end: number;
  weight: number;
}

export interface KurvaFixture {
  project: Project;
  durasi: number;
  week: number;
  activities: BobotAktivitas[];
  opname: OpnameEntry[];
  actualById: Record<string, number>;
  /** Rencana kumulatif % t=0..4 (hitung tangan). */
  plan: number[];
  /** Aktual kumulatif % t=0..4 pada minggu laporan 2. */
  actual: number[];
  /** PV kumulatif Rp t=0..4. */
  pv: number[];
  evm: { bac: number; pv: number; ev: number; ac: number; cpi: number; spi: number; forecast: number; pctComplete: number };
}

/**
 * Dua aktivitas terjadwal, bobot 200 dan 100 (total 300):
 *   a1 [0,2) ; a2 [1,3).
 * Rencana kumulatif: t0 0 ; t1 100/300 ; t2 250/300 ; t3 300/300 ; t4 sama.
 * Opname: a1 50% minggu 1, a2 100% minggu 2.
 * Aktual pada minggu laporan 2: t0 0 ; t1 100/300 ; t2..t4 (100+100)/300.
 * EVM minggu 2: PV 250, EV 200, AC 50.000 (act legacy a1), BAC 300.
 */
export function kurvaFixture(): KurvaFixture {
  const items: WorkItem[] = [
    { id: "g0", level: 0, type: "group", name: "BAB S" },
    { id: "a1", level: 1, type: "group", name: "Aktivitas A" },
    { id: "i1", level: 2, type: "item", name: "Pekerjaan A", unit: "m²", qty: 2, price: 100 },
    { id: "a2", level: 1, type: "group", name: "Aktivitas B" },
    { id: "i2", level: 2, type: "item", name: "Pekerjaan B", unit: "m²", qty: 1, price: 100 },
  ];
  const opname: OpnameEntry[] = [
    { id: "OP-A1-W1", week: 1, activityId: "a1", pct: 50, note: "" },
    { id: "OP-A2-W2", week: 2, activityId: "a2", pct: 100, note: "" },
  ];
  const project = refProject(items, {
    info: refInfo({ durasi: 4, minggu: 2 }),
    sched: { a1: { start: 0, dur: 2 }, a2: { start: 1, dur: 2 } },
    act: { a1: 50000 },
    commercial: { opname },
    schedule: { calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5], holidays: [] } },
  });
  return {
    project,
    durasi: 4,
    week: 2,
    activities: [
      { id: "a1", start: 0, end: 2, weight: 200 },
      { id: "a2", start: 1, end: 3, weight: 100 },
    ],
    opname,
    actualById: { a1: 50000 },
    plan: [0, 100 / 3, 250 / 3, 100, 100],
    actual: [0, 100 / 3, 200 / 3, 200 / 3, 200 / 3],
    pv: [0, 100, 250, 300, 300],
    evm: { bac: 300, pv: 250, ev: 200, ac: 50000, cpi: 200 / 50000, spi: 200 / 250, forecast: 5, pctComplete: 200 / 3 },
  };
}
