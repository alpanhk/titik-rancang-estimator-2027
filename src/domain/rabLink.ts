// A2 · Mesin penghubung AHSP ⇄ HSD (rabLink) untuk Estimator NEXT R2.
//
// Satu HSD dipakai ulang oleh semua AHSP terkait melalui satu ID resource proyek yang
// stabil. Harga selalu berasal dari satu wilayah aktif; tidak ada pencampuran wilayah,
// konversi satuan diam-diam, atau rata-rata rentang. Total pratinjau dihitung mesin resmi
// compute.ts (ahspCalc), bukan penjumlahan buatan modul ini.
//
// Toleransi data (K1, audit B/10): indeks() tidak gagal hanya karena satu entri pustaka
// tidak lengkap — satuan kosong, harga tidak sah, duplikat, dsb. dikarantina dan baru
// terbaca sebagai masalah saat pratinjau/terapkan AHSP terkait, bukan saat render panel.
// Tipe pustaka diimpor sebagai `import type` dari ./rabDb (kontrak A1).
import { ahspByCode, ahspCalc, ohpPct, projectResources } from "./compute";
import { normalizeIdentityText, normalizeIdentityUnit } from "./catalogMatch";
import type { Ahsp, Project, Resource } from "./types";
import type { Analisis, Dasar, Komponen, Pustaka, Wilayah } from "@/domain/rabDb";

// ---------- tipe publik ----------

export interface HargaWilayah {
  min: number;
  max: number;
}

export interface IndeksFilter {
  jenis?: string;
  satuan?: string;
}

/**
 * Indeks HSD satu wilayah aktif. `area` adalah kode wilayah (kontrak), dan seluruh
 * pencarian harga di dalamnya hanya memakai wilayah itu.
 */
export interface Indeks {
  readonly area: string;
  readonly wilayah: Wilayah | null;
  readonly dasar: readonly Dasar[];
  readonly ahspById: ReadonlyMap<string, Analisis>;
  readonly ahspByKode: ReadonlyMap<string, readonly Analisis[]>;
  dasarById(id: string): Dasar | undefined;
  /** Harga tunggal wilayah aktif; null bila tidak ada atau ambigu. */
  harga(id: string): HargaWilayah | null;
  /** Alasan bila harga satu HSD ganda/ambigu; null bila tidak. */
  konflikHarga(id: string): string | null;
  /** Cari seluruh HSD; filter jenis/satuan memakai kesetaraan sempit. */
  cari(kata: string, filter?: IndeksFilter): Dasar[];
  /** Cari seluruh AHSP (termasuk yang terkarantina) berdasarkan id/kode/uraian/bidang. */
  cariAhsp(kata: string): Analisis[];
  /**
   * Semua HSD berjenis+satuan setara dengan komponen, diurutkan: nama persis dulu,
   * lalu yang berharga sah di wilayah aktif, lalu kedekatan nama. Tetap mengembalikan
   * HSD tanpa harga wilayah aktif (panel dapat menandainya), bukan membuangnya.
   */
  opsi(komponen: Komponen): Dasar[];
}

export type Baris = {
  key: string;
  komponen: Komponen;
  id?: string;
  harga?: number;
  min?: number;
  max?: number;
  opsi: Dasar[];
  masalah?: string;
  terpakai: boolean;
};

export type Pratinjau = {
  baris: Baris[];
  masalah: string[];
  kode: string;
  siap: boolean;
  total?: number;
};

export interface PilihanKomponen {
  id?: string;
  harga?: number;
}

// ---------- validasi dasar ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const teks = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

function wajib(v: unknown, nama: string): string {
  const s = teks(v);
  if (!s) throw new Error(`[rabLink] ${nama} wajib teks tidak kosong`);
  return s;
}

function objek(v: unknown, nama: string): Record<string, unknown> {
  if (!isObj(v)) throw new Error(`[rabLink] ${nama} harus objek`);
  return v;
}

function larik(v: unknown, nama: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`[rabLink] ${nama} harus array`);
  return v;
}

function angka(v: unknown, nama: string, ketat = false): number {
  if (typeof v !== "number" || !Number.isFinite(v) || (ketat ? v <= 0 : v < 0)) {
    throw new Error(`[rabLink] ${nama} harus angka ${ketat ? "positif" : "tidak negatif"} yang sah`);
  }
  return v;
}


// ---------- kesetaraan identitas (sempit, mengikuti kontrak A5 G10) ----------

