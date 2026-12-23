// 60 laporan estimasi & pengendalian sebagai dokumen: kop, identitas, tabel, terbilang dan tanda tangan yang sama dengan
// dokumen siklus, sehingga bisa dikustomisasi, dicetak dan diunduh ke Word. Angkanya tetap dari pembangun laporan asli.
import { fmt, terbilang } from "@/core/format";
import { pohonJadwal, bulanMinggu } from "../jadwalPohon";
import { sheetModels } from "../projectModel";
import { ctxOf60, REPORT60_META, REPORT_BUILDERS } from "../reports";
import { cellVal, type Cell, type Column, type ReportDoc } from "../reports/contract";
import { backupVolumeWith, rekapVolumeWith } from "../reports/g1";
import type { Project } from "../types";
import { sheetViews } from "../volumeP1";
import { VOLUME_DOC_COLUMNS, type VolumeDocMode, type VolumeDocOptions } from "../volumeP7";
import { tglId, TITIK, type Blok, type BlokJadwal, type DokDef, type Fase, type K, type KolomDok, type Ttd } from "./dokInti";
import { paketTeks } from "./hitung";
import type { Peran } from "./model";

type KategoriLaporan = "bim" | "kendali" | "jadwal" | "bayar" | "laksana" | "pilih" | "biaya";
/** Nama tampilan yang lebih jelas; judul resmi di dalam laporan tidak diubah. */
export const NAMA_LAPORAN: Record<string, [string, string]> = {
  "01": ["Rencana anggaran biaya (RAB)", "Volume, harga satuan dan jumlah per pekerjaan"], "02": ["Rekapitulasi RAB", "Jumlah per bab, PPN dan pembulatan"], "03": ["Daftar kuantitas (BoQ)", "Uraian dan volume tanpa harga"], "04": ["Analisa harga satuan (AHSP)", "Koefisien upah, bahan dan alat"],
  "05": ["Daftar harga upah", "Harga satuan dasar tenaga kerja"], "06": ["Daftar harga bahan", "Harga satuan dasar bahan"], "07": ["Daftar harga alat", "Harga satuan dasar peralatan"], "08": ["Backup perhitungan volume", "Dimensi dan rumus tiap pekerjaan"], "09": ["Rekap volume", "Volume akhir per pekerjaan"], "10": ["Biaya operasi alat", "Kepemilikan dan operasi per jam"],
  "11": ["Rincian biaya SMKK", "Komponen keselamatan konstruksi"], "12": ["Rincian HPS", "HPS per pekerjaan"], "13": ["Kertas kerja HPS", "Dasar penyusunan HPS"], "14": ["Survei dan sumber harga", "Asal setiap harga"], "15": ["Kebutuhan material", "Jumlah bahan seluruh pekerjaan"], "16": ["Kebutuhan tenaga kerja", "Orang-hari per jenis tenaga"], "17": ["Kebutuhan peralatan", "Jam alat per jenis"], "18": ["Daftar pembengkokan besi (BBS)", "Bentuk, panjang dan berat"], "19": ["Rekap besi", "Berat per diameter"],
  "20": ["RAB penawaran", "Harga yang diajukan penyedia"], "21": ["Daftar kuantitas dan harga", "Lampiran surat penawaran"], "22": ["AHSP penawaran", "Analisa harga penyedia"], "23": ["Rencana anggaran pelaksanaan (RAP)", "Biaya langsung pelaksanaan"], "24": ["Rekap RAP", "RAP per bab"], "25": ["Perbandingan penawaran dan RAP", "Selisih dan margin"], "26": ["Overhead dan keuntungan", "Biaya umum dan laba"],
  "27": ["Struktur rincian kerja (WBS)", "Hierarki pekerjaan"], "28": ["Time schedule dan kurva S", "Bar chart per pekerjaan dengan kurva S di atasnya"], "29": ["Kurva S ringkas per bab", "Bobot mingguan, rencana dan realisasi"], "30": ["Jadwal material", "Kebutuhan bahan per minggu"], "31": ["Jadwal tenaga kerja", "Kebutuhan tenaga per minggu"], "32": ["Jadwal peralatan", "Kebutuhan alat per minggu"], "33": ["Rencana arus kas", "Penerimaan dan pengeluaran"],
  "34": ["Rekap harian, mingguan dan bulanan", "Progres dan catatan lapangan"], "35": ["Opname pekerjaan", "Volume terpasang"], "36": ["MC-0 dan MC-100", "Volume awal dan akhir"], "37": ["Progres fisik dan keuangan", "Fisik dibanding pembayaran"], "38": ["Deviasi progres", "Selisih rencana dan realisasi"], "39": ["Pekerjaan tambah kurang", "Rincian CCO dan VO"], "40": ["Kontrak awal dan addendum", "Perubahan nilai kontrak"], "41": ["Sertifikat bulanan (MC)", "Prestasi per bulan"], "42": ["Rincian termin", "Perhitungan tiap termin"], "43": ["Pembayaran, retensi dan uang muka", "Posisi pembayaran"],
  "44": ["Jalur kritis (CPM)", "Kegiatan kritis dan float"], "45": ["Histogram sumber daya", "Beban tenaga per minggu"], "46": ["Biaya rencana dan aktual", "Selisih biaya per kegiatan"], "47": ["Nilai hasil (EVM)", "CPI, SPI dan perkiraan akhir"], "48": ["Proyeksi biaya akhir", "EAC dan ETC"], "49": ["Arus kas aktual", "Kas masuk dan keluar"], "50": ["Perhitungan akhir (final account)", "Nilai akhir kontrak"],
  "51": ["Volume dari model (QTO)", "Kuantitas elemen BIM"], "52": ["Kebutuhan material dari model", "Material per elemen"], "53": ["Pemetaan model ke AHSP dan WBS", "Kaitan elemen dan pekerjaan"], "54": ["Volume per lantai dan zona", "Sebaran kuantitas"], "55": ["Perubahan antar versi model", "Selisih kuantitas"], "56": ["Pemeriksaan elemen ganda", "Duplikasi pada model"], "57": ["Volume model dan manual", "Perbandingan hasil hitung"], "58": ["Biaya per elemen", "Harga tiap elemen"], "59": ["Simulasi 4D", "Urutan konstruksi"], "60": ["Integrasi biaya 5D", "Biaya terhadap waktu"],
};
export const katLaporan = (n: number): KategoriLaporan => (n >= 51 ? "bim" : n >= 46 ? "kendali" : n >= 44 ? "jadwal" : n >= 35 ? "bayar" : n === 34 ? "laksana" : n >= 27 ? "jadwal" : n >= 20 || (n >= 12 && n <= 14) ? "pilih" : "biaya");
export const penyusunLaporan = (n: number): Peran => (n >= 12 && n <= 14 ? "ppk" : n >= 51 || n <= 19 ? "perencana" : n >= 34 && n <= 43 ? "pengawas" : "kontraktor");

