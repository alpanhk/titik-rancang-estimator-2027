// O3 · Uji HSD/AHSP bersama lintas sheet (multiO3).
// Fixture sintetis: harga dan identitas uji, bukan harga resmi.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultInfo, emptyProject } from "../../src/data/sample";
import { AHSP_MAP, RES_MAP } from "../../src/data/master";
import { compute } from "../../src/domain/compute";
import { addNode, areaOf, enableMulti, listSheets, replaceSheet, updateNode, validateMulti, type MultiNode } from "../../src/domain/multiO";
import {
  daftarSheetMulti, entriBersamaEfektif, hsdTerpakaiMulti, jelaskanHarga, registriHsdBersama,
  rencanakanHsdBersama, terapkanHsdBersama, validasiIdentitasHsd, wariskanKeSheet,
  type IdentitasHsd, type PermintaanHsd,
} from "../../src/domain/multiO3";
import type { Ahsp, Project, Resource, WorkItem } from "../../src/domain/types";

const AT = "2026-12-18T00:00:00.000Z";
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
  { id: "I3", level: 0, type: "item", name: "Item lain", unit: "unit", qty: 1, ahsp: "TST.01" },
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

/** Proyek multi: RAB aktif MN-1 (akar) + 2 lokasi, 2 gedung, 4 sheet. */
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
const statusById = (r: ReturnType<typeof rencanakanHsdBersama>, id: string) => r.daftar.find((d) => d.nodeId === id)!;

/** Harga satuan AHSP UJI.A pada sheet tertentu (untuk bukti hitung ulang). */
const hargaUjiA = (p: Project, sheetId: string) => compute(sheetById(p, sheetId)).byId.get("I1")!.price;

test("proyek tunggal: harga bersama diterapkan tanpa mengaktifkan multi", () => {
  const p = isiSheet();
  const sebelum = compute(p).total;
  const pr = rencanakanHsdBersama(p, MINTA());
  assert.equal(pr.daftar.length, 1);
  assert.equal(pr.bisaTerapkan, true);
  const h = terapkanHsdBersama(p, pr);
  assert.equal(h.ok, true, h.alasan);
  assert.equal(h.project.multiRab, undefined, "proyek tunggal tetap tunggal");
  assert.equal(h.project.priceOv?.[RES_PEKERJA], 200000);
  // Δ = UJI.A 0,5×(200rb−150rb)×10 + UJI.B 0,25×50rb×4 = 250.000 + 50.000
  assert.equal(compute(h.project).total - sebelum, 300000);
  assert.equal(compute(h.project).byId.get("I3")!.price, compute(p).byId.get("I3")!.price, "AHSP tak terkait tidak berubah");
});

test("multi: pratinjau + terapkan seluruh sheet, jurnal MULTI-HSD, masukan tidak berubah", () => {
  const p = bangunMulti();
  assert.deepEqual(validateMulti(p), []);
  const beku = JSON.stringify(p);
  const pr = rencanakanHsdBersama(p, MINTA());
  assert.deepEqual(pr.galat, []);
  assert.equal(pr.daftar.length, 5, "5 sheet: aktif + R1..R4");
  assert.equal(pr.proyek.sheet, 5);
  assert.ok(pr.daftar.every((d) => d.status === "berubah"));
  const h = terapkanHsdBersama(p, pr);
  assert.equal(h.ok, true, h.alasan);
  assert.equal(JSON.stringify(p), beku, "masukan tidak dimutasi");
  assert.deepEqual(validateMulti(h.project), []);
  for (const s of daftarSheetMulti(h.project)) {
    assert.equal(s.project?.priceOv?.[RES_PEKERJA], 200000, `sheet ${s.nodeId} menerima harga`);
    const t = s.project?.priceTraces?.at(-1);
    assert.equal(t?.source, "MULTI-HSD/1");
    assert.equal(t?.region, "1801");
    assert.equal(t?.period, "2026");
    assert.equal(t?.sourceId, "tenaga:3939");
    assert.equal(t?.sourceLocator, "multi:proyek:-");
    assert.match(t?.reason ?? "", /HSD bersama L\.01 Pekerja/);
  }
  const reg = registriHsdBersama(h.project);
  assert.equal(reg.length, 1);
  assert.equal(reg[0].lingkup.jenis, "proyek");
  assert.equal(reg[0].harga, 200000);
  // Bertahan lewat JSON simpan/buka (jurnal = sumber registri).
  const pulih = JSON.parse(JSON.stringify(h.project)) as Project;
  const reg2 = registriHsdBersama(pulih);
  assert.equal(reg2.length, 1);
  assert.equal(reg2[0].identitas.kode, "L.01");
  assert.equal(reg2[0].identitas.periode, "2026");
});

