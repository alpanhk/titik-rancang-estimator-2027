// QA agen 5 (P2) — runtime SEMUA jenis laporan Dokumen60 (panel Parameter Laporan
// [data-rep]) pada bundel resmi, benih bersih QA. Klasifikasi per jenis:
// rendered | needs-data (butuh data/ditahan) | failed (paper kosong tanpa keterangan).
// Bukti: koordinasi/qa/p2/p2-dokumen60.json + tangkapan daftar gagal.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const outDir = resolve(nextRoot, "..", "koordinasi", "qa", "p2");
mkdirSync(outDir, { recursive: true });
const results = [];
const check = (id, pass, detail) => { results.push({ id, pass: !!pass, detail: String(detail).slice(0, 600) }); console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 170)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const demoHtml = join(outDir, "demo-p2.html");
rmSync(demoHtml, { force: true });
{
  const b = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  if (b.status !== 0) {
    const firstErr = ((b.stdout || "") + (b.stderr || "")).split("\n").find((l) => l.includes("ERROR")) || "build gagal";
    check("BD1-bundle-resmi", false, `bundel resmi gagal: ${firstErr.trim().slice(0, 200)} — memakai builder QA`);
    spawnSync(process.execPath, [join(here, "build-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  }
}
if (!existsSync(demoHtml)) { check("D0-demo", false, "demo tidak dapat dibangun"); finish(2); }
const edgeExe = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));
if (!edgeExe) { check("D0-edge", false, "Edge tidak ditemukan"); finish(2); }

const seedProject = {
  id: "QA-P2D", hasModel: false,
  info: { name: "Proyek QA P2 Laporan", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA agen5", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
  items: [
    { id: "g1", level: 0, type: "group", name: "BAB QA" },
    { id: "row-A", level: 1, type: "item", name: "Pekerjaan QA A", unit: "m2", qty: 10, ahsp: "SYN-A", el: { cat: "Kolom", type: "Beton", level: "L1" } },
    { id: "row-B", level: 1, type: "item", name: "Pekerjaan QA B", unit: "m2", qty: 10, ahsp: "SYN-A" },
    { id: "row-C", level: 1, type: "item", name: "Pekerjaan QA langsung", unit: "m2", qty: 2, price: 75000 },
  ],
  customResources: [
    { id: "SYN-M", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 3000 },
    { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
  ],
  customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", overhead: 0, comps: [["SYN-M", 3], ["SYN-L", 0.25]] }],
  notes: {}, sched: { g1: { start: 0, dur: 4 } }, prog: { g1: 50 }, act: {},
  priceOv: { "SYN-M": 3500 },
  commercial: {
    retentionPct: 5, downPaymentPct: 0,
    opname: [{ id: "OP1", week: 2, activityId: "g1", pct: 50, note: "QA P2" }],
    actualEntries: [{ id: "AC1", week: 2, activityId: "g1", category: "actual", amount: 190000, note: "QA P2" }],
    terms: [{ id: "T1", name: "Termin 1", week: 2, gross: 380000, retention: 19000, downPayment: 0, previous: 0, net: 361000 }],
    payments: [{ id: "PY1", week: 3, termId: "T1", amount: 361000, note: "QA P2" }],
  },
  bim: { source: "simulated", revision: 1, elements: [{ id: 1, cat: "Kolom", type: "Beton", level: "L1", mark: "K1", x: 0, y: 0, z: 0, dx: 1, dy: 1, dz: 3, b: 0.4, h: 0.4, len: 3 }] },
};
const seedState = { projects: { "QA-P2D": seedProject }, order: ["QA-P2D"], activeId: "QA-P2D", dirty: {}, savedAt: { "QA-P2D": 1700000000000 }, log: [] };
const installerSrc = 'try{if(!localStorage.getItem("qa-p2d-seeded")){localStorage.setItem("tr.project.v1",' + JSON.stringify(JSON.stringify(seedState)) + ');localStorage.setItem("qa-p2d-seeded","1");}}catch(e){}';

const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const profileDir = join(outDir, "edge-profile-dokumen60");
rmSync(profileDir, { recursive: true, force: true });
const child = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"], { windowsHide: true, stdio: "ignore" });

let client;
const ev = async (expr) => {
  const r = await client.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate gagal");
  return r.result?.value;
};
const poll = async (expr, timeout = 20000, label = "") => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch { /* navigasi */ } await sleep(200); }
  if (label) console.log(`[p2-dok60] poll timeout: ${label}`);
  return false;
};
async function shot(name) { const s = await client.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(outDir, name), Buffer.from(s.data, "base64")); }

const perReport = [];
try {
  const wsUrl = await (async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl); if (p) return p.webSocketDebuggerUrl; } catch { /* tunggu */ }
      await sleep(250);
    }
    throw new Error("target CDP tidak muncul");
  })();
  const ws = new WebSocket(wsUrl);
  const pending = new Map(); let seq = 0;
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); } });
  client = { ws, send(method, params = {}) { return new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error("timeout " + method)); } }, 30000); }); } };
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
  await client.send("Page.enable"); await client.send("Runtime.enable");
  await client.send("Page.addScriptToEvaluateOnNewDocument", { source: installerSrc });
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await client.send("Page.navigate", { url: pathToFileURL(demoHtml).href });
  const mounted = await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "app benih");
  check("D0-app", mounted, "benih QA P2 laporan termuat");
  // buka Pratinjau Laporan (Ctrl+P pertama) lalu Parameter Laporan via palet
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await poll(`!!document.querySelector('.paper')`, 20000, "paper awal");
  await ev(`document.querySelector('[data-act="palette"], .tb-search')?.click()`);
  await sleep(300);
  await ev(`(()=>{const el=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('Ketik nama'));if(!el)return;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,'Parameter Laporan');el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
  await sleep(600);
  await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Parameter Laporan'));b&&b.click();})()`);
  await sleep(800);
  const reps = await ev(`[...document.querySelectorAll('[data-rep]')].map(b=>b.dataset.rep)`);
  check("D1-jenis-terdaftar", Array.isArray(reps) && reps.length >= 60, `jumlah jenis laporan=${(reps || []).length} (harap >=60: RAB+Dokumen60)`);
  let prevHead = "";
  for (const rep of reps || []) {
    await ev(`document.querySelector('[data-rep="${rep}"]')?.click()`);
    await sleep(550);
    const info = await ev(`(()=>{const p=document.querySelector('.paper');const t=p?p.textContent||'':'';return {len:t.length,head:t.replace(/\\s+/g,' ').slice(0,60),rp:t.includes('Rp'),adaAngka:/[0-9]/.test(t),blokir:/ditahan|Belum ada|tidak tersedia|kosong|belum tersedia/i.test(t)};})()`);
    let cls = "rendered";
    if (!info || info.len < 80) cls = info && info.blokir ? "needs-data" : "failed";
    else if (info.blokir && info.len < 250) cls = "needs-data";
    else if (!info.rp && !info.adaAngka) cls = "failed";
    const stale = info && prevHead && info.head === prevHead && rep !== reps[0];
    if (stale && cls === "rendered") cls = "needs-data";
    if (info) prevHead = info.head;
    perReport.push({ rep, cls, ...info });
    if (cls === "failed") await shot(`dok60-gagal-${rep}.png`);
  }
  const failed = perReport.filter((r) => r.cls === "failed");
  const needs = perReport.filter((r) => r.cls === "needs-data");
  check("D2-tanpa-render-gagal", failed.length === 0, `gagal=${JSON.stringify(failed.map((f) => f.rep))} butuh-data=${needs.length} jenis=${needs.map((n) => n.rep).join(",")}`);
  check("D3-render-mayoritas", perReport.filter((r) => r.cls === "rendered").length >= Math.floor((perReport.length || 0) * 0.6), `render=${perReport.filter((r) => r.cls === "rendered").length}/${perReport.length}`);
} catch (e) {
  check("D-sistem", false, e.message);
} finally {
  try { client?.ws?.close(); } catch { /* abaikan */ }
  try { child.kill(); } catch { /* abaikan */ }
  await sleep(800);
  for (let i = 0; i < 6; i++) { try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; } catch { await sleep(600); } }
  try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
}
finish(results.some((r) => !r.pass) ? 1 : 0);

function finish(code) {
  const report = { tool: "next/tools/qa/p2-dokumen60.mjs", generatedAt: new Date().toISOString(), node: process.version, browser: edgeExe, counts: { total: perReport.length, rendered: perReport.filter((r) => r.cls === "rendered").length, needsData: perReport.filter((r) => r.cls === "needs-data").map((r) => r.rep), failed: perReport.filter((r) => r.cls === "failed").map((r) => r.rep) }, perReport, summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length }, checks: results };
  writeFileSync(join(outDir, "p2-dokumen60.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[p2-dok60] ringkasan pass=${report.summary.pass}/${report.summary.total} jenis=${report.counts.total} gagal=${JSON.stringify(report.counts.failed)}`);
  process.exit(code);
}
