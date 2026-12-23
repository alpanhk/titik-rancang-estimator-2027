// Alur kerja proyek dari persiapan sampai serah terima akhir. Status butir dibaca dari data; pengguna dapat menandai manual.
import type { Project } from "../types";
import { barisOf, jadwalOf, kontrakOf, paketAngka, paketTeks, siklusOf } from "./hitung";
import { teks, type Peran } from "./model";
import { sheetModels, totalsFor } from "../projectModel";

export interface Butir {
  id: string; judul: string; peran: Peran;
  /** Dokumen siklus yang dihasilkan. */
  dok?: string;
  /** Laporan bawaan 01–60. */
  lap?: string;
  /** Panel kerja, dan register di dalamnya. */
  panel?: string; reg?: string;
  /** true = data sudah lengkap. Tanpa cek, butir hanya selesai bila ditandai. */
  cek?: (p: Project) => boolean;
}
export interface Tahap { id: string; no: number; judul: string; ringkas: string; peran: readonly Peran[]; butir: readonly Butir[] }

const ada = (id: string, n = 1) => (p: Project) => barisOf(p, id).length >= n;
const semua = (id: string, k: string, ...v: string[]) => (p: Project) => { const r = barisOf(p, id); return r.length > 0 && r.every((x) => v.includes(teks(x[k]))); };
const isi = (...k: string[]) => (p: Project) => k.every((x) => !!paketTeks(p, x) || paketAngka(p, x) > 0);
const b = (id: string, judul: string, peran: Peran, x: Omit<Butir, "id" | "judul" | "peran"> = {}): Butir => ({ id, judul, peran, ...x });

