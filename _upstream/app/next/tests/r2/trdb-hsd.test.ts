// Agen 4 · jembatan TR-HSD/1 (Database) → sumber daya TRDB proyek.
// Fixture TR-HSD meniru S/A7/hsd200.json dan hsd230.json (satu baris Pekerja OH
// wilayah 3374, sumber tenaga:3939); data proyek seluruhnya sintetis.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compute } from "../../src/domain/compute";
import {
  applyUniversal, previewUniversal, trdbIdentityOf, trdbResourceId, universalOf,
  type UniversalEntry, type UniversalPreview,
} from "../../src/domain/universalHsd";
import {
  executeTrHsdApply, manualReplaceSummary, resourceMatchesUniversalQuery,
} from "../../src/panels/universalHsdView";
import { indeks, pratinjau, terapkan } from "../../src/domain/rabLink";
import { muatPustaka, type Pustaka } from "../../src/domain/rabDb";
import type { Project, Resource, SnapshotProyek } from "../../src/domain/types";

const AT = "2026-12-18T00:00:00.000Z";
const P_ID = "TRDB:3374:tenaga:3939";
const M_ID = "TRDB:3374:tenaga:7777";

const REF: UniversalEntry[] = [
  { code: "L.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: null, ref: "UJI|L.01|hal:1" },
  { code: "L.04", kind: "upah", name: "Mandor", unit: "OH", legacyId: "L07", ref: "UJI|L.04|hal:2" },
  { code: "L.02", kind: "upah", name: "Tukang besi", unit: "OH", legacyId: "L04", ref: "UJI|L.02|hal:3" },
  { code: "M.01", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "UJI|M.01|hal:4" },
  { code: "U.09", kind: "upah", name: "Pelaksana Lapangan", unit: "OH", legacyId: null, ref: "UJI|U.09|hal:9" },
];
const opts = { refs: REF, at: AT };

const info = () => ({
  name: "Uji TRDB", lokasi: "Kota Semarang", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "",
  overhead: 0, profit: 0, ppn: 0, durasi: 2, minggu: 0, luas: 0, lantai: 1,
});

const trdbResources = (): Resource[] => [
  { id: P_ID, kind: "upah", name: "Pekerja", unit: "OH", price: 150000, source: "Database 3374 · tenaga:3939" },
  { id: M_ID, kind: "upah", name: "Mandor", unit: "OH", price: 180000, source: "Database 3374 · tenaga:7777" },
];

function makeProject(over: Partial<Project> = {}): Project {
  return {
    id: "R2-TRDB",
    info: info(),
    items: [
      { id: "row-A", type: "item", level: 1, name: "Plester A", unit: "m2", qty: 10, ahsp: "NAS-A" },
      { id: "row-B", type: "item", level: 1, name: "Plester B", unit: "m2", qty: 4, ahsp: "NAS-B" },
      { id: "row-C", type: "item", level: 1, name: "Persiapan", unit: "m2", qty: 1, ahsp: "T.01" },
    ],
    customResources: trdbResources(),
    customAhsp: [
      { code: "NAS-A", name: "Analisa A", unit: "m2", comps: [[P_ID, 2], [M_ID, 0.1]] },
      { code: "NAS-B", name: "Analisa B", unit: "m2", comps: [[P_ID, 0.5]] },
    ],
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    ...over,
  };
}

function legacyProject(): Project {
  return makeProject({
    id: "R2-LAMA",
    items: [{ id: "row-1", type: "item", level: 1, name: "Persiapan", unit: "m²", qty: 10, ahsp: "T.01" }],
    customResources: [], customAhsp: [],
  });
}

const pin = (resourceId: string, harga: number): SnapshotProyek => ({
  datasetId: "UJI", versiDatasetDipin: "UJI-1", priceBookId: "SMG-2026-S2", faktorSaatPin: 1,
  schemaVersion: "6", dikunciPada: AT, hashSnapshot: "catalog-pin:uji",
  hargaEfektif: [{
    resourceId, datasetId: "UJI", versiDataset: "UJI-1", satuan: "OH",
    hargaDasarSaatPin: harga, faktorSaatPin: 1, hargaEfektif: harga, statusVerifikasiSaatPin: "uji",
  }],
});

const row = (over: Record<string, unknown> = {}) => ({
  code: "L.01", kind: "upah", name: "Pekerja", unit: "OH", value: 200000,
  sourceId: "tenaga:3939", note: "QA lanjut2 200000", ...over,
});
const doc = (rows: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows, ...over });
const HSD200 = doc([row()]);
const HSD230 = doc([row({ value: 230000, note: "QA lanjut2 230000" })]);

