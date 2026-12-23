// Model murni panel Harga Katalog (agen 2 · P0.3). Kontrak: koordinasi/api-2.md + api-3.md.
// Semua fungsi di sini TIDAK memutasi proyek masukan. Transaksi harga adalah milik domain
// agen 3 (previewApply/applyApproved); model ini hanya menyusun keputusan katalog yang jujur,
// menghitung pratinjau tampil (lama→baru per baris), dan mengelompokkan pengecualian bersama.
// Panel membungkus kandidat applyCatalogChoice dalam SATU commitCatalogDecision (satu undo).
import { ahspByCode, ahspCalc, compute, ohpPct, type Computed } from "@/domain/compute";
import {
  applyApproved,
  previewApply,
  type PriceChangeSet,
  type PriceDecisionInput,
} from "@/domain/catalogProject";
import { resolvePrices } from "@/domain/catalogMatch";
import { RES_MAP } from "@/data/master";
import type { Ahsp, Project, Resource } from "@/domain/types";
import {
  toDomainObservation,
  type AnalysisDetail,
  type CatalogObservation,
  type ResourceDetail,
} from "@/adapters/national";

export interface CatalogContext {
  packageId: string;
  version: string;
  region: string;
  period: string;
  source?: string;
  policy?: "min" | "max";
}

export interface ResourceChoicePart {
  resourceId: string;
  name?: string;
  unit: string;
  resourceKind?: string;
  spec?: string;
}

export type CatalogChoice =
  | {
      kind: "resource";
      origin: "catalog" | "manual";
      ctx: CatalogContext;
      resource: ResourceChoicePart;
      effective: number;
      observationId?: string;
      replaceExisting?: boolean;
      reason?: string;
    }
  | { kind: "direct"; effective: number }
  | {
      kind: "analysis";
      ctx: CatalogContext;
      code: string;
      name: string;
      unit: string;
      analysisKind?: string;
      components: {
        resourceId: string;
        coefficient: number;
        name?: string;
        unit: string;
        kind?: string;
        effective: number;
        origin: "catalog" | "manual";
        observationId?: string;
        source?: string;
      }[];
      replaceExisting?: boolean;
    };

export type ChoiceBuild =
  | { ok: true; choice: CatalogChoice }
  | { ok: false; reason: string };

const pos = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const asKind = (k: unknown): Resource["kind"] | undefined =>
  k === "upah" || k === "bahan" || k === "alat" ? k : undefined;

/**
 * Penjaga respons IPC usang (fix-2): setiap permintaan baru menaikkan nomor urut;
 * respons lama yang tiba belakangan ditolak dan tidak menimpa query/rincian terbaru.
 * Dipakai panel untuk search + detail; diuji dengan janji yang selesai tak berurutan.
 */
export class LatestRequestGuard {
  private seq = 0;
  begin(): number {
    return ++this.seq;
  }
  isCurrent(token: number): boolean {
    return token === this.seq;
  }
  invalidate(): void {
    this.seq++;
  }
}

/** Kepercayaan sumber katalog untuk gerbang pengisian harga (gelombang aktual). */
export interface SourceTrust {
  synthetic: boolean;
  complete: boolean;
  sha256?: string;
}
export type ComponentTrust = SourceTrust & { verified: boolean };

/** Alasan penolakan sumber untuk pengisian; null = lolos. Tanpa trust = tolak aman. */
export function sourceGateReason(trust: SourceTrust | undefined): string | null {
  if (!trust) return "Bukti sumber tidak diperiksa — pilihan katalog ditolak aman";
  if (trust.synthetic) return "Sumber sintetis hanya untuk pengujian — tidak mengisi harga produksi";
  if (!trust.complete) return "Sumber belum lengkap — hanya baca";
  if (trust.sha256?.trim() && !/^[0-9a-f]{64}$/i.test(trust.sha256.trim())) return "Jejak sumber tidak sah (hash SHA-256 korup)";
  return null;
}

/**
 * Pemilihan observasi ketat untuk usulan otomatis: kandidat wajib cocok
 * wilayah+periode+satuan persis, terverifikasi, dan sumbernya lolos gerbang.
 * Tepat satu → kandidat; lebih dari satu → ambigu (tidak ditebak); nol → tidak ada.
 */
