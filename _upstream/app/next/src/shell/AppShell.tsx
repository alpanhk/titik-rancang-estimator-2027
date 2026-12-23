"use client";
// APPLICATION SHELL — satu jendela utama: title bar, ribbon, area dock, status bar, serta overlay (menu, dialog, palet).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check, ChevronDown, CircleAlert, Clock, Copy, Crosshair, FilePlus2, FileUp, FolderOpen, Info, KeyRound, LayoutGrid, Lock, Minus, RotateCcw, Search, ShieldCheck, Square, Table2, TriangleAlert, X,
} from "lucide-react";
import { summarizeVersionedSync, useVersionedSummary } from "@/adapters/compute";
import { baseName, isDesktop } from "@/adapters/desktop";
import { cls } from "@/core/cls";
import { fmtTime, rp, terbilang } from "@/core/format";
import { isAccessDeniedError, saveIndicator, usePersistState, useStore, type DesktopSaveInfo, type SaveIndicatorResult, type SaveKind } from "@/core/store";
import { SAMPLE_ID } from "@/data/sample";
import { dockHooks, DockView } from "@/docking/DockView";
import * as M from "@/docking/model";
import { totalsFor } from "@/domain/projectModel";
import { modelForProject } from "@/domain/bim";
import { LockBadge } from "@/panels/common";
import type { EditDraft } from "@/panels/rabActions";
import { CMD, COMMANDS, doOpenFile, newProjectDialog, openProjectSafe, runCmd, wsMenu } from "@/registry/commands";
import { PANEL_MAP, PANELS } from "@/registry/meta";
import { renderPanel } from "@/registry/panels";
import { appStore, closeMenu, openDialog, openMenu, toast, type DialogSpec, type MenuItem } from "@/state/app";
import { useLicense } from "@/state/license";
import { statusView } from "@/domain/license/messages";
import { getLayout, hideTimelineIfOpen, layoutStore, openPanel, resetWorkspace, useLayout, wsName } from "@/state/layout";
import { sinkronLayarO18 } from "@/state/presetO18Wiring";
import { windowO12Store } from "@/state/windowO12";
import { PasteReview } from "@/panels/PasteReview";
import { FindReplace } from "@/panels/FindReplace";
import { closeProject, deleteProject, getComputed, getProject, hasSchedule, importProjectFile, overwriteProjectWithLocal, projectPersistConflict, projectStore, reconcileProjectConflict, reloadProjectLatest, reviewProjectConflict, saveProjectConflictCopy, useComputed, useDesktopSave, useProject } from "@/state/project";
import { loadBenchProject, runBench } from "@/state/project";
import { usePUi, useSel, isLocked, selectItem, toggleLock } from "@/state/ui";
import { Ribbon } from "./Ribbon";
import { useWindow12Shell, windowO12MenuItems } from "./windowO12";

dockHooks.badge = (id) => (PANEL_MAP.get(id)?.sync ? <LockBadge id={id} /> : null);
dockHooks.extraMenu = (id) => {
  const items: MenuItem[] = [];
  if (PANEL_MAP.get(id)?.sync) {
    items.push({ sep: true }, { label: isLocked(id) ? "Lepas kunci konteks (ikuti pilihan aktif)" : "Kunci konteks pada pekerjaan aktif", icon: Lock, keys: "Alt+L", run: () => toggleLock(id) });
  }
  const win = windowO12MenuItems(id);
  if (win.length) items.push({ sep: true }, ...win);
  return items;
};
dockHooks.detachOutsideWindow = (panelId) => {
  void import("@/state/windowO12").then(({ getWindowO12 }) => {
    void getWindowO12().openPanel(panelId).then((r) => toast(r.message));
  });
};

const below = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 2 };
};
const KEYMAP = new Map(COMMANDS.filter((c) => c.keys).map((c) => [c.keys as string, c]));
const NATIVE_IN_FIELD = new Set(["Ctrl+Z", "Ctrl+Y", "Ctrl+A", "Ctrl+C", "Ctrl+V", "Ctrl+X", "Ctrl+Delete", "Ctrl+F"]);

function SaveIcon({ kind }: { kind: SaveKind }) {
  if (kind === "saved") return <Check aria-hidden />;
  if (kind === "failed") return <CircleAlert aria-hidden />;
  if (kind === "auto" || kind === "saving") return <Clock aria-hidden />;
  return <TriangleAlert aria-hidden />;
}

