// WindowLab UX · tampilan tab worksheet: aksi jendela OS hanya muncul saat
// disediakan host (desktop), dan draf worksheet tidak dibuang saat tab berganti.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MultiTabs, type TabView } from "@/panels/multiO2views";
import {
  clearWorksheetDrafts, getWorksheetDraft, restorableDraftText, saveWorksheetDraft,
  worksheetDraftCount, worksheetDraftKey,
} from "@/panels/worksheetDrafts";

const TABS: TabView[] = [
  { id: "S1", name: "RAB Satu", kind: "rab", active: true },
  { id: "S2", name: "RAB Dua", kind: "rab", active: false },
];

const render = (props: Record<string, unknown>): string =>
  renderToStaticMarkup(createElement(MultiTabs, { tabs: TABS, onPick: () => {}, onClose: () => {}, ...props }));

test("browser: tanpa aksi jendela OS, tab tetap dirender biasa", () => {
  const html = render({});
  assert.match(html, /multi-tab-el-S1/);
  assert.doesNotMatch(html, /multi-tab-win/);
  assert.doesNotMatch(html, /jendela OS/);
});

test("desktop: tab menampilkan tombol Lepas (belum ada jendela) di luar widget tab", () => {
  const html = render({
    onTabMenu: () => {},
    onTabWindow: () => {},
    tabWindow: (id: string) => (id === "S1" ? { state: "open", title: "Lepas sheet ke jendela OS" } : null),
  });
  assert.match(html, /multi-tab-win/);
  assert.match(html, /data-window-state="open"/);
  assert.match(html, /Lepas sheet ke jendela OS/);
  // Tombol jendela berada sesudah elemen tab dan sebelum tombol tutup tab yang sama.
  assert.ok(html.indexOf("multi-tab-win") > html.indexOf("multi-tab-el-S1"));
  assert.ok(html.indexOf("multi-tab-win") < html.indexOf("multi-tab-close-S1"));
});

test("desktop: jendela yang sudah ada menampilkan aksi fokus", () => {
  const html = render({
    tabs: [TABS[0]],
    onTabWindow: () => {},
    tabWindow: () => ({ state: "focus", title: "Fokuskan jendela OS" }),
  });
  assert.match(html, /data-window-state="focus"/);
  assert.match(html, /Fokuskan jendela OS/);
});

test("draf worksheet bertahan saat tab/jendela berganti dan hanya dipulihkan pada basis yang sama", () => {
  clearWorksheetDrafts();
  const key = worksheetDraftKey("doc.rab", "I1", "T1", "R1", "name");
  saveWorksheetDraft(key, { text: "ketikan belum dikonfirmasi", caret: 5, base: "lama" });
  // Pindah tab = tidak ada pemanggilan clear; draf tetap tersedia untuk sel asal.
  assert.equal(worksheetDraftCount(), 1);
  assert.equal(getWorksheetDraft(key)?.caret, 5);
  assert.equal(restorableDraftText(key, "lama"), "ketikan belum dikonfirmasi");
  // Isi dasar berubah (diedit di tempat lain): draf TIDAK menimpa perubahan itu.
  assert.equal(restorableDraftText(key, "baru"), null);
  clearWorksheetDrafts();
  assert.equal(worksheetDraftCount(), 0);
});
