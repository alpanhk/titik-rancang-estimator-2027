// O18 · Uji preset workspace per konfigurasi layar, pemulihan aman, dan Kustom.
// Hanya menyentuh layoutStore (susunan panel). Tidak membaca/menulis data proyek.
import test from "node:test";
import assert from "node:assert/strict";
import * as M from "@/docking/model";
import { PRESETS, PRESET_MAP } from "@/docking/presets";
import { PANEL_MAP } from "@/registry/meta";
import { floatPanel, getLayout, layoutStore, switchWorkspace } from "@/state/layout";
import * as O18 from "@/state/presetO18";

// ---------- penyimpanan uji (bukan localStorage browser) ----------
class MemStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
}
function segarkan(): MemStorage {
  const s = new MemStorage();
  (globalThis as { localStorage?: unknown }).localStorage = s;
  return s;
}
function tanpaPenyimpanan() {
  delete (globalThis as { localStorage?: unknown }).localStorage;
}
const gudang = () => (globalThis as unknown as { localStorage: MemStorage }).localStorage;

// ---------- fixture layar ----------
const M1: O18.ScreenO18 = { id: "M1", name: "Layar Utama", width: 1920, height: 1080, scaleFactor: 1, primary: true };
const M2: O18.ScreenO18 = { id: "M2", name: "Layar Kedua", width: 2560, height: 1440, scaleFactor: 1, primary: false };
const AREA = { w: 1500, h: 800 };

// ---------- reset layout deterministik ----------
function resetLayout(ws = "estimasi"): M.Layout {
  const preset = PRESET_MAP.get(ws);
  assert.ok(preset, `preset ${ws} ada`);
  const built = preset.build();
  layoutStore.set({
    ws,
    live: { [ws]: built },
    custom: [],
    ribbonTab: "beranda",
    ribbonCollapsed: false,
    ribbonCompact: false,
    locked: false,
    focus: "doc.rab",
    flyout: null,
    hint: true,
    hist: [],
  });
  return layoutStore.get().live[ws];
}

function invarian(l: M.Layout): string[] {
  const err: string[] = [];
  const seen = new Set<string>();
  for (const p of M.openPanels(l)) {
    if (seen.has(p)) err.push(`panel ganda: ${p}`);
    seen.add(p);
  }
  for (const g of M.allGroups(l)) {
    if (!g.tabs.length) err.push(`grup kosong: ${g.id}`);
    if (!g.tabs.includes(g.active)) err.push(`tab aktif tidak valid: ${g.id}/${g.active}`);
    g.tabs.forEach((t) => {
      if (!PANEL_MAP.has(t)) err.push(`panel tak dikenal: ${t}`);
    });
  }
  return err;
}

// ---------- S1 ----------
test("S1 kunci konfigurasi layar stabil: urutan bebas, jumlah/resolusi/DPI/utama membedakan", () => {
  const k = (s: O18.ScreenO18[]) => O18.screenConfigKeyO18(s);
  assert.equal(k([M1, M2]), k([M2, M1]), "urutan layar tidak mengubah kunci");
  assert.notEqual(k([M1]), k([M1, M2]), "jumlah layar membedakan");
  assert.notEqual(k([M1, M2]), k([M1, { ...M2, width: 1920, height: 1080 }]), "resolusi membedakan");
  assert.notEqual(k([M1, M2]), k([M1, { ...M2, scaleFactor: 1.25 }]), "DPI membedakan");
  assert.notEqual(k([M1, M2]), k([{ ...M1, primary: false }, { ...M2, primary: true }]), "layar utama membedakan");
  assert.equal(k([]), "0|tanpa-layar");
  assert.match(k([M1]), /^1\|M1:1920x1080@100\*$/);
});

