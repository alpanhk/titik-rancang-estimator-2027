// Q5 · RESOURCE MASTER AND PRICING — peta penerimaan kriteria III-D.
//
// Setiap kasus ber-ID tetap (Q5-01 … Q5-18) dan dipetakan ke butir kriteria Q5
// pada MEGA-COOKING-4.0 III-D. Seluruh data sintetis; tidak ada harga resmi.
// Peta ini TIDAK menyatakan kelulusan produk di luar kriteria yang diuji.
import test from "node:test";
import assert from "node:assert/strict";
import { RES_MAP, priceBook } from "../../src/data/master";
import { defaultInfo, emptyProject } from "../../src/data/sample";
import { ahspCalc, compute } from "../../src/domain/compute";
import {
  applyUniversal, previewUniversal, universalOf,
  type UniversalEntry,
} from "../../src/domain/universalHsd";
import { currentPriceOrigin, previewApply } from "../../src/domain/catalogProject";
import {
  emptyCatalogHistory, matchRestore, mergeHistoryEntries, projectPriceOf, lockSummary, restoreGate,
  type CatalogVersionEntry,
} from "../../src/domain/catalogVersion";
import { previewPriceBookChange, priceNeeds, tracesByResource } from "../../src/domain/priceExplorer";
import { addNode, enableMulti, replaceSheet } from "../../src/domain/multiO";
import {
  daftarSheetMulti, registriHsdBersama, rencanakanHsdBersama, terapkanHsdBersama, validasiLingkunganMulti,
  type IdentitasHsd, type PermintaanHsd,
} from "../../src/domain/multiO3";
import type { Ahsp, Project, Resource, SnapshotProyek, WorkItem } from "../../src/domain/types";
import type { CatalogCandidateReport } from "../../src/adapters/national";
import { sama } from "./map";

const AT = "2026-12-19T00:00:00.000Z";
const AT1 = "2026-12-19T01:00:00.000Z";
const AT2 = "2026-12-19T02:00:00.000Z";

const REF: UniversalEntry[] = [
  { code: "U.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: "L01", ref: "UJI-SE47|bidang:C.3|kode:U.01|hal:1" },
  { code: "U.02", kind: "upah", name: "Mandor", unit: "OH", legacyId: "L07", ref: "UJI-SE47|bidang:C.3|kode:U.02|hal:1" },
  { code: "U.03", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "UJI-SE47|bidang:C.3|kode:U.03|hal:2" },
];
const opts = { refs: REF, at: AT };

function info(over: Partial<Project["info"]> = {}): Project["info"] {
  return { ...defaultInfo("Uji Q5", "Kota Semarang"), overhead: 10, profit: 0, ppn: 0, tahun: 2026, ...over };
}

/** Proyek sintetis: AHSP master, harga langsung, AHSP kustom berkomponen subkon. */
function makeProject(over: Partial<Project> = {}): Project {
  return {
    id: "Q5-PROYEK",
    info: info(),
    items: [
      { id: "row-A", type: "item", level: 1, name: "Persiapan", unit: "m²", qty: 10, ahsp: "T.01" },
      { id: "row-B", type: "item", level: 1, name: "Pekerjaan bebas", unit: "ls", qty: 2, price: 50000 },
      { id: "row-C", type: "item", level: 1, name: "Lantai kerja", unit: "m³", qty: 1, ahsp: "B.01" },
      { id: "row-D", type: "item", level: 1, name: "Subkon plester", unit: "m²", qty: 1, ahsp: "SUB.01" },
    ],
    customResources: [{ id: "SUBKON-1", kind: "upah", name: "Subkon Plester", unit: "m2", price: 25000 }],
    customAhsp: [{ code: "SUB.01", name: "Subkon plester", unit: "m2", comps: [["SUBKON-1", 1]] }],
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    ...over,
  };
}

function pin(resourceId: string, harga: number, satuan = "OH"): SnapshotProyek {
  return {
    datasetId: "UJI", versiDatasetDipin: "UJI-1", priceBookId: "SMG-2026-S2", faktorSaatPin: 1,
    schemaVersion: "6", dikunciPada: AT, hashSnapshot: "catalog-pin:uji",
    hargaEfektif: [{
      resourceId, datasetId: "UJI", versiDataset: "UJI-1", satuan,
      hargaDasarSaatPin: harga, faktorSaatPin: 1, hargaEfektif: harga, statusVerifikasiSaatPin: "uji",
    }],
  };
}

const row = (over: Record<string, unknown> = {}) => ({
  code: "U.01", kind: "upah", name: "Pekerja", unit: "OH", value: 200000,
  sourceId: "tenaga:3939", note: "simulasi", ...over,
});
const doc = (rows: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows, ...over });

