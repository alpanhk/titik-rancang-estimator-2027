// Uji A7 (P7) — dokumen 08/09: 12 kolom KOLOM, hierarki bab/subbab identik RAB,
// subtotal bersih per item sekali, rincian bertingkat bertanda, tabel aktif vs rincian lama,
// volume manual langsung + ekspresi asli, metadata warisan, mode dan saklar tampilan.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP7/1-doc.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import {
  VOLUME_DOC_COLUMNS,
  buildVolumeDoc,
  flattenVolumeDoc,
  volumeDocCells,
} from "@/domain/volumeP7";

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

const info = (name = "Proyek Dokumen Uji"): ProjectInfo => ({
  name, lokasi: "Lampung Selatan", tahun: 2026, pemilik: "Pemilik Uji", sumberHarga: "Survei sintetis",
  acuan: "Acuan uji", overhead: 5, profit: 5, ppn: 11, durasi: 20, minggu: 1, luas: 100, lantai: 2,
});

const proj = (items: WorkItem[], extra: Partial<Project> = {}): Project => ({
  id: "P-DOC", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
});

const tDinding: VolumeTable = {
  id: "VT-1",
  name: "Plesteran A-05",
  schema: 1,
  columns: [
    { id: "VC-P", name: "Panjang", type: "number", unit: "m", role: "dimension" },
    { id: "VC-L", name: "Lebar", type: "number", unit: "m", role: "dimension" },
    { id: "VC-JML", name: "Jumlah", type: "number" },
    { id: "VC-KOEF", name: "Koefisien", type: "number" },
    { id: "VC-KET", name: "Keterangan", type: "text" },
    { id: "VC-ISI", name: "Isi", type: "formula", role: "output" },
  ],
  rows: [
    { id: "VTR-1", cells: { "VC-P": { raw: "10", value: 10 }, "VC-L": { raw: "3,5", value: 3.5 }, "VC-JML": { value: 1 }, "VC-KOEF": { value: 1 }, "VC-KET": { value: "Sisi luar" }, "VC-ISI": { raw: "=VC-P*VC-L", value: 35 } } },
    { id: "VTR-2", cells: { "VC-P": { value: 2 }, "VC-L": { value: 1 }, "VC-JML": { value: 2 }, "VC-KOEF": { value: 1.5 }, "VC-KET": { value: "Sisi dalam" }, "VC-ISI": { raw: "=VC-P*VC-L*VC-JML*VC-KOEF", value: 6 } } },
  ],
  outputColumnId: "VC-ISI",
};