// ---------- S2 ----------
test("S2 tujuh preset O18 lengkap; semua preset nyata dan preset lama menghasilkan layout sah", () => {
  const daftar = O18.listPresetsO18();
  assert.deepEqual(daftar.map((p) => p.id), ["estimasi", "fokus-rab", "analisa", "qto", "multi-gedung", "dual-monitor", "kustom"]);
  assert.deepEqual(daftar.map((p) => p.name), ["Standar", "Fokus RAB", "Analisa Harga", "Quantity Takeoff", "Multi-Gedung", "Dual Monitor", "Kustom"]);
  assert.equal(daftar.filter((p) => p.kustom).length, 1);
  assert.equal(O18.isPresetO18Id("dual-monitor"), true);
  assert.equal(O18.isPresetO18Id("bim"), false);

  for (const p of daftar.filter((x) => !x.kustom)) {
    const r = O18.buildPresetO18(p.id, { area: AREA, screens: [M1], valid: (id) => PANEL_MAP.has(id) });
    assert.equal(r.ok, true, `${p.id} ok`);
    assert.ok(r.layout.root, `${p.id} punya root`);
    assert.deepEqual(invarian(r.layout), [], `${p.id}: ${invarian(r.layout).join("; ")}`);
  }

  // Kompatibilitas mundur: id lama tetap ada supaya layout tersimpan & perintah lama berlaku.
  for (const id of ["estimasi", "analisa", "qto", "bim", "plan", "lapor", "fokus-rab", "multi-gedung", "dual-monitor"]) {
    assert.ok(PRESET_MAP.has(id), `id ${id} ada`);
  }
  for (const p of PRESETS) assert.deepEqual(invarian(p.build()), [], `preset W ${p.id}`);
});

// ---------- S3 ----------
test("S3 Dual Monitor: dua layar menandai float ke layar kedua; satu layar fallback tanpa panel hilang", () => {
  const dua = O18.buildPresetO18("dual-monitor", { screens: [M1, M2], currentScreen: "M1", area: AREA });
  const satu = O18.buildPresetO18("dual-monitor", { screens: [M1], currentScreen: "M1", area: AREA });
  assert.equal(dua.ok, true);
  assert.equal(satu.ok, true);
  assert.ok(dua.secondScreen.length >= 2, "panel layar kedua tercatat");
  assert.deepEqual(satu.secondScreen, [], "satu layar tidak mengarang layar kedua");
  for (const p of dua.secondScreen) {
    const f = dua.layout.floats.find((x) => x.group.tabs.includes(p));
    assert.ok(f, `${p} ada di float`);
    assert.equal(f.screen, "M2", `${p} ditandai layar kedua`);
  }
  assert.deepEqual(M.openPanels(satu.layout).sort(), M.openPanels(dua.layout).sort(), "set panel sama di kedua mode");
  for (const f of dua.layout.floats) {
    assert.ok(f.x >= 0 && f.y >= 0, "rect tidak negatif");
    assert.ok(f.x + f.w <= AREA.w + 0.01, "rect di dalam area (kanan)");
    assert.ok(f.y + f.h <= AREA.h + 0.01, "rect di dalam area (bawah)");
  }
});

// ---------- S4 ----------
test("S4 susunan diingat per konfigurasi layar: layar lama dipulihkan, layar baru memakai bawaan", () => {
  segarkan();
  resetLayout("estimasi");
  const layarA = [M1];
  const areaA = { w: 1600, h: 900 };
  floatPanel("tool.db");
  const estA = M.clone(getLayout());

  O18.applyPresetO18("analisa", { screens: layarA, area: areaA });
  assert.equal(layoutStore.get().ws, "analisa");
  floatPanel("tool.props");
  const anaA = M.clone(getLayout());

  // Konfigurasi layar lain: susunan A tidak bocor.
  const layarB = [M1, M2];
  O18.applyPresetO18("analisa", { screens: layarB, area: { w: 1400, h: 700 } });
  assert.equal(getLayout().floats.length, 0, "layar B memakai susunan bawaan, bukan susunan A");
  assert.notDeepEqual(getLayout(), anaA);

  // Kembali ke layar A: susunan lama dipulihkan persis.
  O18.applyPresetO18("estimasi", { screens: layarA, area: areaA });
  assert.deepEqual(getLayout(), estA, "estimasi layar A dipulihkan");
  O18.applyPresetO18("analisa", { screens: layarA, area: areaA });
  assert.deepEqual(getLayout(), anaA, "analisa layar A dipulihkan");
  assert.ok(O18.listRememberedO18().length >= 2, "kedua konfigurasi layar tersimpan");
});

