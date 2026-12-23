"use client";
// COMMAND REGISTRY — satu definisi perintah untuk ribbon, palet perintah (Ctrl+K), pintasan keyboard dan menu.
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, BookOpen, Box, ChevronsDownUp, ChevronsUpDown, ClipboardPaste, Command as CmdIcon, Download, ExternalLink, Eye, FilePlus2, FileSpreadsheet, FolderOpen, IndentDecrease, IndentIncrease, LayoutGrid, LayoutTemplate, Link2, Locate, Lock, LocateFixed, Maximize2, MoreVertical, PanelTop, Pencil, Pin, Play, Plus, Printer, Redo2, RefreshCw, RotateCcw, RotateCw, Rows2, Save, Search, Trash2, Undo2, Upload, X, FolderTree, Layers, History, Columns3, Copy, ZoomIn, ZoomOut, ChartPie, CloudUpload, Dices, Flag, SlidersHorizontal, TrendingUp, FileDown, FileUp, Move, Rows3, Check, Monitor, KeyRound, type LucideIcon, ClipboardList, FileText, Files } from "lucide-react";
import { DOKUMEN } from "@/domain/siklus/dokumen";
import { PERAN, REGISTER } from "@/domain/siklus/model";
import { bukaDokumen, bukaKerja, bukaLaporan, bukaRegister, cetakAktif } from "@/panels/siklus/umum";
import { isDesktop } from "@/adapters/desktop";
import { windowO15 } from "@/adapters/windowO15";
import { fmt } from "@/core/format";
import { freezePersist } from "@/core/store";
import { SAMPLE_ID } from "@/data/sample";
import * as M from "@/docking/model";
import { PRESETS } from "@/docking/presets";
import { summarizeVersionedSync, summarizeViaVersioned, type VersionedSummaryOutcome } from "@/adapters/compute";
import type { Project, VolKind } from "@/domain/types";
import { addAndEdit, commitEdit, deleteSelected, expandThroughLevel, gridHooks, indentSelected, moveSelected, selectedRowIds, setAllCollapsed, setGridSel, startEdit } from "@/panels/rabActions";
import { buildRabCsv, rabCsvRows, type RabCsvRow } from "@/panels/exportFiles";
import { SCHEDULE_SCOPE_DEFAULT, SCHEDULE_SCOPE_KEY } from "@/panels/scheduleScope";
import { browserPrintHost, buildPrintPage, runPrint } from "@/panels/printDoc";
import { buildReportPdf, paperToPdfInput, savePdfFile } from "@/panels/printPdf";
import { REPORT_BUILDERS, ctxOf60, reportIdOf } from "@/domain/reports";
import { emitReportXlsx, emitReportsXlsx } from "@/domain/reports/xlsxEmit";
import { validateFinal, exportBlockers, formatVolumeBlocker } from "@/domain/volumeP9";

export const cmdItem = (id: string): MenuItem => {
  const c = CMD.get(id);
  return c ? { label: c.title, icon: c.icon, keys: c.keys, run: c.run, disabled: c.enabled ? !c.enabled() : false } : { sep: true };
};
import { appStore, openDialog, toast, type MenuItem } from "@/state/app";
import {
  autoHide, closeBimPanels, closeGroup, closePanel, cycleGroupTab, deleteWorkspace, floatPanel, focusAdjacentGroup, getLayout, hideTimelineIfOpen, isCustomWs, layoutStore, movePanel, openPanel, renameWorkspace, rescueFloats, resetWorkspace, restorePrevLayout,
  saveWorkspace, saveWorkspaceAs, switchWorkspace, toggleMaxPanel, togglePanel, wsName,
} from "@/state/layout";
import { closeProject, createProject, duplicateProject, duplicateRows, exportProjectFile, getComputed, getProject, hasSchedule, linkSampleModel, moveToGroup, openProject, openProjectDesktop, projectStore, redo, saveProjectDesktop, saveProjectNowLocked, setVolRows, undo } from "@/state/project";
import { getSel, getUi, isLocked, pkey, selectItem, setUi, toggleLock } from "@/state/ui";
import { getWindowO12 } from "@/state/windowO12";
import { pakaiPresetO18, presetCtxO18 } from "@/state/presetO18Wiring";
import { deleteKustomO18, isPresetO18Id, listPresetsO18, rememberKustomO18, renameKustomO18, saveKustomO18, screenConfigKeyO18, updateKustomO18 } from "@/state/presetO18";
import { listSheets } from "@/domain/multiO";
import { ANALYSIS_TABS } from "@/panels/pro/Analisis";
import { askSaveCloud } from "@/panels/pro/Cloud";
import { importRabFile } from "@/panels/pro/importRab";
import { PANEL_MAP, PANELS } from "./meta";

export interface Command {
  id: string;
  title: string;
  short?: string;
  icon: LucideIcon;
  keys?: string;
  tip?: string;
  cat: string;
  run: () => void;
  menu?: () => MenuItem[];
  enabled?: () => boolean;
  checked?: () => boolean;
}

const list: Command[] = [];
const add = (...c: Command[]) => list.push(...c);
const hasProject = () => !!getProject();
const hasSel = () => !!getSel() && hasProject();

export function newProjectDialog() {
  openDialog({
    title: "Proyek Baru",
    message: "Proyek langsung dibuka pada lembar RAB. Model BIM bersifat opsional dan dapat ditautkan kapan saja.",
    fields: [
      { key: "name", label: "Nama proyek", value: "", placeholder: "mis. Pembangunan Rumah Tinggal 2 Lantai" },
      { key: "lokasi", label: "Lokasi", value: "", placeholder: "Kota / Kabupaten" },
      { key: "tpl", label: "Isi awal", value: "kosong", options: [["kosong", "RAB kosong"], ["template", "Struktur bab standar gedung (12 bab)"]] },
    ],
    okLabel: "Buat Proyek",
    onOk: (v) => {
      const newId = createProject(v.name, v.lokasi, v.tpl === "template");
      switchWorkspace("siklus", { hasSchedule: false });
      hideTimelineIfOpen();
      openPanel("doc.rab");
      layoutStore.set({ ribbonTab: "rab", focus: "doc.rab" });
      appStore.set({ file: false });
      const np = projectStore.get().projects[newId];
      if (np?.items.length) {
        const first = np.items[0].id;
        selectItem(first, true);
        setUi(pkey("col"), "name");
        setGridSel({ boxes: [{ a: { id: first, col: "name" }, b: { id: first, col: "name" } }], active: { id: first, col: "name" } });
      }
      setTimeout(() => (document.querySelector(".rab-scroll") as HTMLElement | null)?.focus({ preventScroll: true }), 40);
      toast("Proyek dibuat — fokus pada lembar RAB");
    },
  });
}
function toggleFormulaBar() {
  setUi("rab.formulabar", !getUi("rab.formulabar", true));
}
export function openFindReplace() {
  appStore.set({ findReplace: true });
}
function densityCycle() {
  const order = ["compact", "standard", "comfortable"] as const;
  const cur = getUi<string>("rab.density", "standard");
  const next = order[(order.indexOf(cur as (typeof order)[number]) + 1) % order.length];
  setUi("rab.density", next);
  toast(`Kepadatan baris: ${next}`);
}
export function saveAsDialog() {
  openDialog({
    title: "Simpan Workspace Sebagai",
    message: "Menyimpan susunan panel saat ini sebagai workspace baru. Data proyek tidak terpengaruh.",
    fields: [{ key: "name", label: "Nama workspace", value: "", placeholder: "mis. Estimasi Pribadi" }],
    okLabel: "Simpan",
    onOk: (v) => {
      saveKustomO18(v.name, presetCtxO18());
      toast(`Workspace "${v.name || "Workspace Saya"}" disimpan`);
    },
  });
}
function doSave(saveAs = false) {
  if (!hasProject()) return;
  commitEdit();
  if (isDesktop()) {
    void saveProjectDesktop({ saveAs }).then((r) => {
      if (r.status === "ok") {
        appStore.set({ msg: { text: r.message, t: Date.now() } });
        toast(r.message);
      } else if (r.status === "cancelled") {
        appStore.set({ msg: { text: "Penyimpanan dibatalkan — tidak ada berkas yang diubah", t: Date.now() } });
        toast("Penyimpanan dibatalkan");
      } else if (r.status === "busy") {
        toast(r.message);
      } else {
        appStore.set({ msg: { text: `GAGAL MENYIMPAN — ${r.message}`, t: Date.now() } });
        toast(`Penyimpanan gagal: ${r.message}`);
      }
    });
    return;
  }
  if (saveAs) {
    if (exportProjectFile()) toast("Berkas .trnext.json diekspor");
    else toast("Ekspor gagal: berkas tidak dapat dibuat/diunduh browser — coba lagi");
    return;
  }
  // Browser: transaksi di bawah kunci lintas-tab (Web Locks bila tersedia) agar
  // banding-lalu-tulis atomik terhadap tab lain; hasilnya dilaporkan apa adanya.
  void saveProjectNowLocked().then((r) => {
    appStore.set({ msg: { text: r.ok ? `Tersimpan — ${r.message}` : `GAGAL MENYIMPAN — ${r.message}`, t: Date.now() } });
    toast(r.ok ? "Proyek tersimpan dan diverifikasi" : `Penyimpanan gagal: ${r.message}`);
  });
}

