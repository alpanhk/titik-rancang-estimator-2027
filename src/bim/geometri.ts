// Inti geometri BIM (pembaca IFC asli): pemetaan kelas IFC → kategori estimator,
// dimensi dari kotak pembatas, dan deteksi material baja. Murni tanpa impor
// runtime agar dapat diuji terpisah dari modul WASM web-ifc (lihat ifc.ts).
// Batas jujur: dimensi berasal dari kotak pembatas sumbu-sejajar (AABB); elemen
// miring/diagonal akan terbaca lebih panjang dari bentang aslinya — kuantitas
// Qto (panjang bersih) dipakai untuk meluruskan panjang bila tersedia.

export interface Kotak {
  min: [number, number, number];
  max: [number, number, number];
}

/** Kelas IFC yang dilacak → kategori pekerjaan aplikasi (selaras BIM_CATS + Dinding). */
const PETA_KELAS: Record<string, string> = {
  IFCBEAM: "Balok",
  IFCBEAMSTANDARDCASE: "Balok",
  IFCCOLUMN: "Kolom",
  IFCCOLUMNSTANDARDCASE: "Kolom",
  IFCSLAB: "Pelat",
  IFCSLABELEMENTEDCASE: "Pelat",
  IFCSLABSTANDARDCASE: "Pelat",
  IFCPLATE: "Pelat",
  IFCFOOTING: "Pondasi",
  IFCPILING: "Pondasi",
  IFCPILE: "Pondasi",
  IFCWALL: "Dinding",
  IFCWALLSTANDARDCASE: "Dinding",
  IFCWALLELEMENTEDCASE: "Dinding",
  IFCMEMBER: "Lainnya",
  IFCBUILDINGELEMENTPROXY: "Lainnya",
  IFCROOF: "Lainnya",
  IFCSTAIRFLIGHT: "Lainnya",
};

export const KELAS_TERLACAK: string[] = Object.keys(PETA_KELAS);

export const kategoriDariKelas = (kelas: string): string => PETA_KELAS[kelas.toUpperCase()] ?? "Lainnya";

const KODE_KATEGORI: Record<string, string> = {
  Balok: "B", Kolom: "K", Pelat: "S", Pondasi: "F", Sloof: "SL", Dinding: "D", Lainnya: "L",
};
export const kodeKategori = (cat: string): string => KODE_KATEGORI[cat] ?? "L";

/** Kata kunci baja lintas bahasa sumber (Tekla/ArchiCAD/Revit berbagai lokal). */
const RE_BAJA = /\b(?:steel|baja|stahl|acero)\b/i;
export const deteksiBaja = (...teks: (string | undefined | null)[]): boolean =>
  teks.some((t) => !!t && RE_BAJA.test(t));

export interface DimensiBim {
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  b: number; h: number; len: number;
}

const pos = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);

/**
 * Dimensi ModelElement (b × h × len) dari kotak pembatas, per kategori:
 * Kolom: b=dx, h=dy, len=dz (tinggi). Pelat/Pondasi: len=dx, b=dy, h=dz (tebal).
 * Balok/Dinding/Lainnya: len = sisi horizontal terpanjang, b = sisi horizontal
 * terpendek (lebar/tebal), h = dz (tinggi).
 */
export function dimensiDariKotak(cat: string, k: Kotak): DimensiBim {
  const dx = pos(k.max[0] - k.min[0]);
  const dy = pos(k.max[1] - k.min[1]);
  const dz = pos(k.max[2] - k.min[2]);
  const base = { x: k.min[0], y: k.min[1], z: k.min[2], dx, dy, dz };
  if (cat === "Kolom") return { ...base, b: dx, h: dy, len: dz };
  if (cat === "Pelat" || cat === "Pondasi") return { ...base, b: dy, h: dz, len: dx };
  return { ...base, b: Math.min(dx, dy), h: dz, len: Math.max(dx, dy) };
}

export const volumeDariDimensi = (b: number, h: number, len: number): number => pos(b) * pos(h) * pos(len);

/** Transformasi satu titik dengan matriks 4×4 column-major (gaya web-ifc flatTransformation). */
export function transformasiTitik(
  p: readonly [number, number, number],
  m: ArrayLike<number>,
): [number, number, number] {
  const [x, y, z] = p;
  return [
    m[0] * x + m[4] * y + m[8] * z + (m[12] ?? 0),
    m[1] * x + m[5] * y + m[9] * z + (m[13] ?? 0),
    m[2] * x + m[6] * y + m[10] * z + (m[14] ?? 0),
  ];
}

