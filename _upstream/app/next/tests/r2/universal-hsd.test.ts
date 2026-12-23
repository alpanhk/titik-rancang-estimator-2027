// A3 · mesin harga universal TR-HSD/1 untuk Estimator.
// Referensi universal adalah data A1 (ahspUniversal.json); selama JSON itu belum
// tersedia, tes memakai fixture sintetis lewat parameter refs/opts (bukan menulis JSON A1).
import test from "node:test";
import assert from "node:assert/strict";
import { RES_MAP } from "../../src/data/master";
import ahspUniversalJson from "../../src/data/ahspUniversal.json";
import { compute, summarize } from "../../src/domain/compute";
import { applyApproved, previewApply, type PriceDecisionInput } from "../../src/domain/catalogProject";
import { computeCanonical } from "../../src/domain/n3canonical";
import { buildNextComputeRequest } from "../../src/domain/nextRequest";
import {
  applyUniversal,
  getUniversalReference,
  previewUniversal,
  setUniversalReference,
  universalOf,
  type UniversalEntry,
  type UniversalPreview,
} from "../../src/domain/universalHsd";
import type { Project, Resource, SnapshotProyek } from "../../src/domain/types";

const REF: UniversalEntry[] = [
  { code: "U.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: "L01", ref: "UJI-SE47|bidang:C.3|kode:U.01|hal:1" },
  { code: "U.02", kind: "upah", name: "Mandor", unit: "OH", legacyId: "L07", ref: "UJI-SE47|bidang:C.3|kode:U.02|hal:1" },
  { code: "U.03", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "UJI-SE47|bidang:C.3|kode:U.03|hal:2" },
  { code: "U.04", kind: "alat", name: "Stamper", unit: "jam", legacyId: "E03", ref: "UJI-SE47|bidang:C.3|kode:U.04|hal:3" },
];

const AT = "2026-12-18T00:00:00.000Z";

function makeProject(opts: {
  priceOv?: Record<string, number>;
  customResources?: Resource[];
  snapshotProyek?: SnapshotProyek;
  items?: Project["items"];
  revision?: number;
  info?: Partial<Project["info"]>;
} = {}): Project {
  return {
    id: "R2-UNIVERSAL",
    info: {
      name: "Uji universal", lokasi: "", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 2, minggu: 0, luas: 0, lantai: 1, ...(opts.info ?? {}),
    },
    items: opts.items ?? [
      { id: "row-1", type: "item", level: 1, name: "Persiapan", unit: "m²", qty: 10, ahsp: "T.01" },
      { id: "row-2", type: "item", level: 1, name: "Galian", unit: "m³", qty: 2, ahsp: "T.04" },
    ],
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    ...(opts.priceOv ? { priceOv: opts.priceOv } : {}),
    ...(opts.customResources ? { customResources: opts.customResources } : {}),
    ...(opts.snapshotProyek ? { snapshotProyek: opts.snapshotProyek } : {}),
    ...(opts.revision !== undefined ? { revision: opts.revision } : {}),
  };
}

function pin(resourceId: string, harga: number): SnapshotProyek {
  return {
    datasetId: "UJI", versiDatasetDipin: "UJI-1", priceBookId: "SMG-2026-S2", faktorSaatPin: 1,
    schemaVersion: "6",
    hargaEfektif: [{
      resourceId, datasetId: "UJI", versiDataset: "UJI-1", satuan: "OH",
      hargaDasarSaatPin: harga, faktorSaatPin: 1, hargaEfektif: harga, statusVerifikasiSaatPin: "uji",
    }],
    dikunciPada: "2026-12-18", hashSnapshot: "catalog-pin:uji",
  };
}

const row = (over: Record<string, unknown> = {}) => ({
  code: "U.01", kind: "upah", name: "Pekerja", unit: "OH", value: 200000,
  sourceId: "tenaga:3939", note: "simulasi", ...over,
});

const doc = (rows: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows, ...over });

const hasError = (pv: UniversalPreview, fragment: string) =>
  assert.ok(pv.errors.some((e) => e.includes(fragment)), `tidak ada galat memuat "${fragment}": ${pv.errors.join(" | ")}`);

const opts = { refs: REF, at: AT };

// ---------- universalOf ----------

test("universalOf: identitas master persis (jenis+satuan+nama) memakai legacyId", () => {
  const l01 = RES_MAP.get("L01")!;
  assert.deepEqual(universalOf(l01, REF), { code: "U.01", ref: REF[0].ref });
  assert.deepEqual(universalOf({ id: "CUSTOM-PK", kind: "upah", name: "Pekerja", unit: "OH", price: 1 }, REF), { code: "U.01", ref: REF[0].ref });
});

