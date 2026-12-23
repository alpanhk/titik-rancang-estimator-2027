// Pembaca IFC asli berbasis web-ifc (WASM, node_modules/web-ifc):
// OpenModel / OpenModelFromCallback → elemen ModelElement yang sama dengan
// yang dikonsumsi modelForProject, panel BIM lama, dan aturan QTO aplikasi.
// Geometri jaring (vertices/indices) hanya disertakan bila diminta penampil 3D.
import { IfcAPI, type PlacedGeometry } from "web-ifc";
import type { ModelElement } from "../domain/types";
import {
  KELAS_TERLACAK, deteksiBaja, dimensiDariKotak, gabungKotak, kategoriDariKelas,
  keMeter, kodeKategori, kotakDariVertices, kotakKeSumbuZ, ringkasKuantitas, transformasiTitik,
  type Kotak, type KuantitasMentah, type KuantitasRingkasan,
} from "./geometri";

export interface JaringElemen {
  vertices: number[];
  indices: number[];
  warna: [number, number, number, number];
}

export interface HasilIfc {
  skema: string;
  elemen: ModelElement[];
  entitas: { id: string; type: string; name: string }[];
  kuantitas: Record<number, KuantitasRingkasan>;
  jaring?: Record<number, JaringElemen>;
  peringatan: string[];
}

export interface OpsiIfc {
  /** Folder wasm di browser, mis. "/bim/ifc/". Kosong = bawaan paket (Node). */
  wasmPath?: string;
  /** Sertakan jaring segitiga per elemen untuk penampil 3D. */
  sertakanJaring?: boolean;
}

export type BacaCallback = (offset: number, size: number) => Uint8Array;

type Api = InstanceType<typeof IfcAPI>;

// Nilai typed IFC bisa {value} atau polos; referensi bisa {expressID} atau angka.
const nilai = (v: unknown): string | number | undefined => {
  if (v && typeof v === "object" && "value" in (v as Record<string, unknown>)) {
    const x = (v as { value: unknown }).value;
    return typeof x === "string" || typeof x === "number" ? x : undefined;
  }
  return typeof v === "string" || typeof v === "number" ? v : undefined;
};
const teks = (v: unknown): string | undefined => {
  const n = nilai(v);
  return typeof n === "string" ? n : n !== undefined ? String(n) : undefined;
};
const angka = (v: unknown): number | undefined => {
  const n = nilai(v);
  return typeof n === "number" ? n : typeof n === "string" ? Number(n) : undefined;
};
const idRef = (v: unknown): number | undefined => {
  if (typeof v === "number") return v;
  if (!v || typeof v !== "object") return undefined;
  const o = v as { expressID?: unknown; value?: unknown; type?: unknown };
  if (typeof o.expressID === "number") return o.expressID;
  // Referensi entitas web-ifc berbentuk {type: 5, value: <expressID>}.
  if (typeof o.value === "number" && (o.type === 5 || o.type === undefined)) return o.value;
  return undefined;
};
const daftarIds = (v: unknown): number[] =>
  Array.isArray(v) ? v.map(idRef).filter((x): x is number => x !== undefined) : [];

/** Vektor embind web-ifc: tidak semua build iterable — pakai size()/get() bila perlu. */
function daftarObjek<T>(vec: unknown): T[] {
  const v = vec as { size?: () => number; get?: (i: number) => T } | null;
  if (!v) return [];
  const out: T[] = [];
  if (typeof v.size === "function" && typeof v.get === "function") {
    for (let i = 0; i < v.size(); i++) out.push(v.get(i));
    return out;
  }
  try { for (const x of vec as Iterable<T>) out.push(x); } catch { /* bukan iterable */ }
  return out;
}

function keArray(vec: unknown): number[] {
  return daftarObjek<number>(vec);
}

async function apiBaru(opts?: OpsiIfc): Promise<Api> {
  const api = new IfcAPI();
  if (opts?.wasmPath) api.SetWasmPath(opts.wasmPath, true);
  await api.Init();
  return api;
}

