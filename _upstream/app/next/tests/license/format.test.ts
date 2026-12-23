// R2 · Uji format berkas lisensi: base64url, JSON kanonik, validasi amplop/payload
// dan verifikasi tanda tangan Ed25519 nyata (WebCrypto platform).
import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { base64UrlToBytes, bytesToBase64Url, hexToBytes, utf8Bytes, utf8Text } from "../../src/domain/license/base64";
import { canonicalJson, parseLicenseText } from "../../src/domain/license/envelope";
import { productionRegistry } from "../../src/domain/license/keys";
import { ed25519Supported, verifyLicense, webCryptoVerifier } from "../../src/domain/license/verify";
import { registryFor, makeTestKey, licenseText, testVerifier } from "./helper";

const key = makeTestKey();
const other = makeTestKey("tr-test-2");
const verifier = webCryptoVerifier(webcrypto.subtle as unknown as SubtleCrypto);

function mustParse(text: string) {
  const parsed = parseLicenseText(text);
  assert.equal(parsed.ok, true, parsed.ok ? "" : `${parsed.code}: ${parsed.message}`);
  if (!parsed.ok) throw new Error("tak mungkin");
  return parsed;
}

test("base64url bolak-balik untuk semua panjang 0..64 byte", () => {
  for (let n = 0; n <= 64; n++) {
    const bytes = new Uint8Array(n).map((_, i) => (i * 37 + n * 11) & 0xff);
    const text = bytesToBase64Url(bytes);
    assert.match(text, /^[A-Za-z0-9_-]*$/);
    assert.deepEqual(base64UrlToBytes(text), bytes, `panjang ${n}`);
  }
});

test("base64url menolak karakter asing dan panjang mustahil", () => {
  assert.deepEqual(base64UrlToBytes(""), new Uint8Array(0));
  assert.equal(base64UrlToBytes("abc+"), null);
  assert.equal(base64UrlToBytes("abc="), null);
  assert.equal(base64UrlToBytes("a"), null); // 1 mod 4
  assert.equal(base64UrlToBytes("!!!!"), null);
});

test("hex menolak nilai ganjil/bukan hex", () => {
  assert.equal(hexToBytes("abc"), null);
  assert.equal(hexToBytes("zz"), null);
  assert.deepEqual(hexToBytes("00ff")?.join(","), "0,255");
});

test("UTF-8 rusak tidak ditebak", () => {
  assert.equal(utf8Text(new Uint8Array([0xff, 0xfe])), null);
  assert.equal(utf8Text(utf8Bytes("lisensi ✓")), "lisensi ✓");
});

test("JSON kanonik stabil: kunci diurut, tanpa spasi, rekursif", () => {
  const a = canonicalJson({ b: 1, a: { d: [3, { z: true, y: null }], c: "x" } });
  const b = canonicalJson({ a: { c: "x", d: [3, { y: null, z: true }] }, b: 1 });
  assert.equal(a, b);
  assert.equal(a, '{"a":{"c":"x","d":[3,{"y":null,"z":true}]},"b":1}');
});

test("berkas lisensi sah diurai lengkap", () => {
  const parsed = mustParse(licenseText(key));
  assert.equal(parsed.envelope.keyId, key.id);
  assert.equal(parsed.payload.product, "titik-rancang-estimator");
  assert.equal(parsed.payload.kind, "lifetime");
  assert.equal(parsed.payload.licenseId, "TR-UJI-0001");
  assert.equal(parsed.payload.customer?.organization, "PT Uji Sintetis");
});

test("JSON rusak / kosong / bukan objek ditolak dengan kode jelas", () => {
  for (const [text, code] of [
    ["", "ENVELOPE_JSON"],
    ["   ", "ENVELOPE_JSON"],
    ["{bukan json", "ENVELOPE_JSON"],
    ["[1,2,3]", "ENVELOPE_JSON"],
    ['"teks"', "ENVELOPE_JSON"],
  ] as const) {
    const r = parseLicenseText(text);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, code, text);
  }
});

test("format asing dan medan amplop hilang ditolak", () => {
  const base = JSON.parse(licenseText(key));
  const wrongFormat = parseLicenseText(JSON.stringify({ ...base, format: "tr-license/99" }));
  assert.equal(wrongFormat.ok, false);
  if (!wrongFormat.ok) assert.equal(wrongFormat.code, "ENVELOPE_FORMAT");
  for (const field of ["keyId", "payload", "signature"] as const) {
    const copy = { ...base };
    delete copy[field];
    const r = parseLicenseText(JSON.stringify(copy));
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.code, "ENVELOPE_FIELD", field);
  }
  const shortSig = parseLicenseText(JSON.stringify({ ...base, signature: bytesToBase64Url(new Uint8Array(10)) }));
  assert.equal(shortSig.ok, false);
  if (!shortSig.ok) assert.equal(shortSig.code, "ENVELOPE_FIELD");
});

test("payload bukan base64url / bukan JSON ditolak", () => {
  const base = JSON.parse(licenseText(key));
  const bad64 = parseLicenseText(JSON.stringify({ ...base, payload: "bukan base64!" }));
  assert.equal(bad64.ok, false);
  if (!bad64.ok) assert.equal(bad64.code, "PAYLOAD_ENCODING");
  const notJson = parseLicenseText(JSON.stringify({ ...base, payload: bytesToBase64Url(utf8Bytes("bukan json")) }));
  assert.equal(notJson.ok, false);
  if (!notJson.ok) assert.equal(notJson.code, "PAYLOAD_JSON");
});

