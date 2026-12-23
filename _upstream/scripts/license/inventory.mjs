#!/usr/bin/env node
/**
 * Inventaris lisensi, komponen pihak ketiga dan aset (tugas MC4 R3).
 *
 * Alat ini:
 *  1. Membaca manifest/lockfile Rust (cargo metadata, offline) dan npm (package-lock)
 *     untuk membangun daftar komponen yang benar-benar ikut didistribusikan.
 *  2. Memindai berkas aset terlacak (font, gambar, ikon, DLL, dsb.) dan aset
 *     yang dirujuk tetapi tidak tersedia.
 *  3. Mencatat pemilik, lisensi, bukti, kewajiban atribusi dan status tindakan.
 *  4. Membangkitkan THIRD-PARTY-NOTICES.md dan snapshot mesin
 *     docs/lisensi-inventaris.json.
 *  5. Menjadi gerbang: `--check` gagal bila lockfile/manifest berubah, ada aset
 *     baru yang belum diinventaris, lisensi tak jelas ditandai OK, atau notices
 *     tidak cocok dengan snapshot.
 *
 * Pemakaian:
 *   node scripts/license/inventory.mjs --write   # bangkitkan ulang snapshot + notices
 *   node scripts/license/inventory.mjs --check   # verifikasi snapshot terhadap repo
 *
 * `--write` memerlukan cargo (metadata offline). `--check` tidak memerlukan
 * cargo/npm install: ia memverifikasi hash manifest/lockfile dan isi snapshot.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SCHEMA = "tr-license-inventory/1";
export const DEFAULT_PLATFORM = "x86_64-pc-windows-msvc";
export const SNAPSHOT_PATH = "docs/lisensi-inventaris.json";
export const NOTICES_PATH = "THIRD-PARTY-NOTICES.md";

/** Ekstensi yang dianggap aset biner/gambar/font/dll; setiap berkas terlacak wajib diinventaris. */
export const ASSET_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".svg",
  ".woff", ".woff2", ".ttf", ".otf", ".eot",
  ".dll", ".exe", ".msi", ".pdf", ".xlsx", ".xlsm", ".pptx", ".docx",
  ".mp3", ".mp4", ".zip",
]);

/** Sumber yang dipindai. `distributed` menentukan apakah komponennya masuk notices rilis. */
export const SOURCE_DEFS = [
  { id: "app", ecosystem: "cargo", manifest: "app/Cargo.toml", lockfile: "app/Cargo.lock", distributed: true },
  { id: "studio", ecosystem: "cargo", manifest: "app/studio/src-tauri/Cargo.toml", lockfile: "app/studio/src-tauri/Cargo.lock", distributed: true },
  { id: "next_compute", ecosystem: "cargo", manifest: "app/studio/next_compute/Cargo.toml", lockfile: "app/studio/next_compute/Cargo.lock", distributed: true },
  { id: "next_migrate_copy", ecosystem: "cargo", manifest: "app/studio/next_migrate_copy/Cargo.toml", lockfile: "app/studio/next_migrate_copy/Cargo.lock", distributed: true },
  { id: "next_xlsx", ecosystem: "cargo", manifest: "app/studio/next_xlsx/Cargo.toml", lockfile: "app/studio/next_xlsx/Cargo.lock", distributed: true },
  { id: "window_harness", ecosystem: "cargo", manifest: "scripts/window-plan/harness/Cargo.toml", lockfile: "scripts/window-plan/harness/Cargo.lock", distributed: false },
  { id: "next_web", ecosystem: "npm", manifest: "app/next/package.json", lockfile: "app/next/package-lock.json", distributed: true },
];

/** Isi installer yang bukan komponen Rust/npm tetapi ikut didistribusikan. */
export const INSTALLER_COMPONENTS = [
  {
    ecosystem: "installer",
    name: "Microsoft Edge WebView2 Runtime",
    version: "evergreen / offline",
    license: "Proprietary-Microsoft",
    owner: "Microsoft",
    source: "https://developer.microsoft.com/microsoft-edge/webview2/",
    evidence: ["installer/tauri.bundle.conf.json", "installer/tauri.bundle.offline.conf.json", "installer/README-INSTALLER.md"],
    notes: "Varian online menyematkan bootstrapper; varian offline menyematkan installer WebView2. Sertakan istilah lisensi Microsoft pada notices/installer.",
  },
  {
    ecosystem: "installer",
    name: "NSIS",
    version: "(melalui Tauri)",
    license: "Zlib",
    owner: "NSIS contributors",
    source: "https://nsis.sourceforge.io/",
    evidence: ["installer/tauri.bundle.conf.json", "installer/tauri.bundle.offline.conf.json"],
    notes: "Pembuat installer NSIS dipanggil oleh Tauri saat build.",
  },
];

