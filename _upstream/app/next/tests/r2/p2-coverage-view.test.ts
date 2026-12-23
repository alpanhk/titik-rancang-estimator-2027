import test from "node:test";
import assert from "node:assert/strict";
import {
  coverageWarnings, parseCoverageReport, rankCoverageForProject, regionChangeAdvice,
} from "../../src/domain/coverageView";
import type { Project } from "../../src/domain/types";

// Dipulihkan agen 2 (insiden tertimpa di p2-coverage.test.ts milik agen 3 — berkas itu
// tidak disentuh). Bentuk dokumen mengikuti evidence/10/coverage.json nyata (agregat):
// 514 wilayah, code string bertitik ("11.01"), metrik int>=0|null, metadata lengkap.
// Dokumen uji di bawah SINTETIS berbentuk sama; parser domain mengabaikan metadata.

const region = (code: string, over: Record<string, unknown> = {}) => ({
  code, name: `Wilayah ${code}`, official: 20, market: 12, complete: 8, missing: 4, stale: 1, ...over,
});

function project(over: Partial<Project["info"]> = {}): Project {
  return {
    id: "R2-P2V", hasModel: false,
    info: {
      name: "Uji cakupan view", lokasi: "Kota Semarang (sintetis)", tahun: 2026, pemilik: "Uji",
      sumberHarga: "Survei Semarang 2026", acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 1, minggu: 0, luas: 0, lantai: 1, ...over,
    },
    items: [], notes: {}, sched: {}, prog: {}, act: {},
  };
}

const evidenceMetadata = {
  definitions: { official: "resmi", market: "pasar", complete: "lengkap", missing: "belum", stale: "usang" },
  versions: { db: "uji.sqlite" },
  sources: [{ name: "uji.sqlite", kind: "sqlite-ro" }],
  needsBasis: "synthetic-example",
  recovery: { countedAsCoverage: false },
  totals: { regions: 2 },
};

test("parse r2-coverage/1: angka null tetap null (belum diketahui), bukan nol; metadata evidence diabaikan", () => {
  const parsed = parseCoverageReport({
    schema: "r2-coverage/1",
    metadata: evidenceMetadata,
    regions: [
      { code: "11.01", name: "Semarang", official: 20, market: null, complete: 8, missing: null, stale: 0 },
      { code: "11.02", name: "Metro", official: 20, market: 0, complete: 0, missing: 20, stale: 3 },
    ],
  });
  assert.equal(parsed.regions.length, 2);
  assert.equal(parsed.regions[0].code, "11.01");
  assert.equal(parsed.regions[0].market, null);
  assert.equal(parsed.regions[0].missing, null);
  assert.equal(parsed.regions[1].missing, 20);
  assert.equal(parsed.errors.length, 0);
});

test("parse menolak skema lain, entri tidak sah, dan duplikat kode (pertama menang)", () => {
  const wrong = parseCoverageReport({ schema: "r2-coverage/9", regions: [] });
  assert.equal(wrong.regions.length, 0);
  assert.match(wrong.errors.join(";"), /r2-coverage\/1/);
  const parsed = parseCoverageReport({
    schema: "r2-coverage/1",
    metadata: evidenceMetadata,
    regions: [
      region("AAA"),
      region("AAA", { name: "Duplikat" }),
      { code: "BBB", name: "Rusak", official: "20", market: 1, complete: 1, missing: 1, stale: 0 },
      { code: "", name: "Tanpa Kode", official: 1, market: 1, complete: 1, missing: 1, stale: 0 },
      region("CCC", { official: -1 }),
    ],
  });
  assert.deepEqual(parsed.regions.map((r) => r.code), ["AAA"]);
  assert.deepEqual(parsed.duplicates, ["AAA"]);
  assert.ok(parsed.errors.length >= 4); // duplikat + 3 entri tidak sah
  assert.equal(parsed.total, 5);
});

test("514 baris wilayah ala evidence terurai utuh", () => {
  const regions = Array.from({ length: 514 }, (_, i) =>
    region(`${11 + Math.floor(i / 100)}.${String((i % 100) + 1).padStart(2, "0")}-${i}`, { missing: i % 7 === 0 ? null : i % 5 }));
  const parsed = parseCoverageReport({ schema: "r2-coverage/1", metadata: evidenceMetadata, regions });
  assert.equal(parsed.total, 514);
  assert.equal(parsed.regions.length, 514);
  assert.equal(parsed.errors.length, 0);
});

test("prioritas proyek lokal: wilayah aktif (lokasi/sumber harga) teratas, sisanya urut hilang terbanyak", () => {
  const parsed = parseCoverageReport({
    schema: "r2-coverage/1",
    metadata: evidenceMetadata,
    regions: [
      region("MTR", { name: "Metro", missing: 19 }),
      region("SMG", { name: "Semarang", missing: 2 }),
      region("SBY", { name: "Surabaya", missing: 10 }),
    ],
  });
  const ranked = rankCoverageForProject(parsed.regions, project());
  assert.equal(ranked[0].code, "SMG"); // konteks proyek Semarang dulu, bukan missing terbanyak
  assert.deepEqual(ranked.slice(1).map((r) => r.code), ["MTR", "SBY"]); // lalu missing desc
});

test("cakupan administratif bukan bukti harga: peringatan eksplisit, sumber tak lengkap tak diklaim ada", () => {
  const warns = coverageWarnings({ code: "SMG", name: "Semarang", official: 20, market: null, complete: 0, missing: null, stale: 2 });
  const text = warns.join("; ");
  assert.match(text, /bukan bukti harga/i);
  assert.match(text, /belum diketahui/i);
  assert.match(text, /kedaluwarsa/i);
  assert.deepEqual(coverageWarnings({ code: "X", name: "X", official: 1, market: 1, complete: 1, missing: 0, stale: 0 }), []);
});

test("wilayah berubah: nasihat meminta pilihan eksplisit bila tujuan belum lengkap/tak diketahui", () => {
  const incomplete = { code: "MTR", name: "Metro", official: 20, market: null, complete: 3, missing: 9, stale: 0 };
  const advice = regionChangeAdvice(incomplete, "SMG");
  assert.ok(advice);
  assert.match(advice!, /Metro/);
  assert.match(advice!, /pilihan eksplisit|pilih secara eksplisit/i);
  assert.equal(regionChangeAdvice(incomplete, "MTR"), null); // wilayah sama: tanpa nasihat
  assert.equal(regionChangeAdvice({ code: "SMG", name: "Semarang", official: 20, market: 20, complete: 20, missing: 0, stale: 0 }, "MTR"), null);
});
