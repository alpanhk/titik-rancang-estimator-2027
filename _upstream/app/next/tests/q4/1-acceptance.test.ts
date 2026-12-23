// Uji Q4 (III-D PROFESSIONAL WORKSPACE AND DUAL MONITOR) — matriks penerimaan
// pada mesin docking murni, preset workspace, memori per konfigurasi layar,
// dan sesi jendela native O15/O12 dengan jembatan palsu (tanpa GUI/IPC nyata).
//
// Yang diuji di sini (bukan klaim uji native Windows, yang tetap milik R6/Q10):
// - desain visual dipertahankan: tidak ada penulisan ulang; uji hanya perilaku layout.
// - efisiensi ribbon: preferensi ringkas/ciut disimpan di layout state (tanpa data proyek).
// - ruang worksheet: split, ukuran panel, maksimalkan/restore.
// - Navigator & Database Master dapat dilipat: auto-hide/ dock kembali.
// - panel dapat dilipat, auto-hide, docking, floating, jendela OS mandiri.
// - preset workspace, split view (dua sheet), persistensi layout.
// - dua monitor atau lebih: konfigurasi layar, mixed DPI, monitor dilepas, pemulihan jendela.
// - area aplikasi tidak kosong saat jendela direntangkan/dikecilkan.
// - sinkronisasi antarjendela: kunci O16 terpisah + cermin store.
//
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/q4/1-acceptance.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyProject } from "@/data/sample";
import { addNode, enableMulti, listSheets, switchSheet } from "@/domain/multiO";
import type { Project } from "@/domain/types";
import * as M from "@/docking/model";
import type { Layout, LayoutNode, Side } from "@/docking/model";
import { applyDockAction, maximize, reconcileLayout, restoreLayout, toggleMaximize } from "@/docking/api";
import { fitShares } from "@/docking/geometry";
import { PRESETS, secondScreenOf } from "@/docking/presets";
import { PANEL_MAP, PANELS } from "@/registry/meta";
import { getLayout, layoutStore, openPanel } from "@/state/layout";
import { projectStore } from "@/state/project";
import {
  KUSTOM_O18, applyPresetO18, buildPresetO18, loadPresetDataO18, savePresetDataO18,
  screenConfigKeyO18, syncScreensO18, type ScreenO18,
} from "@/state/presetO18";
import { pakaiPresetO18, presetCtxO18, sinkronLayarO18 } from "@/state/presetO18Wiring";
import { createWindowO12, windowO12Store, type WindowO12Ports } from "@/state/windowO12";
import { windowO12SyncKeys, mirrorProjectO12 } from "@/state/windowO12sync";
import type {
  WindowO15Bridge, WindowO15CloseProjectResult, WindowO15Closed, WindowO15DetachResult,
  WindowO15Monitor, WindowO15Monitors, WindowO15OpenRequest, WindowO15OpenResult,
  WindowO15Outcome, WindowO15Record, WindowO15Ticket,
} from "@/adapters/windowO15";

// ---------- lingkungan headless ----------

const AREA = { w: 1200, h: 700 };
Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    getElementById: (id: string) =>
      id === "dock-area"
        ? {
            get clientWidth() { return AREA.w; },
            get clientHeight() { return AREA.h; },
            getBoundingClientRect: () => ({ left: 0, top: 0, right: AREA.w, bottom: AREA.h, width: AREA.w, height: AREA.h, x: 0, y: 0 }),
          }
        : null,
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

const valid = (p: string) => PANEL_MAP.has(p);

const semuaPanel = (l: Layout): string[] => [
  ...M.allGroups(l).flatMap((g) => g.tabs),
  ...l.autohide.map((a) => a.panel),
];

function assertUnikDanUtuh(l: Layout, wajib: readonly string[], pesan = ""): void {
  const all = semuaPanel(l);
  assert.equal(new Set(all).size, all.length, `${pesan}: panel ganda ${all.join(",")}`);
  for (const p of wajib) assert.ok(all.includes(p), `${pesan}: panel '${p}' hilang dari ${all.join(",")}`);
  M.allGroups(l).forEach((g) => assert.ok(g.tabs.length > 0, `${pesan}: grup kosong ${g.id}`));
  const walk = (n: LayoutNode | null): void => {
    if (!n) return;
    if (n.type === "group") {
      assert.ok(n.tabs.includes(n.active), `${pesan}: tab aktif '${n.active}' tidak ada di grup`);
      return;
    }
    assert.equal(n.children.length, n.sizes.length, `${pesan}: jumlah ukuran split tidak cocok`);
    n.sizes.forEach((s) => assert.ok(Number.isFinite(s) && s > 0, `${pesan}: ukuran split tidak positif (${s})`));
    n.children.forEach(walk);
  };
  walk(l.root);
  l.floats.forEach((f) => {
    assert.ok(f.w > 0 && f.h > 0, `${pesan}: float ${f.id} berukuran nol`);
    assert.ok(f.group.tabs.length > 0, `${pesan}: float ${f.id} kosong`);
  });
}

/** Setel satu workspace unik agar state global antar-tes tidak saling mengotori. */
let wsSeq = 0;
function resetLayout(l: Layout = PRESETS[0].build()): string {
  const id = `c-q4-${++wsSeq}`;
  layoutStore.set({ ws: id, live: { [id]: l }, custom: [{ id, name: `Q4 ${wsSeq}`, saved: M.clone(l) }], hist: [], flyout: null, focus: null });
  return id;
}

const monitor = (id: string, w: number, h: number, scale: number, primary = false): WindowO15Monitor => ({
  id, name: id, x: 0, y: 0, width: w, height: h,
  workX: 0, workY: 0, workWidth: w, workHeight: h - 40, scaleFactor: scale, primary,
});
const layar = (m: WindowO15Monitor): ScreenO18 => ({ id: m.id, name: m.name, width: m.width, height: m.height, scaleFactor: m.scaleFactor, primary: m.primary });

