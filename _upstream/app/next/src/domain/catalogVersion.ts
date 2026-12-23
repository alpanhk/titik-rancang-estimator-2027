// A22 · L5 koneksi versi & riwayat katalog (domain murni, tanpa React/IPC/DOM).
//
// Tujuan: menilai versi paket katalog, menyusun langkah validasi kandidat,
// menyimpan riwayat versi lokal TANPA path/rahasia, membandingkan harga katalog
// dengan harga proyek, dan meringkas penguncian snapshot. Semua fungsi hanya
// membaca; tidak ada yang menulis proyek, katalog, atau penyimpanan.
import { priceBook, RES_MAP } from "@/data/master";
import { snapshotPriceOf } from "./compute";
import type { Project, PriceTrace } from "./types";
import type {
  CatalogActivationResult,
  CatalogCandidateCounts,
  CatalogCandidateReport,
  CatalogObservation,
  CatalogPackageStatus,
  CatalogStatus,
} from "@/adapters/national";

// ---------- perbandingan versi ----------

export type VersionRelation = "sama" | "lebih baru" | "lebih lama" | "paket berbeda" | "tidak diketahui";

type VersionToken = string | number;

function versionTokens(value: string): VersionToken[] {
  return value
    .trim()
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((t) => (/^\d+$/.test(t) ? Number(t) : t));
}

/**
 * Bandingkan dua string versi secara token: angka sebagai angka, teks secara
 * leksikal (angka dianggap lebih dulu daripada teks). Null bila salah satu kosong.
 * Kembalian seperti comparator: <0 a lebih lama, 0 sama, >0 a lebih baru.
 */
export function compareVersionStrings(a: string, b: string): number | null {
  const ta = versionTokens(a);
  const tb = versionTokens(b);
  if (!ta.length || !tb.length) return null;
  const n = Math.max(ta.length, tb.length);
  for (let i = 0; i < n; i++) {
    const x: VersionToken | undefined = ta[i];
    const y: VersionToken | undefined = tb[i];
    if (x === undefined) return -1; // awalan lebih pendek = lebih lama
    if (y === undefined) return 1;
    if (typeof x === "number" && typeof y === "number") {
      if (x !== y) return x < y ? -1 : 1;
      continue;
    }
    const xs = String(x);
    const ys = String(y);
    if (xs === ys) continue;
    if (typeof x === "number") return -1; // angka sebelum teks
    if (typeof y === "number") return 1;
    return xs < ys ? -1 : 1;
  }
  return 0;
}

/** Hubungan versi kandidat terhadap paket aktif; tidak menebak bila identitas kurang. */
export function versionRelation(
  active: { packageId: string; version: string } | null | undefined,
  candidate: { packageId: string | null; version: string | null } | null | undefined,
): VersionRelation {
  if (!active?.packageId || !active.version) return "tidak diketahui";
  if (!candidate?.packageId || !candidate.version) return "tidak diketahui";
  if (active.packageId !== candidate.packageId) return "paket berbeda";
  const cmp = compareVersionStrings(active.version, candidate.version);
  if (cmp === null) return "tidak diketahui";
  return cmp === 0 ? "sama" : cmp < 0 ? "lebih baru" : "lebih lama";
}

export function versionRelationLabel(relation: VersionRelation): string {
  switch (relation) {
    case "sama":
      return "Versi sama dengan paket aktif";
    case "lebih baru":
      return "Versi kandidat lebih baru dari paket aktif";
    case "lebih lama":
      return "Versi kandidat lebih lama dari paket aktif";
    case "paket berbeda":
      return "ID paket berbeda — aktivasi menambah paket, bukan mengganti yang aktif";
    default:
      return "Versi tidak dapat dibandingkan (identitas belum lengkap)";
  }
}

// ---------- tampilan koneksi Database ----------