test("universalOf: ID master dengan identitas berbeda dikarantina; satuan OJ tidak memakai entri OH", () => {
  const mandorAtL01: Resource = { id: "L01", kind: "upah", name: "Mandor", unit: "OH", price: 165000 };
  assert.equal(universalOf(mandorAtL01, REF), null, "L01 bernama Mandor tidak boleh menjadi L.04");
  const mandorAtL04: Resource = { id: "L04", kind: "upah", name: "Mandor", unit: "OH", price: 165000 };
  assert.equal(universalOf(mandorAtL04, REF), null, "L04 adalah Tukang besi; nama Mandor tidak boleh menang");
  const besi: UniversalEntry = { code: "U.06", kind: "upah", name: "Tukang besi", unit: "OH", legacyId: "L04", ref: "UJI-SE47|bidang:C.3|kode:U.06|hal:1" };
  assert.equal(universalOf(RES_MAP.get("L04")!, [besi])?.code, "U.06", "L04 Tukang besi yang sah tetap dipetakan");
  assert.equal(universalOf({ id: "X", kind: "upah", name: "Pekerja", unit: "OJ", price: 1 }, REF), null);
});

test("universalOf: beda kapitalisasi dan m3=m³ diterima; OH/OJ dan titik kode tetap dibedakan", () => {
  const refs: UniversalEntry[] = [
    { code: "U.10", kind: "bahan", name: "Pasir Beton", unit: "m3", legacyId: "M02", ref: "uji" },
    { code: "U.11", kind: "upah", name: "Tukang Aluminium", unit: "OH", legacyId: "L10", ref: "uji" },
    { code: "L.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: "L01", ref: "uji" },
  ];
  assert.equal(universalOf(RES_MAP.get("M02")!, refs)?.code, "U.10", "Pasir Beton m3 = m³");
  assert.equal(universalOf(RES_MAP.get("L10")!, refs)?.code, "U.11", "kapitalisasi nama tidak membedakan");
  assert.equal(universalOf({ id: "X", kind: "upah", name: "Pekerja", unit: "OJ", price: 1 }, refs), null, "OH bukan OJ");
  // Kode dokumen tanpa titik tidak cocok dengan kode referensi bertitik.
  const p = makeProject();
  const pv = previewUniversal(p, doc([row({ code: "L01", name: "Pekerja" })]), { refs, at: AT });
  hasError(pv, "belum dipetakan");
});

test("universalOf: entri dengan legacyId yang bertentangan dikarantina, identitas ganda menjadi null", () => {
  const contradiction: UniversalEntry[] = [{ code: "X.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: "L04", ref: "uji" }];
  assert.equal(universalOf(RES_MAP.get("L01")!, contradiction), null);
  const duplicate: UniversalEntry[] = [REF[0], { ...REF[0], code: "U.99" }];
  assert.equal(universalOf(RES_MAP.get("L01")!, duplicate), null);
});

// ---------- preview / apply ----------

test("preview: membaca TR-HSD/1, menampilkan sebelum→sesudah dan total RAB", () => {
  const p = makeProject();
  const snap = JSON.stringify(p);
  const pv = previewUniversal(p, doc([row()]), opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.area, "3374");
  assert.equal(pv.period, "2026");
  assert.equal(pv.rows.length, 1);
  assert.deepEqual(pv.rows[0], {
    id: "L01", code: "U.01", name: "Pekerja", unit: "OH",
    before: 110000, after: 200000, note: "simulasi", sourceId: "tenaga:3939",
  });
  assert.equal(pv.totalBefore, 236500);
  assert.equal(pv.totalAfter, 416500);
  assert.equal(JSON.stringify(p), snap, "preview tidak boleh memutasi proyek");
});

test("apply: menulis priceOv, revisi +1, jejak area/periode/sumber dan menghitung ulang SEMUA AHSP", () => {
  const p = makeProject({ revision: 3 });
  const p2 = applyUniversal(p, doc([row()]), opts);
  assert.notEqual(p2, p);
  assert.equal(p.priceOv, undefined, "proyek asal tidak berubah");
  assert.equal(p.revision, 3);
  assert.equal(p2.priceOv?.L01, 200000);
  assert.equal(p2.revision, 4);
  assert.deepEqual(p2.items, p.items);
  assert.equal(p2.priceTraces?.length, 1);
  const t = p2.priceTraces![0];
  assert.equal(t.resourceId, "L01");
  assert.equal(t.region, "3374");
  assert.equal(t.period, "2026");
  assert.equal(t.sourceId, "tenaga:3939");
  assert.equal(t.source, "TR-HSD/1");
  assert.equal(t.sourceLocator, REF[0].ref);
  assert.equal(t.unit, "OH");
  assert.equal(t.effectiveBefore, 110000);
  assert.equal(t.effectiveAfter, 200000);
  assert.equal(t.origin, "manual");
  assert.equal(t.replacedOrigin, "catalog");
  assert.equal(t.decidedAt, AT);
  assert.ok(t.reason.includes("simulasi"));
  assert.deepEqual(t.rowIds.sort(), ["row-1", "row-2"]);

  const before = compute(p);
  const after = compute(p2);
  assert.equal(before.total, 236500);
  assert.equal(after.total, 416500);
  assert.equal(after.byId.get("row-1")!.price, 10825);
  assert.equal(after.byId.get("row-2")!.price, 154125);
  assert.notEqual(after.byId.get("row-1")!.total, before.byId.get("row-1")!.total);
  assert.notEqual(after.byId.get("row-2")!.total, before.byId.get("row-2")!.total);
  assert.equal(summarize(p2).a, 416500);
  assert.equal(summarize(p).a, 236500, "cache proyek lama tidak boleh bocor");
});

test("apply: pembaruan TR-HSD berikutnya pada konteks yang sama diterapkan berulang", () => {
  const p = makeProject();
  const p1 = applyUniversal(p, doc([row({ value: 200000 })]), opts);
  const p2 = applyUniversal(p1, doc([row({ value: 210000 })]), opts);
  const p3 = applyUniversal(p2, doc([row({ value: 230000 })]), opts);
  assert.notEqual(p1, p);
  assert.notEqual(p2, p1);
  assert.notEqual(p3, p2);
  assert.equal(p3.priceOv?.L01, 230000);
  assert.equal(p3.priceTraces?.length, 3);
  const totals = [p, p1, p2, p3].map((x) => compute(x).total);
  assert.ok(totals[1] > totals[0] && totals[2] > totals[1] && totals[3] > totals[2], totals.join(" -> "));
  for (const t of p3.priceTraces!) {
    assert.equal(t.resourceId, "L01", "id asli sumber daya dipertahankan");
    assert.equal(t.origin, "manual");
    assert.equal(t.region, "3374");
    assert.equal(t.period, "2026");
    assert.equal(t.sourceId, "tenaga:3939");
    assert.equal(t.unit, "OH");
    assert.equal(t.source, "TR-HSD/1");
  }
});

test("apply: override manual sesudah impor tidak tertimpa pembaruan TR-HSD", () => {
  const p1 = applyUniversal(makeProject(), doc([row({ value: 200000 })]), opts);
  const manual: Project = { ...p1, priceOv: { ...p1.priceOv, L01: 250000 } };
  const pv = previewUniversal(manual, doc([row({ value: 230000 })]), opts);
  hasError(pv, "manual");
  assert.equal(applyUniversal(manual, doc([row({ value: 230000 })]), opts), manual);
});

test("apply: pembaruan TR-HSD berbeda area/periode/sumber tidak mengganti harga TR-HSD lama", () => {
  const p1 = applyUniversal(makeProject(), doc([row({ value: 200000 })]), opts);
  const otherArea = previewUniversal(p1, doc([row({ value: 230000 })], { area: "3175" }), opts);
  hasError(otherArea, "TR-HSD sebelumnya");
  assert.equal(applyUniversal(p1, doc([row({ value: 230000 })], { area: "3175" }), opts), p1);

  const otherSource = previewUniversal(p1, doc([row({ value: 230000, sourceId: "tenaga:4040" })]), opts);
  hasError(otherSource, "TR-HSD sebelumnya");
  assert.equal(applyUniversal(p1, doc([row({ value: 230000, sourceId: "tenaga:4040" })]), opts), p1);

  const otherPeriod = previewUniversal(p1, doc([row({ value: 230000 })], { period: "Semester I 2026" }), opts);
  hasError(otherPeriod, "TR-HSD sebelumnya");
  assert.equal(applyUniversal(p1, doc([row({ value: 230000 })], { period: "Semester I 2026" }), opts), p1);
});

test("apply: pin yang menutupi sumber daya tetap dilindungi walau ada jejak TR-HSD", () => {
  const p1 = applyUniversal(makeProject(), doc([row({ value: 200000 })]), opts);
  const pinned: Project = { ...p1, snapshotProyek: pin("L01", 150000) };
  const pv = previewUniversal(pinned, doc([row({ value: 230000 })]), opts);
  hasError(pv, "terkunci pin");
  assert.equal(applyUniversal(pinned, doc([row({ value: 230000 })]), opts), pinned);
});

test("apply: harga yang sama = tanpa perubahan (proyek yang sama, tanpa jejak ganda)", () => {
  const p = makeProject({ priceOv: { L01: 200000 } });
  const pv = previewUniversal(p, doc([row()]), opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows[0].before, 200000);
  assert.equal(pv.rows[0].after, 200000);
  assert.equal(applyUniversal(p, doc([row()]), opts), p);
});

test("apply: harga manual lama tidak ditimpa diam-diam", () => {
  const p = makeProject({ priceOv: { L01: 150000 } });
  const pv = previewUniversal(p, doc([row()]), opts);
  hasError(pv, "harga manual");
  assert.equal(applyUniversal(p, doc([row()]), opts), p);
});

test("apply: pin tidak ditimpa diam-diam; nilai pin yang sama boleh (no-op)", () => {
  const pinned = makeProject({ snapshotProyek: pin("L01", 150000) });
  const pv = previewUniversal(pinned, doc([row()]), opts);
  hasError(pv, "terkunci pin");
  assert.equal(applyUniversal(pinned, doc([row()]), opts), pinned);

  const same = previewUniversal(pinned, doc([row({ value: 150000 })]), opts);
  assert.deepEqual(same.errors, []);
  assert.equal(same.rows[0].before, 150000);
  assert.equal(applyUniversal(pinned, doc([row({ value: 150000 })]), opts), pinned);
});

test("apply: duplikat baris identik digabung, duplikat bernilai berbeda ditolak", () => {
  const p = makeProject();
  const merged = previewUniversal(p, doc([row(), row()]), opts);
  assert.deepEqual(merged.errors, []);
  assert.equal(merged.rows.length, 1);
  const conflict = previewUniversal(p, doc([row(), row({ value: 210000 })]), opts);
  hasError(conflict, "konflik");
  assert.equal(applyUniversal(p, doc([row(), row({ value: 210000 })]), opts), p);
});

test("apply: nilai palsu ditolak (nol, negatif, teks, null)", () => {
  const p = makeProject();
  for (const value of [0, -5, "200000", null]) {
    const pv = previewUniversal(p, doc([row({ value })]), opts);
    hasError(pv, "nilai harga");
    assert.equal(applyUniversal(p, doc([row({ value })]), opts), p);
  }
});

test("apply: kode/identitas yang tidak terbukti ditolak tanpa mengarang padanan", () => {
  const p = makeProject();
  const cases: Record<string, unknown>[] = [
    { code: "U.99" },
    { name: "Mandor" },
    { unit: "OJ" },
    { kind: "jasa" },
  ];
  for (const over of cases) {
    const pv = previewUniversal(p, doc([row(over)]), opts);
    assert.ok(pv.errors.length > 0, `seharusnya galat untuk ${JSON.stringify(over)}`);
    assert.equal(applyUniversal(p, doc([row(over)]), opts), p);
  }
});

test("apply: ID custom yang kebetulan sama dengan master tidak dianggap master", () => {
  const p = makeProject({ customResources: [{ id: "L01", kind: "upah", name: "Mandor", unit: "OH", price: 165000 }] });
  // L01 kini berarti Mandor; impor harga Pekerja tidak boleh menimpa L01.
  const pv = previewUniversal(p, doc([row()]), opts);
  hasError(pv, "tidak ada di proyek");
  assert.equal(applyUniversal(p, doc([row()]), opts), p);

  // Mandor OH juga ada di master L07 → identitas ganda, ditolak bukan dipilih diam-diam.
  const pvM = previewUniversal(p, doc([row({ code: "U.02", name: "Mandor", value: 180000 })]), opts);
  hasError(pvM, "ganda");
  assert.equal(applyUniversal(p, doc([row({ code: "U.02", name: "Mandor", value: 180000 })]), opts), p);
});

test("apply: identitas custom yang unik tetap dapat dipetakan ke ID proyeknya", () => {
  const p = makeProject({ customResources: [{ id: "C-MDR", kind: "upah", name: "Mandor Proyek", unit: "OH", price: 170000 }] });
  const refs: UniversalEntry[] = [{ code: "U.05", kind: "upah", name: "Mandor Proyek", unit: "OH", legacyId: null, ref: "UJI-SE47|bidang:C.3|kode:U.05|hal:4" }];
  const pv = previewUniversal(p, doc([row({ code: "U.05", name: "Mandor Proyek", value: 180000 })]), { refs, at: AT });
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows[0].id, "C-MDR");
  assert.equal(pv.rows[0].before, 170000);
  assert.equal(applyUniversal(p, doc([row({ code: "U.05", name: "Mandor Proyek", value: 180000 })]), { refs, at: AT }).priceOv?.["C-MDR"], 180000);
});

test("apply: identitas sumber daya ganda di proyek ditolak sebagai ambigu", () => {
  const p = makeProject({
    customResources: [
      { id: "C-A", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
      { id: "C-B", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 85000 },
    ],
  });
  const refs: UniversalEntry[] = [{ code: "U.09", kind: "upah", name: "Pelaksana Uji", unit: "OH", legacyId: null, ref: "uji" }];
  const pv = previewUniversal(p, doc([row({ code: "U.09", name: "Pelaksana Uji", value: 90000 })]), { refs, at: AT });
  hasError(pv, "ganda");
  assert.equal(applyUniversal(p, doc([row({ code: "U.09", name: "Pelaksana Uji", value: 90000 })]), { refs, at: AT }), p);
});

test("apply: wilayah/periode proyek dihormati bila ada", () => {
  const p = makeProject();
  const wrongYear = previewUniversal(p, doc([row()], { period: "2025" }), opts);
  hasError(wrongYear, "2025");
  assert.equal(applyUniversal(p, doc([row()], { period: "2025" }), opts), p);

  const wrongArea = previewUniversal(p, doc([row()], { area: "Kota Jakarta" }), opts);
  hasError(wrongArea, "Area");
  assert.equal(applyUniversal(p, doc([row()], { area: "Kota Jakarta" }), opts), p);

  const okArea = previewUniversal(p, doc([row()], { area: "Kota Semarang" }), opts);
  assert.deepEqual(okArea.errors, []);
});

test("apply: dokumen rusak ditolak utuh", () => {
  const p = makeProject();
  for (const text of [
    "{bukan json",
    "[]",
    JSON.stringify({ format: "TR-HSD/2", area: "3374", period: "2026", rows: [row()] }),
    JSON.stringify({ format: "TR-HSD/1", area: "", period: "", rows: [] }),
    JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows: [row({ sourceId: "" })] }),
  ]) {
    const pv = previewUniversal(p, text, opts);
    assert.ok(pv.errors.length > 0, `seharusnya galat untuk ${text.slice(0, 40)}`);
    assert.equal(applyUniversal(p, text, opts), p);
  }
});

test("apply: sumber daya yang tidak dipakai AHSP tetap tersimpan tanpa rowIds", () => {
  const p = makeProject();
  const p2 = applyUniversal(p, doc([row({ code: "U.04", kind: "alat", name: "Stamper", unit: "jam", value: 70000 })]), opts);
  assert.equal(p2.priceOv?.E03, 70000);
  assert.deepEqual(p2.priceTraces?.[0].rowIds, []);
  assert.equal(compute(p2).total, compute(p).total);
});

test("apply: mesin kanonis next_compute ikut menghitung ulang (bukan cache revisi lama)", () => {
  const canonicalTotal = (p: Project): number => {
    const { request, builderIssues } = buildNextComputeRequest(p);
    assert.equal(builderIssues.some((i) => i.sev === "error"), false);
    const res = computeCanonical(request);
    if (!res.ok) throw new Error(res.error.message);
    return res.total;
  };
  const p = makeProject();
  const before = canonicalTotal(p);
  const p2 = applyUniversal(p, doc([row()]), opts);
  const after = canonicalTotal(p2);
  assert.ok(after > before, `total kanonis ${after} harus > ${before}`);
  assert.equal(canonicalTotal(p), before, "snapshot proyek lama tetap bernilai lama");
  assert.equal(canonicalTotal(p2), after, "panggilan ulang tidak boleh basi");
});

test("referensi A1 aktual: terpasang, normalisasi sempit diterima, L.01/L.04/L.07 tidak tertukar", () => {
  const errors = setUniversalReference(ahspUniversalJson);
  // Normalisasi terbatas (kapitalisasi nama dan m3/m³) membuat legacyId A1 yang setara
  // diterima; tidak ada entri yang dikarantina dari JSON aktual.
  assert.deepEqual(errors, []);
  const refs = getUniversalReference();
  assert.ok(refs.length > 0);
  assert.equal(universalOf(RES_MAP.get("L01")!, refs)?.code, "L.01", "L01 = Pekerja OH");
  assert.equal(universalOf(RES_MAP.get("L07")!, refs)?.code, "L.04", "L07 = Mandor OH");
  assert.equal(universalOf(RES_MAP.get("L04")!, refs)?.code, "L.02", "L04 = Tukang besi, bukan L.04 (Mandor)");
  // OH dan OJ adalah konteks berbeda: kode boleh sama, tetapi rujukannya berbeda dan
  // dokumen OJ tidak boleh mengenai sumber daya OH di proyek.
  const oh = universalOf(RES_MAP.get("L01")!, refs);
  const oj = universalOf({ id: "L01", kind: "upah", name: "Pekerja", unit: "OJ", price: 1 }, refs);
  assert.notEqual(oj?.ref, oh?.ref);
  const p = makeProject();
  const pvOj = previewUniversal(p, doc([row({ code: "L.01", unit: "OJ" })]), { at: AT });
  hasError(pvOj, "tidak ada di proyek");
  assert.equal(applyUniversal(p, doc([row({ code: "L.01", unit: "OJ" })]), { at: AT }), p);

  const pv = previewUniversal(p, doc([row({ code: "L.01" })]), { at: AT });
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows[0].id, "L01");
  assert.equal(pv.rows[0].before, 110000);
  assert.equal(pv.rows[0].after, 200000);
  setUniversalReference([]);
});

