// Transaksi harga domain (agen 3 · P0.3 inti + P0.4 domain).
// Kontrak lengkap: koordinasi/api-3.md. Ringkasnya:
// - previewApply: murni, tidak memutasi proyek; menghasilkan PriceChangeSet (atau draf after=null).
// - applyApproved: menolak revisi basi / sidik jari berubah / changeset diubah; sukses = satu
//   proyek baru dengan revision +1 (pemanggil store membungkusnya dalam satu mutate = satu undo).
// Harga katalog/manual disimpan absolut di priceOv, harga pin absolut di snapshotProyek;
// compute.ts dan nextRequest.ts sama-sama memperlakukannya absolut, sehingga faktor buku
// simulasi tidak menggandakan harga katalog dan markup diterapkan sekali oleh mesin yang ada.
import { AHSP_MAP, RES_MAP, priceBook } from "@/data/master";
import { normalizeIdentityText, normalizeIdentityUnit } from "./catalogMatch";
import { compute } from "./compute";
import { buildNextComputeRequest, summaryFromComputeSuccess, type VersionedSummary } from "./nextRequest";
import { computeCanonical, type NextComputeRequest } from "./n3canonical";
import type { Ahsp, PriceTrace, Project, Resource, SnapshotHargaEfektif } from "./types";

export type PriceState = "ready" | "review" | "missing" | "blocked";
export type PriceOrigin = "catalog" | "manual" | "pin";
type ResourceKind = Resource["kind"];

export interface PriceContext {
  catalogVersion: string;
  region?: string;
  period?: string;
  source?: string;
  policy?: string;
}

export interface PriceDecisionInput {
  resourceId?: string;
  /** ID sumber daya proyek tujuan (pemetaan eksplisit; default = resourceId). */
  targetResourceId?: string;
  /** ID sumber daya asal pada katalog/paket (default = resourceId/target). */
  catalogResourceId?: string;
  /** Wajib true bila catalogResourceId berbeda dari target — tanpa pencocokan nama otomatis. */
  mappingExplicit?: boolean;
  rowIds?: string[];
  state?: PriceState;
  reason?: string;
  observationId?: string;
  effective?: number;
  price?: number;
  unit?: string;
  name?: string;
  kind?: ResourceKind;
  /** Spesifikasi yang diklaim keputusan (mis. "OPC 50 kg"); dibandingkan dengan metadata katalog. */
  spec?: string;
  source?: string;
  origin?: PriceOrigin;
  explicit?: boolean;
  at?: string;
  context?: Partial<PriceContext>;
  // Jejak sumber aktual (opsional, disalin apa adanya ke PriceTrace).
  verificationStatus?: string;
  sourceId?: string;
  sourceLocator?: string;
  sourceHash?: string;
  kelas?: string;
  period?: string;
  region?: string;
  edition?: string;
  taxIncluded?: boolean | null;
  shippingIncluded?: boolean | null;
}

export interface PriceDecision {
  resourceId: string;
  catalogResourceId?: string;
  rowIds: string[];
  state: PriceState;
  reason: string;
  observationId?: string;
  effective?: number;
  effectiveBefore: number | null;
  unit?: string;
  name?: string;
  kind?: ResourceKind;
  source?: string;
  origin: PriceOrigin;
  replacedOrigin: "manual" | "pin" | "catalog" | null;
  contextKey: string;
  verificationStatus?: string;
  sourceId?: string;
  sourceLocator?: string;
  sourceHash?: string;
  kelas?: string;
  period?: string;
  region?: string;
  edition?: string;
  taxIncluded?: boolean | null;
  shippingIncluded?: boolean | null;
}

export interface PriceChangeSet {
  projectId: string;
  revision: number;
  catalogVersion: string;
  context: PriceContext;
  decisions: PriceDecision[];
  affectedRowIds: string[];
  /** Baris yang berubah karena harga sumber daya bersifat proyek (priceOv/pin), di luar rowIds keputusan. Panel wajib menampilkannya. */
  outOfScopeRowIds: string[];
  before: number;
  after: number | null;
  complete: boolean;
  fingerprint: string;
  decisionFingerprint: string;
  traces: PriceTrace[];
  /** Definisi AHSP yang harus disalin ke proyek saat apply (dependensi terpilih, offline). */
  analysesToAdd: Ahsp[];
}

export interface PreviewOptions {
  context?: Partial<PriceContext>;
  catalogVersion?: string;
  resources?: { id: string; name?: string; unit?: string; kind?: string; spec?: string }[];
  analyses?: Ahsp[];
  now?: string;
  /** Dukungan batal kooperatif: diperiksa antar-grup; abort melempar AbortError tanpa mutasi. */
  signal?: AbortSignal;
}

export type ApplyRejectCode =
  | "stale-revision"
  | "stale-fingerprint"
  | "tampered-changeset"
  | "project-mismatch"
  | "incomplete"
  | "blocked-decision"
  | "invalid";

export type ApplyResult =
  | { ok: true; project: Project; changeSet: PriceChangeSet }
  | { ok: false; code: ApplyRejectCode; reason: string; project: Project };