const hasError = (pv: UniversalPreview, fragment: string) =>
  assert.ok(pv.errors.some((e) => e.includes(fragment)), `tidak ada galat memuat "${fragment}": ${pv.errors.join(" | ")}`);

// ---------- konvensi ID ----------

test("TRDB: ID TRDB:<wilayah>:<jenis>:<nomor> dibaca ketat; jenis dipetakan ke upah/bahan/alat", () => {
  assert.deepEqual(trdbIdentityOf(P_ID), { id: P_ID, wilayah: "3374", jenis: "tenaga", nomor: "3939", kind: "upah" });
  assert.equal(trdbIdentityOf("TRDB:3374:bahan:12")?.kind, "bahan");
  assert.equal(trdbIdentityOf("TRDB:3374:peralatan:12")?.kind, "alat");
  assert.equal(trdbIdentityOf("TRDB:3374:jasa:12")?.kind, null, "jenis tak dikenal tidak dikarang");
  for (const bad of ["TRDB:3374:tenaga", "TRDB::tenaga:3939", "TRDB:3374:tenaga:", "L01", ""]) {
    assert.equal(trdbIdentityOf(bad), null, bad);
  }
  assert.equal(trdbResourceId("3374", "tenaga:3939"), P_ID);
  assert.equal(trdbResourceId("Kota Semarang", "tenaga:3939"), null, "nama wilayah tidak ditebak menjadi kode");
  assert.equal(trdbResourceId("3374", "jasa:3939"), null, "jenis tak dikenal ditolak");
  assert.equal(trdbResourceId("3374", "tenaga"), null);
  // Tampilan universal tetap berbasis identitas; TRDB tidak butuh legacyId master.
  assert.equal(universalOf({ id: P_ID, kind: "upah", name: "Pekerja", unit: "OH", price: 1 }, REF)?.code, "L.01");
  const r = { id: P_ID, kind: "upah" as const, name: "Pekerja", unit: "OH" };
  assert.equal(resourceMatchesUniversalQuery(r, "TRDB:3374:tenaga:3939", REF), true, "cari per ID TRDB");
  assert.equal(resourceMatchesUniversalQuery(r, "tenaga:3939 OH", REF), true);
  assert.equal(resourceMatchesUniversalQuery(r, "L.01", REF), true, "kode universal tetap token terpisah");
  assert.equal(resourceMatchesUniversalQuery(r, "TRDB:1872:tenaga:3939", REF), false, "wilayah lain tidak cocok");
});

// ---------- jalur TRDB: pratinjau & terapkan ----------

test("TRDB: hsd200 dipetakan lewat ID sumber, pratinjau menampilkan sebelum→sesudah tanpa mutasi", () => {
  const p = makeProject();
  const snap = JSON.stringify(p);
  const pv = previewUniversal(p, HSD200, opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.area, "3374");
  assert.equal(pv.period, "2026");
  assert.equal(pv.rows.length, 1);
  assert.deepEqual(pv.rows[0], {
    id: P_ID, code: "L.01", name: "Pekerja", unit: "OH",
    before: 150000, after: 200000, note: "QA lanjut2 200000", sourceId: "tenaga:3939",
  });
  assert.equal(pv.totalBefore, 3486325);
  assert.equal(pv.totalAfter, 4586325);
  assert.equal(JSON.stringify(p), snap, "pratinjau tidak boleh memutasi proyek");
});

