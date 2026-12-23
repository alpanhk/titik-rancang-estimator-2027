import test from "node:test";
import assert from "node:assert/strict";
import {
  allowedChildKind, buildTreeRows, closeTab, compareSheets, deleteImpact, dropPlan, groupPaths, isAreaCode,
  nextTabId, pathOf, rabNodesInOrder, searchSheets, sheetBadges, tabsModel, treeKeyAction, validateNodeDraft, visibleTreeRows,
  type CompareInput, type ItemLike, type MultiNodeLike, type SheetLike,
} from "@/panels/multiO2model";

const node = (id: string, parentId: string | null, kind: MultiNodeLike["kind"], name: string, extra: Partial<MultiNodeLike> = {}): MultiNodeLike =>
  ({ id, parentId, kind, name, ...extra });

// Lampung: 1801 Selatan, 1802 Tengah (kode wilayah contoh sintetis).
const nodes: MultiNodeLike[] = [
  node("L1", null, "lokasi", "Lampung Selatan", { area: "1801" }),
  node("G1", "L1", "gedung", "Gedung Simulasi A"),
  node("R1", "G1", "rab", "Struktur"),
  node("R2", "G1", "rab", "Arsitektur", { locked: true }),
  node("G2", "L1", "gedung", "Gedung Kelas"),
  node("R3", "G2", "rab", "MEP"),
  node("L2", null, "lokasi", "Lampung Tengah", { area: "1802" }),
  node("R4", "L2", "rab", "Biaya Umum"),
];

const item = (id: string, name: string, extra: Partial<ItemLike> = {}): ItemLike => ({ id, name, type: "item", ...extra });

test("pohon: urutan saudara, kedalaman, area & kunci diwarisi", () => {
  const rows = buildTreeRows(nodes);
  assert.deepEqual(rows.map((r) => r.node.id), ["L1", "G1", "R1", "R2", "G2", "R3", "L2", "R4"]);
  const r2 = rows.find((r) => r.node.id === "R2")!;
  assert.equal(r2.depth, 2);
  assert.equal(r2.area, "1801");
  assert.equal(r2.lockedBy?.id, "R2");
  const r1 = rows.find((r) => r.node.id === "R1")!;
  assert.equal(r1.lockedBy, null);
  assert.equal(r1.area, "1801");
  const r3 = rows.find((r) => r.node.id === "R3")!;
  assert.equal(r3.area, "1801");
  assert.equal(rows.find((r) => r.node.id === "R4")!.area, "1802");
  assert.equal(rows.find((r) => r.node.id === "G1")!.index, 0);
  assert.equal(rows.find((r) => r.node.id === "G2")!.index, 1);
  // kunci induk menurun ke anak
  const rows2 = buildTreeRows([node("L", null, "lokasi", "Kunci", { locked: true }), node("R", "L", "rab", "Isi")]);
  assert.equal(rows2[1].lockedBy?.id, "L");
});

test("pohon: yatim & siklus tidak menghilangkan data dan tidak berulang", () => {
  const rows = buildTreeRows([
    node("A", "X", "rab", "Yatim"),
    node("B", "C", "lokasi", "Siklus B"),
    node("C", "B", "lokasi", "Siklus C"),
    node("D", null, "lokasi", "Normal"),
  ]);
  assert.equal(rows.length, 4);
  assert.equal(rows.find((r) => r.node.id === "A")!.orphan, true);
  assert.equal(rows.find((r) => r.node.id === "A")!.depth, 0);
  assert.equal(rows.find((r) => r.node.id === "B")!.cycle, true);
  assert.equal(rows.find((r) => r.node.id === "C")!.cycle, true);
  assert.equal(rows.find((r) => r.node.id === "D")!.cycle, false);
});

test("pohon: lipat menyembunyikan keturunan saja", () => {
  const rows = buildTreeRows(nodes);
  assert.deepEqual(visibleTreeRows(rows, {}).map((r) => r.node.id), rows.map((r) => r.node.id));
  assert.deepEqual(visibleTreeRows(rows, { G1: true }).map((r) => r.node.id), ["L1", "G1", "G2", "R3", "L2", "R4"]);
  assert.deepEqual(visibleTreeRows(rows, { L1: true }).map((r) => r.node.id), ["L1", "L2", "R4"]);
});

