"use client";
// Multi RAB (A2) — pengikat modul nyata. Seluruh perilaku UI ada di
// multiO2host.tsx / multiO2nav.tsx / multiO2sheet.tsx (dapat diuji dengan
// fixture); komponen kontrak A3–A7 dipasang hanya saat dibuka pengguna.
import { useMemo } from "react";
import type { Project } from "@/domain/types";
import {
  areaOf, enableMulti, listSheets, lockedO, moveNode, removeNode, switchSheet, updateNode, validateMulti,
} from "@/domain/multiO";
import { multiBlockStore, mutateMulti } from "@/state/project";
import { usePUi } from "@/state/ui";
import { addNodeDenganHsd, proyekCakupanRekap } from "./multiO12integrasi";
import { buildTreeRows, rekapScopeOf, type RekapScopeMode } from "./multiO2model";
import { MultiHarga } from "./MultiHarga";
import { MultiRekap } from "./MultiRekap";
import { MultiSalin } from "./MultiSalin";
import { MultiEkspor } from "./MultiEkspor";
import { MultiKendali } from "./MultiKendali";
import { MultiWorkspaceHost, type MultiApi, type MultiSlots } from "./multiO2host";
import { MultiNavigatorHost } from "./multiO2nav";
import { MultiSheetBarHost } from "./multiO2sheet";

/** Kontrak O1 → API UI. Satu fungsi per kebutuhan; tidak ada logika domain di sini. */
const api: MultiApi = {
  enableMulti,
  listSheets,
  switchSheet,
  addNode: addNodeDenganHsd,
  updateNode,
  moveNode,
  removeNode,
  validateMulti,
  areaOf,
  lockedO,
  tx: mutateMulti,
  lastBlockReason: () => multiBlockStore.get().reason,
};

/**
 * Rekap memakai cakupan Navigator (node terpilih / RAB aktif / proyek) tetapi
 * tetap menampilkan komponen MultiRekap yang sudah ada: tidak ada mesin rekap
 * kedua. Proyek yang diberikan hanya proyeksi tampilan (read-only).
 */
function RekapSlot({ p }: { p: Project }) {
  const [mode] = usePUi<RekapScopeMode>("multi.rekapMode", "pilih");
  const [nodeId] = usePUi<string | null>("multi.node", null);
  const activeId = p.multiRab?.activeId ?? "";
  const rows = useMemo(() => buildTreeRows(p.multiRab?.nodes ?? []), [p.multiRab?.nodes]);
  const scope = rekapScopeOf(rows, nodeId, activeId, mode);
  const scoped = useMemo(() => proyekCakupanRekap(p, scope.id), [p, scope.id]);
  return (
    <div className="multi-rekap-slot" data-testid="multi-rekap-slot" data-scope={scope.id ?? "proyek"} data-scope-source={scope.source}>
      <div className="multi-nav-scope" data-testid="multi-rekap-slot-scope">
        <span className="multi-chip" data-scope-kind={scope.kind} title={scope.label}>Cakupan rekap: {scope.name}</span>
        <span className="multi-muted small">
          {scope.source === "proyek" ? "Seluruh proyek" : scope.source === "aktif" ? "RAB aktif" : "Node terpilih dari Navigator"}
          {scope.id && scope.id !== activeId ? " · RAB aktif tidak diubah" : ""}
        </span>
      </div>
      {scope.id && scoped === p && (
        <p className="multi-muted small multi-empty-line" data-testid="multi-rekap-slot-fallback">
          Cakupan tidak dapat dibaca; menampilkan seluruh proyek tanpa mengubah data.
        </p>
      )}
      <MultiRekap key={scope.id ? `node:${scope.id}` : "proyek"} p={scoped} />
    </div>
  );
}

/** Komponen kontrak dipanggil dengan satu props {p} dan mengurus state-nya sendiri. */
const slots: MultiSlots = {
  harga: MultiHarga,
  rekap: RekapSlot,
  salin: MultiSalin,
  ekspor: MultiEkspor,
  kendali: MultiKendali,
};

/** Panel kerja: alat, pencarian lintas RAB, perbandingan dua sheet. */
export function MultiWorkspace({ p, onClose, onOpenNavigator }: { p: Project; onClose?: () => void; onOpenNavigator?: () => void }) {
  return <MultiWorkspaceHost p={p} api={api} slots={slots} onClose={onClose} onOpenNavigator={onOpenNavigator} />;
}

/** Navigator Proyek: pohon Multi RAB bertab Proyek/Pekerjaan/Parameter/Rekap (dapat berdiri sendiri). */
export function MultiNavigator({ p, onClose, standalone, inDockPanel }: { p: Project; onClose?: () => void; standalone?: boolean; inDockPanel?: boolean }) {
  return <MultiNavigatorHost p={p} api={api} onClose={onClose} standalone={standalone} inDockPanel={inDockPanel} />;
}

/** Strip tab sheet ringkas yang tinggal di area grid. */
export function MultiSheetBar({ p, navOpen, onNavigator, toolsOpen, onTools, onClose }: {
  p: Project;
  navOpen?: boolean;
  onNavigator?: () => void;
  toolsOpen?: boolean;
  onTools?: () => void;
  onClose?: () => void;
}) {
  return <MultiSheetBarHost p={p} api={api} navOpen={navOpen} onNavigator={onNavigator} toolsOpen={toolsOpen} onTools={onTools} onClose={onClose} />;
}

// ---------- API integrasi untuk A12 (satu titik impor) ----------
export { proyekCakupanRekap };
export {
  MULTI_NAV_PANEL_ID, MULTI_NAV_PANEL_META, createMultiNavDockApi, multiNavDock, MultiNavigatorHost,
} from "./multiO2nav";
export type { MultiNavDockApi, NavTab } from "./multiO2nav";