export const ALUR: readonly Tahap[] = [
  { id: "siap", no: 1, judul: "Persiapan", ringkas: "Paket, pagu dan kerangka acuan", peran: ["ppk"], butir: [
    b("paket", "Data paket, pagu dan sumber dana", "ppk", { panel: "doc.paket", reg: "@paket", cek: isi("paket", "pagu", "sumber_dana", "ppk_nama") }),
    b("kak_rencana", "KAK konsultan perencana", "ppk", { dok: "kak_rencana" }),
    b("kak_awas", "KAK konsultan pengawas", "ppk", { dok: "kak_awas" }),
    b("rab_rencana", "RAB jasa perencanaan (BLP + BLNP)", "ppk", { dok: "rab_rencana", panel: "doc.perencana", reg: "tim_rencana", cek: ada("tim_rencana") }),
    b("kontrak_rencana", "Kontrak konsultan perencana", "ppk", { panel: "doc.paket", reg: "@paket", cek: isi("rcn_nama", "rcn_kontrak") }) ] },
  { id: "konsep", no: 2, judul: "Konsep & pra-rancangan", ringkas: "Survei, kriteria desain, konsepsi", peran: ["perencana"], butir: [
    b("survei", "Survei topografi dan penyelidikan tanah", "perencana", { panel: "doc.perencana", reg: "survei", cek: ada("survei") }),
    b("lap_pendahuluan", "Laporan pendahuluan", "perencana", { dok: "lap_pendahuluan" }),
    b("kriteria", "Kriteria desain per disiplin", "perencana", { dok: "konsepsi", panel: "doc.perencana", reg: "kriteria", cek: ada("kriteria") }),
    b("ve", "Rekayasa nilai", "perencana", { dok: "ve", panel: "doc.perencana", reg: "ve", cek: ada("ve") }) ] },
  { id: "ded", no: 3, judul: "DED, RKS & RAB", ringkas: "Gambar, spesifikasi, volume, biaya", peran: ["perencana"], butir: [
    b("gambar", "Gambar rencana detail", "perencana", { dok: "daftar_gambar", panel: "doc.perencana", reg: "gambar", cek: semua("gambar", "status", "Disetujui", "Terbit untuk konstruksi") }),
    b("volume", "Perhitungan volume", "perencana", { panel: "doc.volume", lap: "08", cek: (p) => p.items.some((i) => (i.vol?.length ?? 0) > 0) }),
    b("ahsp", "Analisa harga satuan", "perencana", { panel: "doc.ahsp", lap: "04", cek: (p) => p.items.some((i) => !!i.ahsp) }),
    b("rab", "RAB dan BoQ", "perencana", { panel: "doc.rab", lap: "01", cek: (p) => totalsFor(p).total > 0 && sheetModels(p).every((s) => !s.c.issues.some((i) => i.sev === "error")) }),
    b("rks", "RKS dan spesifikasi teknis", "perencana", { dok: "rks", panel: "doc.perencana", reg: "rks", cek: ada("rks") }),
    b("konsep_smkk", "Rancangan konseptual SMKK", "perencana", { dok: "konsep_smkk", cek: ada("ibprp") }),
    b("ba_rencana", "Berita acara serah terima perencanaan", "perencana", { dok: "ba_rencana" }) ] },
  { id: "pilih", no: 4, judul: "Pemilihan penyedia", ringkas: "HPS, tender, kontrak", peran: ["ppk", "kontraktor"], butir: [
    b("hps", "Penetapan HPS", "ppk", { dok: "hps", lap: "12", cek: (p) => paketAngka(p, "hps") > 0 }),
    b("jadwal_pilih", "Jadwal pemilihan", "ppk", { panel: "doc.paket", reg: "jadwal_pilih", cek: semua("jadwal_pilih", "status", "Selesai") }),
    b("ba_aanwijzing", "Berita acara penjelasan (aanwijzing)", "ppk", { dok: "ba_aanwijzing" }),
    b("penawaran", "Dokumen penawaran kontraktor", "kontraktor", { dok: "penawaran", lap: "20" }),
    b("evaluasi", "Evaluasi penawaran", "ppk", { panel: "doc.tender", cek: (p) => (p.analysis?.bids?.length ?? 0) > 0 }),
    b("sppbj", "SPPBJ", "ppk", { dok: "sppbj", cek: isi("no_sppbj") }),
    b("kontrak", "Surat perjanjian (kontrak)", "ppk", { dok: "kontrak", cek: isi("no_kontrak", "tgl_kontrak", "nilai_kontrak", "ktr_nama") }) ] },
  { id: "mulai", no: 5, judul: "Persiapan pelaksanaan", ringkas: "SPMK, PCM, RMPK, RKK, MC-0", peran: ["ppk", "pengawas", "kontraktor"], butir: [
    b("spmk", "SPMK", "ppk", { dok: "spmk", cek: isi("no_spmk", "tgl_spmk") }),
    b("ba_lapangan", "Serah terima lapangan", "ppk", { dok: "ba_lapangan" }),
    b("ba_pcm", "Rapat persiapan pelaksanaan (PCM)", "pengawas", { dok: "ba_pcm", panel: "doc.pengawas", reg: "rapat", cek: (p) => barisOf(p, "rapat").some((r) => teks(r.jenis).includes("PCM")) }),
    b("jaminan", "Jaminan pelaksanaan dan uang muka", "kontraktor", { panel: "doc.paket", reg: "jaminan", cek: (p) => barisOf(p, "jaminan").some((r) => r.jenis === "Jaminan Pelaksanaan") }),
    b("rmpk", "Rencana mutu (RMPK)", "kontraktor", { dok: "rmpk", panel: "doc.kontraktor", reg: "metode", cek: ada("metode") }),
    b("rkk", "Rencana keselamatan (RKK) & IBPRP", "kontraktor", { dok: "rkk", panel: "doc.kontraktor", reg: "ibprp", cek: ada("ibprp") }),
    b("jadwal", "Jadwal dan kurva S", "kontraktor", { panel: "doc.jadwal", lap: "29", cek: (p) => { const s = jadwalOf(p); return s.scheduled > 0 && s.unscheduled < s.total * 0.001 && !!s.startDate; } }),
    b("mc0", "Pengukuran bersama MC-0", "pengawas", { dok: "mc0", panel: "doc.paket", reg: "cco", cek: ada("cco") }) ] },
  { id: "bangun", no: 6, judul: "Pelaksanaan & pengawasan", ringkas: "Harian, mutu, K3, instruksi", peran: ["kontraktor", "pengawas"], butir: [
    b("harian", "Laporan harian", "kontraktor", { dok: "harian", panel: "doc.kontraktor", reg: "harian", cek: ada("harian") }),
    b("mingguan", "Laporan mingguan dan bulanan", "pengawas", { dok: "mingguan", panel: "doc.pengawas", reg: "laporan_awas", cek: ada("laporan_awas") }),
    b("izin", "Izin mulai kerja diputuskan", "kontraktor", { dok: "izin", panel: "doc.kontraktor", reg: "izin", cek: (p) => ada("izin")(p) && !barisOf(p, "izin").some((r) => r.status === "Diajukan") }),
    b("shop", "Gambar kerja disetujui", "kontraktor", { dok: "shop", panel: "doc.kontraktor", reg: "shop", cek: (p) => ada("shop")(p) && !barisOf(p, "shop").some((r) => r.status === "Diajukan") }),
    b("material", "Material disetujui", "kontraktor", { dok: "material", panel: "doc.kontraktor", reg: "material", cek: (p) => ada("material")(p) && !barisOf(p, "material").some((r) => r.status === "Diajukan") }),
    b("mutu", "Uji mutu beton dan material", "pengawas", { dok: "beton", panel: "doc.pengawas", reg: "@beton", cek: ada("beton", 3) }),
    b("ncr", "NCR ditutup", "pengawas", { dok: "ncr", panel: "doc.pengawas", reg: "ncr", cek: semua("ncr", "status", "Selesai") }),
    b("k3", "Kegiatan dan statistik K3", "kontraktor", { dok: "lap_k3", panel: "doc.kontraktor", reg: "k3", cek: ada("k3") }) ] },
  { id: "bayar", no: 7, judul: "Pembayaran & perubahan", ringkas: "Termin, CCO, addendum, SCM", peran: ["ppk", "kontraktor", "pengawas"], butir: [
    b("progres", "Opname dan berita acara kemajuan", "pengawas", { dok: "ba_progres", panel: "doc.commercial", lap: "35", cek: (p) => jadwalOf(p).progress > 0 }),
    b("termin", "Pengajuan dan pembayaran termin", "ppk", { dok: "ba_bayar", panel: "doc.paket", reg: "@termin", cek: ada("termin") }),
    b("cco", "Justifikasi teknis perubahan", "pengawas", { dok: "justifikasi", panel: "doc.paket", reg: "cco", cek: ada("cco") }),
    b("addendum", "Addendum kontrak", "ppk", { dok: "addendum", lap: "40", cek: (p) => (p.addendum?.entries?.length ?? 0) > 0 }),
    b("scm", "Penanganan keterlambatan (SCM)", "pengawas", { dok: "ba_scm", panel: "doc.pengawas", reg: "@jadwal", cek: (p) => barisOf(p, "scm").every((r) => r.hasil === "Berhasil") && jadwalOf(p).progress >= jadwalOf(p).planNow - 5 }) ] },
  { id: "pho", no: 8, judul: "Serah terima pertama", ringkas: "Uji fungsi, cacat, PHO", peran: ["kontraktor", "pengawas", "ppk"], butir: [
    b("selesai100", "Progres fisik 100%", "kontraktor", { panel: "doc.kontrol", cek: (p) => jadwalOf(p).progress >= 99.995 }),
    b("asbuilt", "Gambar terlaksana lengkap", "kontraktor", { dok: "asbuilt", panel: "doc.kontraktor", reg: "asbuilt", cek: semua("asbuilt", "status", "Disetujui") }),
    b("fungsi", "Uji fungsi dan commissioning", "kontraktor", { dok: "fungsi", panel: "doc.kontraktor", reg: "fungsi", cek: semua("fungsi", "putus", "Berfungsi") }),
    b("cacat", "Daftar cacat diselesaikan", "pengawas", { dok: "ba_periksa_pho", panel: "doc.pengawas", reg: "cacat", cek: semua("cacat", "status", "Selesai") }),
    b("bast1", "Berita acara serah terima pertama", "ppk", { dok: "bast1", cek: isi("tgl_pho") }),
    b("lap_akhir_awas", "Laporan akhir pengawasan", "pengawas", { dok: "lap_akhir_awas" }) ] },
  { id: "fho", no: 9, judul: "Pemeliharaan & FHO", ringkas: "Pemeliharaan, SLF, serah terima akhir", peran: ["kontraktor", "ppk"], butir: [
    b("jam_pelihara", "Jaminan pemeliharaan 5%", "kontraktor", { panel: "doc.paket", reg: "jaminan", cek: (p) => barisOf(p, "jaminan").some((r) => r.jenis === "Jaminan Pemeliharaan") }),
    b("slf", "Kelengkapan SLF", "ppk", { dok: "slf" }),
    b("kinerja", "Penilaian kinerja penyedia", "ppk", { dok: "kinerja" }),
    b("bast2", "Berita acara serah terima akhir (FHO)", "ppk", { dok: "bast2", cek: isi("tgl_fho") }) ] },
];

