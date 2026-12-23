// Data siklus proyek (perencanaan → pengawasan → konstruksi) yang ikut tersimpan di berkas proyek dan versi server.
// Register didefinisikan sebagai metadata: satu definisi memberi grid isian, validasi, ekspor Excel, dan sumber dokumen.

export type Peran = "ppk" | "perencana" | "pengawas" | "kontraktor";
export const PERAN: Record<Peran, { nama: string; pendek: string }> = {
  ppk: { nama: "Pemilik / PPK", pendek: "PPK" },
  perencana: { nama: "Konsultan Perencana", pendek: "Perencana" },
  pengawas: { nama: "Konsultan Pengawas", pendek: "Pengawas" },
  kontraktor: { nama: "Kontraktor Pelaksana", pendek: "Kontraktor" },
};

export type Nilai = string | number;
export interface Baris { id: string; [k: string]: Nilai }
export type Jenis = "teks" | "panjang" | "angka" | "uang" | "persen" | "tanggal" | "pilih" | "foto";
export interface Kolom {
  k: string; label: string; jenis: Jenis; w?: number; opsi?: readonly string[]; wajib?: boolean; min?: number; max?: number;
  /** Kolom turunan: dihitung, tidak pernah disimpan atau diketik. */
  hitung?: (r: Baris) => Nilai;
  /** Ikut dijumlahkan pada kaki tabel. */
  jumlah?: boolean;
}
export interface Register {
  id: string; judul: string; peran: Peran; grup: string; ket: string; kolom: readonly Kolom[];
  /** Awalan nomor otomatis untuk kolom "no". */
  nomor?: string;
}
export interface TahapCatatan { s: "selesai" | "tidak-perlu"; tgl: string; catatan: string }
/** Nomor, tanggal dan catatan tambahan per dokumen (kunci: id dokumen, atau id:baris). */
/** Ubahan teks: `t` isi baru dan `a` teks bawaan saat diubah; nilai dari data disimpan sebagai {{medan}}. */
export interface Ubahan { t: string; a: string }
export interface BagianTambahan { id: string; setelah: string; jenis: "p" | "sub" | "daftar"; teks: string }
export interface Kustom { ubah?: Record<string, Ubahan>; sembunyi?: string[]; tambah?: BagianTambahan[] }
export interface IsianDokumen extends Kustom { no?: string; tgl?: string; catatan?: string }
export interface Siklus { paket: Record<string, Nilai>; reg: Record<string, Baris[]>; tahap: Record<string, TahapCatatan>; dok?: Record<string, IsianDokumen>; tpl?: Record<string, Kustom>; logo?: Partial<Record<Peran, string>> }

export const angka = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const teks = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

const T = (k: string, label: string, w = 160, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "teks", w, ...x });
const P = (k: string, label: string, w = 260, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "panjang", w, ...x });
const A = (k: string, label: string, w = 80, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "angka", w, min: 0, ...x });
const U = (k: string, label: string, w = 130, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "uang", w, min: 0, ...x });
const D = (k: string, label: string, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "tanggal", w: 116, ...x });
const O = (k: string, label: string, opsi: readonly string[], w = 124, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "pilih", opsi, w, ...x });
const PC = (k: string, label: string, w = 84, x: Partial<Kolom> = {}): Kolom => ({ k, label, jenis: "persen", w, min: 0, max: 100, ...x });
const NO = T("no", "Nomor", 150, { wajib: true });
/** Daftar ID foto dipisah koma. */
const F: Kolom = { k: "foto", label: "Foto", jenis: "foto", w: 120 };
export const POLA_FOTO = /^(?:contoh:\d{1,2}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:,(?:contoh:\d{1,2}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})){0,19}$/i;

export const SETUJU = ["Diajukan", "Disetujui", "Disetujui dengan catatan", "Ditolak"] as const;
export const TERBUKA = ["Terbuka", "Proses", "Selesai"] as const;
export const DISIPLIN = ["Arsitektur", "Struktur", "Mekanikal", "Elektrikal", "Plambing", "Sipil/Lansekap", "K3"] as const;

export const risiko = (k: unknown, a: unknown): number => angka(k) * angka(a);
/** Tingkat risiko keselamatan konstruksi, Permen PUPR 10/2021: 1–4 kecil, 5–12 sedang, 15–25 besar. */
export const tingkatRisiko = (n: number): string => (n <= 0 ? "" : n <= 4 ? "Kecil" : n <= 12 ? "Sedang" : "Besar");

const timKolom: readonly Kolom[] = [
  T("nama", "Nama", 190, { wajib: true }), T("jabatan", "Jabatan / posisi", 200), O("golongan", "Golongan", ["Tenaga Ahli", "Tenaga Pendukung"], 126), T("sertifikat", "SKK / kualifikasi", 210),
  A("ob", "Orang-bulan", 86, { jumlah: true }), U("tarif", "Tarif / bulan (Rp)"), U("jumlah", "Jumlah (Rp)", 140, { hitung: (r) => angka(r.ob) * angka(r.tarif), jumlah: true }),
];
const nonTimKolom: readonly Kolom[] = [
  T("uraian", "Uraian", 260, { wajib: true }), O("jenis", "Jenis biaya", ["Kontrak harga satuan", "At cost", "Lumsum"], 146), A("vol", "Volume"), T("sat", "Satuan", 76), U("harga", "Harga satuan (Rp)"),
  U("jumlah", "Jumlah (Rp)", 140, { hitung: (r) => angka(r.vol) * angka(r.harga), jumlah: true }),
];

