// Domain Penjelajah Pustaka Harga (agen 2 · P1-B/C/D) — murni, tanpa React/IPC.
// Kontrak: koordinasi/api-2.md bagian P1. Semua fungsi membaca proyek apa adanya;
// tidak mengubah harga, tidak menyetujui kandidat, tidak mengarang nilai.
import { ahspCalc, compute, ohpPct } from "./compute";
import { RES_MAP, priceBook } from "@/data/master";
import type { PriceTrace, Project, Resource } from "./types";
import type { CatalogObservation } from "@/adapters/national";

export type SourceClass = "Survei" | "SSH" | "HSD" | "Arsip" | "Lainnya";

export interface PriceBookPreview {
  fromId: string;
  toId: string;
  factorFrom: number;
  factorTo: number;
  /** Subtotal layar (compute) sebelum/sesudah — simulasi saja, bukan harga efektif proyek. */
  before: number;
  after: number;
  delta: number;
  overridden: number;
  pinned: number;
  traced: number;
}

/**
 * Pratinjau murni perubahan buku harga simulasi (faktor wilayah): hitung total kandidat
 * tanpa memutasi proyek. Harga manual (`priceOv`), pin snapshot, harga langsung, dan
 * harga katalog terapan (priceOv/pin) tidak ikut faktor — hanya harga master terbuka.
 * Penerapan tetap butuh persetujuan eksplisit pemanggil dan satu transaksi undo.
 */
export function previewPriceBookChange(p: Project, targetBookId: string): PriceBookPreview {
  const from = priceBook(p.info?.priceBookId);
  const to = priceBook(targetBookId);
  const before = compute(p).total;
  const after = compute({ ...p, info: { ...p.info, priceBookId: to.id } }).total;
  return {
    fromId: from.id,
    toId: to.id,
    factorFrom: from.factor,
    factorTo: to.factor,
    before,
    after,
    delta: after - before,
    overridden: Object.keys(p.priceOv ?? {}).length,
    pinned: p.snapshotProyek?.hargaEfektif.length ?? 0,
    traced: p.priceTraces?.length ?? 0,
  };
}

/** Kelas sumber dari teks bukti (id/nama/rujukan). Arsip menang — paling restriktif. */
export function classifySource(src: { id?: unknown; name?: unknown; reference?: unknown; source?: unknown }): SourceClass {
  if (!src || typeof src !== "object") return "Lainnya";
  const text = [src.id, src.name, src.reference, src.source]
    .filter((v): v is string => typeof v === "string")
    .join(" ")
    .toLowerCase();
  if (!text.trim()) return "Lainnya";
  if (/arsip|archive/.test(text)) return "Arsip";
  if (/ssh/.test(text)) return "SSH";
  if (/hsd/.test(text)) return "HSD";
  if (/survei|survey/.test(text)) return "Survei";
  return "Lainnya";
}

export interface PriceNeed {
  key: string;
  resourceId?: string;
  ahspCode?: string;
  title: string;
  kind?: Resource["kind"] | "langsung";
  unit?: string;
  reason: string;
  rowIds: string[];
  totalQty: number;
}

const KIND_RANK: Record<string, number> = { upah: 0, bahan: 1, alat: 2, langsung: 3 };

/**
 * Kebutuhan harga yang belum terpenuhi dari RAB aktif: komponen AHSP hilang/tak berharga,
 * AHSP tak dikenal/kosong, dan harga langsung kosong. Prioritas: upah (OH) → jumlah baris
 * terdampak → kuantitas kebutuhan. Frekuensi katalog tidak dipakai.
 */
