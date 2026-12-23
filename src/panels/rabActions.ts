"use client";
// Aksi lembar RAB. Semua state berada di store sehingga draf, seleksi, kolom aktif, lipatan bab dan filter
// bertahan saat panel dipindah/workspace diganti/browser dimuat ulang. Operasi massal = satu transaksi undo.
import { parseNum, rp } from "@/core/format";
import { parseNumeric } from "@/domain/formula";
import type { Row } from "@/domain/compute";
import { ahspByCode, compute } from "@/domain/compute";
import type { Project, WorkItem, VolRow } from "@/domain/types";
import { openDialog, toast } from "@/state/app";
import { openPanel } from "@/state/layout";
import { addRow, addRowsAfter, deleteRow, deleteRows, getComputed, getProject, indentRow, mutate, moveRow, newItemId, projectStore, updateItem } from "@/state/project";
import { getSel, getUi, pkey, selectItem, setUi, useUi } from "@/state/ui";
import { ALL_COLS, UNIT_TOKENS, analyzePaste, applyCatalogDecisionsToProject, cellRaw, EDITABLE_COLS, findAhspHit, type CatalogCommitDecision, type CatalogCommitSkipped, type GridSel, type PasteRow, type SelBox, type PasteAnalysis } from "./gridIO";

export type { CatalogCommitDecision, CatalogCommitSkipped };

export interface EditDraft {
  id: string;
  col: string;
  value: string;
  /** Pesan galat inline saat rumus/angka ditolak pada konfirmasi — draf tetap dipertahankan. */
  error?: string;
}

export const RAB_COLS = ALL_COLS.filter((c) => c.def);
export const RAB_DEFAULT_ORDER = RAB_COLS.map((c) => c.k);

export const getEdit = () => getUi<EditDraft | null>(pkey("edit"), null);
const numStr = (n: number) => String(Math.round(n * 1e6) / 1e6).replace(".", ",");
export const getGridSel = () => getUi<GridSel | null>(pkey("gsel"), null);
export const setGridSel = (s: GridSel | null) => setUi(pkey("gsel"), s);
export const useGridSel = () => useUi<GridSel | null>(pkey("gsel"), null);

function whyLocked(r: Row, col: string): string | null {
  if (col === "no" || col === "total" || col === "bobot" || col === "wbs" || col === "vsource" || col === "psource" || col === "status" || col === "tax" || col === "level" || col === "note") return "Kolom ini dihitung otomatis";
  if (r.type === "group") return col === "name" ? null : "Baris kelompok hanya memiliki uraian; nilainya adalah jumlah isi kelompok";
  if (col === "vol" && r.item.vol?.length) return `Volume berasal dari rincian (${r.item.vol.length} baris) — ubah di Lembar Volume`;
  // Hanya AHSP yang benar-benar ada di database yang mengunci harga. Kode AHSP asing
  // (mis. "LS" yang sebenarnya satuan) tidak boleh membuat harga langsung tak dapat diisi.
  if (col === "price" && r.ahsp && ahspByCode(getProject(), r.ahsp)) return `Harga satuan berasal dari AHSP ${r.ahsp} — kosongkan Kode AHSP untuk memakai harga langsung`;
  return null;
}

export function startEdit(id: string, col: string, initial?: string): boolean {
  const c = getComputed();
  const r = c?.byId.get(id);
  if (!r) return false;
  const why = whyLocked(r, col);
  if (why) {
    toast(why);
    if (col === "vol" && r.item.vol?.length) openPanel("doc.volume");
    else if (col === "price" && r.ahsp) openPanel("tool.ahsp");
    else if (col === "note") openPanel("tool.note");
    else if (col === "status") openPanel("tool.valid");
    else if (col === "vsource" && r.src === "bim") openPanel("tool.els");
    return false;
  }
  const cur =
    col === "name" ? r.name
    : col === "ahsp" ? r.ahsp
    : col === "unit" ? r.unit
    : col === "code" ? (r.item.code ?? "")
    : col === "loc" ? (r.item.loc ?? "")
    : col === "cat" ? (r.item.cat ?? "")
    : col === "vol" ? (r.item.qtyExpr ?? (r.item.qty === undefined ? "" : numStr(r.item.qty)))
    : col === "price" ? (r.item.priceExpr ?? (r.item.price === undefined ? "" : numStr(r.item.price)))
    : "";
  setUi(pkey("edit"), { id, col, value: initial ?? cur });
  return true;
}

