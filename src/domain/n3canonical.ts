// Mesin kanonis N3 sisi-TS (LOT L20) — cermin kontrak L02 (N3-putusan-K1-K8 + N3-DTO) dan
// semantik Rust R17 yang dibaca (read-only) di NEXT-N2-Windows baru/repo/src/lib.rs:
// analysis_rate eksklusif, has_nonppn pada Item.source, ppn_excluded pra-markup, tax_base,
// total dengan rounding. Mesin legacy di compute.ts TIDAK diubah (browser lama tetap hidup);
// fungsi di berkas ini adalah jalur kanonis baru yang dipakai adapters/compute (browser)
// dan kelak oleh next_compute Rust (LOT L21) dengan DTO yang sama persis.
import type { Project } from "./types";

export const NEXT_COMPUTE_SCHEMA_VERSION = 1;
export const NEXT_COMPUTE_LIMITS = {
  maxPayloadBytes: 8388608,
  maxItems: 60000,
  maxRowsPerItem: 1000,
} as const;

// ---------- DTO (N3-DTO.md §2/§3) ----------
export interface NextComputeResource { code: string; name: string; unit: string; kind: string; price: number; source: string }
export interface NextComputeComponent { code: string; coef: number; divisor: number }
export interface NextComputeAnalysis {
  code: string; name: string; unit: string; overhead: number; roundComponents: boolean;
  group: string; source: string; components: NextComputeComponent[];
}
export interface NextComputeDetail { qty: number; location: string; note: string }
export interface NextComputeReading {
  key: string; uid: string; label: string; level: string; unit: string; qty: number;
  source: string; stale: boolean; choice: number; dimensions: unknown;
}
export interface NextComputeItem {
  id: string; level: number; type: "group" | "item"; code: string; name: string; unit: string;
  analysis: string; price: number; priceSource: string; source: string; location: string; category: string;
  details: NextComputeDetail[]; readings: NextComputeReading[]; overrideQty?: number; reason?: string;
}
export interface NextComputeRequest {
  schemaVersion: number;
  projectId: string;
  info: { name: string; lokasi: string; tahun: number; pemilik: string; sumberHarga: string; acuan: string };
  master: {
    id: string; region: string; period: string; factorMetadata: number;
    resources: NextComputeResource[]; analyses: NextComputeAnalysis[];
  };
  local: { resources: NextComputeResource[]; analyses: NextComputeAnalysis[] };
  priceOv: Record<string, number>;
  project: {
    name: string; address: string; owner: string; period: string;
    overhead: number; profit: number; tax: number; rounding: number; roundDown: boolean; smkk: number;
    items: NextComputeItem[];
  };
}
export interface NextComputeIssue { id: string; sev: "error" | "warn" | "info"; code: string; msg: string }
export interface NextComputeLine { code: string; coef: number; divisor: number; unitPrice: number; amount: number }
export interface NextComputeRow {
  id: string; path: string; type: "group" | "item"; qty: number; hsp: number;
  componentDirect: number; amount: number; lines: NextComputeLine[]; issues: NextComputeIssue[];
}
export interface NextComputeSuccess {
  ok: true; schemaVersion: number; masterId: string; factorAppliedInCompute: number;
  rows: NextComputeRow[]; direct: number; componentDirect: number; markupAmount: number; subtotal: number;
  ppnExcluded: number; taxBase: number; taxAmount: number; totalBeforeRounding: number;
  roundingApplied: number; total: number;
  resourceNeeds: { code: string; qty: number; unitPrice: number; amount: number }[];
  issues: NextComputeIssue[];
}
export interface NextComputeFailure {
  ok: false; schemaVersion: number; error: { code: string; message: string };
}
export type NextComputeResponse = NextComputeSuccess | NextComputeFailure;
export type ValidationResult = { ok: true } | { ok: false; code: string; message: string };

// ---------- K1: overhead/profit sekali ----------
/** Markup proyek gabungan (%). Diterapkan SEKALI di rekap pada jalur kanonis. */
export const projectMarkupPct = (overhead: number, profit: number) => (overhead || 0) + (profit || 0);
/** Tarif AHSP efektif: markup proyek >0 mematikan tarif AHSP (tarif tersimpan tetap utuh). */
export const analysisRate = (projectOverhead: number, projectProfit: number, ahspOverhead: number): number =>
  projectOverhead > 0 || projectProfit > 0 ? 0 : ahspOverhead || 0;