test("seluruh AHSP terkait di tiap sheet dihitung ulang; yang tak terkait tetap", () => {
  const p = bangunMulti();
  const h = terapkanHsdBersama(p, rencanakanHsdBersama(p, MINTA()));
  assert.equal(h.ok, true, h.alasan);
  for (const id of ["MN-1", "R1", "R2", "R3", "R4"]) {
    const a0 = compute(sheetById(p, id));
    const a1 = compute(sheetById(h.project, id));
    assert.equal(a1.byId.get("I1")!.price - a0.byId.get("I1")!.price, 50000 * 0.5, `UJI.A berubah di ${id}`);
    assert.equal(a1.byId.get("I2")!.price - a0.byId.get("I2")!.price, 50000 * 0.25, `UJI.B berubah di ${id}`);
    assert.equal(a1.byId.get("I3")!.price, a0.byId.get("I3")!.price, `AHSP tak terkait tetap di ${id}`);
    assert.equal(a1.total - a0.total, 300000, `total sheet ${id} naik tepat Δ tangan`);
  }
});

test("pilihan lingkup: proyek, lokasi, gedung, sheet hanya menyentuh cakupannya", () => {
  const p = bangunMulti();
  const coba = (lingkup: PermintaanHsd["lingkup"], harap: string[]) => {
    const pr = rencanakanHsdBersama(p, MINTA({ lingkup }));
    assert.deepEqual(pr.galat, [], `galat lingkup ${lingkup.jenis}`);
    const h = terapkanHsdBersama(p, pr);
    assert.equal(h.ok, true, h.alasan);
    const berubah = daftarSheetMulti(h.project).filter((s) => s.project?.priceOv?.[RES_PEKERJA] !== undefined).map((s) => s.nodeId).sort();
    assert.deepEqual(berubah, [...harap].sort(), `lingkup ${lingkup.jenis}`);
  };
  coba({ jenis: "gedung", nodeId: "G1" }, ["R1", "R2"]);
  coba({ jenis: "lokasi", nodeId: "L1" }, ["R1", "R2", "R3"]);
  coba({ jenis: "sheet", nodeId: "R2" }, ["R2"]);
  coba({ jenis: "proyek" }, ["MN-1", "R1", "R2", "R3", "R4"]);
});

test("warisan lingkup terdekat menang; pengecualian manual terjelaskan", () => {
  const p = bangunMulti();
  const h1 = terapkanHsdBersama(p, rencanakanHsdBersama(p, MINTA()));
  assert.equal(h1.ok, true, h1.alasan);
  const h2 = terapkanHsdBersama(h1.project, rencanakanHsdBersama(h1.project, MINTA({ harga: 210000, lingkup: { jenis: "gedung", nodeId: "G1" } })));
  assert.equal(h2.ok, true, h2.alasan);
  assert.equal(entriBersamaEfektif(h2.project, "R1", RES_PEKERJA)?.harga, 210000);
  assert.equal(entriBersamaEfektif(h2.project, "R1", RES_PEKERJA)?.lingkup.jenis, "gedung");
  assert.equal(entriBersamaEfektif(h2.project, "R3", RES_PEKERJA)?.harga, 200000);
  // Harga manual di R2 = pengecualian lokal.
  const manual = 77777;
  const p3: Project = replaceSheet(h2.project, "R2", { ...sheetById(h2.project, "R2"), priceOv: { [RES_PEKERJA]: manual } });
  const j = jelaskanHarga(p3, "R2", RES_PEKERJA);
  assert.equal(j.asal, "manual");
  assert.match(j.pesan, /menutupi HSD bersama Rp 210000/);
  const pr = rencanakanHsdBersama(p3, MINTA({ harga: 220000 }));
  assert.equal(statusById(pr, "R2").status, "manual-tertahan");
  assert.deepEqual(pr.manualTertahan, ["R2"]);
  assert.equal(pr.perluKonfirmasiManual, true);
  assert.equal(pr.bisaTerapkan, false);
  assert.equal(terapkanHsdBersama(p3, pr).ok, false, "tanpa konfirmasi ditolak");
  const h3 = terapkanHsdBersama(p3, pr, { izinkanManual: true });
  assert.equal(h3.ok, true, h3.alasan);
  assert.equal(sheetById(h3.project, "R2").priceOv?.[RES_PEKERJA], 220000);
});