test("previewApply: keputusan L01/L04 bernama Mandor ditolak, bukan menimpa identitas master", () => {
  const p = makeProject();
  for (const [resourceId, rowId] of [["L01", "row-1"], ["L04", "row-2"]] as const) {
    const decision: PriceDecisionInput = {
      resourceId, rowIds: [rowId], state: "ready", effective: 130000,
      origin: "catalog", explicit: true, unit: "OH", name: "Mandor", kind: "upah",
    };
    const cs = previewApply(p, [rowId], [decision], { catalogVersion: "UJI-1" });
    assert.equal(cs.decisions[0].state, "blocked", `${resourceId} bernama Mandor harus ditolak`);
    assert.match(cs.decisions[0].reason ?? "", /Identitas/);
    assert.equal(applyApproved(p, cs).ok, false);
  }
});

test("previewApply: kapitalisasi diterima, OH/OJ tetap dibedakan, identitas master tidak diganti", () => {
  const p = makeProject();
  const cs = previewApply(p, ["row-1"], [{
    resourceId: "L01", rowIds: ["row-1"], effective: 120000,
    origin: "catalog", unit: "oh", name: "pekerja", kind: "upah",
  }], { catalogVersion: "UJI-1" });
  assert.equal(cs.decisions[0].state, "ready", JSON.stringify(cs.decisions[0]));
  const ap = applyApproved(p, cs);
  assert.equal(ap.ok, true);
  if (ap.ok) {
    assert.equal(ap.project.priceOv?.L01, 120000);
    assert.equal(ap.project.customResources?.find((r) => r.id === "L01")?.name, "Pekerja");
    assert.equal(ap.project.customResources?.find((r) => r.id === "L01")?.unit, "OH");
  }
  const oj = previewApply(p, ["row-1"], [{
    resourceId: "L01", rowIds: ["row-1"], effective: 120000,
    origin: "catalog", unit: "OJ", name: "Pekerja", kind: "upah",
  }], { catalogVersion: "UJI-1" });
  assert.equal(oj.decisions[0].state, "blocked");
});

