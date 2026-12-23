// Pembacaan ketat data tambahan 2027 saat berkas dibuka, dan daftar bidang yang berlaku untuk SELURUH proyek
// (ikut terbawa saat berganti lembar, bukan milik satu lembar). Isi rusak dibuang dengan peringatan, tidak pernah diam-diam.
import { readAnalysis } from "./pro/store";
import { bacaSiklus } from "./siklus/model";
import { defaultPageSetup } from "./printLayout";
import type { DocumentPageSetup, HsdDatasetMeta, HsdVersionSnapshot, Project, VolRow, VolumeWorksheetPrefs, WorkItem } from "./types";

type Rec = Record<string, unknown>;
const rec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const S = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const nums = (v: unknown, ok: (n: number) => boolean) => (rec(v) ? Object.fromEntries(Object.entries(v).filter(([k, x]) => k && fin(x) && ok(x))) as Record<string, number> : {});
const strs = (v: unknown) => (rec(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string")) as Record<string, string> : undefined);
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
const locks = (v: unknown) => (rec(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x === true)) as Record<string, true> : undefined);

export const PROJECT_WIDE = ["lockedResources", "hsdMeta", "hsdHistory", "printSettings", "volSheetPrefs", "analysis", "siklus"] as const;
export function carryProjectWide(from: Project, to: Project): Project {
  const out = { ...to } as Project & Rec;
  for (const k of PROJECT_WIDE) { if (from[k] === undefined) delete out[k]; else (out as Rec)[k] = from[k]; }
  return out;
}

function meta(v: unknown): HsdDatasetMeta | undefined {
  if (!rec(v) || !S(v.kabupatenKota)) return undefined;
  const st = v.statusVerifikasi;
  return { provinsi: S(v.provinsi), kabupatenKota: S(v.kabupatenKota), tahun: fin(v.tahun) ? v.tahun : 0, periode: S(v.periode), sumberHarga: S(v.sumberHarga), versiDatabase: S(v.versiDatabase), statusVerifikasi: st === "terverifikasi-aktual" || st === "campuran" ? st : "simulasi-demo", ...(S(v.updatedAt) ? { updatedAt: S(v.updatedAt) } : {}) };
}
function setup(v: unknown): Partial<DocumentPageSetup> {
  if (!rec(v)) return {};
  const base = defaultPageSetup() as unknown as Rec, out: Rec = {};
  for (const [k, d] of Object.entries(base)) {
    const x = v[k];
    if (x === undefined) continue;
    if (Array.isArray(d)) { if (Array.isArray(x)) out[k] = x.filter(fin); }
    else if (typeof d === "number" ? fin(x) && x >= 0 && x <= 2000 : typeof d === typeof x) out[k] = x;
  }
  if (out.orient && out.orient !== "landscape") out.orient = "portrait";
  return out as Partial<DocumentPageSetup>;
}
function volPrefs(v: unknown): VolumeWorksheetPrefs | undefined {
  if (!rec(v)) return undefined;
  const out: VolumeWorksheetPrefs = { visibleCols: list(v.visibleCols), colOrder: list(v.colOrder), colLabels: strs(v.colLabels), colUnits: strs(v.colUnits), colWidths: nums(v.colWidths, (n) => n >= 20 && n <= 900), namedValues: nums(v.namedValues, () => true),
    customParams: Array.isArray(v.customParams) ? v.customParams.filter(rec).filter((c) => /^[A-Z][A-Z0-9_]*$/i.test(S(c.key))).map((c) => ({ id: S(c.id, S(c.key)), key: S(c.key), label: S(c.label, S(c.key)), unit: S(c.unit), ...(fin(c.defaultValue) ? { defaultValue: c.defaultValue } : {}) })) : undefined };
  for (const k of Object.keys(out) as (keyof VolumeWorksheetPrefs)[]) if (out[k] === undefined) delete out[k];
  return out;
}

export function readProjectExtras(raw: Rec, warnings: string[]): Partial<Project> {
  const out: Partial<Project> = {};
  const put = <K extends (typeof PROJECT_WIDE)[number]>(k: K, v: Project[K]) => { if (raw[k] === undefined || raw[k] === null) return; if (v === undefined) warnings.push(`Data "${k}" rusak — diabaikan`); else out[k] = v; };
  put("lockedResources", locks(raw.lockedResources));
  put("hsdMeta", meta(raw.hsdMeta));
  put("hsdHistory", Array.isArray(raw.hsdHistory) ? raw.hsdHistory.filter(rec).flatMap((h): HsdVersionSnapshot[] => {
    const m = meta(h.meta);
    if (!m || !S(h.id)) { warnings.push("Satu riwayat HSD rusak — dilewati"); return []; }
    return [{ id: S(h.id), version: S(h.version), createdAt: S(h.createdAt), label: S(h.label), meta: m, ...(S(h.priceBookId) ? { priceBookId: S(h.priceBookId) } : {}), priceOv: nums(h.priceOv, (n) => n > 0), ...(locks(h.lockedResources) ? { lockedResources: locks(h.lockedResources) } : {}), ...(rec(h.sheetOv) ? { sheetOv: Object.fromEntries(Object.entries(h.sheetOv).map(([k, v]) => [k, nums(v, (n) => n > 0)])) } : {}) }];
  }) : undefined);
  const ps = raw.printSettings;
  put("printSettings", rec(ps) ? { defaultSetup: { ...defaultPageSetup(), ...setup(ps.defaultSetup) }, ...(rec(ps.byDocument) ? { byDocument: Object.fromEntries(Object.entries(ps.byDocument).map(([k, v]) => [k, setup(v)])) } : {}), ...(Array.isArray(ps.templates) ? { templates: ps.templates.filter(rec).map((t) => ({ id: S(t.id), name: S(t.name), setup: { ...defaultPageSetup(), ...setup(t.setup) } })) } : {}) } : undefined);
  put("volSheetPrefs", volPrefs(raw.volSheetPrefs));
  put("analysis", readAnalysis(raw.analysis));
  put("siklus", bacaSiklus(raw.siklus));
  return out;
}

export function readItemExtras(it: Rec): Partial<WorkItem> {
  const st = it.priceStatus;
  return { ...(it.lockedPrice === true ? { lockedPrice: true } : {}), ...(S(it.altSpec) ? { altSpec: S(it.altSpec) } : {}), ...(S(it.qtyError) ? { qtyError: S(it.qtyError) } : {}), ...(st === "terverifikasi-aktual" || st === "simulasi-demo" || st === "manual-terkunci" ? { priceStatus: st } : {}) };
}
export function readVolExpr(v: Rec): Pick<VolRow, "expr"> {
  if (!rec(v.expr)) return {};
  const e = Object.fromEntries(Object.entries(v.expr).filter(([k, x]) => ["p", "l", "t", "n", "k"].includes(k) && typeof x === "string" && x.startsWith("=")));
  return Object.keys(e).length ? { expr: e } : {};
}
export function readAhspExtras(a: Rec) {
  const o: Rec = {};
  for (const k of ["uid", "spec", "division", "sourceRef", "version"]) if (S(a[k])) o[k] = a[k];
  if (fin(a.profit) && a.profit >= 0) o.profit = a.profit;
  if (["referensi-standar", "kustom-proyek", "simulasi-demo"].includes(S(a.verifiedStatus))) o.verifiedStatus = a.verifiedStatus;
  return o;
}
export function readResourceExtras(r: Rec) {
  const o: Rec = {};
  for (const k of ["uid", "stdCode", "spec"]) if (S(r[k])) o[k] = r[k];
  if (list(r.aliases)) o.aliases = list(r.aliases);
  if (rec(r.unitConversions)) o.unitConversions = nums(r.unitConversions, (n) => n > 0);
  if (r.priceStatus === "terverifikasi-aktual" || r.priceStatus === "simulasi-demo") o.priceStatus = r.priceStatus;
  return o;
}