export function pickStrictObservation(
  observations: CatalogObservation[],
  need: { region: string; period: string; unit: string },
  trust: SourceTrust | undefined,
): { candidate?: CatalogObservation; reason: string } {
  const gate = sourceGateReason(trust);
  if (gate) return { reason: `${gate} — tidak ada kandidat terpercaya` };
  const candidates = observations.filter(
    (o) =>
      o.region === need.region && o.period === need.period && o.unit === need.unit &&
      o.verificationStatus === "verified" && pos(o.minPrice) && pos(o.maxPrice) && o.maxPrice >= o.minPrice,
  );
  if (candidates.length === 1) return { candidate: candidates[0], reason: `Satu observasi cocok dan terverifikasi (${candidates[0].id})` };
  if (candidates.length > 1)
    return { reason: `Beberapa observasi cocok (${candidates.map((c) => c.id).join(", ")}) — ambigu, tidak ditebak; pilih eksplisit` };
  return { reason: "Tidak ada observasi terverifikasi yang cocok wilayah/periode/satuan" };
}

export interface CatalogContextPick {
  packageId: string;
  region: string;
  period: string;
}

/**
 * Pilihan konteks awal yang sadar (bukti3): paket pertama TIDAK dipilih otomatis.
 * Paket+wilyah hanya dipilih bila konteks proyek (lokasi/sumber harga) cocok secara
 * unik; ambigu (≥2 paket cocok) ditolak kosong. Satu paket tak ambigu boleh terpilih
 * sebagai paket, tetapi wilayah/periode tetap kosong sampai pengguna memilihnya.
 */
export function pickCatalogContext(
  packages: { id: string; version?: string; available: boolean; regions?: string[]; regionNames?: Record<string, string>; periods?: string[] }[],
  info: { lokasi?: string; sumberHarga?: string } | null | undefined,
): CatalogContextPick {
  const empty: CatalogContextPick = { packageId: "", region: "", period: "" };
  const avail = (packages ?? []).filter((p) => p.available);
  if (!avail.length) return empty;
  const hint = `${info?.lokasi ?? ""} ${info?.sumberHarga ?? ""}`.trim().toLowerCase();
  const regionMatches = (pkg: (typeof avail)[number]) =>
    (pkg.regions ?? []).filter((code) => {
      const name = pkg.regionNames?.[code];
      return (name && name.trim().length >= 3 && hint.includes(name.trim().toLowerCase())) ||
        (code.trim().length >= 3 && hint.includes(code.trim().toLowerCase()));
    });
  const periodMatches = (pkg: (typeof avail)[number]) =>
    (pkg.periods ?? []).filter((per) => per.trim() && hint.includes(per.trim().toLowerCase()));
  const candidates = avail.filter((pkg) => regionMatches(pkg).length > 0);
  if (candidates.length > 1) return empty; // ambigu: jangan tebak paket pertama
  if (candidates.length === 1) {
    const pkg = candidates[0];
    const regs = regionMatches(pkg);
    const pers = periodMatches(pkg);
    return { packageId: pkg.id, region: regs.length === 1 ? regs[0] : "", period: pers.length === 1 ? pers[0] : "" };
  }
  if (avail.length === 1) return { packageId: avail[0].id, region: "", period: "" };
  return empty;
}

// ---------- pembangun pilihan (semua harga tidak sah ditolak, tidak pernah menjadi 0) ----------

export function choiceFromObservation(args: {
  packageId: string;
  version: string;
  region: string;
  period: string;
  resource: ResourceChoicePart;
  observation: CatalogObservation;
  policy?: "min" | "max";
  replaceExisting?: boolean;
  /** Bukti sumber dari detail katalog (panel wajib meneruskannya; tanpa ini ditolak aman). */
  trust?: SourceTrust;
}): ChoiceBuild {
  const { packageId, version, region, period, resource, observation, policy } = args;
  if (!resource.resourceId.trim()) return { ok: false, reason: "Sumber daya belum ditentukan" };
  if (!resource.unit.trim()) return { ok: false, reason: "Satuan sumber daya kosong" };
  if (observation.region !== region)
    return { ok: false, reason: `Observasi untuk wilayah ${observation.region}, bukan ${region || "—"} — harga kota lain tidak disalin` };
  if (observation.period !== period)
    return { ok: false, reason: `Observasi periode ${observation.period}, bukan ${period || "—"}` };
  if (observation.unit !== resource.unit)
    return { ok: false, reason: `Satuan observasi (${observation.unit}) berbeda dari sumber daya (${resource.unit})` };
  if (!pos(observation.minPrice) || !pos(observation.maxPrice) || observation.maxPrice < observation.minPrice)
    return { ok: false, reason: "Rentang harga observasi tidak sah" };
  if (observation.minPrice !== observation.maxPrice && policy !== "min" && policy !== "max")
    return { ok: false, reason: "Rentang harga belum dipilih — tetapkan kebijakan minimum/maksimum secara eksplisit" };
  const effective = policy === "max" ? observation.maxPrice : observation.minPrice;
  if (!pos(effective)) return { ok: false, reason: "Harga efektif tidak sah" };
  // Gerbang aktual: hanya observasi verified dari sumber lengkap non-sintetis yang
  // boleh mengisi. Lainnya hanya baca — tidak ditebak, tidak dipilih diam-diam.
  if (observation.verificationStatus !== "verified")
    return { ok: false, reason: "Observasi belum terverifikasi — hanya baca, tidak mengisi harga" };
  const gate = sourceGateReason(args.trust);
  if (gate) return { ok: false, reason: gate };
  return {
    ok: true,
    choice: {
      kind: "resource",
      origin: "catalog",
      ctx: { packageId, version, region, period, source: observation.sourceId, policy },
      resource,
      effective,
      observationId: observation.id,
      replaceExisting: args.replaceExisting === true,
      reason: "Harga wilayah dari katalog (terverifikasi)",
    },
  };
}

