import test from "node:test";
import assert from "node:assert/strict";

// Kontrak evidence P2 agen 3 (tools/catalog/coverage_r2.py -> evidence/10/coverage.json):
// {schema:"r2-coverage/1", metadata:{definitions,versions,sources,needsBasis,recovery,totals},
//  regions:[{code:string,name:string,official,market,complete,missing,stale}]} — metrik
// number|null (null = belum diketahui, bukan 0); kode string persis (awalan nol utuh).
// Data di bawah SINTETIS.

type Metric = number | null;
interface CoverageRegion {
  code: string; name: string;
  official: Metric; market: Metric; complete: Metric; missing: Metric; stale: Metric;
}

function validateCoverage(doc: unknown): string[] {
  const errors: string[] = [];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return ["dokumen bukan objek"];
  const root = doc as Record<string, unknown>;
  if (root.schema !== "r2-coverage/1") errors.push(`skema "${String(root.schema ?? "")}" tidak didukung`);
  const meta = root.metadata as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== "object") errors.push("metadata hilang");
  else {
    const defs = meta.definitions as Record<string, unknown> | undefined;
    for (const k of ["official", "market", "complete", "missing", "stale"])
      if (!defs || typeof defs[k] !== "string" || !defs[k]) errors.push(`definisi ${k} hilang`);
    const rec = meta.recovery as Record<string, unknown> | undefined;
    if (!rec || rec.countedAsCoverage !== false) errors.push("kandidat pemulihan tidak boleh dihitung sebagai cakupan");
    if (meta.needsBasis !== "project-needs" && meta.needsBasis !== "synthetic-example")
      errors.push(`needsBasis "${String(meta.needsBasis)}" tidak dikenal`);
  }
  const regions = root.regions;
  if (!Array.isArray(regions)) { errors.push("regions bukan daftar"); return errors; }
  const seen = new Set<string>();
  regions.forEach((raw, i) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) { errors.push(`regions[${i}] bukan objek`); return; }
    const r = raw as Record<string, unknown>;
    if (typeof r.code !== "string" || !r.code) errors.push(`regions[${i}].code harus string tidak kosong`);
    else if (seen.has(r.code)) errors.push(`regions[${i}].code ganda "${r.code}"`);
    else seen.add(r.code);
    if (typeof r.name !== "string") errors.push(`regions[${i}].name harus string`);
    for (const k of ["official", "market", "complete", "missing", "stale"] as const) {
      const v = r[k];
      if (!(v === null || (typeof v === "number" && Number.isFinite(v) && Number.isInteger(v) && v >= 0)))
        errors.push(`regions[${i}].${k} harus bilangan bulat ≥0 atau null`);
    }
  });
  return errors;
}

const syntheticDoc = {
  schema: "r2-coverage/1",
  metadata: {
    definitions: { official: "resmi terverifikasi", market: "pasar terverifikasi", complete: "analisis lengkap", missing: "kategori belum", stale: "usang" },
    versions: { db: "uji.sqlite" },
    sources: [{ name: "uji.sqlite", kind: "sqlite-ro" }],
    needsBasis: "synthetic-example",
    recovery: { newerCandidates: 1, staleCandidates: 1, unknownCandidates: 0, countedAsCoverage: false },
    totals: { regions: 2, official: 5, market: 3, complete: 7, missing: 2, stale: 2 },
  },
  regions: [
    { code: "0101", name: "Kabupaten Uji A", official: 5, market: 0, complete: 7, missing: 2, stale: 2 },
    { code: "0102", name: "Kabupaten Uji B", official: null, market: 0, complete: 0, missing: 0, stale: 1 },
  ],
};

test("P2 coverage: dokumen sintetis sah; kode berawalan nol utuh sebagai string", () => {
  assert.deepEqual(validateCoverage(syntheticDoc), []);
  const regions = (syntheticDoc as { regions: CoverageRegion[] }).regions;
  assert.equal(regions[0].code, "0101");
  assert.equal(regions[1].official, null);
});

test("P2 coverage: kode numerik, metrik negatif, dan kandidat terhitung ditolak", () => {
  const badCode = structuredClone(syntheticDoc) as { regions: Record<string, unknown>[] };
  badCode.regions[0].code = 101;
  assert.match(validateCoverage(badCode).join(";"), /code harus string/);

  const badMetric = structuredClone(syntheticDoc) as { regions: Record<string, unknown>[] };
  badMetric.regions[0].official = -1;
  assert.match(validateCoverage(badMetric).join(";"), /official/);

  const badRecovery = structuredClone(syntheticDoc) as unknown as { metadata: { recovery: { countedAsCoverage: boolean } } };
  badRecovery.metadata.recovery.countedAsCoverage = true;
  assert.match(validateCoverage(badRecovery).join(";"), /tidak boleh dihitung/);

  const dup = structuredClone(syntheticDoc) as { regions: Record<string, unknown>[] };
  dup.regions[1].code = dup.regions[0].code;
  assert.match(validateCoverage(dup).join(";"), /ganda/);
});
