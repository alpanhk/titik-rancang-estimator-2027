// Uji sprint Excel: pemilih simpan Excel TERPISAH dari pemilih simpan proyek.
// Bug: dataCenter memakai pickProjectFile("save", "<nama>.xlsx"); shell proyek
// (sanitize_default_file_name + ensure_save_extension) mengubahnya menjadi
// "<nama>.xlsx.trnext.json", sehingga ekspor tidak pernah menerima path .xlsx tunggal.
// Kontrak shell historis XLSX-PICK-07 (next/src-tauri) dipisahkan tanpa perubahan
// assertion ke excel-save-pick-historical.test.mjs; shell kanonis adalah
// app/studio/src-tauri.
// Root default = direktori induk tests/ (repo/next saat patch diterapkan,
// SprintFix/Excel saat berjalan mandiri); override dengan TR_NEXT_ROOT.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = process.env.TR_NEXT_ROOT
  ? resolve(process.env.TR_NEXT_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..");

const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
const outDir = join(tmpdir(), `tr-next-excel-pick-${process.pid}`);
mkdirSync(outDir, { recursive: true });
process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* noop */ } });

async function bundle(entry, name) {
  const outfile = join(outDir, name);
  await esbuild.build({ entryPoints: [join(nextRoot, entry)], outfile, bundle: true, platform: "node", format: "esm", target: "node20", logLevel: "warning" });
  return import(pathToFileURL(outfile).href);
}
const desktop = await bundle("src/adapters/desktop.ts", "desktop.mjs");
const xlsx = await bundle("src/adapters/xlsx.ts", "xlsx.mjs");

const src = (rel) => readFileSync(join(nextRoot, rel), "utf8");
let calls = [];
let pickReply = { cancelled: false, path: "C:\\QA\\RAB.xlsx" };
let exportReply = { path: "C:\\QA\\RAB.xlsx", bytes: 2048, sheets: ["RAB"], total: 1000, itemCount: 1, draft: false, problemCount: 0 };
globalThis.window = {
  __TAURI__: {
    core: {
      invoke: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === "next_project_pick") return pickReply;
        if (cmd === "next_export_xlsx") return exportReply;
        throw new Error(`perintah tak dikenal: ${cmd}`);
      },
    },
  },
};

test("XLSX-PICK-01 dataCenter tidak lagi memakai pemilih proyek untuk .xlsx", () => {
  const dc = src("src/panels/dataCenter.tsx");
  assert.ok(!/pickProjectFile\("save",`[^`]*\.xlsx`/.test(dc), "dataCenter masih memakai pickProjectFile untuk .xlsx");
  assert.ok(dc.includes("pickXlsxExportPath"), "dataCenter harus memakai pickXlsxExportPath khusus Excel");
});

test("XLSX-PICK-02 pemilih Excel memakai mode save_xlsx dan mengembalikan .xlsx tunggal (bukan .xlsx.trnext.json)", async () => {
  assert.equal(typeof xlsx.pickXlsxExportPath, "function", "pickXlsxExportPath belum ada di adapters/xlsx.ts");
  calls = []; pickReply = { cancelled: false, path: "C:\\QA\\RAB.xlsx" };
  const out = await xlsx.pickXlsxExportPath("RAB.xlsx");
  assert.deepEqual(out, { status: "ok", path: "C:\\QA\\RAB.xlsx" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "next_project_pick");
  assert.equal(calls[0].args.mode, "save_xlsx");
  assert.equal(calls[0].args.defaultName, "RAB.xlsx");
});

test("XLSX-PICK-03 path warisan .xlsx.trnext.json dinormalisasi, non-.xlsx ditolak", () => {
  assert.equal(typeof desktop.normalizeXlsxSavePath, "function", "normalizeXlsxSavePath belum ada di adapters/desktop.ts");
  assert.equal(desktop.normalizeXlsxSavePath("C:\\QA\\RAB.xlsx.trnext.json"), "C:\\QA\\RAB.xlsx");
  assert.equal(desktop.normalizeXlsxSavePath("C:\\QA\\RAB.XLSX"), "C:\\QA\\RAB.XLSX");
  assert.equal(desktop.normalizeXlsxSavePath("C:\\QA\\RAB.json"), null);
  assert.equal(desktop.normalizeXlsxSavePath("C:\\QA\\RAB.trnext.json"), null);
});

test("XLSX-PICK-04 cancel dialog Excel tetap cancelled (tidak menulis berkas)", async () => {
  calls = []; pickReply = { cancelled: true, path: null };
  const out = await xlsx.pickXlsxExportPath("RAB.xlsx");
  assert.deepEqual(out, { status: "cancelled" });
  assert.equal(calls.length, 1);
});

test("XLSX-PICK-05 ekspor menerima path .xlsx tunggal; path .xlsx.trnext.json ditolak tanpa memanggil Rust", async () => {
  calls = [];
  const ok = await xlsx.exportNextXlsx("C:\\QA\\RAB.xlsx", {}, false);
  assert.equal(ok.status, "ok");
  assert.equal(calls[0].cmd, "next_export_xlsx");
  assert.equal(calls[0].args.path, "C:\\QA\\RAB.xlsx");
  calls = [];
  const bad = await xlsx.exportNextXlsx("C:\\QA\\RAB.xlsx.trnext.json", {}, false);
  assert.equal(bad.status, "error");
  assert.equal(calls.length, 0, "Rust tidak boleh dipanggil untuk path tak sah");
});

test("XLSX-PICK-06 pemilih proyek tidak regresi: tetap mode save + nama .trnext.json", async () => {
  calls = []; pickReply = { cancelled: false, path: "C:\\QA\\Uji.trnext.json" };
  const out = await desktop.pickProjectFile("save", "Uji.trnext.json");
  assert.deepEqual(out, { status: "ok", path: "C:\\QA\\Uji.trnext.json" });
  assert.equal(calls[0].args.mode, "save");
  assert.equal(calls[0].args.defaultName, "Uji.trnext.json");
});

test("XLSX-PICK-00 kontrak shell historis terpisah utuh dan tidak dipindahkan ke shell kanonis", () => {
  const histPath = join(nextRoot, "tests", "excel-save-pick-historical.test.mjs");
  const histSrc = readFileSync(histPath, "utf8");
  assert.ok(histSrc.includes('test("XLSX-PICK-07 shell Rust: fungsi khusus xlsx ada, fungsi proyek utuh"'), "XLSX-PICK-07 harus tetap ada di berkas historis");
  assert.ok(histSrc.includes('src("src-tauri/src/security.rs")'), "target historis harus tetap next/src-tauri");
  assert.ok(histSrc.includes('src("src-tauri/src/main.rs")'), "target historis harus tetap next/src-tauri");
});
