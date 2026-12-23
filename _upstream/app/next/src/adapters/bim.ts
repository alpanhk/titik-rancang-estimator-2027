// Adapter sinkronisasi BIM (pemilik: bimCenter + database BBS).
// Logika murni tanpa impor runtime sehingga dapat diuji terpisah;
// domain/bim (volRowsFor, parser) tetap dipakai panel seperti semula.
import type { ElFilter, Measure, WorkItem } from "../domain/types";

export interface BimProposalInput {
  f: ElFilter;
  measure: Measure;
  ahsp: string;
  unit: string;
  steelRatio?: number;
}

export type SyncMode = "update-only" | "upsert";
export type SkipReason = "ambiguous" | "protected" | "unmatched";

export interface PlannedUpdate<P extends BimProposalInput = BimProposalInput> {
  item: WorkItem;
  proposal: P;
}

export interface PlannedSkip<P extends BimProposalInput = BimProposalInput> {
  proposal: P;
  reason: SkipReason;
  itemIds: string[];
}

export interface BimSyncPlan<P extends BimProposalInput = BimProposalInput> {
  updates: PlannedUpdate<P>[];
  creates: P[];
  skipped: PlannedSkip<P>[];
}

/** Token tipe sebelum spasi, mis. "B1 30×55" → "B1". */
export const typePrefix = (type?: string) => (type?.trim().split(/\s+/)[0] ?? "").toUpperCase();

/** Tanda tangan eksak cat|type|level|measure (bukan hanya prefiks tipe). */
export const exactSignature = (f: ElFilter | undefined, measure: Measure | undefined) =>
  f && measure ? `${f.cat}|${f.type ?? ""}|${f.level ?? ""}|${measure}` : "";

/** Baris volume hasil terapan BBS ditandai id "bbs-…" pada panel database. */
export const hasBbsVolume = (item: WorkItem) =>
  (item.vol ?? []).some((r) => r.id.startsWith("bbs-") || r.ket.startsWith("BBS "));

/**
 * Volume terlindungi tidak boleh ditimpa sinkronisasi BIM: volume BBS,
 * rincian manual/campuran (ada baris tanpa src "bim"), atau volume langsung (qty).
 * Baris BIM murni (semua src "bim") dan item tanpa volume masih boleh diperbarui.
 */
export function isProtectedVolume(item: WorkItem): boolean {
  if (hasBbsVolume(item)) return true;
  const vol = item.vol ?? [];
  if (vol.length) return vol.some((r) => r.src !== "bim");
  return item.qty !== undefined;
}

function matchStrength(item: WorkItem, f: ElFilter, measure: Measure): number {
  if (item.type !== "item" || item.measure !== measure || !item.el || item.el.cat !== f.cat) return 0;
  const levelExact = !!item.el.level && !!f.level && item.el.level === f.level;
  const levelWild = !item.el.level || !f.level;
  if (!levelExact && !levelWild) return 0;
  const typeExact = !!item.el.type && !!f.type && item.el.type === f.type;
  if (typeExact) return levelExact ? 4 : 3;
  if (!item.el.type || !f.type) return levelExact ? 3 : 2;
  if (typePrefix(item.el.type) === typePrefix(f.type)) return levelExact ? 2 : 1;
  return 0;
}

/** Semua pekerjaan yang dapat dipetakan ke filter+besaran (termasuk kandidat lemah). */
export function findCandidates(items: WorkItem[], f: ElFilter, measure: Measure): WorkItem[] {
  return items.filter((it) => matchStrength(it, f, measure) > 0);
}

const nameHasTypePrefix = (name: string, prefix: string) =>
  !!prefix && new RegExp(`(^|[^A-Za-z0-9])${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9]|$)`).test(name.toUpperCase());