function onSaveIndicatorClick(ind: SaveIndicatorResult) {
  const konflik = projectPersistConflict();
  if (konflik) {
    const tinjau = reviewProjectConflict();
    openDialog({
      title: "Konflik Penyimpanan",
      message: `${tinjau?.summary ?? ind.title}\n\nDraf darurat perubahan tab ini: ${konflik.draftKey ?? "GAGAL ditulis"}.`,
      danger: true,
      fields: [
        {
          key: "aksi",
          label: "Tindakan",
          value: tinjau?.canReconcile ? "gabung" : "tinjau",
          options: [
            ["tinjau", "Tinjau perubahan (tanpa mengubah)"],
            ["salin", "Simpan salinan mandiri"],
            ...(tinjau?.canReconcile ? ([["gabung", "Rekonsiliasi otomatis (tidak bertabrakan)"]] as [string, string][]) : []),
            ["muat", "Muat ulang versi terbaru (buang perubahan tab ini)"],
            ["tulis", "Paksa tulis versi tab ini"],
          ],
        },
      ],
      okLabel: "Jalankan",
      onOk: (v) => {
        const aksi = v.aksi;
        if (aksi === "tinjau") {
          const r = reviewProjectConflict();
          openDialog({
            title: "Tinjau Konflik",
            message: r
              ? `${r.summary}\n\nDiubah tab ini: ${r.localChanged.join(", ") || "—"}\nDiubah tab lain: ${r.remoteChanged.join(", ") || "—"}\nBertabrakan: ${r.conflicting.join(", ") || "tidak ada"}`
              : "Konflik sudah tidak ada.",
            onOk: () => undefined,
          });
          return;
        }
        const r =
          aksi === "muat" ? reloadProjectLatest()
          : aksi === "salin" ? saveProjectConflictCopy()
          : aksi === "gabung" ? reconcileProjectConflict()
          : overwriteProjectWithLocal();
        toast(r.message);
      },
    });
    return;
  }
  if (ind.kind === "failed") {
    const desk = isDesktop();
    const denied = isAccessDeniedError(ind.title);
    openDialog({
      title: denied ? "Simpan Gagal — Akses Ditolak" : "Penyimpanan Gagal",
      message: denied
        ? `${ind.title}\n\nPerubahan Anda TIDAK dihapus: draf tetap tersimpan di profil lokal aplikasi. ${
            desk
              ? 'Pilih "Simpan Sebagai…" untuk menulis ke lokasi lain yang dapat ditulis (mis. folder Dokumen). Izin Windows tidak diubah oleh aplikasi.'
              : "Ekspor JSON sebagai cadangan ke lokasi lain."
          }`
        : `${ind.title}\n\nPerubahan tidak dihapus dan draf tetap tersimpan.${desk ? "" : " Bila penyimpanan browser bermasalah, ekspor JSON sebagai cadangan."}`,
      danger: true,
      okLabel: desk ? "Simpan Sebagai…" : "Ekspor JSON Cadangan",
      onOk: () => runCmd(desk ? "file.saveAs" : "file.export"),
    });
    return;
  }
  if (ind.kind === "saved") {
    toast(ind.title);
    return;
  }
  runCmd("file.save");
}

function projectMenu(): MenuItem[] {
  const s = projectStore.get();
  return [
    { head: "Proyek" },
    ...s.order.map((id): MenuItem => {
      const p = s.projects[id];
      return { label: `${p.info.name}${p.sample ? "  (contoh)" : ""}`, checked: id === s.activeId, run: () => openProjectSafe(id) };
    }),
    { sep: true },
    { label: "Proyek baru…", icon: FilePlus2, keys: "Alt+N", run: newProjectDialog },
    { label: "Buka berkas (.trnext.json)…", icon: FileUp, run: doOpenFile },
    { label: "Kelola proyek…", icon: FolderOpen, run: () => appStore.set({ file: true }) },
  ];
}

function QBtn({ id }: { id: string }) {
  const c = CMD.get(id);
  if (!c) return null;
  const I = c.icon;
  return (
    <button className="qbtn" data-cmd={id} disabled={c.enabled ? !c.enabled() : false} title={`${c.title}${c.keys ? ` (${c.keys})` : ""}`} onClick={c.run}>
      <I />
    </button>
  );
}

