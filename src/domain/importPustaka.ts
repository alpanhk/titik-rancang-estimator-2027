// Impor pustaka P1-D (agen 1): pratinjau CSV templat estimator & cadangan trdb-proyek/2 sebagai SALINAN.
// Murni (tanpa store/React): pratinjau tidak memutasi proyek; penerapan selalu membuat proyek salinan baru
// dengan ID pekerjaan utuh. Validasi harga mengikuti parser domain (parseNumeric) dan perlindungan
// manual/pin agen 3: priceOv (manual) > pin snapshot > harga pustaka. Kontrak: koordinasi/api-1.md.
import { RES_MAP } from "@/data/master";
import { projectResources, snapshotPriceOf } from "./compute";
import { parseNumeric } from "./formula";
import type { Project, Resource } from "./types";

export type PustakaKind = "csv-template" | "trdb-cadangan";

export interface PustakaRow {
  key: string;
  name?: string;
  unit?: string;
  price?: number;
  source?: string;
  existing?: "baru" | "proyek" | "master";
  action: "apply" | "protected" | "skip";
  reason?: string;
}

export interface PustakaChange {
  key: string;
  label: string;
  before: number | null;
  after: number;
  note: string;
}

export interface PustakaPreview {
  ok: boolean;
  kind: PustakaKind;
  version: string;
  sourceName?: string;
  rows: PustakaRow[];
  changes: PustakaChange[];
  losses: string[];
  rejects: string[];
  fingerprint: string;
  summary: string;
}