// ---------- Q5-01 · identitas sumber daya universal dipertahankan ----------

test("Q5-01 identitas sumber daya universal dipertahankan; nama/satuan mirip tidak digabung", () => {
  const l01 = RES_MAP.get("L01")!;
  sama("Q5-01a", { code: "U.01", ref: REF[0].ref }, universalOf(l01, REF));
  // ID master sama tetapi nama berbeda = dikarantina, bukan dipetakan diam-diam.
  sama("Q5-01b", null, universalOf({ id: "L01", kind: "upah", name: "Mandor", unit: "OH", price: 1 }, REF));
  // Nama sama tetapi satuan berbeda (OH ≠ OJ) = identitas berbeda.
  sama("Q5-01c", null, universalOf({ id: "X", kind: "upah", name: "Pekerja", unit: "OJ", price: 1 }, REF));
  // Nama sama tetapi jenis berbeda = identitas berbeda.
  sama("Q5-01d", null, universalOf({ id: "X", kind: "bahan", name: "Pekerja", unit: "OH", price: 1 }, REF));
  sama("Q5-01e", { code: "U.03", ref: REF[2].ref }, universalOf(RES_MAP.get("M01")!, REF));
});

// ---------- Q5-02 · AHSP / HSPK ----------

test("Q5-02 AHSP: harga satuan pekerjaan (HSPK) = komponen + OHP, per jenis benar", () => {
  const p = makeProject();
  const t01 = ahspCalc("T.01", 10, undefined, p)!;
  // T.01 = L01 0,05 × 110.000 + L07 0,005 × 165.000 = 6.325; OHP 10% = 632,5.
  sama("Q5-02a", 6325, t01.direct);
  sama("Q5-02b", 632.5, t01.ohp);
  sama("Q5-02c", 6957.5, t01.total);
  sama("Q5-02d", 6957.5, compute(p).byId.get("row-A")!.price, 1e-9);
  const b01 = ahspCalc("B.01", 10, undefined, p)!;
  sama("Q5-02e", 173000, b01.upah);
  sama("Q5-02f", 776050, b01.bahan);
  sama("Q5-02g", 17500, b01.alat);
  sama("Q5-02h", b01.upah + b01.bahan + b01.alat, b01.direct);
  sama("Q5-02i", 1063205, b01.total);
});

// ---------- Q5-03 · HSD ----------

test("Q5-03 HSD: pratinjau → terapkan memperbarui SEMUA AHSP/RAB terkait, bukan cache lama", () => {
  const p = makeProject();
  const pv = previewUniversal(p, doc([row()]), opts);
  sama("Q5-03a", [], pv.errors);
  sama("Q5-03b", 1260280, pv.totalBefore);
  sama("Q5-03c", 1428580, pv.totalAfter);
  const p2 = applyUniversal(p, doc([row()]), opts);
  assert.notEqual(p2, p);
  sama("Q5-03d", 200000, p2.priceOv?.L01);
  sama("Q5-03e", 1, p2.revision);
  sama("Q5-03f", 119075, compute(p2).byId.get("row-A")!.total);
  sama("Q5-03g", 1182005, compute(p2).byId.get("row-C")!.total, 1e-9);
  sama("Q5-03h", 27500, compute(p2).byId.get("row-D")!.total);
  sama("Q5-03i", 1260280, compute(p).total, 1e-9); // cache proyek lama tidak bocor
  sama("Q5-03j", 200000, pv.rows[0].after);
  sama("Q5-03k", 110000, pv.rows[0].before);
});

// ---------- Q5-04 · analisis kustom ----------