export interface CatalogContextView {
  packageId: string;
  version: string | null;
  available: boolean;
  synthetic: boolean | null;
  counts: { key: string; value: number }[];
  region: string;
  period: string;
  regions: string[];
  periods: string[];
  reason: string | null;
}

const COUNT_ORDER = ["resources", "observations", "regions", "analyses"] as const;

/**
 * Ringkas satu paket dari status native untuk tampilan koneksi. Null hanya bila
 * status belum tersedia; paket yang tidak terdaftar dikembalikan sebagai
 * `available:false` dengan alasan (bukan pura-pura terhubung).
 */
export function catalogContextView(
  status: CatalogStatus | null | undefined,
  packageId: string,
  region: string,
  period: string,
): CatalogContextView | null {
  if (!status) return null;
  const pkg = status.packages.find((x) => x.id === packageId);
  if (!pkg) {
    return {
      packageId, version: null, available: false, synthetic: null, counts: [],
      region, period, regions: [], periods: [],
      reason: packageId ? "Paket tidak terdaftar pada registry aktif." : (status.reason ?? "Belum ada paket katalog terdaftar."),
    };
  }
  const counts = COUNT_ORDER.flatMap((key) => {
    const value = pkg.counts?.[key];
    return typeof value === "number" && Number.isFinite(value) ? [{ key, value }] : [];
  });
  return {
    packageId: pkg.id,
    version: pkg.version,
    available: pkg.available === true,
    synthetic: typeof pkg.synthetic === "boolean" ? pkg.synthetic : null,
    counts,
    region,
    period,
    regions: [...(pkg.regions ?? [])],
    periods: [...(pkg.periods ?? [])],
    reason: pkg.reason ?? null,
  };
}

// ---------- langkah validasi kandidat ----------

export type ValidationState = "ok" | "warn" | "fail" | "info";

export interface ValidationStep {
  key: "hash" | "identitas" | "skema" | "duplikat" | "satuan" | "kelayakan";
  label: string;
  state: ValidationState;
  detail: string;
}

const short = (h: string) => (h.trim() ? `${h.slice(0, 12)}…` : "tanpa hash");

/**
 * Langkah validasi yang dapat dibaca dari laporan native apa adanya. Tidak
 * menambah pemeriksaan yang tidak dilakukan validator: hash hanya dinilai bila
 * ada pembanding, skema dinilai dari alasan native, duplikat/satuan dari angka.
 */
export function validationSteps(
  report: CatalogCandidateReport,
  opts: { expectedHash?: string | null } = {},
): ValidationStep[] {
  const alasan = report.alasan.join("; ");
  const skemaGagal = /skema|struktur|tidak dapat dibuka/i.test(alasan);
  const expected = opts.expectedHash?.trim().toLowerCase() || "";
  const hashStep: ValidationStep = expected
    ? {
        key: "hash", label: "SHA-256 berkas",
        state: report.hashCocok && report.sha256.toLowerCase() === expected ? "ok" : "fail",
        detail: report.hashCocok ? `Cocok dengan pembanding ${short(expected)}` : "Hash tidak cocok dengan yang diharapkan",
      }
    : {
        key: "hash", label: "SHA-256 berkas",
        state: "info",
        detail: `Dihitung native: ${short(report.sha256)} (tanpa hash pembanding)`,
      };
  return [
    hashStep,
    {
      key: "identitas", label: "Identitas paket",
      state: report.packageId && report.version ? "ok" : "fail",
      detail: report.packageId && report.version ? `${report.packageId} · versi ${report.version}` : "package_id/versi tidak terbaca dari katalog_metadata",
    },
    {
      key: "skema", label: "Skema & integritas",
      state: skemaGagal ? "fail" : "ok",
      detail: skemaGagal
        ? "Ditolak validator skema native (lihat alasan di bawah)"
        : "Diterima validator native: application_id/user_version/integrity/tabel wajib",
    },
    {
      key: "duplikat", label: "Duplikat observasi",
      state: report.duplikatObservasi > 0 ? "fail" : "ok",
      detail: report.duplikatObservasi > 0 ? `${report.duplikatObservasi} kelompok kunci ganda` : "Tidak ada kelompok kunci ganda",
    },
    {
      key: "satuan", label: "Satuan kosong",
      state: report.barisUnitKosong > 0 ? "fail" : "ok",
      detail: report.barisUnitKosong > 0 ? `${report.barisUnitKosong} baris tanpa satuan` : "Tidak ada baris tanpa satuan",
    },
    {
      key: "kelayakan", label: "Kelayakan aktivasi",
      state: report.layakAktif ? "ok" : "fail",
      detail: report.layakAktif ? "Layak aktif menurut validasi baca-saja" : (alasan || "Ditolak validator"),
    },
  ];
}

