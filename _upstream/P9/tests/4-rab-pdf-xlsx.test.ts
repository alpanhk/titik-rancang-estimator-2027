// Uji regresi P9-4 - rekonsiliasi volume RAB vs dokumen 08 vs PDF vs XLSX
// pada proyek Multi-RAB DUA GEDUNG (data sintetis).
//
// Yang dibandingkan secara programatis:
// 1. RAB: compute() per sheet (jalur app nyata, konteks Multi-RAB).
// 2. Dokumen 08: buildVolumeDoc() per pekerjaan.
// 3. XLSX: paket OOXML diurai ulang (ZIP+XML) - kolom VOLUME (K) per baris item,
//    kecocokan nilai cache formula K=SUM(J..) dan J=G*H*I.
// 4. PDF: content stream diurai berposisi (x,y) - sel VOLUME pada baris yang sama
//    dengan URAIAN PEKERJAAN.
// Artefak XLSX/PDF dan manifest ditulis ke P9/out dan dibaca ulang di tes ini
// dengan pembaca independen (support/xlsx.ts, support/pdfPos.ts). Pembaca
// mandiri lain tersedia di app/next/tools/qa/report-fixture/inspect.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compute } from "@/domain/compute";
import { listSheets, switchSheet } from "@/domain/multiO";
import type { Project, VolumeTable } from "@/domain/types";
import { cellIssues } from "@/domain/volumeP9";
import { evaluateTable } from "@/domain/volumeP2";
import { buildVolumeDoc, fmtVolumeNumber, reconcileWithRab } from "@/domain/volumeP7";
import type { VolumeDocGroup, VolumeDocModel } from "@/domain/volumeP7";
import { buildVolumePdf, buildVolumeXlsx } from "@/domain/volumeP8";
import { EXPECT, multiTwoBuildings, proj } from "../support/fixture";
import { close } from "../support/num";
import { pdfLines, pdfPositioned, type PosLine } from "../support/pdfPos";
import { openXlsx, parseCells, type Cell } from "../support/xlsx";

const OUT = process.env.TR_P9_OUT ?? join(process.cwd(), "out");
mkdirSync(OUT, { recursive: true });

// ---------- pembanding RAB ----------

/** Volume RAB per (sheetId, itemId) lewat jalur app nyata: compute() pada sheet aktif. */
function rabVolumes(p: Project): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of listSheets(p)) {
    const c = compute(switchSheet(p, s.node.id));
    for (const [id, row] of c.byId) if (row.type === "item") out.set(`${s.node.id}\u0000${id}`, row.volume);
  }
  return out;
}

// ---------- pembaca XLSX ----------

