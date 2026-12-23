// Uji A8 (P8) — ekspor XLSX dokumen 08 dari model P7:
// paket OOXML sah, 12 kolom KOLOM, pita bab, formula tertelusur + nilai cache,
// aman injeksi, nama lembar unik, header cetak berulang, kolom tambahan & tersembunyi.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP8/1-xlsx.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { addNode, enableMulti, replaceSheet } from "@/domain/multiO";
import { crc32 } from "@/domain/reports/xlsxEmit";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { buildVolumeDoc } from "@/domain/volumeP7";
import {
  buildVolumeXlsx,
  normalizeVolumeExportOptions,
  safeSheetName,
  sanitizeCellText,
  volumeExportFilename,
  volumeExportSummary,
} from "@/domain/volumeP8";

const info = (name = "Proyek Ekspor Uji"): ProjectInfo => ({
  name, lokasi: "Lampung Selatan", tahun: 2026, pemilik: "Pemilik Uji", sumberHarga: "Survei sintetis",
  acuan: "Acuan uji", overhead: 5, profit: 5, ppn: 11, durasi: 20, minggu: 1, luas: 100, lantai: 2,
});
const proj = (items: WorkItem[], extra: Partial<Project> = {}): Project => ({
  id: "P-XLSX", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
});

// ---------- pembaca ZIP stored nyata (bukan menebak isi) ----------
function unzipStored(bytes: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<string, Uint8Array>();
  let off = 0;
  const dec = new TextDecoder();
  while (off + 30 <= bytes.length && dv.getUint32(off, true) === 0x04034b50) {
    const crc = dv.getUint32(off + 14, true);
    const size = dv.getUint32(off + 18, true);
    const nameLen = dv.getUint16(off + 26, true);
    const extraLen = dv.getUint16(off + 28, true);
    const name = dec.decode(bytes.subarray(off + 30, off + 30 + nameLen));
    const data = bytes.subarray(off + 30 + nameLen + extraLen, off + 30 + nameLen + extraLen + size);
    assert.equal(crc32(data), crc, `CRC entri ${name} tidak cocok`);
    out.set(name, data);
    off += 30 + nameLen + extraLen + size;
  }
  // Direktori pusat: offset lokal tiap entri harus benar-benar menunjuk header lokalnya.
  const eocd = bytes.length - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50, "EOCD hilang");
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOff = dv.getUint32(eocd + 16, true);
  assert.equal(cdOff, off, "offset direktori pusat ≠ akhir entri lokal");
  assert.equal(dv.getUint32(cdOff, true), 0x02014b50, "central directory rusak");
  let c = cdOff;
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    assert.equal(dv.getUint32(c, true), 0x02014b50, `entri pusat ${i} rusak`);
    const nlen = dv.getUint16(c + 28, true);
    const elen = dv.getUint16(c + 30, true);
    const clen = dv.getUint16(c + 32, true);
    const loff = dv.getUint32(c + 42, true);
    const nm = dec.decode(bytes.subarray(c + 46, c + 46 + nlen));
    names.push(nm);
    assert.equal(dv.getUint32(loff, true), 0x04034b50, `offset lokal ${nm} tidak menunjuk header lokal`);
    assert.ok(out.has(nm), `entri pusat ${nm} tidak ada di entri lokal`);
    c += 46 + nlen + elen + clen;
  }
  assert.equal(c - cdOff, cdSize, "ukuran direktori pusat tidak konsisten");
  assert.deepEqual(names.sort(), [...out.keys()].sort(), "nama entri pusat ≠ lokal");
  return out;
}
const decode = (b: Uint8Array): string => new TextDecoder().decode(b);

