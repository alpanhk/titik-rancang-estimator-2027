"use client";
// Dokumen RAB — treegrid profesional: virtualisasi, seleksi rentang (Shift/Ctrl/drag), fill handle,
// formula bar, pemilih AHSP, filter cepat, kepadatan baris, zoom, freeze No+Nama.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPE, type ReactNode } from "react";
import {
  ChevronDown, ChevronsDownUp, ChevronsUpDown, ChevronUp, Columns3, Copy, Layers, LayoutTemplate, LocateFixed, Plus, Rows2, Search, Trash2, TriangleAlert, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { usePerSheetUi, useSheetScroll, sheetScrollKey } from "./multiO2pos";
import { ALL_COLS, COL_MAP, EDITABLE_COLS, UNIT_TOKENS, cellRaw, selToTSV, analyzePaste, findAhspHit, gridDeleteKeyAction, nearestVisibleRowId, nextAhspPickerKey, resolveAhspPasteToken, searchAhsp, type CellVerValue, type ColDef, type GridSel } from "./gridIO";
import { PANEL_MAP } from "@/registry/meta";
import { AHSP_MAP, TEMPLATE_BAB } from "@/data/master";
import { ahspByCode, type Row } from "@/domain/compute";
import { summaryFromComputeSuccess, useVersionedRows, versionedAnalysisSync, type NextComputeRow, type VersionedSummaryState } from "@/adapters/compute";
import { parseNumeric } from "@/domain/formula";
import { exportTaxMarker } from "./exportFiles";
import { cmdItem } from "@/registry/commands";
import { appStore, openMenu, toast, type MenuItem } from "@/state/app";
import { openPanel, revealOpenTab } from "@/state/layout";
import { duplicateProject, duplicateRows, mutate, newItemId, openProject, revisionAdvisoryStore, revisionBlockStore, useComputed, useProject } from "@/state/project";
import { getSel, getUi, isLocked, pkey, selectItem, setUi, usePUi, useSel, useUi } from "@/state/ui";
import {
  addAndEdit, cancelEdit, commitEdit, getEdit, moveSelected, setAllCollapsed, setAllRowIds, setVisibleRows,
  RAB_DEFAULT_ORDER, startEdit, toggleCollapse, type EditDraft, gridHooks,
} from "./rabActions";
import type { Project } from "@/domain/types";
import { normalizeFormulaEntry } from "./catalogReviewModel";
import { analyzeSmartExcelPaste, buildWorkItemsFromSmartPaste } from "@/domain/excelPasteEngine";
import { MultiSheetBar, MultiWorkspace } from "./MultiWorkspace";

const DENSITY = { compact: { h: 19, fs: 11 }, standard: { h: 24, fs: 12 }, comfortable: { h: 31, fs: 12.5 } } as const;
const EMPTY: Record<string, never> = {};
const UNITS = UNIT_TOKENS;
const rabApi: { moveSel: (d: number) => void; moveCol: (d: number) => void; focus: () => void } = { moveSel: () => {}, moveCol: () => {}, focus: () => {} };

// ---------- Keputusan murni O19: zoom, pindah tab, presisi, sebaran lebar (diuji tanpa DOM) ----------
export const ZOOM_MIN = 0.75;
export const ZOOM_MAX = 1.5;
export const ZOOM_STEP = 0.1;

/** Satu langkah zoom: dibulatkan ke persepuluh (tanpa galat pecahan) dan dijepit 75–150%. Nilai tak sah = 100%. */
export function zoomStep(current: number, dir: 1 | -1): number {
  if (!Number.isFinite(current)) return 1;
  const next = Math.round((current + dir * ZOOM_STEP) * 10) / 10;
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, next));
}

/**
 * PageUp/PageDown polos milik grid; dengan Ctrl (atau ⌘) diteruskan ke perintah
 * "Tab Berikutnya/Sebelumnya" milik panel supaya pindah tab tetap bekerja saat grid fokus.
 */
export function pageKeyScope(e: { key: string; ctrlKey?: boolean; metaKey?: boolean }): "grid" | "pass" | null {
  if (e.key !== "PageUp" && e.key !== "PageDown") return null;
  return e.ctrlKey || e.metaKey ? "pass" : "grid";
}

/** Esc di grid: ciutkan seleksi rentang ke sel aktif hanya bila seleksinya memang bukan satu sel. */
export function shouldCollapseOnEsc(boxes: { a: { id: string; col: string }; b: { id: string; col: string } }[] | null | undefined): boolean {
  if (!boxes || !boxes.length) return false;
  return !(boxes.length === 1 && boxes[0].a.id === boxes[0].b.id && boxes[0].a.col === boxes[0].b.col);
}

/** Judul presisi penuh hanya bila tampilan `digits` desimal sudah membulatkan nilai. */
const PRECISE_NF = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 10 });
export function precisionTitle(n: number, digits = 2): string | undefined {
  if (!Number.isFinite(n)) return undefined;
  const f = 10 ** digits;
  const rounded = Math.round(n * f) / f;
  // Ambang relatif: angka besar tidak dianggap "tidak presisi" hanya karena galat pecahan biner.
  if (Math.abs(n - rounded) <= Math.max(1e-9, Math.abs(n) * 1e-12)) return undefined;
  return `Nilai presisi: ${PRECISE_NF.format(n)}`;
}

/** Lebar kolom aman saat resize: bulat penuh, minimal 36 px, maksimal 900 px. */
export const clampColWidth = (w: number) => Math.max(36, Math.min(900, Math.round(w)));

export const RAB_COL_MINS: Record<string, number> = { name: 174, total: 122, price: 120, vol: 84, ahsp: 78, bobot: 50, no: 42, unit: 36 };

/**
 * Sebar (atau susutkan) lebar kolom terhadap ruang viewport tanpa membuang sisa:
 * name lebih dulu sampai 720 px, lalu bobot kolom angka, lalu sisa ke kolom non-manual terakhir
 * (dulu sisa hilang bila kolom name tersembunyi). Lebar manual tidak pernah ditimpa.
 */
export function fitColumnWidths(ws: number[], avail: number, manual: Record<string, number>, keys: string[], mins: Record<string, number> = RAB_COL_MINS): number[] {
  const out = [...ws];
  if (!out.length || !Number.isFinite(avail)) return out;
  const slack = Math.floor(avail) - out.reduce((a, b) => a + b, 0);
  if (slack > 0) {
    const ni = keys.indexOf("name");
    let rem = slack;
    if (ni >= 0 && manual.name === undefined) {
      const first = Math.min(rem, Math.max(0, 720 - out[ni]));
      out[ni] += first;
      rem -= first;
    }
    if (rem > 0) {
      const weights: [string, number][] = [["name", 0.56], ["total", 0.14], ["price", 0.14], ["vol", 0.08], ["ahsp", 0.04], ["bobot", 0.04]];
      let given = 0;
      for (const [key, wt] of weights) {
        if (manual[key] !== undefined) continue;
        const idx = keys.indexOf(key);
        if (idx < 0) continue;
        const add = Math.floor(rem * wt);
        if (!add) continue;
        out[idx] += add;
        given += add;
      }
      rem -= given;
    }
    if (rem > 0) {
      let target = ni >= 0 && manual.name === undefined ? ni : -1;
      if (target < 0) for (let i = out.length - 1; i >= 0; i--) if (manual[keys[i]] === undefined) { target = i; break; }
      if (target >= 0) out[target] += rem;
    }
  } else if (slack < 0) {
    const room = out.map((w, i) => (manual[keys[i]] === undefined ? Math.max(0, w - (mins[keys[i]] ?? Math.min(w, 56))) : 0));
    const totalRoom = room.reduce((a, b) => a + b, 0);
    if (totalRoom > 0) {
      const need = Math.min(-slack, totalRoom);
      let taken = 0;
      for (let i = 0; i < out.length; i++) {
        if (!room[i]) continue;
        const cut = Math.min(room[i], Math.floor((need * room[i]) / totalRoom));
        out[i] -= cut;
        taken += cut;
      }
      let rem = need - taken;
      for (let i = 0; i < out.length && rem > 0; i++) {
        if (manual[keys[i]] !== undefined) continue;
        const can = Math.max(0, out[i] - (mins[keys[i]] ?? Math.min(out[i], 56)));
        const cut = Math.min(can, rem);
        out[i] -= cut;
        rem -= cut;
      }
    }
  }
  return out;
}

