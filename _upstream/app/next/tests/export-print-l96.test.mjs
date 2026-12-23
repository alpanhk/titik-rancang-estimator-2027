// L96 — perbaikan ekspor/cetak L42 (T1–T5 + CSV) diterapkan ke kode nyata.
// RED dulu: bila src/panels/exportFiles.ts belum ada, uji fungsional GAGAL satu-satu
// (bukan abort impor) dan uji statis pada sumber lama juga gagal apa adanya.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (rel) => readFileSync(join(nextRoot, "src", rel), "utf8");

let EF = null;
try {
  const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
  const outDir = join(tmpdir(), `tr-next-l96-${process.pid}`);
  mkdirSync(outDir, { recursive: true });
  process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* noop */ } });
  const bundle = join(outDir, "exportFiles.mjs");
  await esbuild.build({
    entryPoints: [join(nextRoot, "src", "panels", "exportFiles.ts")],
    outfile: bundle, bundle: true, platform: "node", format: "esm", target: "node20",
    alias: { "@": join(nextRoot, "src") }, logLevel: "silent",
  });
  EF = await import(pathToFileURL(bundle).href);
} catch { EF = null; }
const needEF = () => { assert.ok(EF, "src/panels/exportFiles.ts belum ada — builder ekspor/cetak L96 belum diterapkan"); return EF; };

const SUM = { a: 1000500, x: 100000, dpp: 900500, ppnRate: 11, pajak: 99055, totalAkhir: 999555, bulat: 999000, pembulatan: -555 };

// --- T3: kontrol XML-1.0 dibuang sebelum escape; escape tetap benar ---
test("L96-T3 escapeXmlText membuang kontrol XML-1.0 dan meng-escape &<>\"", () => {
  const ef = needEF();
  const out = ef.escapeXmlText('Galian & <tanah> "keras"\u0007\u000b\u001f\uFFFE\uFFFF aman');
  assert.doesNotMatch(out, /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/);
  assert.equal(out, "Galian &amp; &lt;tanah&gt; &quot;keras&quot; aman");
});

// --- T2: marker Pajak = token persis kanonis Item.source, bukan substring nama ---
test("L96-T2 marker NONPPN hanya dari token persis [NONPPN] pada source (jebakan nama tetap PPN)", () => {
  const ef = needEF();
  assert.equal(ef.exportTaxMarker({ source: "[NONPPN]" }), "NONPPN");
  assert.equal(ef.exportTaxMarker({ source: "sumber [NONPPN] 2026" }), "NONPPN");
  assert.equal(ef.exportTaxMarker({ source: "x[NONPPN]" }), "PPN");
  assert.equal(ef.exportTaxMarker({ source: "[NONPPNx]" }), "PPN");
  assert.equal(ef.exportTaxMarker({ source: "", name: "Pekerjaan NONPPN2026" }), "PPN");
  assert.equal(ef.exportTaxMarker({ source: "", name: "ANONPPN item" }), "PPN");
  assert.equal(ef.exportTaxMarker({ source: undefined, name: "Bebas NONPPN" }), "PPN");
});

// --- T1+T4: SpreadsheetML — Column/wrap/PageSetup + footer bulat lengkap ---
test("L96-T1/T4 SpreadsheetML: <Column>, WrapText uraian, PageSetup A4, footer 7 baris == ringkasan", () => {
  const ef = needEF();
  const xml = ef.buildSpreadsheetMl([{
    name: "RAB\u0007uji", widths: [6, 10, 12, 62, 12, 8, 12, 16, 18, 12, 10], wrapColumn: 3,
    rows: [
      ["No", "WBS", "Kode", "Uraian", "AHSP", "Satuan", "Volume", "Harga satuan", "Jumlah", "Sumber volume", "Pajak"],
      ["1", "I·1", "", "Galian\u0007tanah", "", "m³", 2.5, 120000, 300000, "langsung", "PPN"],
      [],
      ...ef.rabSummaryFooterRows(SUM),
    ],
  }]);
  assert.doesNotMatch(xml, /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/);
  assert.match(xml, /<Column ss:Width="62"\/>/);
  assert.match(xml, /<Style ss:ID="wrap"><Alignment ss:Vertical="Top" ss:WrapText="1"\/><\/Style>/);
  assert.match(xml, /ss:StyleID="wrap"/);
  assert.match(xml, /<PageSetup ss:PaperSize="9" ss:Orientation="Portrait"\/>/);
  assert.match(xml, /<PageMargins ss:Top="0\.5" ss:Bottom="0\.5" ss:Left="0\.4" ss:Right="0\.4"\/>/);
  for (const [label, v] of [["Jumlah", SUM.a], ["NONPPN", SUM.x], ["DPP", SUM.dpp], ["PPN 11%", SUM.pajak], ["Total akhir", SUM.totalAkhir], ["Dibulatkan", SUM.bulat], ["Pembulatan", SUM.pembulatan]]) {
    assert.ok(xml.includes(`>${label}<`) && xml.includes(`>${v}<`), `footer ${label}=${v} ada di XML`);
  }
  assert.match(xml, /<Data ss:Type="Number">999000<\/Data>/, "Dibulatkan bertipe Number");
});