export const REGISTER: readonly Register[] = [
  // ---------- Pemilik / PPK ----------
  { id: "jadwal_pilih", judul: "Jadwal pemilihan penyedia", peran: "ppk", grup: "Pemilihan & kontrak", ket: "Tahapan tender dari pengumuman sampai tanda tangan kontrak", kolom: [T("tahap", "Tahap", 300, { wajib: true }), D("mulai", "Mulai"), D("akhir", "Selesai"), O("status", "Status", ["Belum", "Berjalan", "Selesai"]), P("ket", "Keterangan")] },
  { id: "jaminan", judul: "Jaminan & asuransi", peran: "ppk", grup: "Pemilihan & kontrak", ket: "Jaminan penawaran, pelaksanaan, uang muka, pemeliharaan; peringatan muncul 30 hari sebelum berakhir", kolom: [O("jenis", "Jenis", ["Jaminan Penawaran", "Jaminan Pelaksanaan", "Jaminan Uang Muka", "Jaminan Pemeliharaan", "Asuransi CAR", "BPJS Ketenagakerjaan"], 170, { wajib: true }), T("no", "Nomor", 170), T("penerbit", "Penerbit", 200), U("nilai", "Nilai (Rp)"), D("mulai", "Berlaku mulai"), D("akhir", "Berlaku sampai"), O("status", "Status", ["Aktif", "Dikembalikan", "Dicairkan", "Berakhir"])] },
  { id: "surat", judul: "Agenda surat", peran: "ppk", grup: "Administrasi", ket: "Surat masuk dan keluar antar pihak", nomor: "SRT", kolom: [NO, D("tgl", "Tanggal"), O("arah", "Arah", ["Masuk", "Keluar"], 84), T("dari", "Dari", 180), T("kepada", "Kepada", 180), P("hal", "Perihal", 300), O("status", "Status", TERBUKA)] },
  { id: "termin", judul: "Termin pembayaran", peran: "ppk", grup: "Pembayaran & perubahan", ket: "Isi progres kumulatif; nilai bruto, angsuran uang muka, retensi, PPN dan PPh dihitung dari data kontrak", kolom: [T("nama", "Termin", 150, { wajib: true }), PC("progres", "Progres kumulatif %", 126), D("tgl", "Tanggal pengajuan"), D("bayar", "Tanggal bayar"), O("status", "Status", ["Rencana", "Diajukan", "Diverifikasi", "Dibayar"]), P("ket", "Keterangan")] },
  { id: "cco", judul: "Perubahan volume (MC-0 / CCO)", peran: "ppk", grup: "Pembayaran & perubahan", ket: "Volume kontrak dibanding hasil pengukuran bersama, menjadi dasar justifikasi dan addendum", kolom: [T("uraian", "Uraian pekerjaan", 300, { wajib: true }), T("sat", "Satuan", 70), U("hs", "Harga satuan (Rp)", 120), A("vol1", "Volume kontrak", 104), A("vol2", "Volume perubahan", 112), U("tambah", "Tambah (Rp)", 130, { hitung: (r) => Math.max(0, (angka(r.vol2) - angka(r.vol1)) * angka(r.hs)), jumlah: true }), U("kurang", "Kurang (Rp)", 130, { hitung: (r) => Math.max(0, (angka(r.vol1) - angka(r.vol2)) * angka(r.hs)), jumlah: true }), P("alasan", "Alasan", 280)] },

  // ---------- Konsultan perencana ----------
  { id: "tahap_rencana", judul: "Tahapan & keluaran perencanaan", peran: "perencana", grup: "Penugasan", ket: "Bobot tahap mengikuti pola 10/20/25/25/5/15; sesuaikan dengan kontrak", kolom: [T("tahap", "Tahap", 230, { wajib: true }), PC("bobot", "Bobot %", 80, { jumlah: true }), PC("progres", "Progres %"), D("rencana", "Target"), D("realisasi", "Realisasi"), P("keluaran", "Keluaran", 380)] },
  { id: "tim_rencana", judul: "Tim perencana & biaya personel", peran: "perencana", grup: "Penugasan", ket: "Biaya langsung personel (BLP): orang-bulan × tarif", kolom: timKolom },
  { id: "non_rencana", judul: "Biaya non-personel perencana", peran: "perencana", grup: "Penugasan", ket: "Biaya langsung non-personel (BLNP)", kolom: nonTimKolom },
  { id: "survei", judul: "Survei & penyelidikan lapangan", peran: "perencana", grup: "Data & konsep", ket: "Topografi, sondir, bor, laboratorium, utilitas dan perizinan awal", kolom: [T("jenis", "Jenis survei", 190, { wajib: true }), T("titik", "Titik / lokasi", 160), D("tgl", "Tanggal"), P("hasil", "Hasil", 320), P("rekom", "Rekomendasi desain", 320)] },
  { id: "kriteria", judul: "Kriteria desain", peran: "perencana", grup: "Data & konsep", ket: "Dasar perhitungan setiap disiplin beserta acuannya", kolom: [O("disiplin", "Disiplin", DISIPLIN, 130), T("param", "Parameter", 240, { wajib: true }), T("nilai", "Nilai desain", 230), T("acuan", "Acuan", 230)] },
  { id: "gambar", judul: "Daftar gambar DED", peran: "perencana", grup: "Dokumen teknis", ket: "Register gambar rencana dan revisinya", kolom: [T("kode", "Kode", 90, { wajib: true }), T("judul", "Judul gambar", 300), O("disiplin", "Disiplin", DISIPLIN, 130), T("skala", "Skala", 80), O("ukuran", "Kertas", ["A1", "A2", "A3"], 72), T("rev", "Rev", 56), D("tgl", "Tanggal"), O("status", "Status", ["Draf", "Diperiksa", "Disetujui", "Terbit untuk konstruksi"], 160)] },
  { id: "rks", judul: "RKS & spesifikasi teknis", peran: "perencana", grup: "Dokumen teknis", ket: "Syarat bahan, pelaksanaan dan penerimaan mutu per pekerjaan", kolom: [T("pasal", "Pasal", 70, { wajib: true }), T("kerja", "Pekerjaan", 200), P("bahan", "Persyaratan bahan", 320), P("laksana", "Persyaratan pelaksanaan", 340), P("terima", "Pengujian & penerimaan", 300), T("acuan", "Acuan", 190)] },
  { id: "ve", judul: "Rekayasa nilai (VE)", peran: "perencana", grup: "Dokumen teknis", ket: "Alternatif desain dengan fungsi setara dan biaya lebih rendah", kolom: [T("item", "Komponen", 200, { wajib: true }), P("awal", "Desain awal", 240), P("usul", "Usulan", 240), U("biaya1", "Biaya awal (Rp)"), U("biaya2", "Biaya usulan (Rp)"), U("hemat", "Penghematan (Rp)", 136, { hitung: (r) => angka(r.biaya1) - angka(r.biaya2), jumlah: true }), O("status", "Status", ["Dikaji", "Diterima", "Ditolak"])] },
  { id: "berkala", judul: "Pengawasan berkala perencana", peran: "perencana", grup: "Masa konstruksi", ket: "Kunjungan perencana selama konstruksi dan arahan teknisnya", kolom: [D("tgl", "Tanggal", { wajib: true }), T("lokasi", "Lokasi", 170), P("temuan", "Temuan / pertanyaan", 320), P("arahan", "Arahan perencana", 320), O("status", "Status", TERBUKA), F] },

  // ---------- Konsultan pengawas ----------
  { id: "tim_awas", judul: "Tim pengawas & biaya personel", peran: "pengawas", grup: "Penugasan", ket: "Biaya langsung personel (BLP): orang-bulan × tarif", kolom: timKolom },
  { id: "non_awas", judul: "Biaya non-personel pengawas", peran: "pengawas", grup: "Penugasan", ket: "Biaya langsung non-personel (BLNP)", kolom: nonTimKolom },
  { id: "laporan_awas", judul: "Penyerahan laporan pengawasan", peran: "pengawas", grup: "Penugasan", ket: "Laporan pendahuluan, mingguan, bulanan dan akhir", kolom: [T("jenis", "Laporan", 200, { wajib: true }), T("periode", "Periode", 160), D("batas", "Batas serah"), D("serah", "Diserahkan"), O("status", "Status", ["Belum", "Diserahkan", "Disetujui"]), P("ket", "Keterangan")] },
  { id: "inspeksi", judul: "Inspeksi pekerjaan", peran: "pengawas", grup: "Mutu", ket: "Pemeriksaan sebelum, saat dan sesudah pekerjaan", nomor: "INS", kolom: [NO, D("tgl", "Tanggal"), T("kerja", "Pekerjaan", 230), T("lokasi", "Lokasi", 150), P("kriteria", "Kriteria pemeriksaan", 280), P("hasil", "Hasil", 260), O("putus", "Keputusan", ["Diterima", "Diterima dengan catatan", "Ditolak"], 156), F] },
  { id: "beton", judul: "Uji kuat tekan beton", peran: "pengawas", grup: "Mutu", ket: "Beban hancur (kN) dikonversi ke f'c silinder 28 hari dan dievaluasi menurut SNI 2847", kolom: [T("kode", "Kode benda uji", 116, { wajib: true }), D("cor", "Tanggal cor"), T("lokasi", "Elemen / lokasi", 210), A("fc", "f'c rencana (MPa)", 112), O("bentuk", "Benda uji", ["Silinder 150×300", "Kubus 150"], 134), A("umur", "Umur (hari)", 84), A("beban", "Beban maks (kN)", 108), A("hasil", "f'c 28 hari (MPa)", 116, { hitung: (r) => fc28(r) })] },
  { id: "uji", judul: "Uji mutu lain", peran: "pengawas", grup: "Mutu", ket: "Tarik baja, kepadatan tanah, slump, uji las, uji tekan pipa dan lainnya", kolom: [T("jenis", "Jenis uji", 200, { wajib: true }), D("tgl", "Tanggal"), T("lokasi", "Sampel / lokasi", 200), T("syarat", "Syarat", 210), T("hasil", "Hasil", 210), T("acuan", "Acuan", 160), O("putus", "Kesimpulan", ["Memenuhi", "Tidak memenuhi"], 126)] },
  { id: "ncr", judul: "Ketidaksesuaian (NCR)", peran: "pengawas", grup: "Mutu", ket: "Pekerjaan yang tidak memenuhi spesifikasi sampai perbaikannya ditutup", nomor: "NCR", kolom: [NO, D("tgl", "Tanggal"), T("lokasi", "Lokasi", 170), P("uraian", "Ketidaksesuaian", 300), P("sebab", "Akar masalah", 220), P("tindak", "Tindakan perbaikan", 280), D("batas", "Batas"), D("tutup", "Ditutup"), O("status", "Status", TERBUKA), F] },
  { id: "instruksi", judul: "Instruksi lapangan", peran: "pengawas", grup: "Pengendalian", ket: "Instruksi tertulis pengawas kepada kontraktor", nomor: "IL", kolom: [NO, D("tgl", "Tanggal"), T("kerja", "Pekerjaan", 200), P("isi", "Isi instruksi", 360), D("batas", "Batas pelaksanaan"), O("status", "Status", TERBUKA)] },
  { id: "rapat", judul: "Rapat & risalah", peran: "pengawas", grup: "Pengendalian", ket: "PCM, rapat mingguan, rapat bulanan dan rapat teknis", nomor: "RPT", kolom: [NO, D("tgl", "Tanggal"), O("jenis", "Jenis", ["Rapat persiapan (PCM)", "Rapat mingguan", "Rapat bulanan", "Rapat teknis"], 166), T("tempat", "Tempat", 150), P("peserta", "Peserta", 230), P("bahas", "Pembahasan", 320), P("putus", "Keputusan", 320), T("pj", "Penanggung jawab", 140), D("batas", "Batas"), O("status", "Status", TERBUKA)] },
  { id: "scm", judul: "Kontrak kritis & SCM", peran: "pengawas", grup: "Pengendalian", ket: "Rapat pembuktian (show cause meeting) tahap I–III dan hasil uji cobanya", kolom: [O("tahap", "Tahap", ["SCM I", "SCM II", "SCM III"], 90, { wajib: true }), D("tgl", "Tanggal"), PC("rencana", "Rencana %"), PC("real", "Realisasi %"), A("dev", "Deviasi %", 84, { hitung: (r) => angka(r.real) - angka(r.rencana) }), PC("target", "Target uji coba %", 116), D("mulai", "Uji coba mulai"), D("akhir", "Uji coba akhir"), PC("capai", "Capaian %"), O("hasil", "Hasil", ["Berjalan", "Berhasil", "Gagal"]), P("sebab", "Penyebab & langkah percepatan", 340)] },

  // ---------- Kontraktor ----------
  { id: "personil", judul: "Personel manajerial", peran: "kontraktor", grup: "Persiapan", ket: "Personel yang ditawarkan dan dimobilisasi", kolom: [T("nama", "Nama", 190, { wajib: true }), T("jabatan", "Jabatan", 190), T("sertifikat", "SKK", 230), A("alami", "Pengalaman (th)", 110), D("mob", "Mobilisasi"), O("status", "Status", ["Rencana", "Di lapangan", "Demobilisasi"])] },
  { id: "alat", judul: "Peralatan utama", peran: "kontraktor", grup: "Persiapan", ket: "Alat, kapasitas, kepemilikan dan mobilisasinya", kolom: [T("jenis", "Jenis alat", 200, { wajib: true }), T("kapasitas", "Kapasitas", 120), A("jumlah", "Jumlah", 70), O("milik", "Kepemilikan", ["Milik sendiri", "Sewa", "Sewa beli"], 116), D("mob", "Mobilisasi"), D("demob", "Demobilisasi"), O("kondisi", "Kondisi", ["Baik", "Perbaikan", "Rusak"], 96), T("sia", "SIA / uji riksa", 170)] },
  { id: "metode", judul: "Metode pelaksanaan (RMPK)", peran: "kontraktor", grup: "Persiapan", ket: "Urutan kerja, sumber daya dan titik periksa tiap pekerjaan utama", kolom: [T("kerja", "Pekerjaan", 210, { wajib: true }), P("urutan", "Urutan pelaksanaan", 380), P("daya", "Tenaga & alat", 240), P("periksa", "Titik periksa & penerimaan", 280)] },
  { id: "subkon", judul: "Subkontraktor & pemasok", peran: "kontraktor", grup: "Persiapan", ket: "Lingkup, nilai dan kinerja mitra", kolom: [T("nama", "Nama perusahaan", 220, { wajib: true }), T("lingkup", "Lingkup", 260), U("nilai", "Nilai (Rp)", 130, { jumlah: true }), PC("progres", "Progres %"), O("status", "Status", ["Negosiasi", "Aktif", "Selesai", "Putus"]), O("skala", "Kualifikasi", ["Kecil", "Menengah", "Besar"], 100)] },
  { id: "harian", judul: "Laporan harian", peran: "kontraktor", grup: "Pelaksanaan", ket: "Pekerjaan, tenaga, bahan, alat, cuaca dan kejadian per hari", kolom: [D("tgl", "Tanggal", { wajib: true }), O("cuaca1", "Cuaca pagi", ["Cerah", "Mendung", "Gerimis", "Hujan"], 96), O("cuaca2", "Cuaca siang", ["Cerah", "Mendung", "Gerimis", "Hujan"], 98), A("jam", "Jam hujan", 82), P("kerja", "Pekerjaan dilaksanakan", 340), A("mandor", "Mandor", 70, { jumlah: true }), A("tukang", "Tukang", 70, { jumlah: true }), A("pekerja", "Pekerja", 74, { jumlah: true }), A("operator", "Operator", 76, { jumlah: true }), P("bahan", "Bahan masuk", 240), P("alat", "Alat", 220), P("kendala", "Kendala", 240), P("k3", "Catatan K3", 200), F] },
  { id: "izin", judul: "Izin mulai kerja (request)", peran: "kontraktor", grup: "Pelaksanaan", ket: "Permohonan memulai pekerjaan kepada pengawas", nomor: "RFI", kolom: [NO, D("tgl", "Diajukan"), T("kerja", "Pekerjaan", 240), T("lokasi", "Lokasi", 160), A("vol", "Volume", 76), T("sat", "Satuan", 66), D("mulai", "Rencana mulai"), P("siap", "Kesiapan tenaga, bahan & alat", 280), O("status", "Status", SETUJU, 170), P("catatan", "Catatan pengawas", 240)] },
  { id: "material", judul: "Persetujuan material", peran: "kontraktor", grup: "Pelaksanaan", ket: "Contoh bahan, merek, TKDN dan sertifikat uji", nomor: "MAT", kolom: [NO, D("tgl", "Diajukan"), T("nama", "Material", 200), T("merek", "Merek / tipe", 180), T("pasok", "Pemasok", 180), PC("tkdn", "TKDN %"), T("sert", "Sertifikat / uji", 200), O("status", "Status", SETUJU, 170), P("catatan", "Catatan", 220)] },
  { id: "shop", judul: "Gambar kerja (shop drawing)", peran: "kontraktor", grup: "Pelaksanaan", ket: "Pengajuan dan persetujuan gambar kerja", nomor: "SD", kolom: [NO, D("tgl", "Diajukan"), T("judul", "Judul", 280), O("disiplin", "Disiplin", DISIPLIN, 130), T("rev", "Rev", 56), D("setuju", "Disetujui"), O("status", "Status", SETUJU, 170), P("catatan", "Catatan", 220)] },
  { id: "po", judul: "Pembelian (PO)", peran: "kontraktor", grup: "Logistik", ket: "Pesanan bahan dan jadwal kirimnya", nomor: "PO", kolom: [NO, D("tgl", "Tanggal"), T("pasok", "Pemasok", 200), T("barang", "Barang", 230), A("qty", "Jumlah", 80), T("sat", "Satuan", 66), U("harga", "Harga satuan (Rp)"), U("jumlah", "Jumlah (Rp)", 136, { hitung: (r) => angka(r.qty) * angka(r.harga), jumlah: true }), D("kirim", "Jadwal kirim"), O("status", "Status", ["Dipesan", "Dikirim sebagian", "Diterima", "Dibayar"], 130)] },
  { id: "stok", judul: "Kartu stok gudang", peran: "kontraktor", grup: "Logistik", ket: "Penerimaan dan pemakaian bahan; saldo dirangkum per material", kolom: [D("tgl", "Tanggal", { wajib: true }), T("barang", "Material", 210, { wajib: true }), T("sat", "Satuan", 66), A("masuk", "Masuk", 84), A("keluar", "Keluar", 84), T("ref", "Surat jalan / bon", 160), P("ket", "Keterangan", 220)] },
  { id: "ibprp", judul: "IBPRP / penilaian risiko K3", peran: "kontraktor", grup: "Keselamatan konstruksi", ket: "Identifikasi bahaya, penilaian risiko, pengendalian dan peluang (lampiran RKK)", kolom: [T("kerja", "Kegiatan", 200, { wajib: true }), P("bahaya", "Bahaya", 220), P("dampak", "Dampak", 180), A("k", "Kekerapan", 116, { max: 5 }), A("a", "Keparahan", 116, { max: 5 }), T("tr", "Tingkat risiko", 104, { hitung: (r) => nilaiRisiko(r.k, r.a) }), P("kendali", "Pengendalian", 320), A("k2", "K sisa", 62, { max: 5 }), A("a2", "A sisa", 62, { max: 5 }), T("tr2", "Risiko sisa", 96, { hitung: (r) => nilaiRisiko(r.k2, r.a2) }), T("pj", "Penanggung jawab", 140)] },
  { id: "k3", judul: "Kegiatan K3", peran: "kontraktor", grup: "Keselamatan konstruksi", ket: "Induksi, toolbox meeting, inspeksi, simulasi dan patroli", kolom: [D("tgl", "Tanggal", { wajib: true }), O("jenis", "Kegiatan", ["Induksi K3", "Toolbox meeting", "Inspeksi K3", "Simulasi darurat", "Rapat K3"], 142), P("topik", "Topik", 320), A("peserta", "Peserta", 80, { jumlah: true }), P("temuan", "Temuan / tindak lanjut", 300), O("status", "Status", TERBUKA), F] },
  { id: "insiden", judul: "Insiden & kecelakaan", peran: "kontraktor", grup: "Keselamatan konstruksi", ket: "Dasar statistik keselamatan (FR dan SR)", kolom: [D("tgl", "Tanggal", { wajib: true }), O("jenis", "Jenis", ["Hampir celaka", "P3K", "Perawatan medis", "Hilang hari kerja", "Fatal"], 144), T("lokasi", "Lokasi", 160), P("uraian", "Uraian", 320), A("hari", "Hari hilang", 88, { jumlah: true }), P("tindak", "Tindakan perbaikan", 300), O("status", "Status", TERBUKA), F] },
  { id: "asbuilt", judul: "Gambar terlaksana (as-built)", peran: "kontraktor", grup: "Serah terima", ket: "Kelengkapan gambar terlaksana untuk PHO", kolom: [T("kode", "Kode", 90, { wajib: true }), T("judul", "Judul", 300), O("disiplin", "Disiplin", DISIPLIN, 130), D("tgl", "Tanggal"), O("status", "Status", ["Belum", "Draf", "Diperiksa", "Disetujui"])] },
  { id: "fungsi", judul: "Uji fungsi & commissioning", peran: "kontraktor", grup: "Serah terima", ket: "Pengujian sistem sebelum serah terima", kolom: [T("sistem", "Sistem", 210, { wajib: true }), D("tgl", "Tanggal"), P("syarat", "Syarat", 260), P("hasil", "Hasil", 260), O("putus", "Kesimpulan", ["Belum diuji", "Berfungsi", "Perlu perbaikan"], 130)] },
  { id: "cacat", judul: "Daftar cacat & perbaikan", peran: "pengawas", grup: "Serah terima", ket: "Daftar cacat PHO dan masa pemeliharaan", kolom: [T("lokasi", "Lokasi", 180, { wajib: true }), P("uraian", "Uraian cacat", 320), O("fase", "Fase", ["PHO", "Pemeliharaan"], 112), D("tgl", "Ditemukan"), D("batas", "Batas"), D("selesai", "Selesai"), O("status", "Status", TERBUKA), F] },
];
export const REG = new Map(REGISTER.map((r) => [r.id, r]));