const JENIS_KE_KIND: Readonly<Record<string, Resource["kind"]>> = {
  tenaga: "upah",
  upah: "upah",
  labor: "upah",
  bahan: "bahan",
  material: "bahan",
  peralatan: "alat",
  alat: "alat",
  equipment: "alat",
};

/** Jenis sumber daya sumber (tenaga/bahan/peralatan/upah/…) → jenis Resource proyek. */
export function kindSumber(jenis: string): Resource["kind"] | null {
  const k = normalizeIdentityText(typeof jenis === "string" ? jenis : "");
  return JENIS_KE_KIND[k] ?? null;
}

const grupKunci = (jenis: string, satuan: string): string =>
  `${kindSumber(jenis) ?? `lain:${normalizeIdentityText(jenis)}`}\u0000${normalizeIdentityUnit(satuan)}`;

// ---------- indeks ----------

/**
 * Bangun indeks satu wilayah aktif dari Pustaka untuk pencarian.
 *
 * Hanya kegagalan struktur total yang melempar galat (Pustaka bukan objek, field bukan
 * array, wilayah aktif tidak ada) — pemanggil panel menangkapnya sekali. Kekurangan data
 * per entri (satuan kosong, harga tidak sah, duplikat, koefisien aneh) DITOLERANSI dan
 * dikarantina: entri tetap dapat dicari/ditampilkan, dan baru menjadi masalah follower
 * yang jelas saat pratinjau/terapkan AHSP terkait (K1). Baris harga wilayah lain tidak
 * pernah dipakai sebagai harga wilayah aktif.
 */