export function choiceFromManual(args: {
  resourceId?: string;
  name?: string;
  unit?: string;
  kind?: string;
  spec?: string;
  effective: number;
  replaceExisting?: boolean;
  reason?: string;
  ctx?: Partial<CatalogContext>;
}): ChoiceBuild {
  if (!pos(args.effective)) return { ok: false, reason: "Harga manual harus berupa angka > 0" };
  const rid = args.resourceId?.trim() ?? "";
  if (!rid) return { ok: true, choice: { kind: "direct", effective: args.effective } };
  if (!args.unit?.trim()) return { ok: false, reason: "Satuan harga manual sumber daya wajib diisi" };
  const ctx: CatalogContext = {
    packageId: args.ctx?.packageId ?? "",
    version: args.ctx?.version ?? "",
    region: args.ctx?.region ?? "",
    period: args.ctx?.period ?? "",
  };
  return {
    ok: true,
    choice: {
      kind: "resource",
      origin: "manual",
      ctx,
      resource: { resourceId: rid, name: args.name, unit: args.unit.trim(), resourceKind: args.kind, spec: args.spec },
      effective: args.effective,
      replaceExisting: args.replaceExisting === true,
      reason: args.reason?.trim() ? args.reason.trim() : "Harga manual proyek",
    },
  };
}

export function choiceFromAnalysis(
  detail: AnalysisDetail,
  prices: Record<string, number>,
  args: {
    ctx: CatalogContext;
    replaceExisting?: boolean;
    origins?: Record<string, "catalog" | "manual">;
    /** Trust per komponen asal katalog (verified + lengkap + non-sintetis). */
    trusts?: Record<string, ComponentTrust>;
  },
): ChoiceBuild {
  if (!detail.components.length) return { ok: false, reason: "Analisis katalog tidak memiliki komponen" };
  const components: Extract<CatalogChoice, { kind: "analysis" }>["components"] = [];
  for (const c of detail.components) {
    if (!pos(c.coefficient)) return { ok: false, reason: `Koefisien ${c.resourceId} tidak sah` };
    if (!c.resourceUnit.trim()) return { ok: false, reason: `Satuan komponen ${c.resourceId} kosong` };
    const price = prices[c.resourceId];
    if (!pos(price)) return { ok: false, reason: `Harga komponen ${c.resourceName || c.resourceId} belum diisi / tidak sah` };
    const origin = args.origins?.[c.resourceId] ?? "catalog";
    if (origin === "catalog") {
      const t = args.trusts?.[c.resourceId];
      if (!t?.verified)
        return { ok: false, reason: `Harga komponen ${c.resourceName || c.resourceId} belum terverifikasi terpercaya — ditolak aman (isi manual bila perlu)` };
      const gate = sourceGateReason(t);
      if (gate) return { ok: false, reason: `Komponen ${c.resourceName || c.resourceId}: ${gate}` };
    }
    components.push({
      resourceId: c.resourceId,
      coefficient: c.coefficient,
      name: c.resourceName,
      unit: c.resourceUnit.trim(),
      kind: c.resourceKind,
      effective: price,
      origin: args.origins?.[c.resourceId] ?? "catalog",
    });
  }
  return {
    ok: true,
    choice: {
      kind: "analysis",
      ctx: args.ctx,
      code: detail.code,
      name: detail.name,
      unit: detail.unit,
      analysisKind: detail.analysisKind,
      components,
      replaceExisting: args.replaceExisting === true,
    },
  };
}

// ---------- penilaian observasi lewat resolvePrices agen 3 ----------

