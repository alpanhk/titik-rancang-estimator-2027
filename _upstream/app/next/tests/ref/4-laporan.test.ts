// REF comparator 4/4 — LAPORAN + METODE PEMBACAAN ULANG.
//
// Dokumen dibangun dari fixture, lalu diekspor ke .xlsx/.pdf dan dibaca ulang
// dengan pembaca independen (ZIP+OOXML, content stream PDF). Setiap formula di
// sel dihitung ulang dari sel sumbernya dan dibandingkan dengan cache <v>.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, summarize } from "@/domain/compute";
import { cellVal, type Cell, type ReportCtx, type ReportDoc } from "@/domain/reports/contract";
import { G1 } from "@/domain/reports/g1";
import { G4 } from "@/domain/reports/g4";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { buildVolumeDoc } from "@/domain/volumeP7";
import { buildVolumePdf, buildVolumeXlsx } from "@/domain/volumeP8";
import type { Project } from "@/domain/types";
import { hargaFixture, kurvaFixture } from "./fixture";
import {
  cellMap,
  cellNumber,
  cellText,
  openXlsx,
  parseCells,
  pdfStructure,
  pdfText,
  verifyFormulaCaches,
  xmlBalanced,
} from "./readback";
import { approx, numAt, rowWithText, sheetRows, writeArtifact } from "./util";

const ctxOf = (p: Project, week = 0): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week });

const sectionRow = (d: ReportDoc, text: string): Cell[] => {
  const row = d.sections[0].rows.find((r) => r.some((c) => String(cellVal(c) ?? "").includes(text)));
  assert.ok(row, `baris "${text}" harus ada di ${d.id}`);
  return row;
};
const footRow = (d: ReportDoc, text: string): Cell[] => {
  const row = (d.sections[0].foot ?? []).find((r) => String(cellVal(r[0]) ?? "").includes(text));
  assert.ok(row, `footer "${text}" harus ada di ${d.id}`);
  return row;
};
const numCell = (v: number | string | null): number => {
  assert.equal(typeof v, "number", `sel harus angka, dapat ${String(v)}`);
  return v as number;
};

test("laporan REF: dokumen 01 (RAB) = nilai harga acuan", () => {
  const { project, expected } = hargaFixture();
  const d = G1["01"](ctxOf(project));
  assert.deepEqual(d.blockers, []);
  const i1 = sectionRow(d, "Beton sintetis");
  approx(numCell(cellVal(i1[3])), 2, 1e-12, "volume i1");
  approx(numCell(cellVal(i1[4])), 291500, 1e-12, "harga i1");
  approx(numCell(cellVal(i1[5])), 583000, 1e-12, "jumlah i1");
  approx(numCell(cellVal(sectionRow(d, "BAB REF")[5])), expected.summary.a, 1e-12, "bab");
  const s = expected.summary;
  approx(numCell(cellVal(footRow(d, "Jumlah (sebelum pajak)")[5])), s.a, 1e-12, "footer A");
  approx(numCell(cellVal(footRow(d, "tidak dikenakan pajak")[5])), s.x, 1e-12, "footer X");
  approx(numCell(cellVal(footRow(d, "Dasar pengenaan pajak")[5])), s.dpp, 1e-12, "footer DPP");
  approx(numCell(cellVal(footRow(d, "PPN 11%")[5])), s.pajak, 1e-12, "footer PPN");
  approx(numCell(cellVal(footRow(d, "Total akhir")[5])), s.totalAkhir, 1e-12, "footer total");
  approx(numCell(cellVal(footRow(d, "Dibulatkan")[5])), s.bulat, 1e-12, "footer bulat");
  approx(numCell(cellVal(footRow(d, "Pembulatan (koreksi)")[5])), s.pembulatan, 1e-12, "footer koreksi");
});

test("laporan REF: XLSX dokumen 01 dibaca ulang, formula dihitung ulang dari sel sumber", () => {
  const { project } = hargaFixture();
  const d = G1["01"](ctxOf(project));
  const bytes = emitReportXlsx(d, project);
  writeArtifact("laporan-01-rab.xlsx", bytes);
  const pkg = openXlsx(bytes);
  assert.deepEqual(pkg.sheetNames, ["01 RAB"]);
  for (const e of pkg.sheets) assert.ok(xmlBalanced(e.xml), `XML ${e.name} harus seimbang`);
  const cells = cellMap(pkg.sheets[0].xml);
  assert.deepEqual(verifyFormulaCaches(cells), [], "setiap cache formula = hasil hitung ulang independen");

  const r1 = rowWithText(cells, "Beton sintetis");
  assert.ok(r1);
  approx(numAt(r1, 5), 583000, 1e-12, "XLSX jumlah i1");
  assert.match(r1.cells.get(5)!.f ?? "", /^D\d+\*E\d+$/, "formula jumlah item = volume × harga");
  approx(numAt(rowWithText(cells, "Jumlah (sebelum pajak)"), 5), 858000, 1e-12, "XLSX footer A");
  approx(numAt(rowWithText(cells, "PPN 11%"), 5), 82280, 1e-12, "XLSX footer PPN");
  approx(numAt(rowWithText(cells, "Dibulatkan"), 5), 940000, 1e-12, "XLSX footer bulat");
  approx(numAt(rowWithText(cells, "Pembulatan (koreksi)"), 5), -280, 1e-12, "XLSX footer koreksi");
});