// ---------- beda isi paket (bukan harga) ----------

export interface CountDelta {
  key: keyof CatalogCandidateCounts;
  label: string;
  before: number | null;
  after: number;
  delta: number | null;
}

const COUNT_LABELS: Record<keyof CatalogCandidateCounts, string> = {
  resources: "Sumber daya",
  observations: "Observasi",
  regions: "Wilayah",
  analyses: "Analisis",
  analysis_components: "Komponen analisis",
  sources: "Sumber bukti",
};
const DELTA_ORDER: (keyof CatalogCandidateCounts)[] = ["resources", "observations", "regions", "analyses", "analysis_components", "sources"];

/**
 * Beda jumlah entri kandidat terhadap paket aktif ber-ID sama. Hanya agregat:
 * isi/harga kandidat tidak dibaca UI sebelum aktivasi. `before` null = tidak
 * dilaporkan status native (bukan nol).
 */
export function candidateCountDelta(
  active: CatalogPackageStatus | null | undefined,
  report: CatalogCandidateReport,
): CountDelta[] {
  return DELTA_ORDER.map((key) => {
    const raw = active?.counts?.[key];
    const before = typeof raw === "number" && Number.isFinite(raw) ? raw : null;
    const after = report.counts[key];
    return { key, label: COUNT_LABELS[key], before, after, delta: before === null ? null : after - before };
  });
}

// ---------- riwayat versi lokal ----------

export const CATALOG_HISTORY_FORMAT = "TR-CATALOG-HISTORY/1";
export const CATALOG_HISTORY_LIMIT = 30;

export type HistorySource = "status" | "validasi" | "aktivasi";

export interface CatalogVersionEntry {
  packageId: string;
  version: string;
  /** SHA-256 berkas bila pernah divalidasi/diaktivasi; null bila hanya terlihat aktif. */
  sha256: string | null;
  regions: string[];
  periods: string[];
  counts: Record<string, number> | null;
  synthetic: boolean | null;
  /** Waktu pencatatan pertama (ISO). Tidak berubah saat entri yang sama dilihat lagi. */
  recordedAt: string;
  source: HistorySource;
}

export interface CatalogHistory {
  format: typeof CATALOG_HISTORY_FORMAT;
  entries: CatalogVersionEntry[];
}

export function emptyCatalogHistory(): CatalogHistory {
  return { format: CATALOG_HISTORY_FORMAT, entries: [] };
}

const SOURCE_RANK: Record<HistorySource, number> = { status: 1, validasi: 2, aktivasi: 3 };
const HISTORY_COUNT_KEYS: (keyof CatalogCandidateCounts)[] = ["resources", "observations", "regions", "analyses", "analysis_components", "sources"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const cleanText = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!s || s.length > max || /[\u0000-\u001f\u007f]/.test(s)) return null;
  return s;
};
const cleanList = (v: unknown): string[] => {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of v.slice(0, 500)) {
    const s = cleanText(raw, 100);
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out;
};
const cleanCounts = (v: unknown): Record<string, number> | null => {
  if (!isObj(v)) return null;
  const out: Record<string, number> = {};
  for (const key of HISTORY_COUNT_KEYS) {
    const n = v[key];
    if (typeof n === "number" && Number.isFinite(n) && n >= 0) out[key] = n;
  }
  return Object.keys(out).length ? out : null;
};
const cleanSha = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  return typeof v === "string" && /^[0-9a-f]{64}$/i.test(v.trim()) ? v.trim().toLowerCase() : null;
};
const cleanTime = (v: unknown): string | null => {
  const s = cleanText(v, 40);
  if (!s || Number.isNaN(Date.parse(s))) return null;
  return s;
};

