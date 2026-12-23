// A22 · L5 uji koneksi versi & riwayat katalog.
// Menguji model murni (domain/catalogVersion), penyimpanan riwayat (tanpa path),
// dan wiring panel: selector lama A10 tetap ada + komponen baru terpasang.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server.edge";
import {
  activeHistoryKeys,
  candidateCountDelta,
  catalogContextView,
  catalogRangesFor,
  compareCatalogToProject,
  compareVersionStrings,
  emptyCatalogHistory,
  historyFromActivation,
  historyFromCandidate,
  historyFromStatus,
  lockSummary,
  matchRestore,
  mergeHistoryEntries,
  parseCatalogHistory,
  projectPriceOf,
  restoreGate,
  serializeCatalogHistory,
  validationSteps,
  versionRelation,
  type CatalogVersionEntry,
} from "../../src/domain/catalogVersion";
import { clearCatalogHistory, loadCatalogHistory, saveCatalogHistory, type HistoryStorageLike } from "../../src/panels/pustakaVersiStore";
import { PustakaBedaHarga, PustakaKoneksiVersi } from "../../src/panels/PustakaVersi";
import { projectStore } from "../../src/state/project";
import { priceBook, RES_MAP } from "../../src/data/master";
import type { CatalogCandidateReport, CatalogObservation, CatalogPackageStatus, CatalogStatus } from "../../src/adapters/national";
import type { Project } from "../../src/domain/types";

// ---------- fixture sintetis ----------

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const report = (over: Partial<CatalogCandidateReport> = {}): CatalogCandidateReport => ({
  fileName: "paket-sintetis.sqlite",
  bytes: 2048,
  sha256: SHA_A,
  hashCocok: true,
  packageId: "aktual-1872",
  version: "2026-12-17",
  synthetic: false,
  counts: { resources: 10, observations: 20, regions: 1, analyses: 3, analysis_components: 5, sources: 2 },
  duplikatObservasi: 0,
  barisUnitKosong: 0,
  layakAktif: true,
  alasan: [],
  ...over,
});

const pkg = (over: Partial<CatalogPackageStatus> = {}): CatalogPackageStatus => ({
  id: "aktual-1872",
  version: "2026-12-01",
  available: true,
  synthetic: false,
  counts: { resources: 8, observations: 16, regions: 1, analyses: 2 },
  regions: ["1872"],
  regionNames: { "1872": "Kota Metro" },
  periods: ["2026-12"],
  reason: null,
  ...over,
});

const status = (packages: CatalogPackageStatus[] = [pkg()]): CatalogStatus => ({
  schemaVersion: 1,
  available: packages.some((p) => p.available),
  packages,
  reason: null,
});

const obs = (over: Partial<CatalogObservation> = {}): CatalogObservation => ({
  id: "O1", region: "1872", period: "2026-12", edition: "TEST-1", unit: "OH",
  minPrice: 80_000, maxPrice: 100_000, observedOn: null, taxIncluded: null,
  shippingIncluded: null, verificationStatus: "unverified", sourceId: "S1", sourceLocator: "obs", ...over,
});

const project = (over: Partial<Project> = {}): Project => ({
  id: "A22-P",
  hasModel: false,
  info: {
    name: "Uji A22", lokasi: "Kota Metro", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "",
    overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1,
  },
  items: [], notes: {}, sched: {}, prog: {}, act: {},
  ...over,
});

const entry = (over: Partial<CatalogVersionEntry> = {}): CatalogVersionEntry => ({
  packageId: "aktual-1872", version: "2026-12-01", sha256: null,
  regions: ["1872"], periods: ["2026-12"], counts: { resources: 8 },
  synthetic: false, recordedAt: "2026-12-18T01:00:00.000Z", source: "status",
  ...over,
});

class FakeStorage implements HistoryStorageLike {
  data = new Map<string, string>();
  failWrite = false;
  corruptReadBack = false;
  getItem(key: string): string | null { return this.data.get(key) ?? null; }
  setItem(key: string, value: string): void {
    if (this.failWrite) throw new Error("kuota penuh");
    this.data.set(key, this.corruptReadBack ? value.slice(0, 10) : value);
  }
  removeItem(key: string): void { this.data.delete(key); }
}

// ---------- versi ----------

