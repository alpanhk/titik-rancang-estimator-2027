// Uji penerimaan Q7 (III-D PROFESSIONAL CONSTRUCTION DOCUMENTS) - matriks:
// laporan volume standar 12 kolom (NO, URAIAN PEKERJAAN, KET, PJG, LBR, TINGGI, LUAS/ISI,
// JML, KOEFISIEN, ISI, VOLUME, SAT) + laporan kustom + laporan audit rinci + parameter
// opsional + sumber perhitungan + rujukan gambar + identitas gedung + lantai/lokasi +
// formula traceability + kode item + subtotal + grand total + penomoran otomatis +
// header/footer + area tanda tangan + print preview + PDF + XLSX editable + page break +
// heading tabel berulang + ukuran kertas + margin + orientasi, dengan SATU revisi
// perhitungan untuk semua dokumen terkait dan alur dokumen yang sudah ada.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/q7/1-acceptance.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute } from "@/domain/compute";
import {
  VOLUME_DOC_COLUMNS,
  buildVolumeDoc,
  flattenVolumeDoc,
  normalizeVolumeDocOptions,
  volumeDocCellsFor,
  volumeRowExpr,
} from "@/domain/volumeP7";
import type { VolumeDocColumn } from "@/domain/volumeP7";
import {
  buildVolumePdf,
  buildVolumeXlsx,
  normalizeVolumeExportOptions,
  volumeExportSummary,
} from "@/domain/volumeP8";
import { G1, backupVolumeWith, rekapVolumeWith } from "@/domain/reports/g1";
import { REPORT60_META, REPORT_BUILDERS, reportIdOf, reportKeyOf } from "@/domain/reports";
import { cellIssues, validateFinal } from "@/domain/volumeP9";
import { buildPrintCss, choosePrintOrientation, paperDimsMm, reportFooterText } from "@/panels/exportFiles";
import {
  approx,
  bigProject,
  cleanProject,
  ctxOf,
  mainProject,
  multiProject,
  pdfPages,
  pdfTexts,
  sheetRows,
  staleProject,
  tdPositions,
  unzipStored,
} from "./fixture";

const PT_PER_MM = 72 / 25.4;
const STANDAR: readonly VolumeDocColumn[] = ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"];

const labelIndex = (labels: readonly string[], name: string): number => labels.indexOf(name);

/** Semua teks sel satu lembar XLSX. */
const cellTexts = (xml: string): string[] =>
  [...sheetRows(xml).values()].flatMap((cells) => [...cells.values()].map((c) => c.text ?? c.v ?? ""));

// =====================================================================================
// 1. Laporan volume standar: 12 kolom persis aturan KOLOM, VOLUME sekali per item
// =====================================================================================

test("Q7-01 standar 12 kolom persis aturan KOLOM; VOLUME/SAT hanya pada baris item", () => {
  const p = mainProject();
  const d = buildVolumeDoc(p);
  assert.deepEqual([...d.columns], [...STANDAR]);
  assert.deepEqual([...VOLUME_DOC_COLUMNS], [...STANDAR]);

  const g = d.groups.find((x) => x.itemId === "I1")!;
  const item = volumeDocCellsFor(g.rows[0], d.columns);
  assert.equal(item.length, 12);
  approx(Number(item[10]), 31.22); // VOLUME
  assert.equal(item[11], "m²"); // SAT
  assert.equal(item[9], undefined); // ISI tidak diulang di baris item
  for (const r of g.rows.filter((x) => x.kind === "detail")) {
    const cells = volumeDocCellsFor(r, d.columns);
    assert.equal(cells[10], undefined, "VOLUME dicetak ulang pada rincian");
    assert.equal(cells[11], undefined, "SAT dicetak ulang pada rincian");
    assert.equal(typeof cells[9], "number", "ISI rincian wajib ada");
  }
  // Proyeksi kolom kustom tidak mengubah arti sel: VOLUME tetap kolom VOLUME.
  const custom = volumeDocCellsFor(g.rows[0], ["SAT", "VOLUME", "NO"]);
  assert.deepEqual(custom, ["m²", 31.22, "I.1·1"]);
});

// =====================================================================================
// 2. Penomoran otomatis dan kode item dari RAB (bukan urutan buatan laporan)
// =====================================================================================