// ---------- fixture proyek ----------
const tDinding: VolumeTable = {
  id: "VT-1", name: "Plesteran A-05", schema: 1,
  columns: [
    { id: "VC-P", name: "Panjang", type: "number", unit: "m", role: "dimension" },
    { id: "VC-L", name: "Lebar", type: "number", unit: "m", role: "dimension" },
    { id: "VC-JML", name: "Jumlah", type: "number" },
    { id: "VC-KOEF", name: "Koefisien", type: "number" },
    { id: "VC-LUAS", name: "Luas", type: "number" },
    { id: "VC-KET", name: "Keterangan", type: "text" },
    { id: "VC-TIPE", name: "Tipe Elemen", type: "choice", options: ["dinding", "kolom"] },
    { id: "VC-HIDE", name: "Catatan tersembunyi", type: "text", hidden: true },
    { id: "VC-ISI", name: "Isi", type: "formula", role: "output" },
  ],
  rows: [
    {
      id: "VTR-1",
      cells: {
        "VC-P": { raw: "10", value: 10 }, "VC-L": { raw: "3,5", value: 3.5 }, "VC-JML": { value: 1 }, "VC-KOEF": { value: 1 },
        "VC-LUAS": { value: 35 }, "VC-KET": { value: "Sisi luar" }, "VC-TIPE": { value: "dinding" },
        "VC-HIDE": { value: "X-TERSEMBUNYI" }, "VC-ISI": { raw: "=VC-P*VC-L", value: 35 },
      },
    },
    {
      id: "VTR-2",
      cells: {
        "VC-P": { value: 2 }, "VC-L": { value: 1 }, "VC-JML": { value: 2 }, "VC-KOEF": { value: 1.5 },
        "VC-LUAS": { value: 2 }, "VC-KET": { value: "Sisi dalam" }, "VC-TIPE": { value: "kolom" },
        "VC-ISI": { raw: "=VC-P*VC-L*VC-JML*VC-KOEF", value: 6 },
      },
    },
  ],
  outputColumnId: "VC-ISI",
};