export function priceNeeds(p: Project): PriceNeed[] {
  if (!p) return [];
  const c = compute(p);
  const pc = ohpPct(p);
  const groups = new Map<string, PriceNeed>();
  const add = (need: Omit<PriceNeed, "rowIds" | "totalQty">, rowId: string, qty: number) => {
    const cur = groups.get(need.key) ?? { ...need, rowIds: [], totalQty: 0 };
    if (!cur.rowIds.includes(rowId)) cur.rowIds.push(rowId);
    cur.totalQty += Number.isFinite(qty) && qty > 0 ? qty : 0;
    groups.set(need.key, cur);
  };
  const knownRes = (id: string) => p.customResources?.find((r) => r.id === id) ?? RES_MAP.get(id);
  for (const row of c.rows) {
    if (row.type !== "item") continue;
    if (row.ahsp) {
      const calc = ahspCalc(row.ahsp, pc, p.priceOv, p);
      if (!calc) {
        add({ key: `ahsp:${row.ahsp}`, ahspCode: row.ahsp, title: `AHSP ${row.ahsp} tidak dikenal`, reason: `Kode AHSP ${row.ahsp} tidak ada di database proyek` }, row.id, row.volume);
        continue;
      }
      for (const mid of calc.missing) {
        const known = knownRes(mid);
        add({ key: `res:${mid}`, resourceId: mid, title: `Komponen hilang ${mid}`, kind: known?.kind, unit: known?.unit, reason: `Komponen AHSP ${row.ahsp} hilang: ${mid}` }, row.id, row.volume);
      }
      for (const bid of calc.badPrice) {
        const line = calc.lines.find((l) => l.r.id === bid);
        add(
          { key: `res:${bid}`, resourceId: bid, title: line ? line.r.name : `Harga belum sah ${bid}`, kind: line?.r.kind, unit: line?.r.unit, reason: `Harga efektif komponen tidak positif: ${bid}` },
          row.id,
          row.volume * (line?.coef ?? 0),
        );
      }
      if (calc.empty)
        add({ key: `ahsp:${row.ahsp}`, ahspCode: row.ahsp, title: `AHSP ${row.ahsp} kosong`, reason: `AHSP ${row.ahsp} belum memiliki komponen` }, row.id, row.volume);
      if (calc.allZeroCoef)
        add({ key: `ahsp:${row.ahsp}`, ahspCode: row.ahsp, title: `Koefisien AHSP ${row.ahsp} nol`, reason: `Semua koefisien AHSP ${row.ahsp} nol` }, row.id, row.volume);
    } else if (!(row.price > 0) && !(row.item.price !== undefined && row.item.price > 0)) {
      const unit = row.unit || "?";
      add({ key: `langsung:${unit}`, title: "Harga langsung belum diisi", kind: "langsung", unit: row.unit || undefined, reason: "Harga satuan belum ada — pilih AHSP atau isi harga langsung" }, row.id, row.volume);
    }
  }
  return [...groups.values()].sort((a, b) => {
    const ra = KIND_RANK[a.kind ?? ""] ?? 4;
    const rb = KIND_RANK[b.kind ?? ""] ?? 4;
    if (ra !== rb) return ra - rb;
    if (b.rowIds.length !== a.rowIds.length) return b.rowIds.length - a.rowIds.length;
    if (b.totalQty !== a.totalQty) return b.totalQty - a.totalQty;
    return a.title.localeCompare(b.title);
  });
}

export interface TraceResourceEvidence {
  resourceId: string;
  traces: PriceTrace[]; // terbaru dulu
  latest: PriceTrace;
}

/** Bukti harga terpakai per sumber daya dari `priceTraces` proyek (terbaru dulu). */
export function tracesByResource(p: Project): TraceResourceEvidence[] {
  if (!p?.priceTraces?.length) return [];
  const groups = new Map<string, PriceTrace[]>();
  for (const t of p.priceTraces) {
    if (!t?.resourceId) continue;
    const arr = groups.get(t.resourceId) ?? [];
    arr.push(t);
    groups.set(t.resourceId, arr);
  }
  const out: TraceResourceEvidence[] = [];
  for (const [resourceId, traces] of groups) {
    // Waktu sama: jejak ditulis berurutan ke akhir daftar, jadi yang terakhir = terbaru.
    const sorted = traces
      .map((t, i) => ({ t, i }))
      .sort((a, b) => String(b.t.decidedAt ?? "").localeCompare(String(a.t.decidedAt ?? "")) || b.i - a.i)
      .map((x) => x.t);
    out.push({ resourceId, traces: sorted, latest: sorted[0] });
  }
  return out.sort((a, b) => String(b.latest.decidedAt ?? "").localeCompare(String(a.latest.decidedAt ?? "")) || a.resourceId.localeCompare(b.resourceId));
}

/**
 * Kecocokan ketat observasi terhadap kebutuhan: wilayah, periode, dan satuan wajib sama
 * persis (Semarang ≠ Metro, OH ≠ OJ, periode lain = kedaluwarsa untuk konteks ini).
 */
