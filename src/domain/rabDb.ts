// Pustaka data RAB lokal (RAB-Langsung agen 1).
//
// Data arsip BUKA-DATABASE dikemas gzip+base64 di ./rabDbData (berkas aset
// generated, diabaikan Git). Tidak ada fetch atau jaringan: modul data baru
// dievaluasi saat muatPustaka() diminta, lalu hasilnya di-cache.
//
// Bentuk data mengikuti kontrak T/domain/rabDb.ts:
//   Komponen  { jenis, kode, uraian, satuan, koefisien }
//   Analisis  { id, kode, uraian, satuan, bidang, halaman_pdf, komponen }
//   Dasar     { id, jenis, uraian, satuan }
//   Observasi { sumber_daya, wilayah, harga_min, harga_max }
//   Wilayah   { kode, nama, periode }
//   Pustaka   { ahsp, hsd, harga, wilayah }
//
// Nilai mentah dipertahankan: jenis sumber daya tetap tenaga/bahan/peralatan,
// satuan dan nama tidak dinormalkan, entri tidak sah tidak dibuang. Harga
// bukan harga resmi terverifikasi. Wilayah.periode kosong berarti periode
// belum terbukti (jangan diisi tebakan).

export type Komponen = {
  jenis: string;
  kode: string;
  uraian: string;
  satuan: string;
  koefisien: number | null;
};

export type Analisis = {
  id: string;
  kode: string;
  uraian: string;
  satuan: string;
  bidang: string;
  halaman_pdf: number;
  komponen: Komponen[];
};

export type Dasar = {
  id: string;
  jenis: string;
  uraian: string;
  satuan: string;
};

export type Observasi = {
  sumber_daya: string;
  wilayah: string;
  harga_min: number;
  harga_max: number;
};

export type Wilayah = {
  kode: string;
  nama: string;
  periode: string;
};

export type Pustaka = {
  ahsp: Analisis[];
  hsd: Dasar[];
  harga: Observasi[];
  wilayah: Wilayah[];
};

let janji: Promise<Pustaka> | null = null;

function dariBase64(teks: string) {
  const biner = atob(teks);
  const hasil = new Uint8Array(biner.length);
  for (let i = 0; i < biner.length; i += 1) hasil[i] = biner.charCodeAt(i);
  return hasil;
}

async function bukaGzip(teks: string): Promise<string> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error(
      "DecompressionStream tidak tersedia di lingkungan ini; pustaka RAB lokal tidak dapat dibuka.",
    );
  }
  const aliran = new Blob([dariBase64(teks)])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(aliran).text();
}

async function buka(): Promise<Pustaka> {
  const { RAB_DB_GZIP_BASE64 } = await import("./rabDbData");
  return JSON.parse(await bukaGzip(RAB_DB_GZIP_BASE64)) as Pustaka;
}

/** Muat pustaka RAB lengkap sekali; pemanggilan berikutnya memakai cache. */
export async function muatPustaka(): Promise<Pustaka> {
  if (!janji) janji = buka();
  try {
    return await janji;
  } catch (galat) {
    janji = null; // gagal dibuka: jangan simpan kegagalan, izinkan coba lagi
    throw galat;
  }
}