// ---------- S5 ----------
test("S5 pemulihan aman: data rusak dicadangkan, susunan tidak sah tidak dihapus, fallback jujur", () => {
  segarkan();
  gudang().setItem(O18.PRESET_O18_KEY, "{bukan json");
  const muat = O18.loadPresetDataO18();
  assert.ok(muat.error, "kerusakan dilaporkan");
  assert.deepEqual(muat.data.configs, {});

  resetLayout("estimasi");
  const r = O18.applyPresetO18("qto", { screens: [M1], area: AREA });
  assert.equal(r.ok, true);
  assert.equal(layoutStore.get().ws, "qto");
  assert.equal(gudang().getItem(O18.PRESET_O18_BACKUP_KEY), "{bukan json", "isi lama dicadangkan utuh");
  assert.doesNotThrow(() => JSON.parse(gudang().getItem(O18.PRESET_O18_KEY) ?? ""));

  // Susunan tersimpan berisi panel tak dikenal saja -> fallback bawaan, data lama TETAP.
  segarkan();
  resetLayout("estimasi");
  const key = O18.screenConfigKeyO18([M1]);
  const rusak = M.emptyLayout();
  rusak.root = M.mkGroup(["panel.hantu"]);
  assert.equal(O18.rememberLayoutO18(key, "analisa", rusak), true);
  assert.equal(O18.rememberWsO18(key, "analisa"), true);
  const r2 = O18.applyPresetO18("analisa", { screens: [M1], area: AREA });
  assert.equal(r2.ok, true);
  assert.equal(r2.source, "pulih");
  assert.ok(M.groupOf(getLayout(), "doc.rab"), "fallback menampilkan preset bawaan");
  const simpan = O18.loadPresetDataO18().data;
  assert.deepEqual(simpan.configs[key].layouts["analisa"], rusak, "susunan tidak sah tidak ditimpa/dihapus");
});

// ---------- S6 ----------
test("S6 monitor lepas: susunan layar lama dipulihkan bila diingat, selain itu float ditarik aman tanpa panel hilang", () => {
  // Jalur A: belum ada susunan layar tunggal yang diingat -> rekonsiliasi aman.
  segarkan();
  resetLayout("estimasi");
  const r = O18.applyPresetO18("dual-monitor", { screens: [M1, M2], currentScreen: "M1", area: AREA });
  assert.equal(r.ok, true);
  assert.ok(getLayout().floats.some((f) => f.screen === "M2"));
  const panelSebelum = M.openPanels(getLayout()).sort();
  const kunciDua = O18.screenConfigKeyO18([M1, M2]);

  const sync = O18.syncScreensO18([M1], AREA, { currentScreen: "M1" });
  assert.equal(sync.changed, true);
  assert.ok(sync.fixes.length > 0, "perbaikan dilaporkan");
  assert.deepEqual(M.openPanels(getLayout()).sort(), panelSebelum, "tidak ada panel yang hilang");
  assert.equal(getLayout().floats.some((f) => !!f.screen), false, "tag layar hilang dilepas");
  const data = O18.loadPresetDataO18().data;
  assert.ok(data.configs[kunciDua], "konfigurasi layar lama tidak direset");
  assert.equal(data.lastKey, O18.screenConfigKeyO18([M1]));
  const sync2 = O18.syncScreensO18([M1], AREA, { currentScreen: "M1" });
  assert.equal(sync2.changed, false, "konfigurasi sama = tanpa perubahan");
  assert.deepEqual(sync2.fixes, []);

  // Jalur B: susunan layar tunggal pernah diingat -> dipulihkan saat monitor dilepas.
  segarkan();
  resetLayout("estimasi");
  O18.applyPresetO18("dual-monitor", { screens: [M1], currentScreen: "M1", area: AREA });
  floatPanel("tool.valid");
  const laptop = M.clone(getLayout());
  O18.applyPresetO18("dual-monitor", { screens: [M1, M2], currentScreen: "M1", area: AREA });
  assert.equal(getLayout().floats.some((f) => f.screen === "M2"), true);
  const syncB = O18.syncScreensO18([M1], AREA, { currentScreen: "M1" });
  assert.equal(syncB.changed, true);
  assert.deepEqual(getLayout(), laptop, "susunan layar tunggal yang diingat dipulihkan");
  assert.ok(M.groupOf(getLayout(), "tool.valid"));
});