/** Patch satu item sebagai satu transaksi; false = ditolak (revisi/sheet terkunci) tanpa perubahan. */
function applyItemPatch(id: string, patch: Partial<WorkItem>, label: string): boolean {
  return mutate(label, (p) => ({ ...p, items: p.items.map((it) => (it.id === id ? { ...it, ...patch } : it)) }), id);
}

const badNumeric = (col: string) => (col === "vol" ? "Volume" : "Harga satuan");
export function commitEdit(): boolean {
  const e = getEdit();
  if (!e) return true;
  const r = getComputed()?.byId.get(e.id);
  if (r) {
    const v = e.value.trim();
    if (e.col === "name") {
      if (v !== r.name) updateItem(r.id, { name: v }, "Ubah uraian");
    } else if (e.col === "unit") {
      if (v !== r.unit) updateItem(r.id, { unit: v }, "Ubah satuan");
    } else if (e.col === "code") {
      if (v !== (r.item.code ?? "")) updateItem(r.id, { code: v || undefined }, "Ubah kode pekerjaan");
    } else if (e.col === "loc") {
      if (v !== (r.item.loc ?? "")) updateItem(r.id, { loc: v || undefined }, "Ubah lokasi");
    } else if (e.col === "cat") {
      if (v !== (r.item.cat ?? "")) updateItem(r.id, { cat: v || undefined }, "Ubah kategori");
    } else if (e.col === "ahsp") {
      // Kolom AHSP hanya berisi AHSP yang dikenal. Kode asing TIDAK pernah ditulis ke sini:
      // dulu "LS" (satuan) langsung menggantikan AHSP lama dan harga menjadi Rp0.
      const code = v.replace(/\s+/g, "").toUpperCase();
      const p = getProject();
      const hit = code ? findAhspHit(p, code) : null;
      if (code && !hit) {
        const angka = parseNumeric(code);
        const satuan = UNIT_TOKENS.find((u) => u.toLowerCase() === code.toLowerCase());
        const sebab = angka.ok
          ? `"${code}" adalah angka harga, bukan kode AHSP`
          : satuan
            ? `"${code}" adalah satuan (${satuan}), bukan kode AHSP`
            : `Kode AHSP "${code}" tidak ditemukan`;
        const msg = `${sebab}${r.ahsp ? ` — AHSP ${r.ahsp} dan harga lama dipertahankan` : ""}. Perbaiki kode, kosongkan kolom untuk harga langsung, atau isi kode bebas di kolom Kode Pekerjaan`;
        setUi(pkey("edit"), { ...e, error: msg });
        toast(msg);
        return false;
      }
      if (code !== r.ahsp) {
        if (hit) {
          const def = ahspByCode(p, hit.code);
          if (def && def.comps.length === 0) {
            const msg = `AHSP ${hit.code} belum memiliki komponen — harga lama dipertahankan; lengkapi komponen di database terlebih dahulu`;
            setUi(pkey("edit"), { ...e, error: msg });
            toast(msg);
            return false;
          }
        }
        if (!code) {
          // Ganti mode eksplisit AHSP → harga langsung. Nilai HSP lama disalin hanya
          // bila belum ada harga manual/rumus: manual terkunci tidak pernah ditimpa.
          const patch: Partial<WorkItem> = { ahsp: undefined };
          const manual = r.item.price !== undefined || r.item.priceExpr !== undefined;
          // Nilai yang tampil dibekukan menjadi harga langsung; manual/rumus tidak ditimpa.
          if (r.ahsp && !manual && Number.isFinite(r.price) && r.price > 0) patch.price = r.price;
          if (!applyItemPatch(r.id, patch, "Lepas AHSP → harga langsung")) {
            const msg = "Perubahan ditolak (revisi/sheet terkunci) — AHSP dan harga lama dipertahankan";
            setUi(pkey("edit"), { ...e, error: msg });
            toast(msg);
            return false;
          }
          toast(
            manual ? "AHSP dilepas; harga manual/rumus yang ada dipertahankan"
            : r.ahsp && patch.price !== undefined ? "AHSP dilepas; nilai HSP lama disalin ke harga langsung"
            : r.ahsp ? "AHSP dilepas; HSP lama nol/tidak valid sehingga tidak disalin — isi harga langsung bila perlu"
            : "AHSP dilepas",
          );
        } else if (hit) {
          const patch: Partial<WorkItem> = { ahsp: hit.code };
          if (!r.unit.trim()) patch.unit = hit.unit;
          if (!r.name.trim()) patch.name = hit.name;
          if (!applyItemPatch(r.id, patch, `Terapkan AHSP ${hit.code}`)) {
            const msg = "Perubahan ditolak (revisi/sheet terkunci) — AHSP dan harga lama dipertahankan";
            setUi(pkey("edit"), { ...e, error: msg });
            toast(msg);
            return false;
          }
          toast(`AHSP ${hit.code} diterapkan${hit.name ? ` — ${hit.name}` : ""}${hit.origin === "proyek" ? " (proyek)" : ""}`);
        }
      }
    } else if (e.col === "vol" || e.col === "price") {
      const parsed = parseNumeric(v);
      if (v && !parsed.ok) {
        const msg = parsed.message ?? "Rumus tidak valid";
        setUi(pkey("edit"), { ...e, error: msg });
        toast(`${badNumeric(e.col)} "${v}": ${msg} — perbaiki atau tekan Esc`);
        return false;
      }
      const isExpr = v.startsWith("=");
      const num = parsed.ok ? (parsed.value as number) : 0;
      if (num < 0) {
        // Berlaku untuk angka langsung maupun rumus: nilai negatif tidak pernah ditulis.
        const msg = `${badNumeric(e.col)} negatif (${num})`;
        setUi(pkey("edit"), { ...e, error: msg });
        toast(`${msg} — periksa kembali ${isExpr ? "rumus" : "nilai"}`);
        return false;
      }
      if (e.col === "vol") {
        if (r.item.vol?.length) {
          const msg = "Volume berasal dari rincian — edit di Lembar Volume";
          setUi(pkey("edit"), { ...e, error: msg });
          toast(msg);
          return false;
        }
        updateItem(r.id, { qty: v ? num : 0, qtyExpr: isExpr ? v : undefined }, isExpr ? "Ubah volume (rumus)" : "Ubah volume");
      } else {
        if (r.ahsp && ahspByCode(getProject(), r.ahsp)) {
          const msg = `Harga satuan berasal dari AHSP ${r.ahsp} — kosongkan Kode AHSP untuk harga langsung`;
          setUi(pkey("edit"), { ...e, error: msg });
          toast(msg);
          return false;
        }
        const nextPrice = v ? num : undefined;
        const nextExpr = isExpr ? v : undefined;
        // Nilai sama = tidak ada transaksi/undo kosong (Enter berulang tidak menggandakan commit).
        if (nextPrice !== r.item.price || nextExpr !== r.item.priceExpr) {
          if (!applyItemPatch(r.id, { price: nextPrice, priceExpr: nextExpr }, isExpr ? "Ubah harga satuan (rumus)" : "Ubah harga satuan langsung")) {
            const msg = "Perubahan harga ditolak (revisi/sheet terkunci) — harga lama dipertahankan";
            setUi(pkey("edit"), { ...e, error: msg });
            toast(msg);
            return false;
          }
        }
      }
    }
  }
  setUi(pkey("edit"), null);
  return true;
}
export const cancelEdit = () => getEdit() && setUi(pkey("edit"), null);

