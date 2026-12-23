// Uji kontrak desktop AKTIF: validasi path, adapter desktop.ts (mock window.__TAURI__),
// SHA-256 fallback, tools/dist-desktop offline, dan saveIndicator.
//
// Kontrak shell Tauri tahap N2 (N2-CFG-*, N2-IPC-01, N2-SEC-01) menunjuk shell
// historis `app/next/src-tauri` dan dipisahkan tanpa perubahan assertion ke
// tests/desktop-contract-historical.test.mjs. Shell kanonis sekarang
// `app/studio/src-tauri`; kontraknya diuji di tests/security-r1.test.ts,
// tests/schema-matrix.test.ts dan app/studio/g0-01-harness.
//
// Catatan jujur: uji ini TIDAK mengompilasi Rust (`cargo build`/`cargo test` dijalankan di Windows
// atau lingkungan yang memiliki toolchain Rust + WebView2).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(nextRoot, "..");

// Bundle desktop.ts + store.ts (dengan shim react tipis agar saveIndicator dapat diuji langsung di Node)
const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
const outDir = join(tmpdir(), `tr-next-n2-contract-${process.pid}`);
mkdirSync(outDir, { recursive: true });
process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* noop */ } });

const desktopBundle = join(outDir, "desktop.mjs");
await esbuild.build({
  entryPoints: [join(nextRoot, "src", "adapters", "desktop.ts")],
  outfile: desktopBundle,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
});
const desktop = await import(pathToFileURL(desktopBundle).href);

const reactShim = join(outDir, "react-shim.mjs");
writeFileSync(
  reactShim,
  "export const useSyncExternalStore = (_s, g) => g(); export const useRef = (v) => ({ current: v }); export const useLayoutEffect = () => {}; export default {};\n",
  "utf8",
);
const storeBundle = join(outDir, "store.mjs");
await esbuild.build({
  entryPoints: [join(nextRoot, "src", "core", "store.ts")],
  outfile: storeBundle,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  alias: { react: reactShim },
  logLevel: "warning",
});
const store = await import(pathToFileURL(storeBundle).href);

const shaNode = (s) => createHash("sha256").update(s, "utf8").digest("hex");

test("N2-HIST-00: kontrak shell historis terpisah utuh dan tidak dipindahkan ke shell kanonis", () => {
  const histPath = join(nextRoot, "tests", "desktop-contract-historical.test.mjs");
  assert.ok(existsSync(histPath), "berkas kontrak historis terpisah harus ada");
  const histSrc = readFileSync(histPath, "utf8");
  for (const name of ["N2-CFG-01", "N2-CFG-02", "N2-CFG-03", "N2-IPC-01", "N2-SEC-01"]) {
    assert.ok(histSrc.includes(`test("${name}:`), `kontrak historis ${name} hilang dari berkas terpisah`);
  }
  assert.ok(
    histSrc.includes('const tauriDir = join(nextRoot, "src-tauri");'),
    "target historis harus tetap next/src-tauri, bukan dipindahkan ke shell kanonis",
  );
  assert.ok(existsSync(join(repoRoot, "studio", "src-tauri")), "shell kanonis studio/src-tauri harus tetap ada");
});