test("versi: token angka/teks dibandingkan tanpa menebak, kandidat atas paket aktif", () => {
  assert.equal(compareVersionStrings("2026-12-17", "2026-12-18"), -1);
  assert.equal(compareVersionStrings("2026-12-17", "2026-12-17"), 0);
  assert.equal(compareVersionStrings("TEST-2", "TEST-10"), -1);
  assert.equal(compareVersionStrings("TEST-02", "TEST-2"), 0);
  assert.equal(compareVersionStrings("1.2", "1.2.0"), -1);
  assert.equal(compareVersionStrings("", "1"), null);
  assert.equal(versionRelation({ packageId: "aktual-1872", version: "2026-12-01" }, { packageId: "aktual-1872", version: "2026-12-17" }), "lebih baru");
  assert.equal(versionRelation({ packageId: "aktual-1872", version: "2026-12-17" }, { packageId: "aktual-1872", version: "2026-12-01" }), "lebih lama");
  assert.equal(versionRelation({ packageId: "a", version: "1" }, { packageId: "b", version: "2" }), "paket berbeda");
  assert.equal(versionRelation({ packageId: "a", version: "1" }, { packageId: "a", version: "1" }), "sama");
  assert.equal(versionRelation(null, { packageId: "a", version: "1" }), "tidak diketahui");
});

// ---------- koneksi ----------

test("koneksi: status paket aktif menampilkan versi, wilayah/periode dan jumlah tanpa mengarang", () => {
  const view = catalogContextView(status(), "aktual-1872", "1872", "2026-12");
  assert.ok(view);
  assert.equal(view.version, "2026-12-01");
  assert.equal(view.available, true);
  assert.deepEqual(view.counts.map((c) => c.key), ["resources", "observations", "regions", "analyses"]);
  assert.deepEqual(view.regions, ["1872"]);
  assert.deepEqual(view.periods, ["2026-12"]);
  const missing = catalogContextView(status(), "aktual-lain", "", "");
  assert.equal(missing?.available, false);
  assert.match(missing?.reason ?? "", /tidak terdaftar/i);
  assert.equal(catalogContextView(null, "aktual-1872", "", ""), null);
});

// ---------- langkah validasi ----------

test("validasi: langkah jujur dari laporan native (hash hanya bila ada pembanding)", () => {
  const ok = validationSteps(report());
  assert.deepEqual(ok.map((s) => s.key), ["hash", "identitas", "skema", "duplikat", "satuan", "kelayakan"]);
  assert.equal(ok.find((s) => s.key === "hash")?.state, "info", "tanpa pembanding hash bukan 'ok' palsu");
  assert.equal(ok.find((s) => s.key === "identitas")?.state, "ok");
  assert.equal(ok.find((s) => s.key === "skema")?.state, "ok");
  assert.equal(ok.find((s) => s.key === "kelayakan")?.state, "ok");

  const bedaHash = validationSteps(report(), { expectedHash: SHA_B });
  assert.equal(bedaHash.find((s) => s.key === "hash")?.state, "fail");
  const hashSalah = validationSteps(report({ hashCocok: false }), { expectedHash: SHA_A });
  assert.equal(hashSalah.find((s) => s.key === "hash")?.state, "fail");

  const ditolak = validationSteps(report({ duplikatObservasi: 2, barisUnitKosong: 1, layakAktif: false, alasan: ["duplikat observasi: 2 kelompok kunci ganda", "baris tanpa satuan: 1"] }));
  assert.equal(ditolak.find((s) => s.key === "duplikat")?.state, "fail");
  assert.equal(ditolak.find((s) => s.key === "satuan")?.state, "fail");
  assert.equal(ditolak.find((s) => s.key === "kelayakan")?.state, "fail");
  assert.equal(ditolak.find((s) => s.key === "skema")?.state, "ok", "alasan duplikat/satuan bukan kegagalan skema");

  const skema = validationSteps(report({ layakAktif: false, alasan: ["Skema katalog tidak valid: tabel/kolom wajib tidak lengkap: observations"] }));
  assert.equal(skema.find((s) => s.key === "skema")?.state, "fail");
});

test("validasi: beda isi kandidat vs aktif memakai angka nyata, bukan nol karangan", () => {
  const d = candidateCountDelta(pkg(), report());
  const res = d.find((x) => x.key === "resources");
  assert.deepEqual({ before: res?.before, after: res?.after, delta: res?.delta }, { before: 8, after: 10, delta: 2 });
  const sources = d.find((x) => x.key === "sources");
  assert.equal(sources?.before, null, "status native tidak melaporkan sources = tidak diketahui");
  assert.equal(sources?.delta, null);
  const tanpaAktif = candidateCountDelta(null, report());
  assert.equal(tanpaAktif.find((x) => x.key === "observations")?.before, null);
});