test("TRDB: apply menulis satu priceOv immutable; dua AHSP nasional yang berbagi sumber ikut berubah", () => {
  const p = makeProject({ revision: 2 });
  const before = compute(p);
  const p2 = applyUniversal(p, HSD200, opts);
  assert.notEqual(p2, p);
  assert.equal(p.priceOv, undefined, "proyek asal tidak berubah");
  assert.equal(p.revision, 2);
  assert.deepEqual(p2.priceOv, { [P_ID]: 200000 }, "satu key harga bersama, bukan salinan per AHSP");
  assert.equal(Object.keys(p2.priceOv ?? {}).length, 1);
  assert.equal(p2.revision, 3);
  assert.equal(p2.customResources, p.customResources, "identitas sumber tidak ditulis ulang");
  assert.equal(p2.customAhsp, p.customAhsp);

  const t = p2.priceTraces![0];
  assert.equal(t.resourceId, P_ID);
  assert.equal(t.source, "TR-HSD/1");
  assert.equal(t.sourceId, "tenaga:3939");
  assert.equal(t.sourceLocator, "Database 3374 · tenaga:3939");
  assert.equal(t.region, "3374");
  assert.equal(t.period, "2026");
  assert.equal(t.unit, "OH");
  assert.equal(t.effectiveBefore, 150000);
  assert.equal(t.effectiveAfter, 200000);
  assert.equal(t.origin, "manual");
  assert.deepEqual(t.rowIds.sort(), ["row-A", "row-B"]);

  const after = compute(p2);
  assert.equal(after.total, 4586325);
  assert.equal(after.byId.get("row-A")!.price, 418000);
  assert.equal(after.byId.get("row-B")!.price, 100000);
  assert.equal(after.byId.get("row-C")!.price, before.byId.get("row-C")!.price, "AHSP tak terkait tidak berubah");
  assert.equal(compute(p).total, 3486325, "cache proyek lama tidak bocor");
});

test("TRDB: hsd230 berikutnya pada konteks sama menggantikan harga TR-HSD lama, bukan dianggap manual", () => {
  const p1 = applyUniversal(makeProject(), HSD200, opts);
  const p2 = applyUniversal(p1, HSD230, opts);
  assert.notEqual(p2, p1);
  assert.equal(p2.priceOv?.[P_ID], 230000);
  assert.equal(p2.priceTraces?.length, 2);
  assert.equal(compute(p2).total, 5246325);
  assert.ok(compute(p2).total > compute(p1).total);
});

test("TRDB: manual pengguna sesudah impor dilindungi default; opt-in mengganti; pin tidak dilewati opt-in", () => {
  const p1 = applyUniversal(makeProject(), HSD200, opts);
  const manual: Project = { ...p1, priceOv: { ...p1.priceOv, [P_ID]: 250000 } };
  const pvDef = previewUniversal(manual, HSD230, opts);
  hasError(pvDef, "manual");
  assert.equal(applyUniversal(manual, HSD230, opts), manual);
  assert.equal(pvDef.manualBlocked?.length, 1);
  assert.equal(pvDef.manualBlocked![0].before, 250000);
  assert.equal(pvDef.manualBlocked![0].after, 230000);
  assert.equal(pvDef.manualBlocked![0].affected, 2);

  const pvOpt = previewUniversal(manual, HSD230, { ...opts, gantiHargaManual: true });
  assert.deepEqual(pvOpt.errors, []);
  assert.equal(pvOpt.rows[0].before, 250000);
  assert.equal(pvOpt.rows[0].after, 230000);
  assert.equal(applyUniversal(manual, HSD230, { ...opts, gantiHargaManual: true }).priceOv?.[P_ID], 230000);

  const pinned: Project = { ...p1, snapshotProyek: pin(P_ID, 160000) };
  hasError(previewUniversal(pinned, HSD230, opts), "pin");
  assert.equal(applyUniversal(pinned, HSD230, opts), pinned);
  hasError(previewUniversal(pinned, HSD230, { ...opts, gantiHargaManual: true }), "pin");
  assert.equal(applyUniversal(pinned, HSD230, { ...opts, gantiHargaManual: true }), pinned);
});