/** Faktor panjang model → meter dari IfcSIUnit LENGTHUNIT (mis. MILLI pada berkas mm). */
function faktorPanjang(api: Api, modelId: number): number {
  try {
    const kode = api.GetTypeCodeFromName("IFCSIUNIT");
    for (const id of keArray(api.GetLineIDsWithType(modelId, kode, false))) {
      const line = api.GetLine(modelId, id);
      if (teks(line?.UnitType) === "LENGTHUNIT") return keMeter(1, teks(line?.Prefix));
      // Toleransi berkas lama yang menggeser argumen: LENGTHUNIT terdeteksi di Prefix.
      if (teks(line?.Prefix) === "LENGTHUNIT") return keMeter(1, teks(line?.Name));
    }
  } catch { /* tanpa satuan terbaca diabaikan: faktor 1 (meter) */ }
  return 1;
}

function tingkatDari(api: Api, modelId: number, id: number, storeys: Map<number, string>): string {
  try {
    const inv = api.GetLine(modelId, id, false, true, "ContainedInStructure");
    for (const relId of daftarIds(inv?.ContainedInStructure)) {
      const rel = api.GetLine(modelId, relId);
      const sid = idRef(rel?.RelatingStructure);
      if (sid !== undefined) return storeys.get(sid) ?? teks(api.GetLine(modelId, sid)?.Name) ?? "—";
    }
  } catch { /* lantai tidak wajib */ }
  return "—";
}

function materialDari(api: Api, modelId: number, id: number): string | undefined {
  try {
    const inv = api.GetLine(modelId, id, false, true, "HasAssociations");
    for (const relId of daftarIds(inv?.HasAssociations)) {
      const rel = api.GetLine(modelId, relId);
      const mid = idRef(rel?.RelatingMaterial);
      if (mid === undefined) continue;
      const m = api.GetLine(modelId, mid);
      const nama = teks(m?.Name);
      if (nama) return nama;
      const lapis = daftarIds(m?.AssociatedMaterials);
      if (lapis.length) {
        const n2 = teks(api.GetLine(modelId, lapis[0])?.Name);
        if (n2) return n2;
      }
    }
  } catch { /* material tidak wajib */ }
  return undefined;
}

function kuantitasDari(api: Api, modelId: number, id: number, faktor: number): KuantitasRingkasan {
  const mentah: KuantitasMentah[] = [];
  try {
    const inv = api.GetLine(modelId, id, false, true, "IsDefinedBy");
    for (const relId of daftarIds(inv?.IsDefinedBy)) {
      const rel = api.GetLine(modelId, relId);
      const qid = idRef(rel?.RelatingPropertyDefinition);
      if (qid === undefined) continue;
      const qs = api.GetLine(modelId, qid);
      if (api.GetNameFromTypeCode(qs?.type)?.toUpperCase() !== "IFCELEMENTQUANTITY") continue;
      for (const q of daftarIds(qs?.Quantities)) {
        const ql = api.GetLine(modelId, q);
        const jenisKelas = api.GetNameFromTypeCode(ql?.type)?.toUpperCase();
        const nama = teks(ql?.Name) ?? "";
        if (jenisKelas === "IFCQUANTITYLENGTH") {
          const v = angka(ql.LengthValue); if (v !== undefined) mentah.push({ nama, jenis: "panjang", nilai: v * faktor });
        } else if (jenisKelas === "IFCQUANTITYAREA") {
          const v = angka(ql.AreaValue); if (v !== undefined) mentah.push({ nama, jenis: "luas", nilai: v * faktor * faktor });
        } else if (jenisKelas === "IFCQUANTITYVOLUME") {
          const v = angka(ql.VolumeValue); if (v !== undefined) mentah.push({ nama, jenis: "volume", nilai: v * faktor ** 3 });
        } else if (jenisKelas === "IFCQUANTITYWEIGHT") {
          const v = angka(ql.WeightValue); if (v !== undefined) mentah.push({ nama, jenis: "berat", nilai: v });
        }
      }
    }
  } catch { /* kuantitas tidak wajib; dimensi kotak tetap dipakai */ }
  return ringkasKuantitas(mentah);
}

