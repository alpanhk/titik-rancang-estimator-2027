// L6/A15: jalur cetak laporan (tanpa window.open), isolasi chrome, orientasi
// otomatis + skala utuh, dan jalur PDF offline nyata. Uji murni tanpa dialog
// cetak global atau printer fisik. Nama berkas unik milik A15.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PdfDocument } from "../tools/qa/report-fixture/lib/pdf.mjs";
import { checkPdfPages, checkWorkbook } from "../tools/qa/report-fixture/lib/pages.mjs";
import { openXlsx } from "../tools/qa/report-fixture/lib/xlsx.mjs";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => readFileSync(join(nextRoot, "src", rel), "utf8");

async function bundle(entry, name) {
  const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
  const outDir = join(tmpdir(), `tr-print-l6-a15-${process.pid}`);
  mkdirSync(outDir, { recursive: true });
  process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* sementara */ } });
  const outfile = join(outDir, name);
  await esbuild.build({
    entryPoints: [join(nextRoot, "src", entry)], outfile, bundle: true, platform: "node",
    format: "esm", target: "node20", alias: { "@": join(nextRoot, "src") }, logLevel: "silent",
  });
  return import(pathToFileURL(outfile).href);
}

const PD = await bundle("panels/printDoc.ts", "printDoc.mjs");
const PP = await bundle("panels/printPdf.ts", "printPdf.mjs");
const CT = await bundle("domain/reports/contract.ts", "contract.mjs");
const XE = await bundle("domain/reports/xlsxEmit.ts", "xlsxEmit.mjs");
const RPORTS = await bundle("domain/reports/index.ts", "reports.mjs");
const COMPUTE = await bundle("domain/compute.ts", "compute.mjs");

const PAPER = '<div class="paper"><table><thead><tr><th>Uraian</th><th class="num">Jumlah</th></tr></thead>' +
  '<tbody><tr><td>Galian tanah</td><td class="num">1234567.89</td></tr></tbody></table></div>';

/** Ambil teks dari operator Tj PDF buatan sendiri (membuka escape PDF + cp1252). */
const CP1252_REV = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰",
  0x8a: "Š", 0x8b: "‹", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•",
  0x96: "–", 0x97: "—", 0x98: "˜", 0x99: "™", 0x9a: "š", 0x9b: "›", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ",
};
function pdfText(bytes) {
  const raw = Buffer.from(bytes).toString("latin1");
  const out = [];
  for (const m of raw.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj/g)) {
    let s = m[0].slice(1, m[0].lastIndexOf(")"));
    s = s.replace(/\\([0-7]{3})/g, (_, o) => {
      const b = parseInt(o, 8);
      return CP1252_REV[b] ?? String.fromCharCode(b);
    }).replace(/\\([()\\])/g, "$1");
    out.push(s);
  }
  return out.join("\n");
}

