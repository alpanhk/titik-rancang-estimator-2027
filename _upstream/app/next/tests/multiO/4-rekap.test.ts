// Uji O4 (A4): rekap Multi-RAB kanonis, agregasi pohon tanpa hitung ganda, rincian bab,
// opsi level pratinjau, cache per sheet, dan API ekspor untuk A6/A7.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/4-rekap.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areaOfNodeO,
  babRekapO,
  formatAngkaO,
  formatRupiahO,
  nodeListRekapO,
  rekapO,
  rekapOpsiO,
  resetRekapCacheO,
  roundO,
  sheetRekapO,
} from "@/domain/rekapO";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

const info = (name: string, over: Partial<ProjectInfo> = {}): ProjectInfo => ({
  name,
  lokasi: "Uji O4",
  tahun: 2026,
  pemilik: "Pemilik Uji",
  sumberHarga: "Data sintetis uji O4",
  acuan: "Acuan uji O4",
  overhead: 0,
  profit: 0,
  ppn: 11,
  durasi: 1,
  minggu: 0,
  luas: 0,
  lantai: 1,
  ...over,
});

function sheet(id: string, name: string, items: WorkItem[], over: Partial<ProjectInfo> = {}): Project {
  return {
    id,
    info: info(name, over),
    items,
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
  };
}

const it = (id: string, name: string, extra: Partial<WorkItem> = {}): WorkItem => ({
  id,
  level: 0,
  type: "item",
  name,
  unit: "m3",
  ...extra,
});
const grp = (id: string, name: string, level = 0): WorkItem => ({ id, level, type: "group", name });

// S1: overhead 10%, PPN 11%, bulat 1.000. direct 2×1.000 + 1×5.000 = 7.000
//     A = 7.700; PPN = 847; total = 8.547; bulat = 8.000.
const S1 = () =>
  sheet(
    "P-S1",
    "RAB Gedung A",
    [
      grp("s1g1", "Pekerjaan A"),
      it("s1i1", "Item A", { level: 1, qty: 2, price: 1000 }),
      grp("s1g2", "Pekerjaan B"),
      it("s1i2", "Item B", { level: 1, qty: 1, price: 5000 }),
    ],
    { overhead: 10, profit: 0, ppn: 11, rounding: 1000, roundDown: true },
  );

// S2: overhead 0%, profit 20%, PPN 10%, bulat 100. direct 3.000 + 1.100 NONPPN = 4.100
//     A = 4.920; X = 1.100; DPP = 3.820; PPN = 382; total = 5.302; bulat = 5.300.
const S2 = () =>
  sheet(
    "P-S2",
    "RAB Struktur B",
    [
      grp("s2g1", "Pekerjaan Struktur"),
      it("s2i1", "Item normal", { level: 1, qty: 1, price: 3000 }),
      it("s2i2", "Item NONPPN", { level: 1, qty: 1, price: 1100, source: "[NONPPN]" }),
    ],
    { overhead: 0, profit: 20, ppn: 10, rounding: 100, roundDown: true },
  );

// S3: overhead 5%, profit 5%, PPN 11%, bulat 1.000. direct 4×250 = 1.000; A = 1.100; PPN 121; total 1.221; bulat 1.000.
const S3 = () =>
  sheet(
    "P-S3",
    "RAB Arsitektur B",
    [grp("s3g1", "Pekerjaan Arsitektur"), it("s3i1", "Item arsitektur", { level: 1, qty: 4, price: 250 })],
    { overhead: 5, profit: 5, ppn: 11, rounding: 1000, roundDown: true },
  );

// S4: tanpa markup, PPN 5%, tanpa pembulatan. direct 10.000; A 10.000; PPN 500; total 10.500.
const S4 = () =>
  sheet("P-S4", "RAB MEP C", [grp("s4g1", "Pekerjaan MEP"), it("s4i1", "Item MEP", { level: 1, qty: 1, price: 10000 })], {
    overhead: 0,
    profit: 0,
    ppn: 5,
    rounding: 0,
  });

interface Fixture {
  p: Project;
  s1: Project;
  s2: Project;
  s3: Project;
  s4: Project;
}