// ---------- K2: NONPPN kanonis dari Item.source ----------
/** Token persis `[NONPPN]` pada field sumber, dengan batas bukan alfanumerik/`_` (cermin Rust has_nonppn). */
export function hasNonppnSource(source?: string | null): boolean {
  if (!source) return false;
  const bad = (c: string) => /[A-Za-z0-9_]/.test(c);
  let i = source.indexOf("[NONPPN]");
  while (i >= 0) {
    const before = i > 0 ? source[i - 1] : "";
    const after = i + "[NONPPN]".length < source.length ? source[i + "[NONPPN]".length] : "";
    if (!bad(before) && !bad(after)) return true;
    i = source.indexOf("[NONPPN]", i + 1);
  }
  return false;
}
/** Token NONPPN lama pada uraian (regex legacy compute.isNonTaxable) — hanya untuk deteksi migrasi. */
export const nameHasLegacyNonppnToken = (name: string): boolean =>
  /(?:^|[^A-Za-z0-9_])NONPPN(?:$|[^A-Za-z0-9_])/.test(name);
/** Klasifikasi kanonis per item: hanya Item.source yang menentukan. */
export const isCanonicalNonTaxable = (item: { source?: string | null }): boolean => hasNonppnSource(item.source);

export interface NonppnConfirmation {
  id: string; name: string; source: string; code: "nonppn-name-only"; sev: "warn"; msg: string;
}
/** Daftar konfirmasi migrasi K2: item lama yang hanya punya token di uraian (bukan di source).
 * Item ini TETAP kena pajak pada jalur kanonis sampai pengguna mengonfirmasi/memindah token. */
export function nonppnConfirmationList(p: Project): NonppnConfirmation[] {
  return p.items
    .filter((it) => it.type === "item" && nameHasLegacyNonppnToken(it.name ?? "") && !hasNonppnSource(it.source ?? ""))
    .map((it) => ({
      id: it.id,
      name: it.name,
      source: it.source ?? "",
      code: "nonppn-name-only" as const,
      sev: "warn" as const,
      msg: "Token NONPPN hanya pada uraian lama; kanonis memakai Item.source [NONPPN] — menunggu konfirmasi pengguna, item tetap kena pajak",
    }));
}

// ---------- §4: validasi struktural sebelum hitung apa pun ----------
const DANGEROUS = new Set(["__proto__", "constructor", "prototype"]);
const TOP_FIELDS = new Set(["schemaVersion", "projectId", "info", "master", "local", "priceOv", "project"]);
const INFO_FIELDS = new Set(["name", "lokasi", "tahun", "pemilik", "sumberHarga", "acuan"]);
const MASTER_FIELDS = new Set(["id", "region", "period", "factorMetadata", "resources", "analyses"]);
const PROJECT_FIELDS = new Set(["name", "address", "owner", "period", "overhead", "profit", "tax", "rounding", "roundDown", "smkk", "items"]);
const ITEM_FIELDS = new Set(["id", "level", "type", "code", "name", "unit", "analysis", "price", "priceSource", "source", "location", "category", "details", "readings", "overrideQty", "reason"]);
const RESOURCE_FIELDS = new Set(["code", "name", "unit", "kind", "price", "source"]);
const ANALYSIS_FIELDS = new Set(["code", "name", "unit", "overhead", "roundComponents", "group", "source", "components"]);
const COMPONENT_FIELDS = new Set(["code", "coef", "divisor"]);
const DETAIL_FIELDS = new Set(["qty", "location", "note"]);
const READING_FIELDS = new Set(["key", "uid", "label", "level", "unit", "qty", "source", "stale", "choice", "dimensions"]);

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const fail = (code: string, message: string): ValidationResult => ({ ok: false, code, message });

