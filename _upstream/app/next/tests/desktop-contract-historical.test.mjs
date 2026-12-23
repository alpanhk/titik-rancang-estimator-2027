// KONTRAK DESKTOP HISTORIS - dipisahkan dari desktop-contract.test.mjs (Q10-KONTRAK).
//
// Lima kontrak di bawah adalah kontrak tahap N2 untuk shell `app/next/src-tauri`
// yang TIDAK pernah menjadi shell rilis dan tidak ada di checkout ini. Shell
// kanonis sekarang `app/studio/src-tauri` (modul N2 ada di sana sebagai
// n2security.rs / n2storage.rs); kontrak shell kanonis diuji terpisah di
// tests/security-r1.test.ts, tests/schema-matrix.test.ts dan
// app/studio/g0-01-harness.
//
// Nama tes dan seluruh assertion dipertahankan persis dari desktop-contract.test.mjs;
// tidak ada yang dilemahkan, dipindahkan target, atau dihapus. Berkas ini sengaja
// TIDAK dijalankan `npm run test:desktop`:
//
//   node --test tests/desktop-contract-historical.test.mjs   (bukti historis)
//
// Selama shell historis tidak ada, berkas ini memang gagal - itu bukti, bukan
// hasil negatif build Windows. Lihat docs/TESTING.md bagian suite merah.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(nextRoot, "..");
const tauriDir = join(nextRoot, "src-tauri");

test("N2-CFG-01: struktur next/src-tauri lengkap dan ikon identik dengan R17", () => {
  const required = [
    "Cargo.toml",
    "build.rs",
    "tauri.conf.json",
    "capabilities/default.json",
    "icons/icon.ico",
    "src/main.rs",
    "src/security.rs",
    "src/storage.rs",
  ];
  for (const rel of required) {
    assert.ok(existsSync(join(tauriDir, rel)), `Berkas wajib hilang: next/src-tauri/${rel}`);
  }
  const r17Icon = readFileSync(join(repoRoot, "studio", "src-tauri", "icons", "icon.ico"));
  const nextIcon = readFileSync(join(tauriDir, "icons", "icon.ico"));
  assert.ok(r17Icon.equals(nextIcon), "icon.ico harus salinan identik aset resmi repo R17");
});

test("N2-CFG-02: tauri.conf.json memakai identitas terpisah, ukuran 1310x840, min 970x640, bundle.active=false, CSP ketat", () => {
  const r17 = JSON.parse(readFileSync(join(repoRoot, "studio", "src-tauri", "tauri.conf.json"), "utf8"));
  const cfg = JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8"));

  assert.notEqual(cfg.identifier, r17.identifier, "identifier tidak boleh menimpa Studio R17");
  assert.notEqual(cfg.productName, r17.productName, "productName tidak boleh menimpa Studio R17");
  assert.equal(cfg.identifier, "id.titikrancang.estimator.next");
  assert.equal(cfg.productName, "Titik Rancang Estimator NEXT");
  assert.equal(cfg.bundle.active, false, "bundle.active wajib false di N2");
  assert.equal(cfg.app.withGlobalTauri, true, "withGlobalTauri wajib true karena tidak memakai @tauri-apps/api");
  assert.equal(cfg.build.frontendDist, "../dist-desktop");
  assert.equal(cfg.build.devUrl, undefined, "tidak boleh ada devUrl jaringan");

  const w = cfg.app.windows[0];
  assert.equal(w.label, "main");
  assert.equal(w.width, 1310);
  assert.equal(w.height, 840);
  assert.equal(w.minWidth, 970);
  assert.equal(w.minHeight, 640);
  assert.equal(w.resizable, true);
  assert.equal(w.maximizable, true);
  assert.equal(w.minimizable, true);
  assert.equal(w.closable, true);
  assert.equal(w.decorations, true);
  assert.equal(w.fullscreen, false);

  const csp = cfg.app.security.csp;
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/, "script-src tidak boleh unsafe-inline");
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-eval'/, "script-src tidak boleh unsafe-eval");
  assert.match(csp, /connect-src ipc: http:\/\/ipc\.localhost/);
  assert.doesNotMatch(csp, /https?:\/\/(?!ipc\.localhost)/, "CSP tidak boleh mengizinkan origin eksternal");
});

