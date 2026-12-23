// Adapter snapshot Revit skema 1 → readings (N5 §3/§5, sisi-TS).
// Validator meniru pola lot L04 (disalin semantiknya, bukan impor dari lot):
// kunci 6 segmen "<model_id>/<link|host>/<sumber>/<uid>/<method>/<material>";
// segmen-3 = id dokumen sumber (baris host = model_id, baris tautan = id dokumen
// tautan), segmen-6 = UniqueId material (bukan nama material pada baris).
// `dimensions`/`edges` bernilai null diperlakukan sebagai absen (bentuk
// serialisasi konektor); nilai non-null yang salah bentuk tetap ditolak.
// Baris stale (host maupun tautan) dipertahankan di staleRows sebagai data
// lama dan tidak pernah menjadi bacaan aktif — pola Snapshot.Outdated()
// konektor (semua baris stale) dan sync() R17 yang mengeksklusi baris stale.
// Bacaan hasil validasi tidak pernah membawa `edges` (geometri hanya sesi viewer).
import type { ElFilter, Measure, VolRow, WorkItem } from "../domain/types";
import { hasBbsVolume, planBimSync, type BimProposalInput, type BimSyncPlan } from "./bim";

export const HOST_METHODS = new Set(["area", "exterior", "length", "volume", "count"]);
export const MATERIAL_METHODS = new Set(["material_area", "material_volume", "weight"]);

/** Label jalur browser: workbook SpreadsheetML .xls + tempel TSV, bukan .xlsx biner (N5-T10). */
export const BROWSER_WORKBOOK_LABEL = "SpreadsheetML .xls — bukan .xlsx biner";

export interface SnapshotReading {
  key: string;
  model_id: string;
  uid: string;
  link: string | null;
  /** Segmen-3 kunci: id dokumen sumber (host = model_id snapshot). */
  source: string | null;
  category: string | null;
  type_name: string | null;
  family?: string | null;
  level: string | null;
  material: string | null;
  method: string;
  unit: string;
  /** null = gagal baca → tampil "Periksa", tidak pernah menjadi 0. */
  quantity: number | null;
  displayQuantity: string;
  basis: string | null;
  stale: boolean;
  element_id?: unknown;
  dimensions?: [number, number, number];
}

