// Uji Q2 bagian UI (render statis): kontrol worksheet profesional tampil -
// sisip baris, isi bawah/kanan, cari, ubah lebar kolom, beku kolom, status rentang -
// tanpa menulis ke proyek.
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project, ProjectInfo, VolumeTable as VolumeTableModel, WorkItem } from "@/domain/types";
import { projectStore } from "@/state/project";
import { uiStore } from "@/state/ui";
import { VOL_STANDARD_COLUMN_ID, newVolumeWorksheet, withCellText } from "@/domain/volumeP2";
import { VolumeTable, clearWorksheetDrafts, worksheetDraftCount } from "@/panels/volumeP2";

const info = (): ProjectInfo => ({ name: "UI Q2", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 11, durasi: 7, minggu: 0, luas: 0, lantai: 1 });

const worksheet = (): VolumeTableModel => {
  let t = newVolumeWorksheet({ id: "VT-Q2UI", name: "Q2 UI" });
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.pjg, "10");
  t = withCellText(t, 0, VOL_STANDARD_COLUMN_ID.isi, "=PJG*2");
  return t;
};

const proj = (tables: VolumeTableModel[]): Project => ({
  id: "P-Q2UI",
  info: info(),
  items: [{ id: "WI-1", level: 0, type: "item", name: "Plesteran", unit: "m²", volTables: tables, activeVolTableId: tables[0]?.id } satisfies WorkItem],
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

test("kontrol Q2 tampil: sisip baris, isi bawah/kanan, cari, status rentang, grid multi-pilih", () => {
  const p = proj([worksheet()]);
  withProject(p, () => {
    const before = JSON.stringify(projectStore.get().projects[p.id]);
    const html = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
    for (const id of ["vp2-insert-above", "vp2-insert-below", "vp2-fill-down", "vp2-fill-right", "vp2-find", "vp2-selection-status", "vp2-formula-bar"]) {
      assert.match(html, new RegExp(`data-testid="${id}"`), id);
    }
    assert.match(html, /aria-multiselectable="true"/);
    assert.match(html, /Rentang 1×1 \(1 sel\)/);
    // Bilah cari baru muncul setelah dibuka (Ctrl+F / tombol Cari).
    assert.doesNotMatch(html, /data-testid="vp2-find-input"/);
    // Tidak ada tulisan ke proyek saat render.
    assert.equal(projectStore.get().undo.length, 0);
    assert.equal(JSON.stringify(projectStore.get().projects[p.id]), before);
  });
});

test("ubah lebar kolom: pemisah ada per kolom terlihat dan preferensi lebar dipakai", () => {
  const p = proj([worksheet()]);
  const col = VOL_STANDARD_COLUMN_ID.pjg;
  withProject(p, () =>
    withUi({ "vol.columns:tool.vol": { width: { [col]: 222 } } }, () => {
      const html = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
      assert.match(html, new RegExp(`data-testid="vp2-resize-${col}"`));
      assert.match(html, /aria-label="Lebar kolom [^"]+ \(panah kiri\/kanan\)"/);
      assert.match(html, /width:222px|width: 222px/);
    }),
  );
});

test("beku kolom: jumlah kolom beku dari preferensi pengguna tampil di tombol", () => {
  const p = proj([worksheet()]);
  withProject(p, () => {
    const def = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
    assert.match(def, /Beku 3/);
    withUi({ "vol.freezeCount:tool.vol": 5 }, () => {
      const html = renderToStaticMarkup(<VolumeTable panelId="tool.vol" itemId="WI-1" />);
      assert.match(html, /Beku 5/);
    });
  });
});

test("ekspor draf dari panel tetap tersedia untuk uji/reset", () => {
  clearWorksheetDrafts();
  assert.equal(worksheetDraftCount(), 0);
});
