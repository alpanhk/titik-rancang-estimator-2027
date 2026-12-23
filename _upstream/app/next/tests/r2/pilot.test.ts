import test from "node:test";
import assert from "node:assert/strict";
import { buildNextComputeRequest } from "@/domain/nextRequest";
import { computeCanonical } from "@/domain/n3canonical";
import type { Project, Resource, Ahsp } from "@/domain/types";
import pilot from "./pilot.json";

function project(): Project {
  const a = pilot.analysis as Ahsp;
  return {
    id: "R2-SYNTHETIC", hasModel: false,
    info: {
      name: "Uji sintetis", lokasi: pilot.region, tahun: 2026, pemilik: "Uji",
      sumberHarga: pilot.edition, acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1,
    },
    items: [{ id: "row-A", type: "item", level: 1, name: a.name, unit: a.unit, qty: pilot.qty, ahsp: a.code }],
    customResources: structuredClone(pilot.resources) as Resource[],
    customAhsp: [structuredClone(a)], notes: {}, sched: {}, prog: {}, act: {},
  };
}
function calculate(p: Project) {
  const {request, builderIssues} = buildNextComputeRequest(p, {master:null});
  assert.equal(builderIssues.some(i => i.sev === "error"), false);
  const result = computeCanonical(request);
  if (!result.ok) throw new Error(result.error.message);
  assert.deepEqual(result.issues.filter(i => i.sev === "error"), []);
  return result;
}
test("R2: tarif analisis atau tarif proyek diterapkan sekali", () => {
  const p = project();
  assert.equal(calculate(p).subtotal, pilot.expected.withMarkup);
  p.info.profit = 10;
  const r = calculate(p);
  assert.equal(r.direct, pilot.expected.direct);
  assert.equal(r.subtotal, pilot.expected.withMarkup);
});
test("R2: harga terkunci tidak ikut master dan harga manual tidak menulis balik", () => {
  const p = project();
  p.info.priceBookId = "JKT-2026-S2";
  p.snapshotProyek = {
    datasetId:"TEST", versiDatasetDipin:pilot.edition, priceBookId:"TEST", faktorSaatPin:1,
    schemaVersion:"1", dikunciPada:"2026-01-01T00:00:00Z", hashSnapshot:"synthetic-fixture",
    hargaEfektif:pilot.resources.map(r => ({
      resourceId:r.id, datasetId:"TEST", versiDataset:pilot.edition, satuan:r.unit,
      hargaDasarSaatPin:r.price, faktorSaatPin:1, hargaEfektif:r.price, statusVerifikasiSaatPin:"test"
    }))
  };
  p.customResources![0].price = 9999;
  assert.equal(calculate(p).subtotal, pilot.expected.withMarkup);
  p.priceOv = {"SYN-M":5000};
  assert.equal(calculate(p).subtotal, pilot.expected.withManual);
  assert.equal(p.snapshotProyek.hargaEfektif[0].hargaEfektif,4000);
  assert.equal(p.customResources![0].price,9999);
});
test("R2: baris ganda mempertahankan ID, satu kebutuhan bahan terakumulasi", () => {
  const p = project();
  p.items.push({...p.items[0], id:"row-B"});
  const r = calculate(p);
  assert.deepEqual(r.rows.map(row => row.id),["row-A","row-B"]);
  assert.equal(r.resourceNeeds.find(n => n.code === "SYN-M")?.qty,60);
  assert.equal(r.subtotal,2*pilot.expected.withMarkup);
});