// ---------- S7 ----------
test("S7 Kustom: ditolak jujur tanpa workspace, dapat disimpan/diganti nama/dihapus, diingat per layar", () => {
  segarkan();
  resetLayout("estimasi");
  const awal = M.clone(getLayout());
  const r0 = O18.applyPresetO18("kustom", { screens: [M1] });
  assert.equal(r0.ok, false);
  assert.match(r0.reason ?? "", /Kustom/);
  assert.deepEqual(getLayout(), awal, "layout tidak berubah saat ditolak");

  const id = O18.saveKustomO18("Susunan Saya", { screens: [M1] });
  assert.equal(layoutStore.get().ws, id);
  assert.deepEqual(O18.listKustomO18(), [{ id, name: "Susunan Saya" }]);

  O18.applyPresetO18("estimasi", { screens: [M1] });
  const r1 = O18.applyPresetO18("kustom", { screens: [M1] });
  assert.equal(r1.ok, true);
  assert.equal(r1.ws, id);

  assert.equal(O18.renameKustomO18(id, "Nama Baru"), true);
  assert.equal(O18.listKustomO18()[0].name, "Nama Baru");
  assert.equal(O18.renameKustomO18("c-tidak-ada", "X"), false);

  assert.equal(O18.deleteKustomO18(id), true);
  assert.deepEqual(O18.listKustomO18(), []);
  assert.equal(O18.deleteKustomO18(id), false);
  const r2 = O18.applyPresetO18("kustom", { screens: [M1] });
  assert.equal(r2.ok, false);
});

// ---------- S8 ----------
test("S8 isolasi: preset tidak menyentuh workspace lain/custom list/kunci layout; tanpa storage tetap jalan", () => {
  segarkan();
  resetLayout("estimasi");
  switchWorkspace("qto");
  const qto = M.clone(getLayout());
  switchWorkspace("estimasi");
  const custom = JSON.stringify(layoutStore.get().custom);

  const r = O18.applyPresetO18("fokus-rab", { screens: [M1], area: AREA });
  assert.equal(r.ok, true);
  assert.equal(layoutStore.get().ws, "fokus-rab");
  assert.deepEqual(layoutStore.get().live["qto"], qto, "workspace qto tidak tersentuh");
  assert.equal(JSON.stringify(layoutStore.get().custom), custom, "custom list tidak berubah");

  assert.notEqual(O18.PRESET_O18_KEY, "tr.layout.v1");
  assert.notEqual(O18.PRESET_O18_KEY, "tr.project.v1");
  gudang().setItem("tr.layout.v1", '{"ws":"x"}');
  O18.rememberLayoutO18("uji", "estimasi", getLayout());
  assert.equal(gudang().getItem("tr.layout.v1"), '{"ws":"x"}', "kunci layout O11/O12 tidak ditimpa");

  // Tanpa localStorage: penerapan tetap nyata, penyimpanan jujur gagal (false), tanpa reset.
  tanpaPenyimpanan();
  assert.equal(O18.savePresetDataO18(O18.emptyPresetDataO18()), false);
  const r2 = O18.applyPresetO18("multi-gedung", { screens: [M1], area: AREA });
  assert.equal(r2.ok, true);
  assert.equal(layoutStore.get().ws, "multi-gedung");
  assert.ok(M.groupOf(getLayout(), "doc.rab"));
});
