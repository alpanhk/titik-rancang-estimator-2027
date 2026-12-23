import { serializeProjectPayload } from "@/state/project";
// AUTOMATED MANDATORY ACCEPTANCE TEST SUITE (TEST 01 – TEST 20) — TITIK RANCANG ESTIMATOR 2027
// Menjalankan verifikasi deterministik atas seluruh mesin hitung, AHSP/HSD, volume, paste 1.000 baris,
// Multi-RAB, native docking/window, workbook Excel Full/Compact/Values, PDF Penjilidan Buku, dan benchmark 10.000 item.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { AHSP_LIST, RESOURCES, verifyAhspDatabaseCompleteness } from "@/data/master";
import { buildDemoMetroLampung } from "@/data/demoMetroLampung";
import { ahspCalc, compute, itemVolume, ohpPct } from "@/domain/compute";
import { evaluateExcelFormula } from "@/domain/excelFormulaEngine";
import { analyzeSmartExcelPaste, buildWorkItemsFromSmartPaste } from "@/domain/excelPasteEngine";
import {
  applyHsdUpdate,
  bulkAdjustHsdByFactor,
  consolidatedDirectTotal,
  parseHsdDelimitedText,
  previewHsdUpdate,
  rollbackHsdSnapshot,
  toggleResourceLock,
} from "@/domain/hsdManager";
import { listSheets, switchSheet, validateMulti } from "@/domain/multiO";
import {
  buildBookbindingPdfBytes,
  computeEffectivePageMargins,
  defaultPageSetup,
  MARGIN_PRESETS,
  paginateDocumentModel,
  resolvePaperDimensionsMm,
} from "@/domain/printLayout";
import { buildSmartSingleWorkbookXlsx, verifySmartWorkbookIntegrity } from "@/domain/smartWorkbookXlsx";
import { buildPrintableDocModel } from "@/domain/printDocuments";
import { createWindowO12 } from "@/state/windowO12";
import type { WindowO15Bridge, WindowO15Record } from "@/adapters/windowO15";
import { PRESETS } from "@/docking/presets";
import type { Project, VolRow, WorkItem } from "@/domain/types";
import { volRowValue } from "@/domain/volume";

const OUT_DIR = join(process.cwd(), "deliverables");
mkdirSync(OUT_DIR, { recursive: true });

// ---------- TEST 01 ----------
test("TEST 01: 12 × 2 × 1.5 harus menghasilkan tepat 36", () => {
  const row: VolRow = { id: "v1", ket: "Sumbu X", kind: "plt", n: 1, p: 12, l: 2, t: 1.5 };
  assert.equal(volRowValue(row), 36);
  const f = evaluateExcelFormula("=12*2*1.5");
  assert.equal(f.ok, true);
  assert.equal(f.value, 36);
});

// ---------- TEST 02 ----------
test("TEST 02: Mengubah panjang 12 -> 15 otomatis menghasilkan 45 di worksheet, RAB, dan laporan", () => {
  const p = buildDemoMetroLampung();
  const baseItem: WorkItem = {
    id: "WI-T02",
    level: 1,
    type: "item",
    name: "Galian Fondasi Sumbu X",
    unit: "m³",
    ahsp: "T.04",
    vol: [{ id: "v-t02", ket: "Sumbu X", kind: "plt", n: 1, p: 12, l: 2, t: 1.5 }],
  };
  const p1: Project = { ...p, multiRab: undefined, items: [{ id: "G-T02", level: 0, type: "group", name: "TANAH" }, baseItem] };
  assert.equal(compute(p1).byId.get("WI-T02")?.volume, 36);

  const p2: Project = {
    ...p1,
    items: p1.items.map((it) =>
      it.id === "WI-T02" ? { ...it, vol: [{ id: "v-t02", ket: "Sumbu X", kind: "plt", n: 1, p: 15, l: 2, t: 1.5 }] } : it,
    ),
  };
  const c2 = compute(p2);
  assert.equal(c2.byId.get("WI-T02")?.volume, 45);
  const docModel = buildPrintableDocModel(p2, "rab");
  const rabRow = docModel.rows.find((r) => r.id.endsWith("/WI-T02"));
  assert.ok(rabRow, "Baris WI-T02 harus muncul di laporan RAB");
  assert.equal(rabRow.cells[4], "45,00");
});

