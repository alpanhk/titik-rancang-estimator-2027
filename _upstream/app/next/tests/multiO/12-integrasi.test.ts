// Integrasi A12: transaksi panel Multi (MultiSalin → mutateMulti) dan warisan HSD
// saat addNode membuat sheet RAB baru. Fixture sintetis, bukan data pelanggan.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultInfo, emptyProject } from "../../src/data/sample";
import { compute } from "../../src/domain/compute";
import { addNode, enableMulti, listSheets, replaceSheet, switchSheet, updateNode, validateMulti, type MultiNode } from "../../src/domain/multiO";
import {
  daftarSheetMulti, rencanakanHsdBersama, terapkanHsdBersama,
  type IdentitasHsd, type PermintaanHsd,
} from "../../src/domain/multiO3";
import { duplikatGedung5, salinItem5 } from "../../src/domain/multiO5";
import { indeks, terapkan } from "../../src/domain/rabLink";
import type { Pustaka } from "../../src/domain/rabDb";
import { getProject, multiBlockStore, projectStore, revisionBlockStore, undo } from "../../src/state/project";
import { addNodeDenganHsd, jalankanTransaksi } from "../../src/panels/multiO12integrasi";
import type { Ahsp, Project, Resource, WorkItem } from "../../src/domain/types";

// ---------- fixture transaksi ----------

function proyekDasar(id = "P-INT-12"): Project {
  const p = emptyProject(id, "Integrasi 12", "Lampung", false);
  return {
    ...p,
    info: { ...p.info, overhead: 0, profit: 0, ppn: 11, tahun: 2026 },
    items: [
      { id: "A1", level: 0, type: "group", name: "STRUKTUR" },
      { id: "A2", level: 1, type: "item", name: "Beton K-300", unit: "m3", qty: 2, price: 500000 },
    ],
  };
}

/** Multi sah: RAB aktif MN-1 (akar) + gedung G1 dengan RAB nonaktif R2. */
function multiDuaRab(): Project {
  let p = enableMulti(proyekDasar(), "RAB Utama");
  p = addNode(p, { id: "G1", parentId: null, kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "RAB Kedua" });
  return p;
}

function aktifkan(p: Project): Project {
  projectStore.set({
    projects: { [p.id]: p }, order: [p.id], activeId: p.id,
    dirty: {}, savedAt: {}, log: [], undo: [], redo: [],
  });
  return p;
}

const sekarang = (): Project => getProject() as Project;

const salinA2 = (cur: Project): Project => {
  const h = salinItem5(cur, { dari: "MN-1", ke: "R2", itemIds: ["A2"] });
  return h.ok ? h.project : cur;
};

// ---------- (b) MultiSalin memakai mutateMulti untuk proyek multi ----------

test("transaksi multi: salin lewat jalur MultiSalin = tepat satu undo dan undo memulihkan utuh", () => {
  const p = aktifkan(multiDuaRab());
  const sebelum = sekarang();
  const nUndo = projectStore.get().undo.length;
  assert.equal(jalankanTransaksi(sebelum, "Salin uji", salinA2), true);
  assert.equal(projectStore.get().undo.length, nUndo + 1, "tepat satu entri undo");
  const sesudah = sekarang();
  assert.notEqual(sesudah, sebelum);
  assert.ok(listSheets(sesudah).find((s) => s.node.id === "R2")!.project.items.some((i) => i.id !== "" && i.name === "Beton K-300"));
  assert.equal(undo(), "Salin uji");
  assert.equal(sekarang(), sebelum, "undo mengembalikan objek proyek asal");
});