test("N2-T01: tools/ bebas fallback GitHub-Estimator-R17 dan dist-desktop offline bersih tanpa inline script", () => {
  for (const tool of ["bundle-demo.mjs", "run-domain-tests.mjs"]) {
    const src = readFileSync(join(nextRoot, "tools", tool), "utf8");
    assert.ok(!src.includes("GitHub-Estimator-R17"), `${tool} tidak boleh merujuk folder saudara GitHub-Estimator-R17`);
  }
  const distDir = join(nextRoot, "dist-desktop");
  if (existsSync(distDir)) {
    const html = readFileSync(join(distDir, "index.html"), "utf8");
    const css = readFileSync(join(distDir, "app.css"), "utf8");
    const js = readFileSync(join(distDir, "app.js"), "utf8");
    assert.ok(html.includes('<script src="./app.js" defer></script>'), "dist-desktop/index.html harus memuat app.js eksternal lokal");
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "dist-desktop/index.html tidak boleh punya inline <script> (CSP script-src 'self')");
    for (const blob of [html, css, js]) {
      assert.equal((blob.match(/(?:src|href)\s*=\s*"https?:\/\//gi) || []).length, 0);
      assert.equal((blob.match(/_next\//g) || []).length, 0);
    }
  }
});

test("N2-SHA-01: sha256Hex adapter cocok dengan Node crypto (termasuk jalur fallback JS murni)", async () => {
  for (const sample of ["", "abc", '{"schema":6,"project":{"items":[]}}', "Beton K-250 · Rp 1.250.000 — m³".repeat(20)]) {
    assert.equal(await desktop.sha256Hex(sample), shaNode(sample));
  }
  // Uji paksa fallback tanpa globalThis.crypto.subtle
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  try {
    assert.equal(await desktop.sha256Hex("abc"), shaNode("abc"));
    assert.equal(await desktop.sha256Hex("proyek-uji-fallback-12345"), shaNode("proyek-uji-fallback-12345"));
  } finally {
    if (origDesc) Object.defineProperty(globalThis, "crypto", origDesc);
  }
});

test("N2-T05: hasValidPathShape menolak relatif, .exe, NUL, spasi tepi, dan '..'", () => {
  assert.equal(desktop.hasValidPathShape("C:\\QA\\Proyek.trnext.json"), true);
  assert.equal(desktop.hasValidPathShape("/tmp/Proyek.trnext.json"), true);
  assert.equal(desktop.hasValidPathShape("Proyek.trnext.json"), false);
  assert.equal(desktop.hasValidPathShape("C:\\QA\\jahat.exe"), false);
  assert.equal(desktop.hasValidPathShape("C:\\QA\\Proyek.tre3"), false);
  assert.equal(desktop.hasValidPathShape("C:\\QA\\a\0.json"), false);
  assert.equal(desktop.hasValidPathShape(" C:\\QA\\a.json"), false);
  assert.equal(desktop.hasValidPathShape("C:\\QA\\a.json "), false);
  assert.equal(desktop.hasValidPathShape("C:\\QA\\..\\a.json"), false);
  assert.equal(desktop.hasValidPathShape(""), false);
});

test("N2-ADP-01: adapter desktop.ts browser fallback & mock Tauri atomik / batal / gagal / schema-99", async () => {
  const origWin = globalThis.window;
  try {
    delete globalThis.window;
    assert.equal(desktop.isDesktop(), false);
    assert.equal((await desktop.desktopPing()).status, "unavailable");

    const workDir = join(outDir, "fs");
    mkdirSync(workDir, { recursive: true });
    let nextPick = { cancelled: false, path: join(workDir, "uji.trnext.json") };
    let corruptReadback = false;

    const mockInvoke = async (cmd, args = {}) => {
      if (cmd === "next_ping") return { shell: "tr_next_desktop", shellVersion: "0.2.0", adapterVersion: 1, schemaMax: 7, platform: "win32", offline: true };
      if (cmd === "next_project_pick") return nextPick;
      if (cmd === "next_project_write_atomic") {
        const parsed = JSON.parse(args.content);
        // Kontrak skema: 6 = tunggal, 7 = multi (wajib multiRab); > 7 = masa depan ditolak.
        if (typeof parsed.schema === "number") {
          if (parsed.schema > 7) throw "Versi skema lebih baru";
          if (parsed.schema === 7 && !parsed.project?.multiRab) throw "Skema 7 wajib berisi multiRab";
          if (parsed.schema < 7 && parsed.project?.multiRab) throw "Data multiRab hanya pada skema 7";
        }
        const hash = shaNode(args.content);
        if (args.expectedSha256 && args.expectedSha256 !== hash) throw "Checksum tidak cocok";
        const tmp = `${args.path}.tmp.${Date.now()}`;
        writeFileSync(tmp, args.content, "utf8");
        renameSync(tmp, args.path);
        return { path: args.path, bytes: Buffer.byteLength(args.content), sha256: corruptReadback ? "deadbeef" : shaNode(readFileSync(args.path, "utf8")), savedAtMs: 1700000000000 };
      }
      if (cmd === "next_project_read") {
        const content = readFileSync(args.path, "utf8");
        return { path: args.path, content, bytes: Buffer.byteLength(content), sha256: shaNode(content) };
      }
      throw `Perintah tidak dikenal: ${cmd}`;
    };

    globalThis.window = { __TAURI__: { core: { invoke: mockInvoke } } };
    assert.equal(desktop.isDesktop(), true);

    const ping = await desktop.desktopPing();
    assert.equal(ping.status, "ok");
    assert.equal(ping.info.adapterVersion, 1);

    // Batal dialog (N2-T06)
    nextPick = { cancelled: true, path: null };
    const cancelled = await desktop.pickProjectFile("save", "Uji.trnext.json");
    assert.equal(cancelled.status, "cancelled");
    assert.equal(readdirSync(workDir).length, 0);

    // Tulis atomik sah (N2-T03)
    const filePath = join(workDir, "uji.trnext.json");
    const payload = JSON.stringify({ schema: 6, project: { items: [{ id: "1", type: "item", name: "Tes", qty: 2.5, price: 120000 }] } });
    const wr = await desktop.writeProjectFileAtomic(filePath, payload);
    assert.equal(wr.status, "ok");
    assert.equal(wr.sha256, shaNode(payload));
    assert.deepEqual(readdirSync(workDir), ["uji.trnext.json"]);

    // Baca kembali sah
    const rd = await desktop.readProjectFile(filePath);
    assert.equal(rd.status, "ok");
    assert.equal(rd.content, payload);

    // Verifikasi baca-balik gagal → ditolak (tidak klaim ok)
    corruptReadback = true;
    const badRb = await desktop.writeProjectFileAtomic(filePath, payload);
    assert.equal(badRb.status, "error");
    assert.match(badRb.message, /checksum|baca-balik/i);
    corruptReadback = false;

    // Tolak path tidak sah (N2-T05)
    assert.equal((await desktop.writeProjectFileAtomic("relatif.json", payload)).status, "error");
    assert.equal((await desktop.writeProjectFileAtomic(join(workDir, "x.exe"), payload)).status, "error");
    assert.equal(existsSync(join(workDir, "x.exe")), false);

    // Tolak schema 99 (N2-T04) & berkas asal tetap utuh
    const origHash = shaNode(readFileSync(filePath, "utf8"));
    const s99 = await desktop.writeProjectFileAtomic(filePath, JSON.stringify({ schema: 99, project: { items: [] } }));
    assert.equal(s99.status, "error");
    assert.equal(shaNode(readFileSync(filePath, "utf8")), origHash);

    // Skema 7 Multi-RAB diterima jalur desktop, TETAPI tetap skema-aware:
    // 7 tanpa multiRab dan multiRab pada skema 6 ditolak (bukan sekadar batas naik).
    const multiPayload = JSON.stringify({
      schema: 7,
      project: {
        items: [],
        multiRab: { version: 1, activeId: "R1", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "RAB" }], sheets: {} },
      },
    });
    const wr7 = await desktop.writeProjectFileAtomic(filePath, multiPayload);
    assert.equal(wr7.status, "ok");
    assert.equal(wr7.sha256, shaNode(multiPayload));
    assert.equal((await desktop.readProjectFile(filePath)).content, multiPayload);

    const hash7 = shaNode(readFileSync(filePath, "utf8"));
    const s7NoMulti = await desktop.writeProjectFileAtomic(filePath, JSON.stringify({ schema: 7, project: { items: [] } }));
    assert.equal(s7NoMulti.status, "error");
    const multiS6 = await desktop.writeProjectFileAtomic(filePath, JSON.stringify({ schema: 6, project: { items: [], multiRab: { version: 1, activeId: "R1", nodes: [], sheets: {} } } }));
    assert.equal(multiS6.status, "error");
    assert.equal(shaNode(readFileSync(filePath, "utf8")), hash7, "penolakan skema tidak menyentuh berkas");
  } finally {
    if (origWin === undefined) delete globalThis.window;
    else globalThis.window = origWin;
  }
});

test("N2-IND-01: saveIndicator membedakan tersimpan, otomatis, belum disimpan, dibatalkan, dan gagal", () => {
  const ok = store.saveIndicator(0, { status: "ok", error: null, at: 1 }, "10.15");
  assert.equal(ok.tone, "ok");
  assert.equal(ok.kind, "saved");
  assert.match(ok.label, /Tersimpan/);

  const auto = store.saveIndicator(2, { status: "ok", error: null, at: 1 }, "10.15");
  assert.equal(auto.tone, "warn");
  assert.equal(auto.kind, "auto");
  assert.match(auto.label, /Otomatis tersimpan/);

  const fail = store.saveIndicator(1, { status: "failed", error: "QuotaExceededError", at: 1 });
  assert.equal(fail.tone, "err");
  assert.equal(fail.kind, "failed");
  assert.match(fail.label, /Gagal simpan/);

  const dCancel = store.saveIndicator(1, { status: "ok", error: null, at: 1 }, null, { status: "cancelled" });
  assert.equal(dCancel.tone, "warn");
  assert.equal(dCancel.kind, "cancelled");
  assert.match(dCancel.label, /dibatalkan/i);

  const dFail = store.saveIndicator(1, { status: "ok", error: null, at: 1 }, null, { status: "failed", error: "Access denied" });
  assert.equal(dFail.tone, "err");
  assert.equal(dFail.kind, "failed");
  assert.match(dFail.title, /Access denied/);

  const dOk = store.saveIndicator(0, { status: "ok", error: null, at: 1 }, null, { status: "ok", path: "C:\\QA\\Uji.trnext.json", fileName: "Uji.trnext.json", atLabel: "10.20", rev: 2, sha256: "abcdef0123456789" });
  assert.equal(dOk.tone, "ok");
  assert.equal(dOk.kind, "saved");
  assert.match(dOk.label, /Tersimpan 10\.20/);
  assert.match(dOk.title, /revisi #2/);
});
