// Uji kontrak penjaga identitas R8: register cocok dengan sumber nyata,
// placeholder ditandai, dan paket komersial menolak placeholder.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  APPROVED_SPLASH_REF,
  MANIFEST_PATH,
  PLACEHOLDER_GRADIENT,
  PLACEHOLDER_MARKER,
  SPLASH_CSS,
  STARTUP_GATE,
  placeholderState,
  scanReleaseDir,
  scanReleaseText,
  sha256,
  verifyManifest,
} from "./identity.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tool = join(root, "scripts", "identity", "identity.mjs");
const cli = (args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });

// Direktori kerja sintetis untuk manifest dan paket rilis.
const work = mkdtempSync(join(tmpdir(), "tr-identity-"));
const pngBytes = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const pngSha = sha256(pngBytes);
const dataUrl = `data:image/png;base64,${pngBytes.toString("base64")}`;

function fixtureRoot(name) {
  const dir = join(work, name);
  mkdirSync(join(dir, dirname(SPLASH_CSS)), { recursive: true });
  mkdirSync(join(dir, dirname(STARTUP_GATE)), { recursive: true });
  writeFileSync(join(dir, "a.txt"), "Titik Rancang\n2027\nid.titikrancang.studio\n", "utf8");
  writeFileSync(join(dir, SPLASH_CSS), `/* PLACEHOLDER */\n.x { background-image: ${PLACEHOLDER_GRADIENT}; }`, "utf8");
  writeFileSync(join(dir, STARTUP_GATE), `<div ${PLACEHOLDER_MARKER}="true" />`, "utf8");
  const manifest = {
    nama: { teramati: [{ nilai: "Titik Rancang", sumber: "a.txt" }] },
    versi: { teramati: [{ nilai: "2027", sumber: "a.txt" }] },
    identifier: { nilai: "id.titikrancang.studio", sumber: "a.txt" },
    aset: {
      loading: {
        berkasPublik: "splash.png",
        sha256Disetujui: pngSha,
        statusPublik: "PLACEHOLDER",
      },
      ikon: { berkas: "icon.ico", status: "TIDAK_ADA" },
    },
    keputusanPemilik: ["uji fixture"],
  };
  const manifestPath = join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
  return { dir, manifest, manifestPath };
}

test("IDENTITY-01: register identitas repo nyata konsisten dan placeholder ditandai", () => {
  const manifest = JSON.parse(readFileSync(join(root, MANIFEST_PATH), "utf8"));
  const result = verifyManifest(manifest, root);
  assert.equal(result.ok, true, result.problems.join("\n"));
});

test("IDENTITY-02: placeholderState membedakan gradasi placeholder dan aset resmi", () => {
  assert.deepEqual(placeholderState(`.x{background-image:${PLACEHOLDER_GRADIENT}}`), {
    gradient: true,
    approvedRef: false,
    marked: false,
  });
  const asli = placeholderState(`.x{background-image:${APPROVED_SPLASH_REF}}`);
  assert.equal(asli.gradient, false);
  assert.equal(asli.approvedRef, true);
});

test("IDENTITY-03: scanReleaseText menolak penanda + gradasi dan mengenali PNG resmi", () => {
  const bad = scanReleaseText(`<div ${PLACEHOLDER_MARKER}="true"></div><style>.x{background-image:${PLACEHOLDER_GRADIENT}}</style>`, pngSha);
  assert.equal(bad.problems.length, 2);
  assert.equal(bad.approvedHits, 0);

  const good = scanReleaseText(`<style>.es-art{background-image:url("${dataUrl}")}</style>`, pngSha);
  assert.deepEqual(good.problems, []);
  assert.equal(good.approvedHits, 1);

  const other = scanReleaseText(`<style>.x{background-image:url("data:image/png;base64,AAAA")}</style>`, pngSha);
  assert.equal(other.approvedHits, 0, "PNG lain tidak dihitung sebagai aset resmi");
});

test("IDENTITY-04: scanReleaseDir menolak paket placeholder dan menerima paket dengan aset resmi", () => {
  const badDir = join(work, "rilis-buruk");
  mkdirSync(badDir, { recursive: true });
  writeFileSync(join(badDir, "app.js"), `const m = "${PLACEHOLDER_MARKER}";`, "utf8");
  writeFileSync(join(badDir, "app.css"), `.x{background-image:${PLACEHOLDER_GRADIENT}}`, "utf8");
  const bad = scanReleaseDir(badDir, pngSha);
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.some((p) => p.includes(PLACEHOLDER_MARKER)));

  const goodDir = join(work, "rilis-baik");
  mkdirSync(goodDir, { recursive: true });
  writeFileSync(join(goodDir, "app.css"), `.x{background-image:url("${dataUrl}")}`, "utf8");
  writeFileSync(join(goodDir, "app.js"), "console.log('siap')", "utf8");
  const good = scanReleaseDir(goodDir, pngSha);
  assert.equal(good.ok, true, good.problems.join("\n"));
  assert.equal(good.approvedHits, 1);

  assert.equal(scanReleaseDir(join(work, "tidak-ada"), pngSha).ok, false);
});

test("IDENTITY-05: verifyManifest menolak drift nama, aset tak sah, dan placeholder tanpa penanda", () => {
  const { dir, manifest } = fixtureRoot("register");
  assert.equal(verifyManifest(manifest, dir).ok, true, verifyManifest(manifest, dir).problems.join("\n"));

  const drift = structuredClone(manifest);
  drift.nama.teramati[0].nilai = "Nama Yang Tidak Ada";
  const driftResult = verifyManifest(drift, dir);
  assert.equal(driftResult.ok, false);
  assert.ok(driftResult.problems.some((p) => p.includes("tidak ditemukan")));

  writeFileSync(join(dir, "splash.png"), Buffer.from("bukan aset resmi"));
  const wrongAsset = verifyManifest(manifest, dir);
  assert.equal(wrongAsset.ok, false);
  assert.ok(wrongAsset.problems.some((p) => p.includes("PNG splash tidak sah")));

  const { dir: dir2, manifest: manifest2 } = fixtureRoot("tanpa-penanda");
  writeFileSync(join(dir2, STARTUP_GATE), "<div />", "utf8");
  const unmarked = verifyManifest(manifest2, dir2);
  assert.equal(unmarked.ok, false);
  assert.ok(unmarked.problems.some((p) => p.includes("wajib menandai placeholder")));
});

test("IDENTITY-06: CLI --check lulus di repo dan --release menolak placeholder", () => {
  const check = cli([]);
  assert.equal(check.status, 0, check.stderr);

  const badDir = join(work, "cli-buruk");
  mkdirSync(badDir, { recursive: true });
  writeFileSync(join(badDir, "app.js"), `"${PLACEHOLDER_MARKER}"`, "utf8");
  const rejected = cli(["--release", badDir]);
  assert.equal(rejected.status, 1);

  const goodDir = join(work, "cli-baik");
  mkdirSync(goodDir, { recursive: true });
  writeFileSync(join(goodDir, "app.css"), `.x{background-image:url("${dataUrl}")}`, "utf8");
  const { manifestPath } = fixtureRoot("manifest-cli");
  const accepted = cli(["--release", goodDir, "--manifest", manifestPath]);
  assert.equal(accepted.status, 0, accepted.stderr);
});
