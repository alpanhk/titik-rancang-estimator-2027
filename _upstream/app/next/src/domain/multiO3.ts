// O3 · HSD/AHSP bersama lintas sheet (Multi-RAB).
//
// Kontrak ringkas (detail di O/agen/3/api.md):
// - Lingkup harga: proyek (akar) / lokasi / gedung / sheet. Sheet yang lebih dalam
//   mewarisi entri lingkup terdekat; node yang mencantumkan resourceId pada
//   `overrides` memutus warisan dari leluhur di atasnya.
// - Registri harga bersama DITURUNKAN dari jurnal `priceTraces` bertanda
//   MULTI-HSD/1 di seluruh sheet (bukan bidang baru), sehingga bertahan simpan/buka
//   tanpa mengubah skema A1. Harga DITERAPKAN ke `priceOv` tiap sheet terpilih +
//   jejak jurnal, jadi compute()/AHSP/RAB otomatis dihitung ulang.
// - Harga manual sheet (priceOv tanpa jejak MULTI-HSD yang cocok) adalah
//   pengecualian: tidak diganti kecuali pemanggil memberi izin eksplisit
//   (centang konfirmasi terpisah di UI).
// - Pin snapshot proyek dan node terkunci tidak pernah dilewati.
// - Tidak pernah menulis ke master global (RESOURCES/AHSP_LIST); hanya bidang proyek.
// - Semua fungsi murni dan immutable: kegagalan dikembalikan SEBELUM ada mutasi.
import { ahspByCode, compute } from "./compute";
import { currentPriceOrigin, projectRevision } from "./catalogProject";
import { normalizeIdentityText, normalizeIdentityUnit } from "./catalogMatch";
import { listSheets, lockedO, validateMulti } from "./multiO";
import type { MultiNode } from "./multiO";
import type { PriceTrace, Project, Resource } from "./types";

// ---------- identitas HSD ----------

/** Jenis lingkup penerapan harga bersama. */
export type JenisLingkup = "proyek" | "lokasi" | "gedung" | "sheet";

/** Lingkup penerapan; nodeId kosong hanya sah untuk lingkup proyek (akar implisit). */
export interface LingkupHsd {
  jenis: JenisLingkup;
  nodeId?: string;
}

/**
 * Identitas satu HSD/AHSP universal. Seluruh medan terpisah tegas:
 * kode universal + nama + jenis + satuan + ID asli, wilayah TRDB, periode, dan
 * rentang harga. Rentang harga hanyalah informasi pustaka — tidak pernah dipakai
 * sebagai harga terapan.
 */
export interface IdentitasHsd {
  /** Kode wilayah empat digit (mis. 3374); diwarisi dari node bila tidak disebut. */
  wilayah: string;
  /** Kode universal sumber daya (mis. L.01), bukan ID master. */
  kode: string;
  nama: string;
  jenis: Resource["kind"];
  satuan: string;
  /** ID asli pada sumber, mis. "tenaga:3939" (Database) atau ID HSD penuh. */
  sumberId: string;
  /** ID sumber daya proyek hasil pemetaan, mis. "TRDB:3374:tenaga:3939". */
  resourceId: string;
  /** Periode dokumen harga (mis. "2026"). Kosong = belum terbukti (jangan diisi tebakan). */
  periode: string;
  /** Rentang harga pustaka untuk wilayah+ID ini; hanya tampilan/peringatan. */
  min?: number;
  max?: number;
}

/** Satu entri harga bersama pada satu lingkup (hasil turunan jurnal). */
export interface HsdBersama {
  resourceId: string;
  identitas: IdentitasHsd;
  harga: number;
  lingkup: LingkupHsd;
  /** Waktu jejak (ISO); fungsi murni tidak mengisi sendiri. */
  pada: string;
}

export type AsalHarga = "manual" | "pin" | "hsd-bersama" | "katalog" | "kosong";

/** Permintaan penerapan satu harga HSD bersama. */
export interface PermintaanHsd {
  identitas: IdentitasHsd;
  harga: number;
  lingkup: LingkupHsd;
  /** Izin eksplisit mengganti harga manual (centang konfirmasi terpisah di UI). */
  izinkanManual?: boolean;
  /** Subset sheet opsional di dalam lingkup; id di luar lingkup ditolak. */
  sheetIds?: string[];
  /** Waktu jejak (ISO); UI mengisi, domain tidak mengarang. */
  at?: string;
}

// ---------- utilitas kecil ----------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const teks = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const angkaPositif = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const POLA_WILAYAH = /^\d{4}$/;

/** Wilayah TRDB dari ID sumber daya `TRDB:<wilayah>:<jenis>:<nomor>`; null bila bentuk lain. */
export function wilayahDariResourceId(id: string): string | null {
  const m = /^TRDB:([^:]+):([^:]+):([^:]+)$/.exec(teks(id));
  return m ? m[1] : null;
}

function jenisAsliDariResourceId(id: string): string | null {
  const m = /^TRDB:([^:]+):([^:]+):([^:]+)$/.exec(teks(id));
  return m ? m[2] : null;
}

function identitasSama(a: IdentitasHsd, b: IdentitasHsd): boolean {
  return teks(a.wilayah) === teks(b.wilayah)
    && teks(a.kode).toLowerCase() === teks(b.kode).toLowerCase()
    && normalizeIdentityText(a.nama) === normalizeIdentityText(b.nama)
    && a.jenis === b.jenis
    && normalizeIdentityUnit(a.satuan) === normalizeIdentityUnit(b.satuan)
    && teks(a.sumberId) === teks(b.sumberId);
}

function normIdentitas(x: IdentitasHsd): IdentitasHsd {
  const out: IdentitasHsd = {
    wilayah: teks(x.wilayah),
    kode: teks(x.kode),
    nama: teks(x.nama),
    jenis: x.jenis,
    satuan: teks(x.satuan),
    sumberId: teks(x.sumberId),
    resourceId: teks(x.resourceId),
    periode: teks(x.periode),
  };
  if (typeof x.min === "number" && Number.isFinite(x.min)) out.min = x.min;
  if (typeof x.max === "number" && Number.isFinite(x.max)) out.max = x.max;
  return out;
}

