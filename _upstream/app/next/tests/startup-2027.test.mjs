// Uji startup Estimator 2027: aset asli, CSS ter-scope, progres nyata per unit,
// kegagalan + retry, StrictMode/start ganda, dan bundel split offline di demo-test.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import postcss from "postcss";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(nextRoot, "..");
const startupDir = join(nextRoot, "src", "startup");
const asliDir = join(repoRoot, "koordinasi", "mandat", "loading-2027", "asli");
const pngSha = "e288dc9ef8128c7d08583584d140ec67801af4766ba23d6d0b3a00165c984360";

const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
const workDir = mkdtempSync(join(tmpdir(), "tr-startup-2027-"));
const unitsBundle = join(workDir, "units.mjs");
await esbuild.build({
  entryPoints: [join(startupDir, "units.ts")],
  outfile: unitsBundle,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
});
const startupUnits = await import(pathToFileURL(unitsBundle).href);

const read = (path) => readFileSync(path, "utf8");
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function selectorsOf(css) {
  const root = postcss.parse(css);
  const selectors = [];
  root.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes/i.test(rule.parent.name)) return;
    for (const selector of rule.selectors) selectors.push(selector.trim());
  });
  return selectors;
}

test("STARTUP-2027-01: PNG identik dengan asli, 1568x1003, SHA-256 mandat", () => {
  const copied = readFileSync(join(startupDir, "assets", "estimator-2027.png"));
  const original = readFileSync(join(asliDir, "assets", "estimator-2027.png"));
  assert.ok(copied.equals(original), "PNG startup harus salinan identik berkas asli");
  assert.equal(sha256(copied), pngSha);
  assert.equal(copied.readUInt32BE(16), 1568);
  assert.equal(copied.readUInt32BE(20), 1003);
});

test("STARTUP-2027-02: komponen dan CSS splash adalah salinan persis asli", () => {
  for (const name of ["EstimatorSplash.tsx", "EstimatorSplash.css"]) {
    assert.ok(
      readFileSync(join(startupDir, name)).equals(readFileSync(join(asliDir, name))),
      `${name} harus salinan identik dari koordinasi/mandat/loading-2027/asli/`,
    );
  }
});

test("STARTUP-2027-03: CSS splash ter-scope tanpa selektor bocor", () => {
  const selectors = selectorsOf(read(join(startupDir, "EstimatorSplash.css")));
  assert.ok(selectors.length > 20);
  for (const selector of selectors) {
    assert.match(selector, /^\.(?:estimator-splash|es-)/, `selektor splash bocor: ${selector}`);
  }
});

test("STARTUP-2027-04: CSS gerbang ter-scope ke .tr-startup", () => {
  const selectors = selectorsOf(read(join(startupDir, "StartupGate.css")));
  assert.ok(selectors.length > 0);
  for (const selector of selectors) {
    assert.match(selector, /^\.tr-startup/, `selektor gerbang bocor: ${selector}`);
  }
});

test("STARTUP-2027-05: splash utuh di layar desktop (tidak terpotong)", () => {
  const css = read(join(startupDir, "EstimatorSplash.css"));
  assert.match(css, /aspect-ratio:\s*1568\s*\/\s*1003/);
  assert.match(css, /width:\s*min\(100vw,\s*156\.331(?:vh|dvh)\)/);
  const fits = (vw, vh) => {
    const width = Math.min(vw, vh * (1568 / 1003));
    const height = width * (1003 / 1568);
    return width <= vw + 1e-6 && height <= vh + 1e-6;
  };
  for (const [vw, vh] of [[1366, 768], [1920, 1080], [1310, 840], [1280, 720], [970, 640]]) {
    assert.ok(fits(vw, vh), `splash terpotong pada ${vw}x${vh}`);
  }
});

test("STARTUP-2027-06: persen hanya dari unit selesai; tiap milestone disinkronkan; 100 terakhir", async () => {
  const painted = [];
  const done = [];
  const list = ["satu", "dua", "tiga", "empat", "lima"].map((label, index) => ({
    id: label,
    label,
    run: () => {
      done.push(label);
      assert.ok(runner.getSnapshot().percent < 100, "100 tidak boleh muncul sebelum unit terakhir");
      return Promise.resolve(index);
    },
  }));
  const runner = startupUnits.createStartupRunner(list, {
    beforeUnit: () => {
      painted.push(runner.getSnapshot().percent);
    },
  });
  const snapshot = await runner.start();
  assert.deepEqual(done, ["satu", "dua", "tiga", "empat", "lima"]);
  // Setiap milestone (0..80) mendapat frame sebelum unit berikutnya; 100 baru setelah semua unit.
  assert.deepEqual(painted, [0, 20, 40, 60, 80]);
  assert.equal(snapshot.phase, "ready");
  assert.equal(snapshot.percent, 100);
});

test("STARTUP-2027-07: total tidak diketahui tetap indeterminate", async () => {
  const runner = startupUnits.createStartupRunner(
    [{ id: "a", label: "A", run: () => Promise.resolve() }],
    { total: null },
  );
  assert.equal(runner.getSnapshot().percent, null);
  await runner.start();
  assert.equal(runner.getSnapshot().percent, null);
});