export interface CatalogAssessment {
  state: "ready" | "review" | "missing" | "blocked";
  reason: string;
  effective?: number;
  observationId?: string;
  source?: string;
}

export function assessResource(
  detail: ResourceDetail,
  ctx: { version: string; region: string; period: string; policy?: "min" | "max"; source?: string },
): CatalogAssessment {
  const domainObs = detail.observations.map((o) => toDomainObservation(o, detail.id));
  const sources = ctx.source ? [ctx.source] : [...new Set(domainObs.map((o) => o.source))];
  if (!sources.length) return { state: "missing", reason: "Belum ada observasi harga" };
  const rank = { ready: 0, review: 1, missing: 2, blocked: 3 } as const;
  let best: CatalogAssessment = { state: "missing", reason: "Harga wilayah belum tersedia" };
  for (const source of sources) {
    const r = resolvePrices(
      {
        version: ctx.version,
        resources: [{ id: detail.id, name: detail.name, unit: detail.unit, spec: detail.spec, kind: detail.resourceKind }],
        observations: domainObs,
        analyses: [],
      },
      {
        version: ctx.version, region: ctx.region, period: ctx.period, source,
        resource: detail.id, verified: true, policy: ctx.policy,
      },
    );
    const d = r.decisions[0];
    if (!d) continue;
    const a: CatalogAssessment = { state: d.state, reason: d.reason, effective: d.effective, observationId: d.observationId, source };
    if (rank[a.state] < rank[best.state]) best = a;
    if (best.state === "ready") break;
  }
  return best;
}

// ---------- pengelompokan pengecualian bersama ----------

export interface ExceptionGroup {
  key: string;
  title: string;
  resourceId?: string;
  ahspCode?: string;
  unit?: string;
  reason: string;
  rowIds: string[];
}

export function exceptionGroups(p: Project, rowIds: string[]): ExceptionGroup[] {
  const c = compute(p);
  const pc = ohpPct(p);
  const groups = new Map<string, ExceptionGroup>();
  const add = (g: Omit<ExceptionGroup, "rowIds">, rowId: string) => {
    const cur = groups.get(g.key) ?? { ...g, rowIds: [] };
    if (!cur.rowIds.includes(rowId)) cur.rowIds.push(rowId);
    groups.set(g.key, cur);
  };
  for (const id of [...new Set(rowIds)]) {
    const row = c.byId.get(id);
    if (!row || row.type !== "item") continue;
    if (row.ahsp) {
      const calc = ahspCalc(row.ahsp, pc, p.priceOv, p);
      if (!calc) {
        add({ key: `ahsp:${row.ahsp}`, title: `Kode AHSP ${row.ahsp} tidak dikenal`, ahspCode: row.ahsp, reason: `Kode AHSP ${row.ahsp} tidak ada di database proyek` }, id);
        continue;
      }
      for (const mid of calc.missing)
        add({ key: `res:${mid}`, title: `Komponen hilang ${mid}`, resourceId: mid, reason: `Komponen AHSP ${row.ahsp} hilang: ${mid}` }, id);
      for (const bid of calc.badPrice) {
        const line = calc.lines.find((l) => l.r.id === bid);
        add({ key: `res:${bid}`, title: line ? `${line.r.name} (${bid})` : `Harga belum sah ${bid}`, resourceId: bid, unit: line?.r.unit, reason: `Harga efektif komponen tidak positif: ${bid}` }, id);
      }
      if (calc.empty)
        add({ key: `ahsp:${row.ahsp}`, title: `AHSP ${row.ahsp} kosong`, ahspCode: row.ahsp, reason: `AHSP ${row.ahsp} belum memiliki komponen` }, id);
      if (calc.allZeroCoef)
        add({ key: `ahsp:${row.ahsp}`, title: `Koefisien AHSP ${row.ahsp} nol`, ahspCode: row.ahsp, reason: `Semua koefisien AHSP ${row.ahsp} nol` }, id);
    } else if (!(row.price > 0) && !(row.item.price !== undefined && row.item.price > 0)) {
      add({ key: "harga-langsung", title: "Harga langsung belum diisi", unit: row.unit || undefined, reason: "Harga satuan belum ada — pilih AHSP atau isi harga langsung" }, id);
    }
  }
  return [...groups.values()].sort((a, b) => b.rowIds.length - a.rowIds.length || a.title.localeCompare(b.title));
}

// ---------- pratinjau & kandidat ----------

export interface CatalogPreviewRow {
  rowId: string;
  name: string;
  unit: string;
  before: number;
  after: number | null;
  delta: number | null;
  errors: string[];
}

