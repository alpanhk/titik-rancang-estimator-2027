// Modul EVM tunggal (L3 konsistensi EVM): SATU panggilan earnedValue() per minggu laporan,
// lalu seluruh indikator turunan (CPI/SPI/TCPI/EAC/ETC/VAC/forecast/persen) dihitung dari
// objek yang sama. Tidak ada total paralel dan tidak ada fallback diam-diam:
// nilai yang tidak terukur dikembalikan null agar laporan menulis "—" + alasan,
// bukan 1 atau 0 yang terlihat seperti hasil pengukuran.
//
// Konvensi minggu: `week` adalah INDEKS MINGGU DOMAIN 0-based yang sama dengan
// reportWeekOf/p.info.minggu dan parameter activities()/earnedValue()/actualCostAt().
// Baris laporan memakai indeks ini apa adanya (bukan +1) supaya opname/biaya minggu ke-28
// tidak muncul di baris berlabel 29.
import { reportWeekOf } from "./compute";
import { earnedValue, type Evm } from "./integration";
import type { Project } from "./types";

export type EvmMissingField = "BAC" | "PV" | "EV" | "AC" | "CPI" | "SPI" | "TCPI" | "EAC" | "ETC" | "VAC" | "FORECAST" | "PCT_SELESAI" | "PCT_TERPAKAI";
export interface EvmMissing { field: EvmMissingField; reason: string }
/** Sumber AC yang benar-benar terpakai pada minggu laporan (tidak dicampur tanpa disebut). */
export type AcSource = "actualEntries" | "legacy" | "campuran" | "tidak ada";

export interface EvmView extends Evm {
  /** Indeks minggu domain efektif (reportWeekOf), 0-based. */
  week: number;
  /** Basis biaya EVM: RAP (totalDirect) agar PV/EV/AC sebasis biaya. */
  basis: "rap";
  /** Tarif overhead+profit proyek (informasi; tidak diterapkan pada BAC EVM). */
  markupPct: number;
  /** Nilai terukur; null = pembagi nol / tidak terdefinisi (BUKAN fallback 1/0). */
  cpiMeasured: number | null;
  spiMeasured: number | null;
  tcpiMeasured: number | null;
  eacMeasured: number | null;
  etcMeasured: number | null;
  vacMeasured: number | null;
  forecastMeasured: number | null;
  pctCompleteMeasured: number | null;
  pctSpentMeasured: number | null;
  acSource: AcSource;
  /** Indikator yang tidak dapat diukur beserta alasannya. */
  missing: EvmMissing[];
}

const div = (a: number, b: number): number | null => (b !== 0 && isFinite(a / b) ? a / b : null);
const finiteNum = (v: unknown): v is number => typeof v === "number" && isFinite(v);

/**
 * Satu sumber EVM untuk satu minggu laporan.
 *
 * Pilihan basis (didokumentasikan): PV/EV/BAC memakai totalDirect/RAP apa adanya,
 * BUKAN componentDirect DTO kanonis. Untuk item berharga manual, componentDirect
 * sama dengan harga yang diketik (OHP belum dikurangkan), sehingga CPI akan
 * melebih-lebihkan efisiensi tepat sebesar OHP. Doktrin EVM proyek memang
 * RAP-based: docs/arena-next/N6.md "PV/EV memakai totalDirect (RAP)".
 */
