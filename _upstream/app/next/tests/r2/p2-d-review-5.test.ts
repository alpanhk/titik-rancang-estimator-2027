// QA agen 5 (review D) — probe independen vektor siap-C-5/siap-D-5 terhadap parser agen 1.
// Vektor CSV identik dengan koordinasi/mandat/hasil/siap-D-5/RINGKASAN.md (BOM + 12 baris + kosong).
// Ekspektasi minQty ditegakkan di keputusan domain: saat ini GAGAL (temuan review D, lihat keputusan).
import test from "node:test";
import assert from "node:assert/strict";
import { parseSupplierQuotes, supplierQuoteDecision, supplierQuoteIdentity, landedPriceCheck, quoteExpired, type SupplierQuote } from "../../src/domain/supplierQuotes";

const CSV = "\uFEFF" + [
  "id;supplier;evidence;date;validUntil;region;description;spec;unit;price;minQty;taxIncluded;deliveryIncluded",
  'Q-001;"PT Semen; Jaya";INV-2026-001;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5250;100;true;false',
  'Q-002;"CV ""Maju"" Bersama";INV-2026-002;2026-12-05;2027-02-28;3374;Pasir pasang;lokal;m3;125000;2;true;true',
  "Q-003;PT Rusak Harga;INV-2026-003;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg; lima ribu;100;true;false",
  "Q-004;PT Nol;INV-2026-004;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg;0;100;true;false",
  "Q-005;PT Kedaluwarsa;INV-2025-105;2025-11-01;2026-11-30;3374;Semen Portland 50kg;OPC;kg;4900;100;true;false",
  "Q-006;PT Minimum;INV-2026-006;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5100;500;true;false",
  "Q-007;PT Kemasan;INV-2026-007;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;zak;255000;4;true;false",
  'Q-001;"PT Semen; Jaya";INV-2026-001b;2026-12-02;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5300;100;true;false',
  "Q-009;PT Tanpa Bukti;;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5000;100;true;false",
  "Q-010;PT Pajak Senyap;INV-2026-010;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5150;100;;",
  "Q-011;PT Tanggal;INV-2026-011;17/12/2026;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5200;100;true;false",
  "Q-012;PT Ribuan;INV-2026-012;2026-12-01;2027-01-31;3374;Semen Portland 50kg;OPC;kg;5.250;100;true;false",
  "",
].join("\n");

test("REV-D1 vektor siap-D-5: BOM/kutip diterima, baris rusak ditolak per baris", () => {
  const { rows, errors } = parseSupplierQuotes(CSV);
  assert.deepEqual(rows.map((r) => r.id), ["Q-001", "Q-002", "Q-005", "Q-006", "Q-007", "Q-010", "Q-012"]);
  assert.equal(rows[0].supplier, "PT Semen; Jaya");
  assert.equal(rows[1].supplier, 'CV "Maju" Bersama');
  assert.equal(rows.find((r) => r.id === "Q-012")?.price, 5250);
  assert.equal(errors.length, 5);
  const joined = errors.join(" | ");
  for (const frag of ["Q-003", "Q-004", "Q-001", "Q-011"]) assert.ok(joined.includes(frag), `galat menyebut ${frag}: ${joined}`);
  assert.match(joined, /Baris 10.*evidence/, "baris evidence kosong teridentifikasi per nomor baris");
  assert.match(joined, /duplikat/i);
});

test("REV-D2 landed/expiry: null pajak-ongkir tidak disimpulkan; kedaluwarsa per tanggal acuan", () => {
  const { rows } = parseSupplierQuotes(CSV);
  const q010 = rows.find((r) => r.id === "Q-010")!;
  assert.equal(q010.taxIncluded, null);
  assert.equal(q010.deliveryIncluded, null);
  assert.equal(landedPriceCheck(q010).landed, null);
  assert.equal(landedPriceCheck(q010).ok, false);
  const q005 = rows.find((r) => r.id === "Q-005")!;
  assert.equal(quoteExpired(q005, "2026-12-17"), true);
  assert.equal(supplierQuoteDecision(q005, { targetResourceId: "SEMEN", rowIds: ["r1"] }), null, "kedaluwarsa+ongkir false -> landed null -> keputusan null");
});

test("REV-D3 impor ulang identik ditolak per identitas (idempoten parse)", () => {
  const first = parseSupplierQuotes(CSV);
  const seen = first.rows.map(supplierQuoteIdentity);
  const second = parseSupplierQuotes(CSV, { seenIdentities: seen });
  assert.equal(second.rows.length, 0);
  assert.ok(second.errors.some((e) => e.includes("sudah pernah diimpor")), second.errors.join(" | "));
});

test("REV-D4 minQty ditegakkan keputusan domain (kebutuhan di bawah minimum ditolak)", () => {
  const q: SupplierQuote = {
    id: "Q-MIN", supplier: "PT Minimum", evidence: "INV-2026-006", date: "2026-12-01", validUntil: "2027-01-31",
    region: "3374", description: "Semen Portland 50kg", spec: "OPC", unit: "kg", price: 5100, minQty: 500,
    taxIncluded: true, deliveryIncluded: true,
  };
  // Kebutuhan proyek 300 kg < minQty 500: keputusan HARUS null/ditolak.
  const dec = supplierQuoteDecision(q, { targetResourceId: "SEMEN", rowIds: ["r1"], requiredQty: 300 } as never);
  assert.equal(dec, null, "penawaran di bawah minQty tidak boleh menghasilkan keputusan terapkan");
});