test("Q5-04 analisis kustom: AHSP proyek dipakai lebih dulu dan komponennya dihitung", () => {
  const p = makeProject();
  const calc = ahspCalc("SUB.01", 10, undefined, p)!;
  sama("Q5-04a", 25000, calc.direct);
  sama("Q5-04b", 27500, calc.total);
  sama("Q5-04c", ["SUBKON-1"], calc.lines.map((l) => l.r.id));
  sama("Q5-04d", 27500, compute(p).byId.get("row-D")!.price);
});

// ---------- Q5-05 · harga langsung & pekerjaan tanpa AHSP ----------

test("Q5-05 harga langsung: pekerjaan tanpa AHSP tetap valid dengan harga; tanpa harga dilaporkan", () => {
  const p = makeProject();
  const c = compute(p);
  const direct = c.byId.get("row-B")!;
  sama("Q5-05a", 50000, direct.price);
  sama("Q5-05b", 100000, direct.total);
  sama("Q5-05c", "langsung", direct.src);
  sama("Q5-05d", 0, direct.issues.filter((i) => i.sev === "error").length);
  sama("Q5-05e", [], priceNeeds(p).map((n) => n.key));

  const kosong = makeProject({ items: [{ id: "row-X", type: "item", level: 1, name: "Tanpa harga", unit: "ls", qty: 1 }] });
  const kc = compute(kosong);
  sama("Q5-05f", 1, kc.issues.filter((i) => i.sev === "error").length);
  sama("Q5-05g", 0, kc.total);
  sama("Q5-05h", ["langsung:ls"], priceNeeds(kosong).map((n) => n.key));
});

// ---------- Q5-06 · bahan/upah/alat + subkon ----------

test("Q5-06 jenis sumber daya: bahan, upah, alat terpisah; subkon dimodelkan sebagai sumber daya proyek", () => {
  const p = makeProject();
  const calc = ahspCalc("B.01", 0, undefined, p)!;
  sama("Q5-06a", true, calc.upah > 0);
  sama("Q5-06b", true, calc.bahan > 0);
  sama("Q5-06c", true, calc.alat > 0);
  // Subkon bukan jenis tersendiri di Resource (upah/bahan/alat); ia sumber daya
  // proyek dengan nama dan satuan sendiri yang masuk kategori upah.
  const sub = ahspCalc("SUB.01", 0, undefined, p)!;
  sama("Q5-06d", 25000, sub.upah);
  sama("Q5-06e", 0, sub.bahan + sub.alat);
  sama("Q5-06f", "Subkon Plester", p.customResources![0].name);
  sama("Q5-06g", "m2", p.customResources![0].unit);
});

// ---------- Q5-07 · harga wilayah ----------

test("Q5-07 harga wilayah: faktor buku harga berlaku pada master, bukan pada harga langsung", () => {
  const p = makeProject({ info: info({ priceBookId: "JKT-2026-S2" }) });
  sama("Q5-07a", 1.13, priceBook("JKT-2026-S2").factor);
  const calc = ahspCalc("T.01", 10, undefined, p)!;
  sama("Q5-07b", 7147.25, calc.direct);
  sama("Q5-07c", 7861.975, calc.total);
  sama("Q5-07d", 50000, compute(p).byId.get("row-B")!.price); // harga langsung independen wilayah
  // Dokumen HSD dari wilayah lain ditolak untuk proyek Semarang.
  const pv = previewUniversal(makeProject(), doc([row()], { area: "Kota Jakarta" }), opts);
  sama("Q5-07e", true, pv.errors.some((e) => e.includes("Area")));
  sama("Q5-07f", [], previewUniversal(makeProject(), doc([row()], { area: "Kota Semarang" }), opts).errors);
});

// ---------- Q5-08 · harga berbasis periode ----------

test("Q5-08 harga periode: dokumen HSD bertentangan dengan tahun proyek/buku ditolak", () => {
  const p = makeProject();
  const salah = previewUniversal(p, doc([row()], { period: "2025" }), opts);
  sama("Q5-08a", true, salah.errors.some((e) => e.includes("2025")));
  sama("Q5-08b", p, applyUniversal(p, doc([row()], { period: "2025" }), opts));
  sama("Q5-08c", [], previewUniversal(p, doc([row()], { period: "Semester II 2026" }), opts).errors);
  // Periode berbeda disimpan di jejak, bukan dianggap sama.
  const p2 = applyUniversal(p, doc([row()], { period: "Semester II 2026" }), opts);
  sama("Q5-08d", "Semester II 2026", p2.priceTraces?.[0].period);
});