test("opt-in hanya TRDB: harga manual jalur lama tetap ditolak meski opt-in aktif", () => {
  const p: Project = { ...legacyProject(), priceOv: { L01: 150000 } };
  const pv = previewUniversal(p, HSD200, { ...opts, gantiHargaManual: true });
  hasError(pv, "manual");
  assert.equal(pv.manualBlocked?.length ?? 0, 0, "baris non-TRDB tidak masuk daftar opt-in");
  assert.equal(applyUniversal(p, HSD200, { ...opts, gantiHargaManual: true }), p);
});

test("opt-in tidak melewati mismatch identitas: nama/kode/satuan/area salah tetap ditolak", () => {
  const p = makeProject({ priceOv: { [P_ID]: 150000 } });
  const optIn = { ...opts, gantiHargaManual: true };
  const cases: [string, string][] = [
    [doc([row({ name: "Mandor" })]), "nama"],
    [doc([row({ code: "L.04" })]), "kode L.04 tidak cocok"],
    [doc([row({ unit: "OJ" })]), "satuan"],
    [doc([row()], { area: "1872" }), "TRDB:1872:tenaga:3939 tidak ada"],
    [doc([row({ kind: "bahan" })]), "jenis baris"],
  ];
  for (const [text, fragment] of cases) {
    hasError(previewUniversal(p, text, optIn), fragment);
    assert.equal(applyUniversal(p, text, optIn), p, fragment);
  }
});

// ---------- penolakan tanpa salah sasaran ----------

test("TRDB: area, sumber, nama, satuan, jenis dan kode yang tidak cocok ditolak", () => {
  const p = makeProject();
  const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
    [{}, { area: "1872" }, "TRDB:1872:tenaga:3939 tidak ada"],
    [{ sourceId: "tenaga:4040" }, {}, "TRDB:3374:tenaga:4040 tidak ada"],
    [{ name: "Mandor" }, {}, "nama"],
    [{ unit: "OJ" }, {}, "satuan"],
    [{ kind: "bahan" }, {}, "jenis baris"],
    [{ sourceId: "bahan:3939" }, {}, "jenis baris"],
    [{ code: "L.04" }, {}, "kode L.04 tidak cocok"],
    [{}, { area: "Kota Semarang" }, "wilayah 4 digit"],
  ];
  for (const [rowOver, docOver, fragment] of cases) {
    const text = doc([row(rowOver)], docOver);
    const pv = previewUniversal(p, text, opts);
    hasError(pv, fragment);
    assert.equal(applyUniversal(p, text, opts), p, `tidak boleh diterapkan: ${JSON.stringify(rowOver)} ${JSON.stringify(docOver)}`);
    assert.equal(p.priceOv, undefined);
  }
});

test("TRDB: wilayah lain di proyek tidak pernah dipakai untuk area dokumen", () => {
  const p = makeProject({
    customResources: [{ id: "TRDB:1872:tenaga:3939", kind: "upah", name: "Pekerja", unit: "OH", price: 140000 }],
  });
  const pv = previewUniversal(p, HSD200, opts);
  hasError(pv, "TRDB:3374:tenaga:3939 tidak ada");
  assert.match(pv.errors.join(" "), /TRDB:1872:tenaga:3939/, "sumber wilayah lain dilaporkan, bukan dipakai");
  assert.equal(applyUniversal(p, HSD200, opts), p);
});

test("TRDB: sumber ganda dengan identitas berbeda ditolak, bukan dipilih diam-diam", () => {
  const p = makeProject({
    customResources: [
      { id: P_ID, kind: "upah", name: "Pekerja", unit: "OH", price: 150000 },
      { id: P_ID, kind: "upah", name: "Pekerja Lain", unit: "OH", price: 160000 },
    ],
  });
  hasError(previewUniversal(p, HSD200, opts), "ganda");
  assert.equal(applyUniversal(p, HSD200, opts), p);
});