const sel = (cell: Cell, kind?: Column["kind"]): string => {
  const v = cellVal(cell);
  if (v === null) return "—";
  if (typeof v !== "number") return String(v);
  return kind === "pct" ? `${fmt(v, 2)}%` : kind === "money" || kind === "num" ? fmt(v, 2) : String(v);
};
const lebar = (c: Column, i: number) => (/^no\.?$/i.test(c.label) ? 4 : /^(sat|satuan)$/i.test(c.label) ? 6 : c.width && c.width > 0 ? c.width / 10 : c.kind && c.kind !== "text" ? 12 : i < 2 ? 28 : 16);
const angkaKolom = (c: Column) => !!c.kind && c.kind !== "text" && c.kind !== "date";

/** Tanda tangan menurut jenis laporan; nama yang belum diisi dibiarkan bertitik untuk diisi tangan. */
function tandaTangan(d: K, n: number): Blok {
  const siapa: [Peran, string][] = n >= 12 && n <= 14 ? [["ppk", "Ditetapkan oleh"]] : n <= 19 ? [["perencana", "Dibuat oleh"], ["ppk", "Disetujui oleh"]] : n <= 26 ? [["kontraktor", "Dibuat oleh"]] : n >= 51 ? [["perencana", "Dibuat oleh"]] : [["kontraktor", "Dibuat oleh"], ["pengawas", "Diperiksa oleh"], ["ppk", "Disetujui oleh"]];
  const x = (k: string, c = TITIK) => paketTeks(d.p, k) || c;
  const pihak = siapa.map(([peran, atas]): Ttd => peran === "ppk"
    ? { atas, instansi: x("ppk_instansi", d.p.info.pemilik || "Pemilik pekerjaan"), nama: x("ppk_nama"), jabatan: "Pejabat Pembuat Komitmen", nip: paketTeks(d.p, "ppk_nip") }
    : { atas, instansi: x(`${{ perencana: "rcn", pengawas: "pws", kontraktor: "ktr" }[peran]}_nama`, { perencana: "Konsultan Perencana", pengawas: "Konsultan Pengawas", kontraktor: "Kontraktor Pelaksana" }[peran]), nama: x(`${{ perencana: "rcn", pengawas: "pws", kontraktor: "ktr" }[peran]}_wakil`), jabatan: x(`${{ perencana: "rcn", pengawas: "pws", kontraktor: "ktr" }[peran]}_jabatan`, "") });
  return { t: "ttd", tempat: `${d.kota}, ${tglId(d.tgl)}`, pihak };
}
function identitas(d: K): Blok {
  const r: [string, string][] = [], k = paketTeks(d.p, "kegiatan"), s = paketTeks(d.p, "sumber_dana");
  if (k) r.push(["Kegiatan", k]);
  r.push(["Pekerjaan", d.paket], ["Lokasi", d.lokasi]);
  if (s) r.push(["Sumber dana", s]);
  r.push(["Tahun anggaran", d.tahun]);
  return { t: "kv", baris: r };
}
function dariLaporan(d: K, doc: ReportDoc, n: number): Blok[] {
  for (const b of doc.blockers) d.kurang.add(b);
  const isi: Blok[] = doc.sections.flatMap((s): Blok[] => {
    if (!s.columns.length) return s.title ? [{ t: "sub", teks: s.title }] : [];
    const tabel: Blok = {
      t: "tabel", kecil: true, kolom: s.columns.map((c, i): KolomDok => ({ l: c.unit && !c.label.includes("(") ? `${c.label} (${c.unit})` : c.label, a: angkaKolom(c) ? "r" : "l", w: lebar(c, i) })),
      baris: s.rows.length ? s.rows.map((r) => s.columns.map((c, i) => sel(r[i] ?? null, c.kind))) : [s.columns.map((_, i) => (i === 1 ? "Belum ada data" : ""))],
      ...(s.foot?.length ? { kaki: s.foot.map((r) => s.columns.map((c, i) => (r[i] === "" || r[i] === undefined ? "" : sel(r[i], c.kind)))) } : {}),
    };
    const judul = `${doc.title} ${NAMA_LAPORAN[String(n).padStart(2, "0")]?.[0] ?? ""}`.toLowerCase();
    return s.title && !judul.includes(s.title.toLowerCase()) ? [{ t: "sub", teks: s.title }, tabel] : [tabel];
  });
  if (doc.terbilang != null) isi.push({ t: "p", teks: `Terbilang: ${terbilang(doc.terbilang)}`, tebal: true });
  return [{ t: "judul", teks: NAMA_LAPORAN[String(n).padStart(2, "0")]?.[0] ?? doc.title }, identitas(d), ...isi, tandaTangan(d, n)];
}