export interface CatalogPreview {
  ok: boolean;
  complete: boolean;
  reasons: string[];
  beforeTotal: number;
  afterTotal: number | null;
  delta: number | null;
  affectedRowIds: string[];
  /** Selaras domain agen 3: baris yang ikut berubah di luar rowIds keputusan. Tak boleh diterapkan senyap. */
  outOfScopeRowIds: string[];
  rows: CatalogPreviewRow[];
  changeSet: PriceChangeSet | null;
  candidate: Project | null;
  fingerprint: string | null;
  summary: string;
}

const rowErrors = (c: Computed, rowId: string): string[] =>
  (c.byId.get(rowId)?.issues ?? []).filter((i) => i.sev === "error").map((i) => i.msg);

function scopeItems(p: Project, rowIds: string[]) {
  const wanted = new Set(rowIds);
  return p.items.filter((it) => wanted.has(it.id) && it.type === "item");
}

function buildRows(
  beforeC: Computed,
  afterC: Computed | null,
  items: Project["items"],
): CatalogPreviewRow[] {
  return items.map((it) => {
    const b = beforeC.byId.get(it.id);
    const a = afterC?.byId.get(it.id) ?? null;
    return {
      rowId: it.id,
      name: it.name || "(tanpa uraian)",
      unit: it.unit ?? "",
      before: b?.total ?? 0,
      after: a ? a.total : null,
      delta: a ? a.total - (b?.total ?? 0) : null,
      errors: a ? rowErrors(afterC!, it.id) : rowErrors(beforeC, it.id),
    };
  });
}

function outsideScope(beforeC: Computed, afterC: Computed | null, scope: Set<string>, fallback: string[]): string[] {
  if (!afterC) return fallback.filter((id) => !scope.has(id));
  const out: string[] = [];
  for (const r of beforeC.rows) {
    if (r.type !== "item" || scope.has(r.id)) continue;
    const a = afterC.byId.get(r.id);
    if (a && Math.abs(a.total - r.total) > 0.005) out.push(r.id);
  }
  return out;
}

function rowsUsingResource(p: Project, c: Computed, resourceId: string): string[] {
  const pc = ohpPct(p);
  const out: string[] = [];
  for (const r of c.rows) {
    if (r.type !== "item" || !r.ahsp) continue;
    const calc = ahspCalc(r.ahsp, pc, p.priceOv, p);
    if (calc?.lines.some((l) => l.r.id === resourceId)) out.push(r.id);
  }
  return out;
}