// ---------- riwayat ----------

test("riwayat: JSON tersimpan divalidasi; path/nama berkas/bidang asing TIDAK pernah disalin", () => {
  const raw = JSON.stringify({
    format: "TR-CATALOG-HISTORY/1",
    entries: [
      {
        packageId: "aktual-1872", version: "2026-12-17", sha256: SHA_A,
        regions: ["1872"], periods: ["2026-12"], counts: { resources: 10, rahasia: 5 },
        synthetic: false, recordedAt: "2026-12-18T01:00:00.000Z", source: "validasi",
        path: "C:\\rahasia\\paket.sqlite", fileName: "paket-pelanggan.sqlite", secret: "token",
      },
      { packageId: "../jahat", version: "1", recordedAt: "2026-12-18T01:00:00.000Z", source: "status" },
      { packageId: "aktual-1872", version: "1", sha256: "bukan-hash", recordedAt: "2026-12-18T01:00:00.000Z", source: "status" },
    ],
  });
  const { history, errors } = parseCatalogHistory(raw);
  assert.equal(history.entries.length, 1);
  assert.equal(errors.length, 2);
  const satu = history.entries[0];
  assert.equal(satu.sha256, SHA_A);
  assert.deepEqual(Object.keys(satu.counts ?? {}), ["resources"], "hanya kunci hitungan yang dikenal");
  const text = JSON.stringify(history);
  assert.doesNotMatch(text, /rahasia|paket-pelanggan|token|fileName|path/i);
  assert.equal(parseCatalogHistory("bukan json").history.entries.length, 0);
  assert.equal(parseCatalogHistory({ format: "lain/1", entries: [] }).history.entries.length, 0);
});

test("riwayat: batas entri dan penggabungan idempoten; entri ber-SHA menang tanpa menghapus wilayah", () => {
  let h = emptyCatalogHistory();
  h = historyFromStatus(h, status([pkg({ version: "2026-12-17" })]), "2026-12-18T01:00:00.000Z");
  const sekali = serializeCatalogHistory(h);
  h = historyFromStatus(h, status([pkg({ version: "2026-12-17" })]), "2026-12-18T02:00:00.000Z");
  assert.equal(serializeCatalogHistory(h), sekali, "melihat status lagi tidak menggandakan/mengubah entri");

  h = historyFromCandidate(h, report(), "2026-12-18T03:00:00.000Z");
  assert.equal(h.entries.length, 1, "entri tanpa SHA ditingkatkan, bukan digandakan");
  assert.equal(h.entries[0].sha256, SHA_A);
  assert.equal(h.entries[0].source, "validasi");
  assert.deepEqual(h.entries[0].regions, ["1872"], "wilayah dari status dipertahankan");

  h = historyFromActivation(h, {
    activated: true, packageId: "aktual-1872", version: "2026-12-17", file: "x.sqlite",
    sha256: SHA_A, replaced: true, counts: { resources: 10, observations: 20, regions: 1, analyses: 3, analysis_components: 5, sources: 2 },
  }, "2026-12-18T04:00:00.000Z");
  assert.equal(h.entries.length, 1);
  assert.equal(h.entries[0].source, "aktivasi");
  assert.deepEqual(h.entries[0].regions, ["1872"]);

  const banyak = Array.from({ length: 40 }, (_, i) => entry({ version: `v${i}`, recordedAt: `2026-12-18T00:00:${String(i).padStart(2, "0")}.000Z` }));
  assert.equal(mergeHistoryEntries(emptyCatalogHistory(), banyak, 5).entries.length, 5);
  const bedaSha = mergeHistoryEntries(emptyCatalogHistory(), [entry({ sha256: SHA_A }), entry({ sha256: SHA_B, source: "validasi" })]);
  assert.equal(bedaSha.entries.length, 2, "versi sama dengan SHA berbeda tetap dua catatan");
  assert.deepEqual([...activeHistoryKeys(status())], ["aktual-1872\u00002026-12-01"]);
});

