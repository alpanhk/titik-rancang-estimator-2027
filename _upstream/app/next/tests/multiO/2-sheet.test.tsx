// Uji strip tab sheet ringkas Multi RAB (A2/O14): tab independen di area grid.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "@/domain/types";
import { emptyProject } from "@/data/sample";
import { addNode, areaOf, enableMulti, listSheets, lockedO, moveNode, removeNode, switchSheet, updateNode, validateMulti } from "@/domain/multiO";
import { multiBlockStore, mutateMulti, projectStore } from "@/state/project";
import { pkey, setUi, uiStore } from "@/state/ui";
import { MultiSheetBarHost } from "@/panels/multiO2sheet";
import type { MultiApi } from "@/panels/multiO2host";

const api = (): MultiApi => ({
  enableMulti,
  listSheets,
  switchSheet,
  addNode,
  updateNode,
  moveNode,
  removeNode,
  validateMulti,
  areaOf,
  lockedO,
  tx: mutateMulti,
  lastBlockReason: () => multiBlockStore.get().reason,
});

function base(): Project {
  return emptyProject("P-SHEET-UJI", "Proyek Tab Sheet", "Lampung Selatan", false);
}

function loaded(): Project {
  let p = enableMulti(base(), "RAB Induk");
  p = addNode(p, { id: "MN-L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" });
  p = addNode(p, { id: "MN-R2", parentId: "MN-L1", kind: "rab", name: "Struktur" });
  return p;
}

function activate(p: Project): Project {
  projectStore.set({ projects: { ...projectStore.get().projects, [p.id]: p }, activeId: p.id });
  return p;
}

function resetUi(): void {
  const prefix = `${projectStore.get().activeId}:`;
  const v = Object.fromEntries(Object.entries(uiStore.get().v).filter(([k]) => !k.startsWith(prefix)));
  uiStore.set({ v });
}

test("sheetbar: proyek tunggal tidak menampilkan strip", () => {
  const p = activate(base());
  resetUi();
  assert.equal(renderToStaticMarkup(<MultiSheetBarHost p={p} api={api()} />), "");
});

test("sheetbar: tab sheet aktif selalu tampil walau belum pernah dibuka", () => {
  const p = activate(loaded());
  resetUi();
  const h = renderToStaticMarkup(<MultiSheetBarHost p={p} api={api()} navOpen onNavigator={() => {}} toolsOpen={false} onTools={() => {}} />);
  assert.match(h, /data-testid="multi-sheetbar"/);
  assert.match(h, /data-testid="multi-tabs"/);
  assert.match(h, /data-testid="multi-tab-MN-1"/);
  assert.match(h, /data-testid="multi-tab-close-MN-1"/);
  assert.match(h, /data-testid="multi-sheetbar-nav"[^>]*aria-pressed="true"/);
  assert.match(h, /data-testid="multi-sheetbar-tools"[^>]*aria-pressed="false"/);
});

test("sheetbar: tab lain mengikuti state buka-tutup tanpa mengubah sheet aktif", () => {
  let p = loaded();
  p = switchSheet(p, "MN-R2");
  activate(p);
  resetUi();
  setUi(pkey("multi.tabs"), { "MN-R2": true, "MN-1": true });
  const h = renderToStaticMarkup(<MultiSheetBarHost p={p} api={api()} />);
  assert.match(h, /data-testid="multi-tab-MN-R2"/);
  assert.match(h, /data-testid="multi-tab-MN-1"/);
  assert.match(h, /role="tab"[^>]*aria-selected="true"[^>]*data-testid="multi-tab-MN-R2"/);
  assert.equal(p.multiRab?.activeId, "MN-R2");
});
