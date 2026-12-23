// Uji kontrak alat inventaris lisensi (MC4 R3) dengan fixture sintetis.
// Jalankan dari akar repo: node --test scripts/license/inventory.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SCHEMA,
  SNAPSHOT_PATH,
  attributionFor,
  normalizeEol,
  textFileSha256,
  buildAssetInventory,
  buildNpmInventory,
  buildRustInventory,
  checkInventory,
  checkMissingAssets,
  checkOpenness,
  licenseStatus,
  mergeComponents,
  normalizeLicense,
  parseCargoManifest,
  readJson,
  renderNotices,
  resolveNpmDependency,
  validateInventory,
} from "./inventory.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function tempDir() {
  return mkdtempSync(join(tmpdir(), "tr-license-"));
}

// ---------------------------------------------------------------------------
// Klasifikasi lisensi
// ---------------------------------------------------------------------------

test("R3-LIC-01 lisensi tidak jelas tidak pernah dianggap OK", () => {
  assert.equal(normalizeLicense(null), "UNKNOWN");
  assert.equal(normalizeLicense("  "), "UNKNOWN");
  assert.equal(licenseStatus(null), "PERLU_TINDAKAN");
  assert.equal(licenseStatus("LicenseRef-TR-Exclusive"), "PERLU_TINDAKAN");
  assert.equal(licenseStatus("UNLICENSED"), "PERLU_TINDAKAN");
  assert.equal(licenseStatus("Proprietary-Microsoft"), "PERLU_TINDAKAN");
  assert.equal(licenseStatus("MIT"), "OK");
  assert.equal(licenseStatus("MIT OR Apache-2.0"), "OK");
  assert.equal(attributionFor("MIT"), "wajib");
  assert.equal(attributionFor("Apache-2.0"), "wajib");
  assert.equal(attributionFor("CC0-1.0"), "tidak");
  assert.equal(attributionFor("0BSD"), "tidak");
  assert.equal(attributionFor("Unlicense OR MIT"), "wajib");
  assert.equal(attributionFor(null), "periksa");
});

// ---------------------------------------------------------------------------
// Rust
// ---------------------------------------------------------------------------

test("R3-RUST-01 parser manifest Cargo memisahkan dependencies/build/dev", () => {
  const parsed = parseCargoManifest(`[package]
name = "contoh"
version = "1.2.3"

[dependencies]
serde = { version = "1", features = ["derive"] }
anyhow = "1"

[build-dependencies]
tauri-build = "2"

[dev-dependencies]
tempfile = "3"
`);
  assert.equal(parsed.name, "contoh");
  assert.equal(parsed.version, "1.2.3");
  assert.deepEqual(parsed.dependencies, ["anyhow", "serde"]);
  assert.deepEqual(parsed.buildDependencies, ["tauri-build"]);
  assert.deepEqual(parsed.devDependencies, ["tempfile"]);
});

function syntheticMetadata() {
  return {
    workspace_members: ["root"],
    packages: [
      { id: "root", name: "produk", version: "1.0.0", source: null, license: null, manifest_path: "C:/repo/Cargo.toml" },
      { id: "a", name: "crate-mit", version: "1.0.0", source: "registry+https://github.com/rust-lang/crates.io-index", license: "MIT", repository: "https://example.test/a" },
      { id: "b", name: "crate-tanpa-lisensi", version: "2.0.0", source: "registry+https://github.com/rust-lang/crates.io-index", license: null },
      { id: "c", name: "crate-eksklusif", version: "3.0.0", source: "registry+https://github.com/rust-lang/crates.io-index", license: "LicenseRef-TR-Exclusive" },
      { id: "d", name: "crate-dev", version: "4.0.0", source: "registry+https://github.com/rust-lang/crates.io-index", license: "MIT" },
    ],
    resolve: {
      nodes: [
        { id: "root", deps: [{ pkg: "a", dep_kinds: [{ kind: null }] }, { pkg: "b", dep_kinds: [{ kind: null }] }, { pkg: "c", dep_kinds: [{ kind: null }] }, { pkg: "d", dep_kinds: [{ kind: "dev" }] }] },
        { id: "a", deps: [] },
        { id: "b", deps: [] },
        { id: "c", deps: [] },
        { id: "d", deps: [] },
      ],
    },
  };
}