// ---------- Q5-09 · override manual ----------

test("Q5-09 override manual: manual > pin > master dan tidak ditimpa HSD tanpa pilihan eksplisit", () => {
  const pBoth = makeProject({ priceOv: { L01: 150000 }, snapshotProyek: pin("L01", 130000) });
  sama("Q5-09a", { origin: "manual", effective: 150000 }, currentPriceOrigin(pBoth, "L01"));
  const pPin = makeProject({ snapshotProyek: pin("L01", 130000) });
  sama("Q5-09b", { origin: "pin", effective: 130000 }, currentPriceOrigin(pPin, "L01"));
  sama("Q5-09c", { origin: "catalog", effective: 110000 }, currentPriceOrigin(makeProject(), "L01"));
  // Pin diperiksa lebih dulu walau harga manual sedang menutupinya: buka pin dulu.
  const pvBoth = previewUniversal(pBoth, doc([row()]), opts);
  sama("Q5-09d", true, pvBoth.errors.some((e) => e.includes("terkunci pin")));

  const pManual = makeProject({ priceOv: { L01: 150000 } });
  const pv = previewUniversal(pManual, doc([row()]), opts);
  sama("Q5-09e", true, pv.errors.some((e) => e.includes("harga manual")));
  sama("Q5-09f", pManual, applyUniversal(pManual, doc([row()]), opts));
  // Harga yang sama bukan konflik: tidak ada perubahan, proyek sama.
  const samaHarga = previewUniversal(pManual, doc([row({ value: 150000 })]), opts);
  sama("Q5-09g", [], samaHarga.errors);
  sama("Q5-09h", pManual, applyUniversal(pManual, doc([row({ value: 150000 })]), opts));
});

// ---------- Q5-10 · harga terkunci (pin) ----------

test("Q5-10 harga terkunci: pin menutupi HSD dan tidak dilewati; nilai pin sama = tanpa perubahan", () => {
  const pinned = makeProject({ snapshotProyek: pin("L01", 130000) });
  const pv = previewUniversal(pinned, doc([row()]), opts);
  sama("Q5-10a", true, pv.errors.some((e) => e.includes("terkunci pin")));
  sama("Q5-10b", pinned, applyUniversal(pinned, doc([row()]), opts));
  const same = previewUniversal(pinned, doc([row({ value: 130000 })]), opts);
  sama("Q5-10c", [], same.errors);
  sama("Q5-10d", pinned, applyUniversal(pinned, doc([row({ value: 130000 })]), opts));
  // Pin L01 130.000: T.01 = 0,05 × 130.000 + 825 = 7.325; +10% = 8.057,5.
  sama("Q5-10e", 8057.5, compute(pinned).byId.get("row-A")!.price);
});

// ---------- Q5-11 · pratinjau dampak harga ----------

test("Q5-11 pratinjau dampak: murni, sebelum/sesudah dihitung, cakupan di luar pilihan dilaporkan", () => {
  const p = makeProject();
  const beku = JSON.stringify(p);
  const pv = previewUniversal(p, doc([row()]), opts);
  sama("Q5-11a", beku, JSON.stringify(p));
  sama("Q5-11b", compute(p).total, pv.totalBefore);
  sama("Q5-11c", compute({ ...p, priceOv: { L01: 200000 } }).total, pv.totalAfter);

  const pb = previewPriceBookChange(p, "JKT-2026-S2");
  sama("Q5-11d", compute(p).total, pb.before);
  sama("Q5-11e", compute({ ...p, info: { ...p.info, priceBookId: "JKT-2026-S2" } }).total, pb.after);
  sama("Q5-11f", 0, pb.overridden);

  const cs = previewApply(p, ["row-A"], [{
    resourceId: "L01", rowIds: ["row-A"], effective: 120000, unit: "OH", name: "Pekerja", kind: "upah", origin: "catalog",
  }], { catalogVersion: "UJI-1", now: AT });
  sama("Q5-11g", 1260280, cs.before);
  sama("Q5-11h", 1278980, cs.after);
  sama("Q5-11i", ["row-C"], cs.outOfScopeRowIds);
  sama("Q5-11j", beku, JSON.stringify(p));
});