function TitleBar() {
  const p = useProject();
  const ps = useStore(projectStore, (s) => s);
  const ls = useStore(layoutStore, (s) => s);
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const on = () => setFs(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const dirty = p ? (ps.dirty[p.id] ?? 0) : 0;
  const persist = usePersistState(projectStore);
  const deskEntry = useDesktopSave(p?.id ?? null);
  const desk = isDesktop();
  const deskPath = p ? (deskEntry?.path ?? ps.filePaths?.[p.id]) : undefined;
  const deskInfo: DesktopSaveInfo | null = desk
    ? {
        status: deskEntry?.status ?? (deskPath && dirty === 0 ? "ok" : "idle"),
        path: deskPath,
        fileName: deskPath ? baseName(deskPath) : undefined,
        atLabel: deskEntry?.at ? fmtTime(deskEntry.at) : p && ps.savedAt[p.id] ? fmtTime(ps.savedAt[p.id]) : undefined,
        rev: deskEntry?.rev,
        sha256: deskEntry?.sha256,
        error: deskEntry?.error,
      }
    : null;
  const ind = saveIndicator(dirty, persist, p && ps.savedAt[p.id] ? fmtTime(ps.savedAt[p.id]) : null, deskInfo);
  const closeMsg =
    ind.tone === "err"
      ? `Penyimpanan terakhir GAGAL${deskEntry?.error ?? persist.error ? ` (${deskEntry?.error ?? persist.error})` : ""}.${dirty > 0 ? ` Ada ${dirty} perubahan yang belum tersimpan.` : ""} Simpan ulang atau ekspor cadangan sebelum menutup proyek.`
      : desk
        ? `Ada ${dirty} perubahan yang belum ditulis ke berkas .trnext.json di disk. Draf sementara tetap tersimpan di profil lokal aplikasi dan akan muncul lagi saat proyek dibuka.`
        : persist.status === "ok"
          ? `Ada ${dirty} perubahan yang belum ditandai tersimpan. Perubahan tetap aman di penyimpanan lokal dan akan muncul lagi saat proyek dibuka.`
          : `Ada perubahan yang belum tertulis terverifikasi ke penyimpanan lokal${dirty > 0 ? ` (${dirty} perubahan belum ditandai tersimpan)` : ""}. Penulisan draf masih berjalan; perubahan yang belum tertulis dapat hilang bila tab ditutup paksa.`;
  return (
    <div className="titlebar">
      <div className="brand" title="Titik Rancang Estimator NEXT — Workspace Estimasi RAB & AHSP">
        <span className="dot" />
        <b>TITIK RANCANG</b>
        <span className="sub">Estimator NEXT</span>
      </div>
      <div className="qat">
        <QBtn id="file.save" />
        <QBtn id="edit.undo" />
        <QBtn id="edit.redo" />
        <QBtn id="file.new" />
      </div>
      <button className="tb-proj" data-act="project-menu" title="Proyek aktif — klik untuk berpindah proyek atau membuat proyek baru" onClick={(e) => openMenu(below(e.currentTarget), projectMenu())}>
        <span>{p ? p.info.name : "Belum ada proyek terbuka"}</span>
        {p?.sample && <em className="tb-badge">CONTOH</em>}
        <ChevronDown />
      </button>
      {p && (
        <button type="button" className={cls("tb-state", ind.tone, ind.tone !== "ok" && "dirty")} data-save-kind={ind.kind} title={ind.title} onClick={() => onSaveIndicatorClick(ind)}>
          <SaveIcon kind={ind.kind} />
          <span>{ind.short}</span>
        </button>
      )}
      <button className="tb-search" data-act="palette" title="Cari perintah, panel atau pekerjaan (Ctrl+K atau Alt+Q)" onClick={() => appStore.set({ palette: true })}>
        <Search />
        <span>Cari perintah, panel, pekerjaan…</span>
        <kbd>Ctrl+K</kbd>
      </button>
      <span className="grow" />
      {typeof window !== "undefined" && window.location.search.includes("o15=") && (
        <button
          type="button"
          className="tb-ws"
          data-act="redock-main"
          title="Kembalikan jendela independen ini (Re-Dock) ke Jendela Utama tanpa kehilangan perubahan"
          onClick={() => {
            window.close();
          }}
        >
          <RotateCcw />
          <span>Re-Dock ke Utama</span>
        </button>
      )}
      <button className="tb-ws" data-act="ws-menu" title="Workspace: susunan panel. Berganti workspace tidak mengubah data proyek." onClick={(e) => openMenu(below(e.currentTarget), wsMenu())}>
        <LayoutGrid />
        <span>{wsName(ls)}</span>
        <ChevronDown />
      </button>
      <div className="winctl">
        {!desk && (
          <>
            <button disabled title="Minimize — ditangani jendela Windows pada versi desktop (tidak tersedia di simulasi browser)">
              <Minus />
            </button>
            <button
              title={fs ? "Restore (keluar layar penuh)" : "Maximize (layar penuh)"}
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void document.documentElement.requestFullscreen().catch(() => undefined);
              }}
            >
              {fs ? <Copy /> : <Square />}
            </button>
          </>
        )}
        <button className="close" title="Tutup proyek (kembali ke daftar proyek)" onClick={() => (p ? (dirty > 0 || ind.tone === "err" || persist.status !== "ok" ? openDialog({ title: "Tutup Proyek", message: closeMsg, okLabel: "Tutup Proyek", onOk: closeProject }) : closeProject()) : undefined)}>
          <X />
        </button>
      </div>
    </div>
  );
}

function LicenseChip() {
  const lic = useLicense();
  // checkedAt 0 = init belum selesai: jangan tampilkan status error palsu.
  const loading = lic.checkedAt === 0;
  const view = loading ? null : statusView(lic);
  return (
    <button
      type="button"
      className={cls("sb link", view?.tone === "ok" ? "ok" : view && (view.tone === "warn" || view.tone === "err") ? "warn" : undefined)}
      data-sb="license"
      title={view?.detail ?? "Memuat status lisensi dari perangkat ini"}
      onClick={() => runCmd("lisensi.buka")}
    >
      <KeyRound />
      {view?.badge ?? "Lisensi…"}
    </button>
  );
}