// ---------- Time schedule (28 dan 29) ----------
export function blokJadwal(p: Project, pilih: string): BlokJadwal {
  const rinci = pilih !== "bab", { sch, baris, kurva } = pohonJadwal(p, pilih.startsWith("g:") ? { buildingId: pilih.slice(2) } : {});
  const induk = new Set(baris.filter((b) => b.kegiatan).flatMap((b) => b.induk));
  return {
    t: "jadwal", n: sch.horizon, bulan: bulanMinggu(sch.startDate, sch.horizon), rencana: [0, ...sch.cumulative], real: kurva.map((k) => k.real), status: Math.floor(sch.week), angka: !rinci,
    baris: baris.filter((b) => rinci || b.jenis !== "item").map((b) => ({ no: b.no, nama: b.nama, level: b.kedalaman, tebal: b.jenis !== "item", rangkum: b.jenis === "gedung" || b.jenis === "lembar" || (rinci && b.jenis === "bab" && induk.has(b.key)), bobot: b.bobot, start: b.start, dur: b.dur, prog: b.progres, mingguan: b.mingguan })),
  };
}
const pilihanJadwal = (utama: "rinci" | "bab") => (p: Project): [string, string][] => {
  const a: [string, string][] = [["rinci", "Rinci per pekerjaan"], ["bab", "Ringkas per bab"]];
  if (utama === "bab") a.reverse();
  const g = new Map(p.multiRab ? sheetModels(p).map((s) => [s.buildingId, s.buildingName]) : []);
  return [...a, ...[...g].map(([id, n]): [string, string] => [`g:${id}`, `Gedung: ${n}`])];
};
const jadwal = (n: number) => (d: K, pilih: string): Blok[] => {
  const j = blokJadwal(d.p, pilih || (n === 29 ? "bab" : "rinci"));
  if (!d.sch.rows.some((r) => r.start !== null)) d.kurang.add("Jadwal belum disusun (panel Jadwal, tombol Susun otomatis)");
  return [{ t: "judul", teks: "Time Schedule dan Kurva S" }, identitas(d), j, tandaTangan(d, n)];
};