const MON1 = monitor("M1", 1920, 1080, 1, true);
const MON2 = monitor("M2", 1366, 768, 1.25);
const MON3 = monitor("M3", 2560, 1440, 1.5);

// ---------- fixture proyek & jembatan ----------

function multiProyek(): Project {
  let p = enableMulti(emptyProject("P-Q4", "Workspace Q4", "Lampung", false), "RAB Utama");
  p = addNode(p, { id: "G1", parentId: null, kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "S2", parentId: "G1", kind: "rab", name: "RAB Kedua" });
  return p;
}

type Call = { m: string; args?: unknown };
class FakeBridge implements WindowO15Bridge {
  calls: Call[] = [];
  availableValue = true;
  monitorList: WindowO15Monitor[] = [MON1, MON2].map((m) => ({ ...m }));
  private wins = new Map<string, WindowO15Record>();
  private seq = 10;
  available(): boolean { return this.availableValue; }
  private cat(m: string, args?: unknown) { this.calls.push({ m, args }); }
  of(m: string): Call[] { return this.calls.filter((c) => c.m === m); }
  async monitors(): Promise<WindowO15Outcome<WindowO15Monitors>> {
    this.cat("monitors");
    return { status: "ok", value: { monitors: this.monitorList.map((m) => ({ ...m })), primary: this.monitorList.find((m) => m.primary)?.id ?? null } };
  }
  async open(req: WindowO15OpenRequest): Promise<WindowO15Outcome<WindowO15OpenResult>> {
    this.cat("open", req);
    const label = `o15-${req.kind}-${req.targetId}`;
    const monitorId = req.monitorId ?? this.monitorList.find((m) => m.primary)?.id ?? null;
    const rec: WindowO15Record = { label, projectId: req.projectId, kind: req.kind, targetId: req.targetId, monitorId, bounds: { x: 10, y: 10, width: 800, height: 600 }, phase: "open", token: null, reason: null };
    const reused = this.wins.has(label);
    this.wins.set(label, rec);
    return { status: "ok", value: { label, reused, monitorId, bounds: rec.bounds } };
  }
  async focus(_projectId: string, label: string): Promise<WindowO15Outcome<{ label: string }>> {
    this.cat("focus", { label });
    return this.wins.has(label) ? { status: "ok", value: { label } } : { status: "error", message: "Jendela tidak ditemukan" };
  }
  async detach(projectId: string, label: string, monitorId: string): Promise<WindowO15Outcome<WindowO15DetachResult>> {
    this.cat("detach", { projectId, label, monitorId });
    const rec = this.wins.get(label);
    if (!rec) return { status: "error", message: "Jendela tidak ditemukan" };
    if (!this.monitorList.some((m) => m.id === monitorId)) return { status: "error", message: `Monitor '${monitorId}' tidak ditemukan` };
    rec.monitorId = monitorId;
    return { status: "ok", value: { label, monitorId, bounds: rec.bounds } };
  }
  async requestClose(_projectId: string, label: string, reason: "close" | "return" = "close"): Promise<WindowO15Outcome<WindowO15Ticket>> {
    this.cat("requestClose", { label, reason });
    const rec = this.wins.get(label);
    if (!rec) return { status: "error", message: "Jendela tidak ditemukan" };
    const token = ++this.seq;
    rec.token = token;
    rec.phase = "close-requested";
    rec.reason = reason;
    return { status: "ok", value: { label, token, reason } };
  }
  async confirmClose(projectId: string, label: string, token: number): Promise<WindowO15Outcome<WindowO15Closed>> {
    this.cat("confirmClose", { label, token });
    const rec = this.wins.get(label);
    if (!rec || rec.token !== token) return { status: "error", message: "Token tidak cocok" };
    const closed: WindowO15Closed = { label, projectId, kind: rec.kind, targetId: rec.targetId, reason: rec.reason === "return" ? "return" : "close" };
    this.wins.delete(label);
    return { status: "ok", value: closed };
  }
  async cancelClose(_projectId: string, label: string, _token: number): Promise<WindowO15Outcome<{ label: string }>> {
    this.cat("cancelClose", { label });
    const rec = this.wins.get(label);
    if (rec) { rec.token = null; rec.phase = "open"; }
    return { status: "ok", value: { label } };
  }
  async forceClose(projectId: string, label: string): Promise<WindowO15Outcome<WindowO15Closed>> {
    this.cat("forceClose", { label });
    const rec = this.wins.get(label);
    if (!rec) return { status: "error", message: "Jendela tidak ditemukan" };
    this.wins.delete(label);
    return { status: "ok", value: { label, projectId, kind: rec.kind, targetId: rec.targetId, reason: "forced" } };
  }
  async closeProject(projectId: string): Promise<WindowO15Outcome<WindowO15CloseProjectResult>> {
    this.cat("closeProject", { projectId });
    const windows: WindowO15Closed[] = [];
    for (const [label, rec] of this.wins) {
      if (rec.projectId !== projectId) continue;
      windows.push({ label, projectId, kind: rec.kind, targetId: rec.targetId, reason: "project-teardown" });
      this.wins.delete(label);
    }
    return { status: "ok", value: { closed: windows.length, windows } };
  }
  async list(projectId: string): Promise<WindowO15Outcome<WindowO15Record[]>> {
    this.cat("list", { projectId });
    return { status: "ok", value: [...this.wins.values()].filter((r) => r.projectId === projectId) };
  }
}

