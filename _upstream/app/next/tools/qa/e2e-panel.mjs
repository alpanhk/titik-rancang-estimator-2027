// QA agen 5 (fix wave) — E2E panel katalog -> RAB melalui UI nyata di Edge headless
// (profil terpisah), TANPA mengubah kode produksi. IPC native dipasok fixture sintetis
// berbentuk persis respons Rust (api-2/api-4) yang disuntikkan ke profil uji lewat
// window.__TAURI__ (jalur getInvoke yang sama dengan produksi); next_compute dijawab
// mesin TS kanonis yang sama (shim fixture-entry.ts) — label mode akan terbaca
// desktop-rust, tetapi itu fixture QA, bukan Rust asli (dicatat apa adanya di laporan).
// Alur: benih proyek sintetis -> pilih 2 baris -> panel -> rentang wajib kebijakan ->
// pratinjau lama/baru lintas baris -> batal draf -> simpan-buka -> terapkan -> Ctrl+Z/Y ->
// manual vs rentang -> simpan-buka efektif -> tampilan 1920 -> cetak PDF fisik + validasi angka.
// Bukti: koordinasi/qa/e2e/ (e2e-panel.json, shots, cetak-qa.pdf). Keluar 1 bila ada FAIL
// (termasuk BD1 bundel resmi — pembungkus qa-e2e.test.ts menoleransi hanya BD1).
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ringkasPdf } from "./pdf-ringkas.mjs";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
// Keluaran bukti E2E: test-tmp/ (gitignored) secara default; TR_QA_E2E_DIR
// mengarahkan ke arsip koordinasi bila diperlukan. Tidak menulis ke profil pengguna.
const e2eDir = resolve(process.env.TR_QA_E2E_DIR ?? join(nextRoot, "test-tmp", "qa-e2e"));
mkdirSync(e2eDir, { recursive: true });
const results = [];
let edgeExe = "(belum dipilih)";
let auditCalls = [];
const check = (id, pass, detail) => { results.push({ id, pass: !!pass, detail: String(detail).slice(0, 500) }); console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 170)}`); };
const sha = (rel) => { try { return createHash("sha256").update(readFileSync(join(nextRoot, rel))).digest("hex").slice(0, 16); } catch { return "tidak-ada"; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- demo: utamakan bundel RESMI; bila patah (BD1) bangun dengan builder QA ---
const demoHtml = join(e2eDir, "demo-e2e.html");
rmSync(demoHtml, { force: true });
{
  const b = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  if (b.status !== 0) {
    const firstErr = ((b.stdout || "") + (b.stderr || "")).split("\n").find((l) => l.includes("ERROR")) || "build gagal";
    check("BD1-bundle-resmi", false, `bundel resmi gagal: ${firstErr.trim().slice(0, 200)} — E2E memakai builder QA`);
    const b2 = spawnSync(process.execPath, [join(here, "build-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
    if (b2.status !== 0) console.error(b2.stdout, b2.stderr);
  }
}
if (!existsSync(demoHtml)) { check("X0-demo", false, "demo tidak dapat dibangun (resmi maupun QA)"); finish(2); }

edgeExe = [
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => p && existsSync(p));
if (!edgeExe) { check("X0-edge", false, "Edge/Chrome tidak ditemukan"); finish(2); }

// --- shim mesin kanonis untuk fixture next_compute ---
const esbuildPath = join(nextRoot, "node_modules", "esbuild", "lib", "main.js");
const esbuild = await import(pathToFileURL(esbuildPath).href);
const shimBuild = await esbuild.build({
  entryPoints: [join(here, "fixture-entry.ts")], bundle: true, write: false,
  format: "iife", platform: "browser", target: ["es2020"], minify: true,
  alias: { "@": join(nextRoot, "src") }, logLevel: "warning",
});
const shimText = shimBuild.outputFiles[0].text;

// --- benih proyek sintetis (skema 6; total Jumlah awal 730.000) ---
const seedProject = {
  id: "QA-E2E", hasModel: false,
  info: { name: "Proyek QA E2E", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA agen5", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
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
const seedState = { projects: { "QA-E2E": seedProject }, order: ["QA-E2E"], activeId: "QA-E2E", dirty: {}, savedAt: { "QA-E2E": 1700000000000 }, log: [] };

// --- sumber installer fixture (dijalankan sebelum bundle aplikasi, tiap navigasi) ---
const installerSrc = [
  'try{if(!localStorage.getItem("qa-e2e-seeded")){localStorage.setItem("tr.project.v1",' + JSON.stringify(JSON.stringify(seedState)) + ');localStorage.setItem("qa-e2e-seeded","1");}}catch(e){}',
  shimText,
  'window.__QA_FIXTURE__={calls:[]};',
  'var QA_PKG={id:"QA-PKG",version:"TEST-1",available:true,counts:{resources:3,observations:4,regions:2,analyses:3},regions:["A","B"],periods:["2026"],reason:null};',
  'var QA_SRC={id:"QA-SRC",name:"Sumber Uji QA",publisher:"QA",reference:null,publishedOn:null,accessedOn:null,sha256:' + JSON.stringify(createHash("sha256").update("QA-E2E-FIXTURE-SYN").digest("hex")) + ',synthetic:false,complete:true,notes:"fixture agen5 mensimulasikan sumber resmi terverifikasi"};',
  'var QA_RES=[' +
    '{kind:"resource",id:"SYN-M",code:"SYN-M",name:"Campuran Uji",spec:"T1",unit:"kg",resourceKind:"bahan",analysisKind:null},' +
    '{kind:"resource",id:"SYN-L",code:"SYN-L",name:"Pelaksana Uji",spec:"L1",unit:"OH",resourceKind:"upah",analysisKind:null},' +
    '{kind:"analysis",id:"SYN-A",code:"SYN-A",name:"Analisa Uji A",spec:null,unit:"m2",resourceKind:null,analysisKind:"ahsp"}];',
  'var QA_OBS={"SYN-M":[{id:"O1",region:"A",period:"2026",edition:"TEST-1",unit:"kg",minPrice:3500,maxPrice:4000,observedOn:"2026-01-01",taxIncluded:false,shippingIncluded:false,verificationStatus:"verified",sourceId:"QA-SRC",sourceLocator:"fixture"}],' +
    '"SYN-L":[{id:"O2",region:"A",period:"2026",edition:"TEST-1",unit:"OH",minPrice:80000,maxPrice:80000,observedOn:"2026-01-01",taxIncluded:false,shippingIncluded:false,verificationStatus:"verified",sourceId:"QA-SRC",sourceLocator:"fixture"}]};',
  'var QA_COMPS=[' +
    '{position:1,resourceId:"SYN-M",coefficient:3,sourceId:"QA-SRC",sourceLocator:"fixture",resourceCode:"SYN-M",resourceKind:"bahan",resourceName:"Campuran Uji",resourceSpec:"T1",resourceUnit:"kg"},' +
    '{position:2,resourceId:"SYN-L",coefficient:0.25,sourceId:"QA-SRC",sourceLocator:"fixture",resourceCode:"SYN-L",resourceKind:"upah",resourceName:"Pelaksana Uji",resourceSpec:"L1",resourceUnit:"OH"}];',
  'async function qaInvoke(cmd,args){args=args||{};window.__QA_FIXTURE__.calls.push({cmd:cmd,args:args});',
  ' if(cmd==="next_catalog_status")return{schemaVersion:1,available:true,packages:[QA_PKG],reason:null};',
  ' if(cmd==="next_catalog_search"){var q=String(args.query||"").toLowerCase();var lim=Math.min(100,Math.max(1,args.limit||30));var hits=QA_RES.filter(function(h){return !q||h.code.toLowerCase().indexOf(q)>=0||h.name.toLowerCase().indexOf(q)>=0;});if(args.kind)hits=hits.filter(function(h){return h.kind===args.kind;});return hits.slice(0,lim);}',
  ' if(cmd==="next_catalog_detail"){var kind=args.kind,id=args.id;',
  '  if(kind==="resource"){var hit=null;for(var i=0;i<QA_RES.length;i++){if(QA_RES[i].kind==="resource"&&QA_RES[i].id===id)hit=QA_RES[i];}if(!hit)throw new Error("fixture: resource tak dikenal "+id);return{kind:"resource",id:hit.id,code:hit.code,resourceKind:hit.resourceKind,name:hit.name,spec:hit.spec,unit:hit.unit,sourceLocator:"fixture",source:QA_SRC,observations:QA_OBS[id]||[]};}',
  '  var an=null;for(var j=0;j<QA_RES.length;j++){if(QA_RES[j].kind==="analysis"&&QA_RES[j].id===id)an=QA_RES[j];}if(!an)throw new Error("fixture: analysis tak dikenal "+id);return{kind:"analysis",id:an.id,code:an.code,analysisKind:"ahsp",name:an.name,unit:an.unit,sourceLocator:"fixture",source:QA_SRC,components:QA_COMPS};}',
  ' if(cmd==="next_compute")return window.__QA_COMPUTE__.computeCanonical(args.payload);',
  ' if(cmd==="next_pdf_save"){window.__QA_PDF__=args.bytes||[];return{path:"C:\\\\QA\\\\simpan.pdf"};}',
  ' if(cmd==="next_ping")return{ok:true,version:"qa-fixture"};',
  ' throw new Error("QA fixture: perintah tak dikenal "+cmd);}',
  'window.__TAURI__={core:{invoke:qaInvoke}};',
  'window.__QA_BLOBS__=[];try{var _qaCou=URL.createObjectURL.bind(URL);URL.createObjectURL=function(b){var u=_qaCou(b);try{window.__QA_BLOBS__.push({u:u,type:(b&&b.type)||"",size:(b&&b.size)||0});}catch(_e){}return u;};}catch(_e){}',
  'window.__QA_FOCUS__=[];',
  'try{document.addEventListener("focusin",function(e){try{var t=e.target;window.__QA_FOCUS__.push({el:t.tagName+"."+String(t.className||"").split(" ")[0],label:(t.getAttribute&&t.getAttribute("aria-label"))||""});if(window.__QA_FOCUS__.length>40)window.__QA_FOCUS__.shift();}catch(_){}},true);}catch(_){}',
].join("\n");

// --- CDP ---
const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const baseProfile = join(e2eDir, "edge-profile");
if (!baseProfile.startsWith(e2eDir)) { check("X0-profil", false, "profil di luar folder e2e"); finish(2); }
// Profil lama dapat terkunci proses Edge yatim dari jalankan sebelumnya; pakai profil
// unik daripada menghentikan seluruh E2E. Profil yang bisa dibersihkan tetap dipakai ulang.
let profileDir = baseProfile;
try { rmSync(baseProfile, { recursive: true, force: true, maxRetries: 2, retryDelay: 300 }); }
catch { profileDir = join(e2eDir, `edge-profile-${process.pid}`); rmSync(profileDir, { recursive: true, force: true }); }
const child = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"], { windowsHide: true, stdio: "ignore" });

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  return res.json();
}
async function waitTarget(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const l = await listTargets(); const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl); if (p) return p; } catch { /* tunggu */ }
    await sleep(250);
  }
  throw new Error("target CDP tidak muncul");
}
function connect(url) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url);
    const pending = new Map(); let seq = 0;
    ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const { res: r2, rej: j2 } = pending.get(msg.id); pending.delete(msg.id); msg.error ? j2(new Error(JSON.stringify(msg.error))) : r2(msg.result); } });
    ws.addEventListener("open", () => res({
      ws,
      send(method, params = {}) { return new Promise((r2, j2) => { const id = ++seq; pending.set(id, { res: r2, rej: j2 }); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => { if (pending.has(id)) { pending.delete(id); j2(new Error("timeout " + method)); } }, 30000); }); },
    }), { once: true });
    ws.addEventListener("error", rej, { once: true });
  });
}
let client;
const ev = async (expr) => {
  const r = await client.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate gagal");
  return r.result?.value;
};
const poll = async (expr, timeout = 15000, label = "") => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch { /* navigasi */ } await sleep(150); }
  if (label) console.log(`[e2e] poll timeout: ${label}`);
  return false;
};
const FOOT_JUMLAH = `(()=>{const els=[...document.querySelectorAll('.rab-foot span')];const j=els.find(e=>e.textContent.startsWith('Jumlah'));return j?j.textContent.replace(/[^0-9]/g,''):''})()`;
const footJumlah = () => ev(FOOT_JUMLAH);
const pollFoot = async (target, timeout = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < timeout) { if ((await footJumlah()) === String(target)) return true; await sleep(200); } return false; };
const setInput = (sel, value) => ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return false;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));return true;})()`);
const clickText = (within, text) => ev(`(()=>{const root=${within ? `document.querySelector(${JSON.stringify(within)})` : "document"};if(!root)return false;const b=[...root.querySelectorAll('button')].find(x=>x.textContent.includes(${JSON.stringify(text)}));if(!b||b.disabled)return false;b.click();return true;})()`);
async function shot(name) { const s = await client.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(e2eDir, name), Buffer.from(s.data, "base64")); }
const key = (targetExpr, k, opts = "") => ev(`(()=>{const t=${targetExpr};if(!t)return;t.focus&&t.focus({preventScroll:true});t.dispatchEvent(new KeyboardEvent("keydown",{key:"${k}",bubbles:true,cancelable:true${opts}}));})()`);

