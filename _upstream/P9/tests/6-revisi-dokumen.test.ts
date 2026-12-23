// Uji regresi P0-02 - SATU REVISI PERHITUNGAN UNTUK DOKUMEN.
//
// Cache sel yang basi (999) tidak boleh tercetak sebagai hasil sekarang pada
// dokumen 08/09, rekap, PDF maupun XLSX. RAB, dokumen dan berkas yang dibaca
// ulang pembaca independen (ZIP+OOXML, content stream PDF berposisi) harus sama.
// Cakupan: tabel biasa dan tabel ber-referensi eksplisit (jalur P4), nilai tepi
// (nol/kosong/negatif/null), presisi desimal, pembulatan tampilan, dan perubahan
// parameter. Semua data sintetis; sumber app dibaca saja.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compute, summarize } from "@/domain/compute";
import { evaluateTable } from "@/domain/volumeP2";
import { buildVolumeDoc, fmtVolumeNumber } from "@/domain/volumeP7";
import { buildVolumePdf, buildVolumeXlsx } from "@/domain/volumeP8";
import { cellIssues, validateFinal } from "@/domain/volumeP9";
import { backupVolumeWith, rekapVolumeWith } from "@/domain/reports/g1";
import type { ReportCtx, ReportDoc } from "@/domain/reports/contract";
import { serializeProjectPayload, validateImported } from "@/state/project";
import type { Project, VolumeTable, WorkItem } from "@/domain/types";
import { multiTwoBuildings, proj } from "../support/fixture";
import { close } from "../support/num";
import { openXlsx, parseCells, type Cell as XlsxCell } from "../support/xlsx";
import { pdfLines, pdfPositioned, type PosLine } from "../support/pdfPos";

const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });
const OUT = process.env.TR_P9_OUT ?? join(process.cwd(), "out");
mkdirSync(OUT, { recursive: true });

// ---------- fixture tabel bervolume dengan cache yang dapat dibuat basi ----------

interface StaleOpts {
  withRef?: boolean;
  refCache?: number;
  p?: string;
  outCache?: number;
}

/**
 * Satu pekerjaan "SI" dengan tabel aktif.
 * Tanpa referensi : O = P × L  → P=10, L=3,5 = 35.
 * Dengan referensi: O = P × L + REF, REF menunjuk pekerjaan TGT (qty 2) → 37.
 * Cache O (dan REF) sengaja diisi angka lama.
 */
function staleProject(opts: StaleOpts = {}): Project {
  const { withRef = false, refCache = 2, p: pText = "10", outCache = 999 } = opts;
  const pValue = Number(pText.replace(",", "."));
  const columns: VolumeTable["columns"] = [
    { id: "S-P", name: "P", type: "number", unit: "m" },
    { id: "S-L", name: "L", type: "number", unit: "m" },
  ];
  if (withRef) columns.push({ id: "S-REF", name: "Ref", type: "reference", unit: "m²", ref: { kind: "item", id: "TGT" } });
  columns.push({ id: "S-OUT", name: "O", type: "formula", unit: "m²", role: "output" });
  const table: VolumeTable = {
    id: "VT-S",
    name: "Basi",
    schema: 1,
    columns,
    rows: [
      {
        id: "SR1",
        cells: {
          "S-P": { raw: pText, value: pValue },
          "S-L": { raw: "3,5", value: 3.5 },
          ...(withRef ? { "S-REF": { value: refCache, refIds: ["TGT"] } } : {}),
          "S-OUT": { raw: withRef ? "=S-P*S-L+S-REF" : "=S-P*S-L", value: outCache },
        },
      },
    ],
    outputColumnId: "S-OUT",
  };
  const items: WorkItem[] = [
    ...(withRef ? [{ id: "TGT", level: 0, type: "item" as const, name: "Target", unit: "m²", qty: 2 }] : []),
    { id: "SI", level: 0, type: "item", name: "Basi", unit: "m²", volTables: [table], activeVolTableId: "VT-S" },
  ];
  return proj(items);
}