test("TRDB: proyek campuran tidak pernah memilih TRDB diam-diam untuk baris tanpa sumber Database", () => {
  const p = makeProject();
  // Identitas Pekerja OH ada di master L01 dan di TRDB → ambigu, bukan dipilih salah satu.
  for (const sourceId of ["L01", "sumber-lain"]) {
    const text = doc([row({ sourceId })]);
    hasError(previewUniversal(p, text, opts), "ganda di proyek");
    assert.equal(applyUniversal(p, text, opts), p);
  }
  // Identitas yang hanya dimiliki sumber TRDB juga ditolak dengan alasan jelas.
  const q = makeProject({
    customResources: [...trdbResources(), { id: "TRDB:3374:tenaga:8888", kind: "upah", name: "Pelaksana Lapangan", unit: "OH", price: 90000 }],
  });
  const text = doc([row({ code: "U.09", name: "Pelaksana Lapangan", sourceId: "L01" })]);
  hasError(previewUniversal(q, text, opts), "hanya cocok dengan sumber TRDB");
  assert.equal(applyUniversal(q, text, opts), q);
});

// ---------- Mandor: L04 bukan jalur ----------

test("TRDB: Mandor dipetakan dari ID sumbernya; L.04 tidak pernah bergantung pada master L04", () => {
  const p = makeProject();
  const text = doc([row({ code: "L.04", name: "Mandor", sourceId: "tenaga:7777", value: 190000 })]);
  const pv = previewUniversal(p, text, opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows[0].id, M_ID);
  const p2 = applyUniversal(p, text, opts);
  assert.equal(p2.priceOv?.["L04"], undefined, "master L04 (Tukang besi) tidak disentuh");
  assert.deepEqual(p2.priceOv, { [M_ID]: 190000 });
  assert.equal(compute(p2).byId.get("row-C")!.price, compute(p).byId.get("row-C")!.price);

  // Kode yang bertentangan dengan identitas Mandor ditolak (L.02 = Tukang besi).
  hasError(previewUniversal(p, doc([row({ code: "L.02", name: "Mandor", sourceId: "tenaga:7777", value: 190000 })]), opts), "kode L.02");
});

test("jalur lama tanpa TRDB: Mandor OH tetap ke L07, bukan L04", () => {
  const p = legacyProject();
  const pv = previewUniversal(p, doc([row({ code: "L.04", name: "Mandor", sourceId: "tenaga:7777", value: 190000 })]), opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows[0].id, "L07");
  const p2 = applyUniversal(p, doc([row({ code: "L.04", name: "Mandor", sourceId: "tenaga:7777", value: 190000 })]), opts);
  assert.equal(p2.priceOv?.L07, 190000);
  assert.equal(p2.priceOv?.L04, undefined);
});

test("jalur lama tanpa TRDB tetap utuh: sourceId Database tidak memaksa jalur TRDB", () => {
  const p = legacyProject();
  const pv = previewUniversal(p, HSD200, opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.rows[0].id, "L01", "proyek tanpa TRDB memakai referensi universal A1");
  assert.equal(pv.rows[0].before, 110000);
  assert.equal(pv.rows[0].after, 200000);
  assert.equal(applyUniversal(p, HSD200, opts).priceOv?.L01, 200000);
});

// ---------- integrasi nyata dengan rabLink (agen 2) ----------

const DB: Pustaka = {
  wilayah: [{ kode: "3374", nama: "Kota Semarang", periode: "2026" }],
  hsd: [
    { id: "tenaga:3939", jenis: "tenaga", uraian: "Pekerja", satuan: "OH" },
    { id: "tenaga:7777", jenis: "tenaga", uraian: "Mandor", satuan: "OH" },
  ],
  harga: [
    { sumber_daya: "tenaga:3939", wilayah: "3374", harga_min: 150000, harga_max: 150000 },
    { sumber_daya: "tenaga:7777", wilayah: "3374", harga_min: 180000, harga_max: 180000 },
  ],
  ahsp: [
    {
      id: "A1", kode: "NAS-A", uraian: "Analisa A", satuan: "m2", bidang: "Uji", halaman_pdf: 1,
      komponen: [
        { jenis: "tenaga", kode: "L.01", uraian: "Pekerja", satuan: "OH", koefisien: 2 },
        { jenis: "tenaga", kode: "L.04", uraian: "Mandor", satuan: "OH", koefisien: 0.1 },
      ],
    },
    {
      id: "A2", kode: "NAS-B", uraian: "Analisa B", satuan: "m2", bidang: "Uji", halaman_pdf: 2,
      komponen: [{ jenis: "tenaga", kode: "L.01", uraian: "Pekerja", satuan: "OH", koefisien: 0.5 }],
    },
  ],
};