// ---------- Q5-12 · pemulihan harga (riwayat katalog) ----------

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const counts = { resources: 1, observations: 1, regions: 1, analyses: 1, analysis_components: 1, sources: 1 };

function history(): CatalogVersionEntry[] {
  return mergeHistoryEntries(emptyCatalogHistory(), [{
    packageId: "TR-PKG", version: "2026.1", sha256: SHA_A, regions: ["3374"], periods: ["2026"],
    counts, synthetic: true, recordedAt: "2026-01-01T00:00:00.000Z", source: "aktivasi",
  }]).entries;
}

function report(over: Partial<CatalogCandidateReport> = {}): CatalogCandidateReport {
  return {
    fileName: "kandidat.trpk", bytes: 1024, sha256: SHA_A, hashCocok: true,
    packageId: "TR-PKG", version: "2026.1", synthetic: true, counts,
    duplikatObservasi: 0, barisUnitKosong: 0, layakAktif: true, alasan: [],
    ...over,
  };
}

test("Q5-12 pemulihan harga: SHA cocok boleh; identitas saja butuh pengakuan; paket lain ditolak", () => {
  const h = history();
  const target = h[0];
  const sha = matchRestore({ format: "TR-CATALOG-HISTORY/1", entries: h }, target, report());
  sama("Q5-12a", "sha", sha.level);
  sama("Q5-12b", true, restoreGate(sha, false).allowed);
  const ident = matchRestore({ format: "TR-CATALOG-HISTORY/1", entries: h }, target, report({ sha256: SHA_B }));
  sama("Q5-12c", "identitas", ident.level);
  sama("Q5-12d", false, restoreGate(ident, false).allowed);
  sama("Q5-12e", true, restoreGate(ident, true).allowed);
  const lain = matchRestore({ format: "TR-CATALOG-HISTORY/1", entries: h }, target, report({ packageId: "TR-LAIN" }));
  sama("Q5-12f", "tidak", lain.level);
  sama("Q5-12g", false, restoreGate(lain, true).allowed);
});

// ---------- Q5-13 · validasi impor ----------

test("Q5-13 validasi impor: dokumen tidak sah ditolak utuh tanpa mutasi", () => {
  const p = makeProject();
  const buruk = [
    "{bukan json",
    JSON.stringify({ format: "TR-HSD/2", area: "3374", period: "2026", rows: [row()] }),
    JSON.stringify({ format: "TR-HSD/1", area: "", period: "", rows: [] }),
    doc([row({ value: 0 })]),
    doc([row({ value: -5 })]),
    doc([row({ value: "200000" })]),
    doc([row({ value: null })]),
    doc([row({ sourceId: "" })]),
    doc([row({ code: "U.99" })]),
    doc([row({ unit: "OJ" })]),
    doc([row({ name: "Semen Putih" })]),
  ];
  buruk.forEach((text, i) => {
    const pv = previewUniversal(p, text, opts);
    assert.ok(pv.errors.length > 0, `kasus #${i + 1} harus ditolak: ${text.slice(0, 60)}`);
    assert.equal(applyUniversal(p, text, opts), p, `kasus #${i + 1} tidak boleh mengubah proyek`);
  });
  sama("Q5-13a", buruk.length, 11);
  sama("Q5-13b", p.priceOv, undefined);
});

// ---------- Q5-14 · riwayat harga ----------