// ---------- Baris ----------
interface RowProps {
  r: Row;
  ri: number;
  selCols: [number, number][] | undefined;
  activeCol: number | null;
  isActiveRow: boolean;
  colKeys: string[];
  cols: ColDef[];
  edit: EditDraft | null;
  collapsed: boolean;
  total: number;
  notes: Record<string, string>;
  /** Baris kanonis (L95) dari respons versioned yang sama dengan total resmi; null bila mesin belum ok. */
  vrow: NextComputeRow | null;
  vok: boolean;
  /** Label mesin / alasan ketiadaan angka kanonis, untuk title sel harga. */
  vtitle: string;
  /** false = kode AHSP baris tidak ada di database proyek (bukan harga nol). */
  ahspKnown: boolean;
}
const RowView = memo(function RowView({ r, ri, selCols, activeCol, isActiveRow, colKeys, cols, edit, collapsed, total, notes, vrow, vok, vtitle, ahspKnown }: RowProps) {
  const g = r.type === "group";
  const sev = r.issues.some((i) => i.sev === "error") ? "error" : r.issues.some((i) => i.sev === "warn") ? "warn" : null;
  const inSel = (ci: number) => !!selCols?.some(([a, b]) => ci >= a && ci <= b);
  const cell = (k: ColDef, ci: number, content: ReactNode, extra?: string, style?: CSSProperties, title?: string) => (
    <div
      key={k.k}
      role="gridcell"
      aria-colindex={ci + 1}
      aria-selected={isActiveRow && activeCol === ci ? true : undefined}
      id={isActiveRow && activeCol === ci ? "rab-ac" : undefined}
      data-col={k.k}
      title={title}
      className={cls("rc", `c-${k.k}`, k.k === "no" && "sk0", k.k === "name" && "sk1", k.num && "num", extra, isActiveRow && activeCol === ci && "cur", inSel(ci) && "insel", edit && edit.col === k.k && edit.error && "has-err")}
      style={style}
    >
      {edit && edit.col === k.k ? <CellEditor draft={edit} col={k} list={k.k === "unit" ? "unit-list" : undefined} /> : content}
    </div>
  );
  return (
    <div role="row" aria-rowindex={ri + 2} aria-level={r.level + 1} aria-expanded={g ? !collapsed : undefined} aria-selected={isActiveRow} className={cls("rr", "abs", g ? `g g${Math.min(r.level, 2)}` : "it", isActiveRow && "sel")} data-row={r.id} data-ri={ri} style={{ "--ri": ri } as CSSProperties}>
      {cols.map((k, ci) => {
        switch (k.k) {
          case "no":
            return cell(k, ci, r.no);
          case "wbs":
            return cell(k, ci, r.path);
          case "code":
            return cell(k, ci, r.item.code ?? "");
          case "name":
            return cell(
              k,
              ci,
              <>
                {g ? (
                  <button className="tw" data-tw tabIndex={-1} title={collapsed ? "Buka kelompok (Spasi)" : "Lipat kelompok (Spasi)"}>
                    {collapsed ? <ChevronDown style={{ transform: "rotate(-90deg)" }} /> : <ChevronDown />}
                  </button>
                ) : (
                  <span className="tw-sp" />
                )}
                <span className={cls("tx", !r.name && "ph")} title={r.name}>
                  {r.name || (g ? "(kelompok tanpa nama)" : "(uraian pekerjaan)")}
                </span>
                {g && collapsed && <span className="cnt">{r.nItems} pekerjaan</span>}
                {sev && (
                  <button
                    type="button"
                    className={cls("iss", sev)}
                    tabIndex={-1}
                    aria-label={r.issues.map((i) => i.msg).join("; ")}
                    title={`${r.issues.map((i) => i.msg).join("\n")}\n(klik untuk membuka panel Validasi)`}
                    onClick={(e) => { e.stopPropagation(); selectItem(r.id); openPanel("tool.valid"); }}
                  >
                    <TriangleAlert />
                  </button>
                )}
              </>,
              "txc",
              { paddingLeft: 4 + r.level * 14 },
            );
          case "ahsp":
            return cell(
              k,
              ci,
              g ? "" : (
                <>
                  {r.ahsp}
                  {r.ahsp && !ahspKnown && <i className="tg warn" title={`Kode AHSP ${r.ahsp} tidak ditemukan di database proyek`}>?</i>}
                </>
              ),
            );
          case "unit":
            return cell(k, ci, g ? "" : r.unit);
          case "vol": {
            const shown = vok && vrow ? vrow.qty : r.volume;
            return cell(
              k,
              ci,
              g ? (
                ""
              ) : (
                <>
                  {r.src === "bim" && <i className="tg bim" title="Volume dari elemen model (simulasi)">BIM</i>}
                  {r.src === "rinci" && <i className="tg" title={`Volume dari Lembar Volume (${r.item.vol?.length ?? 0} baris)`}>Σ</i>}
                  {r.item.qtyExpr && r.src !== "rinci" && r.src !== "bim" && <i className="tg fx" aria-hidden title={`Rumus: ${r.item.qtyExpr}`} />}
                  <span className={cls(r.volume === 0 && !r.item.vol?.length && !r.item.qtyExpr && "zero")}>{fmt(shown, 2)}</span>
                </>
              ),
              undefined,
              undefined,
              g ? undefined : precisionTitle(shown),
            );
          }
          case "price": {
            const hasNum = vok && vrow && (!!r.ahsp || r.item.price !== undefined);
            if (g) return cell(k, ci, "");
            // Kode AHSP asing bukan harga nol: bedakan "tidak ditemukan" dari "belum dihitung"
            // dan dari nol nyata, dan jangan sembunyikan harga langsung yang tersimpan.
            if (r.ahsp && !ahspKnown) {
              if (r.item.price !== undefined) {
                return cell(
                  k, ci,
                  <><i className="tg warn" title={`Kode AHSP ${r.ahsp} tidak ditemukan; harga langsung tersimpan dipakai`}>?</i>{fmt(r.item.price, 2)}</>,
                  undefined, undefined,
                  `Kode AHSP ${r.ahsp} tidak ditemukan — harga langsung tersimpan dipakai`,
                );
              }
              if (r.item.priceExpr) {
                return cell(
                  k, ci,
                  <><i className="tg warn" title={`Kode AHSP ${r.ahsp} tidak ditemukan`}>?</i>rumus</>,
                  undefined, undefined,
                  `Kode AHSP ${r.ahsp} tidak ditemukan; rumus harga ${r.item.priceExpr} tetap dipakai`,
                );
              }
              return cell(k, ci, <span className="ph-num" title={`Kode AHSP ${r.ahsp} tidak ditemukan di database proyek — harga tidak dihitung, bukan nol`}>?</span>);
            }
            if (!vok || !vrow) {
              if (r.ahsp) return cell(k, ci, <span className="ph-num" title={`${vtitle}. HSP belum dihitung; bukan nol.`}>belum</span>);
              if (r.item.priceExpr) return cell(k, ci, <span className="ph-num" title={`Rumus harga ${r.item.priceExpr} — nilai belum dihitung mesin berversi`}>rumus</span>);
              if (r.item.price !== undefined) return cell(k, ci, <><i className="tg" title="Harga langsung tersimpan">L</i>{fmt(r.item.price, 2)}</>, undefined, undefined, "Harga langsung tersimpan (tanpa AHSP)");
              return cell(k, ci, <span className="ph-num" title="Harga satuan belum diisi — ketik angka atau pilih Kode AHSP">—</span>);
            }
            if (!r.ahsp && r.item.price === undefined) {
              return cell(k, ci, <span className="ph-num" title="Harga satuan belum diisi — ketik angka atau pilih Kode AHSP">—</span>);
            }
            const nol = vrow.hsp === 0;
            return cell(
              k, ci,
              <>
                {!r.ahsp && vrow.hsp > 0 && <i className="tg" title="Harga langsung">L</i>}
                <span className={cls(nol && "zero")}>{fmt(vrow.hsp, 2)}</span>
              </>,
              undefined, undefined,
              nol
                ? (r.issues.some((i) => i.sev === "error") ? "HSP 0 dengan masalah validasi — periksa panel Validasi" : "HSP nol nyata dari mesin berversi")
                : hasNum ? (!r.ahsp && r.item.price !== undefined ? `Harga dasar Rp ${fmt(r.item.price, 2)} + overhead & keuntungan. Mengedit sel mengubah harga dasar.` : precisionTitle(vrow.hsp)) : undefined,
            );
          }
          case "total": {
            if (r.ahsp && !ahspKnown && r.item.price === undefined) {
              return cell(
                k, ci,
                <span className="ph-num" title={r.item.priceExpr ? `Kode AHSP ${r.ahsp} tidak ditemukan; jumlah dari rumus ${r.item.priceExpr} belum dihitung mesin berversi` : `Kode AHSP ${r.ahsp} tidak ditemukan — jumlah tidak dihitung, bukan nol`}>
                  {r.item.priceExpr ? "rumus" : "?"}
                </span>,
              );
            }
            const shown = vok && vrow ? vrow.amount : null;
            return cell(
              k,
              ci,
              shown === null ? <span className="ph-num" title={vtitle}>—</span> : fmt(shown, 2),
              undefined,
              undefined,
              shown === null ? undefined : precisionTitle(shown),
            );
          }
          case "bobot":
            return cell(k, ci, vok && vrow && total > 0 ? fmt((vrow.amount / total) * 100, 2) : "");
          case "vsource":
            return cell(k, ci, r.src === "bim" ? "Model BIM" : r.src === "rinci" ? "Rincian" : "Input");
          case "psource": {
            const src = r.ahsp
              ? (ahspKnown ? "AHSP"
                : r.item.price !== undefined ? "Langsung ?"
                : r.item.priceExpr ? "Rumus ?"
                : "AHSP ?")
              : r.item.priceExpr ? "Rumus"
              : r.item.price !== undefined ? "Langsung"
              : r.item.code ? "Kode bebas"
              : "";
            const srcTitle = r.ahsp
              ? (ahspKnown ? `Harga dari AHSP ${r.ahsp}` : `Kode AHSP ${r.ahsp} tidak ditemukan${r.item.price !== undefined ? " — harga langsung dipakai" : r.item.priceExpr ? " — rumus harga dipakai" : " — bukan harga AHSP"}`)
              : r.item.priceExpr ? `Rumus harga tersimpan: ${r.item.priceExpr}`
              : r.item.price !== undefined ? "Harga langsung tersimpan (tanpa AHSP)"
              : r.item.code ? "Hanya kode pekerjaan bebas — belum ada harga"
              : undefined;
            return cell(k, ci, src, r.ahsp && !ahspKnown ? "warn" : undefined, undefined, srcTitle);
          }
          case "status":
            return cell(k, ci, sev === "error" ? "✕" : sev === "warn" ? "!" : "✓", sev ? sev : "okstat");
          case "tax":
            return cell(k, ci, exportTaxMarker(r.item), exportTaxMarker(r.item) === "NONPPN" ? "nonppn" : undefined);
          case "loc":
            return cell(k, ci, r.item.loc ?? "");
          case "level":
            return cell(k, ci, String(r.level));
          case "note":
            return cell(k, ci, notes[r.id] ?? "", "notecell");
          case "cat":
            return cell(k, ci, r.item.cat ?? "");
          default:
            return cell(k, ci, "");
        }
      })}
    </div>
  );
});