export function doOpenFile() {
  if (isDesktop()) {
    void openProjectDesktop().then((res) => {
      if (res.cancelled) {
        toast("Pembukaan berkas dibatalkan");
        return;
      }
      toast(res.ok ? res.message : `Gagal membuka berkas: ${res.message}`);
      if (res.ok) {
        if (!hasSchedule(getProject())) hideTimelineIfOpen();
        openPanel("doc.rab");
      }
    });
    return;
  }
  (document.getElementById("tr-import-file") as HTMLInputElement | null)?.click();
}

export function openProjectSafe(id: string) {
  openProject(id);
  const p = projectStore.get().projects[id];
  if (p && !hasSchedule(p)) hideTimelineIfOpen();
}

function moveToDialog() {
  const ids = selectedRowIds();
  const p = getProject();
  if (!p || !ids.length) return toast("Pilih pekerjaan/kelompok yang akan dipindahkan");
  const groups = p.items.filter((i) => i.type === "group");
  if (!groups.length) return toast("Proyek belum punya bab tujuan");
  openDialog({
    title: "Pindahkan ke kelompok",
    message: `Memindahkan ${ids.length} baris (beserta isinya bila kelompok) ke akhir kelompok tujuan.`,
    fields: [{ key: "target", label: "Kelompok tujuan", value: groups[0].id, options: groups.map((g) => [g.id, `${"　".repeat(Math.min(g.level, 6))}${g.name}`]) }],
    okLabel: "Pindahkan",
    onOk: (v) => {
      if (moveToGroup(ids, v.target)) toast("Dipindahkan — Ctrl+Z untuk mengurungkan");
      else toast("Kelompok tujuan tidak valid");
    },
  });
}
function duplicateSel() {
  const ids = selectedRowIds();
  if (!ids.length) return toast("Pilih baris/kelompok yang akan diduplikasi");
  const n = duplicateRows(ids).length;
  toast(`${n} kelompok/baris diduplikasi (dengan ID baru) — Ctrl+Z untuk mengurungkan`);
}
function resetSim() {
  openDialog({
    title: "Kembalikan Data Contoh",
    message: "Mengembalikan proyek contoh, semua workspace dan konteks kerja ke kondisi awal. Proyek yang Anda buat di browser ini ikut dihapus.",
    danger: true,
    okLabel: "Reset Semua",
    onOk: () => {
      freezePersist();
      Object.keys(localStorage)
        .filter((k) => k.startsWith("tr."))
        .forEach((k) => localStorage.removeItem(k));
      location.reload();
    },
  });
}

export function wsMenu(): MenuItem[] {
  const s = layoutStore.get();
  const sched = hasSchedule(getProject());
  const ctx = presetCtxO18();
  const kunci = (id: string): string | undefined => {
    const i = PRESETS.findIndex((p) => p.id === id);
    return i >= 0 && i < 9 ? `Alt+Shift+${i + 1}` : undefined;
  };
  const pakai = (id: string) => {
    void pakaiPresetO18(id).then((r) => {
      if (!r.ok) toast(r.message);
    });
  };
  const lain = PRESETS.filter((p) => !isPresetO18Id(p.id));
  return [
    { head: "Susunan panel" },
    ...listPresetsO18().map((p): MenuItem => ({
      label: p.name,
      keys: p.kustom ? undefined : kunci(p.id),
      checked: p.kustom ? isCustomWs(s.ws) : s.ws === p.id,
      run: () => pakai(p.id),
    })),
    ...lain.map((p): MenuItem => ({
      label: p.name,
      keys: kunci(p.id),
      checked: s.ws === p.id,
      run: () => switchWorkspace(p.id, { hasSchedule: sched }),
    })),
    ...(s.custom.length ? [{ head: "Workspace saya" } as MenuItem] : []),
    ...s.custom.map((c): MenuItem => ({
      label: c.name,
      checked: s.ws === c.id,
      run: () => {
        rememberKustomO18(screenConfigKeyO18(ctx.screens), c.id);
        switchWorkspace(c.id);
      },
    })),
    { sep: true },
    { label: "Simpan workspace sebagai…", icon: LayoutTemplate, run: saveAsDialog },
    { label: "Perbarui workspace Kustom", icon: Save, run: () => toast(updateKustomO18(ctx) ? "Workspace Kustom diperbarui" : "Workspace aktif bukan Kustom") },
    {
      label: "Ganti nama workspace Kustom…", icon: Pencil, disabled: !isCustomWs(s.ws),
      run: () => {
        const c = s.custom.find((x) => x.id === s.ws);
        if (!c) return toast("Workspace aktif bukan Kustom");
        openDialog({
          title: "Ganti Nama Workspace",
          fields: [{ key: "name", label: "Nama baru", value: c.name }],
          okLabel: "Ganti nama",
          onOk: (v) => toast(renameKustomO18(c.id, v.name) ? "Nama workspace diperbarui" : "Gagal mengganti nama"),
        });
      },
    },
    {
      label: "Hapus workspace Kustom", icon: Trash2, danger: true, disabled: !isCustomWs(s.ws),
      run: () => {
        const c = s.custom.find((x) => x.id === s.ws);
        if (!c) return toast("Workspace aktif bukan Kustom");
        openDialog({
          title: "Hapus Workspace",
          message: `Workspace "${c.name}" dihapus dari daftar? Susunan panel yang tampil sekarang tidak berubah sampai Anda memilih workspace lain.`,
          danger: true,
          okLabel: "Hapus",
          onOk: () => toast(deleteKustomO18(c.id) ? "Workspace Kustom dihapus" : "Gagal menghapus workspace"),
        });
      },
    },
    { label: "Reset workspace ini", icon: RotateCcw, run: () => CMD.get("ws.reset")?.run() },
    { label: "Pulihkan layout sebelumnya", icon: History, run: () => CMD.get("ws.prev")?.run(), disabled: !s.hist.length },
  ];
}
export function panelsMenu(): MenuItem[] {
  const l = getLayout();
  const out: MenuItem[] = [];
  let cat = "";
  [...PANELS]
    .sort((a, b) => a.cat.localeCompare(b.cat))
    .forEach((p) => {
      if (p.cat !== cat) {
        cat = p.cat;
        out.push({ head: cat });
      }
      out.push({ label: p.title, icon: p.icon, checked: M.isOpen(l, p.id), run: () => togglePanel(p.id) });
    });
  return out;
}