function scanDangerous(v: unknown, seen: Set<object>): boolean {
  if (Array.isArray(v)) {
    if (seen.has(v)) return false;
    seen.add(v);
    return v.some((x) => scanDangerous(x, seen));
  }
  if (isObj(v)) {
    if (seen.has(v)) return false;
    seen.add(v);
    for (const k of Object.keys(v)) {
      if (DANGEROUS.has(k)) return true;
      if (scanDangerous(v[k], seen)) return true;
    }
  }
  return false;
}

function unknownField(obj: unknown, allowed: Set<string>, path: string): string | null {
  if (!isObj(obj)) return null;
  for (const k of Object.keys(obj)) if (!allowed.has(k)) return `Medan tak dikenal pada ${path}: ${k}`;
  return null;
}

export function validateNextComputeRequest(input: unknown): ValidationResult {
  let req: unknown = input;
  // Ukuran terserialisasi (byte UTF-8) diperiksa sebelum parse/hitung.
  let serialized: string | undefined;
  if (typeof input === "string") {
    if (new TextEncoder().encode(input).length > NEXT_COMPUTE_LIMITS.maxPayloadBytes) {
      return fail("PAYLOAD_TOO_LARGE", `Payload melebihi ${NEXT_COMPUTE_LIMITS.maxPayloadBytes} byte`);
    }
    try { req = JSON.parse(input); } catch { return fail("INVALID_REQUEST", "Payload bukan JSON yang sah"); }
  } else if (isObj(input) || Array.isArray(input)) {
    try { serialized = JSON.stringify(input); } catch { return fail("INVALID_REQUEST", "Payload tidak dapat diserialisasi"); }
    if (serialized !== undefined && new TextEncoder().encode(serialized).length > NEXT_COMPUTE_LIMITS.maxPayloadBytes) {
      return fail("PAYLOAD_TOO_LARGE", `Payload melebihi ${NEXT_COMPUTE_LIMITS.maxPayloadBytes} byte`);
    }
  } else {
    return fail("INVALID_REQUEST", "Payload harus berupa objek permintaan next_compute");
  }
  if (!isObj(req)) return fail("INVALID_REQUEST", "Payload harus berupa objek permintaan next_compute");
  if (scanDangerous(req, new Set())) return fail("DANGEROUS_KEY", "Kunci berbahaya (__proto__/constructor/prototype) ditolak");
  if (req.schemaVersion !== NEXT_COMPUTE_SCHEMA_VERSION) {
    return fail("UNSUPPORTED_SCHEMA", `schemaVersion tidak didukung: ${String(req.schemaVersion)} (didukung: ${NEXT_COMPUTE_SCHEMA_VERSION})`);
  }
  const topUnknown = unknownField(req, TOP_FIELDS, "root");
  if (topUnknown) return fail("INVALID_FIELD", topUnknown);

  const project = isObj(req.project) ? req.project : {};
  const items = Array.isArray(project.items) ? project.items : [];
  if (items.length > NEXT_COMPUTE_LIMITS.maxItems) return fail("TOO_MANY_ITEMS", `Jumlah items melebihi ${NEXT_COMPUTE_LIMITS.maxItems}`);
  const master = isObj(req.master) ? req.master : {};
  const local = isObj(req.local) ? req.local : {};
  const tiers: [string, unknown][] = [
    ["master.resources", master.resources], ["local.resources", local.resources],
    ["master.analyses", master.analyses], ["local.analyses", local.analyses],
  ];
  for (const [name, list] of tiers) {
    if (Array.isArray(list) && list.length > NEXT_COMPUTE_LIMITS.maxItems) {
      return fail("TOO_MANY_ITEMS", `Jumlah ${name} melebihi ${NEXT_COMPUTE_LIMITS.maxItems}`);
    }
  }
  if (isObj(req.priceOv) && Object.keys(req.priceOv).length > NEXT_COMPUTE_LIMITS.maxItems) {
    return fail("TOO_MANY_ITEMS", `Jumlah priceOv melebihi ${NEXT_COMPUTE_LIMITS.maxItems}`);
  }

  const scoped: [unknown, Set<string>, string][] = [
    [req.info, INFO_FIELDS, "info"], [master, MASTER_FIELDS, "master"], [local, new Set(["resources", "analyses"]), "local"],
    [project, PROJECT_FIELDS, "project"],
  ];
  for (const [obj, allowed, path] of scoped) {
    const u = unknownField(obj, allowed, path);
    if (u) return fail("INVALID_FIELD", u);
  }
  for (const [name, list] of tiers) {
    if (!Array.isArray(list)) continue;
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const isAnalysis = name.endsWith("analyses");
      const u = unknownField(entry, isAnalysis ? ANALYSIS_FIELDS : RESOURCE_FIELDS, `${name}[${i}]`);
      if (u) return fail("INVALID_FIELD", u);
      if (isAnalysis && isObj(entry) && Array.isArray(entry.components)) {
        if (entry.components.length > NEXT_COMPUTE_LIMITS.maxItems) {
          return fail("TOO_MANY_ITEMS", `Jumlah ${name}[${i}].components melebihi ${NEXT_COMPUTE_LIMITS.maxItems}`);
        }
        for (let j = 0; j < entry.components.length; j++) {
          const cu = unknownField(entry.components[j], COMPONENT_FIELDS, `${name}[${i}].components[${j}]`);
          if (cu) return fail("INVALID_FIELD", cu);
          const c = entry.components[j] as Record<string, unknown>;
          const d = c.divisor;
          if (d !== undefined && (typeof d !== "number" || !isFinite(d) || d < 0)) {
            return fail("INVALID_DIVISOR", `divisor tidak sah pada ${name}[${i}].components[${j}]: ${String(d)}`);
          }
        }
      }
    }
  }

  const rounding = project.rounding;
  if (rounding !== undefined && (typeof rounding !== "number" || !isFinite(rounding) || rounding < 0)) {
    return fail("INVALID_ROUNDING", `rounding tidak sah: ${String(rounding)}`);
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    if (!isObj(raw)) return fail("INVALID_FIELD", `project.items[${i}] harus berupa objek`);
    const iu = unknownField(raw, ITEM_FIELDS, `project.items[${i}]`);
    if (iu) return fail("INVALID_FIELD", iu);
    if (typeof raw.id !== "string" || raw.id === "") return fail("INVALID_FIELD", `project.items[${i}].id wajib berupa string tidak kosong`);
    if (seenIds.has(raw.id)) return fail("DUPLICATE_ID", `ID item ganda: ${raw.id}`);
    seenIds.add(raw.id);
    const details = Array.isArray(raw.details) ? raw.details : [];
    const readings = Array.isArray(raw.readings) ? raw.readings : [];
    if (details.length + readings.length > NEXT_COMPUTE_LIMITS.maxRowsPerItem) {
      return fail("TOO_MANY_ROWS_PER_ITEM", `Baris volume item ${raw.id} melebihi ${NEXT_COMPUTE_LIMITS.maxRowsPerItem}`);
    }
    for (let j = 0; j < details.length; j++) {
      const du = unknownField(details[j], DETAIL_FIELDS, `project.items[${i}].details[${j}]`);
      if (du) return fail("INVALID_FIELD", du);
    }
    for (let j = 0; j < readings.length; j++) {
      const ru = unknownField(readings[j], READING_FIELDS, `project.items[${i}].readings[${j}]`);
      if (ru) return fail("INVALID_FIELD", ru);
    }
    if (raw.overrideQty !== undefined && raw.overrideQty !== null) {
      if (details.length > 0 || readings.length > 0) {
        return fail("VOLUME_SOURCE_CONFLICT", `Item ${raw.id}: overrideQty bersama details/readings — satu pekerjaan satu sumber aktif (K5)`);
      }
      if (typeof raw.reason !== "string" || raw.reason.trim() === "") {
        return fail("INVALID_OVERRIDE_REASON", `Item ${raw.id}: overrideQty wajib disertai reason tidak kosong`);
      }
    }
  }
  return { ok: true };
}