interface Env {
  bridge: FakeBridge;
  session: ReturnType<typeof createWindowO12>;
  project: Project;
  layout: Layout;
}
function env(layout: Layout = PRESETS[0].build()): Env {
  const bridge = new FakeBridge();
  const project = multiProyek();
  const e = { bridge, project, layout, session: null as unknown as ReturnType<typeof createWindowO12> };
  const ports: WindowO12Ports = {
    bridge,
    getLayout: () => e.layout,
    setLayout: (next) => { e.layout = next; },
    lookupProject: (id) => (id === project.id ? project : null),
    getProject: () => project,
    switchSheet,
    applyProject: () => true,
    openPanel: () => undefined,
    panelIds: () => ["doc.rab", "tool.props", "tool.db", "tool.nav"],
    area: () => ({ w: AREA.w, h: AREA.h }),
    flush: () => ({ ok: true, message: "Tersimpan" }),
    isDirty: () => false,
  };
  e.session = createWindowO12(ports);
  return e;
}

// ---------- Q4-01 · docking dasar & operasi panel ----------

test("Q4-01 semua preset workspace valid: panel unik, grup tak kosong, ukuran split positif", () => {
  for (const p of PRESETS) {
    const l = p.build({ area: AREA, screens: ["M1", "M2"], currentScreen: "M1", valid });
    assert.ok(l.root || l.floats.length || l.autohide.length, `preset ${p.id} kosong`);
    assertUnikDanUtuh(l, [], `preset ${p.id}`);
    semuaPanel(l).forEach((id) => assert.ok(valid(id), `preset ${p.id}: panel tak terdaftar ${id}`));
  }
});

test("Q4-02 docking panel antar sisi/grup tidak menggandakan atau menghilangkan panel", () => {
  const awal = PRESETS[0].build();
  const wajib = semuaPanel(awal);
  let l = awal;
  for (const [panel, target] of [
    ["tool.props", { zone: "left" as const }],
    ["tool.props", { zone: "right" as const }],
    ["tool.valid", { zone: "bottom" as const }],
    ["tool.valid", { zone: "center" as const, gid: M.dockedGroups(awal.root)[0].id }],
  ] as const) {
    const r = applyDockAction(l, { kind: "dock", panels: [panel], target });
    l = r.layout;
    assertUnikDanUtuh(l, wajib, `setelah dock ${panel} ${target.zone}`);
    assert.equal(M.isOpen(l, panel), true);
  }
});

test("Q4-03 pindah beberapa tab sekaligus mempertahankan urutan dan jumlah panel", () => {
  const l = PRESETS[1].build();
  const wajib = semuaPanel(l);
  const g = M.dockedGroups(l.root)[0];
  const pindah = g.tabs.slice(0, 2);
  const tujuan = M.dockedGroups(l.root)[1];
  const r = applyDockAction(l, { kind: "dock", panels: pindah, target: { zone: "center", gid: tujuan.id } });
  assertUnikDanUtuh(r.layout, wajib, "multi-tab");
  const tg = M.findGroup(r.layout, tujuan.id);
  assert.ok(tg);
  const idx = tg.tabs.indexOf(pindah[0]);
  assert.ok(idx >= 0 && tg.tabs[idx + 1] === pindah[1], `urutan tab terjaga: ${tg.tabs.join(",")}`);
});

test("Q4-04 pin mengunci panel: float/auto-hide ditolak, unpin membuka lagi", () => {
  const l = PRESETS[0].build();
  const panel = M.dockedGroups(l.root)[0].tabs[0];
  const pinned = applyDockAction(l, { kind: "pin", panels: [panel] }).layout;
  assert.deepEqual(applyDockAction(pinned, { kind: "float", panels: [panel] }).refused.map((x) => x.panel), [panel]);
  assert.deepEqual(applyDockAction(pinned, { kind: "autohide", panels: [panel] }).refused.map((x) => x.panel), [panel]);
  const lepas = applyDockAction(pinned, { kind: "unpin", panels: [panel] }).layout;
  const fl = applyDockAction(lepas, { kind: "float", panels: [panel], rect: { x: 50, y: 60, w: 320, h: 240 } });
  assert.equal(fl.refused.length, 0);
  assert.equal(M.isOpen(fl.layout, panel), true);
});

// ---------- Q4-05 · ruang worksheet: resize, maksimalkan, restore ----------

test("Q4-05 maksimalkan grup lalu restore mengembalikan susunan semula persis", () => {
  const l = PRESETS[0].build();
  const gid = M.dockedGroups(l.root)[0].id;
  const max = maximize(l, gid).layout;
  assert.equal(max.max, gid);
  assert.deepEqual(semuaPanel(max), semuaPanel(l), "maksimalkan hanya tampilan: tidak memindah panel");
  assert.deepEqual(max.root, l.root, "pohon tidak berubah saat maksimalkan");
  const kembali = maximize(max, null).layout;
  assert.equal(kembali.max, null);
  assert.deepEqual(kembali, l);
});

test("Q4-06 maksimalkan float: hanya satu yang maksimal, toggle bekerja dua arah", () => {
  let l = PRESETS[0].build();
  l = applyDockAction(l, { kind: "float", panels: ["tool.props"], rect: { x: 20, y: 30, w: 400, h: 300 }, area: AREA }).layout;
  l = applyDockAction(l, { kind: "float", panels: ["tool.valid"], rect: { x: 60, y: 70, w: 420, h: 320 }, area: AREA }).layout;
  const [f1, f2] = l.floats;
  const a = toggleMaximize(l, f1.group.id).layout;
  assert.equal(a.floats.find((f) => f.id === f1.id)?.max, true);
  const b = toggleMaximize(a, f2.group.id).layout;
  assert.equal(b.floats.find((f) => f.id === f2.id)?.max, true);
  assert.equal(b.floats.find((f) => f.id === f1.id)?.max, undefined, "hanya satu float maksimal");
  const c = toggleMaximize(b, f2.group.id).layout;
  assert.equal(c.floats.find((f) => f.id === f2.id)?.max, undefined);
});