export function clickCell(id: string, col: string) {
  const e = getEdit();
  if (e && (e.id !== id || e.col !== col) && !commitEdit()) return;
  if (getSel() !== id) selectItem(id);
  if (getUi(pkey("col"), "name") !== col) setUi(pkey("col"), col);
}

export function toggleCollapse(id: string) {
  const k = pkey("collapsed");
  const cur = { ...getUi<Record<string, true>>(k, {}) };
  if (cur[id]) delete cur[id];
  else cur[id] = true;
  setUi(k, cur);
}
/** Expand berdasarkan level: tampilkan kelompok dengan level < n; lipat sisanya. */
export function expandThroughLevel(level: number) {
  const c = getComputed();
  if (!c) return;
  const m: Record<string, true> = {};
  c.rows.forEach((r) => {
    if (r.type === "group" && r.level >= level) m[r.id] = true;
  });
  setUi(pkey("collapsed"), m);
}
export function setAllCollapsed(v: boolean) {
  const c = getComputed();
  if (!c) return;
  const m: Record<string, true> = {};
  if (v) c.rows.forEach((r) => r.type === "group" && (m[r.id] = true));
  setUi(pkey("collapsed"), m);
}

export function addAndEdit(kind: "bab" | "sub" | "item") {
  if (!commitEdit()) return;
  const id = addRow(kind, getSel());
  if (!id) return;
  openPanel("doc.rab");
  selectItem(id, true);
  setUi(pkey("col"), "name");
  setGridSel({ boxes: [{ a: { id, col: "name" }, b: { id, col: "name" } }], active: { id, col: "name" } });
  const r = getComputed()?.byId.get(id);
  setUi(pkey("edit"), { id, col: "name", value: r?.name ?? "" });
}
export function deleteSelected() {
  const ids = selectedRowIds();
  if (!ids.length) return toast("Pilih baris yang akan dihapus");
  cancelEdit();
  const c = getComputed();
  const groups = ids.filter((id) => c?.byId.get(id)?.type === "group");
  const childCount = groups.reduce((s, id) => s + (c?.byId.get(id)?.nItems ?? 0), 0);
  const impact = ids.reduce((s, id) => s + (c?.byId.get(id)?.total ?? 0), 0);
  const exec = () => {
    const next = deleteRows(ids);
    selectItem(next);
    toast(
      groups.length
        ? `${ids.length} baris dihapus (termasuk ${groups.length} kelompok) — Ctrl+Z untuk mengurungkan`
        : `${ids.length} baris dihapus — Ctrl+Z untuk mengurungkan`,
    );
  };
  if (childCount > 0 || ids.length > 1) {
    openDialog({
      title: groups.length ? "Hapus Kelompok Pekerjaan" : `Hapus ${ids.length} Baris`,
      message: `${groups.length ? `${groups.length} kelompok (berisi ${childCount} pekerjaan)` : `${ids.length} baris`} akan dihapus${impact > 0 ? ` dengan nilai Rp ${rp(impact)}` : ""}. Penghapusan menjadi satu langkah dan dapat dibatalkan dengan Ctrl+Z.`,
      danger: true,
      okLabel: "Hapus",
      onOk: exec,
    });
  } else {
    exec();
  }
}
export function selectedRowIds(): string[] {
  const sel = getGridSel();
  if (!sel) return getSel() ? [getSel() as string] : [];
  const out = new Set<string>();
  // Rentang kotak seleksi dihitung atas urutan SEMUA baris lalu diiriskan terhadap yang terlihat:
  // ujung kotak yang tersembunyi filter tidak lagi membuang seluruh seleksi (stabil saat filter).
  const all = _allIds.length ? _allIds : _visIds;
  const allIndex = _allIds.length ? _allIndex : _visIndex;
  const vis = visibleRowIndex(sel);
  for (const b of sel.boxes) {
    const i0 = allIndex.get(b.a.id);
    const i1 = allIndex.get(b.b.id);
    if (i0 === undefined || i1 === undefined) continue;
    const [a, d] = i0 <= i1 ? [i0, i1] : [i1, i0];
    for (let i = a; i <= d; i++) {
      const id = all[i];
      if (id !== undefined && vis.has(id)) out.add(id);
    }
  }
  return [...out];
}
let _visIds: string[] = [];
let _visIndex = new Map<string, number>();
let _allIds: string[] = [];
let _allIndex = new Map<string, number>();
export function setVisibleRows(ids: string[]) {
  _visIds = ids;
  _visIndex = new Map(ids.map((id, i) => [id, i]));
}
/** Urutan semua baris proyek (tanpa filter) — jangkar rentang seleksi saat sebagian baris tersembunyi. */
export function setAllRowIds(ids: string[]) {
  _allIds = ids;
  _allIndex = new Map(ids.map((id, i) => [id, i]));
}
const visibleRowIndex = (_sel: GridSel | null) => _visIndex;
export function moveSelected(d: -1 | 1) {
  const ids = selectedRowIds();
  const id = ids[0] ?? getSel();
  if (!id) return toast("Pilih baris terlebih dahulu");
  if (!moveRow(id, d)) toast("Baris sudah berada di batas kelompoknya");
  else selectItem(id, true);
}
export function indentSelected(d: -1 | 1) {
  const id = getSel();
  if (!id) return toast("Pilih baris terlebih dahulu");
  if (!indentRow(id, d)) toast(d > 0 ? "Tidak ada kelompok di atasnya untuk menjadi induk" : "Baris sudah di tingkat teratas");
}