test("transaksi multi: duplikat gedung lewat jalur MultiSalin sah dan tepat satu undo", () => {
  const p = aktifkan(multiDuaRab());
  const sebelum = sekarang();
  const nSheet = listSheets(sebelum).length;
  const nUndo = projectStore.get().undo.length;
  let nodeBaru = "";
  const ok = jalankanTransaksi(sebelum, "Duplikat gedung", (cur) => {
    const h = duplikatGedung5(cur, "G1", {});
    if (!h.ok) return cur;
    nodeBaru = h.nodeBaru ?? "";
    return h.project;
  });
  assert.equal(ok, true, "hasil duplikat harus lolos validateMulti/mutateMulti");
  assert.ok(nodeBaru, "node gedung baru dilaporkan");
  const sesudah = sekarang();
  assert.deepEqual(validateMulti(sesudah), []);
  assert.equal(listSheets(sesudah).length, nSheet + 1);
  assert.equal(projectStore.get().undo.length, nUndo + 1);
  assert.equal(undo(), "Duplikat gedung");
  assert.equal(sekarang(), sebelum);
});

test("transaksi multi: sheet aktif terkunci ditolak tanpa mutasi, alasan jujur, tanpa undo", () => {
  const p = updateNode(multiDuaRab(), "MN-1", { locked: true });
  aktifkan(p);
  const sebelum = sekarang();
  const nUndo = projectStore.get().undo.length;
  const ok = jalankanTransaksi(sebelum, "Ubah uji", (cur) => ({
    ...cur, items: [...cur.items, { id: "X1", level: 0, type: "item" as const, name: "X", unit: "ls", qty: 1, price: 1 }],
  }));
  assert.equal(ok, false);
  assert.equal(sekarang(), sebelum);
  assert.equal(projectStore.get().undo.length, nUndo);
  assert.match(multiBlockStore.get().reason ?? "", /terkunci/i);
});

test("transaksi multi: salin ke sheet tujuan terkunci ditolak domain tanpa undo", () => {
  const p = updateNode(multiDuaRab(), "R2", { locked: true });
  aktifkan(p);
  const sebelum = sekarang();
  const nUndo = projectStore.get().undo.length;
  assert.equal(jalankanTransaksi(sebelum, "Salin terkunci", salinA2), false);
  assert.equal(sekarang(), sebelum);
  assert.equal(projectStore.get().undo.length, nUndo);
});

test("transaksi tunggal: proyek tanpa multi tetap memakai mutate biasa", () => {
  const p = aktifkan(proyekDasar("P-TUNGGAL"));
  const nUndo = projectStore.get().undo.length;
  const ok = jalankanTransaksi(p, "Ubah tunggal", (cur) => ({
    ...cur, items: [...cur.items, { id: "T1", level: 0, type: "item" as const, name: "Tambah", unit: "ls", qty: 1, price: 1 }],
  }));
  assert.equal(ok, true, "mutateMulti akan menolak proyek tanpa multi; ini membuktikan jalur mutate");
  assert.equal(projectStore.get().undo.length, nUndo + 1);
});

test("transaksi multi: struktur multi tidak sah ditolak sebelum store berubah", () => {
  const rusak = multiDuaRab();
  const m = rusak.multiRab!;
  const { R2: _hapus, ...sheets } = m.sheets;
  void _hapus;
  // Node RAB R2 tanpa sheet = struktur tidak sah; mutate biasa akan meloloskannya.
  const p = aktifkan({ ...rusak, multiRab: { ...m, sheets } });
  const sebelum = sekarang();
  const nUndo = projectStore.get().undo.length;
  const ok = jalankanTransaksi(sebelum, "Ubah struktur rusak", (cur) => ({ ...cur, notes: { X1: "ubah" } }));
  assert.equal(ok, false);
  assert.equal(sekarang(), sebelum);
  assert.equal(projectStore.get().undo.length, nUndo);
  assert.match(multiBlockStore.get().reason ?? "", /ditolak/i);
});

// ---------- alur AHSP Nasional di atas Multi ----------

