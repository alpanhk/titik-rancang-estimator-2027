// Integrasi A12 · regresi dua temuan O20 pada berkas bersama state/layout.ts:
// (T2) rescueFloats wajib menjepit float ke dalam area kecil (911x512 = 1366x768@150%).
// (T1) setSizes/apply tidak boleh mendorong riwayat undo bila susunan tidak berubah.
// HEADLESS: stub #dock-area minimal, tanpa React/DOM nyata/GUI.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "../../src/docking/model";
import type { Layout, LayoutNode } from "../../src/docking/model";
import { PRESETS } from "../../src/docking/presets";
import { PANELS } from "../../src/registry/meta";
import {
  floatPanel, getLayout, layoutStore, openPanel, rescueFloats, setFloatRect, setSizes,
} from "../../src/state/layout";

const area = { w: 911, h: 512 }; // 1366x768 @150% dalam CSS px
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    getElementById: (id: string) =>
      id === "dock-area"
        ? {
            get clientWidth() { return area.w; },
            get clientHeight() { return area.h; },
            getBoundingClientRect: () => ({ left: 0, top: 0, right: area.w, bottom: area.h, width: area.w, height: area.h, x: 0, y: 0 }),
          }
        : null,
    querySelector: () => null,
  },
});

const resetLayout = (presetId = "estimasi"): Layout => {
  const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];
  const l = preset.build();
  layoutStore.set({ ws: preset.id, live: { [preset.id]: l }, custom: [], hist: [], flyout: null, focus: "doc.rab" });
  return l;
};

test("O20 rescueFloats: 20 float pada area 911x512 semuanya berada di dalam layar", () => {
  resetLayout();
  const tools = PANELS.filter((x) => x.kind === "tool").slice(0, 20);
  for (const t of tools) {
    if (!M.isOpen(getLayout(), t.id)) openPanel(t.id);
    floatPanel(t.id);
  }
  assert.ok(getLayout().floats.length >= 20, `float terbentuk: ${getLayout().floats.length}`);
  getLayout().floats.forEach((f, i) => setFloatRect(f.id, { x: -200 - i, y: area.h + 200, w: f.w, h: f.h }));
  rescueFloats();
  getLayout().floats.forEach((f, i) => {
    assert.ok(f.w > 0 && f.h > 0 && f.w <= area.w && f.h <= area.h, `float ${i} ukuran ${f.w}x${f.h} tidak sah`);
    assert.ok(f.x >= 0 && f.y >= 0, `float ${i} keluar kiri/atas (${f.x},${f.y})`);
    assert.ok(f.x + f.w <= area.w + 0.001, `float ${i} melewati kanan ${f.x + f.w} > ${area.w}`);
    assert.ok(f.y + f.h <= area.h + 0.001, `float ${i} melewati bawah ${f.y + f.h} > ${area.h}`);
  });
});

test("O20 rescueFloats: float yang sudah di dalam area tidak digeser", () => {
  resetLayout();
  openPanel("tool.calc");
  floatPanel("tool.calc");
  const f0 = getLayout().floats[0];
  setFloatRect(f0.id, { x: 10, y: 20, w: f0.w, h: f0.h });
  rescueFloats();
  const f1 = getLayout().floats[0];
  assert.deepEqual({ x: f1.x, y: f1.y, w: f1.w, h: f1.h }, { x: 10, y: 20, w: f0.w, h: f0.h });
});

test("O20 setSizes: ukuran identik tidak menambah riwayat, ukuran berubah tetap menambah", () => {
  resetLayout();
  let sp: M.SplitNode | null = null;
  const walk = (n: LayoutNode | null): void => {
    if (!n || n.type === "group") return;
    if (!sp && n.children.length > 1) sp = n;
    n.children.forEach(walk);
  };
  walk(getLayout().root);
  assert.ok(sp, "preset harus memiliki split");
  const split = sp as M.SplitNode;
  const n0 = layoutStore.get().hist.length;
  setSizes(split.id, [...split.sizes]);
  assert.equal(layoutStore.get().hist.length, n0, "no-op resize tidak boleh menambah riwayat");
  const beda = [...split.sizes];
  beda[0] = beda[0] + 0.05;
  setSizes(split.id, beda);
  assert.equal(layoutStore.get().hist.length, n0 + 1, "resize nyata tetap tercatat untuk undo");
});