test("laporan REF: pembaca ulang menolak cache formula yang dirusak (kontrol negatif)", () => {
  const { project } = hargaFixture();
  const d = G1["01"](ctxOf(project));
  const bytes = emitReportXlsx(d, project);
  const cells = cellMap(openXlsx(bytes).sheets[0].xml);
  const target = [...cells.values()].find(
    (c) => c.f && c.v !== undefined && Number.isFinite(Number(c.v)) && Number(c.v) !== 0,
  );
  assert.ok(target, "harus ada sel berformula dengan cache numerik");
  const corrupt = new Map(cells);
  corrupt.set(target.ref, { ...target, v: String(Number(target.v) + 1) });
  const mismatches = verifyFormulaCaches(corrupt);
  assert.ok(
    mismatches.some((m) => m.ref === target.ref),
    `sel rusak ${target.ref} harus terdeteksi, dapat ${JSON.stringify(mismatches)}`,
  );
});

test("laporan REF: dokumen 29 (Kurva S) dan XLSX-nya = nilai acuan", () => {
  const f = kurvaFixture();
  const d = G4["29"](ctxOf(f.project, f.week));
  assert.deepEqual(d.blockers, []);
  const sec = d.sections[0];
  for (let t = 0; t <= f.durasi; t++) {
    approx(Number(sec.rows[t][1]), f.plan[t], 1e-12, `rencana t=${t}`);
    approx(Number(sec.rows[t][2]), f.actual[t], 1e-12, `aktual t=${t}`);
    approx(Number(sec.rows[t][3]), f.pv[t], 1e-12, `PV t=${t}`);
  }
  const bytes = emitReportXlsx(d, f.project);
  writeArtifact("laporan-29-kurva-s.xlsx", bytes);
  const pkg = openXlsx(bytes);
  assert.deepEqual(pkg.sheetNames, ["29 Kurva S rencana aktual"]);
  const cells = cellMap(pkg.sheets[0].xml);
  assert.deepEqual(verifyFormulaCaches(cells), []);
  const dataRows = sheetRows(cells).filter((r) => {
    const a = numAt(r, 0);
    return a !== null && Number.isInteger(a) && a >= 0 && a <= f.durasi && r.cells.has(3);
  });
  assert.equal(dataRows.length, f.durasi + 1);
  for (const r of dataRows) {
    const t = numAt(r, 0)!;
    approx(numAt(r, 1), f.plan[t], 1e-12, `XLSX rencana t=${t}`);
    approx(numAt(r, 2), f.actual[t], 1e-12, `XLSX aktual t=${t}`);
    approx(numAt(r, 3), f.pv[t], 1e-12, `XLSX PV t=${t}`);
  }
});

test("laporan REF: Dokumen 08 XLSX+PDF dibaca ulang = volume acuan", () => {
  const f = kurvaFixture();
  const doc = buildVolumeDoc(f.project);
  const xb = buildVolumeXlsx(doc);
  writeArtifact("volume-08.xlsx", xb);
  const pkg = openXlsx(xb);
  const all = pkg.sheets.flatMap((s) => parseCells(s.xml));
  const textByRow = new Map<number, string>();
  for (const c of all) {
    const t = cellText(c);
    if (t) textByRow.set(c.row, `${textByRow.get(c.row) ?? ""} | ${t}`);
  }
  // Kolom standar 12: K (indeks 10) = VOLUME.
  const volumeCells = all.filter((c) => c.col === 10 && cellNumber(c) !== null);
  for (const [name, expected] of [["Pekerjaan A", 2], ["Pekerjaan B", 1]] as const) {
    const hit = volumeCells.find(
      (c) => (textByRow.get(c.row) ?? "").includes(name) && Math.abs((cellNumber(c) ?? 0) - expected) <= 1e-12,
    );
    assert.ok(hit, `baris "${name}" dengan volume ${expected} harus ada di XLSX volume`);
  }

  const pdf = buildVolumePdf(doc, { paper: "A4", orientation: "portrait" });
  writeArtifact("volume-08.pdf", pdf);
  assert.deepEqual(pdfStructure(pdf), { header: true, eof: true, xrefOk: true });
  const text = pdfText(pdf);
  assert.match(text, /Pekerjaan A/, "teks PDF memuat pekerjaan A");
  assert.match(text, /Pekerjaan B/, "teks PDF memuat pekerjaan B");
  assert.match(text, /BACK UP DATA VOLUME/, "judul PDF");
});
