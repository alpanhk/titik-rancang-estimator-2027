"use client";
// A4 · Label identitas HSD universal: kode universal dan ID lama selalu tampil terpisah.
// Pemetaan memakai universalOf (A3); komponen ini tidak punya aturan identitas sendiri.
import type { UniversalEntry } from "@/domain/universalHsd";
import { universalTagModel, type UniversalResourceRef } from "./universalHsdView";
import { reference } from "./universalReference";

/**
 * Menampilkan identitas universal satu sumber daya/komponen AHSP.
 * - `refs` opsional untuk uji; bawaan memakai referensi A1 yang terpasang di mesin A3.
 * - `showLegacy` menampilkan ID lama di dalam label (bila kolom ID lama terpisah, biarkan false).
 * - `compact` menyembunyikan konteks jenis · satuan (judul tetap memuat semuanya).
 */
export function UniversalTag({ resource, refs, showLegacy = false, compact = false }: {
  resource: UniversalResourceRef;
  refs?: readonly UniversalEntry[];
  showLegacy?: boolean;
  compact?: boolean;
}) {
  const activeRefs = refs ?? reference();
  const b = universalTagModel(resource, activeRefs);
  if (b.state === "mapped") {
    const title = [`Kode universal ${b.code}`, `ID lama ${b.legacyId}`, b.context, b.ref].filter(Boolean).join(" · ");
    return (
      <span className="uni-tag" data-universal-state="mapped" data-universal-code={b.code} data-legacy-id={b.legacyId} title={title}>
        <b className="uni-code">{b.code}</b>
        {!compact && <span className="uni-ctx">{b.context}</span>}
        {showLegacy && <span className="uni-legacy">ID lama {b.legacyId}</span>}
      </span>
    );
  }
  return (
    <span className="uni-tag uni-unmapped" data-universal-state="unmapped" data-legacy-id={b.legacyId} title={b.reason ?? ""}>
      <span className="uni-unmapped-label">belum dipetakan</span>
      {!compact && b.context && <span className="uni-ctx">{b.context}</span>}
    </span>
  );
}