/** Validasi identitas: galat = tidak boleh diterapkan; peringatan = tetap boleh, ditampilkan. */
export function validasiIdentitasHsd(x: Partial<IdentitasHsd>): { galat: string[]; peringatan: string[] } {
  const galat: string[] = [];
  const peringatan: string[] = [];
  const wilayah = teks(x.wilayah);
  const kode = teks(x.kode);
  const nama = teks(x.nama);
  const satuan = teks(x.satuan);
  const sumberId = teks(x.sumberId);
  const resourceId = teks(x.resourceId);
  const periode = teks(x.periode);
  if (!POLA_WILAYAH.test(wilayah)) galat.push(`Wilayah wajib kode empat digit (mis. 3374), bukan "${wilayah || "-"}"`);
  if (!kode) galat.push("Kode universal wajib diisi");
  if (!nama) galat.push("Nama HSD wajib diisi");
  if (x.jenis !== "upah" && x.jenis !== "bahan" && x.jenis !== "alat") galat.push("Jenis wajib upah/bahan/alat");
  if (!satuan) galat.push("Satuan wajib diisi");
  if (!sumberId) galat.push("ID asli sumber wajib diisi (mis. tenaga:3939)");
  if (!resourceId) galat.push("ID sumber daya proyek wajib diisi");
  if (!periode) peringatan.push("Periode belum terbukti — dibiarkan kosong, tidak diisi tebakan tahun");
  else if (/\d[\d.]*\s*[-–—]\s*\d[\d.]*/.test(periode))
    galat.push(`Periode "${periode}" tampak rentang harga — periode dan rentang harga tidak boleh tertukar`);
  const wilayahId = wilayahDariResourceId(resourceId);
  if (wilayahId !== null && wilayah && wilayahId !== wilayah)
    galat.push(`Wilayah identitas ${wilayah} berbeda dengan wilayah pada ID sumber daya ${resourceId} (${wilayahId}) — jangan menukar wilayah`);
  const jenisAsli = jenisAsliDariResourceId(resourceId);
  if (jenisAsli !== null && x.jenis !== undefined) {
    const peta: Record<string, Resource["kind"]> = { tenaga: "upah", bahan: "bahan", peralatan: "alat" };
    const k = peta[jenisAsli];
    if (k && k !== x.jenis) galat.push(`Jenis ${x.jenis} berbeda dengan jenis pada ID sumber daya ${resourceId} (${jenisAsli} = ${k})`);
  }
  const adaMin = x.min !== undefined && x.min !== null;
  const adaMax = x.max !== undefined && x.max !== null;
  if (adaMin !== adaMax) galat.push("Rentang harga harus min dan max bersama (bukan salah satu)");
  else if (adaMin && adaMax) {
    const min = x.min as number;
    const max = x.max as number;
    if (!(typeof min === "number" && Number.isFinite(min) && min >= 0)) galat.push("Harga min rentang tidak sah (angka ≥ 0)");
    else if (!(typeof max === "number" && Number.isFinite(max) && max >= 0)) galat.push("Harga max rentang tidak sah (angka ≥ 0)");
    else if (max < min) galat.push(`Rentang harga tidak sah: maks ${max} < min ${min}`);
  }
  return { galat, peringatan };
}

function validasiHarga(harga: unknown): string | null {
  if (!angkaPositif(harga)) return "Harga wajib angka positif yang sah (bukan nol/negatif/NaN/teks)";
  return null;
}

// ---------- pohon Multi ----------

interface Pohon {
  mr: Project["multiRab"] | null;
  byId: Map<string, MultiNode>;
  anak: Map<string, MultiNode[]>;
}

function pohonDari(p: Project): Pohon {
  const mr = p.multiRab && isObj(p.multiRab) ? p.multiRab : null;
  const byId = new Map<string, MultiNode>();
  const anak = new Map<string, MultiNode[]>();
  if (mr) {
    for (const n of mr.nodes ?? []) {
      if (!n || typeof n.id !== "string" || !n.id || byId.has(n.id)) continue;
      byId.set(n.id, n);
    }
    for (const n of byId.values()) {
      const kunci = n.parentId ?? "";
      const daftar = anak.get(kunci);
      if (daftar) daftar.push(n);
      else anak.set(kunci, [n]);
    }
  }
  return { mr, byId, anak };
}

/** Jalur akar→node (inklusif). Siklus/induk hilang dipotong agar tidak menggantung. */
function jalurNode(t: Pohon, id: string): MultiNode[] {
  const out: MultiNode[] = [];
  const dilihat = new Set<string>();
  let cur = t.byId.get(id);
  while (cur && !dilihat.has(cur.id)) {
    dilihat.add(cur.id);
    out.unshift(cur);
    cur = cur.parentId ? t.byId.get(cur.parentId) : undefined;
  }
  return out;
}

function keturunanNode(t: Pohon, id: string | null): MultiNode[] {
  const out: MultiNode[] = [];
  const tumpuk = [...(t.anak.get(id ?? "") ?? [])].reverse();
  const dilihat = new Set<string>();
  while (tumpuk.length) {
    const n = tumpuk.pop()!;
    if (dilihat.has(n.id)) continue;
    dilihat.add(n.id);
    out.push(n);
    const kids = t.anak.get(n.id) ?? [];
    for (let i = kids.length - 1; i >= 0; i--) tumpuk.push(kids[i]);
  }
  return out;
}

function gedungTerdekat(t: Pohon, nodeId: string): MultiNode | null {
  for (const n of [...jalurNode(t, nodeId)].reverse()) if (n.kind === "gedung") return n;
  return null;
}

function lokasiTerdekat(t: Pohon, nodeId: string): MultiNode | null {
  for (const n of [...jalurNode(t, nodeId)].reverse()) if (n.kind === "lokasi") return n;
  return null;
}

/** Node terdekat (dari sheet ke akar) yang mengecualikan resourceId dari warisan. */
function batasOverride(t: Pohon, sheetNodeId: string, resourceId: string): MultiNode | null {
  for (const n of [...jalurNode(t, sheetNodeId)].reverse()) {
    if ((n.overrides ?? []).includes(resourceId)) return n;
  }
  return null;
}

/** Satu sheet dalam lingkungan Multi (atau proyek tunggal implisit). */
export interface SheetMulti {
  nodeId: string;
  nama: string;
  jalur: string;
  node: MultiNode | null;
  project: Project | null;
  aktif: boolean;
}

/** Daftar sheet urut pohon. Proyek tanpa multiRab = satu sheet implisit (nodeId = p.id). */
export function daftarSheetMulti(p: Project): SheetMulti[] {
  const m = p.multiRab;
  if (!m) {
    return [{ nodeId: p.id, nama: p.info?.name ?? "Proyek", jalur: p.info?.name ?? "Proyek", node: null, project: p, aktif: true }];
  }
  const t = pohonDari(p);
  return listSheets(p).map(({ node, project }) => ({
    nodeId: node.id,
    nama: node.name || node.id,
    jalur: jalurNode(t, node.id).map((x) => x.name || x.id).join(" > "),
    node,
    project,
    aktif: node.id === m.activeId,
  }));
}

/** Sheet di bawah satu lingkup, urut pohon. Proyek tunggal hanya mendukung lingkup proyek. */
export function sheetDalamLingkup(p: Project, lingkup: LingkupHsd): SheetMulti[] {
  if (!p.multiRab) return lingkup.jenis === "proyek" && !lingkup.nodeId ? daftarSheetMulti(p) : [];
  if (lingkup.jenis === "proyek") {
    return lingkup.nodeId ? [] : daftarSheetMulti(p);
  }
  const id = lingkup.nodeId ?? "";
  if (!id) return [];
  const t = pohonDari(p);
  const n = t.byId.get(id);
  if (!n || !jenisNodeCocok(lingkup.jenis, n.kind)) return [];
  return daftarSheetMulti(p).filter((s) => {
    const jalur = jalurNode(t, s.nodeId);
    return jalur.some((x) => x.id === id);
  });
}

function jenisNodeCocok(lingkup: JenisLingkup, kind: MultiNode["kind"]): boolean {
  // Lingkup "sheet" adalah node RAB: satu lembar RAB.
  return lingkup === "sheet" ? kind === "rab" : lingkup === kind;
}

