import { activities, compute, summarize, type Act, type Computed } from "./compute";
import { isIsoDate } from "./harianNotes";
import type { Project } from "./types";

/**
 * Kalender jadwal sah bila tanggal mulai kosong/bawaan (sama dengan
 * analyzeSheet MultiKendali) atau tanggal ISO nyata. Tanggal tersimpan
 * pengguna hanya dibaca — tidak pernah diperbaiki atau diubah diam-diam.
 */
export function scheduleCalendarValid(p: Project): boolean {
  const rawStart = p.schedule?.calendar?.startDate;
  return rawStart === undefined || rawStart === "" || isIsoDate(rawStart);
}

export interface UnscheduledItem {
  itemId: string;
  name: string;
  /** Biaya langsung (RAP) item. */
  amount: number;
  /** Nilai RAB (A) item, sebelum PPN. */
  contract: number;
  reason: string;
}

export interface ScheduleCoverage {
  /** Biaya langsung seluruh item (RAP). */
  budget: number;
  /** Biaya langsung item yang tercakup aktivitas jadwal. */
  scheduled: number;
  /** Biaya langsung item yang belum tercakup. */
  unscheduled: number;
  /** Nilai RAB (A, sebelum PPN) seluruh item. */
  contract: number;
  /** Nilai RAB item yang tercakup aktivitas jadwal. */
  scheduledContract: number;
  /** Nilai RAB item yang belum tercakup. */
  unscheduledContract: number;
  unscheduledItems: UnscheduledItem[];
}

/**
 * Basis biaya langsung (RAP), tanpa pajak. Setiap baris pekerjaan dihitung sekali.
 * `contract*` memakai nilai RAB (Row.total, sudah termasuk markup) agar dapat
 * dibandingkan langsung dengan status RAB; `budget/scheduled/unscheduled` tetap
 * basis biaya langsung agar identik dengan RAP.
 */
export function scheduleCoverage(p: Project, acts: readonly Act[] = activities(p, 0), c: Computed = compute(p), calendarValid?: boolean): ScheduleCoverage {
  // Bila pemanggil tidak menyatakan validitas, turunkan dari tanggal kalender
  // tersimpan. Pemanggil yang sudah menghitungnya (panel, MultiKendali) tetap
  // dapat melewatkannya secara eksplisit dengan nilai yang sama.
  const kalenderSah = calendarValid ?? scheduleCalendarValid(p);
  const leaves = new Set(acts.filter((a) => !a.summary && Number.isFinite(a.start) && a.start >= 0 && Number.isFinite(a.end) && a.end > a.start).map((a) => a.id));
  const covered = new Map<string, boolean>();
  const result: ScheduleCoverage = {
    budget: 0, scheduled: 0, unscheduled: 0,
    contract: 0, scheduledContract: 0, unscheduledContract: 0,
    unscheduledItems: [],
  };
  // compute.rows mengikuti urutan hierarki RAB, induk selalu mendahului anak.
  for (const row of c.rows) {
    const included = kalenderSah && (leaves.has(row.id) || (row.parent !== null && covered.get(row.parent) === true));
    covered.set(row.id, included);
    if (row.type !== "item") continue;
    result.budget += row.totalDirect;
    result.contract += row.total;
    if (included) {
      result.scheduled += row.totalDirect;
      result.scheduledContract += row.total;
    } else {
      result.unscheduled += row.totalDirect;
      result.unscheduledContract += row.total;
      let indukTerjadwal: { start: number; dur: number } | null = null;
      let par = row.parent;
      while (par) {
        const jadwal = p.sched?.[par];
        if (jadwal) { indukTerjadwal = jadwal; break; }
        par = c.byId.get(par)?.parent ?? null;
      }
      const reason = !kalenderSah
        ? "Tanggal mulai kalender jadwal tidak sah"
        : p.sched?.[row.id]
          ? "Jadwal baris tidak sah (mulai negatif atau durasi kosong)"
          : indukTerjadwal
            ? "Jadwal bab induk tidak sah (mulai negatif atau durasi kosong)"
            : row.parent === null
              ? "Pekerjaan bebas tanpa aktivitas jadwal"
              : "Tidak ada aktivitas jadwal yang mencakup pekerjaan";
      result.unscheduledItems.push({ itemId: row.id, name: row.name, amount: row.totalDirect, contract: row.total, reason });
    }
  }
  return result;
}

