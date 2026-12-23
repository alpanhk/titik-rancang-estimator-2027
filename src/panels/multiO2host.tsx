"use client";
// Panel kerja Multi RAB (A2): alat kontrak (harga/rekap/salin/ekspor/kendali),
// pencarian lintas RAB dan perbandingan dua sheet. Pohon lokasi/gedung/RAB
// dipisahkan ke Navigator Proyek (multiO2nav.tsx) dan tab sheet ringkas ke
// multiO2sheet.tsx. Dependensi disuntikkan agar dapat diuji dengan fixture.
import { useCallback, useDeferredValue, useMemo, useState, type ComponentType, type MouseEvent as RMouseEvent } from "react";
import { FolderTree, GitCompare, ListTree, Search } from "lucide-react";
import { compute } from "@/domain/compute";
import type { Project } from "@/domain/types";
import { openMenu, toast, type MenuItem } from "@/state/app";
import { selectItem, usePUi } from "@/state/ui";
import {
  buildTreeRows, compareSheets, pathOf, searchSheets,
  type CompareInput, type CompareResult, type MultiNodeLike, type SearchResult, type SheetLike,
} from "./multiO2model";
import {
  MultiCompare, MultiEnable, MultiFoot, MultiHeader, MultiIssues, MultiSearch, MultiTools, type MultiToolDef,
} from "./multiO2views";
import "./MultiWorkspace.css";

/** API A1 yang dipakai UI (subset kontrak O1). */
export interface MultiApi {
  enableMulti(p: Project, name?: string): Project;
  listSheets(p: Project, rootId?: string): SheetLike[];
  switchSheet(p: Project, id: string): Project;
  addNode(p: Project, node: MultiNodeLike): Project;
  updateNode(p: Project, id: string, patch: Partial<MultiNodeLike>, opts?: { izinkanPindahWilayah?: boolean }): Project;
  moveNode(p: Project, id: string, parentId: string | null, index: number, opts?: { izinkanPindahWilayah?: boolean }): Project;
  removeNode(p: Project, id: string): Project;
  validateMulti(p: Project): string[];
  areaOf(p: Project, id: string): string;
  lockedO(p: Project, id: string): boolean;
  /** mutateMulti dari state/project.ts: satu transaksi undo + validasi tiap sheet. */
  tx(label: string, fn: (p: Project) => Project): boolean;
  /** Alasan penolakan tx terakhir (multiBlockStore) untuk ditampilkan apa adanya. */
  lastBlockReason(): string | null;
}

/** Lima komponen kontrak A3–A7. */
export interface MultiSlots {
  harga: ComponentType<{ p: Project }>;
  rekap: ComponentType<{ p: Project }>;
  salin: ComponentType<{ p: Project }>;
  ekspor: ComponentType<{ p: Project }>;
  kendali: ComponentType<{ p: Project }>;
}

export interface MultiWorkspaceProps {
  p: Project;
  api: MultiApi;
  slots: MultiSlots;
  onClose?: () => void;
  /** Membuka Navigator Proyek (disediakan pemanggil agar host tidak bergantung padanya). */
  onOpenNavigator?: () => void;
}

export interface MultiRabLike {
  version: 1;
  activeId: string;
  nodes: MultiNodeLike[];
  sheets: Record<string, Project>;
}

/** Proyek dengan medan multiRab (ditambahkan A1 pada domain/types.ts). */
export type MultiProject = Project & { multiRab?: MultiRabLike };

export const multiOf = (p: Project): MultiRabLike | undefined => (p as MultiProject).multiRab;

const TOOLS: (MultiToolDef & { slot: keyof MultiSlots })[] = [
  { id: "harga", label: "Harga", hint: "Harga bersama, HSD/AHSP, pratinjau dampak", testId: "multi-tool-harga", slot: "harga" },
  { id: "rekap", label: "Rekap", hint: "Rekap dinamis per bab/gedung/lokasi", testId: "multi-tool-rekap", slot: "rekap" },
  { id: "salin", label: "Salin", hint: "Salin item/duplikat sheet dan gedung", testId: "multi-tool-salin", slot: "salin" },
  { id: "ekspor", label: "Ekspor", hint: "Ekspor XLSX/PDF per lingkup", testId: "multi-tool-ekspor", slot: "ekspor" },
  { id: "kendali", label: "Kendali", hint: "Jadwal, bobot, progres, kurva S lintas RAB", testId: "multi-tool-kendali", slot: "kendali" },
];

