import test from "node:test";
import assert from "node:assert/strict";
import {
  choiceFromAnalysis, choiceFromObservation, pickStrictObservation,
  previewCatalogApply, applyCatalogChoice, type SourceTrust,
} from "../../src/panels/catalogReviewModel";
import { parseCatalogDetail, type AnalysisDetail, type CatalogObservation } from "../../src/adapters/national";
import { classifySource } from "../../src/domain/priceExplorer";
import type { Project } from "../../src/domain/types";

// Jalur uji sintetis EKSPLISIT: fixture di sini mensimulasikan kontrak sumber
// terverifikasi-lengkap-non-sintetis agar perilaku produksi teruji tanpa data nyata.
// Sumber sintetis sungguhan (synthetic=true) wajib ditolak di bawah.
const TRUST_OK: SourceTrust = { synthetic: false, complete: true, sha256: "a".repeat(64) };

const obs = (over: Partial<CatalogObservation>): CatalogObservation => ({
  id: "O1", region: "3175", period: "2026-II", edition: "PAKET-1", unit: "kg",
  minPrice: 3500, maxPrice: 4000, observedOn: null, taxIncluded: null,
  shippingIncluded: null, verificationStatus: "verified", sourceId: "SRC-SSH", sourceLocator: "halaman 12",
  ...over,
});

const baseArgs = {
  packageId: "aktual-ssh-1", version: "PAKET-1", region: "3175", period: "2026-II",
  resource: { resourceId: "SSH-SEMEN", name: "Semen (SSH)", unit: "kg", resourceKind: "bahan" },
};

