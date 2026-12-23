// Indeks 60 laporan Dokumen60 (integrator): judul terikat mandat pengguna, urutan ID 01-60.
// Builder kelompok di g1..g7 (satu pemilik per kelompok); berkas ini hanya menggabungkan + memetakan kunci lama Laporan.
import { G1 } from "./g1";
import { G2 } from "./g2";
import { G3 } from "./g3";
import { G4 } from "./g4";
import { G5 } from "./g5";
import { G6 } from "./g6";
import { G7 } from "./g7";
import { compute, reportWeekOf, summarize } from "../compute";
import type { Computed, Summary } from "../compute";
import { canonicalTotalsForRevision } from "../catalogProject";
import type { CanonReportData } from "./contract";
import type { Project } from "../types";
import type { Phase, ReportBuilder, ReportCtx } from "./contract";

/**
 * Konteks builder 60. Angka uang memakai SATU sumber kanonis (U08): DTO yang sama dengan
 * layar (buildNextComputeRequest + computeCanonical, algoritma yang sama dengan mesin Rust)
 * untuk summary footer dan nilai baris; `c` legacy tetap untuk struktur baris/isu.
 * Bila DTO kanonis gagal dibangun, jatuh ke ringkasan legacy apa adanya (tanpa mengarang).
 */
export function ctxOf60(p: Project, c?: Computed): ReportCtx {
  const computed = c ?? compute(p);
  let sum: Summary = summarize(p);
  let canon: CanonReportData | undefined;
  const totals = canonicalTotalsForRevision(p);
  if (totals) {
    sum = { ...totals.summary };
    canon = { byId: totals.byId, markupPct: totals.markupPct, request: totals.request, needs: totals.needs };
  }
  return { p, c: computed, sum, week: reportWeekOf(p), ...(canon ? { canon } : {}) };
}

export const REPORT_BUILDERS: Record<string, ReportBuilder> = { ...G1, ...G2, ...G3, ...G4, ...G5, ...G6, ...G7 };

export interface ReportMeta { id: string; key: string; title: string; phase: Phase }
const T = (id: string, title: string, phase: Phase): ReportMeta => ({ id, key: `r${id}`, title, phase });

export const REPORT60_META: ReportMeta[] = [
  T("01", "RAB", "Perencanaan"), T("02", "Rekap RAB", "Perencanaan"), T("03", "BoQ", "Perencanaan"),
  T("04", "AHSP", "Perencanaan"), T("05", "Daftar harga upah", "Perencanaan"), T("06", "Daftar harga bahan", "Perencanaan"),
  T("07", "Daftar harga alat", "Perencanaan"), T("08", "Backup data perhitungan volume", "Perencanaan"),
  T("09", "Rekap volume", "Perencanaan"), T("10", "Analisis biaya operasi alat", "Perencanaan"),
  T("11", "Rincian SMKK", "Perencanaan"), T("12", "HPS", "Perencanaan"),
  T("13", "Kertas kerja HPS", "Perencanaan"), T("14", "Rekap survei dan sumber harga", "Perencanaan"),
  T("15", "Kebutuhan material", "Perencanaan"), T("16", "Kebutuhan tenaga kerja", "Perencanaan"),
  T("17", "Kebutuhan peralatan", "Perencanaan"), T("18", "BBS", "Perencanaan"), T("19", "Rekap besi", "Perencanaan"),
  T("20", "RAB penawaran", "Penawaran"), T("21", "Daftar kuantitas dan harga penawaran", "Penawaran"),
  T("22", "AHSP penawaran", "Penawaran"), T("23", "RAP", "Penawaran"), T("24", "Rekap RAP", "Penawaran"),
  T("25", "Perbandingan RAB penawaran RAP", "Penawaran"), T("26", "Overhead dan keuntungan", "Penawaran"),
  T("27", "WBS", "Pelaksanaan"), T("28", "Time schedule bar chart", "Pelaksanaan"),
  T("29", "Kurva S rencana aktual", "Pelaksanaan"), T("30", "Jadwal material", "Pelaksanaan"),
  T("31", "Jadwal tenaga", "Pelaksanaan"), T("32", "Jadwal alat", "Pelaksanaan"), T("33", "Rencana cash flow", "Pelaksanaan"),
  T("34", "Laporan harian mingguan bulanan", "Pengendalian"), T("35", "Opname", "Pengendalian"),
  T("36", "MC 0 dan 100 persen", "Pengendalian"), T("37", "Progres fisik keuangan", "Pengendalian"),
  T("38", "Deviasi progres", "Pengendalian"), T("39", "Tambah kurang CCO VO", "Pengendalian"),
  T("40", "Kontrak awal vs addendum", "Pengendalian"), T("41", "Monthly Certificate", "Pengendalian"),
  T("42", "Rincian termin", "Pengendalian"), T("43", "Rekap pembayaran retensi uang muka", "Pengendalian"),
  T("44", "CPM", "Pengendalian"), T("45", "Resource Histogram", "Pengendalian"),
  T("46", "Biaya rencana aktual", "Pengendalian"), T("47", "EVM", "Pengendalian"),
  T("48", "Proyeksi biaya akhir", "Pengendalian"), T("49", "Cash flow aktual", "Pengendalian"),
  T("50", "Final Account", "Pengendalian"),
  T("51", "BIM QTO", "BIM"), T("52", "Material Take-Off", "BIM"), T("53", "Pemetaan Revit AHSP WBS", "BIM"),
  T("54", "Volume per lantai zona bangunan", "BIM"), T("55", "Perubahan kuantitas versi model", "BIM"),
  T("56", "Validasi duplikasi BIM", "BIM"), T("57", "Volume BIM vs manual", "BIM"),
  T("58", "Biaya per elemen", "BIM"), T("59", "Simulasi BIM 4D", "BIM"), T("60", "Integrasi biaya BIM 5D", "BIM"),
];

/** Kunci lama pemilih Laporan (tersimpan di UI pengguna) -> ID terikat. Kunci baru rNN apa adanya; rab lama tetap 01. */
export const LEGACY_TO_ID: Record<string, string> = {
  rab: "01", rekap: "02", ahsp: "04", vol: "08", need: "15", bbs: "18", schedule: "44", evm: "47",
};
export const ID_TO_LEGACY_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(LEGACY_TO_ID).map(([k, v]) => [v, k]),
);
/** ID efektif dari nilai lap.type apa pun (lama/baru). */
export const reportIdOf = (type: string): string => LEGACY_TO_ID[type] ?? type.replace(/^r/, "");
/** Kunci pemilih untuk ID: kunci lama dipertahankan untuk 8 jenis lama (data-rep & UI tersimpan tidak berubah). */
export const reportKeyOf = (id: string): string => ID_TO_LEGACY_KEY[id] ?? `r${id}`;