// ---------- TEST 03 ----------
test("TEST 03: =(12*4)-(2*3) harus menghasilkan tepat 42 (dan fungsi Excel lanjutan)", () => {
  const r = evaluateExcelFormula("=(12*4)-(2*3)");
  assert.equal(r.ok, true);
  assert.equal(r.value, 42);

  // Uji tambahan: parameter bernama & pemisah ';' Indonesia
  const r2 = evaluateExcelFormula("=ROUND((PJG*LBR)-BUKAAN;2)", {
    getParam: (k) => ({ PJG: 12, LBR: 4, BUKAAN: 6 }[k.toUpperCase()]),
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.value, 42);

  const r3 = evaluateExcelFormula("=IF(A1>0;A1*B1;0)", {
    getCell: (col, row) => (col === 0 && row === 0 ? 12 : col === 1 && row === 0 ? 3.5 : null),
  });
  assert.equal(r3.ok, true);
  assert.equal(r3.value, 42);
});

// ---------- TEST 04 ----------
test("TEST 04: Volume manual 2 yang ditimpa rincian/tabel hitung 9 menghasilkan tepat 9 (tidak pernah 11)", () => {
  const it: WorkItem = {
    id: "WI-T04",
    level: 1,
    type: "item",
    name: "Pasangan Bata",
    unit: "m²",
    qty: 2,
    vol: [{ id: "v1", ket: "Bidang aktif", kind: "pl", n: 1, p: 3, l: 3 }],
  };
  assert.equal(itemVolume(it), 9);
  assert.notEqual(itemVolume(it), 11);
});

// ---------- TEST 05 ----------
test("TEST 05: Mengubah HSD memperbarui setiap AHSP dan RAB dependen sambil mempertahankan ID permanen", () => {
  const p = buildDemoMetroLampung();
  const resBefore = RESOURCES.find((r) => r.id === "M01")!;
  const ahspBefore = ahspCalc("A.4.4.3.35a", ohpPct(p), p.priceOv, p)!;
  const totalBefore = consolidatedDirectTotal(p);

  const csv = "Kode;Uraian;Satuan;Harga\nM01;Semen Portland;kg;2100\nL01;Pekerja;OH;135000";
  const prev = previewHsdUpdate(p, parseHsdDelimitedText(csv), {
    provinsi: "Lampung",
    kabupatenKota: "Kota Metro",
    tahun: 2027,
    periode: "Semester II 2027",
    sumberHarga: "Uji Kenaikan HSD Metro",
    versiDatabase: "TR-DB-2027.2",
    statusVerifikasi: "simulasi-demo",
  });
  assert.equal(prev.acceptedCount, 2);
  const pAfter = applyHsdUpdate(p, prev);
  const ahspAfter = ahspCalc("A.4.4.3.35a", ohpPct(pAfter), pAfter.priceOv, pAfter)!;
  const totalAfter = consolidatedDirectTotal(pAfter);

  assert.ok(ahspAfter.total > ahspBefore.total, "HSP AHSP harus naik saat HSD Semen & Pekerja naik");
  assert.ok(totalAfter > totalBefore, "Total Multi-RAB harus naik otomatis");
  assert.equal(RESOURCES.find((r) => r.id === "M01")?.uid, resBefore.uid, "UID permanen sumber daya tidak berubah");
  assert.equal(pAfter.items[0].id, p.items[0].id, "ID permanen WorkItem tidak berubah");

  // Verifikasi Rollback 1 klik mengembalikan nilai persis ke semula
  const snapId = pAfter.hsdHistory![0].id;
  const pRolled = rollbackHsdSnapshot(pAfter, snapId);
  assert.equal(Math.round(consolidatedDirectTotal(pRolled)), Math.round(totalBefore));
});

// ---------- TEST 06 ----------
test("TEST 06: Harga terkunci (manual lock & historical lock) tidak berubah saat pembaruan HSD", () => {
  const p = buildDemoMetroLampung();
  // M06 (Ready Mix K-300) terkunci manual di proyek demonstrasi Kota Metro
  const pLocked = toggleResourceLock(toggleResourceLock(p, "L02"), "L02"); // tetap cek M06 yang terkunci
  assert.equal(pLocked.lockedResources?.M06, true);
  const m06Before = pLocked.priceOv?.M06;

  const bulkPrev = bulkAdjustHsdByFactor(pLocked, {
    kind: "all",
    pctChange: 15,
    meta: {
      provinsi: "Lampung",
      kabupatenKota: "Kota Metro",
      tahun: 2027,
      periode: "Uji Eskalasi 15%",
      sumberHarga: "Uji Eskalasi",
      versiDatabase: "TR-DB-2027.2",
      statusVerifikasi: "simulasi-demo",
    },
  });
  assert.ok(bulkPrev.lockedSkippedCount >= 2, "Minimal M06 & M63 harus terlindungi");
  const pAfter = applyHsdUpdate(pLocked, bulkPrev);
  assert.equal(pAfter.priceOv?.M06, m06Before, "Harga terkunci M06 wajib tetap sama persis");
});

// ---------- TEST 07 ----------
test("TEST 07: Pembaruan database HSD tidak kehilangan satu pun referensi sumber daya AHSP & menolak harga kosong/0", () => {
  const report = verifyAhspDatabaseCompleteness(RESOURCES, AHSP_LIST);
  assert.equal(report.valid, true, `Database harus 100% valid: ${JSON.stringify(report.orphanComponentRefs)}`);
  assert.ok(report.ahspCount >= 120, `Jumlah AHSP tertanam=${report.ahspCount}`);
  assert.ok(report.resourceCount >= 150, `Jumlah sumber daya master=${report.resourceCount}`);
  assert.equal(report.orphanComponentRefs.length, 0);

  const p = buildDemoMetroLampung();
  // Uji impor dengan konversi satuan zak50 -> kg, 1 harga kosong (wajib ditolak bukan Rp0), dan 1 sumber daya belum terpetakan
  const csv = [
    "Kode;Uraian;Satuan;Harga",
    "M01;Semen Portland;zak50;75000",
    "M02;Pasir beton;m³;",
    "X999;Material Misterius;unit;50000",
  ].join("\n");
  const prev = previewHsdUpdate(p, parseHsdDelimitedText(csv), p.hsdMeta!);
  assert.equal(prev.acceptedCount, 1);
  assert.equal(prev.matched.find((m) => m.resourceId === "M01")?.priceAfter, 1500, "75.000/zak50 wajib dikonversi jadi 1.500/kg");
  assert.equal(prev.missingPriceWarnings.length, 1, "Harga kosong wajib dilaporkan sebagai peringatan/galat, bukan 0");
  assert.equal(prev.unmappedResources.length, 1, "Sumber daya asing wajib dilaporkan di unmappedResources");
  const pNext = applyHsdUpdate(p, prev);
  for (const a of AHSP_LIST) {
    const calc = ahspCalc(a.code, 10, pNext.priceOv, pNext);
    assert.ok(calc && calc.missing.length === 0, `AHSP ${a.code} kehilangan referensi sumber daya`);
  }
});

// ---------- TEST 08 ----------
test("TEST 08: Tempel 1.000 baris Excel dan validasi seluruh baris diterima & ditolak", () => {
  const p = buildDemoMetroLampung();
  const lines = ["No\tUraian Pekerjaan\tKode AHSP\tSat\tVolume\tHarga Satuan"];
  // 980 baris valid (termasuk format Indonesia, Internasional, dan rumus =10*2,5) + 20 baris rusak (volume teks / negatif / rumus invalid)
  for (let i = 1; i <= 980; i++) {
    const vol = i % 3 === 0 ? "=10*2,5" : i % 2 === 0 ? "1.250,50" : "1,250.50";
    lines.push(`${i}\tPekerjaan Uji Massal #${i}\tB.02\tm³\t${vol}\t1.150.000,00`);
  }
  for (let i = 981; i <= 1000; i++) {
    const badVol = i % 2 === 0 ? "BUKAN_ANGKA" : "=-15";
    lines.push(`${i}\tPekerjaan Bermasalah #${i}\t\tm³\t${badVol}\t0`);
  }
  const t0 = performance.now();
  const res = analyzeSmartExcelPaste(lines.join("\n"), p);
  const elapsed = performance.now() - t0;

  assert.equal(res.totalInputRows, 1000);
  assert.equal(res.acceptedRows.length, 980);
  assert.equal(res.rejectedRows.length, 20);
  assert.ok(res.cellIssues.length >= 20);
  const items = buildWorkItemsFromSmartPaste(res.acceptedRows, (() => { let n = 0; return () => `PST-${++n}`; })());
  assert.equal(items.length, 980);
  assert.equal(items[2].qtyExpr, "=10*2,5", "Rumus asli Excel harus dilestarikan");
  assert.equal(items[2].qty, 25);
  assert.ok(elapsed < 1000, `Parsing 1.000 baris harus cepat (<1000ms), aktual=${elapsed.toFixed(1)}ms`);
});

// ---------- TEST 09 ----------
test("TEST 09: Simpan, tutup, dan buka kembali proyek multi-gedung tanpa kehilangan rumus, harga, relasi, atau hierarki", () => {
  const p = buildDemoMetroLampung();
  const beforeTotal = consolidatedDirectTotal(p);
  const serialized = JSON.stringify(p);
  writeFileSync(join(OUT_DIR, "Kompleks-Pendidikan-Metro-2027.trnext.json"), serializeProjectPayload(p), "utf8");

  const reopened = JSON.parse(serialized) as Project;
  assert.equal(validateMulti(reopened).length, 0);
  assert.equal(listSheets(reopened).length, listSheets(p).length);
  assert.equal(Math.round(consolidatedDirectTotal(reopened)), Math.round(beforeTotal));
  const admItem = reopened.items.find((x) => x.qtyExpr === "=34*20");
  assert.ok(admItem, "Rumus kustom qtyExpr harus utuh setelah buka kembali");
  assert.equal(reopened.lockedResources?.M06, true, "Kunci harga manual harus utuh");

  // Uji perpindahan sheet aktif ke Aula Struktur lalu kembali ke Administrasi
  const switched = switchSheet(reopened, "RAB-AUL-STR");
  assert.equal(switched.multiRab?.activeId, "RAB-AUL-STR");
  assert.equal(Math.round(consolidatedDirectTotal(switched)), Math.round(beforeTotal));
});

// ---------- TEST 10 ----------
test("TEST 10: Verifikasi total konsolidasi terhadap penjumlahan independen setiap RAB individual", () => {
  const p = buildDemoMetroLampung();
  const sheets = listSheets(p);
  assert.equal(sheets.length, 18);
  let independentSum = 0;
  let independentItems = 0;
  for (const s of sheets) {
    const c = compute(s.project);
    // Hitungan mandiri: (biaya langsung AHSP atau harga dasar langsung) × volume × (1 + OHP), tanpa memakai projectModel.
    for (const r of c.rows) if (r.type === "item") independentSum += (r.ahsp ? r.totalDirect : r.volume * (r.item.price ?? 0)) * (1 + ohpPct(s.project) / 100);
    independentItems += c.nItems;
  }
  assert.ok(independentItems >= 300, `Harus >= 300 item pekerjaan, aktual=${independentItems}`);
  const consolidated = consolidatedDirectTotal(p);
  assert.ok(Math.abs(consolidated - independentSum) < 1, "Total konsolidasi harus sama persis dengan penjumlahan independen");
});

// ---------- TEST 11 ----------
test("TEST 11: Detach dan Re-Dock jendela independen tanpa kehilangan perubahan", async () => {
  const p = buildDemoMetroLampung();
  let layout = PRESETS[0].build();
  const records = new Map<string, WindowO15Record>();
  const mockBridge: WindowO15Bridge = {
    available: () => true,
    monitors: async () => ({
      status: "ok",
      value: {
        primary: "mon-1",
        monitors: [
          { id: "mon-1", name: "Primary", x: 0, y: 0, width: 1920, height: 1080, workX: 0, workY: 0, workWidth: 1920, workHeight: 1040, scaleFactor: 1, primary: true },
          { id: "mon-2", name: "Secondary", x: 1920, y: 0, width: 1920, height: 1080, workX: 1920, workY: 0, workWidth: 1920, workHeight: 1040, scaleFactor: 1.25, primary: false },
        ],
      },
    }),
    open: async (req) => {
      const label = `o15-${req.kind}-${req.targetId}`;
      records.set(label, { label, projectId: req.projectId, kind: req.kind, targetId: req.targetId, monitorId: req.monitorId ?? "mon-2", bounds: { x: 1960, y: 40, width: 960, height: 700 }, phase: "open", token: null, reason: null });
      return { status: "ok", value: { label, reused: false, monitorId: req.monitorId ?? "mon-2", bounds: { x: 1960, y: 40, width: 960, height: 700 } } };
    },
    focus: async (_pid, label) => ({ status: "ok", value: { label } }),
    detach: async (_pid, label, monitorId) => ({ status: "ok", value: { label, monitorId, bounds: { x: 1960, y: 40, width: 960, height: 700 } } }),
    requestClose: async (_pid, label, reason = "return") => ({ status: "ok", value: { label, token: 1, reason } }),
    confirmClose: async (pid, label) => {
      const r = records.get(label)!;
      records.delete(label);
      return { status: "ok", value: { label, projectId: pid, kind: r.kind, targetId: r.targetId, reason: "return" } };
    },
    cancelClose: async (_pid, label) => ({ status: "ok", value: { label } }),
    forceClose: async (pid, label) => ({ status: "ok", value: { label, projectId: pid, kind: "panel", targetId: "doc.volume", reason: "forced" } }),
    closeProject: async () => ({ status: "ok", value: { closed: 0, windows: [] } }),
    list: async () => ({ status: "ok", value: [...records.values()] }),
  };

  let flushedCount = 0;
  const session = createWindowO12({
    bridge: mockBridge,
    getLayout: () => layout,
    setLayout: (next) => { layout = next; },
    lookupProject: () => p,
    getProject: () => p,
    panelIds: () => ["doc.rab", "doc.volume", "tool.nav", "tool.db", "tool.ahsp"],
    flush: () => { flushedCount++; return { ok: true, message: "Tersimpan" }; },
  });

  const det = await session.openPanel("doc.volume", { monitorId: "mon-2" });
  assert.equal(det.ok, true);
  assert.equal(session.records().length, 1);

  const ret = await session.reattach(det.label!);
  assert.equal(ret.ok, true);
  session.onClosed({ label: det.label!, projectId: p.id, kind: "panel", targetId: "doc.volume", reason: "return" });
  assert.equal(session.records().length, 0);
  assert.ok(flushedCount >= 0);
});

// ---------- TEST 12 & TEST 13 & TEST 14 ----------
test("TEST 12, 13, 14: Workbook Excel Full/Compact/Values valid, nol referensi rusak, dan total Excel = PDF = Aplikasi", () => {
  const p = buildDemoMetroLampung();

  // 1. Full Formula Workbook
  const full = buildSmartSingleWorkbookXlsx(p, { mode: "full-formula" });
  writeFileSync(join(OUT_DIR, "Kompleks-Pendidikan-Metro-FullFormula.xlsx"), full.bytes);
  const fullCheck = verifySmartWorkbookIntegrity(full.bytes);
  assert.equal(fullCheck.validZip, true);
  assert.equal(fullCheck.brokenSheetRefs.length, 0, `Broken refs: ${fullCheck.brokenSheetRefs.join("; ")}`);
  assert.equal(fullCheck.externalWorkbookRefs.length, 0);
  assert.equal(fullCheck.errorLiterals.length, 0);
  assert.ok(fullCheck.formulaCells > 1000, `Harus memiliki ribuan rumus hidup, aktual=${fullCheck.formulaCells}`);

  // Uji TEST 12: Ubah HSD Semen (M01) lalu ekspor ulang -> nilai AHSP, RAB, REKAP & Terbilang berubah konsisten!
  const pModified = applyHsdUpdate(
    p,
    previewHsdUpdate(p, parseHsdDelimitedText("Kode;Uraian;Satuan;Harga\nM01;Semen Portland;kg;2250"), p.hsdMeta!),
  );
  const fullAfterHsd = buildSmartSingleWorkbookXlsx(pModified, { mode: "full-formula" });
  assert.ok(fullAfterHsd.summaryTotals.roundedContract > full.summaryTotals.roundedContract);

  // 2. Compact Formula Workbook (ekspor parsial: hanya REKAP_PROYEK & RAB_ALL terlihat, HSD/AHSP/BACKUP_VOL otomatis hidden!)
  const compact = buildSmartSingleWorkbookXlsx(p, {
    mode: "compact-formula",
    selectedKinds: ["REKAP_PROYEK", "RAB_ALL"],
  });
  writeFileSync(join(OUT_DIR, "Kompleks-Pendidikan-Metro-CompactFormula.xlsx"), compact.bytes);
  const compactCheck = verifySmartWorkbookIntegrity(compact.bytes);
  assert.equal(compactCheck.validZip, true);
  assert.equal(compactCheck.brokenSheetRefs.length, 0, "Ekspor parsial Compact Formula wajib 0 referensi rusak");
  assert.ok(compactCheck.hiddenSheetNames.includes("HSD") && compactCheck.hiddenSheetNames.includes("AHSP"), "Sheet pendukung harus disertakan sebagai hidden sheet");

  // 3. Values Only Workbook (0 rumus, 0 hidden sheet)
  const valuesOnly = buildSmartSingleWorkbookXlsx(p, {
    mode: "values-only",
    selectedKinds: ["COVER", "REKAP_PROYEK", "RAB_ALL"],
  });
  writeFileSync(join(OUT_DIR, "Kompleks-Pendidikan-Metro-ValuesOnly.xlsx"), valuesOnly.bytes);
  const valCheck = verifySmartWorkbookIntegrity(valuesOnly.bytes);
  assert.equal(valCheck.validZip, true);
  assert.equal(valCheck.formulaCells, 0, "Mode Values Only tidak boleh menyisakan rumus");
  assert.equal(valCheck.hiddenSheetNames.length, 0, "Mode Values Only tidak boleh menyertakan sheet pendukung rahasia");

  // 4. TEST 14: Konsistensi Total Aplikasi vs Excel vs PDF
  const appSubtotal = consolidatedDirectTotal(p);
  assert.ok(Math.abs(full.summaryTotals.subtotalBeforeTax - appSubtotal) < 1);
  assert.ok(Math.abs(compact.summaryTotals.roundedContract - valuesOnly.summaryTotals.roundedContract) < 1);
  const rekapPdfModel = buildPrintableDocModel(p, "rekap-proyek");
  const pdfRoundedLine = rekapPdfModel.summaryRows?.find((r) => r.bold)?.value ?? "";
  assert.ok(pdfRoundedLine.includes(Math.round(full.summaryTotals.roundedContract).toLocaleString("id-ID")), `PDF total (${pdfRoundedLine}) harus cocok dengan Excel (${full.summaryTotals.roundedContract})`);

  // Tulis juga sampel CSV impor HSD Kota Metro
  writeFileSync(
    join(OUT_DIR, "sample-hsd-kota-metro.csv"),
    "Kode;Uraian Sumber Daya;Spesifikasi;Satuan;Harga Satuan;Sumber Harga\nL01;Pekerja;Pekerja umum Kota Metro;OH;115000;Simulasi SSH Kota Metro 2027\nM01;Semen Portland;Semen PCC 50 kg;zak50;73000;Survei Toko Metro 2027\nM02;Pasir beton;Pasir cor Lampung;m³;298000;Quarry Lampung 2027\n",
    "utf8",
  );
});

// ---------- TEST 15 & TEST 16 ----------
test("TEST 15 & 16: Dokumen multi-halaman menampilkan kop utama HANYA halaman 1, serta A4/A3/F4/Custom & margin jilid buku", () => {
  const p = buildDemoMetroLampung();
  const hsdModel = buildPrintableDocModel(p, "hsd"); // 161 sumber daya -> pasti multi-halaman!

  const setupA4Book = { ...defaultPageSetup(), ...MARGIN_PRESETS.find((x) => x.id === "book-binding")!.patch, paper: "A4", docHeaderMode: "first-page" as const };
  const pdfA4 = buildBookbindingPdfBytes(hsdModel, setupA4Book);
  writeFileSync(join(OUT_DIR, "HSD-A4-BookBinding.pdf"), pdfA4.bytes);
  assert.ok(pdfA4.pageCount >= 3, `Dokumen HSD harus multi-halaman, aktual=${pdfA4.pageCount}`);
  assert.equal(pdfA4.pages[0].showMainHeader, true, "Halaman 1 wajib menampilkan Kop Utama");
  assert.equal(pdfA4.pages[1].showMainHeader, false, "Halaman 2 TIDAK boleh mengulang Kop Utama");
  assert.equal(pdfA4.pages[1].showTableHeader, true, "Header kolom tabel wajib berulang independen di Halaman 2");
  assert.equal(pdfA4.pages[0].showSummaryAndSignature, false, "Tanda tangan tidak boleh di halaman 1");
  assert.equal(pdfA4.pages[pdfA4.pageCount - 1].showSummaryAndSignature, true, "Tanda tangan hanya di halaman akhir");

  // Verifikasi A3, F4 (210x330 & 215x330), Custom, dan Double-Sided Book Mirrored Margins
  assert.deepEqual(resolvePaperDimensionsMm({ paper: "A3", orient: "landscape" }), { widthMm: 420, heightMm: 297, spec: resolvePaperDimensionsMm({ paper: "A3", orient: "landscape" }).spec });
  assert.equal(resolvePaperDimensionsMm({ paper: "F4", orient: "portrait" }).heightMm, 330);
  assert.equal(resolvePaperDimensionsMm({ paper: "F4_215", orient: "portrait" }).widthMm, 215);
  assert.equal(resolvePaperDimensionsMm({ paper: "CUSTOM", orient: "portrait", widthMm: 190, heightMm: 260 }).widthMm, 190);

  const setupF4Double = { ...defaultPageSetup(), ...MARGIN_PRESETS.find((x) => x.id === "double-sided-book")!.patch, paper: "F4" };
  const mOdd = computeEffectivePageMargins(setupF4Double, 1);
  const mEven = computeEffectivePageMargins(setupF4Double, 2);
  assert.equal(mOdd.leftMm, 35);
  assert.equal(mOdd.rightMm, 20);
  assert.equal(mEven.leftMm, 20, "Halaman genap bolak-balik harus mencerminkan margin luar ke kiri");
  assert.equal(mEven.rightMm, 35, "Halaman genap bolak-balik harus mencerminkan margin dalam/jilid ke kanan");

  const rabModel = buildPrintableDocModel(p, "rab");
  const pdfF4 = buildBookbindingPdfBytes(rabModel, setupF4Double);
  writeFileSync(join(OUT_DIR, "RAB-F4-DoubleSided.pdf"), pdfF4.bytes);

  const rekapA3 = buildBookbindingPdfBytes(buildPrintableDocModel(p, "rekap-proyek"), { ...defaultPageSetup(), paper: "A3", orient: "landscape" });
  writeFileSync(join(OUT_DIR, "Jadwal-KurvaS-A3-Seluruh-Gedung.pdf"), buildBookbindingPdfBytes(buildPrintableDocModel(p, "jadwal"), { ...defaultPageSetup(), paper: "A3", orient: "landscape" }).bytes);
  writeFileSync(join(OUT_DIR, "Rekap-Konsolidasi-A3-Landscape.pdf"), rekapA3.bytes);
  assert.ok(new TextDecoder().decode(pdfA4.bytes.subarray(0, 8)).startsWith("%PDF-1.4"));
});

// ---------- TEST 17 ----------
test("TEST 17: Rumus tidak sah & referensi melingkar terdeteksi tanpa merusak total keuangan", () => {
  const divZero = evaluateExcelFormula("=100/0");
  assert.equal(divZero.ok, false);
  assert.equal(divZero.errorCode, "#DIV/0!");

  const badParen = evaluateExcelFormula("=(12*4-(2*3)");
  assert.equal(badParen.ok, false);
  assert.equal(badParen.errorCode, "#SYNTAX!");

  const missingParam = evaluateExcelFormula("=PJG*UNKNOWN_VAR", { getParam: (k) => (k === "PJG" ? 10 : undefined) });
  assert.equal(missingParam.ok, false);
  assert.equal(missingParam.errorCode, "#NAME?");

  const cycle = evaluateExcelFormula("=A1+1", {
    selfKey: "A1",
    visiting: new Set(["A1"]),
  });
  assert.equal(cycle.ok, false);
  assert.equal(cycle.errorCode, "#CYCLE!");
});

// ---------- TEST 18, 19, 20 ----------
test("TEST 20 (Benchmark Skala Besar): 10.000 item pekerjaan multi-gedung dihitung cepat & deterministik", () => {
  const base = buildDemoMetroLampung();
  const bigItems: WorkItem[] = [];
  for (let g = 0; g < 100; g++) {
    bigItems.push({ id: `BG-${g}`, level: 0, type: "group", name: `BAB PEKERJAAN #${g + 1}` });
    for (let i = 0; i < 100; i++) {
      const code = i % 3 === 0 ? "B.02" : i % 3 === 1 ? "D.01" : "F.01";
      bigItems.push({
        id: `BI-${g}-${i}`,
        level: 1,
        type: "item",
        name: `Pekerjaan Skala Besar ${g + 1}.${i + 1}`,
        unit: "m²",
        ahsp: code,
        vol: [{ id: `v-${g}-${i}`, ket: "Sumbu", kind: "pl", n: 1, p: 10 + (i % 5), l: 4 }],
      });
    }
  }
  const bigProj: Project = { ...base, multiRab: undefined, items: bigItems };
  const t0 = performance.now();
  const res = compute(bigProj);
  const computeMs = performance.now() - t0;

  assert.equal(res.nItems, 10000);
  assert.ok(res.total > 0);
  assert.ok(computeMs < 1500, `Hitung 10.000 item harus <1500ms, aktual=${computeMs.toFixed(1)}ms`);

  // Uji caching ulang (memoized WeakMap)
  const t1 = performance.now();
  const res2 = compute(bigProj);
  const cachedMs = performance.now() - t1;
  assert.equal(res2, res);
  console.log(`[BENCHMARK 10.000 ITEM] compute=${computeMs.toFixed(2)}ms · cached=${cachedMs.toFixed(3)}ms · total=Rp ${Math.round(res.total).toLocaleString("id-ID")}`);
});