test("riwayat: pemulihan wajib cocok SHA; identitas saja butuh pengakuan, selain itu ditolak", () => {
  const target = entry({ sha256: SHA_A, version: "2026-12-17" });
  const cocok = matchRestore(emptyCatalogHistory(), target, report());
  assert.equal(cocok.level, "sha");
  assert.equal(restoreGate(cocok, false).allowed, true);

  const beda = matchRestore(emptyCatalogHistory(), target, report({ sha256: SHA_B }));
  assert.equal(beda.level, "identitas");
  assert.equal(restoreGate(beda, false).allowed, false);
  assert.equal(restoreGate(beda, true).allowed, true);

  const lain = matchRestore(emptyCatalogHistory(), target, report({ packageId: "aktual-1802" }));
  assert.equal(lain.level, "tidak");
  assert.equal(restoreGate(lain, true).allowed, false, "SHA tak dikenal tidak pernah boleh walau diakui");
});

// ---------- beda harga & penguncian ----------

test("harga proyek: priceOv > pin snapshot > master × faktor, asal/kunci berlabel", () => {
  const p = project({ priceOv: { L01: 123_456 }, snapshotProyek: { datasetId: "d", versiDatasetDipin: "1", priceBookId: "b", faktorSaatPin: 1, schemaVersion: "1", dikunciPada: "2026-12-18T00:00:00Z", hashSnapshot: "h", hargaEfektif: [{ resourceId: "L01", datasetId: "d", versiDataset: "1", satuan: "OH", hargaDasarSaatPin: 1, faktorSaatPin: 1, hargaEfektif: 99_000, statusVerifikasiSaatPin: "uji" }] } });
  const ov = projectPriceOf(p, "L01");
  assert.equal(ov.value, 123_456);
  assert.equal(ov.origin, "override");
  assert.equal(ov.lock, "manual");
  const pinOnly = projectPriceOf({ ...p, priceOv: {} }, "L01");
  assert.equal(pinOnly.value, 99_000);
  assert.equal(pinOnly.origin, "pin");
  assert.equal(pinOnly.lock, "snapshot");
  const master = projectPriceOf(project(), "L01");
  assert.equal(master.origin, "master");
  assert.equal(master.value, RES_MAP.get("L01")!.price * priceBook(undefined).factor);
  assert.equal(projectPriceOf(project(), "TIDAK-ADA").value, null);
});

test("harga proyek: jejak katalog vs manual dibedakan, bukan ditebak", () => {
  const trace = (origin: "catalog" | "manual", at: string) => ({
    resourceId: "C-UJI", catalogVersion: "TEST-1", unit: "OH", effectiveBefore: null, effectiveAfter: 50_000,
    origin, replacedOrigin: null, reason: "uji", decidedAt: at, rowIds: ["r1"],
  });
  const katalog = projectPriceOf(project({
    priceOv: { "C-UJI": 50_000 }, customResources: [{ id: "C-UJI", kind: "upah", name: "Pekerja Uji", unit: "OH", price: 1 }],
    priceTraces: [trace("manual", "2026-01-01T00:00:00Z"), trace("catalog", "2026-02-01T00:00:00Z")],
  }), "C-UJI");
  assert.equal(katalog.origin, "katalog");
  assert.equal(katalog.lock, "katalog");
  const manual = projectPriceOf(project({
    priceOv: { "C-UJI": 50_000 }, customResources: [{ id: "C-UJI", kind: "upah", name: "Pekerja Uji", unit: "OH", price: 1 }],
    priceTraces: [trace("manual", "2026-02-01T00:00:00Z")],
  }), "C-UJI");
  assert.equal(manual.origin, "manual");
  assert.equal(manual.lock, "manual");
});