test("previewApply: harga manual tetap dilindungi; explicit tetap menjadi pilihan sadar", () => {
  const p = makeProject({ priceOv: { L01: 150000 } });
  const base: PriceDecisionInput = { resourceId: "L01", rowIds: ["row-1"], effective: 160000, origin: "catalog", unit: "OH", name: "Pekerja" };
  const blocked = previewApply(p, ["row-1"], [base], { catalogVersion: "UJI-1" });
  assert.equal(blocked.complete, false);
  assert.match(blocked.decisions[0].reason ?? "", /manual/i);
  const explicit = previewApply(p, ["row-1"], [{ ...base, explicit: true }], { catalogVersion: "UJI-1" });
  assert.equal(explicit.decisions[0].state, "ready");
});

test("setUniversalReference: validasi masukan dan referensi terpasang dipakai bila refs tidak diberikan", () => {
  const errors = setUniversalReference([{ code: "", kind: "x" }]);
  assert.ok(errors.length > 0);
  assert.deepEqual(getUniversalReference(), []);
  assert.equal(universalOf(RES_MAP.get("L01")!), null);

  assert.deepEqual(setUniversalReference(REF), []);
  assert.deepEqual(universalOf(RES_MAP.get("L01")!), { code: "U.01", ref: REF[0].ref });
  setUniversalReference([]);
});