// ---------- dokumen cetak ----------
test("A15-C1 cetak hanya isi laporan: chrome disembunyikan, HTML laporan utuh", () => {
  const p = PD.buildPrintPage(PAPER, 400, { paper: "A4", orient: "portrait" });
  assert.equal(p.html, PAPER, "isi laporan disalin apa adanya (nilai tidak dipotong)");
  assert.match(p.css, /body>\*:not\(#tr-print-root\)\{display:none!important\}/);
  assert.match(p.css, /#tr-print-root\{display:block!important;position:static!important\}/);
  assert.match(p.css, /@page\{size:210mm 297mm;margin:12mm 10mm\}/);
  assert.equal(p.orient, "portrait");
  assert.equal(p.scale, 1);
});

test("A15-C2 isi lebar: lanskap otomatis, skala agar seluruh kolom/nilai muat", () => {
  const p = PD.buildPrintPage(PAPER, 1200, { paper: "A4", orient: "portrait" });
  assert.equal(p.orient, "landscape");
  assert.match(p.notice, /lanskap otomatis/);
  assert.match(p.notice, /diperkecil/);
  assert.match(p.css, /@page\{size:297mm 210mm;margin:12mm 10mm\}/);
  assert.ok(p.scale > 0.8 && p.scale < 1, `skala ${p.scale}`);
  assert.match(p.css, new RegExp(`#tr-print-root \\.paper\\{zoom:${p.scale}\\}`));
});

test("A15-C3 skala tidak pernah membesar dan punya batas bawah", () => {
  assert.equal(PD.fitPrintScale(100, 700), 1);
  assert.equal(PD.fitPrintScale(700, 700), 1);
  assert.equal(PD.fitPrintScale(1400, 700), 0.5);
  assert.equal(PD.fitPrintScale(100000, 700), 0.1);
});

test("A15-C4 tinggi dokumen dinetralkan saat cetak agar tidak ada halaman ekor kosong", () => {
  const p = PD.buildPrintPage(PAPER, 400, { paper: "A4", orient: "portrait" });
  // Regresi temuan 02/50: html/body 100% dan .app 100vh tidak boleh ikut ke media cetak.
  assert.match(p.css, /html,body\{[^}]*height:auto!important[^}]*min-height:0!important/);
  assert.match(p.css, /\.app\{height:auto!important;min-height:0!important\}/);
  // Isolasi tetap: hanya akar cetak yang tampil.
  assert.match(p.css, /body>\*:not\(#tr-print-root\)\{display:none!important\}/);
});

// ---------- host cetak yang dapat diuji ----------
function fakeHost({ fail = false } = {}) {
  const log = [];
  const host = {
    mount(page) { log.push(["mount", page.orient]); return { remove() { log.push(["remove"]); } }; },
    print() { log.push(["print"]); if (fail) throw new Error("print ditolak"); },
    afterPrint(cb) { log.push(["afterPrint"]); host.after = cb; return () => log.push(["unsub"]); },
    timeout(cb, ms) { log.push(["timeout", ms]); host.timer = cb; return 7; },
    clearTimeout(h) { log.push(["clearTimeout", h]); },
  };
  return { host, log };
}

test("A15-H1 runPrint: pasang, cetak, bersihkan sesudah afterprint tanpa window.open", () => {
  const { host, log } = fakeHost();
  const out = PD.runPrint(host, PD.buildPrintPage(PAPER, 400), 1234);
  assert.equal(out.status, "printed");
  assert.deepEqual(log.slice(0, 3), [["mount", "portrait"], ["afterPrint"], ["print"]]);
  assert.deepEqual(log.at(-1), ["timeout", 1234]);
  host.after();
  assert.ok(log.some(([k]) => k === "remove"));
  assert.ok(log.some(([k]) => k === "clearTimeout"));
});

test("A15-H2 runPrint: print gagal -> dibersihkan, status jujur, tanpa timeout", () => {
  const { host, log } = fakeHost({ fail: true });
  const out = PD.runPrint(host, PD.buildPrintPage(PAPER, 400));
  assert.equal(out.status, "unavailable");
  assert.match(out.message, /print ditolak/);
  assert.ok(log.some(([k]) => k === "remove"));
  assert.ok(!log.some(([k]) => k === "timeout"));
});

// DOM minimal untuk menguji browserPrintHost tanpa browser/dialog.
function fakeDoc() {
  const mk = (tag) => ({
    tag, id: "", innerHTML: "", attrs: {}, children: [],
    setAttribute(k, v) { this.attrs[k] = v; },
    remove() { const p = this.parent; if (p) { const i = p.children.indexOf(this); if (i >= 0) p.children.splice(i, 1); } },
  });
  const part = () => ({ children: [], appendChild(el) { el.parent = this; this.children.push(el); } });
  const head = part(), body = part();
  return {
    head, body, createElement: mk,
    getElementById(id) { for (const p of [head, body]) { const f = p.children.find((e) => e.id === id); if (f) return f; } return null; },
  };
}
function fakeWin() {
  const listeners = {};
  return {
    printed: 0, print() { this.printed++; },
    addEventListener(t, cb) { (listeners[t] ??= []).push(cb); },
    removeEventListener(t, cb) { listeners[t] = (listeners[t] ?? []).filter((x) => x !== cb); },
    setTimeout(cb) { return { cb }; }, clearTimeout() {},
    fire(t) { for (const cb of listeners[t] ?? []) cb(); },
  };
}
test("A15-H3 browserPrintHost: akar cetak + style dipasang di dokumen yang sama lalu dibersihkan", () => {
  const doc = fakeDoc(), win = fakeWin();
  const host = PD.browserPrintHost(doc, win);
  const page = PD.buildPrintPage(PAPER, 400);
  const mount = host.mount(page);
  assert.equal(doc.head.children.length, 1);
  assert.equal(doc.head.children[0].id, "tr-print-style");
  assert.equal(doc.head.children[0].attrs.media, "print");
  assert.equal(doc.body.children[0].id, "tr-print-root");
  assert.equal(doc.body.children[0].innerHTML, PAPER);
  let fired = 0;
  host.afterPrint(() => { fired++; });
  host.print();
  assert.equal(win.printed, 1);
  win.fire("afterprint");
  assert.equal(fired, 1);
  mount.remove();
  assert.equal(doc.head.children.length, 0);
  assert.equal(doc.body.children.length, 0);
  // pemasangan ulang mengganti akar lama, tidak menumpuk
  host.mount(page); host.mount(page);
  assert.equal(doc.body.children.length, 1);
});

// ---------- PDF offline nyata ----------
const TABLE_INPUT = {
  title: "Rekap RAB", subtitle: "Proyek Uji", meta: ["Lokasi: Sintetis", "Tahun anggaran: 2026"],
  paper: "A4", orient: "portrait",
  blocks: [{ kind: "table", table: { columns: [{ label: "Uraian" }, { label: "Jumlah", align: "right" }], rows: [[{ text: "Galian" }, { text: "1234567.89", align: "right" }]] } }],
};

test("A15-P1 PDF nyata: header, objek halaman, xref, trailer, EOF", () => {
  const bytes = PP.buildReportPdf(TABLE_INPUT);
  const raw = Buffer.from(bytes).toString("latin1");
  assert.ok(raw.startsWith("%PDF-1.4"));
  assert.match(raw, /\/Type \/Page\b/);
  assert.match(raw, /\/BaseFont \/Helvetica\b/);
  assert.match(raw, /xref\n0 \d+\n0000000000 65535 f /);
  assert.match(raw, /trailer\n<< \/Size \d+ \/Root 1 0 R >>\nstartxref\n\d+\n%%EOF\n$/);
  assert.match(pdfText(bytes), /Rekap RAB/);
});

test("A15-P2 nilai utuh: token panjang dipecah per baris, tidak dipotong", () => {
  const LONG = "N123456789012345678901234567890123456789012345678901234567890";
  const lines = PP.wrapTextLines(LONG, 30, 7.5);
  assert.ok(lines.length > 1, "token panjang harus jadi beberapa baris");
  assert.equal(lines.join(""), LONG, "gabungan baris = nilai asli");
  const bytes = PP.buildReportPdf({
    ...TABLE_INPUT,
    blocks: [{ kind: "table", table: { columns: [{ label: "Kode" }, { label: "Nilai" }], rows: [[{ text: "x" }, { text: LONG }]] } }],
  });
  assert.ok(pdfText(bytes).split("\n").join("").includes(LONG), "nilai panjang ada utuh di PDF");
});

test("A15-P3 banyak baris: halaman bertambah dan header tabel diulang", () => {
  const rows = Array.from({ length: 120 }, (_, i) => [{ text: `Baris ${i + 1}` }, { text: String(i * 1000) }]);
  const bytes = PP.buildReportPdf({ ...TABLE_INPUT, blocks: [{ kind: "table", table: { columns: [{ label: "Uraian" }, { label: "Nilai", align: "right" }], rows } }] });
  const raw = Buffer.from(bytes).toString("latin1");
  assert.ok(Number(raw.match(/\/Count (\d+)/)[1]) > 1, "lebih dari satu halaman");
  const teks = pdfText(bytes);
  assert.ok((teks.match(/Uraian/g) || []).length >= 2, "header diulang di halaman lanjutan");
  for (const r of rows) assert.ok(teks.includes(r[0].text), `baris utuh: ${r[0].text}`);
});

test("A15-P4 orientasi PDF mengikuti lebar isi (lanskap) dan ukuran kertas", () => {
  const raw = Buffer.from(PP.buildReportPdf({ ...TABLE_INPUT, contentWidthPx: 1200 })).toString("latin1");
  assert.match(raw, /MediaBox \[0 0 841\.89 595\.28\]/);
  const f4 = Buffer.from(PP.buildReportPdf({ ...TABLE_INPUT, paper: "F4" })).toString("latin1");
  assert.match(f4, /MediaBox \[0 0 595\.28 935\.43\]/, "F4 = 210x330mm");
});

test("A15-P5 karakter khas laporan (m³, ×, –) tetap terbaca, bukan dipotong", () => {
  const bytes = PP.buildReportPdf({
    ...TABLE_INPUT,
    blocks: [{ kind: "table", table: { columns: [{ label: "Satuan" }], rows: [[{ text: "m³ × 2 – 1" }]] } }],
  });
  assert.ok(pdfText(bytes).includes("m³ × 2 – 1"));
});

// ---------- statis: wiring nyata ----------
test("A15-W1 commands.tsx: tanpa window.open, memakai modul cetak, validasi tetap", () => {
  const cm = src("registry/commands.tsx");
  assert.ok(!/window\.open\(/.test(cm), "window.open harus hilang dari jalur cetak");
  assert.ok(!cm.includes("Jendela cetak diblokir"), "pesan pop-up lama harus hilang");
  assert.ok(cm.includes("buildPrintPage") && cm.includes("runPrint") && cm.includes("browserPrintHost"));
  assert.ok(cm.includes("buildReportPdf") && cm.includes("paperToPdfInput") && cm.includes("savePdfFile"));
  assert.ok(src("panels/printPdf.ts").includes("next_pdf_save"), "jalur simpan desktop lewat next_pdf_save");
  const mulai = cm.indexOf("async function printReport");
  const akhir = cm.indexOf("async function saveReportPdf");
  assert.ok(mulai > 0 && akhir > mulai);
  const fn = cm.slice(mulai, akhir);
  assert.ok(fn.includes("versionedForExport") && fn.includes("exportBlockMessage"), "gerbang validasi tidak boleh dilewati");
});

test("A15-W2 printDoc/printPdf tidak membuka jendela atau memakai jaringan", () => {
  for (const rel of ["panels/printDoc.ts", "panels/printPdf.ts"]) {
    const s = src(rel);
    assert.ok(!/window\.open\(/.test(s), `${rel} tidak boleh window.open`);
    assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket/.test(s), `${rel} tidak boleh jaringan`);
  }
});

test("A15-W3 shell Tauri: next_pdf_save terdaftar, memvalidasi .pdf dan tidak menimpa", () => {
  const rs = readFileSync(join(nextRoot, "..", "studio", "src-tauri", "src", "main.rs"), "utf8");
  assert.ok(rs.includes("async fn next_pdf_save"));
  assert.ok(rs.includes('validate_project_path(&path.to_string_lossy(),&["pdf"])'));
  const handler = rs.match(/\.invoke_handler\(tauri::generate_handler!\[([^\]]+)\]\)/)?.[1];
  assert.ok(handler?.split(",").map((entry) => entry.trim()).includes("next_pdf_save"), "perintah terdaftar di invoke_handler, terlepas dari urutan");
  assert.ok(rs.includes("if valid.exists()"), "berkas lama tidak boleh ditimpa");
});

// ---------- baca ulang independen: PDF & XLSX ekspor ----------
const PROYEK_XLSX = {
  id: "P-A15-XLSX", hasModel: false,
  info: { name: "Proyek Uji Cetak", lokasi: "Sintetis", tahun: 2026, pemilik: "QA", sumberHarga: "Uji", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1 },
  items: [], notes: {}, sched: {}, prog: {}, act: {},
};

test("A15-P6 PDF offline dibaca ulang pembaca independen: semua halaman, Rp790.000,00, tanpa penanda UI", () => {
  const rows = Array.from({ length: 150 }, (_, i) => [{ text: `Baris ${i + 1}` }, { text: "1.000,00" }]);
  rows.push([{ text: "Pekerjaan QA" }, { text: "Rp790.000,00" }]);
  const bytes = PP.buildReportPdf({
    ...TABLE_INPUT,
    blocks: [{ kind: "table", table: { columns: [{ label: "Uraian" }, { label: "Jumlah", align: "right" }], rows } }],
  });
  const pages = new PdfDocument(bytes).textPages();
  const r = checkPdfPages(pages, { required: ["Rp 790.000,00"], forbidden: ["Navigator", "Ribbon", "Status bar", "Properties"], expectedPages: pages.length });
  assert.ok(pages.length > 1, `lebih dari satu halaman: ${pages.length}`);
  assert.equal(r.allPagesChecked, true);
  assert.deepEqual(r.blankPages, []);
  assert.deepEqual(r.forbiddenPages, []);
  assert.deepEqual(r.missingAnywhere, []);
  assert.equal(r.ok, true);
});

test("A15-P7 glyph di luar WinAnsi dipetakan, bukan menjadi '?'", () => {
  const escaped = PP.pdfTextString("A − NONPPN · Σ → ≤ ≥ ∩");
  assert.ok(!escaped.includes("?"), `tidak boleh ada '?': ${escaped}`);
  const text = new PdfDocument(PP.buildReportPdf({ ...TABLE_INPUT, blocks: [{ kind: "para", text: "A − NONPPN · Σ → ≤ ≥" }] })).textPages().join("\n");
  assert.match(text, /A - NONPPN/);
  assert.ok(!text.includes("?"), `PDF tidak boleh memuat '?': ${text}`);
});

test("A15-X1 XLSX ekspor dibaca ulang independen: semua sheet, 790.000, tanpa penanda UI, formula cocok", () => {
  const d = CT.doc({ p: PROYEK_XLSX }, "99", "Uji Ekspor", "Perencanaan", "uji", [
    {
      title: "Tabel",
      columns: [{ label: "Uraian" }, { label: "Volume", kind: "num" }, { label: "Harga", kind: "money" }, { label: "Jumlah", kind: "money" }],
      rows: [["Pekerjaan QA", 1, 790000, CT.pcell(790000, 1, 2)]],
      foot: [["Total", null, null, CT.scl(790000, 3)]],
    },
  ]);
  const wb = openXlsx(XE.emitReportXlsx(d, PROYEK_XLSX));
  assert.deepEqual(wb.badCrc, [], "ZIP OOXML utuh");
  const r = checkWorkbook(wb, { required: ["790.000"], forbidden: ["Navigator", "Ribbon", "Status bar", "Properties"], verifyFormulas: true });
  assert.deepEqual(r.missingAnywhere, []);
  assert.deepEqual(r.forbiddenHits, []);
  assert.deepEqual(r.formulaMismatches, []);
  assert.equal(r.ok, true);
});

test("A15-X2 XLSX laporan RAB asli: nilai 790.000 ada, semua sheet diperiksa, tanpa chrome", () => {
  const p = {
    ...PROYEK_XLSX,
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB QA" },
      { id: "a", level: 1, type: "item", name: "Pekerjaan QA A", unit: "m2", qty: 10, price: 79000 },
    ],
  };
  const ctx = { p, c: COMPUTE.compute(p), sum: COMPUTE.summarize(p), week: 0 };
  const d = RPORTS.REPORT_BUILDERS["01"](ctx);
  const wb = openXlsx(XE.emitReportXlsx(d, p));
  assert.deepEqual(wb.badCrc, []);
  const r = checkWorkbook(wb, { required: ["790.000"], forbidden: ["Navigator", "Ribbon", "Status bar", "Properties"], verifyFormulas: true });
  assert.deepEqual(r.missingAnywhere, []);
  assert.deepEqual(r.forbiddenHits, []);
  assert.deepEqual(r.formulaMismatches, []);
  assert.equal(r.ok, true);
});
