import { evaluateTableA12, formulaColumnOrder, tableFormulaContextA12 } from "./volumeA12";
// P2 (A2) - WORKSHEET VOLUME: helper murni untuk grid fleksibel, tempel tabular,
// pengisian relatif/absolut, susunan kolom, keluaran aktif dan autocomplete parameter.
// Kontrak: P/agen/1/api.md §7.1. Mesin hitung/rumus SELALU dari P3 (volumeP3.ts) -
// modul ini tidak pernah menghitung sendiri dan tidak mengeksekusi kode dari data.
//
// Satu-satunya jembatan ke state adalah `applyPaste`/`applyTablePaste` di bagian akhir
// (wajib oleh kontrak A1: "satu mutate via setVolRows/setVolumeTable"); selebihnya murni.
import type { VolKind, VolRow, VolumeCell, VolumeColumn, VolumeTable, VolumeTableRow, VolumeUnit } from "@/domain/types";
import {
  VOLUME_ISSUE_CODES,
  VOLUME_MAX_COLUMNS,
  columnById,
  isNumericColumnType,
  isVolKind,
  isVolumeUnit,
  isValidDec,
  newVolumeTableId,
  normalizeVolumeTable,
  tableOutputColumn,
  type VolumeIssue,
} from "@/domain/volumeP1";
import { VOL_KINDS, volRowValue } from "@/domain/volume";
import { evaluateTableCell, parseNumberText, rowVolume } from "@/domain/volumeP3";
// Jembatan state SATU transaksi (kontrak A1 mewajibkan applyPaste/applyTablePaste di modul ini).
import { getProject, setVolumeTable, setVolRows } from "@/state/project";

// ---------- tipe kontrak (A1 §7.1) ----------

export type VolumeCellField = "ket" | "kind" | "n" | "p" | "l" | "l2" | "t" | "k" | "unit" | "dec" | "raw" | "value";

export interface VolumeCellRef {
  itemId: string;
  rowId: string;
  field: VolumeCellField;
}

export interface VolumePastePreview {
  at: VolumeCellRef;
  /** Usulan penuh, BELUM diterapkan. */
  rows: VolRow[];
  changed: number;
  errors: VolumeIssue[];
  warnings: VolumeIssue[];
}

const issue = (code: string, sev: VolumeIssue["sev"], msg: string, extra: Partial<VolumeIssue> = {}): VolumeIssue => ({ code, sev, msg, ...extra });

// ---------- tempel tabular (TSV/Excel dengan kutip) ----------

/**
 * Urai teks tempel menjadi grid. Mendukung pemisah tab, baris CR/LF/CRLF dan
 * sel berkutip ganda (kutip di dalam sel ditulis dua kali) agar isi Excel utuh.
 */
export function parseTabularText(text: string): string[][] {
  if (typeof text !== "string" || text === "") return [];
  const grid: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const pushField = () => {
    row.push(field);
    field = "";
  };
  const pushRow = () => {
    pushField();
    grid.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") quoted = true;
    else if (ch === "\t") pushField();
    else if (ch === "\n") pushRow();
    else if (ch === "\r") {
      if (text[i + 1] === "\n") i++;
      pushRow();
    } else field += ch;
  }
  if (field !== "" || row.length) pushRow();
  // baris terakhir kosong akibat newline di ujung tidak menambah baris
  while (grid.length && grid[grid.length - 1].length === 1 && grid[grid.length - 1][0] === "") grid.pop();
  return grid;
}

/** Urutan medan saat menempel pada baris rincian lama (kolom kiri → kanan). */
export const VOL_PASTE_FIELDS: readonly VolumeCellField[] = ["ket", "kind", "n", "p", "l", "l2", "t", "k", "unit", "dec"];

/** Nilai satu medan baris lama sebagai teks untuk pratinjau/pembacaan. */
export function rowFieldText(r: VolRow, f: VolumeCellField): string {
  switch (f) {
    case "ket":
      return r.ket;
    case "kind":
      return r.kind;
    case "n":
      return String(r.n);
    case "p":
    case "l":
    case "l2":
    case "t":
    case "k":
      return r[f] === undefined ? "" : String(r[f]);
    case "unit":
      return r.unit ?? "";
    case "dec":
      return r.dec === undefined ? "" : String(r.dec);
    case "raw":
      return VOL_KINDS[r.kind]?.expr ?? "";
    case "value":
      return String(volRowValue(r));
  }
}

const nextRowIds = (rows: readonly VolRow[], itemId: string, count: number): string[] => {
  const taken = new Set(rows.map((r) => r.id));
  const out: string[] = [];
  let seq = rows.length + 1;
  for (let i = 0; i < count; i++) {
    let id = `${itemId}-v${seq}`;
    while (taken.has(id)) id = `${itemId}-v${++seq}`;
    taken.add(id);
    out.push(id);
    seq++;
  }
  return out;
};

/**
 * Pratinjau tempel pada rincian lama. Tidak pernah menerapkan apa pun.
 * Sel kosong pada medan opsional mengosongkan; `n`/`kind` kosong dilewati dengan peringatan.
 */