// ---------- P1-04 · kontrak identitas sumber daya ----------
// ID sumber daya adalah kunci stabil; nama proyek boleh berbeda dari referensi selama
// tidak mengklaim identitas master lain. Kode universal, satuan, klasifikasi, wilayah,
// periode dan sumber tetap diperiksa. Validasi tidak dilonggarkan untuk ID tanpa sumber
// daya proyek yang menimpanya.

const M01_REF: UniversalEntry[] = [
  { code: "M.01", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "UJI-SE47|bidang:C|kode:M.01|hal:30" },
];
const M01_CUSTOM: Resource = { id: "M01", kind: "bahan", name: "Semen Portland proyek", unit: "kg", price: 1500 };
const m01Row = (over: Record<string, unknown> = {}) => ({
  code: "M.01", kind: "bahan", name: "Semen Portland", unit: "kg", value: 4000,
  sourceId: "bahan:0001", note: "hsd", ...over,
});
const m01Project = (opts: {
  priceOv?: Record<string, number>;
  snapshotProyek?: SnapshotProyek;
  revision?: number;
  items?: Project["items"];
} = {}): Project =>
  makeProject({
    customResources: [M01_CUSTOM],
    items: [{ id: "row-A", type: "item", level: 1, name: "Pasangan semen", unit: "m²", qty: 10, ahsp: "B.01" }],
    ...opts,
  });