async function versionedForExport(p: Project): Promise<VersionedSummaryOutcome> {
  return isDesktop() ? summarizeViaVersioned(p, { mode: "desktop" }) : summarizeVersionedSync(p);
}
function exportBlockMessage(out: VersionedSummaryOutcome, verb: string): string | null {
  if (out.status === "unavailable" || out.status === "rejected" || out.status === "error") {
    return `Keluaran final (${verb}) dibatalkan — mesin berversi belum memberi hasil: ${out.message}`;
  }
  if (out.status !== "ok") return `Keluaran final (${verb}) dibatalkan — mesin berversi belum selesai menghitung.`;
  const errs = out.response.issues.filter((i) => i.sev === "error");
  if (!errs.length) return null;
  const head = errs.slice(0, 3).map((i) => `${i.id}: ${i.msg}`).join("; ");
  return `Keluaran final (${verb}) diblokir — ${errs.length} galat data harus diperbaiki dulu (${head}${errs.length > 3 ? " …" : ""}). Draf tetap dapat disimpan.`;
}
/**
 * A12: gerbang final volume (kontrak P9). Draf selalu dapat disimpan; hanya
 * keluaran final yang ditahan bila ada galat/perbaikan wajib. Proyek tanpa data
 * volume selalu lolos sehingga perilaku lama tidak berubah.
 */