// Pohon: L1(1801) > G1(sheet S1), G2 > R2(aktif, S2), R3(S3); L2(1802) > G3 > R4(S4).
function fixture(): Fixture {
  // Kontrak O1: seluruh sheet berbagi id kontainer proyek induk; identitas tampilan dari node.name.
  const CID = "P-MULTI";
  const s1 = { ...S1(), id: CID };
  const s2 = { ...S2(), id: CID };
  const s3 = { ...S3(), id: CID };
  const s4 = { ...S4(), id: CID };
  const p: Project = {
    ...s2,
    id: CID,
    multiRab: {
      version: 1,
      activeId: "R2",
      nodes: [
        { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" },
        { id: "G1", parentId: "L1", kind: "gedung", name: "Asrama A" },
        { id: "G2", parentId: "L1", kind: "gedung", name: "Asrama B" },
        { id: "R2", parentId: "G2", kind: "rab", name: "Struktur B" },
        { id: "R3", parentId: "G2", kind: "rab", name: "Arsitektur B" },
        { id: "L2", parentId: null, kind: "lokasi", name: "Lampung Tengah", area: "1802" },
        { id: "G3", parentId: "L2", kind: "gedung", name: "Gedung C" },
        { id: "R4", parentId: "G3", kind: "rab", name: "MEP C" },
      ],
      sheets: { G1: s1, R3: s3, R4: s4 },
    },
  };
  return { p, s1, s2, s3, s4 };
}

test("O4.01 proyek tunggal tanpa multiRab: satu baris implisit, angka kanonis persis", () => {
  resetRekapCacheO();
  const s1 = S1();
  const r = rekapO(s1);
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].id, "P-S1");
  assert.equal(r.rows[0].kind, "rab");
  approx(r.rows[0].dasar, 7700);
  approx(r.rows[0].ppn, 847);
  approx(r.rows[0].total, 8547);
  approx(r.bulat, 8000);
  approx(r.dasar, 7700);
  approx(r.ppn, 847);
  approx(r.total, 8547);
  approx(r.dpp, 7700);
  approx(r.x, 0);
  approx(r.direct, 7000);
  approx(r.markup, 700);
  assert.equal(r.sheetCount, 1);
  assert.equal(r.preview, false);
  // Tidak mengaktifkan multi hanya karena dibaca:
  assert.equal(s1.multiRab, undefined);
});

test("O4.02 pohon: agregasi inklusif tiap induk = jumlah keturunan sekali, tanpa subtotal ganda", () => {
  resetRekapCacheO();
  const { p } = fixture();
  const r = rekapO(p);
  assert.deepEqual(r.rows.map((x) => x.id), ["L1", "G1", "G2", "R2", "R3", "L2", "G3", "R4"]);
  assert.equal(r.sheetCount, 4);
  approx(r.dasar, 7700 + 4920 + 1100 + 10000);
  approx(r.ppn, 847 + 382 + 121 + 500);
  approx(r.total, 8547 + 5302 + 1221 + 10500);
  approx(r.bulat, 8000 + 5300 + 1000 + 10500);
  approx(r.x, 1100);
  approx(r.direct, 7000 + 4100 + 1000 + 10000);
  approx(r.markup, 700 + 820 + 100 + 0);
  const by = new Map(r.rows.map((x) => [x.id, x]));
  approx(by.get("L1")!.dasar, 13720);
  approx(by.get("G2")!.dasar, 6020);
  approx(by.get("G2")!.ppn, 503);
  approx(by.get("L2")!.dasar, 10000);
  // Baris induk inklusif: menjumlahkan SEMUA baris akan hitung ganda (bukti angka berbeda).
  const sumAll = r.rows.reduce((s, x) => s + x.total, 0);
  assert.notEqual(Math.round(sumAll), Math.round(r.total));
  // Jumlah baris leaf = total hasil (tidak ada yang terlewat/hitungan dua kali).
  const sumLeaf = r.rows.filter((x) => x.leaf).reduce((s, x) => s + x.total, 0);
  approx(sumLeaf, r.total);
  // RAB yang sama tidak dihitung dua kali: tiap id sheet muncul sekali di baris leaf.
  assert.equal(r.rows.filter((x) => x.hasSheet && x.leaf).length, 4);
});

test("O4.03 drilldown rootId: subtree saja, total = agregat node itu", () => {
  resetRekapCacheO();
  const { p, s2, s3 } = fixture();
  const r = rekapO(p, "G2");
  assert.deepEqual(r.rows.map((x) => x.id), ["G2", "R2", "R3"]);
  approx(r.dasar, 4920 + 1100);
  approx(r.ppn, 382 + 121);
  approx(r.total, 5302 + 1221);
  assert.equal(r.sheetCount, 2);
  // Baris R2 memakai sheet aktif (p), R3 dari sheets.
  approx(r.rows.find((x) => x.id === "R2")!.dasar, sheetRekapO(p).summary.a);
  approx(sheetRekapO(p).summary.a, sheetRekapO(s2).summary.a);
  approx(r.rows.find((x) => x.id === "R3")!.dasar, sheetRekapO(s3).summary.a);
  // rootId tak dikenal ditolak jujur (kosong + alasan), bukan diam-diam seluruh pohon.
  const bad = rekapO(p, "TIDAK-ADA");
  assert.equal(bad.rows.length, 0);
  assert.ok(bad.issues.some((x) => x.includes("tidak ditemukan")));
  assert.equal(bad.ok, false);
});