test("R3-RUST-02 dev-dependency tidak ikut inventaris distribusi; kode sendiri dipisahkan", () => {
  const result = buildRustInventory(syntheticMetadata(), { sourceId: "studio" });
  const names = result.components.map((component) => component.name).sort();
  assert.deepEqual(names, ["crate-eksklusif", "crate-mit", "crate-tanpa-lisensi"]);
  assert.deepEqual(result.ownPackages.map((entry) => entry.name), ["produk"]);
  const tanpa = result.components.find((component) => component.name === "crate-tanpa-lisensi");
  assert.equal(tanpa.license, null); // status ditentukan saat finalisasi, bukan disembunyikan
});

test("R3-RUST-03 penggabungan lockfile menandai konflik lisensi", () => {
  const merged = mergeComponents([
    { ecosystem: "cargo", name: "sama", version: "1.0.0", license: "MIT", usedBy: ["a"] },
    { ecosystem: "cargo", name: "sama", version: "1.0.0", license: "Apache-2.0", usedBy: ["b"] },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "PERLU_TINDAKAN");
  assert.deepEqual(merged[0].licenseConflicts, ["Apache-2.0", "MIT"]);
  assert.deepEqual(merged[0].usedBy.sort(), ["a", "b"]);
});

// ---------------------------------------------------------------------------
// npm
// ---------------------------------------------------------------------------

test("R3-HASH-01 hash teks stabil antara akhir baris LF dan CRLF", () => {
  assert.deepEqual(normalizeEol(Buffer.from("a\r\nb\r\n")), Buffer.from("a\nb\n"));
  const dir = tempDir();
  writeFileSync(join(dir, "lf.txt"), "a\nb\n");
  writeFileSync(join(dir, "crlf.txt"), "a\r\nb\r\n");
  assert.equal(textFileSha256(join(dir, "lf.txt")), textFileSha256(join(dir, "crlf.txt")));
});

test("R3-NPM-01 closure runtime mengecualikan devDependencies", () => {
  const lock = {
    packages: {
      "": { name: "app", version: "1.0.0", dependencies: { a: "1" }, devDependencies: { d: "1" } },
      "node_modules/a": { version: "1.0.0", license: "MIT", dependencies: { b: "2" } },
      "node_modules/b": { version: "2.0.0", license: "Apache-2.0" },
      "node_modules/d": { version: "1.0.0", license: "MIT", dev: true },
    },
  };
  const packageJson = { name: "app", version: "1.0.0", dependencies: { a: "1" }, devDependencies: { d: "1" } };
  const result = buildNpmInventory(lock, packageJson, { sourceId: "web" });
  assert.deepEqual(result.components.map((component) => component.name).sort(), ["a", "b"]);
  assert.deepEqual(result.directDependencies, ["a"]);
  assert.deepEqual(result.devDependencies, ["d"]);
  assert.equal(result.components.find((component) => component.name === "a").direct, true);
  assert.equal(result.components.find((component) => component.name === "b").direct, false);
});

test("R3-NPM-02 resolusi memilih node_modules terdekat (versi bersarang)", () => {
  const packages = {
    "node_modules/a": {},
    "node_modules/a/node_modules/b": {},
    "node_modules/b": {},
  };
  assert.equal(resolveNpmDependency(packages, "node_modules/a", "b"), "node_modules/a/node_modules/b");
  assert.equal(resolveNpmDependency(packages, "node_modules/c", "b"), "node_modules/b");
  assert.equal(resolveNpmDependency(packages, "", "tidak-ada"), null);
});

// ---------------------------------------------------------------------------
// Aset dan keterbukaan
// ---------------------------------------------------------------------------

test("R3-ASET-01 aset terlacak tanpa entri inventaris dilaporkan", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "logo.png"), "x");
  const tracked = ["logo.png", "README.md"];
  const first = buildAssetInventory(tracked, { curated: [], root: dir });
  assert.deepEqual(first.uninventoried, ["logo.png"]);
  const curated = [{ path: "logo.png", kind: "image", owner: "Titik Rancang", license: "CC-BY-4.0", attribution: "wajib", status: "OK", evidence: ["README.md"] }];
  const second = buildAssetInventory(tracked, { curated, root: dir });
  assert.deepEqual(second.uninventoried, []);
  assert.equal(second.assets[0].present, true);
  assert.equal(second.assets[0].license, "CC-BY-4.0");
});

