// Bundler HTML offline mandiri untuk Titik Rancang Estimator NEXT.
// esbuild membundel AppShell (IIFE, minify) + PostCSS/Tailwind mengompilasi globals.css.
// Dependensi (esbuild) wajib berasal dari next/node_modules lokal (tanpa fallback folder luar repo).
//
// Mode pemakaian:
//   1. Demo browser satu berkas (default, file://):
//      node tools/bundle-demo.mjs [--out Demo-Next.html] [--smoke] [--screenshot <path.png>]
//   2. Payload shell desktop Tauri (split, tanpa inline <script> agar lolos CSP ketat `script-src 'self'`):
//      node tools/bundle-demo.mjs --split --out-dir dist-desktop
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function requireLocalPkg(pkg, sub) {
  const p = join(root, "node_modules", pkg, sub);
  return existsSync(p) ? p : null;
}

export async function compileOfflineAssets() {
  const esbuildPath = requireLocalPkg("esbuild", join("lib", "main.js"));
  const esbuildPkgPath = requireLocalPkg("esbuild", "package.json");
  if (!esbuildPath || !esbuildPkgPath) {
    console.error("[bundle] esbuild tidak ditemukan di next/node_modules lokal. Jalankan `npm ci` di dalam folder next/.");
    process.exit(2);
  }
  const esbuild = await import(pathToFileURL(esbuildPath).href);
  const esbuildPkg = JSON.parse(readFileSync(esbuildPkgPath, "utf8"));

  const cssPath = join(root, "src", "app", "globals.css");
  const cssResult = await postcss([tailwindcss()]).process(readFileSync(cssPath, "utf8"), { from: cssPath });
  const css = cssResult.css;

  const built = await esbuild.build({
    entryPoints: [join(root, "tools", "demo-entry.tsx")],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["es2020"],
    minify: true,
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: { "@": join(root, "src") },
    // Splash 2027 mengimpor PNG lewat CSS komponen; dataurl menjaga bundel offline
    // tetap satu berkas (split: app.css mandiri, demo: HTML inline).
    loader: { ".png": "dataurl" },
    // outfile virtual (write:false): wajib agar esbuild boleh mengeluarkan CSS hasil
    // impor JS (mis. panels/CatalogReview.css) sebagai outputFile .css — tanpa ini
    // build gagal "Cannot import ... .css into a JavaScript file without an output path".
    outfile: join(root, "dist-desktop", "app.js"),
    logLevel: "warning",
  });
  const jsFile = built.outputFiles.find((f) => f.path.endsWith(".js")) ?? built.outputFiles[0];
  if (!jsFile) throw new Error("esbuild tidak menghasilkan berkas JS.");
  // CSS dari graf JS (panel) ikut digabung setelah globals hasil PostCSS — tidak dibuang.
  const bundledCss = built.outputFiles.filter((f) => f.path.endsWith(".css")).map((f) => f.text).join("\n");
  const allCss = [css, bundledCss].filter((s) => s && s.trim()).join("\n");
  return { esbuildVersion: esbuildPkg.version, css: allCss, js: jsFile.text };
}