export function previewCatalogApply(p: Project, rowIds: string[], choice: CatalogChoice | null): CatalogPreview {
  const beforeC = compute(p);
  const items = scopeItems(p, rowIds);
  const scope = new Set(items.map((it) => it.id));
  const base = {
    beforeTotal: beforeC.total,
    afterTotal: null as number | null,
    delta: null as number | null,
    affectedRowIds: items.map((it) => it.id),
    outOfScopeRowIds: [] as string[],
    rows: buildRows(beforeC, null, items),
    changeSet: null as PriceChangeSet | null,
    candidate: null as Project | null,
    fingerprint: null as string | null,
  };
  if (!items.length)
    return { ...base, ok: false, complete: false, reasons: ["Pilih pekerjaan terlebih dahulu di RAB"], summary: "Belum ada pekerjaan terpilih" };
  if (!choice)
    return { ...base, ok: false, complete: false, reasons: ["Belum ada pilihan harga — pilih observasi, analisis, atau isi harga manual"], summary: "Draf: belum ada pilihan harga" };

  if (choice.kind === "direct") {
    const reasons: string[] = [];
    const valid: Project["items"] = [];
    for (const it of items) {
      if (it.ahsp) reasons.push(`${it.id}: baris ber-AHSP ${it.ahsp} — pakai harga sumber daya/analisis, bukan harga langsung`);
      else if (it.priceExpr) reasons.push(`${it.id}: harga memakai rumus tersimpan (${it.priceExpr}) — harga langsung tidak menimpanya`);
      else valid.push(it);
    }
    if (!pos(choice.effective)) reasons.push("Harga langsung harus berupa angka > 0");
    if (reasons.length || !valid.length)
      return { ...base, ok: false, complete: false, reasons, affectedRowIds: valid.map((it) => it.id), summary: "Draf: harga langsung tidak dapat diterapkan pada pilihan ini" };
    const validIds = new Set(valid.map((it) => it.id));
    const candidate: Project = {
      ...p,
      items: p.items.map((it) => {
        if (!validIds.has(it.id)) return it;
        const { priceExpr: _pe, ...rest } = it;
        void _pe;
        return { ...rest, price: choice.effective };
      }),
    };
    const afterC = compute(candidate);
    const blocked = [...validIds].some((id) => rowErrors(afterC, id).length > 0);
    const remaining = [...validIds].flatMap((id) => rowErrors(afterC, id));
    return {
      ...base,
      ok: !blocked,
      complete: !blocked,
      reasons: blocked ? remaining.map((m) => `Masih bermasalah: ${m}`) : [],
      afterTotal: blocked ? null : afterC.total,
      delta: blocked ? null : afterC.total - beforeC.total,
      affectedRowIds: [...validIds],
      rows: buildRows(beforeC, afterC, valid),
      candidate: blocked ? null : candidate,
      fingerprint: `direct:${choice.effective}:${[...validIds].sort().join(",")}:${beforeC.total}`,
      summary: blocked ? "Draf: kandidat masih memiliki galat pemblokir final" : `${valid.length} pekerjaan menerima harga langsung`,
    };
  }

  if (choice.kind === "resource") {
    const rid = choice.resource.resourceId;
    const reasons: string[] = [];
    // Satuan proyek adalah otoritas lokal: satuan katalog yang berbeda tidak pernah
    // dikonversi diam-diam (OH ≠ OJ). opts.resources domain tidak boleh menimpanya.
    const projectUnit = p.customResources?.find((r) => r.id === rid)?.unit ?? RES_MAP.get(rid)?.unit;
    if (projectUnit && choice.resource.unit !== projectUnit)
      reasons.push(`Satuan berbeda: pilihan ${choice.resource.unit}, sumber daya proyek ${projectUnit} — tidak ada konversi otomatis`);
    const usedBy = rowsUsingResource(p, beforeC, rid).filter((id) => scope.has(id));
    if (!usedBy.length)
      reasons.push(`Baris terpilih tidak memakai sumber daya ${rid} — gunakan harga langsung baris atau pilih analisis yang memuatnya`);
    const decision: PriceDecisionInput = {
      resourceId: rid,
      rowIds: items.map((it) => it.id),
      state: "ready",
      effective: choice.effective,
      unit: choice.resource.unit,
      name: choice.resource.name,
      kind: asKind(choice.resource.resourceKind),
      spec: choice.resource.spec,
      origin: choice.origin,
      explicit: choice.replaceExisting === true,
      observationId: choice.observationId,
      source: choice.ctx.source,
      reason: choice.reason,
      context: { catalogVersion: choice.ctx.version, region: choice.ctx.region, period: choice.ctx.period, source: choice.ctx.source, policy: choice.ctx.policy },
    };
    const cs = previewApply(p, items.map((it) => it.id), [decision], {
      catalogVersion: choice.ctx.version,
      context: { region: choice.ctx.region, period: choice.ctx.period, source: choice.ctx.source, policy: choice.ctx.policy },
      resources: [{ id: rid, name: choice.resource.name, unit: projectUnit ?? choice.resource.unit, kind: choice.resource.resourceKind, spec: choice.resource.spec }],
      now: new Date().toISOString(),
    });
    for (const d of cs.decisions) if (d.state !== "ready") reasons.push(`${d.resourceId}: ${d.reason}`);
    if (!cs.complete && cs.after === null && reasons.length === 0) {
      // Diagnostik saja: salinan hipotetis untuk menampilkan sisa galat pemblokir (tidak diterapkan).
      const hyp: Project = { ...p, priceOv: { ...(p.priceOv ?? {}), [rid]: choice.effective } };
      const hc = compute(hyp);
      for (const id of cs.affectedRowIds) for (const m of rowErrors(hc, id)) reasons.push(`Masih bermasalah: ${m}`);
      if (!reasons.length) reasons.push("Pratinjau belum lengkap (draf) — periksa baris terdampak");
    }
    const applied = cs.complete ? applyApproved(p, cs) : null;
    if (applied && !applied.ok) reasons.push(applied.reason);
    const candidate = applied?.ok ? applied.project : null;
    const afterC = candidate ? compute(candidate) : null;
    // Domain final (api-3): outOfScopeRowIds otoritatif dari kandidat. Harga sumber daya
    // absolut (priceOv) berlaku se-proyek — bila baris di luar pilihan ikut berubah,
    // pratinjau DITAHAN sampai pengguna memperluas cakupan secara eksplisit (panel
    // mengirim semua baris cocok sebagai rowIds; saat itu daftar ini kosong).
    let outIds = cs.outOfScopeRowIds ?? [];
    if (!outIds.length) {
      const diagC = afterC ?? compute({ ...p, priceOv: { ...(p.priceOv ?? {}), [rid]: choice.effective } });
      outIds = outsideScope(beforeC, diagC, scope, rowsUsingResource(p, beforeC, rid));
    }
    if (outIds.length)
      reasons.push(`Ditahan: harga ${rid} berlaku se-proyek dan ikut mengubah ${outIds.length} pekerjaan di luar pilihan (${outIds.join(", ")}) — perluas cakupan secara eksplisit (“Semua yang cocok”) sebelum menerapkan`);
    const complete = !!candidate && cs.complete && reasons.length === 0;
    return {
      ...base,
      ok: complete,
      complete,
      reasons,
      afterTotal: complete ? cs.after : null,
      delta: complete && cs.after !== null ? cs.after - beforeC.total : null,
      affectedRowIds: cs.affectedRowIds.length ? cs.affectedRowIds : items.map((it) => it.id),
      outOfScopeRowIds: outIds,
      rows: buildRows(beforeC, afterC, items),
      changeSet: cs,
      candidate: complete ? candidate : null,
      fingerprint: cs.fingerprint,
      summary: complete
        ? `Harga ${rid} menjadi Rp${choice.effective} — ${cs.affectedRowIds.length} pekerjaan terdampak`
        : outIds.length
          ? "Draf: ditahan — ada pekerjaan di luar pilihan yang ikut berubah"
          : "Draf: harga belum lengkap / terblokir — RAB tidak berubah",
    };
  }

  // choice.kind === "analysis": panggung salinan, lalu keputusan komponen via domain agen 3.
  {
    const definition: Ahsp = {
      code: choice.code,
      name: choice.name,
      unit: choice.unit,
      comps: choice.components.map((c) => [c.resourceId, c.coefficient] as [string, number]),
    };
    const scopeIds = new Set(items.map((it) => it.id));
    const staged: Project = {
      ...p,
      items: p.items.map((it) => {
        if (!scopeIds.has(it.id)) return it;
        const { price: _p2, priceExpr: _pe2, ...rest } = it;
        void _p2; void _pe2;
        return { ...rest, ahsp: choice.code, unit: it.unit?.trim() ? it.unit : choice.unit, name: it.name?.trim() ? it.name : choice.name };
      }),
      customAhsp: (() => {
        const arr = [...(p.customAhsp ?? [])];
        const idx = arr.findIndex((a) => a.code === choice.code);
        if (idx >= 0) arr[idx] = definition; else arr.push(definition);
        return arr;
      })(),
    };
    const decisions: PriceDecisionInput[] = choice.components.map((c) => ({
      resourceId: c.resourceId,
      rowIds: items.map((it) => it.id),
      state: "ready",
      effective: c.effective,
      unit: c.unit,
      name: c.name,
      kind: asKind(c.kind),
      origin: c.origin,
      explicit: choice.replaceExisting === true,
      source: c.source ?? choice.ctx.source,
      context: { catalogVersion: choice.ctx.version, region: choice.ctx.region, period: choice.ctx.period, source: c.source ?? choice.ctx.source },
    }));
    const cs = previewApply(staged, items.map((it) => it.id), decisions, {
      catalogVersion: choice.ctx.version,
      context: { region: choice.ctx.region, period: choice.ctx.period, source: choice.ctx.source },
      resources: choice.components.map((c) => ({ id: c.resourceId, name: c.name, unit: c.unit, kind: c.kind })),
      analyses: [definition],
      now: new Date().toISOString(),
    });
    const reasons: string[] = [];
    for (const d of cs.decisions) if (d.state !== "ready") reasons.push(`${d.resourceId}: ${d.reason}`);
    const applied = cs.complete ? applyApproved(staged, cs) : null;
    if (applied && !applied.ok) reasons.push(applied.reason);
    const candidate = applied?.ok ? applied.project : null;
    const afterC = candidate ? compute(candidate) : null;
    // Tambatan luar pilihan (fix-2): komponen analisis menulis priceOv se-proyek, jadi
    // baris di luar pilihan yang memakai komponen/kode sama ikut berubah. Domain
    // melaporkannya sebagai outOfScopeRowIds; panel menahan sampai cakupan diperluas.
    let outIds = cs.outOfScopeRowIds ?? [];
    if (!outIds.length) {
      const sameCodeOutside = beforeC.rows.filter((r) => r.type === "item" && r.ahsp === choice.code && !scope.has(r.id)).map((r) => r.id);
      outIds = outsideScope(beforeC, afterC, scope, sameCodeOutside);
    }
    if (outIds.length)
      reasons.push(`Ditahan: komponen analisis ikut mengubah ${outIds.length} pekerjaan di luar pilihan (${outIds.join(", ")}) — perluas cakupan secara eksplisit (“Semua yang cocok”) sebelum menerapkan`);
    const complete = !!candidate && cs.complete && reasons.length === 0;
    if (!complete && !reasons.length) reasons.push("Analisis belum lengkap — periksa komponen dan baris terdampak");
    return {
      ...base,
      ok: complete,
      complete,
      reasons,
      afterTotal: complete ? cs.after : null,
      delta: complete && cs.after !== null ? cs.after - beforeC.total : null,
      affectedRowIds: cs.affectedRowIds.length ? cs.affectedRowIds : items.map((it) => it.id),
      outOfScopeRowIds: outIds,
      rows: buildRows(beforeC, afterC, items),
      changeSet: cs,
      candidate: complete ? candidate : null,
      fingerprint: cs.fingerprint,
      summary: complete
        ? `Analisis ${choice.code} diterapkan pada ${items.length} pekerjaan`
        : outIds.length
          ? "Draf: ditahan — ada pekerjaan di luar pilihan yang ikut berubah"
          : "Draf: analisis belum lengkap — RAB tidak berubah",
    };
  }
}

