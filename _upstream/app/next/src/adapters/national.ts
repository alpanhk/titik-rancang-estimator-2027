// Adapter katalog NEXT R2 (P0.3, agen 2) — kontrak IPC asli studio/src-tauri/src/national.rs.
// UI hanya mengirim ID paket/filter/ID entitas; tidak pernah jalur berkas atau SQL.
// Bentuk respons di bawah disalin dari json!() Rust apa adanya (dicek 2026-12-17):
// status/search/detail, termasuk field nullable dari SQLite.
import { getInvoke } from "./desktop";
import type { Observation } from "../domain/catalogMatch";

export interface CatalogPackageStatus {
  id: string;
  version: string;
  available: boolean;
  /** Paket uji/sintetis (agen 4 mengekspos; panel menandainya dan tidak mengisi produksi). */
  synthetic?: boolean;
  counts?: Record<string, number>;
  regions?: string[];
  /** Nama terbaca per kode wilayah resmi (opsional dari native; fallback kode polos). */
  regionNames?: Record<string, string>;
  periods?: string[];
  reason: string | null;
}
export interface CatalogStatus {
  schemaVersion: number;
  available: boolean;
  packages: CatalogPackageStatus[];
  reason: string | null;
}

export interface CatalogSearchHit {
  kind: "resource" | "analysis";
  id: string;
  code: string;
  name: string;
  spec: string | null;
  unit: string;
  resourceKind: string | null;
  analysisKind: string | null;
}

export interface CatalogSource {
  id: string;
  name: string;
  publisher: string | null;
  reference: string | null;
  publishedOn: string | null;
  accessedOn: string | null;
  sha256: string;
  synthetic: boolean;
  complete: boolean;
  notes: string;
}

/** Observasi mentah persis respons Rust (minPrice/maxPrice dst.). */
export interface CatalogObservation {
  id: string;
  region: string;
  period: string;
  edition: string;
  unit: string;
  minPrice: number;
  maxPrice: number;
  observedOn: string | null;
  taxIncluded: boolean | null;
  shippingIncluded: boolean | null;
  verificationStatus: string;
  sourceId: string;
  sourceLocator: string;
}

export interface ResourceDetail {
  kind: "resource";
  id: string;
  code: string;
  resourceKind: string;
  name: string;
  spec: string;
  unit: string;
  sourceLocator: string;
  source: CatalogSource;
  observations: CatalogObservation[];
}

export interface AnalysisComponent {
  position: number;
  resourceId: string;
  coefficient: number;
  sourceId: string;
  sourceLocator: string;
  resourceCode: string;
  resourceKind: string;
  resourceName: string;
  resourceSpec: string;
  resourceUnit: string;
}

export interface AnalysisDetail {
  kind: "analysis";
  id: string;
  code: string;
  analysisKind: string;
  name: string;
  unit: string;
  sourceLocator: string;
  source: CatalogSource;
  components: AnalysisComponent[];
}

export type CatalogDetail = ResourceDetail | AnalysisDetail;
export type CatalogEntityKind = "resource" | "analysis";

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const invoke = getInvoke();
  if (!invoke) throw new Error("Katalog memerlukan aplikasi desktop");
  return invoke<T>(command, args);
}

export function catalogStatus(): Promise<CatalogStatus> {
  return call<CatalogStatus>("next_catalog_status");
}

export interface CatalogSearchFilters {
  region?: string;
  period?: string;
  kind?: CatalogEntityKind;
  limit?: number;
}

export function catalogSearch(
  packageId: string,
  query: string,
  filters: CatalogSearchFilters = {},
): Promise<CatalogSearchHit[]> {
  const limit = filters.limit ?? 30;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError("Batas pencarian katalog harus bilangan bulat 1–100");
  }
  if (filters.kind !== undefined && filters.kind !== "resource" && filters.kind !== "analysis") {
    throw new RangeError("Jenis entitas katalog harus resource atau analysis");
  }
  const args: Record<string, unknown> = { packageId, query, limit };
  if (filters.region?.trim()) args.region = filters.region.trim();
  if (filters.period?.trim()) args.period = filters.period.trim();
  if (filters.kind) args.kind = filters.kind;
  return call<CatalogSearchHit[]>("next_catalog_search", args);
}

/**
 * Validasi payload rincian dari IPC (murni; dipakai jalur nyata dan uji payload Rust).
 * Menolak identitas tak cocok dan jejak sumber yang hash-nya jelas korup (bila terisi
 * wajib heksadesimal 64 karakter SHA-256). Nilai harga tidak diubah.
 */
export function parseCatalogDetail(payload: unknown, kind: CatalogEntityKind, id: string): CatalogDetail {
  const d = payload as CatalogDetail | null;
  if (!d || typeof d !== "object" || d.kind !== kind || d.id !== id) {
    throw new Error("Identitas rincian katalog tidak sesuai dengan pilihan");
  }
  const src = (d as { source?: CatalogSource }).source;
  if (!src || typeof src.id !== "string" || !src.id.trim()) {
    throw new Error("Jejak sumber katalog tidak tersedia pada rincian");
  }
  if (typeof src.sha256 !== "string" || (src.sha256.trim() !== "" && !/^[0-9a-f]{64}$/i.test(src.sha256.trim()))) {
    throw new Error("Jejak sumber katalog tidak sah (hash SHA-256 sumber korup)");
  }
  if (kind === "resource") {
    const r = d as ResourceDetail;
    if (!Array.isArray(r.observations)) throw new Error("Observasi katalog tidak berbentuk daftar");
    for (const o of r.observations) {
      if (!o || !Number.isFinite(o.minPrice) || !Number.isFinite(o.maxPrice))
        throw new Error("Observasi katalog memiliki rentang harga tidak sah");
    }
  } else {
    const a = d as AnalysisDetail;
    if (!Array.isArray(a.components)) throw new Error("Komponen analisis katalog tidak berbentuk daftar");
    for (const c of a.components) {
      if (!c || !Number.isFinite(c.coefficient)) throw new Error("Komponen analisis katalog memiliki koefisien tidak sah");
    }
  }
  return d;
}