function StatusBar() {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const ps = useStore(projectStore, (s) => s);
  const msg = useStore(appStore, (s) => s.msg);
  const locked = useStore(layoutStore, (s) => s.locked);
  const layout = useLayout();
  const [edit] = usePUi<EditDraft | null>("edit", null);
  const persist = usePersistState(projectStore);
  const deskEntry = useDesktopSave(p?.id ?? null);
  const ver = useVersionedSummary(p);
  if (!p || !c) return <div className="statusbar"><span className="sb">Belum ada proyek terbuka</span><span className="grow" />{msg && <span className="sb msg">{msg.text}</span>}<span className="grow" /><LicenseChip /><span className="sb">Titik Rancang Estimator NEXT</span></div>;
  const dirty = ps.dirty[p.id] ?? 0;
  const desk = isDesktop();
  const deskPath = deskEntry?.path ?? ps.filePaths?.[p.id];
  const deskInfo: DesktopSaveInfo | null = desk
    ? {
        status: deskEntry?.status ?? (deskPath && dirty === 0 ? "ok" : "idle"),
        path: deskPath,
        fileName: deskPath ? baseName(deskPath) : undefined,
        atLabel: deskEntry?.at ? fmtTime(deskEntry.at) : ps.savedAt[p.id] ? fmtTime(ps.savedAt[p.id]) : undefined,
        rev: deskEntry?.rev,
        sha256: deskEntry?.sha256,
        error: deskEntry?.error,
      }
    : null;
  const ind = saveIndicator(dirty, persist, ps.savedAt[p.id] ? fmtTime(ps.savedAt[p.id]) : null, deskInfo);
  const row = sel ? c.byId.get(sel) : null;
  const nE = c.issues.filter((i) => i.sev === "error").length;
  const nW = c.issues.filter((i) => i.sev === "warn").length;
  const bimOpen = M.openPanels(layout).some((id) => PANEL_MAP.get(id)?.bim);
  const isMax = !!layout.max || layout.floats.some((f) => f.max);
  const sum = ver.status === "ok" ? ver.summary : null;
  const verMsg = ver.status === "rejected" || ver.status === "unavailable" || ver.status === "error" ? ver.message : "";
  return (
    <div className="statusbar">
      <button type="button" className={cls("sb link save-ind", ind.tone)} data-sb="save" data-save-kind={ind.kind} title={ind.title} onClick={() => onSaveIndicatorClick(ind)}>
        <SaveIcon kind={ind.kind} />
        <span>{ind.label}</span>
      </button>
      {row && (
        <button className="sb link grow-s" data-sb="active" title="Pekerjaan aktif — klik untuk menuju barisnya di RAB (Ctrl+G)" onClick={() => runCmd("rab.goto")}>
          <Crosshair />
          <b>{row.path}</b>
          <span>{row.name || "(tanpa uraian)"}</span>
        </button>
      )}
      <span className="sb">{c.nItems} pekerjaan</span>
      <button className={cls("sb link", nE ? "err" : nW ? "warn" : "ok")} data-sb="valid" title="Status validasi — klik untuk membuka panel Validasi" onClick={() => openPanel("tool.valid")}>
        {nE ? <CircleAlert /> : nW ? <TriangleAlert /> : <ShieldCheck />}
        {nE || nW ? `${nE} galat RAB lokal · ${nW} peringatan` : "Validasi RAB lokal bersih"}
      </button>
      {bimOpen && (
        <span className="sb" title="Tidak ada koneksi Revit/IFC asli pada prototipe ini">
          Model: {p.hasModel ? `simulasi · ${modelForProject(p).length} elemen` : "tidak ditautkan"}
        </span>
      )}
      {edit && (
        <button
          className={cls("sb link draft", edit.error && "err")}
          title={edit.error ? `Draf bermasalah: ${edit.error} — klik untuk menuju sel` : "Draf sel belum dikonfirmasi — klik untuk kembali ke sel"}
          onClick={() => {
            openPanel("doc.rab");
            selectItem(edit.id, true);
            setTimeout(() => (document.querySelector(".cell-ed") as HTMLElement | null)?.focus({ preventScroll: true }), 20);
          }}
        >
          {edit.error ? `Draf galat: ${edit.error}` : "Draf sel belum dikonfirmasi"}
        </button>
      )}
      <span className="grow" />
      {msg && (
        <span className="sb msg" title={msg.text}>
          <Info />
          {msg.text}
        </span>
      )}
      {locked && (
        <button className="sb link warn" onClick={() => runCmd("ws.lock")} title="Klik untuk melepas kunci layout">
          <Lock /> Layout terkunci
        </button>
      )}
      {isMax && (
        <button className="sb link" onClick={() => runCmd("view.max")} title="Alt+Shift+Enter">
          Panel dimaksimalkan — klik untuk restore
        </button>
      )}
      <LicenseChip />
      <span className="sb" data-sb="engine" title={ver.modeLabel}>
        {ver.modeLabel}
      </span>
      {sum ? (
        <>
          <span className="sb opt" data-sb="rap" title="Biaya langsung kanonis (dasar RAP) via mesin berversi">
            RAP <b>Rp {rp(sum.rap)}</b>
          </span>
          <span className={cls("sb opt", p.multiRab && "multi-hide")} data-sb="total-basis" title={`Total sebelum pembulatan: Jumlah sebelum pajak Rp ${rp(sum.a)} + PPN ${sum.ppnRate}% Rp ${rp(sum.pajak)}`}>
            Sebelum pembulatan <b>Rp {rp(sum.totalAkhir)}</b>
          </span>
          <span className={cls("sb opt", p.multiRab && "multi-hide")} data-sb="pembulatan" title="Selisih pembulatan kanonis (total resmi \u2212 dasar); kelipatan mengikuti pengaturan proyek, bukan pembulatan per baris">
            Pembulatan <b>Rp {rp(sum.pembulatan)}</b>
          </span>
          {p.multiRab && (
            <button type="button" className="sb link" data-sb="project-total" title="Nilai kontrak seluruh gedung setelah PPN dan pembulatan — klik untuk Rekapitulasi" onClick={() => openPanel("doc.rekap")}>
              Seluruh proyek <b>Rp {rp(totalsFor(p).rounded)}</b>
            </button>
          )}
          <span className="sb total" data-sb="total" title={`Total resmi setelah pembulatan \u00b7 Terbilang: ${terbilang(sum.bulat)}`}>
            {p.multiRab ? "RAB aktif" : "Total akhir"} <b>Rp {rp(sum.bulat)}</b>
          </span>
        </>
      ) : (
        <span className="sb err" data-sb="total-unavailable" title={ver.status === "loading" ? "Menghitung via invoke next_compute…" : verMsg}>
          {ver.status === "loading" ? "Menghitung…" : ver.status === "rejected" ? `Total ditolak (${verMsg.split(":")[0]})` : "Total: mesin desktop belum tersedia"}
        </span>
      )}
    </div>
  );
}

