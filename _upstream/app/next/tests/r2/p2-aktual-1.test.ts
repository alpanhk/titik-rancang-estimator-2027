import test from "node:test";
import assert from "node:assert/strict";
import {
  applyApproved, previewApply, type PriceDecisionInput,
} from "../../src/domain/catalogProject";
import { compute } from "../../src/domain/compute";
import { buildNextComputeRequest } from "../../src/domain/nextRequest";
import { computeCanonical } from "../../src/domain/n3canonical";
import { createProject, getProject, openProject, projectStore, validateImported } from "../../src/state/project";
import type { Project } from "../../src/domain/types";

// Proyek sintetis bergaya nyata: M01 semen proyek (custom, kg), SYN-L upah, baris langsung manual.
function project(): Project {
  return {
    id: "R2-AKTUAL1", hasModel: false,
    info: { name: "Uji Aktual", lokasi: "3175 (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Pasangan uji", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-D", type: "item", level: 1, name: "Langsung uji", unit: "OH", qty: 2, price: 50000 },
    ],
    customResources: [
      { id: "M01", kind: "bahan", name: "Semen Portland proyek", unit: "kg", price: 1500 },
      { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", comps: [["M01", 3], ["SYN-L", 0.25]] }],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

const HASH = "a".repeat(64);
const pemetaan = (over: Partial<PriceDecisionInput> = {}): PriceDecisionInput => ({
  resourceId: "M01",
  targetResourceId: "M01",
  catalogResourceId: "SSH-SEMEN",
  mappingExplicit: true,
  rowIds: ["row-A"],
  unit: "kg",
  effective: 4000,
  observationId: "O1",
  verificationStatus: "verified",
  sourceId: "SRC-SSH",
  sourceLocator: "halaman 12",
  sourceHash: HASH,
  kelas: "SSH",
  period: "2026-II",
  region: "3175",
  edition: "PAKET-1",
  taxIncluded: null,
  shippingIncluded: false,
  source: "SRC-SSH",
  context: { catalogVersion: "PAKET-1", region: "3175", period: "2026-II", source: "SRC-SSH" },
  ...over,
});
const OPTS = {
  catalogVersion: "PAKET-1",
  resources: [{ id: "SSH-SEMEN", name: "Semen SSH", unit: "kg", kind: "bahan" }],
  analyses: undefined,
};

test("aktual1: pemetaan eksplisit ID asal beda diterapkan ke resource proyek, jejak sumber lengkap", () => {
  const p = project();
  const before = compute(p).total;
  const cs = previewApply(p, ["row-A"], [pemetaan()], OPTS);
  assert.equal(cs.complete, true, JSON.stringify(cs.decisions));
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true, r.ok ? "" : r.reason);
  if (!r.ok) return;
  assert.equal(r.project.priceOv?.["M01"], 4000);
  assert.equal(r.project.priceOv?.["SSH-SEMEN"], undefined, "tidak bocor ke ID katalog");
  assert.equal(r.project.revision, 1);
  // SYN-A: 3*4000 + 0.25*80000 = 32000/m2 x10 = 320000; + langsung 2*50000. Markup 0%.
  assert.equal(compute(r.project).total, 420000);
  assert.equal(cs.before, before);
  assert.equal(cs.after, 420000);
  const tr = r.project.priceTraces?.[0]!;
  assert.equal(tr.resourceId, "M01");
  assert.equal(tr.catalogResourceId, "SSH-SEMEN");
  assert.equal(tr.observationId, "O1");
  assert.equal(tr.sourceId, "SRC-SSH");
  assert.equal(tr.sourceLocator, "halaman 12");
  assert.equal(tr.sourceHash, HASH);
  assert.equal(tr.kelas, "SSH");
  assert.equal(tr.period, "2026-II");
  assert.equal(tr.region, "3175");
  assert.equal(tr.edition, "PAKET-1");
  assert.equal(tr.verificationStatus, "verified");
  assert.ok("taxIncluded" in tr && tr.taxIncluded === null, "pajak tak dinyatakan tetap null, bukan karangan");
  assert.equal(tr.shippingIncluded, false);
  // Buka ulang offline dari JSON tersimpan: hitung kanonis master:null = total sama.
  const reopened = JSON.parse(JSON.stringify(r.project)) as Project;
  const { request, builderIssues } = buildNextComputeRequest(reopened, { master: null });
  assert.equal(builderIssues.some((i) => i.sev === "error"), false, JSON.stringify(builderIssues));
  const canon = computeCanonical(request);
  if (!canon.ok) throw new Error(canon.error.message);
  assert.equal(canon.subtotal, 420000);
});

test("aktual1: tanpa mappingExplicit / unit beda / nama mirip tanpa metadata -> blocked, proyek utuh", () => {
  const p = project();
  const noExplicit = previewApply(p, ["row-A"], [pemetaan({ mappingExplicit: undefined })], OPTS);
  assert.equal(noExplicit.complete, false);
  assert.match(noExplicit.decisions[0].reason, /eksplisit/i);

  const wrongUnit = previewApply(p, ["row-A"], [pemetaan({ unit: "OH" })], OPTS);
  assert.equal(wrongUnit.complete, false);
  assert.match(wrongUnit.decisions[0].reason, /satuan/i);

  // ID katalog tak dikenal + hanya nama mirip (tanpa satuan/metadata) tidak ditebak ke M01.
  const mirip = previewApply(p, ["row-A"], [{
    resourceId: "SSH-SEMEN", rowIds: ["row-A"], effective: 4000, name: "Semen Portland",
    verificationStatus: "verified",
  }], { catalogVersion: "PAKET-1" });
  assert.equal(mirip.complete, false);
  assert.equal(p.priceOv, undefined);
});

test("aktual1: gerbang verifikasi/sumber/versi dan angka tak sah", () => {
  const p = project();
  const review = previewApply(p, ["row-A"], [pemetaan({ verificationStatus: "review" })], OPTS);
  assert.equal(review.complete, false);
  assert.match(review.decisions[0].reason, /belum terverifikasi/i);
  // Manual dengan label review tetap keputusan manusia (gerbang hanya origin catalog).
  const manual = previewApply(p, ["row-A"], [pemetaan({ origin: "manual", verificationStatus: "review", catalogResourceId: undefined })], OPTS);
  assert.equal(manual.complete, true, JSON.stringify(manual.decisions));

  const wrongSource = previewApply(p, ["row-A"], [pemetaan({ source: "SRC-LAIN" })], OPTS);
  assert.equal(wrongSource.complete, false);
  assert.match(wrongSource.decisions[0].reason, /sumber/i);
  const wrongVersion = previewApply(p, ["row-A"], [pemetaan({ context: { catalogVersion: "PAKET-SALAH", region: "3175", period: "2026-II", source: "SRC-SSH" } })], OPTS);
  assert.equal(wrongVersion.complete, false);
  assert.match(wrongVersion.decisions[0].reason, /versi/i);

  for (const eff of [0, -5, Number.NaN]) {
    const bad = previewApply(p, ["row-A"], [pemetaan({ effective: eff })], OPTS);
    assert.equal(bad.complete, false, `effective ${eff}`);
    assert.equal(applyApproved(p, bad).ok, false);
  }
});

test("aktual1: manual/pin mengalahkan referensi; stale ditolak; ganti wilayah pratinjau tidak mengubah snapshot", () => {
  const p = project();
  p.priceOv = { M01: 9999 };
  const blocked = previewApply(p, ["row-A"], [pemetaan()], OPTS);
  assert.equal(blocked.complete, false);
  assert.match(blocked.decisions[0].reason, /manual/i);
  const explicit = previewApply(p, ["row-A"], [pemetaan({ explicit: true })], OPTS);
  assert.equal(explicit.complete, true, JSON.stringify(explicit.decisions));

  const p2 = project();
  const cs = previewApply(p2, ["row-A"], [pemetaan()], OPTS);
  assert.equal(cs.complete, true);
  const changed = structuredClone(p2);
  changed.items[0].qty = 11;
  const stale = applyApproved(changed, cs);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.match(stale.code, /stale/);

  const applied = applyApproved(p2, cs);
  assert.equal(applied.ok, true); if (!applied.ok) return;
  const snapJson = JSON.stringify(applied.project.priceOv);
  const otherRegion = previewApply(applied.project, ["row-A"], [pemetaan({ effective: 4100, context: { catalogVersion: "PAKET-1", region: "3173", period: "2026-II", source: "SRC-SSH" }, region: "3173" })], OPTS);
  assert.equal(JSON.stringify(applied.project.priceOv), snapJson, "pratinjau wilayah lain tidak mengubah harga tersimpan");
  assert.ok(otherRegion.decisions.length >= 0);
});

test("aktual1: jejak sumber bertahan lewat validasi impor; field pajak tak sah ditolak", () => {
  const p = project();
  const cs = previewApply(p, ["row-A"], [pemetaan()], OPTS);
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true); if (!r.ok) return;
  const imported = validateImported({ project: r.project });
  assert.equal(typeof imported, "object", String(imported));
  if (typeof imported !== "object") return;
  const tr = imported.project.priceTraces?.[0]!;
  assert.equal(tr.catalogResourceId, "SSH-SEMEN");
  assert.equal(tr.sourceHash, HASH);
  assert.equal(tr.verificationStatus, "verified");
  assert.ok("taxIncluded" in tr && tr.taxIncluded === null);
  assert.equal(tr.shippingIncluded, false);
  // Pajak sebagai teks bebas (bukan boolean/null) merusak jejak -> impor ditolak utuh.
  const bad = structuredClone(r.project);
  (bad.priceTraces![0] as unknown as Record<string, unknown>)["taxIncluded"] = "ya";
  const rejected = validateImported({ project: bad });
  assert.equal(typeof rejected, "string");
  assert.match(String(rejected), /taxIncluded/);
});

test("aktual1: guard proyek baru — tanpa priceBookId simulasi sebagai nilai final, proyek lama tetap", () => {
  const prevActive = projectStore.get().activeId;
  const id = createProject("Uji Guard Aktual", "Uji", false);
  try {
    const p = getProject()!;
    assert.equal(p.id, id);
    assert.equal(p.info.priceBookId, undefined, "proyek baru tidak mewarisi faktor buku simulasi");
    const withItem: Project = { ...p, items: [{ id: "g1", type: "item", level: 0, name: "Beton uji", unit: "m³", qty: 1, ahsp: "B.02" }] };
    // Overhead/profit default proyek baru 15%: hitungan memakai harga master apa adanya (faktor 1).
    const total = compute(withItem).total;
    assert.ok(total > 0);
    const withBook: Project = { ...withItem, info: { ...withItem.info, priceBookId: "JKT-2026-S2" } };
    assert.notEqual(compute(withBook).total, total, "kontrol: buku 1,13 memang mengubah (jadi guard bermakna)");
  } finally {
    if (prevActive) openProject(prevActive);
  }
});
