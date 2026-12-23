// O3 · Uji UI MultiHarga: kontrak panel, render statis, dan satu transaksi store.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { defaultInfo, emptyProject } from "../../src/data/sample";
import { addNode, enableMulti, replaceSheet } from "../../src/domain/multiO";
import { rencanakanHsdBersama, terapkanHsdBersama } from "../../src/domain/multiO3";
import type { IdentitasHsd } from "../../src/domain/multiO3";
import { MultiHarga } from "../../src/panels/MultiHarga";
import { projectStore, mutateMulti, undo } from "../../src/state/project";
import type { Project } from "../../src/domain/types";

function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/MultiHarga.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}
const bacaPanel = () => readFileSync(join(findNextRoot(), "src", "panels", "MultiHarga.tsx"), "utf8");

const RES = "TRDB:1801:tenaga:3939";

function sheetDasar(): Project {
  return {
    ...emptyProject("P-UI", "Proyek UI Multi", "Lampung", false),
    info: { ...defaultInfo("Proyek UI Multi", "Lampung"), overhead: 0, profit: 0, ppn: 0, tahun: 2026 },
    items: [{ id: "I1", level: 0, type: "item", name: "Item uji", unit: "m2", qty: 2, ahsp: "UJI.UI" }],
    customResources: [{ id: RES, kind: "upah", name: "Pekerja", unit: "OH", price: 150000 }],
    customAhsp: [{ code: "UJI.UI", name: "Analisis uji UI", unit: "m2", comps: [[RES, 1]] }],
  };
}

function proyekMulti(): Project {
  let p: Project = enableMulti(sheetDasar(), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "R1", parentId: "G1", kind: "rab", name: "Struktur" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Arsitektur" });
  p = replaceSheet(p, "R1", sheetDasar());
  p = replaceSheet(p, "R2", sheetDasar());
  return p;
}

const IDENT: IdentitasHsd = {
  wilayah: "1801", kode: "L.01", nama: "Pekerja", jenis: "upah", satuan: "OH",
  sumberId: "tenaga:3939", resourceId: RES, periode: "2026",
};

test("kontrak panel: satu props, testid stabil, satu transaksi multi, konfirmasi manual terpisah", () => {
  const src = bacaPanel();
  assert.match(src, /export function MultiHarga\(\{ p \}: \{ p: Project \}\)/);
  for (const id of ["multi-harga", "multi-harga-daftar", "multi-harga-pratinjau-tombol", "multi-harga-pratinjau", "multi-harga-terapkan", "multi-harga-konfirmasi-manual"]) {
    assert.ok(src.includes(`data-testid="${id}"`), `testid ${id}`);
  }
  assert.equal((src.match(/mutateMulti\(/g) ?? []).length, 1, "tepat satu pemanggilan mutateMulti");
  assert.match(src, /mutateMulti\(label, fn\)/, "komitmen lewat mutateMulti");
  assert.match(src, /mutate\(label, fn\)/, "proyek tunggal memakai mutate (satu undo)");
  assert.match(src, /terapkanHsdBersama\(pp, pratinjau, \{ izinkanManual \}\)/, "pratinjau divalidasi ulang saat menerapkan");
  assert.match(src, /type="checkbox"/, "konfirmasi manual berupa centang terpisah");
  assert.ok(!/RES_MAP|AHSP_MAP/.test(src), "panel tidak menyentuh master global");
});

test("render statis: panel tampil dengan HSD terpakai tanpa pratinjau awal", () => {
  const p = proyekMulti();
  const html = renderToStaticMarkup(<MultiHarga p={p} />);
  assert.match(html, /data-testid="multi-harga"/);
  assert.match(html, /data-testid="multi-harga-daftar"/);
  assert.match(html, /Pekerja/);
  assert.match(html, /TRDB:1801:tenaga:3939/);
  assert.ok(!html.includes('data-testid="multi-harga-pratinjau"'), "pratinjau hanya muncul setelah diminta");
  assert.ok(!html.includes('data-testid="multi-harga-konfirmasi-manual"'), "konfirmasi manual hanya bila ada harga manual");
});

test("satu mutateMulti = satu undo; pratinjau basi tidak menambah undo", () => {
  const p = proyekMulti();
  projectStore.set({ projects: { [p.id]: p }, order: [p.id], activeId: p.id, dirty: {}, savedAt: {}, log: [], undo: [], redo: [] });
  const pr = rencanakanHsdBersama(p, { identitas: IDENT, harga: 200000, lingkup: { jenis: "proyek" }, at: "2026-12-18T00:00:00.000Z" });
  assert.equal(pr.bisaTerapkan, true, pr.galat.join("; "));
  const ok = mutateMulti("HSD bersama uji", (cur) => {
    const h = terapkanHsdBersama(cur, pr);
    return h.ok ? h.project : cur;
  });
  assert.equal(ok, true);
  assert.equal(projectStore.get().undo.length, 1, "satu transaksi, satu undo");
  const sesudah = projectStore.get().projects[p.id];
  assert.equal(sesudah.multiRab?.sheets.R1.priceOv?.[RES], 200000);
  assert.equal(sesudah.multiRab?.sheets.R2.priceOv?.[RES], 200000);
  // Pratinjau lama dipakai lagi: ditolak, tidak ada perubahan/undo baru.
  const lagi = mutateMulti("HSD bersama uji (basi)", (cur) => {
    const h = terapkanHsdBersama(cur, pr);
    return h.ok ? h.project : cur;
  });
  assert.equal(lagi, false);
  assert.equal(projectStore.get().undo.length, 1);
  // Undo mengembalikan seluruh sheet sekaligus.
  undo();
  const kembali = projectStore.get().projects[p.id];
  assert.equal(kembali.multiRab?.sheets.R1.priceOv?.[RES], undefined);
  assert.equal(kembali.multiRab?.sheets.R2.priceOv?.[RES], undefined);
});
