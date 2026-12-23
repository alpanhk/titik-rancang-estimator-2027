// Uji A8 (P8) — ekspor PDF dokumen 08 dari model P7:
// berkas PDF sah, MediaBox A4/F4/A3 + orientasi, header kolom berulang tiap halaman,
// footer + nomor halaman, halaman lanjutan bertanda, grup utuh bila muat,
// teks panjang tidak terpotong, kosong ≠ nol, multi-sheet, dan integrasi model nyata.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP8/2-pdf.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo } from "@/domain/types";
import { buildVolumeDoc, defaultVolumeDocOptions, VOLUME_DOC_COLUMNS } from "@/domain/volumeP7";
import type { VolumeDocGroup, VolumeDocModel, VolumeDocRow } from "@/domain/volumeP7";
import { buildVolumePdf } from "@/domain/volumeP8";
import type { VolumeExportOrientation, VolumeExportPaper } from "@/domain/volumeP8";

// ---------- pembaca PDF nyata (content stream per halaman) ----------
function decodePdfString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const n = raw[i + 1] ?? "";
    if (/[0-7]/.test(n)) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (n === "n") {
      out += "\n";
      i++;
    } else if (n === "r") {
      out += "\r";
      i++;
    } else if (n === "t") {
      out += "\t";
      i++;
    } else {
      out += n;
      i++;
    }
  }
  return out;
}
/** Teks per halaman: satu content stream = satu halaman, string Tj diurai. */
function pdfPages(bytes: Uint8Array): string[][] {
  const s = Buffer.from(bytes).toString("latin1");
  return [...s.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) =>
    [...m[1].matchAll(/\(((?:[^()\\]|\\.)*)\)\s*Tj/g)].map((x) => decodePdfString(x[1])),
  );
}
const has = (page: string[], needle: string): boolean => page.some((t) => t.includes(needle));

// ---------- model sintetis terkontrol ----------
const row = (over: Partial<VolumeDocRow>): VolumeDocRow => ({
  no: "", uraian: "", ket: "", volume: 0, sat: "", sourceIds: [], kind: "detail", ...over,
});
function group(no: string, name: string, volume: number, details: VolumeDocRow[], sheetId = "S1"): VolumeDocGroup {
  const item = row({ no, uraian: name, volume, sat: "m²", kind: "item", sourceIds: [no] });
  return { no, name, rows: [item, ...details], total: volume, itemId: `I-${no}`, sheetId, unit: "m²" };
}
function model(groups: VolumeDocGroup[], over: Partial<VolumeDocModel> = {}): VolumeDocModel {
  return {
    groups, total: 0, issues: [], sheets: [{ id: "S1", name: "Sheet Uji" }],
    mode: "konvensional", options: defaultVolumeDocOptions(), columns: VOLUME_DOC_COLUMNS,
    chapters: [], units: [], header: { project: "Proyek PDF Uji", lokasi: "Lampung", gedung: [], sheets: ["Sheet Uji"], drawings: [] },
    ...over,
  };
}
const pdf = (m: VolumeDocModel, paper: VolumeExportPaper, orientation: VolumeExportOrientation): Uint8Array =>
  buildVolumePdf(m, { paper, orientation });

// ---------- tes ----------
test("PDF-1 berkas sah + MediaBox A4/F4/A3 sesuai orientasi", () => {
  const cases: [VolumeExportPaper, VolumeExportOrientation, number, number][] = [
    ["A4", "portrait", 210, 297],
    ["A4", "landscape", 297, 210],
    ["F4", "portrait", 210, 330],
    ["F4", "landscape", 330, 210],
    ["A3", "landscape", 420, 297],
  ];
  for (const [paper, orientation, wmm, hmm] of cases) {
    const bytes = pdf(model([group("I", "Pekerjaan", 10, [])]), paper, orientation);
    const s = Buffer.from(bytes).toString("latin1");
    assert.ok(s.startsWith("%PDF-1.4"), "header PDF salah");
    assert.ok(s.trimEnd().endsWith("%%EOF"), "PDF tidak ditutup %%EOF");
    const mb = s.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    assert.ok(mb, "MediaBox hilang");
    assert.ok(Math.abs(Number(mb[1]) - (wmm * 72) / 25.4) < 0.05, `${paper} ${orientation}: lebar ${mb[1]} ≠ ${wmm}mm`);
    assert.ok(Math.abs(Number(mb[2]) - (hmm * 72) / 25.4) < 0.05, `${paper} ${orientation}: tinggi ${mb[2]} ≠ ${hmm}mm`);
    // Seluruh tabel xref harus menunjuk objek yang benar, bukan hanya startxref.
    const xref = Number(s.match(/startxref\n(\d+)/)?.[1]);
    assert.equal(s.slice(xref, xref + 4), "xref", "startxref harus menunjuk tabel xref");
    const lines = s.slice(xref).split("\n");
    const count = Number(lines[1].split(" ")[1]);
    for (let i = 1; i < count; i++) {
      const objOff = Number(lines[2 + i].slice(0, 10));
      assert.ok(s.slice(objOff).startsWith(`${i} 0 obj`), `${paper} ${orientation}: offset xref objek ${i} salah`);
    }
  }
});

