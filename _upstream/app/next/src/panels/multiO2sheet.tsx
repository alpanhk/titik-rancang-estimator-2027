"use client";
// Strip tab sheet ringkas Multi RAB (A2/O14) yang tetap tinggal di area grid.
// Pohon dan perintah node pindah ke Navigator Proyek; di sini hanya tab sheet
// independen: pilih, tutup, tab berikutnya, plus pintu ke Navigator dan alat.
import { useCallback, useMemo } from "react";
import { FolderTree, Wrench, X } from "lucide-react";
import { cls } from "@/core/cls";
import { useStore } from "@/core/store";
import type { Project } from "@/domain/types";
import { windowO15 } from "@/adapters/windowO15";
import { openMenu, toast } from "@/state/app";
import { openPanelAccess, panelPlacement, togglePanelAccess, useLayoutState } from "@/state/layout";
import { getWindowO12, windowO12Store, type WindowO12Record } from "@/state/windowO12";
import { usePUi } from "@/state/ui";
import { windowTabMenu } from "@/shell/windowO12actions";
import { buildTreeRows, nextTabId, rabNodesInOrder, tabsModel } from "./multiO2model";
import { MultiTabs, type TabView, type TabWindowInfo } from "./multiO2views";
import { multiOf, type MultiApi } from "./multiO2host";
import { MULTI_NAV_PANEL_ID, multiNavDock } from "./multiO2nav";

export interface MultiSheetBarProps {
  p: Project;
  api: MultiApi;
  /** Navigator sedang terbuka (drawer dokumen atau panel dock). */
  navOpen?: boolean;
  onNavigator?: () => void;
  /** Panel alat Multi RAB sedang terbuka. */
  toolsOpen?: boolean;
  onTools?: () => void;
  onClose?: () => void;
}

/** Daftar kosong stabil agar selector store tidak membuat snapshot baru tiap render. */
const EMPTY_WINDOWS: WindowO12Record[] = [];