test("pohon: aturan jenis anak dan jalur nama", () => {
  assert.equal(allowedChildKind(null, "rab").ok, true);
  assert.equal(allowedChildKind("lokasi", "lokasi").ok, true);
  assert.equal(allowedChildKind("lokasi", "gedung").ok, true);
  assert.equal(allowedChildKind("gedung", "rab").ok, true);
  assert.equal(allowedChildKind("gedung", "gedung").ok, true);
  assert.equal(allowedChildKind("gedung", "lokasi").ok, true);
  assert.equal(allowedChildKind("rab", "rab").ok, false);
  const rows = buildTreeRows(nodes);
  assert.deepEqual(pathOf(rows, "R1"), ["Lampung Selatan", "Gedung Simulasi A", "Struktur"]);
  assert.deepEqual(pathOf(rows, "L2"), ["Lampung Tengah"]);
});

test("tab: urut pohon, aktif selalu tampil, tutup memilih tetangga", () => {
  const all = rabNodesInOrder(buildTreeRows(nodes)).map((r) => r.node.id);
  assert.deepEqual(all, ["R1", "R2", "R3", "R4"]);
  const m = tabsModel(all, { R3: true }, "R1");
  assert.deepEqual(m.order, ["R3", "R1"]);
  const closed = closeTab({ R1: true, R2: true, R3: true }, ["R1", "R2", "R3"], "R2", "R2");
  assert.equal(closed.activeId, "R3");
  assert.equal(closed.open.R2, undefined);
  assert.equal(closed.switched, true);
  const last = closeTab({ R1: true, R2: true }, ["R1", "R2"], "R2", "R2");
  assert.equal(last.activeId, "R1");
  assert.equal(nextTabId(["R1", "R2", "R3"], "R3", 1), "R1");
  assert.equal(nextTabId(["R1", "R2", "R3"], "R1", -1), "R3");
  assert.equal(nextTabId([], "R1", 1), null);
});

test("pencarian lintas RAB: AND kata kunci, hitung penuh, batasi tampilan", () => {
  const sheets: SheetLike[] = [
    { node: nodes[0], project: { id: "p", items: [
      { id: "b1", name: "Bekisting", type: "group", level: 0 },
      item("i1", "Beton kolom", { level: 1, ahsp: "A.01", unit: "m3" }),
      item("i2", "Besi kolom", { level: 1, code: "BK-1" }),
    ] } },
    { node: nodes[7], project: { id: "p", items: [item("j1", "Beton pelat")] } },
  ];
  const r = searchSheets(sheets, "beton");
  assert.equal(r.total, 2);
  assert.deepEqual(r.perSheet.map((s) => [s.id, s.count]), [["L1", 1], ["R4", 1]]);
  assert.equal(r.hits[0].groupPath, "Bekisting");
  const and = searchSheets(sheets, "kolom bk-1");
  assert.equal(and.total, 1);
  assert.equal(and.hits[0].itemId, "i2");
  const capped = searchSheets(sheets, "beton", 1);
  assert.equal(capped.hits.length, 1);
  assert.equal(capped.total, 2);
  assert.equal(capped.truncated, true);
  assert.equal(searchSheets(sheets, "  ").total, 0);
  assert.equal(searchSheets(sheets, "tidak-ada").total, 0);
});

test("jalur kelompok untuk hasil pencarian", () => {
  const items: ItemLike[] = [
    { id: "g1", name: "Pekerjaan Persiapan", type: "group", level: 0 },
    { id: "g2", name: "Sub", type: "group", level: 1 },
    item("i1", "Bongkar", { level: 2 }),
    item("i2", "Lain", { level: 1 }),
  ];
  const paths = groupPaths(items);
  assert.equal(paths.get("i1"), "Pekerjaan Persiapan / Sub");
  assert.equal(paths.get("i2"), "Pekerjaan Persiapan");
});

const cmpRow = (id: string, name: string, volume: number, price: number, extra: Partial<CompareInput["rows"][number]> = {}) =>
  ({ id, name, type: "item" as const, unit: "m3", ahsp: "", volume, price, total: volume * price, ...extra });