/** Data katalog/domain milik proyek yang ikut didistribusikan. */
export const DATA_DEFS = [
  {
    path: "app/next/src/data/master.ts",
    kind: "data",
    owner: "Titik Rancang",
    license: "Milik sendiri (data sintetis)",
    attribution: "tidak",
    status: "OK",
    distributed: true,
    evidence: ["README.md"],
    notes: "Database master simulasi; bukan harga resmi.",
  },
  {
    path: "app/next/src/data/sample.ts",
    kind: "data",
    owner: "Titik Rancang",
    license: "Milik sendiri (data sintetis)",
    attribution: "tidak",
    status: "OK",
    distributed: true,
    evidence: ["README.md"],
    notes: "Proyek contoh sintetis.",
  },
  {
    path: "app/next/src/data/ahspUniversal.json",
    kind: "data",
    owner: "Titik Rancang",
    license: "Milik sendiri (data sintetis)",
    attribution: "tidak",
    status: "OK",
    distributed: true,
    evidence: ["README.md"],
    notes: "Fixture AHSP sintetis berlabel SINTETIS/UJI.",
  },
];

/** Aset yang dirujuk kode/konfigurasi tetapi tidak ada di checkout publik. */
export const MISSING_ASSET_DEFS = [
  {
    path: "app/studio/src-tauri/icons/icon.ico",
    kind: "icon",
    owner: "Titik Rancang (keputusan pemilik)",
    license: null,
    status: "HILANG",
    present: false,
    referencedBy: ["app/studio/src-tauri/tauri.conf.json", "installer/tauri.bundle.conf.json", "installer/tauri.bundle.offline.conf.json"],
    action: "Pemilik menyediakan ikon yang hak distribusinya jelas sebelum bundling installer.",
  },
  {
    path: "app/studio/public/fonts/dm.woff2",
    kind: "font",
    owner: "Titik Rancang (sumber privat)",
    license: null,
    status: "DIPEGANG_PRIVAT",
    present: false,
    referencedBy: ["app/next/tests/legacy-unification-l95.test.mjs"],
    action: "Bila font disertakan pada rilis, catat lisensi font (mis. OFL) dan teks atribusinya; saat ini tidak didistribusikan dari repo publik.",
  },
];

/** Pemetaan keterbukaan: apa yang privat/eksklusif dan tidak boleh masuk repo publik. */
export const OPENNESS_DEFS = [
  {
    path: "app/src/booklet.ps1",
    openness: "PRIVAT",
    evidence: ["scripts/run-ci.ps1", "README.md"],
    action: "Pertahankan di lingkungan pemilik; jangan commit. Checkout publik memakai fixture sintetis.",
  },
  {
    path: "app/studio/public/fonts/dm.woff2",
    openness: "PRIVAT",
    evidence: ["app/next/tests/legacy-unification-l95.test.mjs", "AUDIT-RILIS.md"],
    action: "Simpan di lingkungan pemilik; catat lisensi sebelum dipakai pada rilis.",
  },
  {
    path: "installer/out",
    openness: "ARTEFAK_BUILD",
    evidence: ["installer/README-INSTALLER.md"],
    action: "Hasil build/installer tidak boleh di-commit; simpan di direktori bukti rilis.",
  },
  {
    path: null,
    openness: "PRIVAT",
    evidence: ["README.md", "MEGA-COOKING-4.0 bagian 07"],
    action: "Alat penerbit lisensi dan modul eksklusif dipegang di lingkungan pemilik, bukan GitHub publik; kontrak integrasinya diuji dengan fixture sintetis.",
  },
];

/** Entri identitas produk yang masih memerlukan keputusan pemilik. */
export const IDENTITY_DEFS = [
  {
    id: "package-json-name",
    value: "nextjs-postgresql-template",
    status: "PERLU_TINDAKAN",
    evidence: ["app/next/package.json"],
    action: "Ganti nama paket template dengan identitas produk sebelum publikasi.",
  },
  {
    id: "product-versions",
    value: "tr_estimator 4.0.0 / tr_studio 5.6.0",
    status: "PERLU_TINDAKAN",
    evidence: ["app/Cargo.toml", "app/studio/src-tauri/Cargo.toml"],
    action: "Satukan kebijakan versi produk sebelum rilis.",
  },
  {
    id: "product-name",
    value: "Titik Rancang Studio vs Titik Rancang Estimator 2027",
    status: "PERLU_TINDAKAN",
    evidence: ["app/studio/src-tauri/tauri.conf.json", "installer/README-INSTALLER.md"],
    action: "Tetapkan satu identitas produk (R8) sebelum publikasi.",
  },
];

// ---------------------------------------------------------------------------
// Utilitas
// ---------------------------------------------------------------------------