// ---------- Volume (08 dan 09) mengikuti pengaturan format ----------
function opsiVolume(p: Project, o: Record<string, unknown>): Partial<VolumeDocOptions> {
  const sembunyi = new Set(String(o.volHide ?? "").split(",").filter(Boolean)), ya = (k: string, d: boolean) => (typeof o[k] === "boolean" ? (o[k] as boolean) : d);
  return {
    mode: (o.volMode as VolumeDocMode) || "konvensional",
    ...(o.volScope === "semua" ? { scope: { sheetIds: sheetViews(p).map((v) => v.sheetId) } } : {}),
    ...(sembunyi.size ? { columns: VOLUME_DOC_COLUMNS.filter((c) => !sembunyi.has(c)) } : {}),
    showGrid: ya("volGrid", true), showFloor: ya("volFloor", true), showDrawing: ya("volDrawing", true), showFormula: ya("volFormula", false), showSource: ya("volSource", false),
  };
}

const FASE_LAPORAN: Record<KategoriLaporan, Fase> = { biaya: "Perencanaan", pilih: "Pemilihan", jadwal: "Pelaksanaan", laksana: "Pelaksanaan", bayar: "Pengendalian", kendali: "Pengendalian", bim: "Perencanaan" };
export const LAPORAN: readonly DokDef[] = REPORT60_META.map((m): DokDef => {
  const n = Number(m.id), bersama = { id: `lap:${m.id}`, judul: NAMA_LAPORAN[m.id]?.[0] ?? m.title, ket: NAMA_LAPORAN[m.id]?.[1] ?? "", kode: `L-${m.id}`, fase: FASE_LAPORAN[katLaporan(n)], peran: penyusunLaporan(n), otomatis: true };
  if (n === 28 || n === 29) return { ...bersama, lanskap: true, kertas: "A3", pilihan: pilihanJadwal(n === 29 ? "bab" : "rinci"), isi: jadwal(n) };
  if (n === 8 || n === 9) return { ...bersama, isi: (d) => dariLaporan(d, (n === 8 ? backupVolumeWith : rekapVolumeWith)(opsiVolume(d.p, d.opsi))(ctxOf60(d.p)), n) };
  return { ...bersama, isi: (d) => dariLaporan(d, REPORT_BUILDERS[m.id](ctxOf60(d.p)), n) };
});
export const LAPORAN_MAP = new Map(LAPORAN.map((l) => [l.id, l]));