interface RowCells {
  row: number;
  cells: Map<number, Cell>;
}
function sheetRows(xml: string): RowCells[] {
  const rows = new Map<number, Map<number, Cell>>();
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

// ---------- pembaca PDF berposisi ----------

/** Batas x 12 kolom dari baris header PDF (label pertama tiap kolom), per halaman. */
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
/** Sel per indeks kolom untuk satu baris visual. */
function lineCells(ln: PosLine, xs: number[]): Map<number, string> {
  const m = new Map<number, string>();
  for (const it of ln.items) m.set(cellIndex(xs, it.x), (m.get(cellIndex(xs, it.x)) ?? "") + it.text);
  return m;
}

// ---------- fixture utama ----------

const p = multiTwoBuildings();
const rab = rabVolumes(p);
const doc: VolumeDocModel = buildVolumeDoc(p, { scope: { sheetIds: ["MN-1", "SHT-B"] } });
const groupsBySheet = new Map<string, VolumeDocGroup[]>();
for (const g of doc.groups) {
  const arr = groupsBySheet.get(g.sheetId ?? "") ?? [];
  arr.push(g);
  groupsBySheet.set(g.sheetId ?? "", arr);
}

test("dokumen multi gedung: dua gedung, dua sheet, satuan campuran tidak dijumlahkan", () => {
  assert.deepEqual(doc.header.gedung, ["Gedung A", "Gedung B"]);
  assert.deepEqual(doc.sheets.map((s) => s.name), ["RAB Gedung A", "RAB Gedung B"]);
  assert.equal(doc.totalMixed, true);
  assert.deepEqual(doc.units.map((u) => u.unit), ["m²", "m³"]);
  const m2 = doc.units.find((u) => u.unit === "m²")!;
  const m3 = doc.units.find((u) => u.unit === "m³")!;
  close(m2.total, EXPECT.unitM2, 1e-9, "total m²");
  close(m3.total, EXPECT.unitM3, 1e-9, "total m³");
});

test("RAB vs dokumen 08: setiap pekerjaan sama nilainya (toleransi f64)", () => {
  for (const g of doc.groups) {
    const key = `${g.sheetId}\u0000${g.itemId}`;
    const r = rab.get(key);
    assert.ok(r !== undefined, `volume RAB ${key} tidak ditemukan`);
    close(g.total, r, 1e-9, `pekerjaan ${g.itemId}`);
  }
  // Angka tangan fixture.
  close(rab.get(`MN-1\u0000IA-1`)!, EXPECT.IA_1, 1e-9, "IA-1");
  close(rab.get(`MN-1\u0000IA-2`)!, EXPECT.IA_2, 1e-9, "IA-2");
  close(rab.get(`SHT-B\u0000IB-2`)!, EXPECT.IB_2, 1e-9, "IB-2 lintas gedung");
});

test("XLSX: kolom VOLUME per baris item = nilai dokumen = nilai RAB", () => {
  const xb = buildVolumeXlsx(doc);
  writeFileSync(join(OUT, "backup-volume.xlsx"), xb);
  const pkg = openXlsx(xb);
  assert.deepEqual(pkg.sheetNames, ["RAB Gedung A", "RAB Gedung B", "Rekap"]);
  for (const sh of pkg.sheets.slice(0, -1)) {
    const groups = groupsBySheet.get(doc.sheets.find((s) => s.name === sh.name)!.id)!;
    const itemRows = sheetRows(sh.xml).filter((r) => r.row > 6 && textAt(r, 11).trim() !== "");
    assert.equal(itemRows.length, groups.length, `${sh.name}: jumlah baris item`);
    itemRows.forEach((r, i) => {
      const g = groups[i];
      const k = numberAt(r, 10);
      assert.ok(k !== undefined, `VOLUME kosong pada ${g.itemId}`);
      assert.equal(k, g.total, `VOLUME XLSX ${g.itemId} harus persis nilai dokumen`);
      close(k, rab.get(`${g.sheetId}\u0000${g.itemId}`)!, 1e-9, `VOLUME XLSX vs RAB ${g.itemId}`);
      assert.equal(textAt(r, 11), g.unit, `SAT ${g.itemId}`);
    });
    // Formula K = SUM(J..) konsisten dengan cache.
    for (const r of itemRows) {
      const kc = r.cells.get(10);
      if (!kc?.f) continue;
      const m = /^SUM\(J(\d+):J(\d+)\)$/.exec(kc.f);
      assert.ok(m, `formula K tak dikenal: ${kc.f}`);
      const from = Number(m![1]);
      const to = Number(m![2]);
      let sum = 0;
      for (let rr = from; rr <= to; rr++) {
        const row = sheetRows(sh.xml).find((x) => x.row === rr);
        if (row) sum += numberAt(row, 9) ?? 0;
      }
      close(Number(kc.v), sum, 1e-9, `cache K baris ${r.row} vs jumlah J`);
    }
    // Formula J = G*H*I konsisten dengan cache.
    for (const r of sheetRows(sh.xml)) {
      const jc = r.cells.get(9);
      if (!jc?.f) continue;
      const m = /^G(\d+)\*H(\d+)\*I(\d+)$/.exec(jc.f);
      assert.ok(m, `formula J tak dikenal: ${jc.f}`);
      assert.equal(m![1], m![2]);
      assert.equal(m![1], m![3]);
      assert.equal(Number(m![1]), r.row, "formula J harus menunjuk barisnya sendiri");
      const prod = (numberAt(r, 6) ?? 0) * (numberAt(r, 7) ?? 0) * (numberAt(r, 8) ?? 0);
      close(Number(jc.v), prod, 1e-9, `cache J baris ${r.row} vs G*H*I`);
    }
  }
  // Rekap: total per satuan sama dengan model.
  const rekap = sheetRows(pkg.sheets[pkg.sheets.length - 1].xml);
  for (const u of doc.units) {
    const row = rekap.find((r) => textAt(r, 0) === u.unit);
    assert.ok(row, `satuan ${u.unit} tidak ada di Rekap`);
    close(numberAt(row, 1)!, u.total, 1e-9, `rekap ${u.unit}`);
  }
});

test("PDF: setiap pekerjaan - sel VOLUME di baris URAIAN yang sama = nilai dokumen", () => {
  const pdf = buildVolumePdf(doc, { paper: "A4", orientation: "landscape" });
  writeFileSync(join(OUT, "backup-volume.pdf"), pdf);
  const items = pdfPositioned(pdf);
  const lines = pdfLines(items);
  const bins = headerBins(lines);
  const pages = [...new Set(items.map((i) => i.page))];
  assert.equal(bins.size, pages.length, "header 12 kolom harus digambar di setiap halaman");

  const matched = new Map<string, number>();
  for (const ln of lines) {
    const h = bins.get(ln.page);
    if (!h || ln.y >= h.y - 1) continue; // hanya isi tabel di bawah header
    const cells = lineCells(ln, h.xs);
    const uraian = cells.get(1) ?? "";
    const g = doc.groups.find((x) => x.name === uraian);
    if (!g || matched.has(g.itemId!)) continue;
    const vol = cells.get(10) ?? "";
    assert.equal(vol, fmtVolumeNumber(g.total, 6), `PDF VOLUME ${g.itemId} ("${uraian}")`);
    matched.set(g.itemId!, g.total);
  }
  for (const g of doc.groups) assert.ok(matched.has(g.itemId!), `pekerjaan ${g.itemId} tidak ditemukan di PDF`);

  const allText = items.map((i) => i.text).join("\n");
  assert.ok(allText.includes("Gedung A") && allText.includes("Gedung B"), "identitas dua gedung hilang");
  assert.ok(allText.includes("SHEET: RAB Gedung A") && allText.includes("SHEET: RAB Gedung B"), "pita sheet hilang");
  for (const u of doc.units) assert.ok(allText.includes(`${u.unit} ${fmtVolumeNumber(u.total, 6)}`), `total satuan ${u.unit} tidak tercetak`);
  // Footer bernomor di setiap halaman.
  for (const pg of pages) {
    const footer = lines.filter((l) => l.page === pg).flatMap((l) => l.items.map((i) => i.text)).find((t) => /^Halaman \d+ \/ \d+$/.test(t));
    assert.ok(footer, `footer halaman ${pg} hilang`);
  }
});

test("XLSX vs PDF: teks VOLUME yang tercetak = format nilai cache XLSX yang sama", () => {
  const xb = buildVolumeXlsx(doc);
  const pdf = buildVolumePdf(doc, { paper: "A4", orientation: "landscape" });
  const pkg = openXlsx(xb);
  const pdfTexts = pdfLines(pdfPositioned(pdf)).flatMap((l) => l.items.map((i) => i.text));
  for (const sh of pkg.sheets.slice(0, -1)) {
    const itemRows = sheetRows(sh.xml).filter((r) => r.row > 6 && textAt(r, 11).trim() !== "");
    for (const r of itemRows) {
      const k = numberAt(r, 10);
      assert.ok(k !== undefined);
      assert.ok(pdfTexts.includes(fmtVolumeNumber(k, 6)), `angka ${k} dari XLSX tidak muncul di PDF`);
    }
  }
});

test("manifest bukti ditulis untuk verifikasi ulang P14", () => {
  const manifest = {
    generatedAt: new Date().toISOString(),
    source: "P9/tests/4-rab-pdf-xlsx.test.ts",
    project: p.info.name,
    columns: doc.columns,
    header: doc.header,
    files: { xlsx: "backup-volume.xlsx", pdf: "backup-volume.pdf" },
    groups: doc.groups.map((g) => ({
      sheetId: g.sheetId,
      sheetName: doc.sheets.find((s) => s.id === g.sheetId)?.name,
      itemId: g.itemId,
      no: g.no,
      name: g.name,
      unit: g.unit,
      total: g.total,
      formatted: fmtVolumeNumber(g.total, 6),
      detailCount: g.rows.filter((r) => r.kind === "detail").length,
      empty: g.empty === true,
    })),
    units: doc.units.map((u) => ({ unit: u.unit, total: u.total, items: u.items, formatted: fmtVolumeNumber(u.total, 6) })),
  };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 2));
  assert.ok(manifest.groups.length >= 6);
});