function labelLingkup(p: Project, lingkup: LingkupHsd): string {
  if (lingkup.jenis === "proyek") return "Proyek";
  const t = pohonDari(p);
  const n = lingkup.nodeId ? t.byId.get(lingkup.nodeId) : undefined;
  const jen = lingkup.jenis === "lokasi" ? "Lokasi" : lingkup.jenis === "gedung" ? "Gedung" : "Sheet";
  return `${jen} ${n?.name ?? lingkup.nodeId ?? "-"}`;
}

/**
 * Validasi lingkungan Multi: memakai validateMulti milik A1 (kontrak O1) lalu
 * menambah pemeriksaan jurnal MULTI-HSD (wilayah 4 digit, harga positif,
 * lingkup terbaca, tidak ada resourceId tanpa identitas dasar).
 */
export function validasiLingkunganMulti(p: Project): string[] {
  const galat = validateMulti(p);
  const m = p.multiRab;
  if (!m) return galat;
  for (const s of daftarSheetMulti(p)) {
    for (const t of s.project?.priceTraces ?? []) {
      if (!t || t.source !== "MULTI-HSD/1") continue;
      const at = `Jejak HSD bersama ${t.resourceId || "-"} di sheet ${s.nodeId}`;
      if (!teks(t.resourceId)) galat.push(`${at}: resourceId kosong`);
      if (!t.region || !POLA_WILAYAH.test(t.region)) galat.push(`${at}: wilayah "${t.region ?? ""}" bukan kode empat digit`);
      if (!angkaPositif(t.effectiveAfter)) galat.push(`${at}: harga sesudah tidak positif`);
      if (!t.sourceLocator || !lingkupDariJejak(t)) galat.push(`${at}: lingkup jurnal tidak terbaca`);
    }
  }
  return galat;
}

function kunciEntri(e: HsdBersama): string {
  return `${e.lingkup.jenis}:${e.lingkup.nodeId ?? ""}:${e.resourceId}`;
}

// ---------- jejak asal harga ----------

/** Satu sumber daya dipakai di satu sheet: AHSP dan item yang memakainya. */
export interface PemakaianSumberDaya {
  itemIds: string[];
  ahsp: string[];
}

/** Item/AHSP dalam satu sheet yang memakai resourceId (koefisien > 0). */
export function pemakaiSumberDaya(sheet: Project, resourceId: string): PemakaianSumberDaya {
  const hasil = petaPemakaian(sheet).get(resourceId);
  return hasil ? { itemIds: [...hasil.itemIds], ahsp: [...hasil.ahsp] } : { itemIds: [], ahsp: [] };
}

/** Satu lintasan item → resource, agar pemakaian banyak sumber daya tidak O(n²). */
function petaPemakaian(sheet: Project): Map<string, PemakaianSumberDaya> {
  const map = new Map<string, PemakaianSumberDaya>();
  for (const it of sheet.items ?? []) {
    if (it.type !== "item" || !it.ahsp) continue;
    const a = ahspByCode(sheet, it.ahsp);
    if (!a) continue;
    for (const [id, k] of a.comps) {
      if (!id || !(k > 0)) continue;
      const cur = map.get(id) ?? { itemIds: [], ahsp: [] };
      if (!cur.itemIds.includes(it.id)) cur.itemIds.push(it.id);
      if (!cur.ahsp.includes(it.ahsp)) cur.ahsp.push(it.ahsp);
      map.set(id, cur);
    }
  }
  return map;
}

function jejakTerakhir(sheet: Project, resourceId: string): PriceTrace | undefined {
  const daftar = (sheet.priceTraces ?? []).filter((t) => t && t.resourceId === resourceId);
  return daftar[daftar.length - 1];
}

/** Jejak terakhir milik HSD bersama dan masih cocok dengan priceOv saat ini? */
function milikHsdBersama(sheet: Project, resourceId: string): PriceTrace | undefined {
  const t = jejakTerakhir(sheet, resourceId);
  if (!t || t.source !== "MULTI-HSD/1") return undefined;
  const nilai = sheet.priceOv?.[resourceId];
  return nilai !== undefined && t.effectiveAfter === nilai ? t : undefined;
}

function asalSheet(sheet: Project, resourceId: string): AsalHarga {
  if (sheet.priceOv && Object.prototype.hasOwnProperty.call(sheet.priceOv, resourceId))
    return milikHsdBersama(sheet, resourceId) ? "hsd-bersama" : "manual";
  if (sheet.snapshotProyek?.hargaEfektif.some((e) => e.resourceId === resourceId)) return "pin";
  const cur = currentPriceOrigin(sheet, resourceId);
  return cur.origin === "none" ? "kosong" : "katalog";
}

function lingkupDariJejak(t: PriceTrace | undefined): LingkupHsd | undefined {
  const s = t?.sourceLocator ?? "";
  const m = /^multi:(proyek|lokasi|gedung|sheet):(.*)$/.exec(s);
  if (!m) return undefined;
  const jenis = m[1] as JenisLingkup;
  const nodeId = m[2] === "-" ? undefined : m[2];
  return { jenis, ...(nodeId ? { nodeId } : {}) };
}

// ---------- registri dari jurnal ----------

const PEMISAH_JURNAL = " | ";

/** Identitas yang disandikan pada reason jurnal MULTI-HSD/1 (tanpa kolom tambahan). */
function kueriJejak(x: IdentitasHsd): string {
  return JSON.stringify({
    kode: x.kode, nama: x.nama, jenis: x.jenis, satuan: x.satuan,
    wilayah: x.wilayah, periode: x.periode, sumber: x.sumberId,
    ...(x.min !== undefined ? { min: x.min } : {}),
    ...(x.max !== undefined ? { max: x.max } : {}),
  });
}

function identitasDariJejak(t: PriceTrace): IdentitasHsd {
  const dasar: IdentitasHsd = {
    wilayah: teks(t.region),
    kode: "",
    nama: "",
    jenis: "bahan",
    satuan: teks(t.unit),
    sumberId: teks(t.sourceId),
    resourceId: teks(t.resourceId),
    periode: teks(t.period),
  };
  const i = typeof t.reason === "string" ? t.reason.lastIndexOf(PEMISAH_JURNAL) : -1;
  if (i < 0) return dasar;
  let q: unknown;
  try { q = JSON.parse(t.reason.slice(i + PEMISAH_JURNAL.length)); } catch { return dasar; }
  if (!isObj(q)) return dasar;
  const k = (v: unknown) => (typeof v === "string" ? v : "");
  const jenis = q.jenis === "upah" || q.jenis === "bahan" || q.jenis === "alat" ? q.jenis : dasar.jenis;
  const out: IdentitasHsd = {
    ...dasar,
    kode: k(q.kode) || dasar.kode,
    nama: k(q.nama) || dasar.nama,
    jenis,
    satuan: k(q.satuan) || dasar.satuan,
    wilayah: k(q.wilayah) || dasar.wilayah,
    periode: k(q.periode) || dasar.periode,
    sumberId: k(q.sumber) || dasar.sumberId,
  };
  if (typeof q.min === "number" && Number.isFinite(q.min)) out.min = q.min;
  if (typeof q.max === "number" && Number.isFinite(q.max)) out.max = q.max;
  return out;
}

interface IndeksBersama {
  pohon: Pohon;
  registri: HsdBersama[];
}