/**
 * Ringkasan status RAB yang dipakai untuk rekonsiliasi. Bentuknya sengaja
 * struktural agar `Summary` (compute.ts) maupun `VersionedSummary` (jalur
 * kanonis di adapters/compute.ts) dapat diberikan tanpa konversi angka.
 */
export interface ScheduleStatusBasis {
  a: number;
  x: number;
  dpp: number;
  ppnRate: number;
  pajak: number;
  totalAkhir: number;
  bulat: number;
  pembulatan: number;
  rap: number;
}

export interface ScheduleReconciliation {
  status: ScheduleStatusBasis;
  coverage: ScheduleCoverage;
  /** Validitas tanggal mulai kalender jadwal (eksplisit dari pemanggil, atau diturunkan dari tanggal tersimpan). */
  calendarValid: boolean;
  /** Seluruh baris item RAB pada lingkup ini. */
  jumlahItem: number;
  /** Item yang benar-benar tercakup aktivitas jadwal sah pada kalender sah. */
  jumlahItemTerjadwal: number;
  /**
   * Cakupan lengkap: kalender sah, tidak ada kegiatan daun tidak sah, ada
   * item untuk dibandingkan, dan tidak ada item belum tercakup — termasuk
   * item bernilai nol, yang tidak boleh hilang hanya karena nominalnya Rp0.
   */
  cakupanLengkap: boolean;
  /** scheduled/budget × 100 pada basis biaya langsung (RAP); null bila pembagi nol (bukan 0%). */
  persenCakupanLangsung: number | null;
  /** scheduledContract/contract × 100 pada basis nilai RAB A sebelum PPN; null bila pembagi nol (bukan 0%). */
  persenCakupanKontrak: number | null;
  activityCount: number;
  /** Kegiatan daun yang tidak sah (mulai negatif, akhir <= mulai) dan tidak dihitung sebagai jadwal. */
  activityInvalid: number;
  /** Jumlah nilai RAB kegiatan daun sah menurut minggu relatif (Row.total). Bila kalender tak sah nilai ini tetap dijumlahkan apa adanya agar selisih terhadap cakupan (0) terlihat dan dapat dijelaskan — bukan bukti cakupan. */
  activityContract: number;
  /** Jumlah biaya langsung kegiatan daun (Row.totalDirect). */
  activityDirect: number;
  /** status.a − activityContract: selisih yang dilihat pengguna antara status dan jadwal. */
  selisih: number;
  /** status.a − coverage.contract: ringkasan status vs penjumlahan item (dokumen/rekap). */
  selisihStatus: number;
  /** coverage.scheduledContract − activityContract: item tercakup vs kegiatan (tumpang tindih/hilang). */
  selisihKegiatan: number;
  /** status.a − status.rap: markup yang sudah ada pada status. */
  markup: number;
  /** coverage.contract − coverage.budget: markup yang terbaca dari baris item. */
  markupItems: number;
  /** Selisih status−jadwal sama dengan nilai item belum tercakup dan tidak ada selisih lain. */
  terjelaskan: boolean;
  /** status.a − activityContract == 0 secara nominal saja, tanpa syarat validitas/cakupan pada `setara`. */
  nominalSama: boolean;
  /**
   * Kesetaraan yang boleh dinyatakan: nominal sama DAN kalender sah, semua
   * kegiatan daun sah, semua item tercakup, dan basis status/item/kegiatan
   * konsisten. Cakupan 0% (mis. kalender tak sah), jadwal kosong, atau
   * kesamaan 0 = 0 dari item bernilai nol yang belum terjadwal tidak pernah
   * mencapai keadaan ini.
   */
  setara: boolean;
  /** Ada basis yang tidak cocok (status/baris, item/kegiatan, langsung, markup) selain pajak/pembulatan. */
  perluPerhatian: boolean;
  warnings: string[];
}