test("O4.04 rincian bab: Σ dasar bab = A sheet, Σ PPN bab = PPN sheet, tanpa subtotal ganda", () => {
  resetRekapCacheO();
  const s1 = S1();
  const sr = sheetRekapO(s1);
  assert.equal(sr.status, "ok");
  assert.equal(sr.bab.length, 2);
  const a = sr.bab.find((b) => b.name === "Pekerjaan A")!;
  const b = sr.bab.find((b) => b.name === "Pekerjaan B")!;
  approx(a.dasar, 2200);
  approx(a.ppn, 242);
  approx(b.dasar, 5500);
  approx(b.ppn, 605);
  approx(sr.bab.reduce((s, x) => s + x.dasar, 0), sr.summary.a);
  approx(sr.bab.reduce((s, x) => s + x.ppn, 0), sr.summary.pajak);
  // NONPPN tetap dikeluarkan dari DPP bab.
  const s2 = S2();
  const sr2 = sheetRekapO(s2);
  assert.equal(sr2.bab.length, 1);
  approx(sr2.bab[0].dasar, 4920);
  approx(sr2.bab[0].ppn, 382);
  approx(sr2.bab[0].nonppnItems, 1);
});

test("O4.05 status jujur: kosong, belum lengkap, gagal, tanpa sheet dibedakan", () => {
  resetRekapCacheO();
  // Kosong: tidak ada item.
  const kosong = sheet("P-KOSONG", "Kosong", [grp("kg", "Bab kosong")]);
  assert.equal(sheetRekapO(kosong).status, "kosong");
  // Belum lengkap: item tanpa harga/AHSP -> galat kanonis, bukan dianggap nol lengkap.
  const belum = sheet("P-BELUM", "Belum lengkap", [it("bi1", "Item tanpa harga", { qty: 1 })]);
  const srBelum = sheetRekapO(belum);
  assert.equal(srBelum.status, "belum-lengkap");
  assert.ok(srBelum.issues.some((m) => m.includes("Harga langsung belum ada")));
  assert.equal(rekapO(belum).final, false);
  // Gagal: item duplikat id ditolak mesin kanonis.
  const gagal = sheet("P-GAGAL", "Gagal", [it("dup", "A", { qty: 1, price: 1 }), it("dup", "B", { qty: 1, price: 1 })]);
  const srGagal = sheetRekapO(gagal);
  assert.equal(srGagal.status, "gagal");
  assert.ok(srGagal.error);
  // Node RAB tanpa sheet.
  const { p } = fixture();
  const mr = p.multiRab!;
  const tanpa = { ...p, multiRab: { ...mr, sheets: { ...mr.sheets, R4: undefined as unknown as Project } } } as Project;
  const rowR4 = rekapO(tanpa).rows.find((x) => x.id === "R4")!;
  assert.equal(rowR4.status, "tanpa-sheet");
  approx(rowR4.dasar, 0);
  assert.equal(rekapO(tanpa).tanpaSheetSheets, 1);
  assert.equal(rekapO(tanpa).final, false);
});

test("O4.06 integritas pohon: siklus, yatim, id ganda, sheet yatim dilaporkan tidak crash", () => {
  resetRekapCacheO();
  const base = S1();
  const p: Project = {
    ...base,
    id: "P-RUSAK",
    multiRab: {
      version: 1,
      activeId: "A",
      nodes: [
        { id: "A", parentId: "B", kind: "lokasi", name: "A" },
        { id: "B", parentId: "A", kind: "lokasi", name: "B" },
        { id: "C", parentId: "HILANG", kind: "gedung", name: "C" },
        { id: "D", parentId: null, kind: "rab", name: "D" },
        { id: "D", parentId: null, kind: "rab", name: "D ganda" },
      ],
      sheets: { Z: S3() },
    },
  };
  const r = rekapO(p);
  assert.ok(r.issues.some((x) => x.includes("Siklus")));
  assert.ok(r.issues.some((x) => x.includes("yatim")));
  assert.ok(r.issues.some((x) => x.includes("ganda")));
  assert.ok(r.issues.some((x) => x.includes("Sheet nonaktif Z")));
  // Tetap mengembalikan baris untuk node yang dapat dibaca, tanpa berhenti.
  assert.ok(r.rows.length >= 3);
  // Area diwariskan dari induk.
  assert.equal(areaOfNodeO(p, "C"), ""); // C tidak punya induk valid
  const { p: ok } = fixture();
  assert.equal(areaOfNodeO(ok, "R2"), "1801");
  assert.equal(areaOfNodeO(ok, "R4"), "1802");
  assert.equal(nodeListRekapO(ok).find((n) => n.id === "R2")!.area, "1801");
});

