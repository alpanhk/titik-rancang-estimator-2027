// Uji Navigator Proyek Multi RAB (A2/O13): tab Proyek/Pekerjaan/Parameter,
// lipat/auto-hide, perintah node lama, dan API dock untuk A12.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "@/domain/types";
import { emptyProject } from "@/data/sample";
import { addNode, areaOf, enableMulti, listSheets, lockedO, moveNode, removeNode, switchSheet, updateNode, validateMulti } from "@/domain/multiO";
import { multiBlockStore, mutateMulti, projectStore } from "@/state/project";
import { pkey, setUi, uiStore } from "@/state/ui";
import { getLayout } from "@/state/layout";
import * as M from "@/docking/model";
import {
  MULTI_NAV_PANEL_ID, MULTI_NAV_PANEL_META, MultiNavigatorHost, createMultiNavDockApi,
  type MultiApi,
} from "@/panels/multiO2nav";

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
  const p = emptyProject("P-NAV-UJI", "Proyek Navigator", "Lampung Selatan", false);
  return {
    ...p,
    items: [
      { id: "WI-1", level: 0, type: "group", name: "Pekerjaan Persiapan" },
      { id: "WI-2", level: 1, type: "item", name: "Bongkar dinding", unit: "m2", qty: 2, price: 5000 },
    ],
  };
}