const nilaiRisiko = (k: unknown, a: unknown): string => { const n = risiko(k, a); return n ? `${n} · ${tingkatRisiko(n)}` : ""; };

/** Faktor umur beton semen portland biasa (PBI 1971), diinterpolasi antar umur baku. */
const UMUR: readonly [number, number][] = [[3, 0.4], [7, 0.65], [14, 0.88], [21, 0.95], [28, 1]];
export function faktorUmur(h: number): number {
  if (!(h >= 3)) return 0;
  if (h >= 28) return 1;
  const i = UMUR.findIndex(([u]) => u >= h), [u2, f2] = UMUR[i];
  if (u2 === h) return f2;
  const [u1, f1] = UMUR[i - 1];
  return f1 + ((f2 - f1) * (h - u1)) / (u2 - u1);
}
/** Kuat tekan setara silinder 28 hari (MPa). Kubus 150 mm dikali 0,83. */
export function fc28(r: Baris): number {
  const kubus = teks(r.bentuk).startsWith("Kubus"), luas = kubus ? 150 * 150 : (Math.PI * 150 * 150) / 4, f = faktorUmur(angka(r.umur));
  return f > 0 ? Math.round((((angka(r.beban) * 1000) / luas) * (kubus ? 0.83 : 1) * 100) / f) / 100 : 0;
}