// ---------- Mesin kanonis ----------
const ROMAN: [number, string][] = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];
function romanNumeral(n: number): string {
  let s = "";
  for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; }
  return s;
}
const num = (x: unknown): number => (typeof x === "number" && isFinite(x) ? x : 0);

interface AnaCalc { perUnit: number; hsp: number; rate: number; missing: string[]; divisorZero: boolean; raw: { code: string; coef: number; divisor: number; unitPrice: number; value: number }[] }

/** Pabrik kalkulator analisa tunggal — dipakai computeCanonical DAN canonicalAnalysisForCode (details AHSP, L95) agar tidak ada dua rumus analisa. */
function makeAnalysisCalc(
  resByCode: Map<string, NextComputeResource>,
  priceOv: Record<string, number>,
  pOverhead: number,
  pProfit: number,
  anaByCode: Map<string, NextComputeAnalysis>,
): (code: string) => AnaCalc | null {
  const effPrice = (code: string): number => {
    if (Object.prototype.hasOwnProperty.call(priceOv, code)) return num(priceOv[code]);
    const r = resByCode.get(code);
    return r ? num(r.price) : 0;
  };
  const anaCache = new Map<string, AnaCalc | null>();
  return (code: string): AnaCalc | null => {
    if (anaCache.has(code)) return anaCache.get(code) ?? null;
    const a = anaByCode.get(code);
    let out: AnaCalc | null = null;
    if (a) {
      const missing: string[] = [];
      let divisorZero = false;
      const raw = (a.components ?? []).map((c) => {
        const divisorIn = c.divisor === undefined || c.divisor === null ? 1 : num(c.divisor);
        if (divisorIn === 0) divisorZero = true;
        const divisor = divisorIn > 0 ? divisorIn : 1;
        if (!resByCode.has(c.code) && !Object.prototype.hasOwnProperty.call(priceOv, c.code)) missing.push(c.code);
        const unitPrice = effPrice(c.code);
        let value = (num(c.coef) * unitPrice) / divisor;
        if (a.roundComponents) value = Math.round(value * 100) / 100;
        return { code: c.code, coef: num(c.coef), divisor, unitPrice, value };
      });
      const perUnit = raw.reduce((s, l) => s + l.value, 0);
      const rate = analysisRate(pOverhead, pProfit, num(a.overhead));
      out = { perUnit, hsp: perUnit + (perUnit * rate) / 100, rate, missing, divisorZero, raw };
    }
    anaCache.set(code, out);
    return out;
  };
}