test("O4.07 opsi level: bawaan = kanonis persis; pratinjau level diterapkan sekali dan tidak menulis proyek", () => {
  resetRekapCacheO();
  const { p } = fixture();
  const dasar = rekapO(p);
  const sama = rekapOpsiO(p, undefined, { ppnLevel: "sheet", overheadLevel: "sheet", profitLevel: "sheet", roundingLevel: "sheet" });
  assert.deepEqual(sama.rows, dasar.rows);
  assert.equal(sama.dasar, dasar.dasar);
  assert.equal(sama.total, dasar.total);
  assert.equal(sama.preview, false);

  // Tarif aktif R2: overhead 0, profit 20, PPN 10. Level proyek menerapkan sekali.
  const proyek = rekapOpsiO(p, undefined, { ppnLevel: "proyek", overheadLevel: "proyek", profitLevel: "proyek", roundingLevel: "proyek" });
  assert.equal(proyek.preview, true);
  approx(proyek.direct, 22100);
  approx(proyek.markup, 22100 * 0.2);
  approx(proyek.dasar, 22100 * 1.2);
  approx(proyek.ppn, (22100 * 1.2 - 1100) * 0.1);
  approx(proyek.total, 22100 * 1.2 + (22100 * 1.2 - 1100) * 0.1);
  approx(proyek.bulat, roundO(proyek.total, 1000, true));
  // Data proyek tidak berubah oleh pratinjau.
  approx(sheetRekapO(p).summary.a, 4920);
  approx(dasar.dasar, 23720);
});

test("O4.08 opsi pembulatan per gedung: tiap unit dibulatkan sekali, jumlah unit = total", () => {
  resetRekapCacheO();
  const { p } = fixture();
  const r = rekapOpsiO(p, undefined, { ppnLevel: "sheet", overheadLevel: "sheet", profitLevel: "sheet", roundingLevel: "gedung", rounding: 1000, roundDown: true });
  // G1 total 8.547 -> 8.000; G2 total 6.523 -> 6.000; G3/R4 total 10.500 -> 10.000.
  approx(r.bulat, 8000 + 6000 + 10000);
  approx(r.total, 8547 + 5302 + 1221 + 10500);
  approx(r.pembulatan, r.bulat - r.total);
  // Level proyek membulatkan sekali: 25.570 -> 25.000 (beda dari per gedung).
  const pr = rekapOpsiO(p, undefined, { ppnLevel: "sheet", overheadLevel: "sheet", profitLevel: "sheet", roundingLevel: "proyek", rounding: 1000, roundDown: true });
  approx(pr.bulat, 25000);
});

test("O4.09 cache per sheet aman: objek sama = hasil sama, objek berubah = hitung ulang, tidak mencampur sheet", () => {
  resetRekapCacheO();
  const s1 = S1();
  const s2 = S2();
  const a = sheetRekapO(s1);
  const b = sheetRekapO(s1);
  assert.equal(a, b);
  const c = sheetRekapO(s2);
  assert.notEqual(a, c);
  approx(a.summary.pajak, 847);
  approx(c.summary.pajak, 382);
  // Proyek immutable: salinan dengan PPN berbeda harus menghasilkan angka berbeda.
  const s1b: Project = { ...s1, info: { ...s1.info, ppn: 20 } };
  const d = sheetRekapO(s1b);
  assert.notEqual(a, d);
  approx(d.summary.pajak, (7700 * 20) / 100);
  // Cache dibuang tanpa menyentuh data.
  resetRekapCacheO();
  const e = sheetRekapO(s1);
  assert.notEqual(a, e);
  approx(e.summary.pajak, a.summary.pajak);
});