function volumeFinalBlock(p: Project): string | null {
  const v = validateFinal(p);
  if (!v.blocked) return null;
  const first = exportBlockers(p, v)[0];
  const head = first ? formatVolumeBlocker(first) : v.reasons.slice(0, 3).join("; ");
  return `Keluaran final ditahan validasi volume — ${v.reasons.length} alasan. Pertama: ${head}. Buka panel Audit Volume untuk daftar lengkap; draf tetap dapat disimpan.`;
}
async function csvExport() {
  if (cetakAktif.kini && !cetakAktif.kini.laporan) return cetakAktif.kini.word();
  try {
  const p = getProject();
  const c = getComputed();
  if (!p || !c) return;
  const lapType = getUi<string>("lap.type", "rab");
  if (lapType !== "rab") {
    // Dokumen60: perintah yang sama mengekspor laporan aktif (ID 01-60) sebagai .xlsx FORMULA AKTIF.
    // Jenis rab mempertahankan CSV lama di bawah (regresi L96). Kebutuhan lama = paket 3 lembar (15/16/17).
    const errs = c.issues.filter((i) => i.sev === "error");
    if (errs.length) return toast(`Keluaran final (.xlsx) diblokir — ${errs.length} galat data harus diperbaiki dulu (${errs.slice(0, 3).map((i) => `${i.id}: ${i.msg}`).join("; ")}). Draf tetap dapat disimpan.`);
    const volBlockX = volumeFinalBlock(p);
    if (volBlockX) return toast(volBlockX);
    const effId = reportIdOf(lapType);
    const ctx = { ...ctxOf60(p, c), scheduleScope: getUi<string>(SCHEDULE_SCOPE_KEY, SCHEDULE_SCOPE_DEFAULT) };
    const docs = (lapType === "need" ? ["15", "16", "17"] : [effId]).map((id) => REPORT_BUILDERS[id]?.(ctx)).filter((d) => !!d);
    if (!docs.length) return toast("Builder laporan belum tersedia untuk jenis ini.");
    const held = docs.flatMap((d) => d!.blockers);
    if (held.length) return toast(`Keluaran final (.xlsx) ditahan — ${held.join(" ")}`);
    const opts = { paper: getUi<string>("lap.paper", "A4"), orient: getUi<string>("lap.orient", "portrait") };
    const bytes = docs.length > 1 ? emitReportsXlsx(docs, p, opts) : emitReportXlsx(docs[0]!, p, opts);
    const blob = new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = lapType === "need" ? `Kebutuhan 15-17 - ${p.info.name}.xlsx` : `Laporan ${effId} ${docs[0]!.title} - ${p.info.name}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    // I-PF-09 (J): toast menyebut berkas hasil tulis.
    return toast(`Berkas diekspor: ${a.download} (folder Unduhan)`);
  }
  const out = await versionedForExport(p);
  const block = exportBlockMessage(out, "CSV");
  if (block) return toast(block);
  const volBlock = volumeFinalBlock(p);
  if (volBlock) return toast(volBlock);
  if (out.status !== "ok") return;
  const canon = new Map(out.response.rows.map((r) => [r.id, { qty: r.qty, hsp: r.hsp, amount: r.amount }]));
  const markupPct = out.summary.rap > 0 ? (out.summary.a / out.summary.rap - 1) * 100 : 0;
  const rows: RabCsvRow[] = rabCsvRows(c.rows, canon, markupPct); // I-PF-04: baris = basis kanonis footer
  const blob = new Blob([buildRabCsv(rows, out.summary)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `RAB - ${p.info.name}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Berkas diekspor: ${a.download} (folder Unduhan, dapat dibuka di Excel)`);
  } catch {
    toast("Ekspor CSV gagal — coba lagi atau gunakan Ekspor Proyek (JSON)");
  }
}
/** Ukur lebar isi nyata laporan: tabel terlebar ikut dihitung agar orientasi
 *  dan skala dipilih dari isi, bukan dari lebar bingkai .paper yang tetap. */
function paperContentWidth(el: HTMLElement): number {
  return Math.max(el.scrollWidth, el.getBoundingClientRect().width,
    ...[...el.querySelectorAll("table")].map((t) => (t as HTMLElement).scrollWidth));
}
function reportPaperOpts() {
  return {
    paper: getUi<string>("lap.paper", "A4"),
    orient: getUi<string>("lap.orient", "portrait"),
    widthMm: getUi<number>("lap.paperW", 210),
    heightMm: getUi<number>("lap.paperH", 297),
  };
}
async function printReport() {
  if (cetakAktif.kini) return cetakAktif.kini.cetak();
  const bp = getProject();
  if (bp) {
    const out = await versionedForExport(bp);
    const block = exportBlockMessage(out, "cetak/PDF");
    if (block) return toast(block);
    const volBlock = volumeFinalBlock(bp);
    if (volBlock) return toast(volBlock);
  }
  const el = document.querySelector<HTMLElement>(".paper");
  if (el?.dataset.reportPrint === "blocked") return toast("Keluaran final ditahan. Periksa alasan pada pratinjau laporan.");
  if (!el) {
    bukaDokumen("");
    toast("Pilih dokumen yang akan dicetak");
    return;
  }
  // L6: tanpa window.open (diblokir WebView2). Dokumen cetak dipasang di
  // dokumen yang sama, hanya isi laporan yang tampil pada media cetak.
  const page = buildPrintPage(el.outerHTML, paperContentWidth(el), reportPaperOpts());
  const out = runPrint(browserPrintHost(document, window), page);
  if (out.status !== "printed") return toast(`Cetak gagal: ${out.message ?? "tidak diketahui"}`);
  if (page.notice) toast(page.notice);
}
async function saveReportPdf() {
  if (cetakAktif.kini) return cetakAktif.kini.cetak();
  const bp = getProject();
  if (bp) {
    const out = await versionedForExport(bp);
    const block = exportBlockMessage(out, "PDF");
    if (block) return toast(block);
    const volBlock = volumeFinalBlock(bp);
    if (volBlock) return toast(volBlock);
  }
  const el = document.querySelector<HTMLElement>(".paper");
  if (el?.dataset.reportPrint === "blocked") return toast("Keluaran final ditahan. Periksa alasan pada pratinjau laporan.");
  if (!el) {
    bukaDokumen("");
    toast("Pilih dokumen yang akan disimpan");
    return;
  }
  // Jalur PDF offline nyata: berkas PDF ditulis dari isi laporan, tanpa
  // printer/jaringan; desktop memakai dialog OS, browser mengunduh berkas.
  const input = paperToPdfInput(el, { ...reportPaperOpts(), contentWidthPx: paperContentWidth(el), footer: "Titik Rancang Estimator NEXT" });
  const bytes = buildReportPdf(input);
  const id = reportIdOf(getUi<string>("lap.type", "rab"));
  const res = await savePdfFile(bytes, `Laporan ${id} - ${bp?.info.name ?? "Proyek"}.pdf`);
  toast(res.message);
}
const guessKind = (unit: string): VolKind => (unit === "m³" ? "plt" : unit === "m²" ? "pl" : unit === "m'" || unit === "m" ? "p" : "n");
export function addVolRow(itemId?: string | null) {
  const id = itemId ?? getSel();
  const r = id ? getComputed()?.byId.get(id) : null;
  if (!r || r.type !== "item") return toast("Pilih satu pekerjaan (bukan bab) untuk menambah baris volume");
  const cur = r.item.vol ?? [];
  const first = !cur.length;
  const kind = first && (r.item.qty ?? 0) > 0 ? "n" : guessKind(r.unit);
  const row = { id: `${r.id}-v${Date.now().toString(36)}`, ket: first && (r.item.qty ?? 0) > 0 ? "Volume input langsung sebelumnya" : "", kind, n: first && (r.item.qty ?? 0) > 0 ? (r.item.qty ?? 0) : 1, p: 0, l: 0, t: 0 };
  setVolRows(r.id, [...cur, row], "Tambah baris volume");
  openPanel("doc.volume");
}
const setLap = (t: string) => () => bukaLaporan(t);
const tgl = (k: string, def = false) => () => setUi(k, !getUi(k, def));

// ---- Berkas & edit ----
add(
  { id: "file.new", title: "Proyek Baru…", short: "Proyek Baru", icon: FilePlus2, keys: "Alt+N", cat: "Berkas", run: newProjectDialog, tip: "Buat proyek dan langsung masuk ke lembar RAB" },
  { id: "file.open", title: "Buka / Pilih Proyek…", short: "Buka", icon: FolderOpen, keys: "Ctrl+O", cat: "Berkas", run: () => appStore.set({ file: true }) },
  { id: "file.save", title: "Simpan", icon: Save, keys: "Ctrl+S", cat: "Berkas", run: () => doSave(false), enabled: hasProject },
  { id: "file.saveAs", title: "Simpan Sebagai (.trnext.json)…", short: "Simpan Sebagai", icon: FileDown, keys: "Ctrl+Shift+S", cat: "Berkas", run: () => doSave(true), enabled: hasProject, tip: "Simpan salinan ke lokasi berkas baru (dialog OS di desktop, unduhan di browser)" },
  { id: "file.sample", title: "Buka Proyek Contoh", icon: FolderOpen, cat: "Berkas", run: () => openProjectSafe(SAMPLE_ID) },
  { id: "file.empty", title: "Buka Proyek Kosong", icon: FolderOpen, cat: "Berkas", run: () => openProjectSafe("P-KOSONG"), enabled: () => !!projectStore.get().projects["P-KOSONG"] },
  { id: "file.close", title: "Tutup Proyek", icon: X, cat: "Berkas", run: closeProject, enabled: hasProject },
  { id: "file.reset", title: "Kembalikan Data Contoh…", short: "Data Contoh", icon: RefreshCw, cat: "Berkas", run: resetSim, tip: "Kembalikan data contoh dan seluruh workspace ke kondisi awal" },
  { id: "edit.undo", title: "Urungkan", icon: Undo2, keys: "Ctrl+Z", cat: "Edit", run: () => { const l = undo(); if (l) toast(`Diurungkan: ${l}`); }, enabled: () => projectStore.get().undo.length > 0 },
  { id: "edit.redo", title: "Ulangi", icon: Redo2, keys: "Ctrl+Y", cat: "Edit", run: () => { const l = redo(); if (l) toast(`Diulangi: ${l}`); }, enabled: () => projectStore.get().redo.length > 0 },
);
// ---- RAB ----
add(
  { id: "rab.addItem", title: "Tambah Pekerjaan", short: "Tambah Pekerjaan", icon: Plus, keys: "Insert", cat: "RAB", run: () => addAndEdit("item"), enabled: hasProject, tip: "Sisipkan pekerjaan setelah baris aktif (atau di dalam bab terpilih)" },
  { id: "rab.addBab", title: "Tambah Bab", icon: Rows2, keys: "Alt+B", cat: "RAB", run: () => addAndEdit("bab"), enabled: hasProject },
  { id: "rab.addSub", title: "Tambah Sub Bab", short: "Sub Bab", icon: Layers, keys: "Alt+U", cat: "RAB", run: () => addAndEdit("sub"), enabled: hasProject },
  { id: "rab.delete", title: "Hapus Baris", short: "Hapus", icon: Trash2, keys: "Ctrl+Delete", cat: "RAB", run: deleteSelected, enabled: hasSel },
  { id: "rab.up", title: "Pindah ke Atas", short: "Naik", icon: ArrowUp, keys: "Alt+ArrowUp", cat: "RAB", run: () => moveSelected(-1), enabled: hasSel },
  { id: "rab.down", title: "Pindah ke Bawah", short: "Turun", icon: ArrowDown, keys: "Alt+ArrowDown", cat: "RAB", run: () => moveSelected(1), enabled: hasSel },
  { id: "rab.indent", title: "Turunkan Tingkat", short: "Masuk", icon: IndentIncrease, keys: "Alt+Shift+ArrowRight", cat: "RAB", run: () => indentSelected(1), enabled: hasSel },
  { id: "rab.outdent", title: "Naikkan Tingkat", short: "Keluar", icon: IndentDecrease, keys: "Alt+Shift+ArrowLeft", cat: "RAB", run: () => indentSelected(-1), enabled: hasSel },
  { id: "rab.expandAll", title: "Buka Semua Bab", short: "Buka Semua", icon: ChevronsUpDown, cat: "RAB", run: () => setAllCollapsed(false), enabled: hasProject },
  { id: "rab.collapseAll", title: "Lipat Semua Bab", short: "Lipat Semua", icon: ChevronsDownUp, cat: "RAB", run: () => setAllCollapsed(true), enabled: hasProject },
  { id: "rab.goto", title: "Ke Baris Aktif", icon: LocateFixed, keys: "Ctrl+G", cat: "RAB", run: () => { const s = getSel(); if (s) { openPanel("doc.rab"); selectItem(s, true); } else toast("Belum ada baris aktif"); }, enabled: hasSel },
  { id: "rab.find", title: "Cari di RAB", short: "Cari", icon: Search, keys: "Ctrl+F", cat: "RAB", run: () => { openPanel("doc.rab"); setTimeout(() => (document.getElementById("rab-filter") as HTMLInputElement | null)?.focus(), 30); }, enabled: hasProject },
  { id: "rab.paste", title: "Tempel dari Excel", short: "Tempel Excel", icon: ClipboardPaste, cat: "RAB", run: () => {
    openPanel("doc.rab");
    // Sengaja TIDAK membaca clipboard otomatis: tombol ini hanya membuka pratinjau.
    // Baca clipboard terjadi hanya lewat tombol "Baca Clipboard" eksplisit di dalam
    // pratinjau, input manual pada kotak tempel, atau Ctrl+V disengaja pada grid RAB.
    appStore.set({ paste: { id: `manual-${Date.now().toString(36)}`, rows: [], nError: 0, nWarn: 0, nOk: 0, nEmpty: 0, notes: [] } });
  }, enabled: hasProject, tip: "Buka pratinjau tempel Excel — clipboard dibaca hanya lewat tombol Baca Clipboard di dialog (atau Ctrl+V langsung pada tabel RAB)" },
  { id: "rab.rename", title: "Ubah Sel Aktif", short: "Ubah Sel", icon: Pencil, keys: "F2", cat: "RAB", run: () => { openPanel("doc.rab"); const s = getSel(); if (s) startEdit(s, getUi(pkey("col"), "name")); }, enabled: hasSel },
  { id: "vol.addRow", title: "Tambah Baris Volume", short: "Baris Volume", icon: Plus, cat: "Volume", run: () => addVolRow(), enabled: hasSel },
  { id: "ctx.lock", title: "Kunci Konteks Panel Aktif", short: "Kunci Konteks", icon: Lock, keys: "Alt+L", cat: "Tampilan", tip: "Panel aktif berhenti mengikuti pilihan — untuk membandingkan dua pekerjaan",
    run: () => { const f = layoutStore.get().focus; if (f && PANEL_MAP.get(f)?.sync) { toggleLock(f); toast(isLocked(f) ? `${PANEL_MAP.get(f)?.title}: konteks dikunci` : `${PANEL_MAP.get(f)?.title}: kembali mengikuti pilihan`); } else toast("Klik dulu panel yang mengikuti pekerjaan (Properties, Detail AHSP, Rincian Volume, Catatan…)"); },
    checked: () => { const f = layoutStore.get().focus; return !!f && isLocked(f); } },
);
// ---- RAB (Putaran 2) ----
add(
  { id: "rab.duplicate", title: "Duplikat Baris / Kelompok", short: "Duplikat", icon: Copy, cat: "RAB", run: duplicateSel, enabled: hasSel, tip: "Duplikasi baris/kelompok terpilih beserta isi dan ID baru" },
  { id: "rab.moveTo", title: "Pindahkan ke Kelompok…", short: "Pindah ke Bab", icon: Move, cat: "RAB", run: moveToDialog, enabled: hasSel, tip: "Pindahkan seleksi ke akhir kelompok tujuan (antar-bab)" },
  { id: "rab.fillDown", title: "Isi ke Bawah", short: "Isi ke Bawah", icon: Rows3, keys: "Ctrl+D", cat: "RAB", run: () => gridHooks.fillDown?.(), enabled: hasSel, tip: "Isi sel di bawah dari baris pertama seleksi" },
  { id: "rab.expandL1", title: "Perluas sampai Level 1 (Bab & Sub Bab)", icon: ChevronsUpDown, cat: "RAB", run: () => expandThroughLevel(1), tip: "Tampilkan bab dan sub bab saja", enabled: hasProject },
  { id: "rab.expandL2", title: "Perluas sampai Level 2", icon: ChevronsUpDown, cat: "RAB", run: () => expandThroughLevel(2), enabled: hasProject },
  { id: "rab.expandAll2", title: "Perluas Semua Level", icon: ChevronsUpDown, cat: "RAB", run: () => expandThroughLevel(99), enabled: hasProject },
  { id: "view.findReplace", title: "Cari dan Ganti…", short: "Cari & Ganti", icon: Search, keys: "Ctrl+H", cat: "Tampilan", run: openFindReplace, tip: "Cari dan ganti lintas proyek; satu transaksi undo", enabled: hasProject },
  { id: "view.formulabar", title: "Formula Bar", short: "Formula Bar", icon: PanelTop, cat: "Tampilan", run: toggleFormulaBar, checked: () => getUi("rab.formulabar", true), tip: "Tampilkan/sembunyikan formula bar di atas lembar RAB" },
  { id: "view.density", title: "Kepadatan Baris (Compact/Standard/Comfortable)", short: "Kepadatan", icon: Rows3, cat: "Tampilan", run: densityCycle, tip: "Kepadatan baris lembar kerja" },
  { id: "view.zoomIn", title: "Perbesar Lembar", short: "Perbesar", icon: ZoomIn, keys: "Ctrl+=", cat: "Tampilan", run: () => setUi("rab.zoom", Math.min(1.5, Math.round((getUi("rab.zoom", 1) + 0.1) * 10) / 10)), tip: "Perbesar tampilan tabel (Ctrl+roda juga jalan)" },
  { id: "view.zoomOut", title: "Perkecil Lembar", short: "Perkecil", icon: ZoomOut, keys: "Ctrl+-", cat: "Tampilan", run: () => setUi("rab.zoom", Math.max(0.75, Math.round((getUi("rab.zoom", 1) - 0.1) * 10) / 10)) },
  { id: "view.zoomReset", title: "Perbesaran 100%", short: "100%", icon: Check, keys: "Ctrl+0", cat: "Tampilan", run: () => setUi("rab.zoom", 1) },
  { id: "file.export", title: "Ekspor Proyek…", short: "Ekspor Proyek", icon: FileDown, cat: "Berkas", run: () => { if (isDesktop()) { doSave(true); return; } if (exportProjectFile()) toast("Berkas .trnext.json diekspor — format simulasi, bukan .tre3"); else toast("Ekspor gagal: berkas tidak dapat dibuat/diunduh browser — coba lagi"); }, enabled: hasProject, tip: "Unduh salinan proyek sebagai JSON untuk impor ulang" },
  { id: "file.import", title: "Buka Berkas Proyek…", short: "Buka Berkas", icon: FileUp, cat: "Berkas", run: doOpenFile, tip: "Buka berkas proyek .trnext.json dari disk (dialog OS di desktop, pemilih berkas di browser)" },
  { id: "file.duplicate", title: "Duplikasi Proyek", short: "Duplikasi Proyek", icon: Copy, cat: "Berkas", run: () => (duplicateProject() ? toast("Duplikasi proyek terbuka") : undefined), enabled: hasProject },
);

// ---- Panel (buka / fokus) ----
const PKEY: Record<string, string> = { "doc.rab": "Alt+1", "tool.ahsp": "Alt+2", "doc.volume": "Alt+3", "tool.props": "Alt+4", "tool.valid": "Alt+5", "tool.nav": "Alt+6", "tool.db": "Alt+7", "doc.bantuan": "F1" };
PANELS.forEach((p) =>
  add({ id: `open:${p.id}`, title: p.title, short: ({ "doc.kontraktor": "Kontraktor", "doc.pengawas": "Pengawas", "doc.perencana": "Perencana", "doc.paket": "Paket & Kontrak", "doc.siklus": "Siklus Proyek", "doc.database": "Database Harga", "doc.exportStudio": "Workbook & Jilid", "doc.data": "Cadangan Data", "doc.cloud": "Riwayat Versi", "tool.info": "Informasi & Tarif", "doc.bim": "Volume Model", "doc.planning": "Jaringan Kerja", "doc.commercial": "Kendali Biaya", "tool.resources": "Sumber Daya", "tool.bbs": "BBS", "tool.cost": "Biaya Pekerjaan" } as Record<string,string>)[p.id], icon: p.icon, keys: PKEY[p.id], cat: `Panel · ${p.cat}`, tip: p.desc, run: () => openPanel(p.id), enabled: hasProject, checked: () => hasProject() && (p.kind === "doc" ? layoutStore.get().focus === p.id : M.isOpen(getLayout(), p.id)) }),
);
add({ id: "dok.daftar", title: "Dokumen & Laporan", short: "Dokumen & Laporan", icon: Files, cat: "Dokumen", tip: "Tabel seluruh surat, berita acara dan laporan", run: () => bukaDokumen(""), enabled: hasProject, checked: () => layoutStore.get().focus === "doc.dokumen" });
// ---- Siklus proyek: setiap register dan dokumen dapat dicari dari palet perintah ----
REGISTER.forEach((r) => add({ id: `reg:${r.id}`, title: `${r.judul} (${PERAN[r.peran].pendek})`, short: r.judul, icon: ClipboardList, cat: `Siklus · ${PERAN[r.peran].nama}`, tip: r.ket, run: () => bukaRegister(r.id), enabled: hasProject }));
DOKUMEN.forEach((d) => add({ id: `dok:${d.id}`, title: `Dokumen: ${d.judul}`, short: d.judul, icon: FileText, cat: `Dokumen · ${d.fase}`, tip: d.ket, run: () => bukaDokumen(d.id), enabled: hasProject }));
add({ id: "sk.kritis", title: "Kendali Jadwal & Kontrak Kritis", short: "Kontrak Kritis", icon: TrendingUp, cat: "Siklus · Konsultan Pengawas", run: () => bukaKerja("doc.pengawas", "@jadwal"), enabled: hasProject });
add({ id: "sk.termin", title: "Perhitungan Termin", short: "Termin", icon: ClipboardList, cat: "Siklus · Pemilik / PPK", run: () => bukaKerja("doc.paket", "@termin"), enabled: hasProject });
add({ id: "rab.importXlsx", title: "Impor BoQ dari Excel/CSV ke RAB…", short: "Impor Excel", icon: FileSpreadsheet, cat: "RAB", run: importRabFile, enabled: hasProject, tip: "Baca berkas .xlsx/.csv lalu tinjau baris sebelum masuk RAB" });
// ---- Analisis, tender, server ----
add({ id: "an.menu", title: "Analisis Biaya", short: "Analisis Biaya", icon: ChartPie, cat: "Analisis", run: () => undefined, menu: () => ANALYSIS_TABS.map(([id, t]): MenuItem => ({ label: t, run: () => runCmd(`an.${id}`) })), tip: "Pareto, simulasi harga, risiko, TKDN dan eskalasi", enabled: hasProject });
ANALYSIS_TABS.forEach(([id, t], i) =>
  add({ id: `an.${id}`, title: `Analisis: ${t}`, short: t, icon: [ChartPie, SlidersHorizontal, Dices, Flag, TrendingUp][i], cat: "Analisis", run: () => { setUi(pkey("an.tab"), id); openPanel("doc.analisis"); }, enabled: hasProject }),
);
add({ id: "cloud.save", title: "Simpan Versi ke Server…", short: "Simpan Versi", icon: CloudUpload, cat: "Berkas", run: askSaveCloud, enabled: hasProject, tip: "Simpan isi proyek sebagai versi bernama di server" });
// ---- BIM (simulasi) ----
add(
  { id: "bim.closeAll", title: "Tutup Semua Panel BIM", short: "Tutup Panel BIM", icon: X, cat: "BIM", run: () => { closeBimPanels(); toast("Semua panel BIM ditutup — RAB tetap dapat disusun manual"); }, enabled: hasProject },
  { id: "bim.sync", title: "Impor Konektor Revit JSON", short: "Sinkron Revit", icon: RefreshCw, cat: "BIM", run: () => openPanel("doc.bim"), enabled: hasProject },
  { id: "bim.ifc", title: "Impor IFC STEP (metadata)", short: "Impor IFC", icon: Upload, cat: "BIM", run: () => openPanel("doc.bim"), enabled: hasProject },
  { id: "bim.link", title: "Tautkan Model Contoh", short: "Model Contoh", icon: Link2, cat: "BIM", run: () => { linkSampleModel(); openPanel("tool.bim"); }, enabled: () => !!getProject() && !getProject()?.hasModel },
  { id: "bim.rotL", title: "Putar Model ke Kiri", short: "Putar Kiri", icon: RotateCcw, cat: "BIM", run: () => setUi("bim.yaw", (getUi("bim.yaw", -35) - 15 + 360) % 360), enabled: hasProject },
  { id: "bim.rotR", title: "Putar Model ke Kanan", short: "Putar Kanan", icon: RotateCw, cat: "BIM", run: () => setUi("bim.yaw", (getUi("bim.yaw", -35) + 15) % 360), enabled: hasProject },
  { id: "bim.iso", title: "Isolasi Elemen Terkait", short: "Isolasi", icon: Eye, cat: "BIM", run: tgl("bim.iso"), checked: () => getUi("bim.iso", false), enabled: hasProject, tip: "Hanya tampilkan elemen milik pekerjaan aktif" },
  { id: "tl.play", title: "Putar Simulasi 4D", short: "Putar 4D", icon: Play, cat: "Jadwal", run: () => { setUi("tl.on", true); setUi("tl.play", !getUi("tl.play", false)); openPanel("tool.tl"); }, checked: () => getUi("tl.play", false), enabled: hasProject },
  { id: "tl.model", title: "Warnai Model Menurut Jadwal", short: "Status 4D", icon: Box, cat: "Jadwal", run: tgl("tl.on"), checked: () => getUi("tl.on", false), enabled: hasProject },
  { id: "jadwal.kurva", title: "Tampilkan Kurva S", short: "Kurva S", icon: Eye, cat: "Jadwal", run: tgl("jadwal.kurva", true), checked: () => getUi("jadwal.kurva", true), enabled: hasProject },
);
// ---- Laporan ----
add(
  { id: "lap.rab", title: "Laporan RAB", icon: FileSpreadsheet, cat: "Laporan", run: setLap("rab"), enabled: hasProject },
  { id: "lap.rekap", title: "Laporan Rekapitulasi", short: "Rekapitulasi", icon: FileSpreadsheet, cat: "Laporan", run: setLap("rekap"), enabled: hasProject },
  { id: "lap.ahsp", title: "Laporan AHSP", short: "AHSP", icon: FileSpreadsheet, cat: "Laporan", run: setLap("ahsp"), enabled: hasProject },
  { id: "lap.vol", title: "Laporan Backup Volume", short: "Backup Volume", icon: FileSpreadsheet, cat: "Laporan", run: setLap("vol"), enabled: hasProject },
  { id: "lap.need", title: "Laporan Kebutuhan Sumber Daya", short: "Kebutuhan", icon: FileSpreadsheet, cat: "Laporan", run: setLap("need"), enabled: hasProject },
  { id: "lap.print", title: "Cetak / Simpan PDF", short: "Cetak / PDF", icon: Printer, keys: "Ctrl+P", cat: "Laporan", run: printReport, enabled: hasProject },
  { id: "lap.pdf", title: "Simpan PDF", short: "Simpan PDF", icon: FileDown, keys: "Ctrl+Shift+P", cat: "Laporan", run: saveReportPdf, enabled: hasProject },
  { id: "lap.csv", title: "Ekspor ke Excel / Word", short: "Ekspor Excel / Word", icon: Download, cat: "Laporan", run: csvExport, enabled: hasProject },
);
// ---- Workspace & tampilan ----
PRESETS.forEach((p, idx) => add({ id: `ws.${p.id}`, title: `Workspace ${p.name}`, short: p.name, icon: LayoutGrid, keys: idx < 9 ? `Alt+Shift+${idx + 1}` : undefined, cat: "Workspace", tip: p.desc,
  run: () => {
    // Preset O18 lewat jalur yang mengingat susunan per konfigurasi layar; preset lama tetap switchWorkspace.
    if (isPresetO18Id(p.id)) {
      void pakaiPresetO18(p.id).then((r) => { if (!r.ok) toast(r.message); });
      return;
    }
    switchWorkspace(p.id, { hasSchedule: hasSchedule(getProject()) });
  },
  checked: () => layoutStore.get().ws === p.id }));
add(
  { id: "ws.menu", title: "Pilih Workspace", short: "Workspace", icon: LayoutGrid, cat: "Workspace", run: () => undefined, menu: wsMenu, tip: "Ganti susunan panel. Data proyek dan pilihan pekerjaan tidak berubah." },
  { id: "ws.saveAs", title: "Simpan Workspace Sebagai…", short: "Simpan Sebagai", icon: LayoutTemplate, cat: "Workspace", run: saveAsDialog },
  { id: "ws.save", title: "Simpan Workspace", short: "Simpan", icon: Save, cat: "Workspace", run: () => { if (saveWorkspace()) toast("Workspace disimpan"); else saveAsDialog(); } },
  { id: "ws.rename", title: "Ganti Nama Workspace…", short: "Ganti Nama", icon: Pencil, cat: "Workspace", enabled: () => isCustomWs(layoutStore.get().ws),
    run: () => { const s = layoutStore.get(); openDialog({ title: "Ganti Nama Workspace", fields: [{ key: "name", label: "Nama", value: wsName(s) }], okLabel: "Ganti", onOk: (v) => renameWorkspace(s.ws, v.name) }); } },
  { id: "ws.delete", title: "Hapus Workspace Ini…", short: "Hapus", icon: Trash2, cat: "Workspace", enabled: () => isCustomWs(layoutStore.get().ws),
    run: () => { const s = layoutStore.get(); openDialog({ title: "Hapus Workspace", message: `Workspace "${wsName(s)}" akan dihapus. Data proyek tidak terpengaruh.`, danger: true, okLabel: "Hapus", onOk: () => deleteWorkspace(s.ws) }); } },
  { id: "ws.reset", title: "Reset Workspace", short: "Reset", icon: RotateCcw, cat: "Workspace", tip: "Kembalikan susunan workspace ini ke bawaan / versi tersimpan. Data proyek tidak berubah.", run: () => { resetWorkspace(); toast("Workspace direset — data proyek tidak berubah. Gunakan 'Pulihkan layout sebelumnya' untuk membatalkan."); } },
  { id: "ws.prev", title: "Pulihkan Layout Sebelumnya", short: "Pulihkan", icon: History, cat: "Workspace", run: () => { if (!restorePrevLayout()) toast("Tidak ada layout sebelumnya"); }, enabled: () => layoutStore.get().hist.length > 0 },
  { id: "ws.lock", title: "Kunci Layout", icon: Lock, cat: "Workspace", tip: "Mencegah panel tergeser tanpa sengaja", run: () => { const v = !layoutStore.get().locked; layoutStore.set({ locked: v }); toast(v ? "Layout dikunci — panel tidak dapat diseret" : "Kunci layout dilepas"); }, checked: () => layoutStore.get().locked },
  { id: "ws.rescue", title: "Tarik Kembali Panel Hilang", short: "Tarik Panel", icon: Locate, cat: "Workspace", tip: "Mengembalikan floating window ke dalam area kerja", run: () => { rescueFloats(); toast("Floating window dikembalikan ke area kerja"); } },
  { id: "view.panels", title: "Daftar Panel", short: "Panel", icon: FolderTree, cat: "Tampilan", run: () => undefined, menu: panelsMenu, tip: "Buka kembali panel yang tertutup", enabled: hasProject },
  { id: "view.max", title: "Maksimalkan / Restore Panel Aktif", short: "Maksimalkan", icon: Maximize2, keys: "Alt+Shift+Enter", cat: "Tampilan", run: () => toggleMaxPanel(layoutStore.get().focus), checked: () => !!getLayout()?.max, enabled: hasProject },
  { id: "view.ribbon", title: "Ciutkan / Tampilkan Ribbon", short: "Ciutkan Ribbon", icon: PanelTop, keys: "Ctrl+F1", cat: "Tampilan", run: () => layoutStore.set({ ribbonCollapsed: !layoutStore.get().ribbonCollapsed }), checked: () => layoutStore.get().ribbonCollapsed },
  { id: "view.ribbonMode", title: "Ribbon Satu Baris (Ringkas)", short: "Ribbon Ringkas", icon: PanelTop, cat: "Tampilan", tip: "Beralih antara ribbon klasik bertumpuk (bawaan) dan ribbon satu baris ringkas", run: () => layoutStore.set({ ribbonCompact: !(layoutStore.get().ribbonCompact === true), ribbonCollapsed: false }), checked: () => layoutStore.get().ribbonCompact === true },
  { id: "view.palette", title: "Cari Perintah", short: "Cari Perintah", icon: CmdIcon, keys: "Ctrl+K", cat: "Tampilan", run: () => appStore.set({ palette: true }) },
  { id: "help.open", title: "Bantuan & Panduan", short: "Bantuan", icon: BookOpen, cat: "Bantuan", run: () => (hasProject() ? openPanel("doc.bantuan") : toast("Buka proyek terlebih dahulu")) },
  { id: "lisensi.buka", title: "Lisensi & Aktivasi Offline…", short: "Lisensi", icon: KeyRound, cat: "Bantuan", run: () => openPanel("tool.lisensi"), tip: "Status trial 14 hari / lisensi lifetime dan impor berkas lisensi bertanda tangan tanpa internet" },
);

// ---- Navigasi & docking panel lewat keyboard (N1) ----
const activePanelId = () => layoutStore.get().focus ?? "doc.rab";
const activeGroupOf = (pid: string) => M.groupOf(getLayout(), pid);
const focusDomFor = (pid: string | null) => {
  if (!pid) return;
  setTimeout(() => {
    const body = document.querySelector<HTMLElement>(`[data-panel="${pid}"]`);
    const target = body?.querySelector<HTMLElement>(".rab-scroll, input, button, select, textarea, [tabindex='0']") ?? body;
    target?.focus({ preventScroll: true });
  }, 15);
};
add(
  { id: "panel.menu", title: "Menu Panel Aktif (Pindahkan / Pisah / Gabung)", short: "Menu Panel", icon: MoreVertical, keys: "Alt+Shift+M", cat: "Panel · Docking", enabled: hasProject,
    run: () => {
      const f = activePanelId();
      const btn = document.querySelector<HTMLElement>(`[data-panel="${f}"]`)?.closest(".grp")?.querySelector<HTMLButtonElement>("[data-act='menu']");
      if (btn) btn.click();
      else toast("Pilih panel terlebih dahulu");
    } },
  { id: "panel.float", title: "Lepas Panel Aktif Jadi Floating", short: "Float", icon: ExternalLink, keys: "Alt+Shift+F", cat: "Panel · Docking", enabled: hasProject,
    run: () => { if (layoutStore.get().locked) return toast("Layout terkunci"); floatPanel(activePanelId()); } },
  { id: "panel.autohide", title: "Auto-hide Panel Aktif ke Tepi", short: "Auto-hide", icon: Pin, keys: "Alt+Shift+H", cat: "Panel · Docking", enabled: hasProject,
    run: () => { if (layoutStore.get().locked) return toast("Layout terkunci"); autoHide([activePanelId()]); } },
  { id: "panel.close", title: "Tutup Panel Aktif", short: "Tutup Panel", icon: X, keys: "Alt+W", cat: "Panel · Docking", enabled: hasProject,
    run: () => closePanel(activePanelId()) },
  { id: "panel.closeGroup", title: "Tutup Kelompok Tab Aktif", short: "Tutup Kelompok", icon: X, cat: "Panel · Docking", enabled: hasProject,
    run: () => { const g = activeGroupOf(activePanelId()); if (g) closeGroup(g.id); } },
  { id: "panel.moveLeft", title: "Pindahkan Panel Aktif ke Kiri", icon: ArrowLeft, cat: "Panel · Docking", enabled: hasProject,
    run: () => { if (layoutStore.get().locked) return toast("Layout terkunci"); movePanel(activePanelId(), { kind: "root", zone: "left" }); } },
  { id: "panel.moveRight", title: "Pindahkan Panel Aktif ke Kanan", icon: ArrowRight, cat: "Panel · Docking", enabled: hasProject,
    run: () => { if (layoutStore.get().locked) return toast("Layout terkunci"); movePanel(activePanelId(), { kind: "root", zone: "right" }); } },
  { id: "panel.moveTop", title: "Pindahkan Panel Aktif ke Atas", icon: ArrowUp, cat: "Panel · Docking", enabled: hasProject,
    run: () => { if (layoutStore.get().locked) return toast("Layout terkunci"); movePanel(activePanelId(), { kind: "root", zone: "top" }); } },
  { id: "panel.moveBottom", title: "Pindahkan Panel Aktif ke Bawah", icon: ArrowDown, cat: "Panel · Docking", enabled: hasProject,
    run: () => { if (layoutStore.get().locked) return toast("Layout terkunci"); movePanel(activePanelId(), { kind: "root", zone: "bottom" }); } },
  { id: "panel.nextGroup", title: "Fokus ke Kelompok Panel Berikutnya", icon: LayoutGrid, keys: "F6", cat: "Panel · Docking", enabled: hasProject,
    run: () => focusDomFor(focusAdjacentGroup(1)) },
  { id: "panel.prevGroup", title: "Fokus ke Kelompok Panel Sebelumnya", icon: LayoutGrid, keys: "Shift+F6", cat: "Panel · Docking", enabled: hasProject,
    run: () => focusDomFor(focusAdjacentGroup(-1)) },
  { id: "panel.nextTab", title: "Tab Berikutnya di Kelompok Aktif", icon: ArrowRight, keys: "Ctrl+PageDown", cat: "Panel · Docking", enabled: hasProject,
    run: () => focusDomFor(cycleGroupTab(1)) },
  { id: "panel.prevTab", title: "Tab Sebelumnya di Kelompok Aktif", icon: ArrowLeft, keys: "Ctrl+PageUp", cat: "Panel · Docking", enabled: hasProject,
    run: () => focusDomFor(cycleGroupTab(-1)) },
);

// ---- Jendela OS (O15–O17): hanya aktif di desktop Tauri ----
add(
  { id: "window.detachPanel", title: "Lepas Panel Aktif ke Jendela OS", short: "Jendela OS", icon: ExternalLink, cat: "Panel · Docking",
    tip: "Panel dipindah ke jendela Windows independen; kembalikan lewat menu panel atau perintah ini lagi",
    enabled: () => hasProject() && windowO15.available(),
    run: () => {
      const f = layoutStore.get().focus;
      if (!f) return toast("Pilih panel terlebih dahulu");
      void getWindowO12().openPanel(f).then((r) => toast(r.message));
    } },
  { id: "window.detachSheet", title: "Lepas Sheet RAB Aktif ke Jendela OS", short: "Jendela Sheet", icon: ExternalLink, cat: "Panel · Docking",
    tip: "Sheet RAB/Multi-RAB aktif dibuka di jendela Windows independen; jalankan lagi = fokuskan jendela yang sama (tanpa duplikat)",
    enabled: () => hasProject() && windowO15.available(),
    run: () => {
      const p = getProject();
      const id = p ? (p.multiRab?.activeId ?? p.id) : null;
      if (!id) return toast("Tidak ada sheet aktif");
      void getWindowO12().openSheet(id).then((r) => toast(r.message));
    } },
  { id: "window.splitSheet", title: "Pisah Dua Sheet ke Jendela", short: "Split Sheet", icon: Columns3, cat: "Panel · Docking",
    tip: "Sheet aktif tetap di jendela utama, sheet berikutnya dibuka di jendela kedua (fallback: bandingkan di Navigator)",
    enabled: () => hasProject() && windowO15.available() && !!getProject()?.multiRab && listSheets(getProject()!).length >= 2,
    run: () => {
      const p = getProject();
      if (!p?.multiRab) return;
      const a = p.multiRab.activeId;
      const b = listSheets(p).find((s) => s.node.id !== a)?.node.id;
      if (!b) return toast("Butuh minimal dua sheet RAB");
      void getWindowO12().splitSheets(a, b).then((r) => toast(r.message));
    } },
  { id: "window.refreshMonitors", title: "Segarkan Monitor & Tarik Jendela Hilang", short: "Segarkan Monitor", icon: Monitor, cat: "Panel · Docking",
    tip: "Bila monitor dilepas, jendela dipindah ke monitor utama dan layout dijepit ke area",
    enabled: () => windowO15.available(),
    run: () => {
      void getWindowO12().refreshMonitors().then((r) => toast(r.message));
    } },
);

export const COMMANDS = list;
export const CMD = new Map(list.map((c) => [c.id, c]));
export const runCmd = (id: string) => {
  const c = CMD.get(id);
  if (c && (!c.enabled || c.enabled())) c.run();
};
export const pkeyUnused = pkey;