// ---------- pembaca XLSX (independen, ZIP+OOXML) ----------

interface RowCells {
  row: number;
  cells: Map<number, XlsxCell>;
}
function sheetRows(xml: string): RowCells[] {
  const rows = new Map<number, Map<number, XlsxCell>>();
  for (const c of parseCells(xml)) {
    let m = rows.get(c.row);
    if (!m) {
      m = new Map();
      rows.set(c.row, m);
    }
    m.set(c.col, c);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, cells]) => ({ row, cells }));
}
const textAt = (r: RowCells, col: number): string => {
  const c = r.cells.get(col);
  if (!c) return "";
  return c.text ?? c.v ?? "";
};
const numberAt = (r: RowCells, col: number): number | undefined => {
  const c = r.cells.get(col);
  if (!c || c.v === undefined || c.v === "") return undefined;
  const n = Number(c.v);
  return Number.isFinite(n) ? n : undefined;
};
/** Baris item dokumen 08: lewat header, SAT (kolom 12) terisi. */
const itemRows = (xml: string): RowCells[] => sheetRows(xml).filter((r) => r.row > 6 && textAt(r, 11).trim() !== "");
/** Baris item berdasarkan uraian pekerjaan (kolom 2). */
const itemRow = (xml: string, name: string): RowCells => {
  const r = itemRows(xml).find((x) => textAt(x, 1).includes(name));
  assert.ok(r, `baris item "${name}" tidak ada di XLSX`);
  return r;
};

// ---------- pembaca PDF berposisi (independen) ----------

function headerBins(lines: PosLine[]): Map<number, { xs: number[]; y: number }> {
  const out = new Map<number, { xs: number[]; y: number }>();
  for (const ln of lines) {
    if (ln.items.length !== 12) continue;
    if (!ln.items.some((i) => i.text.startsWith("URAIAN"))) continue;
    out.set(ln.page, { xs: ln.items.map((i) => i.x), y: ln.y });
  }
  return out;
}
function cellIndex(xs: number[], x: number): number {
  let idx = 0;
  for (let i = 0; i < xs.length; i++) if (xs[i] <= x + 0.5) idx = i;
  return idx;
}
function lineCells(ln: PosLine, xs: number[]): Map<number, string> {
  const m = new Map<number, string>();
  for (const it of ln.items) m.set(cellIndex(xs, it.x), (m.get(cellIndex(xs, it.x)) ?? "") + it.text);
  return m;
}
/** VOLUME PDF per uraian pekerjaan (kolom 11) dari baris isi di bawah header. */
function pdfVolumes(pdf: Uint8Array): Map<string, string> {
  const lines = pdfLines(pdfPositioned(pdf));
  const bins = headerBins(lines);
  const out = new Map<string, string>();
  for (const ln of lines) {
    const h = bins.get(ln.page);
    if (!h || ln.y >= h.y - 1) continue;
    const cells = lineCells(ln, h.xs);
    const uraian = cells.get(1) ?? "";
    if (!uraian || out.has(uraian)) continue;
    out.set(uraian, cells.get(10) ?? "");
  }
  return out;
}

/** Semua teks PDF yang tergambar. */
const pdfTexts = (pdf: Uint8Array): string[] => pdfLines(pdfPositioned(pdf)).flatMap((l) => l.items.map((i) => i.text));

/** Baris satu seksi laporan berdasarkan judulnya. */
function sectionRows(d: ReportDoc, title: RegExp) {
  const s = d.sections.find((x) => title.test(x.title ?? ""));
  assert.ok(s, `seksi ${title} tidak ada di dokumen ${d.id}`);
  return s.rows;
}

// ---------- 1. tabel biasa: dokumen = RAB, PDF/XLSX dibaca ulang ----------