export interface ChangeSetVerdict {
  ok: boolean;
  code?: ApplyRejectCode;
  reason?: string;
}

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const isKind = (k: unknown): k is ResourceKind => k === "upah" || k === "bahan" || k === "alat";

export function projectRevision(p: Project): number {
  return typeof p?.revision === "number" && Number.isFinite(p.revision) && p.revision > 0 ? Math.floor(p.revision) : 0;
}

export function contextKeyOf(resourceId: string, ctx: PriceContext, catalogResourceId?: string): string {
  const parts = [resourceId, ctx.catalogVersion ?? "", ctx.region ?? "", ctx.period ?? "", ctx.source ?? "", ctx.policy ?? ""];
  if (catalogResourceId && catalogResourceId !== resourceId) parts.push(`origin:${catalogResourceId}`);
  return parts.join("|");
}

/** Resolusi target proyek vs ID asal katalog untuk satu keputusan (tanpa pencocokan nama). */
export function decisionTargetOf(d: PriceDecisionInput): { targetId: string; originId: string } {
  const targetId = (typeof d.targetResourceId === "string" && d.targetResourceId) || (typeof d.resourceId === "string" ? d.resourceId : "");
  const originId = (typeof d.catalogResourceId === "string" && d.catalogResourceId) || targetId;
  return { targetId, originId };
}

/** Urutan harga efektif proyek: manual (priceOv) > pin (snapshotProyek) > katalog/bawaan (× faktor buku). */
export function currentPriceOrigin(p: Project, resourceId: string): { origin: "manual" | "pin" | "catalog" | "none"; effective?: number } {
  if (!p || !resourceId) return { origin: "none" };
  if (p.priceOv && Object.prototype.hasOwnProperty.call(p.priceOv, resourceId)) {
    return { origin: "manual", effective: p.priceOv[resourceId] };
  }
  const frozen = p.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === resourceId);
  if (frozen) return { origin: "pin", effective: frozen.hargaEfektif };
  const r = p.customResources?.find((x) => x.id === resourceId) ?? RES_MAP.get(resourceId);
  if (!r) return { origin: "none" };
  const book = priceBook(p.info?.priceBookId);
  const factor = p.snapshotProyek ? p.snapshotProyek.faktorSaatPin || book.factor : book.factor;
  return { origin: "catalog", effective: r.price * factor };
}

export function effectiveProjectPrice(p: Project, resourceId: string): number | undefined {
  const cur = currentPriceOrigin(p, resourceId);
  return cur.origin === "none" ? undefined : cur.effective;
}