test("P1-04 alias M01: ID eksplisit dipakai saat nama proyek berbeda; ID, kode, nama, satuan, wilayah, periode, sumber terjaga", () => {
  const p = m01Project();
  const pv = previewUniversal(p, doc([m01Row()]), { refs: M01_REF, at: AT });
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows.length, 1);
  assert.equal(pv.rows[0].id, "M01", "Resource ID proyek");
  assert.equal(pv.rows[0].code, "M.01", "kode universal");
  assert.equal(pv.rows[0].name, "Semen Portland proyek", "nama aktual proyek dipakai apa adanya");
  assert.match(pv.rows[0].note, /alias ID M01/, "alias dilaporkan, bukan penggabungan senyap");
  assert.equal(pv.rows[0].unit, "kg", "satuan");

  const p2 = applyUniversal(p, doc([m01Row()]), { refs: M01_REF, at: AT });
  assert.notEqual(p2, p);
  assert.equal(p.priceOv, undefined, "proyek asal tidak berubah (dasar undo)");
  assert.equal(p2.priceOv?.M01, 4000);
  assert.equal(p2.revision, 1);
  const t = p2.priceTraces![0];
  assert.equal(t.resourceId, "M01");
  assert.equal(t.region, "3374", "wilayah pada jejak");
  assert.equal(t.period, "2026", "periode pada jejak");
  assert.equal(t.sourceId, "bahan:0001", "sumber pada jejak");
  assert.equal(t.unit, "kg");
  assert.equal(t.origin, "manual");
  assert.match(t.sourceLocator ?? "", /alias M01/);
  assert.equal(p2.customResources?.find((r) => r.id === "M01")?.name, "Semen Portland proyek", "nama/ID proyek tidak ditulis ulang");
});

