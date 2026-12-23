// Fixture browser untuk uji event Q2 (7-q2-events.mjs): memasang worksheet volume
// NYATA di DOM browser (bukan SSR) dengan 4 baris dan beberapa sel terisi.
// Hanya untuk bukti uji; tidak menyentuh kode produksi.
import { createRoot } from "react-dom/client";
import type { Project, ProjectInfo, VolumeTable as VolumeTableModel, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import { uiStore } from "@/state/ui";
import { VOL_STANDARD_COLUMN_ID, newVolumeWorksheet, withCellText } from "@/domain/volumeP2";
import { VolumeTable } from "@/panels/volumeP2";

const info = (): ProjectInfo => ({
  name: "Event Q2",
  lokasi: "",
  tahun: 2026,
  pemilik: "",
  sumberHarga: "",
  acuan: "",
  overhead: 0,
  profit: 0,
  ppn: 11,
  durasi: 7,
  minggu: 0,
  luas: 0,
  lantai: 1,
});

const worksheet = (): VolumeTableModel => {
  let t = newVolumeWorksheet({ id: "VT-Q2EV", name: "Q2 Event" });
  t = {
    ...t,
    rows: [{ ...t.rows[0], id: "R1" }, { id: "R2", cells: {} }, { id: "R3", cells: {} }, { id: "R4", cells: {} }],
  };
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.pjg, "10");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.isi, "=PJG*2");
  t = withCellText(t, 1, VOL_STANDARD_COLUMN_ID.pjg, "7");
  return t;
};

const t0 = worksheet();
const p: Project = {
  id: "P-Q2EV",
  info: info(),
  items: [
    { id: "WI-1", level: 0, type: "item", name: "Plesteran", unit: "m²", volTables: [t0], activeVolTableId: t0.id } satisfies WorkItem,
  ],
  notes: {},
  sched: {},
  prog: {},
  act: {},
  hasModel: false,
};

projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
uiStore.set({ v: {} });

declare global {
  interface Window {
    __Q2: {
      projectStore: typeof projectStore;
      uiStore: typeof uiStore;
      activeTable: () => VolumeTableModel | undefined;
      rows: () => string[];
    };
  }
}

window.__Q2 = {
  projectStore,
  uiStore,
  activeTable: () => projectStore.get().projects[p.id]?.items[0]?.volTables?.[0],
  rows: () => (projectStore.get().projects[p.id]?.items[0]?.volTables?.[0]?.rows ?? []).map((r) => r.id),
};

createRoot(document.getElementById("root")!).render(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
