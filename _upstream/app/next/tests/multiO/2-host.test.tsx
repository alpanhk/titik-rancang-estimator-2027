import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import type { Project } from "@/domain/types";
import { compute } from "@/domain/compute";
import { emptyProject } from "@/data/sample";
import { addNode, areaOf, enableMulti, listSheets, lockedO, moveNode, removeNode, switchSheet, updateNode, validateMulti } from "@/domain/multiO";
import { multiBlockStore, mutateMulti, projectStore } from "@/state/project";
import { MultiWorkspaceHost, type MultiApi, type MultiSlots } from "@/panels/multiO2host";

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

const slots: MultiSlots = {
  harga: () => <div data-testid="slot-harga">Harga</div>,
  rekap: () => <div data-testid="slot-rekap">Rekap</div>,
  salin: () => <div data-testid="slot-salin">Salin</div>,
  ekspor: () => <div data-testid="slot-ekspor">Ekspor</div>,
  kendali: () => <div data-testid="slot-kendali">Kendali</div>,
};

function base(): Project {
  const p = emptyProject("P-MULTI-UJI", "Proyek Multi Uji", "Lampung Selatan", false);
  return {
    ...p,
    items: [
      { id: "WI-1", level: 0, type: "group", name: "Pekerjaan Persiapan" },
      { id: "WI-2", level: 1, type: "item", name: "Bongkar dinding", unit: "m2", qty: 2, price: 5000 },
    ],
  };
}

/** Proyek multi nyata lewat API A1: 3 RAB di dua lokasi/gedung. */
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

const render = (p: Project, onClose?: () => void) =>
  renderToStaticMarkup(<MultiWorkspaceHost p={p} api={api()} slots={slots} onClose={onClose} />);

test("host: proyek tunggal menampilkan aktivasi tanpa mengubah apa pun", () => {
  const p = activate(base());
  const h = render(p);
  assert.match(h, /data-testid="multi-workspace"/);
  assert.match(h, /data-testid="multi-enable"/);
  assert.match(h, /Aktifkan Multi RAB/);
  assert.equal(p.multiRab, undefined);
  assert.equal(p.info.schema, undefined);
});

test("host: multi aktif menampilkan header biaya & wilayah plus alat kontrak (tanpa pohon)", () => {
  const p = activate(loaded());
  const h = render(p);
  assert.match(h, /data-testid="multi-header"/);
  assert.match(h, /data-testid="multi-cost-active"/);
  assert.match(h, /Rp /);
  // Pohon dan perintah node sudah pindah ke Navigator Proyek.
  assert.doesNotMatch(h, /data-testid="multi-tree"/);
  assert.doesNotMatch(h, /data-testid="multi-node-/);
  assert.doesNotMatch(h, /data-testid="multi-new-rab"/);
  assert.match(h, /data-testid="multi-active-badge"[^>]*>[\s\S]*RAB Induk/);
  assert.match(h, /data-testid="multi-search-toggle"/);
  assert.match(h, /data-testid="multi-compare-toggle"/);
  assert.match(h, /data-testid="multi-tool-harga"/);
  assert.match(h, /data-testid="multi-tool-kendali"/);
  assert.doesNotMatch(h, /data-testid="multi-tool-body/);
  assert.doesNotMatch(h, /data-testid="multi-locked-note"/);
  assert.match(h, /data-testid="multi-foot"/);
});

test("host: sheet terkunci menonaktifkan perubahan dan menjelaskan alasannya", () => {
  let p = loaded();
  p = updateNode(p, "MN-1", { locked: true });
  const h = render(activate(p));
  assert.match(h, /data-testid="multi-locked-note"/);
  assert.match(h, /Terkunci/);
});

test("host: sheet aktif lain memakai data sheet itu (bukan data lama)", () => {
  let p = loaded();
  p = switchSheet(p, "MN-R2");
  const h = render(activate(p));
  assert.match(h, /Wilayah 1801/);
  assert.match(h, /data-testid="multi-active-badge"[^>]*>[\s\S]*Struktur/);
});

test("host: navigasi tab lewat mutateMulti nyata bukan edit (tanpa undo/dirty)", () => {
  const p = activate(loaded());
  const before = projectStore.get();
  assert.equal(mutateMulti("Pindah RAB", (pp) => switchSheet(pp, "MN-R3")), true);
  const after = projectStore.get();
  assert.equal(after.projects[p.id].multiRab?.activeId, "MN-R3");
  assert.equal(after.undo.length, before.undo.length);
  assert.equal(after.dirty[p.id] ?? 0, 0);
  assert.equal(after.log.length, 0);
});

test("host: penolakan A1 diteruskan sebagai alasan, bukan sukses palsu", () => {
  let p = loaded();
  p = updateNode(p, "MN-L1", { locked: true });
  activate(p);
  const before = projectStore.get().projects[p.id];
  assert.equal(mutateMulti("Tambah di induk terkunci", (pp) => addNode(pp, { id: "MN-X", parentId: "MN-L1", kind: "rab", name: "X" })), false);
  assert.equal(projectStore.get().projects[p.id], before);
  assert.match(multiBlockStore.get().reason ?? "", /terkunci/);
});

test("host: indikator biaya memakai memo compute per objek proyek", () => {
  const p = activate(loaded());
  assert.equal(compute(p), compute(p));
  assert.equal(compute(p).total, 10000);
});