test("beda harga: rentang per satuan, OH tidak digabung OJ, selisih terhadap batas min/max", () => {
  const observations = [obs({ id: "O1", minPrice: 80_000, maxPrice: 100_000 }), obs({ id: "O2", minPrice: 90_000, maxPrice: 110_000 }), obs({ id: "O3", unit: "OJ", minPrice: 10_000, maxPrice: 20_000 }), obs({ id: "O4", region: "1802" })];
  const ranges = catalogRangesFor(observations, { region: "1872", period: "2026-12" });
  assert.deepEqual(ranges.map((r) => [r.unit, r.min, r.max, r.count]), [["OH", 80_000, 110_000, 2], ["OJ", 10_000, 20_000, 1]]);
  assert.deepEqual(catalogRangesFor(observations, { region: "", period: "" }), [], "tanpa wilayah/periode tidak membandingkan");

  const p = project({ customResources: [{ id: "C-U", kind: "upah", name: "Pekerja", unit: "OH", price: 95_000 }] });
  const dalam = compareCatalogToProject(p, "C-U", observations, { region: "1872", period: "2026-12" });
  assert.equal(dalam.status, "dalam-rentang");
  assert.equal(dalam.diffMin, 15_000);
  assert.equal(dalam.diffMax, -15_000);
  const atas = compareCatalogToProject({ ...p, customResources: [{ id: "C-U", kind: "upah", name: "Pekerja", unit: "OH", price: 200_000 }] }, "C-U", observations, { region: "1872", period: "2026-12" });
  assert.equal(atas.status, "di-atas");
  const bawah = compareCatalogToProject({ ...p, customResources: [{ id: "C-U", kind: "upah", name: "Pekerja", unit: "OH", price: 1_000 }] }, "C-U", observations, { region: "1872", period: "2026-12" });
  assert.equal(bawah.status, "di-bawah");
  const satuan = compareCatalogToProject({ ...p, customResources: [{ id: "C-U", kind: "upah", name: "Pekerja", unit: "OJ", price: 95_000 }] }, "C-U", observations.filter((o) => o.unit !== "OJ"), { region: "1872", period: "2026-12" });
  assert.equal(satuan.status, "beda-satuan");
  const tanpa = compareCatalogToProject(p, "C-U", observations, { region: "9999", period: "2026-12" });
  assert.equal(tanpa.status, "tanpa-observasi");
  const kosong = compareCatalogToProject({ ...p, customResources: [{ id: "C-U", kind: "upah", name: "Pekerja", unit: "OH", price: 0 }] }, "C-U", observations, { region: "1872", period: "2026-12" });
  assert.equal(kosong.status, "tanpa-harga-proyek");
});

test("penguncian: ringkasan pin/manual/jejak tanpa menyalin daftar harga", () => {
  const p = project({
    priceOv: { L01: 1, L02: 2 },
    snapshotProyek: { datasetId: "d", versiDatasetDipin: "1", priceBookId: "b", faktorSaatPin: 1, schemaVersion: "1", dikunciPada: "2026-12-18T00:00:00Z", hashSnapshot: "h", hargaEfektif: [{ resourceId: "L01", datasetId: "d", versiDataset: "1", satuan: "OH", hargaDasarSaatPin: 1, faktorSaatPin: 1, hargaEfektif: 1, statusVerifikasiSaatPin: "uji" }] },
    priceTraces: [
      { resourceId: "L01", catalogVersion: "1", unit: "OH", effectiveBefore: null, effectiveAfter: 1, origin: "catalog", replacedOrigin: null, reason: "", decidedAt: "2026-01-01", rowIds: [] },
      { resourceId: "L01", catalogVersion: "1", unit: "OH", effectiveBefore: 1, effectiveAfter: 2, origin: "manual", replacedOrigin: "catalog", reason: "", decidedAt: "2026-01-02", rowIds: [] },
    ],
  });
  assert.deepEqual(lockSummary(p), { pinned: 1, overridden: 2, traced: 1, snapshotAt: "2026-12-18T00:00:00Z", datasetId: "d", versiDataset: "1" });
});

// ---------- penyimpanan lokal ----------

test("penyimpanan riwayat: tulis-baca terverifikasi, gagal dilaporkan bukan sukses palsu", () => {
  const storage = new FakeStorage();
  assert.deepEqual(loadCatalogHistory(storage), { history: emptyCatalogHistory(), errors: [] });
  const h = historyFromCandidate(emptyCatalogHistory(), report(), "2026-12-18T01:00:00.000Z");
  assert.equal(saveCatalogHistory(storage, h).ok, true);
  assert.equal(loadCatalogHistory(storage).history.entries[0].sha256, SHA_A);
  const tersimpan = storage.getItem("tr.pustaka.katalog.riwayat.v1") ?? "";
  assert.doesNotMatch(tersimpan, /paket-sintetis|fileName|path/i, "nama/path berkas tidak ikut tersimpan");

  const corrupt = new FakeStorage();
  corrupt.corruptReadBack = true;
  assert.equal(saveCatalogHistory(corrupt, h).ok, false, "baca-balik tidak cocok = gagal");
  const penuh = new FakeStorage();
  penuh.failWrite = true;
  assert.match(saveCatalogHistory(penuh, h).message, /kuota/);
  assert.equal(saveCatalogHistory(null, h).ok, false);
  assert.equal(clearCatalogHistory(storage).ok, true);
  assert.deepEqual(loadCatalogHistory(storage).history, emptyCatalogHistory());
});

