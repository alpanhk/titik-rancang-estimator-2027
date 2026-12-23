import test from "node:test";
import assert from "node:assert/strict";
import { parseCatalogCandidateReport } from "../../src/adapters/national";

// Payload sintetis berbentuk persis respons native validate_candidate_at (national.rs):
// {fileName,bytes,sha256,hashCocok,packageId,version,synthetic,counts,
//  duplikatObservasi,barisUnitKosong,layakAktif,alasan}
const okPayload = {
  fileName: "paket-uji.sqlite", bytes: 20480, sha256: "a".repeat(64), hashCocok: true,
  packageId: "aktual-uji", version: "V-uji", synthetic: true,
  counts: { resources: 3, observations: 3, regions: 2, analyses: 1, analysis_components: 2, sources: 1 },
  duplikatObservasi: 0, barisUnitKosong: 0, layakAktif: true, alasan: [],
};

test("laporan kandidat valid: hitungan diterima dan alasan kosong dipertahankan", () => {
  const r = parseCatalogCandidateReport(okPayload);
  assert.equal(r.layakAktif, true);
  assert.equal(r.packageId, "aktual-uji");
  assert.equal(r.counts.observations, 3);
  assert.equal(r.counts.analysis_components, 2);
  assert.equal(r.synthetic, true);
  assert.deepEqual(r.alasan, []);
});

test("laporan kandidat tak layak: alasan penolakan dipertahankan apa adanya (bukan sukses)", () => {
  const r = parseCatalogCandidateReport({
    ...okPayload, layakAktif: false, hashCocok: false,
    alasan: ["hash berkas tidak cocok dengan yang diharapkan", "duplikat observasi: 2 kelompok kunci ganda"],
  });
  assert.equal(r.layakAktif, false);
  assert.match(r.alasan.join(";"), /hash berkas tidak cocok/);
});

test("payload kandidat rusak ditolak parser (bukan dianggap layak)", () => {
  assert.throws(() => parseCatalogCandidateReport(null), /tidak sah/);
  assert.throws(() => parseCatalogCandidateReport({ ...okPayload, layakAktif: "ya" }), /layakAktif/);
  assert.throws(() => parseCatalogCandidateReport({ ...okPayload, counts: null }), /counts/);
  assert.throws(() => parseCatalogCandidateReport({ ...okPayload, sha256: "pendek" }), /SHA-256/);
});