/**
 * Rencana sinkronisasi aman:
 * - "update-only" (tab Perubahan): tidak pernah membuat baris baru.
 * - "upsert" (tab QTO): hanya membuat baris untuk proposal tanpa kandidat.
 * - Kandidat ganda, satu item diklaim >1 proposal (revisi tipe terpecah /
 *   tipe-level wildcard ambigu), volume BBS/manual, dan BBS lama tanpa
 *   el/measure dilewati — tidak ditimpa dan tidak dibuatkan pengganti.
 */
export function planBimSync<P extends BimProposalInput>(items: WorkItem[], proposals: P[], mode: SyncMode): BimSyncPlan<P> {
  const candidates = proposals.map((p) => findCandidates(items, p.f, p.measure));
  const claimCount = new Map<string, number>();
  candidates.forEach((list) => {
    if (list.length === 1) claimCount.set(list[0].id, (claimCount.get(list[0].id) ?? 0) + 1);
  });

  const updates: PlannedUpdate<P>[] = [];
  const creates: P[] = [];
  const skipped: PlannedSkip<P>[] = [];

  proposals.forEach((proposal, i) => {
    const found = candidates[i];
    if (found.length > 1) {
      skipped.push({ proposal, reason: "ambiguous", itemIds: found.map((it) => it.id) });
      return;
    }
    if (found.length === 1) {
      const item = found[0];
      if ((claimCount.get(item.id) ?? 0) > 1) {
        skipped.push({ proposal, reason: "ambiguous", itemIds: [item.id] });
        return;
      }
      if (isProtectedVolume(item)) {
        skipped.push({ proposal, reason: "protected", itemIds: [item.id] });
        return;
      }
      updates.push({ item, proposal });
      return;
    }
    // Tanpa kandidat terpetakan.
    if (mode === "update-only") {
      skipped.push({ proposal, reason: "unmatched", itemIds: [] });
      return;
    }
    // Data lama: volume BBS pernah menghapus el/measure. Jangan buat baris
    // pengganti untuk besi yang volumenya sudah ada sebagai BBS.
    if (proposal.measure === "besi") {
      const orphans = items.filter(
        (it) => hasBbsVolume(it) && !it.el && (!it.measure || it.measure === "besi") && nameHasTypePrefix(it.name, typePrefix(proposal.f.type)),
      );
      if (orphans.length) {
        skipped.push({ proposal, reason: "protected", itemIds: orphans.map((it) => it.id) });
        return;
      }
    }
    creates.push(proposal);
  });

  return { updates, creates, skipped };
}

/** Terapkan total BBS ke volume tanpa menghapus tautan el/measure pekerjaan. */
export function applyBbsVolume(item: WorkItem, bbsRowCount: number, totalKg: number): WorkItem {
  return {
    ...item,
    unit: "kg",
    measure: item.measure ?? "besi",
    el: item.el,
    vol: [{ id: `bbs-${item.id}`, ket: `BBS ${bbsRowCount} mark · dihitung dari diameter, panjang, kait, sambungan`, kind: "n", n: totalKg }],
  };
}

export type ImportKind = "json" | "step" | "unknown";

/**
 * Bedakan JSON konektor dari IFC STEP berdasarkan isi, bukan ekstensi semata:
 * JSON selalu diawali "{" / "[" (kata "IFC" di dalam nilai JSON tidak menjadikannya STEP);
 * STEP diawali ISO-10303-21 atau memuat entitas "#n = IFC…(...)".
 */
export function classifyImport(fileName: string, text: string): ImportKind {
  const t = text.replace(/^\uFEFF/u, "").trimStart();
  if (t.startsWith("{") || t.startsWith("[")) return "json";
  if (/^ISO-10303-21\b/.test(t)) return "step";
  if (/#\d+\s*=\s*IFC[A-Z0-9_]+\s*\(/i.test(t)) return "step";
  if (/\.json$/i.test(fileName)) return "json";
  if (/\.ifc$/i.test(fileName)) return "step";
  return "unknown";
}