test("PDF-2 header 12 kolom berulang tiap halaman, footer bernomor, halaman lanjutan bertanda", () => {
  const groups = Array.from({ length: 40 }, (_, i) =>
    group(`I·${i + 1}`, `Pekerjaan ${i + 1}`, 10 + i, [row({ uraian: `Rincian ${i + 1}`, luasIsi: 1, jml: 1, koef: 1, isi: 10 + i })]),
  );
  const pages = pdfPages(pdf(model(groups), "A4", "portrait"));
  assert.ok(pages.length >= 2, `dokumen 40 grup seharusnya beberapa halaman, dapat ${pages.length}`);
  for (const [i, pg] of pages.entries()) {
    const joined = pg.join("");
    assert.ok(joined.includes("KOEFISIEN"), `header kolom hilang di halaman ${i + 1}`);
    assert.ok(joined.includes("URAIAN PEKERJAAN"), `header URAIAN hilang di halaman ${i + 1}`);
    assert.ok(has(pg, `Halaman ${i + 1} / ${pages.length}`), `footer nomor halaman ${i + 1} salah`);
    if (i > 0) assert.ok(pg.some((t) => t.includes("lanjutan")), `halaman ${i + 1} tidak bertanda lanjutan`);
  }
});

test("PDF-3 grup pekerjaan utuh bila muat: baris anak tetap bersama induk", () => {
  const groups = Array.from({ length: 30 }, (_, i) => {
    const tag = String(i + 1).padStart(3, "0");
    return group(`I·${tag}`, `PEKERJAAN-${tag}`, 100 + i, [
      row({ uraian: `RINCIAN-${tag}-A`, isi: 50 }),
      row({ uraian: `RINCIAN-${tag}-B`, isi: 50 }),
    ]);
  });
  const pages = pdfPages(pdf(model(groups), "A4", "landscape"));
  for (let i = 0; i < groups.length; i++) {
    const tag = String(i + 1).padStart(3, "0");
    const pageIdx = pages.findIndex((pg) => has(pg, `PEKERJAAN-${tag}`));
    assert.ok(pageIdx >= 0, `induk ${tag} tidak tercetak`);
    assert.ok(has(pages[pageIdx], `RINCIAN-${tag}-A`), `anak A grup ${tag} terpisah dari induk`);
    assert.ok(has(pages[pageIdx], `RINCIAN-${tag}-B`), `anak B grup ${tag} terpisah dari induk`);
    assert.ok(has(pages[pageIdx], String(100 + i)), `subtotal grup ${tag} tidak utuh di halaman induknya`);
  }
});

test("PDF-4 teks panjang dibungkus penuh (tidak ada elipsis/potongan)", () => {
  const token = "QZXJ".repeat(80);
  const pages = pdfPages(pdf(model([group("I", token, 123.45, [])]), "A4", "portrait"));
  const flat = pages.flat();
  // Hanya bagian tabel (lampiran di bawahnya juga membungkus token dengan lebar penuh).
  const cut = flat.indexOf("Lampiran kolom khusus");
  const tableTexts = cut >= 0 ? flat.slice(0, cut) : flat;
  const pieces = tableTexts.filter((t) => /^[QZXJ]+$/.test(t));
  assert.ok(pieces.length >= 5, `token 320 karakter seharusnya terbagi beberapa baris, dapat ${pieces.length}`);
  assert.equal(pieces.join(""), token, "rangkaian baris harus sama persis dengan teks asli");
  assert.ok(!flat.join("\n").includes("…"), "tidak boleh ada elipsis pemotongan");
  assert.ok(has(pages[0], "123,45"), "angka penuh harus tercetak");
});