const DB_UJI: Pustaka = {
  ahsp: [{
    id: "A-UJI", kode: "UJI.01", uraian: "Pasang uji", satuan: "m2", bidang: "Uji", halaman_pdf: 1,
    komponen: [{ jenis: "bahan", kode: "M.01", uraian: "Semen uji", satuan: "kg", koefisien: 2 }],
  }],
  hsd: [{ id: "HSD-M01", jenis: "bahan", uraian: "Semen uji", satuan: "kg" }],
  harga: [{ sumber_daya: "HSD-M01", wilayah: "1801", harga_min: 1000, harga_max: 1000 }],
  wilayah: [{ kode: "1801", nama: "Lampung Selatan", periode: "2026" }],
};

test("AHSP Nasional: terapkan ke sheet aktif Multi tidak mengubah pohon/sheet lain", () => {
  const p = multiDuaRab();
  const idx = indeks(DB_UJI, "1801");
  const hasil = terapkan(p, idx, DB_UJI.ahsp[0], {});
  assert.equal(hasil.multiRab, p.multiRab, "pohon multi dipertahankan (referensi sama)");
  assert.deepEqual(hasil.multiRab?.sheets.R2, p.multiRab?.sheets.R2, "sheet nonaktif tidak tersentuh");
  assert.ok(hasil.customAhsp?.some((a) => a.code === "UJI.01"), "AHSP masuk ke sheet aktif");
  assert.equal(hasil.priceOv?.["TRDB:1801:HSD-M01"], 1000);
});

// ---------- gerbang revisi termin per sheet ----------

/** Multi dua RAB dengan sheet nonaktif R2 memiliki termin terbit atas item T-A2. */
function multiDenganTermin(): Project {
  const p = multiDuaRab();
  const sheet = daftarSheetMulti(p).find((s) => s.nodeId === "R2")!.project as Project;
  const termed: Project = {
    ...sheet,
    items: [
      { id: "T-A1", level: 0, type: "group", name: "BAB TERMIN" },
      { id: "T-A2", level: 1, type: "item", name: "Beton tertermin", unit: "m3", qty: 1, price: 1000 },
    ],
    commercial: {
      retentionPct: 0,
      terms: [{ id: "TM1", name: "Termin 1", week: 1, gross: 1000, retention: 0, downPayment: 0, previous: 0, net: 1000, basis: { "T-A2": { pct: 100, amount: 1000 } } }],
      opname: [], actualEntries: [], payments: [],
    },
  };
  return replaceSheet(p, "R2", termed);
}

const ubahHargaR2 = (cur: Project): Project => {
  const m = cur.multiRab!;
  const sh = m.sheets.R2;
  return { ...cur, multiRab: { ...m, sheets: { ...m.sheets, R2: { ...sh, items: sh.items.map((i) => (i.id === "T-A2" ? { ...i, price: 9999 } : i)) } } } };
};

test("revision block per sheet: harga item tertermin di sheet nonaktif ditahan", () => {
  const p = aktifkan(multiDenganTermin());
  const sebelum = sekarang();
  const nUndo = projectStore.get().undo.length;
  assert.equal(jalankanTransaksi(sebelum, "Ubah harga tertermin", ubahHargaR2), false);
  assert.equal(sekarang(), sebelum, "state tidak berubah");
  assert.equal(projectStore.get().undo.length, nUndo, "tanpa undo untuk transaksi ditolak");
  assert.match(revisionBlockStore.get().reason ?? "", /Termin|tertermin|revisi/i);
});

test("revision block per sheet tidak menghalangi navigasi ke sheet bertermin", () => {
  const p = aktifkan(multiDenganTermin());
  const nUndo = projectStore.get().undo.length;
  assert.equal(jalankanTransaksi(p, "Pindah ke R2", (cur) => switchSheet(cur, "R2")), true);
  assert.equal(projectStore.get().undo.length, nUndo, "navigasi tetap bukan edit");
});

// ---------- (c) wariskanKeSheet dipanggil setelah addNode RAB ----------