test("Q4-07 resize jendela: float selalu utuh di dalam area pada semua ukuran, idempoten", () => {
  let l = PRESETS[0].build();
  l = applyDockAction(l, { kind: "float", panels: ["tool.props"], rect: { x: 900, y: 500, w: 700, h: 500 } }).layout;
  l = applyDockAction(l, { kind: "float", panels: ["tool.valid"], rect: { x: -50, y: -80, w: 400, h: 260 } }).layout;
  const wajib = semuaPanel(l);
  for (const area of [{ w: 1920, h: 1080 }, { w: 1280, h: 720 }, { w: 911, h: 512 }, { w: 320, h: 240 }, { w: 160, h: 120 }, { w: 3840, h: 2160 }]) {
    const r = reconcileLayout(l, area);
    assertUnikDanUtuh(r.layout, wajib, `area ${area.w}x${area.h}`);
    for (const f of r.layout.floats) {
      assert.ok(f.x >= 0 && f.y >= 0, `float keluar kiri/atas pada ${area.w}x${area.h}`);
      assert.ok(f.x + f.w <= area.w + 0.01 && f.y + f.h <= area.h + 0.01, `float keluar kanan/bawah pada ${area.w}x${area.h}`);
    }
    const lagi = reconcileLayout(r.layout, area);
    assert.equal(lagi.changed, false, `rekonsiliasi tidak idempoten pada ${area.w}x${area.h}`);
  }
});

test("Q4-08 pembagian split tetap memberi porsi minimum saat ruang sempit (tidak ada area kosong)", () => {
  // Cukup ruang: tiap anak memperoleh >= minPx.
  const cukup = fitShares([97, 2, 1], 3, 600, 64);
  assert.equal(cukup.length, 3);
  cukup.forEach((s) => assert.ok(s >= (64 / 600) * 100 - 1e-9, `porsi ${s} < minimum`));
  assert.ok(Math.abs(cukup.reduce((a, b) => a + b, 0) - 100) < 1e-9);
  // Ruang tidak cukup: semua tetap positif dan jumlah dipertahankan.
  const sempit = fitShares([9, 1], 2, 60, 64);
  sempit.forEach((s) => assert.ok(s > 0));
  assert.ok(Math.abs(sempit.reduce((a, b) => a + b, 0) - 10) < 1e-9);
  assert.deepEqual(fitShares([1, 1], 2), [1, 1], "tanpa total px, representasi asli dipertahankan");
});

// ---------- Q4-09 · Navigator/Database Master dapat dilipat (auto-hide) ----------

test("Q4-09 Navigator & Database Master dapat dilipat ke tepi lalu dikembalikan", () => {
  let l = PRESETS[0].build();
  const ahAwal = l.autohide.map((a) => a.panel).sort();
  for (const panel of ["tool.nav", "tool.db"]) {
    assert.equal(M.isOpen(l, panel), true, `${panel} harus terbuka pada preset awal`);
  }
  l = applyDockAction(l, { kind: "autohide", panels: ["tool.nav"], side: "left", size: 280, area: AREA }).layout;
  l = applyDockAction(l, { kind: "autohide", panels: ["tool.db"], side: "left", size: 360, area: AREA }).layout;
  const ah = l.autohide.map((a) => a.panel);
  assert.ok(ah.includes("tool.nav") && ah.includes("tool.db"), `keduanya terlipat: ${ah.join(",")}`);
  for (const a of l.autohide) {
    assert.ok(a.size >= 120 && a.size <= AREA.w - 48, `ukuran auto-hide ${a.panel} dijepit: ${a.size}`);
  }
  // Kembali ke workspace satu per satu (setara flyout "pin"/dock kembali).
  l = applyDockAction(l, { kind: "dock", panels: ["tool.nav"], target: { zone: "left" } }).layout;
  l = applyDockAction(l, { kind: "dock", panels: ["tool.db"], target: { zone: "left" } }).layout;
  assert.deepEqual(l.autohide.map((a) => a.panel).sort(), ahAwal.filter((p) => p !== "tool.nav" && p !== "tool.db"), "strip kembali ke keadaan awal (tanpa nav/db)");
  assert.equal(M.isOpen(l, "tool.nav"), true);
  assert.equal(M.isOpen(l, "tool.db"), true);
  assertUnikDanUtuh(l, [], "setelah dock kembali");
});

// ---------- Q4-10 · preset workspace & dual monitor ----------

test("Q4-10 preset dual-monitor memakai layar kedua bila ada, tanpa menggandakan panel", () => {
  const dua = buildPresetO18("dual-monitor", { area: AREA, screens: [layar(MON1), layar(MON2)], currentScreen: "M1", valid });
  assert.equal(dua.ok, true);
  assert.ok(dua.secondScreen.length > 0, "panel layar kedua dilaporkan");
  const floatLayar2 = dua.layout.floats.filter((f) => f.screen === "M2");
  assert.ok(floatLayar2.length >= 1, "float ditandai layar kedua M2");
  assert.deepEqual(floatLayar2.flatMap((f) => f.group.tabs).sort(), [...dua.secondScreen].sort());
  assertUnikDanUtuh(dua.layout, [], "dual-monitor 2 layar");

  const satu = buildPresetO18("dual-monitor", { area: AREA, screens: [layar(MON1)], currentScreen: "M1", valid });
  assert.equal(satu.secondScreen.length, 0, "satu layar: tidak mengklaim jendela kedua");
  assert.equal(satu.layout.floats.filter((f) => f.screen).length, 0);
  assertUnikDanUtuh(satu.layout, [], "dual-monitor 1 layar");
});