test("R3-ASET-02 aset yang dirujuk tetapi hilang dicatat, dan kehadirannya memicu masalah", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "tauri.conf.json"), '{"bundle":{"icon":["icons/icon.ico"]}}');
  const defs = [{ path: "icons/icon.ico", referencedBy: ["tauri.conf.json"], owner: "Pemilik", license: null, status: "HILANG", action: "sediakan" }];
  const missing = checkMissingAssets(defs, { root: dir });
  assert.deepEqual(missing.problems, []);
  assert.equal(missing.entries[0].present, false);
  assert.deepEqual(missing.entries[0].references, ["tauri.conf.json"]);

  mkdirSync(join(dir, "icons"));
  writeFileSync(join(dir, "icons", "icon.ico"), "x");
  const present = checkMissingAssets(defs, { root: dir });
  assert.equal(present.entries[0].present, true);
  assert.match(present.problems.join("\n"), /kini tersedia/);
});

test("R3-TERBUKA-01 jalur privat tidak boleh terlacak git", () => {
  const defs = [{ path: "app/src/booklet.ps1", openness: "PRIVAT" }, { path: "installer/out", openness: "ARTEFAK_BUILD" }];
  assert.deepEqual(checkOpenness(defs, ["app/src/main.rs", "README.md"]), []);
  assert.match(checkOpenness(defs, ["app/src/booklet.ps1"]).join("\n"), /PRIVAT/);
  assert.match(checkOpenness(defs, ["installer/out/setup.exe"]).join("\n"), /ARTEFAK_BUILD/);
});

// ---------------------------------------------------------------------------
// Notices dan validasi
// ---------------------------------------------------------------------------

test("R3-NOTICE-01 notices deterministik dan mengutamakan lisensi tidak jelas", () => {
  const inventory = {
    components: [
      { ecosystem: "cargo", name: "zeta", version: "2.0.0", license: "MIT", status: "OK", attribution: "wajib" },
      { ecosystem: "npm", name: "alfa", version: "1.0.0", license: null, status: "PERLU_TINDAKAN", attribution: "periksa" },
    ],
  };
  const text = renderNotices(inventory);
  assert.equal(text, renderNotices(inventory));
  assert.ok(text.indexOf("### UNKNOWN") < text.indexOf("### MIT"));
  assert.match(text, /alfa 1\.0\.0 \(npm\)/);
  assert.match(text, /zeta 2\.0\.0 \(cargo\)/);
});

test("R3-VALID-01 komponen ganda, tanpa bukti, atau OK berlisensi UNKNOWN ditolak", () => {
  const base = {
    schema: SCHEMA,
    sources: [],
    ownPackages: [],
    assets: [],
    project: { license: null, status: "KEPUTUSAN_PEMILIK" },
    components: [],
  };
  assert.deepEqual(validateInventory(base), []);
  const problems = validateInventory({
    ...base,
    components: [
      { ecosystem: "cargo", name: "ganda", version: "1", license: "MIT", status: "OK", evidence: ["x"], owner: "u" },
      { ecosystem: "cargo", name: "ganda", version: "1", license: "MIT", status: "OK", evidence: [] },
      { ecosystem: "cargo", name: "tidak-jelas", version: "1", license: null, status: "OK", evidence: ["x"] },
    ],
  });
  assert.match(problems.join("\n"), /komponen ganda/);
  assert.match(problems.join("\n"), /tanpa bukti/);
  assert.match(problems.join("\n"), /tidak jelas tetapi berstatus OK/);
});

test("R3-VALID-02 dependensi langsung wajib ada di inventaris", () => {
  const inventory = {
    schema: SCHEMA,
    sources: [{ id: "web", direct: { dependencies: ["hadir", "hilang"] } }],
    ownPackages: [],
    components: [{ ecosystem: "npm", name: "hadir", version: "1", license: "MIT", status: "OK", evidence: ["web"], owner: "u" }],
    assets: [],
    project: { license: null, status: "KEPUTUSAN_PEMILIK" },
  };
  const problems = validateInventory(inventory);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /hilang \(web\)/);
});

// ---------------------------------------------------------------------------
// Snapshot nyata yang di-commit
// ---------------------------------------------------------------------------

test("R3-SNAP-01 snapshot, notices, hash sumber, aset dan keterbukaan repo nyata konsisten", () => {
  const result = checkInventory({ root: repoRoot });
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  const inventory = readJson(join(repoRoot, SNAPSHOT_PATH));
  assert.equal(inventory.schema, SCHEMA);
  assert.ok(inventory.components.length > 0);
  assert.ok(inventory.sources.some((source) => source.id === "next_web"));
  assert.ok(inventory.sources.some((source) => source.id === "studio"));
});