test("P1-04 tanpa penggabungan senyap: nama yang mengklaim identitas master lain ditolak", () => {
  // "Mandor" adalah identitas master L07; ID M01 tidak boleh menyerobotnya.
  const p = makeProject({ customResources: [{ id: "M01", kind: "bahan", name: "Mandor", unit: "kg", price: 1500 }] });
  const pv = previewUniversal(p, doc([m01Row()]), { refs: M01_REF, at: AT });
  hasError(pv, "tidak ada di proyek");
  assert.equal(applyUniversal(p, doc([m01Row()]), { refs: M01_REF, at: AT }), p);
  assert.equal(universalOf({ id: "M01", kind: "bahan", name: "Mandor", unit: "kg", price: 1 }, M01_REF), null);
});

test("P1-04 satuan dan klasifikasi alias wajib sama; identitas ganda ditolak", () => {
  const docM01 = doc([m01Row()]);
  const salahSatuan = makeProject({ customResources: [{ ...M01_CUSTOM, unit: "sak" }] });
  hasError(previewUniversal(salahSatuan, docM01, { refs: M01_REF, at: AT }), "tidak ada di proyek");

  const salahJenis = makeProject({ customResources: [{ ...M01_CUSTOM, kind: "upah" }] });
  hasError(previewUniversal(salahJenis, docM01, { refs: M01_REF, at: AT }), "tidak ada di proyek");

  const ganda = makeProject({ customResources: [M01_CUSTOM, { id: "C-M01", kind: "bahan", name: "Semen Portland proyek", unit: "kg", price: 1600 }] });
  hasError(previewUniversal(ganda, docM01, { refs: M01_REF, at: AT }), "tidak ada di proyek");
});

test("P1-04 perlindungan manual/pin benar-benar berjalan SESUDAH validasi pemetaan berhasil", () => {
  const manual = m01Project({ priceOv: { M01: 9999 } });
  const pvManual = previewUniversal(manual, doc([m01Row()]), { refs: M01_REF, at: AT });
  assert.ok(!pvManual.errors.some((e) => /Identitas|tidak ada di proyek/.test(e)), `validasi identitas harus lolos dulu: ${pvManual.errors.join(" | ")}`);
  assert.ok(pvManual.errors.some((e) => /harga manual/i.test(e)), pvManual.errors.join(" | "));
  assert.equal(applyUniversal(manual, doc([m01Row()]), { refs: M01_REF, at: AT }), manual);

  const pinned = m01Project({ snapshotProyek: pin("M01", 1200) });
  const pvPin = previewUniversal(pinned, doc([m01Row()]), { refs: M01_REF, at: AT });
  assert.ok(!pvPin.errors.some((e) => /Identitas|tidak ada di proyek/.test(e)), pvPin.errors.join(" | "));
  assert.ok(pvPin.errors.some((e) => /terkunci pin/i.test(e)), pvPin.errors.join(" | "));
  assert.equal(applyUniversal(pinned, doc([m01Row()]), { refs: M01_REF, at: AT }), pinned);
});