function project(): Project {
  return {
    id: "R2-AKTUAL", hasModel: false,
    info: { name: "Uji aktual", lokasi: "3175 (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Pasangan A", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-D", type: "item", level: 1, name: "Langsung D", unit: "OH", qty: 2 },
    ],
    customResources: [
      { id: "M01", kind: "bahan", name: "Semen Portland proyek", unit: "kg", price: 1500 },
      { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", comps: [["M01", 3], ["SYN-L", 0.25]] }],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

test("gerbang kepercayaan: hanya verified + lengkap + non-sintetis yang boleh mengisi", () => {
  const ok = choiceFromObservation({ ...baseArgs, observation: obs({}), policy: "max", trust: TRUST_OK });
  assert.equal(ok.ok, true);
  // belum terverifikasi → tolak (hanya baca)
  const unverified = choiceFromObservation({ ...baseArgs, observation: obs({ verificationStatus: "review" }), policy: "max", trust: TRUST_OK });
  assert.equal(unverified.ok, false);
  if (!unverified.ok) assert.match(unverified.reason, /belum terverifikasi/i);
  // sumber sintetik → tolak produksi
  assert.equal(choiceFromObservation({ ...baseArgs, observation: obs({}), policy: "max", trust: { synthetic: true, complete: true } }).ok, false);
  // sumber belum lengkap → tolak
  assert.equal(choiceFromObservation({ ...baseArgs, observation: obs({}), policy: "max", trust: { synthetic: false, complete: false } }).ok, false);
  // tanpa trust diperiksa → tolak aman (tidak menebak)
  assert.equal(choiceFromObservation({ ...baseArgs, observation: obs({}), policy: "max" }).ok, false);
  // hash korup bila terisi → tolak
  assert.equal(choiceFromObservation({ ...baseArgs, observation: obs({}), policy: "max", trust: { synthetic: false, complete: true, sha256: "rusak" } }).ok, false);
});

test("pemilihan ketat komponen: tepat satu kandidat lolos; dua kandidat ambigu tidak ditebak", () => {
  const need = { region: "3175", period: "2026-II", unit: "kg" };
  const one = pickStrictObservation([obs({}), obs({ id: "O2", region: "3173" }), obs({ id: "O3", verificationStatus: "review" })], need, TRUST_OK);
  assert.equal(one.candidate?.id, "O1");
  const ambiguous = pickStrictObservation([obs({}), obs({ id: "O2", minPrice: 3600, maxPrice: 3900 })], need, TRUST_OK);
  assert.equal(ambiguous.candidate, undefined);
  assert.match(ambiguous.reason, /ambigu|beberapa/i);
  const none = pickStrictObservation([obs({ unit: "OJ" })], need, TRUST_OK);
  assert.equal(none.candidate, undefined);
  const untrusted = pickStrictObservation([obs({})], need, { synthetic: true, complete: true });
  assert.equal(untrusted.candidate, undefined);
});

test("pemetaan eksplisit beda ID: harga SSH masuk ke sumber daya proyek M01 berunit sama", () => {
  const p = project();
  const built = choiceFromObservation({
    ...baseArgs,
    resource: { resourceId: "M01", name: "Semen Portland proyek", unit: "kg", resourceKind: "bahan" },
    observation: obs({}), policy: "max", trust: TRUST_OK,
  });
  assert.equal(built.ok, true); if (!built.ok) return;
  const applied = applyCatalogChoice(p, ["row-A"], built.choice);
  assert.equal(applied.applied, true, applied.reason);
  assert.equal(applied.project.priceOv?.["M01"], 4000);
  assert.equal(applied.project.priceOv?.["SSH-SEMEN"], undefined); // tidak bocor ke ID katalog
  assert.equal(applied.project.priceTraces?.[0]?.observationId, "O1");
  // satun tak cocok pada pemetaan → builder menolak (observasi kg vs resource OH)
  const wrongUnit = choiceFromObservation({
    ...baseArgs,
    resource: { resourceId: "SYN-L", name: "Pelaksana", unit: "OH", resourceKind: "upah" },
    observation: obs({}), policy: "max", trust: TRUST_OK,
  });
  assert.equal(wrongUnit.ok, false);
});

test("analisis multi-komponen: komponen katalog tanpa trust ditolak; dengan trust lolos", () => {
  const payload = {
    kind: "analysis", id: "AHSP:X", code: "X", analysisKind: "SSH", name: "Analisis Uji", unit: "m2", sourceLocator: "a",
    source: { id: "SRC-SSH", name: "SSH Aceh (sintetis)", publisher: null, reference: "SSH", publishedOn: null, accessedOn: null, sha256: "a".repeat(64), synthetic: false, complete: true, notes: "" },
    components: [
      { position: 0, resourceId: "SSH-SEMEN", coefficient: 3, sourceId: "SRC-SSH", sourceLocator: "c", resourceCode: "SSH-SEMEN", resourceKind: "bahan", resourceName: "Semen SSH", resourceSpec: "-", resourceUnit: "kg" },
    ],
  };
  const detail = parseCatalogDetail(payload, "analysis", "AHSP:X") as AnalysisDetail;
  assert.equal(classifySource(detail.source), "SSH");
  const ctx = { packageId: "aktual-ssh-1", version: "PAKET-1", region: "3175", period: "2026-II" };
  const noTrust = choiceFromAnalysis(detail, { "SSH-SEMEN": 4000 }, { ctx });
  assert.equal(noTrust.ok, false);
  const withTrust = choiceFromAnalysis(detail, { "SSH-SEMEN": 4000 }, { ctx, trusts: { "SSH-SEMEN": { ...TRUST_OK, verified: true } } });
  assert.equal(withTrust.ok, true);
  // komponen ketikan manual (origin manual) tidak butuh trust katalog
  const manual = choiceFromAnalysis(detail, { "SSH-SEMEN": 4000 }, { ctx, origins: { "SSH-SEMEN": "manual" } });
  assert.equal(manual.ok, true);
});

test("pratinjau pemetaan tidak mengubah kuantitas/ID baris dan manual terproteksi", () => {
  const p = project();
  p.priceOv = { M01: 9999 };
  const built = choiceFromObservation({
    ...baseArgs,
    resource: { resourceId: "M01", name: "Semen Portland proyek", unit: "kg", resourceKind: "bahan" },
    observation: obs({}), policy: "max", trust: TRUST_OK,
  });
  assert.equal(built.ok, true); if (!built.ok) return;
  const prev = previewCatalogApply(p, ["row-A"], built.choice);
  assert.equal(prev.complete, false); // manual dipertahankan domain tanpa explicit
  assert.match(prev.reasons.join(";"), /manual/i);
  assert.equal(p.items.find((i) => i.id === "row-A")?.qty, 10);
});
