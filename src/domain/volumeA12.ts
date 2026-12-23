// A12 (P12) — jembatan integrasi volume untuk `compute`.
//
// Evaluator tabel murni untuk worksheet, RAB, dan laporan. Tidak impor store.
import type { Project, VolRow, VolumeCell, VolumeColumn, VolumeTable, WorkItem } from "./types";
import { activeVolumeTable, sheetViews, tableOutputColumn, VOLUME_ISSUE_CODES, type VolumeIssue } from "./volumeP1";
import { evaluateFormulaSet, evaluateTableCell, type FormulaContext, type FormulaSetEntry } from "./volumeP3";
import { createRefResolver } from "./volumeP4";
import { volRowCheck } from "./volume";

function columnLetter(i: number): string {
  let s = "";
  let n = i + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Alamat A1 dari indeks kolom 0-based dan baris 1-based (sama dengan volumeP2.cellAddress). */
export function cellAddressA12(colIndex: number, rowNumber: number): string {
  return `${columnLetter(colIndex)}${Math.max(1, Math.floor(rowNumber))}`;
}

export function formulaColumnOrder(t: VolumeTable): (string | null)[] {
  if (!t.formulaColumnOrder) return t.columns.map((col) => col.id);
  const ids = new Set(t.columns.map((col) => col.id));
  const slots = t.formulaColumnOrder.map((id) => id !== null && ids.delete(id) ? id : null);
  return [...slots, ...ids];
}

/**
 * Sidik masukan SEMANTIK tabel: semua yang dibaca evaluator/audit (identitas
 * tabel, seluruh medan kolom termasuk paramId/nama alias/tipe/satuan/presisi/
 * pilihan/referensi, susunan alamat rumus, isi baris, dan kolom keluaran).
 *
 * Dipakai penulis state untuk memutuskan apakah cache sel perlu disegarkan:
 * perubahan parameter pada kolom (tanpa satu baris pun diedit) mengubah arti
 * rumus, jadi tidak boleh dianggap "baris tidak berubah". Hanya tata letak
 * murni (lebar/sembunyi) yang dikecualikan, karena tidak memengaruhi hasil.
 */
export function tableSemanticKey(t: VolumeTable): string {
  const columns = t.columns
    .map((col) => {
      const { width: _w, hidden: _h, ...semantic } = col;
      void _w;
      void _h;
      return semantic;
    })
    // Urutan array kolom hanya tata letak: alamat logis mengikuti
    // formulaColumnOrder. Urutkan agar geser kolom tidak memicu evaluasi ulang.
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify([t.id, t.schema ?? null, columns, formulaColumnOrder(t), t.rows, t.outputColumnId ?? null]);
}

/**
 * Huruf kolom A1 yang slotnya kosong karena kolomnya dihapus permanen.
 * Dipakai evaluator agar rujukan ke alamat itu menjadi galat eksplisit,
 * bukan "sel kosong" yang samar.
 */
export function deletedFormulaColumns(t: VolumeTable): Set<string> {
  const out = new Set<string>();
  formulaColumnOrder(t).forEach((id, ci) => {
    if (id === null) out.add(columnLetter(ci));
  });
  return out;
}

const paramKey = (name: string): string => name.trim().replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");

/** Tipe kolom yang nilainya dihitung mesin rumus (sama dengan daftar evaluator tabel). */
const isCalculatedColumn = (col: VolumeColumn): boolean => ["formula", "number", "percent", "unit"].includes(col.type);

/**
 * Kolom dalam urutan ALAMAT logis (bukan urutan tampilan). Dipakai saat
 * membangun parameter/alias agar nama kolom ganda selalu diselesaikan ke
 * kolom yang sama, berapa pun urutan tampilannya.
 *
 * `order` boleh diberikan pemanggil yang sudah menghitung `formulaColumnOrder`
 * agar pemetaan tidak dibangun ulang per baris.
 */
function logicalColumns(t: VolumeTable, order: (string | null)[] = formulaColumnOrder(t)): VolumeColumn[] {
  const byId = new Map(t.columns.map((c) => [c.id, c]));
  const out: VolumeColumn[] = [];
  for (const id of order) {
    const c = id ? byId.get(id) : undefined;
    if (c) out.push(c);
  }
  return out;
}

/**
 * Tabel tidak pernah diubah di tempat di repo ini (semua edit menghasilkan
 * objek tabel/baris baru), jadi tata letak dan hasil evaluasi boleh di-memo
 * per identitas tabel. Penjaga `rows`/`columns` membuat memo gugur bila
 * struktur diganti; asumsi ini sama dengan memo `compute` di domain compute.
 */
interface TableLayout {
  rows: VolumeTable["rows"];
  columns: VolumeTable["columns"];
  logical: VolumeColumn[];
  keys: Map<string, string>;
}
const layoutCache = new WeakMap<VolumeTable, TableLayout>();

/** Bagian konteks rumus yang hanya bergantung pada isi tabel, bukan baris fokus. */
function tableLayout(t: VolumeTable): TableLayout {
  const hit = layoutCache.get(t);
  if (hit && hit.rows === t.rows && hit.columns === t.columns) return hit;
  const order = formulaColumnOrder(t);
  const logical = logicalColumns(t, order);
  const keys = new Map(logical.map((col) => [col.id, paramKey(col.name)]));
  const layout: TableLayout = { rows: t.rows, columns: t.columns, logical, keys };
  layoutCache.set(t, layout);
  return layout;
}

interface EvaluatedCellIndex {
  rows: VolumeTable["rows"];
  columns: VolumeTable["columns"];
  cells: Map<string, number | string>;
}
const evaluatedCellCache = new WeakMap<VolumeTable, EvaluatedCellIndex>();

/**
 * Peta sel A1 dari hasil evaluasi tabel yang SAMA dengan `evaluateTableA12`
 * (bukan cache tersimpan). Dipakai konteks P9 agar rumus yang bergantung pada
 * sel rumus lain tidak membaca nilai lama. Sel ber-galat tidak diberi nilai
 * palsu: rujukan langsungnya tetap galat ("kosong"), bukan angka cache.
 */
function evaluatedCellMap(t: VolumeTable): Map<string, number | string> {
  const hit = evaluatedCellCache.get(t);
  if (hit && hit.rows === t.rows && hit.columns === t.columns) return hit.cells;
  const ev = evaluateTableA12(t);
  const slots = new Map(formulaColumnOrder(t).map((id, ci) => [id, ci]));
  const cells = new Map<string, number | string>();
  ev.rows.forEach((row, ri) => {
    for (const [colId, cell] of Object.entries(row.cells)) {
      const ci = slots.get(colId);
      if (ci === undefined) continue;
      const address = `${columnLetter(ci)}${ri + 1}`;
      if (typeof cell.value === "number" && Number.isFinite(cell.value)) cells.set(address, cell.value);
      else if (typeof cell.value === "string") cells.set(address, cell.value);
    }
  });
  evaluatedCellCache.set(t, { rows: t.rows, columns: t.columns, cells });
  return cells;
}

/**
 * Konteks rumus satu baris worksheet (cermin `volumeP2.tableFormulaContext`):
 * sel A1 seluruh baris dari hasil evaluasi tabel + parameter bernama kolom baris ini.
 *
 * Sejak Q10 konteks ini memakai hasil evaluator yang sama dengan tabel utama
 * (bukan cache sel), jadi P9, editor dan tabel tidak lagi punya dua arti rumus.
 * Nol eksplisit tetap parameter 0; sel yang kosong/tidak sah tidak pernah menjadi 0.
 */
export function tableFormulaContextA12(t: VolumeTable, rowIndex: number): FormulaContext {
  const { logical, keys } = tableLayout(t);
  const ev = evaluateTableA12(t);
  const evRow = ev.rows[rowIndex];
  const params: Record<string, number> = {};
  const row = t.rows[rowIndex];
  if (row) {
    for (const col of logical) {
      const cell = row.cells[col.id];
      if (!cell) continue;
      const evCell = evRow?.cells[col.id];
      const n = evCell && typeof evCell.value === "number" && Number.isFinite(evCell.value) ? evCell.value : undefined;
      const k = keys.get(col.id);
      if (n !== undefined) {
        if (k) params[k] = n;
        params[col.id] = n;
      } else if (isCalculatedColumn(col) && typeof cell.raw === "string" && cell.raw.trim()) {
        // Hadir tetapi tidak menghasilkan angka: daftarkan NaN agar galatnya
        // berbeda dari nama parameter yang memang tidak dikenal (kosong/tidak sah).
        if (k) params[k] = Number.NaN;
        params[col.id] = Number.NaN;
      }
    }
  }
  return { cells: evaluatedCellMap(t), params, deletedColumns: deletedFormulaColumns(t), decimalComma: true };
}

// ---------- keadaan dimensi: kosong ≠ nol eksplisit ≠ tidak sah ----------

export type DimensionState = "ok" | "zero" | "empty" | "invalid";

export interface DimensionReading {
  state: DimensionState;
  value?: number;
  msg?: string;
}

/**
 * Baca satu sel masukan sebagai dimensi/nilai:
 * - "empty"  : sel tidak ada atau tanpa raw/nilai — BUKAN nol;
 * - "zero"   : nol eksplisit (0 yang diketik/dipilih) — sah;
 * - "ok"     : angka berhingga bukan nol;
 * - "invalid": hadir tetapi bukan angka (teks, null, non-hingga) atau negatif
 *              saat `negativeInvalid` (kolom dimensi).
 */
export function dimensionReading(cell: VolumeCell | undefined, opts?: { negativeInvalid?: boolean }): DimensionReading {
  if (!cell) return { state: "empty" };
  const raw = typeof cell.raw === "string" ? cell.raw.trim() : "";
  const hasValue = cell.value !== undefined && cell.value !== null;
  if (!raw && !hasValue) return { state: "empty" };
  if (typeof cell.value === "number" && Number.isFinite(cell.value)) {
    if (cell.value < 0 && opts?.negativeInvalid) return { state: "invalid", msg: `negatif (${cell.value})` };
    return { state: cell.value === 0 ? "zero" : "ok", value: cell.value };
  }
  if (raw) return { state: "invalid", msg: `"${raw}" bukan angka` };
  return { state: "invalid", msg: `nilai ${String(cell.value)}` };
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** ID kolom yang disebut rumus: ID kolom, nama parameter, nama kolom, atau alamat A1 baris ini. */
function referencedColumnIds(raw: string, t: VolumeTable, rowIndex: number): Set<string> {
  const out = new Set<string>();
  // Teks berkutip bukan rujukan; jangan jadikan nama kolom di dalamnya sebagai dimensi wajib.
  const text = raw.replace(/'(?:[^']|'')*'/g, " ");
  const slots = new Map(formulaColumnOrder(t).map((id, ci) => [id, ci]));
  for (const col of t.columns) {
    const names = new Set<string>([col.id, paramKey(col.name), col.name.trim()]);
    const ci = slots.get(col.id);
    if (ci !== undefined) names.add(`${columnLetter(ci)}${rowIndex + 1}`);
    for (const name of names) {
      if (!name) continue;
      const re = new RegExp(`(?<![A-Za-z0-9_])${escapeRegExp(name)}(?![A-Za-z0-9_])`, "i");
      if (re.test(text)) {
        out.add(col.id);
        break;
      }
    }
  }
  return out;
}

/**
 * Masalah dimensi untuk sel rumus yang GAGAL: bedakan dimensi wajib kosong
 * (bukan 0), nilai tidak sah, dan nol eksplisit (tidak pernah dilaporkan).
 * Hanya kolom masukan numerik yang dirujuk rumus; kolom turunan dilewati agar
 * akar masalah tidak dilaporkan ganda.
 */
function dimensionIssuesForRow(t: VolumeTable, row: VolumeTable["rows"][number], cells: Record<string, VolumeCell>, rowIndex: number): { columnId: string; issue: VolumeIssue }[] {
  const out: { columnId: string; issue: VolumeIssue }[] = [];
  const byId = new Map(t.columns.map((c) => [c.id, c]));
  for (const fcol of t.columns) {
    const fcell = cells[fcol.id];
    if (!fcell || fcell.status !== "error") continue;
    const raw = row.cells[fcol.id]?.raw;
    if (typeof raw !== "string" || !raw.trim()) continue;
    for (const refId of referencedColumnIds(raw, t, rowIndex)) {
      if (refId === fcol.id) continue;
      const target = byId.get(refId);
      // Hanya kolom masukan numerik: kolom rumus/ referensi/ BIM punya akar masalah sendiri.
      if (!target || (target.type !== "number" && target.type !== "percent" && target.type !== "unit")) continue;
      const reading = dimensionReading(cells[target.id], { negativeInvalid: target.role === "dimension" });
      if (reading.state !== "empty" && reading.state !== "invalid") continue;
      const label = target.role === "dimension" ? "dimensi wajib" : "nilai wajib";
      const msg =
        reading.state === "empty"
          ? `${target.name}: ${label} kosong (kosong ≠ 0) — isi angka atau tulis 0 eksplisit`
          : `${target.name}: ${label} tidak sah (${reading.msg ?? "bukan angka"})`;
      out.push({ columnId: fcol.id, issue: { code: VOLUME_ISSUE_CODES.CELL, sev: "error", msg, rowId: row.id } });
    }
  }
  return out;
}

/**
 * Sel berisi bila ada ekspresi/nilai NYATA. Placeholder kosong tidak dihitung:
 * `raw: ""` (atau spasi) dan `value: null` bukan isi, sedangkan nol eksplisit
 * (`raw: "0"`/`value: 0`) tetap isi.
 */
const cellHasContent = (c: VolumeCell | undefined): boolean => {
  if (!c) return false;
  if (typeof c.raw === "string" && c.raw.trim() !== "") return true;
  if (typeof c.value === "number") return true;
  if (typeof c.value === "string" && c.value.trim() !== "") return true;
  return (c.refIds?.length ?? 0) > 0;
};

/**
 * Klasifikasi isi baris selaras P9 (`rowContentKind` di volumeP9):
 * - `berisi`: ada sel masukan non-formula berisi — termasuk rumus pada kolom
 *   masukan non-formula (tetap masukan nyata), teks nyata, atau rujukan;
 * - `templat`: hanya sel rumus yang berisi, tanpa masukan nyata.
 * Sel rumus saja tidak membuat baris menjadi baris nyata; templat baru
 * diabaikan di keluaran bila rumusnya terbukti sah (probe di
 * `evaluateTableA12`), bukan semua baris berumus.
 */
function rowContentKindA12(row: VolumeTable["rows"][number], columns: readonly VolumeColumn[]): { berisi: boolean; templat: boolean } {
  const byId = new Map(columns.map((c) => [c.id, c]));
  let hasFormula = false;
  let hasNonFormulaInput = false;
  for (const [columnId, cell] of Object.entries(row.cells ?? {})) {
    if (!cellHasContent(cell)) continue;
    const col = byId.get(columnId);
    const startsFormula = typeof cell.raw === "string" && cell.raw.trim().startsWith("=");
    if (startsFormula || col?.type === "formula") hasFormula = true;
    if (!col) {
      if (!startsFormula) hasNonFormulaInput = true;
    } else if (col.type !== "formula") {
      hasNonFormulaInput = true;
    }
  }
  return { berisi: hasNonFormulaInput, templat: hasFormula && !hasNonFormulaInput };
}

export interface EvaluatedTableA12 {
  rows: { rowId: string; cells: Record<string, VolumeCell>; issues: VolumeIssue[] }[];
  /**
   * `rows` = baris yang dihitung ke keluaran (baris berisi atau templat
   * berumus cacat), `filled` = baris yang keluarannya angka, `complete` =
   * tidak ada baris terhitung yang keluarannya hilang sehingga total tidak
   * pernah merupakan jumlah sebagian. Baris templat berumus sah yang hanya
   * menunggu masukan tidak dihitung.
   */
  output: { columnId?: string; name?: string; value: number; filled: number; rows: number; complete: boolean };
  issues: VolumeIssue[];
}

const evalCache = new WeakMap<VolumeTable, { rows: VolumeTable["rows"]; columns: VolumeTable["columns"]; result: EvaluatedTableA12 }>();

/**
 * Evaluasi seluruh sel tabel memakai mesin A3 (cermin `volumeP2.evaluateTable`).
 * Resolusi dependensi mengikuti alamat logis, bukan urutan tampilan.
 * Nilai cache tersimpan tidak ditimpa.
 *
 * Hasil di-memo per identitas tabel (lihat catatan `layoutCache`): layar, RAB
 * dan dokumen mengevaluasi tabel yang sama berulang kali tanpa perubahan isi.
 */
export function evaluateTableA12(t: VolumeTable): EvaluatedTableA12 {
  const cached = evalCache.get(t);
  if (cached && cached.rows === t.rows && cached.columns === t.columns) return cached.result;
  const rows: EvaluatedTableA12["rows"] = [];
  const issues: VolumeIssue[] = [];
  const outCol = tableOutputColumn(t);
  const order = formulaColumnOrder(t);
  const slots = new Map(order.map((id, ci) => [id, ci]));
  // Huruf alamat logis per kolom dihitung sekali; sebelumnya setiap sel
  // membangun ulang daftar kolom dan alamatnya (O(baris × kolom) Map per tabel).
  const letterOf = new Map(t.columns.map((col) => [col.id, columnLetter(slots.get(col.id)!)]));
  const address = (col: VolumeColumn, ri: number) => `${letterOf.get(col.id) ?? ""}${ri + 1}`;
  const columns = logicalColumns(t, order);
  const deletedColumns = deletedFormulaColumns(t);
  const entries: FormulaSetEntry[] = [];
  const probeEntries: FormulaSetEntry[] = [];
  const formulaKeysByRow: { key: string; columnId: string }[][] = t.rows.map(() => []);
  const baseCells = new Map<string, number | string>();
  t.rows.forEach((row, ri) => {
    const aliases = new Map<string, string>();
    // Alias probe: semua kolom yang ada (bukan hanya sel berisi) agar rumus
    // templat dapat dinilai sah/tidaknya tanpa masukan. Nilai probe hanya
    // untuk vonis sah, tidak pernah diterbitkan (lihat templateProbeForRow).
    const probeAliases = new Map<string, string>();
    for (const col of columns) {
      const probeKey = address(col, ri);
      const label = paramKey(col.name);
      if (label) probeAliases.set(label.toUpperCase(), probeKey);
      probeAliases.set(col.id.toUpperCase(), probeKey);
    }
    for (const col of columns) {
      const cell = row.cells[col.id];
      if (!cell) continue;
      const key = address(col, ri);
      if (isCalculatedColumn(col) && cell.raw?.trim()) {
        entries.push({ key, expr: cell.raw, aliases });
        probeEntries.push({ key, expr: cell.raw, aliases: probeAliases });
        formulaKeysByRow[ri]!.push({ key, columnId: col.id });
      } else {
        const value = evaluateTableCell(cell, col).value;
        if (typeof value === "number" || typeof value === "string") baseCells.set(key, value);
      }
      if ((isCalculatedColumn(col) && cell.raw?.trim()) || typeof cell.value === "number") {
        const label = paramKey(col.name);
        if (label) aliases.set(label.toUpperCase(), key);
        aliases.set(col.id.toUpperCase(), key);
      }
    }
  });
  const evaluated = evaluateFormulaSet(entries, { cells: baseCells, deletedColumns, decimalComma: true });
  // Validasi rumus templat tanpa menerbitkan nilai fallback: sel yang benar-
  // benar kosong diisi angka probe positif berbeda per kolom (dua putaran
  // berlawanan agar galat akibat pilihan probe, mis. penyebut nol karena
  // probe, tidak salah vonis), lalu rumus baris dinilai ulang dari raw yang
  // sama. Rumus sah hanya menunggu masukan bila semua rumusnya berhasil
  // pada salah satu putaran; cacat/titik desimal, nama salah, siklus, dan
  // bagi nol literal gagal di kedua putaran. Nilai probe tidak pernah
  // masuk sel atau total — hanya vonis sah/tidaknya yang dipakai.
  const formulaKeySet = new Set(probeEntries.map((e) => e.key));
  const probeBaseCells = (round: 1 | 2): Map<string, number | string> => {
    const cells = new Map(baseCells);
    t.rows.forEach((row, ri) => {
      for (const col of columns) {
        const key = address(col, ri);
        if (formulaKeySet.has(key)) continue;
        if (cellHasContent(row.cells[col.id])) continue;
        const base = cells.get(key);
        if (typeof base === "number" || (typeof base === "string" && base.trim() !== "")) continue;
        const ci = slots.get(col.id) ?? 0;
        cells.set(key, round === 1 ? 2 + ci : 102 + Math.max(0, order.length - 1 - ci));
      }
    });
    return cells;
  };
  let probeRound1: ReturnType<typeof evaluateFormulaSet> | undefined;
  let probeRound2: ReturnType<typeof evaluateFormulaSet> | undefined;
  const templateProbeForRow = (ri: number): { valid: boolean; firstErrors: Map<string, string> } => {
    const keys = formulaKeysByRow[ri] ?? [];
    if (!keys.length) return { valid: false, firstErrors: new Map() };
    probeRound1 ??= evaluateFormulaSet(probeEntries, { cells: probeBaseCells(1), deletedColumns, decimalComma: true });
    const round1 = probeRound1;
    if (keys.every(({ key }) => round1.results.get(key)?.ok)) return { valid: true, firstErrors: new Map() };
    probeRound2 ??= evaluateFormulaSet(probeEntries, { cells: probeBaseCells(2), deletedColumns, decimalComma: true });
    const round2 = probeRound2;
    const valid = keys.every(({ key }) => round2.results.get(key)?.ok);
    const firstErrors = new Map<string, string>();
    if (!valid) {
      for (const { key } of keys) {
        const r1 = round1.results.get(key);
        const r2 = round2.results.get(key);
        if (!r1 || r1.ok || !r2 || r2.ok) continue;
        firstErrors.set(key, r1.error);
      }
    }
    return { valid, firstErrors };
  };
  let total = 0;
  let filled = 0;
  let outputRows = 0;
  let complete = true;
  t.rows.forEach((row, ri) => {
    const cells: Record<string, VolumeCell> = {};
    const cellIssueRecords: { columnId: string; issue: VolumeIssue }[] = [];
    t.columns.forEach((col) => {
      const cell = row.cells[col.id];
      if (!cell) return;
      const ev = evaluateTableCell(cell, col, {}, evaluated.results.get(address(col, ri)));
      cells[col.id] = ev;
      if (ev.status === "error") cellIssueRecords.push({ columnId: col.id, issue: { code: VOLUME_ISSUE_CODES.CELL, sev: "error", msg: `${col.name}: ${ev.msg ?? "nilai tidak sah"}`, rowId: row.id } });
      else if (ev.status === "warn") cellIssueRecords.push({ columnId: col.id, issue: { code: VOLUME_ISSUE_CODES.CELL, sev: "warn", msg: `${col.name}: ${ev.msg ?? "periksa nilai"}`, rowId: row.id } });
    });
    // Hitung hanya masukan nyata dan hasil sah. Baris templat (hanya rumus,
    // tanpa masukan non-formula) diabaikan hanya bila probe membuktikan
    // rumusnya sah dan gagal semata karena masukan masih kosong; rumus
    // mandiri yang menghasilkan angka tetap dihitung di bawah. Templat
    // berumus cacat tetap memblokir dan pesannya tidak ditutupi dimensi
    // wajib, agar galat manualnya terlihat apa adanya.
    const kind = rowContentKindA12(row, t.columns);
    const outValue = outCol ? cells[outCol.id]?.value : undefined;
    const outFinite = typeof outValue === "number" && Number.isFinite(outValue);
    let ignorableTemplate = false;
    let defectiveTemplateErrors: Map<string, string> | undefined;
    if (outCol && kind.templat && !outFinite) {
      const probe = templateProbeForRow(ri);
      if (probe.valid) ignorableTemplate = true;
      else defectiveTemplateErrors = probe.firstErrors;
    }
    const entryColumnIds = new Set((formulaKeysByRow[ri] ?? []).map(({ columnId }) => columnId));
    // Dimensi wajib kosong/tidak sah dibedakan dari nol eksplisit SEBELUM total
    // dihitung, agar sel bermasalah tidak ikut menyumbang nominal. Untuk
    // templat sah pesan dimensi wajib tetap ditempelkan ke sel (penanda
    // yang dibaca P9 untuk tidak menuduh baris menunggu masukan), tetapi
    // tidak diterbitkan sebagai masalah; untuk templat cacat pesan galat
    // probe yang intrinsik menggantikan pesan tanpa-masukan yang samar.
    const dimIssues = defectiveTemplateErrors ? [] : dimensionIssuesForRow(t, row, cells, ri);
    if (defectiveTemplateErrors) {
      for (const { key, columnId } of formulaKeysByRow[ri] ?? []) {
        const err = defectiveTemplateErrors.get(key);
        if (!err) continue;
        const cur = cells[columnId];
        if (!cur || cur.status !== "error") continue;
        cells[columnId] = { ...cur, value: null, status: "error", msg: err };
        const rec = cellIssueRecords.find((r) => r.columnId === columnId && r.issue.sev === "error");
        if (rec) rec.issue = { ...rec.issue, msg: `${t.columns.find((c) => c.id === columnId)?.name ?? columnId}: ${err}` };
      }
    } else {
      for (const { columnId, issue } of dimIssues) {
        const cur = cells[columnId];
        if (cur) cells[columnId] = { ...cur, value: null, status: "error", msg: cur.msg ? `${issue.msg}; ${cur.msg}` : issue.msg };
      }
      if (ignorableTemplate) {
        // Sel dependen dalam rantai rumus templat (mis. VOL =ISI) mewarisi
        // galat parameter sel akar tanpa penanda dimensi; tempelkan pesan
        // akar yang sama agar P9 tidak menuduhnya galat terpisah.
        const rootMsg = dimIssues.length ? [...new Set(dimIssues.map(({ issue }) => issue.msg))].join("; ") : "nilai wajib: masukan rumus belum diisi (kosong ≠ 0)";
        for (const columnId of entryColumnIds) {
          const cur = cells[columnId];
          if (!cur || cur.status !== "error") continue;
          if (cur.msg && /dimensi wajib|nilai wajib/.test(cur.msg)) continue;
          cells[columnId] = { ...cur, msg: cur.msg ? `${rootMsg}; ${cur.msg}` : rootMsg };
        }
      }
    }
    const rowIssues: VolumeIssue[] = [];
    for (const rec of cellIssueRecords) {
      if (ignorableTemplate && rec.issue.sev === "error" && entryColumnIds.has(rec.columnId)) continue;
      rowIssues.push(rec.issue);
    }
    if (!ignorableTemplate && !defectiveTemplateErrors) {
      for (const { issue } of dimIssues) rowIssues.push(issue);
    }
    if (outCol) {
      if (outFinite) {
        // Hasil sah selalu dihitung (termasuk rumus angka mandiri, nol
        // eksplisit, dan negatif); tidak pernah memakai nilai probe.
        total += outValue as number;
        filled++;
        outputRows++;
      } else if (!ignorableTemplate && (kind.berisi || kind.templat)) {
        // Baris berisi nyata tanpa angka keluaran, atau templat berumus
        // cacat, membuat total tidak lengkap — bukan 0 dan bukan
        // abaikan diam-diam.
        outputRows++;
        complete = false;
      }
      // Baris templat sah dan baris placeholder kosong tidak dihitung.
    }
    issues.push(...rowIssues);
    rows.push({ rowId: row.id, cells, issues: rowIssues });
  });
  const result: EvaluatedTableA12 = { rows, output: { columnId: outCol?.id, name: outCol?.name, value: total, filled, rows: outputRows, complete }, issues };
  evalCache.set(t, { rows: t.rows, columns: t.columns, result });
  return result;
}

// ---------- satu revisi perhitungan (dokumen = RAB = layar) ----------

/**
 * Revisi perhitungan yang konsisten untuk seluruh permukaan (worksheet, RAB,
 * cadangan volume, dokumen 08/09, rekap, PDF, XLSX, pratinjau cetak).
 *
 * Salinan proyek diturunkan ulang dari `raw` di semua tabel semua sheet:
 * kolom referensi dibaca lewat graf P4 (bukan cache), lalu seluruh sel rumus
 * dinilai mesin A3. Proses diulang sampai nilai tidak berubah, sehingga
 * dependensi antar tabel ikut segar tanpa urutan tabel yang diasumsikan.
 *
 * Cache tersimpan TIDAK diubah (masukan murni); hanya salinan revisi yang
 * dipakai pembaca dokumen. Cache basi tetap dilaporkan audit P9 dan menahan
 * final (draf tetap boleh disimpan). Siklus referensi ditangani P4/P9, bukan
 * di sini; batas putaran mencegah pengulangan tanpa akhir.
 */
export function calculationRevision(p: Project): Project {
  const hit = revisionCache.get(p);
  if (hit) return hit;
  // Tanpa satu pun referensi eksplisit, evaluator tabel A3 sudah segar saat dibaca;
  // revisi tidak perlu menyalin apa pun.
  if (!hasAnyRefs(p)) {
    revisionCache.set(p, p);
    return p;
  }
  let cur = p;
  const maxPasses = Math.min(tableCount(p) + 2, 64);
  for (let pass = 0; pass < maxPasses; pass++) {
    const r = refreshVolumePass(cur);
    cur = r.next;
    if (!r.changed) break;
  }
  revisionCache.set(p, cur);
  // Revisi dari revisi = dirinya sendiri: pembaca berantai tidak menghitung ulang.
  revisionCache.set(cur, cur);
  return cur;
}

const revisionCache = new WeakMap<Project, Project>();

function tableCount(p: Project): number {
  let n = 0;
  for (const view of sheetViews(p)) for (const it of view.project.items) n += it.volTables?.length ?? 0;
  return n;
}

function hasAnyRefs(p: Project): boolean {
  for (const view of sheetViews(p)) for (const it of view.project.items) if (hasItemRefs(it)) return true;
  return false;
}

/** Rumus yang hanya memakai konteks tabel lokal (tanpa rujukan sheet/tabel terstruktur). */
const locallyVerifiable = (raw: string): boolean => !raw.includes("!") && !raw.includes("[");

/** Sel sama bila nilai (termasuk NaN), status, pesan dan satuan sama. */
function sameCell(a: VolumeCell | undefined, b: VolumeCell): boolean {
  return (
    !!a &&
    Object.is(a.value, b.value) &&
    a.status === b.status &&
    a.msg === b.msg &&
    a.unit === b.unit
  );
}

/**
 * Sel dengan literal bertitik dapat berarti berbeda dalam mode koma (ribuan)
 * dan titik (desimal) — mis. "0.123" = 123 atau 0,123. Sel seperti itu tidak
 * disahkan otomatis; audit P9 tetap menampilkannya.
 */
function decimalModeAmbiguous(t: VolumeTable, rowIndex: number, col: VolumeColumn, cell: VolumeCell): boolean {
  if (!(cell.raw ?? "").includes(".")) return false;
  const commaCtx = tableFormulaContextA12(t, rowIndex);
  const comma = evaluateTableCell(cell, col, commaCtx);
  const dot = evaluateTableCell(cell, col, { ...commaCtx, decimalComma: false });
  const commaOk = typeof comma.value === "number" && Number.isFinite(comma.value);
  const dotOk = typeof dot.value === "number" && Number.isFinite(dot.value);
  // Salah satu mode sah dan artinya berbeda (termasuk satu galat) = arti bergantung mode.
  if (!commaOk && !dotOk) return false;
  return !commaOk || !dotOk || comma.value !== dot.value;
}

/**
 * Sinkronkan nilai dan status cache sel SATU tabel dengan masukan terbaru.
 *
 * Dipanggil penulis state volume di dalam transaksi yang sama dengan perubahan
 * parameternya: mengubah PJG/LBR harus langsung memperbarui sel rumus turunan,
 * bukan meninggalkan cache lama yang kemudian dilaporkan audit sebagai
 * "Nilai kedaluwarsa" dan menahan ekspor sampai sel difokuskan ulang (F2+Enter).
 *
 * Hanya menilai ulang dari `raw` (mesin A3); nilai cache tidak pernah dianggap
 * benar dengan sendirinya. Galat yang tidak dapat dipastikan lokal (rujukan
 * lintas sheet/tabel terstruktur) dan sel dengan desimal ambigu tidak menimpa
 * cache; galat lokal yang pasti (dimensi kosong, bagi nol, siklus) menimpanya.
 * Rumus yang benar-benar invalid tetap dilaporkan audit sebagai galat.
 */
export function syncTableCache(t: VolumeTable): VolumeTable {
  const ev = evaluateTableA12(t);
  const colById = new Map(t.columns.map((c) => [c.id, c]));
  let changed = false;
  const rows = t.rows.map((row, ri) => {
    const evRow = ev.rows[ri];
    if (!evRow) return row;
    let rowChanged = false;
    const cells = { ...row.cells };
    for (const [colId, evCell] of Object.entries(evRow.cells)) {
      const cur = cells[colId];
      if (!cur) continue;
      const col = colById.get(colId);
      const ambiguous = col ? decimalModeAmbiguous(t, ri, col, cur) : false;
      // Cache angka hanya dipertahankan untuk galat yang memang tidak dapat
      // dipastikan lokal (rujukan lintas sheet/tabel terstruktur) atau sel dengan
      // desimal ambigu. Galat lokal yang pasti (dimensi kosong, bagi nol, siklus)
      // menimpa cache: nominal lama tidak boleh tetap tampak sah.
      if (evCell.status === "error" && typeof cur.value === "number" && Number.isFinite(cur.value)) {
        if (!locallyVerifiable(cur.raw ?? "") || ambiguous) continue;
      }
      // Anotasi sel (mis. "Estimasi" dari templat) dipertahankan bila status tetap sah;
      // sinkronisasi hanya memperbarui nilai/status, bukan menghapus catatan pengguna.
      const nextCell: VolumeCell = evCell.status === "ok" && cur.status === "ok" && cur.msg !== undefined ? { ...evCell, msg: cur.msg } : evCell;
      if (sameCell(cur, nextCell)) continue;
      if (ambiguous) continue;
      cells[colId] = nextCell;
      rowChanged = true;
    }
    if (!rowChanged) return row;
    changed = true;
    return { ...row, cells };
  });
  return changed ? { ...t, rows } : t;
}

/** Satu putaran: semua tabel disegarkan terhadap snapshot masukan yang sama. */
function refreshVolumePass(p: Project): { next: Project; changed: boolean } {
  // Satu resolver per snapshot konteks yang sah: seluruh tabel pada putaran
  // ini membaca graf/indeks yang sama, bukan resolver baru per tabel/baris.
  const resolver = revisionRefResolver(p);
  const sheets = new Map<string, Project>();
  let changed = false;
  for (const view of sheetViews(p)) {
    const sheet = view.project;
    let sheetChanged = false;
    const items = sheet.items.map((it) => {
      if (!it.volTables?.length) return it;
      let itemChanged = false;
      const tables = it.volTables.map((t) => {
        const r = refreshTable(p, view.sheetId, it.id, t, resolver);
        if (!r.changed) return t;
        itemChanged = true;
        return r.table;
      });
      if (!itemChanged) return it;
      sheetChanged = true;
      return { ...it, volTables: tables };
    });
    if (sheetChanged) {
      changed = true;
      sheets.set(view.sheetId, { ...sheet, items });
    }
  }
  return { next: changed ? rebuildWithSheets(p, sheets) : p, changed };
}

/** Ganti isi sheet yang disegarkan tanpa mengubah struktur/identitas Multi-RAB. */
function rebuildWithSheets(p: Project, sheets: Map<string, Project>): Project {
  const m = p.multiRab;
  if (!m) return sheets.get(p.id) ?? p;
  const active = sheets.get(m.activeId);
  const nextSheets = { ...m.sheets };
  for (const [id, s] of sheets) if (id !== m.activeId) nextSheets[id] = s;
  const plain = active ?? p;
  return {
    ...p,
    ...plain,
    id: p.id,
    info: { ...plain.info, name: p.info.name },
    multiRab: { ...m, sheets: nextSheets },
  };
}

/**
 * Masalah P4 yang membatalkan nilai referensi pada revisi (sama dengan
 * REF_BLOCKING di builder DTO): target hilang, ambigu, atau siklus.
 * REF_UNIT hanya peringatan satuan dan tidak memblokir angka yang sah.
 *
 * Predikat ini SENGAJA tidak membaca `VOLUME_ISSUE_CODES` saat evaluasi
 * top-level modul: siklus volumeP1 → compute → volumeA12 → volumeP1 berarti
 * badan volumeA12 dapat dievaluasi sebelum konstanta volumeP1 tersedia
 * (TDZ) bila volumeP1 adalah titik masuk. Kode dibaca hanya saat filter
 * issues dijalankan, lama setelah seluruh modul termuat.
 */
const isRefBlockingIssue = (issue: VolumeIssue): boolean =>
  issue.code === VOLUME_ISSUE_CODES.REF ||
  issue.code === VOLUME_ISSUE_CODES.REF_TARGET ||
  issue.code === VOLUME_ISSUE_CODES.REF_CYCLE;

/** Segarkan satu tabel: nilai kolom referensi dari graf, lalu semua sel rumus dari `raw`. */
function refreshTable(
  p: Project,
  sheetId: string,
  itemId: string,
  t: VolumeTable,
  resolver: ReturnType<typeof createRefResolver>,
): { table: VolumeTable; changed: boolean } {
  let changed = false;
  const rows = t.rows.map((row) => {
    let rowChanged = false;
    const cells = { ...row.cells };
    for (const col of t.columns) {
      const cell = cells[col.id];
      if (!cell) continue;
      const isRefUse = !!col.ref || (col.type === "reference" && (cell.refIds?.length ?? 0) > 0);
      if (!isRefUse) continue;
      const res = resolver.resolve({ sheetId, itemId, rowId: row.id, tableId: t.id, columnId: col.id });
      // Masalah pemblokir (target hilang/ambigu/siklus) membatalkan nilai
      // resolver — termasuk fallback manual P4 — untuk keperluan total:
      // sel tak valid tidak menyumbang angka cache lama ke rumus turunan,
      // dan pesannya tetap terlihat pada salinan revisi.
      const blockers = res.issues.filter(isRefBlockingIssue);
      if (Number.isFinite(res.value) && !blockers.length) {
        if (cell.value !== res.value || cell.status !== "ok" || cell.msg !== undefined) {
          const next = { ...cell, value: res.value, status: "ok" as const };
          delete next.msg;
          cells[col.id] = next;
          rowChanged = true;
        }
      } else {
        const msg = blockers.length ? blockers.map((i) => i.msg).join("; ") : "referensi tidak terselesaikan";
        if (cell.value !== null || cell.status !== "error" || cell.msg !== msg) {
          cells[col.id] = { ...cell, value: null, status: "error", msg };
          rowChanged = true;
        }
      }
    }
    return rowChanged ? { ...row, cells } : row;
  });
  if (rows.some((r, i) => r !== t.rows[i])) changed = true;
  const withRefs: VolumeTable = changed ? { ...t, rows } : t;
  const ev = evaluateTableA12(withRefs);
  const freshRows = withRefs.rows.map((row, i) => {
    const evRow = ev.rows[i];
    let rowChanged = false;
    const cells = { ...row.cells };
    for (const [colId, evCell] of Object.entries(evRow.cells)) {
      const cur = cells[colId];
      // Rumus lintas sheet/tabel terstruktur tidak dapat diverifikasi lokal;
      // jangan ganti cache yang ada dengan galat palsu.
      if (evCell.status === "error" && typeof cur?.value === "number" && Number.isFinite(cur.value) && !locallyVerifiable(cur.raw ?? "")) continue;
      if (sameCell(cur, evCell)) continue;
      cells[colId] = evCell;
      rowChanged = true;
    }
    return rowChanged ? { ...row, cells } : row;
  });
  if (freshRows.some((r, i) => r !== withRefs.rows[i])) changed = true;
  return { table: changed ? { ...withRefs, rows: freshRows } : t, changed };
}

/**
 * Tabel aktif dari revisi perhitungan TERKINI bila proyek tersedia.
 *
 * Pembacaan tabel aktif tidak boleh mendahului `calculationRevision`:
 * kolom referensi pada tabel asli bisa memuat cache lama (mis. parameter
 * sumber baru diubah tanpa sel turunan difokuskan/F2+Enter), sehingga
 * evaluator lokal akan menghitung rumus dari angka basi. Dengan proyek,
 * tabel dicari pada item yang sama di revisi (sheet diminta lebih dulu,
 * lalu pencarian cadangan lintas sheet); tanpa proyek, tabel asli dipakai
 * apa adanya (rumus lokal tetap dinilai ulang dari `raw`).
 */
export function revisedActiveTable(p: Project | undefined, it: WorkItem, sheetId?: string): VolumeTable | undefined {
  const original = activeVolumeTable(it);
  if (!original) return undefined;
  if (!p) return original;
  const rev = calculationRevision(p);
  const sid = sheetId ?? rev.multiRab?.activeId ?? rev.id;
  const views = sheetViews(rev);
  const inSheet = views.find((v) => v.sheetId === sid)?.project.items.find((x) => x.id === it.id);
  const rit = inSheet ?? views.flatMap((v) => v.project.items).find((x) => x.id === it.id) ?? rev.items.find((x) => x.id === it.id);
  return (rit ? activeVolumeTable(rit) : undefined) ?? original;
}

export interface ActiveTableEvaluationA12 {
  table: VolumeTable;
  outputColumn: VolumeColumn;
  ev: EvaluatedTableA12;
}

/**
 * Evaluasi tabel aktif pekerjaan pada revisi terkini (bila proyek tersedia)
 * — SATU objek tabel yang sama untuk keputusan kelengkapan dan nilai, agar
 * pembaca (RAB, builder DTO, dokumen) tidak mencampur tabel pra-revisi
 * dengan hasil revisi. Undefined bila tidak ada tabel aktif ber-keluaran.
 */
export function activeTableEvaluationA12(it: WorkItem, p?: Project, sheetId?: string): ActiveTableEvaluationA12 | undefined {
  const table = revisedActiveTable(p, it, sheetId);
  if (!table) return undefined;
  const outputColumn = tableOutputColumn(table);
  if (!outputColumn) return undefined;
  return { table, outputColumn, ev: evaluateTableA12(table) };
}

/**
 * Volume neto satu pekerjaan menurut aturan anti hitung ganda P1:
 * - tabel aktif + kolom keluaran → total keluaran tabel (A3) yang lengkap; rincian
 *   lama/qty hanyalah riwayat dan tidak pernah menahan atau menggantikan hasil tabel;
 * - tanpa keluaran tabel dan pekerjaan memakai referensi eksplisit (VolRow.ref /
 *   VolumeColumn.ref / VolumeCell.refIds) dengan proyek diketahui → resolver graf P4
 *   (rantai, faktor, tanda, siklus; nilai tak terselesaikan tidak pernah dianggap 0);
 * - tanpa keluaran tabel → rincian lama (`volSum`), lalu qty langsung (perilaku lama).
 *
 * Catatan: bila proyek tersedia, KEDUA jalur aktif (keluaran tabel dan
 * referensi) memakai `calculationRevision` (kolom referensi dari graf P4,
 * sel rumus dinilai ulang dari raw), sehingga tidak ada cache basi yang
 * terbaca sebagai hasil sekarang — perubahan parameter sumber langsung
 * terlihat tanpa F2+Enter pada sel turunan. Audit Volume (P9) tetap
 * memeriksa cache asli dan menahan final bila kedaluwarsa; draf tetap
 * dapat disimpan.
 */
export function itemVolumeA12(it: WorkItem, legacySum: (rows: VolRow[]) => number, p?: Project, sheetId?: string): number {
  const table = activeVolumeTable(it);
  const tableOutput = table ? tableOutputColumn(table) : undefined;
  // Dimensi wajib kosong/tidak sah = NaN (bukan 0) saat rincian lama menjadi
  // sumber aktif. Bila tabel aktif punya keluaran, rincian lama hanyalah riwayat:
  // masalahnya tidak boleh menahan hasil tabel; baris ber-referensi divalidasi P4.
  if (!(table && tableOutput) && (it.vol ?? []).some((r) => !r.ref && volRowCheck(r).value === null)) return Number.NaN;
  // Satu sumber aktif: keluaran tabel. Diperiksa SEBELUM jalur referensi: rincian
  // lama yang ber-ref (atau kolom ref pada tabel) tidak boleh membuat hasil tabel
  // yang lengkap dibatalkan oleh resolusi yang tidak terselesaikan. Total sebagian
  // (complete=false) TIDAK pernah diterbitkan, meski ada baris bernilai: pemanggil
  // lain selain builder DTO tidak boleh menerima nominal ambigu. Keluaran kosong
  // juga NaN, bukan 0 dan bukan qty manual: 0 hanya sah bila memang ada sel
  // keluaran bernilai 0 eksplisit.
  if (table && tableOutput) {
    // Tabel dari revisi terkini (bila proyek diketahui): referensi pada
    // tabel diselesaikan graf P4 lebih dulu, rumus dinilai dari hasil itu.
    // Membaca tabel asli di sini akan menerbitkan cache lama sebagai hasil
    // sekarang dan/atau mencampurnya dengan riwayat manual.
    const active = activeTableEvaluationA12(it, p, sheetId);
    if (!active) return Number.NaN;
    return active.ev.output.complete && active.ev.output.filled ? active.ev.output.value : Number.NaN;
  }
  if (p && hasItemRefs(it)) {
    // Revisi segar: resolver membaca kolom referensi dan sel rumus dari raw,
    // bukan cache tersimpan yang bisa kedaluwarsa.
    const rev = calculationRevision(p);
    const resolved = resolveVolumeNode(rev, sheetId ?? rev.multiRab?.activeId ?? rev.id, { itemId: it.id });
    // Siklus/nilai tak terselesaikan = NaN; RAB tidak boleh menerbitkan total palsu
    // dan tidak boleh menggantinya dengan 0 atau qty manual.
    return resolved;
  }
  if (it.vol && it.vol.length) return legacySum(it.vol);
  return it.qty ?? 0;
}

const refResolverCache = new WeakMap<Project, ReturnType<typeof createRefResolver>>();

/**
 * Satu resolver graf P4 per obyek proyek revisi (konteks yang sah): graf dan
 * indeks dibangun sekali untuk seluruh pembacaan pada revisi itu. Tiap
 * `resolve` tetap memakai memo/siklus sendiri (kontrak P4), jadi nilai antar
 * pembacaan tidak tercampur dan resolver tidak pernah membaca cache proyek
 * pra-revisi.
 */
export function revisionRefResolver(p: Project): ReturnType<typeof createRefResolver> {
  let r = refResolverCache.get(p);
  if (!r) {
    r = createRefResolver(p);
    refResolverCache.set(p, r);
  }
  return r;
}

/**
 * Nilai satu node referensi (item/baris/sel) pada sheet tertentu, diselesaikan
 * pada revisi perhitungan TERKINI — bukan graf/cache proyek asal. Revisi dari
 * revisi itu sendiri, jadi pemanggil yang sudah melewati `calculationRevision`
 * tidak menghitung ulang.
 * NaN = tidak terselesaikan (siklus/target hilang) — pemanggil wajib menanganinya
 * eksplisit, tidak boleh menganggapnya 0.
 */
export function resolveVolumeNode(p: Project, sheetId: string, from: { itemId: string; rowId?: string; tableId?: string; columnId?: string }): number {
  const rev = calculationRevision(p);
  return revisionRefResolver(rev).resolve({ sheetId, ...from }).value;
}

/**
 * Nilai satu baris rincian lama lewat graf P4 pada revisi perhitungan segar,
 * beserta masalah P4-nya. Dipakai pembangun DTO: baris ber-referensi divalidasi
 * P4 (bukan dimensi lokal yang memang kosong untuk baris itu), dan nilai yang
 * tidak terselesaikan tidak pernah dikirim sebagai 0.
 */
export function resolveRowVolumeA12(p: Project, sheetId: string, itemId: string, rowId: string): { value: number; issues: VolumeIssue[] } {
  const rev = calculationRevision(p);
  // Resolver yang sama untuk semua baris pada revisi ini (builder DTO
  // memanggil berulang per baris ber-referensi).
  const r = revisionRefResolver(rev).resolve({ sheetId, itemId, rowId });
  return { value: r.value, issues: r.issues };
}

/** Apakah pekerjaan memakai referensi eksplisit (sumber sisi graf P4)? */
export function hasItemRefs(it: WorkItem): boolean {
  if ((it.vol ?? []).some((r: VolRow) => r.ref)) return true;
  for (const t of it.volTables ?? []) {
    if (t.columns.some((c: VolumeColumn) => c.ref)) return true;
    // refIds hanya menjadi sisi graf pada kolom bertipe "reference" (P4 §2).
    if (!t.columns.some((c: VolumeColumn) => c.type === "reference")) continue;
    for (const row of t.rows) for (const cell of Object.values(row.cells) as VolumeCell[]) if (cell.refIds?.length) return true;
  }
  return false;
}