/**
 * Isi AHSP/satuan/uraian dari analisa yang dikenal pencarian bersama (paritas commitEdit).
 * Kode asing TIDAK dijadikan AHSP: ia disimpan sebagai kode pekerjaan bebas supaya arti
 * kolom AHSP tidak berubah dan harga tidak hilang (mis. "LS" adalah satuan, bukan AHSP).
 */
function fillFromAhsp(p: Project | null, it: Partial<WorkItem>, ahsp: string) {
  const hit = findAhspHit(p, ahsp);
  if (!hit) {
    const token = ahsp.trim().toUpperCase();
    if (token && !it.code?.trim()) it.code = token;
    return;
  }
  it.ahsp = hit.code;
  if (!it.unit?.trim()) it.unit = hit.unit;
  if (!it.name?.trim()) it.name = hit.name;
}

/** BoQ berisi bab ditambahkan di akhir RAB dengan susunannya sendiri; tanpa bab, baris mengikuti posisi terpilih. */
function pasteItem(r: PasteRow, it: Partial<WorkItem>): Partial<WorkItem> {
  if (r.group !== undefined && !it.unit && r.vol === null && r.price === null) return { name: it.name, type: "group", level: r.group, unit: undefined, qty: undefined };
  return r.level ? { ...it, level: r.level } : it;
}