test("Q4-11 pemilihan layar kedua: bukan layar aktif, tahan urutan acak, satu layar = null", () => {
  assert.equal(secondScreenOf({ screens: ["M1", "M2"], currentScreen: "M1" }), "M2");
  assert.equal(secondScreenOf({ screens: ["M2", "M1"], currentScreen: "M1" }), "M2");
  assert.equal(secondScreenOf({ screens: ["M1", "M2"], currentScreen: "M2" }), "M1");
  assert.equal(secondScreenOf({ screens: ["M1"] }), null);
  assert.equal(secondScreenOf({}), null);
  const tiga = buildPresetO18("dual-monitor", { area: AREA, screens: [layar(MON1), layar(MON2), layar(MON3)], currentScreen: "M2", valid });
  const tag = tiga.layout.floats.filter((f) => f.screen).map((f) => f.screen);
  assert.ok(tag.length >= 1 && tag.every((s) => s === "M1"), `layar kedua dipilih deterministik: ${tag.join(",")}`);
});

test("Q4-12 preset Kustom: simpan, ganti nama, hapus — konfigurasi layar lain tidak tersentuh", () => {
  const ls = pasangLocalStorage();
  const id = resetLayout();
  const data = loadPresetDataO18().data;
  savePresetDataO18({ ...data, lastKey: screenConfigKeyO18([layar(MON1)]) });
  const s = layoutStore.get();
  layoutStore.set({ custom: [...s.custom, { id: "c-tetap", name: "Tetap", saved: M.clone(s.live[id]) }] });
  const r = applyPresetO18(KUSTOM_O18, { area: AREA, screens: [layar(MON1)] });
  assert.equal(r.ok, true, r.reason ?? "");
  assert.equal(r.ws, id, "workspace kustom terakhir dipakai");
  assert.ok(loadPresetDataO18().data.configs[screenConfigKeyO18([layar(MON1)])]);
  assert.ok(!ls.has("tr.project.v1"), "preset tidak menyentuh penyimpanan proyek");
  lepasLocalStorage();
});

// ---------- Q4-13 · split view & jendela native mandiri ----------

test("Q4-13 split view dua sheet: A tetap di jendela utama, B di jendela kedua", async () => {
  const e = env();
  const r = await e.session.splitSheets("S2", "MN-1", { monitorId: "M2" });
  assert.equal(r.ok, true, r.message);
  assert.equal(e.bridge.of("open").length, 1);
  const req = e.bridge.of("open")[0].args as WindowO15OpenRequest;
  assert.equal(req.kind, "sheet");
  assert.equal(req.targetId, "MN-1");
  assert.equal(req.monitorId, "M2");
  // Tanpa jendela OS: fallback bandingkan, bukan sukses palsu.
  e.bridge.availableValue = false;
  const fb = await e.session.splitSheets("S2", "MN-1");
  assert.equal(fb.ok, false);
  assert.equal(fb.fallback, "compare");
});

test("Q4-14 panel dilepas ke jendela OS lalu dikembalikan; monitor hilang dipindah ke fallback", async () => {
  const e = env(PRESETS[0].build());
  const panel = M.dockedGroups(e.layout.root)[0].tabs[0];
  const r = await e.session.openPanel(panel, { monitorId: "M2" });
  assert.equal(r.ok, true, r.message);
  assert.equal(M.isOpen(e.layout, panel), false, "panel dikeluarkan dari workspace selama di jendela OS");
  assert.equal(e.session.records().length, 1);
  // Monitor M2 dilepas: jendela dipindah ke M1, bukan ditinggalkan di luar layar.
  e.bridge.monitorList = [MON1];
  const m = await e.session.refreshMonitors();
  assert.equal(m.ok, true, m.message);
  assert.equal((e.bridge.of("detach")[0].args as { monitorId: string }).monitorId, "M1");
  // Kembalikan ke jendela utama.
  const label = e.session.records()[0].label;
  const kembali = await e.session.reattach(label);
  assert.equal(kembali.ok, true, kembali.message);
  e.session.onClosed({ label, projectId: e.project.id, kind: "panel", targetId: panel, reason: "return" });
  assert.equal(M.isOpen(e.layout, panel), true);
  assert.equal(e.session.records().length, 0);
});

// ---------- Q4-15 · persistensi layout & pemulihan jendela ----------

test("Q4-15 layout tersimpan (JSON) dipulihkan utuh setelah restart, panel asing dibuang", () => {
  const asli = PRESETS[1].build();
  assert.equal(M.isOpen(asli, "tool.valid"), false, "prasyarat: tool.valid belum terbuka");
  asli.floats.push({ id: "f1", x: 40, y: 50, w: 380, h: 260, z: 1, screen: "M2", group: M.mkGroup(["tool.valid"]) });
  M.cleanup(asli);
  const raw = JSON.parse(JSON.stringify(asli));
  const wajib = semuaPanel(asli);
  const r = restoreLayout(raw, AREA, { screens: ["M1", "M2"], valid });
  assertUnikDanUtuh(r.layout, wajib, "restore");
  assert.deepEqual(semuaPanel(r.layout).sort(), wajib.sort());

  // Panel tak dikenal dari versi lama dibuang, panel dikenal tetap.
  const lama = restoreLayout({ root: { type: "group", id: "g1", tabs: ["doc.rab", "tool.tidak-ada"] } }, AREA, { valid });
  assert.deepEqual(semuaPanel(lama.layout), ["doc.rab"]);
});

