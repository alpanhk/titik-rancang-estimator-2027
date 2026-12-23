// Uji memori posisi per sheet (A2/O14): kunci scroll dan sel aktif tiap sheet.
import test from "node:test";
import assert from "node:assert/strict";
import type { Project } from "@/domain/types";
import { emptyProject } from "@/data/sample";
import { projectStore } from "@/state/project";
import { pkey, setUi, getUi } from "@/state/ui";
import {
  activeSheetIdOf, clearScrollPos, getScrollPos, recallSheetUi, rememberSheetUi, savedSheetUi,
  setScrollPos, sheetMemoryStep, sheetScopeOf, sheetScrollKey,
} from "@/panels/multiO2pos";

const single = (): Project => emptyProject("P-POS-UJI", "Proyek Posisi", "", false);
const withSheet = (id: string): Project => ({ ...single(), multiRab: { version: 1, activeId: id, nodes: [{ id, parentId: null, kind: "rab", name: "RAB" }], sheets: {} } });

test("pos: id sheet aktif dan kunci scroll per sheet", () => {
  assert.equal(activeSheetIdOf(single()), "");
  assert.equal(activeSheetIdOf(withSheet("MN-A")), "MN-A");
  // Proyek tunggal memakai kunci lama 02 supaya posisi lama tidak hilang.
  assert.equal(sheetScrollKey(single()), "rab:P-POS-UJI");
  assert.equal(sheetScrollKey(withSheet("MN-A")), "rab:P-POS-UJI:MN-A");
  assert.equal(sheetScrollKey(withSheet("MN-B")), "rab:P-POS-UJI:MN-B");
});

test("pos: scroll disimpan terpisah per kunci dan dapat dibuang", () => {
  setScrollPos("rab:P:MN-A", { top: 120, left: 5 });
  setScrollPos("rab:P:MN-B", { top: 40, left: 0 });
  assert.deepEqual(getScrollPos("rab:P:MN-A"), { top: 120, left: 5 });
  assert.deepEqual(getScrollPos("rab:P:MN-B"), { top: 40, left: 0 });
  assert.equal(getScrollPos("rab:P:MN-C"), undefined);
  setScrollPos("rab:P:MN-C", { top: -3, left: -2 });
  assert.deepEqual(getScrollPos("rab:P:MN-C"), { top: 0, left: 0 });
  clearScrollPos();
  assert.equal(getScrollPos("rab:P:MN-A"), undefined);
});

test("pos: sel/gsel/kolom diingat dan dipulihkan per sheet", () => {
  projectStore.set({ projects: { "P-POS-UJI": single() }, activeId: "P-POS-UJI" });
  setUi(pkey("sel"), "WI-1");
  setUi(pkey("gsel"), { boxes: [{ a: { id: "WI-1", col: "vol" }, b: { id: "WI-2", col: "price" } }], active: { id: "WI-2", col: "price" } });
  setUi(pkey("col"), "price");
  rememberSheetUi("MN-A");
  assert.equal(savedSheetUi("MN-A")?.sel, "WI-1");
  assert.equal(savedSheetUi("MN-A")?.col, "price");

  // Sheet lain memiliki posisi sendiri.
  setUi(pkey("sel"), "WI-9");
  setUi(pkey("col"), "name");
  rememberSheetUi("MN-B");
  assert.equal(savedSheetUi("MN-B")?.sel, "WI-9");
  assert.equal(savedSheetUi("MN-B")?.col, "name");

  // Kembali ke A memulihkan tepat nilai A.
  assert.equal(recallSheetUi("MN-A"), true);
  assert.equal(getUi(pkey("sel"), null), "WI-1");
  assert.equal(getUi(pkey("col"), "name"), "price");
  assert.equal(recallSheetUi("MN-B"), true);
  assert.equal(getUi(pkey("sel"), null), "WI-9");
});

test("pos: keputusan pindah sheet tidak mencampur proyek dan tidak membersihkan saat aktivasi", () => {
  assert.equal(sheetScopeOf("P", "MN-A"), "P|MN-A");
  assert.deepEqual(sheetMemoryStep("", "P|MN-A"), { kind: "mount", recallSheet: "MN-A" });
  assert.deepEqual(sheetMemoryStep("P|MN-A", "P|MN-B"), { kind: "switch", rememberSheet: "MN-A", recallSheet: "MN-B" });
  assert.deepEqual(sheetMemoryStep("P|MN-A", "P|MN-A"), { kind: "none" });
  // Proyek berganti: posisi sheet proyek lama tidak boleh masuk proyek baru.
  assert.deepEqual(sheetMemoryStep("P|MN-A", "Q|MN-A"), { kind: "mount", recallSheet: "MN-A" });
  // Aktivasi multi dari proyek tunggal: isi sama, jangan bersihkan pilihan.
  assert.deepEqual(sheetMemoryStep("P|", "P|MN-A"), { kind: "mount", recallSheet: "MN-A" });
  assert.deepEqual(sheetMemoryStep("P|MN-A", "P|"), { kind: "switch", rememberSheet: "MN-A", recallSheet: "" });
});

test("pos: recall sheet tanpa memori membersihkan hanya saat diminta", () => {
  projectStore.set({ projects: { "P-POS-UJI": single() }, activeId: "P-POS-UJI" });
  setUi(pkey("sel"), "WI-X");
  assert.equal(recallSheetUi("MN-KOSONG", false), false);
  assert.equal(getUi(pkey("sel"), null), "WI-X");
  assert.equal(recallSheetUi("MN-KOSONG", true), false);
  assert.equal(getUi(pkey("sel"), null), null);
});
