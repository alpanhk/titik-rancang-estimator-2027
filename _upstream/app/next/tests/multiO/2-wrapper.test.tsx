import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "@/domain/types";
import { emptyProject } from "@/data/sample";
import { addNode, enableMulti, switchSheet } from "@/domain/multiO";
import { projectStore } from "@/state/project";
import { MultiNavigator, MultiSheetBar, MultiWorkspace } from "@/panels/MultiWorkspace";

function loaded(): Project {
  let p = enableMulti(emptyProject("P-WRAP-UJI", "Proyek Pembungkus", "Lampung Selatan", false), "RAB Induk");
  p = addNode(p, { id: "MN-L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" });
  p = addNode(p, { id: "MN-R2", parentId: "MN-L1", kind: "rab", name: "Struktur" });
  return p;
}

const activate = (p: Project): Project => {
  projectStore.set({ projects: { ...projectStore.get().projects, [p.id]: p }, activeId: p.id });
  return p;
};

test("MultiWorkspace nyata: mengikat A1 dan lima komponen kontrak tanpa pohon", () => {
  const p = loaded();
  projectStore.set({ projects: { ...projectStore.get().projects, [p.id]: p }, activeId: p.id });
  const h = renderToStaticMarkup(<MultiWorkspace p={p} onClose={() => {}} />);
  assert.match(h, /data-testid="multi-workspace"/);
  assert.doesNotMatch(h, /data-testid="multi-tree"/);
  assert.match(h, /data-testid="multi-tool-harga"/);
  assert.match(h, /data-testid="multi-tool-rekap"/);
  assert.match(h, /data-testid="multi-tool-salin"/);
  assert.match(h, /data-testid="multi-tool-ekspor"/);
  assert.match(h, /data-testid="multi-tool-kendali"/);
  assert.match(h, /data-testid="multi-close"/);
});

test("MultiWorkspace nyata: sheet aktif kedua terbaca dari A1", () => {
  const p = switchSheet(loaded(), "MN-R2");
  projectStore.set({ projects: { ...projectStore.get().projects, [p.id]: p }, activeId: p.id });
  const h = renderToStaticMarkup(<MultiWorkspace p={p} />);
  assert.match(h, /data-testid="multi-active-badge"[^>]*>[\s\S]*Struktur/);
  assert.doesNotMatch(h, /data-testid="multi-close"/);
});

test("MultiNavigator nyata: pohon, tab Proyek/Pekerjaan/Parameter dan perintah node", () => {
  const p = activate(loaded());
  const h = renderToStaticMarkup(<MultiNavigator p={p} />);
  assert.match(h, /data-testid="multi-navigator"/);
  assert.match(h, /data-testid="multi-nav-tab-proyek"/);
  assert.match(h, /data-testid="multi-nav-tab-pekerjaan"/);
  assert.match(h, /data-testid="multi-nav-tab-parameter"/);
  assert.match(h, /data-testid="multi-tree"/);
  assert.match(h, /data-testid="multi-node-MN-L1"/);
  assert.match(h, /data-testid="multi-node-MN-R2"/);
  assert.match(h, /data-testid="multi-new-rab"/);
  assert.match(h, /data-testid="multi-nav-collapse"/);
  assert.match(h, /data-testid="multi-nav-detach"/);
  assert.match(h, /data-testid="multi-nav-autohide"/);
});

test("MultiSheetBar nyata: strip tab ringkas dengan pintu Navigator dan alat", () => {
  const p = activate(loaded());
  const h = renderToStaticMarkup(<MultiSheetBar p={p} navOpen onNavigator={() => {}} onTools={() => {}} />);
  assert.match(h, /data-testid="multi-sheetbar"/);
  assert.match(h, /data-testid="multi-sheetbar-nav"/);
  assert.match(h, /data-testid="multi-sheetbar-tools"/);
  assert.match(h, /data-testid="multi-tabs"/);
  assert.match(h, /data-testid="multi-tab-MN-1"/);
  assert.match(h, /aria-pressed="true"/);
});