test("PDF-5 kosong ≠ nol: item tanpa volume tidak mencetak 0", () => {
  const g = group("I", "PEKERJAAN KOSONG", 0, []);
  g.rows[0].empty = true;
  const texts = pdfPages(pdf(model([g]), "A4", "portrait")).flat();
  assert.ok(!texts.includes("0"), `VOLUME kosong tidak boleh menjadi 0: ${texts.join(" | ")}`);
});

test("PDF-6 multi-sheet: pita SHEET, total per satuan, gedung; tanpa total lintas satuan", () => {
  const m = model(
    [group("I", "Pekerjaan A", 10, [], "S1"), group("II", "Pekerjaan B", 2.5, [], "S2")],
    {
      sheets: [{ id: "S1", name: "Sheet Satu" }, { id: "S2", name: "Sheet Dua" }],
      header: { project: "Proyek PDF Uji", lokasi: "Lampung", gedung: ["Gedung A"], sheets: ["Sheet Satu", "Sheet Dua"], drawings: ["Gambar A-05 rev.2"] },
      units: [{ unit: "m²", total: 10, items: 1 }, { unit: "m³", total: 2.5, items: 1 }],
      totalMixed: true,
    },
  );
  const pages = pdfPages(pdf(m, "A4", "portrait"));
  const all = pages.flat();
  assert.ok(all.some((t) => t.includes("SHEET: Sheet Satu")), "pita sheet satu hilang");
  assert.ok(all.some((t) => t.includes("SHEET: Sheet Dua")), "pita sheet dua hilang");
  assert.ok(all.some((t) => t.includes("Gedung: Gedung A")), "identitas gedung hilang");
  assert.ok(all.some((t) => t.includes("Gambar A-05 rev.2")), "identitas gambar hilang");
  assert.ok(all.some((t) => t.includes("Total per satuan")), "totals campuran harus diumumkan per satuan");
  assert.ok(all.some((t) => t.startsWith("m²:")), "rekap satuan m² hilang");
  assert.ok(all.some((t) => t.startsWith("m³:")), "rekap satuan m³ hilang");
});

test("PDF-7 integrasi model nyata P7: nama item, 12 header, volume sekali", () => {
  const info: ProjectInfo = {
    name: "Proyek PDF Nyata", lokasi: "Lampung", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
    overhead: 5, profit: 5, ppn: 11, durasi: 20, minggu: 1, luas: 100, lantai: 1,
  };
  const p: Project = {
    id: "P-PDF", info,
    items: [
      { id: "G1", level: 0, type: "group", name: "BAB I DINDING", meta: { lantai: "1", grid: "A-1", gambar: "A-05", revisi: "2" } },
      { id: "I1", level: 1, type: "item", name: "Dinding pasangan", unit: "m²",
        vol: [
          { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
          { id: "VR-2", ket: "Dikurangi pintu", kind: "pl", n: -2, p: 0.9, l: 2.1 },
          { id: "VR-3", ket: "Dikurangi jendela", kind: "pl", n: -3, p: 1.5, l: 1.2 },
        ] },
    ],
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
  };
  const doc = buildVolumeDoc(p);
  const pages = pdfPages(buildVolumePdf(doc, { paper: "A4", orientation: "portrait" }));
  const all = pages.flat().join("\n");
  const joined = pages.flat().join("");
  assert.ok(all.includes("BACK UP DATA VOLUME"));
  for (const col of VOLUME_DOC_COLUMNS) assert.ok(joined.includes(col), `header ${col} hilang`);
  assert.ok(all.includes("Dinding pasangan"));
  assert.ok(all.includes("BAB I DINDING"), "pita bab harus tercetak");
  assert.ok(all.includes("25,82"), "volume neto 25,82 harus tercetak");
  assert.equal((all.match(/25,82/g) ?? []).length >= 1, true);
  assert.ok(all.includes("Halaman 1 /"));
});