export interface SnapshotError { index: number | null; key: string | null; message: string }
export interface SnapshotValidation {
  ok: boolean;
  errors: SnapshotError[];
  readings: SnapshotReading[];
  staleRows: SnapshotReading[];
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const strOrNull = (v: unknown): string | null =>
  v == null || String(v) === "" ? null : String(v);

export function quantityLabel(quantity: number | null): string {
  return quantity === null ? "Periksa" : String(quantity);
}

/** Stamp snapshot tampil: kombinasi model_id + timestamp (N5 §3 aturan 5). */
export function snapshotStamp(snapshot: unknown): { model_id: string | null; stamp: string | null } {
  if (!isPlainObject(snapshot)) return { model_id: null, stamp: null };
  return {
    model_id: typeof snapshot.model_id === "string" ? snapshot.model_id : null,
    stamp: typeof snapshot.timestamp === "string" ? snapshot.timestamp : null,
  };
}

export function validateStampRequest(snapshot: unknown, request: unknown): { ok: boolean; errors: SnapshotError[] } {
  const errors: SnapshotError[] = [];
  const err = (message: string) => errors.push({ index: null, key: null, message });
  if (!isPlainObject(snapshot)) err("snapshot harus objek untuk memeriksa stamp");
  else if (!isPlainObject(request)) err("permintaan sorot/pilihan harus objek {model_id, stamp}");
  else {
    if (request.model_id !== snapshot.model_id)
      err(`model_id permintaan "${request.model_id ?? ""}" tidak cocok dengan model_id snapshot "${snapshot.model_id ?? ""}"`);
    if (!isNonEmptyString(request.stamp) || request.stamp !== snapshot.timestamp)
      err(`stamp permintaan "${request.stamp ?? ""}" tidak cocok dengan stamp snapshot "${snapshot.timestamp ?? "tidak ada"}"`);
  }
  return { ok: errors.length === 0, errors };
}

function linkSegmentOf(row: Record<string, unknown>): string {
  return row.link == null || row.link === "" || row.link === "host" ? "host" : String(row.link);
}

/**
 * Validasi snapshot skema 1. Bila ada error, seluruh snapshot ditolak
 * (readings dan staleRows kosong) — pola N5-T02. Baris stale (host/tautan)
 * dipertahankan di staleRows dan tidak pernah menjadi bacaan aktif.
 */
export function validateSnapshot(snapshot: unknown): SnapshotValidation {
  const errors: SnapshotError[] = [];
  const readings: SnapshotReading[] = [];
  const staleRows: SnapshotReading[] = [];
  const fail = (index: number | null, key: string | null, message: string) => errors.push({ index, key, message });

  if (!isPlainObject(snapshot)) {
    fail(null, null, "snapshot harus objek JSON skema 1");
    return { ok: false, errors, readings, staleRows };
  }
  if (snapshot.schema !== 1) fail(null, null, `schema harus 1, diterima ${JSON.stringify(snapshot.schema)}`);
  if (!isNonEmptyString(snapshot.model_id)) fail(null, null, "model_id wajib string tidak kosong (stamp dokumen)");
  if (snapshot.warnings !== undefined && !Array.isArray(snapshot.warnings)) fail(null, null, "warnings harus array");
  if (snapshot.stale !== undefined && typeof snapshot.stale !== "boolean") fail(null, null, "stale snapshot harus boolean");
  if (snapshot.modified !== undefined && typeof snapshot.modified !== "boolean") fail(null, null, "modified harus boolean");
  if (snapshot.timestamp !== undefined && typeof snapshot.timestamp !== "string") fail(null, null, "timestamp harus string");
  if (!Array.isArray(snapshot.rows)) {
    fail(null, null, "rows harus array");
    return { ok: false, errors, readings: [], staleRows: [] };
  }

  const modelId = isNonEmptyString(snapshot.model_id) ? snapshot.model_id : "";
  const seenKeys = new Map<string, number>();
  const segLabels = ["model_id", "link", "sumber", "uid", "method", "material"];

  snapshot.rows.forEach((rawRow, i) => {
    const before = errors.length;
    const key = isPlainObject(rawRow) && typeof rawRow.key === "string" ? rawRow.key : null;
    if (!isPlainObject(rawRow)) {
      fail(i, null, "baris bukan objek");
      return;
    }
    const row = rawRow;
    const errs: string[] = [];
    const check = (cond: boolean, message: string) => { if (!cond) errs.push(message); };

    check(row.uid != null && String(row.uid).trim() !== "", "uid wajib ada");
    const knownMethod = HOST_METHODS.has(String(row.method)) || MATERIAL_METHODS.has(String(row.method));
    check(knownMethod, `method tidak dikenal: ${JSON.stringify(row.method)}`);
    check(isNonEmptyString(row.unit), "unit wajib string tidak kosong");
    if (row.basis !== undefined) check(typeof row.basis === "string", "basis harus string");
    if (row.stale !== undefined) check(typeof row.stale === "boolean", "stale harus boolean");

    if (!("quantity" in row) || row.quantity === undefined) {
      errs.push("quantity wajib ada (null untuk Periksa)");
    } else if (row.quantity !== null) {
      check(
        typeof row.quantity === "number" && Number.isFinite(row.quantity) && row.quantity >= 0,
        `quantity harus finite dan >= 0 atau null (Periksa), diterima ${String(row.quantity)}`,
      );
    }

    const seg = linkSegmentOf(row);
    let sourceSeg: string | null = null;
    // Baris stale dipertahankan sebagai data lama (staleRows di akhir loop),
    // termasuk baris host dari Snapshot.Outdated() — tidak ditolak utuh.

    if (row.dimensions != null) {
      const d = row.dimensions;
      check(
        Array.isArray(d) && d.length === 3 && d.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0),
        "dimensions harus [dx,dy,dz] berupa angka finite >= 0",
      );
    }
    if (row.edges != null) check(Array.isArray(row.edges), "edges harus array (hanya sesi viewer, tidak disimpan)");

    if (typeof row.key !== "string" || row.key === "") {
      errs.push("key wajib string kunci komponen");
    } else {
      const parts = row.key.split("/");
      if (parts.length !== 6) {
        errs.push(`key harus 6 segmen "<model_id>/<link|host>/<sumber>/<uid>/<method>/<material>", diterima ${parts.length} segmen`);
      } else if (parts[0] !== modelId) {
        errs.push(`key milik dokumen lain: segmen model_id "${parts[0]}" != model_id snapshot "${modelId}"`);
      } else {
        sourceSeg = parts[2];
        const mismatch = (label: string, expected: string) =>
          errs.push(`key tidak cocok komponen: segmen ${label} diharapkan "${expected}", diterima "${parts[segLabels.indexOf(label)]}"`);
        if (parts[1] !== seg) mismatch("link", seg);
        if (seg === "host") {
          if (parts[2] !== modelId)
            errs.push(`segmen sumber baris host harus sama dengan model_id snapshot "${modelId}", diterima "${parts[2]}"`);
        } else if (parts[2].trim() === "") {
          errs.push("segmen sumber baris tautan wajib terisi (id dokumen sumber)");
        }
        if (parts[3] !== String(row.uid ?? "")) mismatch("uid", String(row.uid ?? ""));
        if (parts[4] !== String(row.method ?? "")) mismatch("method", String(row.method ?? ""));
        if (MATERIAL_METHODS.has(String(row.method)) && parts[5].trim() === "")
          errs.push(`metode bermaterial "${String(row.method)}" wajib bersegmen material (segmen material kosong)`);
        if (HOST_METHODS.has(String(row.method)) && parts[5] !== "")
          errs.push(`metode host "${String(row.method)}" wajib kosong segmen material, diterima "${parts[5]}"`);
      }
      if (seenKeys.has(row.key)) errs.push(`kunci ganda: "${row.key}" sudah dipakai baris ${seenKeys.get(row.key)! + 1}`);
      else seenKeys.set(row.key, i);
    }

    errs.forEach((m) => fail(i, key, m));
    if (errors.length > before) return;

    const dims = Array.isArray(row.dimensions) ? ([...row.dimensions] as [number, number, number]) : undefined;
    const mapped: SnapshotReading = {
      key: row.key as string,
      model_id: modelId,
      uid: String(row.uid),
      link: seg === "host" ? null : String(row.link),
      source: sourceSeg,
      category: strOrNull(row.category),
      type_name: strOrNull(row.type_name),
      family: strOrNull(row.family),
      level: strOrNull(row.level),
      material: strOrNull(row.material),
      method: String(row.method),
      unit: row.unit as string,
      quantity: row.quantity as number | null,
      displayQuantity: quantityLabel(row.quantity as number | null),
      basis: typeof row.basis === "string" ? row.basis : null,
      stale: row.stale === true,
      ...(row.element_id !== undefined ? { element_id: row.element_id } : {}),
      ...(dims ? { dimensions: dims } : {}),
    };
    (row.stale === true ? staleRows : readings).push(mapped);
  });