export function MultiSheetBarHost({ p, api, navOpen, onNavigator, toolsOpen, onTools, onClose }: MultiSheetBarProps) {
  const mr = multiOf(p);
  const [openTabs, setOpenTabs] = usePUi<Record<string, true>>("multi.tabs", {});
  const sheets = useMemo(() => (mr ? api.listSheets(p) : []), [p, api, mr]);
  const rows = useMemo(() => buildTreeRows(mr?.nodes ?? []), [mr?.nodes]);
  const allSheetIds = useMemo(() => rabNodesInOrder(rows).map((r) => r.node.id), [rows]);
  const activeId = mr?.activeId ?? "";
  const tabs = useMemo(() => tabsModel(allSheetIds, openTabs, activeId), [allSheetIds, openTabs, activeId]);
  // Satu akses kiri: bila panel Navigator terdaftar, tombol ini mengendalikan
  // panel dock (dock/auto-hide), bukan salinan drawer di lembar kerja.
  const placement = useLayoutState((s) => panelPlacement(MULTI_NAV_PANEL_ID, s.live[s.ws]));
  const flyout = useLayoutState((s) => s.flyout);
  const dockOpen = placement !== "closed";
  const dockVisible = placement === "docked" || placement === "floating" || (placement === "autohide" && flyout === MULTI_NAV_PANEL_ID);
  const navActive = !!navOpen || dockVisible;
  // Jendela OS hanya ada di desktop; di browser seluruh aksi disembunyikan
  // sehingga perilaku tab sheet biasa (dan float internal) tetap sama.
  const osAvailable = windowO15.available();
  const osRecords = useStore(windowO12Store, (s) => s.byProject[p.id]?.records ?? EMPTY_WINDOWS);

  const tabWindow = useCallback(
    (id: string): TabWindowInfo | null => {
      if (!osAvailable) return null;
      const rec = osRecords.find((r) => r.kind === "sheet" && r.targetId === id);
      return rec
        ? { state: "focus", title: rec.phase === "close-requested" ? "Jendela OS menunggu konfirmasi tutup — fokuskan" : "Fokuskan jendela OS" }
        : { state: "open", title: "Lepas sheet ke jendela OS" };
    },
    [osAvailable, osRecords],
  );

  const onTabWindow = useCallback(
    (id: string) => {
      if (!osAvailable) return;
      const rec = osRecords.find((r) => r.kind === "sheet" && r.targetId === id);
      const session = getWindowO12();
      const run = rec ? session.focus(rec.label) : session.openSheet(id);
      void run.then((r) => toast(r.message));
    },
    [osAvailable, osRecords],
  );

  const onTabMenu = useCallback(
    (id: string, at: { x: number; y: number }) => {
      if (!osAvailable) return;
      const items = windowTabMenu("sheet", id, getWindowO12(), { available: true });
      if (items.length) openMenu(at, items);
    },
    [osAvailable],
  );

  const tabViews: TabView[] = tabs.order.map((id) => {
    const row = rows.find((r) => r.node.id === id);
    const s = sheets.find((x) => x.node.id === id);
    return { id, name: row?.node.name ?? s?.node.name ?? id, kind: row?.node.kind ?? "rab", locked: !!row?.lockedBy, active: id === activeId };
  });

  const switchTo = useCallback(
    (id: string): boolean => {
      if (!mr) return false;
      if (id === activeId) return true;
      const ok = api.tx("Pindah RAB", (pp) => api.switchSheet(pp, id));
      if (!ok) {
        const reason = api.lastBlockReason();
        toast(reason ? `Pindah RAB ditolak: ${reason}` : "Pindah RAB ditolak");
        return false;
      }
      setOpenTabs({ ...openTabs, [id]: true });
      return true;
    },
    [mr, activeId, api, openTabs, setOpenTabs],
  );

  const closeOne = useCallback(
    (id: string) => {
      if (id === activeId) {
        const i = tabs.order.indexOf(id);
        const cand = tabs.order[i + 1] ?? tabs.order[i - 1];
        if (!cand || cand === id || !switchTo(cand)) return;
        // switchTo menulis tab tujuan memakai state lama; tulis ulang sesudahnya
        // agar tab yang ditutup tidak muncul kembali dan tab tujuan tetap terbuka.
        const next = { ...openTabs };
        delete next[id];
        next[cand] = true;
        setOpenTabs(next);
        return;
      }
      const next = { ...openTabs };
      delete next[id];
      setOpenTabs(next);
    },
    [openTabs, activeId, tabs.order, switchTo, setOpenTabs],
  );

  const onNavAccess = useCallback(() => {
    if (navOpen) {
      onNavigator?.();
      if (!dockOpen) return;
    }
    if (!multiNavDock.registered()) {
      onNavigator?.();
      return;
    }
    if (dockOpen) togglePanelAccess(MULTI_NAV_PANEL_ID);
    else openPanelAccess(MULTI_NAV_PANEL_ID);
  }, [navOpen, dockOpen, onNavigator]);

  const onNext = useCallback(
    (dir: 1 | -1) => {
      const id = nextTabId(tabs.order, activeId, dir);
      if (id) switchTo(id);
    },
    [tabs.order, activeId, switchTo],
  );

  if (!mr) return null;

  return (
    <div className="multi-sheetbar" data-testid="multi-sheetbar" aria-label="Tab sheet Multi RAB">
      <button
        type="button"
        className={cls("multi-btn", navActive && "on")}
        data-testid="multi-sheetbar-nav"
        data-access={multiNavDock.registered() ? "dock" : "drawer"}
        data-placement={placement}
        aria-pressed={navActive}
        title={dockOpen ? "Tutup/buka Navigator Proyek di dock kiri" : "Buka Navigator Proyek di dock kiri (pohon, pekerjaan, parameter, rekap)"}
        onClick={onNavAccess}
      >
        <FolderTree />
        <span className="lbl">Navigator</span>
      </button>
      <MultiTabs
        tabs={tabViews}
        onPick={switchTo}
        onClose={closeOne}
        onNext={onNext}
        onTabMenu={osAvailable ? onTabMenu : undefined}
        tabWindow={osAvailable ? tabWindow : undefined}
        onTabWindow={onTabWindow}
      />
      <button
        type="button"
        className={cls("multi-btn", toolsOpen && "on")}
        data-testid="multi-sheetbar-tools"
        aria-pressed={!!toolsOpen}
        title="Panel alat Multi RAB: harga bersama, rekap, salin, ekspor, kendali, pencarian, bandingkan"
        onClick={onTools}
      >
        <Wrench />
        <span className="lbl">Alat</span>
      </button>
      {onClose && (
        <button type="button" className="multi-icon" data-testid="multi-sheetbar-close" aria-label="Tutup tab sheet Multi RAB" title="Tutup" onClick={onClose}>
          <X />
        </button>
      )}
    </div>
  );
}