export function indeks(db: Pustaka, area: string): Indeks {
  const data = objek(db, "Pustaka");
  const kodeArea = wajib(area, "area");

  const wilayahList: Wilayah[] = [];
  const wilayahByKode = new Map<string, Wilayah>();
  larik(data.wilayah, "Pustaka.wilayah").forEach((raw) => {
    if (!isObj(raw)) return;
    const kode = teks(raw.kode);
    if (!kode || wilayahByKode.has(kode)) return; // entri tanpa kode / duplikat dikarantina
    const w: Wilayah = { kode, nama: teks(raw.nama), periode: teks(raw.periode) };
    wilayahByKode.set(kode, w);
    wilayahList.push(w);
  });
  const wilayah = wilayahByKode.get(kodeArea) ?? null;
  if (!wilayah) throw new Error(`[rabLink] wilayah aktif "${kodeArea}" tidak ada di pustaka (${wilayahList.length} wilayah terbaca)`);

  const dasarList: Dasar[] = [];
  const dasarById = new Map<string, Dasar>();
  larik(data.hsd, "Pustaka.hsd").forEach((raw) => {
    if (!isObj(raw)) return;
    const id = teks(raw.id);
    if (!id || dasarById.has(id)) return; // tanpa id / duplikat: entri pertama menang
    // Jenis/uraian/satuan kosong tetap disimpan agar dapat dicari; auto-match tidak akan
    // memilihnya dan pratinjau menerbitkan alasan bila dipakai.
    const out: Dasar = { id, jenis: teks(raw.jenis), uraian: teks(raw.uraian), satuan: teks(raw.satuan) };
    dasarById.set(id, out);
    dasarList.push(out);
  });

  const grup = new Map<string, Dasar[]>();
  for (const d of dasarList) {
    const k = grupKunci(d.jenis, d.satuan);
    const l = grup.get(k);
    if (l) l.push(d);
    else grup.set(k, [d]);
  }

  // Hanya observasi wilayah aktif yang diindeks. Baris tidak sah (sumber tak dikenal,
  // harga bukan angka positif, maks < min) dilewati: HSD terkait lalu tampak tanpa harga
  // sah wilayah aktif — bukan gagal seluruh indeks.
  const obsPerDasar = new Map<string, HargaWilayah[]>();
  larik(data.harga, "Pustaka.harga").forEach((raw) => {
    if (!isObj(raw)) return;
    const sumber = teks(raw.sumber_daya);
    const wil = teks(raw.wilayah);
    if (!sumber || wil !== kodeArea) return;
    if (!dasarById.has(sumber)) return;
    const min = raw.harga_min;
    const max = raw.harga_max;
    if (typeof min !== "number" || !Number.isFinite(min) || min <= 0) return;
    if (typeof max !== "number" || !Number.isFinite(max) || max < min) return;
    const l = obsPerDasar.get(sumber);
    if (l) l.push({ min, max });
    else obsPerDasar.set(sumber, [{ min, max }]);
  });

  const hargaTunggal = new Map<string, HargaWilayah>();
  const hargaKonflik = new Map<string, string>();
  for (const [id, daftar] of obsPerDasar) {
    const unik = new Map<string, HargaWilayah>();
    for (const h of daftar) unik.set(`${h.min}\u0000${h.max}`, h);
    if (unik.size === 1) hargaTunggal.set(id, [...unik.values()][0]);
    else {
      const rincian = [...unik.values()].map((h) => `${h.min}–${h.max}`).join("; ");
      hargaKonflik.set(id, `Harga ganda/ambigu untuk ${id} di wilayah ${kodeArea}: ${rincian} — pilih eksplisit`);
    }
  }

  const ahspById = new Map<string, Analisis>();
  const ahspByKode = new Map<string, Analisis[]>();
  const ahspList: Analisis[] = [];
  larik(data.ahsp, "Pustaka.ahsp").forEach((raw) => {
    if (!isObj(raw)) return;
    const id = teks(raw.id);
    if (!id || ahspById.has(id)) return; // tanpa id / duplikat: entri pertama menang
    const halamanRaw = raw.halaman_pdf;
    const halaman = typeof halamanRaw === "number" && Number.isFinite(halamanRaw) && halamanRaw >= 0 ? halamanRaw : 0;
    const komponenRaw = Array.isArray(raw.komponen) ? raw.komponen : [];
    const komponen = komponenRaw.map((kr): Komponen => {
      if (!isObj(kr)) return { jenis: "", kode: "", uraian: "", satuan: "", koefisien: null };
      const koef = kr.koefisien;
      return {
        jenis: teks(kr.jenis),
        kode: teks(kr.kode),
        uraian: teks(kr.uraian),
        satuan: teks(kr.satuan),
        koefisien: typeof koef === "number" && Number.isFinite(koef) ? koef : null,
      };
    });
    // Satuan AHSP kosong (27 entri pada pustaka asli) TETAP terindeks dan dapat dicari;
    // pratinjau yang menerbitkan masalah "Satuan AHSP kosong" untuk AHSP itu (K1).
    const a: Analisis = {
      id,
      kode: teks(raw.kode),
      uraian: teks(raw.uraian),
      satuan: teks(raw.satuan),
      bidang: teks(raw.bidang),
      halaman_pdf: halaman,
      komponen,
    };
    ahspById.set(id, a);
    ahspList.push(a);
    const l = ahspByKode.get(a.kode);
    if (l) l.push(a);
    else ahspByKode.set(a.kode, [a]);
  });

  const peringkatCari = (d: Dasar, q: string, token: readonly string[]): number => {
    if (!q) return 3;
    const u = normalizeIdentityText(d.uraian);
    if (u === q) return 0;
    if (u.startsWith(q)) return 1;
    const bagian = u.split(" ").filter(Boolean);
    const sama = bagian.filter((t) => token.includes(t)).length;
    return sama > 0 ? 2 : 3;
  };

  const cari = (kata: string, filter?: IndeksFilter): Dasar[] => {
    if (typeof kata !== "string") throw new Error("[rabLink] kata pencarian harus teks");
    const q = normalizeIdentityText(kata);
    const token = q.split(" ").filter(Boolean);
    let fk: Resource["kind"] | undefined;
    if (filter?.jenis !== undefined) {
      const k = kindSumber(filter.jenis);
      if (!k) throw new Error(`[rabLink] jenis filter tidak dikenal: ${filter.jenis}`);
      fk = k;
    }
    const fu = filter?.satuan === undefined ? undefined : normalizeIdentityUnit(filter.satuan);
    return dasarList
      .filter((d) => {
        if (fk !== undefined && kindSumber(d.jenis) !== fk) return false;
        if (fu !== undefined && normalizeIdentityUnit(d.satuan) !== fu) return false;
        if (!q) return true;
        return normalizeIdentityText(`${d.id} ${d.uraian}`).includes(q);
      })
      .sort(
        (x, y) =>
          peringkatCari(x, q, token) - peringkatCari(y, q, token) ||
          x.uraian.localeCompare(y.uraian, "id") ||
          x.id.localeCompare(y.id),
      );
  };

  const cariAhsp = (kata: string): Analisis[] => {
    if (typeof kata !== "string") throw new Error("[rabLink] kata pencarian harus teks");
    const q = normalizeIdentityText(kata);
    if (!q) return [...ahspList];
    return ahspList.filter((a) =>
      normalizeIdentityText(`${a.id} ${a.kode}`).includes(q) ||
      normalizeIdentityText(a.uraian).includes(q) ||
      normalizeIdentityText(a.bidang).includes(q),
    );
  };

  const opsi = (komponen: Komponen): Dasar[] => {
    const k = objek(komponen, "komponen");
    const jenis = teks(k.jenis);
    const satuan = teks(k.satuan);
    if (!jenis || !satuan) return []; // satuan/jenis kosong: tidak ada aman memilih padanan
    const uraian = teks(k.uraian);
    const daftar = grup.get(grupKunci(jenis, satuan)) ?? [];
    const n = normalizeIdentityText(uraian);
    const token = new Set(n.split(" ").filter(Boolean));
    const skor = (d: Dasar): number => {
      const u = normalizeIdentityText(d.uraian);
      if (n && u === n) return 0;
      if (n && u.startsWith(n)) return 1;
      const bagian = u.split(" ").filter(Boolean);
      const sama = bagian.filter((t) => token.has(t)).length;
      return 2 + (bagian.length ? 1 - sama / Math.max(token.size, bagian.length) : 1);
    };
    // Dalam kelompok sejenis yang setara, yang punya harga sah di wilayah aktif
    // didahulukan (T1) — HSD area lain tetap ada sebagai pilihan eksplisit.
    const berharga = (d: Dasar): number => (hargaTunggal.has(d.id) ? 0 : 1);
    return [...daftar].sort(
      (x, y) =>
        skor(x) - skor(y) ||
        berharga(x) - berharga(y) ||
        x.uraian.localeCompare(y.uraian, "id") ||
        x.id.localeCompare(y.id),
    );
  };

  return {
    area: kodeArea,
    wilayah,
    dasar: dasarList,
    ahspById,
    ahspByKode,
    dasarById: (id: string) => dasarById.get(id),
    harga: (id: string) => {
      const h = typeof id === "string" ? hargaTunggal.get(id) : undefined;
      return h ? { min: h.min, max: h.max } : null;
    },
    konflikHarga: (id: string) => (typeof id === "string" ? hargaKonflik.get(id) ?? null : null),
    cari,
    cariAhsp,
    opsi,
  };
}