test("integrasi rabLink: priceOv tanpa jejak dilindungi default; opt-in mengganti; impor berjejak update; manual/pin dilindungi", () => {
  const idx = indeks(DB, "3374");
  const base = makeProject({ customResources: [], customAhsp: [] });
  const p = terapkan(terapkan(base, idx, DB.ahsp[0], {}), idx, DB.ahsp[1], {});
  const res = p.customResources!.find((r) => r.id === P_ID)!;
  assert.equal(res.kind, "upah");
  assert.equal(res.name, "Pekerja");
  assert.equal(res.unit, "OH");
  assert.equal(res.source, "TRDB:3374 · tenaga:3939 · Kota Semarang 2026");
  assert.equal(p.priceOv?.[P_ID], 150000, "rabLink menulis priceOv tanpa jejak");

  const before = compute(p);
  const pvDef = previewUniversal(p, HSD200, opts);
  hasError(pvDef, "harga manual");
  assert.equal(pvDef.manualBlocked?.length, 1);
  assert.equal(pvDef.manualBlocked![0].id, P_ID);
  assert.equal(pvDef.manualBlocked![0].before, 150000);
  assert.equal(pvDef.manualBlocked![0].after, 200000);
  assert.equal(pvDef.manualBlocked![0].affected, 2);
  assert.deepEqual(manualReplaceSummary(pvDef), { rows: 1, resources: 1, affected: 2 });
  assert.equal(applyUniversal(p, HSD200, opts), p, "default menolak proyek hasil terapkan");

  const pvOpt = previewUniversal(p, HSD200, { ...opts, gantiHargaManual: true });
  assert.deepEqual(pvOpt.errors, []);
  assert.equal(pvOpt.rows[0].id, P_ID);
  assert.equal(pvOpt.rows[0].before, 150000);
  assert.equal(pvOpt.rows[0].after, 200000);

  const p2 = applyUniversal(p, HSD200, { ...opts, gantiHargaManual: true });
  assert.equal(p2.priceOv?.[P_ID], 200000);
  assert.equal(p2.priceTraces?.length, 1);
  assert.deepEqual(p2.priceTraces![0].rowIds.sort(), ["row-A", "row-B"]);
  const after = compute(p2);
  assert.ok(after.total > before.total);
  assert.equal(after.byId.get("row-A")!.price, before.byId.get("row-A")!.price + 2 * 50000);
  assert.equal(after.byId.get("row-B")!.price, before.byId.get("row-B")!.price + 0.5 * 50000);

  // Impor kedua berjejak: default boleh update (gate UI tetap meminta konfirmasi).
  const p3 = applyUniversal(p2, HSD230, opts);
  assert.equal(p3.priceOv?.[P_ID], 230000);

  const manual: Project = { ...p3, priceOv: { ...p3.priceOv, [P_ID]: 250000 } };
  const pvManual = previewUniversal(manual, HSD230, opts);
  hasError(pvManual, "manual");
  assert.equal(pvManual.manualBlocked![0].before, 250000);
  assert.equal(applyUniversal(manual, HSD230, opts), manual);
  assert.equal(applyUniversal(manual, HSD230, { ...opts, gantiHargaManual: true }).priceOv?.[P_ID], 230000);

  const pinned: Project = { ...p3, snapshotProyek: pin(P_ID, 160000) };
  assert.ok(previewUniversal(pinned, HSD200, opts).errors.some((e) => /pin/i.test(e)));
  assert.equal(applyUniversal(pinned, HSD200, opts), pinned);
  assert.ok(previewUniversal(pinned, HSD200, { ...opts, gantiHargaManual: true }).errors.some((e) => /pin/i.test(e)));
  assert.equal(applyUniversal(pinned, HSD200, { ...opts, gantiHargaManual: true }), pinned);
});