export function previewPaste(cur: VolRow[], at: VolumeCellRef, grid: string[][], opts?: { unit?: VolumeUnit; dec?: number }): VolumePastePreview {
  const rows: VolRow[] = cur.map((r) => ({ ...r }));
  const errors: VolumeIssue[] = [];
  const warnings: VolumeIssue[] = [];
  const start = rows.findIndex((r) => r.id === at.rowId);
  const startCol = VOL_PASTE_FIELDS.indexOf(at.field);
  if (start < 0) errors.push(issue(VOLUME_ISSUE_CODES.ROW_ID, "error", `baris "${at.rowId}" tidak ditemukan`, { rowId: at.rowId }));
  if (startCol < 0) errors.push(issue(VOLUME_ISSUE_CODES.CELL, "error", `medan "${at.field}" tidak dapat ditempel pada rincian lama`));
  let changed = 0;
  if (start >= 0 && startCol >= 0 && grid.length) {
    const needed = Math.max(0, start + grid.length - rows.length);
    if (needed) {
      const ids = nextRowIds(cur, at.itemId, needed);
      for (let i = 0; i < needed; i++) rows.push({ id: ids[i], ket: "", kind: "n", n: 1 });
      changed += needed;
    }
    grid.forEach((line, ri) => {
      const target = rows[start + ri];
      if (!target) return;
      line.forEach((text, ci) => {
        const field = VOL_PASTE_FIELDS[startCol + ci];
        if (!field) {
          warnings.push(issue(VOLUME_ISSUE_CODES.CELL, "warn", `kolom ke-${ci + 1} di luar medan yang didukung dan dilewati`, { rowId: target.id }));
          return;
        }
        const s = text.trim();
        const before = rowFieldText(target, field);
        if (s === "") {
          if (field === "ket") target.ket = "";
          else if (field === "p" || field === "l" || field === "l2" || field === "t" || field === "k") delete target[field];
          else if (field === "unit") delete target.unit;
          else if (field === "dec") delete target.dec;
          else {
            warnings.push(issue(VOLUME_ISSUE_CODES.CELL, "warn", `medan "${field}" wajib dan tidak dikosongkan`, { rowId: target.id }));
            return;
          }
        } else if (field === "ket") target.ket = s;
        else if (field === "kind") {
          if (!isVolKind(s)) {
            errors.push(issue(VOLUME_ISSUE_CODES.ROW_KIND, "error", `jenis "${s}" tidak dikenal`, { rowId: target.id }));
            return;
          }
          target.kind = s as VolKind;
        } else if (field === "n" || field === "p" || field === "l" || field === "l2" || field === "t" || field === "k") {
          const sign = s.startsWith("-") ? -1 : 1;
          const body = s.replace(/^[+-]/, "");
          const parsed = parseNumberText(body);
          if (!parsed.ok || parsed.value === undefined) {
            errors.push(issue(VOLUME_ISSUE_CODES.ROW_VALUE, "error", parsed.error ?? `angka "${s}" tidak sah`, { rowId: target.id }));
            return;
          }
          const value = sign * parsed.value;
          if (field !== "n" && value < 0) {
            errors.push(issue(VOLUME_ISSUE_CODES.ROW_VALUE, "error", `dimensi ${field} tidak boleh negatif`, { rowId: target.id }));
            return;
          }
          if (field === "n") target.n = value;
          else target[field] = value;
        } else if (field === "unit") {
          if (!isVolumeUnit(s)) {
            errors.push(issue(VOLUME_ISSUE_CODES.UNIT, "error", `satuan "${s}" tidak dikenal (mm/cm/m)`, { rowId: target.id }));
            return;
          }
          target.unit = s;
        } else if (field === "dec") {
          const d = Number(s);
          if (!isValidDec(d)) {
            errors.push(issue(VOLUME_ISSUE_CODES.DEC, "error", `desimal "${s}" harus bilangan bulat 0-6`, { rowId: target.id }));
            return;
          }
          target.dec = d;
        }
        if (rowFieldText(target, field) !== before) changed++;
      });
    });
    if (opts?.unit && isVolumeUnit(opts.unit)) rows.forEach((r) => (r.unit = r.unit ?? opts.unit));
    if (opts?.dec !== undefined && isValidDec(opts.dec)) rows.forEach((r) => (r.dec = r.dec ?? opts.dec));
    // Validasi dimensi: draf boleh disimpan, jadi kelengkapan = peringatan (bukan ditolak).
    const touched = new Set(rows.slice(start, start + grid.length).map((r) => r.id));
    for (const r of rows) {
      if (!touched.has(r.id)) continue;
      const res = rowVolume(r);
      for (const it of res.issues) if (it.sev === "error") warnings.push({ ...it, sev: "warn", msg: `draf: ${it.msg}` });
    }
  }
  return { at, rows, changed, errors, warnings };
}

/** Terapkan pratinjau tempel: SATU transaksi lewat setVolRows. false bila bergalat. */
export function applyPaste(itemId: string, preview: VolumePastePreview): boolean {
  if (!preview || preview.errors.length) return false;
  const before = getProject()?.items.find((it) => it.id === itemId);
  if (!before) return false;
  setVolRows(itemId, preview.rows, "Tempel tabel rincian volume");
  const after = getProject()?.items.find((it) => it.id === itemId);
  return !!after && JSON.stringify(after.vol ?? []) === JSON.stringify(preview.rows);
}

/** Duplikat satu baris tepat setelah aslinya; semua medan disalin, hanya id berganti. */
export function duplicateVolRow(rows: VolRow[], id: string, newId: string): VolRow[] {
  const out = rows.map((r) => ({ ...r }));
  const i = out.findIndex((r) => r.id === id);
  if (i < 0 || !newId) return out;
  out.splice(i + 1, 0, { ...out[i], id: newId });
  return out;
}

/** Duplikat sekelompok baris (blok) setelah baris terakhir kelompok; urutan dipertahankan. */
export function duplicateVolRows(rows: VolRow[], ids: readonly string[], idFor: (oldId: string, i: number) => string): VolRow[] {
  const out = rows.map((r) => ({ ...r }));
  const set = new Set(ids);
  if (!set.size) return out;
  let last = -1;
  out.forEach((r, i) => {
    if (set.has(r.id)) last = i;
  });
  if (last < 0) return out;
  const copies = out.filter((r) => set.has(r.id)).map((r, i) => ({ ...r, id: idFor(r.id, i) }));
  out.splice(last + 1, 0, ...copies);
  return out;
}

// ---------- profil 12 kolom standar (KOLOM) ----------

export const VOL_STANDARD_KEYS = ["no", "uraian", "ket", "pjg", "lbr", "tinggi", "luasIsi", "jml", "koef", "isi", "volume", "sat"] as const;
export type VolStandardKey = (typeof VOL_STANDARD_KEYS)[number];

/** Judul standar PERSIS sesuai kontrak KOLOM (urutan wajib). */
export const VOL_STANDARD_TITLES: readonly string[] = ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"];

const STD_PREFIX = "VCSTD-";
export const VOL_STANDARD_COLUMN_ID: Record<VolStandardKey, string> = Object.fromEntries(
  VOL_STANDARD_KEYS.map((k) => [k, `${STD_PREFIX}${k.toUpperCase()}`]),
) as Record<VolStandardKey, string>;

export const VOL_STANDARD_PARAM_ID: Record<VolStandardKey, string> = Object.fromEntries(
  VOL_STANDARD_KEYS.map((k) => [k, `VPM-STD-${k.toUpperCase()}`]),
) as Record<VolStandardKey, string>;

/** Arti, satuan dan contoh rumus tiap kolom standar (tooltip). */
export const VOL_STANDARD_HELP: Record<VolStandardKey, { arti: string; satuan: string; contoh: string }> = {
  no: { arti: "Nomor urut tampilan (dihitung dari posisi, bukan identitas)", satuan: "-", contoh: "" },
  uraian: { arti: "Uraian pekerjaan diwariskan dari RAB", satuan: "-", contoh: "" },
  ket: { arti: "Keterangan: lokasi, as/grid, gambar dan tipe rincian", satuan: "-", contoh: "Lt.2 as B-2 · A-05 r2" },
  pjg: { arti: "Panjang (PJG) - dimensi", satuan: "m", contoh: "10" },
  lbr: { arti: "Lebar (LBR) - dimensi", satuan: "m", contoh: "3,5" },
  tinggi: { arti: "Tinggi/tebal/kedalaman (TINGGI) - dimensi", satuan: "m", contoh: "0,12" },
  luasIsi: { arti: "LUAS/ISI - besaran antara (boleh rumus)", satuan: "m²", contoh: "=PJG*LBR" },
  jml: { arti: "Jumlah (JML) - banyaknya benda", satuan: "buah", contoh: "12" },
  koef: { arti: "Koefisien (KOEFISIEN) - faktor pengali", satuan: "-", contoh: "1,5" },
  isi: { arti: "ISI - hasil antara per rincian", satuan: "m²", contoh: "=LUAS_ISI*JML" },
  volume: { arti: "VOLUME - keluaran neto yang terhubung ke RAB", satuan: "m²", contoh: "=ISI*KOEFISIEN" },
  sat: { arti: "Satuan diwariskan dari RAB", satuan: "-", contoh: "" },
};

