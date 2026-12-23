import test from "node:test";
import assert from "node:assert/strict";
import { parseReviewReport } from "../../src/domain/priceExplorer";

// Kontrak format baca panel 2 (api agen 3, tools/review/build_review.py):
// {schema:"r2-review/1", entries:[{id,kind,label,status,reason,region?,unit?,source?,page?}]}
// Semua nilai string; status held/candidate/rejected/verified. Data di bawah SINTETIS.

const doc = {
  schema: "r2-review/1",
  entries: [
    { id: "mapping-aaaa1111", kind: "mapping", label: "Semen Uji", status: "candidate", reason: "alias: nama normal dipasangkan ke HSD usulan HSD-1", unit: "kg", source: "usulan-62" },
    { id: "mapping-bbbb2222", kind: "mapping", label: "Semen Uji", status: "rejected", reason: "spesifikasi berbeda: penanda m10", unit: "kg", source: "usulan-62" },
    { id: "mapping-cccc3333", kind: "mapping", label: "Cat Uji", status: "rejected", reason: "satuan berbeda: usulan kg, prioritas liter", unit: "kg", source: "usulan-62" },
    { id: "mapping-dddd4444", kind: "mapping", label: "Kawat Las Uji", status: "held", reason: "kawat-las: identitas ditahan", unit: "kg", source: "usulan-62" },
    { id: "mapping-eeee5555", kind: "mapping", label: "Lem Kayu Uji", status: "held", reason: "lem-kayu: identitas ditahan", unit: "liter", source: "usulan-62" },
    { id: "analysis-ffff6666", kind: "analysis", label: "BM.2", status: "held", reason: "karantina CP2: bukti kurang", source: "tinjauan-272", page: "20" },
    { id: "analysis-7777aaaa", kind: "analysis", label: "BM.9", status: "verified", reason: "keputusan penelaah terverifikasi dengan bukti tertulis", source: "antrean-ahsp", page: "44" },
    { id: "resource-id-8888bbbb", kind: "resource-id", label: "Bahan Uji Tanpa ID", status: "candidate", reason: "tanpa ID HSD — perlu penetapan identitas", unit: "kg", source: "hspk-tanpa-id" },
  ],
};

test("P1 format: dokumen sintetis terbaca utuh oleh pembaca panel, semua string", () => {
  const r = parseReviewReport(doc);
  assert.deepEqual(r.errors, []);
  assert.equal(r.total, 8);
  assert.equal(r.entries.length, 8);
  assert.deepEqual(r.duplicates, []);
  for (const e of r.entries) {
    for (const v of Object.values(e)) assert.equal(typeof v, "string");
    assert.ok(["held", "candidate", "rejected", "verified"].includes(e.status));
  }
});

test("P1 format: label sama beda identitas (spesifikasi) tetap dua entri; karantina & khusus tertahan", () => {
  const r = parseReviewReport(doc);
  const semen = r.entries.filter((e) => e.label === "Semen Uji");
  assert.equal(semen.length, 2);
  assert.deepEqual(semen.map((e) => e.status).sort(), ["candidate", "rejected"]);
  assert.equal(r.entries.find((e) => e.label === "BM.2")?.status, "held");
  assert.equal(r.entries.find((e) => e.label === "Kawat Las Uji")?.status, "held");
  assert.equal(r.entries.find((e) => e.label === "Lem Kayu Uji")?.status, "held");
  assert.equal(r.entries.find((e) => e.label === "BM.9")?.status, "verified");
  assert.equal(r.entries.find((e) => e.label === "BM.9")?.page, "44");
});

test("P1 format: skema salah, nilai non-string, status tak dikenal, field wajib hilang ditolak per entri", () => {
  const wrong = parseReviewReport({ schema: "r2-review/2", entries: [] });
  assert.equal(wrong.entries.length, 0);
  assert.match(wrong.errors.join(";"), /r2-review\/1/);

  const badPage = parseReviewReport({
    schema: "r2-review/1",
    entries: [{ id: "x1", kind: "analysis", label: "BM.1", status: "candidate", reason: "uji", page: 44 }],
  });
  assert.equal(badPage.entries.length, 0);
  assert.match(badPage.errors.join(";"), /page.*harus string/);

  const badStatus = parseReviewReport({
    schema: "r2-review/1",
    entries: [{ id: "x2", kind: "analysis", label: "BM.1", status: "approved", reason: "uji" }],
  });
  assert.equal(badStatus.entries.length, 0);
  assert.match(badStatus.errors.join(";"), /tidak dikenal/);

  const noReason = parseReviewReport({
    schema: "r2-review/1",
    entries: [{ id: "x3", kind: "analysis", label: "BM.1", status: "candidate" }],
  });
  assert.equal(noReason.entries.length, 0);
  assert.match(noReason.errors.join(";"), /reason/);
});

test("P1 format: duplikat id dicatat dan entri pertama menang", () => {
  const r = parseReviewReport({
    schema: "r2-review/1",
    entries: [
      { id: "dup-1", kind: "analysis", label: "BM.1", status: "candidate", reason: "pertama" },
      { id: "dup-1", kind: "analysis", label: "BM.1", status: "verified", reason: "kedua" },
    ],
  });
  assert.equal(r.entries.length, 1);
  assert.equal(r.entries[0].status, "candidate");
  assert.deepEqual(r.duplicates, ["dup-1"]);
});