/**
 * Registri HSD bersama diturunkan dari seluruh jurnal MULTI-HSD/1 (semua sheet).
 * Per kunci (lingkup+resource) entri dengan waktu jejak terbaru menang; waktu kosong
 * dianggap paling lama sehingga urutan pemindaian berperan sebagai penentu akhir.
 */
export function registriHsdBersama(p: Project): HsdBersama[] {
  return indeksBersama(p).registri;
}

function indeksBersama(p: Project): IndeksBersama {
  const t = pohonDari(p);
  const map = new Map<string, HsdBersama>();
  for (const s of daftarSheetMulti(p)) {
    for (const tr of s.project?.priceTraces ?? []) {
      if (!tr || tr.source !== "MULTI-HSD/1") continue;
      const lingkup = lingkupDariJejak(tr);
      if (!lingkup || !tr.resourceId || !angkaPositif(tr.effectiveAfter)) continue;
      const entri: HsdBersama = {
        resourceId: tr.resourceId,
        identitas: identitasDariJejak(tr),
        harga: tr.effectiveAfter,
        lingkup,
        pada: teks(tr.decidedAt),
      };
      const key = kunciEntri(entri);
      const lama = map.get(key);
      if (!lama || entri.pada >= lama.pada) map.set(key, entri);
    }
  }
  return { pohon: t, registri: [...map.values()] };
}

/**
 * Entri bersama efektif untuk satu sheet: lingkup terdekat menang (sheet → gedung →
 * lokasi → proyek). Node dengan `overrides` berisi resourceId memutus warisan dari
 * leluhur di atasnya (entri pada node itu dan turunannya tetap berlaku).
 */
export function entriBersamaEfektif(p: Project, sheetNodeId: string, resourceId: string): HsdBersama | null {
  return entriDariIndeks(indeksBersama(p), sheetNodeId, resourceId);
}

function entriDariIndeks(indeks: IndeksBersama, sheetNodeId: string, resourceId: string): HsdBersama | null {
  const { pohon: t, registri: daftar } = indeks;
  if (!daftar.length) return null;
  const jalur = sheetNodeId && t.byId.has(sheetNodeId) ? jalurNode(t, sheetNodeId) : [];
  const terdekat = [...jalur].reverse(); // sheet, induk, …, akar
  let batas = terdekat.length;
  for (let i = 0; i < terdekat.length; i++) {
    if ((terdekat[i].overrides ?? []).includes(resourceId)) { batas = i + 1; break; }
  }
  for (let i = 0; i < Math.min(batas, terdekat.length); i++) {
    const n = terdekat[i];
    const e = daftar.find((x) => x.resourceId === resourceId && x.lingkup.jenis === n.kind && x.lingkup.nodeId === n.id);
    if (e) return e;
  }
  if (batas >= terdekat.length) {
    return daftar.find((x) => x.resourceId === resourceId && x.lingkup.jenis === "proyek") ?? null;
  }
  return null;
}

export interface PenjelasanHarga {
  resourceId: string;
  asal: AsalHarga;
  harga: number | null;
  lingkup?: LingkupHsd;
  /** Lapisan yang menutupi harga bersama, bila ada. */
  tertutupOleh?: "manual" | "pin" | "override" | "tidak-ada";
  pesan: string;
}

/** Penjelasan asal harga satu sumber daya pada satu sheet (tanpa menulis apa pun). */
export function jelaskanHarga(p: Project, sheetNodeId: string, resourceId: string): PenjelasanHarga {
  const indeks = indeksBersama(p);
  const sheet = daftarSheetMulti(p).find((s) => s.nodeId === sheetNodeId)?.project ?? null;
  if (!sheet) return { resourceId, asal: "kosong", harga: null, tertutupOleh: "tidak-ada", pesan: `Sheet ${sheetNodeId || "-"} tidak ditemukan` };
  const entri = entriDariIndeks(indeks, sheetNodeId, resourceId);
  const asal = asalSheet(sheet, resourceId);
  const cur = currentPriceOrigin(sheet, resourceId);
  const harga = cur.origin === "none" || typeof cur.effective !== "number" || !Number.isFinite(cur.effective) ? null : cur.effective;
  if (asal === "manual") {
    return {
      resourceId, asal, harga, tertutupOleh: "manual",
      ...(entri ? { lingkup: entri.lingkup } : {}),
      pesan: entri
        ? `Harga manual sheet (Rp ${harga ?? "-"}) menutupi HSD bersama Rp ${entri.harga} dari ${labelLingkup(p, entri.lingkup)}`
        : `Harga manual sheet (Rp ${harga ?? "-"}) tanpa HSD bersama`,
    };
  }
  if (asal === "pin") {
    return {
      resourceId, asal, harga, tertutupOleh: "pin",
      ...(entri ? { lingkup: entri.lingkup } : {}),
      pesan: entri
        ? `Pin snapshot (Rp ${harga ?? "-"}) menutupi HSD bersama Rp ${entri.harga} dari ${labelLingkup(p, entri.lingkup)} — buka pin dulu`
        : `Harga terkunci pin snapshot (Rp ${harga ?? "-"})`,
    };
  }
  if (asal === "hsd-bersama") {
    const l = lingkupDariJejak(milikHsdBersama(sheet, resourceId)) ?? entri?.lingkup;
    return { resourceId, asal, harga, ...(l ? { lingkup: l } : {}), pesan: `Harga HSD bersama${l ? ` dari ${labelLingkup(p, l)}` : ""} (Rp ${harga ?? "-"})` };
  }
  if (entri) {
    return {
      resourceId, asal: "hsd-bersama", harga: entri.harga, lingkup: entri.lingkup,
      pesan: `Mewarisi HSD bersama Rp ${entri.harga} dari ${labelLingkup(p, entri.lingkup)}${asal === "katalog" && harga !== null && harga !== entri.harga ? ` (harga katalog sheet Rp ${harga} akan ditimpa saat diterapkan)` : ""}`,
    };
  }
  return {
    resourceId, asal, harga,
    pesan: asal === "katalog" ? `Harga katalog (Rp ${harga ?? "-"})` : "Belum ada harga",
  };
}

// ---------- HSD terpakai ----------

export interface HargaDiSheet {
  nodeId: string;
  namaSheet: string;
  harga: number | null;
  asal: AsalHarga;
  manual: boolean;
  pin: boolean;
}

export interface PakaiHsdMulti {
  resourceId: string;
  identitas: IdentitasHsd;
  sheetIds: string[];
  ahsp: string[];
  itemIds: string[];
  hargaPerSheet: HargaDiSheet[];
  /** Diisi bila identitas resource yang sama berbeda antar sheet. */
  konflik?: string;
}

export interface KonteksHsd {
  /** Rentang harga pustaka untuk satu ID sumber daya; null bila tidak ada/ambigu. */
  rentang?: (resourceId: string) => { min: number; max: number } | null;
  /** Periode pustaka untuk satu wilayah; "" bila belum terbukti. */
  periode?: (wilayah: string) => string;
}

/**
 * HSD yang sudah terpakai di seluruh sheet, diturunkan dari customResources/priceOv
 * (bukan dari pilihan sesi) sehingga bertahan setelah muat ulang, ditambah harga
 * bersama yang tercatat di jurnal. Dipakai MultiHarga dan dapat dipakai laporan (A12).
 */