export const nilaiKolom = (k: Kolom, r: Baris): Nilai => (k.hitung ? k.hitung(r) : r[k.k] ?? "");

// ---------- Data paket ----------
export interface Medan { k: string; label: string; jenis: Jenis; opsi?: readonly string[]; lebar?: boolean; ket?: string }
export interface KelompokMedan { judul: string; ket: string; medan: readonly Medan[] }
const m = (k: string, label: string, jenis: Jenis = "teks", x: Partial<Medan> = {}): Medan => ({ k, label, jenis, ...x });
const pihak = (p: string, x: readonly Medan[] = []): readonly Medan[] => [m(`${p}_nama`, "Nama perusahaan"), m(`${p}_alamat`, "Alamat", "teks", { lebar: true }), m(`${p}_npwp`, "NPWP"), m(`${p}_wakil`, "Penanda tangan"), m(`${p}_jabatan`, "Jabatan penanda tangan"), ...x];

export const PAKET: readonly KelompokMedan[] = [
  { judul: "Paket pekerjaan", ket: "Muncul pada kop dan identitas semua dokumen", medan: [m("kegiatan", "Kegiatan / program", "teks", { lebar: true }), m("paket", "Nama paket pekerjaan", "teks", { lebar: true }), m("lokasi", "Lokasi", "teks", { lebar: true }), m("sumber_dana", "Sumber dana"), m("tahun", "Tahun anggaran"), m("rup", "Kode RUP / tender"), m("pagu", "Pagu anggaran (Rp)", "uang"), m("hps", "HPS (Rp)", "uang", { ket: "Kosongkan untuk memakai total RAB" }), m("jenis_kontrak", "Jenis kontrak", "pilih", { opsi: ["Harga Satuan", "Lumsum", "Gabungan Lumsum dan Harga Satuan", "Terima Jadi (Turnkey)", "Rancang Bangun"] }), m("format_nomor", "Format nomor surat", "teks", { lebar: true, ket: "Opsional. Contoh: {urut}/{kode}/DISDIK/{bulan}/{tahun}" }), m("metode_pilih", "Metode pemilihan", "pilih", { opsi: ["Tender", "Tender Terbatas", "Penunjukan Langsung", "Pengadaan Langsung", "E-purchasing", "Swasta / negosiasi"] })] },
  { judul: "Pemilik / PPK", ket: "Pengguna jasa", medan: [m("ppk_instansi", "Instansi", "teks", { lebar: true }), m("ppk_unit", "Unit kerja", "teks", { lebar: true }), m("ppk_alamat", "Alamat", "teks", { lebar: true }), m("ppk_nama", "Nama PPK"), m("ppk_nip", "NIP"), m("ppk_sk", "Nomor SK PPK"), m("kota_surat", "Kota penandatanganan")] },
  { judul: "Konsultan perencana", ket: "Penyedia jasa perencanaan", medan: pihak("rcn", [m("rcn_kontrak", "Nomor kontrak"), m("rcn_tgl", "Tanggal kontrak", "tanggal"), m("rcn_nilai", "Nilai kontrak (Rp)", "uang"), m("rcn_hari", "Jangka waktu (hari)", "angka")]) },
  { judul: "Konsultan pengawas", ket: "Penyedia jasa pengawasan", medan: pihak("pws", [m("pws_kontrak", "Nomor kontrak"), m("pws_tgl", "Tanggal kontrak", "tanggal"), m("pws_nilai", "Nilai kontrak (Rp)", "uang"), m("pws_hari", "Jangka waktu (hari)", "angka")]) },
  { judul: "Kontraktor pelaksana", ket: "Penyedia pekerjaan konstruksi", medan: pihak("ktr", [m("ktr_bank", "Bank & nomor rekening", "teks", { lebar: true })]) },
  { judul: "Kontrak konstruksi", ket: "Dasar jadwal, termin, denda dan pemeriksaan kontrak kritis", medan: [m("no_sppbj", "Nomor SPPBJ"), m("tgl_sppbj", "Tanggal SPPBJ", "tanggal"), m("no_kontrak", "Nomor kontrak"), m("tgl_kontrak", "Tanggal kontrak", "tanggal"), m("nilai_kontrak", "Nilai kontrak termasuk PPN (Rp)", "uang", { ket: "Kosongkan untuk memakai total RAB" }), m("no_spmk", "Nomor SPMK"), m("tgl_spmk", "Tanggal SPMK", "tanggal"), m("hari", "Masa pelaksanaan (hari kalender)", "angka"), m("pelihara", "Masa pemeliharaan (hari)", "angka"), m("um", "Uang muka (%)", "persen"), m("retensi", "Retensi (%)", "persen"), m("pph", "PPh final jasa konstruksi (%)", "persen"), m("denda", "Denda per hari (‰ kontrak)", "angka"), m("tgl_pho", "Tanggal PHO", "tanggal"), m("tgl_fho", "Tanggal FHO", "tanggal")] },
];
const MEDAN = new Map(PAKET.flatMap((g) => g.medan).map((x) => [x.k, x]));
export const PAKET_BAWAAN: Record<string, Nilai> = { um: 20, retensi: 5, pph: 2.65, denda: 1, pelihara: 180, jenis_kontrak: "Harga Satuan" };
export const siklusKosong = (): Siklus => ({ paket: { ...PAKET_BAWAAN }, reg: {}, tahap: {} });