// --- CSV: kutip semua medan, lossless, footer 7 baris ---
function parseCsv(text) {
  return text.replace(/^\uFEFF/, "").split("\r\n").map((line) => {
    const f = []; let cur = "", inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQ) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
      else if (ch === '"') inQ = true;
      else if (ch === ";") { f.push(cur); cur = ""; }
      else cur += ch;
    }
    f.push(cur); return f;
  });
}
test("L96-CSV semua medan dikutip (satuan u;1 aman), angka lossless, footer == ringkasan", () => {
  const ef = needEF();
  const text = ef.buildRabCsv([
    ["I", "BAB I", "", "", null, null, 49999.995],
    ["I·1", 'Pekerjaan; "khusus"', "TST.01", "u;1", 1.5, 33333.33, 49999.995],
  ], SUM);
  assert.ok(text.startsWith("\uFEFF"), "BOM ada");
  const rows = parseCsv(text);
  assert.ok(rows.every((r) => r.length === 7), `semua baris 7 medan: ${JSON.stringify(rows.map((r) => r.length))}`);
  const data = rows.slice(1, 3);
  assert.equal(data[1][1], 'Pekerjaan; "khusus"');
  assert.equal(data[1][3], "u;1");
  assert.equal(Number(data[1][6]), 49999.995, "Jumlah lossless (bukan fmt 2dp 50.000,00)");
  assert.equal(Number(data[1][4]), 1.5);
  const foot = Object.fromEntries(rows.slice(4).filter((r) => r[0]).map((r) => [r[0], Number(r[6])]));
  assert.equal(foot["Jumlah"], SUM.a); assert.equal(foot["NONPPN"], SUM.x); assert.equal(foot["DPP"], SUM.dpp);
  assert.equal(foot["PPN 11%"], SUM.pajak); assert.equal(foot["Total akhir"], SUM.totalAkhir);
  assert.equal(foot["Dibulatkan"], SUM.bulat); assert.equal(foot["Pembulatan"], SUM.pembulatan);
});

// --- T5: PRINT_CSS @page A4/A3, pengulangan thead/tfoot, break-inside, wrap, color-adjust ---
test("L96-T5 PRINT_CSS memuat @page A4+A3, table-header/footer-group, break-inside, overflow-wrap, print-color-adjust", () => {
  const ef = needEF();
  const css = ef.PRINT_CSS;
  assert.match(css, /@page\s*\{\s*size:\s*A4 portrait;\s*margin:\s*12mm 10mm;?\s*\}/);
  assert.match(css, /@page a3\s*\{\s*size:\s*A3 landscape;\s*margin:\s*12mm;?\s*\}/);
  assert.match(css, /thead\s*\{\s*display:\s*table-header-group;?\s*\}/);
  assert.match(css, /tfoot\s*\{\s*display:\s*table-footer-group;?\s*\}/);
  assert.match(css, /tr\s*,\s*\.blk\s*\{\s*break-inside:\s*avoid;?\s*\}/);
  assert.match(css, /td\s*\{\s*overflow-wrap:\s*anywhere;?\s*\}/);
  assert.match(css, /\*\s*\{\s*print-color-adjust:\s*exact\s*(;|\})/);
  assert.match(css, /\.num\s*\{[^}]*font-variant-numeric:\s*tabular-nums;?\s*\}/);
});

