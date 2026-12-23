import test from "node:test";
import assert from "node:assert/strict";
import pilot from "./pilot.json";
import mapping from "./mapping-cases.json";
import { resolvePrices } from "../../src/domain/catalogMatch";
import {
  applyApproved,
  applyApprovedOrThrow,
  currentPriceOrigin,
  effectiveProjectPrice,
  previewApply,
  validateChangeSet,
  type PriceDecisionInput,
} from "../../src/domain/catalogProject";
import { compute } from "../../src/domain/compute";
import { buildNextComputeRequest } from "../../src/domain/nextRequest";
import { computeCanonical, validateNextComputeRequest } from "../../src/domain/n3canonical";
import type { Project, Resource, Ahsp } from "../../src/domain/types";
import { SCHEMA, applyApprovedPrices, getProject, importProjectText, projectStore, redo, undo, validateImported } from "../../src/state/project";

const NOW = "2026-12-17T00:00:00.000Z";

function project(): Project {
  const a = pilot.analysis as Ahsp;
  return {
    id: "R2-TX-SYNTHETIC", hasModel: false,
    info: {
      name: "Uji transaksi", lokasi: pilot.region, tahun: 2026, pemilik: "Uji",
      sumberHarga: pilot.edition, acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1,
    },
    items: [
      { id: "row-A", type: "item", level: 1, name: a.name, unit: a.unit, qty: pilot.qty, ahsp: a.code },
      { id: "row-B", type: "item", level: 1, name: a.name, unit: a.unit, qty: pilot.qty, ahsp: a.code },
    ],
    customResources: structuredClone(pilot.resources) as Resource[],
    customAhsp: [structuredClone(a)],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

const catalog4000to5000: PriceDecisionInput[] = [
  { resourceId: "SYN-M", rowIds: ["row-A"], effective: 5000, unit: "kg", reason: "Harga wilayah", at: NOW },
  { resourceId: "SYN-M", rowIds: ["row-B"], effective: 5000, unit: "kg", reason: "Harga wilayah", at: NOW },
];

function canonical(p: Project) {
  const { request, builderIssues } = buildNextComputeRequest(p, { master: null });
  assert.equal(builderIssues.some((i) => i.sev === "error"), false);
  const r = computeCanonical(request);
  if (!r.ok) throw new Error(r.error.message);
  return r;
}

test("preview tidak memutasi dan menggabung keputusan identik (dedup per konteks)", () => {
  const p = project();
  const snapshot = JSON.stringify(p);
  const cs = previewApply(p, ["row-A", "row-B"], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  assert.equal(JSON.stringify(p), snapshot);
  assert.equal(cs.decisions.length, 1);
  assert.deepEqual(cs.decisions[0].rowIds, ["row-A", "row-B"]);
  assert.deepEqual(cs.affectedRowIds, ["row-A", "row-B"]);
  assert.equal(cs.before, 640000);
  assert.equal(cs.after, 700000);
  assert.equal(cs.complete, true);
  assert.equal(cs.revision, 0);
});

test("applyApproved: satu transaksi, revisi +1, jejak harga, item utuh", () => {
  const p = project();
  const cs = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.notEqual(r.project, p);
  assert.equal(p.priceOv, undefined);
  assert.equal(r.project.priceOv?.["SYN-M"], 5000);
  assert.equal(r.project.revision, 1);
  assert.deepEqual(r.project.items, p.items);
  assert.equal(compute(r.project).total, 700000);
  assert.equal(r.project.priceTraces?.length, 1);
  const trace = r.project.priceTraces![0];
  assert.equal(trace.resourceId, "SYN-M");
  assert.equal(trace.effectiveBefore, 4000);
  assert.equal(trace.effectiveAfter, 5000);
  assert.equal(trace.origin, "catalog");
  assert.equal(trace.catalogVersion, "TEST-1");
  assert.deepEqual(trace.rowIds, ["row-A", "row-B"]);
  // Penerapan kedua atas changeset yang sama harus tertolak.
  const again = applyApproved(r.project, cs);
  assert.equal(again.ok, false);
  if (!again.ok) assert.equal(again.code, "stale-revision");
});

test("stale ditolak: revisi berubah, sidik jari berubah (volume diubah), proyek lain", () => {
  const p = project();
  const cs = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  const changed = { ...p, items: p.items.map((it) => (it.id === "row-A" ? { ...it, qty: 11 } : it)) };
  const r = applyApproved(changed, cs);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.code, "stale-fingerprint");
    assert.equal(r.project, changed);
  }
  const applied = applyApproved(p, cs);
  assert.equal(applied.ok, true);
  if (applied.ok) {
    const cs2 = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
    const stale = applyApproved(applied.project, cs2);
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.code, "stale-revision");
  }
  const other = { ...structuredClone(p), id: "R2-LAIN" };
  const mismatch = applyApproved(other, cs);
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) assert.equal(mismatch.code, "project-mismatch");
  assert.equal(validateChangeSet(changed, cs).ok, false);
});