// ---------- pratinjau ----------

function validasiProject(p: Project): void {
  const r = objek(p, "Project");
  objek(r.info, "Project.info");
  larik(r.items, "Project.items");
  if (r.customAhsp !== undefined) larik(r.customAhsp, "Project.customAhsp");
  if (r.customResources !== undefined) larik(r.customResources, "Project.customResources");
  if (r.priceOv !== undefined) objek(r.priceOv, "Project.priceOv");
  if (r.snapshotProyek !== undefined && r.snapshotProyek !== null) objek(r.snapshotProyek, "Project.snapshotProyek");
}

/**
 * Pratinjau tidak melempar galat untuk data AHSP yang terkarantina (satuan kosong,
 * koefisien null/aneh, jenis tak dikenal, …) — semua itu menjadi `masalah` per baris.
 * Yang tetap melempar hanya bentuk yang salah secara struktur (bukan objek, komponen
 * bukan array, entri komponen bukan objek) karena indeks pilihan tidak dapat dipetakan.
 */
function validasiAnalisis(a: Analisis): void {
  const r = objek(a, "Analisis");
  larik(r.komponen, "Analisis.komponen").forEach((kr, i) => {
    objek(kr, `Analisis.komponen[${i}]`);
  });
}

/** Pilihan: indeks 0-based kanonis, id teks, harga angka positif. Bentuk salah → throw. */
function validasiPilihan(pilihan: Record<number, PilihanKomponen> | undefined, jumlah: number): Map<number, PilihanKomponen> {
  const out = new Map<number, PilihanKomponen>();
  if (pilihan === undefined) return out;
  const r = objek(pilihan, "pilihan");
  for (const [k, v] of Object.entries(r)) {
    if (!/^(0|[1-9]\d*)$/.test(k)) throw new Error(`[rabLink] indeks pilihan tidak sah: "${k}"`);
    const i = Number(k);
    if (i >= jumlah) throw new Error(`[rabLink] indeks pilihan ${i} di luar ${jumlah} komponen`);
    const o = objek(v, `pilihan[${i}]`);
    const item: PilihanKomponen = {};
    if (o.id !== undefined) item.id = wajib(o.id, `pilihan[${i}].id`);
    if (o.harga !== undefined) item.harga = angka(o.harga, `pilihan[${i}].harga`, true);
    out.set(i, item);
  }
  return out;
}