export interface CanonicalAnalysisLine {
  code: string; coef: number; divisor: number; unitPrice: number;
  /** Nilai komponen per SATUAN pekerjaan (coef/divisor × unitPrice, sesudah roundComponents bila aktif). */
  amount: number;
}
export interface CanonicalAnalysisCalc {
  perUnit: number; hsp: number; rate: number; missing: string[]; divisorZero: boolean;
  lines: CanonicalAnalysisLine[];
}

/**
 * Kalkulasi SATU analisa dari DTO yang sama (L95, untuk panel details AHSP):
 * perUnit = Σ komponen per satuan; rate = tarif analisa efektif (K1: 0 bila markup proyek > 0,
 * tarif tersimpan tidak ditimpa); hsp = perUnit + rate%. Null bila kode analisa tidak ada di DTO.
 */
export function canonicalAnalysisForCode(req: NextComputeRequest, code: string): CanonicalAnalysisCalc | null {
  const resByCode = new Map<string, NextComputeResource>();
  for (const r of [...(req.local?.resources ?? []), ...(req.master?.resources ?? [])]) {
    if (!resByCode.has(r.code)) resByCode.set(r.code, r);
  }
  const anaByCode = new Map<string, NextComputeAnalysis>();
  for (const a of [...(req.local?.analyses ?? []), ...(req.master?.analyses ?? [])]) {
    if (!anaByCode.has(a.code)) anaByCode.set(a.code, a);
  }
  const calc = makeAnalysisCalc(resByCode, req.priceOv ?? {}, num(req.project?.overhead), num(req.project?.profit), anaByCode);
  const out = calc(code);
  if (!out) return null;
  return {
    perUnit: out.perUnit, hsp: out.hsp, rate: out.rate, missing: out.missing, divisorZero: out.divisorZero,
    lines: out.raw.map((l) => ({ code: l.code, coef: l.coef, divisor: l.divisor, unitPrice: l.unitPrice, amount: l.value })),
  };
}