test("overrides node memutus warisan dari leluhur dan dilewati pratinjau", () => {
  const p0 = bangunMulti();
  const h1 = terapkanHsdBersama(p0, rencanakanHsdBersama(p0, MINTA()));
  assert.equal(h1.ok, true, h1.alasan);
  const p = updateNode(h1.project, "G2", { overrides: [RES_PEKERJA] });
  assert.equal(entriBersamaEfektif(p, "R3", RES_PEKERJA), null, "R3 di bawah G2 tidak mewarisi entri proyek");
  assert.equal(entriBersamaEfektif(p, "R1", RES_PEKERJA)?.harga, 200000, "cabang lain tetap waris");
  const pr = rencanakanHsdBersama(p, MINTA({ harga: 230000 }));
  assert.equal(statusById(pr, "R3").status, "dikecualikan");
  assert.equal(statusById(pr, "R1").status, "berubah");
});

test("pin snapshot tidak pernah dilewati; sheet lain tetap boleh berubah", () => {
  const p0 = bangunMulti();
  const pin = {
    datasetId: "UJI", versiDatasetDipin: "UJI-1", priceBookId: "SMG-2026-S2", faktorSaatPin: 1, schemaVersion: "7",
    hargaEfektif: [{ resourceId: RES_PEKERJA, datasetId: "UJI", versiDataset: "UJI-1", satuan: "OH", hargaDasarSaatPin: 150000, faktorSaatPin: 1, hargaEfektif: 150000, statusVerifikasiSaatPin: "uji" }],
    dikunciPada: AT, hashSnapshot: "catalog-pin:uji",
  };
  const p: Project = replaceSheet(p0, "R1", { ...sheetById(p0, "R1"), snapshotProyek: pin });
  const pr = rencanakanHsdBersama(p, MINTA());
  assert.equal(statusById(pr, "R1").status, "pin");
  assert.deepEqual(pr.pinTertahan, ["R1"]);
  const h = terapkanHsdBersama(p, pr);
  assert.equal(h.ok, true, h.alasan);
  assert.deepEqual(sheetById(h.project, "R1").snapshotProyek, pin, "pin utuh");
  assert.equal(sheetById(h.project, "R1").priceOv?.[RES_PEKERJA], undefined, "sheet terpin tidak ditulis");
  assert.equal(sheetById(h.project, "R2").priceOv?.[RES_PEKERJA], 200000);
});

test("node terkunci dilewati; semua terkunci = ditolak", () => {
  const p0 = bangunMulti();
  const p = updateNode(p0, "R1", { locked: true });
  const pr = rencanakanHsdBersama(p, MINTA());
  assert.equal(statusById(pr, "R1").status, "terkunci");
  const h = terapkanHsdBersama(p, pr);
  assert.equal(h.ok, true, h.alasan);
  assert.equal(sheetById(h.project, "R1").priceOv?.[RES_PEKERJA], undefined);
  assert.equal(sheetById(h.project, "R2").priceOv?.[RES_PEKERJA], 200000);
  // Kunci seluruh pohon lewat gedung.
  const semua = updateNode(p0, "L1", { locked: true });
  const pr2 = rencanakanHsdBersama(semua, MINTA({ lingkup: { jenis: "lokasi", nodeId: "L1" } }));
  assert.equal(pr2.daftar.every((d) => d.status === "terkunci"), true);
  assert.equal(pr2.bisaTerapkan, false);
  assert.equal(terapkanHsdBersama(semua, pr2).ok, false);
});

test("identitas TRDB: wilayah tidak tertukar, periode terpisah dari rentang harga", () => {
  const p = bangunMulti();
  const salah = validasiIdentitasHsd(IDENT({ wilayah: "1802" }));
  assert.ok(salah.galat.some((g) => g.includes("jangan menukar wilayah")));
  const rangeTertukar = validasiIdentitasHsd(IDENT({ periode: "1000-2000" }));
  assert.ok(rangeTertukar.galat.some((g) => g.includes("rentang harga")));
  const tanpaPeriode = validasiIdentitasHsd(IDENT({ periode: "" }));
  assert.equal(tanpaPeriode.galat.length, 0);
  assert.ok(tanpaPeriode.peringatan.some((w) => w.includes("Periode belum terbukti")));
  // Harga di luar rentang hanya peringatan; harga terapan persis yang diminta.
  const pr = rencanakanHsdBersama(p, MINTA({ identitas: IDENT({ min: 100000, max: 150000 }) }));
  assert.ok(pr.peringatan.some((w) => w.includes("di luar rentang pustaka")));
  const h = terapkanHsdBersama(p, pr);
  assert.equal(h.ok, true, h.alasan);
  assert.equal(sheetById(h.project, "R1").priceOv?.[RES_PEKERJA], 200000, "harga tidak diganti min/max");
  const entri = registriHsdBersama(h.project)[0];
  assert.equal(entri.identitas.min, 100000);
  assert.equal(entri.identitas.max, 150000);
  assert.equal(entri.identitas.periode, "2026");
});