test("kontrak: revisi dokumen 08/09, PDF dan XLSX = RAB walau cache sel 999", () => {
  const p = staleProject();
  const rab = compute(p).byId.get("SI")!.volume;
  assert.equal(rab, 35, "RAB menghitung ulang dari raw");

  const d = buildVolumeDoc(p);
  assert.equal(d.groups[0].total, 35, `dokumen mencetak ${d.groups[0].total}`);
  assert.equal(d.units[0].total, 35, "rekap satuan dokumen");

  const pdf = buildVolumePdf(d, { paper: "A4", orientation: "portrait" });
  const texts = pdfTexts(pdf);
  assert.ok(texts.includes(fmtVolumeNumber(35, 6)), "PDF memuat 35");
  assert.ok(!texts.includes(fmtVolumeNumber(999, 6)), "PDF tidak memuat cache 999");
  assert.equal(pdfVolumes(pdf).get("Basi"), fmtVolumeNumber(35, 6), "sel VOLUME PDF");

  const xlsx = buildVolumeXlsx(d);
  writeFileSync(join(OUT, "p0-02-volume.xlsx"), xlsx);
  writeFileSync(join(OUT, "p0-02-volume.pdf"), pdf);
  const pkg = openXlsx(xlsx);
  assert.equal(itemRows(pkg.sheets[0].xml).length, 1);
  assert.equal(numberAt(itemRow(pkg.sheets[0].xml, "Basi"), 10), 35, "cache VOLUME XLSX");
});

test("kontrak: rekap 09 dan pratinjau cetak 08 memakai revisi yang sama tanpa blocker", () => {
  const p = staleProject();
  const ctx = ctxOf(p);
  const bdoc = backupVolumeWith()(ctx);
  assert.deepEqual(bdoc.blockers, []);
  assert.ok(bdoc.sections.some((s) => s.rows.some((r) => r.includes(35))), "dokumen 08 memuat 35");
  const rdoc = rekapVolumeWith()(ctx);
  assert.deepEqual(rdoc.blockers, []);
  const rec = sectionRows(rdoc, /Rekonsiliasi/);
  const row = rec.find((r) => String(r[2]).includes("Basi"));
  assert.ok(row, "baris rekonsiliasi Basi ada");
  assert.equal(Number(row![4]), 35, "kolom Volume RAB");
  assert.equal(Number(row![5]), 35, "kolom Volume Dok 08");
  assert.equal(Number(row![6]), 0, "selisih nol");
  assert.match(String(row![7]), /cocok/);
});

// ---------- 2. tabel ber-referensi eksplisit (jalur P4) ----------

test("kontrak: tabel ber-referensi eksplisit juga memakai revisi segar (bukan cache keluaran)", () => {
  const p = staleProject({ withRef: true });
  const rab = compute(p).byId.get("SI")!.volume;
  assert.equal(rab, 37, `RAB memakai keluaran segar, dapat ${rab}`);

  const d = buildVolumeDoc(p);
  assert.equal(d.groups.find((g) => g.itemId === "SI")!.total, 37, "dokumen mencetak revisi segar");

  const pdf = buildVolumePdf(d, { paper: "A4", orientation: "portrait" });
  const texts = pdfTexts(pdf);
  assert.ok(texts.includes(fmtVolumeNumber(37, 6)), "PDF memuat 37");
  assert.ok(!texts.includes(fmtVolumeNumber(999, 6)), "PDF tidak memuat cache 999");
  const xlsx = buildVolumeXlsx(d);
  writeFileSync(join(OUT, "p0-02-ref-volume.xlsx"), xlsx);
  writeFileSync(join(OUT, "p0-02-ref-volume.pdf"), pdf);
  const pkg = openXlsx(xlsx);
  assert.equal(numberAt(itemRow(pkg.sheets[0].xml, "Basi"), 10), 37, "cache VOLUME XLSX");

  const rec = sectionRows(rekapVolumeWith()(ctxOf(p)), /Rekonsiliasi/).find((r) => String(r[2]).includes("Basi"))!;
  assert.equal(Number(rec[4]), 37);
  assert.equal(Number(rec[5]), 37);
  assert.match(String(rec[7]), /cocok/);
});