/**
 * Satu entri dibersihkan dengan daftar bidang TERTUTUP: path, nama berkas, atau
 * bidang lain pada masukan tidak pernah disalin ke riwayat.
 */
function cleanHistoryEntry(raw: unknown): CatalogVersionEntry | null {
  if (!isObj(raw)) return null;
  const packageId = cleanText(raw.packageId, 64);
  const version = cleanText(raw.version, 100);
  const recordedAt = cleanTime(raw.recordedAt);
  const source = raw.source;
  if (!packageId || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(packageId)) return null;
  if (!version || !recordedAt) return null;
  if (source !== "status" && source !== "validasi" && source !== "aktivasi") return null;
  const rawSha = raw.sha256;
  const sha256 = cleanSha(rawSha);
  // SHA yang terisi tetapi tidak sah adalah catatan korup: tolak entri, jangan diam-diam jadi null.
  if (rawSha !== null && rawSha !== undefined && rawSha !== "" && sha256 === null) return null;
  return {
    packageId,
    version,
    sha256,
    regions: cleanList(raw.regions),
    periods: cleanList(raw.periods),
    counts: cleanCounts(raw.counts),
    synthetic: typeof raw.synthetic === "boolean" ? raw.synthetic : null,
    recordedAt,
    source,
  };
}

/** Urai riwayat dari JSON tersimpan (string) atau nilai mentah; entri tak sah dilaporkan & dibuang. */
export function parseCatalogHistory(raw: unknown): { history: CatalogHistory; errors: string[] } {
  const errors: string[] = [];
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw) as unknown;
    } catch (e) {
      return { history: emptyCatalogHistory(), errors: [`JSON riwayat tidak valid: ${e instanceof Error ? e.message : String(e)}`] };
    }
  }
  if (!isObj(value)) return { history: emptyCatalogHistory(), errors: ["Riwayat bukan objek JSON"] };
  if (value.format !== CATALOG_HISTORY_FORMAT) {
    return { history: emptyCatalogHistory(), errors: [`Format riwayat "${String(value.format ?? "")}" tidak didukung (wajib ${CATALOG_HISTORY_FORMAT})`] };
  }
  if (!Array.isArray(value.entries)) return { history: emptyCatalogHistory(), errors: ["Riwayat tidak memiliki daftar entries"] };
  const entries: CatalogVersionEntry[] = [];
  value.entries.slice(0, CATALOG_HISTORY_LIMIT * 4).forEach((rawEntry, i) => {
    const entry = cleanHistoryEntry(rawEntry);
    if (!entry) { errors.push(`Entri riwayat #${i + 1} tidak sah — dibuang`); return; }
    entries.push(entry);
  });
  const merged = mergeHistoryEntries(emptyCatalogHistory(), entries);
  if (merged.entries.length < entries.length) errors.push("Entri ganda pada riwayat digabung");
  return { history: merged, errors };
}

/** Serialisasi kanonis riwayat (hanya bidang yang dikenal; tidak menyertakan path/rahasia). */
export function serializeCatalogHistory(history: CatalogHistory): string {
  const entries = history.entries
    .map((e) => cleanHistoryEntry(e))
    .filter((e): e is CatalogVersionEntry => e !== null)
    .slice(0, CATALOG_HISTORY_LIMIT);
  return JSON.stringify({ format: CATALOG_HISTORY_FORMAT, entries });
}

