// Uji terarah adapter BIM: node tests/bim-sync.test.mjs (tanpa build/npm).
import assert from "node:assert/strict";
import { applyBbsVolume, classifyImport, findCandidates, hasBbsVolume, isProtectedVolume, planBimSync } from "../src/adapters/bim.ts";

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

const bimVol = (id) => [{ id, ket: "B1 30×50", kind: "plt", n: 1, p: 6, l: 0.3, t: 0.5, src: "bim" }];
const prop = (f, measure = "besi") => ({ f, measure, ahsp: "B.03", unit: measure === "besi" ? "kg" : measure === "beton" ? "m³" : "m²" });

const rebarB1 = {
  id: "WI-B1-BESI", level: 3, type: "item", name: "Pembesian Balok B1 30×50 Lantai 2", unit: "kg", ahsp: "B.03",
  el: { cat: "Balok", type: "B1 30×50", level: "Lantai 2" }, measure: "besi", vol: bimVol("WI-B1-BESI-v1"),
};
const concreteB1 = {
  id: "WI-B1-BETON", level: 3, type: "item", name: "Beton Balok B1 30×50 fc' 25 MPa", unit: "m³", ahsp: "B.02",
  el: { cat: "Balok", type: "B1 30×50", level: "Lantai 2" }, measure: "beton", vol: bimVol("WI-B1-BETON-v1"),
};

check("apply BBS mempertahankan el/measure dan menandai volume BBS", () => {
  const applied = applyBbsVolume(rebarB1, 2, 1234.5);
  assert.equal(applied.el.type, "B1 30×50");
  assert.equal(applied.measure, "besi");
  assert.equal(applied.unit, "kg");
  assert.equal(applied.vol[0].id, "bbs-WI-B1-BESI");
  assert.equal(applied.vol[0].n, 1234.5);
  assert.equal(hasBbsVolume(applied), true);
  assert.equal(isProtectedVolume(applied), true);
});

check("refresh update-only tidak membuat baris dan melindungi volume BBS (kasus 125→126)", () => {
  const applied = applyBbsVolume(rebarB1, 2, 1234.5);
  const items = [concreteB1, applied];
  const proposals = [
    prop({ cat: "Balok", type: "B1 30×55", level: "Lantai 2" }, "beton"),
    prop({ cat: "Balok", type: "B1 30×55", level: "Lantai 2" }, "besi"),
  ];
  const plan = planBimSync(items, proposals, "update-only");
  assert.equal(plan.creates.length, 0);
  assert.deepEqual(plan.updates.map((u) => u.item.id), ["WI-B1-BETON"]);
  assert.equal(plan.skipped.length, 1);
  assert.equal(plan.skipped[0].reason, "protected");
  assert.equal(plan.skipped[0].itemIds[0], "WI-B1-BESI");
  // Mode upsert pun tidak membuat pengganti bagi volume BBS yang terlindungi.
  const upsert = planBimSync(items, proposals, "upsert");
  assert.equal(upsert.creates.length, 0);
  assert.equal(items.length, 2);
});

check("revisi tipe B1 30×50→30×55 terpetakan sebagai update, bukan baris baru", () => {
  const proposals = [prop({ cat: "Balok", type: "B1 30×55", level: "Lantai 2" }, "beton")];
  const plan = planBimSync([concreteB1], proposals, "update-only");
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.creates.length, 0);
  assert.equal(findCandidates([concreteB1], proposals[0].f, "beton").length, 1);
});

check("kandidat ganda dilewati sebagai ambigu, tidak ditimpa atau diduplikasi", () => {
  const dup = { ...concreteB1, id: "WI-B1-BETON-2", vol: bimVol("WI-B1-BETON-2-v1") };
  const proposals = [prop({ cat: "Balok", type: "B1 30×55", level: "Lantai 2" }, "beton")];
  const plan = planBimSync([concreteB1, dup], proposals, "upsert");
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.creates.length, 0);
  assert.equal(plan.skipped[0].reason, "ambiguous");
  assert.equal(plan.skipped[0].itemIds.length, 2);
});