test("identitas bertentangan untuk resource yang sama ditolak (cegah harga tertukar)", () => {
  const p = bangunMulti();
  const h = terapkanHsdBersama(p, rencanakanHsdBersama(p, MINTA()));
  assert.equal(h.ok, true, h.alasan);
  const pr = rencanakanHsdBersama(h.project, MINTA({ identitas: IDENT({ nama: "Mandor", satuan: "OH" }) }));
  assert.ok(pr.galat.some((g) => g.includes("bertentangan dengan entri HSD bersama")));
  assert.equal(terapkanHsdBersama(h.project, pr).ok, false);
  // Sumber daya proyek dengan identitas berbeda di sheet = galat sheet.
  const rusak: Project = replaceSheet(p, "R1", {
    ...sheetById(p, "R1"),
    customResources: [{ id: RES_PEKERJA, kind: "upah", name: "Mandor", unit: "OH", price: 1 }],
  });
  const pr2 = rencanakanHsdBersama(rusak, MINTA());
  assert.equal(statusById(pr2, "R1").status, "galat");
  assert.match(statusById(pr2, "R1").alasan, /cegah harga tertukar/);
});

test("K2 (A10): priceOv tanpa jejak = manual terlindungi; sesudah jurnal, pembaruan otomatis", () => {
  const p0 = bangunMulti();
  // Tiru hasil rabLink.terapkan: priceOv ditulis tanpa PriceTrace.
  const p: Project = replaceSheet(p0, "R1", { ...sheetById(p0, "R1"), priceOv: { [RES_PEKERJA]: 150000 } });
  const pr = rencanakanHsdBersama(p, MINTA());
  assert.deepEqual(pr.manualTertahan, ["R1"]);
  assert.equal(statusById(pr, "R1").asalSebelum, "manual");
  assert.equal(terapkanHsdBersama(p, pr).ok, false);
  const h = terapkanHsdBersama(p, pr, { izinkanManual: true });
  assert.equal(h.ok, true, h.alasan);
  assert.equal(sheetById(h.project, "R1").priceOv?.[RES_PEKERJA], 200000);
  // Pembaruan kedua dikenali sebagai milik HSD (bukan manual lagi).
  const pr2 = rencanakanHsdBersama(h.project, MINTA({ harga: 210000 }));
  assert.deepEqual(pr2.manualTertahan, []);
  assert.equal(statusById(pr2, "R1").asalSebelum, "hsd-bersama");
  const h2 = terapkanHsdBersama(h.project, pr2);
  assert.equal(h2.ok, true, h2.alasan);
  assert.equal(sheetById(h2.project, "R1").priceOv?.[RES_PEKERJA], 210000);
});

test("K1 (A10): indeks pustaka asli tidak melempar walau ada AHSP bersatuan kosong", async () => {
  const { muatPustaka } = await import("../../src/domain/rabDb");
  const { indeks } = await import("../../src/domain/rabLink");
  const db = await muatPustaka();
  const idx = indeks(db, "3374");
  const kosong = db.ahsp.filter((a) => !a.satuan.trim());
  assert.ok(kosong.length > 0, "pustaka asli memang punya AHSP bersatuan kosong");
  assert.ok(idx.ahspById.get(kosong[0].id), "AHSP bersatuan kosong tetap terindeks");
  assert.ok(idx.dasar.length > 0 && idx.ahspById.size > 0);
});

test("sheet baru mewarisi harga bersama (tersedia untuk analisis baru)", () => {
  const p0 = bangunMulti();
  const h = terapkanHsdBersama(p0, rencanakanHsdBersama(p0, MINTA()));
  assert.equal(h.ok, true, h.alasan);
  const p1 = addNode(h.project, { id: "R5", parentId: "G2", kind: "rab", name: "Finishing" });
  assert.equal(entriBersamaEfektif(p1, "R5", RES_PEKERJA)?.harga, 200000, "waris tanpa salinan fisik");
  const p2 = replaceSheet(p1, "R5", isiSheet([ITEM[0]]));
  const w = wariskanKeSheet(p2, "R5");
  assert.equal(w.ok, true, w.alasan);
  assert.equal(w.project.multiRab?.sheets.R5.priceOv?.[RES_PEKERJA], 200000);
  // HSP UJI.A = 0,5 × 200.000 + 2 × 2.000 = 104.000 (bukan 79.000 dengan harga lama)
  assert.equal(compute(w.project.multiRab!.sheets.R5).byId.get("I1")!.price, 104000);
});