const areaDariSumber = (source: unknown): string | null => {
  if (typeof source !== "string") return null;
  const m = /^TRDB:([^:·\s]+):/.exec(source);
  return m ? m[1] : null;
};

const identitasSama = (r: Resource, kind: Resource["kind"], nama: string, satuan: string): boolean =>
  r.kind === kind &&
  normalizeIdentityText(r.name) === normalizeIdentityText(nama) &&
  normalizeIdentityUnit(r.unit) === normalizeIdentityUnit(satuan);

interface BarisKerja {
  baris: Baris;
  key: string;
  koef: number | null;
  kind: Resource["kind"] | null;
  dasar: Dasar | null;
  harga?: number;
  resource?: Resource;
}

function samaAhsp(x: Ahsp, a: Analisis, comps: readonly [string, number][]): boolean {
  return (
    x.name === teks(a.uraian) &&
    x.unit === teks(a.satuan) &&
    x.comps.length === comps.length &&
    x.comps.every(([id, k], i) => id === comps[i][0] && k === comps[i][1])
  );
}

const tanpaArea = (k: string): string => k.replace(/^TRDB:[^:]+:/, "");

/** AHSP yang sama secara struktur, hanya berbeda wilayah pada ID resource-nya. */
function samaAhspLintasWilayah(x: Ahsp, a: Analisis, comps: readonly [string, number][]): boolean {
  return (
    x.name === teks(a.uraian) &&
    x.unit === teks(a.satuan) &&
    x.comps.length === comps.length &&
    x.comps.every(([id, k], i) => k === comps[i][1] && tanpaArea(id) === tanpaArea(comps[i][0]))
  );
}

function pilihKode(p: Project, a: Analisis, comps: readonly [string, number][]): { kode: string; masalah?: string } {
  const id = teks(a.id);
  const asli = teks(a.kode) || id;
  if (!asli) return { kode: `TRDB:AHSP:tanpa-id`, masalah: "AHSP tanpa kode dan tanpa id" };
  const ada = ahspByCode(p, asli);
  if (!ada) return { kode: asli };
  if (samaAhsp(ada, a, comps)) return { kode: asli };
  if (samaAhspLintasWilayah(ada, a, comps)) {
    return { kode: asli, masalah: `AHSP yang sama sudah dipakai dari wilayah lain sebagai ${asli} — satu AHSP hanya satu wilayah; hapus AHSP lama atau buat proyek baru` };
  }
  const turunan = `TRDB:AHSP:${id || asli}`;
  if (turunan === asli) return { kode: asli, masalah: `Kode AHSP ${asli} bentrok dengan AHSP berbeda` };
  const ada2 = ahspByCode(p, turunan);
  if (!ada2) return { kode: turunan };
  if (samaAhsp(ada2, a, comps)) return { kode: turunan };
  return { kode: turunan, masalah: `Kode AHSP turunan ${turunan} bentrok dengan AHSP berbeda` };
}

function sumberResource(idx: Indeks, d: Dasar | null, a: Analisis, i: number): string {
  const w = idx.wilayah;
  if (d) return `TRDB:${idx.area} · ${d.id} · ${w ? `${w.nama} ${w.periode}`.trim() || idx.area : idx.area}`;
  return `TRDB:${idx.area} · manual · ${teks(a.id)}#${i}`;
}

function buatResource(b: Baris, d: Dasar | null, kind: Resource["kind"], idx: Indeks, a: Analisis, i: number): Resource {
  return {
    id: b.key,
    kind,
    name: d?.uraian ?? teks(b.komponen.uraian),
    unit: d?.satuan ?? teks(b.komponen.satuan),
    price: b.harga as number,
    source: sumberResource(idx, d, a, i),
  };
}

/**
 * Pratinjau murni satu AHSP: tidak memutasi proyek. Hanya wilayah aktif indeks yang
 * dipakai, dan harga manual proyek yang sudah ada tidak pernah diset ulang.
 */