// ---------- rendering UX (SSR statis, tanpa DOM) ----------

test("tampilan: komponen L5 terender pada keadaan kosong maupun berpaket tanpa galat", () => {
  const kosong = renderToStaticMarkup(createElement(PustakaKoneksiVersi, {
    packageId: "", region: "", period: "", status: null, onActivated: () => {},
  }));
  assert.match(kosong, /Koneksi Database/);
  assert.match(kosong, /Cek paket pembaruan/);
  assert.match(kosong, /Riwayat versi lokal/);
  assert.match(kosong, /Tidak ada sinkronisasi diam-diam/);
  assert.match(kosong, /Belum ada riwayat/);

  const berisi = renderToStaticMarkup(createElement(PustakaKoneksiVersi, {
    packageId: "aktual-1872", region: "1872", period: "2026-12", status: status(), onActivated: () => {},
  }));
  assert.match(berisi, /aktual-1872/);
  assert.match(berisi, /2026-12-01/);
  assert.match(berisi, /1 paket · 1 tersedia/);

  const beda = renderToStaticMarkup(createElement(PustakaBedaHarga, { detail: null, region: "", period: "" }));
  assert.match(beda, /penguncian snapshot/);
  assert.match(beda, /Pilih sumber daya di penjelajah/);
});

test("tampilan: rincian OH menampilkan pin snapshot terkunci dan status rentang katalog", () => {
  const prev = projectStore.get();
  const p = project({
    snapshotProyek: {
      datasetId: "d", versiDatasetDipin: "1", priceBookId: "b", faktorSaatPin: 1, schemaVersion: "1",
      dikunciPada: "2026-12-18T00:00:00Z", hashSnapshot: "h",
      hargaEfektif: [{ resourceId: "C-UP", datasetId: "d", versiDataset: "1", satuan: "OH", hargaDasarSaatPin: 1, faktorSaatPin: 1, hargaEfektif: 100_000, statusVerifikasiSaatPin: "uji" }],
    },
    customResources: [{ id: "C-UP", kind: "upah", name: "Pekerja Uji", unit: "OH", price: 1 }],
  });
  projectStore.set({
    ...prev,
    projects: { ...prev.projects, [p.id]: p },
    order: [p.id, ...prev.order.filter((x) => x !== p.id)],
    activeId: p.id,
  });
  try {
    const detail = {
      kind: "resource" as const, id: "C-UP", code: "L.99", resourceKind: "upah", name: "Pekerja Uji", spec: "", unit: "OH",
      sourceLocator: "x",
      source: { id: "S1", name: "Uji", publisher: null, reference: null, publishedOn: null, accessedOn: null, sha256: "c".repeat(64), synthetic: false, complete: true, notes: "" },
      observations: [obs({ id: "O1", unit: "OH", minPrice: 90_000, maxPrice: 110_000 })],
    };
    const html = renderToStaticMarkup(createElement(PustakaBedaHarga, { detail, region: "1872", period: "2026-12" }));
    assert.match(html, /Terkunci snapshot/);
    assert.match(html, /Dalam rentang katalog/);
    assert.match(html, /Rp 100.000/);
    assert.match(html, /Rp 90.000–Rp 110.000/);
  } finally {
    projectStore.set(prev);
  }
});

// ---------- wiring panel ----------

function findNextRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/PustakaHarga.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}

test("wiring: selector lama A10 dipertahankan dan komponen L5 terpasang di panel", () => {
  const root = findNextRoot();
  const panel = readFileSync(join(root, "src/panels/PustakaHarga.tsx"), "utf8");
  for (const marker of [
    'data-act="import-catalog"',
    'aria-label="Paket pustaka"',
    'aria-label="Wilayah pustaka"',
    'aria-label="Periode pustaka"',
    "Impor database harga",
  ]) {
    assert.ok(panel.includes(marker), `selector lama A10 harus tetap ada: ${marker}`);
  }
  assert.match(panel, /<PustakaKoneksiVersi\b/);
  assert.match(panel, /<PustakaBedaHarga\b/);
  const store = readFileSync(join(root, "src/panels/pustakaVersiStore.ts"), "utf8");
  assert.doesNotMatch(store, /fileName|filePath|pickedPath/, "penyimpanan riwayat tidak memuat path/nama berkas");
});