interface GeoElemen { kotak: Kotak | null; jaring?: JaringElemen }

/** Salin vertex/index dari objek geometri web-ifc; mendukung API 0.0.81 (metode) dan lama (properti). */
function salinArray(api: Api, g: Record<string, unknown>, indeks: boolean): number[] {
  const ptrM = (indeks ? g.GetIndexData : g.GetVertexData) as (() => number) | undefined;
  const sizeM = (indeks ? g.GetIndexDataSize : g.GetVertexDataSize) as (() => number) | undefined;
  const ptr = typeof ptrM === "function" ? ptrM.call(g) : (indeks ? g.Indices : g.Vertices) as number | undefined;
  const size = typeof sizeM === "function" ? sizeM.call(g) : (indeks ? g.IndicesSize : g.VerticesSize) as number | undefined;
  if (typeof ptr !== "number" || typeof size !== "number" || size <= 0) return [];
  const view = indeks ? api.GetIndexArray(ptr, size) : api.GetVertexArray(ptr, size);
  return Array.from(view as ArrayLike<number>);
}

function geometriDari(api: Api, modelId: number, id: number, sertakanJaring: boolean): GeoElemen {
  let kotak: Kotak | null = null;
  const vertices: number[] = [];
  const indices: number[] = [];
  let warna: [number, number, number, number] = [0.7, 0.7, 0.7, 1];
  try {
    api.StreamMeshes(modelId, [id], (mesh) => {
      for (const placed of daftarObjek<PlacedGeometry>(mesh.geometries)) {
        try {
          const g = api.GetGeometry(modelId, placed.geometryExpressID) as unknown as Record<string, unknown>;
          const mentah = salinArray(api, g, false);
          // web-ifc 0.0.81: data vertex berselang-seling posisi+normal (stride 6 float).
          const verts2: number[] = [];
          for (let i = 0; i + 2 < mentah.length; i += 6) verts2.push(mentah[i], mentah[i + 1], mentah[i + 2]);
          if (!verts2.length) continue;
          const mat = placed.flatTransformation;
          const kotakKernel = kotakDariVertices(verts2, mat);
          if (kotakKernel) kotak = gabungKotak(kotak, kotakKeSumbuZ(kotakKernel));
          if (sertakanJaring) {
            const idx = salinArray(api, g, true);
            const offset = vertices.length / 3;
            for (let i = 0; i + 2 < verts2.length; i += 3) {
              const w = transformasiTitik([verts2[i], verts2[i + 1], verts2[i + 2]], mat);
              vertices.push(w[0], w[1], w[2]);
            }
            for (const ix of idx) indices.push(ix + offset);
            const c = placed.color;
            if (c) warna = [c.x, c.y, c.z, c.w ?? 1];
          }
        } catch { /* satu geometri rusak tidak menggugurkan elemen */ }
      }
    });
  } catch { /* tanpa jaring: dimensi dari kuantitas saja tidak cukup */ }
  return sertakanJaring && indices.length ? { kotak, jaring: { vertices, indices, warna } } : { kotak };
}