test("changeset yang diubah senyap ditolak (decisionFingerprint)", () => {
  const p = project();
  const cs = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  const tampered = { ...cs, decisions: cs.decisions.map((d) => ({ ...d, effective: 9999 })) };
  const r = applyApproved(p, tampered);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "tampered-changeset");
  assert.equal(p.priceOv, undefined);
});

test("harga manual dilindungi dari katalog kecuali pilihan eksplisit", () => {
  const p = { ...project(), priceOv: { "SYN-M": 5000 } };
  const decision: PriceDecisionInput = { resourceId: "SYN-M", rowIds: ["row-A"], effective: 4000, unit: "kg" };
  const cs = previewApply(p, [], [decision], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(cs.decisions[0].state, "blocked");
  assert.equal(cs.decisions[0].effectiveBefore, 5000);
  assert.equal(cs.decisions[0].replacedOrigin, "manual");
  assert.equal(cs.after, null);
  assert.equal(applyApproved(p, cs).ok, false);

  const csExplicit = previewApply(p, [], [{ ...decision, explicit: true }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(csExplicit.decisions[0].state, "ready");
  const r = applyApproved(p, csExplicit);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.project.priceOv?.["SYN-M"], 4000);
    assert.equal(r.project.priceTraces?.[0].replacedOrigin, "manual");
  }
});

test("origin manual menulis priceOv; origin pin menulis snapshot dan mengalahkan manual", () => {
  const p = project();
  const manual = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 6000, origin: "manual", reason: "Survei lokal", unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  const r1 = applyApproved(p, manual);
  assert.equal(r1.ok, true);
  if (r1.ok) assert.equal(r1.project.priceOv?.["SYN-M"], 6000);

  const pinnedBase = { ...project(), priceOv: { "SYN-M": 6000 } };
  const pinBlocked = previewApply(pinnedBase, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 4500, origin: "pin", reason: "Kunci harga", unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(pinBlocked.decisions[0].state, "blocked");
  assert.equal(pinBlocked.decisions[0].replacedOrigin, "manual");
  const pin = previewApply(pinnedBase, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 4500, origin: "pin", reason: "Kunci harga", unit: "kg", explicit: true }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(pin.decisions[0].replacedOrigin, "manual");
  const r2 = applyApproved(pinnedBase, pin);
  assert.equal(r2.ok, true);
  if (r2.ok) {
    assert.equal(r2.project.priceOv?.["SYN-M"], undefined);
    const entry = r2.project.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === "SYN-M");
    assert.equal(entry?.hargaEfektif, 4500);
    assert.equal(entry?.faktorSaatPin, 1);
    assert.equal(effectiveProjectPrice(r2.project, "SYN-M"), 4500);
    assert.equal(currentPriceOrigin(r2.project, "SYN-M").origin, "pin");
    assert.equal(compute({ ...r2.project, items: r2.project.items.slice(0, 1) }).total, 335000);
  }
});

test("harga terkunci (pin) tidak ditimpa katalog tanpa eksplisit", () => {
  const p = project();
  p.snapshotProyek = {
    datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
    schemaVersion: "1", dikunciPada: NOW, hashSnapshot: "synthetic",
    hargaEfektif: [{ resourceId: "SYN-M", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg", hargaDasarSaatPin: 4500, faktorSaatPin: 1, hargaEfektif: 4500, statusVerifikasiSaatPin: "test" }],
  };
  const cs = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 4000, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(cs.decisions[0].state, "blocked");
  assert.equal(cs.decisions[0].replacedOrigin, "pin");
  assert.equal(applyApproved(p, cs).ok, false);
});

test("faktor simulasi tidak menggandakan harga katalog; markup kanonis sekali", () => {
  const p = project();
  p.info.priceBookId = "JKT-2026-S2"; // faktor simulasi 1,13
  const oneRow = { ...p, items: p.items.slice(0, 1) };
  assert.equal(compute(oneRow).total, 361600); // 1,13 x 32000 x 10 — jalur buku simulasi lama
  const cs = previewApply(p, ["row-A"], [
    { resourceId: "SYN-M", rowIds: ["row-A"], effective: 4000, unit: "kg" },
    { resourceId: "SYN-L", rowIds: ["row-A"], effective: 80000, unit: "OH" },
  ], { catalogVersion: "TEST-1", now: NOW });
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const appliedOneRow = { ...r.project, items: r.project.items.slice(0, 1) };
  assert.equal(compute(appliedOneRow).total, 320000);
  assert.equal(canonical(appliedOneRow).subtotal, 352000); // tarif AHSP 10% sekali, faktor 1,13 tidak ikut
  const withProfit = { ...appliedOneRow, info: { ...appliedOneRow.info, overhead: 0, profit: 10 } };
  assert.equal(canonical(withProfit).subtotal, 352000); // markup proyek sekali menggantikan tarif analisis
});

test("konflik keputusan dalam konteks sama digabung menjadi satu blocked, transaksi utuh ditolak", () => {
  const p = project();
  const cs = previewApply(p, [], [
    { resourceId: "SYN-M", rowIds: ["row-A"], effective: 5000, unit: "kg" },
    { resourceId: "SYN-M", rowIds: ["row-B"], effective: 6000, unit: "kg" },
  ], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(cs.decisions.length, 1);
  assert.equal(cs.decisions[0].state, "blocked");
  assert.equal(cs.after, null);
  const r = applyApproved(p, cs);
  assert.equal(r.ok, false);
  assert.equal(p.priceOv, undefined);

  const unitConflict = previewApply(p, [], [
    { resourceId: "SYN-M", rowIds: ["row-A"], effective: 5000, unit: "kg" },
    { resourceId: "SYN-M", rowIds: ["row-B"], effective: 5000, unit: "OJ" },
  ], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(unitConflict.decisions.length, 1);
  assert.equal(unitConflict.decisions[0].state, "blocked");
});

test("harga tidak sah, satuan beda, dan status review tidak pernah menjadi nol", () => {
  const p = project();
  for (const effective of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const cs = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
    assert.equal(cs.decisions[0].state, "blocked");
    assert.equal(cs.after, null);
    assert.equal(applyApproved(p, cs).ok, false);
  }
  const wrongUnit = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 4000, unit: "OJ" }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(wrongUnit.decisions[0].state, "blocked");
  const review = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 5000, unit: "kg", state: "review", reason: "Rentang harga" }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(review.complete, false);
  assert.equal(review.after, null);
  assert.equal(applyApproved(p, review).ok, false);
  assert.equal(p.priceOv, undefined);
});

test("rowIds kode AHSP diperluas; dampak priceOv proyek dilaporkan termasuk di luar pilihan", () => {
  const p = project();
  const all = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["SYN-A"], effective: 5000, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.deepEqual(all.affectedRowIds, ["row-A", "row-B"]);
  assert.deepEqual(all.outOfScopeRowIds, []);
  assert.equal(all.after, 700000);
  const one = previewApply(p, ["row-A"], [{ resourceId: "SYN-M", rowIds: ["SYN-A"], effective: 5000, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.deepEqual(one.decisions[0].rowIds, ["row-A"]);
  // Harga sumber daya di model proyek bersifat proyek (priceOv): row-B ikut berubah dan
  // wajib dilaporkan sebagai di luar cakupan, bukan disembunyikan dari total terdampak.
  assert.deepEqual(one.affectedRowIds, ["row-A", "row-B"]);
  assert.deepEqual(one.outOfScopeRowIds, ["row-B"]);
  assert.equal(one.after, 700000);
  const grouped: Project = { ...p, items: [{ id: "grp", level: 0, type: "group", name: "BAB UJI" }, ...p.items] };
  const byGroup = previewApply(grouped, ["grp"], [{ resourceId: "SYN-M", rowIds: ["SYN-A"], effective: 5000, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.deepEqual(byGroup.decisions[0].rowIds, ["row-A", "row-B"]);
  assert.deepEqual(byGroup.outOfScopeRowIds, []);
});

test("salinan offline: dependensi terpilih tersimpan, JSON pulih tanpa master tetap terhitung", () => {
  const a = pilot.analysis as Ahsp;
  const p: Project = {
    id: "R2-OFFLINE", hasModel: false,
    info: { name: "Offline", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1 },
    items: [{ id: "row-A", type: "item", level: 1, name: a.name, unit: a.unit, qty: pilot.qty, ahsp: a.code, price: 32000 }],
    notes: {}, sched: {}, prog: {}, act: {},
  };
  const cs = previewApply(p, [], [
    { resourceId: "SYN-M", rowIds: ["row-A"], effective: 4000, unit: "kg", name: "Campuran Uji", kind: "bahan" },
    { resourceId: "SYN-L", rowIds: ["row-A"], effective: 80000, unit: "OH", name: "Pelaksana Uji", kind: "upah" },
  ], {
    catalogVersion: "TEST-1", now: NOW,
    resources: pilot.resources.map((r) => ({ id: r.id, name: r.name, unit: r.unit, kind: r.kind })),
    analyses: [structuredClone(a)],
  });
  assert.equal(cs.complete, true);
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.project.customAhsp?.some((x) => x.code === "SYN-A"), true);
  assert.deepEqual(r.project.customResources?.map((x) => x.id).sort(), ["SYN-L", "SYN-M"]);
  const revived = JSON.parse(JSON.stringify(r.project)) as Project;
  assert.equal(compute(revived).total, cs.after);
  const c = canonical(revived);
  assert.equal(c.subtotal, 352000);
  assert.deepEqual(c.issues.filter((i) => i.sev === "error"), []);
});

test("keputusan resolvePrices diteruskan menjadi changeset lengkap", () => {
  const scope = { period: "2026", source: "test", version: mapping.version };
  const catalog = { ...mapping, observations: mapping.observations.map((o) => ({ ...o, ...scope })) };
  const resolved = resolvePrices(catalog, { ...scope, region: "A", verified: true, policy: "max", analyses: ["SYN-A"] });
  assert.equal(resolved.state, "ready");
  const p = project();
  const cs = previewApply(p, [], resolved.decisions, {
    catalogVersion: mapping.version, now: NOW,
    resources: catalog.resources.map((r) => ({ id: r.id, name: r.name, unit: r.unit, kind: r.kind })),
  });
  assert.equal(cs.complete, true);
  assert.equal(cs.after, cs.before);
  assert.deepEqual(cs.affectedRowIds, ["row-A", "row-B"]);
});

test("applyApprovedOrThrow: sukses mengembalikan proyek, stale melempar beralasan", () => {
  const p = project();
  const cs = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  const applied = applyApprovedOrThrow(p, cs);
  assert.equal(applied.priceOv?.["SYN-M"], 5000);
  assert.throws(() => applyApprovedOrThrow(applied, cs), /stale/);
});

test("store: applyApprovedPrices satu mutate (satu undo/redo), stale tidak menambah undo", () => {
  const p = project();
  const s0 = projectStore.get();
  projectStore.set({
    ...s0,
    projects: { ...s0.projects, [p.id]: p },
    order: [p.id, ...s0.order.filter((x) => x !== p.id)],
    activeId: p.id,
    undo: [], redo: [],
  });
  const cs = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  assert.equal(applyApprovedPrices(cs).ok, true);
  assert.equal(getProject()?.priceOv?.["SYN-M"], 5000);
  assert.equal(getProject()?.revision, 1);
  assert.equal(projectStore.get().undo.length, 1);
  const stale = applyApprovedPrices(cs);
  assert.equal(stale.ok, false);
  assert.match(stale.reason ?? "", /stale/);
  assert.equal(projectStore.get().undo.length, 1);
  assert.ok(undo());
  assert.equal(getProject()?.priceOv?.["SYN-M"], undefined);
  assert.ok(redo());
  assert.equal(getProject()?.priceOv?.["SYN-M"], 5000);
});

test("impor mempertahankan revision, priceTraces, priceOv, dan pin snapshot (skema 6)", () => {
  const p = project();
  const cs = previewApply(p, [], catalog4000to5000, { catalogVersion: "TEST-1", now: NOW });
  const applied = applyApproved(p, cs);
  assert.equal(applied.ok, true);
  if (!applied.ok) return;
  const v = validateImported(JSON.parse(JSON.stringify({ schema: SCHEMA, project: applied.project })));
  assert.ok(typeof v !== "string", typeof v === "string" ? v : "");
  if (typeof v === "string") return;
  assert.equal(v.project.revision, 1);
  assert.equal(v.project.priceOv?.["SYN-M"], 5000);
  assert.equal(v.project.priceTraces?.length, 1);
  assert.equal(v.project.priceTraces?.[0].effectiveAfter, 5000);
  assert.equal(compute(v.project).total, compute(applied.project).total);
  assert.equal(canonical(v.project).subtotal, canonical(applied.project).subtotal);

  const pinCs = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 4500, origin: "pin", reason: "Kunci", unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  const pinned = applyApproved(p, pinCs);
  assert.equal(pinned.ok, true);
  if (!pinned.ok) return;
  const vp = validateImported(JSON.parse(JSON.stringify({ schema: SCHEMA, project: pinned.project })));
  assert.ok(typeof vp !== "string", typeof vp === "string" ? vp : "");
  if (typeof vp === "string") return;
  assert.equal(vp.project.snapshotProyek?.hargaEfektif.find((e) => e.resourceId === "SYN-M")?.hargaEfektif, 4500);
  assert.equal(vp.project.priceTraces?.[0].origin, "pin");
});

// ---------- fix-3 / R4: batas impor eksplisit, snapshot & jejak rusak, nilai tak sah ----------

const validTrace = () => ({
  resourceId: "SYN-M", catalogVersion: "TEST-1", unit: "kg", effectiveBefore: 4000,
  effectiveAfter: 5000, origin: "catalog" as const, replacedOrigin: "catalog" as const,
  reason: "Harga wilayah", decidedAt: NOW, rowIds: ["row-A"],
});

function validSnapshot(): NonNullable<Project["snapshotProyek"]> {
  return {
    datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
    schemaVersion: "1", dikunciPada: NOW, hashSnapshot: "synthetic-fixture",
    hargaEfektif: [{
      resourceId: "SYN-M", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg",
      hargaDasarSaatPin: 4000, faktorSaatPin: 1, hargaEfektif: 4500, statusVerifikasiSaatPin: "test",
    }],
  };
}

const asImport = (p: Project) => ({ schema: SCHEMA, project: p });

test("fix-R4: koleksi tepat 60000 diterima; 60001 pada koleksi & nested ditolak eksplisit", () => {
  const resources = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: `R-${i}`, kind: "bahan" as const, name: `R ${i}`, unit: "kg", price: 1,
  }));
  const exact = project();
  exact.customResources = resources(60000);
  const vExact = validateImported(asImport(structuredClone(exact)));
  assert.ok(typeof vExact !== "string", typeof vExact === "string" ? vExact : "");
  if (typeof vExact !== "string") assert.equal(vExact.project.customResources?.length, 60000);

  const over = project();
  over.customResources = resources(60001);
  const vOver = validateImported(asImport(over));
  assert.equal(typeof vOver, "string");
  assert.match(vOver as string, /60000/);

  const manyItems = project();
  manyItems.items = Array.from({ length: 60001 }, (_, i) => ({
    id: `W-${i}`, type: "item" as const, level: 1, name: "Uji", unit: "m2", qty: 1, price: 1,
  }));
  assert.equal(typeof validateImported(asImport(manyItems)), "string");

  const volRows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `v-${i}`, ket: "", kind: "n" as const, n: 1 }));
  const volExact = project();
  volExact.items = [{ ...volExact.items[0], vol: volRows(60000) }];
  const vVol = validateImported(asImport(structuredClone(volExact)));
  assert.ok(typeof vVol !== "string", typeof vVol === "string" ? vVol : "");
  if (typeof vVol !== "string") assert.equal(vVol.project.items[0].vol?.length, 60000);
  const volOver = project();
  volOver.items = [{ ...volOver.items[0], vol: volRows(60001) }];
  assert.equal(typeof validateImported(asImport(volOver)), "string");

  const manyTraces = project();
  manyTraces.priceTraces = Array.from({ length: 60001 }, () => validTrace());
  assert.equal(typeof validateImported(asImport(manyTraces)), "string");

  const manyComps = project();
  manyComps.customAhsp = [{ code: "SYN-BIG", name: "Besar", unit: "m2", comps: Array.from({ length: 60001 }, () => ["SYN-M", 1] as [string, number]) }];
  assert.equal(typeof validateImported(asImport(manyComps)), "string");
});

test("fix-R4: proyek tepat 64 MiB diterima; lebih satu byte ditolak", () => {
  const LIMIT = 64 * 1024 * 1024;
  const base = project();
  base.notes = { pad: "" };
  const baseBytes = new TextEncoder().encode(JSON.stringify(asImport(base))).length;
  const padLen = LIMIT - baseBytes;
  assert.ok(padLen > 0);
  const exact = structuredClone(base);
  exact.notes = { pad: "x".repeat(padLen) };
  assert.equal(new TextEncoder().encode(JSON.stringify(asImport(exact))).length, LIMIT);
  const vExact = validateImported(asImport(exact));
  assert.ok(typeof vExact !== "string", typeof vExact === "string" ? vExact : "");
  const over = structuredClone(base);
  over.notes = { pad: "x".repeat(padLen + 1) };
  const vOver = validateImported(asImport(over));
  assert.equal(typeof vOver, "string");
  assert.match(vOver as string, /64 MiB|67108864/);
});

test("fix: payload kalkulasi DTO tepat 8 MiB sah; lebih satu ditolak PAYLOAD_TOO_LARGE", () => {
  const { request } = buildNextComputeRequest({ ...project(), items: project().items.slice(0, 1) }, { master: null });
  request.info.name = "";
  const baseBytes = new TextEncoder().encode(JSON.stringify(request)).length;
  const padLen = 8388608 - baseBytes;
  assert.ok(padLen > 0);
  request.info.name = "x".repeat(padLen);
  assert.equal(new TextEncoder().encode(JSON.stringify(request)).length, 8388608);
  assert.equal(validateNextComputeRequest(request).ok, true);
  request.info.name += "x";
  const v = validateNextComputeRequest(request);
  assert.equal(v.ok, false);
  if (!v.ok) assert.equal(v.code, "PAYLOAD_TOO_LARGE");
});

test("fix: snapshot rusak ditolak utuh saat impor — nilai, duplikat, edisi, satuan, penanda pin", () => {
  const ok = project();
  ok.snapshotProyek = validSnapshot();
  assert.ok(typeof validateImported(asImport(structuredClone(ok))) !== "string");

  const cases: [string, (p: Project) => void][] = [
    ["harga pin negatif", (p) => { p.snapshotProyek!.hargaEfektif[0].hargaEfektif = -1; }],
    ["harga pin tak hingga", (p) => { p.snapshotProyek!.hargaEfektif[0].hargaEfektif = Number.POSITIVE_INFINITY; }],
    ["faktor pin nol", (p) => { p.snapshotProyek!.hargaEfektif[0].faktorSaatPin = 0; }],
    ["entri pin ganda", (p) => { p.snapshotProyek!.hargaEfektif.push({ ...p.snapshotProyek!.hargaEfektif[0] }); }],
    ["edisi entri berbeda", (p) => { p.snapshotProyek!.hargaEfektif[0].versiDataset = "LAIN"; }],
    ["satuan pin berbeda dari sumber daya", (p) => { p.snapshotProyek!.hargaEfektif[0].satuan = "sak"; }],
    ["hash pin kosong", (p) => { p.snapshotProyek!.hashSnapshot = ""; }],
  ];
  for (const [label, mutate] of cases) {
    const p = project();
    p.snapshotProyek = validSnapshot();
    mutate(p);
    const v = validateImported(asImport(p));
    assert.equal(typeof v, "string", label);
    assert.match(v as string, /snapshot/i, label);
  }

  const pinCs = previewApply(project(), [], [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 4500, origin: "pin", reason: "Kunci", unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  const pinned = applyApproved(project(), pinCs);
  assert.equal(pinned.ok, true);
  if (!pinned.ok) return;
  const tampered = structuredClone(pinned.project);
  tampered.snapshotProyek!.hargaEfektif[0].hargaEfektif = 4600;
  const vT = validateImported(asImport(tampered));
  assert.equal(typeof vT, "string");
  assert.match(vT as string, /snapshot|pin/i);
});

test("fix: trace invalid, priceOv invalid, dan nilai negatif/tak hingga ditolak saat impor", () => {
  const traceCases: [string, (t: ReturnType<typeof validTrace>) => void][] = [
    ["effectiveAfter nol", (t) => { t.effectiveAfter = 0; }],
    ["effectiveAfter negatif", (t) => { t.effectiveAfter = -5; }],
    ["effectiveBefore negatif", (t) => { t.effectiveBefore = -1; }],
    ["origin acak", (t) => { (t as { origin: string }).origin = "acak"; }],
    ["rowIds bukan string", (t) => { (t as { rowIds: unknown[] }).rowIds = [123]; }],
    ["catalogVersion bukan string", (t) => { (t as { catalogVersion: unknown }).catalogVersion = 7; }],
  ];
  for (const [label, mutate] of traceCases) {
    const p = project();
    const t = validTrace();
    mutate(t);
    p.priceTraces = [t as unknown as NonNullable<Project["priceTraces"]>[number]];
    assert.equal(typeof validateImported(asImport(p)), "string", label);
  }

  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, "5000"] as unknown[]) {
    const p = project();
    p.priceOv = { "SYN-M": bad as number };
    assert.equal(typeof validateImported(asImport(p)), "string", `priceOv ${String(bad)}`);
  }

  const badResource = project();
  badResource.customResources![0].price = -1;
  assert.equal(typeof validateImported(asImport(badResource)), "string");
  const badKind = project();
  (badKind.customResources![0] as { kind: string }).kind = "aneh";
  assert.equal(typeof validateImported(asImport(badKind)), "string");
  const badCoef = project();
  badCoef.customAhsp![0].comps[0] = ["SYN-M", -1];
  assert.equal(typeof validateImported(asImport(badCoef)), "string");
  const badOverhead = project();
  badOverhead.customAhsp![0].overhead = -1;
  assert.equal(typeof validateImported(asImport(badOverhead)), "string");
  const badPrice = project();
  badPrice.items[0].price = -100;
  assert.equal(typeof validateImported(asImport(badPrice)), "string");
  const badQty = project();
  badQty.items[0].qty = Number.POSITIVE_INFINITY;
  assert.equal(typeof validateImported(asImport(badQty)), "string");
  const badVol = project();
  badVol.items[0].vol = [{ id: "v1", ket: "", kind: "n", n: Number.POSITIVE_INFINITY }];
  assert.equal(typeof validateImported(asImport(badVol)), "string");
});

test("fix: impor gagal tidak mengubah proyek aktif maupun undo (caller aman)", async () => {
  const p = project();
  const s0 = projectStore.get();
  projectStore.set({
    ...s0,
    projects: { ...s0.projects, [p.id]: p },
    order: [p.id, ...s0.order.filter((x) => x !== p.id)],
    activeId: p.id,
    undo: [], redo: [],
  });
  const before = getProject();
  const many = Array.from({ length: 60001 }, (_, i) => ({ id: `R-${i}`, kind: "bahan", name: `R ${i}`, unit: "kg", price: 1 }));
  const bad = { ...structuredClone(p), customResources: many };
  const res = await importProjectText(JSON.stringify({ schema: SCHEMA, project: bad }));
  assert.equal(res.ok, false);
  assert.equal(getProject(), before);
  assert.equal(projectStore.get().undo.length, 0);

  const corrupt = structuredClone(p);
  corrupt.snapshotProyek = validSnapshot();
  corrupt.snapshotProyek.hashSnapshot = "";
  const res2 = await importProjectText(JSON.stringify({ schema: SCHEMA, project: corrupt }));
  assert.equal(res2.ok, false);
  assert.equal(getProject(), before);
  assert.equal(projectStore.get().undo.length, 0);
});

test("fix: keputusan SYN-M bersama SYN-A/B tidak mengubah SYN-C; di luar cakupan hanya yang terlaporkan", () => {
  const a = pilot.analysis as Ahsp;
  const synB: Ahsp = { code: "SYN-B", name: "Lapisan Uji B", unit: "m2", comps: [["SYN-M", 1.5], ["SYN-L", 0.1]] };
  const synC: Ahsp = { code: "SYN-C", name: "Lapisan Uji C", unit: "m2", comps: [["SYN-B", 2]] };
  const p: Project = {
    ...project(),
    items: [
      { id: "row-A", type: "item", level: 1, name: a.name, unit: a.unit, qty: 10, ahsp: "SYN-A" },
      { id: "row-Bcode", type: "item", level: 1, name: synB.name, unit: "m2", qty: 10, ahsp: "SYN-B" },
      { id: "row-C", type: "item", level: 1, name: synC.name, unit: "m2", qty: 10, ahsp: "SYN-C" },
    ],
    customResources: [
      ...(structuredClone(pilot.resources) as Resource[]),
      { id: "SYN-B", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 5000 },
    ],
    customAhsp: [structuredClone(a), synB, synC],
  };
  const cBefore = compute(p).byId.get("row-C")!.total;
  const cs = previewApply(p, [], [{ resourceId: "SYN-M", rowIds: ["SYN-A", "SYN-B"], effective: 5000, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.deepEqual(cs.affectedRowIds, ["row-A", "row-Bcode"]);
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(compute(r.project).byId.get("row-C")!.total, cBefore);
  assert.notEqual(compute(r.project).byId.get("row-A")!.total, compute(p).byId.get("row-A")!.total);

  const csOne = previewApply(p, ["row-A"], [{ resourceId: "SYN-M", rowIds: ["SYN-A"], effective: 6000, unit: "kg" }], { catalogVersion: "TEST-1", now: NOW });
  assert.deepEqual(csOne.decisions[0].rowIds, ["row-A"]);
  assert.deepEqual(csOne.outOfScopeRowIds, ["row-Bcode"]);
  assert.equal(csOne.affectedRowIds.includes("row-C"), false);
});

test("fix: resolvePrices menolak spesifikasi/satuan berbeda juga pada mode banyak analisis", () => {
  const scope = { period: "2026", source: "test", version: mapping.version };
  const catalog = { ...mapping, observations: mapping.observations.map((o) => ({ ...o, ...scope })) };
  const bySpec = resolvePrices(catalog, { ...scope, region: "A", verified: true, policy: "max", analyses: ["SYN-A", "SYN-B"], spec: "T2" });
  assert.equal(bySpec.state, "blocked");
  assert.equal(bySpec.decisions.find((d) => d.resourceId === "SYN-M")?.state, "blocked");
  const byUnit = resolvePrices(catalog, { ...scope, region: "A", verified: true, policy: "max", analyses: ["SYN-A", "SYN-B"], expectedUnit: "OJ" });
  assert.equal(byUnit.state, "blocked");
  assert.equal(byUnit.decisions.find((d) => d.resourceId === "SYN-L")?.state, "blocked");
});

test("fix: pin ke snapshot dengan edisi berbeda terblokir di pratinjau", () => {
  const p = project();
  p.snapshotProyek = validSnapshot();
  const cs = previewApply(p, [], [{
    resourceId: "SYN-L", rowIds: ["row-A"], effective: 90000, origin: "pin", unit: "OH", explicit: true,
    context: { catalogVersion: "TEST-2" },
  }], { catalogVersion: "TEST-1", now: NOW });
  assert.equal(cs.decisions[0].state, "blocked");
  assert.match(cs.decisions[0].reason, /edisi|versi/i);
  assert.equal(cs.after, null);
});