test("banding dua sheet: status dan harga tidak tercampur", () => {
  const a: CompareInput = { id: "R1", name: "Struktur", rows: [cmpRow("a1", "Beton kolom", 2, 100), cmpRow("a2", "Bekisting", 5, 50), cmpRow("a3", "Hanya A", 1, 10)] };
  const b: CompareInput = { id: "R2", name: "Arsitektur", rows: [cmpRow("b1", "Beton kolom", 2, 100), cmpRow("b2", "Bekisting", 5, 60), cmpRow("b4", "Hanya B", 1, 20)] };
  const r = compareSheets(a, b);
  assert.deepEqual(r.counts, { same: 1, changed: 1, onlyA: 1, onlyB: 1 });
  const changed = r.lines.find((l) => l.name === "Bekisting")!;
  assert.deepEqual(changed.changes, ["price", "total"]);
  assert.equal(changed.a!.price, 50);
  assert.equal(changed.b!.price, 60);
  assert.equal(r.a.total, 200 + 250 + 10);
  assert.equal(r.b.total, 200 + 300 + 20);
  assert.equal(r.a.nItems, 3);
  assert.equal(r.b.nItems, 3);
});

test("banding dua sheet: duplikat nama dipasangkan berurutan", () => {
  const a: CompareInput = { id: "A", name: "A", rows: [cmpRow("a1", "Sama", 1, 10), cmpRow("a2", "Sama", 2, 10)] };
  const b: CompareInput = { id: "B", name: "B", rows: [cmpRow("b1", "Sama", 1, 10), cmpRow("b2", "Sama", 3, 10)] };
  const r = compareSheets(a, b);
  assert.equal(r.counts.same, 1);
  assert.equal(r.counts.changed, 1);
  assert.equal(r.lines.length, 2);
  assert.ok(r.lines.some((l) => l.key.endsWith("#2")));
});

test("drag-drop: sisip sebelum/sesudah, ke dalam, tolak siklus dan RAB induk", () => {
  const rows = buildTreeRows(nodes);
  const inside = dropPlan(rows, "R4", "G2", "inside");
  assert.deepEqual(inside, { ok: true, parentId: "G2", index: Number.MAX_SAFE_INTEGER });
  const before = dropPlan(rows, "R4", "R2", "before");
  assert.equal(before.ok, true);
  assert.equal(before.parentId, "G1");
  assert.equal(before.index, 1);
  const after = dropPlan(rows, "R1", "R2", "after");
  assert.equal(after.index, 1);
  const cyc = dropPlan(rows, "L1", "R1", "inside");
  assert.equal(cyc.ok, false);
  assert.match(cyc.reason ?? "", /keturunan/);
  const intoRab = dropPlan(rows, "R4", "R1", "inside");
  assert.equal(intoRab.ok, false);
  const gedungAnak = dropPlan(rows, "G1", "R1", "inside");
  assert.equal(gedungAnak.ok, false);
});

test("keyboard pohon: navigasi, lipat, pindah, ganti nama, hapus", () => {
  const rows = buildTreeRows(nodes);
  const vis = visibleTreeRows(rows, {});
  assert.deepEqual(treeKeyAction(rows, vis, "L1", "ArrowDown"), { focusId: "G1" });
  assert.deepEqual(treeKeyAction(rows, vis, "G1", "ArrowLeft"), { toggle: "G1" });
  assert.deepEqual(treeKeyAction(rows, vis, "G1", "ArrowRight"), { focusId: "R1" });
  assert.deepEqual(treeKeyAction(rows, vis, "R1", "ArrowLeft"), { focusId: "G1" });
  assert.deepEqual(treeKeyAction(rows, vis, "R1", "Home"), { focusId: "L1" });
  assert.deepEqual(treeKeyAction(rows, vis, "R1", "End"), { focusId: "R4" });
  assert.deepEqual(treeKeyAction(rows, vis, "R1", "Enter"), { activate: "R1" });
  assert.deepEqual(treeKeyAction(rows, vis, "R1", "F2"), { rename: "R1" });
  assert.deepEqual(treeKeyAction(rows, vis, "R1", "Delete"), { remove: "R1" });
  const moveDown = treeKeyAction(rows, vis, "R1", "ArrowDown", {}, true);
  assert.deepEqual(moveDown.move, { id: "R1", parentId: "G1", index: 1 });
  const indentRejected = treeKeyAction(rows, vis, "R2", "ArrowRight", {}, true);
  assert.equal(indentRejected.move, undefined);
  assert.match(indentRejected.reason ?? "", /RAB tidak dapat memiliki isi/);
  const mini = buildTreeRows([node("G", null, "gedung", "G"), node("R", null, "rab", "R")]);
  const indentOk = treeKeyAction(mini, mini, "R", "ArrowRight", {}, true);
  assert.deepEqual(indentOk.move, { id: "R", parentId: "G", index: Number.MAX_SAFE_INTEGER });
  const outdent = treeKeyAction(rows, vis, "R1", "ArrowLeft", {}, true);
  assert.deepEqual(outdent.move, { id: "R1", parentId: "L1", index: 1 });
  const first = treeKeyAction(rows, vis, "L1", "ArrowUp", {}, true);
  assert.equal(first.move, undefined);
});