export const tglSah = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const tglAman = (s: unknown): string => { try { return tglSah(s) ? s : ""; } catch { return ""; } };
type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
function bersih(jenis: Jenis, v: unknown, opsi?: readonly string[]): Nilai | undefined {
  if (jenis === "tanggal") return tglAman(v) || undefined;
  if (jenis === "foto") return typeof v === "string" && POLA_FOTO.test(v) ? v : undefined;
  if (jenis === "pilih") return typeof v === "string" && (!opsi || opsi.includes(v)) ? v : undefined;
  if (jenis === "teks" || jenis === "panjang") return typeof v === "string" || typeof v === "number" ? String(v).slice(0, 4000) : undefined;
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e15 ? v : undefined;
}

/** Pembaca ketat saat berkas dibuka: kolom tak dikenal dan nilai salah tipe dibuang. */
export function bacaSiklus(raw: unknown): Siklus | undefined {
  if (!rec(raw)) return undefined;
  const out: Siklus = { paket: {}, reg: {}, tahap: {} };
  if (rec(raw.paket)) for (const [k, v] of Object.entries(raw.paket)) { const d = MEDAN.get(k), x = d && bersih(d.jenis, v, d.opsi); if (x !== undefined) out.paket[k] = x; }
  if (rec(raw.reg)) for (const d of REGISTER) {
    const list = raw.reg[d.id];
    if (!Array.isArray(list)) continue;
    const ids = new Set<string>();
    out.reg[d.id] = list.filter(rec).slice(0, 5000).map((r, i) => {
      let id = typeof r.id === "string" && r.id ? r.id.slice(0, 80) : `${d.id}-${i + 1}`;
      while (ids.has(id)) id += "x";
      ids.add(id);
      const b: Baris = { id };
      for (const c of d.kolom) if (!c.hitung) { const x = bersih(c.jenis, r[c.k], c.opsi); if (x !== undefined) b[c.k] = x; }
      return b;
    });
  }
  if (rec(raw.tahap)) for (const [k, v] of Object.entries(raw.tahap)) if (rec(v) && /^[a-z0-9_.-]{1,60}$/i.test(k) && k !== "__proto__" && (v.s === "selesai" || v.s === "tidak-perlu")) out.tahap[k] = { s: v.s, tgl: tglAman(v.tgl), catatan: teks(v.catatan).slice(0, 1000) };
  if (rec(raw.dok)) {
    out.dok = {};
    for (const [k, v] of Object.entries(raw.dok)) if (rec(v) && /^[a-z0-9_:.\- ]{1,140}$/i.test(k) && k !== "__proto__") {
      const no = teks(v.no).slice(0, 160), tgl = tglAman(v.tgl), catatan = teks(v.catatan).slice(0, 4000);
      out.dok[k] = { ...(no ? { no } : {}), ...(tgl ? { tgl } : {}), ...(catatan ? { catatan } : {}), ...bacaKustom(v) };
    }
  }
  if (rec(raw.tpl)) {
    out.tpl = {};
    for (const [k, v] of Object.entries(raw.tpl)) if (rec(v) && /^[a-z0-9_:.\- ]{1,140}$/i.test(k) && k !== "__proto__") out.tpl[k] = bacaKustom(v);
  }
  if (rec(raw.logo)) for (const x of Object.keys(PERAN) as Peran[]) { const v = raw.logo[x]; if (typeof v === "string" && v.length <= 400_000 && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(v)) (out.logo ??= {})[x] = v; }
  return out;
}

