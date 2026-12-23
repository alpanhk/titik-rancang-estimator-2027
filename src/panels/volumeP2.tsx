"use client";
// P2 (A2) - WORKSHEET VOLUME pada panel yang ada + kalkulator.
// Kontrak: P/agen/1/api.md §7.1/§8. Ribbon dan gaya panel lama dipertahankan.
// Hitung/rumus selalu lewat mesin P3 (volumeP3.ts); tulis proyek lewat transaksi P1.
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronLeft, ChevronRight, EyeOff, Plus, RotateCcw, Search, Settings2, Trash2, X } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, parseNum } from "@/core/format";
import type { VolKind, VolRow, VolumeCell, VolumeColumn, VolumeTable as VolumeTableModel, VolumeUnit, WorkItem } from "@/domain/types";
import { VOL_KINDS, volRowValue } from "@/domain/volume";
import { activeVolumeTable, columnById, newVolumeTableId, tableOutputColumn, validateVolumeProject, volumeContextOf } from "@/domain/volumeP1";
import {
  EMPTY_COLUMN_PREFS,
  FORMULA_PRESETS,
  VOL_STANDARD_HELP,
  VOL_STANDARD_KEYS,
  appendTableRow,
  applyPrefsToTable,
  applyTablePaste,
  autocompleteParameters,
  tableCellAddress,
  cellDisplay,
  cellRawText,
  cellStatus,
  clearTableRange,
  columnDeleteBlockers,
  duplicateTableRows,
  evaluateTable,
  insertSuggestion,
  insertTableRows,
  locationHint,
  moveColumnInTable,
  newVolumeWorksheet,
  normalizeColumnPrefs,
  normalizeSelection,
  orderedColumns,
  outputCandidates,
  parseTabularText,
  previewFill,
  previewFillRange,
  previewTablePaste,
  removeColumnPermanently,
  removeTableRows,
  renameColumn,
  restoreDefaultColumns,
  selectionSize,
  setColumnDec,
  setColumnDecimals,
  setColumnLabel,
  setColumnUnit,
  setColumnWidth,
  setColumnWidthInTable,
  tableFormulaContext,
  tableRangeRowIds,
  tableRangeTsv,
  tableToTsv,
  toggleColumnHidden,
  visibleColumns,
  wordAt,
  type FillPreview,
  type GridSelection,
  type TablePastePreview,
  type VolColumnPrefs,
} from "@/domain/volumeP2";
import { evaluateTableCell } from "@/domain/volumeP3";
import { columnDeleteImpact } from "@/domain/volumeP9";
import { ReferencePicker } from "@/panels/volumeP4";
import { ParameterPicker } from "@/panels/volumeP5";
import { collectProjectParameters } from "@/domain/volumeP5";
import { dropWorksheetDraft, getWorksheetDraft, restorableDraftText, saveWorksheetDraft, worksheetDraftKey } from "@/panels/worksheetDrafts";
export { clearWorksheetDrafts, worksheetDraftCount } from "@/panels/worksheetDrafts";
import { redo, setActiveVolumeTable, setVolumeCell, setVolumeTable, undo, useVolumeBlock } from "@/state/project";
import { pkey, useUi } from "@/state/ui";
import { Empty, useCtxRow } from "./common";

// ---------- kalkulator bergambar (dipakai VolumePanel lama & CalcPanel) ----------
const fv = (n?: number) => fmt(n ?? 0, 2);

export function exprWith(r: VolRow) {
  const m: Record<string, number | undefined> = { n: r.n, P: r.p, L1: r.l, L2: r.l2, L: r.l, T: r.t, k: r.k };
  return VOL_KINDS[r.kind].expr.replace(/L1|L2|n|P|L|T|k/g, (t) => fv(m[t]));
}

export function Sketch({ r }: { r: VolRow }) {
  const k = r.kind;
  const lab = (x: number, y: number, t: string, anchor: "start" | "middle" | "end" = "middle") => (
    <text x={x} y={y} textAnchor={anchor} className="sk-t">
      {t}
    </text>
  );
  if (k === "trap")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        <polygon points="36,28 184,28 152,98 68,98" className="sk-f hi" />
        <line x1="36" y1="20" x2="184" y2="20" className="sk-d" />
        <line x1="68" y1="108" x2="152" y2="108" className="sk-d" />
        <line x1="196" y1="28" x2="196" y2="98" className="sk-d" />
        {lab(110, 15, `L1 = ${fv(r.l)}`)}
        {lab(110, 121, `L2 = ${fv(r.l2)}`)}
        {lab(200, 66, `T = ${fv(r.t)}`, "start")}
        {lab(110, 68, `P = ${fv(r.p)}  ·  n = ${fv(r.n)}`)}
      </svg>
    );
  if (k === "pl")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        <rect x="34" y="24" width="150" height="76" className="sk-f hi" />
        {lab(109, 116, `P = ${fv(r.p)}`)}
        {lab(30, 66, `L = ${fv(r.l)}`, "end")}
        {lab(109, 66, `n = ${fv(r.n)}`)}
      </svg>
    );
  if (k === "p")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        <line x1="24" y1="66" x2="196" y2="66" className="sk-l" />
        <line x1="24" y1="56" x2="24" y2="76" className="sk-d" />
        <line x1="196" y1="56" x2="196" y2="76" className="sk-d" />
        {lab(110, 54, `P = ${fv(r.p)}`)}
        {lab(110, 92, `n = ${fv(r.n)}`)}
      </svg>
    );
  if (k === "n")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <rect key={i} x={40 + (i % 4) * 38} y={30 + Math.floor(i / 4) * 34} width="22" height="22" className="sk-f hi" />
        ))}
        {lab(110, 116, `n = ${fv(r.n)} (jumlah)`)}
      </svg>
    );
  const side = k === "keliling" || k === "sisi2" || k === "balok3";
  return (
    <svg viewBox="-30 0 280 132" className="sketch">
      <polygon points="30,52 70,26 190,26 150,52" className={cls("sk-f", !side && "hi")} />
      <polygon points="30,52 150,52 150,100 30,100" className="sk-f hi" />
      <polygon points="150,52 190,26 190,74 150,100" className={cls("sk-f", (k === "keliling" || !side) && "hi")} />
      {lab(90, 116, `P = ${fv(r.p)}`)}
      {k !== "sisi2" && lab(180, 98, `L = ${fv(r.l)}`, "start")}
      {lab(26, 80, `T = ${fv(r.t)}`, "end")}
      {lab(110, 16, k === "faktor" ? `n = ${fv(r.n)} · k = ${fv(r.k)}` : k === "balok3" ? `n = ${fv(r.n)} · bawah + 2 sisi` : k === "sisi2" ? `n = ${fv(r.n)} · 2 sisi` : k === "keliling" ? `n = ${fv(r.n)} · 4 sisi` : `n = ${fv(r.n)}`)}
    </svg>
  );
}

// ---------- kalkulator (kontrak VolumeCalculatorProps) ----------

export interface VolumeCalculatorProps {
  initial?: VolRow;
  onApply?: (r: VolRow) => void;
  /** Tambahan opsional: mode terkendali & tampilan. */
  value?: VolRow;
  onChange?: (r: VolRow) => void;
  sketch?: (r: VolRow) => ReactNode;
  applyLabel?: string;
  applyHint?: string;
  applyDisabled?: boolean;
}

const CALC_DEFAULT: VolRow = { id: "calc", ket: "Galian pondasi menerus", kind: "trap", n: 1, p: 60, l: 1.2, l2: 0.8, t: 0.9, k: 1 };
const CALC_LABEL: Record<string, string> = { p: "P — panjang", l: "L — lebar", l2: "L2 — lebar bawah", t: "T — tinggi / tebal / kedalaman", k: "k — faktor" };

/** Isian angka dengan draf lokal: teks tidak sah tidak pernah menjadi 0 diam-diam. */
function NumField({ value, onCommit, label }: { value: number; onCommit: (n: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className="ni"
      inputMode="decimal"
      aria-label={label}
      value={draft ?? String(value)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseNum(e.target.value);
        if (n !== null) onCommit(n);
      }}
      onBlur={() => setDraft(null)}
    />
  );
}