const STD_TYPE: Record<VolStandardKey, VolumeColumn["type"]> = {
  no: "text",
  uraian: "text",
  ket: "text",
  pjg: "number",
  lbr: "number",
  tinggi: "number",
  luasIsi: "number",
  jml: "number",
  koef: "number",
  isi: "formula",
  volume: "formula",
  sat: "unit",
};

const STD_ROLE: Record<VolStandardKey, NonNullable<VolumeColumn["role"]>> = {
  no: "meta",
  uraian: "meta",
  ket: "meta",
  pjg: "dimension",
  lbr: "dimension",
  tinggi: "dimension",
  luasIsi: "input",
  jml: "input",
  koef: "input",
  isi: "output",
  volume: "output",
  sat: "meta",
};

/** 12 kolom standar sebagai VolumeColumn baru (ID stabil VCSTD-*). */
export function standardVolumeColumns(): VolumeColumn[] {
  return VOL_STANDARD_KEYS.map((k) => {
    const base: VolumeColumn = {
      id: VOL_STANDARD_COLUMN_ID[k],
      paramId: VOL_STANDARD_PARAM_ID[k],
      name: VOL_STANDARD_TITLES[VOL_STANDARD_KEYS.indexOf(k)],
      type: STD_TYPE[k],
      role: STD_ROLE[k],
      dec: 2,
    };
    if (k === "pjg" || k === "lbr" || k === "tinggi") base.unit = "m";
    if (k === "sat") base.unit = "m²";
    if (k === "no" || k === "uraian" || k === "sat") base.locked = true;
    if (k === "no") base.width = 40;
    if (k === "uraian") base.width = 160;
    if (k === "ket") base.width = 120;
    if (k === "volume") base.width = 92;
    return base;
  });
}

/** Pastikan 12 kolom standar ada pada urutan paling depan; kolom lain dipertahankan. */
export function ensureStandardColumns(t: VolumeTable): VolumeTable {
  const byId = new Map(t.columns.map((c) => [c.id, c]));
  const std = standardVolumeColumns().map((c) => byId.get(c.id) ?? c);
  const stdIds = new Set(std.map((c) => c.id));
  const rest = t.columns.filter((c) => !stdIds.has(c.id));
  const columns = [...std, ...rest];
  const same = columns.length === t.columns.length && columns.every((c, i) => c === t.columns[i]);
  return same ? t : { ...t, columns };
}

/** Tabel worksheet baru dengan profil 12 kolom dan satu baris kosong. */
export function newVolumeWorksheet(opts?: { id?: string; name?: string }): VolumeTable {
  const id = opts?.id ?? newVolumeTableId("table");
  return {
    id,
    name: opts?.name ?? "Rincian Volume",
    schema: 1,
    columns: standardVolumeColumns(),
    rows: [{ id: newVolumeTableId("row"), cells: {} }],
    outputColumnId: VOL_STANDARD_COLUMN_ID.volume,
  };
}

/** True bila tabel sudah memuat seluruh 12 kolom standar. */
export function hasStandardColumns(t: VolumeTable): boolean {
  const have = new Set(t.columns.map((c) => c.id));
  return VOL_STANDARD_KEYS.every((k) => have.has(VOL_STANDARD_COLUMN_ID[k]));
}

// ---------- alamat sel & konteks rumus ----------