function mergeSameEntry(old: CatalogVersionEntry, inc: CatalogVersionEntry): CatalogVersionEntry {
  const counts: Record<string, number> = { ...(old.counts ?? {}) };
  for (const [k, v] of Object.entries(inc.counts ?? {})) counts[k] = v;
  return {
    packageId: old.packageId,
    version: old.version,
    sha256: old.sha256 ?? inc.sha256,
    regions: old.regions.length ? old.regions : inc.regions,
    periods: old.periods.length ? old.periods : inc.periods,
    counts: Object.keys(counts).length ? counts : null,
    synthetic: inc.synthetic ?? old.synthetic,
    recordedAt: old.recordedAt, // idempoten: pencatatan pertama dipertahankan
    source: SOURCE_RANK[inc.source] > SOURCE_RANK[old.source] ? inc.source : old.source,
  };
}

/**
 * Gabungkan entri baru ke riwayat: identitas = ID+versi+SHA. Entri tanpa SHA
 * ditingkatkan oleh entri ber-SHA yang sama, dan data wilayah/periode lama tidak
 * pernah dihapus. Urut terbaru dulu, dibatasi `limit`.
 */
export function mergeHistoryEntries(
  history: CatalogHistory,
  incoming: readonly CatalogVersionEntry[],
  limit: number = CATALOG_HISTORY_LIMIT,
): CatalogHistory {
  const entries = history.entries.map((e) => ({ ...e, regions: [...e.regions], periods: [...e.periods], counts: e.counts ? { ...e.counts } : null }));
  for (const raw of incoming) {
    const inc = cleanHistoryEntry(raw);
    if (!inc) continue;
    const exact = entries.findIndex((e) => e.packageId === inc.packageId && e.version === inc.version && (e.sha256 ?? "") === (inc.sha256 ?? ""));
    if (exact >= 0) { entries[exact] = mergeSameEntry(entries[exact], inc); continue; }
    if (inc.sha256) {
      const tanpaSha = entries.findIndex((e) => e.packageId === inc.packageId && e.version === inc.version && e.sha256 === null);
      if (tanpaSha >= 0) { entries[tanpaSha] = mergeSameEntry(entries[tanpaSha], inc); continue; }
    } else {
      // Entri status tanpa SHA tidak boleh menggandakan entri ber-SHA yang sama.
      const known = entries.findIndex((e) => e.packageId === inc.packageId && e.version === inc.version);
      if (known >= 0) { entries[known] = mergeSameEntry(entries[known], inc); continue; }
    }
    entries.push(inc);
  }
  entries.sort((a, b) =>
    b.recordedAt.localeCompare(a.recordedAt)
    || a.packageId.localeCompare(b.packageId)
    || (compareVersionStrings(b.version, a.version) ?? 0),
  );
  return { format: CATALOG_HISTORY_FORMAT, entries: entries.slice(0, Math.max(1, Math.floor(limit))) };
}

/** Catat paket yang terlihat di status native (tanpa SHA; tidak menimpa entri ber-SHA). */
export function historyFromStatus(history: CatalogHistory, status: CatalogStatus | null | undefined, now: string): CatalogHistory {
  if (!status) return history;
  const incoming: CatalogVersionEntry[] = status.packages
    .filter((pkg) => pkg.id.trim() && pkg.version.trim())
    .map((pkg) => ({
      packageId: pkg.id,
      version: pkg.version,
      sha256: null,
      regions: [...(pkg.regions ?? [])],
      periods: [...(pkg.periods ?? [])],
      counts: cleanCounts(pkg.counts),
      synthetic: typeof pkg.synthetic === "boolean" ? pkg.synthetic : null,
      recordedAt: now,
      source: "status",
    }));
  return mergeHistoryEntries(history, incoming);
}

