// Uji integrator Dokumen60: emitter .xlsx formula-aktif + CSS kertas (tanpa dependensi baru).
import { test } from "node:test";
import assert from "node:assert/strict";
import { emitReportXlsx, colLetter } from "@/domain/reports/xlsxEmit";
import { doc, scl, pcell, pctcell, type ReportCtx } from "@/domain/reports/contract";
import { compute, summarize } from "@/domain/compute";
import { buildPrintCss } from "@/panels/exportFiles";
import type { Project } from "@/domain/types";

const proyek = (): Project => ({
  id: "P-UJI-XLSX",
  info: { name: "Proyek Uji XLSX", lokasi: "Lampung", tahun: 2026, pemilik: "Dinas Uji", sumberHarga: "Survei uji", acuan: "AHSP uji", overhead: 10, profit: 5, ppn: 11, durasi: 4, minggu: 2, luas: 100, lantai: 1 },
  items: [
    { id: "B1", level: 0, type: "group", name: "Bab Satu" },
    { id: "I1", level: 1, type: "item", name: "Item A", unit: "m3", qty: 2, price: 100000 },
    { id: "I2", level: 1, type: "item", name: "Item B", unit: "m2", qty: 3, price: 50000 },
  ],
  notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
});

test("XLSX-01 zip PK + formula prod & sum aktif dengan nilai cache benar", () => {
  const p = proyek();
  const ctx: ReportCtx = { p, c: compute(p), sum: summarize(p), week: 2 };
  const d = doc(ctx, "99", "Uji Formula", "Perencanaan", "uji", [
    {
      title: "Tabel",
      columns: [{ label: "Uraian" }, { label: "Volume", kind: "num" }, { label: "Harga", kind: "money" }, { label: "Jumlah", kind: "money" }],
      rows: [
        ["Item A", 2, 100000, pcell(200000, 1, 2)],
        ["Item B", 3, 50000, pcell(150000, 1, 2)],
      ],
      foot: [["Total", null, null, scl(350000, 3)]],
    },
  ]);
  const bytes = emitReportXlsx(d, p);
  assert.equal(bytes[0], 0x50); assert.equal(bytes[1], 0x4b); // PK
  const xml = new TextDecoder().decode(bytes); // ZIP stored: XML literal terbaca (buka-ulang kasar; uji zipfile di bukti akhir)
  assert.ok(xml.includes("<f>B"), "formula prod B(row)*C(row) harus ada");
  assert.match(xml, /<f>[BC]\d+\*[BC]\d+<\/f><v>200000<\/v>/);
  assert.match(xml, /<f>SUM\(D\d+:D\d+\)<\/f><v>350000<\/v>/);
  assert.ok(xml.includes("Item A") && xml.includes("[Content_Types].xml"));
  assert.equal(colLetter(0), "A"); assert.equal(colLetter(25), "Z"); assert.equal(colLetter(26), "AA");
});

test("XLSX-02 pct formula + terbilang + penahan final tertulis di lembar", () => {
  const p = proyek();
  const ctx: ReportDocCtxHelper = { p, c: compute(p), sum: summarize(p), week: 2 };
  const d = doc(ctx, "98", "Uji Persen", "Perencanaan", "uji", [
    { columns: [{ label: "Uraian" }, { label: "Bagian", kind: "money" }, { label: "Persen", kind: "pct" }], rows: [["X", 50, pctcell(25, 1, 1)]] , foot: [] },
  ], { terbilang: 1000, blockers: ["data uji belum lengkap"] });
  const xml = new TextDecoder().decode(emitReportXlsx(d, p));
  assert.match(xml, /<f>IF\(/);
  assert.ok(xml.includes("seribu rupiah"), "terbilang 1000");
  assert.ok(xml.includes("PENAHAN FINAL: data uji belum lengkap"));
});
type ReportDocCtxHelper = ReportCtx;

test("PRINT-01 ukuran kertas A4/F4/A3/custom + orientasi, tak sah jatuh A4", () => {
  assert.equal(buildPrintCss({ paper: "A4" }), "@page{size:210mm 297mm;margin:12mm 10mm}");
  assert.equal(buildPrintCss({ paper: "F4" }), "@page{size:210mm 330mm;margin:12mm 10mm}");
  assert.equal(buildPrintCss({ paper: "A3", orient: "landscape" }), "@page{size:420mm 297mm;margin:12mm 10mm}");
  assert.equal(buildPrintCss({ paper: "custom", widthMm: 200, heightMm: 280 }), "@page{size:200mm 280mm;margin:12mm 10mm}");
  assert.equal(buildPrintCss({ paper: "custom", widthMm: 5, heightMm: 99999 }), "@page{size:210mm 297mm;margin:12mm 10mm}");
  assert.equal(buildPrintCss({}), "@page{size:210mm 297mm;margin:12mm 10mm}");
});