const project = (): Project =>
  proj([
    { id: "G1", level: 0, type: "group", name: "BAB I PEKERJAAN DINDING", meta: { lantai: "1", grid: "A-1", gambar: "A-05", revisi: "2" } },
    // 10×3,5 − 2×0,9×2,1 − 3×1,5×1,2 = 35 − 3,78 − 5,4 = 25,82 m²
    { id: "I1", level: 1, type: "item", name: "Dinding pasangan", unit: "m²",
      vol: [
        { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
        { id: "VR-2", ket: "Dikurangi pintu", kind: "pl", n: -2, p: 0.9, l: 2.1 },
        { id: "VR-3", ket: "Dikurangi jendela", kind: "pl", n: -3, p: 1.5, l: 1.2 },
      ] },
    // keluaran tabel aktif: ISI 35 + 6 = 41; rincian lama 999 DIABAIKAN
    { id: "I2", level: 1, type: "item", name: "Plesteran", unit: "m²",
      vol: [{ id: "VR-OLD", ket: "Rincian lama", kind: "n", n: 999 }],
      volTables: [tDinding], activeVolTableId: "VT-1" },
    { id: "I3", level: 1, type: "item", name: "Galian", unit: "m³", qty: 4.32, qtyExpr: "=0,3*0,3*4*12" },
    { id: "I4", level: 1, type: "item", name: "Tanpa volume", unit: "m'" },
    // uji injeksi formula: uraian diawali "="
    { id: "I5", level: 1, type: "item", name: "=SUM(A1)", unit: "m²", qty: 1 },
  ]);

const workbook = (p: Project, mode?: "konvensional" | "detail-teknis", scope?: { sheetIds?: string[] }) => {
  const doc = buildVolumeDoc(p, { ...(mode ? { mode } : {}), ...(scope ? { scope } : {}) });
  const files = unzipStored(buildVolumeXlsx(doc));
  return { doc, files, xml: (name: string) => decode(files.get(name)!) };
};

// ---------- util ----------
test("UTIL-1 safeSheetName: karakter terlarang, batas 31, unik tanpa peduli huruf", () => {
  const used = new Set<string>();
  assert.equal(safeSheetName("History", used), "History 1");
  assert.equal(safeSheetName("A:B/C?D*E[F]G\\H", used), "A B C D E F G H");
  assert.equal(safeSheetName("A:B/C?D*E[F]G\\H", used), "A B C D E F G H (2)");
  assert.equal(safeSheetName("rab utama", used), "rab utama");
  assert.equal(safeSheetName("RAB UTAMA", used), "RAB UTAMA (2)", "unik harus tanpa peduli huruf besar/kecil");
  const long = safeSheetName("X".repeat(60), used);
  assert.equal([...long].length, 31);
  assert.equal(safeSheetName("", used), "Sheet");
  assert.equal(safeSheetName("'kutip'", used), "kutip");
});

test("UTIL-2 sanitizeCellText: sel mulai = + - @ diberi awalan ' (bukan sel angka)", () => {
  assert.equal(sanitizeCellText("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(sanitizeCellText("+1"), "'+1");
  assert.equal(sanitizeCellText("-1"), "'-1");
  assert.equal(sanitizeCellText("@cmd"), "'@cmd");
  assert.equal(sanitizeCellText("Dinding"), "Dinding");
  assert.equal(sanitizeCellText("− Dikurangi"), "− Dikurangi", "minus matematis bukan formula Excel");
  assert.equal(sanitizeCellText("x=y"), "x=y");
});

test("UTIL-3 opsi ekspor dinormalisasi; nama berkas aman berekstensi", () => {
  const def = normalizeVolumeExportOptions(undefined);
  assert.equal(def.format, "xlsx");
  assert.equal(def.paper, "A4");
  assert.equal(def.orientation, "portrait");
  assert.equal(def.doc.mode, "konvensional");
  const bad = normalizeVolumeExportOptions({ format: "pdf", paper: "B5" as never, orientation: "miring" as never });
  assert.equal(bad.format, "pdf");
  assert.equal(bad.paper, "A4");
  assert.equal(bad.orientation, "portrait");
  const d = buildVolumeDoc(project());
  assert.match(volumeExportFilename(d, { format: "pdf" }), /\.pdf$/);
  const name = volumeExportFilename(d, { format: "xlsx", filename: "a/b:c*?d" });
  assert.ok(!/[\\/:*?"<>|]/.test(name), name);
  assert.match(name, /\.xlsx$/);
  assert.equal(volumeExportFilename(d, { format: "pdf", filename: "sudah.pdf" }), "sudah.pdf", "ekstensi tidak dobel");
});

test("UTIL-4 ringkasan ekspor dari model yang sama (tanpa angka karangan)", () => {
  const d = buildVolumeDoc(project());
  const s = volumeExportSummary(d);
  assert.equal(s.groups, d.groups.length);
  assert.equal(s.itemRows, d.groups.length);
  assert.equal(s.detailRows, d.groups.flatMap((g) => g.rows).filter((r) => r.kind === "detail").length);
  assert.deepEqual(s.units, d.units);
  assert.equal(s.totalMixed, d.totalMixed === true);
  assert.equal(s.issues, d.issues.length);
});

// ---------- paket XLSX ----------
test("XLSX-1 paket OOXML: ZIP stored sah, workbook 12 kolom di baris 6, print titles", () => {
  const p = project();
  const { files, xml } = workbook(p);
  for (const name of ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml"]) {
    assert.ok(files.has(name), `entri ${name} hilang`);
  }
  const wb = xml("xl/workbook.xml");
  assert.ok(wb.includes('<sheet name="Rekap"'), "lembar Rekap hilang");
  assert.ok(wb.includes("_xlnm.Print_Titles"), "header cetak berulang tidak didefinisikan");
  assert.ok(wb.includes("$A$6:$L$6"), "print titles harus menunjuk header 12 kolom baris 6");
  const sh = xml("xl/worksheets/sheet1.xml");
  const row6 = sh.match(/<row r="6">([\s\S]*?)<\/row>/)![1];
  for (const col of ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"]) {
    assert.ok(row6.includes(col), `kolom ${col} tidak ada di header baris 6`);
  }
  assert.ok(sh.includes('state="frozen"'), "header beku tidak diset");
});

test("XLSX-2 formula tertelusur + nilai cache: ISI = LUAS/ISI×JML×KOEF, VOLUME = SUM(ISI rincian)", () => {
  const { doc, xml } = workbook(project());
  const sh = xml("xl/worksheets/sheet1.xml");
  const detail = [...sh.matchAll(/<c r="J(\d+)"[^>]*><f>G(\d+)\*H(\d+)\*I(\d+)<\/f><v>([-\d.]+)<\/v><\/c>/g)];
  // 3 rincian lama (LUAS/ISI, JML, KOEF terisi) + 2 baris tabel = 5 formula ISI.
  assert.equal(detail.length, 5, "setiap baris dengan LUAS/ISI, JML, KOEF terisi wajib berformula");
  for (const m of detail) assert.ok(m[1] === m[2] && m[1] === m[3] && m[1] === m[4], "formula harus menunjuk baris yang sama");
  const detailValues = detail.map((m) => Number(m[5]));
  const expected = [35, -3.78, -5.4, 35, 6];
  detailValues.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-9, `cache ISI ${v} ≠ ${expected[i]} (nilai model, bukan hitung ulang)`));
  const sum = [...sh.matchAll(/<c r="K(\d+)"[^>]*><f>SUM\(J(\d+):J(\d+)\)<\/f><v>([-\d.]+)<\/v><\/c>/g)];
  assert.equal(sum.length, 2, "hanya item dengan rincian yang memakai SUM");
  const groups = doc.groups.filter((g) => g.rows.some((r) => r.kind === "detail"));
  assert.deepEqual(sum.map((m) => Number(m[4])), groups.map((g) => g.total));
  sum.forEach((m, i) => assert.equal(Number(m[3]) - Number(m[2]) + 1, groups[i].rows.filter((r) => r.kind === "detail").length));
  // item tanpa volume: tidak ada sel VOLUME di baris data (kosong, bukan 0)
  const kData = [...sh.matchAll(/<c r="K(\d+)"[^>]*>(?:<f>[^<]*<\/f>)?<v>([-\d.]+)<\/v><\/c>/g)]
    .filter((m) => Number(m[1]) >= 7)
    .map((m) => Number(m[2]));
  assert.deepEqual(kData, [25.82, 41, 4.32, 1], "I1, I2, I3, I5 bervolume; I4 kosong tidak ditulis 0");
});

test("XLSX-3 aman injeksi: teks sel diawali ' untuk = + - @", () => {
  const sh = workbook(project()).xml("xl/worksheets/sheet1.xml");
  assert.ok(sh.includes("'=SUM(A1)"), "uraian '=SUM(A1)' harus diberi awalan '");
  assert.ok(!sh.includes('<t xml:space="preserve">=SUM(A1)</t>'), "teks mentah berbahaya lolos");
});

test("XLSX-4 kolom tambahan dan tersembunyi tetap terbaca di KET (tidak ada data hilang)", () => {
  const sh = workbook(project()).xml("xl/worksheets/sheet1.xml");
  assert.ok(sh.includes("Catatan tersembunyi=X-TERSEMBUNYI"), "kolom tersembunyi harus tetap masuk KET");
  assert.ok(sh.includes("Tipe Elemen=dinding"), "kolom tambahan (choice) harus masuk KET");
  const teknis = workbook(project(), "detail-teknis").xml("xl/worksheets/sheet1.xml");
  assert.ok(teknis.includes("asli: =VC-P*VC-L"), "mode detail teknis harus mencantumkan ekspresi asli");
  assert.ok(teknis.includes("ID VTR-1"), "mode detail teknis harus mencantumkan ID sumber");
});

test("XLSX-5 lampiran kolom khusus + Rekap per satuan (tidak menjumlah beda satuan)", () => {
  const { doc, xml } = workbook(project());
  const sh = xml("xl/worksheets/sheet1.xml");
  assert.ok(sh.includes("Lampiran kolom khusus"));
  assert.ok(sh.includes("satuan dimensi") || sh.includes("satuan hasil") || sh.includes("ID sumber"), "lampiran harus memuat medan ekstra");
  const rekap = xml("xl/worksheets/sheet2.xml");
  for (const u of doc.units) assert.ok(rekap.includes(u.unit), `satuan ${u.unit} hilang di Rekap`);
  assert.ok(rekap.includes("Masalah data"));
});

test("XLSX-6 multi sheet: satu lembar per sheet RAB, nama bentrok dibuat unik", () => {
  let p = enableMulti(proj([
    { id: "GA", level: 0, type: "group", name: "BAB I DINDING" },
    { id: "I-A", level: 1, type: "item", name: "Dinding A", unit: "m²", vol: [{ id: "VA-1", ket: "Dinding", kind: "pl", n: 1, p: 5, l: 2 }] },
  ]), "RAB/Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "RAB:Utama" });
  p = replaceSheet(p, "R2", {
    ...proj([
      { id: "GB", level: 0, type: "group", name: "BAB I GALIAN" },
      { id: "I-B", level: 1, type: "item", name: "Galian B", unit: "m³", qty: 2.5 },
    ]),
    id: p.id,
    info: p.info,
  });
  const doc = buildVolumeDoc(p, { scope: { sheetIds: ["MN-1", "R2"] } });
  assert.equal(doc.sheets.length, 2);
  const { xml } = workbook(p, undefined, { sheetIds: ["MN-1", "R2"] });
  const wb = xml("xl/workbook.xml");
  assert.ok(wb.includes('name="RAB Utama"'));
  assert.ok(wb.includes('name="RAB Utama (2)"'), "nama lembar bentrok harus dibuat unik");
  assert.ok(wb.includes('name="Rekap"'));
  assert.equal([...wb.matchAll(/<sheet /g)].length, 3);
});