test("Q5-14 riwayat harga: setiap transaksi menambah jejak; bukti terbaru & kunci terbaca", () => {
  const p1 = applyUniversal(makeProject(), doc([row({ value: 200000 })]), { ...opts, at: AT1 });
  const p2 = applyUniversal(p1, doc([row({ value: 230000 })]), { ...opts, at: AT2 });
  sama("Q5-14a", 2, p2.priceTraces?.length);
  const ev = tracesByResource(p2);
  sama("Q5-14b", 1, ev.length);
  sama("Q5-14c", 230000, ev[0].latest.effectiveAfter);
  sama("Q5-14d", [230000, 200000], ev[0].traces.map((t) => t.effectiveAfter));
  const ref = projectPriceOf(p2, "L01");
  sama("Q5-14e", "manual", ref.origin);
  sama("Q5-14f", "manual", ref.lock);
  sama("Q5-14g", { pinned: 0, overridden: 1, traced: 1, snapshotAt: null, datasetId: null, versiDataset: null }, lockSummary(p2));
  // Waktu jejak sama: konvensi proyek adalah urutan daftar (jejak ditulis berurutan,
  // yang terakhir = terbaru), bukan urutan pemindaian timestamp.
  const tie: Project = {
    ...makeProject({ priceOv: { L01: 230000 } }),
    priceTraces: [
      { resourceId: "L01", catalogVersion: "X", unit: "OH", effectiveBefore: 110000, effectiveAfter: 200000, origin: "catalog", replacedOrigin: "catalog", reason: "lama", decidedAt: AT1, rowIds: [] },
      { resourceId: "L01", catalogVersion: "X", unit: "OH", effectiveBefore: 200000, effectiveAfter: 230000, origin: "manual", replacedOrigin: "catalog", reason: "baru", decidedAt: AT1, rowIds: [] },
    ],
  };
  sama("Q5-14h", 230000, tracesByResource(tie)[0].latest.effectiveAfter);
  sama("Q5-14i", "manual", projectPriceOf(tie, "L01").origin);
});

// ---------- Q5-15 · HSD bersama memperbarui AHSP/RAB yang benar-benar terkait ----------

const RES_PEKERJA = "TRDB:1801:tenaga:3939";
const RES_SEMEN = "TRDB:1801:bahan:100";
const RES_MANDOR = "TRDB:1801:tenaga:3934";

const SUMBER: Resource[] = [
  { id: RES_PEKERJA, kind: "upah", name: "Pekerja", unit: "OH", price: 150000 },
  { id: RES_SEMEN, kind: "bahan", name: "Semen Portland", unit: "kg", price: 2000 },
  { id: RES_MANDOR, kind: "upah", name: "Mandor", unit: "OH", price: 165000 },
];
const ANALISIS: Ahsp[] = [
  { code: "UJI.A", name: "Pasangan uji A", unit: "m2", comps: [[RES_PEKERJA, 0.5], [RES_SEMEN, 2]] },
  { code: "UJI.B", name: "Pasangan uji B", unit: "m3", comps: [[RES_PEKERJA, 0.25], [RES_MANDOR, 0.1]] },
];
const ITEM: WorkItem[] = [
  { id: "I1", level: 0, type: "item", name: "Item A", unit: "m2", qty: 10, ahsp: "UJI.A" },
  { id: "I2", level: 0, type: "item", name: "Item B", unit: "m3", qty: 4, ahsp: "UJI.B" },
  { id: "I3", level: 0, type: "item", name: "Item lain", unit: "unit", qty: 1, ahsp: "T.01" },
];

function isiSheet(items: WorkItem[] = ITEM, extra: Partial<Project> = {}): Project {
  return {
    ...emptyProject("P-MULTI", "Proyek Multi Uji", "Lampung", false),
    info: { ...defaultInfo("Proyek Multi Uji", "Lampung"), overhead: 0, profit: 0, ppn: 0, tahun: 2026 },
    items,
    customResources: SUMBER.map((r) => ({ ...r })),
    customAhsp: ANALISIS.map((a) => ({ ...a })),
    ...extra,
  };
}

/** Proyek multi: RAB aktif (akar) + 2 lokasi, 2 gedung, 4 sheet. */
function bangunMulti(): Project {
  let p: Project = isiSheet();
  p = enableMulti(p, "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "R1", parentId: "G1", kind: "rab", name: "Struktur" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Arsitektur" });
  p = addNode(p, { id: "G2", parentId: "L1", kind: "gedung", name: "Gedung Kelas" });
  p = addNode(p, { id: "R3", parentId: "G2", kind: "rab", name: "MEP" });
  p = addNode(p, { id: "L2", parentId: null, kind: "lokasi", name: "Lampung Tengah", area: "1802" });
  p = addNode(p, { id: "R4", parentId: "L2", kind: "rab", name: "Biaya Umum" });
  for (const id of ["R1", "R2", "R3", "R4"]) p = replaceSheet(p, id, isiSheet());
  return p;
}