test("kontrak: Multi-RAB dua gedung - dokumen 08 = RAB per sheet walau cache tabel basi", () => {
  const p = multiTwoBuildings();
  const ia2 = p.items.find((x) => x.id === "IA-2")!;
  const t = ia2.volTables![0];
  ia2.volTables = [
    { ...t, rows: t.rows.map((r) => ({ ...r, cells: { ...r.cells, "VC-A-ISI": { ...r.cells["VC-A-ISI"], value: 999 } } })) },
  ];
  const rab = compute(p).byId.get("IA-2")!.volume;
  close(rab, 84.8, 1e-9, `RAB Gedung A = 84,8, dapat ${rab}`);
  const d = buildVolumeDoc(p);
  const g = d.groups.find((x) => x.itemId === "IA-2")!;
  assert.equal(g.total, rab, "dokumen = RAB");
  const pdf = buildVolumePdf(d, { paper: "A4", orientation: "landscape" });
  assert.ok(pdfTexts(pdf).includes(fmtVolumeNumber(84.8, 6)), "PDF memuat 84,8");
  assert.ok(!pdfTexts(pdf).includes(fmtVolumeNumber(999, 6)), "PDF tidak memuat 999");
});

// ---------- 3. cache referensi basi: terdeteksi, final ditahan, draf tetap ----------

test("kontrak: cache kolom referensi basi dilaporkan kedaluwarsa dan menahan final, draf tetap tersimpan", () => {
  const p = staleProject({ withRef: true, refCache: 1, outCache: 36 });
  const issues = cellIssues(p);
  assert.ok(
    issues.some((i) => /kedaluwarsa/i.test(i.msg) && /S-REF/.test(i.msg)),
    `audit harus menandai S-REF basi, dapat ${JSON.stringify(issues.map((i) => i.msg))}`,
  );
  const fin = validateFinal(p);
  assert.equal(fin.blocked, true, "final ditahan");
  assert.ok(fin.reasons.some((r) => /kedaluwarsa|sel bermasalah/i.test(r)), JSON.stringify(fin.reasons));

  // Draf selalu boleh disimpan: serialisasi + buka ulang tidak ditolak validasi final.
  const text = serializeProjectPayload(p);
  const reopened = validateImported(JSON.parse(text));
  assert.ok(typeof reopened !== "string", typeof reopened === "string" ? reopened : "");
  assert.equal(reopened.project.items.find((x) => x.id === "SI")!.volTables![0].rows[0].cells["S-REF"].value, 1, "cache basi tersimpan apa adanya di draf");

  // Dokumen yang dibaca memakai referensi segar (2), bukan cache (1).
  const d = buildVolumeDoc(p);
  assert.equal(d.groups.find((g) => g.itemId === "SI")!.total, 37);
});

// ---------- 4. perubahan parameter ----------

test("kontrak: perubahan parameter menghasilkan revisi baru di RAB, dokumen, PDF dan XLSX", () => {
  const a = staleProject({ p: "10" });
  const b = staleProject({ p: "12" });
  assert.equal(compute(a).byId.get("SI")!.volume, 35);
  assert.equal(compute(b).byId.get("SI")!.volume, 42);
  assert.equal(evaluateTable(a.items[0].volTables![0]).output.value, 35, "worksheet 35");
  assert.equal(evaluateTable(b.items[0].volTables![0]).output.value, 42, "worksheet 42");

  const da = buildVolumeDoc(a);
  const db = buildVolumeDoc(b);
  assert.equal(da.groups[0].total, 35);
  assert.equal(db.groups[0].total, 42);
  const pa = pdfTexts(buildVolumePdf(da, { paper: "A4", orientation: "portrait" }));
  const pb = pdfTexts(buildVolumePdf(db, { paper: "A4", orientation: "portrait" }));
  assert.ok(pa.includes(fmtVolumeNumber(35, 6)) && !pa.includes(fmtVolumeNumber(42, 6)));
  assert.ok(pb.includes(fmtVolumeNumber(42, 6)) && !pb.includes(fmtVolumeNumber(35, 6)));
  assert.equal(numberAt(itemRow(openXlsx(buildVolumeXlsx(da)).sheets[0].xml, "Basi"), 10), 35);
  assert.equal(numberAt(itemRow(openXlsx(buildVolumeXlsx(db)).sheets[0].xml, "Basi"), 10), 42);
});

