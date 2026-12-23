// QA agen 5 (P1) — PDF fisik skenario identik pilot: baseline 352000 & manual 385000.
// Edge lokal profil terpisah per skenario pada bundel resmi; benih proyek sintetis
// pilot.json (tarif AHSP 10% sekali). Cetak lewat jalur aplikasi (Ctrl+P -> pratinjau
// laporan -> Page.printToPDF media print), angka PDF divalidasi PyMuPDF. Bukti Edge,
// BUKAN shell (shell.json agen 4 belum ada saat skrip ini ditulis).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const outDir = resolve(nextRoot, "..", "koordinasi", "qa", "p1");
mkdirSync(outDir, { recursive: true });
const results = [];
const check = (id, pass, detail) => { results.push({ id, pass: !!pass, detail: String(detail).slice(0, 500) }); console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 170)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const demoHtml = join(outDir, "demo-p1.html");
rmSync(demoHtml, { force: true });
{
  const b = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  if (b.status !== 0) {
    const firstErr = ((b.stdout || "") + (b.stderr || "")).split("\n").find((l) => l.includes("ERROR")) || "build gagal";
    check("BD1-bundle-resmi", false, `bundel resmi gagal: ${firstErr.trim().slice(0, 200)} — memakai builder QA`);
    spawnSync(process.execPath, [join(here, "build-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  }
}
if (!existsSync(demoHtml)) { check("N0-demo", false, "demo tidak dapat dibangun"); finish(2); }
const edgeExe = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));
if (!edgeExe) { check("N0-edge", false, "Edge tidak ditemukan"); finish(2); }

function seedStateFor(manual) {
  const seedProject = {
    id: "QA-P1N", hasModel: false,
    info: { name: "Uji Paritas QA P1", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA agen5", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
    items: [{ id: "row-A", type: "item", level: 0, name: "Lapisan Uji", unit: "m2", qty: 10, ahsp: "SYN-A" }],
    customResources: [
      { id: "SYN-M", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 4000 },
      { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", overhead: 10, comps: [["SYN-M", 3], ["SYN-L", 0.25]] }],
    notes: {}, sched: {}, prog: {}, act: {},
    ...(manual ? { priceOv: { "SYN-M": 5000 } } : {}),
  };
  return { projects: { "QA-P1N": seedProject }, order: ["QA-P1N"], activeId: "QA-P1N", dirty: {}, savedAt: { "QA-P1N": 1700000000000 }, log: [] };
}

async function scenario(tag, expected, manual) {
  const uiId = manual ? "N2-ui-385000" : "N1-ui-352000";
  const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
  const profileDir = join(outDir, `edge-profile-${tag}`);
  rmSync(profileDir, { recursive: true, force: true });
  const child = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"], { windowsHide: true, stdio: "ignore" });
  let ws = null;
  const pending = new Map(); let seq = 0;
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error("timeout " + method)); } }, 30000); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate gagal");
    return r.result?.value;
  };
  const poll = async (expr, timeout = 20000, label = "") => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch { /* navigasi */ } await sleep(200); }
    if (label) console.log(`[p1-native] poll timeout: ${label}`);
    return false;
  };
  const FOOT = `(()=>{const els=[...document.querySelectorAll('.rab-foot span')];const j=els.find(e=>e.textContent.startsWith('Jumlah'));return j?j.textContent.replace(/[^0-9]/g,''):''})()`;
  try {
    const url = await (async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 30000) {
        try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl); if (p) return p.webSocketDebuggerUrl; } catch { /* tunggu */ }
        await sleep(250);
      }
      throw new Error("target CDP tidak muncul");
    })();
    ws = new WebSocket(url);
    ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); } });
    await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
    await send("Page.enable"); await send("Runtime.enable");
    const installerSrc = 'try{if(!localStorage.getItem("qa-p1n-seeded")){localStorage.setItem("tr.project.v1",' + JSON.stringify(JSON.stringify(seedStateFor(manual))) + ');localStorage.setItem("qa-p1n-seeded","1");}}catch(e){}';
    await send("Page.addScriptToEvaluateOnNewDocument", { source: installerSrc });
    await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: pathToFileURL(demoHtml).href });
    const mounted = await poll(`!!document.querySelector('.app')`, 60000, "app " + tag);
    const footOk = mounted && await (async () => { const t0 = Date.now(); while (Date.now() - t0 < 30000) { if ((await ev(FOOT)) === String(expected)) return true; await sleep(250); } return false; })();
    check(uiId, footOk, `Jumlah UI ${expected} (manual=${manual})`);
    await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}))`);
    const paperOk = await poll(`!!document.querySelector('.paper')`, 20000, "paper " + tag);
    const paperText = paperOk ? String(await ev(`document.querySelector('.paper')?.textContent||''`)) : "";
    check(`N-${expected}-paper`, paperOk && paperText.replace(/[^0-9]/g, "").includes(String(expected)), `paper=${paperOk} angka ${expected} cocok=${paperText.replace(/[^0-9]/g, "").includes(String(expected))}`);
    if (!paperOk) return;
    await send("Emulation.setEmulatedMedia", { media: "print" });
    await sleep(350);
    try {
      const pdf = await send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
      const buf = Buffer.from(pdf.data, "base64");
      const pdfPath = join(outDir, `pdf-${expected}.pdf`);
      writeFileSync(pdfPath, buf);
      const ex = spawnSync("py", [join(here, "pdf-extract.py"), pdfPath, String(expected)], { encoding: "utf8" });
      const okNum = (ex.stdout || "").includes(`digits${expected}=true`);
      check(`N-${expected}-pdf`, buf.length > 2000 && okNum, `ukuran=${buf.length}B angka=${okNum} ekstrak=${(ex.stdout || "").split("\n").slice(0, 3).join(" ")} berkas=pdf-${expected}.pdf (Edge, bukan shell)`);
    } catch (e) {
      check(`N-${expected}-pdf`, false, "printToPDF galat: " + e.message);
    } finally {
      await send("Emulation.setEmulatedMedia", { media: "" });
    }
  } catch (e) {
    check(`N-${expected}-sistem`, false, e.message);
  } finally {
    try { ws?.close(); } catch { /* abaikan */ }
    try { child.kill(); } catch { /* abaikan */ }
    await sleep(800);
    for (let i = 0; i < 6; i++) { try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; } catch { await sleep(600); } }
  }
}

await scenario("352000", 352000, false);
await scenario("385000", 385000, true);
try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
finish(results.some((r) => !r.pass) ? 1 : 0);

function finish(code) {
  const report = { tool: "next/tools/qa/p1-native.mjs", generatedAt: new Date().toISOString(), node: process.version, browser: edgeExe, catatan: "PDF Edge (bukan shell); XLSX fisik divalidasi terpisah di p1-qa-native.test.ts dari bukti-paritas.json agen 4", summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length }, checks: results };
  writeFileSync(join(outDir, "p1-native.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[p1-native] ringkasan pass=${report.summary.pass}/${report.summary.total}`);
  process.exit(code);
}