// ---------- Editor sel dengan pemilih AHSP ----------
function CellEditor({ draft, col, list }: { draft: EditDraft; col: ColDef; list?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [hi, setHi] = useState(0);
  const [popClosed, setPopClosed] = useState(false);
  const p = useProject();
  const isAhsp = col.k === "ahsp";
  // Pencarian bersama gridIO (master + customAhsp proyek, maks 8) — sumber yang sama dengan tempel & panel.
  const hits = useMemo(() => (isAhsp && p ? searchAhsp(p, draft.value) : []), [isAhsp, draft.value, p]);
  const hiClamped = hits.length ? Math.min(hi, hits.length - 1) : 0;
  const activeCode = hits[hiClamped]?.code;
  // Rincian/HSP hanya untuk pilihan aktif (P0.3) — bukan untuk kedelapan hit. Status dibedakan
  // tegas: belum dihitung (mesin belum tersedia) vs tidak ditemukan vs nol nyata.
  const activeHsp = useMemo(() => {
    if (!isAhsp || !p || !activeCode) return { value: null as number | null, text: "belum dihitung", title: "Pilih AHSP untuk melihat HSP" };
    const va = versionedAnalysisSync(p, activeCode);
    if (va.status === "ok") {
      const def = ahspByCode(p, activeCode);
      const catatan = va.divisorZero
        ? "pembagi nol"
        : va.missing.length
          ? `komponen hilang: ${va.missing.join(", ")}`
          : (def?.comps.length ?? 0) === 0 ? "tanpa komponen" : "";
      return {
        value: va.hsp,
        text: catatan ? `Rp ${fmt(va.hsp, 0)} · ${catatan}` : va.hsp === 0 ? "Rp 0 · nol" : `Rp ${fmt(va.hsp, 0)}`,
        title: `${va.modeLabel}${catatan ? ` · ${catatan}` : ""}`,
      };
    }
    if (va.status === "missing") return { value: null, text: "HSP tidak ditemukan", title: `Kode ${activeCode} tidak ada pada permintaan hitung berversi` };
    return { value: null, text: "HSP belum dihitung", title: `${va.modeLabel}: ${va.message} Bukan nol.` };
  }, [isAhsp, p, activeCode]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (el.value.length > 1) el.select();
  }, []);
  // Reset sorotan picker dilakukan di onChange pengetikan (bukan setState saat render,
  // yang memicu render ganda). Nilai dari formula bar tetap aman: pick() menjaga hits[hi].
  useEffect(() => {
    popRef.current?.querySelector(`[data-i="${hiClamped}"]`)?.scrollIntoView({ block: "nearest" });
  }, [hiClamped]);
  // Satu konfirmasi per sesi edit: Enter/klik ganda tidak boleh meng-commit dua kali
  // (dua transaksi undo atau dua kali pindah baris). Gagal = boleh dicoba lagi.
  const committedRef = useRef(false);
  const commitOnce = () => {
    if (committedRef.current) return false; // sudah dikonfirmasi: jangan commit/pindah dua kali
    if (!commitEdit()) return false;
    committedRef.current = true;
    return true;
  };
  const pick = (code: string) => {
    if (committedRef.current) return;
    setUi(pkey("edit"), { id: draft.id, col: draft.col, value: code });
    if (commitOnce()) {
      rabApi.moveSel(1);
      rabApi.focus();
    }
  };
  const token = draft.value.trim();
  const noHit = isAhsp && !!token && !hits.length;
  const unitLike = noHit ? UNITS.find((u) => u.toLowerCase() === token.toLowerCase()) : undefined;
  const numericLike = noHit && parseNumeric(token).ok;
  const noHitText = numericLike
    ? `"${token}" adalah angka harga, bukan kode AHSP.`
    : unitLike
      ? `"${token}" adalah satuan (${unitLike}), bukan kode AHSP.`
      : `Tidak ada AHSP cocok untuk "${token}".`;
  const judul = draft.error
    ? `Galat: ${draft.error} — perbaiki atau tekan Esc`
    : noHit
      ? `${noHitText} Enter tidak mengubah baris; kosongkan kolom untuk harga langsung atau isi kode bebas di Kode Pekerjaan.`
      : "Enter = konfirmasi & turun · Shift+Enter = naik · Tab = ke kanan · Shift+Tab = ke kiri · Esc = batal";
  const showPop = isAhsp && hits.length > 0 && !popClosed;
  return (
    <>
      <input
        ref={ref}
        className={cls("cell-ed", col.num && "num", draft.error && "err")}
        aria-invalid={!!draft.error}
        value={draft.value}
        aria-label={col.t}
        role={isAhsp ? "combobox" : undefined}
        aria-expanded={isAhsp ? showPop : undefined}
        aria-controls={isAhsp && showPop ? "ahsp-hit-listbox" : undefined}
        aria-autocomplete={isAhsp ? "list" : undefined}
        aria-activedescendant={isAhsp && showPop ? `ahsp-hit-${hiClamped}` : undefined}
        list={!isAhsp ? list : undefined}
        spellCheck={false}
        autoComplete="off"
        title={judul}
        onChange={(e) => { setHi(0); setPopClosed(false); setUi(pkey("edit"), { id: draft.id, col: draft.col, value: normalizeFormulaEntry(draft.value, e.target.value) }); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (isAhsp) {
            // Keputusan keyboard pemilih terpusat di gridIO (diuji tanpa DOM): panah geser/buka ulang,
            // Enter = pakai hit aktif saja, Esc = tutup daftar satu lapis (Esc berikutnya batal edit di bawah).
            const pk = nextAhspPickerKey(e, { hi: hiClamped, count: hits.length }, showPop, draft.value.trim().length > 0);
            if (pk.pick && hits[hiClamped]) {
              e.preventDefault();
              pick(hits[hiClamped].code);
              return;
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setHi(pk.hi);
              if (pk.open) setPopClosed(false);
              return;
            }
            if (e.key === "Escape" && pk.closePop) {
              e.preventDefault();
              setPopClosed(true);
              return;
            }
          }
          if (e.key === "Enter") {
            e.preventDefault();
            if (commitOnce()) {
              rabApi.moveSel(e.shiftKey ? -1 : 1);
              rabApi.focus();
            } else {
              ref.current?.focus({ preventScroll: true });
              ref.current?.select();
            }
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelEdit();
            rabApi.focus();
          } else if (e.key === "Tab") {
            e.preventDefault();
            if (commitOnce()) {
              rabApi.moveCol(e.shiftKey ? -1 : 1);
              rabApi.focus();
            } else {
              ref.current?.focus({ preventScroll: true });
            }
          }
        }}
      />
      {draft.error && (
        <div className="cell-err" role="alert">
          <TriangleAlert />
          <span>{draft.error} — perbaiki atau tekan Esc</span>
        </div>
      )}
      {isAhsp && token && !hits.length && !draft.error && (
        /* Petunjuk eksplisit sebelum Enter: "LS" adalah satuan, bukan AHSP; kolom AHSP
           tidak akan diisi kode asing. Memakai gaya popup yang sudah ada (tanpa CSS baru). */
        <div className="ahsp-pop" role="status" style={{ pointerEvents: "none", minWidth: 300 }}>
          <div className="ahsp-pop-h">
            {noHitText} Enter tidak mengubah baris. Kosongkan kolom untuk harga langsung; kode bebas diisi di kolom Kode Pekerjaan.
          </div>
        </div>
      )}
      {showPop && (
        <div className="ahsp-pop" ref={popRef} role="listbox" id="ahsp-hit-listbox" aria-label="Hasil pencarian analisa">
          <div className="ahsp-pop-h">Analisa — ↑↓ pilih · Enter pakai · Esc tutup daftar</div>
          {hits.map((a, i) => (
            <button key={a.code} data-i={i} id={`ahsp-hit-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === hiClamped} className={cls("ahsp-hit", i === hiClamped && "on")} onMouseEnter={() => setHi(i)} onPointerDown={(e) => (e.preventDefault(), pick(a.code))}>
              <span className="code">{a.code}</span>
              <span className="nm">{a.name}</span>
              <span className="meta" title={i === hiClamped ? activeHsp.title : undefined}>
                {a.unit} · {a.origin === "proyek" ? "Proyek" : "Master"}
                {i === hiClamped ? ` · ${activeHsp.text}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

function FormulaBar({ p, activeCell, edit }: { p: Project; activeCell: { id: string; col: string } | null; edit: EditDraft | null }) {
  const c = useComputed();
  const vresp = useVersionedRows(p);
  const [show] = useUi<boolean>("rab.formulabar", true);
  if (!show) return null;
  const row = activeCell && c ? c.byId.get(activeCell.id) : null;
  const vmap: Map<string, CellVerValue> | undefined = vresp.status === "ok"
    ? new Map(vresp.response.rows.map((r) => [r.id, { qty: r.qty, hsp: r.hsp, amount: r.amount }]))
    : undefined;
  const raw = row && activeCell ? cellRaw(row, activeCell.col, p, vmap) : "";
  const col = activeCell ? COL_MAP.get(activeCell.col) : null;
  const canEdit = !!activeCell && !!row && COL_MAP.get(activeCell.col)?.editable === "cell" && (row.type === "item" || activeCell.col === "name");
  return (
    <div className="fbar" data-testid="rab-fbar">
      <span className="faddr" title="Sel aktif — ketik langsung, F2 di grid, atau F4 untuk fokus ke formula bar">
        <b>{row ? row.path : "—"}</b>
        <em>{col?.t ?? ""}</em>
      </span>
      <button className="fbtn" data-act="fb-cancel" disabled={!edit} aria-label="Batalkan edit sel" title="Batal (Esc)" onClick={() => { cancelEdit(); rabApi.focus(); }}>
        ✕
      </button>
      <button className="fbtn ok" data-act="fb-commit" disabled={!edit} aria-label="Konfirmasi edit sel" title="Konfirmasi (Enter)" onClick={() => { if (commitEdit()) rabApi.focus(); }}>
        ✓
      </button>
      <span className="ffx" aria-hidden>fx</span>
      <input
        className={cls("finput", edit?.error && "err")}
        data-fbar
        data-testid="rab-formula-input"
        aria-label="Formula bar — nilai sel aktif (Enter konfirmasi, Tab pindah, Esc batal)"
        aria-invalid={edit?.error ? true : undefined}
        aria-describedby={edit?.error ? "rab-fbar-err" : undefined}
        title={edit?.error ? `Galat: ${edit.error} — perbaiki atau tekan Esc` : "Formula bar (F4 dari grid) · Enter konfirmasi · Tab pindah kolom · Esc batal"}
        value={edit?.value ?? raw}
        readOnly={!canEdit}
        placeholder="Nilai / rumus… (mis. =30*((0,6+0,5)/2)*1*1)"
        spellCheck={false}
        autoComplete="off"
        onFocus={(e) => {
          const ac = activeCell;
          if (!getEdit() && ac && canEdit) startEdit(ac.id, ac.col, e.target.value);
        }}
        onChange={(e) => {
          const ed = getEdit();
          if (ed) setUi(pkey("edit"), { id: ed.id, col: ed.col, value: normalizeFormulaEntry(ed.value, e.target.value) });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (commitEdit()) {
              rabApi.moveSel(e.shiftKey ? -1 : 1);
              rabApi.focus();
            }
          } else if (e.key === "Escape") {
            e.preventDefault();
            cancelEdit();
            rabApi.focus();
          } else if (e.key === "Tab") {
            e.preventDefault();
            if (commitEdit()) {
              rabApi.moveCol(e.shiftKey ? -1 : 1);
              rabApi.focus();
            }
          }
        }}
      />
      {edit?.error && (
        <span className="ferr" id="rab-fbar-err" role="alert" title={edit.error}>
          <TriangleAlert />
          {edit.error}
        </span>
      )}
      <span className="fsrc" title="Asal nilai">
        {activeCell?.col === "vol" && row
          ? row.item.vol?.length
            ? `dari Lembar Volume (${row.item.vol.length} baris)`
            : row.item.qtyExpr
              ? `rumus tersimpan ${row.item.qtyExpr}`
              : "input langsung"
          : activeCell?.col === "price" && row
            ? row.ahsp
              ? `AHSP ${row.ahsp}${ahspByCode(p, row.ahsp) ? "" : " (tidak ditemukan)"}`
              : row.item.priceExpr
                ? `rumus tersimpan ${row.item.priceExpr}`
                : row.item.price !== undefined ? "harga langsung" : "harga belum diisi"
            : ""}
      </span>
    </div>
  );
}

const QUICK_FILTER: [string, string][] = [
  ["all", "Semua pekerjaan"],
  ["vol0", "Volume kosong"],
  ["price0", "Harga kosong"],
  ["noas", "Tanpa AHSP"],
  ["dl", "Harga langsung"],
  ["iss", "Bermasalah"],
  ["note", "Ada catatan"],
];

function stepMatch(d: 1 | -1, filter: string, c: import("@/domain/compute").Computed | null, visible: Row[], curId: string | null) {
  if (!c || !filter.trim()) return toast("Isi kata pencarian terlebih dahulu");
  const q = filter.toLowerCase();
  const hits = visible.filter((r) => c.byId.get(r.id)?.name.toLowerCase().includes(q) || c.byId.get(r.id)?.ahsp.toLowerCase().includes(q)).map((r) => r.id);
  if (!hits.length) return toast("Tidak ada hasil");
  const curIdx = hits.indexOf(curId ?? "");
  const next = hits[(curIdx + d + hits.length) % hits.length];
  selectItem(next, true);
}

function rabRowMenu(id: string): MenuItem[] {
  // Panel katalog agen 2 (tool.catalog) terdaftar pada build ini: buka langsung tanpa toast
  // fallback. Toast hanya bila panel benar-benar tidak terdaftar (meta adalah otoritas openPanel).
  // Panel membaca baris terpilih via selectedRowIds/getSel.
  const openCatalog = () => {
    selectItem(id);
    if (PANEL_MAP.has("tool.catalog")) openPanel("tool.catalog");
    else toast("Panel harga katalog tidak terdaftar pada build ini — Detail AHSP tetap dapat dipakai");
  };
  return [
    cmdItem("rab.addItem"),
    cmdItem("rab.addSub"),
    cmdItem("rab.addBab"),
    { sep: true },
    { label: "Duplikat baris / kelompok", icon: Copy, run: () => (duplicateRows([id]).length ? toast("Duplikat disisipkan setelah baris aktif") : undefined) },
    { sep: true },
    cmdItem("rab.up"),
    cmdItem("rab.down"),
    cmdItem("rab.indent"),
    cmdItem("rab.outdent"),
    { sep: true },
    cmdItem("open:tool.ahsp"),
    { label: "Periksa harga katalog…", icon: Search, run: openCatalog },
    cmdItem("open:doc.volume"),
    cmdItem("open:tool.props"),
    cmdItem("open:tool.note"),
    { sep: true },
    { ...cmdItem("rab.delete"), danger: true },
  ];
}

export function RabDocument(_: { panelId: string }) {
  const p = useProject();
  const c = useComputed();
  // Baris grid + total resmi dari respons kanonis yang sama (L95): satu hitungan berversi,
  // ringkasan footer dipetakan dari respons barisnya — tidak ada dua mesin yang dibandingkan pengguna.
  const vresp = useVersionedRows(p);
  const ver: VersionedSummaryState = vresp.status === "ok" && p
    ? { status: "ok", mode: vresp.mode, modeLabel: vresp.modeLabel, summary: summaryFromComputeSuccess(p, vresp.response), response: vresp.response }
    : vresp.status === "ok"
      ? { status: "loading", mode: vresp.mode, modeLabel: vresp.modeLabel }
      : vresp;
  const vok = vresp.status === "ok";
  // Harga satuan & jumlah tampil TERMASUK overhead + keuntungan, sama dengan Rekap, cetakan, dan Excel.
  const markup = ver.status === "ok" && ver.summary.rap > 0 ? ver.summary.a / ver.summary.rap : 1;
  const vrows = useMemo(
    () => (vresp.status === "ok" ? new Map([...vresp.byId].map(([id, r]) => [id, { ...r, hsp: r.hsp * markup, amount: r.amount * markup }])) : null),
    [vresp, markup],
  );
  const cellVer = useMemo<Map<string, CellVerValue> | undefined>(
    // Harga langsung disalin sebagai harga dasar (yang diketik), agar salin-tempel tidak menggandakan OHP.
    () => (vresp.status === "ok" ? new Map(vresp.response.rows.map((r) => [r.id, { qty: r.qty, hsp: c?.byId.get(r.id)?.ahsp ? r.hsp * markup : r.hsp, amount: r.amount * markup }])) : undefined),
    [vresp, markup, c],
  );
  const vtitle = vresp.modeLabel + (vresp.status === "ok"
    ? " — harga/jumlah per baris dari mesin berversi; termasuk overhead dan keuntungan proyek"
    : vresp.status === "loading" ? " — menghitung baris via mesin berversi…"
    : ` — ${vresp.message}`);
  const sel = useSel();
  // Guard revisi termin (validasi U06): penolakan mutate ditampilkan sebagai alasan, bukan diam-diam.
  useEffect(() => revisionBlockStore.subscribe(() => {
    const r = revisionBlockStore.get().reason;
    if (r) toast(r);
  }), []);
  // Advisory U06: pekerjaan baru di bawah aktivitas tertermin (tetap boleh — bukan blokir)
  // ditampilkan sebagai permintaan tinjau ulang / revisi terpisah.
  const [advisoryIds, setAdvisoryIds] = useState<string[]>([]);
  useEffect(() => revisionAdvisoryStore.subscribe(() => setAdvisoryIds([...revisionAdvisoryStore.get().ids])), []);
  const [col, setCol] = usePUi<string>("col", "name");
  const [collapsed] = usePUi<Record<string, true>>("collapsed", EMPTY);
  const [filter, setFilter] = usePUi("rab.filter", "");
  const [qfilter, setQfilter] = usePUi("rab.qfilter", "all");
  const [order, setOrder] = useUi<string[]>("rab.order", RAB_DEFAULT_ORDER);
  const [hidden, setHidden] = useUi<Record<string, true>>("rab.hidden", EMPTY as Record<string, true>);
  const [widths, setWidths] = useUi<Record<string, number>>("rab.widths", EMPTY);
  const [density, setDensity] = useUi<keyof typeof DENSITY>("rab.density", "standard");
  const [zoom, setZoom] = useUi<number>("rab.zoom", 1);
  const [formulaBar, setFormulaBar] = useUi<boolean>("rab.formulabar", true);
  const [footOpen, setFootOpen] = useUi<boolean>("rab.foot", true);
  const [edit] = usePUi<EditDraft | null>("edit", null);
  // Multi RAB: Navigator Proyek terpisah dari grid + strip tab sheet ringkas.
  // Grid, dock, dan pintasan lama tidak berubah; posisi scroll/sel diingat per sheet.
  const [multiOpen, setMultiOpen] = useState(false);
  const [multiToolsOpen, setMultiToolsOpen] = useState(false);
  const [reveal, setReveal] = usePUi<{ id: string; n: number; done?: boolean } | null>("reveal", null);
  const [gsel, setGsel] = usePUi<GridSel | null>("gsel", null);
  usePerSheetUi(p);
  const scrollRef = useSheetScroll(sheetScrollKey(p), !!p?.multiRab);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(600);
  const [viewportW, setViewportW] = useState(0);

  const D = DENSITY[density];
  const rowH = D.h;
  const headH = 25;

  const cols = useMemo(() => order.map((k) => COL_MAP.get(k)).filter((x): x is ColDef => !!x && !hidden[x.k]), [order, hidden]);
  const colKeys = useMemo(() => cols.map((c2) => c2.k), [cols]);
  const colIndex = useMemo(() => new Map(colKeys.map((k, i) => [k, i])), [colKeys]);
  const effWidths = useCallback(
    (w: Record<string, number>) => {
      const ws = cols.map((c2) => w[c2.k] ?? c2.w);
      if (w.name === undefined && viewportW > 0) {
        const avail = Math.floor(viewportW / (zoom || 1)) - 1;
        return fitColumnWidths(ws, avail, w, cols.map((c2) => c2.k));
      }
      return ws;
    },
    [cols, viewportW, zoom],
  );
  const rowVars = useCallback(
    (w: Record<string, number>) => {
      const ws = effWidths(w);
      const stick: Record<string, string> = {};
      let acc = 0;
      for (let i = 0; i < cols.length; i++) {
        const c2 = cols[i];
        if (c2.k === "no" || c2.k === "name") stick[`--stick-${c2.k}`] = `${acc}px`;
        acc += ws[i];
      }
      return { "--rab-cols": ws.map((x) => `${x}px`).join(" "), "--w-no": `${ws[0] ?? 58}px`, "--rab-w": `${ws.reduce((a, b) => a + b, 0)}px`, "--rowH": `${rowH}px`, ...stick } as Record<string, string>;
    },
    [cols, effWidths, rowH],
  );

  const issueCount = c ? c.rows.filter((r) => r.type === "item" && r.issues.some((i) => i.sev !== "info")).length : 0;
  const nNote = p ? Object.keys(p.notes).length : 0;

  const visible = useMemo(() => {
    if (!c || !p) return [] as Row[];
    const q = filter.trim().toLowerCase();
    const quick = qfilter;
    const passQuick = (r: Row) => {
      if (r.type !== "item") return quick === "all";
      switch (quick) {
        case "vol0":
          return !(r.volume > 0);
        case "price0":
          return !(r.price > 0);
        case "noas":
          return !r.ahsp;
        case "dl":
          // Kode AHSP asing tidak menjadikan baris "ber-AHSP": harga langsungnya tetap terlihat.
          return !(r.ahsp && ahspByCode(p, r.ahsp)) && r.price > 0;
        case "iss":
          return r.issues.some((i) => i.sev !== "info");
        case "note":
          return !!p.notes[r.id];
        default:
          return true;
      }
    };
    if (q || quick !== "all") {
      const keep = new Set<string>();
      c.rows.forEach((r) => {
        if (!passQuick(r)) return;
        if (q && !r.name.toLowerCase().includes(q) && !r.ahsp.toLowerCase().includes(q) && !(r.item.code ?? "").toLowerCase().includes(q) && r.id.toLowerCase() !== q) return;
        keep.add(r.id);
        let par = r.parent;
        while (par && !keep.has(par)) {
          keep.add(par);
          par = c.byId.get(par)?.parent ?? null;
        }
      });
      return c.rows.filter((r) => keep.has(r.id));
    }
    const out: Row[] = [];
    let hide = Infinity;
    for (const r of c.rows) {
      if (r.level > hide) continue;
      hide = Infinity;
      out.push(r);
      if (r.type === "group" && collapsed[r.id]) hide = r.level;
    }
    return out;
  }, [c, collapsed, filter, qfilter, p]);

  const visIds = useMemo(() => visible.map((r) => r.id), [visible]);
  const visIndex = useMemo(() => new Map(visIds.map((id, i) => [id, i])), [visIds]);
  const allIds = useMemo(() => (c ? c.rows.map((r) => r.id) : []), [c]);
  useEffect(() => {
    setVisibleRows(visIds);
    setAllRowIds(allIds);
  }, [visIds, allIds]);

  const activeCell = useMemo<{ id: string; col: string } | null>(() => {
    const resolved = gsel?.active?.id === sel ? gsel.active : sel ? { id: sel, col } : gsel?.active ?? null;
    if (!resolved || !visible.length) return resolved;
    if (visIndex.has(resolved.id) && colIndex.has(resolved.col)) return resolved;
    // Filter/sort kolom menyembunyikan sel tersimpan: tampilkan & operasikan sel terdekat yang
    // terlihat, TANPA menulis ulang seleksi tersimpan (pulih apa adanya saat filter dibuka).
    const nid = nearestVisibleRowId(allIds, visIds, resolved.id);
    if (!nid) return resolved;
    const ncol = colIndex.has(resolved.col) ? resolved.col : (colKeys.find((k) => k === "name") ?? colKeys[0] ?? resolved.col);
    return { id: nid, col: ncol };
  }, [gsel, sel, col, visible.length, visIndex, colIndex, allIds, visIds, colKeys]);
  const intervals = useMemo(() => {
    const map = new Map<number, [number, number][]>();
    if (!gsel) return map;
    for (const box of gsel.boxes) {
      const ri0 = visIndex.get(box.a.id);
      const ri1 = visIndex.get(box.b.id);
      const ci0 = colIndex.get(box.a.col);
      const ci1 = colIndex.get(box.b.col);
      if (ri0 === undefined || ri1 === undefined || ci0 === undefined || ci1 === undefined) continue;
      const [r0, r1] = ri0 <= ri1 ? [ri0, ri1] : [ri1, ri0];
      const [c0, c1] = ci0 <= ci1 ? [ci0, ci1] : [ci1, ci0];
      for (let r = r0; r <= r1; r++) {
        const arr = map.get(r) ?? [];
        arr.push([c0, c1]);
        map.set(r, arr);
      }
    }
    return map;
  }, [gsel, visIndex, colIndex]);

  const focusCell = (id: string, colKey: string, e?: RPE) => {
    // Fokus keyboard selalu kembali ke kontainer grid (roving focus), termasuk sesudah klik sel.
    scrollRef.current?.focus({ preventScroll: true });
    const single = { a: { id, col: colKey }, b: { id, col: colKey } };
    if (e?.shiftKey && gsel) {
      const boxes = [...gsel.boxes];
      const last = boxes[boxes.length - 1];
      boxes[boxes.length - 1] = { ...last, b: { id, col: colKey } };
      setGsel({ boxes, active: { id, col: colKey } });
    } else if (e?.ctrlKey || e?.metaKey) {
      if (gsel) setGsel({ boxes: [...gsel.boxes, single], active: { id, col: colKey } });
      else setGsel({ boxes: [single], active: { id, col: colKey } });
    } else {
      setGsel({ boxes: [single], active: { id, col: colKey } });
    }
    if (getSel() !== id) selectItem(id);
    if (col !== colKey) {
      setCol(colKey);
      // Panel detail kontekstual mengikuti kolom aktif (hanya jika tabnya sudah terbuka & tab aktif tidak dikunci).
      if (!e?.shiftKey && !e?.ctrlKey && !e?.metaKey) {
        const target =
          colKey === "vol" || colKey === "vsource" ? "doc.volume"
          : colKey === "ahsp" || colKey === "price" || colKey === "psource" ? "tool.ahsp"
          : colKey === "note" ? "tool.note"
          : colKey === "status" ? "tool.valid"
          : null;
        if (target) revealOpenTab(target, isLocked);
      }
    }
  };

  const pendingScroll = useRef(false);
  const moveSel = (d: number) => {
    if (!visible.length) return;
    const i = visIndex.get(activeCell?.id ?? "") ?? -1;
    const n = visible[Math.max(0, Math.min(visible.length - 1, i < 0 ? 0 : i + d))];
    if (n) {
      pendingScroll.current = true;
      selectItem(n.id);
      const cc = activeCell?.col ?? col ?? "name";
      setGsel({ boxes: [{ a: { id: n.id, col: cc }, b: { id: n.id, col: cc } }], active: { id: n.id, col: cc } });
    }
  };
  const ensureColVisible = (colKey: string) => {
    const el = scrollRef.current;
    if (!el || colKey === "no" || colKey === "name") return;
    const ci = colIndex.get(colKey);
    if (ci === undefined) return;
    const ws = effWidths(widths);
    let left = 0;
    let sticky = 0;
    for (let i = 0; i < cols.length; i++) {
      if (i < ci) left += ws[i];
      if (cols[i].k === "no" || cols[i].k === "name") sticky += ws[i];
    }
    const cw = ws[ci];
    const z = zoom || 1;
    const sl = el.scrollLeft / z;
    const vw = el.clientWidth / z;
    if (left < sl + sticky) el.scrollLeft = Math.max(0, (left - sticky) * z);
    else if (left + cw > sl + vw) el.scrollLeft = Math.max(0, (left + cw - vw) * z);
  };
  const moveCol = (d: number) => {
    const keys = colKeys.length ? colKeys : ["no", "name", "ahsp", "unit", "vol", "price", "total", "bobot"];
    const cur = activeCell?.col ?? col;
    const found = keys.indexOf(cur);
    const i = found < 0 ? 0 : found;
    const nc = keys[Math.max(0, Math.min(keys.length - 1, i + d))];
    setCol(nc);
    if (activeCell) setGsel({ boxes: [{ a: { id: activeCell.id, col: nc }, b: { id: activeCell.id, col: nc } }], active: { id: activeCell.id, col: nc } });
    ensureColVisible(nc);
  };
  // lompatan Ctrl+Arrow ke batas area data
  const jumpBoundary = (d: 1 | -1) => {
    if (!visible.length || !activeCell) return;
    const i = visIndex.get(activeCell.id) ?? 0;
    const colKey = activeCell.col;
    const has = (r: Row) => {
      if (colKey === "name" || colKey === "code" || colKey === "unit" || colKey === "ahsp") return !!(r as unknown as Record<string, unknown>)[colKey === "name" ? "name" : colKey];
      return true;
    };
    let j = i;
    if (has(visible[i])) {
      while (j + d >= 0 && j + d < visible.length && has(visible[j + d])) j += d;
    } else {
      while (j + d >= 0 && j + d < visible.length && !has(visible[j + d])) j += d;
    }
    const t = visible[Math.max(0, Math.min(visible.length - 1, j))];
    if (t) {
      pendingScroll.current = true;
      selectItem(t.id);
      setGsel({ boxes: [{ a: { id: t.id, col: colKey }, b: { id: t.id, col: colKey } }], active: { id: t.id, col: colKey } });
    }
  };
  useEffect(() => {
    rabApi.moveSel = moveSel;
    rabApi.moveCol = moveCol;
    rabApi.focus = () => {
      const el = scrollRef.current?.isConnected ? scrollRef.current : document.querySelector<HTMLElement>(".rab-scroll");
      el?.focus({ preventScroll: true });
    };
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onS = () => setScrollTop(el.scrollTop);
    onS();
    el.addEventListener("scroll", onS, { passive: true });
    const ro = new ResizeObserver(() => {
      setViewportH(el.clientHeight);
      setViewportW(el.clientWidth);
      setScrollTop(el.scrollTop);
    });
    ro.observe(el);
    setViewportH(el.clientHeight);
    setViewportW(el.clientWidth);
    return () => {
      el.removeEventListener("scroll", onS);
      ro.disconnect();
    };
  }, [scrollRef, visible.length]);

  useLayoutEffect(() => {
    if (!pendingScroll.current) return;
    pendingScroll.current = false;
    const el = scrollRef.current;
    const r = activeCell ? visIndex.get(activeCell.id) : undefined;
    if (!el || r === undefined) return;
    const rowTop = headH + r * rowH;
    const rowBot = rowTop + rowH;
    if (r * rowH < el.scrollTop) el.scrollTop = r * rowH;
    else if (rowBot > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, rowBot - el.clientHeight);
  }, [activeCell, visIndex, scrollRef, rowH]);

  // Zoom berubah: baris aktif tetap terlihat, bukan melompat keluar viewport.
  const lastZoom = useRef(zoom);
  useLayoutEffect(() => {
    if (lastZoom.current === zoom) return;
    lastZoom.current = zoom;
    const el = scrollRef.current;
    const r = activeCell ? visIndex.get(activeCell.id) : undefined;
    if (!el || r === undefined) return;
    const rowTop = headH + r * rowH;
    const rowBot = rowTop + rowH;
    if (rowTop < el.scrollTop) el.scrollTop = rowTop;
    else if (rowBot > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, rowBot - el.clientHeight);
  }, [zoom, activeCell, visIndex, rowH, scrollRef]);

  // Ctrl+roda zoom lokal lewat listener non-pasif: preventDefault pada event React pasif diabaikan browser.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey) return;
      ev.preventDefault();
      setZoom(zoomStep(getUi("rab.zoom", 1), ev.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [scrollRef, setZoom]);

  useLayoutEffect(() => {
    if (!reveal || reveal.done || !c) return;
    const el = scrollRef.current;
    if (!el) return;
    const r = visIndex.get(reveal.id);
    if (r === undefined) {
      if ((filter || qfilter !== "all") && c.byId.has(reveal.id)) {
        setFilter("");
        setQfilter("all");
      } else if (!c.byId.has(reveal.id)) setReveal({ ...reveal, done: true });
      return;
    }
    const rowBot = headH + (r + 1) * rowH;
    if (r * rowH < el.scrollTop || rowBot > el.scrollTop + el.clientHeight) {
      el.scrollTop = Math.max(0, r * rowH - (el.clientHeight - headH) / 2 + rowH / 2);
    }
    setReveal({ ...reveal, done: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal, visible, c, filter, qfilter, scrollRef, rowH]);

  // ---------- operasi seleksi massal ----------
  const editableCells = (pred: (r: Row, colKey: string) => boolean) => {
    const hits: { r: Row; colKey: string }[] = [];
    if (!gsel || !c) return hits;
    for (const box of gsel.boxes) {
      const ri0 = visIndex.get(box.a.id);
      const ri1 = visIndex.get(box.b.id);
      const ci0 = colIndex.get(box.a.col);
      const ci1 = colIndex.get(box.b.col);
      if (ri0 === undefined || ri1 === undefined || ci0 === undefined || ci1 === undefined) continue;
      const [r0, r1] = ri0 <= ri1 ? [ri0, ri1] : [ri1, ri0];
      const [c0, c1] = ci0 <= ci1 ? [ci0, ci1] : [ci1, ci0];
      for (let i = r0; i <= r1; i++) {
        const r = visible[i];
        for (let j = c0; j <= c1; j++) {
          const colKey = colKeys[j];
          if (!EDITABLE_COLS.has(colKey)) continue;
          if (pred(r, colKey)) hits.push({ r, colKey });
        }
      }
    }
    return hits;
  };
  /** preserveAhspValue=false untuk Cut: nilai memang dipindah, bukan sekadar dikosongkan. */
  const clearSelection = (preserveAhspValue = true) => {
    let locked = 0;
    const hits = editableCells((r, colKey) => {
      if (r.type === "group" && colKey !== "name") return false;
      if (colKey === "vol" && r.item.vol?.length) return (locked++, false);
      // Hanya AHSP dikenal yang mengunci harga; kode asing tidak boleh menyandera harga langsung.
      if (colKey === "price" && r.ahsp && ahspByCode(p, r.ahsp)) return (locked++, false);
      return true;
    });
    if (!hits.length) return toast(locked ? `${locked} sel terkunci (volume dari rincian / harga dari AHSP) dilewati` : "Tidak ada sel yang dapat dikosongkan");
    const byId = new Map<string, Row>();
    hits.forEach((h) => byId.set(h.r.id, h.r));
    const ok = mutate(`Kosongkan ${hits.length} sel`, (pp) => ({
      ...pp,
      items: pp.items.map((it) => {
        if (!byId.has(it.id)) return it;
        const out = { ...it };
        // Bila harga ikut dikosongkan eksplisit, jangan hidupkan lagi dari nilai AHSP.
        const priceJuga = hits.some((h) => h.r.id === it.id && h.colKey === "price");
        for (const h of hits) {
          if (h.r.id !== it.id) continue;
          if (out.type === "group" && h.colKey !== "name") continue;
          switch (h.colKey) {
            case "name": out.name = ""; break;
            case "unit": out.unit = ""; break;
            case "code": delete out.code; break;
            case "loc": delete out.loc; break;
            case "cat": delete out.cat; break;
            case "ahsp": {
              // Mode AHSP → langsung: nilai yang tampil tidak boleh hilang.
              const manual = out.price !== undefined || out.priceExpr !== undefined;
              if (preserveAhspValue && !priceJuga && out.ahsp && !manual && Number.isFinite(h.r.price) && h.r.price > 0) out.price = h.r.price;
              delete out.ahsp;
              break;
            }
            case "vol": out.qty = 0; delete out.qtyExpr; break;
            case "price": delete out.price; delete out.priceExpr; break;
          }
        }
        return out;
      }),
    }));
    if (!ok) return toast("Perubahan ditolak (revisi/sheet terkunci) — tidak ada sel berubah");
    toast(`${hits.length} sel dikosongkan${locked ? ` · ${locked} terkunci dilewati` : ""} — Ctrl+Z untuk mengurungkan`);
  };
  const fillDown = () => {
    if (!gsel || !c || !p) return;
    const hits: { id: string; colKey: string; value: string }[] = [];
    for (const box of gsel.boxes) {
      const ri0 = visIndex.get(box.a.id);
      const ri1 = visIndex.get(box.b.id);
      const ci0 = colIndex.get(box.a.col);
      const ci1 = colIndex.get(box.b.col);
      if (ri0 === undefined || ri1 === undefined || ci0 === undefined || ci1 === undefined) continue;
      const [r0, r1] = ri0 <= ri1 ? [ri0, ri1] : [ri1, ri0];
      const [c0, c1] = ci0 <= ci1 ? [ci0, ci1] : [ci1, ci0];
      for (let j = c0; j <= c1; j++) {
        const colKey = colKeys[j];
        if (!EDITABLE_COLS.has(colKey)) continue;
        const value = cellRaw(visible[r0], colKey, p);
        for (let i = r0 + 1; i <= r1; i++) {
          if (visible[i].type === "group" && colKey !== "name") continue;
          hits.push({ id: visible[i].id, colKey, value });
        }
      }
    }
    if (!hits.length) return;
    const ok = mutate(`Isi ke bawah (${hits.length} sel)`, (pp) => ({
      ...pp,
      items: pp.items.map((it) => {
        const my = hits.filter((h) => h.id === it.id);
        if (!my.length) return it;
        const out = { ...it };
        for (const h of my) {
          if (out.type === "group" && h.colKey !== "name") continue;
          if (h.colKey === "vol") {
            if (out.vol?.length) continue;
            const trimmed = h.value.trim();
            const v = parseNumeric(trimmed);
            out.qty = trimmed && v.ok ? (v.value as number) : 0;
            if (trimmed.startsWith("=") && v.ok) out.qtyExpr = trimmed;
            else delete out.qtyExpr;
          } else if (h.colKey === "price") {
            if (out.ahsp && ahspByCode(p, out.ahsp)) continue;
            const trimmed = h.value.trim();
            if (!trimmed) {
              delete out.price;
              delete out.priceExpr;
            } else {
              const v = parseNumeric(trimmed);
              if (v.ok) {
                out.price = v.value as number;
                if (trimmed.startsWith("=")) out.priceExpr = trimmed;
                else delete out.priceExpr;
              }
            }
          } else if (h.colKey === "name") out.name = h.value;
          else if (h.colKey === "unit") out.unit = h.value;
          else if (h.colKey === "ahsp") {
            const code = h.value ? h.value.replace(/\s+/g, "").toUpperCase() : "";
            if (!code) {
              // Mode AHSP → langsung: pertahankan nilai, jangan timpa harga manual/rumus.
              const manual = out.price !== undefined || out.priceExpr !== undefined;
              const old = c.byId.get(it.id);
              if (out.ahsp && !manual && old && Number.isFinite(old.price) && old.price > 0) out.price = old.price;
              delete out.ahsp;
            } else {
              const hit = findAhspHit(p, code);
              const def = hit ? ahspByCode(p, hit.code) : null;
              // Kode asing / AHSP tanpa komponen tidak diisi: arti kolom AHSP tetap utuh.
              if (hit && !(def && def.comps.length === 0)) {
                out.ahsp = hit.code;
                if (!out.unit?.trim()) out.unit = hit.unit;
                if (!out.name?.trim()) out.name = hit.name;
              }
            }
          } else if (h.colKey === "code") out.code = h.value || undefined;
          else if (h.colKey === "loc") out.loc = h.value || undefined;
          else if (h.colKey === "cat") out.cat = h.value || undefined;
        }
        return out;
      }),
    }));
    if (!ok) return toast("Perubahan ditolak (revisi/sheet terkunci) — tidak ada sel berubah");
    toast(`${hits.length} sel diisi dari baris pertama — Ctrl+Z untuk mengurungkan`);
  };
  const copySelection = (cut: boolean) => {
    if (!c || !p) return;
    const t = selToTSV(visible, visIndex, gsel ?? { boxes: activeCell ? [{ a: activeCell, b: activeCell }] : [], active: activeCell! }, p, colKeys, cellVer);
    if (!t) return;
    try {
      navigator.clipboard?.writeText(t);
    } catch {
      /* clipboard mungkin diblokir */
    }
    if (cut) clearSelection(false);
    else toast(`${t.split("\n").length} baris disalin`);
  };
  const doPaste = (text: string) => {
    // Himpunan kode yang sama dengan pemilih sel (master + customAhsp proyek).
    const a = analyzePaste(text, p);
    if (!a.rows.length || a.rows.every((r) => r.status === "empty")) {
      toast("Tidak ada data yang dapat ditempel");
      return;
    }
    // Kontrak N1: tempel dari Excel selalu lewat pratinjau; batal = nol perubahan.
    appStore.set({ paste: a });
  };
  // Registrasi focusGrid stabil (mount saja): tanpa jendela cleanup tiap render, dan selalu
  // menunjuk .rab-scroll yang masih terhubung (aman sesudah teardown/remount docking — X9).
  useEffect(() => {
    gridHooks.focusGrid = () => {
      const el = scrollRef.current?.isConnected ? scrollRef.current : document.querySelector<HTMLElement>(".rab-scroll");
      el?.focus({ preventScroll: true });
    };
    return () => {
      gridHooks.focusGrid = undefined;
    };
  }, [scrollRef]);
  useEffect(() => {
    gridHooks.fillDown = fillDown;
    return () => {
      gridHooks.fillDown = undefined;
    };
  });
  const onPaste = (e: React.ClipboardEvent) => {
    if (getEdit() || !p) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text.trim()) return;
    e.preventDefault();
    const acc = activeCell;
    const one = text.trim();
    // 1. Sel tunggal kompatibel -> tempel langsung tanpa dialog (termasuk angka, rumus =..., satuan, uraian, kode AHSP)
    if (acc && !/[\t\r\n]/.test(one) && EDITABLE_COLS.has(acc.col)) {
      if (acc.col === "ahsp") {
        const tok = resolveAhspPasteToken(p, one);
        startEdit(acc.id, "ahsp", tok.code);
        if (tok.action === "commit") commitEdit();
        else toast(tok.reason);
        return;
      }
      if (startEdit(acc.id, acc.col, one)) {
        if (!commitEdit()) toast(`Nilai "${one}" pada sel perlu diperiksa`);
      }
      return;
    }
    // 2. Tempel tabel Excel cerdas (1 s/d ribuan baris): jika 100% kompatibel tanpa galat & tidak ambigu -> terapkan instan 1 transaksi (bisa Ctrl+Z);
    // jika ada baris bermasalah atau pemetaan kolom ambigu -> buka pratinjau agar tidak terjadi korupsi diam-diam.
    const smart = analyzeSmartExcelPaste(text, p);
    if (smart.acceptedRows.length > 0 && smart.rejectedRows.length === 0 && !smart.ambiguousMapping) {
      const created = buildWorkItemsFromSmartPaste(smart.acceptedRows, newItemId);
      const afterIdx = acc ? p.items.findIndex((it) => it.id === acc.id) : -1;
      const ok = mutate(`Tempel ${created.length} baris dari Excel`, (cur) => {
        const nextItems = [...cur.items];
        if (afterIdx >= 0) nextItems.splice(afterIdx + 1, 0, ...created);
        else nextItems.push(...created);
        return { ...cur, items: nextItems };
      });
      if (ok) {
        toast(`${created.length} baris kompatibel dari Excel berhasil ditempel (Ctrl+Z untuk membatalkan semua)`);
        return;
      }
    }
    doPaste(text);
  };

  if (!p || !c) return null;
  const sum = ver.status === "ok" ? ver.summary : null;
  const verMsg = ver.status === "rejected" || ver.status === "unavailable" || ver.status === "error" ? ver.message : "";
  const bulatInfo = !!sum && sum.bulat !== sum.totalAkhir;
  const visibleItemCount = visible.filter((r) => r.type === "item").length;

  const startColResize = (e: RPE, k: string) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const handle = e.currentTarget as unknown as HTMLElement | null;
    const ci = colIndex.get(k);
    const w0 = ci !== undefined ? effWidths(widths)[ci] : (widths[k] ?? COL_MAP.get(k)?.w ?? 100);
    let w = w0;
    const wrap = wrapRef.current;
    document.body.classList.add("is-resizing-x");
    const move = (ev: PointerEvent) => {
      w = clampColWidth(w0 + (ev.clientX - x0) / (zoom || 1));
      // HUD lebar presisi di bawah pegangan (CSS ::after membaca data-w) tanpa render ulang React.
      if (handle) handle.dataset.w = String(w);
      if (wrap) {
        for (const [n, v] of Object.entries(rowVars({ ...widths, [k]: w }))) wrap.style.setProperty(n, v);
      }
    };
    const done = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("is-resizing-x");
      if (handle) delete handle.dataset.w;
      if (commit) setWidths({ ...widths, [k]: w });
      else if (wrap) {
        for (const [n, v] of Object.entries(rowVars(widths))) wrap.style.setProperty(n, v);
      }
    };
    const up = () => done(true);
    const cancel = () => done(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        done(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };
  const autoFit = (k: string) => {
    const sample = visible.slice(0, 400);
    let max = 8;
    for (const r of sample) {
      const len = cellRaw(r, k, p).length + 2;
      if (len > max) max = len;
    }
    const w = Math.ceil(max * 7) + 24;
    const cap = k === "name" ? 560 : 220;
    setWidths({ ...widths, [k]: Math.max(COL_MAP.get(k)?.w ?? 44, Math.min(cap, w)) });
  };
  const moveColOrder = (k: string, d: -1 | 1) => {
    const arr = [...order];
    const i = arr.indexOf(k);
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    setOrder(arr);
  };
  const isColShown = (k: string) => order.includes(k) && !hidden[k];
  const toggleCol = (k: string) => {
    const h = { ...hidden };
    if (isColShown(k)) {
      if (cols.length <= 1) return toast("Minimal satu kolom harus tetap tampil");
      h[k] = true;
      setHidden(h);
    } else {
      delete h[k];
      setHidden(h);
      if (!order.includes(k)) {
        const canon = ALL_COLS.findIndex((c2) => c2.k === k);
        const next = [...order];
        const ins = next.findIndex((ok) => ALL_COLS.findIndex((c2) => c2.k === ok) > canon);
        if (ins < 0) next.push(k);
        else next.splice(ins, 0, k);
        setOrder(next);
      }
    }
  };
  const columnMenu = (): MenuItem[] => [
    { head: "Kolom bawaan" },
    ...ALL_COLS.filter((c2) => c2.def).map((c2) => ({ label: c2.t, checked: isColShown(c2.k), run: () => toggleCol(c2.k) })),
    { sep: true },
    { head: "Kolom opsional" },
    ...ALL_COLS.filter((c2) => !c2.def).map((c2) => ({ label: c2.t, checked: isColShown(c2.k), run: () => toggleCol(c2.k) })),
    { sep: true },
    { label: "Kembalikan kolom bawaan", run: () => { setOrder(RAB_DEFAULT_ORDER); setHidden({}); setWidths({}); } },
  ];
  const headerMenu = (k: string, pos: { x: number; y: number }): MenuItem[] => [
    { label: isColShown(k) ? "Sembunyikan kolom" : "Tampilkan kolom", run: () => toggleCol(k) },
    { label: "Lebar otomatis", run: () => autoFit(k) },
    { sep: true },
    { label: "Geser ke kiri", run: () => moveColOrder(k, -1) },
    { label: "Geser ke kanan", run: () => moveColOrder(k, 1) },
    { sep: true },
    { label: "Atur kolom…", icon: Columns3, run: () => (appStore.set({ menu: { x: pos.x, y: pos.y, items: columnMenu() } }), undefined) },
  ];

  // virtualisasi
  const vStart = Math.max(0, Math.floor(scrollTop / rowH) - 8);
  const vEnd = Math.min(visible.length, Math.ceil((scrollTop + viewportH) / rowH) + 8);
  const rowsToRender = visible.slice(vStart, vEnd);
  const totalPad = visible.length * rowH;

  const gselActiveBox = gsel?.boxes[gsel.boxes.length - 1];
  const fillGeom = (() => {
    if (!gselActiveBox || !c || edit || !visible.length) return null;
    const ci1 = Math.max(colIndex.get(gselActiveBox.a.col) ?? 0, colIndex.get(gselActiveBox.b.col) ?? 0);
    if (!EDITABLE_COLS.has(colKeys[ci1] ?? "")) return null;
    const ws = effWidths(widths);
    let right = 0;
    for (let i = 0; i <= ci1; i++) right += ws[i] ?? 0;
    const ri = Math.max(visIndex.get(gselActiveBox.a.id) ?? 0, visIndex.get(gselActiveBox.b.id) ?? 0);
    return { left: right - 4, top: Math.min(ri * rowH + rowH - 4, Math.max(0, totalPad - 4)) };
  })();

  const beginFill = (e: RPE) => {
    e.preventDefault();
    e.stopPropagation();
    const el = scrollRef.current;
    const startBox = gsel?.boxes[gsel.boxes.length - 1];
    if (!el || !startBox || !p) return;
    const srcFrom = Math.min(visIndex.get(startBox.a.id) ?? 0, visIndex.get(startBox.b.id) ?? 0);
    const srcTo = Math.max(visIndex.get(startBox.a.id) ?? 0, visIndex.get(startBox.b.id) ?? 0);
    const ciA = colIndex.get(startBox.a.col) ?? -1;
    const ciB = colIndex.get(startBox.b.col) ?? -1;
    if (ciA < 0 || ciB < 0) return;
    const targetCols = colKeys.slice(Math.min(ciA, ciB), Math.max(ciA, ciB) + 1).filter((ck) => EDITABLE_COLS.has(ck));
    if (!targetCols.length) return;
    let lastRow = srcTo;
    const boxes0 = gsel?.boxes ?? [];
    const active0 = gsel!.active;
    const z = zoom || 1;
    document.body.classList.add("is-resizing-y");
    const move = (ev: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const yInBody = (ev.clientY - rect.top) / z + el.scrollTop / z - headH;
      const ri = Math.max(srcTo, Math.min(visible.length - 1, Math.floor(yInBody / rowH)));
      lastRow = ri;
      const boxes = [...boxes0.slice(0, -1), { ...startBox, b: { ...startBox.b, id: visible[ri]?.id ?? startBox.b.id } }];
      setGsel({ boxes, active: active0 });
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", onEsc, true);
      document.body.classList.remove("is-resizing-y");
      if (!commit) {
        setGsel({ boxes: boxes0, active: active0 });
        return;
      }
      const targetEnd = lastRow;
      if (targetEnd <= srcTo) return;
      const srcRows = visible.slice(srcFrom, srcTo + 1);
      const patches = new Map<string, Record<string, unknown>>();
      for (let i = srcTo + 1; i <= Math.min(targetEnd, visible.length - 1); i++) {
        const src = srcRows[(i - srcFrom) % srcRows.length];
        const dst = visible[i];
        const patch: Record<string, unknown> = {};
        let changed = false;
        for (const colKey of targetCols) {
          if (dst.type === "group" && colKey !== "name") continue;
          const value = cellRaw(src, colKey, p);
          switch (colKey) {
            case "name": patch.name = value; changed = true; break;
            case "unit": patch.unit = value; changed = true; break;
            case "code": patch.code = value || undefined; changed = true; break;
            case "loc": patch.loc = value || undefined; changed = true; break;
            case "cat": patch.cat = value || undefined; changed = true; break;
            case "ahsp": {
              const code = value ? value.replace(/\s+/g, "").toUpperCase() : "";
              if (!code) {
                // Mode AHSP → langsung: jangan hilangkan nilai; manual/rumus tidak ditimpa.
                const manual = dst.item.price !== undefined || dst.item.priceExpr !== undefined;
                patch.ahsp = undefined;
                if (dst.ahsp && !manual && Number.isFinite(dst.price) && dst.price > 0) patch.price = dst.price;
                changed = true;
              } else {
                const hit = findAhspHit(p, code);
                const def = hit ? ahspByCode(p, hit.code) : null;
                if (hit && !(def && def.comps.length === 0)) {
                  patch.ahsp = hit.code;
                  changed = true;
                }
              }
              break;
            }
            case "vol": {
              if (dst.item.vol?.length) continue;
              const trimmed = value.trim();
              const v = parseNumeric(trimmed);
              patch.qty = trimmed && v.ok ? (v.value as number) : 0;
              patch.qtyExpr = trimmed.startsWith("=") && v.ok ? trimmed : undefined;
              changed = true;
              break;
            }
            case "price": {
              if (dst.ahsp && ahspByCode(p, dst.ahsp)) continue;
              const trimmed = value.trim();
              if (!trimmed) {
                patch.price = undefined;
                patch.priceExpr = undefined;
                changed = true;
              } else {
                const v = parseNumeric(trimmed);
                if (v.ok) {
                  patch.price = v.value as number;
                  patch.priceExpr = trimmed.startsWith("=") ? trimmed : undefined;
                  changed = true;
                }
              }
              break;
            }
          }
        }
        if (changed) patches.set(dst.id, patch);
      }
      if (patches.size) {
        const ok = mutate(`Isi ke bawah (${patches.size} baris)`, (pp) => ({ ...pp, items: pp.items.map((it) => (patches.has(it.id) ? { ...it, ...patches.get(it.id) } : it)) }));
        if (!ok) return toast("Perubahan ditolak (revisi/sheet terkunci) — tidak ada baris berubah");
        toast(`${patches.size} baris diisi (${targetCols.length} kolom) — Ctrl+Z untuk mengurungkan`);
      }
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", onEsc, true);
  };

  const focusFormulaBar = () => {
    const focus = () => wrapRef.current?.querySelector<HTMLInputElement>("[data-fbar]")?.focus();
    if (!formulaBar) {
      setFormulaBar(true);
      const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => void }).requestAnimationFrame;
      if (raf) raf(focus);
      else setTimeout(focus, 0);
    } else focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (getEdit() || e.altKey || e.defaultPrevented) return;
    const k = e.key;
    const meta = e.ctrlKey || e.metaKey;
    if (meta && k.toLowerCase() === "c") return void (e.preventDefault(), copySelection(false));
    if (meta && k.toLowerCase() === "x") return void (e.preventDefault(), copySelection(true));
    if (meta && k.toLowerCase() === "d") return void (e.preventDefault(), fillDown());
    if (meta && k.toLowerCase() === "a") {
      // Pilih seluruh grid terlihat (satu kali = seluruh area data, seperti Excel).
      e.preventDefault();
      if (!visible.length || !colKeys.length) return;
      const a = { id: visible[0].id, col: colKeys[0] };
      const b = { id: visible[visible.length - 1].id, col: colKeys[colKeys.length - 1] };
      setGsel({ boxes: [{ a, b }], active: activeCell ?? a });
      if (activeCell) ensureColVisible(activeCell.col);
      return;
    }
    if (meta && k.toLowerCase() === "g") {
      e.preventDefault();
      const cur = activeCell?.id ?? sel;
      if (cur) {
        pendingScroll.current = true;
        selectItem(cur, true);
      }
      return;
    }
    if (meta && k === "Enter") {
      e.preventDefault();
      const multi = gsel?.boxes.some((b) => b.a.id !== b.b.id);
      if (multi) fillDown();
      else addAndEdit("item");
      return;
    }
    if ((e.shiftKey && k === "F10") || k === "ContextMenu") {
      if (activeCell) {
        e.preventDefault();
        const el = scrollRef.current?.querySelector<HTMLElement>(`[data-row="${activeCell.id}"] [data-col="${activeCell.col}"]`);
        const rect = el?.getBoundingClientRect();
        openMenu({ x: rect ? rect.left + 8 : 240, y: rect ? rect.bottom + 2 : 200 }, rabRowMenu(activeCell.id));
      }
      return;
    }
    if (k === "F3" && filter.trim()) {
      e.preventDefault();
      stepMatch(e.shiftKey ? -1 : 1, filter, c, visible, sel);
      return;
    }
    const delAct = gridDeleteKeyAction(e);
    if (delAct === "clear") return void (e.preventDefault(), clearSelection());
    if (delAct === "command") return; // Ctrl+Delete diteruskan ke perintah global Hapus Baris
    if (k === "Insert") return void (e.preventDefault(), addAndEdit("item"));
    if (k === "F2") {
      e.preventDefault();
      if (activeCell) startEdit(activeCell.id, activeCell.col);
      return;
    }
    if (k === "F4") {
      // Fokus ke formula bar tanpa mouse (kolom yang sama, panel yang sama).
      e.preventDefault();
      focusFormulaBar();
      return;
    }
    if (k === "Enter") {
      e.preventDefault();
      if (activeCell) startEdit(activeCell.id, activeCell.col);
      else if (visible.length && colKeys.length) focusCell(visible[0].id, colKeys[0]);
      return;
    }
    if (k.startsWith("Arrow")) {
      if (e.shiftKey && activeCell) {
        e.preventDefault();
        // Tanpa kotak seleksi tersimpan, Shift+panah memulai perluasan dari sel aktif (bukan diabaikan).
        const boxes = gsel ? [...gsel.boxes] : [{ a: activeCell, b: activeCell }];
        const last = { ...boxes[boxes.length - 1] };
        if (k === "ArrowDown" || k === "ArrowUp") {
          const d = k === "ArrowDown" ? 1 : -1;
          const i = (visIndex.get(last.b.id) ?? 0) + d;
          const t = visible[Math.max(0, Math.min(visible.length - 1, i))];
          if (t) {
            last.b = { ...last.b, id: t.id };
            const el = scrollRef.current;
            const ri = Math.max(0, Math.min(visible.length - 1, i));
            if (el) {
              const rowBot = headH + (ri + 1) * rowH;
              if (ri * rowH < el.scrollTop) el.scrollTop = ri * rowH;
              else if (rowBot > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, rowBot - el.clientHeight);
            }
          }
        } else {
          const ci = Math.max(0, Math.min(colKeys.length - 1, (colIndex.get(last.b.col) ?? 0) + (k === "ArrowRight" ? 1 : -1)));
          last.b = { ...last.b, col: colKeys[ci] };
          ensureColVisible(colKeys[ci]);
        }
        boxes[boxes.length - 1] = last;
        setGsel({ boxes, active: activeCell });
        return;
      }
      e.preventDefault();
      if (meta && (k === "ArrowDown" || k === "ArrowUp")) return jumpBoundary(k === "ArrowDown" ? 1 : -1);
      if (meta && (k === "ArrowLeft" || k === "ArrowRight") && colKeys.length) {
        const nc = k === "ArrowLeft" ? colKeys[0] : colKeys[colKeys.length - 1];
        setCol(nc);
        if (activeCell) setGsel({ boxes: [{ a: { id: activeCell.id, col: nc }, b: { id: activeCell.id, col: nc } }], active: { id: activeCell.id, col: nc } });
        ensureColVisible(nc);
        return;
      }
      if (k === "ArrowDown" || k === "ArrowUp") moveSel(k === "ArrowDown" ? 1 : -1);
      else moveCol(k === "ArrowRight" ? 1 : -1);
      return;
    }
    const page = pageKeyScope(e);
    if (page === "pass") return; // Ctrl+PageUp/PageDown = pindah tab panel (perintah global), bukan gulir grid
    if (page === "grid") {
      e.preventDefault();
      moveSel((k === "PageDown" ? 1 : -1) * Math.max(1, Math.floor((viewportH - headH) / rowH) - 1));
      return;
    }
    if (k === "Home" || k === "End") {
      e.preventDefault();
      const targetCol = colKeys.length ? (k === "Home" ? colKeys[0] : colKeys[colKeys.length - 1]) : null;
      if (e.shiftKey && activeCell && targetCol) {
        // Shift+Home/End memperluas seleksi ke ujung kolom (Ctrl+Shift = ujung baris), tidak menciutkan.
        const boxes = gsel ? [...gsel.boxes] : [{ a: activeCell, b: activeCell }];
        const last = boxes[boxes.length - 1];
        const endRow = meta ? (k === "Home" ? visible[0] : visible[visible.length - 1]) : undefined;
        boxes[boxes.length - 1] = { ...last, b: { id: endRow?.id ?? last.b.id, col: targetCol } };
        setGsel({ boxes, active: gsel?.active ?? activeCell });
        ensureColVisible(targetCol);
        return;
      }
      if (meta || !activeCell) {
        const t = k === "Home" ? visible[0] : visible[visible.length - 1];
        if (t && colKeys.length) {
          pendingScroll.current = true;
          selectItem(t.id);
          const cc = k === "Home" ? colKeys[0] : colKeys[colKeys.length - 1];
          setCol(cc);
          setGsel({ boxes: [{ a: { id: t.id, col: cc }, b: { id: t.id, col: cc } }], active: { id: t.id, col: cc } });
          ensureColVisible(cc);
        }
      } else if (colKeys.length) {
        const nc = k === "Home" ? colKeys[0] : colKeys[colKeys.length - 1];
        setCol(nc);
        setGsel({ boxes: [{ a: { id: activeCell.id, col: nc }, b: { id: activeCell.id, col: nc } }], active: { id: activeCell.id, col: nc } });
        ensureColVisible(nc);
      }
      return;
    }
    if (k === "Tab") {
      e.preventDefault();
      moveCol(e.shiftKey ? -1 : 1);
      return;
    }
    if (k === "Escape") {
      // Esc menciutkan seleksi rentang ke sel aktif (edit sel sudah ditangani editor sel).
      // Tanpa seleksi rentang, Esc dibiarkan mengalir ke penangan global (menu/flyout).
      if (gsel && shouldCollapseOnEsc(gsel.boxes)) {
        e.preventDefault();
        const a = gsel.active;
        setGsel({ boxes: [{ a, b: a }], active: a });
      }
      return;
    }
    if (k === " ") {
      // Spasi tidak menggulir halaman saat grid fokus; pada kelompok ia melipat/membuka.
      e.preventDefault();
      const r2 = sel ? c.byId.get(sel) : undefined;
      if (r2?.type === "group") toggleCollapse(r2.id);
      return;
    }
    if (k.length === 1 && !meta && k !== " ") {
      if (activeCell) {
        if (startEdit(activeCell.id, activeCell.col, k)) e.preventDefault();
      } else if (visible.length && colKeys.length) {
        // Grid fokus tanpa sel aktif: mulai dari sel pertama yang terlihat.
        const id0 = visible[0].id;
        const col0 = colKeys[0];
        focusCell(id0, col0);
        if (startEdit(id0, col0, k)) e.preventDefault();
      }
    }
  };

  const onPointerDownRow = (e: RPE) => {
    const el = e.target as HTMLElement;
    if (el.closest("input,select,textarea,button:not([data-tw]),.ahsp-pop,.cell-err")) return;
    const h = el.closest("[data-row]") as HTMLElement | null;
    if (!h || e.button !== 0) return;
    const id = h.dataset.row!;
    const cell = (el.closest("[data-col]") as HTMLElement | null)?.dataset.col ?? "name";
    // Kontrak Excel (N1 §5.6): klik sel lain di grid yang sama mengonfirmasi edit aktif;
    // jika rumus tidak valid, tetap tahan fokus di sel galat.
    const ed = getEdit();
    if (ed && (ed.id !== id || ed.col !== cell) && !commitEdit()) {
      e.preventDefault();
      (document.querySelector(".cell-ed") as HTMLElement | null)?.focus({ preventScroll: true });
      return;
    }
    if (el.closest("[data-tw]")) {
      toggleCollapse(id);
      return;
    }
    focusCell(id, cell, e);
    const move = (ev: PointerEvent) => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
      const rowEl = t?.closest?.("[data-row]") as HTMLElement | null;
      const colEl = t?.closest?.("[data-col]") as HTMLElement | null;
      if (!rowEl || !colEl) return;
      const id2 = rowEl.dataset.row!;
      const col2 = colEl.dataset.col!;
      const latest = getUi<GridSel | null>(pkey("gsel"), null); // baca store terkini
      const boxes = latest ? [...latest.boxes] : [{ a: { id, col: cell }, b: { id, col: cell } }];
      boxes[boxes.length - 1] = { ...boxes[boxes.length - 1], b: { id: id2, col: col2 } };
      setGsel({ boxes, active: { id: id2, col: col2 } });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const advRows = advisoryIds.map((id) => c.byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r && r.type === "item");
  return (
    <div className="rab" ref={wrapRef} style={rowVars(widths) as CSSProperties}>
      {advRows.length > 0 && (
        <div className="notice" data-u06-advisory role="alert" style={{ margin: 6, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <TriangleAlert />
          <span><b>Tinjau ulang lingkup:</b> {advRows.map((r) => `${r.path} ${r.name}`).join("; ")} ditambahkan di bawah aktivitas yang sudah tertermin. Termin dan opname lama tidak berubah oleh penambahan ini — periksa apakah lingkup baru perlu revisi terpisah.</span>
          <span className="grow" />
          <button type="button" className="btn sm" data-act="u06-new-revision" onClick={() => { const nid = duplicateProject(p.id); if (nid) { openProject(nid); setAdvisoryIds([]); toast("Revisi terpisah dibuat sebagai salinan proyek — riwayat termin proyek asal tidak berubah"); } }}>Buat revisi terpisah (salin proyek)</button>
          <button type="button" className="btn sm" aria-label="Tutup permintaan tinjau ulang" onClick={() => setAdvisoryIds([])}>Tutup</button>
        </div>
      )}
      <div className="ptool">
        <label className="srch" title="Saring baris (Ctrl+F · Enter/F3 hasil berikutnya)">
          <Search />
          <input
            id="rab-filter"
            value={filter}
            placeholder="Cari uraian / AHSP / kode…"
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setFilter("");
                rabApi.focus();
              } else if ((e.key === "Enter" || e.key === "F3") && filter.trim()) {
                e.preventDefault();
                stepMatch(e.shiftKey ? -1 : 1, filter, c, visible, sel);
              }
            }}
          />
          {filter && (
            <button type="button" className="srch-x" aria-label="Hapus filter pencarian" title="Bersihkan (Esc)" onClick={() => { setFilter(""); rabApi.focus(); }}>
              <X />
            </button>
          )}
        </label>
        <select className="qfilter" data-qfilter aria-label="Filter cepat RAB" value={qfilter} title="Filter cepat" onChange={(e) => setQfilter(e.target.value)}>
          {QUICK_FILTER.map(([k, t]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
        <span className="sep" />
        <button className="tbtn" onClick={() => setAllCollapsed(false)} aria-label="Buka semua bab" title="Buka semua bab">
          <ChevronsUpDown />
        </button>
        <button className="tbtn" onClick={() => setAllCollapsed(true)} aria-label="Lipat semua bab" title="Lipat semua bab">
          <ChevronsDownUp />
        </button>
        <button className="tbtn" onClick={() => { const el = scrollRef.current; const r = activeCell ? visIndex.get(activeCell.id) : undefined; if (el && r !== undefined) el.scrollTop = Math.max(0, r * rowH - (el.clientHeight - headH) / 2); }} aria-label="Ke pekerjaan aktif" title="Kembali ke pekerjaan aktif (Ctrl+G)">
          <LocateFixed />
        </button>
        {filter && (
          <>
            <button className="tbtn" onClick={() => stepMatch(-1, filter, c, visible, sel)} aria-label="Hasil sebelumnya" title="Hasil sebelumnya (Shift+F3)">
              <ChevronUp />
            </button>
            <button className="tbtn" onClick={() => stepMatch(1, filter, c, visible, sel)} aria-label="Hasil berikutnya" title="Hasil berikutnya (F3)">
              <ChevronDown />
            </button>
          </>
        )}
        <span className="sep" />
        <button className="tbtn dup" data-act="add-item" onClick={() => addAndEdit("item")} aria-label="Tambah pekerjaan" title="Tambah pekerjaan (Insert)">
          <Plus />
          <span className="lbl">Pekerjaan</span>
        </button>
        <button className="tbtn dup" data-act="add-bab" onClick={() => addAndEdit("bab")} aria-label="Tambah bab" title="Tambah bab (Alt+B)">
          <Rows2 />
          <span className="lbl">Bab</span>
        </button>
        <span className="sep" />
        <button className={cls("tbtn", formulaBar && "on")} data-testid="rab-formulabar-toggle" onClick={() => { const hide = formulaBar; setFormulaBar(!formulaBar); if (hide && typeof document !== "undefined" && document.activeElement?.closest?.(".fbar")) rabApi.focus(); }} aria-pressed={formulaBar} aria-label="Toggle formula bar" title="Tampilkan / sembunyikan formula bar">
          <LayoutTemplate />
        </button>
        <button className="tbtn" data-act="columns" onClick={(e) => openMenu(e, columnMenu())} aria-label="Atur kolom" title="Atur kolom yang tampil">
          <Columns3 />
          <span className="lbl">Kolom</span>
        </button>
        <button className="tbtn" onClick={() => setDensity(density === "compact" ? "standard" : density === "standard" ? "comfortable" : "compact")} aria-label={`Kepadatan baris ${density}`} title={`Kepadatan baris: ${density === "compact" ? "Rapat" : density === "standard" ? "Standar" : "Lega"} — klik untuk ganti`}>
          <Rows2 style={{ width: density === "compact" ? 12 : density === "standard" ? 14 : 17 }} />
        </button>
        <button className="tbtn" data-testid="rab-zoom-out" onClick={() => setZoom(Math.max(0.75, Math.round((zoom - 0.1) * 10) / 10))} aria-label="Perkecil" title="Perkecil (Ctrl+roda, Ctrl+-)">
          <ZoomOut />
        </button>
        <button className="zoomlbl" data-testid="rab-zoom" onClick={() => setZoom(1)} title="Kembalikan perbesaran ke 100% (Ctrl+0)" aria-label={`Perbesaran ${Math.round(zoom * 100)}%`}>{Math.round(zoom * 100)}%</button>
        <button className="tbtn" data-testid="rab-zoom-in" onClick={() => setZoom(Math.min(1.5, Math.round((zoom + 0.1) * 10) / 10))} aria-label="Perbesar" title="Perbesar (Ctrl+roda, Ctrl+=)">
          <ZoomIn />
        </button>
        <span className="grow" />
        {(filter || qfilter !== "all") && (
          <span className="chip warn">
            Filter · {visibleItemCount}/{c.nItems}
            <button onClick={() => { setFilter(""); setQfilter("all"); }}>
              hapus
            </button>
          </span>
        )}
        {issueCount > 0 && (
          <button
            className={cls("chip warn btn-chip", qfilter === "iss" && "on")}
            title={qfilter === "iss" ? "Tampilkan semua baris" : `Saring ${issueCount} pekerjaan bermasalah (klik kanan / klik untuk saring)`}
            onClick={() => setQfilter(qfilter === "iss" ? "all" : "iss")}
          >
            <TriangleAlert style={{ width: 11, height: 11 }} /> {issueCount} periksa
          </button>
        )}
        {nNote > 0 && (
          <button
            className={cls("chip btn-chip", qfilter === "note" && "on")}
            title={qfilter === "note" ? "Tampilkan semua baris" : "Saring pekerjaan yang memiliki catatan"}
            onClick={() => { setQfilter(qfilter === "note" ? "all" : "note"); openPanel("tool.note"); }}
          >
            {nNote} catatan
          </button>
        )}
        {edit && (
          <button className={cls("chip draft btn-chip", edit.error && "err")} onClick={() => (document.querySelector(".cell-ed") as HTMLElement | null)?.focus({ preventScroll: true })}>
            {edit.error ? "Galat sel" : "Draf sel"}
          </button>
        )}
      </div>
      {p.multiRab && (
        <MultiSheetBar
          p={p}
          navOpen={false}
          onNavigator={() => openPanel("tool.nav")}
          toolsOpen={multiToolsOpen}
          onTools={() => setMultiToolsOpen((v) => !v)}
        />
      )}
      {multiToolsOpen && (
        <div className="multi-rab-drawer multi-tools-drawer" id="multi-tools-drawer" data-testid="multi-tools-drawer">
          <MultiWorkspace p={p} onClose={() => setMultiToolsOpen(false)} onOpenNavigator={() => { setMultiToolsOpen(false); openPanel("tool.nav"); }} />
        </div>
      )}
      <FormulaBar p={p} activeCell={activeCell} edit={edit} />
      <div
        className="rab-scroll"
        ref={scrollRef}
        tabIndex={0}
        style={{ zoom } as CSSProperties}
        onPointerDown={onPointerDownRow}
        onKeyDown={onKey}
        onCopy={(e) => {
          if (getEdit() || !c) return;
          const t = selToTSV(visible, visIndex, gsel ?? { boxes: activeCell ? [{ a: activeCell, b: activeCell }] : [], active: activeCell! }, p, colKeys, cellVer);
          e.clipboardData.setData("text/plain", t);
          e.preventDefault();
        }}
        onPaste={onPaste}
        onKeyDownCapture={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
            e.preventDefault();
            (document.getElementById("rab-filter") as HTMLInputElement | null)?.focus();
          } else if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "m") {
            // Pintasan lokal membuka Navigator Proyek terpadu di sisi kiri.
            e.preventDefault();
            e.stopPropagation();
            openPanel("tool.nav");
          }
        }}
        onDoubleClick={(e) => {
          const el = e.target as HTMLElement;
          const row = el.closest("[data-row]") as HTMLElement | null;
          const colEl = el.closest("[data-col]") as HTMLElement | null;
          if (row && colEl && !el.closest("[data-tw]")) startEdit(row.dataset.row!, colEl.dataset.col!);
        }}
        onContextMenu={(e) => {
          const el = e.target as HTMLElement;
          if (el.closest("input,textarea,select")) return;
          e.preventDefault();
          const hh = el.closest(".hc") as HTMLElement | null;
          if (hh) {
            const k = hh.dataset.col!;
            openMenu(e, headerMenu(k, { x: e.clientX, y: e.clientY }));
            return;
          }
          const rh = el.closest("[data-row]") as HTMLElement | null;
          if (rh) rabRowMenu(rh.dataset.row!).length && openMenu(e, rabRowMenu(rh.dataset.row!));
        }}
      >
        <div className="rab-inner" role="treegrid" aria-label="Rencana Anggaran Biaya" aria-rowcount={visible.length + 1} aria-colcount={cols.length} aria-multiselectable="true">
          <div className="rh" role="row" aria-rowindex={1}>
            {cols.map((x, xi) => (
              <div key={x.k} role="columnheader" aria-colindex={xi + 1} data-col={x.k} className={cls("hc", x.num && "num", x.k === "no" && "sk0", x.k === "name" && "sk1")} title={x.tip}>
                {x.t}
                <span className="col-rz" onPointerDown={(e) => startColResize(e, x.k)} onDoubleClick={() => autoFit(x.k)} title="Seret untuk mengubah lebar · klik ganda = lebar otomatis" />
              </div>
            ))}
          </div>
          <div className="rab-pad" style={{ position: "relative", height: totalPad }}>
            {rowsToRender.map((r, i) => (
              <RowView
                key={r.id}
                r={r}
                ri={vStart + i}
                selCols={intervals.get(vStart + i)}
                activeCol={activeCell && activeCell.id === r.id ? colIndex.get(activeCell.col) ?? null : null}
                isActiveRow={activeCell?.id === r.id}
                colKeys={colKeys}
                cols={cols}
                edit={edit && edit.id === r.id ? edit : null}
                collapsed={!!collapsed[r.id]}
                total={vok && vresp.status === "ok" ? vresp.response.direct * markup : c.total}
                notes={p.notes}
                vrow={vrows?.get(r.id) ?? null}
                vok={vok}
                vtitle={vtitle}
                ahspKnown={!r.ahsp || !!ahspByCode(p, r.ahsp)}
              />
            ))}
            {fillGeom && <div className="fill-handle" style={{ left: fillGeom.left, top: fillGeom.top }} onPointerDown={beginFill} title="Tarik untuk mengisi ke bawah (pola seleksi)" />}
          </div>
          {c.rows.length === 0 && (
            <div className="rab-empty">
              <h3>RAB masih kosong</h3>
              <p>Mulai dengan salah satu cara berikut. Model BIM tidak diperlukan.</p>
              <div className="acts">
                <button className="btn primary" data-act="first-bab" onClick={() => addAndEdit("bab")}>
                  <Rows2 /> Tambah Bab pertama
                </button>
                <button className="btn" data-act="first-item" onClick={() => addAndEdit("item")}>
                  <Plus /> Tambah Pekerjaan langsung
                </button>
                <button className="btn" data-act="template" onClick={() => mutate("Pakai struktur bab standar", (pp) => ({ ...pp, items: [...pp.items, ...TEMPLATE_BAB.slice().map((n) => ({ id: newItemId(), level: 0, type: "group" as const, name: n }))] }))}>
                  <LayoutTemplate /> Pakai struktur bab standar
                </button>
              </div>
              <p className="hint">
                Bisa juga menyalin baris dari Excel (Uraian | Satuan | Volume | Harga) lalu menekan <kbd>Ctrl</kbd>+<kbd>V</kbd>.
                <br />
                <kbd>Insert</kbd> pekerjaan · <kbd>Enter</kbd>/<kbd>F2</kbd> ubah sel · <kbd>=30*((0,6+0,5)/2)*1*1</kbd> pada kolom Volume · <kbd>Ctrl</kbd>+<kbd>Z</kbd> urungkan
              </p>
            </div>
          )}
          {c.rows.length > 0 && visible.length === 0 && <div className="rab-empty"><p>Tidak ada pekerjaan yang cocok dengan filter.</p></div>}
        </div>
      </div>
      <div className={cls("rab-foot", !footOpen && "collapsed")} data-testid="rab-foot">
        <button
          type="button"
          className="foot-tgl"
          data-testid="rab-foot-toggle"
          aria-expanded={footOpen}
          aria-controls={footOpen ? "rab-foot-detail" : undefined}
          aria-label={footOpen ? "Lipat panel bawah" : "Buka panel bawah"}
          title={footOpen ? "Lipat panel bawah — total tetap ringkas" : "Buka panel bawah (ringkasan total)"}
          onClick={() => setFootOpen(!footOpen)}
        >
          <ChevronDown style={footOpen ? undefined : { transform: "rotate(180deg)" }} />
        </button>
        {footOpen ? (
          <div className="rab-foot-body" id="rab-foot-detail">
            <span>
              {c.nItems} pekerjaan · {visible.length} baris
            </span>
            {(() => {
              if (!gsel) return null;
              const seen = new Set<string>();
              let nNum = 0;
              let sumV = 0;
              let isMoney = false;
              let isVol = false;
              for (const box of gsel.boxes) {
                const ri0 = visIndex.get(box.a.id);
                const ri1 = visIndex.get(box.b.id);
                const ci0 = colIndex.get(box.a.col);
                const ci1 = colIndex.get(box.b.col);
                if (ri0 === undefined || ri1 === undefined || ci0 === undefined || ci1 === undefined) continue;
                for (let i = Math.min(ri0, ri1); i <= Math.max(ri0, ri1); i++) {
                  const r = visible[i];
                  if (!r || r.type !== "item") continue;
                  for (let j = Math.min(ci0, ci1); j <= Math.max(ci0, ci1); j++) {
                    const ck = colKeys[j];
                    if (ck !== "vol" && ck !== "price" && ck !== "total") continue;
                    const key = `${r.id}:${ck}`;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const vr = cellVer?.get(r.id);
                    if (ck === "vol") { sumV += vr ? vr.qty : r.volume; isVol = true; nNum++; }
                    else if (ck === "price" && vr && (r.ahsp || r.item.price !== undefined)) { sumV += vr.hsp; isMoney = true; nNum++; }
                    else if (ck === "total" && vr) { sumV += vr.amount; isMoney = true; nNum++; }
                  }
                }
              }
              if (nNum < 2) return null;
              const label = isMoney && !isVol ? `Rp ${rp(sumV)}` : fmt(sumV, 2);
              return (
                <span className="sel-stat" data-sel-stat title={`Jumlah ${nNum} sel angka terpilih (hanya baris pekerjaan, tidak menghitung ulang subtotal bab)${precisionTitle(sumV) ? ` · ${precisionTitle(sumV)}` : ""}`}>
                  Dipilih {nNum} · Σ <b>{label}</b>
                </span>
              );
            })()}
            <span className="grow" />
            {sum ? (
              <>
                <span className="sb" data-sb="engine" title={ver.modeLabel}>{ver.modeLabel}</span>
                <span className="opt3" title={`Biaya langsung kanonis (dasar RAP) via mesin berversi · presisi ${fmt(sum.rap, 2)}`}>
                  Biaya langsung <b>Rp {rp(sum.rap)}</b>
                </span>
                <span className="opt2" title={`Jumlah sebelum pajak (A, markup proyek sekali) · presisi ${fmt(sum.a, 2)}`}>
                  Jumlah <b>Rp {rp(sum.a)}</b>
                </span>
                <span className="opt" title={`Dasar pengenaan pajak = A − NONPPN dari Item.source (${rp(sum.x)}) · presisi ${fmt(sum.dpp, 2)}`}>
                  DPP <b>Rp {rp(sum.dpp)}</b>
                </span>
                <span className="opt">
                  PPN {fmt(sum.ppnRate, 0)}% <b>Rp {rp(sum.pajak)}</b>
                </span>
                <span className="tot" title={`Total akhir termasuk pajak (sebelum pembulatan proyek) · presisi ${fmt(sum.totalAkhir, 2)}`}>
                  Total <b>Rp {rp(sum.totalAkhir)}</b>
                </span>
                {bulatInfo && (
                  <span className="opt3" title="Total sesudah pembulatan proyek kanonis">
                    dibulatkan <b>Rp {rp(sum.bulat)}</b>
                  </span>
                )}
              </>
            ) : (
              <span className="opt err" data-total-unavailable title={ver.status === "loading" ? "Menghitung via invoke next_compute…" : verMsg}>
                {ver.status === "loading" ? "Menghitung…" : ver.modeLabel}
              </span>
            )}
          </div>
        ) : (
          <span className="foot-mini" data-testid="rab-foot-mini" title={sum ? "Ringkasan panel bawah dilipat" : undefined}>
            {sum ? (
              <>Total <b>Rp {rp(sum.totalAkhir)}</b></>
            ) : ver.status === "loading" ? (
              "Menghitung…"
            ) : (
              ver.modeLabel
            )}
          </span>
        )}
      </div>
      <datalist id="unit-list">
        {UNITS.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
    </div>
  );
}