/** Tempel dari Excel: tiap baris = Uraian [tab] Satuan [tab] Volume [tab] Harga satuan [tab] (AHSP). */
export function pasteRows(text: string, targetId?: string | null): number {
  const p = getProject();
  const a = analyzePaste(text, p);
  const list = a.rows
    .filter((r) => !r.skip && r.status !== "error")
    .map((r) => {
      const it: Partial<WorkItem> = { name: r.name.trim(), unit: r.unit.trim(), qty: r.vol ?? 0 };
      if (r.price !== null) it.price = r.price;
      if (r.ahsp) fillFromAhsp(p, it, r.ahsp);
      return pasteItem(r, it);
    });
  if (!list.length) return 0;
  addRowsAfter(a.rows.some((r) => r.group !== undefined && !r.skip) ? null : (targetId ?? getSel()), list);
  return list.length;
}

/** Menerapkan baris hasil pratinjau impor yang tidak di-skip dan tidak bermasalah. */
export function applyPasteRows(rows: PasteRow[], targetId?: string | null) {
  const p = getProject();
  const list: Partial<WorkItem>[] = [];
  for (const r of rows) {
    if (r.skip || r.status === "error") continue;
    const it: Partial<WorkItem> = { name: r.name.trim(), unit: r.unit.trim(), qty: r.vol ?? 0 };
    if (r.price !== null) it.price = r.price;
    if (r.ahsp) fillFromAhsp(p, it, r.ahsp);
    list.push(pasteItem(r, it));
  }
  if (!list.length) {
    toast("Tidak ada baris untuk diterapkan");
    return;
  }
  addRowsAfter(rows.some((r) => r.group !== undefined && !r.skip) ? null : (targetId ?? getSel()), list);
  toast(`${list.length} baris ditempel sebagai satu transaksi — Ctrl+Z untuk mengurungkan`);
}

export interface CatalogCommitResult {
  ok: boolean;
  appliedRowIds: string[];
  skipped: CatalogCommitSkipped[];
  reason?: string;
}

/**
 * Titik commit SATU undo untuk panel katalog (agen 2) / transaksi domain (agen 3).
 * Panel tidak menulis proyek langsung; ia mengirim keputusan yang sudah disetujui pada pratinjau.
 * - `projectId` wajib cocok dengan proyek aktif.
 * - `revision` (bila diberikan) dibandingkan dengan counter dirty proyek yang naik pada tiap mutate;
 *   tidak sama = pratinjau basi, ditolak tanpa perubahan. Domain agen 3 dapat mengirim `apply`
 *   (applyApproved murni) dan membiarkan `revision` kosong.
 * - Tanpa `apply`: inti murni applyCatalogDecisionsToProject (gridIO) — validasi per keputusan di sana.
 * Selalu paling banyak satu mutate(), jadi satu Ctrl+Z membatalkan seluruh commit.
 */