// Data sintetis berlabel uji; semua angka dihitung tangan di komentar.
const project = () =>
  proj([
    { id: "G1", level: 0, type: "group", name: "BAB I PEKERJAAN DINDING", meta: { lantai: "1", grid: "A-1", gambar: "A-05", revisi: "2" } },
    { id: "G2", level: 1, type: "group", name: "Sub Dinding", meta: { zona: "A" } },
    // 10×3,5 − 2×0,9×2,1 − 3×1,5×1,2 = 35 − 3,78 − 5,4 = 25,82 m²
    { id: "I1", level: 2, type: "item", name: "Dinding pasangan", unit: "m²",
      vol: [
        { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
        { id: "VR-2", ket: "Dikurangi pintu", kind: "pl", n: -2, p: 0.9, l: 2.1 },
        { id: "VR-3", ket: "Dikurangi jendela", kind: "pl", n: -3, p: 1.5, l: 1.2 },
      ] },
    // keluaran tabel aktif 35 + 6 = 41; rincian lama 999 DIABAIKAN (anti hitung ganda)
    { id: "I2", level: 2, type: "item", name: "Plesteran", unit: "m²",
      vol: [{ id: "VR-OLD", ket: "Rincian lama", kind: "n", n: 999 }],
      volTables: [tDinding], activeVolTableId: "VT-1" },
    // volume manual langsung + ekspresi asli
    { id: "I3", level: 2, type: "item", name: "Galian", unit: "m³", qty: 4.32, qtyExpr: "=0,3*0,3*4*12" },
    // trapesium: 1 × 10 × ((2+4)/2) × 1,5 = 45 kg
    { id: "I4", level: 2, type: "item", name: "Besi trapesium", unit: "kg",
      vol: [{ id: "VR-TRAP", ket: "Galian trapesium", kind: "trap", n: 1, p: 10, l: 2, l2: 4, t: 1.5 }] },
    // keliling: 1 × 2 × (0,2+0,3) × 10 = 10 m²
    { id: "I5", level: 2, type: "item", name: "Bekisting kolom", unit: "m²",
      vol: [{ id: "VR-KEL", ket: "Bekisting kolom", kind: "keliling", n: 1, p: 10, l: 0.2, t: 0.3 }] },
    // faktor: 2 × 1 × 1 × 1 × 150 = 300 kg
    { id: "I6", level: 2, type: "item", name: "Rasio besi", unit: "kg",
      vol: [{ id: "VR-FAK", ket: "Rasio besi", kind: "faktor", n: 2, p: 1, l: 1, t: 1, k: 150 }] },
    { id: "I7", level: 2, type: "item", name: "Tanpa volume", unit: "m'" },
  ]);

const groupOf = (d: ReturnType<typeof buildVolumeDoc>, itemId: string) => {
  const g = d.groups.find((x) => x.itemId === itemId);
  assert.ok(g, `grup ${itemId} tidak ada`);
  return g;
};

test("12 kolom persis urutan aturan KOLOM", () => {
  const d = buildVolumeDoc(project());
  assert.deepEqual([...d.columns], ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"]);
  assert.deepEqual([...VOLUME_DOC_COLUMNS], [...d.columns]);
});

test("hierarki bab/subbab identik RAB (nomor, induk, urutan pita)", () => {
  const d = buildVolumeDoc(project());
  assert.deepEqual(
    d.chapters.map((c) => [c.no, c.name, c.level, c.parentNo ?? null]),
    [["I", "BAB I PEKERJAAN DINDING", 0, null], ["I.1", "Sub Dinding", 1, "I"]],
  );
  const g = groupOf(d, "I1");
  assert.deepEqual(g.chapterPath?.map((x) => x.no), ["I", "I.1"]);
  const bands = flattenVolumeDoc(d).filter((b) => b.kind === "chapter").map((b) => (b.kind === "chapter" ? b.chapter.no : ""));
  assert.deepEqual(bands, ["I", "I.1"], "pita bab/subbab tidak berulang atau hilang");
});

test("subtotal bersih per item hanya sekali; rincian menjumlah ke neto", () => {
  const d = buildVolumeDoc(project());
  const g = groupOf(d, "I1");
  assert.equal(g.rows[0].kind, "item");
  assert.equal(g.rows[0].volume, 25.82);
  assert.equal(g.total, 25.82);
  assert.equal(g.rows.filter((r) => r.kind === "item").length, 1);
  assert.equal(g.rows.filter((r) => r.kind === "detail").length, 3);
  const detailSum = g.rows.filter((r) => r.kind === "detail").reduce((s, r) => s + (r.isi ?? 0), 0);
  approx(detailSum, 25.82);
  // Seluruh model: satu baris item per pekerjaan, tidak ada baris subtotal lain.
  assert.equal(d.groups.length, 7);
  assert.equal(d.groups.flatMap((x) => x.rows).filter((r) => r.kind === "item").length, 7);
});

test("rincian bertingkat: dimensi, LUAS/ISI, JML mutlak, KOEF bertanda, ISI", () => {
  const d = buildVolumeDoc(project());
  const rows = groupOf(d, "I1").rows.filter((r) => r.kind === "detail");
  const r1 = rows.find((r) => r.uraian === "Dinding bersih")!;
  assert.deepEqual([r1.pjg, r1.lbr, r1.tinggi, r1.luasIsi, r1.jml, r1.koef, r1.isi], [10, 3.5, undefined, 35, 1, 1, 35]);
  const r2 = rows.find((r) => r.uraian.includes("pintu"))!;
  approx(r2.luasIsi!, 1.89);
  assert.equal(r2.jml, 2);
  assert.equal(r2.koef, -1);
  approx(r2.isi!, -3.78);
  assert.ok(r2.uraian.startsWith("− "), "potongan tidak bertanda");
  // Volume pada baris rincian = kontribusi (bukan subtotal item berulang).
  assert.equal(r2.volume, r2.isi);
});

test("trapesium mempertahankan L2 (di KET) dan luas antara dari mesin yang sama", () => {
  const d = buildVolumeDoc(project());
  const r = groupOf(d, "I4").rows[1];
  assert.equal(r.luasIsi, 45);
  assert.equal(r.jml, 1);
  assert.equal(r.koef, 1);
  assert.equal(r.isi, 45);
  assert.equal(r.l2, 4);
  assert.ok(r.ket.includes("L2=4"), r.ket);
});

test("keliling dan faktor: KOEFISIEN memuat faktor, ISI tetap hasil mesin", () => {
  const d = buildVolumeDoc(project());
  const kel = groupOf(d, "I5").rows[1];
  assert.equal(kel.luasIsi, 10);
  assert.equal(kel.isi, 10);
  const fak = groupOf(d, "I6").rows[1];
  assert.equal(fak.luasIsi, 1);
  assert.equal(fak.jml, 2);
  assert.equal(fak.koef, 150);
  assert.equal(fak.isi, 300);
});

test("tabel aktif: hanya keluaran tabel aktif; rincian lama dilaporkan diabaikan", () => {
  const d = buildVolumeDoc(project());
  const g = groupOf(d, "I2");
  assert.equal(g.sourceKind, "table");
  assert.equal(g.total, 41);
  const details = g.rows.filter((r) => r.kind === "detail");
  assert.equal(details.length, 2);
  assert.deepEqual(details.map((r) => r.isi), [35, 6]);
  assert.deepEqual(details.map((r) => r.pjg), [10, 2]);
  assert.deepEqual(details.map((r) => r.jml), [1, 2]);
  assert.deepEqual(details.map((r) => r.koef), [1, 1.5]);
  assert.ok(g.rows[0].ket.includes("keluaran tabel"), g.rows[0].ket);
  assert.ok(g.rows[0].ket.includes("rincian lama diabaikan"), g.rows[0].ket);
  assert.ok(!g.rows.some((r) => r.isi === 999), "rincian lama ikut dihitung");
});

test("volume manual langsung menyebut ekspresi asli; tanpa rincian", () => {
  const d = buildVolumeDoc(project());
  const g = groupOf(d, "I3");
  assert.equal(g.sourceKind, "qty");
  assert.equal(g.total, 4.32);
  assert.equal(g.rows.length, 1);
  assert.ok(g.rows[0].ket.includes("volume manual langsung"), g.rows[0].ket);
  assert.ok(g.rows[0].ket.includes("=0,3*0,3*4*12"), g.rows[0].ket);
});

test("kosong ≠ nol: item tanpa volume ditandai, bukan 0 final", () => {
  const d = buildVolumeDoc(project());
  const g = groupOf(d, "I7");
  assert.equal(g.empty, true);
  assert.equal(g.total, 0);
  assert.ok(g.rows[0].ket.includes("volume belum diisi"), g.rows[0].ket);
  assert.ok(d.issues.some((i) => i.itemId === "I7" && i.code === "VOL-ROW-VALUE"), "isu volume kosong tidak dilaporkan");
  assert.ok(!d.units.some((u) => u.unit === "m'"), "item kosong dihitung sebagai 0");
});

test("metadata warisan bab→sub→item tampil; saklar menyembunyikan tanpa menghapus", () => {
  const d = buildVolumeDoc(project());
  const ket = groupOf(d, "I1").rows[0].ket;
  for (const t of ["Lantai 1", "As A-1", "Gambar A-05 rev.2", "Zona A"]) assert.ok(ket.includes(t), `${t} hilang dari: ${ket}`);
  const tanpaAs = buildVolumeDoc(project(), { showGrid: false });
  assert.ok(!groupOf(tanpaAs, "I1").rows[0].ket.includes("As A-1"));
  const tanpaGambar = buildVolumeDoc(project(), { showDrawing: false, showFloor: false });
  assert.ok(!groupOf(tanpaGambar, "I1").rows[0].ket.includes("Gambar"));
  assert.ok(!groupOf(tanpaGambar, "I1").rows[0].ket.includes("Lantai"));
});

test("bruto dan potongan dihitung, neto sekali", () => {
  const d = buildVolumeDoc(project());
  const g = groupOf(d, "I1");
  assert.equal(g.bruto, 35);
  approx(g.potongan!, 9.18);
  assert.equal(g.total, 25.82);
  approx(g.bruto! - g.potongan!, g.total);
  assert.ok(g.rows[0].ket.includes("potongan"), g.rows[0].ket);
});

test("mode ringkas tanpa rincian; detail-teknis memuat rumus dan ID", () => {
  const ring = buildVolumeDoc(project(), { mode: "ringkas" });
  assert.ok(ring.groups.every((g) => g.rows.length === 1));
  const tek = buildVolumeDoc(project(), { mode: "detail-teknis" });
  const r = groupOf(tek, "I1").rows.find((x) => x.uraian === "Dinding bersih")!;
  assert.ok(r.ket.includes("rumus"), r.ket);
  assert.ok(r.ket.includes("ID VR-1"), r.ket);
  assert.ok(r.ket.includes("Lantai 1"), "metadata rincian detail-teknis hilang");
  const kon = groupOf(buildVolumeDoc(project()), "I1").rows.find((x) => x.uraian === "Dinding bersih")!;
  assert.ok(!kon.ket.includes("rumus"), "mode konvensional memuat rumus");
});

test("satuan berbeda tidak pernah dijumlahkan; total campuran tidak terbit", () => {
  const d = buildVolumeDoc(project());
  const by = new Map(d.units.map((u) => [u.unit, u.total]));
  approx(by.get("m²")!, 25.82 + 41 + 10);
  approx(by.get("kg")!, 45 + 300);
  approx(by.get("m³")!, 4.32);
  assert.equal(by.size, 3);
  assert.equal(d.totalMixed, true);
  assert.equal(d.total, 0, "total campuran satuan diterbitkan");
  assert.equal(d.totalUnit, undefined);
});

test("pemetaan 12 sel: item membawa VOLUME/SAT sekali, rincian tanpa VOLUME", () => {
  const d = buildVolumeDoc(project());
  const g = groupOf(d, "I1");
  const cellsItem = volumeDocCells(g.rows[0]);
  assert.equal(cellsItem.length, 12);
  assert.equal(cellsItem[10], 25.82);
  assert.equal(cellsItem[11], "m²");
  assert.equal(cellsItem[9], undefined);
  const r1 = g.rows[1];
  const cellsDetail = volumeDocCells(r1);
  assert.equal(cellsDetail.length, 12);
  assert.equal(cellsDetail[10], undefined, "VOLUME dicetak ulang di rincian");
  assert.equal(cellsDetail[11], undefined, "SAT dicetak ulang di rincian");
  assert.equal(cellsDetail[9], 35);
  const kosong = groupOf(d, "I7");
  assert.equal(volumeDocCells(kosong.rows[0])[10], undefined, "item kosong mencetak 0");
});

test("deterministik: dua pembangunan memberi model sama", () => {
  const a = buildVolumeDoc(project(), { mode: "detail-teknis" });
  const b = buildVolumeDoc(project(), { mode: "detail-teknis" });
  assert.deepEqual(a, b);
});
