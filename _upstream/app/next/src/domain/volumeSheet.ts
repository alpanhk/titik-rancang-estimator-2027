// Mesin Lembar Volume: alamat sel stabil + hitung ulang otomatis.
// Nomor baris dihitung dari struktur RAB PENUH (tidak terpengaruh lipatan/saringan). Saat baris disisipkan, dihapus,
// atau dipindah, alamat dalam rumus digeser mengikuti barisnya; yang terhapus menjadi #REF!. Rumus gagal tidak pernah
// mengubah volume menjadi 0: nilai sah terakhir dipertahankan dan pekerjaan ditandai galat (qtyError).
import { evaluateExcelFormula, FormulaAbort, indexToCol, colToIndex, type FormulaEvalOutcome } from "./excelFormulaEngine";
import { listSheets } from "./multiO";
import type { Project, VolRow, WorkItem } from "./types";
import { VOL_KINDS, volSum } from "./volume";
import { itemVolumeA12 } from "./volumeA12";

export const VOL_COL = { no: 0, name: 1, ket: 2, pjg: 3, lbr: 4, tinggi: 5, luas: 6, jml: 7, koef: 8, isi: 9, volume: 10, sat: 11 } as const;
export const BASE_COLS = 12;
export interface GridLine { key: string; item: WorkItem; vrow?: VolRow }
export type DimKey = "p" | "l" | "t" | "n" | "k";

const gridMemo = new WeakMap<WorkItem[], { lines: GridLine[]; index: Map<string, number> }>();
export function volumeGrid(p: Project) {
  const hit = gridMemo.get(p.items);
  if (hit) return hit;
  const lines: GridLine[] = [];
  for (const item of p.items) {
    lines.push({ key: item.id, item });
    for (const vrow of item.vol ?? []) lines.push({ key: `${item.id}/${vrow.id}`, item, vrow });
  }
  const out = { lines, index: new Map(lines.map((l, i) => [l.key, i])) };
  gridMemo.set(p.items, out);
  return out;
}

/** Hasil & luas/isi satu rincian; bentuk rumus (keliling, 3 sisi, trapesium…) dan satuan selalu dari VOL_KINDS. */
export function detailValue(v: VolRow): { isi: number; geom: number; koef: number } {
  const koef = v.kind === "faktor" ? (v.k ?? 0) : 1;
  return { isi: volSum([v]), geom: v.kind === "n" ? 1 : volSum([{ ...v, n: 1, ...(v.kind === "faktor" ? { k: 1 } : {}) }]), koef };
}

const GENERIC = new Set(["n", "p", "pl", "plt", "faktor"]);
/** Terapkan edit dimensi. Bentuk khusus dipertahankan; hanya bentuk umum yang menyesuaikan dimensi terisi. */
export function patchDetail(cur: VolRow, field: DimKey, value: number | undefined, expr?: string): VolRow {
  const next: VolRow = { ...cur };
  if (value === undefined && field !== "n") delete next[field]; else if (value !== undefined) next[field] = value;
  const e = { ...(cur.expr ?? {}) };
  if (expr) e[field] = expr; else delete e[field];
  if (Object.keys(e).length) next.expr = e; else delete next.expr;
  if (!GENERIC.has(cur.kind)) return next;
  if (field === "k" ? value !== undefined && value !== 1 : cur.kind === "faktor") {
    return { ...next, kind: "faktor", p: next.p ?? 1, l: next.l ?? 1, t: next.t ?? 1, k: next.k ?? 1 };
  }
  if (field === "k") delete next.k;
  next.kind = next.t !== undefined ? "plt" : next.l !== undefined ? "pl" : next.p !== undefined ? "p" : "n";
  if (next.kind === "plt") { next.p ??= 1; next.l ??= 1; }
  if (next.kind === "pl") next.p ??= 1;
  return next;
}
/** Ganti bentuk rumus; dimensi yang dibutuhkan bentuk baru diisi 1 agar tidak diam-diam nol. */
export function changeKind(cur: VolRow, kind: VolRow["kind"]): VolRow {
  const next: VolRow = { ...cur, kind };
  for (const f of VOL_KINDS[kind].f) next[f] ??= f === "l2" ? (cur.l ?? 1) : 1;
  return next;
}

const PARAM: Record<string, DimKey> = { PJG: "p", P: "p", LBR: "l", L: "l", TINGGI: "t", T: "t", JML: "n", N: "n", KOEFISIEN: "k", KOEF: "k", K: "k" };
export const isDimParam = (name: string) => name.toUpperCase() in PARAM;
const CANON: Record<DimKey, string> = { p: "PJG", l: "LBR", t: "TINGGI", n: "JML", k: "KOEFISIEN" };
export const dimParamKey = (itemId: string, d: DimKey) => `${itemId}:${CANON[d]}`;
/** Pengaturan kolom/variabel milik proyek utama; sheet lain memakai miliknya, lalu milik proyek. */
const prefsOf = (sheet: Project, root: Project) => ({ ...(root.volSheetPrefs ?? {}), ...(sheet.volSheetPrefs ?? {}) });