export type StatusButir = "selesai" | "belum" | "tidak-perlu";
export interface ButirStatus extends Butir { status: StatusButir; manual: boolean }
export interface TahapStatus extends Omit<Tahap, "butir"> { butir: ButirStatus[]; selesai: number; jumlah: number; pct: number }

export function statusAlur(p: Project): TahapStatus[] {
  const cat = siklusOf(p).tahap;
  return ALUR.map((t) => {
    const butir = t.butir.map((x): ButirStatus => {
      const c = cat[`${t.id}.${x.id}`];
      if (c) return { ...x, status: c.s, manual: true };
      let ok = false;
      try { ok = !!x.cek?.(p); } catch { ok = false; }
      return { ...x, status: ok ? "selesai" : "belum", manual: false };
    });
    const aktif = butir.filter((x) => x.status !== "tidak-perlu"), selesai = aktif.filter((x) => x.status === "selesai").length;
    return { ...t, butir, selesai, jumlah: aktif.length, pct: aktif.length ? (selesai / aktif.length) * 100 : 100 };
  });
}
/** Tahap yang sedang berjalan: dipandu tonggak kontrak, lalu kelengkapan butir. */
export function tahapAktif(p: Project, st: readonly TahapStatus[] = statusAlur(p)): string {
  if (paketTeks(p, "tgl_fho")) return "fho";
  if (paketTeks(p, "tgl_pho")) return "fho";
  const s = jadwalOf(p);
  if (s.progress >= 99.995) return "pho";
  if (s.progress > 0) return "bangun";
  if (paketTeks(p, "no_kontrak") && !kontrakOf(p).dariRab) return "mulai";
  return st.find((t) => t.pct < 100)?.id ?? "siap";
}