export async function catalogDetail(
  packageId: string,
  kind: CatalogEntityKind,
  id: string,
): Promise<CatalogDetail> {
  const payload = await call<unknown>("next_catalog_detail", { packageId, kind, id });
  return parseCatalogDetail(payload, kind, id);
}

/** Observasi Rust → bentuk domain catalogMatch (agen 3), tanpa mengubah nilai sumber. */
export function toDomainObservation(o: CatalogObservation, resourceId: string): Observation {
  return {
    id: o.id,
    resource: resourceId,
    region: o.region,
    period: o.period,
    version: o.edition,
    source: o.sourceId,
    unit: o.unit,
    min: o.minPrice,
    max: o.maxPrice,
    verified: o.verificationStatus === "verified",
  };
}

/**
 * Kompatibel pemanggil lama: detail resource + observasi yang sudah dipetakan ke domain.
 * `resource.kind` memakai resourceKind Rust ("bahan"/"upah"/"alat") seperti sebelumnya.
 */
export async function resourceDetail(packageId: string, id: string) {
  const detail = parseCatalogDetail(
    await call<unknown>("next_catalog_detail", { packageId, kind: "resource", id }),
    "resource",
    id,
  ) as ResourceDetail;
  const observations = detail.observations.map((o) => toDomainObservation(o, id));
  return {
    resource: { ...detail, kind: detail.resourceKind },
    observations,
    detail,
  };
}

export async function analysisDetail(packageId: string, id: string): Promise<AnalysisDetail> {
  return parseCatalogDetail(
    await call<unknown>("next_catalog_detail", { packageId, kind: "analysis", id }),
    "analysis",
    id,
  ) as AnalysisDetail;
}

// ---------- impor paket kandidat (tahap C; validasi baca-saja → aktivasi konfirmasi) ----------

export interface CatalogCandidateCounts {
  resources: number;
  observations: number;
  regions: number;
  analyses: number;
  analysis_components: number;
  sources: number;
}

export interface CatalogCandidateReport {
  fileName: string;
  bytes: number;
  sha256: string;
  hashCocok: boolean;
  packageId: string | null;
  version: string | null;
  synthetic: boolean | null;
  counts: CatalogCandidateCounts;
  duplikatObservasi: number;
  barisUnitKosong: number;
  layakAktif: boolean;
  alasan: string[];
}

export interface CatalogActivationResult {
  activated: boolean;
  packageId: string;
  version: string;
  file: string;
  sha256: string;
  replaced: boolean;
  counts: CatalogCandidateCounts;
}

const CANDIDATE_COUNT_KEYS = ["resources", "observations", "regions", "analyses", "analysis_components", "sources"] as const;

/**
 * Validasi bentuk laporan kandidat dari IPC (murni). Menolak payload rusak;
 * alasan penolakan isi dipertahankan apa adanya (bukan diubah jadi sukses).
 */
export function parseCatalogCandidateReport(payload: unknown): CatalogCandidateReport {
  const r = payload as CatalogCandidateReport | null;
  if (!r || typeof r !== "object" || Array.isArray(r)) throw new Error("Laporan kandidat katalog tidak sah");
  if (typeof r.layakAktif !== "boolean") throw new Error("Laporan kandidat katalog tidak sah: layakAktif harus boolean");
  if (!r.counts || typeof r.counts !== "object") throw new Error("Laporan kandidat katalog tidak sah: counts hilang");
  const counts = {} as CatalogCandidateCounts;
  for (const k of CANDIDATE_COUNT_KEYS) {
    const v = (r.counts as unknown as Record<string, unknown>)[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`Laporan kandidat katalog tidak sah: counts.${k}`);
    counts[k] = v;
  }
  if (typeof r.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(r.sha256)) throw new Error("Laporan kandidat katalog tidak sah: SHA-256 berkas");
  if (!Array.isArray(r.alasan) || r.alasan.some((a) => typeof a !== "string")) throw new Error("Laporan kandidat katalog tidak sah: alasan harus daftar teks");
  return {
    fileName: typeof r.fileName === "string" ? r.fileName : "",
    bytes: typeof r.bytes === "number" && Number.isFinite(r.bytes) ? r.bytes : 0,
    sha256: r.sha256,
    hashCocok: r.hashCocok === true,
    packageId: typeof r.packageId === "string" ? r.packageId : null,
    version: typeof r.version === "string" ? r.version : null,
    synthetic: typeof r.synthetic === "boolean" ? r.synthetic : null,
    counts,
    duplikatObservasi: typeof r.duplikatObservasi === "number" ? r.duplikatObservasi : 0,
    barisUnitKosong: typeof r.barisUnitKosong === "number" ? r.barisUnitKosong : 0,
    layakAktif: r.layakAktif,
    alasan: [...r.alasan],
  };
}

export async function catalogValidateCandidate(path: string, expectedSha256?: string): Promise<CatalogCandidateReport> {
  const payload = await call<unknown>("next_catalog_validate_candidate", { path, expectedSha256: expectedSha256 ?? null });
  return parseCatalogCandidateReport(payload);
}

export async function catalogActivateCandidate(path: string, expectedSha256: string, confirm: boolean): Promise<CatalogActivationResult> {
  const res = await call<CatalogActivationResult>("next_catalog_activate_candidate", { path, expectedSha256, confirm });
  if (!res || res.activated !== true) throw new Error("Aktivasi paket tidak berhasil");
  return res;
}