export function evmAt(p: Project, week?: number): EvmView {
  const w = reportWeekOf(p, week);
  const ev = earnedValue(p, w);

  const cpiMeasured = div(ev.ev, ev.ac);
  const spiMeasured = div(ev.ev, ev.pv);
  const tcpiMeasured = div(ev.bac - ev.ev, ev.bac - ev.ac);
  const eacMeasured = cpiMeasured !== null && cpiMeasured > 0 ? ev.bac / cpiMeasured : null;
  const etcMeasured = eacMeasured !== null ? Math.max(0, eacMeasured - ev.ac) : null;
  const vacMeasured = eacMeasured !== null ? ev.bac - eacMeasured : null;
  const forecastMeasured = spiMeasured !== null && spiMeasured > 0 ? p.info.durasi / spiMeasured : null;
  const pctCompleteMeasured = ev.bac !== 0 ? (ev.ev / ev.bac) * 100 : null;
  const pctSpentMeasured = ev.bac !== 0 ? (ev.ac / ev.bac) * 100 : null;

  const entries = (p.commercial?.actualEntries ?? []).filter(
    (x) => x && finiteNum(x.week) && x.week <= w && finiteNum(x.amount),
  );
  const legacy = Object.values(p.act ?? {}).filter((v) => finiteNum(v) && v !== 0);
  const acSource: AcSource =
    entries.length && legacy.length ? "campuran" : entries.length ? "actualEntries" : legacy.length ? "legacy" : "tidak ada";

  const missing: EvmMissing[] = [];
  if (ev.bac === 0) missing.push({ field: "BAC", reason: "tidak ada nilai rencana aktivitas terjadwal (BAC/RAP = 0)" });
  if (ev.pv === 0) missing.push({ field: "PV", reason: "PV = 0 pada minggu laporan sehingga SPI tidak terdefinisi" });
  if (ev.ac === 0) missing.push({ field: "AC", reason: "belum ada biaya aktual tercatat sehingga CPI tidak terukur" });
  if (cpiMeasured === null) missing.push({ field: "CPI", reason: "AC = 0 (pembagi nol) — bukan efisiensi 1" });
  if (spiMeasured === null) missing.push({ field: "SPI", reason: "PV = 0 (pembagi nol) — bukan jadwal tepat 1" });
  if (tcpiMeasured === null) missing.push({ field: "TCPI", reason: "BAC − AC = 0 (pembagi nol)" });
  if (eacMeasured === null) missing.push({ field: "EAC", reason: "CPI tidak terukur / ≤ 0" });
  if (etcMeasured === null) missing.push({ field: "ETC", reason: "EAC tidak terukur" });
  if (vacMeasured === null) missing.push({ field: "VAC", reason: "EAC tidak terukur" });
  if (forecastMeasured === null) missing.push({ field: "FORECAST", reason: "SPI tidak terukur / ≤ 0" });
  if (pctCompleteMeasured === null) missing.push({ field: "PCT_SELESAI", reason: "BAC = 0 (pembagi nol)" });
  if (pctSpentMeasured === null) missing.push({ field: "PCT_TERPAKAI", reason: "BAC = 0 (pembagi nol)" });

  return {
    ...ev,
    week: w,
    basis: "rap",
    markupPct: (p.info.overhead || 0) + (p.info.profit || 0),
    cpiMeasured,
    spiMeasured,
    tcpiMeasured,
    eacMeasured,
    etcMeasured,
    vacMeasured,
    forecastMeasured,
    pctCompleteMeasured,
    pctSpentMeasured,
    acSource,
    missing,
  };
}

/** Teks ringkas sumber basis untuk jejak laporan. */
export function evmBasisTrace(v: EvmView): string {
  return `Basis EVM: RAP = totalDirect dari compute() (PV/EV/AC sebasis biaya; OHP proyek ${v.markupPct.toLocaleString("id-ID")}% tidak diterapkan pada BAC karena bukan biaya langsung).`;
}

/** Teks ringkas sumber AC untuk jejak laporan. */
export function evmAcTrace(v: EvmView): string {
  switch (v.acSource) {
    case "actualEntries": return "AC bersumber dari commercial.actualEntries (entri bertanggal ≤ minggu laporan) + p.act legacy bila ada.";
    case "legacy": return "AC bersumber dari p.act legacy (tak bertanggal; dihitung penuh sejak minggu 0) — tidak ada actualEntries.";
    case "campuran": return "AC mencampur p.act legacy dan commercial.actualEntries ≤ minggu laporan (keduanya dijumlah oleh actualCostAt).";
    default: return "AC = 0: tidak ada p.act legacy maupun actualEntries pada minggu laporan.";
  }
}
