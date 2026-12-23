// Uji P5 (A5) bagian 3 — panel: render statis ParameterPicker/TemplatePicker/VolumeP5Panel
// dengan testid stabil, penandaan parameter yang sudah tampil, angka pratinjau K1, dan
// bukti render tidak menulis ke proyek.
// Jalankan dari app/next: node tests/volumeP5/run.mjs tests/volumeP5/3-ui.test.tsx
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import { selectItem, uiStore } from "@/state/ui";
import { ParameterPicker, TemplatePicker, VolumeP5Panel, showNum } from "@/panels/volumeP5";

const info = (name = "Proyek UI P5"): ProjectInfo => ({
  name, lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1,
});
const proj = (items: WorkItem[] = [], extra: Partial<Project> = {}): Project =>
  ({ id: "P-UIP5", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra });
const wi = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({ id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m²", ...extra });
const table = (id: string, columns: VolumeTable["columns"], extra: Partial<VolumeTable> = {}): VolumeTable =>
  ({ id, name: `Tabel ${id}`, schema: 1, columns, rows: [{ id: `${id}-R1`, cells: {} }], ...extra });
const col = (id: string, paramId: string, name: string): VolumeTable["columns"][number] =>
  ({ id, paramId, name, type: "number", unit: "m" });

const fixture = (): Project =>
  proj([
    wi("WI-1", {
      volTables: [table("VT-A", [col("VC-A", "VPM-A", "Tebal")]), table("VT-B", [col("VC-B", "VPM-B", "Lebar")])],
      activeVolTableId: "VT-B",
    }),
  ]);

function withProject<T>(p: Project, fn: () => T): T {
  const s0 = projectStore.get();
  try {
    projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    return fn();
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
}

test("angka tampilan panel: minimal dua desimal tanpa kehilangan presisi", () => {
  assert.equal(showNum(4.32), "4,32");
  assert.equal(showNum(57.6), "57,60");
  assert.equal(showNum(648), "648,00");
  assert.equal(showNum(0.125), "0,125");
});

test("ParameterPicker: menandai parameter yang sudah tampil dan mencegah duplikat", () => {
  const p = fixture();
  withProject(p, () => {
    const before = JSON.stringify(projectStore.get().projects[p.id]);
    const html = renderToStaticMarkup(<ParameterPicker itemId="WI-1" />);
    assert.match(html, /data-testid="param-picker"/);
    assert.match(html, /data-testid="param-search"/);
    assert.match(html, /data-testid="param-list"/);
    assert.match(html, /data-testid="param-row-VPM-A"/);
    assert.match(html, /data-testid="param-row-VPM-B"/);
    // VPM-B sudah tampil di tabel aktif (VT-B): ditandai dan centangnya dinonaktifkan.
    const shownTag = html.match(/<input[^>]*data-testid="param-check-VPM-B"[^>]*>/)?.[0] ?? "";
    assert.ok(shownTag.includes("disabled"), shownTag);
    const availTag = html.match(/<input[^>]*data-testid="param-check-VPM-A"[^>]*>/)?.[0] ?? "";
    assert.ok(availTag && !availTag.includes("disabled"), availTag);
    assert.match(html, /sudah tampil/);
    assert.match(html, /data-testid="param-add"/);
    assert.match(html, /data-testid="param-create-toggle"/);
    // Render murni: tidak ada transaksi/ubahan data.
    assert.equal(projectStore.get().undo.length, 0);
    assert.equal(JSON.stringify(projectStore.get().projects[p.id]), before);
  });
});

test("TemplatePicker: daftar templat, pratinjau K1 4,32 / 57,60 / 648,00 dan tombol terapkan", () => {
  const p = fixture();
  withProject(p, () => {
    const html = renderToStaticMarkup(<TemplatePicker itemId="WI-1" />);
    assert.match(html, /data-testid="template-picker"/);
    assert.match(html, /data-testid="template-list"/);
    assert.match(html, /data-testid="template-row-TPL-K1"/);
    assert.match(html, /data-testid="template-input-b"/);
    assert.match(html, /data-testid="template-preview"/);
    assert.match(html, /4,32/);
    assert.match(html, /57,60/);
    assert.match(html, /648,00/);
    assert.match(html, /estimasi/);
    const applyTag = html.match(/<button[^>]*data-testid="template-apply"[^>]*>/)?.[0] ?? "";
    assert.ok(applyTag && !applyTag.includes("disabled"), applyTag);
    assert.equal(projectStore.get().undo.length, 0);
  });
});

test("VolumeP5Panel: tanpa pilihan menampilkan ajakan; dengan pilihan menampilkan tab dan picker", () => {
  const p = fixture();
  const ui0 = uiStore.get();
  try {
    withProject(p, () => {
      const kosong = renderToStaticMarkup(<VolumeP5Panel panelId="tool.volp5" />);
      assert.match(kosong, /data-testid="volume-p5"/);
      assert.match(kosong, /Pilih satu pekerjaan di RAB/);
      assert.ok(!kosong.includes('data-testid="param-picker"'));
    });
    withProject(p, () => {
      selectItem("WI-1");
      const html = renderToStaticMarkup(<VolumeP5Panel panelId="tool.volp5" />);
      assert.match(html, /data-testid="volume-p5"/);
      assert.match(html, /data-testid="volume-p5-tab-param"/);
      assert.match(html, /data-testid="volume-p5-tab-template"/);
      assert.match(html, /data-testid="param-picker"/);
      assert.equal(projectStore.get().undo.length, 0);
    });
  } finally {
    uiStore.set({ v: ui0.v });
  }
});