const IDENT = (over: Partial<IdentitasHsd> = {}): IdentitasHsd => ({
  wilayah: "1801", kode: "L.01", nama: "Pekerja", jenis: "upah", satuan: "OH",
  sumberId: "tenaga:3939", resourceId: RES_PEKERJA, periode: "2026", ...over,
});
const MINTA = (over: Partial<PermintaanHsd> = {}): PermintaanHsd => ({
  identitas: IDENT(), harga: 200000, lingkup: { jenis: "proyek" }, at: AT, ...over,
});
const sheetById = (p: Project, id: string) => daftarSheetMulti(p).find((s) => s.nodeId === id)!.project!;

test("Q5-15 HSD bersama: satu harga memperbarui setiap AHSP/RAB terkait di semua sheet", () => {
  const p = bangunMulti();
  const pr = rencanakanHsdBersama(p, MINTA());
  sama("Q5-15a", [], pr.galat);
  sama("Q5-15b", 5, pr.daftar.length);
  sama("Q5-15c", 1500000, pr.proyek.delta);
  const h = terapkanHsdBersama(p, pr);
  sama("Q5-15d", true, h.ok);
  sama("Q5-15e", [], validasiLingkunganMulti(h.project));
  for (const s of daftarSheetMulti(h.project)) {
    sama(`Q5-15f:${s.nodeId}`, 200000, s.project?.priceOv?.[RES_PEKERJA]);
    sama(`Q5-15g:${s.nodeId}`, 300000, compute(s.project!).total - compute(isiSheet()).total);
    sama(`Q5-15h:${s.nodeId}`, compute(isiSheet()).byId.get("I3")!.price, compute(s.project!).byId.get("I3")!.price);
  }
  const reg = registriHsdBersama(h.project);
  sama("Q5-15i", 1, reg.length);
  sama("Q5-15j", 200000, reg[0].harga);
  sama("Q5-15k", "proyek", reg[0].lingkup.jenis);
});

// ---------- Q5-16 · perlindungan harga independen ----------

test("Q5-16 perlindungan harga independen: manual butuh konfirmasi terpisah; pin tidak pernah dilewati", () => {
  const p = bangunMulti();
  const manual = replaceSheet(p, "R1", isiSheet(ITEM, { priceOv: { [RES_PEKERJA]: 175000 } }));
  const pr = rencanakanHsdBersama(manual, MINTA());
  const status = (r: typeof pr, id: string) => r.daftar.find((d) => d.nodeId === id)!.status;
  sama("Q5-16a", "manual-tertahan", status(pr, "R1"));
  sama("Q5-16b", 4, pr.daftar.filter((d) => d.status === "berubah").length);
  sama("Q5-16c", false, pr.bisaTerapkan);
  const tolak = terapkanHsdBersama(manual, pr);
  sama("Q5-16d", false, tolak.ok);
  // Konfirmasi manual harus tercermin pada pratinjau SEGAR (UI menghitung ulang saat centang).
  const prIzin = rencanakanHsdBersama(manual, MINTA({ izinkanManual: true }));
  const h = terapkanHsdBersama(manual, prIzin);
  sama("Q5-16e", true, h.ok);
  sama("Q5-16f", 200000, sheetById(h.project, "R1").priceOv?.[RES_PEKERJA]);
  // Tanpa konfirmasi, penerapan tidak pernah menyentuh sheet manual.
  sama("Q5-16g", 175000, sheetById(tolak.project, "R1").priceOv?.[RES_PEKERJA]);
  sama("Q5-16l", 1, h.manualDiganti);

  const pinned = replaceSheet(p, "R2", isiSheet(ITEM, { snapshotProyek: pin(RES_PEKERJA, 160000) }));
  const prPin = rencanakanHsdBersama(pinned, MINTA());
  sama("Q5-16h", "pin", status(prPin, "R2"));
  const hPin = terapkanHsdBersama(pinned, prPin);
  sama("Q5-16i", true, hPin.ok);
  sama("Q5-16j", 160000, sheetById(hPin.project, "R2").snapshotProyek?.hargaEfektif[0].hargaEfektif);
  sama("Q5-16k", undefined, sheetById(hPin.project, "R2").priceOv?.[RES_PEKERJA]);
});