export function pratinjau(
  p: Project,
  idx: Indeks,
  a: Analisis,
  pilihan: Record<number, PilihanKomponen>,
): Pratinjau {
  validasiProject(p);
  validasiAnalisis(a);
  if (!idx || typeof idx !== "object" || typeof idx.area !== "string" || !idx.area) {
    throw new Error("[rabLink] Indeks tidak sah — bangun dengan indeks(db, area)");
  }
  const komponen = a.komponen;
  const pilihanMap = validasiPilihan(pilihan, komponen.length);
  const uraian = teks(a.uraian);
  const satuanAhsp = teks(a.satuan);
  const idAhsp = teks(a.id);

  const masalahGlobal: string[] = [];
  if (p.snapshotProyek) masalahGlobal.push("Proyek terkunci pin harga (snapshotProyek) — buka pin sebelum menerapkan AHSP/harga.");
  if (!komponen.length) masalahGlobal.push("AHSP tidak memiliki komponen.");
  if (!idAhsp) masalahGlobal.push("AHSP tanpa id.");
  if (!uraian) masalahGlobal.push("Uraian AHSP kosong.");
  if (!satuanAhsp) masalahGlobal.push("Satuan AHSP kosong.");

  const resourceEfektif = new Map(projectResources(p).map((r) => [r.id, r]));
  /** HSD identitas-penuh yang sudah menjadi resource proyek wilayah ini (prioritas T1-1). */
  const terpakaiDiProyek = (d: Dasar, kind: Resource["kind"] | null): boolean => {
    if (!kind) return false;
    const r = resourceEfektif.get(`TRDB:${idx.area}:${d.id}`);
    return !!r && identitasSama(r, kind, d.uraian, d.satuan);
  };
  const priceOv = p.priceOv ?? {};
  const advOv = (k: string): number | undefined =>
    Object.prototype.hasOwnProperty.call(priceOv, k) ? priceOv[k] : undefined;
  const hargaPerKey = new Map<string, number>();

  const kerja: BarisKerja[] = [];
  komponen.forEach((k, i) => {
    const pil = pilihanMap.get(i) ?? {};
    const galat: string[] = [];
    const kJenis = teks(k.jenis);
    const kUraian = teks(k.uraian);
    const kSatuan = teks(k.satuan);
    const koef = k.koefisien;
    if (koef === null || koef === undefined) galat.push("Koefisien komponen kosong (null)");
    else if (typeof koef !== "number" || !Number.isFinite(koef) || koef < 0) galat.push(`Koefisien tidak sah: ${String(koef)}`);
    if (!kJenis) galat.push("Jenis komponen kosong");
    if (!kUraian) galat.push("Uraian komponen kosong");
    if (!kSatuan) galat.push("Satuan komponen kosong");
    const kind = kindSumber(kJenis);
    if (kJenis && !kind) galat.push(`Jenis "${kJenis}" tidak dikenal (tenaga/bahan/peralatan atau upah/bahan/alat)`);

    const daftarOpsi = idx.opsi(k);
    let dasar: Dasar | null = null;
    if (pil.id !== undefined) {
      dasar = idx.dasarById(pil.id) ?? null;
      if (!dasar) galat.push(`HSD pilihan tidak ada di pustaka: ${pil.id}`);
    } else {
      const nama = normalizeIdentityText(kUraian);
      const namaSama = daftarOpsi.filter((d) => normalizeIdentityText(d.uraian) === nama);
      if (namaSama.length === 1) dasar = namaSama[0];
      else if (namaSama.length > 1) {
        // T1: identitas penuh sama di lebih dari satu HSD sumber. Otomatis hanya bila
        // (1) tepat satu yang sudah terpakai sebagai resource proyek wilayah aktif, atau
        // (2) tepat satu yang punya observasi sah di wilayah aktif — HSD wilayah lain
        // tidak ikut mengambigukan. Selain itu tetap ambigu dan wajib pilihan id.
        const dipakai = namaSama.filter((d) => terpakaiDiProyek(d, kind));
        const berhargaAktif = namaSama.filter((d) => idx.harga(d.id) !== null);
        if (dipakai.length === 1) dasar = dipakai[0];
        else if (berhargaAktif.length === 1) dasar = berhargaAktif[0];
        else galat.push(`HSD ambigu: ${namaSama.length} entri bernama sama (${namaSama.map((d) => d.id).join(", ")}) — pilih id eksplisit`);
      } else if (pil.harga === undefined) {
        galat.push(`HSD tidak ditemukan untuk "${kUraian}" (${kJenis} · ${kSatuan})`);
      }
    }

    if (dasar && kind) {
      const dk = kindSumber(dasar.jenis);
      if (dk !== kind) {
        galat.push(`HSD ${dasar.id} berjenis "${dasar.jenis}" tidak setara komponen "${kJenis}"`);
        dasar = null;
      } else if (normalizeIdentityUnit(dasar.satuan) !== normalizeIdentityUnit(kSatuan)) {
        galat.push(`Satuan HSD ${dasar.id} "${dasar.satuan}" tidak setara komponen "${kSatuan}"`);
        dasar = null;
      }
    }

    const key = dasar ? `TRDB:${idx.area}:${dasar.id}` : `TRDB:${idx.area}:manual:${idAhsp}:${i}`;
    let min: number | undefined;
    let max: number | undefined;
    let harga: number | undefined;

    let konflik: string | null = null;
    if (dasar) {
      const h = idx.harga(dasar.id);
      if (h) {
        min = h.min;
        max = h.max;
        if (h.min === h.max) harga = h.min;
      }
      konflik = idx.konflikHarga(dasar.id);
    }

    const ov = advOv(key);
    if (pil.harga !== undefined) {
      if (ov !== undefined && ov !== pil.harga) {
        galat.push(`Harga ${key} sudah diatur manual Rp${ov}; tidak diset ulang ke Rp${pil.harga} (ubah priceOv)`);
        // Tampilkan harga proyek yang benar-benar dipertahankan, bukan harga pilihan yang ditolak.
        harga = ov;
      } else harga = pil.harga;
    } else if (ov !== undefined) {
      harga = ov;
    } else if (harga === undefined) {
      if (min !== undefined && max !== undefined && min !== max) {
        galat.push(`Harga rentang ${min}–${max}; isi harga eksplisit (bukan rata-rata)`);
      } else if (dasar && !konflik) {
        galat.push(`Harga wilayah ${idx.area} tidak tersedia untuk ${dasar.id}`);
      }
    }
    // D1: konflik observasi hanya memblokir bila tidak ada harga eksplisit/proyek yang
    // menyelesaikan baris ini; pilihan harga eksplisit pengguna menutupnya secara sadar.
    if (konflik && pil.harga === undefined && ov === undefined) galat.push(konflik);

    const resAda = resourceEfektif.get(key);
    if (resAda && kind) {
      const namaHarap = dasar?.uraian ?? kUraian;
      const satuanHarap = dasar?.satuan ?? kSatuan;
      if (!identitasSama(resAda, kind, namaHarap, satuanHarap)) {
        galat.push(`ID resource bentrok: ${key} sudah ada dengan jenis/nama/satuan berbeda`);
      }
      const asal = areaDariSumber(resAda.source);
      if (asal && asal !== idx.area) {
        galat.push(`Resource ${key} berasal dari wilayah ${asal}, bukan ${idx.area} — jangan campur wilayah`);
      }
    }

    if (harga !== undefined) {
      const lain = hargaPerKey.get(key);
      if (lain !== undefined && lain !== harga) {
        galat.push(`Dua komponen AHSP menunjuk HSD sama (${key}) dengan harga berbeda (Rp${lain} vs Rp${harga})`);
      } else hargaPerKey.set(key, harga);
    }

    const terpakai = koef !== null && kind !== null && harga !== undefined && galat.length === 0;
    const baris: Baris = {
      key,
      komponen: k,
      opsi: daftarOpsi,
      terpakai,
    };
    if (dasar) baris.id = dasar.id;
    if (min !== undefined) baris.min = min;
    if (max !== undefined) baris.max = max;
    // Harga yang berhasil ditentukan tetap ditampilkan walau baris belum dapat diterapkan
    // (mis. komponen lain bermasalah): harga tidak boleh "hilang" hanya karena `terpakai`
    // false. Penerapan tetap dijaga `terpakai`/`siap`, bukan oleh tampilan ini.
    if (harga !== undefined) baris.harga = harga;
    if (galat.length) baris.masalah = galat.join("; ");
    const kerjaSatu: BarisKerja = { baris, key, koef, kind, dasar };
    if (terpakai) {
      kerjaSatu.harga = harga;
      kerjaSatu.resource = buatResource(baris, dasar, kind as Resource["kind"], idx, a, i);
    }
    kerja.push(kerjaSatu);
  });

  const comps = kerja.map((x): [string, number] => [x.key, x.koef ?? 0]);
  const kodeHasil = pilihKode(p, a, comps);
  if (kodeHasil.masalah) masalahGlobal.push(kodeHasil.masalah);

  let siap = masalahGlobal.length === 0 && kerja.length > 0 && kerja.every((x) => x.baris.terpakai);
  let total: number | undefined;
  if (siap) {
    const ahspBaru: Ahsp = {
      code: kodeHasil.kode,
      name: uraian,
      unit: satuanAhsp,
      comps: kerja.map((x) => [x.key, x.koef as number]),
    };
    const customAhsp = [...(p.customAhsp ?? []).filter((x) => x.code !== kodeHasil.kode), ahspBaru];
    const customResources = [...(p.customResources ?? [])];
    for (const x of kerja) {
      if (x.resource && !customResources.some((r) => r.id === x.resource!.id)) customResources.push(x.resource);
    }
    const priceOvBaru = { ...priceOv };
    for (const x of kerja) priceOvBaru[x.key] = x.harga as number;
    const scratch: Project = { ...p, customAhsp, customResources, priceOv: priceOvBaru };
    const calc = ahspCalc(kodeHasil.kode, ohpPct(p), priceOvBaru, scratch);
    const hitungGalat: string[] = [];
    if (!calc) hitungGalat.push("AHSP tidak dapat dihitung mesin resmi compute.ts");
    else {
      if (calc.empty) hitungGalat.push("AHSP tanpa komponen saat dihitung");
      if (calc.missing.length) hitungGalat.push(`Komponen hilang saat dihitung: ${calc.missing.join(", ")}`);
      if (calc.badCoef.length) hitungGalat.push(`Koefisien tidak sah saat dihitung: ${calc.badCoef.join(", ")}`);
      if (calc.badPrice.length) hitungGalat.push(`Harga efektif tidak positif: ${calc.badPrice.join(", ")}`);
      if (!hitungGalat.length && !(calc.total > 0)) hitungGalat.push("Total AHSP tidak positif");
      if (!hitungGalat.length) total = calc.total;
    }
    if (hitungGalat.length) {
      masalahGlobal.push(...hitungGalat);
      siap = false;
    }
  }

  const hasil: Pratinjau = {
    baris: kerja.map((x) => x.baris),
    masalah: masalahGlobal,
    kode: kodeHasil.kode,
    siap,
  };
  if (siap && total !== undefined) hasil.total = total;
  return hasil;
}