export function VolumeCalculator({ initial, onApply, value, onChange, sketch, applyLabel = "Tambahkan ke pekerjaan aktif", applyHint, applyDisabled }: VolumeCalculatorProps) {
  const [inner, setInner] = useState<VolRow>(initial ?? CALC_DEFAULT);
  const st = value ?? inner;
  const set = (r: VolRow) => (onChange ? onChange(r) : setInner(r));
  const K = VOL_KINDS[st.kind];
  const val = volRowValue(st);
  return (
    <div className="calc" data-testid="volume-calculator">
      {sketch ? sketch(st) : null}
      <div className="frm">
        <label>Bentuk / rumus</label>
        <select className="ni" value={st.kind} onChange={(e) => set({ ...st, kind: e.target.value as VolKind })} aria-label="Bentuk rumus volume">
          {(Object.keys(VOL_KINDS) as VolKind[]).map((k) => (
            <option key={k} value={k}>
              {VOL_KINDS[k].label}
            </option>
          ))}
        </select>
        <label>Keterangan</label>
        <input className="ni" value={st.ket} onChange={(e) => set({ ...st, ket: e.target.value })} aria-label="Keterangan baris volume" />
        <label>n — jumlah (Q)</label>
        <NumField value={st.n} onCommit={(n) => set({ ...st, n })} label="n jumlah" />
        {K.f.map((f) => (
          <span key={f} style={{ display: "contents" }}>
            <label>{st.kind === "trap" && f === "l" ? "L1 — lebar atas" : CALC_LABEL[f]}</label>
            <NumField value={st[f] ?? 0} onCommit={(n) => set({ ...st, [f]: n })} label={`dimensi ${f}`} />
          </span>
        ))}
      </div>
      <div className="calc-res">
        <span>V = {K.expr}</span>
        <span>= {exprWith(st)}</span>
        <b>= {fmt(val, 3)}</b>
      </div>
      <button className="btn primary" data-testid="calc-apply" disabled={applyDisabled} title={applyHint} onClick={() => onApply?.(st)}>
        <Plus /> {applyLabel}
      </button>
      {applyHint ? <div className="muted small">{applyHint}</div> : null}
    </div>
  );
}

// ---------- util kecil panel ----------

const helpOf = (col: VolumeColumn): string => {
  const key = (VOL_STANDARD_KEYS as readonly string[]).find((k) => `VCSTD-${k.toUpperCase()}` === col.id);
  const h = key ? VOL_STANDARD_HELP[key as keyof typeof VOL_STANDARD_HELP] : null;
  return h ? `${h.arti} (${h.satuan})${h.contoh ? ` · contoh: ${h.contoh}` : ""}` : `${col.name}${col.unit ? ` (${col.unit})` : ""}`;
};

const STATUS_LABEL: Record<string, string> = { ok: "sah", warn: "peringatan", error: "galat", stale: "kedaluwarsa", empty: "kosong" };

const paramNamesOf = (t: VolumeTableModel): string[] => {
  const out: string[] = [];
  const push = (s: string) => {
    if (s && !out.includes(s)) out.push(s);
  };
  for (const c of t.columns) {
    push(c.name.trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, ""));
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(c.name.trim())) push(c.name.trim());
    push(c.id);
  }
  return out;
};

const colWidthOf = (col: VolumeColumn, prefs: VolColumnPrefs): number => prefs.width?.[col.id] ?? col.width ?? 76;
const labelOf = (col: VolumeColumn, prefs: VolColumnPrefs): string => prefs.label?.[col.id] ?? col.name;
const decOf = (col: VolumeColumn, prefs: VolColumnPrefs): number => prefs.dec?.[col.id] ?? col.dec ?? 2;

// ---------- worksheet ----------

interface Focus {
  r: number;
  c: string;
}

/** Permintaan fokus dari panel lain (mis. penghalang ekspor): item/tabel/baris/sel. */
interface FocusRequest {
  itemId: string;
  tableId?: string;
  rowId?: string;
  columnId?: string;
}

interface Editing {
  text: string;
  caret: number;
}

type Bulk =
  | { kind: "paste"; preview: TablePastePreview }
  | { kind: "fill"; preview: FillPreview; from: Focus; to: Focus }
  | null;

export interface VolumeTableProps {
  panelId: string;
  itemId?: string | null;
  readOnly?: boolean;
}

/**
 * Worksheet volume fleksibel pada panel volume yang ada. Memakai model tabel P1,
 * mesin rumus P3, pemilih parameter P5; menyembunyikan kolom TIDAK menghapus data.
 */