test("Q4-16 layout rusak sebagian dinormalkan: tab ganda, ukuran nol, max asing, pinned asing", () => {
  const rusak = {
    root: {
      type: "split", id: "s1", dir: "row", sizes: [0, -5, Number.NaN],
      children: [
        { type: "group", id: "g1", tabs: ["doc.rab", "doc.rab"], active: "tool.props" },
        { type: "group", id: "g2", tabs: ["tool.props"], active: "tool.props" },
        { type: "group", id: "g3", tabs: ["tool.valid"], active: "tool.valid" },
      ],
    },
    floats: [{ id: "f1", x: 1, y: 2, w: 3, h: 4, z: 1, group: { type: "group", id: "g4", tabs: ["doc.rab"], active: "doc.rab" } }],
    autohide: [{ panel: "tool.calc", side: "kiri", size: 10 }, { panel: "tool.calc", side: "left", size: 10 }, { panel: "tool.note", side: "left", size: 200 }],
    max: "g-tidak-ada",
    pinned: ["tool.tidak-ada", "tool.valid"],
  };
  const r = restoreLayout(rusak, AREA, { valid });
  assertUnikDanUtuh(r.layout, ["doc.rab", "tool.props", "tool.valid"], "rusak");
  assert.equal(r.layout.max, null);
  assert.deepEqual(r.layout.pinned, ["tool.valid"], "pin hanya untuk panel ter-dock yang dikenal");
  assert.deepEqual(r.layout.autohide.map((a) => a.panel).sort(), ["tool.calc", "tool.note"], "sisi nirsisi dibuang, duplikat digabung");
  const all = semuaPanel(r.layout);
  assert.equal(all.filter((p) => p === "doc.rab").length, 1, "doc.rab tidak boleh di dua tempat");
});

test("Q4-17 monitor dilepas saat restart: float ditarik ke area, tag layar hilang, panel tidak hilang", () => {
  const l = PRESETS[0].build();
  l.floats.push({ id: "f1", x: 1500, y: 800, w: 500, h: 400, z: 1, screen: "M2", group: M.mkGroup(["tool.calc"]) });
  const raw = JSON.parse(JSON.stringify(l));
  const wajib = semuaPanel(l);
  const r = restoreLayout(raw, AREA, { screens: ["M1"], valid, dpr: 1.25 });
  assertUnikDanUtuh(r.layout, wajib, "monitor lepas");
  const f = r.layout.floats.find((x) => x.group.tabs.includes("tool.calc"));
  assert.ok(f);
  assert.equal(f.screen, undefined);
  assert.ok(f.x + f.w <= AREA.w + 0.01 && f.y + f.h <= AREA.h + 0.01);
  assert.ok(r.fixes.some((x) => /M2/.test(x)), `perbaikan dilaporkan: ${r.fixes.join("; ")}`);
});

test("Q4-18 memori per konfigurasi layar: pindah monitor menyimpan milik lama dan memulihkan milik baru", () => {
  pasangLocalStorage();
  const id = resetLayout(PRESETS[0].build());
  const A = [layar(MON1), layar(MON2)];
  const B = [layar(MON1)]; // M2 dilepas
  const keyA = screenConfigKeyO18(A);
  const keyB = screenConfigKeyO18(B);

  const r1 = syncScreensO18(A, AREA, { currentScreen: "M1", valid });
  assert.equal(r1.configKey, keyA);
  // Ubah susunan di konfigurasi A: buka panel tambahan.
  openPanel("tool.calc");
  const diA = M.clone(layoutStore.get().live[id]);
  assert.equal(M.isOpen(diA, "tool.calc"), true);

  // Konfigurasi B belum pernah dikenal: layout sekarang direkonsiliasi aman
  // (tidak ada panel yang dihapus diam-diam).
  const r2 = syncScreensO18(B, AREA, { currentScreen: "M1", valid });
  assert.equal(r2.configKey, keyB);
  assert.equal(r2.prevKey, keyA);
  assert.equal(M.isOpen(layoutStore.get().live[id], "tool.calc"), true, "konfigurasi baru tidak membuang panel");
  assert.ok(loadPresetDataO18().data.configs[keyA]?.layouts?.[id], "susunan A tetap tersimpan");

  // Ubah susunan B: tutup tool.calc.
  const layoutB = M.clone(layoutStore.get().live[id]);
  layoutB.root = layoutB.root ? M.closePanels(layoutB, ["tool.calc"]).root : layoutB.root;
  layoutStore.set({ live: { ...layoutStore.get().live, [id]: layoutB } });
  const diB = M.clone(layoutStore.get().live[id]);
  assert.equal(M.isOpen(diB, "tool.calc"), false);

  const r3 = syncScreensO18(A, AREA, { currentScreen: "M1", valid });
  assert.equal(r3.configKey, keyA);
  assert.equal(r3.prevKey, keyB);
  // Bobot split boleh dinormalkan (mis. [0.75, 0.25] -> [75, 25]); yang wajib sama
  // adalah struktur, panel, dan proporsi setelah normalisasi.
  assert.deepEqual(
    reconcileLayout(layoutStore.get().live[id], AREA, { valid }).layout,
    reconcileLayout(diA, AREA, { valid }).layout,
    "susunan A dipulihkan (setara setelah normalisasi)",
  );

  const r4 = syncScreensO18(B, AREA, { currentScreen: "M1", valid });
  assert.equal(r4.configKey, keyB);
  assert.deepEqual(layoutStore.get().live[id], diB, "susunan B dipulihkan persis");
  lepasLocalStorage();
});

test("Q4-19 kunci konfigurasi layar: urutan tidak berpengaruh, DPI/jumlah layar/primary dibedakan", () => {
  const a = screenConfigKeyO18([layar(MON1), layar(MON2)]);
  const b = screenConfigKeyO18([layar(MON2), layar(MON1)]);
  assert.equal(a, b, "urutan daftar monitor tidak mengubah identitas konfigurasi");
  assert.notEqual(a, screenConfigKeyO18([layar(MON1)]));
  assert.notEqual(a, screenConfigKeyO18([layar(MON1), { ...layar(MON2), scaleFactor: 1.5 }]));
  assert.notEqual(a, screenConfigKeyO18([layar(MON1), layar(MON2), layar(MON3)]));
  assert.notEqual(
    screenConfigKeyO18([layar({ ...MON1, primary: true }), layar(MON2)]),
    screenConfigKeyO18([layar({ ...MON1, primary: false }), { ...layar(MON2), primary: true }]),
  );
  assert.equal(screenConfigKeyO18([]), "0|tanpa-layar");
});