function ContextMenu() {
  const m = useStore(appStore, (s) => s.menu);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!m || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(m.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(m.y, window.innerHeight - r.height - 4)) });
  }, [m]);
  useEffect(() => {
    if (!m) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    let viaEsc = false;
    const items = () => Array.from(node?.querySelectorAll<HTMLButtonElement>(".mi:not(:disabled)") ?? []);
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeMenu();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        viaEsc = true;
        closeMenu();
        return;
      }
      const list = items();
      if (!list.length) return;
      const cur = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        list[(cur + 1 + list.length) % list.length].focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        list[(cur <= 0 ? list.length : cur) - 1].focus();
      } else if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        list[0].focus();
      } else if (e.key === "End") {
        e.preventDefault();
        e.stopPropagation();
        list[list.length - 1].focus();
      }
    };
    const any = () => closeMenu();
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", any);
    window.addEventListener("blur", any);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", any);
      window.removeEventListener("blur", any);
      if (viaEsc && prev && prev.isConnected && !node?.contains(prev)) prev.focus({ preventScroll: true });
    };
  }, [m]);
  if (!m) return null;
  return (
    <div ref={ref} role="menu" className="ctx-menu" style={{ left: pos?.x ?? m.x, top: pos?.y ?? m.y, visibility: pos ? "visible" : "hidden" }}>
      {m.items.map((it, i) =>
        it.sep ? (
          <div key={i} role="separator" className="mi-sep" />
        ) : it.head ? (
          <div key={i} className="mi-head">
            {it.head}
          </div>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={cls("mi", it.danger && "danger")}
            disabled={it.disabled}
            onClick={() => {
              closeMenu();
              it.run?.();
            }}
          >
            <span className="mi-ico">{it.checked ? <Check /> : it.icon ? <it.icon /> : null}</span>
            <span className="mi-l">{it.label}</span>
            {it.keys && <kbd>{it.keys}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}

function DialogInner({ d }: { d: DialogSpec }) {
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries((d.fields ?? []).map((f) => [f.key, f.value])));
  const formRef = useRef<HTMLFormElement>(null);
  const close = () => appStore.set({ dialog: null });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    formRef.current?.querySelector<HTMLElement>("input:not(:disabled), [data-act='dlg-ok']")?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === "Tab" && formRef.current) {
        const focusables = Array.from(formRef.current.querySelectorAll<HTMLElement>("input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex='-1'])"));
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (prev && prev.isConnected) setTimeout(() => { if (document.activeElement === document.body) prev.focus({ preventScroll: true }); }, 0);
    };
  }, []);
  return (
    <div className="dlg-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <form
        ref={formRef}
        className="dlg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dlg-title"
        onSubmit={(e) => {
          e.preventDefault();
          close();
          d.onOk(vals);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") close();
        }}
      >
        <div className="dlg-h" id="dlg-title">{d.title}</div>
        {d.message && <p>{d.message}</p>}
        {d.fields?.map((f) => (
          <label key={f.key}>
            <span>{f.label}</span>
            {f.options ? (
              <select value={vals[f.key]} data-field={f.key} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
                {f.options.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            ) : (
              <input data-field={f.key} value={vals[f.key]} placeholder={f.placeholder} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })} />
            )}
          </label>
        ))}
        <div className="dlg-act">
          <button type="button" className="btn" onClick={close}>
            Batal
          </button>
          <button type="submit" className={cls("btn primary", d.danger && "danger")} data-act="dlg-ok">
            {d.okLabel ?? "OK"}
          </button>
        </div>
      </form>
    </div>
  );
}
function Dialog() {
  const d = useStore(appStore, (s) => s.dialog);
  return d ? <DialogInner key={d.title} d={d} /> : null;
}