/** Catat kandidat yang sudah divalidasi (SHA nyata; wilayah/periode konteks bila ada). */
export function historyFromCandidate(
  history: CatalogHistory,
  report: CatalogCandidateReport,
  now: string,
  context: { regions?: readonly string[]; periods?: readonly string[] } = {},
): CatalogHistory {
  if (!report.packageId || !report.version) return history;
  return mergeHistoryEntries(history, [{
    packageId: report.packageId,
    version: report.version,
    sha256: report.sha256,
    regions: [...(context.regions ?? [])],
    periods: [...(context.periods ?? [])],
    counts: { ...report.counts },
    synthetic: report.synthetic,
    recordedAt: now,
    source: "validasi",
  }]);
}

/** Catat aktivasi yang benar-benar berhasil (SHA dari hasil native). */
export function historyFromActivation(history: CatalogHistory, result: CatalogActivationResult, now: string): CatalogHistory {
  return mergeHistoryEntries(history, [{
    packageId: result.packageId,
    version: result.version,
    sha256: result.sha256,
    regions: [],
    periods: [],
    counts: { ...result.counts },
    synthetic: null,
    recordedAt: now,
    source: "aktivasi",
  }]);
}

/** Kunci ID+versi paket yang sedang aktif (status tidak membawa SHA). */
export function activeHistoryKeys(status: CatalogStatus | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const pkg of status?.packages ?? []) out.add(`${pkg.id}\u0000${pkg.version}`);
  return out;
}

export type HistoryMatchLevel = "sha" | "identitas" | "tidak";

export interface RestoreMatch {
  level: HistoryMatchLevel;
  entry: CatalogVersionEntry | null;
  reason: string;
}

/** Cocokkan berkas pilihan pengguna (laporan validasi ulang) dengan baris riwayat. */
export function matchRestore(history: CatalogHistory, target: CatalogVersionEntry, report: CatalogCandidateReport): RestoreMatch {
  const sameIdentity = report.packageId === target.packageId && report.version === target.version;
  if (!sameIdentity) {
    return {
      level: "tidak", entry: target,
      reason: `Berkas ${report.packageId ?? "?"} versi ${report.version ?? "?"} bukan paket riwayat ${target.packageId} versi ${target.version}`,
    };
  }
  if (target.sha256 && report.sha256.toLowerCase() === target.sha256.toLowerCase()) {
    return { level: "sha", entry: target, reason: "SHA-256 berkas cocok dengan catatan riwayat" };
  }
  const known = history.entries.find((e) => e.packageId === report.packageId && e.version === report.version && e.sha256 && e.sha256.toLowerCase() === report.sha256.toLowerCase());
  if (known) return { level: "sha", entry: known, reason: "SHA-256 berkas cocok dengan catatan riwayat lain (versi sama)" };
  return {
    level: "identitas", entry: target,
    reason: target.sha256
      ? "ID+versi sama tetapi SHA-256 berkas berbeda dari catatan riwayat"
      : "Catatan riwayat tanpa SHA-256 — hanya identitas yang dapat dicocokkan",
  };
}

/** Gerbang pemulihan: SHA cocok boleh; identitas saja butuh pengakuan eksplisit; tidak cocok ditolak. */
export function restoreGate(match: RestoreMatch, acknowledged: boolean): { allowed: boolean; reason: string } {
  if (match.level === "sha") return { allowed: true, reason: "Berkas terverifikasi cocok dengan riwayat" };
  if (match.level === "identitas") {
    return acknowledged
      ? { allowed: true, reason: "Identitas cocok; perbedaan SHA sudah diakui pengguna" }
      : { allowed: false, reason: `${match.reason} — centang pengakuan sebelum aktivasi` };
  }
  return { allowed: false, reason: match.reason };
}

// ---------- harga proyek vs katalog & penguncian ----------

export type ProjectPriceOrigin = "pin" | "manual" | "katalog" | "override" | "master" | "tidak diketahui";
export type PriceLock = "snapshot" | "manual" | "katalog" | "tidak ada";

export interface ProjectPriceRef {
  resourceId: string;
  value: number | null;
  unit: string;
  origin: ProjectPriceOrigin;
  lock: PriceLock;
  detail: string;
}