export function paramValue(sheet: Project, root: Project, line: GridLine | undefined, name: string): number | undefined {
  const pr = prefsOf(sheet, root), nv = pr.namedValues ?? {}, up = name.toUpperCase(), d = PARAM[up];
  if (d && line?.vrow && line.vrow[d] !== undefined) return line.vrow[d];
  if (d && line) { const x = nv[dimParamKey(line.item.id, d)]; if (x !== undefined) return x; if (d === "n" || d === "k") return nv[CANON[d]] ?? 1; }
  return (line ? nv[`${line.item.id}:${up}`] : undefined) ?? nv[up] ?? nv[name] ?? pr.customParams?.find((c) => c.key.toUpperCase() === up)?.defaultValue;
}

export const isDynamicExpr = (e?: string): e is string => !!e && /[A-Za-z_#$]/.test(e);

function evalLine(sheet: Project, root: Project, li: number, expr: string, visiting: Set<string>, slot: string): FormulaEvalOutcome {
  const { lines } = volumeGrid(sheet);
  const self = `${sheetKey(sheet, root)}!${slot}${li + 1}`;
  return evaluateExcelFormula(expr, {
    visiting, selfKey: self,
    getParam: (n) => paramValue(sheet, root, lines[li], n),
    getCell: (col, row, name) => { const s = name ? findSheet(root, name) : sheet; return cellValue(s, root, col, row, visiting); },
  });
}
const sheetKey = (s: Project, root: Project) => s === root || !root.multiRab ? "@" : (listSheets(root).find((x) => x.project === s)?.node.id ?? "@");
function findSheet(root: Project, name: string): Project {
  if (!root.multiRab) throw new FormulaAbort("#REF!", `Proyek ini tidak memiliki lembar '${name}'`);
  const nodes = new Map(root.multiRab.nodes.map((n) => [n.id, n.name])), want = name.trim().toLowerCase();
  const hits = listSheets(root).filter((s) => s.node.name.toLowerCase() === want || `${nodes.get(s.node.parentId ?? "") ?? ""} - ${s.node.name}`.toLowerCase() === want);
  if (hits.length > 1) throw new FormulaAbort("#REF!", `Nama lembar '${name}' dipakai ${hits.length} gedung; tulis 'Nama Gedung - ${name}'!`);
  if (!hits.length) throw new FormulaAbort("#REF!", `Lembar '${name}' tidak ditemukan`);
  return hits[0].node.id === root.multiRab.activeId ? root : hits[0].project;
}
function cellValue(sheet: Project, root: Project, col: number, row: number, visiting: Set<string>): number | string | null {
  const line = volumeGrid(sheet).lines[row];
  if (!line) return null;
  const { item, vrow } = line;
  if (col === VOL_COL.name) return item.name;
  if (col === VOL_COL.sat) return item.unit ?? "";
  if (col >= BASE_COLS) { const cp = prefsOf(sheet, root).customParams?.[col - BASE_COLS]; return cp ? (paramValue(sheet, root, line, cp.key) ?? null) : null; }
  if (item.type === "group") return null;
  if (vrow) {
    const d = detailValue(vrow);
    return [null, null, vrow.ket, vrow.p ?? null, vrow.l ?? null, vrow.t ?? null, d.geom, vrow.n, d.koef, d.isi, d.isi][col] ?? null;
  }
  const dim = ({ [VOL_COL.pjg]: "PJG", [VOL_COL.lbr]: "LBR", [VOL_COL.tinggi]: "TINGGI", [VOL_COL.jml]: "JML", [VOL_COL.koef]: "KOEFISIEN" } as Record<number, string>)[col];
  if (dim) return paramValue(sheet, root, line, dim) ?? null;
  if (col !== VOL_COL.volume && col !== VOL_COL.isi) return null;
  if (!item.vol?.length && isDynamicExpr(item.qtyExpr)) {
    const r = evalLine(sheet, root, row, item.qtyExpr, visiting, "K");
    if (!r.ok || r.value === null) throw new FormulaAbort(r.errorCode ?? "#VALUE!", r.message ?? "Sel sumber galat");
    return r.value;
  }
  return itemVolumeA12(item, volSum, sheet);
}

/** Nilai satu rumus pada baris yang ditunjuk (untuk pratinjau sebelum disimpan). */
export function evalVolumeFormula(root: Project, lineKey: string, expr: string, slot = "K"): FormulaEvalOutcome {
  const li = volumeGrid(root).index.get(lineKey);
  return li === undefined ? { ok: false, value: null, errorCode: "#REF!", message: "Baris tidak ditemukan", deps: [] } : evalLine(root, root, li, expr, new Set(), slot);
}

const REF = /('(?:[^']|'')*'!|[A-Za-z0-9_]+!)?(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,5})(?![A-Za-z0-9_(])/g;
const hasRef = (e?: string) => !!e && new RegExp(REF.source).test(e);
function rebase(expr: string, before: Project, after: Project): string {
  const a = volumeGrid(before), b = volumeGrid(after);
  return expr.replace(REF, (full, sheet, ac, col, ar, row, pos: number, src: string) => {
    if (sheet || (pos > 0 && /[A-Za-z0-9_]/.test(src[pos - 1]))) return full;
    const line = a.lines[Number(row) - 1];
    if (!line) return full;
    const ni = b.index.get(line.key);
    return ni === undefined ? "#REF!" : `${ac}${indexToCol(colToIndex(col))}${ar}${ni + 1}`;
  });
}