export function VolumeTable({ panelId, itemId, readOnly }: VolumeTableProps) {
  const { p, row: ctxRow } = useCtxRow(panelId);
  const block = useVolumeBlock();
  const item: WorkItem | null = itemId ? (p?.items.find((i) => i.id === itemId) ?? null) : ctxRow?.type === "item" ? ctxRow.item : null;
  const tables = item?.volTables ?? [];
  const active = item ? activeVolumeTable(item) : undefined;
  const colKey = `vol.columns:${panelId}`;
  const [rawPrefs, setPrefsRaw] = useUi<VolColumnPrefs>(colKey, EMPTY_COLUMN_PREFS);
  const prefs = useMemo(() => normalizeColumnPrefs(rawPrefs), [rawPrefs]);
  const setPrefs = (next: VolColumnPrefs) => setPrefsRaw(next);
  const [freeze, setFreeze] = useUi<boolean>(`vol.freeze:${panelId}`, true);
  const [freezeCount, setFreezeCount] = useUi<number>(`vol.freezeCount:${panelId}`, 3);
  const [focus, setFocus] = useState<Focus>({ r: 0, c: "" });
  const [anchor, setAnchor] = useState<Focus | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [menuCol, setMenuCol] = useState<string | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [bulk, setBulk] = useState<Bulk>(null);
  const [fillFrom, setFillFrom] = useState<Focus | null>(null);
  const [fillTo, setFillTo] = useState<Focus | null>(null);
  const [find, setFind] = useState<{ q: string; idx: number; open: boolean } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useUi<FocusRequest | null>(pkey("vol.focus"), null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const findRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef(false);
  const draggedRef = useRef(false);
  const resizeRef = useRef<{ colId: string; startX: number; startW: number } | null>(null);
  const prefsRef = useRef(prefs);
  useEffect(() => {
    prefsRef.current = prefs;
  }, [prefs]);

  const cols = useMemo(() => (active ? visibleColumns(active, prefs) : []), [active, prefs]);
  const allCols = useMemo(() => (active ? orderedColumns(active, prefs) : []), [active, prefs]);
  const hiddenCols = useMemo(() => (active ? allCols.filter((c) => !cols.some((v) => v.id === c.id)) : []), [active, allCols, cols]);
  const ev = useMemo(() => (active ? evaluateTable(active) : null), [active]);
  const focusCol: VolumeColumn | undefined = cols.find((c) => c.id === focus.c) ?? cols[0];
  const focusRow = active?.rows[Math.min(focus.r, Math.max(0, (active?.rows.length ?? 1) - 1))];
  const names = useMemo(() => (active ? paramNamesOf(active) : []), [active]);
  const ctx = p && item ? volumeContextOf(p, item.id) : null;
  const locHint = locationHint(ctx?.meta);
  const outCol = active ? tableOutputColumn(active) : undefined;

  // Permintaan fokus dari panel lain (Audit/Ekspor → masalah): dikonsumsi hanya
  // bila item (dan tabel) yang diminta memang tampil; selain itu tetap menunggu.
  useEffect(() => {
    if (!focusRequest || !item) return;
    if (focusRequest.itemId !== item.id) return;
    if (!active) {
      // Tidak ada worksheet untuk difokuskan: jangan menggantung permintaan.
      setFocusRequest(null);
      return;
    }
    if (focusRequest.tableId && focusRequest.tableId !== active.id) {
      if (tables.some((t) => t.id === focusRequest.tableId) && setActiveVolumeTable(item.id, focusRequest.tableId, "Pilih tabel volume aktif")) return;
      setFocusRequest(null);
      return;
    }
    const ri = focusRequest.rowId ? active.rows.findIndex((r) => r.id === focusRequest.rowId) : -1;
    const colId = focusRequest.columnId && active.columns.some((c) => c.id === focusRequest.columnId) ? focusRequest.columnId : undefined;
    setAnchor(null);
    setFocus((f) => ({ r: ri >= 0 ? ri : f.r, c: colId ?? f.c }));
    setFocusRequest(null);
    requestAnimationFrame(() => gridRef.current?.focus());
  }, [focusRequest, item, active, tables, setActiveVolumeTable, setFocusRequest]);

  // Q2: rentang aktif (jangkar + fokus). Tanpa jangkar = satu sel.
  const sel: GridSelection | null = useMemo(() => {
    if (!active || !cols.length) return null;
    const f = { r: focus.r, c: Math.max(0, cols.findIndex((c) => c.id === focus.c)) };
    const a = anchor ? { r: anchor.r, c: Math.max(0, cols.findIndex((c) => c.id === anchor.c)) } : f;
    return normalizeSelection(a, f, active.rows.length, cols.length);
  }, [active, cols, focus.r, focus.c, anchor]);
  const selSize = sel ? selectionSize(sel) : { rows: 1, cols: 1, cells: 1 };
  const selColIds = sel ? cols.slice(sel.c1, sel.c2 + 1).map((c) => c.id) : [];
  const inSelection = (ri: number, vi: number): boolean => !!sel && ri >= sel.r1 && ri <= sel.r2 && vi >= sel.c1 && vi <= sel.c2;

  // Draf edit lintas tab/panel/tabel: simpan setiap ketikan; pulihkan hanya bila
  // isi dasar sel belum berubah. Commit/Esc menghapus draf.
  const draftKeyAt = (r: number, col: VolumeColumn): string | null =>
    item && active && active.rows[r] ? worksheetDraftKey(panelId, item.id, active.id, active.rows[r].id, col.id) : null;
  const updateEditing = (next: Editing) => {
    setEditing(next);
    const key = focusCol ? draftKeyAt(focus.r, focusCol) : null;
    if (key) saveWorksheetDraft(key, { text: next.text, caret: next.caret, base: cellRawText(focusRow, focusCol) });
  };
  const focusGridSoon = () => requestAnimationFrame(() => gridRef.current?.focus());

  // Berganti tabel/sheet/pekerjaan: edit yang belum commit tidak dibuang, hanya
  // disimpan sebagai draf (pulih saat sel yang sama dibuka lagi).
  const resetGridState = () => {
    setAnchor(null);
    setEditing(null);
    setRestoredDraft(false);
    setFocus({ r: 0, c: "" });
    setFind((f) => (f ? { ...f, idx: 0 } : f));
  };

  // Selama masih mengedit, tutup jendela harus memperingatkan (draf tetap ada di memori).
  const isEditing = !!editing;
  useEffect(() => {
    if (!isEditing) return;
    const on = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "Ada sel worksheet yang masih diedit dan belum disimpan.";
      return e.returnValue;
    };
    window.addEventListener("beforeunload", on);
    return () => window.removeEventListener("beforeunload", on);
  }, [isEditing]);

  const write = (next: VolumeTableModel, label: string): boolean => (item ? setVolumeTable(item.id, next, label) : false);

  const moveFocus = (dr: number, dc: number, opts: { wrap?: boolean; extend?: boolean } = {}) => {
    if (!cols.length || !active) return;
    const ci = Math.max(0, cols.findIndex((c) => c.id === (focusCol?.id ?? cols[0].id)));
    let ni = ci + dc;
    let nr = focus.r + dr;
    if (opts.wrap && dc) {
      if (ni < 0) {
        ni = cols.length - 1;
        nr -= 1;
      } else if (ni >= cols.length) {
        ni = 0;
        nr += 1;
      }
    }
    ni = Math.max(0, Math.min(cols.length - 1, ni));
    nr = Math.max(0, Math.min(Math.max(0, active.rows.length - 1), nr));
    if (opts.extend) setAnchor((a) => a ?? focus);
    else setAnchor(null);
    setFocus({ r: nr, c: cols[ni].id });
  };

  const jumpTo = (r: number, c: string, extend = false) => {
    if (!cols.length || !active) return;
    if (extend) setAnchor((a) => a ?? focus);
    else setAnchor(null);
    setFocus({ r: Math.max(0, Math.min(Math.max(0, active.rows.length - 1), r)), c });
  };

  const beginEdit = (r: number, col: VolumeColumn, text?: string) => {
    if (readOnly) return;
    const raw = cellRawText(active?.rows[r], col);
    const key = draftKeyAt(r, col);
    let t = text ?? raw;
    let restored = false;
    if (text === undefined && key) {
      const restoredText = restorableDraftText(key, raw);
      if (restoredText !== null) {
        t = restoredText;
        restored = true;
      }
    }
    setFocus({ r, c: col.id });
    setEditing({ text: t, caret: t.length });
    setRestoredDraft(restored);
    if (key) saveWorksheetDraft(key, { text: t, caret: t.length, base: raw });
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const commitEdit = (move?: "down" | "right" | "left" | "up") => {
    // Lepaskan fokus editor lebih dulu: event select susulan sesudah Enter
    // (dari input yang sama) tidak boleh menimpa editor yang sudah ditutup.
    inputRef.current?.blur();
    if (!editing || !active || !item) {
      setEditing(null);
      focusGridSoon();
      return;
    }
    const row = active.rows[focus.r];
    const col = focusCol;
    const key = col ? draftKeyAt(focus.r, col) : null;
    let saved = true;
    if (row && col) {
      const ctxR = tableFormulaContext(active, focus.r);
      let cell: VolumeCell = {};
      if (editing.text.trim() !== "") {
        cell = evaluateTableCell({ raw: editing.text }, col, ctxR);
      }
      saved = setVolumeCell(item.id, active.id, row.id, col.id, cell, "Ubah sel worksheet volume");
    }
    if (key && saved) dropWorksheetDraft(key);
    setEditing(null);
    setRestoredDraft(false);
    if (move === "down") moveFocus(1, 0);
    else if (move === "up") moveFocus(-1, 0);
    else if (move === "right") moveFocus(0, 1);
    else if (move === "left") moveFocus(0, -1);
    focusGridSoon();
  };

  const cancelEdit = () => {
    inputRef.current?.blur();
    const key = focusCol ? draftKeyAt(focus.r, focusCol) : null;
    if (key) dropWorksheetDraft(key);
    setEditing(null);
    setRestoredDraft(false);
    focusGridSoon();
  };

  const onCellClick = (e: ReactMouseEvent<HTMLTableCellElement>, r: number, col: VolumeColumn) => {
    if (draggedRef.current) {
      draggedRef.current = false;
      gridRef.current?.focus();
      return;
    }
    if (active && editing && editing.text.trim().startsWith("=")) {
      const addr = tableCellAddress(active, col.id, r + 1);
      const before = editing.text.slice(0, editing.caret);
      const after = editing.text.slice(editing.caret);
      const next = `${before}${addr}${after}`;
      updateEditing({ text: next, caret: before.length + addr.length });
      setTimeout(() => inputRef.current?.focus(), 0);
      return;
    }
    if (editing) commitEdit();
    if (e.shiftKey) {
      setAnchor((a) => a ?? focus);
      setFocus({ r, c: col.id });
    } else {
      setAnchor(null);
      setFocus({ r, c: col.id });
    }
    gridRef.current?.focus();
  };

  const editInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      commitEdit(e.shiftKey ? "up" : "down");
    } else if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      commitEdit(e.shiftKey ? "left" : "right");
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancelEdit();
    }
  };

  const gridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && !e.shiftKey && k === "z") {
      e.preventDefault();
      undo();
      return;
    }
    if (ctrl && (k === "y" || (e.shiftKey && k === "z"))) {
      e.preventDefault();
      redo();
      return;
    }
    if (ctrl && k === "f") {
      e.preventDefault();
      e.stopPropagation();
      openFind();
      return;
    }
    if (ctrl && k === "d") {
      e.preventDefault();
      fillBlock("down");
      return;
    }
    if (ctrl && k === "r") {
      e.preventDefault();
      fillBlock("right");
      return;
    }
    if (ctrl && k === "a") {
      e.preventDefault();
      if (active && cols.length) {
        setAnchor({ r: 0, c: cols[0].id });
        setFocus({ r: Math.max(0, active.rows.length - 1), c: cols[cols.length - 1].id });
      }
      return;
    }
    if (ctrl && (e.key === "+" || e.key === "=" || e.code === "NumpadAdd")) {
      e.preventDefault();
      insertAt(focus.r, "Sisip baris di atas");
      return;
    }
    if (ctrl && (e.key === "-" || e.code === "NumpadSubtract")) {
      e.preventDefault();
      deleteSelectedRows();
      return;
    }
    // Ctrl+S sengaja diteruskan ke perintah global Simpan (AppShell).
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        moveFocus(1, 0, { extend: e.shiftKey });
        break;
      case "ArrowUp":
        e.preventDefault();
        moveFocus(-1, 0, { extend: e.shiftKey });
        break;
      case "ArrowLeft":
        e.preventDefault();
        moveFocus(0, -1, { extend: e.shiftKey });
        break;
      case "ArrowRight":
        e.preventDefault();
        moveFocus(0, 1, { extend: e.shiftKey });
        break;
      case "Home":
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) jumpTo(0, cols[0]?.id ?? focus.c, e.shiftKey);
        else jumpTo(focus.r, cols[0]?.id ?? focus.c, e.shiftKey);
        break;
      case "End":
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) jumpTo(Math.max(0, (active?.rows.length ?? 1) - 1), cols[cols.length - 1]?.id ?? focus.c, e.shiftKey);
        else jumpTo(focus.r, cols[cols.length - 1]?.id ?? focus.c, e.shiftKey);
        break;
      case "PageDown":
        e.preventDefault();
        moveFocus(10, 0, { extend: e.shiftKey });
        break;
      case "PageUp":
        e.preventDefault();
        moveFocus(-10, 0, { extend: e.shiftKey });
        break;
      case "Tab":
        e.preventDefault();
        moveFocus(0, e.shiftKey ? -1 : 1, { wrap: true });
        break;
      case "Enter":
        e.preventDefault();
        if (focusRow && focusCol) beginEdit(focus.r, focusCol);
        break;
      case "F2":
        e.preventDefault();
        if (focusRow && focusCol) beginEdit(focus.r, focusCol);
        break;
      case "Escape":
        e.preventDefault();
        setAnchor(null);
        break;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        clearSelection();
        break;
      default:
        if (!ctrl && !e.altKey && e.key.length === 1 && focusRow && focusCol) {
          e.preventDefault();
          beginEdit(focus.r, focusCol, e.key);
        }
    }
  };

  const gridPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || readOnly || !active || !focusCol) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    const grid = parseTabularText(text);
    const preview = previewTablePaste(active, { rowIndex: focus.r, columnId: focusCol.id }, grid);
    setBulk({ kind: "paste", preview });
  };

  const gridCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || !active || !sel) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", tableRangeTsv(active, sel, selColIds));
  };

  // ---------- aksi rentang (Q2) ----------

  const clearSelection = () => {
    if (!item || !active || !sel || readOnly) return;
    const rowIds = tableRangeRowIds(active, sel);
    const colIds = cols.slice(sel.c1, sel.c2 + 1).map((c) => c.id);
    const any = active.rows.some((r, i) => i >= sel.r1 && i <= sel.r2 && colIds.some((id) => !!r.cells[id]));
    if (!any) return;
    write(clearTableRange(active, rowIds, colIds), "Kosongkan rentang worksheet");
  };

  const fillBlock = (dir: "down" | "right") => {
    if (!active || !sel || readOnly) return;
    let s = sel;
    if (dir === "down" && s.r1 === s.r2) {
      if (s.r1 === 0) {
        setNotice("Tidak ada baris di atas untuk diisi.");
        return;
      }
      s = { ...s, r1: s.r1 - 1 };
    }
    if (dir === "right" && s.c1 === s.c2) {
      if (s.c1 === 0) {
        setNotice("Tidak ada kolom di kiri untuk diisi.");
        return;
      }
      s = { ...s, c1: s.c1 - 1 };
    }
    const preview = previewFillRange(active, s, cols.map((c) => c.id), dir);
    if (!preview.changed) {
      setNotice(preview.errors[0]?.msg ?? "Tidak ada sel sumber terisi.");
      return;
    }
    const ok = write(preview.table, dir === "down" ? "Isi ke bawah worksheet" : "Isi ke kanan worksheet");
    setNotice(ok ? `${preview.changed} sel diisi ke ${dir === "down" ? "bawah" : "kanan"}.` : "Isi rentang ditolak.");
    if (ok) {
      setAnchor({ r: s.r1, c: cols[s.c1]?.id ?? focus.c });
      setFocus({ r: s.r2, c: cols[s.c2]?.id ?? focus.c });
    }
  };

  const insertAt = (index: number, label: string) => {
    if (!active || readOnly) return;
    setAnchor(null);
    write(insertTableRows(active, index), label);
    setFocus({ r: Math.min(index, active.rows.length), c: focusCol?.id ?? "" });
  };

  const deleteSelectedRows = () => {
    if (!active || !sel || readOnly) return;
    const rowIds = tableRangeRowIds(active, sel);
    const remaining = active.rows.length - rowIds.length;
    write(removeTableRows(active, rowIds), "Hapus baris worksheet");
    setAnchor(null);
    setFocus({ r: Math.max(0, Math.min(sel.r1, Math.max(0, remaining - 1))), c: focusCol?.id ?? "" });
  };

  // ---------- cari di worksheet (Ctrl+F) ----------

  const findMatches = useMemo(() => {
    if (!find?.open || !find.q.trim() || !active) return [] as Focus[];
    const q = find.q.trim().toLowerCase();
    const out: Focus[] = [];
    active.rows.forEach((row, r) => {
      const er = ev?.rows[r];
      for (const col of cols) {
        const cell = er?.cells[col.id] ?? row.cells[col.id];
        const text = `${cellDisplay(cell, { ...col, dec: decOf(col, prefs) })} ${cellRawText(row, col)}`.toLowerCase();
        if (text.includes(q)) out.push({ r, c: col.id });
      }
    });
    return out;
  }, [find, active, cols, ev, prefs]);

  const gotoFind = (i: number) => {
    if (!findMatches.length) return;
    const idx = ((i % findMatches.length) + findMatches.length) % findMatches.length;
    const m = findMatches[idx];
    setAnchor(null);
    setFocus(m);
    setFind((f) => (f ? { ...f, idx } : f));
    requestAnimationFrame(() => {
      const rowId = active?.rows[m.r]?.id;
      const el = rowId ? gridRef.current?.querySelector(`[data-testid="vp2-cell-${rowId}-${m.c}"]`) : null;
      el?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
  };

  const openFind = () => {
    setFind((f) => ({ q: f?.q ?? "", idx: 0, open: true }));
    setTimeout(() => findRef.current?.focus(), 0);
  };

  const closeFind = () => {
    setFind(null);
    focusGridSoon();
  };

  const findKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === "F3") {
      e.preventDefault();
      gotoFind((find?.idx ?? 0) + (e.shiftKey ? -1 : 1));
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeFind();
    }
  };

  const startFill = (e: PointerEvent<HTMLSpanElement>) => {
    if (readOnly || !focusCol) return;
    e.preventDefault();
    e.stopPropagation();
    setFillFrom({ r: focus.r, c: focusCol.id });
    setFillTo(null);
  };

  const endFill = () => {
    if (!fillFrom || !fillTo || !active) {
      setFillFrom(null);
      setFillTo(null);
      return;
    }
    const c1 = active.columns.findIndex((c) => c.id === fillFrom.c);
    const c2 = active.columns.findIndex((c) => c.id === fillTo.c);
    const dRow = fillTo.r - fillFrom.r;
    const dCol = c2 - c1;
    if (dRow > 0 || dCol > 0) {
      const preview = previewFill(active, { rowIndex: fillFrom.r, columnId: fillFrom.c }, { rowCount: dRow + 1, columnCount: dCol + 1 });
      setBulk({ kind: "fill", preview, from: fillFrom, to: fillTo });
    }
    setFillFrom(null);
    setFillTo(null);
  };

  // Q2: seleksi rentang dengan mouse (tekan lalu tarik), plus pemulihan fokus.
  const startRangeDrag = (e: PointerEvent<HTMLTableCellElement>, r: number, col: VolumeColumn) => {
    if (e.button !== 0 || editing) return;
    dragRef.current = true;
    draggedRef.current = false;
    setAnchor({ r, c: col.id });
    setFocus({ r, c: col.id });
  };
  const enterCell = (r: number, col: VolumeColumn) => {
    if (fillFrom) {
      setFillTo({ r, c: col.id });
      return;
    }
    if (!dragRef.current) return;
    if (r !== focus.r || col.id !== focus.c) draggedRef.current = true;
    setFocus({ r, c: col.id });
  };
  const endPointer = () => {
    dragRef.current = false;
    endFill();
    if (draggedRef.current) setTimeout(() => (draggedRef.current = false), 0);
  };

  // Q2: ubah lebar kolom dengan menarik tepi header (tersimpan sebagai preferensi tampilan).
  const onResizeDown = (e: PointerEvent<HTMLSpanElement>, col: VolumeColumn) => {
    e.preventDefault();
    e.stopPropagation();
    resizeRef.current = { colId: col.id, startX: e.clientX, startW: colWidthOf(col, prefsRef.current) };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onResizeMove = (e: PointerEvent<HTMLSpanElement>) => {
    const rs = resizeRef.current;
    if (!rs) return;
    const w = Math.max(40, Math.min(480, Math.round(rs.startW + e.clientX - rs.startX)));
    setPrefs(setColumnWidth(prefsRef.current, rs.colId, w));
  };
  const onResizeUp = () => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    setNotice("Lebar kolom disimpan sebagai preferensi tampilan.");
  };
  const onResizeKey = (e: KeyboardEvent<HTMLSpanElement>, col: VolumeColumn) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const w = colWidthOf(col, prefsRef.current) + (e.key === "ArrowRight" ? 8 : -8);
    setPrefs(setColumnWidth(prefsRef.current, col.id, w));
    setNotice("Lebar kolom disimpan sebagai preferensi tampilan.");
  };

  const applyBulk = () => {
    if (!bulk || !item) return;
    if (bulk.kind === "paste") {
      const ok = applyTablePaste(item.id, bulk.preview);
      setNotice(ok ? `${bulk.preview.changed} sel ditempel.` : "Tempel ditolak: perbaiki galat lebih dulu.");
    } else {
      const ok = write(bulk.preview.table, "Isi drag volume");
      setNotice(ok ? `${bulk.preview.changed} sel diisi relatif/absolut.` : "Isi drag ditolak.");
    }
    setBulk(null);
    focusGridSoon();
  };

  const ensureTable = () => {
    if (!item) return;
    const id = newVolumeTableId("table", new Set(tables.map((t) => t.id)));
    write(newVolumeWorksheet({ id, name: "Rincian Volume" }), "Buat worksheet volume");
  };

  const addTable = () => {
    if (!item) return;
    const id = newVolumeTableId("table", new Set(tables.map((t) => t.id)));
    write(newVolumeWorksheet({ id, name: `Tabel ${tables.length + 1}` }), "Tambah tabel volume");
  };

  const duplicateRow = () => {
    if (!active || !sel) return;
    write(duplicateTableRows(active, tableRangeRowIds(active, sel)), "Duplikat baris volume");
  };

  const deleteFocusedRow = () => {
    deleteSelectedRows();
  };

  const paramExamples = useMemo(() => {
    const m = new Map<string, string>();
    if (!p) return m;
    for (const it of p.items)
      for (const t of it.volTables ?? [])
        for (const r of t.rows)
          for (const c of t.columns) {
            if (!c.paramId || m.has(c.paramId)) continue;
            const v = r.cells[c.id]?.value;
            if (typeof v === "number" && Number.isFinite(v)) m.set(c.paramId, fmt(v, c.dec ?? 2));
            else if (typeof v === "string" && v) m.set(c.paramId, v);
          }
    return m;
  }, [p]);

  const catalog = useMemo(() => (p ? collectProjectParameters(p) : []), [p]);
  const activeSheetId = p ? (p.multiRab?.activeId ?? p.id) : "";
  const validationIssues = useMemo(
    () => (p ? validateVolumeProject(p).filter((x) => (!x.sheetId || x.sheetId === activeSheetId) && (!x.itemId || x.itemId === item?.id)) : []),
    [p, item, activeSheetId],
  );
  const menu = menuCol && active ? columnById(active, menuCol) : undefined;
  const paramIdElsewhere = useMemo(() => {
    if (!p || !menu?.paramId || !active) return 0;
    let n = 0;
    for (const it of p.items)
      for (const t of it.volTables ?? [])
        for (const c of t.columns) if (c.paramId === menu.paramId && !(it.id === item?.id && t.id === active.id && c.id === menu.id)) n++;
    return n;
  }, [p, menu, active, item]);
  // A12: dampak hapus permanen dari P9 (rujukan teks ID/nama kolom) melengkapi
  // pemeriksaan bentuk P2. Sembunyikan (Kurangi) tidak lewat jalur ini.
  const p9DeleteImpact = p && item && active && menu ? columnDeleteImpact(p, item.id, active.id, menu.id) : null;
  const deleteBlockers = [
    ...(menu && active ? columnDeleteBlockers(active, menu.id, paramIdElsewhere) : []),
    ...(p9DeleteImpact && !p9DeleteImpact.allowed ? p9DeleteImpact.reasons.map((r) => `P9: ${r}`) : []),
  ];

  // ---------- render ----------
  if (!item)
    return (
      <div className="pan" data-testid="volume-table">
        <Empty title="Pilih pekerjaan untuk worksheet volume">Tabel volume fleksibel tampil di sini setelah satu pekerjaan dipilih.</Empty>
      </div>
    );

  const outputTotal = ev?.output ?? { value: 0, filled: 0 };
  const outDec = outCol ? decOf(outCol, prefs) : 2;

  const freezeLimit = Math.max(1, Math.min(cols.length, Math.floor(freezeCount) || 3));
  const stickyStyle = (visibleIndex: number): React.CSSProperties => {
    if (!freeze || visibleIndex >= freezeLimit) return {};
    let left = 0;
    for (let i = 0; i < visibleIndex; i++) left += colWidthOf(cols[i], prefs);
    return { position: "sticky", left, zIndex: 3, background: "var(--bg, #fff)" };
  };

  const suggest = (() => {
    if (!editing || !editing.text.trim().startsWith("=")) return null;
    const w = wordAt(editing.text, editing.caret);
    if (!w.word) return null;
    const list = autocompleteParameters(names, w.word).filter((s) => s.toLowerCase() !== w.word.toLowerCase());
    return list.length ? list : null;
  })();

  return (
    <div className="vp2" data-testid="volume-table" style={{ display: "flex", flexDirection: "column", gap: 4, padding: "4px 6px 10px" }}>
      <div className="vp2-bar" data-testid="vp2-identity" style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", fontSize: 11.5 }}>
        <b>{ctxRow?.path ?? ""}</b>
        <span className="chip ok" title="Identitas item selalu tampil, juga saat kolomnya disembunyikan">
          {item.name} · {item.unit ?? "-"}
        </span>
        {locHint ? <span className="muted" title="Lokasi diwariskan (volumeContextOf)">📍 {locHint}</span> : null}
        <span className="grow" style={{ flex: 1 }} />
        {block.reason ? <span className="chip err" role="status">{block.reason}</span> : null}
        {notice ? (
          <span className="chip" role="status" aria-live="polite" data-testid="vp2-notice">
            {notice}
          </span>
        ) : null}
      </div>

      {!tables.length ? (
        <div style={{ padding: 8, border: "1px dashed var(--line2, #ccd)", borderRadius: 4 }}>
          <div className="muted small" style={{ marginBottom: 6 }}>
            Belum ada worksheet fleksibel. Profil awal 12 kolom: NO | URAIAN PEKERJAAN | KET | PJG | LBR | TINGGI | LUAS/ISI | JML | KOEFISIEN | ISI | VOLUME | SAT.
          </div>
          <button className="btn" data-testid="vp2-empty-create" disabled={readOnly} onClick={ensureTable}>
            <Plus /> Buat worksheet 12 kolom
          </button>
        </div>
      ) : !active ? (
        <div style={{ padding: 8 }}>
          <div className="muted small">Banyak tabel aktif tanpa pilihan jelas - pilih SATU tabel (tabel lain tidak dijumlahkan):</div>
          {tables.map((t) => (
            <button key={t.id} className="btn sm" style={{ margin: 2 }} onClick={() => { resetGridState(); setActiveVolumeTable(item.id, t.id, "Pilih tabel volume aktif"); }}>
              {t.name}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="vp2-toolbar" data-testid="vp2-toolbar" style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
            {tables.length > 1 ? (
              <select className="ni" data-testid="vp2-table-select" value={active.id} onChange={(e) => { resetGridState(); setActiveVolumeTable(item.id, e.target.value, "Pilih tabel volume aktif"); }} title="Tabel aktif (satu keluaran)" style={{ maxWidth: 150 }}>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button className="tbtn" data-testid="vp2-add-table" disabled={readOnly} onClick={addTable} title="Tabel volume baru">
              <Plus />
              <span className="lbl">Tabel</span>
            </button>
            <button className="tbtn" data-testid="vp2-add-row" disabled={readOnly} onClick={() => write(appendTableRow(active), "Tambah baris worksheet")} title="Tambah baris">
              <Plus />
              <span className="lbl">Baris</span>
            </button>
            <button className="tbtn" data-testid="vp2-insert-above" disabled={readOnly} onClick={() => insertAt(focus.r, "Sisip baris di atas")} title="Sisip baris di atas sel aktif (Ctrl++)">
              <ArrowUp />
              <span className="lbl">Sisip ↑</span>
            </button>
            <button className="tbtn" data-testid="vp2-insert-below" disabled={readOnly} onClick={() => insertAt(focus.r + 1, "Sisip baris di bawah")} title="Sisip baris di bawah sel aktif">
              <ArrowDown />
              <span className="lbl">Sisip ↓</span>
            </button>
            <button className="tbtn" data-testid="vp2-dup-row" disabled={readOnly} onClick={duplicateRow} title="Duplikat baris rentang terpilih">
              <ChevronDown />
              <span className="lbl">Duplikat</span>
            </button>
            <button className="tbtn" data-testid="vp2-del-row" disabled={readOnly} onClick={deleteFocusedRow} title="Hapus baris rentang terpilih (Ctrl+-)">
              <Trash2 />
            </button>
            <button className="tbtn" data-testid="vp2-fill-down" disabled={readOnly} onClick={() => fillBlock("down")} title="Isi ke bawah dari baris pertama rentang (Ctrl+D)">
              <ChevronDown />
              <span className="lbl">Isi ↓</span>
            </button>
            <button className="tbtn" data-testid="vp2-fill-right" disabled={readOnly} onClick={() => fillBlock("right")} title="Isi ke kanan dari kolom pertama rentang (Ctrl+R)">
              <ChevronRight />
              <span className="lbl">Isi →</span>
            </button>
            <button className="tbtn" data-testid="vp2-find" onClick={() => (find?.open ? closeFind() : openFind())} aria-pressed={!!find?.open} title="Cari di worksheet (Ctrl+F)">
              <Search />
              <span className="lbl">Cari</span>
            </button>
            <span style={{ width: 6 }} />
            <button className="tbtn" data-testid="vp2-add-column" onClick={() => setShowPicker((v) => !v)} title="+ Kolom: parameter yang sudah ada dahulu">
              <Plus />
              <span className="lbl">Kolom</span>
            </button>
            <button className="tbtn" data-testid="vp2-restore-columns" onClick={() => {
              setPrefs(restoreDefaultColumns(active));
              write({ ...active, columns: active.columns.map((c) => { const { hidden: _h, ...rest } = c; void _h; return rest; }) }, "Pulihkan kolom default 12");
            }} title="Pulihkan default 12 kolom (semua tampil, urutan standar)">
              <RotateCcw />
              <span className="lbl">Pulihkan</span>
            </button>
            <button className="tbtn" data-testid="vp2-save-layout" onClick={() => write(applyPrefsToTable(active, prefs), "Simpan susunan kolom")} title="Simpan susunan (urutan/lebar/label/presisi/tampil) ke tabel">
              <Check />
              <span className="lbl">Simpan susunan</span>
            </button>
            <button className={cls("tbtn")} data-testid="vp2-freeze" aria-pressed={!!freeze} onClick={() => setFreeze(!freeze)} title={`Bekukan header dan ${freezeLimit} kolom kiri (menu header: Bekukan s/d sini)`}>
              <Settings2 />
              <span className="lbl">{freeze ? `Beku ${freezeLimit}` : "Bebas"}</span>
            </button>
            <span style={{ width: 6 }} />
            <button className="tbtn" data-testid="vp2-undo" onClick={() => undo()} title="Urungkan (Ctrl+Z)">
              <ChevronLeft />
            </button>
            <button className="tbtn" data-testid="vp2-redo" onClick={() => redo()} title="Ulangi (Ctrl+Y)">
              <ChevronRight />
            </button>
            <span style={{ width: 6 }} />
            <label className="muted small" htmlFor={`vp2-out-${panelId}`}>Keluaran:</label>
            <select
              id={`vp2-out-${panelId}`}
              className="ni"
              data-testid="vp2-output-select"
              value={active.outputColumnId ?? ""}
              onChange={(e) => {
                const col = outputCandidates(active).find((c) => c.id === e.target.value);
                if (col) write({ ...active, outputColumnId: col.id }, "Pilih kolom keluaran");
              }}
              title="Pilihan keluaran aktif (satu kolom per tabel)"
              style={{ maxWidth: 170 }}
            >
              <option value="">(tanpa keluaran)</option>
              {outputCandidates(active).map((c) => (
                <option key={c.id} value={c.id}>
                  {labelOf(c, prefs)}
                </option>
              ))}
            </select>
            {hiddenCols.length ? (
              <span className="muted small" data-testid="vp2-hidden-list" title="Kolom disembunyikan: data, rumus dan referensi tetap utuh">
                <EyeOff size={12} /> {hiddenCols.length} tersembunyi
              </span>
            ) : null}
            <label className="muted small" htmlFor={`vp2-preset-${panelId}`}>Preset:</label>
            <select
              id={`vp2-preset-${panelId}`}
              className="ni"
              data-testid="vp2-preset"
              value=""
              onChange={(e) => {
                const preset = FORMULA_PRESETS.find((x) => x.id === e.target.value);
                if (preset && focusCol) beginEdit(focus.r, focusCol, preset.expr);
                e.target.value = "";
              }}
              title="Preset rumus OPSIONAL: menyisipkan rumus yang tetap bisa diubah"
              style={{ maxWidth: 150 }}
            >
              <option value="">Preset rumus…</option>
              {FORMULA_PRESETS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
            <button
              className="tbtn"
              data-testid="vp2-copy-table"
              onClick={() => {
                const tsv = tableToTsv(active, cols);
                void navigator.clipboard?.writeText(tsv).then(
                  () => setNotice(`${active.rows.length} baris disalin (TSV).`),
                  () => setNotice("Salin tabel gagal: clipboard tidak tersedia."),
                );
              }}
              title="Salin tabel (kolom terlihat) sebagai TSV"
            >
              <ChevronDown />
              <span className="lbl">Salin</span>
            </button>
          </div>

          {find?.open ? (
            <div data-testid="vp2-find" style={{ display: "flex", alignItems: "center", gap: 4, border: "1px solid var(--line2)", borderRadius: 4, padding: "2px 4px" }}>
              <Search size={13} aria-hidden />
              <input
                ref={findRef}
                className="ni"
                data-testid="vp2-find-input"
                aria-label="Cari di worksheet"
                placeholder="Cari teks/nilai… (Enter berikutnya, Shift+Enter sebelumnya, Esc tutup)"
                value={find.q}
                onChange={(e) => setFind({ q: e.target.value, idx: 0, open: true })}
                onKeyDown={findKey}
                style={{ flex: 1, minWidth: 120 }}
              />
              <span className="muted small" data-testid="vp2-find-count">
                {findMatches.length ? `${Math.min(find.idx + 1, findMatches.length)}/${findMatches.length}` : "tidak ada"}
              </span>
              <button className="tbtn" data-testid="vp2-find-prev" onClick={() => gotoFind((find.idx ?? 0) - 1)} title="Hasil sebelumnya (Shift+Enter)" disabled={!findMatches.length}>
                <ChevronLeft />
              </button>
              <button className="tbtn" data-testid="vp2-find-next" onClick={() => gotoFind((find.idx ?? 0) + 1)} title="Hasil berikutnya (Enter)" disabled={!findMatches.length}>
                <ChevronRight />
              </button>
              <button className="tbtn" data-testid="vp2-find-close" onClick={closeFind} title="Tutup (Esc) dan kembali ke grid">
                <X />
              </button>
            </div>
          ) : null}

          {showPicker ? (
            <div data-testid="vp2-param-picker" style={{ border: "1px solid var(--line2)", borderRadius: 4, maxHeight: 320, display: "flex", flexDirection: "column", overflow: "auto" }}>
              <div className="muted small" style={{ padding: "4px 6px" }}>
                + Kolom: pilih parameter yang <b>sudah ada</b> lebih dulu (centang beberapa). ID dipakai ulang, data tidak disalin; yang sudah tampil ditandai dan tidak bisa dipilih ganda.
              </div>
              {catalog.length ? (
                <div className="muted small" style={{ padding: "0 6px 4px", display: "flex", gap: 6, flexWrap: "wrap" }}>
                  Contoh nilai:{" "}
                  {catalog.slice(0, 8).map((x) => (
                    <span key={x.paramId} className="chip" title={`${x.paramId} · ${x.type}${x.unit ? ` · ${x.unit}` : ""}`}>
                      {x.name} = {paramExamples.get(x.paramId) ?? "—"}
                    </span>
                  ))}
                </div>
              ) : null}
              <ParameterPicker
                itemId={item.id}
                tableId={active.id}
                existingColumnIds={active.columns.map((c) => c.id)}
                onPick={() => setShowPicker(false)}
              />
            </div>
          ) : null}

          <div className="vp2-formula" data-testid="vp2-formula-bar" style={{ display: "flex", alignItems: "center", gap: 4, border: "1px solid var(--line2)", borderRadius: 4, padding: "2px 4px", position: "relative" }}>
            <span className="chip" style={{ minWidth: 54, justifyContent: "center" }} title="Alamat sel aktif">
              {focusCol ? `${tableCellAddress(active, focusCol.id, focus.r + 1)} · ${labelOf(focusCol, prefs)}` : "—"}
            </span>
            <input
              ref={inputRef}
              className="ni"
              data-testid="vp2-formula-input"
              aria-label="Formula bar"
              placeholder={focusCol?.type === "formula" || focusCol?.type === "number" ? "=PJG*LBR*TINGGI atau ketik angka" : "isi sel"}
              value={editing ? editing.text : cellRawText(focusRow, focusCol)}
              onFocus={() => {
                if (editing || !focusCol) return;
                const raw = cellRawText(focusRow, focusCol);
                const key = draftKeyAt(focus.r, focusCol);
                const restoredText = key ? restorableDraftText(key, raw) : null;
                if (restoredText !== null) {
                  const d = getWorksheetDraft(key!);
                  setEditing({ text: restoredText, caret: d?.caret ?? restoredText.length });
                  setRestoredDraft(true);
                } else {
                  setEditing({ text: raw, caret: raw.length });
                  setRestoredDraft(false);
                }
              }}
              onChange={(e) => updateEditing({ text: e.target.value, caret: e.target.selectionStart ?? e.target.value.length })}
              onKeyDown={editInputKey}
              onSelect={(e) => {
                const el = e.currentTarget;
                // Event select susulan sesudah Enter/Esc tidak boleh menimpa editor yang ditutup.
                if (document.activeElement !== el || !editing) return;
                updateEditing({ ...editing, caret: el.selectionStart ?? editing.text.length });
              }}
              disabled={readOnly}
              style={{ flex: 1, minWidth: 100 }}
            />
            {restoredDraft ? (
              <span className="chip warn" data-testid="vp2-draft-restored" title="Ketikan yang belum disimpan dipulihkan dari draf sel">
                draf
              </span>
            ) : null}
            {editing ? (
              <>
                <button className="tbtn" data-testid="vp2-formula-ok" title="Simpan (Enter)" onClick={() => commitEdit("down")}>
                  <Check />
                </button>
                <button className="tbtn" data-testid="vp2-formula-cancel" title="Batal (Esc)" onClick={cancelEdit}>
                  <X />
                </button>
              </>
            ) : null}
            {suggest ? (
              <ul data-testid="vp2-autocomplete" role="listbox" aria-label="Saran parameter" style={{ position: "absolute", top: "100%", left: 54, zIndex: 20, margin: 0, padding: 2, listStyle: "none", background: "var(--bg, #fff)", border: "1px solid var(--line2)", borderRadius: 4, minWidth: 140, boxShadow: "0 4px 12px rgba(0,0,0,.12)" }}>
                {suggest.map((s, i) => (
                  <li key={s} role="option" aria-selected={false} data-testid={`vp2-suggest-${i}`}>
                    <button
                      className="btn sm"
                      style={{ width: "100%", justifyContent: "flex-start" }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (!editing) return;
                        const ins = insertSuggestion(editing.text, editing.caret, s);
                        updateEditing({ text: ins.text, caret: ins.caret });
                        setTimeout(() => inputRef.current?.focus(), 0);
                      }}
                    >
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          {menu && active ? (
            <div className="vp2-colmenu" data-testid="vp2-colmenu" style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center", border: "1px solid var(--line2)", borderRadius: 4, padding: 4, fontSize: 11.5 }}>
              <b>{labelOf(menu, prefs)}</b>
              <button className="btn sm" data-testid="vp2-colmenu-left" onClick={() => write(moveColumnInTable(active, menu.id, -1), "Geser kolom kiri")} title="Geser kiri">
                <ChevronLeft /> Kiri
              </button>
              <button className="btn sm" data-testid="vp2-colmenu-right" onClick={() => write(moveColumnInTable(active, menu.id, 1), "Geser kolom kanan")} title="Geser kanan">
                Kanan <ChevronRight />
              </button>
              <button className="btn sm" data-testid="vp2-colmenu-width-dec" onClick={() => write(setColumnWidthInTable(active, menu.id, colWidthOf(menu, prefs) - 16), "Kecilkan lebar kolom")} title="Kecilkan lebar">
                − lebar
              </button>
              <button className="btn sm" data-testid="vp2-colmenu-width-inc" onClick={() => write(setColumnWidthInTable(active, menu.id, colWidthOf(menu, prefs) + 16), "Lebarkan kolom")} title="Lebarkan">
                + lebar
              </button>
              <button className="btn sm" data-testid="vp2-colmenu-freeze" onClick={() => { setFreeze(true); setFreezeCount(Math.max(1, cols.findIndex((c) => c.id === menu.id) + 1)); }} title="Bekukan kolom dari kiri sampai kolom ini">
                Bekukan s/d sini
              </button>
              <label className="muted">
                Label{" "}
                <input
                  className="ni"
                  data-testid="vp2-colmenu-label"
                  defaultValue={labelOf(menu, prefs)}
                  style={{ width: 100 }}
                  onBlur={(e) => {
                    if (e.target.value !== labelOf(menu, prefs)) {
                      setPrefs(setColumnLabel(prefs, menu.id, e.target.value));
                      write(renameColumn(active, menu.id, e.target.value), "Ubah label kolom");
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                  aria-label="Label kolom"
                />
              </label>
              <label className="muted">
                Presisi{" "}
                <select
                  className="ni"
                  data-testid="vp2-colmenu-dec"
                  value={decOf(menu, prefs)}
                  onChange={(e) => {
                    const d = Number(e.target.value);
                    setPrefs(setColumnDec(prefs, menu.id, d));
                    write(setColumnDecimals(active, menu.id, d), "Ubah presisi kolom");
                  }}
                  aria-label="Presisi kolom"
                >
                  {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
              <label className="muted">
                Satuan{" "}
                <select
                  className="ni"
                  data-testid="vp2-colmenu-unit"
                  value={menu.unit ?? ""}
                  onChange={(e) => write(setColumnUnit(active, menu.id, e.target.value), "Ubah satuan kolom")}
                  aria-label="Satuan kolom"
                >
                  <option value="">(kosong)</option>
                  {(["mm", "cm", "m"] as VolumeUnit[]).map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                  {menu.unit && !["mm", "cm", "m"].includes(menu.unit) ? <option value={menu.unit}>{menu.unit}</option> : null}
                </select>
              </label>
              {/* A12: pemilih referensi P4 untuk kolom bertipe reference (satu aksi = satu transaksi). */}
              {menu.type === "reference" ? (
                <details data-testid="vp2-colmenu-ref" style={{ flex: "1 1 100%" }}>
                  <summary className="muted" style={{ cursor: "pointer" }}>Referensi kolom…</summary>
                  <ReferencePicker
                    itemId={item.id}
                    columnId={menu.id}
                    onPick={(rf) =>
                      write(
                        { ...active, columns: active.columns.map((c) => (c.id === menu.id ? { ...c, ref: rf } : c)) },
                        "Set referensi kolom",
                      )
                    }
                  />
                </details>
              ) : null}
              <button className="btn sm" data-testid="vp2-colmenu-output" disabled={!outputCandidates(active).some((c) => c.id === menu.id)} onClick={() => write({ ...active, outputColumnId: menu.id }, "Jadikan kolom keluaran")} title="Jadikan keluaran aktif">
                ★ Keluaran
              </button>
              <button className="btn sm" data-testid="vp2-colmenu-hide" onClick={() => {
                setPrefs(toggleColumnHidden(active, prefs, menu.id));
                write({ ...active, columns: active.columns.map((c) => (c.id === menu.id ? { ...c, hidden: true } : c)) }, "Sembunyikan kolom (Kurangi)");
                setMenuCol(null);
              }} title="Kurangi: sembunyikan saja, data/rumus/referensi tetap">
                <EyeOff /> Kurangi
              </button>
              <button className="btn sm" data-testid="vp2-colmenu-close" onClick={() => setMenuCol(null)} title="Tutup menu">
                <X />
              </button>
              <span style={{ flex: 1 }} />
              {confirmDelete === menu.id ? (
                <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
                  <span className="chip err">Hapus permanen {menu.name}?</span>
                  <button className="btn sm" data-testid="vp2-colmenu-delete-yes" disabled={deleteBlockers.length > 0} onClick={() => {
                    if (deleteBlockers.length) return;
                    write(removeColumnPermanently(active, menu.id), "Hapus kolom permanen");
                    setConfirmDelete(null);
                    setMenuCol(null);
                  }}>
                    Ya, hapus
                  </button>
                  <button className="btn sm" onClick={() => setConfirmDelete(null)}>Batal</button>
                </span>
              ) : (
                <button className="btn sm" data-testid="vp2-colmenu-delete" disabled={deleteBlockers.length > 0} onClick={() => setConfirmDelete(menu.id)} title={deleteBlockers.length ? deleteBlockers.join(" · ") : "Hapus kolom permanen (dua langkah)"}>
                  <Trash2 /> Hapus permanen
                </button>
              )}
              {deleteBlockers.length ? (
                <span className="muted small" data-testid="vp2-delete-blocked" title={deleteBlockers.join(" · ")}>
                  diblokir: {deleteBlockers.join(" · ")}
                </span>
              ) : null}
            </div>
          ) : null}

          <div
            ref={gridRef}
            className="vp2-grid"
            data-testid="vp2-grid"
            role="grid"
            aria-label="Worksheet volume"
            aria-multiselectable="true"
            aria-activedescendant={focusRow && focusCol ? `${panelId}-vp2-cell-${focusRow.id}-${focusCol.id}` : undefined}
            tabIndex={0}
            onKeyDown={gridKey}
            onPaste={gridPaste}
            onCopy={gridCopy}
            onPointerUp={endPointer}
            style={{ overflow: "auto", maxHeight: 420, border: "1px solid var(--line2)", borderRadius: 4, outline: "none" }}
          >
            <table className="tbl hover" style={{ tableLayout: "fixed" }}>
              <thead>
                <tr>
                  {cols.map((col, vi) => (
                    <th key={col.id} scope="col" style={{ position: "relative", width: colWidthOf(col, prefs), minWidth: colWidthOf(col, prefs), ...stickyStyle(vi), background: "var(--head, #f3f5f8)" }} title={helpOf(col)}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                        {col.id === active.outputColumnId ? <span title="Keluaran aktif">★</span> : null}
                        <button className="vp2-th" data-testid={`vp2-head-${col.id}`} onClick={() => setMenuCol(menuCol === col.id ? null : col.id)} style={{ border: 0, background: "transparent", padding: 0, font: "inherit", cursor: "pointer", fontWeight: 600 }} title={`${helpOf(col)} - klik untuk menu kolom`}>
                          {labelOf(col, prefs)}
                        </button>
                        {col.unit ? <span className="muted" style={{ fontWeight: 400 }}>({col.unit})</span> : null}
                      </span>
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        aria-label={`Lebar kolom ${labelOf(col, prefs)} (panah kiri/kanan)`}
                        tabIndex={0}
                        data-testid={`vp2-resize-${col.id}`}
                        title="Tarik atau panah kiri/kanan untuk mengubah lebar kolom"
                        onPointerDown={(e) => onResizeDown(e, col)}
                        onPointerMove={onResizeMove}
                        onPointerUp={onResizeUp}
                        onKeyDown={(e) => onResizeKey(e, col)}
                        style={{ position: "absolute", top: 0, right: 0, width: 5, height: "100%", cursor: "col-resize", touchAction: "none" }}
                      />
                    </th>
                  ))}
                  <th style={{ width: 30 }} />
                </tr>
              </thead>
              <tbody>
                {active.rows.map((row, ri) => (
                  <tr key={row.id} className={cls(ri === focus.r && "sel")} data-testid={`vp2-row-${row.id}`}>
                    {cols.map((col, vi) => {
                      const evalCell = ev?.rows[ri]?.cells[col.id];
                      const cell = evalCell ?? row.cells[col.id];
                      const status = cellStatus(cell);
                      const isFocus = ri === focus.r && col.id === focusCol?.id;
                      const editingHere = isFocus && !!editing;
                      const isStd = (VOL_STANDARD_KEYS as readonly string[]).some((k) => `VCSTD-${k.toUpperCase()}` === col.id);
                      const stdKey = isStd ? (VOL_STANDARD_KEYS.find((k) => `VCSTD-${k.toUpperCase()}` === col.id) as (typeof VOL_STANDARD_KEYS)[number]) : null;
                      const display = stdKey === "no" ? String(ri + 1) : stdKey === "uraian" ? item.name : stdKey === "sat" ? item.unit ?? "" : cellDisplay(cell, { ...col, dec: decOf(col, prefs) });
                      const editable = !readOnly && !col.locked && stdKey !== "no" && stdKey !== "uraian" && stdKey !== "sat";
                      const selected = inSelection(ri, vi);
                      const isRange = selected && !isFocus;
                      return (
                        <td
                          key={col.id}
                          id={`${panelId}-vp2-cell-${row.id}-${col.id}`}
                          data-testid={`vp2-cell-${row.id}-${col.id}`}
                          data-sel={isFocus ? "active" : isRange ? "range" : undefined}
                          className={cls("vp2-cell", status === "error" && "vp2-err", status === "warn" && "vp2-warn", isFocus && "sel", isRange && "range")}
                          style={{ width: colWidthOf(col, prefs), minWidth: colWidthOf(col, prefs), ...stickyStyle(vi), background: isFocus ? undefined : isRange ? "var(--sel-range, #e8f1fd)" : vi < freezeLimit && freeze ? "var(--bg, #fff)" : undefined }}
                          title={cell?.msg ?? helpOf(col)}
                          onClick={(e) => onCellClick(e, ri, col)}
                          onDoubleClick={() => editable && beginEdit(ri, col)}
                          onPointerDown={(e) => startRangeDrag(e, ri, col)}
                          onPointerEnter={() => enterCell(ri, col)}
                        >
                          {editingHere ? (
                            <input
                              ref={inputRef}
                              className="ni"
                              data-testid={`vp2-edit-${row.id}-${col.id}`}
                              value={editing.text}
                              onChange={(e) => updateEditing({ text: e.target.value, caret: e.target.selectionStart ?? e.target.value.length })}
                              onKeyDown={editInputKey}
                              onSelect={(e) => {
                                const el = e.currentTarget;
                                // Event select susulan sesudah Enter/Esc (input tidak lagi fokus)
                                // tidak boleh menimpa editor yang sudah ditutup.
                                if (document.activeElement !== el) return;
                                updateEditing({ text: el.value, caret: el.selectionStart ?? el.value.length });
                              }}
                              aria-label={`Edit ${labelOf(col, prefs)} baris ${ri + 1}`}
                              autoFocus
                            />
                          ) : (
                            <span style={{ display: "flex", justifyContent: col.type === "text" ? "flex-start" : "flex-end", alignItems: "center", gap: 2, minHeight: 18, color: status === "error" ? "var(--err, #a23b3b)" : undefined }}>
                              {status === "error" ? <span title={cell?.msg ?? "galat"}>⚠</span> : status === "warn" ? <span title={cell?.msg ?? "peringatan"}>ⓘ</span> : null}
                              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{display}</span>
                              {cell?.refIds?.length ? <span className="muted" title={`Terhubung: ${cell.refIds.join(", ")}`}>🔗</span> : null}
                              {cell?.raw?.startsWith("=") ? <span className="muted" title={`Rumus: ${cell.raw}`}>ƒ</span> : null}
                            </span>
                          )}
                          {isFocus && !editing && editable ? <span className="vp2-fill" data-testid="vp2-fill-handle" title="Tarik ke bawah/kanan untuk mengisi (rumus relatif/absolut)" onPointerDown={startFill} /> : null}
                        </td>
                      );
                    })}
                    <td>
                      <button className="xbtn" title="Hapus baris" disabled={readOnly} onClick={() => write(removeTableRows(active, [row.id]), "Hapus baris volume")}>
                        <Trash2 />
                      </button>
                    </td>
                  </tr>
                ))}
                {!active.rows.length ? (
                  <tr>
                    <td colSpan={cols.length + 1} className="muted" style={{ padding: 8 }}>
                      Belum ada baris.{" "}
                      <button className="btn sm" onClick={() => write(appendTableRow(active), "Tambah baris worksheet")}>
                        <Plus /> Baris
                      </button>
                    </td>
                  </tr>
                ) : null}
              </tbody>
              <tfoot>
                <tr className="grand">
                  <td colSpan={Math.max(1, cols.length)}>
                    <span className="vol-tot-lbl">
                      Keluaran aktif: <b data-testid="vp2-output-summary">{outCol ? `${labelOf(outCol, prefs)} = ${fmt(outputTotal.value, outDec)}${outCol.unit ? ` ${outCol.unit}` : ""}` : "belum dipilih"}</b>{" "}
                      <span className="muted">
                        ({outputTotal.filled} sel terisi) · {item.name} · {active.rows.length} baris
                      </span>
                    </span>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>

          <div data-testid="vp2-issues" role="status" aria-live="polite" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 11.5 }}>
            <b>Validasi lokal P1 · {ctxRow?.path ?? item.name}:</b>
            {validationIssues.length ? (
              validationIssues.slice(0, 5).map((x, i) => (
                <span key={`${x.code}-${i}`} className={cls("chip", x.sev === "error" ? "err" : x.sev === "warn" ? "warn" : "")} title={`${x.code}: ${x.msg}`}>
                  {x.code} · {x.msg}
                </span>
              ))
            ) : (
              <span className="chip ok" data-testid="vp2-issues-clean">0 galat bentuk pada lingkup ini</span>
            )}
            {validationIssues.length > 5 ? <span className="muted">+{validationIssues.length - 5} lagi</span> : null}
            <span className="muted">Lingkup: sheet aktif · referensi/sel diperiksa Audit Volume (lintas RAB)</span>
          </div>

          {bulk ? (
            <div data-testid={bulk.kind === "paste" ? "vp2-paste-preview" : "vp2-fill-preview"} role="dialog" aria-label="Pratinjau perubahan massal" style={{ border: "1px solid var(--line2)", borderRadius: 4, padding: 6, background: "#fbfcfd" }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <b>{bulk.kind === "paste" ? "Pratinjau tempel tabel" : "Pratinjau isi drag"}</b>
                <span className="chip">{bulk.preview.changed} sel berubah</span>
                {bulk.preview.errors.length ? <span className="chip err">{bulk.preview.errors.length} galat</span> : <span className="chip ok">tanpa galat</span>}
                {"warnings" in bulk.preview && bulk.preview.warnings?.length ? <span className="chip warn">{bulk.preview.warnings.length} peringatan</span> : null}
                <span style={{ flex: 1 }} />
                <button className="btn sm primary" data-testid="vp2-bulk-apply" disabled={bulk.preview.errors.length > 0} onClick={applyBulk} title={bulk.preview.errors.length ? "Perbaiki galat lebih dulu" : "Terapkan sebagai satu transaksi undo"}>
                  <Check /> Terapkan
                </button>
                <button className="btn sm" data-testid="vp2-bulk-cancel" onClick={() => setBulk(null)}>
                  <X /> Batal
                </button>
              </div>
              {bulk.preview.errors.slice(0, 5).map((x, i) => (
                <div key={`e${i}`} className="small" style={{ color: "var(--err, #a23b3b)" }}>⚠ {x.msg}</div>
              ))}
              {"warnings" in bulk.preview ? bulk.preview.warnings?.slice(0, 3).map((x, i) => <div key={`w${i}`} className="small muted">ⓘ {x.msg}</div>) : null}
              <div style={{ overflow: "auto", maxHeight: 150, marginTop: 4 }}>
                <table className="tbl">
                  <tbody>
                    {bulk.preview.table.rows.slice(0, 8).map((r) => (
                      <tr key={r.id}>
                        {cols.slice(0, 8).map((c) => (
                          <td key={c.id} className={c.type === "text" ? "" : "num"}>
                            {cellDisplay(r.cells[c.id], c)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          <div className="muted small" style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <span data-testid="vp2-selection-status">
              Rentang {selSize.rows}×{selSize.cols} ({selSize.cells} sel) · baris {sel ? sel.r1 + 1 : focus.r + 1}–{sel ? sel.r2 + 1 : focus.r + 1}
            </span>
            <span>Enter simpan+lompat bawah · Tab/Shift+Tab bungkus baris · Esc batal · F2 edit · panah navigasi · Shift+panah/klik pilih rentang · Ctrl+A semua · Ctrl+C/V dengan pratinjau · Ctrl+D isi bawah · Ctrl+R isi kanan · Ctrl+Z/Y undo/redo · Ctrl+F cari · Ctrl+S simpan</span>
            <span>Satuan dimensi mm/cm/m; presisi tampilan 0-6; kosong ≠ 0.</span>
          </div>
        </>
      )}
    </div>
  );
}