/**
 * Kotak pembatas dunia dari daftar vertex lokal yang ditempatkan matriks
 * (bila matriks kosong/identitas, vertex dipakai apa adanya). Cukup 8 sudut
 * kotak lokal yang ditransformasikan — hasil sama dengan mentransformasi
 * semua vertex untuk kotak pembatas.
 */
export function kotakDariVertices(vertices: ArrayLike<number>, matriks?: ArrayLike<number> | null): Kotak | null {
  if (!vertices || vertices.length < 3) return null;
  const mn: [number, number, number] = [Infinity, Infinity, Infinity];
  const mx: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < vertices.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = vertices[i + a];
      if (v < mn[a]) mn[a] = v;
      if (v > mx[a]) mx[a] = v;
    }
  }
  if (!Number.isFinite(mn[0])) return null;
  if (!matriks || matriks.length < 16) return { min: mn, max: mx };
  const wmn: [number, number, number] = [Infinity, Infinity, Infinity];
  const wmx: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const cx of [mn[0], mx[0]]) for (const cy of [mn[1], mx[1]]) for (const cz of [mn[2], mx[2]]) {
    const w = transformasiTitik([cx, cy, cz], matriks);
    for (let a = 0; a < 3; a++) {
      if (w[a] < wmn[a]) wmn[a] = w[a];
      if (w[a] > wmx[a]) wmx[a] = w[a];
    }
  }
  return { min: wmn, max: wmx };
}

/**
 * Kernel web-ifc 0.0.81 mengeluarkan geometri dalam frame Y-up (matriksnya
 * memetakan IFC Z-up → (x, z, −y)). Kotak pembatas dikembalikan ke Z-up IFC
 * di sini: (x, y, z)kanonik = (x, −z, y)kernel. Jaring penampil dibiarkan
 * Y-up apa adanya karena three.js memang Y-up.
 */
export function kotakKeSumbuZ(k: Kotak): Kotak {
  return {
    min: [k.min[0], -k.max[2], k.min[1]],
    max: [k.max[0], -k.min[2], k.max[1]],
  };
}

/** Gabungkan dua kotak (null diabaikan). */
export function gabungKotak(a: Kotak | null, b: Kotak | null): Kotak | null {
  if (!a) return b;
  if (!b) return a;
  return {
    min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1]), Math.min(a.min[2], b.min[2])],
    max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1]), Math.max(a.max[2], b.max[2])],
  };
}

const PREFIX_SI: Record<string, number> = {
  EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3,
  HECTO: 100, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 0.001, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12,
};

/** Nilai satuan panjang → meter menurut prefiks SI IFC (null/tanpa prefiks = meter). */
export const keMeter = (nilai: number, prefix?: string | null): number =>
  nilai * (prefix ? (PREFIX_SI[prefix.toUpperCase()] ?? 1) : 1);

export interface KuantitasRingkasan {
  panjang?: number;
  luas?: number;
  volume?: number;
  berat?: number;
}

export interface KuantitasMentah {
  nama: string;
  jenis: "panjang" | "luas" | "volume" | "berat";
  nilai: number;
}

/**
 * Ringkas daftar kuantitas Qto per jenis. Bila ada Net/Gross/plain untuk jenis
 * yang sama, Net menang, lalu Gross, lalu plain (prioritas itu urutan pilihan).
 */
export function ringkasKuantitas(daftar: KuantitasMentah[]): KuantitasRingkasan {
  const hasil: KuantitasRingkasan = {};
  const prioritas: Record<string, number> = {};
  const skor = (nama: string) => {
    const n = nama.trim().toLowerCase();
    return n.startsWith("net") ? 0 : n.startsWith("gross") ? 1 : 2;
  };
  for (const q of daftar) {
    if (!Number.isFinite(q.nilai) || q.nilai <= 0) continue;
    const s = skor(q.nama);
    if (prioritas[q.jenis] === undefined || s < prioritas[q.jenis]) {
      prioritas[q.jenis] = s;
      hasil[q.jenis] = q.nilai;
    }
  }
  return hasil;
}