export function commitCatalogDecision(args: {
  projectId: string;
  revision?: number;
  decisions: CatalogCommitDecision[];
  apply?: ((p: Project) => Project) | null;
  label?: string;
}): CatalogCommitResult {
  const cur = getProject();
  if (!cur) return { ok: false, appliedRowIds: [], skipped: [], reason: "Tidak ada proyek aktif" };
  if (args.projectId !== cur.id) {
    return { ok: false, appliedRowIds: [], skipped: [], reason: `Proyek aktif ${cur.id} bukan ${args.projectId} — perubahan ditolak` };
  }
  if (args.revision !== undefined) {
    const rev = projectStore.get().dirty[cur.id] ?? 0;
    if (rev !== args.revision) {
      return { ok: false, appliedRowIds: [], skipped: [], reason: `Revisi berubah (${rev} ≠ ${args.revision}) — pratinjau basi, buat ulang pratinjau sebelum menerapkan` };
    }
  }
  if (args.apply) {
    let next: Project;
    try {
      next = args.apply(cur);
    } catch (e) {
      return { ok: false, appliedRowIds: [], skipped: [], reason: `Penerapan ditolak: ${e instanceof Error ? e.message : String(e)}` };
    }
    if (next === cur) return { ok: true, appliedRowIds: [], skipped: [], reason: "Harga sudah sama — tidak ada perubahan" };
    const wanted = [...new Set(args.decisions.flatMap((d) => d.rowIds ?? []))];
    const appliedRowIds = wanted.filter((id) => next.items.some((it) => it.id === id));
    const skipped: CatalogCommitSkipped[] = wanted
      .filter((id) => !appliedRowIds.includes(id))
      .map((rowId) => ({ rowId, reason: "Baris tidak ditemukan pada proyek aktif" }));
    mutate(args.label ?? "Terapkan harga katalog", () => next);
    return { ok: true, appliedRowIds, skipped };
  }
  const core = applyCatalogDecisionsToProject(cur, args.decisions);
  if (core.project === cur) {
    return { ok: false, appliedRowIds: [], skipped: core.skipped, reason: core.skipped[0]?.reason ?? "Tidak ada keputusan yang dapat diterapkan" };
  }
  mutate(args.label ?? "Terapkan harga katalog", () => core.project);
  return { ok: true, appliedRowIds: core.appliedRowIds, skipped: core.skipped };
}

export function setVolRowsDirect(itemId: string, rows: VolRow[], label: string) {
  const p = getProject();
  if (!p) return;
  mutate(label, (pp) => ({ ...pp, items: pp.items.map((it) => (it.id === itemId ? { ...it, vol: rows } : it)) }), itemId);
}

export const TSV_COLS = ["name", "unit", "vol", "price", "ahsp"];
export { analyzePaste, parseNum, parseNumeric, compute, EDITABLE_COLS, cellRaw };


// Kait jembatan: perintah di ribbon memanggil ulang handler yang hidup di dalam grid.
// focusGrid dipakai panel katalog (agen 2) untuk memulihkan fokus sel asal setelah commit.
export const gridHooks: { fillDown?: () => void; copyTo?: (mode: "fillDown") => void; focusGrid?: () => void } = {};

/**
 * Pulihkan fokus ke grid SESUDAH React commit penutupan panel (X9/X9b):
 * fokus sinkron sebelum unmount kalah oleh teardown docking (elemen lama terbuang -> BODY).
 * Hanya berjalan bila fokus saat itu kosong (body/elemen terputus) — bila pengguna sudah
 * memindahkan fokus ke panel lain dalam frame yang sama, fokusnya tidak dicuri.
 */
export function restoreGridFocus(): void {
  const run = () => {
    try {
      const doc = (globalThis as { document?: Document }).document;
      if (doc) {
        const ae = doc.activeElement as HTMLElement | null;
        const busy = !!ae && ae !== doc.body && ae !== doc.documentElement && ae.isConnected;
        if (busy) return;
      }
      gridHooks.focusGrid?.();
    } catch {
      /* fokus adalah best-effort; jangan pernah melempar dari jalur tutup panel */
    }
  };
  const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => void }).requestAnimationFrame;
  if (typeof raf === "function") raf(run);
  else setTimeout(run, 0);
}
