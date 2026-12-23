// QA agen 5 (P1-E) — harness browser lokal: Dokumen60 (pratinjau + angka), dialog
// ekspor non-RAB B-07 (klaim sukses harus cocok berkas nyata), ekspor CSV RAB,
// impor CSV/TSV lewat input berkas nyata, penjelajah Database Harga terbuka.
// Edge headless profil terpisah pada bundel resmi; contoh = proyek contoh aplikasi.
// Bukti: koordinasi/qa/p1/p1-browser.json + unduhan + tangkapan layar.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const outDir = resolve(nextRoot, "..", "koordinasi", "qa", "p1");
const dlDir = join(outDir, "dl");
mkdirSync(dlDir, { recursive: true });
const results = [];
const check = (id, pass, detail) => { results.push({ id, pass: !!pass, detail: String(detail).slice(0, 500) }); console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 170)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const demoHtml = join(outDir, "demo-p1-browser.html");
rmSync(demoHtml, { force: true });
{
  const b = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  if (b.status !== 0) {
    const firstErr = ((b.stdout || "") + (b.stderr || "")).split("\n").find((l) => l.includes("ERROR")) || "build gagal";
    check("BD1-bundle-resmi", false, `bundel resmi gagal: ${firstErr.trim().slice(0, 200)} — memakai builder QA`);
    spawnSync(process.execPath, [join(here, "build-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  }
}
if (!existsSync(demoHtml)) { check("L0-demo", false, "demo tidak dapat dibangun"); finish(2); }
const edgeExe = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));
if (!edgeExe) { check("L0-edge", false, "Edge tidak ditemukan"); finish(2); }

const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const profileDir = join(outDir, "edge-profile-browser");
rmSync(profileDir, { recursive: true, force: true });
const child = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"], { windowsHide: true, stdio: "ignore" });

async function waitTarget() {
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try { const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl); if (p) return p; } catch { /* tunggu */ }
    await sleep(250);
  }
  throw new Error("target CDP tidak muncul");
}
function connect(url) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url); const pending = new Map(); let seq = 0;
    ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const { res: r2, rej: j2 } = pending.get(msg.id); pending.delete(msg.id); msg.error ? j2(new Error(JSON.stringify(msg.error))) : r2(msg.result); } });
    ws.addEventListener("open", () => res({ ws, send(method, params = {}) { return new Promise((r2, j2) => { const id = ++seq; pending.set(id, { res: r2, rej: j2 }); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pending.has(id)) { pending.delete(id); j2(new Error("timeout " + method)); } }, 30000); }); } }), { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
}
let client;
const ev = async (expr) => {
  const r = await client.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate gagal");
  return r.result?.value;
};
const poll = async (expr, timeout = 20000, label = "") => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch { /* navigasi */ } await sleep(200); }
  if (label) console.log(`[p1-browser] poll timeout: ${label}`);
  return false;
};
const FOOT_JUMLAH = `(()=>{const els=[...document.querySelectorAll('.rab-foot span')];const j=els.find(e=>e.textContent.startsWith('Jumlah'));return j?j.textContent.replace(/[^0-9]/g,''):''})()`;
const clickText = (within, text) => ev(`(()=>{const root=${within ? `document.querySelector(${JSON.stringify(within)})` : "document"};if(!root)return false;const b=[...root.querySelectorAll('button')].find(x=>x.textContent.includes(${JSON.stringify(text)}));if(!b||b.disabled)return false;b.click();return true;})()`);
async function shot(name) { const s = await client.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(outDir, name), Buffer.from(s.data, "base64")); }
const dlFiles = () => { try { return readdirSync(dlDir).filter((f) => !f.endsWith(".crdownload")); } catch { return []; } };
const toastText = () => ev(`(()=>{const t=document.body.innerText||'';const pats=['diblokir','ditahan','dieksplor','diekspor','belum tersedia','tidak tersedia','gagal'];let best='';for(const p of pats){const i=t.lastIndexOf(p);if(i>=0&&i>t.length-1200)best=t.slice(Math.max(0,i-60),i+120);}return best.replace(/\\s+/g,' ').slice(0,300);})()`).catch(() => "");