test("O4.10 bab gabungan & format Indonesia untuk API ekspor A6/A7", () => {
  resetRekapCacheO();
  const { p } = fixture();
  const bab = babRekapO(p);
  approx(bab.reduce((s, b) => s + b.dasar, 0), 23720);
  approx(bab.reduce((s, b) => s + b.ppn, 0), 1850);
  // Bab dengan nama sama antar sheet digabung satu baris.
  const struktur = bab.filter((b) => b.name === "Pekerjaan Struktur");
  assert.equal(struktur.length, 1);
  assert.equal(struktur[0].sheets, 1);
  assert.equal(formatAngkaO(1234567.89, 2), "1.234.567,89");
  assert.equal(formatAngkaO(0, 2), "0,00");
  assert.equal(formatRupiahO(1234567.89), "Rp 1.234.568");
  assert.equal(formatRupiahO(-0), "Rp 0");
  assert.equal(roundO(1221, 1000, true), 1000);
  assert.equal(roundO(1221, 1000, false), 1000);
  assert.equal(roundO(1500, 1000, false), 2000);
  assert.equal(roundO(1500, 0, true), 1500);
});

test("O4.11 bab bersarang: item di sub-bab masuk bab tingkat atas, item akar ke 'Tanpa bab'", () => {
  resetRekapCacheO();
  const s = sheet(
    "P-NEST",
    "Nested",
    [
      grp("b1", "BAB I"),
      grp("b1a", "Sub A", 1),
      it("i1", "Item nested", { level: 2, qty: 1, price: 1000 }),
      it("i2", "Item langsung bab", { level: 1, qty: 1, price: 2000 }),
      it("i3", "Item akar", { level: 0, qty: 1, price: 3000 }),
    ],
    { overhead: 0, profit: 0, ppn: 0 },
  );
  const sr = sheetRekapO(s);
  const babI = sr.bab.find((b) => b.name === "BAB I")!;
  const tanpa = sr.bab.find((b) => b.name === "Tanpa bab")!;
  approx(babI.dasar, 3000);
  assert.equal(babI.items, 2);
  approx(tanpa.dasar, 3000);
  assert.equal(tanpa.items, 1);
  approx(sr.bab.reduce((x, b) => x + b.dasar, 0), 6000);
});

test("O4.12 NONPPN di akar tanpa bab: X masuk 'Tanpa bab' dan DPP tetap A − X", () => {
  resetRekapCacheO();
  const s = sheet(
    "P-X",
    "X",
    [
      it("x1", "NONPPN akar", { qty: 1, price: 1000, source: "[NONPPN]" }),
      it("x2", "Kena pajak", { qty: 1, price: 1000 }),
    ],
    { overhead: 10, profit: 0, ppn: 11 },
  );
  const sr = sheetRekapO(s);
  approx(sr.summary.a, 2200);
  approx(sr.summary.x, 1000);
  approx(sr.summary.dpp, 1200);
  approx(sr.summary.pajak, 132);
  assert.equal(sr.bab.length, 1);
  approx(sr.bab[0].dasar, 2200);
  approx(sr.bab[0].ppn, 132);
  assert.equal(sr.bab[0].nonppnItems, 1);
});

test("O4.13 proyek kosong & objek sheet ganda: status jujur, tidak dihitung dua kali", () => {
  resetRekapCacheO();
  const kosong = sheet("P-EMPTY", "Kosong", []);
  const rk = rekapO(kosong);
  assert.equal(rk.rows.length, 1);
  assert.equal(rk.rows[0].status, "kosong");
  assert.equal(rk.final, false);
  approx(rk.total, 0);

  // Semua sheet sah BERBAGI id kontainer (O1), jadi duplikat sejati = objek Project yang
  // sama dirujuk dua node. Id sama pada objek berbeda bukan duplikat.
  const shared = S1();
  const aktif = S3();
  const p: Project = {
    ...aktif,
    id: "P-DUP",
    multiRab: {
      version: 1,
      activeId: "G1",
      nodes: [
        { id: "G1", parentId: null, kind: "gedung", name: "G1" },
        { id: "G2", parentId: null, kind: "gedung", name: "G2" },
        { id: "G3", parentId: null, kind: "gedung", name: "G3" },
      ],
      sheets: { G2: shared, G3: shared },
    },
  };
  const r = rekapO(p);
  assert.equal(r.sheetCount, 2); // sheet aktif + objek shared sekali
  approx(r.dasar, 1100 + 7700);
  assert.ok(r.issues.some((x) => x.includes("Objek sheet yang sama")));
  assert.equal(r.rows.find((x) => x.id === "G3")!.status, "belum-lengkap");
  assert.equal(r.ok, false);
});

test("O4.14 alokasi pembulatan: jumlah bulat baris akar = bulat hasil (tidak ada selisih hilang)", () => {
  resetRekapCacheO();
  const { p } = fixture();
  const r = rekapOpsiO(p, undefined, { roundingLevel: "gedung", rounding: 1000, roundDown: true });
  const sumRoot = r.rows.filter((x) => x.parentId === null).reduce((s, x) => s + (x.bulat ?? 0), 0);
  approx(sumRoot, r.bulat);
});