// ---------- terapkan ----------

/**
 * Terapkan satu AHSP sebagai satu perubahan harga proyek: hasil BARU berisi
 * customAhsp, customResources dan priceOv; tidak menambah item RAB. AHSP yang sudah
 * identik dipakai ulang tanpa menimpa harga manual. Belum siap → throw.
 */
export function terapkan(
  p: Project,
  idx: Indeks,
  a: Analisis,
  pilihan: Record<number, PilihanKomponen>,
): Project {
  const pr = pratinjau(p, idx, a, pilihan);
  if (!pr.siap) {
    const rinci = pr.baris
      .map((b, i) => (b.masalah ? `komponen ${i + 1}: ${b.masalah}` : ""))
      .filter(Boolean);
    throw new Error(`[rabLink] AHSP "${a.kode || a.id}" belum siap diterapkan: ${[...pr.masalah, ...rinci].join("; ")}`);
  }
  const comps = pr.baris.map((b): [string, number] => [b.key, b.komponen.koefisien as number]);
  const lama = (p.customAhsp ?? []).find((x) => x.code === pr.kode);
  if (lama && !samaAhsp(lama, a, comps)) {
    throw new Error(`[rabLink] ID AHSP bentrok: ${pr.kode} sudah dipakai AHSP berbeda`);
  }

  const customAhsp = [...(p.customAhsp ?? [])];
  if (!lama) {
    customAhsp.push({
      code: pr.kode,
      name: teks(a.uraian),
      unit: teks(a.satuan),
      comps,
    });
  }
  const customResources = [...(p.customResources ?? [])];
  const priceOv = { ...(p.priceOv ?? {}) };
  let berubah = !lama;

  pr.baris.forEach((b, i) => {
    const d = b.id !== undefined ? idx.dasarById(b.id) ?? null : null;
    const kind = kindSumber(d?.jenis ?? b.komponen.jenis);
    if (!kind) throw new Error(`[rabLink] jenis komponen ${i + 1} tidak dikenal`);
    if (!customResources.some((r) => r.id === b.key)) {
      customResources.push(buatResource(b, d, kind, idx, a, i));
      berubah = true;
    }
    if (priceOv[b.key] === undefined) {
      priceOv[b.key] = b.harga as number;
      berubah = true;
    }
  });

  if (!berubah) return p;
  return { ...p, customAhsp, customResources, priceOv };
}