test("gate executeTrHsdApply: opt-in wajib sama antara pratinjau dan penerapan; konfirmasi wajib", () => {
  const idx = indeks(DB, "3374");
  const p = terapkan(makeProject({ customResources: [], customAhsp: [] }), idx, DB.ahsp[0], {});
  const pvDef = previewUniversal(p, HSD200, opts);
  const rDef = executeTrHsdApply({ current: p, previewed: p, preview: pvDef, text: HSD200, confirmed: true, options: opts });
  assert.equal(rDef.ok, false);

  const pvOpt = previewUniversal(p, HSD200, { ...opts, gantiHargaManual: true });
  const rNoOpt = executeTrHsdApply({ current: p, previewed: p, preview: pvOpt, text: HSD200, confirmed: true, options: opts });
  assert.equal(rNoOpt.ok, false);
  if (rNoOpt.ok === false) assert.match(rNoOpt.reason, /dilindungi/);

  const rNoConfirm = executeTrHsdApply({
    current: p, previewed: p, preview: pvOpt, text: HSD200, confirmed: false, gantiHargaManual: true, options: opts,
  });
  assert.equal(rNoConfirm.ok, false);
  if (rNoConfirm.ok === false) assert.match(rNoConfirm.reason, /konfirmasi/i);

  const rOk = executeTrHsdApply({
    current: p, previewed: p, preview: pvOpt, text: HSD200, confirmed: true, gantiHargaManual: true, options: opts,
  });
  assert.equal(rOk.ok, true);
  if (rOk.ok) assert.equal(rOk.project.priceOv?.[P_ID], 200000);
});

test("UI UniversalHsd: opsi opt-in nonaktif default, label wajib, reset pada pratinjau baru", () => {
  const src = readFileSync(join(process.cwd(), "src", "panels", "UniversalHsd.tsx"), "utf8");
  assert.match(src, /Izinkan ganti harga manual proyek yang cocok/, "label opsi wajib persis");
  assert.match(src, /data-act="tr-ganti-manual"/);
  assert.match(src, /useState\(false\)/, "opt-in nonaktif secara default");
  assert.match(src, /setGantiManual\(false\)/, "resetPreview mematikan opt-in");
  assert.match(src, /gantiHargaManual: gantiManual/, "penerapan meneruskan opt-in ke gate");
  assert.match(src, /runPreview\(false\)/, "pratinjau ulang default tanpa opt-in");
});

// ---------- dua AHSP nyata dari pustaka asli ----------