test("STARTUP-2027-08: gagal berhenti di unit gagal; retry melanjutkan tanpa mengulang unit selesai", async () => {
  let runsA = 0;
  let runsB = 0;
  let runsC = 0;
  let fail = true;
  const runner = startupUnits.createStartupRunner([
    { id: "a", label: "A", run: () => { runsA += 1; } },
    { id: "b", label: "B", run: () => { runsB += 1; if (fail) throw new Error("b jebol"); } },
    { id: "c", label: "C", run: () => { runsC += 1; } },
  ]);
  const failed = await runner.start();
  assert.equal(failed.phase, "failed");
  assert.equal(failed.completed, 1);
  assert.equal(failed.percent, 33);
  assert.match(failed.error, /b jebol/);
  assert.equal(runsA, 1);
  assert.equal(runsB, 1);
  assert.equal(runsC, 0);

  fail = false;
  const recovered = await runner.retry();
  assert.equal(recovered.phase, "ready");
  assert.equal(recovered.percent, 100);
  assert.equal(runsA, 1, "unit yang sudah selesai tidak diulang");
  assert.equal(runsB, 2);
  assert.equal(runsC, 1);
});

test("STARTUP-2027-08b: gagal pada unit terakhir (frame 80) lalu retry berhasil", async () => {
  let runs = 0;
  let failLast = true;
  const runner = startupUnits.createStartupRunner([
    { id: "satu", label: "Satu", run: () => { runs += 1; } },
    { id: "dua", label: "Dua", run: () => { runs += 1; } },
    { id: "tiga", label: "Tiga", run: () => { runs += 1; } },
    { id: "empat", label: "Empat", run: () => { runs += 1; } },
    {
      id: "frame",
      label: "Frame",
      run: () => {
        runs += 1;
        if (failLast) throw new Error("frame belum siap");
      },
    },
  ]);
  const failed = await runner.start();
  assert.equal(failed.phase, "failed");
  assert.equal(failed.percent, 80, "kegagalan frame terjadi pada 80");
  assert.equal(runs, 5);

  failLast = false;
  const recovered = await runner.retry();
  assert.equal(recovered.phase, "ready");
  assert.equal(recovered.percent, 100);
  assert.equal(runs, 6, "hanya unit frame yang diulang");
});

test("STARTUP-2027-09: StrictMode/start ganda memakai janji dan kerja yang sama", async () => {
  let runs = 0;
  const runner = startupUnits.createStartupRunner([
    {
      id: "a",
      label: "A",
      run: async () => {
        runs += 1;
        await Promise.resolve();
      },
    },
  ]);
  const first = runner.start();
  const second = runner.start();
  assert.equal(first, second);
  await first;
  assert.equal(runs, 1);
});

test("STARTUP-2027-10: entry & sumber startup memakai urutan nyata tanpa timer/ping", () => {
  const gate = read(join(startupDir, "StartupGate.tsx"));
  const unitsSource = read(join(startupDir, "units.ts"));
  const masterAt = gate.indexOf('import("@/data/master")');
  const projectAt = gate.indexOf('import("@/state/project")');
  const shellAt = gate.indexOf('import("@/shell/AppShell")');
  assert.ok(masterAt >= 0, "import master harus ada");
  assert.ok(projectAt > masterAt, "project dimuat setelah master");
  assert.ok(shellAt > projectAt, "shell dimuat setelah project");
  assert.doesNotMatch(gate, /desktopPing|next_ping/);
  assert.doesNotMatch(gate, /setInterval/);
  assert.doesNotMatch(unitsSource, /setInterval|setTimeout/);
  assert.doesNotMatch(unitsSource, /percent\s*(?:\+=|=)\s*\d/);
  for (const entry of [join(nextRoot, "tools", "demo-entry.tsx"), join(nextRoot, "src", "app", "page.tsx")]) {
    const source = read(entry);
    assert.match(source, /@\/startup/, `${entry} harus memakai modul startup bersama`);
    assert.match(source, /StartupGate/, `${entry} harus merender StartupGate`);
  }
});

test("STARTUP-2027-11: build split hanya di demo-test; PNG dataurl; CSP tanpa inline script", async () => {
  const { buildDesktopSplit } = await import(pathToFileURL(join(nextRoot, "tools", "bundle-demo.mjs")).href);
  const outDir = join(repoRoot, "koordinasi", "mandat", "loading-2027", "demo-test", "startup-2027-split");
  await buildDesktopSplit(outDir, { clean: false });
  const html = read(join(outDir, "index.html"));
  const css = read(join(outDir, "app.css"));
  const js = read(join(outDir, "app.js"));

  assert.ok(html.includes('<script src="./app.js" defer></script>'));
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, "split tidak boleh memakai inline script (CSP script-src 'self')");
  for (const blob of [html, css, js]) {
    assert.equal((blob.match(/(?:src|href)\s*=\s*"https?:\/\//gi) || []).length, 0);
    assert.equal((blob.match(/_next\//g) || []).length, 0);
  }
  assert.match(css, /\.estimator-splash/);
  assert.match(css, /\.tr-startup/);
  assert.match(js, /Memuat data master/);
  const embedded = /data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(css);
  assert.ok(embedded, "PNG harus tertanam sebagai data URL pada app.css");
  assert.equal(sha256(Buffer.from(embedded[1], "base64")), pngSha);
});