const near = (a: number, b: number): boolean => {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= 0.01 + 1e-12 * Math.max(Math.abs(a), Math.abs(b));
};

/**
 * Rekonsiliasi jadwal terhadap status RAB: dasar angka, lingkup, dan selisih
 * yang dapat dijelaskan dari data. Tidak pernah memaksa angka sama dan tidak
 * mengubah rumus PPN/pembulatan; PPN dan pembulatan status hanya dilaporkan
 * sebagai di luar basis nilai jadwal.
 *
 * `opts.status` kosong = summarize(p) (sumber tunggal di compute.ts). Pemanggil
 * UI dapat memberi ringkasan kanonis berversi bila tersedia. `opts.calendarValid`
 * kosong = diturunkan dari tanggal mulai kalender tersimpan (scheduleCalendarValid)
 * tanpa mengubah tanggal itu.
 */
export function scheduleReconciliation(
  p: Project,
  opts: { acts?: readonly Act[]; c?: Computed; calendarValid?: boolean; status?: ScheduleStatusBasis } = {},
): ScheduleReconciliation {
  const acts = opts.acts ?? activities(p, 0);
  const c = opts.c ?? compute(p);
  const calendarValid = opts.calendarValid ?? scheduleCalendarValid(p);
  const coverage = scheduleCoverage(p, acts, c, calendarValid);
  const status: ScheduleStatusBasis = opts.status ?? summarize(p);
  const leaves = acts.filter((a) => !a.summary);
  const validLeaves = leaves.filter((a) => Number.isFinite(a.start) && a.start >= 0 && Number.isFinite(a.end) && a.end > a.start);
  const activityInvalid = leaves.length - validLeaves.length;
  const activityContract = validLeaves.reduce((s, a) => s + a.row.total, 0);
  const activityDirect = validLeaves.reduce((s, a) => s + a.row.totalDirect, 0);
  const selisih = status.a - activityContract;
  const sisaTidakTerjelaskan = selisih - coverage.unscheduledContract;
  const selisihStatus = status.a - coverage.contract;
  const selisihKegiatan = coverage.scheduledContract - activityContract;
  const markup = status.a - status.rap;
  const markupItems = coverage.contract - coverage.budget;
  const terjelaskan = near(selisihStatus, 0) && near(selisihKegiatan, 0) && near(selisih, coverage.unscheduledContract);
  const nominalSama = near(selisih, 0);
  const jumlahItem = c.rows.reduce((s, r) => s + (r.type === "item" ? 1 : 0), 0);
  const jumlahItemTerjadwal = jumlahItem - coverage.unscheduledItems.length;
  const persenCakupan = (terjadwal: number, dasar: number): number | null =>
    Number.isFinite(terjadwal) && Number.isFinite(dasar) && dasar > 0 ? (terjadwal / dasar) * 100 : null;
  const persenCakupanLangsung = persenCakupan(coverage.scheduled, coverage.budget);
  const persenCakupanKontrak = persenCakupan(coverage.scheduledContract, coverage.contract);
  const cakupanLengkap =
    calendarValid &&
    activityInvalid === 0 &&
    jumlahItem > 0 &&
    coverage.unscheduledItems.length === 0 &&
    near(coverage.unscheduledContract, 0) &&
    near(coverage.unscheduled, 0);
  // Nominal sama tidak cukup: cakupan 0% karena kalender tak sah, jadwal
  // kosong, kegiatan tak sah, atau item nol yang belum terjadwal membuat
  // selisih tampak nol tanpa membuktikan kesetaraan.
  const setara =
    cakupanLengkap &&
    validLeaves.length > 0 &&
    nominalSama &&
    near(selisihStatus, 0) &&
    near(selisihKegiatan, 0) &&
    near(coverage.scheduled, activityDirect);
  const warnings: string[] = [];
  if (!calendarValid) {
    warnings.push("Tanggal mulai kalender jadwal tidak sah; semua item dianggap belum tercakup jadwal sampai kalender diperbaiki.");
  }
  if (!validLeaves.length) {
    warnings.push(
      coverage.contract > 0
        ? `Belum ada kegiatan terjadwal; seluruh nilai RAB ${coverage.contract} belum masuk jadwal.`
        : jumlahItem === 0
          ? "Tidak ada kegiatan terjadwal dan tidak ada item RAB; tidak ada basis untuk menyatakan kesetaraan jadwal terhadap status."
          : "Belum ada kegiatan terjadwal dan nilai RAB masih nol; kesamaan nominal 0 = 0 bukan bukti cakupan jadwal.",
    );
  }
  if (activityInvalid > 0) {
    warnings.push(`${activityInvalid} kegiatan daun tidak sah (mulai negatif atau akhir <= mulai) dan tidak dihitung sebagai jadwal; item terkait muncul di daftar belum terjadwal.`);
  }
  if (!near(selisihStatus, 0)) {
    warnings.push(
      `Ringkasan status RAB (A ${status.a}) berbeda dari penjumlahan item (${coverage.contract}); selisih ${selisihStatus}. Pastikan sumber status dan sumber baris menunjuk dokumen RAB yang sama sebelum menyimpulkan.`,
    );
  }
  if (!near(selisihKegiatan, 0)) {
    warnings.push(
      !calendarValid
        ? `Nilai item yang tercakup jadwal (${coverage.scheduledContract}) berbeda dari jumlah nilai kegiatan daun sah (${activityContract}); selisih ${selisihKegiatan}. Penyebab langsungnya gerbang kalender: tanggal mulai kalender tidak sah sehingga cakupan dihitung 0, sedangkan kegiatan daun sah tetap dijumlahkan menurut minggu relatifnya. Perbaiki tanggal mulai kalender itu sendiri (tanggal tersimpan tidak diubah diam-diam) sebelum menyimpulkan kesetaraan.`
        : `Nilai item yang tercakup jadwal (${coverage.scheduledContract}) berbeda dari jumlah nilai kegiatan (${activityContract}); selisih ${selisihKegiatan}. Periksa kegiatan yang tumpang tindih, kegiatan ringkasan/tidak sah, atau ID baris ganda.`,
    );
  }
  if (!setara) {
    if (nominalSama) {
      // Selisih uang nol, tetapi syarat kesetaraan belum terpenuhi: sebutkan
      // syarat mana yang gagal agar kesamaan nominal (termasuk 0 = 0) tidak
      // dibaca sebagai cakupan penuh.
      const alasan: string[] = [];
      if (!calendarValid) alasan.push("kalender tidak sah sehingga cakupan jadwal dihitung 0%");
      if (activityInvalid > 0) alasan.push(`${activityInvalid} kegiatan daun tidak sah`);
      if (coverage.unscheduledItems.length > 0) {
        alasan.push(
          `${coverage.unscheduledItems.length} item belum tercakup (nilai RAB ${coverage.unscheduledContract}, biaya langsung ${coverage.unscheduled})${near(coverage.unscheduledContract, 0) && near(coverage.unscheduled, 0) ? " — nilai nol pada item tersebut tidak menghapus status belum tercakup" : ""}`,
        );
      }
      if (!validLeaves.length) alasan.push("tidak ada kegiatan daun sah sebagai pembanding");
      if (jumlahItem === 0) alasan.push("tidak ada item RAB sebagai pembanding");
      if (!near(selisihStatus, 0)) alasan.push("ringkasan status berbeda dari penjumlahan item");
      if (!near(selisihKegiatan, 0) && calendarValid) alasan.push("nilai item tercakup berbeda dari jumlah nilai kegiatan");
      if (!near(coverage.scheduled, activityDirect)) alasan.push("biaya langsung item tercakup berbeda dari biaya langsung kegiatan");
      warnings.push(
        `Nilai jadwal ${activityContract} sama dengan status RAB ${status.a} secara nominal (selisih ${selisih}), tetapi belum dapat dinyatakan setara karena ${alasan.join("; ") || "validitas/basis belum terpenuhi"}. Cakupan 0% atau kesamaan nominal akibat nilai nol tidak diperlakukan sebagai kesetaraan sampai syarat tersebut terpenuhi.`,
      );
    } else if (terjelaskan) {
      warnings.push(
        `Nilai jadwal ${activityContract} berbeda ${selisih} dari status RAB ${status.a}; seluruh selisih itu adalah nilai ${coverage.unscheduledItems.length} item yang belum tercakup jadwal. Ini bukan angka hilang: cakupan jadwal belum penuh.`,
      );
    } else {
      warnings.push(
        `Nilai jadwal ${activityContract} berbeda ${selisih} dari status RAB ${status.a}; hanya ${coverage.unscheduledContract} yang dapat dijelaskan sebagai item belum terjadwal (sisa ${sisaTidakTerjelaskan}). Periksa pemilihan dokumen, kegiatan ganda, atau baris yang tidak terpetakan.`,
      );
    }
    // Kandidat penjelas dari komponen status: ditampilkan hanya bila angkanya cocok,
    // tidak pernah dipakai untuk memaksa selisih menjadi nol.
    const koreksiBulatKandidat = status.bulat - status.totalAkhir;
    const kandidat: [number, string][] = [
      [status.pajak, "PPN status"],
      [status.x, "nilai NONPPN status (X)"],
      [markup, "markup status (A − RAP)"],
      [markupItems, "markup baris item"],
      [koreksiBulatKandidat, "pembulatan status (bulat − total akhir)"],
      [status.pajak + koreksiBulatKandidat, "PPN + pembulatan status"],
      [coverage.unscheduledContract + status.pajak, "item belum terjadwal + PPN status"],
      [coverage.unscheduledContract + status.pajak + koreksiBulatKandidat, "item belum terjadwal + PPN + pembulatan status"],
    ];
    for (const [nilai, label] of kandidat) {
      if (near(nilai, 0) || near(nilai, coverage.unscheduledContract)) continue;
      if (near(selisih, nilai)) warnings.push(`Selisih ${selisih} sama dengan ${label} (${nilai}); kemungkinan kedua angka memakai basis berbeda.`);
    }
  }
  if (!near(coverage.scheduled, activityDirect)) {
    warnings.push(
      `Biaya langsung item tercakup (${coverage.scheduled}) berbeda dari biaya langsung kegiatan (${activityDirect}); selisih ${coverage.scheduled - activityDirect}.`,
    );
  }
  if (!near(markup, markupItems)) {
    warnings.push(
      `Markup status RAB ${markup} berbeda dari markup baris item ${markupItems}; status dan baris dapat memakai sumber harga/OHP berbeda.`,
    );
  }
  if (!near(status.x, 0)) {
    warnings.push(`Pekerjaan NONPPN bernilai ${status.x} memengaruhi DPP/PPN status, bukan nilai kegiatan jadwal.`);
  }
  if (!near(status.pajak, 0)) {
    warnings.push(`PPN ${status.pajak} (tarif ${status.ppnRate}%) dihitung pada status RAB; nilai jadwal di atas tidak termasuk PPN.`);
  }
  const koreksiBulat = status.bulat - status.totalAkhir;
  if (!near(status.pembulatan, 0) || !near(koreksiBulat, 0)) {
    warnings.push(`Pembulatan status RAB ${status.pembulatan} (total akhir ${status.totalAkhir} → ${status.bulat}; koreksi ${koreksiBulat}) bukan bagian dari nilai jadwal.`);
  }
  if (!near(status.pembulatan, koreksiBulat)) {
    warnings.push(`Pembulatan tersimpan ${status.pembulatan} berbeda dari selisih bulat − total akhir ${koreksiBulat}; periksa sumber angka status.`);
  }
  return {
    status, coverage, calendarValid, jumlahItem, jumlahItemTerjadwal, cakupanLengkap,
    persenCakupanLangsung, persenCakupanKontrak,
    activityCount: validLeaves.length, activityInvalid, activityContract, activityDirect,
    selisih, selisihStatus, selisihKegiatan, markup, markupItems, terjelaskan, nominalSama, setara,
    perluPerhatian: !calendarValid || !cakupanLengkap || !setara || activityInvalid > 0 || !near(selisihStatus, 0) || !near(selisihKegiatan, 0) || !near(coverage.scheduled, activityDirect) || !near(markup, markupItems) || !near(status.pembulatan, status.bulat - status.totalAkhir),
    warnings,
  };
}