/**
 * Hitung kanonis atas DTO next_compute (sama untuk browser-TS dan kelak next_compute Rust).
 * Kegagalan struktural -> ok:false tanpa baris/total parsial. Galat semantik tetap ok:true + issues.
 */
export function computeCanonical(input: unknown): NextComputeResponse {
  const v = validateNextComputeRequest(input);
  if (!v.ok) {
    return { ok: false, schemaVersion: NEXT_COMPUTE_SCHEMA_VERSION, error: { code: v.code, message: v.message } };
  }
  const req = (typeof input === "string" ? JSON.parse(input) : input) as NextComputeRequest;
  const resources = [...(req.local?.resources ?? []), ...(req.master?.resources ?? [])];
  const analyses = [...(req.local?.analyses ?? []), ...(req.master?.analyses ?? [])];
  const issues: NextComputeIssue[] = [];

  const resByCode = new Map<string, NextComputeResource>();
  const dupRes = new Set<string>();
  for (const r of resources) {
    if (resByCode.has(r.code)) dupRes.add(r.code); else resByCode.set(r.code, r);
  }
  for (const code of [...dupRes].sort()) {
    issues.push({ id: "", sev: "warn", code: "duplicate-code", msg: `Kode sumber daya ${code} ganda; entri pertama yang dipakai (K7)` });
  }
  const anaByCode = new Map<string, NextComputeAnalysis>();
  const dupAna = new Set<string>();
  for (const a of analyses) {
    if (anaByCode.has(a.code)) dupAna.add(a.code); else anaByCode.set(a.code, a);
  }
  for (const code of [...dupAna].sort()) {
    issues.push({ id: "", sev: "warn", code: "duplicate-code", msg: `Kode analisa ${code} ganda; entri pertama yang dipakai (K7)` });
  }
  const priceOv = req.priceOv ?? {};
  for (const code of Object.keys(priceOv)) {
    if (!resByCode.has(code)) {
      issues.push({ id: "", sev: "warn", code: "override-unknown-resource", msg: `Override harga untuk kode tak dikenal diabaikan: ${code}` });
    }
  }
  const proj = req.project;
  const pOverhead = num(proj.overhead);
  const pProfit = num(proj.profit);
  const markupPct = projectMarkupPct(pOverhead, pProfit);
  const calcAnalysis = makeAnalysisCalc(resByCode, priceOv, pOverhead, pProfit, anaByCode);

  const rows: NextComputeRow[] = [];
  interface Frame { row: NextComputeRow; level: number }
  const stack: Frame[] = [];
  const counters = new Map<string, { g: number; i: number }>();
  const needMap = new Map<string, { qty: number; unitPrice: number }>();
  let direct = 0;
  let componentDirect = 0;
  let ppnExcluded = 0;

  for (const item of proj.items ?? []) {
    while (stack.length && stack[stack.length - 1].level >= item.level) stack.pop();
    const parent = stack.length ? stack[stack.length - 1].row : null;
    const ck = parent?.id ?? "";
    const c = counters.get(ck) ?? { g: 0, i: 0 };
    counters.set(ck, c);
    const rowIssues: NextComputeIssue[] = [];
    let row: NextComputeRow;
    const addParent = (amount: number, comp: number) => {
      for (const f of stack) { f.row.amount += amount; f.row.componentDirect += comp; }
    };
    if (item.type === "group") {
      c.g++;
      const no = parent ? `${parent.path}.${c.g}` : romanNumeral(c.g);
      row = { id: item.id, path: no, type: "group", qty: 0, hsp: 0, componentDirect: 0, amount: 0, lines: [], issues: rowIssues };
      rows.push(row);
      stack.push({ row, level: item.level });
      continue;
    }
    c.i++;
    const path = parent ? `${parent.path}·${c.i}` : String(c.i);
    const qty = item.overrideQty !== undefined && item.overrideQty !== null
      ? num(item.overrideQty)
      : (item.details ?? []).reduce((s, d) => s + num(d.qty), 0) + (item.readings ?? []).reduce((s, r) => s + num(r.qty), 0);
    const analysisCode = item.analysis ?? "";
    const calc = analysisCode ? calcAnalysis(analysisCode) : null;
    let hsp = 0;
    let compRow = 0;
    let lines: NextComputeLine[] = [];
    if (analysisCode) {
      if (!calc) {
        rowIssues.push({ id: item.id, sev: "error", code: "analysis-missing", msg: `Kode AHSP ${analysisCode} tidak ada di database` });
      } else {
        hsp = calc.hsp;
        compRow = qty * calc.perUnit;
        lines = calc.raw.map((l) => ({ code: l.code, coef: l.coef, divisor: l.divisor, unitPrice: l.unitPrice, amount: qty * l.value }));
        if (calc.missing.length) {
          rowIssues.push({ id: item.id, sev: "error", code: "component-missing", msg: `Komponen AHSP hilang: ${calc.missing.join(", ")}` });
        }
        if (calc.divisorZero) {
          rowIssues.push({ id: item.id, sev: "warn", code: "divisor-zero-treated-as-1", msg: "divisor 0 diperlakukan 1 saat hitung (K4)" });
        }
        for (const l of calc.raw) {
          const need = needMap.get(l.code) ?? { qty: 0, unitPrice: l.unitPrice };
          need.qty += qty * (l.coef / l.divisor);
          needMap.set(l.code, need);
        }
      }
    } else {
      hsp = num(item.price);
      compRow = qty * hsp;
      if (!(hsp > 0)) {
        rowIssues.push({ id: item.id, sev: "error", code: "price-missing", msg: "Harga langsung belum ada — pilih analisa atau isi harga dengan sumber harga" });
      } else if (!String(item.priceSource ?? "").trim() && !String(req.info?.sumberHarga ?? "").trim()) {
        rowIssues.push({ id: item.id, sev: "error", code: "price-source-missing", msg: "Sumber harga wajib terisi agar lulus validasi (K6)" });
      }
    }
    const amount = qty * hsp;
    if (!isFinite(qty) || qty < 0) {
      rowIssues.push({ id: item.id, sev: "error", code: "volume-invalid", msg: "Volume negatif atau tidak sah" });
    }
    if (nameHasLegacyNonppnToken(item.name ?? "") && !hasNonppnSource(item.source ?? "")) {
      rowIssues.push({
        id: item.id, sev: "warn", code: "nonppn-name-only",
        msg: "Token NONPPN hanya pada uraian lama; kanonis memakai Item.source [NONPPN] — menunggu konfirmasi pengguna, item tetap kena pajak (K2)",
      });
    }
    row = { id: item.id, path, type: "item", qty, hsp, componentDirect: compRow, amount, lines, issues: rowIssues };
    rows.push(row);
    direct += amount;
    componentDirect += compRow;
    if (hasNonppnSource(item.source ?? "")) ppnExcluded += amount;
    addParent(amount, compRow);
  }

  const markupAmount = (direct * markupPct) / 100;
  const smkk = num(proj.smkk);
  const subtotal = direct + markupAmount + smkk;
  const taxBase = subtotal - ppnExcluded;
  const taxAmount = (taxBase * num(proj.tax)) / 100;
  const totalBeforeRounding = subtotal + taxAmount;
  const rounding = num(proj.rounding);
  const total = rounding > 0
    ? (proj.roundDown ? Math.floor(totalBeforeRounding / rounding) : Math.round(totalBeforeRounding / rounding)) * rounding
    : totalBeforeRounding;
  const resourceNeeds = [...needMap.entries()]
    .map(([code, n]) => ({ code, qty: n.qty, unitPrice: n.unitPrice, amount: n.qty * n.unitPrice }))
    .sort((a, b) => a.code.localeCompare(b.code));
  for (const r of rows) issues.push(...r.issues);
  return {
    ok: true,
    schemaVersion: NEXT_COMPUTE_SCHEMA_VERSION,
    masterId: req.master?.id ?? "",
    factorAppliedInCompute: 1,
    rows,
    direct,
    componentDirect,
    markupAmount,
    subtotal,
    ppnExcluded,
    taxBase,
    taxAmount,
    totalBeforeRounding,
    roundingApplied: total - totalBeforeRounding,
    total,
    resourceNeeds,
    issues,
  };
}