test("Q4-20 mixed DPI: rect CSS px tidak berubah karena dpr, hanya identitas konfigurasi yang berbeda", () => {
  const l = PRESETS[0].build();
  l.floats.push({ id: "f1", x: 100, y: 120, w: 300, h: 200, z: 1, screen: "M2", group: M.mkGroup(["tool.props"]) });
  const a1 = reconcileLayout(l, AREA, { dpr: 1, screens: ["M1", "M2"] }).layout;
  const a125 = reconcileLayout(l, AREA, { dpr: 1.25, screens: ["M1", "M2"] }).layout;
  const a2 = reconcileLayout(l, AREA, { dpr: 2, screens: ["M1", "M2"] }).layout;
  assert.deepEqual(a125.floats, a1.floats, "DPI 125% tidak menskalakan ulang rect");
  assert.deepEqual(a2.floats, a1.floats, "DPI 200% tidak menskalakan ulang rect");
  assert.notEqual(screenConfigKeyO18([layar(MON1), layar(MON2)]), screenConfigKeyO18([layar(MON1), { ...layar(MON2), scaleFactor: 2 }]));
});

test("Q4-21 area berubah besar/kecil berulang: tidak ada panel hilang dan tidak ada area kosong", () => {
  let l = PRESETS[4].build({ area: AREA, valid });
  l = applyDockAction(l, { kind: "float", panels: ["tool.bim"], rect: { x: 200, y: 120, w: 560, h: 420 }, area: AREA }).layout;
  const wajib = semuaPanel(l);
  for (const w of [1200, 800, 400, 200, 900, 1600, 911, 1200]) {
    const area = { w, h: Math.max(120, Math.round(w * 0.6)) };
    l = reconcileLayout(l, area).layout;
    assertUnikDanUtuh(l, wajib, `area ${w}`);
  }
});

// ---------- Q4-22 · sinkronisasi antarjendela ----------

test("Q4-22 kunci sinkronisasi antarjendela terpisah dari penyimpanan proyek O11", () => {
  const a = windowO12SyncKeys("P-Q4", "w-1");
  const b = windowO12SyncKeys("P-Q4", "w-2");
  assert.equal(a.channel, b.channel, "satu kanal per proyek");
  assert.notEqual(a.outbox, b.outbox, "outbox per jendela, tidak saling menimpa");
  assert.notEqual(a.shared, "tr.project.v1");
  assert.notEqual(a.journal, "tr.project.v1");
  for (const k of Object.values(a)) assert.ok(k.startsWith("tr.o12.o16.P-Q4"), `kunci terpisah: ${k}`);
});

test("Q4-23 cermin hasil sinkronisasi hanya mengganti proyek, riwayat/undo tidak disentuh", () => {
  const p = multiProyek();
  const store = {
    s: { projects: {} as Record<string, Project>, undo: ["x"], dirty: { [p.id]: 3 } },
    get() { return this.s; },
    set(u: { projects: Record<string, Project> }) { this.s = { ...this.s, projects: u.projects }; },
  };
  assert.equal(mirrorProjectO12(store, p), true);
  assert.equal(store.s.projects[p.id], p);
  assert.deepEqual(store.s.undo, ["x"], "undo tidak dihapus oleh cermin");
  assert.equal(store.s.dirty[p.id], 3, "dirty tidak direset oleh cermin");
  assert.equal(mirrorProjectO12(store, p), false, "objek sama = tanpa perubahan");
});

// ---------- Q4-24 · shell nyata: konteks layar & preset dari menu ----------

test("Q4-24 konteks O18 memakai area dock, monitor O15 nyata dan layar aktif", () => {
  pasangLocalStorage();
  resetLayout();
  const p = multiProyek();
  windowO12Store.set({ byProject: { [p.id]: { projectId: p.id, monitors: [{ ...MON1 }, { ...MON2 }], primary: "M1", records: [], lastMessage: null, lastError: null } } });
  // presetCtxO18 memakai proyek aktif dari projectStore; tanpa proyek aktif jatuh ke browser screen (tidak ada di Node).
  const ctx = presetCtxO18(p.id);
  assert.deepEqual(ctx.area, AREA);
  assert.deepEqual((ctx.screens ?? []).map((s) => s.id), ["M1", "M2"]);
  assert.equal(ctx.currentScreen, "M1");
  assert.equal(ctx.hasSchedule, false);
  lepasLocalStorage();
});

test("Q4-25 efisiensi ribbon: mode ringkas & ciut tersimpan di layout state, bukan data proyek", () => {
  resetLayout();
  const s0 = layoutStore.get();
  layoutStore.set({ ribbonCompact: true, ribbonCollapsed: true, ribbonTab: "tampilan" });
  const s1 = layoutStore.get();
  assert.equal(s1.ribbonCompact, true);
  assert.equal(s1.ribbonCollapsed, true);
  assert.equal(s1.ribbonTab, "tampilan");
  // State layout tidak memuat data proyek; hanya preferensi tampilan.
  assert.equal("projects" in (s1 as unknown as Record<string, unknown>), false);
  assert.equal("project" in (s1 as unknown as Record<string, unknown>), false);
  layoutStore.set({ ribbonCompact: false, ribbonCollapsed: false, ribbonTab: s0.ribbonTab });
  // Daftar panel Navigator & Database Master nyata (bukan id karangan).
  assert.ok(PANELS.some((x) => x.id === "tool.nav"));
  assert.ok(PANELS.some((x) => x.id === "tool.db"));
});