const kunciSah = (k: string) => /^[a-z]+\d*(:[a-z0-9]+){0,2}$/i.test(k) && k !== "constructor" && k !== "prototype";
function bacaKustom(v: Rec): Kustom {
  const out: Kustom = {};
  if (rec(v.ubah)) {
    const u: Record<string, Ubahan> = {};
    for (const [k, x] of Object.entries(v.ubah).slice(0, 2000)) if (kunciSah(k) && rec(x) && typeof x.t === "string" && typeof x.a === "string") u[k] = { t: x.t.slice(0, 8000), a: x.a.slice(0, 8000) };
    if (Object.keys(u).length) out.ubah = u;
  }
  if (Array.isArray(v.sembunyi)) { const l = [...new Set(v.sembunyi.filter((x): x is string => typeof x === "string" && kunciSah(x)))].slice(0, 500); if (l.length) out.sembunyi = l; }
  if (Array.isArray(v.tambah)) {
    const l = v.tambah.filter(rec).slice(0, 100).flatMap((x): BagianTambahan[] => (typeof x.id === "string" && /^[a-z0-9]{1,24}$/i.test(x.id) && typeof x.teks === "string" && (x.jenis === "p" || x.jenis === "sub" || x.jenis === "daftar") ? [{ id: x.id, setelah: teks(x.setelah).slice(0, 40), jenis: x.jenis, teks: x.teks.slice(0, 8000) }] : []));
    if (l.length) out.tambah = l;
  }
  return out;
}

/** Nomor dokumen berikutnya untuk register bernomor, mis. "NCR-004". */
export function nomorBerikut(d: Register, rows: readonly Baris[]): string {
  const max = rows.reduce((n, r) => Math.max(n, Number(/(\d+)\s*$/.exec(teks(r.no))?.[1] ?? 0)), 0);
  return `${d.nomor}-${String(max + 1).padStart(3, "0")}`;
}