export function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

export function fileSha256(path) {
  return sha256(readFileSync(path));
}

/** Normalisasi akhir baris agar hash teks stabil antara checkout LF dan CRLF. */
export function normalizeEol(data) {
  return Buffer.from(data.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

export function textFileSha256(path) {
  return sha256(normalizeEol(readFileSync(path)));
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function normalizeLicense(value) {
  if (value === null || value === undefined) return "UNKNOWN";
  const text = String(value).trim();
  return text ? text : "UNKNOWN";
}

export function licenseStatus(license) {
  const text = normalizeLicense(license);
  if (text === "UNKNOWN") return "PERLU_TINDAKAN";
  if (/^LicenseRef-/i.test(text)) return "PERLU_TINDAKAN";
  if (/UNLICENSED|proprietary|commercial/i.test(text)) return "PERLU_TINDAKAN";
  return "OK";
}

export function attributionFor(license) {
  const text = normalizeLicense(license);
  if (text === "UNKNOWN") return "periksa";
  if (/^LicenseRef-|UNLICENSED|proprietary/i.test(text)) return "periksa";
  // Konservatif: bila salah satu opsi ekspresi mensyaratkan atribusi, siapkan atribusi.
  const tokens = text.split(/[^A-Za-z0-9.+-]+/).filter((token) => token && !/^(OR|AND|WITH)$/i.test(token));
  if (!tokens.length) return "periksa";
  const withoutAttribution = new Set(["Unlicense", "CC0-1.0", "0BSD", "WTFPL"]);
  return tokens.every((token) => withoutAttribution.has(token)) ? "tidak" : "wajib";
}

export function finalizeComponent(component) {
  const license = normalizeLicense(component.license);
  let status = component.status;
  if (!status) {
    status = component.licenseConflicts?.length ? "PERLU_TINDAKAN" : licenseStatus(license);
  }
  return {
    ...component,
    license,
    status,
    attribution: component.attribution ?? attributionFor(license),
  };
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortComponents(a, b) {
  return compareText(a.name, b.name) || compareText(a.version ?? "", b.version ?? "") || compareText(a.ecosystem, b.ecosystem);
}

// ---------------------------------------------------------------------------
// Manifest Rust (parser sederhana, cukup untuk manifest repo ini)
// ---------------------------------------------------------------------------

export function parseCargoManifest(text) {
  const sections = new Map();
  let current = "";
  for (const raw of String(text).split(/\r?\n/)) {
    const withoutComment = raw.replace(/\s+#.*$/, "");
    const line = withoutComment.trim();
    if (!line) continue;
    const section = line.match(/^\[([^\]]+)\]$/);
    if (section) {
      current = section[1].trim();
      continue;
    }
    if (!current) continue;
    const keyValue = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.*)$/);
    if (!keyValue) continue;
    if (!sections.has(current)) sections.set(current, new Map());
    sections.get(current).set(keyValue[1], keyValue[2]);
  }
  const unquote = (value) => {
    const m = String(value ?? "").match(/"([^"]*)"/);
    return m ? m[1] : String(value ?? "").trim();
  };
  const names = (sectionName) => [...(sections.get(sectionName)?.keys() ?? [])].sort();
  const pkg = sections.get("package") ?? new Map();
  return {
    name: unquote(pkg.get("name")),
    version: unquote(pkg.get("version")),
    dependencies: names("dependencies"),
    buildDependencies: names("build-dependencies"),
    devDependencies: names("dev-dependencies"),
  };
}

// ---------------------------------------------------------------------------
// Rust: cargo metadata
// ---------------------------------------------------------------------------

export function cargoMetadataArgs(manifestPath, platform = DEFAULT_PLATFORM) {
  return [
    "metadata", "--format-version", "1", "--locked", "--offline",
    "--filter-platform", platform, "--manifest-path", manifestPath,
  ];
}

export function runCargoMetadata(manifestPath, { cwd, platform = DEFAULT_PLATFORM, maxBuffer = 256 * 1024 * 1024 } = {}) {
  const output = execFileSync("cargo", cargoMetadataArgs(manifestPath, platform), {
    cwd,
    encoding: "utf8",
    maxBuffer,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output);
}

function reachablePackages(metadata, { includeDev = false, includeBuild = false } = {}) {
  const nodes = new Map((metadata.resolve?.nodes ?? []).map((node) => [node.id, node]));
  const roots = metadata.workspace_members?.length
    ? metadata.workspace_members
    : metadata.resolve?.root
      ? [metadata.resolve.root]
      : [];
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodes.get(id);
    for (const dep of node?.deps ?? []) {
      const kinds = dep.dep_kinds?.length ? dep.dep_kinds : [{ kind: null }];
      const usable = kinds.some((entry) => (includeDev || entry.kind !== "dev") && (includeBuild || entry.kind !== "build"));
      if (usable) stack.push(dep.pkg);
    }
  }
  return seen;
}

/**
 * Ubah keluaran `cargo metadata` menjadi komponen pihak ketiga yang ikut binary.
 * Paket path/workspace (kode sendiri) dipisahkan ke `ownPackages`.
 */
export function buildRustInventory(metadata, { sourceId = "cargo", distributed = true } = {}) {
  const shipped = reachablePackages(metadata);
  const all = reachablePackages(metadata, { includeDev: true, includeBuild: true });
  const byId = new Map((metadata.packages ?? []).map((pkg) => [pkg.id, pkg]));
  const components = [];
  const ownPackages = [];
  for (const id of shipped) {
    const pkg = byId.get(id);
    if (!pkg) continue;
    if (!pkg.source) {
      ownPackages.push({ name: pkg.name, version: pkg.version });
      continue;
    }
    components.push({
      ecosystem: "cargo",
      name: pkg.name,
      version: pkg.version,
      license: pkg.license ?? (pkg.license_file ? `LicenseRef-File:${pkg.license_file}` : null),
      owner: `upstream:${pkg.name}`,
      source: pkg.repository ?? (pkg.source?.includes("crates.io") ? `https://crates.io/crates/${pkg.name}` : pkg.source),
      evidence: [sourceId],
      distributed,
      usedBy: [sourceId],
    });
  }
  return {
    components,
    ownPackages,
    excludedCount: all.size - shipped.size,
  };
}

// ---------------------------------------------------------------------------
// npm: package-lock v3
// ---------------------------------------------------------------------------

function npmPackageName(key, entry) {
  if (entry?.name) return entry.name;
  const parts = key.split("node_modules/");
  return parts[parts.length - 1];
}

/** Resolusi dependensi ala Node dari sebuah kunci package-lock. */
export function resolveNpmDependency(packages, fromKey, dependencyName) {
  let base = fromKey;
  for (;;) {
    const candidate = `${base ? `${base}/` : ""}node_modules/${dependencyName}`;
    if (packages[candidate]) return candidate;
    if (!base) return null;
    const index = base.lastIndexOf("/node_modules/");
    base = index >= 0 ? base.slice(0, index) : "";
  }
}

/**
 * Komponen npm dalam closure dependensi runtime (bukan devDependencies).
 */
export function buildNpmInventory(lock, packageJson, { sourceId = "npm", distributed = true } = {}) {
  const packages = lock.packages ?? {};
  const rootEntry = packages[""] ?? {};
  const runtimeRoots = Object.keys(packageJson.dependencies ?? rootEntry.dependencies ?? {}).sort();
  const devRoots = Object.keys(packageJson.devDependencies ?? rootEntry.devDependencies ?? {}).sort();
  const included = new Map();
  const queue = [];
  for (const name of runtimeRoots) {
    const key = resolveNpmDependency(packages, "", name);
    if (key) queue.push(key);
  }
  while (queue.length) {
    const key = queue.shift();
    if (included.has(key)) continue;
    const entry = packages[key];
    if (!entry || entry.dev === true) continue;
    included.set(key, entry);
    for (const depName of [...Object.keys(entry.dependencies ?? {}), ...Object.keys(entry.optionalDependencies ?? {})].sort()) {
      const child = resolveNpmDependency(packages, key, depName);
      if (child) queue.push(child);
    }
  }
  const components = [];
  for (const [key, entry] of [...included.entries()].sort((a, b) => compareText(a[0], b[0]))) {
    components.push({
      ecosystem: "npm",
      name: npmPackageName(key, entry),
      version: entry.version ?? "",
      license: entry.license ?? null,
      owner: `upstream:${npmPackageName(key, entry)}`,
      source: entry.resolved && /^https?:/.test(entry.resolved) ? entry.resolved.replace(/\/-\/.*$/, "") : null,
      evidence: [sourceId],
      distributed,
      direct: runtimeRoots.includes(npmPackageName(key, entry)),
      usedBy: [sourceId],
    });
  }
  return {
    components,
    ownPackages: [{ name: rootEntry.name ?? packageJson.name, version: rootEntry.version ?? packageJson.version ?? "(tanpa versi)" }],
    directDependencies: runtimeRoots,
    devDependencies: devRoots,
    excludedCount: Math.max(0, Object.keys(packages).filter((key) => key !== "").length - components.length),
  };
}

// ---------------------------------------------------------------------------
// Aset
// ---------------------------------------------------------------------------

export function assetExtension(path) {
  return extname(String(path)).toLowerCase();
}

export function isAssetPath(path) {
  return ASSET_EXTENSIONS.has(assetExtension(path));
}

/** Daftar berkas aset terlacak yang wajib punya entri inventaris. */
export function assetFilesFromTracked(trackedFiles) {
  return trackedFiles.filter(isAssetPath).sort();
}

export function buildAssetInventory(trackedFiles, { curated = DATA_DEFS, root = "." } = {}) {
  const curatedByPath = new Map(curated.map((entry) => [entry.path, entry]));
  const assets = [];
  const uninventoried = [];
  for (const path of assetFilesFromTracked(trackedFiles)) {
    const entry = curatedByPath.get(path);
    if (!entry) {
      uninventoried.push(path);
      continue;
    }
    assets.push({ ...entry, present: existsSync(join(root, path)) });
    curatedByPath.delete(path);
  }
  for (const entry of curatedByPath.values()) {
    assets.push({ ...entry, present: existsSync(join(root, entry.path)) });
  }
  return { assets: assets.sort((a, b) => compareText(a.path, b.path)), uninventoried };
}

/** Periksa aset yang dirujuk tetapi tidak tersedia. */
export function checkMissingAssets(defs, { root = ".", readText = (path) => readFileSync(path, "utf8") } = {}) {
  const problems = [];
  const entries = [];
  for (const def of defs) {
    const present = existsSync(join(root, def.path));
    const references = def.referencedBy.filter((ref) => existsSync(join(root, ref)) && readText(join(root, ref)).includes(def.path.split("/").pop()));
    const entry = { ...def, present, references, status: present ? "TERSEDIA" : def.status };
    entries.push(entry);
    if (present) {
      problems.push(`aset ${def.path} kini tersedia: daftarkan lisensinya sebagai entri aset, bukan "missing"`);
    }
    if (!references.length) {
      problems.push(`aset ${def.path} tidak lagi dirujuk berkas yang tercatat (${def.referencedBy.join(", ")})`);
    }
  }
  return { entries, problems };
}

/** Pastikan jalur eksklusif/artefak tidak terlacak git. */
export function checkOpenness(defs, trackedFiles) {
  const problems = [];
  for (const def of defs) {
    if (!def.path) continue;
    const hit = trackedFiles.find((file) => file === def.path || file.startsWith(`${def.path.replace(/\/$/, "")}/`));
    if (hit) problems.push(`jalur ${hit} berstatus ${def.openness} tetapi terlacak di repo publik`);
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Penggabungan dan validasi
// ---------------------------------------------------------------------------

/** Paket kode sendiri dapat muncul dari beberapa manifest; satukan per nama@versi. */
export function mergeOwnPackages(entries) {
  const map = new Map();
  for (const entry of entries) {
    const key = `${entry.name}@${entry.version ?? ""}`;
    if (!map.has(key)) map.set(key, { ...entry, usedBy: [] });
    const merged = map.get(key);
    if (entry.sourceId && !merged.usedBy.includes(entry.sourceId)) merged.usedBy.push(entry.sourceId);
    delete merged.sourceId;
  }
  return [...map.values()].sort((a, b) => compareText(a.name, b.name) || compareText(a.version ?? "", b.version ?? ""));
}

export function mergeComponents(rawComponents) {
  const map = new Map();
  for (const raw of rawComponents) {
    const key = `${raw.ecosystem}:${raw.name}@${raw.version ?? ""}`;
    const prev = map.get(key);
    if (!prev) {
      map.set(key, { ...raw, usedBy: [...new Set(raw.usedBy ?? [])] });
      continue;
    }
    for (const user of raw.usedBy ?? []) {
      if (!prev.usedBy.includes(user)) prev.usedBy.push(user);
    }
    const prevLicense = normalizeLicense(prev.license);
    const rawLicense = normalizeLicense(raw.license);
    if (prevLicense !== "UNKNOWN" && rawLicense !== "UNKNOWN" && prevLicense !== rawLicense) {
      prev.licenseConflicts = [...new Set([...(prev.licenseConflicts ?? []), prevLicense, rawLicense])].sort();
    } else if (prevLicense === "UNKNOWN" && rawLicense !== "UNKNOWN") {
      prev.license = rawLicense;
    } else if (!prev.source && raw.source) {
      prev.source = raw.source;
    }
  }
  return [...map.values()].map(finalizeComponent).sort(sortComponents);
}

export function validateInventory(inventory, { trackedFiles = null } = {}) {
  const problems = [];
  if (inventory.schema !== SCHEMA) problems.push(`schema ${inventory.schema} bukan ${SCHEMA}`);
  const seen = new Set();
  for (const component of inventory.components ?? []) {
    const key = `${component.ecosystem}:${component.name}@${component.version}`;
    if (seen.has(key)) problems.push(`komponen ganda: ${key}`);
    seen.add(key);
    if (!component.evidence?.length) problems.push(`komponen ${key} tanpa bukti`);
    if (normalizeLicense(component.license) === "UNKNOWN" && component.status === "OK") {
      problems.push(`komponen ${key} berlisensi tidak jelas tetapi berstatus OK`);
    }
    if (component.licenseConflicts?.length) {
      problems.push(`komponen ${key} memiliki konflik lisensi: ${component.licenseConflicts.join(" vs ")}`);
    }
    if (component.attribution === "wajib" && !component.owner) problems.push(`komponen ${key} wajib atribusi tetapi tanpa pemilik`);
  }
  for (const asset of inventory.assets ?? []) {
    if (asset.present !== false && trackedFiles && !trackedFiles.includes(asset.path)) {
      problems.push(`aset ${asset.path} tercatat ada tetapi tidak terlacak`);
    }
    if (normalizeLicense(asset.license) === "UNKNOWN" && asset.status === "OK") {
      problems.push(`aset ${asset.path} berlisensi tidak jelas tetapi berstatus OK`);
    }
  }
  if (inventory.project && inventory.project.license === null && inventory.project.status === "OK") {
    problems.push("lisensi proyek belum ditetapkan tetapi berstatus OK");
  }
  const names = new Set((inventory.components ?? []).map((component) => component.name));
  const ownNames = new Set((inventory.ownPackages ?? []).map((entry) => entry.name));
  for (const source of inventory.sources ?? []) {
    for (const dep of source.direct?.dependencies ?? []) {
      if (!names.has(dep) && !ownNames.has(dep)) {
        problems.push(`dependensi langsung ${dep} (${source.id}) tidak ada di inventaris`);
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------

export function renderNotices(inventory) {
  const components = [...(inventory.components ?? [])].sort(sortComponents);
  const groups = new Map();
  for (const component of components) {
    const license = normalizeLicense(component.license);
    if (!groups.has(license)) groups.set(license, []);
    groups.get(license).push(component);
  }
  const lines = [];
  lines.push("# Pemberitahuan Pihak Ketiga (Third-Party Notices)");
  lines.push("");
  lines.push("Dokumen ini dibangkitkan otomatis oleh `scripts/license/inventory.mjs --write`. Jangan sunting manual.");
  lines.push("Sumber data: `docs/lisensi-inventaris.json`; daftar tindakan terbuka: `docs/LISENSI-R3.md`.");
  lines.push("");
  const summary = summarizeInventory(inventory);
  lines.push(
    `Ringkasan: ${summary.components} komponen (${Object.entries(summary.byEcosystem).map(([k, v]) => `${k} ${v}`).join(", ")}), ` +
      `${summary.licenseExpressions} ekspresi lisensi, ${summary.needsAction} perlu tindakan.`,
  );
  lines.push("");
  const needsAction = components.filter((component) => component.status !== "OK");
  if (needsAction.length) {
    lines.push("## Komponen yang perlu tindakan");
    lines.push("");
    for (const component of needsAction) {
      lines.push(`- **${component.name} ${component.version ?? ""}** (${component.ecosystem}) — lisensi: ${component.license} — status: ${component.status}${component.notes ? ` — ${component.notes}` : ""}`);
    }
    lines.push("");
  }
  lines.push("## Komponen menurut lisensi");
  lines.push("");
  const ordered = [...groups.keys()].sort((a, b) => {
    if (a === "UNKNOWN") return -1;
    if (b === "UNKNOWN") return 1;
    return compareText(a, b);
  });
  for (const license of ordered) {
    const list = groups.get(license).sort(sortComponents);
    lines.push(`### ${license} (${list.length})`);
    lines.push("");
    for (const component of list) {
      const source = component.source ? ` <${component.source}>` : "";
      lines.push(`- ${component.name} ${component.version ?? ""} (${component.ecosystem})${source}`);
    }
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

export function summarizeInventory(inventory) {
  const byEcosystem = {};
  const byStatus = {};
  for (const component of inventory.components ?? []) {
    byEcosystem[component.ecosystem] = (byEcosystem[component.ecosystem] ?? 0) + 1;
    byStatus[component.status] = (byStatus[component.status] ?? 0) + 1;
  }
  return {
    components: inventory.components?.length ?? 0,
    byEcosystem,
    byStatus,
    licenseExpressions: new Set((inventory.components ?? []).map((component) => normalizeLicense(component.license))).size,
    needsAction: (inventory.components ?? []).filter((component) => component.status !== "OK").length,
    attributionRequired: (inventory.components ?? []).filter((component) => component.attribution === "wajib").length,
    assets: inventory.assets?.length ?? 0,
    missingAssets: inventory.missingAssets?.length ?? 0,
  };
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

export function gitTrackedFiles(root) {
  const output = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return output.split("\0").filter(Boolean).map((file) => file.replace(/\\/g, "/"));
}

// ---------------------------------------------------------------------------
// Bangun / periksa snapshot
// ---------------------------------------------------------------------------

function hashIfExists(root, path) {
  const full = join(root, path);
  return existsSync(full) ? textFileSha256(full) : null;
}

function parseCargoDirect(manifestText) {
  const parsed = parseCargoManifest(manifestText);
  return {
    dependencies: parsed.dependencies,
    buildDependencies: parsed.buildDependencies,
    devDependencies: parsed.devDependencies,
  };
}

function parseNpmDirect(packageJson) {
  return {
    dependencies: Object.keys(packageJson.dependencies ?? {}).sort(),
    buildDependencies: [],
    devDependencies: Object.keys(packageJson.devDependencies ?? {}).sort(),
  };
}

function loadSource(root, def, { platform, rawComponents, ownPackages, sources }) {
  const manifestAbs = join(root, def.manifest);
  const lockAbs = join(root, def.lockfile);
  if (!existsSync(manifestAbs)) throw new Error(`manifest tidak ditemukan: ${def.manifest}`);
  if (!existsSync(lockAbs)) throw new Error(`lockfile tidak ditemukan: ${def.lockfile}`);
  let direct;
  let result;
  if (def.ecosystem === "cargo") {
    const metadata = runCargoMetadata(def.manifest, { cwd: root, platform });
    result = buildRustInventory(metadata, { sourceId: def.id, distributed: def.distributed });
    direct = parseCargoDirect(readFileSync(manifestAbs, "utf8"));
  } else {
    const lock = readJson(lockAbs);
    const packageJson = readJson(manifestAbs);
    result = buildNpmInventory(lock, packageJson, { sourceId: def.id, distributed: def.distributed });
    direct = parseNpmDirect(packageJson);
  }
  rawComponents.push(...result.components);
  ownPackages.push(...result.ownPackages.map((entry) => ({ ...entry, sourceId: def.id })));
  sources.push({
    id: def.id,
    ecosystem: def.ecosystem,
    manifest: def.manifest,
    lockfile: def.lockfile,
    manifestSha256: hashIfExists(root, def.manifest),
    lockfileSha256: hashIfExists(root, def.lockfile),
    platform: def.ecosystem === "cargo" ? platform : null,
    distributed: def.distributed,
    direct,
    componentCount: result.components.length,
    excludedCount: result.excludedCount ?? 0,
  });
}

export function buildInventory({ root = ".", platform = DEFAULT_PLATFORM } = {}) {
  const rawComponents = [];
  const ownPackages = [];
  const sources = [];
  for (const def of SOURCE_DEFS) loadSource(root, def, { platform, rawComponents, ownPackages, sources });

  const components = mergeComponents([...rawComponents, ...INSTALLER_COMPONENTS]);
  const trackedFiles = gitTrackedFiles(root);
  const assetResult = buildAssetInventory(trackedFiles, { root });
  const missingResult = checkMissingAssets(MISSING_ASSET_DEFS, { root });
  const project = {
    name: "Titik Rancang Estimator",
    license: null,
    status: "KEPUTUSAN_PEMILIK",
    evidence: ["README.md"],
    identity: IDENTITY_DEFS,
    notes: "Belum ada berkas LICENSE. Pemilihan lisensi produk adalah keputusan pemilik, bukan worker.",
  };
  const inventory = {
    schema: SCHEMA,
    generator: "scripts/license/inventory.mjs",
    platform,
    sources,
    ownPackages: mergeOwnPackages(ownPackages),
    components,
    assets: assetResult.assets,
    missingAssets: missingResult.entries,
    openness: OPENNESS_DEFS,
    project,
  };
  inventory.summary = summarizeInventory(inventory);
  inventory.problems = [
    ...assetResult.uninventoried.map((path) => `aset terlacak belum diinventaris: ${path}`),
    ...missingResult.problems,
    ...checkOpenness(OPENNESS_DEFS, trackedFiles),
    ...validateInventory(inventory, { trackedFiles }),
  ];
  return inventory;
}

export function checkInventory({ root = ".", snapshotPath = SNAPSHOT_PATH, noticesPath = NOTICES_PATH } = {}) {
  const problems = [];
  const snapshotAbs = join(root, snapshotPath);
  if (!existsSync(snapshotAbs)) return { ok: false, problems: [`snapshot tidak ditemukan: ${snapshotPath}`], summary: null };
  const inventory = readJson(snapshotAbs);
  for (const source of inventory.sources ?? []) {
    const manifestHash = hashIfExists(root, source.manifest);
    const lockHash = hashIfExists(root, source.lockfile);
    if (manifestHash !== source.manifestSha256) problems.push(`manifest berubah: ${source.manifest} (jalankan --write)`);
    if (lockHash !== source.lockfileSha256) problems.push(`lockfile berubah: ${source.lockfile} (jalankan --write)`);
    if (source.ecosystem === "cargo" && existsSync(join(root, source.manifest))) {
      const direct = parseCargoDirect(readFileSync(join(root, source.manifest), "utf8"));
      for (const section of ["dependencies", "buildDependencies", "devDependencies"]) {
        const before = (source.direct?.[section] ?? []).join(",");
        const now = (direct[section] ?? []).join(",");
        if (before !== now) problems.push(`dependensi langsung ${section} berubah pada ${source.manifest}: [${now}] vs snapshot [${before}]`);
      }
    }
    if (source.ecosystem === "npm" && existsSync(join(root, source.manifest))) {
      const direct = parseNpmDirect(readJson(join(root, source.manifest)));
      for (const section of ["dependencies", "devDependencies"]) {
        const before = (source.direct?.[section] ?? []).join(",");
        const now = (direct[section] ?? []).join(",");
        if (before !== now) problems.push(`dependensi ${section} berubah pada ${source.manifest}: [${now}] vs snapshot [${before}]`);
      }
    }
  }
  const trackedFiles = gitTrackedFiles(root);
  const assetFiles = assetFilesFromTracked(trackedFiles);
  const recordedAssets = (inventory.assets ?? []).filter((asset) => asset.present !== false && isAssetPath(asset.path)).map((asset) => asset.path).sort();
  for (const path of assetFiles) if (!recordedAssets.includes(path)) problems.push(`aset terlacak belum diinventaris: ${path}`);
  for (const path of recordedAssets) if (!assetFiles.includes(path)) problems.push(`aset tercatat tidak lagi terlacak: ${path}`);
  const missing = checkMissingAssets(inventory.missingAssets ?? [], { root });
  problems.push(...missing.problems);
  problems.push(...checkOpenness(inventory.openness ?? [], trackedFiles));
  problems.push(...validateInventory(inventory, { trackedFiles }));
  const noticesAbs = join(root, noticesPath);
  if (!existsSync(noticesAbs)) {
    problems.push(`notices tidak ditemukan: ${noticesPath}`);
  } else if (readFileSync(noticesAbs, "utf8").replace(/\r\n/g, "\n") !== renderNotices(inventory)) {
    problems.push(`notices tidak cocok dengan snapshot (jalankan --write): ${noticesPath}`);
  }
  return { ok: problems.length === 0, problems, summary: inventory.summary };
}

export function writeInventory({ root = ".", snapshotPath = SNAPSHOT_PATH, noticesPath = NOTICES_PATH, platform = DEFAULT_PLATFORM } = {}) {
  const inventory = buildInventory({ root, platform });
  const snapshotAbs = join(root, snapshotPath);
  mkdirSync(dirname(snapshotAbs), { recursive: true });
  writeFileSync(snapshotAbs, `${JSON.stringify(inventory, null, 2)}\n`, "utf8");
  writeFileSync(join(root, noticesPath), renderNotices(inventory), "utf8");
  return inventory;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function printSummary(inventory) {
  const summary = inventory.summary ?? summarizeInventory(inventory);
  console.log(`komponen   : ${summary.components} (${Object.entries(summary.byEcosystem).map(([k, v]) => `${k}=${v}`).join(", ")})`);
  console.log(`lisensi    : ${summary.licenseExpressions} ekspresi; atribusi wajib=${summary.attributionRequired}; perlu tindakan=${summary.needsAction}`);
  console.log(`aset       : ${summary.assets}; aset hilang/privat=${summary.missingAssets}`);
}

function main(argv) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h") || args.length === 0) {
    console.log("Pemakaian: node scripts/license/inventory.mjs --write | --check");
    return 0;
  }
  if (args.includes("--write")) {
    const inventory = writeInventory({ root });
    printSummary(inventory);
    if (inventory.problems.length) {
      console.error("MASALAH:");
      for (const problem of inventory.problems) console.error(` - ${problem}`);
      return 1;
    }
    console.log(`tulis: ${SNAPSHOT_PATH}, ${NOTICES_PATH}`);
    return 0;
  }
  if (args.includes("--check")) {
    const result = checkInventory({ root });
    if (result.summary) {
      console.log(`komponen   : ${result.summary.components}`);
      console.log(`perlu tindakan: ${result.summary.needsAction}`);
    }
    if (result.ok) {
      console.log("CHECK OK: snapshot, notices, aset, keterbukaan dan hash sumber konsisten.");
      return 0;
    }
    console.error("CHECK GAGAL:");
    for (const problem of result.problems) console.error(` - ${problem}`);
    return 1;
  }
  console.error("Pilih --write atau --check (lihat --help).");
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv);
}