async function selectRowsAB() {
  await ev(`document.querySelector('[data-row="row-A"] [data-col="name"]')?.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0}))`);
  await sleep(250);
  await ev(`document.querySelector('[data-row="row-B"] [data-col="name"]')?.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0,shiftKey:true}))`);
  await sleep(300);
}
async function setCatalogContext() {
  const ok = await ev(`(()=>{
    const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;
    const pick=(label,val)=>{const el=document.querySelector('[aria-label="'+label+'"]');if(!el)return false;set.call(el,val);el.dispatchEvent(new Event('change',{bubbles:true}));return true;};
    return pick('Wilayah katalog','A') && pick('Periode katalog','2026');
  })()`);
  await sleep(400);
  return ok;
}
async function openCatalog() {
  await ev(`document.querySelector('[data-row="row-A"]')?.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true}))`);
  const menuOk = await poll(`[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Periksa harga katalog'))`, 8000, "menu konteks katalog");
  if (!menuOk) return false;
  await clickText(null, "Periksa harga katalog");
  const opened = await poll(`!!document.querySelector('.cat')`, 12000, "panel katalog terbuka");
  if (opened) await setCatalogContext();
  return opened;
}
async function searchPick(code) {
  await setInput("[data-cat-search-input]", code);
  const hitOk = await poll(`[...document.querySelectorAll('.cat-hit')].some(h=>h.textContent.includes(${JSON.stringify(code)}))`, 12000, "hit " + code);
  if (!hitOk) return false;
  await ev(`(()=>{const b=[...document.querySelectorAll('.cat-hit')].find(h=>h.textContent.includes(${JSON.stringify(code)}));b&&b.click();})()`);
  return poll(`!!document.querySelector('.cat-obs-r')`, 12000, "observasi " + code);
}
async function previewValues() {
  return ev(`(()=>{const rp=t=>{const m=t.match(/Rp\\s*([\\d.]+)/);return m?m[1].replace(/\\./g,''):''};
    const vs=[...document.querySelectorAll('.cat-prev .tot .v')].map(e=>rp(e.textContent));
    const rows=[...document.querySelectorAll('.cat-prev tbody tr')].map(tr=>{const c=[...tr.querySelectorAll('td')].map(td=>td.textContent);return {name:c[0]||'',lama:rp(c[1]||''),baru:rp(c[2]||''),selisih:rp(c[3]||'')};});
    const affected=(document.querySelectorAll('.cat-prev .tot .v')[3]?.textContent||'').replace(/[^0-9]/g,'');
    const complete=!!document.querySelector('.cat-prev .chip.ok');
    return {vs,rows,affected,complete};})()`);
}