// ---------- temuan lintas modul ----------

test("kontrak: reconcileWithRab harus memakai RAB nyata (IA-4 = 2,5, bukan 1)", () => {
  const rec = reconcileWithRab(p, doc).find((r) => r.itemId === "IA-4");
  assert.ok(rec, "IA-4 tidak ada di rekonsiliasi");
  const real = rab.get("MN-1\u0000IA-4")!;
  close(real, 2.5, 1e-9, "RAB nyata IA-4 saat sheet A aktif");
  assert.equal(rec.rab, real, `rekonsiliasi memakai ${rec.rab}, bukan RAB nyata ${real}`);
});

function staleProject() {
  const staleTable: VolumeTable = {
    id: "VT-S",
    name: "Basi",
    schema: 1,
    columns: [
      { id: "S-P", name: "P", type: "number" },
      { id: "S-L", name: "L", type: "number" },
      { id: "S-OUT", name: "O", type: "formula", role: "output" },
    ],
    rows: [{ id: "SR1", cells: { "S-P": { raw: "10", value: 10 }, "S-L": { raw: "3,5", value: 3.5 }, "S-OUT": { raw: "=S-P*S-L", value: 999 } } }],
    outputColumnId: "S-OUT",
  };
  return proj([{ id: "SI", level: 0, type: "item", name: "Basi", unit: "m²", volTables: [staleTable], activeVolTableId: "VT-S" }]);
}