function recalcSheet(sheet: Project, root: Project): Project {
  let cur = sheet, r = root;
  // Dimensi rincian berumus lebih dulu, lalu volume pekerjaan; maksimal beberapa lintasan sampai stabil.
  for (let pass = 0; pass < 6; pass++) {
    const { index } = volumeGrid(cur);
    let changed = false;
    const items = cur.items.map((it): WorkItem => {
      let next = it;
      if (it.vol?.some((v) => v.expr)) {
        let touched = false;
        const vol = it.vol.map((v) => {
          let nv = v;
          for (const [k, e] of Object.entries(v.expr ?? {}) as [DimKey, string][]) {
            const o = evalLine(cur, r, index.get(`${it.id}/${v.id}`)!, e, new Set(), k);
            if (o.ok && o.value !== null && o.value !== nv[k]) { nv = { ...nv, [k]: o.value }; touched = true; }
          }
          return nv;
        });
        if (touched) next = { ...next, vol };
      }
      if (!it.vol?.length && isDynamicExpr(it.qtyExpr)) {
        const o = evalLine(cur, r, index.get(it.id)!, it.qtyExpr, new Set(), "K");
        const err = !o.ok || o.value === null ? `${o.errorCode} ${o.message ?? ""}`.trim() : o.value < 0 ? `#VALUE! Volume negatif (${o.value})` : undefined;
        if (err ? it.qtyError !== err : it.qty !== o.value || it.qtyError) { next = { ...next }; if (err) next.qtyError = err; else { next.qty = o.value!; delete next.qtyError; } }
      } else if (it.qtyError) { next = { ...next }; delete next.qtyError; }
      if (next !== it) changed = true;
      return next;
    });
    if (!changed) break;
    const was = cur;
    cur = { ...cur, items };
    if (was === r) r = cur;
  }
  return cur;
}

/** Dipanggil di setiap transaksi proyek: geser alamat, lalu hitung ulang semua rumus dependen. */
export function syncVolumeFormulas(before: Project, after: Project): Project {
  let out = after;
  if (before.items !== after.items && after.items.some((i) => hasRef(i.qtyExpr) || i.vol?.some((v) => Object.values(v.expr ?? {}).some(hasRef)))) {
    const a = volumeGrid(before).lines, b = volumeGrid(after).lines;
    if (a.length !== b.length || a.some((l, i) => l.key !== b[i].key)) {
      const old = new Map(before.items.map((i) => [i.id, i]));
      out = { ...after, items: after.items.map((i) => {
        const o = old.get(i.id);
        if (!o) return i;
        let n = i;
        if (hasRef(i.qtyExpr) && o.qtyExpr === i.qtyExpr) { const e = rebase(i.qtyExpr!, before, after); if (e !== i.qtyExpr) n = { ...n, qtyExpr: e }; }
        if (n.vol?.some((v) => v.expr)) n = { ...n, vol: n.vol.map((v) => { const ov = o.vol?.find((x) => x.id === v.id); return v.expr && ov?.expr ? { ...v, expr: Object.fromEntries(Object.entries(v.expr).map(([k, e]) => [k, ov.expr?.[k as DimKey] === e ? rebase(e, before, after) : e])) } : v; }) };
        return n;
      }) };
    }
  }
  if (out.items.some((i) => isDynamicExpr(i.qtyExpr) || i.qtyError || i.vol?.some((v) => v.expr))) out = recalcSheet(out, out);
  // Lembar lain yang merujuk lintas-lembar ikut dihitung agar rekap proyek tidak basi.
  if (out.multiRab) {
    let sheets = out.multiRab.sheets;
    for (const [id, s] of Object.entries(sheets)) {
      if (!s.items.some((i) => i.qtyExpr?.includes("!"))) continue;
      const n = recalcSheet(s, out);
      if (n !== s) sheets = { ...sheets, [id]: n };
    }
    if (sheets !== out.multiRab.sheets) out = { ...out, multiRab: { ...out.multiRab, sheets } };
  }
  return out;
}