test("draf node: nama wajib, unik, area empat digit, jenis anak sah", () => {
  const rows = buildTreeRows(nodes);
  assert.equal(isAreaCode("1801"), true);
  assert.equal(isAreaCode("180"), false);
  assert.equal(isAreaCode("18a1"), false);
  assert.deepEqual(validateNodeDraft({ kind: "rab", name: "Struktur", area: "", parentId: "G1" }, rows), ['Nama "Struktur" sudah dipakai di induk yang sama']);
  assert.deepEqual(validateNodeDraft({ kind: "rab", name: "Baru", area: "", parentId: "G1" }, rows), []);
  assert.deepEqual(validateNodeDraft({ kind: "rab", name: "Baru", area: "12", parentId: "G1" }, rows), ["Kode wilayah harus empat digit angka (contoh 3504)"]);
  assert.match(validateNodeDraft({ kind: "gedung", name: "X", area: "", parentId: "R1" }, rows).join(" "), /RAB tidak dapat memiliki isi/);
  assert.deepEqual(validateNodeDraft({ kind: "gedung", name: "X", area: "", parentId: "G1" }, rows), []);
  assert.deepEqual(validateNodeDraft({ kind: "rab", name: "Struktur", area: "", parentId: "G1" }, rows, "R1"), []);
});

test("dampak hapus: hitung turunan dan sheet berisi data", () => {
  const rows = buildTreeRows(nodes);
  const sheets: SheetLike[] = [
    { node: nodes[2], project: { id: "p", items: [item("j", "B")] } },
    { node: nodes[3], project: { id: "p", items: [] } },
  ];
  const imp = deleteImpact(rows, sheets, "L1");
  assert.equal(imp.descendants, 5);
  assert.equal(imp.sheets, 0);
  assert.deepEqual(imp.filledSheets, []);
  assert.match(imp.message, /Hapus "Lampung Selatan"/);
  assert.match(imp.message, /dipindahkan ke induk/);
  assert.match(imp.message, /Ctrl\+Z/);
  const rab = deleteImpact(rows, sheets, "R1");
  assert.equal(rab.sheets, 1);
  assert.deepEqual(rab.filledSheets, ["Struktur"]);
  assert.match(rab.message, /berisi data/);
  const locked = deleteImpact(rows, sheets, "R2");
  assert.equal(locked.lockedBy?.id, "R2");
});

test("ringkasan sheet tanpa komputasi harga", () => {
  assert.deepEqual(sheetBadges([{ id: "g", name: "Bab", type: "group" }, item("i", "A"), item("j", "B")]), { nItems: 2, nGroups: 1 });
  assert.deepEqual(sheetBadges(undefined), { nItems: 0, nGroups: 0 });
});

test("performa: pencarian 1000 sheet / 100.000 item terukur dan terbatas", () => {
  const sheets: SheetLike[] = [];
  for (let s = 0; s < 1000; s++) {
    const items: ItemLike[] = [];
    for (let i = 0; i < 100; i++) {
      items.push(item(`i-${s}-${i}`, `Pekerjaan ${i % 10} ${i}`, { ahsp: `A.${i % 50}`, unit: "m3", level: i % 10 === 0 ? 0 : 1, type: i % 10 === 0 ? "group" : "item" }));
    }
    sheets.push({ node: node(`R${s}`, null, "rab", `RAB ${s}`), project: { id: "p", items } });
  }
  const t0 = performance.now();
  const r = searchSheets(sheets, "pekerjaan 7");
  const ms = performance.now() - t0;
  console.log(`[multiO2] searchSheets 1000 sheet / 100.000 item: ${ms.toFixed(1)} ms · ${r.total} kecocokan · ${r.hits.length} ditampilkan`);
  assert.equal(r.total, 1000 * 19);
  assert.equal(r.hits.length, 200);
  assert.equal(r.truncated, true);
  assert.ok(ms < 2000, `pencarian terlalu lambat: ${ms.toFixed(1)} ms`);
});