test("Q7-02 penomoran otomatis & kode item sama persis hierarki RAB, tanpa duplikat", () => {
  const p = mainProject();
  const c = compute(p);
  const d = buildVolumeDoc(p);
  const itemIds = ["I1", "I2", "I3"];
  assert.deepEqual(d.groups.map((g) => g.itemId), itemIds);
  for (const g of d.groups) {
    assert.equal(g.no, c.byId.get(g.itemId!)!.path, `nomor ${g.itemId} bukan path RAB`);
    assert.equal(g.rows[0].no, g.no);
    assert.ok(g.rows[0].sourceIds[0] === g.itemId, "ID sumber item hilang");
  }
  assert.equal(new Set(d.groups.map((g) => g.no)).size, d.groups.length, "nomor item duplikat");
  // Nomor muncul berurutan sesuai urutan RAB.
  assert.deepEqual(d.groups.map((g) => g.no), ["I.1·1", "I.1·2", "II·1"]);
  // Pita bab/subbab memakai nomor RAB yang sama.
  const bands = flattenVolumeDoc(d).filter((b) => b.kind === "chapter").map((b) => (b.kind === "chapter" ? b.chapter.no : ""));
  assert.deepEqual(bands, ["I", "I.1", "II"]);
  assert.deepEqual(d.chapters.map((ch) => ch.no), ["I", "I.1", "II"]);
});

// =====================================================================================
// 3. Laporan kustom: memilih kolom parameter, tetap satu arti sel di layar/PDF/XLSX
// =====================================================================================

test("Q7-03 laporan kustom memilih kolom: urutan standar, nama asing dibuang, kosong = 12", () => {
  const p = mainProject();
  const picked = buildVolumeDoc(p, { columns: ["SAT", "VOLUME", "NO", "URAIAN PEKERJAAN", "NO"] });
  assert.deepEqual([...picked.columns], ["NO", "URAIAN PEKERJAAN", "VOLUME", "SAT"]);
  const asing = buildVolumeDoc(p, { columns: ["NO", "TIDAK-ADA" as VolumeDocColumn] });
  assert.deepEqual([...asing.columns], ["NO"]);
  assert.deepEqual([...buildVolumeDoc(p, { columns: [] }).columns], [...STANDAR]);
  // Opsi bertahan lewat normalisasi ekspor.
  const exp = normalizeVolumeExportOptions({ doc: { mode: "ringkas", columns: ["NO", "SAT"] } });
  assert.deepEqual(exp.doc.columns, ["NO", "SAT"]);

  const report = backupVolumeWith({ columns: ["SAT", "VOLUME", "NO", "URAIAN PEKERJAAN"] })(ctxOf(p));
  const sec = report.sections[0];
  assert.deepEqual(sec.columns.map((x) => x.label), ["NO", "URAIAN PEKERJAAN", "VOLUME", "SAT"]);
  assert.ok(sec.rows.every((r) => r.length === 4), "baris tidak mengikuti jumlah kolom kustom");
  // Baris pita bab tetap menaruh nomor/nama di kolom NO/URAIAN walau urutan berubah.
  const band = sec.rows.find((r) => r[0] === "I" && r[1] === "BAB I PEKERJAAN DINDING");
  assert.ok(band, "pita bab hilang pada format kustom");
});