export function hsdTerpakaiMulti(p: Project, konteks: KonteksHsd = {}): PakaiHsdMulti[] {
  const indeks = indeksBersama(p);
  const map = new Map<string, PakaiHsdMulti>();
  for (const s of daftarSheetMulti(p)) {
    const sheet = s.project;
    if (!sheet) continue;
    const ids = new Set<string>();
    for (const r of sheet.customResources ?? []) if (typeof r?.id === "string" && r.id) ids.add(r.id);
    for (const k of Object.keys(sheet.priceOv ?? {})) ids.add(k);
    const pakaiMap = petaPemakaian(sheet);
    for (const resourceId of ids) {
      const res = (sheet.customResources ?? []).find((r) => r.id === resourceId);
      const wilayah = wilayahDariResourceId(resourceId) ?? "";
      const entri = entriDariIndeks(indeks, s.nodeId, resourceId);
      const trace = jejakTerakhir(sheet, resourceId);
      const identJejak = trace ? identitasDariJejak(trace) : null;
      const asal = asalSheet(sheet, resourceId);
      const cur = currentPriceOrigin(sheet, resourceId);
      const harga = cur.origin === "none" || typeof cur.effective !== "number" || !Number.isFinite(cur.effective) ? null : cur.effective;
      const pakai = pakaiMap.get(resourceId) ?? { itemIds: [], ahsp: [] };
      let item = map.get(resourceId);
      if (!item) {
        const identitas: IdentitasHsd = {
          wilayah,
          kode: teks(entri?.identitas.kode) || teks(identJejak?.kode),
          nama: teks(res?.name) || teks(entri?.identitas.nama) || teks(identJejak?.nama),
          jenis: res?.kind ?? entri?.identitas.jenis ?? identJejak?.jenis ?? "bahan",
          satuan: teks(res?.unit) || teks(entri?.identitas.satuan) || teks(identJejak?.satuan),
          sumberId: teks(trace?.sourceId) || (resourceId.startsWith("TRDB:") ? resourceId.split(":").slice(2).join(":") : resourceId),
          resourceId,
          periode: teks(entri?.identitas.periode) || teks(trace?.period) || teks(konteks.periode?.(wilayah)),
        };
        const rentang = konteks.rentang?.(resourceId) ?? (entri?.identitas.min !== undefined && entri?.identitas.max !== undefined ? { min: entri.identitas.min, max: entri.identitas.max } : null);
        if (rentang) { identitas.min = rentang.min; identitas.max = rentang.max; }
        item = { resourceId, identitas, sheetIds: [], ahsp: [], itemIds: [], hargaPerSheet: [] };
        map.set(resourceId, item);
      } else {
        // Identitas yang sama harus konsisten antar sheet; selisih dilaporkan, bukan dipilih diam-diam.
        const beda: string[] = [];
        if (res && item.identitas.nama && normalizeIdentityText(res.name) !== normalizeIdentityText(item.identitas.nama)) beda.push(`nama "${res.name}" ≠ "${item.identitas.nama}"`);
        if (res && item.identitas.satuan && normalizeIdentityUnit(res.unit) !== normalizeIdentityUnit(item.identitas.satuan)) beda.push(`satuan "${res.unit}" ≠ "${item.identitas.satuan}"`);
        if (res && res.kind !== item.identitas.jenis) beda.push(`jenis "${res.kind}" ≠ "${item.identitas.jenis}"`);
        if (wilayah && item.identitas.wilayah && wilayah !== item.identitas.wilayah) beda.push(`wilayah "${wilayah}" ≠ "${item.identitas.wilayah}"`);
        if (beda.length && !item.konflik) item.konflik = `Identitas ${resourceId} berbeda antar sheet: ${beda.join("; ")}`;
      }
      if (!item.sheetIds.includes(s.nodeId)) item.sheetIds.push(s.nodeId);
      for (const a of pakai.ahsp) if (!item.ahsp.includes(a)) item.ahsp.push(a);
      for (const i of pakai.itemIds) { const k = `${s.nodeId}/${i}`; if (!item.itemIds.includes(k)) item.itemIds.push(k); }
      item.hargaPerSheet.push({ nodeId: s.nodeId, namaSheet: s.nama, harga, asal, manual: asal === "manual", pin: asal === "pin" });
    }
  }
  // Harga bersama yang belum termaterialisasi di sheet mana pun tetap tampil.
  for (const e of indeks.registri) {
    const item = map.get(e.resourceId);
    if (!item) continue;
    if (!item.identitas.kode && e.identitas.kode) item.identitas.kode = e.identitas.kode;
    if (!item.identitas.periode && e.identitas.periode) item.identitas.periode = e.identitas.periode;
  }
  return [...map.values()].sort((a, b) => (a.identitas.nama || a.resourceId).localeCompare(b.identitas.nama || b.resourceId, "id"));
}

// ---------- pratinjau penerapan ----------

export type StatusSheet = "berubah" | "siap" | "sama" | "manual-tertahan" | "pin" | "terkunci" | "dikecualikan" | "galat";

export interface DampakSheet {
  nodeId: string;
  nama: string;
  jalur: string;
  gedungId: string | null;
  gedungNama: string;
  lokasiId: string | null;
  lokasiNama: string;
  status: StatusSheet;
  alasan: string;
  hargaSebelum: number | null;
  hargaSesudah: number;
  asalSebelum: AsalHarga;
  totalSebelum: number;
  totalSesudah: number;
  delta: number;
  itemIds: string[];
  ahsp: string[];
}

export interface RingkasLingkup {
  id: string;
  nama: string;
  jenis: "proyek" | "lokasi" | "gedung";
  sebelum: number;
  sesudah: number;
  delta: number;
  sheet: number;
  berubah: number;
  siap: number;
}

export interface PratinjauHsdBersama {
  permintaan: PermintaanHsd;
  identitas: IdentitasHsd;
  harga: number;
  kunci: string;
  daftar: DampakSheet[];
  perLokasi: RingkasLingkup[];
  perGedung: RingkasLingkup[];
  proyek: RingkasLingkup;
  galat: string[];
  peringatan: string[];
  manualTertahan: string[];
  pinTertahan: string[];
  terkunci: string[];
  perluKonfirmasiManual: boolean;
  bisaTerapkan: boolean;
  dibuatPada: string;
}

export interface HasilTerap {
  ok: boolean;
  alasan?: string;
  project: Project;
  diterapkan: string[];
  manualDiganti: number;
}

export interface HasilWaris {
  ok: boolean;
  alasan?: string;
  project: Project;
  diterapkan: string[];
  dilewati: { resourceId: string; alasan: string }[];
}