// --- Statis: wiring kode nyata ---
test("L96-W1 dataCenter memakai builder bersama + marker kanonis + footer helper (bukan susunan lama)", () => {
  const dc = src("panels/dataCenter.tsx");
  assert.ok(dc.includes("buildSpreadsheetMl"), "dataCenter harus memakai buildSpreadsheetMl");
  assert.ok(dc.includes("rabSummaryFooterRows"), "footer RAB harus dari rabSummaryFooterRows");
  assert.ok(dc.includes("exportTaxMarker"), "kolom Pajak harus dari exportTaxMarker");
  assert.ok(!dc.includes('["Dibulatkan"') && !dc.includes('["Total akhir",sum.totalAkhir]]'), "footer lama tanpa Dibulatkan tidak boleh tersisa");
});
test("L96-W2 commands memakai buildRabCsv; PRINT_CSS bersama kini dipakai modul cetak printDoc; CSV lama (fmt-only, tanpa footer) hilang", () => {
  const cm = src("registry/commands.tsx");
  assert.ok(cm.includes("buildRabCsv"), "csvExport harus memakai buildRabCsv");
  // L6/A15: komposisi CSS cetak pindah ke panels/printDoc.ts (dipakai commands),
  // bukan lagi dirakit langsung di commands.tsx.
  assert.ok(src("panels/printDoc.ts").includes("PRINT_CSS"), "printDoc harus memakai PRINT_CSS bersama");
  assert.ok(cm.includes("buildPrintPage"), "printReport harus lewat modul cetak");
  assert.ok(!cm.includes('fmt(cr?.qty'), "angka CSV tidak boleh lewat fmt 2dp lagi");
});
test("L96-W3 laporan RAB: footer Dibulatkan/Pembulatan/NONPPN + kop sebagai baris thead (berulang saat cetak)", () => {
  // A12: footer angka RAB dibangun di domain/reports/g1.ts (sumber tunggal), dan
  // 08/09 memakai Report60View yang menaruh kop di <thead>. Asersi statis lama
  // menunjuk salinan teks di laporan.tsx yang sudah tidak ada; perilaku tetap diuji.
  const g1 = src("domain/reports/g1.ts");
  const lp = src("panels/laporan.tsx");
  assert.ok(g1.includes('"Dibulatkan"') && g1.includes('"Pembulatan (koreksi)"'), "footer cetak RAB memuat Dibulatkan + Pembulatan");
  assert.ok(/<thead>/.test(lp) && lp.includes("Report60View"), "kop laporan 60 dokumen lewat Report60View");
  assert.ok(/<thead>\s*\{si === 0 && <KopRow/.test(lp), "kop ditaruh di thead agar berulang tiap halaman cetak");
  assert.ok((lp.match(/<KopRow/g) || []).length >= 4, `KopRow dipakai di thead laporan (ada ${(lp.match(/<KopRow/g) || []).length})`);
});
test("L96-W4 tidak ada substring NONPPN di jalur tampil pajak grid", () => {
  const rab = src("panels/RabDocument.tsx");
  assert.ok(!rab.includes("/NONPPN/.test"), "RabDocument tidak boleh memakai /NONPPN/ substring");
  const gio = src("panels/gridIO.ts");
  assert.ok(!gio.includes("isNonTaxable(r.item.name)"), "gridIO tax tidak boleh klasifikasi dari nama");
});
test("L96-W5 globals.css memuat aturan cetak @page + grup thead/tfoot + koprow tanpa border", () => {
  const css = src("app/globals.css");
  assert.match(css, /@page\s*\{\s*size:\s*A4 portrait;/);
  assert.match(css, /@media print/);
  assert.match(css, /table-header-group/);
  assert.match(css, /print-color-adjust:\s*exact/);
  assert.match(css, /\.koprow/);
});
test("L96-W6 jalur xlsx desktop tidak diubah: adapters/xlsx.ts tetap pintu Rust next_export_xlsx", () => {
  const x = src("adapters/xlsx.ts");
  assert.ok(x.includes("next_export_xlsx"), "adapter desktop tetap next_export_xlsx");
  assert.ok(!existsSync(join(nextRoot, "src", "panels", "exportFiles.ts")) === false, "builder browser terpisah ada");
});