const latestTrace = (p: Project | null | undefined, resourceId: string): PriceTrace | null => {
  let best: PriceTrace | null = null;
  for (const t of p?.priceTraces ?? []) {
    if (t?.resourceId !== resourceId) continue;
    // Waktu sama: entri terakhir pada daftar menang (jejak ditulis berurutan).
    if (!best || String(t.decidedAt ?? "").localeCompare(String(best.decidedAt ?? "")) >= 0) best = t;
  }
  return best;
};

/**
 * Harga efektif satu sumber daya untuk TAMPILAN, mengikuti urutan terdokumentasi
 * compute: override proyek (priceOv) > snapshotProyek > harga master × faktor.
 * Tidak menulis apa pun dan bukan pengganti mesin hitung.
 */
export function projectPriceOf(p: Project | null | undefined, resourceId: string): ProjectPriceRef {
  const res = p?.customResources?.find((r) => r.id === resourceId) ?? RES_MAP.get(resourceId);
  const trace = latestTrace(p, resourceId);
  const unit = res?.unit ?? trace?.unit ?? "";
  const ov = p?.priceOv?.[resourceId];
  if (typeof ov === "number" && Number.isFinite(ov)) {
    const origin: ProjectPriceOrigin = trace?.origin === "catalog" ? "katalog" : trace?.origin === "manual" ? "manual" : "override";
    return {
      resourceId, value: ov, unit, origin,
      lock: origin === "katalog" ? "katalog" : "manual",
      detail: origin === "katalog" ? "Harga katalog terapan (bukan pembaruan otomatis)" : origin === "manual" ? "Harga manual proyek" : "Override proyek",
    };
  }
  const pin = snapshotPriceOf(p, resourceId);
  if (typeof pin === "number" && Number.isFinite(pin)) {
    return { resourceId, value: pin, unit, origin: "pin", lock: "snapshot", detail: "Harga beku snapshot proyek (pin)" };
  }
  if (res) {
    const factor = p?.snapshotProyek ? (p.snapshotProyek.faktorSaatPin || 1) : priceBook(p?.info?.priceBookId).factor;
    const value = res.price * factor;
    return {
      resourceId, value: Number.isFinite(value) ? value : null, unit, origin: "master", lock: "tidak ada",
      detail: `Harga master × faktor ${factor}`,
    };
  }
  if (trace) {
    const origin: ProjectPriceOrigin = trace.origin === "pin" ? "pin" : trace.origin === "manual" ? "manual" : "katalog";
    return {
      resourceId, value: Number.isFinite(trace.effectiveAfter) ? trace.effectiveAfter : null, unit, origin,
      lock: origin === "pin" ? "snapshot" : origin === "manual" ? "manual" : "katalog",
      detail: "Dari jejak harga proyek (sumber daya tidak dikenal master)",
    };
  }
  return { resourceId, value: null, unit, origin: "tidak diketahui", lock: "tidak ada", detail: "Tidak ada harga master/override/pin/jejak" };
}

export interface CatalogUnitRange {
  unit: string;
  min: number;
  max: number;
  count: number;
}

/** Rentang harga per satuan untuk wilayah+periode terpilih; OH dan OJ tidak pernah digabung. */
export function catalogRangesFor(
  observations: readonly CatalogObservation[],
  ctx: { region: string; period: string },
): CatalogUnitRange[] {
  const region = ctx.region.trim();
  const period = ctx.period.trim();
  if (!region || !period) return [];
  const byUnit = new Map<string, { min: number; max: number; count: number }>();
  for (const o of observations) {
    if (!o || o.region?.trim() !== region || o.period?.trim() !== period) continue;
    if (!Number.isFinite(o.minPrice) || !Number.isFinite(o.maxPrice)) continue;
    if (o.minPrice < 0 || o.maxPrice < o.minPrice) continue;
    const unit = (o.unit ?? "").trim();
    const cur = byUnit.get(unit) ?? { min: Number.POSITIVE_INFINITY, max: Number.NEGATIVE_INFINITY, count: 0 };
    cur.min = Math.min(cur.min, o.minPrice);
    cur.max = Math.max(cur.max, o.maxPrice);
    cur.count += 1;
    byUnit.set(unit, cur);
  }
  return [...byUnit.entries()]
    .map(([unit, v]) => ({ unit, ...v }))
    .sort((a, b) => a.unit.localeCompare(b.unit));
}

