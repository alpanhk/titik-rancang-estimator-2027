// Uji P2 (A2) bagian 3 - komponen: render statis Worksheet VolumeTable dan
// VolumeCalculator (SSR) dengan testid stabil, profil 12 kolom persis, keluaran
// tetap terbaca saat kolom disembunyikan, dan render tidak menulis ke proyek.
// Jalankan dari app/next: node tests/volumeP2/run.mjs tests/volumeP2/3-ui.test.tsx
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project, ProjectInfo, VolumeTable as VolumeTableModel, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import { uiStore } from "@/state/ui";
import { VOL_STANDARD_COLUMN_ID, VOL_STANDARD_TITLES, newVolumeWorksheet, withCellText } from "@/domain/volumeP2";
import { VolumeCalculator, VolumeTable } from "@/panels/volumeP2";
import { VolumePanel } from "@/panels/estimasi";

const info = (): ProjectInfo => ({ name: "UI P2", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1 });

const worksheet = (): VolumeTableModel => {
  let t = newVolumeWorksheet({ id: "VT-UI", name: "Uji UI" });
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.pjg, "10");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.lbr, "3,5");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.isi, "=PJG*LBR");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.volume, "=ISI");
  return t;
};

const proj = (tables: VolumeTableModel[] = []): Project => ({
  id: "P-UI2",
  info: info(),
  items: [{ id: "WI-1", level: 0, type: "item", name: "Dinding A-05", unit: "m²", volTables: tables, activeVolTableId: tables[0]?.id } satisfies WorkItem],
  notes: {},
  sched: {},
  prog: {},
  act: {},
  hasModel: false,
});

function withProject<T>(p: Project, fn: () => T): T {
  const s0 = projectStore.get();
  try {
    projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
    return fn();
  } finally {
    projectStore.set({ projects: s0.projects, order: s0.order, activeId: s0.activeId, dirty: s0.dirty, savedAt: s0.savedAt, log: s0.log, undo: [], redo: [] });
  }
}

function withUi<T>(patch: Record<string, unknown>, fn: () => T): T {
  const s0 = uiStore.get().v;
  uiStore.set({ v: { ...s0, ...patch } });
  try {
    return fn();
  } finally {
    uiStore.set({ v: s0 });
  }
}

const headerOrder = (html: string): { id: string; label: string }[] =>
  [...html.matchAll(/data-testid="vp2-head-([^"]+)"[^>]*>([^<]*)</g)].map((m) => ({ id: m[1], label: m[2] }));

test("worksheet kosong: ajakan membuat profil 12 kolom tanpa menulis proyek", () => {
  const p = proj([]);
  withProject(p, () => {
    const before = JSON.stringify(projectStore.get().projects[p.id]);
    const html = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
    assert.match(html, /data-testid="volume-table"/);
    assert.match(html, /data-testid="vp2-empty-create"/);
    assert.match(html, /NO \| URAIAN PEKERJAAN \| KET \| PJG/);
    assert.equal(projectStore.get().undo.length, 0);
    assert.equal(JSON.stringify(projectStore.get().projects[p.id]), before);
  });
});

test("worksheet: 12 header standar persis berurutan, identitas item dan keluaran aktif tampil", () => {
  const p = proj([worksheet()]);
  withProject(p, () => {
    const before = JSON.stringify(projectStore.get().projects[p.id]);
    const html = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
    assert.match(html, /data-testid="vp2-identity"/);
    assert.match(html, /Dinding A-05/);
    const heads = headerOrder(html).slice(0, 12);
    assert.deepEqual(heads.map((h) => h.label), [...VOL_STANDARD_TITLES]);
    assert.match(html, /data-testid="vp2-output-summary"/);
    assert.match(html, /VOLUME = 35,00/);
    assert.match(html, /data-testid="vp2-formula-bar"/);
    assert.match(html, /data-testid="vp2-grid"/);
    assert.match(html, /data-testid="vp2-add-column"/);
    assert.match(html, /data-testid="vp2-restore-columns"/);
    assert.match(html, /data-testid="vp2-freeze"/);
    assert.match(html, /data-testid="vp2-output-select"/);
    // Render murni: tidak ada transaksi/ubahan data.
    assert.equal(projectStore.get().undo.length, 0);
    assert.equal(JSON.stringify(projectStore.get().projects[p.id]), before);
  });
});

test("Kurangi: kolom disembunyikan lewat kunci UI vol.columns, data & keluaran tetap terbaca", () => {
  const p = proj([worksheet()]);
  withProject(p, () =>
    withUi({ "vol.columns:tool.vol": { hidden: [VOL_STANDARD_COLUMN_ID.pjg, VOL_STANDARD_COLUMN_ID.lbr] } }, () => {
      const html = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
      const ids = headerOrder(html).map((h) => h.id);
      assert.ok(!ids.includes(VOL_STANDARD_COLUMN_ID.pjg));
      assert.ok(!ids.includes(VOL_STANDARD_COLUMN_ID.lbr));
      assert.ok(ids.includes(VOL_STANDARD_COLUMN_ID.isi));
      assert.match(html, /2 tersembunyi/);
      // Keluaran aktif dan identitas tetap tampil walau kolomnya disembunyikan.
      assert.match(html, /VOLUME = 35,00/);
      assert.match(html, /Dinding A-05/);
    }),
  );
});

test("kalkulator: props kontrak initial/onApply, pratinjau angka P3, tombol terapkan bisa dinonaktifkan", () => {
  const html = renderToStaticMarkup(<VolumeCalculator initial={{ id: "c", ket: "Dinding", kind: "pl", n: 1, p: 10, l: 3.5 }} sketch={(r) => <span>SKETCH {r.kind}</span>} applyLabel="Pakai" />);
  assert.match(html, /data-testid="volume-calculator"/);
  assert.match(html, /SKETCH pl/);
  assert.match(html, /data-testid="calc-apply"/);
  assert.match(html, /Pakai/);
  assert.match(html, /35,00/);
  assert.match(html, /aria-label="dimensi p"/);
  const disabled = renderToStaticMarkup(<VolumeCalculator initial={{ id: "c", ket: "", kind: "pl", n: 1, p: 1, l: 1 }} applyDisabled applyHint="Pilih pekerjaan dulu" />);
  const tag = disabled.match(/<button[^>]*data-testid="calc-apply"[^>]*>/)?.[0] ?? "";
  assert.ok(tag.includes("disabled"), tag);
  assert.match(disabled, /Pilih pekerjaan dulu/);
});

test("VolumePanel lama tetap dirender bersama worksheet tanpa menulis proyek", () => {
  const p = proj([worksheet()]);
  withProject(p, () =>
    withUi({ "P-UI2:sel": "WI-1" }, () => {
      const before = JSON.stringify(projectStore.get().projects[p.id]);
      const html = renderToStaticMarkup(<VolumePanel panelId="tool.vol" />);
      assert.match(html, /data-testid="volume-table"/);
      assert.match(html, /Keterangan|keterangan/);
      assert.match(html, /Buat rincian volume/);
      assert.equal(projectStore.get().undo.length, 0);
      assert.equal(JSON.stringify(projectStore.get().projects[p.id]), before);
    }),
  );
});