test("dua AHSP nyata 1.1.3.1/1.1.3.2: hsd200 default menolak, opt-in 200 lalu default berjejak 230", async () => {
  const db = await muatPustaka();
  const a1 = db.ahsp.find((a) => a.kode === "1.1.3.1");
  const a2 = db.ahsp.find((a) => a.kode === "1.1.3.2");
  assert.ok(a1 && a2, "AHSP nyata 1.1.3.1 dan 1.1.3.2 harus ada di pustaka asli");
  const idx = indeks(db, "3374");
  const komp = (a: typeof a1, nama: string) =>
    a.komponen.findIndex((c) => c.uraian === nama && c.satuan === "OH" && c.jenis === "tenaga");
  const pilih = (a: typeof a1) => ({
    [komp(a, "Pekerja")]: { id: "tenaga:3939", harga: 150000 },
    [komp(a, "Mandor")]: { id: "tenaga:3934", harga: 200000 },
  });
  assert.ok(komp(a1, "Pekerja") >= 0 && komp(a1, "Mandor") >= 0 && komp(a2, "Pekerja") >= 0 && komp(a2, "Mandor") >= 0);
  const prev1 = pratinjau(makeProject({ customResources: [], customAhsp: [], items: [] }), idx, a1, pilih(a1));
  const prev2 = pratinjau(makeProject({ customResources: [], customAhsp: [], items: [] }), idx, a2, pilih(a2));
  assert.ok(prev1.siap && prev2.siap, [...prev1.masalah, ...prev2.masalah].join(" | "));

  let p = terapkan(makeProject({ customResources: [], customAhsp: [], items: [] }), idx, a1, pilih(a1));
  p = terapkan(p, idx, a2, pilih(a2));
  const MID = "TRDB:3374:tenaga:3934";
  assert.equal(p.priceOv?.[P_ID], 150000);
  assert.equal(p.priceOv?.[MID], 200000);
  assert.equal(p.priceTraces?.length ?? 0, 0, "proyek hasil terapkan tanpa jejak");
  p = {
    ...p,
    items: [
      { id: "real-1", type: "item", level: 1, name: a1.uraian, unit: a1.satuan, qty: 2, ahsp: prev1.kode },
      { id: "real-2", type: "item", level: 1, name: a2.uraian, unit: a2.satuan, qty: 3, ahsp: prev2.kode },
    ],
  };
  const total0 = compute(p).total;

  const pvDef = previewUniversal(p, HSD200, { at: AT });
  hasError(pvDef, "harga manual");
  assert.equal(pvDef.manualBlocked?.length, 1);
  assert.equal(pvDef.manualBlocked![0].id, P_ID);
  assert.equal(pvDef.manualBlocked![0].before, 150000);
  assert.equal(pvDef.manualBlocked![0].after, 200000);
  assert.equal(pvDef.manualBlocked![0].affected, 2);
  assert.equal(applyUniversal(p, HSD200, { at: AT }), p, "default menolak hsd200");

  const pvOpt = previewUniversal(p, HSD200, { at: AT, gantiHargaManual: true });
  assert.deepEqual(pvOpt.errors, []);
  assert.equal(pvOpt.rows[0].before, 150000);
  assert.equal(pvOpt.rows[0].after, 200000);
  const p200 = applyUniversal(p, HSD200, { at: AT, gantiHargaManual: true });
  assert.equal(p200.priceOv?.[P_ID], 200000);
  assert.equal(p200.priceOv?.[MID], 200000, "harga Mandor tidak ikut berubah");
  assert.equal(p200.priceTraces?.length, 1);
  assert.deepEqual(p200.priceTraces![0].rowIds.sort(), ["real-1", "real-2"]);
  assert.ok(compute(p200).total > total0);

  // Berkas kedua berjejak: konteks sama → default boleh update.
  const pv230 = previewUniversal(p200, HSD230, { at: AT });
  assert.deepEqual(pv230.errors, []);
  const p230 = applyUniversal(p200, HSD230, { at: AT });
  assert.equal(p230.priceOv?.[P_ID], 230000);
  assert.ok(compute(p230).total > compute(p200).total);

  // Diedit manual lagi sesudah berjejak → dilindungi default, opt-in boleh mengganti.
  const manual: Project = { ...p230, priceOv: { ...p230.priceOv, [P_ID]: 250000 } };
  hasError(previewUniversal(manual, HSD230, { at: AT }), "manual");
  assert.equal(applyUniversal(manual, HSD230, { at: AT }), manual);
  assert.equal(applyUniversal(manual, HSD230, { at: AT, gantiHargaManual: true }).priceOv?.[P_ID], 230000);
});

// ---------- berkas A7 asli (opsional; hanya saat TR_A7_DIR diberikan) ----------

const A7_DIR = process.env.TR_A7_DIR;
test("A7 asli: hsd200.json dan hsd230.json sama isi dengan fixture dan diterapkan berurutan", { skip: !A7_DIR && "TR_A7_DIR tidak diset" }, () => {
  const f200 = JSON.parse(readFileSync(join(A7_DIR!, "hsd200.json"), "utf8")) as unknown;
  const f230 = JSON.parse(readFileSync(join(A7_DIR!, "hsd230.json"), "utf8")) as unknown;
  assert.deepEqual(f200, JSON.parse(HSD200));
  assert.deepEqual(f230, JSON.parse(HSD230));
  const p = makeProject();
  const p1 = applyUniversal(p, JSON.stringify(f200), opts);
  const p2 = applyUniversal(p1, JSON.stringify(f230), opts);
  assert.equal(p1.priceOv?.[P_ID], 200000);
  assert.equal(p2.priceOv?.[P_ID], 230000);
  assert.equal(p2.priceTraces?.length, 2);
});