// Benih bersih skenario identik E2E (Jumlah 730000) agar jalur cetak/ekspor final terbuka;
// proyek contoh aplikasi sendiri terblokir final (1 galat) sehingga paper tidak dibuka.
const seedProject = {
  id: "QA-P1B", hasModel: false,
  info: { name: "Proyek QA P1 Laporan", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA agen5", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
  items: [
    { id: "g1", level: 0, type: "group", name: "BAB QA" },
    { id: "row-A", level: 1, type: "item", name: "Pekerjaan QA A", unit: "m2", qty: 10, ahsp: "SYN-A" },
    { id: "row-B", level: 1, type: "item", name: "Pekerjaan QA B", unit: "m2", qty: 10, ahsp: "SYN-A" },
    { id: "row-C", level: 1, type: "item", name: "Pekerjaan QA langsung", unit: "m2", qty: 2, price: 75000 },
  ],
  customResources: [
    { id: "SYN-M", kind: "bahan", name: "Campuran Uji", unit: "kg", price: 3000 },
    { id: "SYN-L", kind: "upah", name: "Pelaksana Uji", unit: "OH", price: 80000 },
  ],
  customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", overhead: 0, comps: [["SYN-M", 3], ["SYN-L", 0.25]] }],
  notes: {}, sched: {}, prog: {}, act: {},
};
const seedState = { projects: { "QA-P1B": seedProject }, order: ["QA-P1B"], activeId: "QA-P1B", dirty: {}, savedAt: { "QA-P1B": 1700000000000 }, log: [] };
const installerSrc = 'try{if(!localStorage.getItem("qa-p1b-seeded")){localStorage.setItem("tr.project.v1",' + JSON.stringify(JSON.stringify(seedState)) + ');localStorage.setItem("qa-p1b-seeded","1");}}catch(e){}'
  + 'window.__QA_DL__=[];try{const _c=URL.createObjectURL.bind(URL);URL.createObjectURL=function(o){const u=_c(o);try{window.__QA_DL__.push({url:u,blob:o,size:(o&&o.size)||0,type:(o&&o.type)||"",name:""});}catch(e){}return u;};document.addEventListener("click",function(e){try{const a=e.target&&e.target.closest?e.target.closest("a[download]"):null;if(a){const rec=window.__QA_DL__.find(function(r){return r.url===a.href;});if(rec)rec.name=a.download;}}catch(_){}},true);}catch(e){}';

async function openViaPalette(title) {
  await ev(`document.querySelector('[data-act="palette"], .tb-search')?.click()`);
  await sleep(300);
  const inpOk = await poll(`[...document.querySelectorAll('input')].some(i=>(i.placeholder||'').includes('Ketik nama'))`, 8000, "palet perintah");
  if (!inpOk) return false;
  await ev(`(()=>{const el=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('Ketik nama'));if(!el)return;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,${JSON.stringify(title)});el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
  await sleep(600);
  return clickText(null, title);
}

try {
  const target = await waitTarget();
  client = await connect(target.webSocketDebuggerUrl);
  await client.send("Page.enable"); await client.send("Runtime.enable"); await client.send("DOM.enable");
  await client.send("Page.addScriptToEvaluateOnNewDocument", { source: installerSrc });
  // unduhan nyata ke folder bukti (untuk bukti B-07/CSV)
  try {
    const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const browserClient = await connect(ver.webSocketDebuggerUrl);
    await browserClient.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: dlDir, eventsEnabled: true });
    browserClient.ws.close();
  } catch { /* unduhan mungkin tetap jalan ke profil default */ }
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await client.send("Page.navigate", { url: pathToFileURL(demoHtml).href });
  const mounted = await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "app benih");
  check("L0-app", mounted, "proyek benih QA termuat");
  const jumlahDigits = mounted ? String(await ev(FOOT_JUMLAH)) : "";
  check("L1-footer", jumlahDigits === "730000", `Jumlah layar=${jumlahDigits} (benih bersih 730000)`);

  // --- pratinjau laporan RAB: angka paper == footer ---
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}))`);
  const paperOk = await poll(`!!document.querySelector('.paper')`, 20000, "paper RAB");
  const paperRab = paperOk ? String(await ev(`document.querySelector('.paper')?.textContent||''`)) : "";
  const paperDigits = paperRab.replace(/[^0-9]/g, "");
  check("L2-paper-rab", paperOk && paperDigits.includes(jumlahDigits), `paper cocok Jumlah layar: ${paperDigits.includes(jumlahDigits)} (Jumlah=${jumlahDigits})`);
  await shot("laporan-rab.png");

  // --- Dokumen60: panel Parameter Laporan -> jenis non-RAB pertama -> paper builder nyata ---
  const lapOpened = await openViaPalette("Parameter Laporan");
  await sleep(600);
  const repButtons = await ev(`[...document.querySelectorAll('[data-rep]')].map(b=>b.dataset.rep + ':' + b.textContent.trim().slice(0,30))`);
  let doc60Ok = false, doc60Detail = `paletParameter=${lapOpened} tombolRep=${JSON.stringify(repButtons)}`;
  const pickedRep = await ev(`(()=>{const b=[...document.querySelectorAll('[data-rep]')].find(x=>x.dataset.rep!=='rab');if(!b)return null;b.click();return b.dataset.rep;})()`);
  if (pickedRep) {
    await sleep(1000);
    const paper60 = String(await ev(`document.querySelector('.paper')?.textContent||''`));
    doc60Ok = paper60.length > 150 && (paper60.includes("Rp") || paper60.includes("ditahan") || paper60.includes("Belum")) && /[0-9]/.test(paper60);
    doc60Detail = `jenis=${pickedRep} paper=${paper60.length}char memuatRp=${paper60.includes("Rp")} cuplikan=${paper60.replace(/\s+/g, " ").slice(0, 120)}`;
    await shot("laporan-dokumen60.png");
  }
  check("L3-dokumen60", doc60Ok, doc60Detail);

  // --- B-07: ekspor non-RAB — klaim sukses wajib cocok berkas nyata ---
  const beforeDl = new Set(dlFiles());
  const clickedXlsx = await clickText(null, ".xlsx");
  let toast = "";
  for (let i = 0; i < 15 && !toast; i++) { await sleep(200); toast = await toastText(); }
  await sleep(1500);
  const newFiles = dlFiles().filter((f) => !beforeDl.has(f));
  const dlRecs = await ev(`(window.__QA_DL__||[]).map(r=>({name:r.name,size:r.size,type:r.type}))`);
  const xlsxRecs = (dlRecs || []).filter((r) => r.size > 0 && ((r.name || "").toLowerCase().endsWith(".xlsx") || (r.type || "").includes("spreadsheetml") || (r.type || "").includes("officedocument")));
  const claimedSuccess = /diekspor ke|dieksplor ke|berhasil diekspor/i.test(toast);
  const honestBlock = /diblokir|ditahan|belum tersedia|tidak tersedia|gagal/i.test(toast);
  const producedXlsx = newFiles.some((f) => f.toLowerCase().endsWith(".xlsx")) || xlsxRecs.length > 0;
  const b07Ok = (producedXlsx && claimedSuccess) || (!producedXlsx && honestBlock && !claimedSuccess) || (producedXlsx && !claimedSuccess);
  const dlDiag = await ev(`({n:(window.__QA_DL__||[]).length, ada:typeof window.__QA_DL__, fn:String(URL.createObjectURL).slice(0,50)})`).catch(() => ({}));
  check("L4-b07-ekspor-nonrab", clickedXlsx && b07Ok, `klik=${clickedXlsx} berkasBaru=${JSON.stringify(newFiles)} blobXlsx=${JSON.stringify(xlsxRecs)} klaimSukses=${claimedSuccess} jujurBlokir=${honestBlock} diag=${JSON.stringify(dlDiag)} toast="${toast.slice(0, 160)}"`);
  if (producedXlsx) check("L4b-berkas-xlsx", true, `unduhan nyata: folder=${JSON.stringify(newFiles)} blob=${JSON.stringify(xlsxRecs)}`);

  // --- ekspor CSV RAB: berkas nyata memuat Jumlah layar ---
  await ev(`document.querySelector('[data-rep="rab"]')?.click()`);
  await sleep(700);
  const beforeCsv = new Set(dlFiles());
  const clickedCsv = await clickText(null, "Excel (CSV)");
  let csvFile = null;
  for (let i = 0; i < 40 && !csvFile; i++) { await sleep(300); csvFile = dlFiles().find((f) => !beforeCsv.has(f) && f.toLowerCase().endsWith(".csv")); }
  let csvOk = false, csvDetail = "berkas CSV tidak muncul";
  const csvBlobText = await ev(`(async()=>{const r=[...(window.__QA_DL__||[])].reverse().find(x=>(x.name||'').toLowerCase().endsWith('.csv')||(x.type||'').includes('text/csv'));return r?await r.blob.text():'';})()`).catch(() => "");
  if (csvFile) {
    const txt = readFileSync(join(dlDir, csvFile), "utf8");
    const digits = txt.replace(/[^0-9]/g, "");
    csvOk = digits.includes(jumlahDigits);
    csvDetail = `${csvFile} memuat Jumlah layar=${csvOk} (Jumlah=${jumlahDigits}, berkas=${txt.length}char)`;
  } else if (csvBlobText) {
    const digits = String(csvBlobText).replace(/[^0-9]/g, "");
    csvOk = digits.includes(jumlahDigits);
    csvDetail = `blob CSV (tanpa berkas folder) memuat Jumlah layar=${csvOk} (Jumlah=${jumlahDigits}, blob=${String(csvBlobText).length}char)`;
  }
  check("L5-csv-rab", clickedCsv && csvOk, `klik=${clickedCsv} ${csvDetail}`);

  // --- impor CSV/TSV lewat input berkas nyata -> dialog pratinjau tempel ---
  const TAB = String.fromCharCode(9), NL = String.fromCharCode(10);
  const csvPath = join(dlDir, "impor-qa-p1.csv");
  writeFileSync(csvPath, ["Impor QA P1", "m2", "3", "12345"].join(TAB) + NL + ["Impor QA P1 dua", "m2", "1", "99000"].join(TAB) + NL, "utf8");
  const openedData = await openViaPalette("Data & Integritas");
  await sleep(600);
  let importOk = false, importDetail = `palet Data=${openedData}`;
  if (openedData) {
    try {
      const doc = await client.send("DOM.getDocument", { depth: -1 });
      const q = await client.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: 'input[accept=".csv,.tsv,.txt"]' });
      if (q.nodeId) {
        await client.send("DOM.setFileInputFiles", { nodeId: q.nodeId, files: [csvPath] });
        importOk = await poll(`!!document.querySelector('[data-act="paste-apply"]')`, 12000, "dialog impor CSV");
        const dlgVals = importOk ? String(await ev(`[...document.querySelectorAll('.paste input')].map(i=>i.value).join(' | ')`)) : "";
        importOk = importOk && dlgVals.includes("Impor QA P1");
        importDetail = `dialog+baris=${importOk} nilai dialog=${dlgVals.slice(0, 120)}`;
        if (importOk) { await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`); await sleep(400); }
      } else importDetail += " input CSV tidak ditemukan";
    } catch (e) { importDetail += " galat: " + e.message; }
  }
  check("L6-impor-csv", importOk, importDetail);

  // --- penjelajah Database Harga & AHSP terbuka ---
  const openedDb = await openViaPalette("Database Harga");
  await sleep(700);
  const dbText = await ev(`(()=>{const p=[...document.querySelectorAll('.pan')].find(x=>x.textContent.includes('Database'));return p?p.textContent.slice(0,300):'';})()`).catch(() => "");
  const dbOk = openedDb && (dbText.includes("Database") || dbText.length > 50);
  check("L7-penjelajah", dbOk, `palet=${openedDb} panel teks=${dbText.replace(/\s+/g, " ").slice(0, 150)}`);
  await shot("database.png");
} catch (e) {
  check("L-sistem", false, e.message);
} finally {
  try { client?.ws?.close(); } catch { /* abaikan */ }
  try { child.kill(); } catch { /* abaikan */ }
  await sleep(800);
  for (let i = 0; i < 6; i++) { try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; } catch { await sleep(600); } }
  try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
}
finish(results.some((r) => !r.pass) ? 1 : 0);

function finish(code) {
  const report = { tool: "next/tools/qa/p1-browser.mjs", generatedAt: new Date().toISOString(), node: process.version, browser: edgeExe, summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length }, checks: results };
  writeFileSync(join(outDir, "p1-browser.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[p1-browser] ringkasan pass=${report.summary.pass}/${report.summary.total}`);
  process.exit(code);
}