test("skema payload divalidasi ketat", () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ licenseId: "" }, "PAYLOAD_SCHEMA"],
    [{ licenseId: "x".repeat(129) }, "PAYLOAD_SCHEMA"],
    [{ issuedAt: "bukan tanggal" }, "PAYLOAD_SCHEMA"],
    [{ seats: 0 }, "PAYLOAD_SCHEMA"],
    [{ seats: 1.5 }, "PAYLOAD_SCHEMA"],
    [{ customer: { name: "a\nb" } }, "PAYLOAD_SCHEMA"],
    [{ features: ["ok", 5] }, "PAYLOAD_SCHEMA"],
    [{ note: "n".repeat(501) }, "PAYLOAD_SCHEMA"],
    [{ v: 2 }, "UNSUPPORTED_VERSION"],
  ];
  for (const [over, code] of cases) {
    const base = JSON.parse(licenseText(key));
    const payload = JSON.parse(utf8Text(base64UrlToBytes(base.payload)!)!);
    const r = parseLicenseText(JSON.stringify({ ...base, payload: bytesToBase64Url(utf8Bytes(JSON.stringify({ ...payload, ...over }))) }));
    assert.equal(r.ok, false, JSON.stringify(over));
    if (!r.ok) assert.equal(r.code, code, JSON.stringify(over));
  }
});

test("berkas kebesaran ditolak tanpa diproses", () => {
  const big = JSON.stringify({ format: "tr-license/1", keyId: "k", payload: "a", signature: "b", pad: "x".repeat(70 * 1024) });
  const r = parseLicenseText(big);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "ENVELOPE_FIELD");
});

test("WebCrypto Ed25519 tersedia di lingkungan uji", async () => {
  assert.equal(await ed25519Supported(webcrypto.subtle as unknown as SubtleCrypto), true);
});

test("tanda tangan sah diterima lewat verifier WebCrypto nyata", async () => {
  const parsed = mustParse(licenseText(key));
  const r = await verifyLicense(parsed, registryFor(key), verifier);
  assert.equal(r.ok, true, r.ok ? "" : `${r.code}: ${r.message}`);
});

test("kunci tidak dikenal ditolak", async () => {
  const parsed = mustParse(licenseText(key));
  const r = await verifyLicense(parsed, registryFor(other), verifier);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "UNKNOWN_KEY");
});

test("payload diubah setelah ditandatangani → BAD_SIGNATURE", async () => {
  const base = JSON.parse(licenseText(key));
  const payload = JSON.parse(utf8Text(base64UrlToBytes(base.payload)!)!);
  const tampered = bytesToBase64Url(utf8Bytes(JSON.stringify({ ...payload, licenseId: "TR-PALSU-9999" })));
  const parsed = mustParse(JSON.stringify({ ...base, payload: tampered }));
  const r = await verifyLicense(parsed, registryFor(key), verifier);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "BAD_SIGNATURE");
});

test("tanda tangan kunci lain ditolak", async () => {
  const parsed = mustParse(licenseText(key));
  const r = await verifyLicense(parsed, registryFor(other, key), testVerifier(other));
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "BAD_SIGNATURE");
});

test("lisensi produk lain dan jenis tak didukung ditolak setelah tanda tangan sah", async () => {
  const wrongProduct = mustParse(licenseText(key, { product: "produk-lain" }));
  const r1 = await verifyLicense(wrongProduct, registryFor(key), verifier);
  assert.equal(r1.ok, false);
  if (!r1.ok) assert.equal(r1.code, "WRONG_PRODUCT");

  const wrongKind = mustParse(licenseText(key, { kind: "trial" }));
  const r2 = await verifyLicense(wrongKind, registryFor(key), verifier);
  assert.equal(r2.ok, false);
  if (!r2.ok) assert.equal(r2.code, "UNSUPPORTED_KIND");
});

test("tanpa verifier: aktivasi ditolak, bukan diterima diam-diam", async () => {
  const parsed = mustParse(licenseText(key));
  const r = await verifyLicense(parsed, registryFor(key), null);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "VERIFIER_UNAVAILABLE");
});

test("kunci publik tidak sah di registry ditolak", async () => {
  const parsed = mustParse(licenseText(key));
  const r = await verifyLicense(parsed, { [key.id]: { id: key.id, publicKeyHex: "00", label: "rusak", purpose: "test" } }, verifier);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, "UNKNOWN_KEY");
});

test("registry distribusi menyaring kunci non-produksi; entri ganda ditolak", () => {
  const prod = { id: "tr-prod-1", publicKeyHex: key.publicKeyHex, label: "Produksi", purpose: "production" as const };
  const test_ = { id: "tr-test-1", publicKeyHex: other.publicKeyHex, label: "Uji", purpose: "test" as const };
  const registry = productionRegistry([prod, test_]);
  assert.deepEqual(Object.keys(registry), ["tr-prod-1"]);
  assert.equal(registry["tr-prod-1"]?.purpose, "production");
  assert.throws(() => productionRegistry([prod, { ...prod }]), /ganda/);
});