test("P1-04 wilayah/periode dokumen tetap diverifikasi sebelum baris dipetakan", () => {
  const p = m01Project();
  const salahWilayah = previewUniversal(p, doc([m01Row()], { area: "Kota Jakarta" }), { refs: M01_REF, at: AT });
  hasError(salahWilayah, "Area");
  assert.equal(applyUniversal(p, doc([m01Row()], { area: "Kota Jakarta" }), { refs: M01_REF, at: AT }), p);
  const salahPeriode = previewUniversal(p, doc([m01Row()], { period: "2025" }), { refs: M01_REF, at: AT });
  hasError(salahPeriode, "2025");
  assert.equal(applyUniversal(p, doc([m01Row()], { period: "2025" }), { refs: M01_REF, at: AT }), p);
});

test("P1-04 keputusan: custom adalah otoritas identitas, tetapi master tetap otoritas bila tidak ada custom", () => {
  const base: PriceDecisionInput = {
    resourceId: "M01", rowIds: ["row-A"], state: "ready", effective: 4000,
    unit: "kg", name: "Semen Portland proyek", kind: "bahan",
    origin: "catalog", verificationStatus: "verified", context: { catalogVersion: "UJI-1" },
  };
  const p = m01Project();
  const denganCustom = previewApply(p, ["row-A"], [base], { catalogVersion: "UJI-1" });
  assert.equal(denganCustom.decisions[0].state, "ready", JSON.stringify(denganCustom.decisions[0]));
  assert.equal(denganCustom.complete, true);
  const ap = applyApproved(p, denganCustom);
  assert.equal(ap.ok, true);
  if (ap.ok) assert.equal(ap.project.priceOv?.M01, 4000);

  // Tanpa sumber daya proyek: master M01 bernama "Semen Portland" tetap menolak nama lain.
  const tanpaCustom = previewApply(makeProject(), ["row-1"], [{ ...base, rowIds: ["row-1"] }], { catalogVersion: "UJI-1" });
  assert.equal(tanpaCustom.decisions[0].state, "blocked");
  assert.match(tanpaCustom.decisions[0].reason ?? "", /Identitas M01 tidak cocok/);
});

test("P1-04 spesifikasi: spesifikasi keputusan dibandingkan dengan metadata katalog (normalisasi sempit)", () => {
  const p = m01Project();
  const base: PriceDecisionInput = {
    resourceId: "M01", rowIds: ["row-A"], state: "ready", effective: 4000,
    unit: "kg", name: "Semen Portland proyek", kind: "bahan", spec: "OPC 50 kg",
    origin: "catalog", verificationStatus: "verified", context: { catalogVersion: "UJI-1" },
  };
  const opts = { catalogVersion: "UJI-1", resources: [{ id: "M01", name: "Semen Portland proyek", unit: "kg", kind: "bahan", spec: "PPC" }] };
  const beda = previewApply(p, ["row-A"], [base], opts);
  assert.equal(beda.decisions[0].state, "blocked");
  assert.match(beda.decisions[0].reason ?? "", /spesifikasi/i);
  const sama = previewApply(p, ["row-A"], [{ ...base, spec: "opc 50 KG" }], { ...opts, resources: [{ id: "M01", name: "Semen Portland proyek", unit: "kg", kind: "bahan", spec: "OPC 50 kg" }] });
  assert.equal(sama.decisions[0].state, "ready", JSON.stringify(sama.decisions[0]));
});

test("P1-04 kunci stabil: applyApproved menghasilkan proyek baru (satu transaksi) tanpa mengubah proyek asal", () => {
  const p = m01Project({ revision: 2 });
  const base: PriceDecisionInput = {
    resourceId: "M01", rowIds: ["row-A"], state: "ready", effective: 4000,
    unit: "kg", name: "Semen Portland proyek", kind: "bahan",
    origin: "catalog", verificationStatus: "verified", context: { catalogVersion: "UJI-1" },
  };
  const cs = previewApply(p, ["row-A"], [base], { catalogVersion: "UJI-1" });
  assert.equal(cs.complete, true, JSON.stringify(cs.decisions));
  const res = applyApproved(p, cs);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.notEqual(res.project, p);
  assert.equal(res.project.revision, 3);
  assert.equal(p.revision, 2, "proyek asal tetap (dasar undo)");
  assert.equal(p.priceOv, undefined);
  assert.equal(res.project.customResources?.find((r) => r.id === "M01")?.id, "M01");
});