test("Q7-03b XLSX kustom: header, Print_Titles, dan formula menunjuk kolom hasil proyeksi", () => {
  const p = mainProject();
  const cols: VolumeDocColumn[] = ["NO", "URAIAN PEKERJAAN", "KET", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"];
  const d = buildVolumeDoc(p, { columns: cols });
  const pkg = unzipStored(buildVolumeXlsx(d));
  const wb = pkg.get("xl/workbook.xml")!;
  assert.ok(wb.includes("_xlnm.Print_Titles"), "heading tidak ditandai berulang");
  assert.ok(wb.includes("$A$6:$I$6"), `Print_Titles harus 9 kolom: ${wb}`);

  const rows = sheetRows(pkg.get("xl/worksheets/sheet1.xml")!);
  const header = rows.get(6)!;
  const letterOf = new Map([...header.entries()].map(([col, cell]) => [cell.text ?? "", col]));
  assert.deepEqual([...header.values()].map((x) => x.text), cols);
  const cIsi = letterOf.get("ISI")!;
  const cVol = letterOf.get("VOLUME")!;
  const cLuas = letterOf.get("LUAS/ISI")!;
  const cJml = letterOf.get("JML")!;
  const cKoef = letterOf.get("KOEFISIEN")!;
  assert.ok(cIsi && cVol && cLuas && cJml && cKoef);

  const detail = [...rows.values()].find((r) => /Dinding bersih/.test(r.get("B")?.text ?? ""))!;
  const isiCell = detail.get(cIsi)!;
  assert.equal(isiCell.f, `${cLuas}${isiCell.row}*${cJml}${isiCell.row}*${cKoef}${isiCell.row}`);
  const g = Number(detail.get(cLuas)!.v);
  const h = Number(detail.get(cJml)!.v);
  const i = Number(detail.get(cKoef)!.v);
  approx(Number(isiCell.v), g * h * i, 1e-12);

  const item = [...rows.values()].find((r) => /Dinding pasangan/.test(r.get("B")?.text ?? "") && r.get(cVol)?.f)!;
  const volCell = item.get(cVol)!;
  assert.match(volCell.f!, new RegExp(`^SUM\\(${cIsi}\\d+:${cIsi}\\d+\\)$`));
  assert.equal(volCell.v, "31.22");
});

test("Q7-03c PDF kustom: header hanya kolom terpilih, nilai VOLUME tetap terbaca", () => {
  const p = mainProject();
  const cols: VolumeDocColumn[] = ["NO", "URAIAN PEKERJAAN", "KET", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"];
  const d = buildVolumeDoc(p, { columns: cols });
  const page = pdfPages(buildVolumePdf(d, { paper: "A4", orientation: "landscape" }))[0];
  for (const c of cols) {
    if (c === "KOEFISIEN") continue; // label panjang boleh terbungkus
    assert.ok(page.texts.includes(c), `header ${c} hilang`);
  }
  assert.ok(page.texts.some((t) => t.startsWith("KOEFISI")));
  assert.ok(!page.texts.includes("PJG"), "kolom yang tidak dipilih masih tercetak");
  assert.ok(page.texts.includes("31,22"), "nilai VOLUME tidak terbaca");
});

// =====================================================================================
// 4. Laporan audit rinci: mode detail teknis, jejak, rekonsiliasi, final gate
// =====================================================================================

test("Q7-04 laporan audit rinci: detail-teknis memuat rumus+ID; 09 merekonsiliasi; gerbang final jujur", () => {
  const p = mainProject();
  const tek = backupVolumeWith({ mode: "detail-teknis" })(ctxOf(p));
  const flat = tek.sections[0].rows.map((r) => r.map(String).join(" ")).join(" ");
  assert.ok(flat.includes("rumus"), "mode detail teknis tanpa rumus");
  assert.ok(flat.includes("ID VR-1"), "mode detail teknis tanpa ID sumber");
  assert.ok(tek.traces.length >= 4);
  assert.ok(tek.traces.join(" ").includes("volumeP7.buildVolumeDoc"), "jejak model bersama hilang");

  const rekap = rekapVolumeWith()(ctxOf(p));
  const recSec = rekap.sections.find((s) => /Rekonsiliasi/.test(s.title ?? ""))!;
  assert.equal(recSec.rows.length, 3);
  for (const row of recSec.rows) {
    assert.equal(row[4], row[5], `RAB ${row[4]} ≠ dokumen ${row[5]}`);
    assert.equal(row[6], 0);
    assert.match(String(row[7]), /cocok/);
  }
  // Audit sel bersih pada proyek tanpa cache basi.
  assert.deepEqual(cellIssues(mainProject()), []);
  // Rincian lama + tabel aktif adalah potensi hitung ganda: dilaporkan, final ditahan.
  const dirty = validateFinal(mainProject());
  assert.equal(dirty.blocked, true);
  assert.ok(dirty.errors.length === 0);
  assert.ok(dirty.warnings.some((w) => w.code === "VOL-TABLE-DOUBLE"));
  assert.ok(dirty.reasons.some((r) => /hitung ganda/.test(r)), JSON.stringify(dirty.reasons));
  // Proyek bersih (tanpa rincian lama di item bertabel) lolos gerbang.
  const clean = validateFinal(cleanProject());
  assert.equal(clean.blocked, false, JSON.stringify(clean));
});

// =====================================================================================
// 5. Parameter opsional: mode, saklar KET, lingkup sheet
// =====================================================================================

test("Q7-05 parameter opsional: bawaan, nilai asing, saklar KET, mode, lingkup", () => {
  const p = mainProject();
  const def = normalizeVolumeDocOptions(null);
  assert.equal(def.mode, "konvensional");
  assert.equal(def.showGrid, true);
  assert.equal(def.showFloor, true);
  assert.equal(def.showDrawing, true);
  assert.equal(def.showFormula, false);
  assert.equal(def.showSource, false);
  assert.equal(normalizeVolumeDocOptions({ mode: "mode-asing" as never }).mode, "konvensional");

  const ket = (opts?: Parameters<typeof buildVolumeDoc>[1]) =>
    buildVolumeDoc(p, opts).groups.find((g) => g.itemId === "I1")!.rows[0].ket;
  const semua = ket();
  assert.ok(semua.includes("Lantai 1") && semua.includes("As A-1") && semua.includes("Gambar A-05 rev.2"));
  const tanpa = ket({ showGrid: false, showFloor: false, showDrawing: false });
  assert.ok(!tanpa.includes("Lantai 1") && !tanpa.includes("As A-1") && !tanpa.includes("Gambar A-05"));
  // Saklar hanya tampilan: volume tidak berubah.
  assert.equal(buildVolumeDoc(p, { showGrid: false }).groups.find((g) => g.itemId === "I1")!.total, 31.22);

  const ring = buildVolumeDoc(p, { mode: "ringkas" });
  assert.ok(ring.groups.every((g) => g.rows.length === 1), "mode ringkas masih memuat rincian");
  const kon = buildVolumeDoc(p);
  assert.ok(ring.groups.flatMap((g) => g.rows).length < kon.groups.flatMap((g) => g.rows).length);

  // Lingkup sheet pada Multi-RAB: aktif vs daftar.
  const multi = multiProject();
  assert.deepEqual(buildVolumeDoc(multi).sheets.map((s) => s.name), ["RAB Utama"]);
  const both = buildVolumeDoc(multi, { scope: { sheetIds: ["MN-1", "R2", "R2"] } });
  assert.deepEqual(both.sheets.map((s) => s.name), ["RAB Utama", "RAB Gedung B"]);
  assert.equal(both.groups.length, 4, "duplikat sheet dihitung dua kali");
});

// =====================================================================================
// 6. Sumber perhitungan: KET menyebut asal angka, traces menyebut fungsi domain
// =====================================================================================

test("Q7-06 sumber perhitungan: tabel aktif, rincian lama diabaikan, manual langsung + ekspresi", () => {
  const p = mainProject();
  const d = buildVolumeDoc(p);
  const ket = (id: string) => d.groups.find((g) => g.itemId === id)!.rows[0].ket;
  assert.match(ket("I2"), /keluaran tabel/);
  assert.match(ket("I2"), /rincian lama diabaikan/);
  assert.match(ket("I3"), /manual langsung/);
  assert.match(ket("I3"), /=0,3\*0,3\*4\*12/);
  const i2 = d.groups.find((g) => g.itemId === "I2")!;
  assert.deepEqual(i2.rows[0].sourceIds, ["I2", "VT-Q7", "Q-ISI"]);
  const report = G1["08"](ctxOf(p));
  const traces = report.traces.join(" ");
  assert.match(traces, /Sumber: proyek "Proyek Q7 Sintetis"/);
  assert.match(traces, /Sumber harga tercatat: Survei sintetis Q7/);
  assert.match(traces, /volumeP7\.buildVolumeDoc/);
});

// =====================================================================================
// 7. Rujukan gambar: terkumpul di identitas dokumen dan tampil di KET (dapat disembunyikan)
// =====================================================================================

test("Q7-07 rujukan gambar & revisi: tampil di KET + header dokumen; saklar hanya menyembunyikan", () => {
  const p = mainProject();
  const d = buildVolumeDoc(p);
  assert.ok(d.header.drawings.includes("Gambar A-05 rev.2"), JSON.stringify(d.header.drawings));
  assert.ok(d.header.drawings.includes("Revisi 2"));
  assert.ok(d.groups.find((g) => g.itemId === "I1")!.rows[0].ket.includes("Gambar A-05 rev.2"));
  const off = buildVolumeDoc(p, { showDrawing: false });
  assert.ok(!off.groups.find((g) => g.itemId === "I1")!.rows[0].ket.includes("Gambar A-05"));
  // Metadata tidak dihapus dari proyek/dokumen hanya karena saklar tampilan.
  assert.ok(off.header.drawings.includes("Gambar A-05 rev.2"));
});

// =====================================================================================
// 8. Identitas gedung, lantai dan lokasi
// =====================================================================================

test("Q7-08 identitas gedung, lantai dan lokasi tercetak dari data proyek nyata", () => {
  const multi = multiProject();
  const d = buildVolumeDoc(multi, { scope: { sheetIds: ["RA", "R2"] } });
  assert.deepEqual(d.header.gedung, ["Gedung A", "Gedung B"]);
  assert.equal(d.header.lokasi, "Lampung Selatan");
  assert.equal(d.header.project, "Proyek Q7 Sintetis");
  assert.deepEqual(d.sheets.map((s) => s.name), ["RAB Gedung A", "RAB Gedung B"]);
  const single = buildVolumeDoc(mainProject());
  assert.ok(single.groups.find((g) => g.itemId === "I1")!.rows[0].ket.includes("Lantai 1"));
  assert.equal(single.header.lokasi, "Lampung Selatan");
  // Identitas gedung juga di PDF.
  const texts = pdfTexts(buildVolumePdf(d, { paper: "A4", orientation: "landscape" }));
  assert.ok(texts.includes("Gedung: Gedung A · Gedung B"), texts.filter((t) => t.startsWith("Gedung")).join(" | "));
});

// =====================================================================================
// 9. Formula traceability: ekspresi asli + formula aktif Excel + nilai cache = hasil domain
// =====================================================================================

test("Q7-09 formula traceability: ekspresi rincian, formula J=G*H*I dan K=SUM(J..) aktif + cache benar", () => {
  const p = mainProject();
  const i1 = p.items.find((x) => x.id === "I1")!;
  assert.equal(volumeRowExpr(i1.vol![0]), "1 × 10 × 3,5");
  assert.equal(volumeRowExpr(i1.vol![1]), "-2 × 0,9 × 2,1");

  const d = buildVolumeDoc(p);
  const rows = sheetRows(unzipStored(buildVolumeXlsx(d)).get("xl/worksheets/sheet1.xml")!);
  const detail = [...rows.values()].find((r) => r.get("B")?.text === "Dinding bersih")!;
  const isi = detail.get("J")!;
  assert.equal(isi.f, `G${isi.row}*H${isi.row}*I${isi.row}`);
  approx(Number(isi.v), Number(detail.get("G")!.v) * Number(detail.get("H")!.v) * Number(detail.get("I")!.v), 1e-12);
  const item = [...rows.values()].find((r) => r.get("B")?.text === "Dinding pasangan")!;
  const vol = item.get("K")!;
  assert.match(vol.f!, /^SUM\(J\d+:J\d+\)$/);
  assert.equal(Number(vol.v), 31.22);
  // PDF mencetak nilai yang sama (format Indonesia), bukan rumus mentah.
  const texts = pdfTexts(buildVolumePdf(d, { paper: "A4", orientation: "portrait" }));
  assert.ok(texts.includes("31,22"));
  assert.ok(!texts.includes("G*H*I"));
});

// =====================================================================================
// 10. Subtotal: per item = jumlah rincian; per bab/satuan di laporan 09
// =====================================================================================

test("Q7-10 subtotal item = jumlah rincian dan subtotal bab/satuan di 09", () => {
  const p = mainProject();
  const d = buildVolumeDoc(p);
  const g1 = d.groups.find((g) => g.itemId === "I1")!;
  const sum = g1.rows.filter((r) => r.kind === "detail").reduce((s, r) => s + (r.isi ?? 0), 0);
  approx(sum, g1.total, 1e-9);
  approx(g1.total, 31.22);
  // Subtotal bab: m² Bab I = 31,22 + 41 = 72,22.
  const rekap = rekapVolumeWith()(ctxOf(p));
  const bab = rekap.sections.find((s) => /Rekap per bab/.test(s.title ?? ""))!;
  const row = bab.rows.find((r) => r[0] === "I")!;
  assert.equal(row[2], "m²");
  approx(Number(row[3]), 72.22);
});

// =====================================================================================
// 11. Grand total: per satuan, tidak pernah menjumlah beda satuan; ada di 08, 09, XLSX, PDF
// =====================================================================================

test("Q7-11 grand total per satuan di 08 (kaki), 09, XLSX Rekap dan PDF; beda satuan tidak dijumlahkan", () => {
  const p = mainProject();
  const d = buildVolumeDoc(p);
  const by = new Map(d.units.map((u) => [u.unit, u.total]));
  approx(by.get("m²")!, 72.22);
  approx(by.get("m³")!, 4.32);
  assert.equal(d.totalMixed, true);
  assert.equal(d.total, 0, "total lintas satuan diterbitkan");
  assert.equal(d.totalUnit, undefined);

  // 08: kaki tabel terakhir memuat total per satuan.
  const report = G1["08"](ctxOf(p));
  const foot = report.sections.at(-1)!.foot!;
  assert.equal(foot.length, 2);
  assert.ok(String(foot[0][1]).includes("m²"));
  approx(Number(foot[0][10]), 72.22);
  assert.ok(String(foot[1][1]).includes("m³"));
  approx(Number(foot[1][10]), 4.32);

  // 09: rekap per satuan.
  const rekap = rekapVolumeWith()(ctxOf(p));
  const unitSec = rekap.sections[0];
  assert.equal(unitSec.rows.length, 2);
  assert.equal(unitSec.rows[0][0], "m²");
  approx(Number(unitSec.rows[0][2]), 72.22);
  assert.equal(unitSec.rows[1][0], "m³");
  approx(Number(unitSec.rows[1][2]), 4.32);

  // XLSX: lembar Rekap memuat total per satuan, bukan satu angka gabungan.
  const texts = cellTexts(unzipStored(buildVolumeXlsx(d)).get("xl/worksheets/sheet2.xml")!);
  assert.ok(texts.includes("m²") && texts.includes("72.22"));
  assert.ok(texts.includes("m³") && texts.includes("4.32"));
  assert.ok(!texts.includes("76.54"), "72,22 + 4,32 tidak boleh terbit sebagai total");

  // PDF: rekap satuan tercetak.
  const pdfText = pdfTexts(buildVolumePdf(d, { paper: "A4", orientation: "portrait" }));
  assert.ok(pdfText.includes("m²: 72,22 · 2 pekerjaan"));
  assert.ok(pdfText.includes("m³: 4,32 · 1 pekerjaan"));
  assert.ok(pdfText.includes("Satuan campuran: angka total lintas satuan tidak diterbitkan."));

  // Dokumen terkait berbagi model yang sama.
  assert.equal(volumeExportSummary(d).groups, 3);
  assert.equal(volumeExportSummary(d).totalMixed, true);
});

// =====================================================================================
// 12. Header, footer, area tanda tangan
// =====================================================================================

test("Q7-12 header/footer/area tanda tangan: peran dari data pemilik, footer netral, nomor halaman", () => {
  const p = mainProject();
  const report = G1["08"](ctxOf(p));
  assert.equal(report.signRole, "Dinas Pekerjaan Uji");
  const noOwner = { ...p, info: { ...p.info, pemilik: "" } };
  assert.equal(G1["08"](ctxOf(noOwner)).signRole, undefined, "peran tanda tangan dikarang");
  assert.equal(reportFooterText(false), "Titik Rancang Estimator NEXT");
  assert.equal(reportFooterText(true), "Titik Rancang Estimator NEXT · data contoh");

  const pdf = buildVolumePdf(buildVolumeDoc(p), { paper: "A4", orientation: "portrait" });
  const pages = pdfPages(pdf);
  assert.ok(pages.length >= 1);
  pages.forEach((pg, i) => {
    assert.ok(pg.texts.includes(`Halaman ${i + 1} / ${pages.length}`), `nomor halaman ${i + 1} hilang`);
    assert.ok(pg.texts.includes("Back Up Data Volume (08) · Titik Rancang Estimator NEXT"), "footer dokumen hilang");
  });
  // Header tabel = baris pertama tiap halaman (judul dokumen).
  assert.equal(pages[0].texts[0], "BACK UP DATA VOLUME");
  // XLSX memuat kop judul + identitas.
  const sheet1 = unzipStored(buildVolumeXlsx(buildVolumeDoc(p))).get("xl/worksheets/sheet1.xml")!;
  assert.ok(sheet1.includes("BACK UP DATA VOLUME"));
  assert.ok(sheet1.includes("Proyek: Proyek Q7 Sintetis"));
});

// =====================================================================================
// 13. Print preview: dokumen siap cetak dari builder yang sama, tahan proyek kosong
// =====================================================================================

test("Q7-13 print preview: dokumen persegi tanpa NaN, penahan jujur pada proyek kosong, CSS kertas", () => {
  const report = G1["08"](ctxOf(mainProject()));
  assert.ok(report.sections.length >= 1);
  for (const sec of report.sections) {
    assert.ok(sec.columns.length >= 1);
    for (const row of [...sec.rows, ...(sec.foot ?? [])]) {
      assert.equal(row.length, sec.columns.length, "baris tidak persegi dengan kolom");
      for (const cell of row) {
        const v = typeof cell === "object" && cell !== null ? (cell as { v: unknown }).v : cell;
        if (typeof v === "number") assert.ok(Number.isFinite(v), `NaN/tak hingga: ${v}`);
      }
    }
  }
  // Proyek kosong: ditahan dengan alasan, bukan templat kosong.
  const empty = G1["08"](ctxOf({ ...mainProject(), items: [] }));
  assert.ok(empty.blockers.length >= 1);
  assert.ok(empty.blockers.join(" ").includes("Belum ada pekerjaan"));

  assert.equal(buildPrintCss({ paper: "A4" }), "@page{size:210mm 297mm;margin:12mm 10mm}");
  assert.ok(buildPrintCss({ paper: "A3", orient: "landscape" }).includes("margin:12mm 10mm"));
  const auto = choosePrintOrientation(1200, { paper: "A4" });
  assert.equal(auto.orient, "landscape");
  assert.match(auto.notice, /lanskap otomatis/);
  assert.equal(choosePrintOrientation(1200, { paper: "A4", orient: "landscape" }).orient, "landscape");
});

// =====================================================================================
// 14. PDF: berkas sah, ukuran kertas + orientasi di MediaBox
// =====================================================================================

test("Q7-14 PDF sah untuk A4/F4/A3 potret/lanskap dengan MediaBox sesuai kertas", () => {
  const d = buildVolumeDoc(mainProject());
  const mm = (n: number) => n * PT_PER_MM;
  const cases: [Parameters<typeof buildVolumePdf>[1], number, number][] = [
    [{ paper: "A4", orientation: "portrait" }, mm(210), mm(297)],
    [{ paper: "A4", orientation: "landscape" }, mm(297), mm(210)],
    [{ paper: "F4", orientation: "portrait" }, mm(210), mm(330)],
    [{ paper: "F4", orientation: "landscape" }, mm(330), mm(210)],
    [{ paper: "A3", orientation: "portrait" }, mm(297), mm(420)],
    [{ paper: "A3", orientation: "landscape" }, mm(420), mm(297)],
  ];
  for (const [opts, w, h] of cases) {
    const pdf = buildVolumePdf(d, opts);
    const s = Buffer.from(pdf).toString("latin1");
    assert.ok(s.startsWith("%PDF-1.4"), "header PDF hilang");
    assert.ok(s.trimEnd().endsWith("%%EOF"), "EOF PDF hilang");
    const page = pdfPages(pdf)[0];
    assert.ok(Math.abs(page.w - w) < 0.5, `${opts.paper} ${opts.orientation}: lebar ${page.w} ≠ ${w}`);
    assert.ok(Math.abs(page.h - h) < 0.5, `${opts.paper} ${opts.orientation}: tinggi ${page.h} ≠ ${h}`);
  }
});

// =====================================================================================
// 15. XLSX editable: paket OOXML sah, sel bernilai + formula aktif, siap dicetak
// =====================================================================================

test("Q7-15 XLSX editable: OOXML sah, formula aktif + nilai, page setup & margin terisi", () => {
  const d = buildVolumeDoc(mainProject());
  const bytes = buildVolumeXlsx(d);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const pkg = unzipStored(bytes);
  for (const name of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]) {
    assert.ok(pkg.has(name), `entri ${name} hilang`);
  }
  const sheet1 = pkg.get("xl/worksheets/sheet1.xml")!;
  assert.match(sheet1, /<f>SUM\(J\d+:J\d+\)<\/f>/);
  assert.match(sheet1, /<f>G\d+\*H\d+\*I\d+<\/f>/);
  assert.match(sheet1, /t="inlineStr"/, "teks tidak tertulis sebagai sel");
  assert.match(sheet1, /<pageSetup paperSize="9" orientation="landscape"/);
  assert.match(sheet1, /<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5"/);
  assert.match(sheet1, /state="frozen"/);
  // Baca ulang nilai: judul, total per satuan, dan sel item.
  const rows = sheetRows(sheet1);
  assert.ok([...rows.values()].some((r) => r.get("A")?.text === "BACK UP DATA VOLUME"));
  assert.equal([...rows.values()].find((r) => r.get("B")?.text === "Dinding pasangan")!.get("K")!.v, "31.22");
});

// =====================================================================================
// 16. Page break + heading tabel berulang
// =====================================================================================

test("Q7-16 page break: dokumen panjang terpecah per halaman, heading kolom berulang tiap halaman", () => {
  const d = buildVolumeDoc(bigProject(40));
  const pages = pdfPages(buildVolumePdf(d, { paper: "A4", orientation: "portrait" }));
  assert.ok(pages.length >= 2, `hanya ${pages.length} halaman`);
  pages.forEach((pg, i) => {
    // Heading kolom digambar ulang di setiap halaman (NO, URAIAN, VOLUME, SAT).
    assert.ok(pg.texts.includes("NO"), `heading NO hilang di halaman ${i + 1}`);
    assert.ok(pg.texts.some((t) => t.startsWith("URAIAN")), `heading URAIAN hilang di halaman ${i + 1}`);
    assert.ok(pg.texts.includes("VOLUME"), `heading VOLUME hilang di halaman ${i + 1}`);
    assert.ok(pg.texts.includes("SAT"), `heading SAT hilang di halaman ${i + 1}`);
    assert.ok(pg.texts.length > 12, `halaman ${i + 1} kosong`);
    assert.ok(pg.texts.some((t) => /^Halaman \d+ \/ \d+$/.test(t)), `footer halaman ${i + 1} hilang`);
  });
  assert.ok(pages[0].texts[0] === "BACK UP DATA VOLUME");
  assert.ok(pages[1].texts[0].includes("lanjutan"), "halaman lanjutan tidak bertanda");
  // XLSX juga menyatakan cetak lebarnya: fitToWidth + judul berulang.
  const pkg = unzipStored(buildVolumeXlsx(d));
  assert.match(pkg.get("xl/worksheets/sheet1.xml")!, /fitToWidth="1"/);
  assert.ok(pkg.get("xl/workbook.xml")!.includes("_xlnm.Print_Titles"));
});

// =====================================================================================
// 17. Kertas, margin, orientasi (termasuk kertas kustom dan nilai tak sah)
// =====================================================================================

test("Q7-17 kertas/margin/orientasi: A4/F4/A3/kustom, tak sah jatuh A4, margin dihormati", () => {
  assert.deepEqual(paperDimsMm({ paper: "A4" }), [210, 297]);
  assert.deepEqual(paperDimsMm({ paper: "F4" }), [210, 330]);
  assert.deepEqual(paperDimsMm({ paper: "A3" }), [297, 420]);
  assert.deepEqual(paperDimsMm({ paper: "custom", widthMm: 200, heightMm: 280 }), [200, 280]);
  assert.deepEqual(paperDimsMm({ paper: "custom", widthMm: 5, heightMm: 99999 }), [210, 297]);
  assert.equal(buildPrintCss({ paper: "F4" }), "@page{size:210mm 330mm;margin:12mm 10mm}");
  assert.equal(buildPrintCss({ paper: "A3", orient: "landscape" }), "@page{size:420mm 297mm;margin:12mm 10mm}");

  const pdf = buildVolumePdf(buildVolumeDoc(mainProject()), { paper: "A4", orientation: "portrait" });
  for (const pg of pdfPages(pdf)) {
    const pos = tdPositions(pg.ops);
    assert.ok(pos.length > 0);
    const minX = Math.min(...pos.map((x) => x.x));
    const minY = Math.min(...pos.map((x) => x.y));
    assert.ok(minX >= 10 * PT_PER_MM - 0.2, `teks melewati margin kiri: ${minX}`);
    assert.ok(minY >= 6 * PT_PER_MM - 0.2, `teks melewati margin bawah: ${minY}`);
    assert.ok(Math.max(...pos.map((x) => x.x)) <= pg.w - 10 * PT_PER_MM + 0.2, "teks melewati margin kanan");
    assert.ok(Math.max(...pos.map((x) => x.y)) <= pg.h - 12 * PT_PER_MM + 0.2, "teks melewati margin atas");
  }
});

// =====================================================================================
// 18. Satu revisi perhitungan terverifikasi untuk semua dokumen terkait
// =====================================================================================

test("Q7-18 revisi perhitungan sama: cache basi 999 tidak tercetak di 08/09/PDF/XLSX; audit menandai", () => {
  const p = staleProject();
  const rab = compute(p).byId.get("SI")!.volume;
  assert.equal(rab, 35);
  const d = buildVolumeDoc(p);
  assert.equal(d.groups[0].total, rab);
  assert.equal(d.units[0].total, rab);
  // 08 pratinjau.
  const report = G1["08"](ctxOf(p));
  const flat = report.sections.flatMap((s) => [...s.rows, ...(s.foot ?? [])]).map((r) => r.map((x) => String(typeof x === "object" && x !== null ? (x as { v: unknown }).v : x)).join(" ")).join(" ");
  assert.ok(flat.includes("35"), "dokumen 08 tidak memuat 35");
  assert.ok(!flat.includes("999"), "dokumen 08 mencetak cache basi 999");
  // 09 rekonsiliasi.
  const rec = rekapVolumeWith()(ctxOf(p)).sections.find((s) => /Rekonsiliasi/.test(s.title ?? ""))!.rows[0];
  assert.equal(Number(rec[4]), 35);
  assert.equal(Number(rec[5]), 35);
  // PDF & XLSX.
  const pdf = pdfTexts(buildVolumePdf(d, { paper: "A4", orientation: "portrait" }));
  assert.ok(pdf.includes("35"));
  assert.ok(!pdf.includes("999"));
  const xlsxRows = sheetRows(unzipStored(buildVolumeXlsx(d)).get("xl/worksheets/sheet1.xml")!);
  const vol = [...xlsxRows.values()].find((r) => r.get("B")?.text === "Basi")!.get("K")!;
  assert.equal(Number(vol.v), 35);
  assert.ok(!JSON.stringify([...xlsxRows.values()].map((r) => [...r.values()].map((c) => c.v ?? c.text))).includes("999"));
  // Audit: sel kedaluwarsa dilaporkan dan final ditahan.
  const issues = cellIssues(p);
  assert.ok(issues.some((i) => /kedaluwarsa/i.test(i.msg)), JSON.stringify(issues));
  const fin = validateFinal(p);
  assert.equal(fin.blocked, true);
  assert.ok(fin.reasons.some((r) => /kedaluwarsa|sel bermasalah/.test(r)), JSON.stringify(fin.reasons));
});

// =====================================================================================
// 19. Alur dokumen yang sudah ada tetap utuh (60 builder, kunci lama, opsi ekspor)
// =====================================================================================

test("Q7-19 alur dokumen lama tetap utuh: 60 builder, kunci pemilih lama, opsi ekspor", () => {
  assert.equal(REPORT60_META.length, 60);
  assert.equal(Object.keys(REPORT_BUILDERS).length, 60);
  for (const m of REPORT60_META) assert.equal(typeof REPORT_BUILDERS[m.id], "function", `builder ${m.id} hilang`);
  assert.equal(reportIdOf("vol"), "08");
  assert.equal(reportKeyOf("08"), "vol");
  assert.equal(reportIdOf("r09"), "09");
  assert.equal(reportKeyOf("09"), "r09");
  assert.equal(typeof G1["08"], "function");
  assert.equal(typeof G1["09"], "function");
  // Opsi ekspor: format, kertas, orientasi, nama berkas.
  const exp = normalizeVolumeExportOptions({ format: "pdf", paper: "A3", orientation: "landscape", filename: "Dokumen 08" });
  assert.equal(exp.format, "pdf");
  assert.equal(exp.paper, "A3");
  assert.equal(exp.orientation, "landscape");
  assert.equal(exp.filename, "Dokumen 08");
  assert.equal(normalizeVolumeExportOptions({ format: "docx" as never, paper: "B5" as never }).format, "xlsx");
});