// Sidik jari deterministik (bukan kriptografi): mendeteksi pratinjau basi.
function kanonis(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(kanonis).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${kanonis(o[k])}`).join(",")}}`;
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, "0")}-${s.length}`;
}

function kunciPratinjau(x: {
  identitas: IdentitasHsd;
  harga: number;
  lingkup: LingkupHsd;
  sheetIds?: string[];
  daftar: DampakSheet[];
}): string {
  return fnv1a(kanonis({
    identitas: x.identitas,
    harga: x.harga,
    lingkup: x.lingkup,
    sheetIds: x.sheetIds ?? null,
    sheet: x.daftar.map((d) => ({ id: d.nodeId, sebelum: d.hargaSebelum, asal: d.asalSebelum })).sort((a, b) => a.id.localeCompare(b.id)),
  }));
}

function tahunDari(s: string): string[] {
  return s.match(/(?:19|20)\d{2}/g) ?? [];
}

function periodeBertentangan(periodeHsd: string, buku: string): string | null {
  const a = tahunDari(periodeHsd);
  const b = tahunDari(buku);
  if (!a.length || !b.length) return null;
  return a.some((y) => !b.includes(y)) ? `Periode HSD "${periodeHsd}" berbeda dengan periode buku harga "${buku}"` : null;
}

function ringkas(
  id: string,
  nama: string,
  jenis: RingkasLingkup["jenis"],
  daftar: DampakSheet[],
): RingkasLingkup {
  const isi = daftar.filter((d) => (jenis === "proyek" ? true : jenis === "lokasi" ? (d.lokasiId ?? "") === id : (d.gedungId ?? "") === id));
  return {
    id, nama, jenis,
    sebelum: isi.reduce((s, d) => s + d.totalSebelum, 0),
    sesudah: isi.reduce((s, d) => s + d.totalSesudah, 0),
    delta: isi.reduce((s, d) => s + d.delta, 0),
    sheet: isi.length,
    berubah: isi.filter((d) => d.status === "berubah").length,
    siap: isi.filter((d) => d.status === "siap").length,
  };
}

/**
 * Pratinjau murni penerapan satu HSD bersama: tidak memutasi proyek.
 * Menghitung dampak per sheet, per gedung, per lokasi dan per proyek.
 */
export function rencanakanHsdBersama(p: Project, permintaan: PermintaanHsd): PratinjauHsdBersama {
  const identitas = normIdentitas(permintaan.identitas);
  const harga = permintaan.harga;
  const lingkup: LingkupHsd = { jenis: permintaan.lingkup?.jenis ?? "proyek", ...(permintaan.lingkup?.nodeId ? { nodeId: permintaan.lingkup.nodeId } : {}) };
  const at = teks(permintaan.at);
  const galat: string[] = [];
  const peringatan: string[] = [];
  const vIdent = validasiIdentitasHsd(identitas);
  galat.push(...vIdent.galat);
  peringatan.push(...vIdent.peringatan);
  const vHarga = validasiHarga(harga);
  if (vHarga) galat.push(vHarga);
  galat.push(...validasiLingkunganMulti(p));

  if (identitas.min !== undefined && identitas.max !== undefined && angkaPositif(harga)) {
    if (harga < identitas.min || harga > identitas.max)
      peringatan.push(`Harga Rp ${harga} di luar rentang pustaka Rp ${identitas.min}–${identitas.max} untuk wilayah ${identitas.wilayah} — rentang tidak dipakai mengganti harga`);
  }

  // Lingkup harus menunjuk node berjenis sama (atau akar).
  const t = pohonDari(p);
  if (!p.multiRab) {
    if (lingkup.jenis !== "proyek" || lingkup.nodeId) galat.push("Proyek tunggal hanya mendukung lingkup proyek");
  } else if (lingkup.jenis !== "proyek") {
    const n = lingkup.nodeId ? t.byId.get(lingkup.nodeId) : undefined;
    if (!n) galat.push(`Node lingkup ${lingkup.nodeId ?? "-"} tidak ditemukan`);
    else if (!jenisNodeCocok(lingkup.jenis, n.kind)) galat.push(`Node ${n.id} berjenis ${n.kind}, bukan ${lingkup.jenis}`);
  } else if (lingkup.nodeId) {
    galat.push("Lingkup proyek tidak memakai nodeId (akar implisit)");
  }

  // Konflik identitas dengan registri lama untuk resource yang sama.
  for (const e of indeksBersama(p).registri) {
    if (e.resourceId !== identitas.resourceId) continue;
    if (!identitasSama(e.identitas, identitas))
      galat.push(`Identitas ${identitas.resourceId} bertentangan dengan entri HSD bersama ${labelLingkup(p, e.lingkup)}: "${e.identitas.kode} ${e.identitas.nama} ${e.identitas.satuan}"`);
  }

  let target = sheetDalamLingkup(p, lingkup);
  if (permintaan.sheetIds && permintaan.sheetIds.length) {
    const izin = new Set(permintaan.sheetIds);
    const sah = new Set(target.map((s) => s.nodeId));
    for (const id of izin) if (!sah.has(id)) galat.push(`Sheet ${id} di luar lingkup ${labelLingkup(p, lingkup)}`);
    target = target.filter((s) => izin.has(s.nodeId));
  }
  if (!target.length) galat.push(`Lingkup ${labelLingkup(p, lingkup)} tidak memiliki sheet`);

  const daftar: DampakSheet[] = [];
  const manualTertahan: string[] = [];
  const pinTertahan: string[] = [];
  const terkunci: string[] = [];

  for (const s of target) {
    const gedung = s.nodeId ? gedungTerdekat(t, s.nodeId) : null;
    const lokasi = s.nodeId ? lokasiTerdekat(t, s.nodeId) : null;
    const dasar: Omit<DampakSheet, "status" | "alasan" | "hargaSebelum" | "hargaSesudah" | "asalSebelum" | "totalSebelum" | "totalSesudah" | "delta" | "itemIds" | "ahsp"> = {
      nodeId: s.nodeId, nama: s.nama, jalur: s.jalur,
      gedungId: gedung?.id ?? null, gedungNama: gedung?.name ?? "Proyek",
      lokasiId: lokasi?.id ?? null, lokasiNama: lokasi?.name ?? "Proyek",
    };
    if (!s.project) {
      daftar.push({ ...dasar, status: "galat", alasan: "Sheet belum tersedia", hargaSebelum: null, hargaSesudah: harga, asalSebelum: "kosong", totalSebelum: 0, totalSesudah: 0, delta: 0, itemIds: [], ahsp: [] });
      continue;
    }
    const sheet = s.project;
    const sebelum = compute(sheet).total;
    const pakai = pemakaiSumberDaya(sheet, identitas.resourceId);
    const cur = currentPriceOrigin(sheet, identitas.resourceId);
    const hargaSebelum = cur.origin === "none" || typeof cur.effective !== "number" || !Number.isFinite(cur.effective) ? null : cur.effective;
    const asal = asalSheet(sheet, identitas.resourceId);
    const push = (status: StatusSheet, alasan: string, sesudah = sebelum) => {
      daftar.push({ ...dasar, status, alasan, hargaSebelum, hargaSesudah: harga, asalSebelum: asal, totalSebelum: sebelum, totalSesudah: sesudah, delta: sesudah - sebelum, itemIds: pakai.itemIds, ahsp: pakai.ahsp });
    };
    if (s.nodeId && lockedO(p, s.nodeId)) {
      terkunci.push(s.nodeId);
      push("terkunci", "Node/leluhur terkunci — buka kunci dulu");
      continue;
    }
    // Pengecualian warisan: node ber-`overrides` memutus harga dari leluhur di atasnya.
    const batas = batasOverride(t, s.nodeId, identitas.resourceId);
    if (batas) {
      const jalurBatas = jalurNode(t, batas.id).map((x) => x.id);
      const scopeDiBawah = lingkup.jenis !== "proyek" && !!lingkup.nodeId && (lingkup.nodeId === batas.id || !jalurBatas.includes(lingkup.nodeId));
      if (!scopeDiBawah) {
        push("dikecualikan", `Dikecualikan oleh overrides node ${batas.name || batas.id} — harga tidak diwarisi dari atasnya`);
        continue;
      }
    }
    const pin = sheet.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === identitas.resourceId)?.hargaEfektif;
    if (pin !== undefined && pin !== harga) {
      pinTertahan.push(s.nodeId);
      push("pin", `Harga terkunci pin snapshot Rp ${pin} — buka pin dulu sebelum menerapkan Rp ${harga}`);
      continue;
    }
    const resAda = sheet.customResources?.find((r) => r.id === identitas.resourceId);
    if (resAda && (
      normalizeIdentityText(resAda.name) !== normalizeIdentityText(identitas.nama)
      || normalizeIdentityUnit(resAda.unit) !== normalizeIdentityUnit(identitas.satuan)
      || resAda.kind !== identitas.jenis
    )) {
      push("galat", `Identitas sumber daya proyek berbeda: "${resAda.name}" ${resAda.unit} ${resAda.kind} ≠ "${identitas.nama}" ${identitas.satuan} ${identitas.jenis} — cegah harga tertukar`);
      continue;
    }
    const konflikPeriode = periodeBertentangan(identitas.periode, [String(sheet.info?.tahun ?? ""), priceBookPeriod(sheet)].filter(Boolean).join(" "));
    if (konflikPeriode) {
      push("galat", konflikPeriode);
      continue;
    }
    if (!angkaPositif(harga)) {
      push("galat", "Harga tidak sah");
      continue;
    }
    if (hargaSebelum === harga && asal !== "manual") {
      push("sama", "Harga sudah sama");
      continue;
    }
    if (asal === "manual" && !permintaan.izinkanManual) {
      manualTertahan.push(s.nodeId);
      push("manual-tertahan", `Harga manual sheet Rp ${hargaSebelum ?? "-"} dipertahankan — perlu centang konfirmasi manual terpisah`);
      continue;
    }
    const kandidat = ubahSheetHarga(sheet, identitas, harga, at, {
      itemIds: pakai.itemIds, hargaSebelum, asalSebelum: asal, lingkup,
    });
    const sesudah = compute(kandidat).total;
    const berubah = pakai.itemIds.length > 0 && (hargaSebelum !== harga || sesudah !== sebelum);
    push(berubah ? "berubah" : "siap", berubah
      ? `${pakai.itemIds.length} item / ${pakai.ahsp.length} AHSP memakai ${identitas.resourceId}${asal === "manual" ? " (harga manual diganti atas konfirmasi)" : ""}`
      : "Harga disiapkan untuk analisis baru; belum ada item yang memakainya", sesudah);
  }

  const adaPerubahan = daftar.some((d) => d.status === "berubah" || d.status === "siap");
  if (!adaPerubahan && !galat.length) {
    if (manualTertahan.length) galat.push(`Tidak ada sheet yang dapat diperbarui: ${manualTertahan.length} harga manual tertahan (centang konfirmasi manual)`);
    else if (pinTertahan.length) galat.push(`Tidak ada sheet yang dapat diperbarui: ${pinTertahan.length} sheet terkunci pin`);
    else if (terkunci.length) galat.push(`Tidak ada sheet yang dapat diperbarui: ${terkunci.length} sheet terkunci`);
    else galat.push("Tidak ada sheet yang perlu diperbarui");
  }

  const lokasiMap = new Map<string, RingkasLingkup>();
  const gedungMap = new Map<string, RingkasLingkup>();
  for (const d of daftar) {
    if (d.lokasiId) lokasiMap.set(d.lokasiId, ringkas(d.lokasiId, d.lokasiNama, "lokasi", daftar));
    if (d.gedungId) gedungMap.set(d.gedungId, ringkas(d.gedungId, d.gedungNama, "gedung", daftar));
  }
  const proyek = ringkas("", "Proyek", "proyek", daftar);
  const perluKonfirmasiManual = manualTertahan.length > 0 && !permintaan.izinkanManual;
  const bisaTerapkan = galat.length === 0 && adaPerubahan && !perluKonfirmasiManual;
  const permintaanNormal: PermintaanHsd = {
    identitas, harga, lingkup, at,
    ...(permintaan.izinkanManual ? { izinkanManual: true } : {}),
    ...(permintaan.sheetIds?.length ? { sheetIds: [...permintaan.sheetIds] } : {}),
  };
  return {
    permintaan: permintaanNormal,
    identitas,
    harga,
    kunci: kunciPratinjau({ identitas, harga, lingkup, sheetIds: permintaan.sheetIds, daftar }),
    daftar,
    perLokasi: [...lokasiMap.values()].sort((a, b) => a.nama.localeCompare(b.nama, "id")),
    perGedung: [...gedungMap.values()].sort((a, b) => a.nama.localeCompare(b.nama, "id")),
    proyek,
    galat,
    peringatan,
    manualTertahan,
    pinTertahan,
    terkunci,
    perluKonfirmasiManual,
    bisaTerapkan,
    dibuatPada: at,
  };
}

/** Periode buku harga dari info proyek bila ada (tanpa impor master). */
function priceBookPeriod(sheet: Project): string {
  const tahun = sheet.info?.tahun;
  return [teks(sheet.info?.acuan), typeof tahun === "number" && tahun > 0 ? String(tahun) : ""].filter(Boolean).join(" ");
}

// ---------- penerapan ----------

function polos(x: Project): Project {
  const salin = { ...x } as Project & { multiRab?: unknown };
  delete salin.multiRab;
  return salin;
}

/**
 * Satu sheet diberi harga bersama: priceOv + identitas sumber daya (bila belum ada)
 * + jejak MULTI-HSD/1. Tidak menyentuh pin/snapshot. Mengembalikan objek BARU.
 */
function ubahSheetHarga(
  sheet: Project,
  identitas: IdentitasHsd,
  harga: number,
  at: string,
  info: { itemIds: string[]; hargaSebelum: number | null; asalSebelum: AsalHarga; lingkup: LingkupHsd },
): Project {
  const resourceId = identitas.resourceId;
  const priceOv = { ...(sheet.priceOv ?? {}), [resourceId]: harga };
  const customResources = [...(sheet.customResources ?? [])];
  if (!customResources.some((r) => r.id === resourceId)) {
    const res: Resource = { id: resourceId, kind: identitas.jenis, name: identitas.nama, unit: identitas.satuan, price: harga };
    customResources.push(res);
  }
  const replaced: PriceTrace["replacedOrigin"] =
    info.asalSebelum === "kosong" ? null : info.asalSebelum === "katalog" ? "catalog" : info.asalSebelum === "pin" ? "pin" : "manual";
  const trace: PriceTrace = {
    resourceId,
    source: "MULTI-HSD/1",
    sourceId: identitas.sumberId,
    sourceLocator: `multi:${info.lingkup.jenis}:${info.lingkup.nodeId ?? "-"}`,
    region: identitas.wilayah,
    period: identitas.periode,
    catalogVersion: "MULTI-HSD/1",
    unit: identitas.satuan,
    effectiveBefore: info.hargaSebelum,
    effectiveAfter: harga,
    origin: "manual",
    replacedOrigin: replaced,
    reason: `HSD bersama ${identitas.kode || "-"} ${identitas.nama || resourceId}${PEMISAH_JURNAL}${kueriJejak(identitas)}`,
    decidedAt: at,
    rowIds: [...info.itemIds],
  };
  return {
    ...sheet,
    priceOv,
    customResources,
    priceTraces: [...(sheet.priceTraces ?? []), trace],
    revision: projectRevision(sheet) + 1,
  };
}

/**
 * Terapkan pratinjau sebagai SATU proyek baru (dibungkus UI dalam satu mutateMulti
 * = satu undo). Menolak pratinjau basi dan konfirmasi manual yang belum diberikan.
 */
export function terapkanHsdBersama(
  p: Project,
  pratinjau: PratinjauHsdBersama,
  opsi: { izinkanManual?: boolean } = {},
): HasilTerap {
  const tolak = (alasan: string): HasilTerap => ({ ok: false, alasan, project: p, diterapkan: [], manualDiganti: 0 });
  if (!pratinjau || typeof pratinjau !== "object" || !pratinjau.permintaan || !pratinjau.kunci) return tolak("Pratinjau tidak sah");
  const izinkanManual = opsi.izinkanManual === true || pratinjau.permintaan.izinkanManual === true;
  const segar = rencanakanHsdBersama(p, { ...pratinjau.permintaan, izinkanManual });
  if (segar.kunci !== pratinjau.kunci) return tolak("Pratinjau basi: data sheet/harga berubah sejak pratinjau dihitung — hitung ulang pratinjau");
  if (segar.galat.length) return tolak(`Tidak dapat diterapkan: ${segar.galat.join("; ")}`);
  if (segar.manualTertahan.length && !izinkanManual)
    return tolak(`Tidak dapat diterapkan: ${segar.manualTertahan.length} harga manual perlu konfirmasi terpisah (centang konfirmasi manual)`);
  if (!segar.bisaTerapkan) return tolak("Tidak ada sheet yang dapat diperbarui");
  const diterapkan = segar.daftar.filter((d) => d.status === "berubah" || d.status === "siap").map((d) => d.nodeId);
  if (!diterapkan.length) return tolak("Tidak ada sheet yang dapat diperbarui");
  const project = bangunProject(p, segar, diterapkan);
  return { ok: true, project, diterapkan, manualDiganti: segar.daftar.filter((d) => d.asalSebelum === "manual" && diterapkan.includes(d.nodeId)).length };
}

function bangunProject(p: Project, pratinjau: PratinjauHsdBersama, diterapkan: string[]): Project {
  const mr = p.multiRab;
  const daftar = pratinjau.daftar;
  const target = new Set(diterapkan);
  if (!mr) {
    const d = daftar[0];
    return ubahSheetHarga(p, pratinjau.identitas, pratinjau.harga, pratinjau.permintaan.at ?? "", {
      itemIds: d?.itemIds ?? [], hargaSebelum: d?.hargaSebelum ?? null, asalSebelum: d?.asalSebelum ?? "kosong", lingkup: pratinjau.permintaan.lingkup,
    });
  }
  let root: Project = polos(p);
  const sheets: Record<string, Project> = { ...mr.sheets };
  for (const d of daftar) {
    if (!target.has(d.nodeId)) continue;
    const asalSheetProyek = d.nodeId === mr.activeId ? polos(p) : mr.sheets[d.nodeId];
    if (!asalSheetProyek) continue;
    const next = ubahSheetHarga(asalSheetProyek, pratinjau.identitas, pratinjau.harga, pratinjau.permintaan.at ?? "", {
      itemIds: d.itemIds, hargaSebelum: d.hargaSebelum, asalSebelum: d.asalSebelum, lingkup: pratinjau.permintaan.lingkup,
    });
    if (d.nodeId === mr.activeId) root = next;
    else sheets[d.nodeId] = next;
  }
  return { ...root, multiRab: { ...mr, sheets } };
}

/**
 * Materialisasi harga bersama yang diwarisi ke satu sheet baru (kontrak A1: panggil
 * selepas addNode / saat sheet dibuka). Tidak mengubah registri.
 */
export function wariskanKeSheet(p: Project, nodeId: string, opsi: { izinkanManual?: boolean; at?: string } = {}): HasilWaris {
  const tolak = (alasan: string): HasilWaris => ({ ok: false, alasan, project: p, diterapkan: [], dilewati: [] });
  const indeks = indeksBersama(p);
  const s = daftarSheetMulti(p).find((x) => x.nodeId === nodeId);
  if (!s) return tolak(`Sheet ${nodeId || "-"} tidak ditemukan`);
  if (!s.project) return tolak(`Sheet ${nodeId} belum memiliki data proyek`);
  if (nodeId && lockedO(p, nodeId)) return tolak(`Sheet ${nodeId} terkunci`);
  const per: HsdBersama[] = [];
  const ids = new Set(indeks.registri.map((e) => e.resourceId));
  for (const resourceId of ids) {
    const e = entriDariIndeks(indeks, nodeId, resourceId);
    if (e) per.push(e);
  }
  if (!per.length) return tolak("Tidak ada harga bersama yang diwarisi untuk sheet ini");
  const at = teks(opsi.at);
  let sheet = polos(s.project);
  const pakaiMap = petaPemakaian(sheet);
  const diterapkan: string[] = [];
  const dilewati: { resourceId: string; alasan: string }[] = [];
  for (const entri of per) {
    const cur = currentPriceOrigin(sheet, entri.resourceId);
    const asal = asalSheet(sheet, entri.resourceId);
    const pin = sheet.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === entri.resourceId)?.hargaEfektif;
    if (pin !== undefined && pin !== entri.harga) { dilewati.push({ resourceId: entri.resourceId, alasan: `pin Rp ${pin}` }); continue; }
    if (asal === "manual" && !opsi.izinkanManual) { dilewati.push({ resourceId: entri.resourceId, alasan: "harga manual" }); continue; }
    if (cur.origin !== "none" && cur.effective === entri.harga) continue;
    const pakai = pakaiMap.get(entri.resourceId) ?? { itemIds: [], ahsp: [] };
    sheet = ubahSheetHarga(sheet, entri.identitas, entri.harga, at, {
      itemIds: pakai.itemIds,
      hargaSebelum: cur.origin === "none" || typeof cur.effective !== "number" ? null : cur.effective,
      asalSebelum: asal,
      lingkup: entri.lingkup,
    });
    diterapkan.push(entri.resourceId);
  }
  if (!diterapkan.length) return { ok: false, alasan: "Tidak ada harga yang dapat diwariskan (manual/pin)", project: p, diterapkan, dilewati };
  // Satu transaksi waris = satu kenaikan revisi, bukan satu per sumber daya.
  sheet = { ...sheet, revision: projectRevision(s.project) + 1 };
  const project: Project = p.multiRab
    ? nodeId === p.multiRab.activeId
      ? { ...sheet, multiRab: p.multiRab }
      : { ...p, multiRab: { ...p.multiRab, sheets: { ...p.multiRab.sheets, [nodeId]: sheet } } }
    : sheet;
  return { ok: true, project, diterapkan, dilewati };
}