  if (errors.length > 0) return { ok: false, errors, readings: [], staleRows: [] };
  return { ok: true, errors, readings, staleRows };
}

/** Salinan dalam tanpa kunci `edges` di kedalaman mana pun (pola simpan R17/N5-T06). */
export function stripGeometryForSave(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripGeometryForSave);
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (k !== "edges") out[k] = stripGeometryForSave(v);
    return out;
  }
  return value;
}

/** Daftar jalur kunci `edges` yang ditemukan (untuk bukti badan tersimpan). */
export function findEdgesPaths(value: unknown, path = "$"): string[] {
  const found: string[] = [];
  if (Array.isArray(value)) value.forEach((v, i) => found.push(...findEdgesPaths(v, `${path}[${i}]`)));
  else if (isPlainObject(value))
    for (const [k, v] of Object.entries(value)) {
      if (k === "edges") found.push(`${path}.edges`);
      else found.push(...findEdgesPaths(v, `${path}.${k}`));
    }
  return found;
}

// ---------- Pemetaan readings → DTO hitung kanonis (n3canonical) ----------

export interface ComputeReading {
  key: string;
  uid: string;
  label: string;
  level: string;
  unit: string;
  /** null = Periksa; pemanggil tidak boleh menjadikannya 0 diam-diam. */
  qty: number | null;
  source: string;
  stale: boolean;
  choice: number;
  dimensions?: [number, number, number];
}

/** choice DTO kanonis ala measure.rs: 0 = belum dipilih, 1 = pakai qty sumber, 2 = pakai calculated dimensi. */
export function toComputeReading(r: SnapshotReading, choiceKind: 0 | 1 | 2 = 0): ComputeReading {
  return {
    key: r.key,
    uid: r.uid,
    label: r.type_name ?? r.category ?? r.uid,
    level: r.level ?? "",
    unit: r.unit,
    qty: r.quantity,
    source: r.source ?? "",
    stale: r.stale,
    choice: choiceKind,
    ...(r.dimensions ? { dimensions: r.dimensions } : {}),
  };
}