try {
  const t0 = await waitTarget();
  client = await connect(t0.webSocketDebuggerUrl);
  await client.send("Page.enable"); await client.send("Runtime.enable");
  await client.send("Page.addScriptToEvaluateOnNewDocument", { source: installerSrc });
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await client.send("Page.navigate", { url: pathToFileURL(demoHtml).href });
  const mounted = await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "app+baris benih");
  check("X0-aplikasi-benih", mounted, "aplikasi termuat dengan fixture+benih");
  const footOk = mounted && (await pollFoot(730000, 30000));
  const modeLabel = await ev(`document.querySelector('[data-sb="engine"]')?.textContent || ''`).catch(() => "");
  check("X1-total-awal", footOk, `Jumlah awal=730000 terverifikasi; label mesin="${modeLabel}" (desktop-rust = fixture QA, bukan Rust asli)`);

  // --- pilih 2 baris, buka panel katalog lewat menu konteks (jalur UI nyata) ---
  await selectRowsAB();
  const panelOk = await openCatalog();
  const scopeText = await ev(`document.querySelector('.cat')?.textContent || ''`);
  check("X2-seleksi-terpilih", panelOk && /2 pekerjaan terpilih/.test(scopeText), "cakupan panel menunjukkan 2 pekerjaan terpilih");
  const chipOk = await ev(`[...document.querySelectorAll('.cat .chip')].some(c=>c.textContent.includes('Katalog tersedia'))`);
  const pkgVal = await ev(`document.querySelector('[aria-label="Paket katalog"]')?.value || ''`);
  const calls1 = await ev(`(window.__QA_FIXTURE__?.calls||[]).map(c=>c.cmd)`);
  check("X3-panel-fixture", panelOk && chipOk && pkgVal === "QA-PKG" && (calls1 || []).includes("next_catalog_status"),
    `paket=${pkgVal} katalog tersedia=${chipOk} statusCalls=${JSON.stringify(calls1)}`);

  // --- rentang SYN-M: kebijakan wajib, lalu pratinjau maks lintas 2 baris ---
  const picked = await searchPick("SYN-M");
  const obsOk = picked && (await poll(`document.querySelector('.cat-obs-r')?.textContent.includes('O1')`, 8000));
  check("X4-pencarian-rincian", obsOk, "hit SYN-M -> rincian observasi O1 (rentang 3500-4000)");
  const disabledBefore = await ev(`(()=>{const r=document.querySelector('.cat-obs-r');const b=r?[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='Pratinjau'):null;return b?b.disabled:null})()`);
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await shot("panel-1366.png");
  check("X5-rentang-kebijakan", disabledBefore === true, `tombol Pratinjau disabled=${disabledBefore} sebelum kebijakan min/maks dipilih (rentang tidak ditebak)`);
  await clickText(".cat-obs-r", "(maks)");
  await sleep(200);
  await ev(`(()=>{const r=document.querySelector('.cat-obs-r');const b=r?[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='Pratinjau'):null;b&&b.click();})()`);
  await poll(`!!document.querySelector('.cat-prev')`, 12000, "pratinjau rentang");
  const pv = await previewValues();
  const pOk = pv && pv.vs[0] === "730000" && pv.vs[1] === "790000" && pv.vs[2] === "60000" && pv.affected === "2" && pv.complete === true && pv.rows.length === 2 && pv.rows.every((r) => r.lama === "290000" && r.baru === "320000");
  check("X6-pratinjau-rentang", pOk, `sebelum=${pv?.vs[0]} sesudah=${pv?.vs[1]} selisih=${pv?.vs[2]} terdampak=${pv?.affected} baris=${JSON.stringify(pv?.rows)}`);

  // --- batal pratinjau (Lanjut sebagai draf), lalu reload: draf tidak terpersist ---
  await clickText(".cat-prev", "Lanjut sebagai draf");
  await sleep(400);
  const afterCancelPrev = !(await ev(`!!document.querySelector('.cat-prev')`));
  const footAfterCancel = await footJumlah();
  check("X7-batal-pratinjau", afterCancelPrev && footAfterCancel === "730000", `pratinjau hilang=${afterCancelPrev} Jumlah tetap ${footAfterCancel}`);
  await client.send("Page.reload", {});
  await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "muat ulang sesudah draf");
  const footDraft = await pollFoot(730000, 30000);
  const lsDraft = await ev(`(()=>{try{const p=JSON.parse(localStorage.getItem('tr.project.v1')||'{}');const pr=p.projects?.['QA-E2E'];return pr?JSON.stringify(pr.priceOv||null):'tidak-ada-proyek';}catch(e){return 'galat';}})()`);
  check("X8-draf-simpan-buka", footDraft && lsDraft === "null", `sesudah reload Jumlah=730000 (${footDraft}); priceOv tersimpan=${lsDraft} (pratinjau tak diterapkan tidak bocor)`);

  // --- terapkan rentang maks (satu transaksi), fokus kembali, undo/redo ---
  await selectRowsAB();
  await openCatalog();
  await searchPick("SYN-M");
  await clickText(".cat-obs-r", "(maks)");
  await sleep(200);
  await ev(`(()=>{const r=document.querySelector('.cat-obs-r');const b=r?[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='Pratinjau'):null;b&&b.click();})()`);
  await poll(`!!document.querySelector('.cat-prev')`, 12000, "pratinjau ulang");
  await clickText(".cat-prev", "Terapkan");
  await poll(`!document.querySelector('.cat')`, 12000, "panel tertutup sesudah terapkan");
  await pollFoot(790000, 20000);
  // Timeline fokus 0..3 dtk: apakah fokus sempat ke grid lalu dicuri, atau tak pernah pulih?
  const focusTimeline = [];
  for (const waitMs of [0, 400, 800, 1500]) {
    if (waitMs) await sleep(waitMs === 400 ? 400 : waitMs === 800 ? 400 : 700);
    focusTimeline.push(await ev(`document.activeElement ? (document.activeElement.tagName + "." + String(document.activeElement.className || "").split(" ")[0]) : "null"`));
  }
  const focusBack = focusTimeline[focusTimeline.length - 1] === "DIV.rab-scroll";
  const focusTrail = await ev(`(window.__QA_FOCUS__||[]).slice(-6)`);
  check("X9-terapkan", (await footJumlah()) === "790000" && focusBack, `Jumlah=790000; timeline fokus=${JSON.stringify(focusTimeline)} jejak focusin terakhir=${JSON.stringify(focusTrail)} (kriteria: menetap di .rab-scroll)`);
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await pollFoot(730000, 15000);
  const undoOk = (await footJumlah()) === "730000";
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"y",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await pollFoot(790000, 15000);
  check("X10-undo-redo", undoOk && (await footJumlah()) === "790000", `Ctrl+Z -> 730000 (${undoOk}); Ctrl+Y -> 790000`);

  // --- manual untuk SYN-L (kontras dengan rentang), satu undo parsial ---
  await selectRowsAB();
  await openCatalog();
  await searchPick("SYN-L");
  await clickText(".cat", "Manual");
  await sleep(250);
  await setInput("#cat-manual-price", "90000");
  await sleep(150);
  await clickText(".cat-manual", "Buat pratinjau");
  await poll(`!!document.querySelector('.cat-prev')`, 12000, "pratinjau manual");
  const pv2 = await previewValues();
  const manualPvOk = pv2 && pv2.vs[1] === "840000" && pv2.vs[2] === "50000";
  check("X11a-pratinjau-manual", manualPvOk, `manual SYN-L 90000: sesudah=${pv2?.vs[1]} selisih=${pv2?.vs[2]}`);
  await clickText(".cat-prev", "Terapkan");
  await pollFoot(840000, 20000);
  check("X11-manual", (await footJumlah()) === "840000", "harga manual efektif di RAB (Jumlah=840000)");
  auditCalls = await ev(`(window.__QA_FIXTURE__?.calls||[]).map(c=>c.cmd)`).catch(() => []);
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await pollFoot(790000, 15000);
  check("X12-undo-parsial", (await footJumlah()) === "790000", "satu Ctrl+Z membatalkan manual saja; harga rentang SYN-M tetap (790000)");

  // --- probe: tutup panel via tombol X — pola fokus yang sama? ---
  await selectRowsAB();
  const reopened = await openCatalog();
  await ev(`document.querySelector('[aria-label="Tutup panel harga katalog"]')?.click()`);
  await poll(`!document.querySelector('.cat')`, 8000, "panel tertutup via X");
  await sleep(600);
  const focusAfterX = await ev(`document.activeElement ? (document.activeElement.tagName + "." + String(document.activeElement.className || "").split(" ")[0]) : "null"`);
  const focusTrailX = await ev(`(window.__QA_FOCUS__||[]).slice(-4)`);
  check("X9b-tutup-fokus", reopened && focusAfterX === "DIV.rab-scroll", `sesudah tombol X tutup: fokus=${focusAfterX} jejak=${JSON.stringify(focusTrailX)} (kriteria menetap di .rab-scroll)`);

  // --- simpan-buka: reload, priceOv + revision + jejak utuh ---
  const persistedBeforeReload = await poll(`(()=>{const p=JSON.parse(localStorage.getItem('tr.project.v1')||'{}').projects?.['QA-E2E'];return p?.priceOv?.['SYN-M']===4000 && (p.revision??0)>=1;})()`, 12000, "simpan otomatis sebelum reload");
  await client.send("Page.reload", {});
  await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "muat ulang akhir");
  const footFinal = await pollFoot(790000, 30000);
  const lsFinal = await ev(`(()=>{try{const p=JSON.parse(localStorage.getItem('tr.project.v1')||'{}');const pr=p.projects?.['QA-E2E'];return pr?{ov:pr.priceOv||null,rev:pr.revision??null,traces:(pr.priceTraces||[]).map(t=>({r:t.resourceId,after:t.effectiveAfter}))}:null;}catch(e){return null;}})()`);
  const trOk = lsFinal && lsFinal.ov && lsFinal.ov["SYN-M"] === 4000 && (lsFinal.rev ?? 0) >= 1 && (lsFinal.traces || []).some((t) => t.r === "SYN-M" && t.after === 4000);
  check("X13-simpan-buka", persistedBeforeReload && footFinal && trOk, `tersimpan sebelum reload=${persistedBeforeReload}; Jumlah=${await footJumlah()} tersimpan=${JSON.stringify(lsFinal)}`);

  // --- tampilan 1920x1080 ---
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  await shot("rab-1920.png");
  const vis1920 = await ev(`(()=>{const f=document.querySelector('.rab-foot')?.getBoundingClientRect();const h=document.querySelector('.rh')?.getBoundingClientRect();return {foot:f?Math.round(f.bottom):null,head:h?Math.round(h.top):null,H:innerHeight};})()`);
  check("X14-tampilan-1920", vis1920 && vis1920.foot <= vis1920.H + 1 && vis1920.head >= 0, `footer=${JSON.stringify(vis1920)} berkas=rab-1920.png`);

  // --- cetak PDF fisik via CDP + validasi semua halaman ---
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}))`);
  const paperOk = await poll(`!!document.querySelector('.paper')`, 20000, "pratinjau laporan .paper");
  const paperText = paperOk ? String(await ev(`document.querySelector('.paper')?.textContent||''`)) : "";
  check("X15a-laporan-paper", paperOk && paperText.includes("790"), `paper terbuka=${paperOk}; teks memuat 790=${paperText.includes("790")}`);
  let pdfOk = false, pdfDetail = "belum dicoba";
  const python = process.env.PYTHON_PATH || (process.platform === "win32" ? "py" : "python3");
  // Teks laporan asli (.paper) saat cetak: setiap baris PDF wajib berasal dari sini,
  // sehingga kebocoran chrome apa pun (ribbon, Navigator, Properties, toolbar,
  // status bar, kontrol interaktif, elemen debug) terdeteksi tanpa daftar kata tetap.
  const paperTextFile = join(e2eDir, "paper-text.txt");
  const writePaperText = async () => {
    const text = String(await ev(`document.querySelector('.paper')?.innerText || ''`));
    writeFileSync(paperTextFile, text, "utf8");
    return text.length;
  };
  const inspectPdf = (label, buf, filename, minPages = 1) => {
    const pdfPath = join(e2eDir, filename);
    writeFileSync(pdfPath, buf);
    // Baca seluruh halaman dengan parser PDF independen; jangan menebak dari stream zlib.
    const extracted = spawnSync(python, [join(here, "pdf-extract.py"), pdfPath, paperTextFile], { encoding: "utf8" });
    if (extracted.status !== 0) return { ok: false, detail: `${label}: parser PDF gagal (butuh Python + PyMuPDF): ${extracted.error?.message ?? extracted.stderr?.trim()}` };
    const result = JSON.parse(extracted.stdout);
    const outside = result.outsidePages && Object.keys(result.outsidePages).length ? result.outsidePages : null;
    return { ok: buf.length > 2000 && result.hasAmount && result.pages >= minPages && !result.chromePages.length && !result.blankPages.length && !outside,
      detail: `${label}: ukuran=${buf.length}B pemeriksaan=${JSON.stringify(result)} berkas=${filename}` };
  };
  const tryPrint = async (label, sendFn, filename = "cetak-qa.pdf", minPages = 1) => {
    try {
      await writePaperText();
      const pdf = await sendFn();
      return inspectPdf(label, Buffer.from(pdf.data, "base64"), filename, minPages);
    } catch (e) { return { ok: false, detail: `${label} galat: ${e.message}` }; }
  };
  if (paperOk) {
    // Metode utama: cetak target utama dengan emulasi media print (CSS cetak aplikasi).
    await client.send("Emulation.setEmulatedMedia", { media: "print" });
    await sleep(400);
    const r1 = await tryPrint("utama(print-media)", () => client.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true }));
    await client.send("Emulation.setEmulatedMedia", { media: "" });
    pdfOk = r1.ok; pdfDetail = r1.detail;

  }
  check("X15-pdf", pdfOk, pdfDetail);
  const renderPdf = () => client.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
  if (paperOk) {
    // Gunakan isi laporan sintetis yang sama agar benar-benar melewati satu halaman.
    await ev(`(()=>{const table=document.querySelector('.paper table'); const body=table?.tBodies[0]; if(!body) return false; const originals=[...body.rows]; for(let i=0;i<30;i++)for(const row of originals){const copy=row.cloneNode(true); copy.dataset.qaPrintClone="1"; body.appendChild(copy);}return true;})()`);
    const multi = await tryPrint("cetak banyak halaman", renderPdf, "cetak-qa-multi.pdf", 2);
    await ev(`document.querySelectorAll('[data-qa-print-clone]').forEach(node=>node.remove())`);
    check("X15b-pdf-multipage", multi.ok, multi.detail);
    const clicked = await ev(`(()=>{window.print=()=>{window.__qaPrintRequests=(window.__qaPrintRequests||0)+1;}; const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Cetak / PDF'&&!b.disabled);if(!button)return false;button.click();return true;})()`);
    const mounted = clicked && await poll(`!!document.querySelector('#tr-print-root') && window.__qaPrintRequests===1`, 5000, "akar tombol cetak");
    const direct = mounted ? await tryPrint("tombol Cetak/PDF", renderPdf, "cetak-qa-tombol.pdf") : { ok: false, detail: "akar cetak tidak terpasang" };
    check("X15c-pdf-tombol", direct.ok, direct.detail);

    // --- ekspor PDF offline (Simpan PDF, Ctrl+Shift+P): byte next_pdf_save dibaca ulang ---
    await writePaperText();
    await ev(`window.__QA_PDF__=null; document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"P",ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))`);
    const pdfSaved = await poll(`Array.isArray(window.__QA_PDF__) && window.__QA_PDF__.length>2000`, 15000, "byte PDF tersimpan");
    let exportOk = false, exportDetail = "byte PDF tidak tertangkap dari next_pdf_save";
    if (pdfSaved) {
      const b64 = await ev(`(()=>{const a=window.__QA_PDF__;let s="";for(let i=0;i<a.length;i+=4096)s+=String.fromCharCode.apply(null,a.slice(i,i+4096));return btoa(s);})()`);
      const r = inspectPdf("Simpan PDF", Buffer.from(b64, "base64"), "simpan-pdf.pdf");
      exportOk = r.ok; exportDetail = r.detail;
    }
    check("X15d-pdf-export", exportOk, exportDetail);

    // --- ekspor Excel (CSV RAB): blob ditangkap dan isinya diperiksa ---
    const csvClicked = await ev(`(()=>{const b=[...document.querySelectorAll('.ptool button')].find(x=>x.textContent.includes('Excel'));if(!b||b.disabled)return false;b.click();return true;})()`);
    const csvBlob = csvClicked && await poll(`(window.__QA_BLOBS__||[]).length>0`, 10000, "blob ekspor Excel");
    let csvOk = false, csvDetail = "tombol Excel tidak diklik";
    if (csvBlob) {
      const text = String(await ev(`(async()=>{const b=window.__QA_BLOBS__[window.__QA_BLOBS__.length-1];const r=await fetch(b.u);return await r.text();})()`));
      writeFileSync(join(e2eDir, "ekspor-rab.csv"), text, "utf8");
      const noUi = !/Navigator|Database Master|Properties|Ribbon|Status bar|tr-print-root/i.test(text);
      csvOk = text.includes("790000") && text.includes("Uraian Pekerjaan") && noUi;
      csvDetail = `CSV ${text.length} karakter; memuat 790000=${text.includes("790000")}; header=${text.includes("Uraian Pekerjaan")}; tanpa penanda UI=${noUi}; berkas=ekspor-rab.csv`;
    }
    check("X15e-excel-export", csvOk, csvDetail);
  }


  // --- X17 filter wilayah katalog (baca-saja): ganti konteks cari, total RAB tak berubah ---
  await ev(`(()=>{const els=[...document.querySelectorAll('button,[role="tab"]')];const t=els.find(e=>(e.textContent||'').trim()==='RAB')||els.find(e=>(e.textContent||'').trim().startsWith('RAB'));if(t)t.click();})()`);
  await sleep(500);
  await poll(`document.querySelectorAll('[data-row]').length>0`, 10000, "baris RAB kembali");
  await selectRowsAB();
  const catOpened17 = await openCatalog();
  await sleep(500);
  const regionSel = await ev(`(()=>{const el=document.querySelector('[aria-label="Wilayah katalog"]');return el?{value:el.value,options:[...el.options].map(o=>o.value)}:null;})()`);
  let x17Ok = false, x17Detail = `panel=${catOpened17} regionSel=${JSON.stringify(regionSel)}`;
  if (catOpened17 && regionSel && regionSel.options.includes("B")) {
    await ev(`(()=>{const el=document.querySelector('[aria-label="Wilayah katalog"]');const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(el,'B');el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await sleep(900);
    const footNow17 = await footJumlah();
    const callsNow17 = await ev(`(window.__QA_FIXTURE__?.calls||[]).filter(c=>c.cmd==='next_catalog_search').map(c=>c.args&&c.args.region)`);
    x17Ok = footNow17 === "790000" && (callsNow17 || []).includes("B");
    x17Detail += ` Jumlah tetap790000=${footNow17 === "790000"} regionDicari=${JSON.stringify(callsNow17)}`;
  }
  check("X17-wilayah-filter", x17Ok, x17Detail);

  // --- audit IPC fixture: jalur adapter nyata yang dipakai ---
  const need = ["next_catalog_status", "next_catalog_search", "next_catalog_detail", "next_compute"];
  const auditOk = need.every((c) => (auditCalls || []).includes(c));
  check("X16-audit-ipc", auditOk, `perintah fixture tercatat=${JSON.stringify([...new Set(auditCalls || [])])} (butuh ${need.join(",")})`);
} catch (e) {
  check("X-sistem", false, e.message);
} finally {
  try { client?.ws?.close(); } catch { /* abaikan */ }
  try { child.kill(); } catch { /* abaikan */ }
  await sleep(800);
  for (let i = 0; i < 6; i++) { try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; } catch { await sleep(600); } }
  try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
}

function finish(code) {
  const report = {
    tool: "next/tools/qa/e2e-panel.mjs", generatedAt: new Date().toISOString(),
    node: process.version, browser: edgeExe,
    snapshotSha256_16: { "src/panels/CatalogReview.tsx": sha("src/panels/CatalogReview.tsx"), "src/panels/RabDocument.tsx": sha("src/panels/RabDocument.tsx"), "src/adapters/national.ts": sha("src/adapters/national.ts") },
    auditCalls,
    summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length },
    checks: results,
  };
  writeFileSync(join(e2eDir, "e2e-panel.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[e2e] ringkasan pass=${report.summary.pass}/${report.summary.total} bukti=${join(e2eDir, "e2e-panel.json")}`);
  process.exit(code);
}
finish(results.some((r) => !r.pass) ? 1 : 0);