export function applyCatalogChoice(
  p: Project,
  rowIds: string[],
  choice: CatalogChoice | null,
): { project: Project; applied: boolean; reason?: string; preview: CatalogPreview } {
  const preview = previewCatalogApply(p, rowIds, choice);
  if (!preview.complete || !preview.candidate)
    return { project: p, applied: false, reason: preview.reasons.join("; ") || "Pratinjau belum lengkap — tidak diterapkan", preview };
  return { project: preview.candidate, applied: true, preview };
}

/**
 * Baris proyek yang cocok untuk cakupan "semua yang cocok" (perluasan eksplisit pengguna):
 * sumber daya → semua pemakai sumber daya itu; analisis → baris berkode sama PLUS semua
 * pemakai komponen analisis (priceOv komponen berlaku se-proyek, jadi keduanya wajib masuk
 * agar outOfScopeRowIds kosong secara jujur, bukan disembunyikan).
 */
export function matchingRowIds(p: Project, choice: CatalogChoice): string[] {
  const c = compute(p);
  if (choice.kind === "resource") return rowsUsingResource(p, c, choice.resource.resourceId);
  if (choice.kind === "analysis") {
    const pc = ohpPct(p);
    const compIds = new Set(choice.components.map((x) => x.resourceId));
    const out: string[] = [];
    for (const r of c.rows) {
      if (r.type !== "item" || !r.ahsp) continue;
      if (r.ahsp === choice.code) { out.push(r.id); continue; }
      const calc = ahspCalc(r.ahsp, pc, p.priceOv, p);
      if (calc?.lines.some((l) => compIds.has(l.r.id))) out.push(r.id);
    }
    return out;
  }
  return [];
}