export function observationMatches(
  obs: Pick<CatalogObservation, "region" | "period" | "unit">,
  need: { region: string; period: string; unit: string },
): boolean {
  if (!obs || !need) return false;
  const eq = (a: string, b: string) => !!a?.trim() && !!b?.trim() && a.trim() === b.trim();
  return eq(obs.region, need.region) && eq(obs.period, need.period) && eq(obs.unit, need.unit);
}

export interface Page<T> {
  pageItems: T[];
  page: number;
  pages: number;
  total: number;
}

/** Paginasi lokal atas hasil IPC yang sudah dibatasi (maks 100) — halaman ter-clamp. */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): Page<T> {
  if (!Array.isArray(items)) return { pageItems: [], page: 0, pages: 1, total: 0 };
  const size = Math.max(1, Math.floor(pageSize) || 1);
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const clamped = Math.min(pages - 1, Math.max(0, Math.floor(page) || 0));
  return { pageItems: items.slice(clamped * size, clamped * size + size), page: clamped, pages, total };
}

// ---------- impor laporan review JSON (read-only; tidak menyetujui apa pun) ----------

export type ReviewStatus = "held" | "candidate" | "rejected" | "verified";
export interface ReviewEntry {
  id: string;
  kind: string;
  label: string;
  status: ReviewStatus;
  reason: string;
  region?: string;
  unit?: string;
  source?: string;
  page?: string;
}
export interface ReviewParseResult {
  entries: ReviewEntry[];
  duplicates: string[];
  errors: string[];
  total: number;
}

const REVIEW_STATUSES = new Set<string>(["held", "candidate", "rejected", "verified"]);
const isNonEmptyString = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/**
 * Urai laporan review agen 3: `{schema:"r2-review/1",entries:[…]}` semua string.
 * Entri tidak sah dilaporkan per entri dan dilewati; duplikat id dicatat (pertama menang).
 * Hasilnya data baca-saja — tidak ada status yang mengubah proyek.
 */
export function parseReviewReport(input: unknown): ReviewParseResult {
  const out: ReviewParseResult = { entries: [], duplicates: [], errors: [], total: 0 };
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    out.errors.push("Laporan review bukan objek JSON");
    return out;
  }
  const root = input as Record<string, unknown>;
  const rawEntries = root.entries;
  out.total = Array.isArray(rawEntries) ? rawEntries.length : 0;
  if (root.schema !== "r2-review/1") {
    out.errors.push(`Skema laporan "${String(root.schema ?? "")}" tidak didukung (wajib r2-review/1)`);
    return out;
  }
  if (!Array.isArray(rawEntries)) {
    out.errors.push("Laporan review tidak memiliki daftar entries");
    return out;
  }
  const seen = new Set<string>();
  rawEntries.forEach((raw, i) => {
    const at = `Entri #${i + 1}`;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { out.errors.push(`${at} bukan objek`); return; }
    const e = raw as Record<string, unknown>;
    for (const f of ["id", "kind", "label", "status", "reason"] as const) {
      if (!isNonEmptyString(e[f])) { out.errors.push(`${at}: field wajib "${f}" kosong/tidak string`); return; }
    }
    if (!REVIEW_STATUSES.has(e.status as string)) { out.errors.push(`${at}: status "${String(e.status)}" tidak dikenal (held/candidate/rejected/verified)`); return; }
    for (const f of ["region", "unit", "source", "page"] as const) {
      if (e[f] !== undefined && typeof e[f] !== "string") { out.errors.push(`${at}: field "${f}" harus string`); return; }
    }
    const id = (e.id as string).trim();
    if (seen.has(id)) {
      out.duplicates.push(id);
      out.errors.push(`${at}: duplikat id "${id}" dilewati (pertama menang)`);
      return;
    }
    seen.add(id);
    const entry: ReviewEntry = {
      id, kind: (e.kind as string).trim(), label: (e.label as string).trim(),
      status: e.status as ReviewStatus, reason: (e.reason as string).trim(),
    };
    for (const f of ["region", "unit", "source", "page"] as const) {
      if (typeof e[f] === "string" && (e[f] as string).trim()) entry[f] = (e[f] as string).trim();
    }
    out.entries.push(entry);
  });
  return out;
}
