import test from "node:test";
import assert from "node:assert/strict";
import { normalizeFormulaEntry, choiceFromObservation, previewCatalogApply } from "../../src/panels/catalogReviewModel";
import { searchAhsp } from "../../src/panels/gridIO";
import type { Project } from "../../src/domain/types";

// U02: rumus diketik pada sel berisi 0 tidak boleh menjadi "0=3*4".
test("U02 normalisasi: ketik = pada nilai 0 mengganti nol, bukan menempel di depannya", () => {
  assert.equal(normalizeFormulaEntry("0", "0=3*4"), "=3*4");
  assert.equal(normalizeFormulaEntry("0", "0="), "=");
  assert.equal(normalizeFormulaEntry("", "=3*4"), "=3*4");
  assert.equal(normalizeFormulaEntry("12", "12=3"), "12=3"); // bukan pola sel-nol: biarkan parser menolak
  assert.equal(normalizeFormulaEntry("0", "05"), "05"); // ketik angka biasa tak berubah
});

function bigProject(nCustom: number, nItems: number): Project {
  const customAhsp = Array.from({ length: nCustom }, (_, i) => ({
    code: `UJI-${i}`, name: `Pekerjaan uji beton ${i}`, unit: "m2", comps: [["SYN-M", 3], ["SYN-L", 0.25]] as [string, number][],
  }));
  return {
    id: "R2-F2", hasModel: false,
    info: { name: "Uji F2", lokasi: "Metro (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: Array.from({ length: nItems }, (_, i) => ({
      id: `row-${i}`, type: "item" as const, level: 1, name: `Baris ${i}`, unit: "m2", qty: 1, ahsp: "SYN-A",
    })),
    customResources: [
      { id: "SYN-M", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 0 },
      { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", comps: [["SYN-M", 3], ["SYN-L", 0.25]] }, ...customAhsp],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

test("F1 p95 pencarian hangat 100× ≤300ms (katalog sintetis besar terisolasi)", () => {
  const p = bigProject(2000, 5);
  for (let i = 0; i < 10; i++) searchAhsp(p, "beton"); // warm
  const samples: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const hits = searchAhsp(p, i % 2 ? "beton" : "UJI-19");
    assert.ok(hits.length <= 8);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const p95 = samples[Math.floor(0.95 * samples.length) - 1] ?? samples[samples.length - 1];
  console.log(`[F2-perf] searchAhsp hangat p95=${p95.toFixed(3)}ms max=${samples[samples.length - 1].toFixed(3)}ms (100 pencarian, katalog sintetis 2000 kustom + master)`);
  assert.ok(p95 <= 300, `p95=${p95.toFixed(2)}ms samples=${samples.map((s) => s.toFixed(1)).join(",")}`);
});

test("F1 pratinjau 100 baris ≤2000ms dan lengkap", () => {
  const p = bigProject(0, 100);
  const built = choiceFromObservation({
    packageId: "uji", version: "T", region: "A", period: "T",
    resource: { resourceId: "SYN-M", name: "Campuran Uji", unit: "kg", resourceKind: "bahan" },
    observation: {
      id: "O1", region: "A", period: "T", edition: "T", unit: "kg", minPrice: 4000, maxPrice: 4000,
      observedOn: null, taxIncluded: null, shippingIncluded: null, verificationStatus: "verified", sourceId: "S", sourceLocator: "x",
    },
    trust: { synthetic: false, complete: true },
  });
  assert.equal(built.ok, true); if (!built.ok) return;
  const t0 = performance.now();
  const prev = previewCatalogApply(p, p.items.map((i) => i.id), built.choice);
  const dt = performance.now() - t0;
  assert.equal(prev.complete, true, prev.reasons.join(";"));
  console.log(`[F2-perf] previewCatalogApply 100 baris=${dt.toFixed(1)}ms complete=${prev.complete}`);
  assert.ok(dt <= 2000, `preview100=${dt.toFixed(1)}ms`);
});
