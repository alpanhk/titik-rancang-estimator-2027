import test from "node:test";
import assert from "node:assert/strict";
import { parseSupplierQuotes, landedPriceCheck, SUPPLIER_HEADER } from "../../src/domain/supplierQuotes";

const HEADER = SUPPLIER_HEADER.join(";");
const row = (over: Record<string, string> = {}) => {
  const base: Record<string, string> = {
    id: "Q1", supplier: "PT Sumber Uji", evidence: "SURAT-001", date: "2026-01-05", validUntil: "2026-03-05",
    region: "1872", description: "Semen Portland", spec: "50kg", unit: "kg", price: "Rp12.500", minQty: "100",
    taxIncluded: "true", deliveryIncluded: "",
  };
  return Object.entries({ ...base, ...over }).map(([, v]) => v).join(";");
};

test("parser: BOM + titik koma + kutip + rupiah; pajak/ongkir kosong = null (bukan nol)", () => {
  const text = "\ufeff" + HEADER + "\n" + row({ description: '"Semen; Portland"' }) + "\n";
  const parsed = parseSupplierQuotes(text);
  assert.equal(parsed.errors.length, 0, parsed.errors.join(";"));
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].description, "Semen; Portland");
  assert.equal(parsed.rows[0].price, 12500);
  assert.equal(parsed.rows[0].taxIncluded, true);
  assert.equal(parsed.rows[0].deliveryIncluded, null); // tidak diketahui ≠ gratis
  assert.equal(landedPriceCheck(parsed.rows[0]).ok, false); // ongkir tak dinyatakan → landed null
});

test("parser: header harus persis; baris buruk dilaporkan per baris dan dilewati", () => {
  const badHeader = parseSupplierQuotes("id;supplier\nQ1;X\n");
  assert.equal(badHeader.rows.length, 0);
  assert.match(badHeader.errors.join(";"), /header/i);
  const mixed = [HEADER, row({ id: "OK1" }), row({ id: "OK1" }), row({ id: "B1", price: "murah" }), row({ id: "B2", date: "05/01/2026" }), row({ id: "B3", taxIncluded: "ya" }), row({ id: "B4", validUntil: "2025-01-01" })].join("\n");
  const parsed = parseSupplierQuotes(mixed);
  assert.deepEqual(parsed.rows.map((r) => r.id), ["OK1"]); // duplikat + buruk dilewati, pertama menang
  assert.ok(parsed.errors.length >= 4, parsed.errors.join(";"));
});

test("re-impor identik menghasilkan baris yang sama (idempoten, tanpa efek samping)", () => {
  const text = [HEADER, row({})].join("\n");
  const a = parseSupplierQuotes(text);
  const b = parseSupplierQuotes(text);
  assert.deepEqual(a, b);
});

test("kedaluwarsa: validUntil sebelum hari ini ditandai; hari ini masih berlaku", () => {
  const q = parseSupplierQuotes([HEADER, row({})].join("\n")).rows[0];
  const expired = (today: string) => q.validUntil < today;
  assert.equal(expired("2026-03-05"), false);
  assert.equal(expired("2026-03-06"), true);
});

test("angka rupiah & minQty: desimal koma diterima, negatif/ nol ditolak", () => {
  const ok = parseSupplierQuotes([HEADER, row({ price: "12.500,50", minQty: "10" })].join("\n"));
  assert.equal(ok.rows[0].price, 12500.5);
  assert.ok(parseSupplierQuotes([HEADER, row({ price: "0" })].join("\n")).errors.length >= 1);
  assert.ok(parseSupplierQuotes([HEADER, row({ price: "-5" })].join("\n")).errors.length >= 1);
  assert.ok(parseSupplierQuotes([HEADER, row({ minQty: "-1" })].join("\n")).errors.length >= 1);
});