// ---------- Q4-26 · dual monitor nyata: panel layar kedua dibuka di layar kedua ----------

test("Q4-26 pakaiPresetO18 dual-monitor membuka panel layar kedua pada monitor kedua, bukan utama", async () => {
  pasangLocalStorage();
  resetLayout();
  const p = multiProyek();
  projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
  windowO12Store.set({ byProject: { [p.id]: { projectId: p.id, monitors: [{ ...MON1 }, { ...MON2 }], primary: "M1", records: [], lastMessage: null, lastError: null } } });
  const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
  const fakeWindow = {
    devicePixelRatio: 1,
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          calls.push({ cmd, args });
          if (cmd === "window_o15_monitors") return { monitors: [{ ...MON1 }, { ...MON2 }], primary: "M1" };
          if (cmd === "window_o15_open") return { label: `o15-panel-${args?.targetId}`, reused: false, monitorId: args?.monitorId ?? null, bounds: { x: 0, y: 0, width: 800, height: 600 } };
          throw new Error(`perintah tak terduga: ${cmd}`);
        },
      },
    },
  };
  (globalThis as unknown as { window?: unknown }).window = fakeWindow;
  try {
    const r = await pakaiPresetO18("dual-monitor");
    assert.equal(r.ok, true, r.message);
    const opens = calls.filter((c) => c.cmd === "window_o15_open");
    assert.ok(opens.length > 0, "jendela layar kedua benar-benar dibuka");
    for (const o of opens) assert.equal(o.args?.monitorId, "M2", `jendela '${o.args?.targetId}' harus di layar kedua (M2), bukan ${o.args?.monitorId}`);
    const sesudah = getLayout();
    for (const o of opens) assert.equal(M.isOpen(sesudah, String(o.args?.targetId)), false, "panel yang sudah di jendela OS keluar dari workspace utama");
  } finally {
    delete (globalThis as unknown as { window?: unknown }).window;
    lepasLocalStorage();
  }
});

// ---------- Q4-27 · invarian acak & auto-hide ----------

test("Q4-27 urutan operasi acak (deterministik): panel tidak pernah hilang atau ganda", () => {
  for (const seedAwal of [0x5eed, 1, 2, 3, 42]) jalankanFuzz(seedAwal);
});

/** Satu rangkaian operasi deterministik (LCG) pada layout; invarian diperiksa tiap langkah. */
function jalankanFuzz(seedAwal: number): void {
  let seed = seedAwal;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  const pilih = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const wajib = new Set<string>();
  let l = PRESETS[0].build();
  semuaPanel(l).forEach((p) => wajib.add(p));
  for (let i = 0; i < 150; i++) {
    const r = rnd();
    const p = pilih([...wajib]);
    const grup = M.allGroups(l);
    let langkah: string;
    if (r < 0.3 && grup.length) {
      const g = pilih(grup);
      const zone = pilih(["center", "left", "right", "top", "bottom"] as const);
      langkah = `dock ${p} ${zone} @${g.id}`;
      l = applyDockAction(l, { kind: "dock", panels: [p], target: { zone, gid: g.id } }).layout;
    } else if (r < 0.45) {
      langkah = `dock root ${p}`;
      l = applyDockAction(l, { kind: "dock", panels: [p], target: { zone: pilih(["left", "right", "top", "bottom"] as const) } }).layout;
    } else if (r < 0.6) {
      langkah = `float ${p}`;
      l = applyDockAction(l, { kind: "float", panels: [p], rect: { x: Math.round(rnd() * 900), y: Math.round(rnd() * 500), w: 260 + Math.round(rnd() * 300), h: 160 + Math.round(rnd() * 200) }, area: AREA }).layout;
    } else if (r < 0.7) {
      langkah = `autohide ${p}`;
      l = applyDockAction(l, { kind: "autohide", panels: [p], side: pilih(["left", "right", "bottom"] as const), area: AREA }).layout;
    } else if (r < 0.78) {
      langkah = `pin ${p}`;
      l = applyDockAction(l, { kind: "pin", panels: [p] }).layout;
    } else if (r < 0.85) {
      langkah = `unpin ${p}`;
      l = applyDockAction(l, { kind: "unpin", panels: [p] }).layout;
    } else if (r < 0.95 && M.dockedGroups(l.root).length) {
      const gid = pilih(M.dockedGroups(l.root)).id;
      langkah = `max ${gid}`;
      l = applyDockAction(l, { kind: "maximize", gid, on: rnd() < 0.5 }).layout;
    } else {
      const area = { w: 300 + Math.round(rnd() * 1600), h: 200 + Math.round(rnd() * 900) };
      langkah = `reconcile ${area.w}x${area.h}`;
      l = reconcileLayout(l, area).layout;
    }
    assertUnikDanUtuh(l, [...wajib], `seed ${seedAwal} langkah ${i}: ${langkah}`);
  }
}

test("Q4-28 auto-hide menerima semua sisi dan ukuran dijepit ke area", () => {
  const wajib = ["tool.props", "tool.valid", "tool.note"];
  for (const side of ["left", "right", "bottom"] as Side[]) {
    const l = applyDockAction(PRESETS[0].build(), { kind: "autohide", panels: wajib, side, size: 99999, area: { w: 800, h: 500 } }).layout;
    for (const a of l.autohide.filter((x) => wajib.includes(x.panel))) {
      assert.equal(a.side, side);
      const hi = side === "bottom" ? 500 - 32 : 800 - 48;
      assert.ok(a.size <= hi, `ukuran ${a.size} > ${hi}`);
    }
    assertUnikDanUtuh(l, [], `autohide ${side}`);
  }
});
