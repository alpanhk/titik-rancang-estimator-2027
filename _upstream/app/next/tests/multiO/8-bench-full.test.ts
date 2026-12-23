// O8 · Benchmark skala penuh: 50 lokasi, 500 gedung, 1000 RAB, 100000 baris item.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/8-bench-full.test.ts
// Hanya mencetak angka ringkas; fixture besar tidak pernah dicetak.
import test from "node:test";
import assert from "node:assert/strict";
import { runMultiBench } from "../../src/domain/multiO8";

test("O8-B1 benchmark penuh 50/500/1000/100000", { timeout: 600000 }, () => {
  const r = runMultiBench({ switchIterations: 60, hsdIterations: 25, hsdResources: 5 });
  console.log("[O8] " + JSON.stringify({
    counts: r.fixture,
    buildMs: Math.round(r.buildMs),
    memory: { heapBeforeMiB: +(r.memory.heapUsedBefore / 1048576).toFixed(1), heapAfterMiB: +(r.memory.heapUsedAfter / 1048576).toFixed(1), deltaMiB: +(r.memory.heapDelta / 1048576).toFixed(1), gc: r.memory.gcTersedia },
    serialize: { ms: +r.serialize.ms.toFixed(1), MiB: +(r.serialize.bytes / 1048576).toFixed(2) },
    roundtrip: { ok: r.roundtrip.ok, ms: Math.round(r.roundtrip.ms) },
    index: { ms: +r.index.ms.toFixed(1), nodes: r.index.nodes, sheets: r.index.sheets, maxDepth: r.index.maxDepth },
    switching: {
      tanpaIndeks: { p50: +r.switching.tanpaIndeks.p50.toFixed(2), p95: +r.switching.tanpaIndeks.p95.toFixed(2), max: +r.switching.tanpaIndeks.max.toFixed(2) },
      denganIndeks: { p50: +r.switching.denganIndeks.p50.toFixed(3), p95: +r.switching.denganIndeks.p95.toFixed(3), max: +r.switching.denganIndeks.max.toFixed(3) },
      speedupP95: +r.switching.speedupP95.toFixed(1),
    },
    switchSharing: r.switchSharing,
    hsd: {
      resources: r.hsd.resources.length,
      editedSheet: { p50: +r.hsd.editedSheet.p50.toFixed(2), p95: +r.hsd.editedSheet.p95.toFixed(2), max: +r.hsd.editedSheet.max.toFixed(2) },
      eagerAllSheetsMs: Math.round(r.hsd.eagerAllSheetsMs),
      affectedSheets: r.hsd.affectedSheets,
      affectedMs: Math.round(r.hsd.affectedMs),
      visibleOnlyMs: +r.hsd.visibleOnlyMs.toFixed(2),
      usageIndexMs: +r.hsd.usageIndexMs.toFixed(1),
      usageLinks: r.hsd.usageLinks,
      resourceSheetCounts: r.hsd.resourceSheetCounts,
      singleResource: r.hsd.singleResource,
      singleAffectedSheets: r.hsd.singleAffectedSheets,
      singleAffectedMs: +r.hsd.singleAffectedMs.toFixed(2),
    },
    invariants: r.invariants.length,
    limits: r.limits.map((f) => `${f.severity}:${f.code}`),
  }, null, 1));
  console.log("[O8] rekomendasi:\n- " + r.recommendations.join("\n- "));

  // Jumlah persis sesuai target ROADMAP.
  assert.equal(r.fixture.lokasi, 50);
  assert.equal(r.fixture.gedung, 500);
  assert.equal(r.fixture.rab, 1000);
  assert.equal(r.fixture.items, 100000);
  assert.equal(r.fixture.nodes, 1550);
  assert.equal(r.fixture.sheetsStored, 999);

  // Integritas & roundtrip.
  assert.deepEqual(r.invariants, []);
  assert.equal(r.roundtrip.ok, true);
  assert.equal(r.roundtrip.hashEqual, true);
  assert.ok(!r.limits.some((f) => f.severity === "error"), `temuan batas error: ${r.limits.filter((f) => f.severity === "error").map((f) => f.message).join("; ")}`);

  // Target ROADMAP: pindah sheet < 200 ms, pembaruan harga sheet aktif < 1 detik.
  assert.ok(r.switching.denganIndeks.p95 < 200, `pindah sheet p95 ${r.switching.denganIndeks.p95.toFixed(2)} ms >= 200 ms`);
  assert.ok(r.hsd.editedSheet.p95 < 1000, `pembaruan harga sheet p95 ${r.hsd.editedSheet.p95.toFixed(2)} ms >= 1000 ms`);

  // Structural sharing: satu switch hanya mengubah satu entri sheets.
  assert.equal(r.switchSharing.changed, 1);
  assert.equal(r.switchSharing.sharedAfterSwitch, r.switchSharing.sheets - 1);

  // Bukti memori/serialisasi terukur, bukan nol.
  assert.ok(r.serialize.bytes > 0);
  assert.ok(r.memory.heapUsedAfter > 0);
  assert.ok(r.recommendations.length >= 3);
});