export type PriceCompareStatus = "dalam-rentang" | "di-bawah" | "di-atas" | "beda-satuan" | "tanpa-harga-proyek" | "tanpa-observasi";

export interface PriceComparison {
  status: PriceCompareStatus;
  project: ProjectPriceRef;
  range: CatalogUnitRange | null;
  /** harga proyek − batas katalog (positif = proyek lebih mahal). */
  diffMin: number | null;
  diffMax: number | null;
  reason: string;
}

const sameUnit = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Bandingkan harga proyek dengan rentang katalog pada wilayah/periode yang sama. */
export function compareCatalogToProject(
  p: Project | null | undefined,
  resourceId: string,
  observations: readonly CatalogObservation[],
  ctx: { region: string; period: string },
): PriceComparison {
  const project = projectPriceOf(p, resourceId);
  const ranges = catalogRangesFor(observations, ctx);
  const base = { project, range: null as CatalogUnitRange | null, diffMin: null as number | null, diffMax: null as number | null };
  if (!ranges.length) {
    return { ...base, status: "tanpa-observasi", reason: `Tidak ada observasi untuk ${ctx.region || "wilayah belum dipilih"} · ${ctx.period || "periode belum dipilih"}` };
  }
  const range = ranges.find((r) => sameUnit(r.unit, project.unit)) ?? (ranges.length === 1 ? ranges[0] : null);
  if (!range) {
    return { ...base, status: "beda-satuan", reason: `Satuan katalog (${ranges.map((r) => r.unit).join(", ")}) tidak cocok dengan satuan proyek (${project.unit || "?"})` };
  }
  if (project.value === null || !Number.isFinite(project.value) || project.value <= 0) {
    return { ...base, range, status: "tanpa-harga-proyek", reason: `Harga proyek belum ada/nol (${project.detail})` };
  }
  if (!sameUnit(range.unit, project.unit)) {
    return { ...base, range, status: "beda-satuan", reason: `Satuan berbeda: katalog ${range.unit}, proyek ${project.unit} — tidak dikonversi (OH ≠ OJ)` };
  }
  const diffMin = project.value - range.min;
  const diffMax = project.value - range.max;
  const status: PriceCompareStatus = project.value < range.min ? "di-bawah" : project.value > range.max ? "di-atas" : "dalam-rentang";
  return {
    ...base, range, status, diffMin, diffMax,
    reason: status === "dalam-rentang"
      ? "Harga proyek di dalam rentang katalog"
      : status === "di-bawah"
        ? "Harga proyek di bawah batas bawah katalog"
        : "Harga proyek di atas batas atas katalog",
  };
}

export interface LockSummary {
  pinned: number;
  overridden: number;
  traced: number;
  snapshotAt: string | null;
  datasetId: string | null;
  versiDataset: string | null;
}

/** Ringkasan penguncian snapshot/manual/jejak (tanpa menyalin daftar harga). */
export function lockSummary(p: Project | null | undefined): LockSummary {
  return {
    pinned: p?.snapshotProyek?.hargaEfektif.length ?? 0,
    overridden: Object.keys(p?.priceOv ?? {}).length,
    traced: new Set((p?.priceTraces ?? []).map((t) => t.resourceId)).size,
    snapshotAt: p?.snapshotProyek?.dikunciPada ?? null,
    datasetId: p?.snapshotProyek?.datasetId ?? null,
    versiDataset: p?.snapshotProyek?.versiDatasetDipin ?? null,
  };
}