/** 3 RAB di dua lokasi/gedung seperti uji host. */
function loaded(): Project {
  let p = enableMulti(base(), "RAB Induk");
  p = addNode(p, { id: "MN-L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" });
  p = addNode(p, { id: "MN-G1", parentId: "MN-L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "MN-R2", parentId: "MN-G1", kind: "rab", name: "Struktur" });
  p = addNode(p, { id: "MN-R3", parentId: null, kind: "rab", name: "Biaya Umum" });
  return p;
}

function activate(p: Project): Project {
  projectStore.set({ projects: { ...projectStore.get().projects, [p.id]: p }, activeId: p.id, undo: [], redo: [], dirty: {}, log: [] });
  return p;
}

/** Isolasi state UI proyek aktif antar-tes (uiStore global per proses). */
function resetUi(): void {
  const prefix = `${projectStore.get().activeId}:`;
  const v = Object.fromEntries(Object.entries(uiStore.get().v).filter(([k]) => !k.startsWith(prefix)));
  uiStore.set({ v });
}

const render = (p: Project) => renderToStaticMarkup(<MultiNavigatorHost p={p} api={api()} />);

test("navigator: proyek tunggal menampilkan penjelasan tanpa mengubah data", () => {
  const p = activate(base());
  resetUi();
  const h = render(p);
  assert.match(h, /data-testid="multi-navigator"/);
  assert.match(h, /data-testid="multi-enable"/);
  assert.match(h, /Navigator Proyek/);
  assert.match(h, /setelah Multi RAB diaktifkan/);
});

test("navigator: tab Proyek berisi pohon dan seluruh perintah node lama", () => {
  const p = activate(loaded());
  resetUi();
  const h = render(p);
  assert.match(h, /data-testid="multi-nav-header"/);
  // Kode wilayah diwarisi induk dan tampil pada baris pohon lokasi.
  assert.match(h, /multi-tag area">1801/);
  assert.match(h, /data-testid="multi-nav-tabs"/);
  assert.match(h, /role="tab"[^>]*aria-selected="true"[^>]*data-testid="multi-nav-tab-proyek"/);
  assert.match(h, /data-testid="multi-nav-pane-proyek"/);
  assert.match(h, /data-testid="multi-tree"/);
  assert.match(h, /data-testid="multi-node-MN-L1"/);
  assert.match(h, /data-testid="multi-node-MN-G1"/);
  assert.match(h, /data-testid="multi-node-MN-R2"/);
  assert.match(h, /data-testid="multi-node-MN-R3"/);
  assert.match(h, /data-testid="multi-new-lokasi"/);
  assert.match(h, /data-testid="multi-new-gedung"/);
  assert.match(h, /data-testid="multi-new-rab"/);
  assert.match(h, /data-testid="multi-rename"/);
  assert.match(h, /data-testid="multi-delete"/);
  assert.match(h, /data-testid="multi-lock"/);
  assert.match(h, /data-testid="multi-nav-foot"/);
  assert.doesNotMatch(h, /data-testid="multi-nav-pane-pekerjaan"/);
});

test("navigator: tab Pekerjaan menampilkan isi sheet aktif, saringan dan pencarian lintas RAB", () => {
  const p = activate(loaded());
  resetUi();
  setUi(pkey("multi.navtab"), "pekerjaan");
  const h = render(p);
  assert.match(h, /data-testid="multi-nav-pane-pekerjaan"/);
  assert.match(h, /data-testid="multi-item-list"/);
  assert.match(h, /data-testid="multi-item-WI-1"/);
  assert.match(h, /data-testid="multi-item-WI-2"/);
  assert.match(h, /data-testid="multi-kerja-filter"/);
  assert.match(h, /data-testid="multi-search-toggle"/);
  assert.match(h, /data-testid="multi-compare-toggle"/);
  assert.match(h, /data-testid="multi-nav-to-active"/);
  assert.doesNotMatch(h, /data-testid="multi-tree"/);
});

test("navigator: tab Pekerjaan memakai isi sheet aktif setelah pindah sheet", () => {
  let p = loaded();
  p = addNode(p, { id: "MN-R4", parentId: null, kind: "rab", name: "Arsitektur" });
  p = switchSheet(p, "MN-R4");
  activate(p);
  resetUi();
  setUi(pkey("multi.navtab"), "pekerjaan");
  const h = render(p);
  assert.match(h, /data-testid="multi-nav-pane-pekerjaan"/);
  assert.match(h, /Arsitektur/);
  assert.match(h, /Tidak ada pekerjaan yang cocok|multi-item-list/);
});

test("navigator: tab Parameter menampilkan sifat node terpilih dan kunci warisan", () => {
  let p = loaded();
  p = updateNode(p, "MN-L1", { locked: true });
  activate(p);
  resetUi();
  setUi(pkey("multi.navtab"), "parameter");
  setUi(pkey("multi.node"), "MN-R2");
  const h = render(p);
  assert.match(h, /data-testid="multi-nav-pane-parameter"/);
  assert.match(h, /data-testid="multi-param"/);
  assert.match(h, /data-testid="multi-param-name">Struktur/);
  assert.match(h, /data-testid="multi-param-area">1801/);
  assert.match(h, /data-testid="multi-param-lock">Terkunci oleh Lampung Selatan/);
  assert.match(h, /data-testid="multi-param-rename"/);
  assert.match(h, /data-testid="multi-param-lock"/);
  assert.match(h, /data-testid="multi-param-validate"/);
  assert.match(h, /data-testid="multi-param-summary"/);
});

test("navigator: terlipat menyisakan rail dan tab tetap dapat membuka", () => {
  const p = activate(loaded());
  resetUi();
  setUi(pkey("multi.navCollapsed"), true);
  const h = render(p);
  assert.match(h, /data-testid="multi-nav-rail"/);
  assert.match(h, /aria-expanded="false"/);
  assert.match(h, /multi-navpanel-tab/);
  assert.doesNotMatch(h, /data-testid="multi-nav-pane-proyek"/);
});

test("dock API: id fiktif aman; panel Navigator terdaftar dan dapat open/detach/auto-hide/dock", () => {
  assert.equal(MULTI_NAV_PANEL_META.id, MULTI_NAV_PANEL_ID);
  assert.equal(MULTI_NAV_PANEL_META.kind, "tool");
  assert.equal(MULTI_NAV_PANEL_META.side, "left");

  // Id fiktif: seluruh operasi aman dan layout tidak berubah.
  const fakeId = "tool.tidak-ada";
  const fake = createMultiNavDockApi(fakeId);
  assert.equal(fake.panelId, fakeId);
  assert.equal(fake.registered(), false);
  const before = JSON.stringify(getLayout());
  assert.equal(fake.open(), false);
  assert.equal(fake.toggle(), false);
  assert.equal(fake.detach(), false);
  assert.equal(fake.autoHide(), false);
  assert.equal(fake.dock(), false);
  assert.equal(fake.isOpen(), false);
  assert.equal(JSON.stringify(getLayout()), before);

  // Panel Navigator Proyek sudah terdaftar (A12: registry/meta.ts + registry/panels.tsx)
  // dan API dock-nya bekerja nyata pada layout.
  const real = createMultiNavDockApi();
  assert.equal(real.panelId, MULTI_NAV_PANEL_ID);
  assert.equal(real.registered(), true);
  assert.equal(real.open(), true);
  assert.equal(real.isOpen(), true);
  assert.equal(real.detach({ x: 10, y: 10, w: 300, h: 300 }), true);
  assert.ok(getLayout().floats.some((f) => f.group.tabs.includes(MULTI_NAV_PANEL_ID)));
  assert.equal(real.autoHide("left"), true);
  assert.ok(getLayout().autohide.some((a) => a.panel === MULTI_NAV_PANEL_ID));
  assert.equal(real.dock(), true);
  assert.ok(M.groupOf(getLayout(), MULTI_NAV_PANEL_ID));
  assert.equal(getLayout().autohide.some((a) => a.panel === MULTI_NAV_PANEL_ID), false);
  assert.equal(real.close(), true);
  assert.equal(real.isOpen(), false);
});