/** A, B, ... Z, AA, AB ... (0 → A). */
export function columnLetter(index: number): string {
  let i = Math.max(0, Math.floor(index));
  let out = "";
  do {
    out = String.fromCharCode(65 + (i % 26)) + out;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return out;
}

export interface CellAddress {
  col: number;
  row: number;
}

/** Alamat A1 dari indeks kolom 0-based dan baris 1-based. */
export function cellAddress(colIndex: number, rowNumber: number): string {
  return `${columnLetter(colIndex)}${Math.max(1, Math.floor(rowNumber))}`;
}

export function parseCellAddress(a: string): CellAddress | null {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec((a ?? "").trim());
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}

/** Alamat logis tetap sama ketika kolom tampilan dipindahkan. */
export function tableCellAddress(t: VolumeTable, columnId: string, row: number): string {
  return cellAddress(formulaColumnOrder(t).indexOf(columnId), row);
}

export const tableFormulaContext = tableFormulaContextA12;

export interface EvaluatedRow {
  rowId: string;
  cells: Record<string, VolumeCell>;
  issues: VolumeIssue[];
}

export interface EvaluatedTable {
  rows: EvaluatedRow[];
  output: { columnId?: string; name?: string; value: number; filled: number };
  issues: VolumeIssue[];
}

/** Satu evaluator untuk worksheet, RAB, dan laporan. */
export function evaluateTable(t: VolumeTable): EvaluatedTable {
  return evaluateTableA12(t);
}

/** Teks mentah sel untuk formula bar (raw diutamakan; nilai cache sebagai cadangan). */
export function cellRawText(row: VolumeTableRow | undefined, col: VolumeColumn | undefined): string {
  if (!row || !col) return "";
  const c = row.cells[col.id];
  if (!c) return "";
  if (typeof c.raw === "string") return c.raw;
  if (typeof c.value === "number") return String(c.value);
  if (typeof c.value === "string") return c.value;
  return "";
}

/** Terapkan teks formula bar ke satu sel (murni): raw dipertahankan, nilai lewat P3. */
export function withCellText(t: VolumeTable, rowIndex: number, columnId: string, text: string): VolumeTable {
  const row = t.rows[rowIndex];
  const col = columnById(t, columnId);
  if (!row || !col) return t;
  const rows = t.rows.map((r, i) => {
    if (i !== rowIndex) return r;
    const cells = { ...r.cells };
    const s = text;
    if (s.trim() === "") {
      delete cells[columnId];
    } else {
      const base: VolumeCell = { ...(cells[columnId] ?? {}), raw: s };
      const ctx = tableFormulaContext(t, rowIndex);
      const ev = evaluateTableCell(base, col, ctx);
      if (col.type === "text") ev.value = s;
      if (col.type === "choice") ev.value = s.trim();
      cells[columnId] = ev;
    }
    return { ...r, cells };
  });
  return { ...t, rows };
}

/** Isi satu sel dengan nilai numerik langsung (tanpa teks rumus), mis. dari pratinjau templat. */
export function withCellValue(t: VolumeTable, rowIndex: number, columnId: string, value: number, unit?: string): VolumeTable {
  const col = columnById(t, columnId);
  if (!col) return t;
  return {
    ...t,
    rows: t.rows.map((r, i) => {
      if (i !== rowIndex) return r;
      const cell: VolumeCell = { value, raw: String(value), status: "ok" };
      if (unit) cell.unit = unit;
      return { ...r, cells: { ...r.cells, [columnId]: cell } };
    }),
  };
}

export function appendTableRow(t: VolumeTable): VolumeTable {
  const taken = new Set(t.rows.map((r) => r.id));
  let id = newVolumeTableId("row", taken);
  while (taken.has(id)) id = newVolumeTableId("row", taken);
  return { ...t, rows: [...t.rows, { id, cells: {} }] };
}

export function removeTableRows(t: VolumeTable, rowIds: readonly string[]): VolumeTable {
  const set = new Set(rowIds);
  return { ...t, rows: t.rows.filter((r) => !set.has(r.id)) };
}

/** Duplikat satu baris tabel tepat setelah aslinya (sel disalin dangkal). */
export function duplicateTableRow(t: VolumeTable, rowId: string): VolumeTable {
  const i = t.rows.findIndex((r) => r.id === rowId);
  if (i < 0) return t;
  const taken = new Set(t.rows.map((r) => r.id));
  let id = newVolumeTableId("row", taken);
  while (taken.has(id)) id = newVolumeTableId("row", taken);
  const copy = { id, cells: JSON.parse(JSON.stringify(t.rows[i].cells)) as VolumeTableRow["cells"] };
  const rows = [...t.rows];
  rows.splice(i + 1, 0, copy);
  return { ...t, rows };
}

// ---------- tempel pada tabel fleksibel ----------

export interface TablePastePreview {
  at: { rowIndex: number; columnId: string };
  table: VolumeTable;
  changed: number;
  errors: VolumeIssue[];
  warnings: VolumeIssue[];
}

/**
 * Pratinjau tempel grid pada tabel fleksibel mulai sel tertentu. Kolom tujuan
 * mengikuti urutan kolom tabel; baris baru dibuat bila grid lebih panjang.
 */
export function previewTablePaste(t: VolumeTable, at: { rowIndex: number; columnId: string }, grid: string[][]): TablePastePreview {
  const errors: VolumeIssue[] = [];
  const warnings: VolumeIssue[] = [];
  const colStart = t.columns.findIndex((c) => c.id === at.columnId);
  let next: VolumeTable = { ...t, rows: t.rows.map((r) => ({ ...r, cells: { ...r.cells } })) };
  let changed = 0;
  if (colStart < 0) errors.push(issue(VOLUME_ISSUE_CODES.COLUMN_ID, "error", `kolom "${at.columnId}" tidak ada pada tabel`));
  else {
    const neededRows = Math.max(0, at.rowIndex + grid.length - next.rows.length);
    for (let i = 0; i < neededRows; i++) next = appendTableRow(next);
    grid.forEach((line, ri) => {
      const rowIndex = at.rowIndex + ri;
      line.forEach((text, ci) => {
        const col = next.columns[colStart + ci];
        if (!col) {
          warnings.push(issue(VOLUME_ISSUE_CODES.CELL, "warn", `kolom ke-${ci + 1} di luar tabel dan dilewati`));
          return;
        }
        const row = next.rows[rowIndex];
        const before = cellRawText(row, col);
        const s = text.trim();
        if (s === "") {
          if (before !== "") {
            const cells = { ...row.cells };
            delete cells[col.id];
            next.rows[rowIndex] = { ...row, cells };
            changed++;
          }
          return;
        }
        const base: VolumeCell = { ...(row.cells[col.id] ?? {}), raw: s };
        const ctx = tableFormulaContext(next, rowIndex);
        const ev = evaluateTableCell(base, col, ctx);
        if (col.type === "choice" && col.options && !col.options.includes(s)) {
          errors.push(issue(VOLUME_ISSUE_CODES.CELL, "error", `${col.name}: pilihan "${s}" tidak ada di daftar`, { rowId: row.id }));
          return;
        }
        if (ev.status === "error") errors.push(issue(VOLUME_ISSUE_CODES.CELL, "error", `${col.name}: ${ev.msg ?? "nilai tidak sah"}`, { rowId: row.id }));
        else if (ev.status === "warn") warnings.push(issue(VOLUME_ISSUE_CODES.CELL, "warn", `${col.name}: ${ev.msg ?? "periksa nilai"}`, { rowId: row.id }));
        if (ev.raw !== before) changed++;
        next.rows[rowIndex] = { ...row, cells: { ...row.cells, [col.id]: ev } };
      });
    });
    const norm = normalizeVolumeTable(next);
    if (typeof norm === "string") errors.push(issue(VOLUME_ISSUE_CODES.TABLE, "error", `hasil tempel tidak sah: ${norm}`));
    else next = norm;
  }
  return { at, table: next, changed, errors, warnings };
}

/** Terapkan tempel tabel: SATU transaksi lewat setVolumeTable. */
export function applyTablePaste(itemId: string, preview: TablePastePreview): boolean {
  if (!preview || preview.errors.length) return false;
  return setVolumeTable(itemId, preview.table, "Tempel tabel volume");
}

// ---------- isi drag relatif/absolut ----------

const CELL_REF_RE = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/g;

/**
 * Geser rujukan sel pada ekspresi: kolom digeser bila tanpa `$`, baris digeser
 * bila tanpa `$` (`$B$2` tetap, `B$2` hanya kolom, `$B2` hanya baris).
 * Nama di dalam `[kurung]` dan teks berkutip tidak diubah.
 */
export function shiftFormulaRefs(expr: string, dCol: number, dRow: number): string {
  if (!expr || (!dCol && !dRow)) return expr;
  let out = "";
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (ch === "[") {
      const end = expr.indexOf("]", i);
      if (end < 0) return expr;
      out += expr.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      let j = i + 1;
      while (j < expr.length && expr[j] !== q) j++;
      out += expr.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // batas kiri token: awal atau bukan huruf/angka/_/$/.
    const prev = i === 0 ? "" : expr[i - 1];
    if (prev === "" || !/[A-Za-z0-9_$]/.test(prev)) {
      CELL_REF_RE.lastIndex = i;
      const m = CELL_REF_RE.exec(expr);
      if (m && m.index === i) {
        const after = expr[i + m[0].length] ?? "";
        if (!/[A-Za-z0-9_$]/.test(after)) {
          const [whole, dC, colText, dR, rowText] = m;
          let col = 0;
          for (const c of colText.toUpperCase()) col = col * 26 + (c.charCodeAt(0) - 64);
          col -= 1;
          const row = Number(rowText);
          const nc = dC ? col : col + dCol;
          const nr = dR ? row : row + dRow;
          if (nc >= 0 && nr >= 1) out += `${dC}${columnLetter(nc)}${dR}${nr}`;
          else out += whole;
          i += m[0].length;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** Nilai yang diisi saat drag: rumus digeser relatif/absolut, angka/teks disalin. */
export function fillValue(source: string, dCol: number, dRow: number): string {
  return source.startsWith("=") ? shiftFormulaRefs(source, dCol, dRow) : source;
}

export interface FillPreview {
  table: VolumeTable;
  changed: number;
  errors: VolumeIssue[];
}

/**
 * Pratinjau isi drag dari satu sel ke rentang tujuan (baris ke bawah dan/atau
 * kolom ke kanan). Rumus digeser relatif terhadap sel sumber.
 */
export function previewFill(t: VolumeTable, from: { rowIndex: number; columnId: string }, to: { rowCount: number; columnCount: number }): FillPreview {
  const colStart = t.columns.findIndex((c) => c.id === from.columnId);
  const slots = formulaColumnOrder(t);
  const sourceSlot = slots.indexOf(from.columnId);
  const src = t.rows[from.rowIndex]?.cells[from.columnId];
  const sourceText = src?.raw ?? (typeof src?.value === "number" ? String(src.value) : typeof src?.value === "string" ? src.value : "");
  let next: VolumeTable = { ...t, rows: t.rows.map((r) => ({ ...r, cells: { ...r.cells } })) };
  const errors: VolumeIssue[] = [];
  let changed = 0;
  if (colStart < 0 || !sourceText) return { table: t, changed: 0, errors: [issue(VOLUME_ISSUE_CODES.CELL, "error", "sel sumber isi kosong")] };
  const rowCount = Math.max(1, Math.floor(to.rowCount));
  const colCount = Math.max(1, Math.floor(to.columnCount));
  for (let dr = 0; dr < rowCount; dr++) {
    for (let dc = 0; dc < colCount; dc++) {
      if (dr === 0 && dc === 0) continue;
      const ri = from.rowIndex + dr;
      const ci = colStart + dc;
      const col = t.columns[ci];
      if (!col) continue;
      while (next.rows.length <= ri) next = appendTableRow(next);
      // Pergeseran rujukan relatif mengikuti ALAMAT logis (slot), bukan posisi tampilan:
      // urutan kolom hanyalah presentasi dan tidak boleh mengubah arti rumus.
      const dCol = slots.indexOf(col.id) - sourceSlot;
      const text = fillValue(sourceText, dCol, dr);
      const base: VolumeCell = { ...(next.rows[ri].cells[col.id] ?? {}), raw: text };
      const ctx = tableFormulaContext(next, ri);
      const ev = evaluateTableCell(base, col, ctx);
      if (ev.status === "error") errors.push(issue(VOLUME_ISSUE_CODES.CELL, "error", `${col.name} baris ${ri + 1}: ${ev.msg ?? "nilai tidak sah"}`));
      next.rows[ri] = { ...next.rows[ri], cells: { ...next.rows[ri].cells, [col.id]: ev } };
      changed++;
    }
  }
  return { table: next, changed, errors };
}

// ---------- susunan kolom (tampil/sembunyi/geser/lebar/label/presisi) ----------

export interface VolColumnPrefs {
  order?: string[];
  hidden?: string[];
  width?: Record<string, number>;
  label?: Record<string, string>;
  dec?: Record<string, number>;
}

export const EMPTY_COLUMN_PREFS: VolColumnPrefs = {};

/** Normalisasi prefs dari UI (toleran: medan asing dibuang, nilai salah diabaikan). */
export function normalizeColumnPrefs(raw: unknown): VolColumnPrefs {
  const src = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: VolColumnPrefs = {};
  if (Array.isArray(src.order)) out.order = src.order.filter((x): x is string => typeof x === "string" && !!x);
  if (Array.isArray(src.hidden)) out.hidden = [...new Set(src.hidden.filter((x): x is string => typeof x === "string" && !!x))];
  const numMap = (v: unknown, check: (n: number) => boolean): Record<string, number> | undefined => {
    if (!v || typeof v !== "object") return undefined;
    const m: Record<string, number> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (typeof x === "number" && Number.isFinite(x) && check(x)) m[k] = x;
    return Object.keys(m).length ? m : undefined;
  };
  const width = numMap(src.width, (n) => n >= 24 && n <= 1000);
  if (width) out.width = width;
  const dec = numMap(src.dec, (n) => isValidDec(n));
  if (dec) out.dec = dec;
  if (src.label && typeof src.label === "object") {
    const m: Record<string, string> = {};
    for (const [k, x] of Object.entries(src.label as Record<string, unknown>)) if (typeof x === "string" && x.trim()) m[k] = x.trim();
    if (Object.keys(m).length) out.label = m;
  }
  return out;
}

/** Susunan awal dari isi tabel sendiri (hidden/width/dec/name). */
export function columnPrefsFromTable(t: VolumeTable): VolColumnPrefs {
  const prefs: VolColumnPrefs = { order: t.columns.map((c) => c.id) };
  const hidden = t.columns.filter((c) => c.hidden).map((c) => c.id);
  if (hidden.length) prefs.hidden = hidden;
  const width: Record<string, number> = {};
  const dec: Record<string, number> = {};
  t.columns.forEach((c) => {
    if (typeof c.width === "number") width[c.id] = c.width;
    if (typeof c.dec === "number") dec[c.id] = c.dec;
  });
  if (Object.keys(width).length) prefs.width = width;
  if (Object.keys(dec).length) prefs.dec = dec;
  return prefs;
}

/** Semua kolom tabel dalam urutan prefs (kolom tak dikenal diabaikan, sisanya di belakang). */
export function orderedColumns(t: VolumeTable, prefs: VolColumnPrefs = {}): VolumeColumn[] {
  const byId = new Map(t.columns.map((c) => [c.id, c]));
  const out: VolumeColumn[] = [];
  for (const id of prefs.order ?? []) {
    const c = byId.get(id);
    if (c && !out.includes(c)) out.push(c);
  }
  for (const c of t.columns) if (!out.includes(c)) out.push(c);
  return out;
}

export function isColumnHidden(c: VolumeColumn, prefs: VolColumnPrefs = {}): boolean {
  return !!c.hidden || (prefs.hidden ?? []).includes(c.id);
}

/** Kolom yang tampil (menghormati hidden tabel + prefs). */
export function visibleColumns(t: VolumeTable, prefs: VolColumnPrefs = {}): VolumeColumn[] {
  return orderedColumns(t, prefs).filter((c) => !isColumnHidden(c, prefs));
}

const prefsWith = (prefs: VolColumnPrefs, patch: Partial<VolColumnPrefs>): VolColumnPrefs => {
  const out: VolColumnPrefs = { ...prefs, ...patch };
  for (const k of Object.keys(out) as (keyof VolColumnPrefs)[]) {
    const v = out[k];
    if (v === undefined || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && v && !Object.keys(v).length)) delete out[k];
  }
  return out;
};

export function toggleColumnHidden(t: VolumeTable, prefs: VolColumnPrefs, id: string): VolColumnPrefs {
  const col = columnById(t, id);
  const hidden = new Set(prefs.hidden ?? []);
  const currently = col ? isColumnHidden(col, prefs) : hidden.has(id);
  if (currently) hidden.delete(id);
  else hidden.add(id);
  return prefsWith(prefs, { hidden: [...hidden] });
}

export function moveColumn(t: VolumeTable, prefs: VolColumnPrefs, id: string, delta: number): VolColumnPrefs {
  const ids = orderedColumns(t, prefs).map((c) => c.id);
  const i = ids.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= ids.length) return prefs;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return prefsWith(prefs, { order: ids });
}

export function setColumnWidth(prefs: VolColumnPrefs, id: string, width: number): VolColumnPrefs {
  const w = Math.max(24, Math.min(1000, Math.round(width)));
  return prefsWith(prefs, { width: { ...(prefs.width ?? {}), [id]: w } });
}

export function setColumnLabel(prefs: VolColumnPrefs, id: string, label: string): VolColumnPrefs {
  const labels = { ...(prefs.label ?? {}) };
  if (label.trim()) labels[id] = label.trim();
  else delete labels[id];
  return prefsWith(prefs, { label: labels });
}

export function setColumnDec(prefs: VolColumnPrefs, id: string, dec: number): VolColumnPrefs {
  if (!isValidDec(dec)) return prefs;
  return prefsWith(prefs, { dec: { ...(prefs.dec ?? {}), [id]: dec } });
}

/** Pulihkan susunan default: 12 standar berurutan di depan, semua tampil. */
export function restoreDefaultColumns(t: VolumeTable): VolColumnPrefs {
  const std = VOL_STANDARD_KEYS.map((k) => VOL_STANDARD_COLUMN_ID[k]);
  const rest = t.columns.map((c) => c.id).filter((id) => !std.includes(id));
  return { order: [...std.filter((id) => t.columns.some((c) => c.id === id)), ...rest] };
}

/**
 * Tulis susunan tampilan ke tabel (persisten bersama proyek, bertahan setelah
 * tutup/buka): hidden/width/label/presisi pada kolom. Data, rumus dan referensi
 * TIDAK diubah. Satu tabel hasil → satu transaksi di pemanggil.
 */
export function applyPrefsToTable(t: VolumeTable, prefs: VolColumnPrefs): VolumeTable {
  const order = orderedColumns(t, prefs);
  return {
    ...t,
    ...(order.some((col, i) => col.id !== t.columns[i]?.id) ? { formulaColumnOrder: formulaColumnOrder(t) } : {}),
    columns: order.map((col) => {
      const next: VolumeColumn = { ...col };
      const label = prefs.label?.[col.id];
      if (label) next.name = label;
      const width = prefs.width?.[col.id];
      if (width !== undefined) next.width = width;
      const dec = prefs.dec?.[col.id];
      if (dec !== undefined) next.dec = dec;
      if ((prefs.hidden ?? []).includes(col.id)) next.hidden = true;
      else delete next.hidden;
      return next;
    }),
  };
}

// ---------- perubahan satu kolom pada tabel ----------

const mapColumn = (t: VolumeTable, id: string, fn: (c: VolumeColumn) => VolumeColumn): VolumeTable => ({
  ...t,
  columns: t.columns.map((c) => (c.id === id ? fn(c) : c)),
});

export function hideColumn(t: VolumeTable, id: string): VolumeTable {
  return mapColumn(t, id, (c) => ({ ...c, hidden: true }));
}

export function showColumn(t: VolumeTable, id: string): VolumeTable {
  return mapColumn(t, id, (c) => {
    const { hidden: _h, ...rest } = c;
    void _h;
    return rest;
  });
}

export function renameColumn(t: VolumeTable, id: string, name: string): VolumeTable {
  const s = name.trim();
  if (!s) return t;
  return mapColumn(t, id, (c) => ({ ...c, name: s.slice(0, 200) }));
}

export function setColumnWidthInTable(t: VolumeTable, id: string, width: number): VolumeTable {
  const w = Math.max(24, Math.min(1000, Math.round(width)));
  return mapColumn(t, id, (c) => ({ ...c, width: w }));
}

export function setColumnDecimals(t: VolumeTable, id: string, dec: number): VolumeTable {
  if (!isValidDec(dec)) return t;
  return mapColumn(t, id, (c) => ({ ...c, dec }));
}

export function setColumnUnit(t: VolumeTable, id: string, unit: VolumeUnit | string): VolumeTable {
  return mapColumn(t, id, (c) => {
    const u = String(unit ?? "").trim();
    if (!u) {
      const { unit: _u, ...rest } = c;
      void _u;
      return rest;
    }
    return { ...c, unit: u.slice(0, 40) };
  });
}

export function moveColumnInTable(t: VolumeTable, id: string, delta: number): VolumeTable {
  const i = t.columns.findIndex((c) => c.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= t.columns.length) return t;
  const cols = [...t.columns];
  [cols[i], cols[j]] = [cols[j], cols[i]];
  return { ...t, columns: cols, formulaColumnOrder: formulaColumnOrder(t) };
}

// ---------- keluaran aktif ----------

/** Kolom yang boleh menjadi keluaran (tipe numerik: angka/persen/satuan/rumus/referensi/BIM). */
export function outputCandidates(t: VolumeTable): VolumeColumn[] {
  return t.columns.filter((c) => isNumericColumnType(c.type));
}

/** Pilih kolom keluaran; satu kolom keluaran per tabel. null bila kolom tidak sah. */
export function withOutputColumn(t: VolumeTable, columnId: string): VolumeTable | null {
  const col = columnById(t, columnId);
  if (!col || !isNumericColumnType(col.type)) return null;
  return { ...t, outputColumnId: col.id };
}

/** Ringkasan keluaran aktif (tetap tersedia walau kolomnya disembunyikan). */
export function outputSummary(t: VolumeTable): { columnId?: string; name?: string; value: number; filled: number } {
  const ev = evaluateTable(t);
  return ev.output;
}

// ---------- autocomplete parameter ----------

export interface WordAtCaret {
  word: string;
  start: number;
  end: number;
}

/** Kata di sekitar kursor untuk autocomplete (dibatasi spasi/operator/kurung). */
export function wordAt(text: string, caret: number): WordAtCaret {
  const s = typeof text === "string" ? text : "";
  const at = Math.max(0, Math.min(s.length, Math.floor(caret)));
  const isWord = (ch: string) => /[A-Za-z0-9_]/.test(ch);
  let start = at;
  let end = at;
  while (start > 0 && isWord(s[start - 1])) start--;
  while (end < s.length && isWord(s[end])) end++;
  return { word: s.slice(start, end), start, end };
}

/** Saran parameter: awalan lebih dulu, lalu memuat; tanpa duplikat; maksimal limit. */
export function autocompleteParameters(names: readonly string[], query: string, limit = 8): string[] {
  const q = (query ?? "").trim().toLowerCase();
  const seen = new Set<string>();
  const uniq: string[] = [];
  for (const n of names) {
    const s = String(n ?? "").trim();
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    uniq.push(s);
  }
  if (!q) return uniq.slice(0, limit);
  const pref: string[] = [];
  const cont: string[] = [];
  for (const n of uniq) {
    const k = n.toLowerCase();
    if (k.startsWith(q)) pref.push(n);
    else if (k.includes(q)) cont.push(n);
  }
  return [...pref, ...cont].slice(0, limit);
}

/** Sisipkan saran menggantikan kata di kursor; kursor pindah ke akhir saran. */
export function insertSuggestion(text: string, caret: number, suggestion: string): { text: string; caret: number } {
  const w = wordAt(text, caret);
  const next = text.slice(0, w.start) + suggestion + text.slice(w.end);
  return { text: next, caret: w.start + suggestion.length };
}

// ---------- identitas & tampilan baris ----------

export function displayRowNo(index: number): string {
  return String(index + 1);
}

/** Uraian otomatis dari nama pekerjaan (dipakai bila sel uraian kosong). */
export function autoUraian(itemName: string | undefined): string {
  return (itemName ?? "").trim();
}

/** Ringkasan lokasi dari metadata warisan (KET otomatis tanpa mengetik ulang). */
export function locationHint(meta: { lantai?: string; zona?: string; grid?: string; tipe?: string; gambar?: string; revisi?: string } | undefined): string {
  if (!meta) return "";
  const parts: string[] = [];
  if (meta.lantai) parts.push(`Lt.${meta.lantai}`);
  if (meta.zona) parts.push(`Zona ${meta.zona}`);
  if (meta.grid) parts.push(`As ${meta.grid}`);
  if (meta.tipe) parts.push(meta.tipe);
  if (meta.gambar) parts.push(`${meta.gambar}${meta.revisi ? ` r${meta.revisi}` : ""}`);
  return parts.join(" · ");
}

/** Teks tampilan sel (angka dengan presisi kolom; kosong ≠ 0 ditampilkan kosong). */
export function cellDisplay(cell: VolumeCell | undefined, col: VolumeColumn): string {
  if (!cell) return "";
  const v = cell.value;
  if (typeof v === "number") {
    const dec = cell.dec ?? col.dec ?? 2;
    return new Intl.NumberFormat("id-ID", { minimumFractionDigits: Math.min(dec, 6), maximumFractionDigits: Math.min(dec, 6) }).format(v);
  }
  if (typeof v === "string") return v;
  return "";
}

/** Status tampilan sel: 'ok' | 'warn' | 'error' | 'empty' (stale dipertahankan apa adanya). */
export function cellStatus(cell: VolumeCell | undefined): "ok" | "warn" | "error" | "stale" | "empty" {
  if (!cell || (cell.value === undefined && !cell.raw)) return "empty";
  return cell.status ?? "ok";
}

// ---------- preset rumus opsional (tidak mengunci) ----------

export interface FormulaPreset {
  id: string;
  label: string;
  expr: string;
  hint: string;
}

/** Preset OPSIONAL: hanya menyisipkan rumus yang tetap bisa diubah pengguna. */
export const FORMULA_PRESETS: readonly FormulaPreset[] = [
  { id: "luas", label: "Luas P×L", expr: "=PJG*LBR", hint: "PJG × LBR" },
  { id: "luas-tinggi", label: "Volume P×L×T", expr: "=PJG*LBR*TINGGI", hint: "PJG × LBR × TINGGI" },
  { id: "kali-jml", label: "× JML", expr: "=ISI*JML", hint: "ISI × JML" },
  { id: "kali-koef", label: "× KOEFISIEN", expr: "=ISI*KOEFISIEN", hint: "ISI × KOEFISIEN" },
  { id: "kurang", label: "Kurangi bukaan", expr: "=PJG*LBR*TINGGI*JML-2*LUAS_ISI", hint: "contoh pengurangan bukaan, ubah sesuai kebutuhan" },
  { id: "bulat", label: "Bulatkan 2", expr: "=ROUND(ISI*KOEFISIEN;2)", hint: "ROUND(ISI × KOEFISIEN; 2)" },
];

/** Teks TSV satu tabel (kolom terlihat, urutan tampil) untuk salin ke spreadsheet. */
export function tableToTsv(t: VolumeTable, columns?: readonly VolumeColumn[]): string {
  const cols = columns ?? t.columns.filter((c) => !c.hidden);
  return t.rows
    .map((r) => cols.map((c) => cellRawText(r, c).replace(/\t/g, " ").replace(/\r?\n/g, " ")).join("\t"))
    .join("\n");
}

// ---------- hapus kolom permanen (terpisah dari Kurangi) ----------

/**
 * Alasan kolom TIDAK boleh dihapus permanen. Penghapusan permanen selalu
 * terpisah dari "Kurangi" (yang hanya menyembunyikan). `paramIdElsewhere` =
 * jumlah kolom lain di proyek yang memakai paramId sama.
 */
export function columnDeleteBlockers(t: VolumeTable, columnId: string, paramIdElsewhere = 0): string[] {
  const col = columnById(t, columnId);
  if (!col) return ["kolom tidak ditemukan"];
  const out: string[] = [];
  if (t.outputColumnId === columnId) out.push("kolom adalah keluaran aktif tabel");
  if ((VOL_STANDARD_KEYS as readonly string[]).some((k) => VOL_STANDARD_COLUMN_ID[k as VolStandardKey] === columnId)) out.push("kolom standar KOLOM (gunakan Kurangi)");
  const filled = t.rows.filter((r) => {
    const c = r.cells[columnId];
    return !!c && (c.raw !== undefined || (c.value !== undefined && c.value !== null));
  }).length;
  if (filled) out.push(`kolom masih berisi data pada ${filled} baris`);
  if (paramIdElsewhere > 0) out.push(`parameter masih dipakai ${paramIdElsewhere} kolom lain`);
  const idx = formulaColumnOrder(t).indexOf(columnId);
  if (idx >= 0) {
    const letter = columnLetter(idx);
    const re = new RegExp(`(^|[^A-Za-z0-9_$])\\$?${letter}\\$?\\d`, "i");
    let refs = 0;
    for (const r of t.rows)
      for (const c of Object.values(r.cells)) {
        const raw = typeof c.raw === "string" ? c.raw : "";
        if (raw && re.test(raw)) refs++;
      }
    if (refs) out.push(`ada ${refs} rumus merujuk alamat kolom ${letter}`);
  }
  return out;
}

/** Hapus kolom beserta selnya secara permanen (pemanggil wajib memeriksa columnDeleteBlockers). */
export function removeColumnPermanently(t: VolumeTable, columnId: string): VolumeTable {
  const { outputColumnId: _o, ...rest } = t;
  void _o;
  const next: VolumeTable = {
    ...rest,
    columns: t.columns.filter((c) => c.id !== columnId),
    formulaColumnOrder: formulaColumnOrder(t).map((id) => id === columnId ? null : id),
    rows: t.rows.map((r) => {
      const cells = { ...r.cells };
      delete cells[columnId];
      return { ...r, cells };
    }),
  };
  if (t.outputColumnId && t.outputColumnId !== columnId) next.outputColumnId = t.outputColumnId;
  return next;
}

// ---------- batas tabel ----------

/** Validasi ringan sebelum menyimpan tabel dari UI (batas P1). */
export function tableLimitIssues(t: VolumeTable): VolumeIssue[] {
  const out: VolumeIssue[] = [];
  if (t.columns.length > VOLUME_MAX_COLUMNS) out.push(issue(VOLUME_ISSUE_CODES.TABLE, "error", `kolom melebihi batas ${VOLUME_MAX_COLUMNS}`));
  return out;
}

// ---------- Q2: operasi rentang sel (multi-pilih, salin, isi, sisip, duplikat) ----------

/** Rentang inklusif: indeks baris dan indeks kolom tampilan. */
export interface GridSelection {
  r1: number;
  r2: number;
  c1: number;
  c2: number;
}

/** Normalisasi dua titik (jangkar + fokus) menjadi rentang terurut dan terbatas. */
export function normalizeSelection(a: { r: number; c: number }, b: { r: number; c: number }, rowCount: number, colCount: number): GridSelection | null {
  if (rowCount <= 0 || colCount <= 0) return null;
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max - 1, Math.floor(Number.isFinite(n) ? n : 0)));
  return {
    r1: clamp(Math.min(a.r, b.r), rowCount),
    r2: clamp(Math.max(a.r, b.r), rowCount),
    c1: clamp(Math.min(a.c, b.c), colCount),
    c2: clamp(Math.max(a.c, b.c), colCount),
  };
}

/** Ukuran rentang (jumlah baris × kolom). */
export function selectionSize(s: GridSelection): { rows: number; cols: number; cells: number } {
  const rows = s.r2 - s.r1 + 1;
  const cols = s.c2 - s.c1 + 1;
  return { rows, cols, cells: rows * cols };
}

/** ID baris yang tercakup rentang. */
export function tableRangeRowIds(t: VolumeTable, s: Pick<GridSelection, "r1" | "r2">): string[] {
  return t.rows.slice(s.r1, s.r2 + 1).map((r) => r.id);
}

/** TSV satu rentang (teks mentah; rumus apa adanya) untuk salin ke clipboard. */
export function tableRangeTsv(t: VolumeTable, s: Pick<GridSelection, "r1" | "r2">, columnIds: readonly string[]): string {
  const out: string[] = [];
  for (let r = s.r1; r <= s.r2; r++) {
    const row = t.rows[r];
    if (!row) continue;
    out.push(columnIds.map((id) => cellRawText(row, columnById(t, id)).replace(/\t/g, " ").replace(/\r?\n/g, " ")).join("\t"));
  }
  return out.join("\n");
}

/** Kosongkan sel pada rentang baris × kolom (tabel baru; satu transaksi di pemanggil). */
export function clearTableRange(t: VolumeTable, rowIds: readonly string[], columnIds: readonly string[]): VolumeTable {
  const rset = new Set(rowIds);
  const cset = new Set(columnIds);
  return {
    ...t,
    rows: t.rows.map((r) => {
      if (!rset.has(r.id)) return r;
      const cells = { ...r.cells };
      let changed = false;
      for (const id of cset) {
        if (cells[id]) {
          delete cells[id];
          changed = true;
        }
      }
      return changed ? { ...r, cells } : r;
    }),
  };
}

/** Sisipkan `count` baris kosong pada indeks tertentu (0 = paling atas). */
export function insertTableRows(t: VolumeTable, atIndex: number, count = 1): VolumeTable {
  const n = Math.max(1, Math.min(500, Math.floor(count)));
  const i = Math.max(0, Math.min(t.rows.length, Math.floor(atIndex)));
  const taken = new Set(t.rows.map((r) => r.id));
  const fresh: VolumeTableRow[] = [];
  for (let k = 0; k < n; k++) {
    let id = newVolumeTableId("row", taken);
    while (taken.has(id)) id = newVolumeTableId("row", taken);
    taken.add(id);
    fresh.push({ id, cells: {} });
  }
  const rows = [...t.rows];
  rows.splice(i, 0, ...fresh);
  return { ...t, rows };
}

/** Duplikat banyak baris sekaligus; setiap salinan tepat setelah baris aslinya. */
export function duplicateTableRows(t: VolumeTable, rowIds: readonly string[]): VolumeTable {
  const want = new Set(rowIds);
  let next = t;
  for (const id of t.rows.map((r) => r.id)) if (want.has(id)) next = duplicateTableRow(next, id);
  return next;
}

export interface BlockFillPreview {
  table: VolumeTable;
  changed: number;
  errors: VolumeIssue[];
}

const rawTextOf = (c: VolumeCell | undefined): string =>
  c ? (typeof c.raw === "string" ? c.raw : typeof c.value === "number" ? String(c.value) : typeof c.value === "string" ? c.value : "") : "";

/**
 * Isi ke bawah/kanan untuk SELURUH rentang: baris/kolom pertama rentang menjadi
 * sumber, sisanya diisi relatif seperti tarik-isi (rumus menggeser rujukan).
 */
export function previewFillRange(t: VolumeTable, s: GridSelection, columnIds: readonly string[], dir: "down" | "right"): BlockFillPreview {
  const size = selectionSize(s);
  const slots = formulaColumnOrder(t);
  let next: VolumeTable = { ...t, rows: t.rows.map((r) => ({ ...r, cells: { ...r.cells } })) };
  const errors: VolumeIssue[] = [];
  let changed = 0;
  if ((dir === "down" && size.rows < 2) || (dir === "right" && size.cols < 2))
    return { table: t, changed: 0, errors: [issue(VOLUME_ISSUE_CODES.CELL, "error", dir === "down" ? "pilih lebih dari satu baris (atau isi dari baris di atas)" : "pilih lebih dari satu kolom (atau isi dari kolom kiri)")] };
  const ids = columnIds.slice(s.c1, s.c2 + 1);
  const fillOne = (r: number, targetColId: string, sourceText: string, dCol: number, dRow: number) => {
    const targetCol = columnById(t, targetColId);
    if (!targetCol) return;
    if (!dCol && !dRow) return;
    const text = fillValue(sourceText, dCol, dRow);
    const base: VolumeCell = { ...(next.rows[r].cells[targetColId] ?? {}), raw: text };
    const ev = evaluateTableCell(base, targetCol, tableFormulaContext(next, r));
    if (ev.status === "error") errors.push(issue(VOLUME_ISSUE_CODES.CELL, "error", `${targetCol.name} baris ${r + 1}: ${ev.msg ?? "nilai tidak sah"}`));
    next.rows[r] = { ...next.rows[r], cells: { ...next.rows[r].cells, [targetColId]: ev } };
    changed++;
  };
  if (dir === "down") {
    // Tiap kolom: baris teratas rentang menjadi sumber untuk baris di bawahnya.
    for (const colId of ids) {
      const sourceText = rawTextOf(t.rows[s.r1]?.cells[colId]);
      if (!sourceText) continue;
      for (let r = s.r1 + 1; r <= s.r2; r++) fillOne(r, colId, sourceText, 0, r - s.r1);
    }
  } else {
    // Tiap baris: kolom terkiri rentang menjadi sumber untuk kolom di kanannya.
    for (let r = s.r1; r <= s.r2; r++) {
      const sourceText = rawTextOf(t.rows[r]?.cells[ids[0]]);
      if (!sourceText) continue;
      for (let ci = 1; ci < ids.length; ci++) fillOne(r, ids[ci], sourceText, slots.indexOf(ids[ci]) - slots.indexOf(ids[0]), 0);
    }
  }
  return { table: next, changed, errors };
}