function ekstrak(api: Api, modelId: number, opts?: OpsiIfc): HasilIfc {
  const skema = api.GetModelSchema(modelId);
  const faktor = faktorPanjang(api, modelId);
  const sertakanJaring = !!opts?.sertakanJaring;
  const peringatan: string[] = [];

  const storeys = new Map<number, string>();
  try {
    const kodeStorey = api.GetTypeCodeFromName("IFCBUILDINGSTOREY");
    for (const id of keArray(api.GetLineIDsWithType(modelId, kodeStorey, false))) {
      const nama = teks(api.GetLine(modelId, id)?.Name);
      if (nama) storeys.set(id, nama);
    }
  } catch { /* tanpa storey semua elemen berlantai "—" */ }

  const elemen: ModelElement[] = [];
  const entitas: HasilIfc["entitas"] = [];
  const kuantitas: HasilIfc["kuantitas"] = {};
  const jaring: Record<number, JaringElemen> = {};
  const sudah = new Set<number>();
  let dilewati = 0;

  for (const kelas of KELAS_TERLACAK) {
    let ids: number[] = [];
    try {
      const kode = api.GetTypeCodeFromName(kelas);
      if (kode) ids = keArray(api.GetLineIDsWithType(modelId, kode, false));
    } catch { continue; }
    for (const id of ids) {
      if (sudah.has(id)) continue;
      sudah.add(id);
      const line = api.GetLine(modelId, id);
      const kelasAsli = api.GetNameFromTypeCode(line?.type) || kelas;
      const cat = kategoriDariKelas(kelasAsli);
      const namaAsli = teks(line?.Name) || `${kodeKategori(cat)}-${id}`;
      const predefined = teks(line?.PredefinedType) || teks(line?.ObjectType);
      const material = materialDari(api, modelId, id);
      const baja = deteksiBaja(namaAsli, predefined, material, kelasAsli);
      const qto = kuantitasDari(api, modelId, id, faktor);
      const geo = geometriDari(api, modelId, id, sertakanJaring);

      entitas.push({ id: String(id), type: kelasAsli.toUpperCase(), name: namaAsli });
      if (qto.volume !== undefined || qto.panjang !== undefined || qto.luas !== undefined) kuantitas[id] = qto;

      if (!geo.kotak) { dilewati++; continue; }
      const dims = dimensiDariKotak(cat, geo.kotak);
      // Bentang miring: panjang Qto (bila ada) lebih dipercaya daripada kotak.
      if (qto.panjang !== undefined && (cat === "Balok" || cat === "Dinding")) dims.len = qto.panjang;
      elemen.push({
        id, cat,
        type: `${kodeKategori(cat)} ${predefined || kelasAsli}`,
        level: tingkatDari(api, modelId, id, storeys),
        mark: namaAsli,
        ...dims,
        globalId: teks(line?.GlobalId),
        material: material || (baja ? "Baja" : undefined),
      });
      if (geo.jaring) jaring[id] = geo.jaring;
    }
  }

  if (dilewati) peringatan.push(`${dilewati} elemen tanpa geometri/jaring dilewati (dimensi tidak dapat ditentukan)`);
  if (!elemen.length) peringatan.push("Tidak ada elemen struktural terpetakan (Balok/Kolom/Pelat/Pondasi/Dinding) yang bergeometri pada berkas ini");
  return { skema, elemen, entitas, kuantitas, jaring: sertakanJaring ? jaring : undefined, peringatan };
}

const PESAN_GAGAL = "web-ifc gagal membuka berkas — pastikan berkas IFC STEP (ISO-10303-21) yang valid";

/** Buka IFC dari byte penuh (File, ArrayBuffer, atau hasil baca biner). */
export async function muatIfc(data: Uint8Array, opts?: OpsiIfc): Promise<HasilIfc> {
  const api = await apiBaru(opts);
  let modelId = -1;
  try {
    try { modelId = api.OpenModel(data); } catch { throw new Error(PESAN_GAGAL); }
    if (modelId < 0) throw new Error(PESAN_GAGAL);
    return ekstrak(api, modelId, opts);
  } finally {
    if (modelId >= 0) { try { api.CloseModel(modelId); } catch { /* sudah ditutup */ } }
  }
}

/** Buka IFC secara bertahap lewat callback (OpenModelFromCallback), mis. dari File/providers besar. */
export async function muatIfcDariCallback(baca: BacaCallback, opts?: OpsiIfc): Promise<HasilIfc> {
  const api = await apiBaru(opts);
  let modelId = -1;
  try {
    try { modelId = api.OpenModelFromCallback(baca); } catch { throw new Error(PESAN_GAGAL); }
    if (modelId < 0) throw new Error(PESAN_GAGAL);
    return ekstrak(api, modelId, opts);
  } finally {
    if (modelId >= 0) { try { api.CloseModel(modelId); } catch { /* sudah ditutup */ } }
  }
}
