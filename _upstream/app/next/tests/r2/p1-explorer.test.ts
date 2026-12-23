import test from "node:test";
import assert from "node:assert/strict";
import {
  classifySource, observationMatches, paginate, parseReviewReport, priceNeeds, tracesByResource,
} from "../../src/domain/priceExplorer";
import { parseCatalogDetail, type CatalogObservation } from "../../src/adapters/national";
import type { Project } from "../../src/domain/types";
import pilot from "./pilot.json";

// Proyek sintetis P1: SYN-A dipakai 2 baris (SYN-M Rp0), SYN-C memuat upah SYN-U Rp0,
// satu baris harga langsung kosong. Semua data buatan.
function project(): Project {
  const resources = structuredClone(pilot.resources) as NonNullable<Project["customResources"]>;
  resources[0].price = 0; // SYN-M bahan Rp0 → kebutuhan bahan 2 baris
  const analysisA = structuredClone(pilot.analysis) as NonNullable<Project["customAhsp"]>[number];
  const analysisC = { code: "SYN-C", name: "Lapisan Uji C", unit: "m2", comps: [["SYN-B", 2], ["SYN-U", 1]] as [string, number][] };
  return {
    id: "R2-P1", hasModel: false,
    info: { name: "Uji penjelajah", lokasi: "Semarang (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "", overhead: 0, profit: 10, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "row-A", type: "item", level: 1, name: "Plester A", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-B", type: "item", level: 1, name: "Plester B", unit: "m2", qty: 4, ahsp: "SYN-A" },
      { id: "row-C", type: "item", level: 1, name: "Lapis C", unit: "m2", qty: 1, ahsp: "SYN-C" },
      { id: "row-D", type: "item", level: 1, name: "Langsung D", unit: "m2", qty: 2 },
    ],
    customResources: [
      ...resources,
      { id: "SYN-B", kind: "bahan", name: "Campuran Uji B", unit: "kg", price: 5000 },
      { id: "SYN-U", kind: "upah", name: "Tenaga Uji", unit: "OH", price: 0 },
    ],
    customAhsp: [analysisA, analysisC],
    notes: {}, sched: {}, prog: {}, act: {},
    priceTraces: [
      { resourceId: "SYN-M", observationId: "O0", source: "SRC-LAMA", catalogVersion: "TEST-0", unit: "kg", effectiveBefore: null, effectiveAfter: 3500, origin: "catalog", replacedOrigin: null, reason: "Harga wilayah", decidedAt: "2026-01-01T00:00:00Z", rowIds: ["row-A"] },
      { resourceId: "SYN-M", observationId: "O1", source: "SRC-1", catalogVersion: "TEST-1", unit: "kg", effectiveBefore: 3500, effectiveAfter: 4000, origin: "manual", replacedOrigin: "catalog", reason: "Manual", decidedAt: "2026-02-01T00:00:00Z", rowIds: ["row-A", "row-B"] },
    ],
  };
}

const obs = (over: Partial<CatalogObservation>): CatalogObservation => ({
  id: "OX", region: "Semarang", period: "2026-II", edition: "TEST-1", unit: "kg",
  minPrice: 3500, maxPrice: 4000, observedOn: null, taxIncluded: null,
  shippingIncluded: null, verificationStatus: "verified", sourceId: "SRC-1", sourceLocator: "obs",
  ...over,
});

test("kebutuhan harga aktif: upah OH diprioritaskan, lalu jumlah baris bahan, lalu langsung", () => {
  const needs = priceNeeds(project());
  assert.deepEqual(needs.map((n) => n.resourceId ?? n.key), ["SYN-U", "SYN-M", "langsung:m2"]);
  const synM = needs.find((n) => n.resourceId === "SYN-M")!;
  assert.deepEqual(synM.rowIds, ["row-A", "row-B"]);
  assert.equal(synM.totalQty, 42); // 10×3 + 4×3
  assert.equal(synM.kind, "bahan"); assert.equal(synM.unit, "kg");
  const synU = needs.find((n) => n.resourceId === "SYN-U")!;
  assert.equal(synU.kind, "upah"); assert.equal(synU.unit, "OH");
  assert.equal(needs.some((n) => n.resourceId === "SYN-B"), false); // SYN-B berharga sah
});

test("jejak terpakai: per sumber daya terbaru dulu dengan asal dan versi", () => {
  const byRes = tracesByResource(project());
  assert.equal(byRes.length, 1);
  assert.equal(byRes[0].resourceId, "SYN-M");
  assert.equal(byRes[0].traces[0].effectiveAfter, 4000); // terbaru (2026-02) dulu
  assert.equal(byRes[0].traces[0].origin, "manual");
  assert.equal(byRes[0].traces[0].replacedOrigin, "catalog");
  assert.equal(byRes[0].latest.effectiveAfter, 4000);
  assert.equal(byRes[0].latest.catalogVersion, "TEST-1");
});