/**
 * Kuantitas kebutuhan target dalam satuan penawaran: Σ volume baris pilihan × koefisien
 * komponen AHSP untuk `resourceId` (tahap D): diteruskan panel ke keputusan domain.
 */
export function requiredQtyForTarget(p: Project, rowIds: string[], resourceId: string): number {
  if (!p || !resourceId) return 0;
  const wanted = new Set(rowIds);
  const c = compute(p);
  let qty = 0;
  for (const row of c.rows) {
    if (row.type !== "item" || !wanted.has(row.id) || !row.ahsp) continue;
    const def = ahspByCode(p, row.ahsp);
    const coef = def?.comps.find(([id]) => id === resourceId)?.[1] ?? 0;
    if (coef > 0) qty += row.volume * coef;
  }
  return qty;
}

/** Alasan blokir minimum pesanan (tahap D); null bila kebutuhan memenuhi minimum. */
export function supplierMinQtyBlock(q: { minQty: number; unit: string }, requiredQty: number): string | null {
  if (!(requiredQty < q.minQty)) return null;
  return `Di bawah minimum pesanan: kebutuhan ${requiredQty} ${q.unit} < minQty ${q.minQty} ${q.unit} — penawaran tidak diterapkan`;
}

/**
 * U02: mengetik "=" pada sel yang draft-nya persis "0" mengganti nol (bukan "0=…").
 * Pola lain diteruskan apa adanya agar parser tetap menolak rumus tidak sah dengan alasan.
 */
export function normalizeFormulaEntry(prev: string, next: string): string {
  return prev === "0" && next.startsWith("0=") ? next.slice(1) : next;
}

export { ahspByCode };