// ---------- Penilaian konflik dimensi (N5 §5 langkah 2, N5-T05) ----------

export interface ReadingChoice {
  quantity: number;
  reason: string;
  /** Integer choice measure.rs: 1 = pakai qty sumber, 2 = pakai calculated dimensi. Tanpa kind, quantity pilihan dipakai apa adanya. */
  kind?: 1 | 2;
}
export interface ReadingAssessment {
  status: "ok" | "periksa" | "conflict";
  /** Conflict tanpa pilihan pengguna (pola pending() measure.rs) — menunggu keputusan. */
  pending: boolean;
  /** Integer choice measure.rs untuk DTO: 0 = belum dipilih / tanpa kind. */
  choiceKind: 0 | 1 | 2;
  usedQuantity: number | null;
  sourceQuantity: number | null;
  calculatedQuantity: number | null;
  choiceQuantity: number | null;
  reason: string;
}

/**
 * Kuantitas dimensi mengikuti `Reading.calculated()` di src/measure.rs R17:
 * produk semua dimensi positif (konvensi konektor: area dinding [dx,0,dz],
 * area lantai [dx,dy,0], volume [dx,dy,dz]) — method tidak dipakai.
 * Tanpa dimensi positif → null.
 */
export function choiceQuantityFromDimensions(method: string, dims: readonly number[]): number | null {
  void method;
  if (dims.length !== 3 || !dims.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const positives = dims.filter((n) => n > 0);
  return positives.length ? positives.reduce((a, b) => a * b, 1) : null;
}

/**
 * Penilaian mengikuti src/measure.rs R17 (dicek presesi L60 pada repo N
 * read-only): conflict bila |calculated - qty| > 1e-6 * max(|calculated|, 1);
 * pending = conflict tanpa pilihan; nilai terpakai default = qty sumber,
 * pilihan pengguna (bila diberikan) selalu dipakai dengan alasan tercatat;
 * kind 2 memaksa calculated, kind 1 memaksa qty sumber (pola value()).
 * Opsi relTolerance/absTolerance mempertahankan rumus lama hanya bila
 * pemanggil secara eksplisit memintanya.
 */
export function assessReading(
  reading: Pick<SnapshotReading, "quantity" | "method" | "dimensions">,
  choice?: ReadingChoice,
  opts?: { relTolerance?: number; absTolerance?: number },
): ReadingAssessment {
  const sourceQuantity = reading.quantity;
  const calculatedQuantity = reading.dimensions
    ? choiceQuantityFromDimensions(reading.method, reading.dimensions)
    : null;
  let isConflict = false;
  if (calculatedQuantity !== null && sourceQuantity !== null) {
    const legacy = opts?.relTolerance !== undefined || opts?.absTolerance !== undefined;
    const tol = legacy
      ? Math.max(opts!.absTolerance ?? 0, (opts!.relTolerance ?? 0) * Math.abs(sourceQuantity))
      : 1e-6 * Math.max(Math.abs(calculatedQuantity), 1);
    isConflict = Math.abs(calculatedQuantity - sourceQuantity) > tol;
  }
  if (!choice) {
    if (sourceQuantity === null)
      return { status: "periksa", pending: false, choiceKind: 0, usedQuantity: null, sourceQuantity, calculatedQuantity, choiceQuantity: null, reason: "quantity sumber null — tampil Periksa, menunggu pilihan pengguna" };
    return {
      status: isConflict ? "conflict" : "ok",
      pending: isConflict,
      choiceKind: 0,
      usedQuantity: sourceQuantity,
      sourceQuantity,
      calculatedQuantity,
      choiceQuantity: null,
      reason: isConflict
        ? `konflik dimensi pending: calculated ${calculatedQuantity} berbeda dari sumber ${sourceQuantity} melebihi toleransi R17 — menunggu pilihan pengguna`
        : "nilai sumber dipakai",
    };
  }
  const choiceKind: 0 | 1 | 2 = choice.kind ?? 0;
  const usedQuantity =
    choiceKind === 2 ? (calculatedQuantity ?? choice.quantity)
    : choiceKind === 1 ? (sourceQuantity ?? choice.quantity)
    : choice.quantity;
  return {
    status: isConflict ? "conflict" : "ok",
    pending: false,
    choiceKind,
    usedQuantity,
    sourceQuantity,
    calculatedQuantity,
    choiceQuantity: choice.quantity,
    reason: isConflict
      ? `konflik: pilihan pengguna ${usedQuantity}; calculated ${calculatedQuantity} vs sumber ${sourceQuantity} — alasan: ${choice.reason}`
      : choice.reason,
  };
}

// ---------- Pratinjau QTO dari readings ----------

export interface QtoPreviewRow {
  groupKey: string;
  category: string | null;
  typeName: string | null;
  level: string | null;
  method: string;
  unit: string;
  /** Jumlah elemen/objek — angka terpisah dari besaran, jangan dicampur (N5-T07). */
  elementCount: number;
  /** Jumlah besaran non-null; null bila seluruhnya Periksa. */
  quantity: number | null;
  periksaCount: number;
  measure: Measure | null;
  ahsp: string | null;
  readings: SnapshotReading[];
}

export interface QtoGroupOptions {
  ahspFor?: (category: string, measure: Measure) => string | null;
  measureFor?: (reading: SnapshotReading) => Measure | null | undefined;
}

/** Inferensi besaran domain hanya untuk method yang tak ambigu; selain itu null (pemanggil memutuskan). */
export function defaultMeasureForMethod(method: string): Measure | null {
  if (method === "weight") return "besi";
  if (method === "volume" || method === "material_volume") return "beton";
  return null;
}

export function groupReadingsForQto(readings: SnapshotReading[], opts?: QtoGroupOptions): QtoPreviewRow[] {
  const groups = new Map<string, QtoPreviewRow & { sum: number; nonNull: number }>();
  for (const r of readings) {
    const gk = `${r.category ?? ""}|${r.type_name ?? ""}|${r.level ?? ""}|${r.method}|${r.unit}`;
    let g = groups.get(gk);
    if (!g) {
      const measure = opts?.measureFor?.(r) ?? defaultMeasureForMethod(r.method);
      g = {
        groupKey: gk, category: r.category, typeName: r.type_name, level: r.level,
        method: r.method, unit: r.unit, elementCount: 0, quantity: null, periksaCount: 0,
        measure, ahsp: measure && r.category ? (opts?.ahspFor?.(r.category, measure) ?? null) : null,
        readings: [], sum: 0, nonNull: 0,
      };
      groups.set(gk, g);
    }
    g.elementCount++;
    if (r.quantity === null) g.periksaCount++;
    else { g.sum += r.quantity; g.nonNull++; }
    g.readings.push({ ...r, ...(r.dimensions ? { dimensions: [...r.dimensions] as [number, number, number] } : {}) });
  }
  return [...groups.values()].map(({ sum, nonNull, ...rest }) => ({
    ...rest,
    quantity: nonNull > 0 ? sum : null,
  }));
}

export interface SnapshotProposal extends BimProposalInput {
  quantity: number;
  elementCount: number;
  readingKeys: string[];
}

/**
 * Proposal sinkronisasi hanya dari kelompok yang besaran domainnya terpetakan
 * dan tidak memuat bacaan Periksa — kelompok lain tetap tampil di pratinjau
 * dengan alasan, tidak ditebak diam-diam.
 */
export function readingsToProposals(readings: SnapshotReading[], opts?: QtoGroupOptions): SnapshotProposal[] {
  return groupReadingsForQto(readings, opts)
    .filter((g) => g.measure !== null && g.periksaCount === 0 && g.quantity !== null)
    .map((g) => {
      const f: ElFilter = {
        cat: g.category ?? "",
        type: g.typeName ?? undefined,
        level: g.level ?? undefined,
      };
      return {
        f,
        measure: g.measure as Measure,
        ahsp: g.ahsp ?? "",
        unit: g.unit,
        quantity: g.quantity as number,
        elementCount: g.elementCount,
        readingKeys: g.readings.map((r) => r.key),
      };
    });
}

/** Sinkron update-only: tidak pernah membuat pekerjaan baru (N5-T04). */
export function planUpdateOnlySync<P extends BimProposalInput>(items: WorkItem[], proposals: P[]): BimSyncPlan<P> {
  return planBimSync(items, proposals, "update-only");
}

// ---------- Label sumber per pekerjaan (N5 §5 langkah 6) ----------

/**
 * Satu label sumber aktif per pekerjaan. Mengganti sumber menggantikan volume
 * lama (lihat replaceVolumeSource), tidak menjumlahkan dengan sumber lama.
 */
export function volumeSourceLabel(item: WorkItem, opts?: { snapshotTimestamp?: string | null }): string {
  if (hasBbsVolume(item)) return "BBS";
  const vol = item.vol ?? [];
  if (vol.length) {
    if (vol.every((r) => r.src === "bim"))
      return opts?.snapshotTimestamp ? `Snapshot Revit · ${opts.snapshotTimestamp}` : "Model BIM (snapshot)";
    return "Rincian Volume";
  }
  if (item.qty !== undefined) return "Input langsung";
  return "";
}

/** Ganti sumber volume secara utuh (anti dobel): volume lama dan qty langsung dibuang. */
export function replaceVolumeSource(item: WorkItem, vol: VolRow[]): WorkItem {
  return { ...item, vol, qty: undefined, qtyExpr: undefined };
}

// ---------- Tempelan browser wajib pratinjau (N5-T10) ----------

/** Baris tempelan berstatus error yang belum ditandai lewati memblokir penerapan. */
export function pastePreviewBlockers(analysis: { rows: { n: number; status: string; skip: boolean }[] }): string[] {
  return analysis.rows
    .filter((r) => r.status === "error" && !r.skip)
    .map((r) => `baris ${r.n} berstatus error — perbaiki atau tandai lewati di pratinjau sebelum Terapkan`);
}

// ---------- Validasi-lalu-terapkan untuk panel BIM (L91) ----------

export interface SnapshotApplyResult {
  items: WorkItem[];
  applied: { itemId: string; quantity: number; readingKeys: string[] }[];
  /** Proposal tanpa kandidat — pemanggil (panel) yang menyisipkannya ke bab tujuan. */
  creates: SnapshotProposal[];
  skipped: { reason: string; readingKeys: string[] }[];
  proposals: SnapshotProposal[];
}
export type ValidateAndApplySnapshotResult =
  | { ok: true; validation: SnapshotValidation; result: SnapshotApplyResult }
  | { ok: false; errors: SnapshotError[]; items: WorkItem[] };

/**
 * Satu pintu panel BIM: validasi snapshot skema 1 DULU. Bila gagal, seluruh snapshot
 * ditolak dan array items dikembalikan apa adanya (identitas sama — nol penerapan).
 * Bila sah, bacaan aktif (staleRows dan kelompok Periksa dikecualikan) dipetakan ke
 * proposal QTO dan diterapkan sebagai PENGGANTI sumber volume (replaceVolumeSource),
 * tidak pernah dijumlahkan ke volume lama. Volume manual/BBS tetap terlindungi
 * planBimSync. Pembuatan pekerjaan baru diserahkan ke pemanggil via `creates`.
 */
export function validateAndApplySnapshot(
  snapshot: unknown,
  items: WorkItem[],
  opts?: QtoGroupOptions & { mode?: "update-only" | "upsert" },
): ValidateAndApplySnapshotResult {
  const validation = validateSnapshot(snapshot);
  if (!validation.ok) return { ok: false, errors: validation.errors, items };
  const proposals = readingsToProposals(validation.readings, opts);
  const plan = planBimSync(items, proposals, opts?.mode ?? "upsert");
  const updById = new Map(plan.updates.map((u) => [u.item.id, u.proposal as SnapshotProposal]));
  const nextItems = items.map((item) => {
    const prop = updById.get(item.id);
    if (!prop) return item;
    const replaced = replaceVolumeSource(item, [{
      id: `${item.id}-snap`,
      ket: `Snapshot Revit · ${prop.f.cat} ${prop.f.type ?? ""}`.trim(),
      kind: "n", n: prop.quantity, src: "bim",
    }]);
    return { ...replaced, el: prop.f, measure: prop.measure, unit: prop.unit || item.unit, ahsp: prop.ahsp || item.ahsp };
  });
  return {
    ok: true,
    validation,
    result: {
      items: nextItems,
      applied: plan.updates.map((u) => ({
        itemId: u.item.id,
        quantity: (u.proposal as SnapshotProposal).quantity,
        readingKeys: (u.proposal as SnapshotProposal).readingKeys,
      })),
      creates: plan.creates as SnapshotProposal[],
      skipped: plan.skipped.map((s) => ({
        reason: s.reason,
        readingKeys: (s.proposal as SnapshotProposal).readingKeys ?? [],
      })),
      proposals,
    },
  };
}