function assertOfflineClean(tag, texts) {
  let externalRefs = 0;
  let nextRefs = 0;
  for (const t of texts) {
    externalRefs += (t.match(/(?:src|href)\s*=\s*"https?:\/\//gi) || []).length;
    nextRefs += (t.match(/_next\//g) || []).length;
  }
  console.log(`[${tag}] referensi eksternal src/href http=${externalRefs}, _next/=${nextRefs} (harus 0/0 untuk offline penuh)`);
  if (externalRefs || nextRefs) {
    console.error(`[${tag}] GAGAL: masih ada referensi eksternal — belum offline murni.`);
    process.exit(3);
  }
}

export async function buildDesktopSplit(outDir, options = {}) {
  const absDir = resolve(outDir);
  const { esbuildVersion, css, js } = await compileOfflineAssets();
  // Produksi membersihkan target lama; uji terisolasi boleh memakai clean:false
  // agar tidak menjalankan penghapusan apa pun.
  if (options.clean !== false) rmSync(absDir, { recursive: true, force: true });
  mkdirSync(absDir, { recursive: true });
  const html = [
    "<!doctype html>",
    '<html lang="id"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>Titik Rancang Estimator NEXT</title>",
    `<!-- Dibangkitkan tools/bundle-demo.mjs --split (esbuild ${esbuildVersion}) — payload offline shell desktop Tauri, tanpa inline script/server. -->`,
    '<link rel="stylesheet" href="./app.css">',
    "</head>",
    '<body><div id="root"></div><script src="./app.js" defer></script></body></html>',
    "",
  ].join("\n");
  writeFileSync(join(absDir, "app.css"), css, "utf8");
  writeFileSync(join(absDir, "app.js"), js, "utf8");
  writeFileSync(join(absDir, "index.html"), html, "utf8");
  const totalBytes = Buffer.byteLength(html) + Buffer.byteLength(css) + Buffer.byteLength(js);
  console.log(`[bundle:desktop] esbuild=${esbuildVersion} sumber=node_modules lokal`);
  console.log(`[bundle:desktop] tulis=${absDir} (index.html=${Buffer.byteLength(html)}, app.css=${Buffer.byteLength(css)}, app.js=${Buffer.byteLength(js)}, total=${totalBytes} B)`);
  assertOfflineClean("bundle:desktop", [html, css, js]);
}

async function runCli() {
  const args = process.argv.slice(2);
  const opt = (name, dflt) => {
    const i = args.indexOf(name);
    return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
  };
  if (args.includes("--split")) {
    await buildDesktopSplit(opt("--out-dir", join(root, "dist-desktop")));
    return;
  }

  const outPath = resolve(opt("--out", join(root, "Demo-Next.html")));
  const smoke = args.includes("--smoke");
  const screenshot = opt("--screenshot", join(tmpdir(), "estimator-next-demo.png"));

  const { esbuildVersion, css, js } = await compileOfflineAssets();
  const jsSafe = js.replace(/<\/script>/gi, "<\\/script>");
  const cssSafe = css.replace(/<\/style>/gi, "<\\/style>");

  const html = [
    "<!doctype html>",
    '<html lang="id"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    "<title>Estimator NEXT | Simulasi lokal</title>",
    "<!-- Dibangkitkan tools/bundle-demo.mjs (esbuild " + esbuildVersion + ") — satu berkas offline, tanpa server/database. Data contoh bersifat simulasi. -->",
    `<style>${cssSafe}</style></head>`,
    `<body><div id="root"></div><script>${jsSafe}<\/script></body></html>`,
  ].join("\n");
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, "utf8");

  console.log(`[bundle:demo] esbuild=${esbuildVersion} sumber=node_modules lokal`);
  console.log(`[bundle:demo] tulis=${outPath} bytes=${Buffer.byteLength(html)} (css=${Buffer.byteLength(css)}, js=${Buffer.byteLength(js)})`);
  assertOfflineClean("bundle:demo", [html]);

  if (smoke) {
    let chromium = null;
    const candidates = [
      process.env.PW_PATH,
      join(root, "node_modules", "playwright-core"),
    ].filter(Boolean);
    for (const c of candidates) {
      if (!existsSync(c)) continue;
      try {
        const entry = existsSync(join(c, "index.mjs")) ? join(c, "index.mjs") : c;
        const m = await import(pathToFileURL(entry).href);
        chromium = m.chromium ?? m.default?.chromium;
        if (chromium) break;
      } catch { /* coba kandidat berikutnya */ }
    }
    if (!chromium) {
      console.error("[bundle:demo:smoke] playwright-core tidak ditemukan (setel PW_PATH atau pasang lokal). Smoke dilewati.");
      process.exit(0);
    }
    const exeCandidates = [
      process.env.EXEC_PATH,
      process.env.PW_EXECUTABLE,
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ].filter(Boolean);
    const executablePath = exeCandidates.find((p) => existsSync(p)) || undefined;
    const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.goto(pathToFileURL(outPath).href);
    await page.waitForSelector(".app", { timeout: 20000 });
    await page.screenshot({ path: screenshot });
    const total = await page.locator('[data-sb="total"] b').innerText().catch(() => "(tidak terbaca)");
    await browser.close();
    console.log(`[bundle:demo:smoke] PASS file:// termuat (.app terlihat), total statusbar=${total}, console errors=${errors.length}, screenshot=${screenshot}`);
    if (errors.length) { console.error(errors.join("\n")); process.exit(4); }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runCli();
}