// ---------- sidik jari deterministik (deteksi perubahan, bukan kriptografi) ----------
function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, "0")}-${s.length}`;
}

function projectFingerprint(p: Project): string {
  return fnv1a(canonical({
    id: p.id,
    revision: projectRevision(p),
    items: (p.items ?? []).map((it) => ({
      id: it.id, type: it.type, level: it.level, ahsp: it.ahsp ?? "", unit: it.unit ?? "",
      qty: it.qty ?? null, price: it.price ?? null, vol: it.vol ?? null,
      // Tabel aktif ikut menentukan total preview: perubahan parameter/
      // referensi tabel setelah preview harus terdeteksi basi, bukan hanya
      // perubahan qty/rincian lama.
      activeVolTableId: it.activeVolTableId ?? null, volTables: it.volTables ?? null,
    })),
    info: { overhead: p.info.overhead || 0, profit: p.info.profit || 0, priceBookId: p.info.priceBookId ?? "" },
    priceOv: p.priceOv ?? null,
    snapshot: (p.snapshotProyek?.hargaEfektif ?? []).map((e) => ({
      resourceId: e.resourceId, hargaEfektif: e.hargaEfektif, satuan: e.satuan, versiDataset: e.versiDataset,
    })),
    customResources: (p.customResources ?? []).map((r) => ({ id: r.id, name: r.name, unit: r.unit, kind: r.kind, price: r.price })),
    customAhsp: (p.customAhsp ?? []).map((a) => ({ code: a.code, unit: a.unit, overhead: a.overhead ?? 0, comps: a.comps })),
  }));
}

/** Penanda isi pin domain (`catalog-pin:<fnv>`); diverifikasi ulang oleh impor (fix-3). Bukan hash kriptografis. */
export function snapshotPinMarker(entries: SnapshotHargaEfektif[]): string {
  return fnv1a(canonical(entries));
}

function computeDecisionFingerprint(cs: Omit<PriceChangeSet, "fingerprint" | "decisionFingerprint">): string {
  return fnv1a(canonical({
    projectId: cs.projectId, revision: cs.revision, catalogVersion: cs.catalogVersion, context: cs.context,
    decisions: cs.decisions, affectedRowIds: cs.affectedRowIds, before: cs.before, after: cs.after,
    complete: cs.complete, traces: cs.traces, analysesToAdd: cs.analysesToAdd,
  }));
}

// ---------- resolusi sumber daya & perluasan baris ----------
interface ResourceInfo { name?: string; unit?: string; kind?: ResourceKind }

function resourceInfoOf(p: Project, d: PriceDecisionInput, opts?: PreviewOptions): ResourceInfo {
  const { targetId, originId } = decisionTargetOf(d);
  const targetOpts = opts?.resources?.find((r) => r.id === targetId);
  const originOpts = originId !== targetId ? opts?.resources?.find((r) => r.id === originId) : undefined;
  const custom = p.customResources?.find((r) => r.id === targetId);
  const builtin = targetId ? RES_MAP.get(targetId) : undefined;
  const kindRaw = d.kind ?? targetOpts?.kind ?? custom?.kind ?? builtin?.kind ?? originOpts?.kind;
  return {
    name: d.name ?? custom?.name ?? builtin?.name ?? targetOpts?.name ?? originOpts?.name,
    unit: d.unit ?? custom?.unit ?? builtin?.unit ?? targetOpts?.unit ?? originOpts?.unit,
    kind: isKind(kindRaw) ? kindRaw : undefined,
  };
}

function knownUnitOf(p: Project, resourceId: string, opts?: PreviewOptions): string | undefined {
  // Otoritas lokal (custom) lebih dulu: metadata katalog tidak boleh menimpa satuan proyek.
  return p.customResources?.find((r) => r.id === resourceId)?.unit
    ?? opts?.resources?.find((r) => r.id === resourceId)?.unit
    ?? RES_MAP.get(resourceId)?.unit;
}

/**
 * Identitas yang DIKLAIM keputusan (nama/jenis/satuan/spesifikasi eksplisit) harus cocok
 * dengan identitas EFEKTIF untuk ID target: sumber daya proyek (custom) yang menimpa master
 * pada ID yang sama, atau master bila proyek tidak menimpanya. Master ber-ID sama adalah
 * asal-usul (lineage), bukan identitas tandingan: nama proyek boleh berbeda asalkan bukan
 * identitas master lain (aturan alias yang sama dengan universalHsd). Metadata katalog
 * untuk ID yang sama ikut diperiksa (spesifikasi hanya ada di sana). Normalisasi sempit:
 * beda kapitalisasi dan m3/m³ diterima; titik kode, OH/OJ, jenis dan nama berbeda tetap
 * ditolak. Pemetaan eksplisit dari ID katalog lain membawa identitas ID asal, jadi klaim
 * itu tidak dibandingkan dengan target (target tetap dikunci di buildCandidate).
 */
function decisionIdentityProblem(project: Project, d: PriceDecisionInput, opts?: PreviewOptions): string | null {
  const { targetId: rid, originId } = decisionTargetOf(d);
  if (!rid) return null;
  if (originId !== rid) return null;
  const custom = project.customResources?.find((r) => r.id === rid);
  const master = RES_MAP.get(rid);
  const effective = custom ?? master;
  const authorities: { label: string; r: { name?: string; unit?: string; kind?: string; spec?: string } }[] = [];
  if (effective) authorities.push({ label: custom ? "sumber daya proyek" : "master", r: effective });
  for (const r of opts?.resources ?? []) if (r.id === rid) authorities.push({ label: "katalog", r });
  for (const { label, r } of authorities) {
    if (d.name && r.name && normalizeIdentityText(d.name) !== normalizeIdentityText(r.name)) {
      return `Identitas ${rid} tidak cocok: nama keputusan "${d.name}" ≠ ${label} "${r.name}"`;
    }
    if (d.unit && r.unit && normalizeIdentityUnit(d.unit) !== normalizeIdentityUnit(r.unit)) {
      return `Identitas ${rid} tidak cocok: satuan keputusan "${d.unit}" ≠ ${label} "${r.unit}"`;
    }
    if (d.kind && r.kind && d.kind !== r.kind) {
      return `Identitas ${rid} tidak cocok: jenis keputusan "${d.kind}" ≠ ${label} "${r.kind}"`;
    }
    // Spesifikasi pustaka tertanam adalah uraian bebas, bukan identitas katalog: hanya spesifikasi katalog/proyek yang dibandingkan.
    if (d.spec && r.spec && RES_MAP.get(rid) !== r && normalizeIdentityText(d.spec) !== normalizeIdentityText(r.spec)) {
      return `Identitas ${rid} tidak cocok: spesifikasi keputusan "${d.spec}" ≠ ${label} "${r.spec}"`;
    }
  }
  return null;
}

function itemIdsForToken(p: Project, token: string): string[] {
  const idx = p.items.findIndex((it) => it.id === token);
  if (idx < 0) return p.items.filter((it) => it.ahsp === token).map((it) => it.id);
  const head = p.items[idx];
  if (head.type !== "group") return [head.id];
  const out: string[] = [];
  for (let j = idx + 1; j < p.items.length && p.items[j].level > head.level; j++) {
    if (p.items[j].type === "item") out.push(p.items[j].id);
  }
  return out;
}

function expandRowIds(p: Project, tokens: string[] | undefined, selection: Set<string>): string[] {
  const wanted = new Set<string>();
  for (const t of tokens ?? []) for (const id of itemIdsForToken(p, t)) wanted.add(id);
  return p.items.filter((it) => wanted.has(it.id) && (!selection.size || selection.has(it.id))).map((it) => it.id);
}

function analysisDefinitionOf(p: Project, code: string, opts?: PreviewOptions): Ahsp | undefined {
  return p.customAhsp?.find((a) => a.code === code) ?? opts?.analyses?.find((a) => a.code === code) ?? AHSP_MAP.get(code);
}

// ---------- pembangunan kandidat (dipakai preview untuk after, dan apply untuk hasil) ----------
function buildCandidate(
  p: Project,
  decisions: PriceDecision[],
  traces: PriceTrace[],
  analysesToAdd: Ahsp[],
  decidedAtByResource: Map<string, string>,
  catalogVersion = "",
): Project {
  const priceOv: Record<string, number> = { ...(p.priceOv ?? {}) };
  let snapshot = p.snapshotProyek ? { ...p.snapshotProyek, hargaEfektif: [...p.snapshotProyek.hargaEfektif] } : undefined;
  let pinTouched = false;
  const customResources: Resource[] = p.customResources ? [...p.customResources] : [];
  const book = priceBook(p.info?.priceBookId);
  for (const d of decisions) {
    if (d.state !== "ready" || !positive(d.effective)) continue;
    const eff = d.effective;
    if (d.origin === "pin") {
      pinTouched = true;
      delete priceOv[d.resourceId];
      const version = snapshot?.versiDatasetDipin || catalogVersion;
      const entry = {
        resourceId: d.resourceId,
        // Snapshot proyek adalah satu dataset: entri baru mengikuti identitas snapshot lama bila ada.
        datasetId: snapshot?.datasetId || d.source || p.info.sumberHarga || "katalog-lokal",
        versiDataset: version,
        satuan: d.unit ?? "",
        hargaDasarSaatPin: eff,
        faktorSaatPin: 1,
        hargaEfektif: eff,
        statusVerifikasiSaatPin: "terpin-proyek",
      };
      if (!snapshot) {
        snapshot = {
          datasetId: entry.datasetId, versiDatasetDipin: catalogVersion, priceBookId: book.id,
          faktorSaatPin: book.factor, schemaVersion: "6", hargaEfektif: [],
          dikunciPada: decidedAtByResource.get(d.resourceId) ?? "",
          hashSnapshot: "",
        };
      }
      const idx = snapshot.hargaEfektif.findIndex((e) => e.resourceId === d.resourceId);
      if (idx >= 0) snapshot.hargaEfektif[idx] = entry; else snapshot.hargaEfektif.push(entry);
    } else {
      priceOv[d.resourceId] = eff;
    }
    const idx = customResources.findIndex((r) => r.id === d.resourceId);
    // Identitas tidak pernah ditulis dari keputusan bila ID sudah dikenal: master/custom
    // yang ada adalah otoritas, sehingga L01 Pekerja tidak dapat berubah menjadi Mandor.
    const existing = customResources[idx] ?? RES_MAP.get(d.resourceId);
    const copy: Resource = {
      id: d.resourceId,
      name: existing?.name ?? d.name ?? d.resourceId,
      unit: existing?.unit ?? d.unit ?? "",
      kind: existing?.kind ?? d.kind ?? "bahan",
      price: eff,
      ...(d.source ? { source: d.source } : existing?.source ? { source: existing.source } : {}),
    };
    if (idx >= 0) customResources[idx] = copy; else customResources.push(copy);
  }
  const customAhsp: Ahsp[] = p.customAhsp ? [...p.customAhsp] : [];
  for (const a of analysesToAdd) {
    if (!customAhsp.some((x) => x.code === a.code)) customAhsp.push(structuredClone(a));
  }
  if (snapshot && pinTouched) {
    // Penanda non-kriptografis agar pin bertahan pada impor (validateImported mensyaratkan hash terisi).
    snapshot = { ...snapshot, hashSnapshot: `catalog-pin:${snapshotPinMarker(snapshot.hargaEfektif)}` };
  }
  return {
    ...p,
    priceOv: p.priceOv ? priceOv : Object.keys(priceOv).length ? priceOv : undefined,
    snapshotProyek: snapshot,
    customResources: customResources.length ? customResources : p.customResources,
    customAhsp: customAhsp.length ? customAhsp : p.customAhsp,
    priceTraces: [...(p.priceTraces ?? []), ...traces],
    revision: projectRevision(p) + 1,
  };
}

// ---------- preview ----------
export function previewApply(project: Project, selection: string[], decisions: PriceDecisionInput[], opts: PreviewOptions = {}): PriceChangeSet {
  const throwIfAborted = () => {
    if (opts.signal?.aborted) throw new DOMException("Pratinjau dibatalkan", "AbortError");
  };
  throwIfAborted();
  if (!project || typeof project !== "object" || !project.id) throw new TypeError("previewApply: project dengan id wajib diberikan");
  const context: PriceContext = {
    catalogVersion: opts.catalogVersion ?? opts.context?.catalogVersion ?? "",
    region: opts.context?.region,
    period: opts.context?.period,
    source: opts.context?.source,
    policy: opts.context?.policy,
  };
  const sel = new Set<string>();
  for (const t of selection ?? []) for (const id of itemIdsForToken(project, t)) sel.add(id);

  interface Group { inputs: PriceDecisionInput[]; ctx: PriceContext; tokens: string[] }
  const groups = new Map<string, Group>();
  const ctxByKey = new Map<string, PriceContext>();
  const order: string[] = [];
  for (const d of decisions ?? []) {
    const { targetId: rid, originId } = decisionTargetOf(d);
    const ctx: PriceContext = { ...context, ...(d.context ?? {}) };
    if (d.context?.catalogVersion === undefined && opts.catalogVersion) ctx.catalogVersion = opts.catalogVersion;
    const key = contextKeyOf(rid, ctx, originId);
    let g = groups.get(key);
    if (!g) { g = { inputs: [], ctx, tokens: [] }; groups.set(key, g); ctxByKey.set(key, ctx); order.push(key); }
    g.inputs.push(d);
    for (const t of d.rowIds ?? []) g.tokens.push(t);
  }

  const normalized: PriceDecision[] = [];
  const decidedAt = new Map<string, string>();
  for (const key of order) {
    throwIfAborted();
    const g = groups.get(key)!;
    const first = g.inputs[0];
    const { targetId: rid, originId } = decisionTargetOf(first);
    const rowIds = expandRowIds(project, g.tokens, sel);
    if (!rowIds.length) continue; // di luar cakupan pilihan: bukan bagian changeset ini

    const effOf = (d: PriceDecisionInput) => (d.effective !== undefined ? d.effective : d.price);
    const sigOf = (d: PriceDecisionInput) => {
      const inf = resourceInfoOf(project, d, opts);
      return canonical({
        o: d.origin ?? "catalog", s: d.state ?? "ready",
        e: effOf(d) === undefined ? null : effOf(d),
        u: inf.unit ?? "", k: inf.kind ?? "", v: d.verificationStatus ?? "",
      });
    };
    const conflict = new Set(g.inputs.map(sigOf)).size > 1;
    const explicit = g.inputs.some((d) => d.explicit === true);
    const origin: PriceOrigin = first.origin ?? "catalog";
    const effective = effOf(first);
    const cur = currentPriceOrigin(project, rid);
    const effBefore = cur.effective !== undefined && Number.isFinite(cur.effective) ? cur.effective : null;
    const replaced: PriceDecision["replacedOrigin"] =
      cur.origin === "none" ? null : cur.origin;
    const info = resourceInfoOf(project, first, opts);
    const base: PriceDecision = {
      resourceId: rid, rowIds, state: "blocked", reason: "",
      effectiveBefore: effBefore, unit: info.unit, name: info.name,
      kind: info.kind ?? (isKind(first.kind) ? first.kind : undefined),
      source: first.source ?? g.ctx.source, origin, replacedOrigin: replaced, contextKey: key,
    };
    if (first.observationId) base.observationId = first.observationId;
    if (originId && originId !== rid) base.catalogResourceId = originId;
    if (first.verificationStatus !== undefined) base.verificationStatus = first.verificationStatus;
    if (first.sourceId) base.sourceId = first.sourceId;
    if (first.sourceLocator) base.sourceLocator = first.sourceLocator;
    if (first.sourceHash) base.sourceHash = first.sourceHash;
    if (first.kelas) base.kelas = first.kelas;
    const tracePeriod = first.period ?? g.ctx.period;
    if (tracePeriod) base.period = tracePeriod;
    const traceRegion = first.region ?? g.ctx.region;
    if (traceRegion) base.region = traceRegion;
    if (first.edition) base.edition = first.edition;
    if (first.taxIncluded !== undefined) base.taxIncluded = first.taxIncluded;
    if (first.shippingIncluded !== undefined) base.shippingIncluded = first.shippingIncluded;
    const at = first.at ?? opts.now ?? "";
    if (at) decidedAt.set(rid, at);

    if (!rid) { base.reason = "Sumber daya belum ditentukan"; normalized.push(base); continue; }
    if (conflict) { base.reason = "Keputusan bertentangan untuk konteks yang sama"; normalized.push(base); continue; }
    const optMatches = (opts.resources ?? []).filter((r) => r.id === rid);
    const originMatches = originId !== rid ? (opts.resources ?? []).filter((r) => r.id === originId) : optMatches;
    if (new Set(optMatches.map((r) => canonical({ u: r.unit ?? "", s: r.spec ?? "", n: r.name ?? "", k: r.kind ?? "" }))).size > 1
      || new Set(originMatches.map((r) => canonical({ u: r.unit ?? "", s: r.spec ?? "", n: r.name ?? "", k: r.kind ?? "" }))).size > 1) {
      base.reason = "Identitas katalog ganda untuk sumber daya yang sama (satuan/spesifikasi berbeda)";
      normalized.push(base); continue;
    }
    // Gerbang aktual-1: pemetaan wajib eksplisit, verifikasi katalog, sumber & versi cocok.
    if (originId && originId !== rid && !g.inputs.some((d) => d.mappingExplicit === true)) {
      base.reason = `Pemetaan ID asal "${originId}" ke sumber daya proyek "${rid}" wajib eksplisit (mappingExplicit) — nama serupa tidak dipakai`;
      normalized.push(base); continue;
    }
    if (origin === "catalog" && first.verificationStatus !== undefined && first.verificationStatus !== "verified") {
      base.reason = `Keputusan katalog belum terverifikasi (status "${first.verificationStatus}") — hanya baca, tidak diterapkan`;
      normalized.push(base); continue;
    }
    if (first.source && g.ctx.source && first.source !== g.ctx.source) {
      base.reason = `Sumber keputusan "${first.source}" tidak cocok dengan konteks sumber "${g.ctx.source}"`;
      normalized.push(base); continue;
    }
    if (opts.catalogVersion && first.context?.catalogVersion && first.context.catalogVersion !== opts.catalogVersion) {
      base.reason = `Versi katalog keputusan "${first.context.catalogVersion}" tidak cocok dengan versi konteks "${opts.catalogVersion}"`;
      normalized.push(base); continue;
    }
    const identityProblem = decisionIdentityProblem(project, first, opts);
    if (identityProblem) {
      base.reason = identityProblem;
      normalized.push(base);
      continue;
    }
    const inState = first.state ?? "ready";
    if (inState !== "ready") {
      base.state = inState;
      base.reason = first.reason ?? ({ review: "Perlu diperiksa", missing: "Belum ada harga", blocked: "Terblokir" } as const)[inState];
      if (positive(effective)) base.effective = effective;
      normalized.push(base); continue;
    }
    if (!positive(effective)) { base.reason = "Harga efektif tidak sah atau belum diisi"; normalized.push(base); continue; }
    base.effective = effective;
    const knownUnit = knownUnitOf(project, rid, opts);
    if (!info.unit && !knownUnit) { base.reason = "Sumber daya tidak dikenal — satuan belum tersedia untuk disimpan offline"; normalized.push(base); continue; }
    if (info.unit && knownUnit && normalizeIdentityUnit(info.unit) !== normalizeIdentityUnit(knownUnit)) { base.reason = "Satuan berbeda dari sumber daya"; normalized.push(base); continue; }
    if (origin === "pin" && project.snapshotProyek) {
      const snap = project.snapshotProyek;
      if (g.ctx.catalogVersion && snap.versiDatasetDipin && g.ctx.catalogVersion !== snap.versiDatasetDipin) {
        base.reason = `Edisi pin berbeda: keputusan ${g.ctx.catalogVersion}, snapshot proyek ${snap.versiDatasetDipin}`;
        normalized.push(base); continue;
      }
      const existingPin = snap.hargaEfektif.find((e) => e.resourceId === rid);
      if (existingPin?.satuan && info.unit && existingPin.satuan !== info.unit) {
        base.reason = "Satuan pin berbeda dari pin proyek yang ada";
        normalized.push(base); continue;
      }
    }
    if ((cur.origin === "manual" || cur.origin === "pin") && effective !== cur.effective && !explicit) {
      base.reason = cur.origin === "manual"
        ? "Harga manual dipertahankan — perlu pilihan eksplisit untuk mengganti"
        : "Harga terkunci dipertahankan — perlu pilihan eksplisit untuk mengganti";
      normalized.push(base); continue;
    }
    base.state = "ready";
    base.reason = first.reason ?? (origin === "manual" ? "Manual" : origin === "pin" ? "Terkunci" : "Harga wilayah");
    normalized.push(base);
  }

  // Analisis baris terdampak harus tersedia untuk salinan offline, selain itu blocked.
  const affected = new Set<string>();
  for (const d of normalized) for (const id of d.rowIds) affected.add(id);
  const analysesToAdd: Ahsp[] = [];
  const seenCodes = new Set<string>();
  for (const it of project.items) {
    if (!affected.has(it.id) || !it.ahsp || seenCodes.has(it.ahsp)) continue;
    seenCodes.add(it.ahsp);
    const def = analysisDefinitionOf(project, it.ahsp, opts);
    if (!def) {
      for (const d of normalized) {
        if (d.state === "ready" && d.rowIds.includes(it.id)) {
          d.state = "blocked";
          d.reason = `Analisis ${it.ahsp} tidak tersedia untuk disimpan offline`;
        }
      }
    } else if (!project.customAhsp?.some((a) => a.code === it.ahsp)) {
      analysesToAdd.push(structuredClone(def));
    }
  }

  const traces: PriceTrace[] = normalized.filter((d) => d.state === "ready").map((d) => ({
    resourceId: d.resourceId,
    ...(d.catalogResourceId ? { catalogResourceId: d.catalogResourceId } : {}),
    ...(d.observationId ? { observationId: d.observationId } : {}),
    ...(d.source ? { source: d.source } : {}),
    ...(d.sourceId ? { sourceId: d.sourceId } : {}),
    ...(d.sourceLocator ? { sourceLocator: d.sourceLocator } : {}),
    ...(d.sourceHash ? { sourceHash: d.sourceHash } : {}),
    ...(d.kelas ? { kelas: d.kelas } : {}),
    ...(d.period ? { period: d.period } : {}),
    ...(d.region ? { region: d.region } : {}),
    ...(d.edition ? { edition: d.edition } : {}),
    ...(d.taxIncluded !== undefined ? { taxIncluded: d.taxIncluded } : {}),
    ...(d.shippingIncluded !== undefined ? { shippingIncluded: d.shippingIncluded } : {}),
    ...(d.verificationStatus !== undefined ? { verificationStatus: d.verificationStatus } : {}),
    catalogVersion: ctxByKey.get(d.contextKey)?.catalogVersion ?? context.catalogVersion,
    unit: d.unit ?? "",
    effectiveBefore: d.effectiveBefore,
    effectiveAfter: d.effective!,
    origin: d.origin,
    replacedOrigin: d.replacedOrigin,
    reason: d.reason,
    decidedAt: decidedAt.get(d.resourceId) ?? opts.now ?? "",
    rowIds: [...d.rowIds],
  }));

  const beforeComputed = compute(project);
  const before = beforeComputed.total;
  let complete = normalized.length > 0 && normalized.every((d) => d.state === "ready");
  let after: number | null = null;
  let affectedRowIds = project.items.filter((it) => affected.has(it.id)).map((it) => it.id);
  let outOfScopeRowIds: string[] = [];
  if (complete) {
    throwIfAborted();
    const candidate = buildCandidate(project, normalized, [], analysesToAdd, decidedAt, context.catalogVersion);
    const cc = compute(candidate);
    const badRow = [...affected].some((id) => (cc.byId.get(id)?.issues ?? []).some((i) => i.sev === "error"));
    // Total "after" tidak boleh diterbitkan dari kandidat yang volumenya
    // tak sah: builder DTO menandai rincian tak valid / keluaran tabel tak
    // lengkap sebagai error, dan jalur legacy menghasilkan total tak hingga
    // untuk volume semacam itu. Keduanya menahan changeset (draf tetap aman).
    let candidateBuilderError = false;
    try {
      candidateBuilderError = buildNextComputeRequest(candidate).builderIssues.some((i) => i.sev === "error");
    } catch {
      candidateBuilderError = false;
    }
    if (badRow || !Number.isFinite(cc.total) || candidateBuilderError) complete = false;
    else {
      after = cc.total;
      // priceOv/pin bersifat proyek untuk sumber daya itu: baris lain yang memakai sumber
      // daya sama ikut berubah. Laporkan apa adanya (termasuk di luar cakupan pilihan),
      // jangan menyembunyikan dampak di balik affectedRowIds yang hanya berisi pilihan.
      const actualChanged = project.items.flatMap((it) => {
        if (it.type !== "item") return [];
        const oldRow = beforeComputed.byId.get(it.id);
        const newRow = cc.byId.get(it.id);
        if (!oldRow || !newRow) return [];
        return oldRow.price !== newRow.price || oldRow.totalDirect !== newRow.totalDirect || oldRow.total !== newRow.total ? [it.id] : [];
      });
      if (actualChanged.length) affectedRowIds = actualChanged;
      outOfScopeRowIds = actualChanged.filter((id) => !affected.has(id));
      const changedSet = new Set(actualChanged);
      for (const trace of traces) {
        const scope = new Set(trace.rowIds);
        trace.rowIds = candidate.items.flatMap((it) => {
          if (!it.ahsp) return [];
          const def = analysisDefinitionOf(candidate, it.ahsp, opts);
          const uses = def?.comps.some(([cid, coef]) => cid === trace.resourceId && coef > 0) ?? false;
          return uses && (scope.has(it.id) || changedSet.has(it.id)) ? [it.id] : [];
        });
        if (trace.rowIds.length) scope.forEach((id) => { if (!trace.rowIds.includes(id)) trace.rowIds.push(id); });
      }
    }
  }

  const partial: Omit<PriceChangeSet, "fingerprint" | "decisionFingerprint"> = {
    projectId: project.id,
    revision: projectRevision(project),
    catalogVersion: context.catalogVersion,
    context,
    decisions: normalized,
    affectedRowIds,
    outOfScopeRowIds,
    before,
    after,
    complete,
    traces,
    analysesToAdd,
  };
  return {
    ...partial,
    fingerprint: projectFingerprint(project),
    decisionFingerprint: computeDecisionFingerprint(partial),
  };
}

// ---------- validasi & penerapan ----------
export function validateChangeSet(project: Project, changeSet: PriceChangeSet): ChangeSetVerdict {
  if (!project || !changeSet || typeof changeSet !== "object") return { ok: false, code: "invalid", reason: "Proyek atau changeset tidak sah" };
  if (changeSet.projectId !== project.id) return { ok: false, code: "project-mismatch", reason: "Changeset bukan milik proyek ini" };
  if (changeSet.revision !== projectRevision(project)) {
    return { ok: false, code: "stale-revision", reason: `Revisi basi: changeset pada revisi ${changeSet.revision}, proyek kini ${projectRevision(project)} — hitung ulang pratinjau` };
  }
  if (changeSet.fingerprint !== projectFingerprint(project)) {
    return { ok: false, code: "stale-fingerprint", reason: "Proyek berubah sejak pratinjau — hitung ulang dan minta persetujuan atas selisih baru" };
  }
  const { fingerprint: _f, decisionFingerprint, ...rest } = changeSet;
  void _f;
  if (!decisionFingerprint || computeDecisionFingerprint(rest) !== decisionFingerprint) {
    return { ok: false, code: "tampered-changeset", reason: "Isi changeset tidak sama dengan hasil pratinjau — hitung ulang pratinjau" };
  }
  return { ok: true };
}

export function applyApproved(project: Project, changeSet: PriceChangeSet): ApplyResult {
  const v = validateChangeSet(project, changeSet);
  if (!v.ok) return { ok: false, code: v.code ?? "invalid", reason: v.reason ?? "Changeset ditolak", project };
  if (!changeSet.decisions?.length) return { ok: false, code: "invalid", reason: "Tidak ada keputusan untuk diterapkan", project };
  const notReady = changeSet.decisions.find((d) => d.state !== "ready");
  if (notReady) return { ok: false, code: "blocked-decision", reason: `Keputusan ${notReady.resourceId || "-"} belum siap (${notReady.state}): ${notReady.reason}`, project };
  if (!changeSet.complete || changeSet.after === null) {
    return { ok: false, code: "incomplete", reason: "Pratinjau belum lengkap — tidak diterapkan sebagai final", project };
  }
  const decidedAt = new Map<string, string>();
  for (const t of changeSet.traces ?? []) decidedAt.set(t.resourceId, t.decidedAt);
  const candidate = buildCandidate(project, changeSet.decisions, changeSet.traces ?? [], changeSet.analysesToAdd ?? [], decidedAt, changeSet.catalogVersion ?? "");
  return { ok: true, project: candidate, changeSet };
}

export interface CanonicalTotals {
  revision: number;
  fingerprint: string;
  summary: VersionedSummary;
  byId: Map<string, { qty: number; hsp: number; amount: number; componentDirect: number }>;
  markupPct: number;
  request: NextComputeRequest;
  needs: { code: string; qty: number; unitPrice: number; amount: number }[];
  /** Masalah builder DTO (non-error saja mencapai titik ini) — dibawa apa adanya, tidak dibuang. */
  builderIssues?: { id: string; sev: "error" | "warn" | "info"; code: string; msg: string }[];
}

/**
 * U03: total kanonis dari SATU snapshot DTO pada revisi proyek ini — baris dan ringkasan
 * selalu berasal dari run yang sama (tidak ada komponen lintas revisi). Obyek proyek
 * bersifat immutable per transaksi, jadi snapshot lama tetap menghasilkan total lamanya.
 * Null bila DTO kanonis tidak dapat dibangun/dihitung — termasuk bila builder
 * melaporkan volume tak sah (error), karena total atas rincian yang tersisa
 * adalah total sebagian, bukan kanonis (pemanggil fallback jujur).
 */
const totalsCache = new WeakMap<Project, CanonicalTotals>();

export function canonicalTotalsForRevision(p: Project): CanonicalTotals | null {
  // Cache per identitas obyek proyek (transaksi selalu membuat obyek baru — asumsi yang
  // sama dengan memo compute()): panggilan ulang pada snapshot yang sama tidak menghitung ulang.
  const hit = totalsCache.get(p);
  if (hit) return hit;
  try {
    const { request, builderIssues } = buildNextComputeRequest(p);
    // Builder menandai volume tak sah (rincian kosong/tidak sah dibuang,
    // keluaran tabel tak lengkap tidak diterbitkan) sebagai error: total
    // atas subset yang tersisa adalah total sebagian dan tidak boleh tampil
    // sebagai total kanonis/gabungan Multi-RAB. Null = tidak tersedia.
    if (builderIssues.some((i) => i.sev === "error")) return null;
    const res = computeCanonical(request);
    if (!res.ok) return null;
    const result: CanonicalTotals = {
      revision: projectRevision(p),
      fingerprint: projectFingerprint(p),
      summary: summaryFromComputeSuccess(p, res),
      byId: new Map(res.rows.map((r) => [r.id, { qty: r.qty, hsp: r.hsp, amount: r.amount, componentDirect: r.componentDirect }])),
      markupPct: res.direct > 0 ? (res.markupAmount / res.direct) * 100 : (p.info.overhead || 0) + (p.info.profit || 0),
      request,
      needs: res.resourceNeeds.map((n) => ({ code: n.code, qty: n.qty, unitPrice: n.unitPrice, amount: n.amount })),
      ...(builderIssues.length ? { builderIssues } : {}),
    };
    totalsCache.set(p, result);
    return result;
  } catch {
    return null;
  }
}

/** Adapter untuk titik sambung agen 1 `apply?: (p: Project) => Project`: tolak = throw beralasan. */
export function applyApprovedOrThrow(project: Project, changeSet: PriceChangeSet): Project {
  const r = applyApproved(project, changeSet);
  if (!r.ok) throw new Error(`${r.code}: ${r.reason}`);
  return r.project;
}