interface PalItem {
  key: string;
  title: string;
  sub: string;
  keys?: string;
  icon: typeof Table2;
  run: () => void;
}
const PALETTE_PINNED = [
  "rab.addItem", "rab.addBab", "rab.paste", "file.save", "rab.find", "view.findReplace",
  "edit.undo", "open:tool.ahsp", "open:doc.volume", "open:tool.db", "open:tool.valid",
  "file.new", "ws.estimasi", "ws.bim",
];
function PaletteInner() {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const palRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const viaEsc = useRef(false);
  const close = (esc = false) => { viaEsc.current = esc; appStore.set({ palette: false }); };
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    inputRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === "Tab" && palRef.current) {
        const focusables = Array.from(palRef.current.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex='-1'])"));
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (viaEsc.current && prev && prev.isConnected) setTimeout(() => prev.focus({ preventScroll: true }), 0);
    };
  }, []);
  const items = useMemo(() => {
    const ql = q.trim().toLowerCase();
    const eligible = COMMANDS.filter((c) => !c.menu && (!c.enabled || c.enabled()));
    const picked = ql
      ? eligible.filter((c) => c.title.toLowerCase().includes(ql) || c.cat.toLowerCase().includes(ql) || (c.short ?? "").toLowerCase().includes(ql)).slice(0, 40)
      : [
          ...PALETTE_PINNED.map((id) => eligible.find((c) => c.id === id)).filter((c): c is (typeof eligible)[number] => !!c),
          ...eligible.filter((c) => !PALETTE_PINNED.includes(c.id) && c.id !== "file.reset"),
        ].slice(0, 14);
    const out: PalItem[] = picked
      .map((c) => ({ key: c.id, title: c.title, sub: c.cat, keys: c.keys, icon: c.icon, run: c.run }));
    const c = getComputed();
    if (c && ql.length >= 2)
      c.rows
        .filter((r) => r.name.toLowerCase().includes(ql) || r.path.toLowerCase() === ql || r.ahsp.toLowerCase() === ql)
        .slice(0, 14)
        .forEach((r) =>
          out.push({
            key: r.id,
            title: `${r.path}  ${r.name}`,
            sub: r.type === "group" ? "Bab / sub bab" : "Pekerjaan",
            icon: Table2,
            run: () => {
              openPanel("doc.rab");
              selectItem(r.id, true);
            },
          }),
        );
    return out;
  }, [q]);
  const cur = Math.min(idx, Math.max(0, items.length - 1));
  useEffect(() => {
    listRef.current?.querySelector(".pal-i.on")?.scrollIntoView({ block: "nearest" });
  }, [cur]);
  const run = (it?: PalItem) => {
    if (!it) return;
    close();
    it.run();
  };
  return (
    <div className="dlg-back top" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={palRef} className="palette" role="dialog" aria-modal="true" aria-label="Palet perintah">
        <div className="pal-in">
          <Search />
          <input
            ref={inputRef}
            value={q}
            placeholder="Ketik nama perintah, panel, workspace, atau uraian pekerjaan…"
            onChange={(e) => {
              setQ(e.target.value);
              setIdx(0);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") close(true);
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setIdx(Math.min(items.length - 1, cur + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setIdx(Math.max(0, cur - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                run(items[cur]);
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="pal-list" ref={listRef}>
          {items.map((it, i) => (
            <button key={it.key} className={cls("pal-i", i === cur && "on")} onPointerMove={() => i !== cur && setIdx(i)} onClick={() => run(it)}>
              <it.icon />
              <span className="pal-t">{it.title}</span>
              <span className="pal-s">{it.sub}</span>
              {it.keys && <kbd>{it.keys}</kbd>}
            </button>
          ))}
          {!items.length && <div className="pal-none">Tidak ada hasil untuk &quot;{q}&quot;</div>}
        </div>
      </div>
    </div>
  );
}
function Palette() {
  const open = useStore(appStore, (s) => s.palette);
  return open ? <PaletteInner /> : null;
}

function ProjectList({ onPick }: { onPick?: () => void }) {
  const ps = useStore(projectStore, (s) => s);
  return (
    <div className="plist">
      {ps.order.map((id) => {
        const p = ps.projects[id];
        if (!p) return null;
        const nItems = p.items.filter((i) => i.type === "item").length;
        const ver = isDesktop() ? null : summarizeVersionedSync(p);
        const totalTxt = ver?.status === "ok" ? `Rp ${rp(ver.summary.bulat)}` : isDesktop() ? "via next_compute (desktop)" : "total tidak tersedia";
        return (
          <div key={id} className={cls("pitem", id === ps.activeId && "on")}>
            <button
              className="pmain"
              data-project={id}
              onClick={() => {
                openProjectSafe(id);
                onPick?.();
              }}
            >
              <b>{p.info.name}</b>
              <span>
                {nItems} pekerjaan · {totalTxt} {p.sample ? "· proyek contoh" : ""} {p.info.lokasi ? `· ${p.info.lokasi}` : ""}
              </span>
            </button>
            {!p.sample && id !== "P-KOSONG" && (
              <button className="xbtn" title="Hapus proyek ini dari browser" onClick={() => openDialog({ title: "Hapus Proyek", message: `Proyek "${p.info.name}" akan dihapus dari penyimpanan lokal.`, danger: true, okLabel: "Hapus", onOk: () => deleteProject(id) })}>
                <X />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const FILE_CMDS = ["file.new", "file.duplicate", "file.save", "file.saveAs", "file.import", "file.export", "file.close", "-", "lap.csv", "lap.print", "-", "help.open", "file.reset"];
function FileMenu() {
  const open = useStore(appStore, (s) => s.file);
  useStore(projectStore, (s) => s.activeId);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => appStore.set({ file: false });
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const node = ref.current;
    let viaEsc = false;
    const btns = () => Array.from(node?.querySelectorAll<HTMLButtonElement>(".mi:not(:disabled)") ?? []);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); viaEsc = true; close(); return; }
      const list = btns();
      if (!list.length) return;
      const cur = list.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown") { e.preventDefault(); list[(cur + 1 + list.length) % list.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); list[(cur <= 0 ? list.length : cur) - 1].focus(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (viaEsc && prev && prev.isConnected) setTimeout(() => prev.focus({ preventScroll: true }), 0);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="dlg-back file" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div ref={ref} className="filemenu" role="dialog" aria-modal="true" aria-label="Menu Berkas">
        <div className="fm-col">
          <div className="fm-h">Berkas</div>
          {FILE_CMDS.map((id, i) => {
            const c = CMD.get(id);
            if (!c) return <div key={i} className="mi-sep" />;
            return (
              <button
                key={id}
                className="mi"
                data-cmd={id}
                disabled={c.enabled ? !c.enabled() : false}
                onClick={() => {
                  close();
                  c.run();
                }}
              >
                <span className="mi-ico">
                  <c.icon />
                </span>
                <span className="mi-l">{c.title}</span>
                {c.keys && <kbd>{c.keys}</kbd>}
              </button>
            );
          })}
        </div>
        <div className="fm-col wide">
          <div className="fm-h">{isDesktop() ? "Daftar proyek (sesi & profil lokal)" : "Proyek di browser ini"}</div>
          <ProjectList onPick={close} />
          <div className="muted small">
            {isDesktop()
              ? "Mode desktop offline: tekan Ctrl+S untuk menulis berkas .trnext.json secara atomik (tulis sementara sefolder, sinkronisasi disk, lalu verifikasi baca-balik SHA-256). Skema berkas: 6 proyek tunggal, 7 Multi-RAB — shell desktop harus mendukung skema yang dibuka. Ini belum .tre3 produksi (tahap N4)."
              : "Proyek tersimpan lokal di browser ini (localStorage) — periksa indikator simpan; bila gagal/kuota penuh, gunakan Ekspor Proyek (JSON) sebagai cadangan berkas offline dan Impor Proyek untuk memulihkannya. Pada versi desktop, proyek disimpan sebagai berkas .trnext.json di disk."}
          </div>
        </div>
      </div>
    </div>
  );
}

function StartScreen() {
  return (
    <div className="start">
      <div className="start-box">
        <div className="start-h">
          <span className="dot" />
          <b>TITIK RANCANG</b> Estimator NEXT
        </div>
        <div className="start-cols">
          <div>
            <div className="fm-h">Mulai</div>
            <button className="btn primary big" data-act="start-new" onClick={newProjectDialog}>
              <FilePlus2 /> Proyek Baru…
            </button>
            <button className="btn big" data-act="start-open-file" onClick={doOpenFile}>
              <FileUp /> Buka berkas (.trnext.json)…
            </button>
            <button className="btn big" onClick={() => openProjectSafe(SAMPLE_ID)}>
              <FolderOpen /> Buka proyek contoh
            </button>
            <button className="btn big" onClick={() => openProjectSafe("P-KOSONG")}>
              <Table2 /> Buka proyek kosong
            </button>
            <p className="muted small">Proyek baru langsung dibuka pada lembar RAB. Model BIM tidak wajib.</p>
          </div>
          <div className="wide">
            <div className="fm-h">Proyek</div>
            <ProjectList />
          </div>
        </div>
      </div>
    </div>
  );
}

function EmptyDock() {
  return (
    <div className="empty fill">
      <div className="empty-t">Semua panel sedang tertutup</div>
      <div className="empty-b">
        Tidak ada data yang hilang — panel hanya tampilan.
        <div className="acts">
          <button className="btn primary" onClick={() => openPanel("doc.rab")}>
            <Table2 /> Buka RAB
          </button>
          <button className="btn" onClick={resetWorkspace}>
            <RotateCcw /> Reset workspace
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AppShell() {
  const p = useProject();
  useWindow12Shell();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const st = appStore.get();
      if (st.dialog || st.palette || st.paste || st.findReplace || st.menu) return;
      const parts: string[] = [];
      if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
      if (e.altKey) parts.push("Alt");
      if (e.shiftKey) parts.push("Shift");
      const k = /^Digit[1-9]$/.test(e.code) ? e.code.slice(5) : e.key.length === 1 ? e.key.toUpperCase() : e.key;
      if (k === "Control" || k === "Alt" || k === "Shift" || k === "Meta") return;
      const combo = [...parts, k].join("+");
      if (k === "Escape") {
        if (st.file) appStore.set({ file: false });
        else if (layoutStore.get().flyout) layoutStore.set({ flyout: null });
        return;
      }
      if (combo === "Alt+Q") {
        e.preventDefault();
        appStore.set({ palette: true });
        return;
      }
      const t = e.target as HTMLElement | null;
      const inField = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (inField && ((!e.ctrlKey && !e.metaKey && !e.altKey && !/^F\d+$/.test(k)) || NATIVE_IN_FIELD.has(combo))) return;
      const cmd = KEYMAP.get(combo);
      if (!cmd) return;
      e.preventDefault();
      if (!cmd.enabled || cmd.enabled()) cmd.run();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  useEffect(() => {
    document.title = p ? `${p.info.name} — Titik Rancang Estimator NEXT` : "Titik Rancang Estimator NEXT";
  }, [p]);
  // Integrasi O18 (A12): sinkronkan konfigurasi layar saat shell siap, resize, dan monitor berubah.
  useEffect(() => {
    sinkronLayarO18();
    const on = () => sinkronLayarO18();
    window.addEventListener("resize", on);
    const buang = windowO12Store.subscribe(on);
    return () => {
      window.removeEventListener("resize", on);
      buang();
    };
  }, []);
  // Bangku simpan / peringatan sebelum tutup saat ada perubahan
  useEffect(() => {
    const on = (e: BeforeUnloadEvent) => {
      const s = projectStore.get();
      const dirty = s.activeId ? (s.dirty[s.activeId] ?? 0) : 0;
      // Listener flush pada store terdaftar lebih dulu, jadi status di sini sudah
      // mencerminkan percobaan penulisan terakhir pada beforeunload ini.
      const persist = projectStore.persistState();
      if (persist.conflict) {
        e.preventDefault();
        e.returnValue = "Konflik penyimpanan: tab lain menyimpan revisi lebih baru. Perubahan tab ini ada di draf darurat, tetapi belum tersimpan ke proyek. Ekspor proyek (JSON) sebelum menutup.";
        return e.returnValue;
      }
      if (persist.status === "failed") {
        e.preventDefault();
        e.returnValue = "Penyimpanan browser gagal — perubahan belum aman. Ekspor proyek (JSON) sebagai cadangan sebelum menutup.";
        return e.returnValue;
      }
      if (dirty > 0 || persist.status === "pending") {
        e.preventDefault();
        e.returnValue = "Ada perubahan yang belum ditandai tersimpan.";
        return e.returnValue;
      }
    };
    window.addEventListener("beforeunload", on);
    return () => window.removeEventListener("beforeunload", on);
  }, []);
  // Penghitung benchmark tanpa mengganggu operasi normal: buka dengan ?bench=N
  useEffect(() => {
    const n = Number(new URLSearchParams(window.location.search).get("bench"));
    if (!n || !Number.isFinite(n)) return;
    setTimeout(() => {
      if (new URLSearchParams(window.location.search).get("load") === "1") loadBenchProject(n);
      const r = runBench(n);
      const div = document.createElement("div");
      div.id = "bench-report";
      div.style.display = "none";
      div.dataset.items = String(r.items);
      div.dataset.build = String(r.buildMs);
      div.dataset.first = String(r.firstComputeMs);
      div.dataset.recompute = String(r.recomputeMs);
      div.dataset.kb = String(r.sizeKB);
      document.body.appendChild(div);
    }, 80);
  }, []);
  // Impor berkas proyek simulasi (dipicu dari File › Impor Proyek)
  useEffect(() => {
    const input = document.getElementById("tr-import-file") as HTMLInputElement | null;
    if (!input) return;
    const on = async () => {
      const f = input.files?.[0];
      input.value = "";
      if (!f) return;
      const res = await importProjectFile(f);
      toast(res.ok ? res.message : `Impor gagal: ${res.message}`);
      if (res.ok) {
        if (!hasSchedule(getProject())) hideTimelineIfOpen();
        openPanel("doc.rab");
      }
    };
    input.addEventListener("change", on);
    return () => input.removeEventListener("change", on);
  }, []);
  void getLayout;
  return (
    <div className="app" onContextMenu={(e) => !(e.target as HTMLElement).closest("input, textarea") && e.preventDefault()}>
      <TitleBar />
      <Ribbon />
      <div className="work">{p ? <DockView render={renderPanel} empty={<EmptyDock />} /> : <StartScreen />}</div>
      <StatusBar />
      <FileMenu />
      <ContextMenu />
      <Dialog />
      <Palette />
      <PasteReview />
      <FindReplace />
      <input id="tr-import-file" type="file" accept=".json,application/json" hidden />
    </div>
  );
}
export const PANEL_COUNT = PANELS.length;