test("N2-CFG-03: Cargo.toml tidak menarik engine R17, rusqlite, atau crate jaringan/updater", () => {
  const toml = readFileSync(join(tauriDir, "Cargo.toml"), "utf8");
  const stripped = toml.replace(/#[^\n]*/g, "");
  assert.match(stripped, /name\s*=\s*"tr_next_desktop"/);
  assert.match(stripped, /tauri\s*=\s*\{/);
  assert.match(stripped, /rfd\s*=/);
  assert.match(stripped, /sha2\s*=/);
  for (const forbidden of ["tr_estimator", "rusqlite", "reqwest", "ureq", "hyper", "tauri-plugin-updater", "tauri-plugin-http", "calamine", "rust_xlsxwriter"]) {
    assert.ok(!stripped.includes(forbidden), `Cargo.toml tidak boleh memuat dependensi terlarang N2: ${forbidden}`);
  }
});

test("N2-IPC-01: main.rs mendaftarkan tepat 4 perintah IPC tahap N2 dan menegaskan ukuran minimum jendela", () => {
  const mainRs = readFileSync(join(tauriDir, "src", "main.rs"), "utf8");
  const m = mainRs.match(/generate_handler!\[([\s\S]*?)\]/);
  assert.ok(m, "generate_handler! tidak ditemukan di main.rs");
  const cmds = m[1].split(",").map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(cmds.sort(), ["next_ping", "next_project_pick", "next_project_read", "next_project_write_atomic"]);

  const fnCmds = [...mainRs.matchAll(/#\[tauri::command\]\s*(?:pub\s+)?(?:async\s+)?fn\s+([a-z0-9_]+)/g)].map((x) => x[1]).sort();
  assert.deepEqual(fnCmds, ["next_ping", "next_project_pick", "next_project_read", "next_project_write_atomic"]);

  for (const call of ["set_decorations(true)", "set_resizable(true)", "set_maximizable(true)", "set_minimizable(true)", "set_min_size(", "970.0, 640.0"]) {
    assert.ok(mainRs.includes(call), `main.rs harus menegaskan ulang ${call} di .setup()`);
  }
});

test("N2-SEC-01: security.rs & storage.rs bebas fungsi jaringan, unsafe, dan memuat verifikasi baca-balik", () => {
  const sec = readFileSync(join(tauriDir, "src", "security.rs"), "utf8");
  const stg = readFileSync(join(tauriDir, "src", "storage.rs"), "utf8");
  const mainRs = readFileSync(join(tauriDir, "src", "main.rs"), "utf8");
  const secCode = sec.replace(/\/\/[^\n]*/g, "");
  assert.ok(!secCode.includes("validate_public_https_csv_url"), "validate_public_https_csv_url dilarang di N2");
  assert.ok(!secCode.includes("http"), "security.rs tidak boleh memuat kode http");
  assert.ok(!/\bunsafe\b/.test(sec + stg + mainRs), "Kode Rust N2 tidak boleh memakai unsafe");
  assert.ok(stg.includes("create_new(true)"), "Tulis atomik harus memakai berkas sementara unik create_new(true)");
  assert.ok(stg.includes("sync_all()"), "Tulis atomik harus memanggil sync_all() (fsync)");
  assert.ok(stg.includes("fs::rename(&tmp_path, path)"), "Tulis atomik harus mengganti target dengan fs::rename");
  assert.ok(stg.includes("fs::read(path)"), "Tulis atomik harus membaca kembali target untuk verifikasi SHA-256");
  assert.ok(stg.includes("MAX_SCHEMA: u64 = 7"), "storage.rs harus menerima skema 7 (Multi-RAB) sebagai maksimum");
  assert.ok(stg.includes("MULTI_SCHEMA: u64 = 7"), "storage.rs harus mengenal skema khusus multi 7");
  assert.match(stg, /f > MAX_SCHEMA as f64/, "skema masa depan (> maksimum) tetap ditolak, bukan diterima buta");
  assert.match(stg, /multiRab/, "validasi skema 7 harus memeriksa amplop multiRab, bukan sekadar menaikkan batas");
  // Pastikan braces/parentheses seimbang (mengabaikan komentar & string literal / raw string)
  const stripRustLiterals = (s) =>
    s
      .replace(/\/\/[^\n]*/g, "")
      .replace(/r#"[\s\S]*?"#/g, '""')
      .replace(/r"[^"]*"/g, '""')
      .replace(/'(?:\\.|[^'\\])'/g, "''")
      .replace(/"(?:\\.|[^"\\])*"/g, '""');
  for (const [name, src] of [["main.rs", mainRs], ["security.rs", sec], ["storage.rs", stg]]) {
    const clean = stripRustLiterals(src);
    let b = 0, p = 0;
    for (const ch of clean) {
      if (ch === "{") b++; else if (ch === "}") b--;
      if (ch === "(") p++; else if (ch === ")") p--;
    }
    assert.equal(b, 0, `${name}: kurung kurawal tidak seimbang (${b})`);
    assert.equal(p, 0, `${name}: tanda kurung tidak seimbang (${p})`);
  }
});
