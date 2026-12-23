import test from "node:test";
import assert from "node:assert/strict";
import { parseCatalogDetail, toDomainObservation, catalogSearch, type CatalogObservation, type AnalysisDetail, type ResourceDetail } from "../../src/adapters/national";
import {
  LatestRequestGuard, matchingRowIds,
  previewCatalogApply, applyCatalogChoice, exceptionGroups,
  choiceFromObservation, choiceFromManual, choiceFromAnalysis, assessResource,
} from "../../src/panels/catalogReviewModel";
import { compute } from "../../src/domain/compute";
import type { Project } from "../../src/domain/types";
import pilot from "./pilot.json";

// Proyek sintetis: dua pekerjaan memakai SYN-A (bahan SYN-M sama), satu SYN-C, satu langsung.
// Harga SYN-M sengaja 0 di proyek supaya menjadi pengecualian bersama.
function project(): Project {
  const resources = structuredClone(pilot.resources) as Project["customResources"];
  resources![0].price = 0;
  const analysisA = structuredClone(pilot.analysis) as NonNullable<Project["customAhsp"]>[number];
  const analysisC = { code: "SYN-C", name: "Lapisan Uji C", unit: "m2", comps: [["SYN-B", 2]] as [string, number][] };
  return {
    id: "R2-PANEL", hasModel: false,
    info: { name: "Uji panel", lokasi: "Kota Uji A", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "", overhead: 0, profit: 10, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Plester uji A", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-B", type: "item", level: 1, name: "Plester uji B", unit: "m2", qty: 4, ahsp: "SYN-A" },
      { id: "row-C", type: "item", level: 1, name: "Lapis uji C", unit: "m2", qty: 1, ahsp: "SYN-C" },
      { id: "row-D", type: "item", level: 1, name: "Pekerjaan langsung", unit: "m2", qty: 2 },
    ],
    customResources: [...resources!, { id: "SYN-B", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 5000 }],
    customAhsp: [analysisA, analysisC],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

const rawObs = (over: Partial<CatalogObservation>): CatalogObservation => ({
  id: "O1", region: "A", period: "TEST-1", edition: "TEST-1", unit: "kg",
  minPrice: 3500, maxPrice: 4000, observedOn: null, taxIncluded: null,
  shippingIncluded: null, verificationStatus: "verified", sourceId: "SRC-1", sourceLocator: "obs",
  ...over,
});

// Jalur sintetis terpisah EKSPLISIT (tes saja): fixture mensimulasikan sumber
// terverifikasi-lengkap agar kontrak pengisian teruji; produksi menolak sintetik
// sungguhan (lihat p2-aktual-2.test.ts).
const TEST_TRUST = { synthetic: false, complete: true, sha256: "a".repeat(64) };

const synMChoice = (replaceExisting = false) => choiceFromObservation({
  packageId: "next-r2-pilot", version: "TEST-1", region: "A", period: "TEST-1",
  resource: { resourceId: "SYN-M", name: "Campuran Uji", unit: "kg", resourceKind: "bahan" },
  observation: rawObs({}), policy: "max", replaceExisting, trust: TEST_TRUST,
});

test("adapter: observasi Rust dipetakan ke domain tanpa mengubah nilai", () => {
  const d = toDomainObservation(rawObs({}), "SYN-M");
  assert.equal(d.resource, "SYN-M"); assert.equal(d.min, 3500); assert.equal(d.max, 4000);
  assert.equal(d.version, "TEST-1"); assert.equal(d.source, "SRC-1"); assert.equal(d.verified, true);
  assert.equal(toDomainObservation(rawObs({ verificationStatus: "unverified" }), "SYN-M").verified, false);
});

test("adapter: batas pencarian 1–100 ditegakkan sebelum IPC", () => {
  assert.throws(() => catalogSearch("p", "x", { limit: 0 }), RangeError);
  assert.throws(() => catalogSearch("p", "x", { limit: 101 }), RangeError);
});

test("pengecualian bersama: SYN-M dikelompokkan untuk row-A dan row-B", () => {
  const groups = exceptionGroups(project(), ["row-A", "row-B", "row-C", "row-D"]);
  const synM = groups.find((g) => g.resourceId === "SYN-M");
  assert.ok(synM, JSON.stringify(groups));
  assert.deepEqual(synM!.rowIds, ["row-A", "row-B"]);
  assert.equal(groups.some((g) => g.resourceId === "SYN-B"), false);
  assert.ok(groups.some((g) => g.key === "harga-langsung" && g.rowIds.includes("row-D")));
});

test("pilihan observasi: rentang tanpa kebijakan, daerah/kota lain, satuan, nol terblokir", () => {
  const base = { packageId: "next-r2-pilot", version: "TEST-1", region: "A", period: "TEST-1",
    resource: { resourceId: "SYN-M", name: "Campuran Uji", unit: "kg" } };
  assert.equal(choiceFromObservation({ ...base, observation: rawObs({}) }).ok, false);
  const picked = choiceFromObservation({ ...base, observation: rawObs({}), policy: "max", trust: TEST_TRUST });
  assert.equal(picked.ok, true);
  if (picked.ok && picked.choice.kind === "resource") assert.equal(picked.choice.effective, 4000);
  assert.equal(choiceFromObservation({ ...base, observation: rawObs({ minPrice: 0, maxPrice: 0 }) }).ok, false);
  assert.equal(choiceFromObservation({ ...base, observation: rawObs({ region: "B" }) }).ok, false);
  assert.equal(choiceFromObservation({ ...base, observation: rawObs({ unit: "OJ" }) }).ok, false);
  assert.equal(choiceFromManual({ resourceId: "SYN-M", unit: "kg", effective: 0 }).ok, false);
});

test("domain agen 3: observasi satu harga terverifikasi siap, rentang belum terverifikasi ditinjau", () => {
  const detail: ResourceDetail = {
    kind: "resource", id: "SYN-L", code: "SYN-L", resourceKind: "upah", name: "Pelaksana Uji",
    spec: "L1", unit: "OH", sourceLocator: "r",
    source: { id: "SRC-1" } as ResourceDetail["source"],
    observations: [rawObs({ id: "O2", unit: "OH", minPrice: 80000, maxPrice: 80000 })],
  };
  const ready = assessResource(detail, { version: "TEST-1", region: "A", period: "TEST-1" });
  assert.equal(ready.state, "ready"); assert.equal(ready.effective, 80000);
  const ranged = assessResource({ ...detail, unit: "kg", observations: [rawObs({})] }, { version: "TEST-1", region: "A", period: "TEST-1" });
  assert.equal(ranged.state, "review");
});

test("pratinjau murni: dampak SYN-M lama→baru tanpa memutasi proyek", () => {
  const p = project();
  const built = synMChoice();
  assert.equal(built.ok, true); if (!built.ok) return;
  const before = compute(p).total;
  const prev = previewCatalogApply(p, ["row-A", "row-B"], built.choice);
  assert.equal(prev.ok, true, prev.reasons.join("; "));
  assert.equal(compute(p).total, before); // pratinjau tidak memutasi
  assert.equal(p.priceOv, undefined);
  assert.deepEqual([...prev.affectedRowIds].sort(), ["row-A", "row-B"]);
  // Sebelum: SYN-A per m² 22000 (upah saja, SYN-M Rp0) +10%. Sesudah SYN-M 4000: 35200/m².
  const rowA = prev.rows.find((r) => r.rowId === "row-A")!;
  assert.equal(rowA.before, 220000); assert.equal(rowA.after, 352000);
  assert.equal(prev.beforeTotal, before);
  assert.equal(prev.afterTotal, 352000 + 140800 + 11000);
  assert.equal(prev.delta, (prev.afterTotal ?? 0) - before);
});

test("harga manual proyek dilindungi domain kecuali pilihan eksplisit", () => {
  const p = project(); p.priceOv = { "SYN-M": 5000 };
  const noReplace = synMChoice(false); assert.equal(noReplace.ok, true); if (!noReplace.ok) return;
  const blocked = applyCatalogChoice(p, ["row-A", "row-B"], noReplace.choice);
  assert.equal(blocked.applied, false); assert.match(blocked.reason ?? "", /manual/i);
  assert.equal(p.priceOv?.["SYN-M"], 5000);
  const expl = synMChoice(true); assert.equal(expl.ok, true); if (!expl.ok) return;
  const applied = applyCatalogChoice(p, ["row-A", "row-B"], expl.choice);
  assert.equal(applied.applied, true);
  assert.equal(applied.project.priceOv?.["SYN-M"], 4000);
  assert.equal(applied.project.revision, 1);
  assert.equal(applied.project.priceTraces?.[0]?.replacedOrigin, "manual");
  assert.equal(p.priceOv?.["SYN-M"], 5000); // asal tidak berubah; panel membungkus 1 mutate
});

test("satuan beda (OH vs OJ) memblokir di domain, bukan diam-diam dikonversi", () => {
  const p = project();
  const built = choiceFromManual({ resourceId: "SYN-L", unit: "OJ", effective: 10000, kind: "upah", name: "Pelaksana Uji" });
  assert.equal(built.ok, true); if (!built.ok) return;
  const prev = previewCatalogApply(p, ["row-A", "row-B"], built.choice);
  assert.equal(prev.complete, false);
  assert.match(prev.reasons.join("; "), /satuan/i);
  assert.equal(prev.afterTotal, null); // draf, bukan angka rekaan
});

test("harga terkunci (pin snapshot) dilindungi kecuali eksplisit", () => {
  const p = project();
  p.snapshotProyek = { datasetId: "TEST", versiDatasetDipin: "TEST-1", priceBookId: "TEST", faktorSaatPin: 1,
    schemaVersion: "1", dikunciPada: "2026-01-01", hashSnapshot: "snth",
    hargaEfektif: [{ resourceId: "SYN-M", datasetId: "TEST", versiDataset: "TEST-1", satuan: "kg",
      hargaDasarSaatPin: 3500, faktorSaatPin: 1, hargaEfektif: 3500, statusVerifikasiSaatPin: "test" }] };
  // Pin menghilangkan galat harga-nol; keputusan katalog 4000 harus tertahan tanpa explicit.
  const built = synMChoice(false); assert.equal(built.ok, true); if (!built.ok) return;
  const prev = previewCatalogApply(p, ["row-A", "row-B"], built.choice);
  assert.equal(prev.complete, false);
  assert.match(prev.reasons.join("; "), /terkunci/i);
});

test("baris langsung: harga manual masuk item.price, rumus harga dan baris AHSP dilindungi", () => {
  const p = project();
  const built = choiceFromManual({ effective: 75000 });
  assert.equal(built.ok, true); if (!built.ok) return;
  const prev = previewCatalogApply(p, ["row-D"], built.choice);
  assert.equal(prev.complete, true, prev.reasons.join("; "));
  assert.equal(prev.rows[0].after, 150000);
  const applied = applyCatalogChoice(p, ["row-D"], built.choice);
  assert.equal(applied.applied, true);
  assert.equal(applied.project.items.find((i) => i.id === "row-D")?.price, 75000);
  const withExpr = project(); withExpr.items.find((i) => i.id === "row-D")!.priceExpr = "=2*37500";
  assert.equal(applyCatalogChoice(withExpr, ["row-D"], built.choice).applied, false);
  assert.equal(previewCatalogApply(p, ["row-A"], built.choice).complete, false);
  assert.equal(p.items.find((i) => i.id === "row-D")?.price, undefined); // asal tetap
});

// Payload IPC sintetis berstruktur persis respons Rust (national.rs::analysis_detail):
// field nullable sumber, komponen berposisi, tanpa mock jalur produksi.
const rustAnalysisPayload = {
  kind: "analysis", id: "AHSP:SYN-A", code: "SYN-A", analysisKind: "AHSP", name: "Lapisan Uji",
  unit: "m2", sourceLocator: "analyses",
  source: { id: "SRC-1", name: "Sumber Uji", publisher: null, reference: null, publishedOn: null, accessedOn: null, sha256: "a".repeat(64), synthetic: true, complete: false, notes: "uji" },
  components: [
    { position: 0, resourceId: "SYN-M", coefficient: 3, sourceId: "SRC-1", sourceLocator: "components", resourceCode: "KODE-BERSAMA", resourceKind: "bahan", resourceName: "Campuran Uji", resourceSpec: "T1", resourceUnit: "kg" },
    { position: 1, resourceId: "SYN-L", coefficient: 0.25, sourceId: "SRC-1", sourceLocator: "components", resourceCode: "SYN-L", resourceKind: "upah", resourceName: "Pelaksana Uji", resourceSpec: "L1", resourceUnit: "OH" },
  ],
};

test("analisis katalog multi-komponen: ditahan di luar seleksi, lolos setelah perluasan eksplisit dengan jejak bersama", () => {
  const p = project();
  const detail = parseCatalogDetail(rustAnalysisPayload, "analysis", "AHSP:SYN-A") as AnalysisDetail;
  const ctx = { packageId: "next-r2-pilot", version: "TEST-1", region: "A", period: "TEST-1" };
  assert.equal(choiceFromAnalysis(detail, { "SYN-M": 4000 }, { ctx }).ok, false); // SYN-L belum ada harga
  const built = choiceFromAnalysis(detail, { "SYN-M": 4000, "SYN-L": 80000 }, { ctx, trusts: { "SYN-M": { ...TEST_TRUST, verified: true }, "SYN-L": { ...TEST_TRUST, verified: true } } });
  assert.equal(built.ok, true); if (!built.ok) return;
  const before = compute(p).total;
  // Cakupan hanya row-D: priceOv SYN-M ikut mengubah row-A/row-B → WAJIB ditahan (fix-2).
  const held = previewCatalogApply(p, ["row-D"], built.choice);
  assert.equal(held.complete, false);
  assert.deepEqual([...held.outOfScopeRowIds].sort(), ["row-A", "row-B"]);
  assert.match(held.reasons.join("; "), /Ditahan.*di luar pilihan/);
  assert.equal(held.afterTotal, null); // draf ditahan, bukan total rekaan
  const heldApply = applyCatalogChoice(p, ["row-D"], built.choice);
  assert.equal(heldApply.applied, false);
  assert.equal(p.priceOv, undefined); // asal tidak berubah sama sekali
  // Perluasan eksplisit pengguna ("Semua yang cocok"): seleksi ∪ matching.
  const expanded = [...new Set(["row-D", ...matchingRowIds(p, built.choice)])];
  assert.deepEqual([...expanded].sort(), ["row-A", "row-B", "row-D"]);
  const prev = previewCatalogApply(p, expanded, built.choice);
  assert.equal(prev.complete, true, prev.reasons.join("; "));
  assert.deepEqual(prev.outOfScopeRowIds, []);
  assert.equal(prev.rows.find((r) => r.rowId === "row-D")?.after, 2 * 35200);
  assert.equal(prev.afterTotal, before + 70400 + 132000 + 52800);
  assert.deepEqual([...prev.affectedRowIds].sort(), ["row-A", "row-B", "row-D"]);
  const applied = applyCatalogChoice(p, expanded, built.choice);
  assert.equal(applied.applied, true);
  assert.equal(applied.project.items.find((i) => i.id === "row-D")?.ahsp, "SYN-A");
  assert.equal(applied.project.customResources?.find((r) => r.id === "SYN-M")?.price, 4000);
  assert.equal(applied.project.items.find((i) => i.id === "row-C")?.ahsp, "SYN-C"); // SYN-C tidak ikut
  assert.equal(compute(applied.project).total, before + 70400 + 132000 + 52800);
  // Jejak & keputusan bersama multi-komponen: satu trace per komponen, SYN-M mencakup A+B+D.
  assert.equal(applied.project.revision, 1);
  assert.equal(applied.project.priceTraces?.length, 2);
  const traceM = applied.project.priceTraces!.find((t) => t.resourceId === "SYN-M");
  assert.ok(traceM); assert.deepEqual([...traceM!.rowIds].sort(), ["row-A", "row-B", "row-D"]);
  assert.equal(traceM!.effectiveAfter, 4000);
});

test("harga sumber daya pada satu baris ditahan bila pemakai lain di luar seleksi; lolos bila semua pemakai masuk cakupan", () => {
  const p = project();
  const built = synMChoice(); assert.equal(built.ok, true); if (!built.ok) return;
  const held = previewCatalogApply(p, ["row-A"], built.choice);
  assert.equal(held.complete, false);
  assert.deepEqual(held.outOfScopeRowIds, ["row-B"]);
  assert.match(held.reasons.join("; "), /Ditahan/);
  assert.equal(applyCatalogChoice(p, ["row-A"], built.choice).applied, false);
  assert.equal(p.priceOv, undefined);
  const expanded = [...new Set(["row-A", ...matchingRowIds(p, built.choice)])];
  const ok = previewCatalogApply(p, expanded, built.choice);
  assert.equal(ok.complete, true, ok.reasons.join("; "));
  assert.deepEqual(ok.outOfScopeRowIds, []);
  assert.equal(applyCatalogChoice(p, expanded, built.choice).applied, true);
});

test("payload IPC Rust: parseCatalogDetail menolak identitas/hash korup, observasi dipetakan dari payload asli", () => {
  const rustResource = {
    kind: "resource", id: "SYN-M", code: "KODE-BERSAMA", resourceKind: "bahan", name: "Campuran Uji",
    spec: "T1", unit: "kg", sourceLocator: "resources",
    source: { id: "SRC-1", name: "Sumber Uji", publisher: null, reference: null, publishedOn: null, accessedOn: null, sha256: "b".repeat(64), synthetic: true, complete: false, notes: "" },
    observations: [
      { id: "O1", region: "A", period: "TEST-1", edition: "TEST-1", unit: "kg", minPrice: 3500, maxPrice: 4000, observedOn: null, taxIncluded: null, shippingIncluded: null, verificationStatus: "verified", sourceId: "SRC-1", sourceLocator: "observations" },
    ],
  };
  const parsed = parseCatalogDetail(rustResource, "resource", "SYN-M") as ResourceDetail;
  assert.equal(parsed.observations[0].minPrice, 3500);
  assert.equal(toDomainObservation(parsed.observations[0], "SYN-M").max, 4000);
  assert.throws(() => parseCatalogDetail({ ...rustResource, id: "LAIN" }, "resource", "SYN-M"), /Identitas/);
  assert.throws(
    () => parseCatalogDetail({ ...rustResource, source: { ...rustResource.source, sha256: "tidak-valid" } }, "resource", "SYN-M"),
    /hash SHA-256/,
  );
  const built = choiceFromObservation({
    packageId: "next-r2-pilot", version: "TEST-1", region: "A", period: "TEST-1",
    resource: { resourceId: parsed.id, name: parsed.name, unit: parsed.unit, resourceKind: parsed.resourceKind },
    observation: parsed.observations[0], policy: "max", trust: TEST_TRUST,
  });
  assert.equal(built.ok, true);
});

test("IPC usang: respons search/detail lama tidak menimpa permintaan terbaru (selesai tak berurutan)", async () => {
  const guard = new LatestRequestGuard();
  const applied: string[] = [];
  const deferred = <T,>() => { let res!: (v: T) => void; const promise = new Promise<T>((r) => { res = r; }); return { promise, resolve: res }; };
  const d1 = deferred<string>(); const d2 = deferred<string>();
  const run = async (token: number, promise: Promise<string>) => {
    const v = await promise;
    if (guard.isCurrent(token)) applied.push(v); // pola yang sama dengan panel
  };
  const t1 = guard.begin(); const job1 = run(t1, d1.promise); // query lama
  const t2 = guard.begin(); const job2 = run(t2, d2.promise); // query baru
  d2.resolve("baru"); await job2;
  d1.resolve("lama"); await job1; // tiba belakangan — wajib dibuang
  assert.deepEqual(applied, ["baru"]);
  assert.equal(guard.isCurrent(t2), true);
  assert.equal(guard.isCurrent(t1), false);
});

test("tanpa paket katalog: draf manual langsung tetap dapat dibuat dan diterapkan ke baris", () => {
  const p = project();
  const built = choiceFromManual({ effective: 75000 }); // tanpa konteks paket sama sekali
  assert.equal(built.ok, true); if (!built.ok) return;
  const applied = applyCatalogChoice(p, ["row-D"], built.choice);
  assert.equal(applied.applied, true);
  assert.equal(applied.project.items.find((i) => i.id === "row-D")?.price, 75000);
  // Pengecualian tetap terbaca tanpa paket (tak ada harga katalog yang dikarang).
  assert.ok(exceptionGroups(p, ["row-A"]).some((g) => g.resourceId === "SYN-M"));
});

test("tanpa pilihan pratinjau adalah draf tanpa angka baru; sidik jari berubah setelah manual berubah", () => {
  const p = project();
  const prev = previewCatalogApply(p, ["row-A"], null);
  assert.equal(prev.ok, false); assert.equal(prev.afterTotal, null); assert.equal(prev.candidate, null);
  const built = synMChoice(); assert.equal(built.ok, true); if (!built.ok) return;
  const fp1 = previewCatalogApply(p, ["row-A", "row-B"], built.choice).fingerprint;
  const p2 = { ...p, priceOv: { "SYN-M": 5000 } };
  const fp2 = previewCatalogApply(p2, ["row-A", "row-B"], built.choice).fingerprint;
  assert.ok(fp1 && fp2 && fp1 !== fp2);
});