const pos = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function fingerprint(parts: string[]): string {
  const s = parts.join("\u0000");
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

interface ExistingInfo {
  custom?: Resource;
  master?: Resource;
  manual?: number;
  pin?: number;
  resource?: Resource;
}

function existingInfo(p: Project, key: string): ExistingInfo {
  const custom = p.customResources?.find((r) => r.id === key);
  const master = RES_MAP.get(key);
  const manual = p.priceOv?.[key];
  const pin = snapshotPriceOf(p, key);
  return { custom, master, manual, pin, resource: custom ?? master };
}

function parsePrice(raw: string): number | null {
  const cleaned = raw.trim().replace(/^rp\.?\s*/i, "");
  if (!cleaned) return null;
  const v = parseNumeric(cleaned);
  return v.ok && v.value !== null && Number.isFinite(v.value) ? v.value : null;
}

/** Belah satu baris CSV dengan dukungan kutip ganda sederhana. */
function splitDelimited(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}

// ---------- CSV templat estimator (skema Kode;Uraian;Satuan;Harga;Sumber) ----------

export function previewCsvPustaka(text: string, p: Project, sourceName?: string): PustakaPreview {
  const base = { kind: "csv-template" as const, sourceName, rows: [] as PustakaRow[], changes: [] as PustakaChange[], losses: [] as string[], rejects: [] as string[] };
  const lines = text.replace(/^\ufeff/, "").split(/\r?\n/);
  const headIdx = lines.findIndex((l) => l.trim().length > 0);
  if (headIdx < 0) {
    return { ...base, ok: false, version: "(kosong)", fingerprint: fingerprint(["csv-kosong"]), summary: "Berkas CSV kosong", rejects: ["Berkas CSV kosong — tidak ada header terbaca"] };
  }
  const headerLine = lines[headIdx];
  const delim = (headerLine.split(";").length >= headerLine.split(",").length) ? ";" : ",";
  const cells = splitDelimited(headerLine, delim).map((c) => c.trim().replace(/^\ufeff/, "").toLowerCase());
  const version = `csv-template:${cells.join(";")}`;
  const colIdx = new Map(cells.map((c, i) => [c, i]));
  const required = ["kode", "uraian", "satuan", "harga"];
  const missing = required.filter((c) => !colIdx.has(c));
  if (missing.length) {
    return {
      ...base, ok: false, version, fingerprint: fingerprint([version]),
      summary: "Jenis CSV tidak didukung",
      rejects: [`Jenis CSV tidak didukung: header terdeteksi "${headerLine.trim()}" tidak memuat kolom wajib Kode/Uraian/Satuan/Harga (hilang: ${missing.join(", ")})`],
    };
  }
  const known = new Set([...required, "sumber", "source"]);
  const extra = cells.filter((c) => c && !known.has(c));
  if (extra.length) base.losses.push(`Kolom tak terpetakan dilewati: ${[...new Set(extra)].join(", ")}`);

  const seen = new Map<string, string>();
  let anyNew = false;
  for (let li = headIdx + 1; li < lines.length; li++) {
    const line = lines[li];
    if (!line.trim()) continue;
    const n = li + 1;
    const toks = splitDelimited(line, delim);
    const get = (col: string) => (toks[colIdx.get(col) ?? -1] ?? "").trim();
    const kode = get("kode").toUpperCase();
    if (!kode) { base.rejects.push(`Baris ${n}: kode kosong — dilewati`); continue; }
    const uraian = get("uraian");
    const satuan = get("satuan");
    const hargaRaw = get("harga");
    const sumber = get("sumber") || get("source");
    const price = parsePrice(hargaRaw);
    if (price === null || !pos(price)) { base.rejects.push(`Baris ${n} (${kode}): harga tidak sah/nol "${hargaRaw}" — dilewati`); continue; }
    if (!satuan) { base.rejects.push(`Baris ${n} (${kode}): satuan kosong — dilewati`); continue; }
    const sig = `${uraian}|${satuan}|${price}`;
    const prevSig = seen.get(kode);
    if (prevSig !== undefined) {
      base.rejects.push(prevSig === sig
        ? `Baris ${n}: kode ${kode} duplikat persis — dilewati`
        : `Baris ${n}: kode ${kode} duplikat tetapi berbeda isi (konflik) — baris pertama dipertahankan`);
      continue;
    }
    seen.set(kode, sig);
    const info = existingInfo(p, kode);
    const name = uraian || kode;
    if (!uraian) base.losses.push(`Uraian kosong baris ${n} (${kode}) — nama salinan memakai kode`);
    if (info.manual !== undefined) {
      base.rows.push({ key: kode, name, unit: satuan, price, source: sumber || undefined, action: "protected", reason: `Harga manual proyek dipertahankan (Rp ${info.manual}) — harga pustaka Rp ${price} tidak diterapkan` });
    } else if (info.pin !== undefined) {
      base.rows.push({ key: kode, name, unit: satuan, price, source: sumber || undefined, action: "protected", reason: `Harga terkunci (pin) dipertahankan (Rp ${info.pin}) — harga pustaka Rp ${price} tidak diterapkan` });
    } else if (info.custom && info.custom.price === price && info.custom.unit === satuan) {
      base.rows.push({ key: kode, name, unit: satuan, price, source: sumber || undefined, action: "skip", reason: "Sudah ada persis di proyek — dilewati (impor ganda sebagian)" });
    } else {
      const existing = info.custom ? "proyek" : info.master ? "master" : "baru";
      if (existing === "baru") anyNew = true;
      base.rows.push({ key: kode, name, unit: satuan, price, source: sumber || undefined, existing, action: "apply" });
      base.changes.push({
        key: kode, label: name,
        before: info.custom?.price ?? info.master?.price ?? null,
        after: price,
        note: existing === "baru" ? "Sumber daya baru dari pustaka" : existing === "proyek" ? "Harga sumber daya proyek diperbarui pada salinan" : "Harga master diganti salinan proyek pada salinan",
      });
    }
  }
  if (anyNew) base.losses.push("Jenis sumber daya tidak ada pada templat — salinan memakai jenis master/custom bila ada, selain itu bahan");
  const ok = base.rows.some((r) => r.action === "apply" || r.action === "protected");
  if (!ok) base.rejects.push("Tidak ada baris valid yang dapat diterapkan");
  const nApply = base.rows.filter((r) => r.action === "apply").length;
  const nProt = base.rows.filter((r) => r.action === "protected").length;
  return {
    ...base, ok, version,
    fingerprint: fingerprint(["csv-template", version, p.id, ...base.rows.map((r) => `${r.key}|${r.price ?? ""}|${r.unit ?? ""}|${r.action}`)]),
    summary: ok ? `${nApply} baris diterapkan, ${nProt} dilindungi manual/pin, ${base.rejects.length} ditolak` : "Pratinjau CSV tidak dapat diterapkan",
  };
}

// ---------- Cadangan Arena trdb-proyek/2 ----------

export function previewTrdbCadangan(text: string, p: Project, sourceName?: string): PustakaPreview {
  const base = { kind: "trdb-cadangan" as const, sourceName, rows: [] as PustakaRow[], changes: [] as PustakaChange[], losses: [] as string[], rejects: [] as string[] };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ...base, ok: false, version: "(json rusak)", fingerprint: fingerprint(["trdb-json-rusak"]), summary: "Berkas bukan JSON yang sah", rejects: [`Berkas bukan JSON yang sah: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!isObj(data)) {
    return { ...base, ok: false, version: "(bukan objek)", fingerprint: fingerprint(["trdb-bukan-objek"]), summary: "Cadangan tidak berbentuk objek", rejects: ["Cadangan tidak didukung: isi JSON bukan objek"] };
  }
  const format = data["format"];
  if (format !== "trdb-proyek/2") {
    const shown = typeof format === "string" && format ? format : "(tidak ada)";
    return {
      ...base, ok: false, version: shown, fingerprint: fingerprint(["trdb", shown]),
      summary: "Versi cadangan tidak didukung",
      rejects: [`Versi cadangan tidak didukung: format "${shown}" — hanya trdb-proyek/2 yang diterima`],
    };
  }
  const fatal: string[] = [];
  const dataset = data["dataset"];
  if (typeof dataset !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dataset)) fatal.push(`Tanggal dataset tidak sah: ${JSON.stringify(dataset)} (harus YYYY-MM-DD)`);
  const ruang = data["ruang"];
  if (!isObj(ruang)) fatal.push("Bidang ruang tidak ada / bukan objek");
  let posList: unknown[] = [];
  if (isObj(ruang)) {
    const area = ruang["area"];
    if (typeof area !== "string" || !/^\d{4}$/.test(area)) fatal.push(`Kode area tidak sah: ${JSON.stringify(area)} (harus 4 digit)`);
    for (const req of ["nama", "favorit", "draf"]) if (!(req in ruang)) fatal.push(`Bidang ruang wajib hilang: ${req}`);
    if (!Array.isArray(ruang["pos"])) fatal.push("daftar pos tidak ada / bukan array");
    else posList = ruang["pos"];
    const uncarried = ["nama", "favorit", "draf"].filter((k) => k in ruang);
    if (uncarried.length) base.losses.push(`Bidang ruang ${uncarried.join(", ")} tidak terbawa ke salinan proyek`);
  }
  if (fatal.length) {
    return { ...base, ok: false, version: "trdb-proyek/2", fingerprint: fingerprint(["trdb-fatal", ...fatal]), summary: "Metadata cadangan tidak sah", rejects: fatal };
  }
  base.losses.push("Volume, persen, mode (min/maks), dan waktu per posisi tidak terbawa ke proyek NEXT — hanya hargaSatuan (atau set.harga) yang diterapkan sebagai priceOv");

  const seen = new Set<string>();
  for (const [idx, raw] of posList.entries()) {
    const label = `Posisi ${idx + 1}`;
    if (!isObj(raw)) { base.rejects.push(`${label}: bukan objek — dilewati`); continue; }
    const id = typeof raw["id"] === "string" ? raw["id"].trim() : "";
    const set = isObj(raw["set"]) ? raw["set"] : {};
    const problems: string[] = [];
    if (!id) problems.push("id kosong");
    if (!pos(set["volume"])) problems.push("volume tidak sah (harus > 0)");
    if (set["mode"] !== "max" && set["mode"] !== "min") problems.push("mode tidak sah (max/min)");
    if (typeof set["persen"] !== "number" || !Number.isFinite(set["persen"])) problems.push("persen tidak sah");
    const hargaSatuan: unknown = raw["hargaSatuan"];
    const hargaSet: unknown = set["harga"];
    const effective: number | null = pos(hargaSatuan) ? hargaSatuan : pos(hargaSet) ? hargaSet : null;
    if (effective === null) problems.push("harga satuan tidak sah (hargaSatuan/set.harga harus > 0)");
    if (problems.length) {
      const key = id || label;
      base.rows.push({ key, action: "skip", reason: problems.join("; ") });
      base.rejects.push(`${label} (${key}): ${problems.join("; ")}`);
      continue;
    }
    // Guard eksplisit: sesudah problems di atas, effective pasti number (tanpa cast).
    if (effective === null) continue;
    if (seen.has(id)) {
      base.rows.push({ key: id, action: "skip", reason: "Duplikat posisi dalam cadangan — dilewati" });
      base.rejects.push(`${label} (${id}): duplikat posisi — dilewati`);
      continue;
    }
    seen.add(id);
    const info = existingInfo(p, id);
    if (!info.resource) {
      base.rows.push({ key: id, price: effective, action: "skip", reason: `Sumber daya ${id} tidak dikenal proyek — dilewati` });
      base.rejects.push(`${label} (${id}): sumber daya tidak dikenal proyek — dilewati`);
      continue;
    }
    if (info.manual !== undefined) {
      base.rows.push({ key: id, name: info.resource.name, unit: info.resource.unit, price: effective, action: "protected", reason: `Harga manual proyek dipertahankan (Rp ${info.manual}) — cadangan Rp ${effective} tidak diterapkan` });
    } else if (info.pin !== undefined) {
      base.rows.push({ key: id, name: info.resource.name, unit: info.resource.unit, price: effective, action: "protected", reason: `Harga terkunci (pin) dipertahankan (Rp ${info.pin}) — cadangan Rp ${effective} tidak diterapkan` });
    } else if (p.priceOv?.[id] === effective) {
      base.rows.push({ key: id, name: info.resource.name, unit: info.resource.unit, price: effective, action: "skip", reason: "Harga sudah persis di proyek — dilewati (impor ganda sebagian)" });
    } else {
      base.rows.push({ key: id, name: info.resource.name, unit: info.resource.unit, price: effective, existing: info.custom ? "proyek" : "master", action: "apply" });
      base.changes.push({ key: id, label: info.resource.name, before: info.resource.price, after: effective, note: "Harga satuan cadangan diterapkan sebagai priceOv salinan (faktor 1)" });
    }
  }
  const ok = base.rows.some((r) => r.action === "apply" || r.action === "protected");
  if (!ok) base.rejects.push("Tidak ada posisi valid yang dapat diterapkan");
  const nApply = base.rows.filter((r) => r.action === "apply").length;
  const nProt = base.rows.filter((r) => r.action === "protected").length;
  return {
    ...base, ok, version: "trdb-proyek/2",
    fingerprint: fingerprint(["trdb-proyek/2", String(dataset), p.id, ...base.rows.map((r) => `${r.key}|${r.price ?? ""}|${r.action}`)]),
    summary: ok ? `${nApply} posisi diterapkan, ${nProt} dilindungi manual/pin, ${base.rejects.length} ditolak` : "Pratinjau cadangan tidak dapat diterapkan",
  };
}

// ---------- Terapkan sebagai salinan ----------

export function applyPustakaPreview(
  p: Project,
  prev: PustakaPreview,
  newProjectId: string,
): { project: Project; applied: number; protectedCount: number } {
  if (!prev.ok) throw new Error(prev.rejects[0] ?? "Pratinjau pustaka tidak sah");
  if (!newProjectId?.trim()) throw new Error("ID proyek salinan wajib diisi");
  let customResources: Resource[] | undefined = prev.kind === "csv-template" ? [...(p.customResources ?? [])] : p.customResources;
  let priceOv: Record<string, number> | undefined = prev.kind === "trdb-cadangan" ? { ...(p.priceOv ?? {}) } : p.priceOv;
  let applied = 0;
  let protectedCount = 0;
  const view = (): Project => ({ ...p, customResources, priceOv });

  for (const row of prev.rows) {
    if (row.action === "protected") { protectedCount++; continue; }
    if (row.action !== "apply" || row.price === undefined) continue;
    const info = existingInfo(view(), row.key);
    if (info.manual !== undefined || info.pin !== undefined) { protectedCount++; continue; }
    if (prev.kind === "csv-template") {
      if (info.custom && info.custom.price === row.price && info.custom.unit === row.unit) continue;
      const entry: Resource = {
        id: row.key,
        kind: info.custom?.kind ?? info.master?.kind ?? "bahan",
        name: row.name?.trim() || row.key,
        unit: row.unit?.trim() || info.resource?.unit || "",
        price: row.price,
        ...(row.source ? { source: row.source } : {}),
      };
      const at = (customResources ?? []).findIndex((r) => r.id === row.key);
      if (at >= 0) (customResources as Resource[])[at] = entry;
      else customResources = [...(customResources ?? []), entry];
      applied++;
    } else {
      if (priceOv?.[row.key] === row.price) continue;
      priceOv = { ...(priceOv ?? {}), [row.key]: row.price };
      applied++;
    }
  }
  if (applied === 0) {
    throw new Error("Pratinjau ini sudah diimpor ke proyek ini (impor ganda) — tidak ada perubahan baru");
  }
  const project: Project = {
    ...p,
    id: newProjectId.trim(),
    info: { ...p.info, name: `${p.info.name} (salinan pustaka)` },
    ...(customResources !== p.customResources ? { customResources } : {}),
    ...(priceOv !== p.priceOv ? { priceOv } : {}),
  };
  return { project, applied, protectedCount };
}

export { projectResources };