check("satu item diklaim dua proposal (tipe terpecah / wildcard) dilewati aman", () => {
  const slab = {
    id: "WI-PELAT", level: 2, type: "item", name: "Beton Pelat Lantai 2", unit: "m³", ahsp: "B.02",
    el: { cat: "Pelat", level: "Lantai 2" }, measure: "beton", vol: bimVol("WI-PELAT-v1"),
  };
  const proposals = [
    prop({ cat: "Pelat", type: "S1 t=12", level: "Lantai 2" }, "beton"),
    prop({ cat: "Pelat", type: "S2 t=14", level: "Lantai 2" }, "beton"),
  ];
  const plan = planBimSync([slab], proposals, "upsert");
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.creates.length, 0);
  assert.equal(plan.skipped.length, 2);
  assert.ok(plan.skipped.every((s) => s.reason === "ambiguous"));
});

check("volume manual dan volume langsung (qty) terlindungi dari sinkronisasi", () => {
  const manual = { ...concreteB1, id: "WI-MAN", vol: [{ id: "WI-MAN-v1", ket: "Hitung manual", kind: "pl", n: 1, p: 6, l: 0.3 }] };
  const direct = { ...concreteB1, id: "WI-QTY", vol: undefined, qty: 42 };
  assert.equal(isProtectedVolume(manual), true);
  assert.equal(isProtectedVolume(direct), true);
  const proposals = [prop({ cat: "Balok", type: "B1 30×50", level: "Lantai 2" }, "beton")];
  const plan = planBimSync([manual], proposals, "upsert");
  assert.equal(plan.updates.length, 0);
  assert.equal(plan.creates.length, 0);
  assert.equal(plan.skipped[0].reason, "protected");
});

check("BBS lama tanpa el/measure tidak dibuatkan baris besi pengganti saat upsert", () => {
  const legacy = {
    id: "WI-LEGACY", level: 3, type: "item", name: "Pembesian Balok B1 30×50 Lantai 2", unit: "kg", ahsp: "B.03",
    vol: [{ id: "bbs-WI-LEGACY", ket: "BBS 2 mark · lama", kind: "n", n: 999 }],
  };
  const proposals = [prop({ cat: "Balok", type: "B1 30×55", level: "Lantai 2" }, "besi")];
  const plan = planBimSync([legacy], proposals, "upsert");
  assert.equal(plan.creates.length, 0);
  assert.equal(plan.skipped[0].reason, "protected");
});

check("proposal tanpa kandidat: update-only melewati, upsert membuat satu baris", () => {
  const proposals = [prop({ cat: "Kolom", type: "K1 40×40", level: "Lantai 1" }, "beton")];
  assert.equal(planBimSync([concreteB1], proposals, "update-only").creates.length, 0);
  assert.equal(planBimSync([concreteB1], proposals, "update-only").skipped[0].reason, "unmatched");
  assert.equal(planBimSync([concreteB1], proposals, "upsert").creates.length, 1);
});

check("klasifikasi impor membedakan JSON dari STEP berdasarkan isi", () => {
  assert.equal(classifyImport("model.json", '[{"id":1,"type":"IFCBEAM"}]'), "json");
  assert.equal(classifyImport("model.ifc", '{"elements":[{"note":"IFC"}]}'), "json");
  assert.equal(classifyImport("model.json", "ISO-10303-21;\nHEADER;"), "step");
  assert.equal(classifyImport("model.ifc", "#1=IFCBEAM('x',#2);"), "step");
  assert.equal(classifyImport("model.txt", " halo IFC biasa"), "unknown");
  assert.equal(classifyImport("model.json", "\uFEFF\n {\"elements\":[]}"), "json");
});

console.log(`PASS ${passed} checks`);