function compareInputOf(s: SheetLike): CompareInput {
  const c = compute(s.project as Project);
  return {
    id: s.node.id,
    name: s.node.name,
    rows: c.rows.map((r) => ({ id: r.id, name: r.name, type: r.type, unit: r.unit, ahsp: r.ahsp, volume: r.volume, price: r.price, total: r.total })),
  };
}

export function MultiWorkspaceHost({ p, api, slots, onClose, onOpenNavigator }: MultiWorkspaceProps) {
  const mr = multiOf(p);
  const [enableName, setEnableName] = useState("RAB Induk");
  const [enableError, setEnableError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openTabs, setOpenTabs] = usePUi<Record<string, true>>("multi.tabs", {});
  const [compareA, setCompareA] = usePUi<string>("multi.cmpA", "");
  const [compareB, setCompareB] = usePUi<string>("multi.cmpB", "");
  const [tool, setTool] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [compareOpen, setCompareOpen] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);

  const sheets = useMemo(() => (mr ? api.listSheets(p) : []), [p, api, mr]);
  const rows = useMemo(() => buildTreeRows(mr?.nodes ?? []), [mr?.nodes]);
  const activeId = mr?.activeId ?? "";
  const activeSheet = sheets.find((s) => s.node.id === activeId);
  const activeName = activeSheet?.node.name ?? "RAB aktif";
  const activePath = useMemo(() => pathOf(rows, activeId), [rows, activeId]);
  const area = mr ? api.areaOf(p, activeId) : "";
  const locked = mr ? api.lockedO(p, activeId) : false;

  // Indikator biaya: compute di-memo per objek proyek (WeakMap domain), bukan per ketikan baru.
  const computed = useMemo(() => compute(p), [p]);
  const issueCount = useMemo(() => computed.issues.filter((i) => i.sev !== "info").length, [computed]);

  const deferredQuery = useDeferredValue(query);
  const searchResult: SearchResult | null = useMemo(
    () => (searchOpen && deferredQuery.trim() ? searchSheets(sheets, deferredQuery) : null),
    [searchOpen, deferredQuery, sheets],
  );

  const compareResult: CompareResult | null = useMemo(() => {
    const a = compareA || activeId;
    if (!compareOpen || !a || !compareB || a === compareB) return null;
    const sa = sheets.find((s) => s.node.id === a);
    const sb = sheets.find((s) => s.node.id === compareB);
    if (!sa || !sb) return null;
    return compareSheets(compareInputOf(sa), compareInputOf(sb));
  }, [compareOpen, compareA, compareB, activeId, sheets]);

  const onSearchPick = useCallback(
    (sheetId: string, itemId: string) => {
      if (sheetId !== activeId) {
        const ok = api.tx("Pindah RAB", (pp) => api.switchSheet(pp, sheetId));
        if (!ok) {
          toast(api.lastBlockReason() ?? "Pindah RAB ditolak");
          return;
        }
        // Sheet tujuan dibuka sebagai tab, sama seperti pindah lewat strip/ Navigator.
        setOpenTabs({ ...openTabs, [sheetId]: true });
      }
      selectItem(itemId, true);
      setSearchOpen(false);
    },
    [api, activeId, openTabs, setOpenTabs],
  );

  const enable = useCallback(() => {
    const name = enableName.trim();
    if (!name) {
      setEnableError("Nama RAB pertama wajib diisi");
      return;
    }
    setBusy(true);
    const ok = api.tx("Aktifkan Multi RAB", (pp) => api.enableMulti(pp, name));
    setBusy(false);
    if (!ok) setEnableError("Aktivasi ditolak — data proyek tidak diubah");
    else {
      setEnableError("");
      toast("Multi RAB aktif — sheet pertama memakai isi proyek saat ini");
    }
  }, [enableName, api]);

  const validate = useCallback(() => {
    const msgs = api.validateMulti(p);
    setIssues(msgs);
    toast(msgs.length ? `${msgs.length} masalah struktur Multi RAB` : "Struktur Multi RAB valid");
  }, [api, p]);

  const menu = useCallback(
    (e: RMouseEvent<HTMLButtonElement>) => {
      const items: MenuItem[] = [
        ...(onOpenNavigator ? [{ label: "Buka Navigator Proyek", run: onOpenNavigator }, { sep: true }] as MenuItem[] : []),
        { label: "Tutup tab selain aktif", run: () => setOpenTabs(activeId ? { [activeId]: true } : {}) },
        { sep: true },
        { label: "Periksa struktur Multi RAB", run: validate },
      ];
      openMenu(e, items);
    },
    [onOpenNavigator, setOpenTabs, activeId, validate],
  );

  if (!mr) {
    return (
      <section className="multi-ws" data-testid="multi-workspace" aria-label="Multi RAB">
        <MultiEnable name={enableName} onName={setEnableName} onEnable={enable} error={enableError} busy={busy} />
      </section>
    );
  }

  const toolDef = TOOLS.find((t) => t.id === tool);
  const Slot = toolDef ? slots[toolDef.slot] : null;
  const toolDefs: MultiToolDef[] = TOOLS.map(({ id, label, hint, testId }) => ({ id, label, hint, testId }));

  return (
    <section className="multi-ws" data-testid="multi-workspace" aria-label="Multi RAB" data-active-sheet={activeId}>
      <MultiHeader
        activeName={activeName}
        path={activePath.length ? activePath : [activeName]}
        area={area}
        locked={locked}
        cost={computed.total}
        nItems={computed.nItems}
        issues={issueCount}
        onMenu={menu}
        onValidate={validate}
        onClose={onClose}
      />
      <MultiIssues messages={issues} onClose={() => setIssues([])} />
      <div className="multi-main multi-main-solo">
        <div className="multi-actions">
          <button type="button" className={searchOpen ? "multi-btn on" : "multi-btn"} data-testid="multi-search-toggle" aria-pressed={searchOpen} onClick={() => setSearchOpen(!searchOpen)}>
            <Search /> Cari
          </button>
          <button type="button" className={compareOpen ? "multi-btn on" : "multi-btn"} data-testid="multi-compare-toggle" aria-pressed={compareOpen} onClick={() => setCompareOpen(!compareOpen)}>
            <GitCompare /> Bandingkan
          </button>
          {onOpenNavigator && (
            <button type="button" className="multi-btn" data-testid="multi-open-nav" title="Buka Navigator Proyek (pohon, pekerjaan, parameter, rekap)" onClick={onOpenNavigator}>
              <FolderTree /> Navigator
            </button>
          )}
          <span className="grow" />
          <span className="multi-muted" data-testid="multi-active-badge" title="Sheet aktif" aria-current="true">
            <ListTree /> {activeName} {locked ? "· terkunci" : ""}
          </span>
        </div>
        {searchOpen && <MultiSearch query={query} result={searchResult} onQuery={setQuery} onPick={onSearchPick} />}
        {compareOpen && (
          <MultiCompare
            sheets={sheets.map((s) => ({ id: s.node.id, name: s.node.name }))}
            a={compareA || activeId}
            b={compareB}
            onA={setCompareA}
            onB={setCompareB}
            onSwap={() => {
              setCompareA(compareB || activeId);
              setCompareB(compareA || activeId);
            }}
            result={compareResult}
          />
        )}
        <div className="multi-main-body" key={activeId}>
          <MultiTools tools={toolDefs} openId={tool} onOpen={setTool}>
            {Slot && toolDef ? <Slot p={p} /> : null}
          </MultiTools>
        </div>
        {locked && (
          <p className="multi-locked-note" data-testid="multi-locked-note">
            Sheet aktif terkunci. Perubahan data RAB ditahan sampai kunci dibuka (buka dari node yang mengunci).
          </p>
        )}
      </div>
      <MultiFoot nSheets={sheets.length} nNodes={mr.nodes.length} />
    </section>
  );
}
