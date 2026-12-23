// R2 · Teks status lisensi untuk pengguna (bahasa Indonesia, tanpa istilah internal).
import { DAY_MS, HOUR_MS, type LicenseSnapshot } from "./types";

export interface StatusView {
  tone: "ok" | "info" | "warn" | "err";
  /** Label pendek untuk status bar / badge. */
  badge: string;
  headline: string;
  detail: string;
}

const LOCALE = "id-ID";

export function formatDateTime(ms: number): string {
  try {
    return new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString();
  }
}

export function formatDuration(ms: number): string {
  const safe = Math.max(0, ms);
  const days = Math.floor(safe / DAY_MS);
  const hours = Math.floor((safe % DAY_MS) / HOUR_MS);
  if (days > 0) return `${days} hari ${hours} jam`;
  const minutes = Math.floor((safe % HOUR_MS) / 60_000);
  return hours > 0 ? `${hours} jam ${minutes} menit` : `${minutes} menit`;
}

/** Ringkasan status yang ditampilkan panel/status bar. */
export function statusView(snapshot: LicenseSnapshot): StatusView {
  const trial = snapshot.trial;
  const clockNote = trial?.clockAnomaly
    ? " Jam sistem pernah dimundurkan; sisa waktu dihitung dari waktu tertinggi yang tercatat."
    : "";
  if (snapshot.state === "licensed" && snapshot.license) {
    const who = snapshot.license.customer?.organization || snapshot.license.customer?.name;
    return {
      tone: "ok",
      badge: "Lisensi aktif",
      headline: "Lisensi lifetime aktif",
      detail: `Lisensi ${snapshot.license.licenseId}${who ? ` untuk ${who}` : ""} berlaku tanpa batas waktu pada pemasangan ini.`,
    };
  }
  if (snapshot.state === "trial" && trial) {
    return {
      tone: "info",
      badge: `Trial · ${trial.daysLeft} hari`,
      headline: "Masa uji coba 14 hari",
      detail: `Sisa ${trial.daysLeft} hari ${trial.hoursLeft} jam (berakhir ${formatDateTime(trial.endsAt)}).${clockNote}`,
    };
  }
  if (snapshot.state === "trial-expired" && trial) {
    return {
      tone: "warn",
      badge: "Trial berakhir",
      headline: "Masa uji coba 14 hari telah berakhir",
      detail: `Masa uji berakhir ${formatDateTime(trial.endsAt)}. Impor berkas lisensi lifetime untuk melanjutkan. Proyek dan cadangan Anda tetap dapat dibuka.${clockNote}`,
    };
  }
  return {
    tone: "err",
    badge: "Status tak terbaca",
    headline: "Status masa uji tidak dapat dibaca",
    detail: "Aplikasi tidak memulai trial baru secara diam-diam. Impor berkas lisensi, atau hubungi dukungan; data proyek Anda tidak disentuh.",
  };
}