test("kontrak: dokumen/PDF/XLSX tidak boleh mencetak cache basi saat RAB menghitung ulang", () => {
  const sp = staleProject();
  const rabValue = compute(sp).byId.get("SI")!.volume;
  assert.equal(rabValue, 35, "RAB menghitung ulang dari raw");
  const sdoc = buildVolumeDoc(sp);
  assert.ok(cellIssues(sp).some((i) => /kedaluwarsa/i.test(i.msg)), "P9 harus menandai cache basi");
  assert.equal(sdoc.groups[0].total, rabValue, `dokumen mencetak ${sdoc.groups[0].total}, RAB ${rabValue}`);
});

test("BUKTI: cache basi 999 tercetak di dokumen, XLSX dan PDF; RAB menghitung 35", () => {
  const sp = staleProject();
  const sdoc = buildVolumeDoc(sp);
  assert.equal(compute(sp).byId.get("SI")!.volume, 35);
  assert.equal(sdoc.groups[0].total, 999);
  const sx = openXlsx(buildVolumeXlsx(sdoc));
  const rows = sheetRows(sx.sheets[0].xml).filter((r) => r.row > 6 && textAt(r, 11).trim() !== "");
  assert.equal(numberAt(rows[0], 10), 999, "XLSX mencetak cache basi");
  const pdfTexts = pdfLines(pdfPositioned(buildVolumePdf(sdoc, { paper: "A4", orientation: "portrait" }))).flatMap((l) => l.items.map((i) => i.text));
  assert.ok(pdfTexts.includes(fmtVolumeNumber(999, 6)), "PDF mencetak 999");
  assert.ok(!pdfTexts.includes(fmtVolumeNumber(35, 6)), "PDF tidak mencetak nilai RAB 35");
});

test("BUKTI: evaluateTable menilai ulang rumus, evaluateTableA12 juga; itemVolumeSource memakai cache", () => {
  const staleTable: VolumeTable = {
    id: "VT-S2",
    name: "Basi2",
    schema: 1,
    columns: [
      { id: "S-P", name: "P", type: "number" },
      { id: "S-OUT", name: "O", type: "formula", role: "output" },
    ],
    rows: [{ id: "SR1", cells: { "S-P": { raw: "4", value: 4 }, "S-OUT": { raw: "=S-P*2", value: 123 } } }],
    outputColumnId: "S-OUT",
  };
  assert.equal(evaluateTable(staleTable).rows[0].cells["S-OUT"].value, 8);
  const sp = proj([{ id: "SI", level: 0, type: "item", name: "Basi", unit: "m²", volTables: [staleTable], activeVolTableId: "VT-S2" }]);
  assert.equal(compute(sp).byId.get("SI")!.volume, 8);
});

test("rekonsiliasi mempertahankan konteks proyek saat sheet sumber bukan sheet aktif", () => {
  const other = listSheets(p).find(({ node }) => node.id !== p.multiRab!.activeId)!;
  const switched = switchSheet(p, other.node.id);
  const records = reconcileWithRab(switched, doc);
  assert.equal(records.find((row) => row.itemId === "IA-4")?.rab, 2.5);
  assert.equal(switched.multiRab?.activeId, other.node.id);
});

test("regresi: hasil evaluasi 35 dipakai rincian, subtotal, XLSX dan PDF tanpa menimpa cache", () => {
  const sp = staleProject();
  const sdoc = buildVolumeDoc(sp);
  assert.equal(sdoc.groups[0].total, 35);
  const sx = openXlsx(buildVolumeXlsx(sdoc));
  const rows = sheetRows(sx.sheets[0].xml).filter((r) => r.row > 6 && textAt(r, 11).trim() !== "");
  assert.equal(numberAt(rows[0], 10), 35);
  const texts = pdfLines(pdfPositioned(buildVolumePdf(sdoc, { paper: "A4", orientation: "portrait" }))).flatMap((l) => l.items.map((i) => i.text));
  assert.ok(texts.includes(fmtVolumeNumber(35, 6)));
  assert.ok(!texts.includes(fmtVolumeNumber(999, 6)));
  assert.ok(cellIssues(sp).some((i) => /kedaluwarsa/i.test(i.msg)));
});