// ---------- Q5-17 · nama mirip, spesifikasi/satuan berbeda ----------

test("Q5-17 nama mirip tidak pernah digabung: spesifikasi dan satuan katalog dibandingkan eksplisit", () => {
  const p = makeProject();
  // Nama sama, satuan beda: keputusan katalog ditolak.
  const satuan = previewApply(p, ["row-C"], [{
    resourceId: "M01", rowIds: ["row-C"], effective: 2000, unit: "ton", name: "Semen Portland", kind: "bahan", origin: "catalog",
  }], { catalogVersion: "UJI-1", now: AT, resources: [{ id: "M01", name: "Semen Portland", unit: "kg", kind: "bahan", spec: "50 kg" }] });
  sama("Q5-17a", "blocked", satuan.decisions[0].state);
  sama("Q5-17b", true, /satuan/i.test(satuan.decisions[0].reason));
  // Spesifikasi eksplisit berbeda dari metadata katalog: ditolak.
  const spec = previewApply(p, ["row-C"], [{
    resourceId: "M01", rowIds: ["row-C"], effective: 2000, unit: "kg", name: "Semen Portland", kind: "bahan", origin: "catalog", spec: "1 ton",
  }], { catalogVersion: "UJI-1", now: AT, resources: [{ id: "M01", name: "Semen Portland", unit: "kg", kind: "bahan", spec: "50 kg" }] });
  sama("Q5-17c", "blocked", spec.decisions[0].state);
  sama("Q5-17d", true, /spesifikasi/i.test(spec.decisions[0].reason));
  // Spesifikasi cocok: siap.
  const ok = previewApply(p, ["row-C"], [{
    resourceId: "M01", rowIds: ["row-C"], effective: 2000, unit: "kg", name: "Semen Portland", kind: "bahan", origin: "catalog", spec: "50 kg",
  }], { catalogVersion: "UJI-1", now: AT, resources: [{ id: "M01", name: "Semen Portland", unit: "kg", kind: "bahan", spec: "50 kg" }] });
  sama("Q5-17e", "ready", ok.decisions[0].state);
  // Jenis berbeda (upah vs bahan) pada ID yang sama: ditolak.
  const jenis = previewApply(p, ["row-C"], [{
    resourceId: "M01", rowIds: ["row-C"], effective: 2000, unit: "kg", name: "Semen Portland", kind: "upah", origin: "catalog",
  }], { catalogVersion: "UJI-1", now: AT });
  sama("Q5-17f", "blocked", jenis.decisions[0].state);
});

// ---------- Q5-18 · kontrak impor bersih untuk data produksi ----------

test("Q5-18 kontrak impor: medan masa depan diabaikan, format/identitas wajib tidak dilonggarkan", () => {
  const p = makeProject();
  const masaDepan = JSON.stringify({
    format: "TR-HSD/1", area: "3374", period: "2026", catatanVersi: "TR-HSD/1.1",
    rows: [{ ...row(), extra: "medan baru" }],
  });
  const pv = previewUniversal(p, masaDepan, opts);
  sama("Q5-18a", [], pv.errors);
  sama("Q5-18b", 200000, applyUniversal(p, masaDepan, opts).priceOv?.L01);
  // Tanpa sourceId / format salah / baris bukan objek: tetap ditolak.
  const wajib = [
    JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows: [{ ...row(), sourceId: "" }] }),
    JSON.stringify({ format: "", area: "3374", period: "2026", rows: [row()] }),
    JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows: ["bukan objek"] }),
  ];
  wajib.forEach((text, i) => {
    assert.ok(previewUniversal(p, text, opts).errors.length > 0, `wajib #${i + 1}`);
    assert.equal(applyUniversal(p, text, opts), p);
  });
  sama("Q5-18c", 3, wajib.length);
});