test("kelas sumber memisahkan survei, SSH, HSD, arsip", () => {
  assert.equal(classifySource({ id: "S1", name: "Survei harga pasar 2026" }), "Survei");
  assert.equal(classifySource({ id: "S2", name: "SSH Kota Uji" }), "SSH");
  assert.equal(classifySource({ id: "S3", reference: "HSD lampiran IV" }), "HSD");
  assert.equal(classifySource({ id: "S4", name: "Arsip survei 2020" }), "Arsip"); // arsip menang atas survei
  assert.equal(classifySource({ id: "sumber-asing" }), "Lainnya");
});

test("negatif wilayah/periode/satuan: observasi Metro tidak cocok untuk kebutuhan Semarang, OJ tidak untuk OH", () => {
  const need = { region: "Semarang", period: "2026-II", unit: "OH" };
  assert.equal(observationMatches(obs({ region: "Semarang", unit: "OH" }), need), true);
  assert.equal(observationMatches(obs({ region: "Metro", unit: "OH" }), need), false); // kota lain tak disalin
  assert.equal(observationMatches(obs({ region: "Semarang", unit: "OJ" }), need), false); // OH ≠ OJ
  assert.equal(observationMatches(obs({ region: "Semarang", unit: "OH", period: "2025-I" }), need), false); // tanggal/periode beda
});

test("impor review read-only: entri sah dibaca, duplikat dicatat, metadata tidak sah dilaporkan per entri", () => {
  const report = {
    schema: "r2-review/1",
    entries: [
      { id: "R1", kind: "bahan", label: "Semen Uji", status: "candidate", reason: "nama mirip", region: "Semarang", unit: "kg", source: "Survei", page: "12" },
      { id: "R1", kind: "bahan", label: "Semen Uji (duplikat)", status: "held", reason: "duplikat" },
      { id: "R2", kind: "upah", label: "Tukang Uji", status: "mungkin", reason: "status tak dikenal" },
      { id: "R3", kind: "upah", label: "Mandor Uji", status: "verified", reason: "bukti ada", page: 99 },
    ],
  };
  const parsed = parseReviewReport(report);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.entries[0].id, "R1");
  assert.deepEqual(parsed.duplicates, ["R1"]);
  assert.equal(parsed.errors.length, 3); // duplikat + status tak dikenal + page bukan string
  assert.equal(parsed.total, 4);
  const wrong = parseReviewReport({ schema: "lain/9", entries: [] });
  assert.equal(wrong.entries.length, 0);
  assert.match(wrong.errors.join(";"), /r2-review\/1/);
  const notObj = parseReviewReport("bukan objek");
  assert.equal(notObj.entries.length, 0);
  assert.ok(notObj.errors.length >= 1);
});

test("paginasi penjelajah: halaman dibatasi dan nomor halaman ter-clamp", () => {
  const items = Array.from({ length: 25 }, (_, i) => i);
  const p0 = paginate(items, 0, 8);
  assert.deepEqual(p0.pageItems, [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(p0.pages, 4); assert.equal(p0.total, 25); assert.equal(p0.page, 0);
  const last = paginate(items, 99, 8); // clamp ke halaman terakhir
  assert.equal(last.page, 3); assert.equal(last.pageItems.length, 1);
  const empty = paginate<string[]>([], 0, 8);
  assert.equal(empty.pageItems.length, 0); assert.equal(empty.pages, 1);
});

test("payload rincian Rust untuk penjelajah: pajak/ongkir null tetap tidak diketahui, hash sumber tervalidasi", () => {
  const payload = {
    kind: "resource", id: "SYN-M", code: "KODE-BERSAMA", resourceKind: "bahan", name: "Campuran Uji",
    spec: "T1", unit: "kg", sourceLocator: "resources",
    source: { id: "SRC-1", name: "SSH Uji", publisher: null, reference: null, publishedOn: null, accessedOn: null, sha256: "c".repeat(64), synthetic: true, complete: false, notes: "" },
    observations: [obs({})],
  };
  const parsed = parseCatalogDetail(payload, "resource", "SYN-M") as Extract<ReturnType<typeof parseCatalogDetail>, { kind: "resource" }>;
  assert.equal(parsed.observations[0].taxIncluded, null);
  assert.equal(parsed.observations[0].shippingIncluded, null);
  assert.equal(classifySource(parsed.source), "SSH");
  assert.throws(() => parseCatalogDetail({ ...payload, source: { ...payload.source, sha256: "pendek" } }, "resource", "SYN-M"), /hash SHA-256/);
});