test("pratinjau basi ditolak sebelum mutasi", () => {
  const p = bangunMulti();
  const pr = rencanakanHsdBersama(p, MINTA());
  const p2: Project = replaceSheet(p, "R1", { ...sheetById(p, "R1"), priceOv: { [RES_PEKERJA]: 123456 } });
  const h = terapkanHsdBersama(p2, pr);
  assert.equal(h.ok, false);
  assert.match(h.alasan ?? "", /basi/);
  assert.equal(h.project, p2, "tidak ada mutasi saat ditolak");
});

test("hsdTerpakai: agregasi lintas sheet dan konflik identitas dilaporkan", () => {
  const p0 = bangunMulti();
  const p1 = replaceSheet(p0, "R2", { ...sheetById(p0, "R2"), priceOv: { [RES_PEKERJA]: 180000 } });
  const daftar = hsdTerpakaiMulti(p1);
  const pekerja = daftar.find((d) => d.resourceId === RES_PEKERJA)!;
  assert.equal(pekerja.sheetIds.length, 5);
  assert.ok(pekerja.ahsp.includes("UJI.A") && pekerja.ahsp.includes("UJI.B"));
  assert.ok(pekerja.hargaPerSheet.some((x) => x.nodeId === "R2" && x.manual));
  // Konflik identitas untuk resource yang sama di sheet lain.
  const p2 = replaceSheet(p1, "R3", {
    ...sheetById(p1, "R3"),
    customResources: [{ id: RES_PEKERJA, kind: "upah", name: "Mandor", unit: "OH", price: 1 }],
  });
  const konflik = hsdTerpakaiMulti(p2).find((d) => d.resourceId === RES_PEKERJA)!;
  assert.match(konflik.konflik ?? "", /berbeda antar sheet/);
});

test("master global tidak pernah ditimpa", () => {
  const hargaMaster = RES_MAP.get("L01")!.price;
  const ahspMaster = AHSP_MAP.get("T.01")!;
  const comps = JSON.stringify(ahspMaster.comps);
  const p = bangunMulti();
  const h = terapkanHsdBersama(p, rencanakanHsdBersama(p, MINTA()));
  assert.equal(h.ok, true, h.alasan);
  assert.equal(RES_MAP.get("L01")!.price, hargaMaster);
  assert.equal(JSON.stringify(AHSP_MAP.get("T.01")!.comps), comps);
  assert.equal(compute(isiSheet()).byId.get("I1")!.price, 0.5 * 150000 + 2 * 2000, "proyek lain tetap memakai harga master");
});

test("performa: 1000 sheet + 1 aktif tetap satu lintasan, bukan O(n²)", () => {
  const nSheet = 1000;
  const nodes: MultiNode[] = [
    { id: "L", parentId: null, kind: "lokasi", name: "Lokasi", area: "1801" },
    { id: "G", parentId: "L", kind: "gedung", name: "Gedung" },
    { id: "AKTIF", parentId: "G", kind: "rab", name: "RAB aktif" },
  ];
  const sheets: Record<string, Project> = {};
  for (let i = 0; i < nSheet; i++) {
    nodes.push({ id: `R${i}`, parentId: "G", kind: "rab", name: `RAB ${i}` });
    sheets[`R${i}`] = isiSheet(ITEM.slice(0, 3));
  }
  const p: Project = { ...isiSheet(ITEM.slice(0, 3)), multiRab: { version: 1, activeId: "AKTIF", nodes, sheets } };
  assert.deepEqual(validateMulti(p), []);
  const t0 = performance.now();
  const pr = rencanakanHsdBersama(p, MINTA());
  const ms = performance.now() - t0;
  assert.equal(pr.daftar.length, nSheet + 1);
  assert.deepEqual(pr.galat, []);
  console.log(`[multiO3] pratinjau ${nSheet + 1} sheet: ${ms.toFixed(0)} ms`);
  assert.ok(ms < 10000, `pratinjau terlalu lambat: ${ms.toFixed(0)} ms`);
  // Area diwarisi dari lokasi.
  assert.equal(areaOf(p, "R0"), "1801");
  assert.equal(listSheets(p).length, nSheet + 1);
});