const AT = "2026-12-18T00:00:00.000Z";
const RES_PEKERJA = "TRDB:1801:tenaga:3939";
const SUMBER: Resource[] = [{ id: RES_PEKERJA, kind: "upah", name: "Pekerja", unit: "OH", price: 150000 }];
const ANALISIS: Ahsp[] = [{ code: "UJI.A", name: "Pasangan uji A", unit: "m2", comps: [[RES_PEKERJA, 0.5]] }];
const ITEM_HSD: WorkItem = { id: "I1", level: 0, type: "item", name: "Item A", unit: "m2", qty: 10, ahsp: "UJI.A" };

function isiSheet(items: WorkItem[] = [ITEM_HSD]): Project {
  return {
    ...emptyProject("P-HSD-12", "Proyek HSD 12", "Lampung", false),
    info: { ...defaultInfo("Proyek HSD 12", "Lampung"), overhead: 0, profit: 0, ppn: 0, tahun: 2026 },
    items,
    customResources: SUMBER.map((r) => ({ ...r })),
    customAhsp: ANALISIS.map((a) => ({ ...a })),
  };
}

function multiHsd(): Project {
  let p = isiSheet();
  p = enableMulti(p, "RAB Utama");
  p = addNode(p, { id: "G1", parentId: null, kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "R1", parentId: "G1", kind: "rab", name: "Struktur" });
  p = replaceSheet(p, "R1", isiSheet());
  return p;
}

const IDENT: IdentitasHsd = {
  wilayah: "1801", kode: "L.01", nama: "Pekerja", jenis: "upah", satuan: "OH",
  sumberId: "tenaga:3939", resourceId: RES_PEKERJA, periode: "2026",
};
const MINTA: PermintaanHsd = { identitas: IDENT, harga: 200000, lingkup: { jenis: "proyek" }, at: AT };

const sheetDari = (p: Project, id: string): Project => daftarSheetMulti(p).find((s) => s.nodeId === id)!.project as Project;

test("tambah RAB baru mewarisi HSD bersama dan harga itu dipakai analisisnya", () => {
  const p0 = multiHsd();
  const h = terapkanHsdBersama(p0, rencanakanHsdBersama(p0, MINTA));
  assert.equal(h.ok, true, h.alasan);
  const p1 = addNodeDenganHsd(h.project, { id: "R5", parentId: "G1", kind: "rab", name: "Finishing" });
  assert.ok(listSheets(p1).some((s) => s.node.id === "R5"), "node RAB baru ada");
  const r5 = sheetDari(p1, "R5");
  assert.equal(r5.priceOv?.[RES_PEKERJA], 200000, "harga bersama diwariskan ke sheet baru");
  assert.equal(r5.priceTraces?.at(-1)?.source, "MULTI-HSD/1");
  const p2 = replaceSheet(p1, "R5", { ...r5, items: [ITEM_HSD] });
  // HSP UJI.A = 0,5 × 200.000 (bukan 0,5 × 150.000 master).
  assert.equal(compute(sheetDari(p2, "R5")).byId.get("I1")!.price, 100000);
});

test("tambah RAB tanpa HSD bersama tetap sah: node ada, sheet kosong, tanpa galat", () => {
  const p = multiDuaRab();
  const node: MultiNode = { id: "R9", parentId: null, kind: "rab", name: "Tanpa HSD" };
  const n0 = listSheets(p).length;
  const p1 = addNodeDenganHsd(p, node);
  assert.equal(listSheets(p1).length, n0 + 1);
  assert.equal(sheetDari(p1, "R9").priceOv, undefined);
});

test("tambah gedung lewat addNodeDenganHsd tidak menyentuh sheet apa pun", () => {
  const p = multiDuaRab();
  const sheets0 = listSheets(p).map((s) => s.project);
  const p1 = addNodeDenganHsd(p, { id: "G9", parentId: null, kind: "gedung", name: "Gedung Tanpa RAB" });
  assert.deepEqual(listSheets(p1).map((s) => s.project), sheets0);
});