// ---------- 5. nilai tepi: nol, kosong, negatif, null ----------

test("kontrak: nol tetap nol, kosong/null bukan nol, negatif dipertahankan", () => {
  const t: VolumeTable = {
    id: "VT-E",
    name: "Tepi",
    schema: 1,
    columns: [
      { id: "E-P", name: "P", type: "number" },
      { id: "E-OUT", name: "O", type: "formula", role: "output" },
    ],
    rows: [
      { id: "ER1", cells: { "E-P": { raw: "0", value: 0 }, "E-OUT": { raw: "=E-P*2", value: 5 } } },
      { id: "ER2", cells: { "E-OUT": { raw: "=E-P*2", value: 7 } } },
      { id: "ER3", cells: { "E-P": { raw: "-2", value: -2 }, "E-OUT": { raw: "=E-P*2", value: 1 } } },
      { id: "ER4", cells: { "E-P": { value: null }, "E-OUT": { raw: "=E-P*2", value: 9 } } },
    ],
    outputColumnId: "E-OUT",
  };
  const p = proj([{ id: "EI", level: 0, type: "item", name: "Tepi", unit: "m²", volTables: [t], activeVolTableId: "VT-E" }]);
  const ev = evaluateTable(t);
  assert.equal(ev.rows[0].cells["E-OUT"].value, 0, "nol tetap nol");
  assert.equal(ev.rows[1].cells["E-OUT"].value, null, "kosong bukan nol");
  assert.equal(ev.rows[2].cells["E-OUT"].value, -4, "negatif dipertahankan");
  assert.equal(ev.rows[3].cells["E-OUT"].value, null, "null bukan nol");

  const rab = compute(p).byId.get("EI")!.volume;
  assert.equal(rab, -4, "RAB = 0 + (-4); baris kosong/null tidak dianggap 0");
  const d = buildVolumeDoc(p);
  assert.equal(d.groups[0].total, rab, "dokumen = RAB");
  const details = d.groups[0].rows.filter((r) => r.kind === "detail");
  assert.equal(details.length, 2, "hanya baris bernilai (0 dan -4) yang tercetak");
  assert.deepEqual(details.map((r) => r.isi), [0, -4]);
  assert.ok(!details.some((r) => r.isi === 7 || r.isi === 9), "cache baris kosong/null tidak tercetak");
});

// ---------- 6. presisi desimal dan pembulatan tampilan ----------

test("kontrak: presisi tersimpan utuh; pembulatan hanya pada tampilan PDF", () => {
  const exact = 0.1 * 0.2; // 0.020000000000000004 (f64)
  assert.equal(fmtVolumeNumber(exact, 6), "0,02", "tampilan dibulatkan 6 desimal");
  assert.equal(fmtVolumeNumber(0.005, 2), "0,01", "pembulatan tampilan 2 desimal");
  const p = staleProject({ p: "0,1", outCache: 0.03 });
  const t = p.items[0].volTables![0];
  t.rows[0].cells["S-L"] = { raw: "0,2", value: 0.2 };
  t.rows[0].cells["S-OUT"] = { raw: "=S-P*S-L", value: 0.03 };
  const rab = compute(p).byId.get("SI")!.volume;
  assert.equal(rab, exact, "nilai tersimpan tidak dibulatkan");
  const d = buildVolumeDoc(p);
  assert.equal(d.groups[0].total, exact);
  assert.equal(numberAt(itemRow(openXlsx(buildVolumeXlsx(d)).sheets[0].xml, "Basi"), 10), exact, "cache XLSX = nilai penuh");
  assert.ok(pdfTexts(buildVolumePdf(d, { paper: "A4", orientation: "portrait" })).includes("0,02"), "PDF menampilkan 0,02");
});
