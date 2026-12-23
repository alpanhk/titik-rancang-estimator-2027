// Integrasi A12 · O18: menu workspace memakai presetO18 + konteks layar nyata.
// Headless: stub #dock-area, localStorage memori, snapshot monitor O15 di store.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyProject } from "../../src/data/sample";
import { addNode, enableMulti } from "../../src/domain/multiO";
import type { Project } from "../../src/domain/types";
import type { WindowO15Monitor } from "../../src/adapters/windowO15";
import { layoutStore } from "../../src/state/layout";
import { projectStore } from "../../src/state/project";
import { windowO12Store } from "../../src/state/windowO12";
import {
  KUSTOM_O18, listPresetsO18, loadPresetDataO18, saveKustomO18, screenConfigKeyO18,
} from "../../src/state/presetO18";
import { pakaiPresetO18, presetCtxO18, sinkronLayarO18 } from "../../src/state/presetO18Wiring";
import { wsMenu } from "../../src/registry/commands";
import { PRESETS } from "../../src/docking/presets";

const area = { w: 1200, h: 700 };
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    getElementById: (id: string) =>
      id === "dock-area" ? { clientWidth: area.w, clientHeight: area.h } : null,
    querySelector: () => null,
  },
});

function pasangLocalStorage(): Map<string, string> {
  const data = new Map<string, string>();
  const ls = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, String(v)); },
    removeItem: (k: string) => { data.delete(k); },
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() { return data.size; },
  };
  (globalThis as unknown as { localStorage?: unknown }).localStorage = ls;
  return data;
}
function lepasLocalStorage(): void {
  delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
}

const monitor = (id: string, primary: boolean): WindowO15Monitor => ({
  id, name: id, x: 0, y: 0, width: 1920, height: 1080,
  workX: 0, workY: 0, workWidth: 1920, workHeight: 1040, scaleFactor: 1, primary,
});

function proyek(): Project {
  let p = emptyProject("P-O18-12", "Proyek O18", "Lampung Selatan", false);
  p = { ...p, items: [{ id: "A1", level: 0, type: "group", name: "BAB" }, { id: "A2", level: 1, type: "item", name: "Beton", unit: "m3", qty: 1, price: 1000 }] };
  p = enableMulti(p, "RAB Induk");
  p = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "RAB Kedua" });
  return p;
}

function siapkan(): Project {
  pasangLocalStorage();
  const p = proyek();
  projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
  windowO12Store.set({
    byProject: {
      [p.id]: {
        projectId: p.id, monitors: [monitor("M1", true), monitor("M2", false)], primary: "M1",
        records: [], lastMessage: null, lastError: null,
      },
    },
  });
  const presets = PRESETS.map((x) => x.build());
  layoutStore.set({ ws: PRESETS[0].id, live: { [PRESETS[0].id]: presets[0] }, custom: [], hist: [], flyout: null });
  return p;
}

test("ctx O18 memakai area dock, monitor O15, layar aktif, validitas panel dan jadwal", () => {
  const p = siapkan();
  const ctx = presetCtxO18(p.id);
  assert.deepEqual(ctx.area, { w: 1200, h: 700 });
  assert.deepEqual((ctx.screens ?? []).map((s) => s.id), ["M1", "M2"]);
  assert.equal(ctx.currentScreen, "M1");
  assert.equal(ctx.valid?.("doc.rab"), true);
  assert.equal(ctx.valid?.("tool.tidak-ada"), false);
  assert.equal(ctx.hasSchedule, false);
  lepasLocalStorage();
});

test("sinkronLayarO18 menyimpan konfigurasi layar ke kunci O18 (bukan kunci O11)", () => {
  const p = siapkan();
  sinkronLayarO18();
  const data = loadPresetDataO18().data;
  assert.equal(data.lastKey, screenConfigKeyO18(presetCtxO18(p.id).screens));
  const ls = (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage;
  assert.ok(ls.getItem("tr.o18.workspace.v1"), "data O18 tersimpan di kuncinya sendiri");
  assert.equal(ls.getItem("tr.project.v1"), null, "tidak menyentuh penyimpanan O11");
  lepasLocalStorage();
});

test("menu workspace memuat preset O18 (termasuk Kustom) dan menerapkannya", async () => {
  siapkan();
  const labels = wsMenu().map((m) => m.label ?? m.head ?? "");
  for (const nama of ["Standar", "Fokus RAB", "Dual Monitor", "Kustom"]) {
    assert.ok(labels.some((l) => l.startsWith(nama)), `menu harus memuat ${nama}: ${labels.join(" | ")}`);
  }
  const item = wsMenu().find((m) => (m.label ?? "").startsWith("Fokus RAB"));
  assert.ok(item?.run);
  item.run();
  await Promise.resolve();
  assert.equal(layoutStore.get().ws, "fokus-rab");
  lepasLocalStorage();
});

test("pakaiPresetO18 dual-monitor: layout diterapkan dan panel layar kedua dilaporkan jujur", async () => {
  siapkan();
  const r = await pakaiPresetO18("dual-monitor");
  assert.equal(r.ok, true, r.message);
  assert.equal(layoutStore.get().ws, "dual-monitor");
  assert.match(r.message, /layar kedua 0\/3/);
  lepasLocalStorage();
});

test("pakaiPresetO18 Kustom tanpa workspace kustom ditolak tanpa mengubah workspace", async () => {
  siapkan();
  const ws0 = layoutStore.get().ws;
  const r = await pakaiPresetO18(KUSTOM_O18);
  assert.equal(r.ok, false);
  assert.match(r.message, /Kustom|workspace/i);
  assert.equal(layoutStore.get().ws, ws0);
  lepasLocalStorage();
});

test("simpan workspace sebagai Kustom mencatatnya untuk konfigurasi layar ini", () => {
  const p = siapkan();
  const id = saveKustomO18("Kustom Uji", presetCtxO18(p.id));
  assert.ok(id);
  const cfg = loadPresetDataO18().data.configs[screenConfigKeyO18(presetCtxO18(p.id).screens)];
  assert.equal(cfg.lastKustom, id);
  assert.ok(listPresetsO18().some((x) => x.kustom));
  lepasLocalStorage();
});
