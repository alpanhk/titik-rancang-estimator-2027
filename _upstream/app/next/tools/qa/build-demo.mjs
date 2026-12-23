// QA agen 5 — pembangun demo offline untuk bukti browser lokal.
// Sama dengan tools/bundle-demo.mjs (entri & CSS global sama), tetapi esbuild diberi
// loader CSS + outdir sehingga impor CSS panel (CatalogReview.css) tidak mematahkan
// bundel. Dipakai HANYA oleh tools/qa/browser-qa.mjs; bukan jalur rilis produk.
// Pakai: node tools/qa/build-demo.mjs --out <abs demo-qa.html>
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import postcss from "postcss";
import tailwindcss from "@tailwindcss/postcss";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const outPath = resolve(process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : join(nextRoot, "..", "koordinasi", "qa", "demo-qa.html"));
const tmpDir = join(dirname(outPath), ".demo-build-qa");

const esbuildPath = join(nextRoot, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) { console.error("[qa-build] esbuild lokal tidak ditemukan"); process.exit(2); }
const esbuild = await import(pathToFileURL(esbuildPath).href);

const cssPath = join(nextRoot, "src", "app", "globals.css");
const cssResult = await postcss([tailwindcss()]).process(readFileSync(cssPath, "utf8"), { from: cssPath });
const globalsCss = cssResult.css;

rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });
await esbuild.build({
  entryPoints: [join(nextRoot, "tools", "demo-entry.tsx")],
  bundle: true, outdir: tmpDir, entryNames: "app",
  format: "iife", platform: "browser", target: ["es2020"], minify: true, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "@": join(nextRoot, "src") },
  loader: { ".css": "css" },
  logLevel: "warning",
});
const js = readFileSync(join(tmpDir, "app.js"), "utf8");
const panelCss = existsSync(join(tmpDir, "app.css")) ? readFileSync(join(tmpDir, "app.css"), "utf8") : "";
rmSync(tmpDir, { recursive: true, force: true });

const jsSafe = js.replace(/<\/script>/gi, "<\\/script>");
const cssSafe = (globalsCss + "\n" + panelCss).replace(/<\/style>/gi, "<\\/style>");
const html = [
  "<!doctype html>",
  '<html lang="id"><head><meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width,initial-scale=1">',
  "<title>Estimator NEXT | QA agen5 (demo offline)</title>",
  `<!-- Dibangun tools/qa/build-demo.mjs (varian QA atas tools/bundle-demo.mjs dengan loader CSS). Rumus sama: entri tools/demo-entry.tsx. -->`,
  `<style>${cssSafe}</style></head>`,
  `<body><div id="root"></div><script>${jsSafe}<\/script></body></html>`,
  "",
].join("\n");
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, html, "utf8");
console.log(`[qa-build] tulis=${outPath} bytes=${Buffer.byteLength(html)} (panelCss=${panelCss.length} B)`);
