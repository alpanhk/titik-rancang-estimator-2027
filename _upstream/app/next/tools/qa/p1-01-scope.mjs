// QA P1-01 (S-Curve scope) — uji INTERAKTIF pemilih cakupan Kurva S di browser
// (Edge headless, profil terpisah) pada bundel resmi dengan benih Multi-RAB dua gedung.
// Membuktikan pemilih UI Parameter Laporan benar-benar mengubah angka Dokumen 29:
// RAB aktif = 100%, Gedung A = 100%, Gedung B = 50%, Seluruh proyek = 62,5% (minggu 2),
// PV akhir 100.000 / 300.000 / 400.000. Cakupan tidak valid ditahan dengan alasan.
// Jalankan dari app/next:
//   node tools/qa/p1-01-scope.mjs [--out <dir>]
// Bukti: <out>/p1-01-scope.json + tangkapan layar.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const outArg = process.argv.indexOf("--out");
const outDir = resolve(outArg >= 0 ? process.argv[outArg + 1] : join(nextRoot, "..", "koordinasi", "qa", "p1-01"));
mkdirSync(outDir, { recursive: true });
const results = [];
const check = (id, pass, detail) => { results.push({ id, pass: !!pass, detail: String(detail).slice(0, 600) }); console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 170)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- bundel resmi demo (offline) ---
const demoHtml = join(outDir, "demo-p1-01-scope.html");
rmSync(demoHtml, { force: true });
const build = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
check("B0-bundel-resmi", build.status === 0 && existsSync(demoHtml), build.status === 0 ? "bundel demo dibangun" : ((build.stdout || "") + (build.stderr || "")).slice(-300));
if (!existsSync(demoHtml)) finish(2);

const edgeExe = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));
if (!edgeExe) { check("B0-edge", false, "Edge/Chrome tidak ditemukan"); finish(2); }

// --- benih Multi-RAB: Gedung A 100.000 (2 minggu), Gedung B 300.000 (4 minggu) ---
const info = (name) => ({ name, lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA P1-01", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 2, luas: 0, lantai: 1, rounding: 1, schema: 7 });
const root = {
  id: "QA-P101", hasModel: false, info: info("Proyek QA P1-01 Kurva S"),
  items: [
    { id: "gA", level: 0, type: "group", name: "Bab Gedung A" },
    { id: "iA", level: 1, type: "item", name: "Item Gedung A", unit: "m2", qty: 1, price: 100000 },
  ],
  notes: {}, sched: { gA: { start: 0, dur: 2 } }, prog: {}, act: {},
  schedule: { calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5, 6], holidays: [] } },
};
root.multiRab = {
  version: 1,
  activeId: "RA",
  nodes: [
    { id: "GA", parentId: null, kind: "gedung", name: "Gedung A" },
    { id: "RA", parentId: "GA", kind: "rab", name: "RAB A" },
    { id: "GB", parentId: null, kind: "gedung", name: "Gedung B" },
    { id: "RB", parentId: "GB", kind: "rab", name: "RAB B" },
  ],
  // Kontrak A1: sheet nonaktif berbagi identitas kontainer proyek induk.
  sheets: {
    RB: {
      ...root, multiRab: undefined,
      info: info("Proyek QA P1-01 Kurva S"),
      items: [
        { id: "gB", level: 0, type: "group", name: "Bab Gedung B" },
        { id: "iB", level: 1, type: "item", name: "Item Gedung B", unit: "m2", qty: 1, price: 300000 },
      ],
      sched: { gB: { start: 0, dur: 4 } },
    },
  },
};
delete root.multiRab.sheets.RB.multiRab;
const seedState = { projects: { "QA-P101": root }, order: ["QA-P101"], activeId: "QA-P101", dirty: {}, savedAt: { "QA-P101": 1700000000000 }, log: [] };
// Setelan UI terakhir sengaja berisi gedung yang tidak ada lagi di pohon: cakupan lama
// harus ditahan dengan alasan, bukan diam-diam menjadi RAB aktif.
const installerSrc = 'try{if(!localStorage.getItem("qa-p101-seeded")){localStorage.setItem("tr.project.v1",' + JSON.stringify(JSON.stringify(seedState)) + ');localStorage.setItem("tr.docstate.v1",' + JSON.stringify(JSON.stringify({ v: { "lap.scheduleScope": "gedung:HILANG" } })) + ');localStorage.setItem("qa-p101-seeded","1");}}catch(e){}';

const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const profileDir = join(outDir, "edge-profile-p1-01");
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
  if (label) console.log(`[p1-01-scope] poll timeout: ${label}`);
  return false;
};
async function shot(name) { const s = await client.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(outDir, name), Buffer.from(s.data, "base64")); }

// Pembaca tabel Kurva S: baris data mingguan (kolom 4 = klasik, kolom 5 = lintas RAB).
const BACA = `(()=>{
  const paper=document.querySelector('.paper'); if(!paper) return null;
  const num=(s)=>{const m=String(s||'').replace(/[^0-9.,-]/g,'');if(!m)return null;const n=Number(m.replace(/\\./g,'').replace(',','.'));return isFinite(n)?n:null;};
  const t=paper.querySelector('table'); if(!t) return null;
  const rows=[...t.querySelectorAll('tr')].map(tr=>[...tr.children].map(td=>td.textContent.trim()));
  // Kolom Minggu ber-jenis num sehingga tampil "0,00"; baris lain diawali teks jalur.
  const data=rows.map(r=>{const w=num(r[0]);return r.length>=4 && w!==null && Number.isInteger(w) ? (r.length>=5?{week:w,plan:num(r[2]),pv:num(r[4])}:{week:w,plan:num(r[1]),pv:num(r[3])}) : null;}).filter(Boolean);
  return {rows:data, head:(paper.textContent||'').replace(/\\s+/g,' ').slice(0,160)};
})()`;

// PDF fisik Dokumen 29: cetak media print lalu baca ulang dengan PyMuPDF
// (tools/qa/pdf-angka.py) - bukan pemeriksaan stream mentah/zlib.
async function cekPdf(nama, harapan) {
  let detail = "belum dicoba";
  let ok = false;
  await client.send("Emulation.setEmulatedMedia", { media: "print" });
  try {
    const pdf = await client.send("Page.printToPDF", { printBackground: true, preferCSSPageSize: true });
    const pdfPath = join(outDir, nama);
    writeFileSync(pdfPath, Buffer.from(pdf.data, "base64"));
    const ex = spawnSync("py", [join(here, "pdf-angka.py"), pdfPath, ...harapan.map(String)], { encoding: "utf8" });
    if (ex.status === 0) {
      const hasil = JSON.parse(ex.stdout);
      ok = Object.values(hasil.found).every(Boolean) && hasil.pages >= 1;
      detail = `halaman=${hasil.pages} ditemukan=${JSON.stringify(hasil.found)}`;
    } else detail = `ekstraksi gagal: ${((ex.stderr || "") + (ex.stdout || "")).trim().slice(0, 200)}`;
  } catch (e) {
    detail = `printToPDF gagal: ${e.message}`;
  }
  await client.send("Emulation.setEmulatedMedia", { media: "screen" });
  check(`B6-${nama}`, ok, detail);
}

const setScope = (value) => ev(`(()=>{const el=document.querySelector('[data-testid="lap-cakupan-kurva-s"]');if(!el)return 'tidak-ada';const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('change',{bubbles:true}));return el.value;})()`);
const approx = (a, b, tol = 0.01) => a !== null && a !== undefined && Math.abs(a - b) <= tol;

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
  check("B1-app-termuat", await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 120000, "app benih"), "aplikasi demo termuat dengan benih Multi-RAB");

  // Pratinjau Laporan lalu Parameter Laporan (pola QA dokumen60 yang sudah terbukti).
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"p",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await poll(`!!document.querySelector('.paper')`, 20000, "paper awal");
  await ev(`document.querySelector('[data-act="palette"], .tb-search')?.click()`);
  await sleep(300);
  await ev(`(()=>{const el=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('Ketik nama'));if(!el)return;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,'Parameter Laporan');el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
  await sleep(600);
  await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Parameter Laporan'));b&&b.click();})()`);
  await sleep(800);
  await ev(`document.querySelector('[data-rep="r29"]')?.click()`);
  const hasSelect = await poll(`!!document.querySelector('[data-testid="lap-cakupan-kurva-s"]')`, 20000, "pemilih cakupan");
  check("B2-pemilih-cakupan-ada", hasSelect, "pemilih Cakupan Kurva S tampil untuk proyek Multi-RAB");
  const opsi = await ev(`[...document.querySelectorAll('[data-testid="lap-cakupan-kurva-s"] option')].map(o=>o.value)`);
  check("B3-empat-cakupan", ["aktif", "gedung-aktif", "semua", "gedung:GA", "gedung:GB"].every((v) => (opsi || []).includes(v)), `opsi=${JSON.stringify(opsi)}`);

  // Cakupan tersimpan yang gedungnya sudah hilang: ditahan dengan alasan, bukan fallback diam.
  const ditahan = await poll(`(()=>{const t=document.querySelector('.paper')?.textContent||'';return /tidak ditemukan/.test(t)&&/ditahan/i.test(t);})()`, 15000, "cakupan tidak sah tersimpan");
  check("B5-cakupan-tidak-sah-ditahan", ditahan, (await ev(`(document.querySelector('.paper')?.textContent||'').replace(/\\s+/g,' ').slice(0,220)`)));
  await shot("cakupan-tidak-sah.png");

  const kasus = [
    ["aktif", 100, 100000, "RAB aktif = Gedung A"],
    ["gedung-aktif", 100, 100000, "Gedung aktif = Gedung A"],
    ["gedung:GA", 100, 100000, "Gedung A"],
    ["gedung:GB", 50, 300000, "Gedung B"],
    ["semua", 62.5, 400000, "Seluruh proyek"],
  ];
  for (const [scope, plan2, pvAkhir, label] of kasus) {
    const hasilSet = await setScope(scope);
    const ok = await poll(`(()=>{const b=(${BACA});if(!b||!b.rows.length)return false;const akhir=b.rows[b.rows.length-1];return Math.abs(akhir.pv-${pvAkhir})<0.01;})()`, 15000, `nilai ${scope}`);
    const baca = await ev(BACA);
    const minggu2 = baca?.rows.find((r) => r.week === 2);
    const akhir = baca?.rows.at(-1);
    check(`B4-${scope}`, ok && approx(minggu2?.plan, plan2) && approx(akhir?.pv, pvAkhir),
      `${label}: set=${hasilSet}, minggu2 rencana=${minggu2?.plan} (harap ${plan2}), PV akhir=${akhir?.pv} (harap ${pvAkhir})`);
    await shot(`cakupan-${scope.replace(/[^a-z0-9-]/gi, "_")}.png`);
    await cekPdf(`cakupan-${scope.replace(/[^a-z0-9-]/gi, "_")}.pdf`, [plan2, pvAkhir]);
  }

} catch (e) {
  check("B-sistem", false, e.message);
} finally {
  try { client?.ws?.close(); } catch { /* abaikan */ }
  try { child.kill(); } catch { /* abaikan */ }
  await sleep(800);
  for (let i = 0; i < 6; i++) { try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; } catch { await sleep(600); } }
  try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
}

function finish(code) {
  const report = { tool: "next/tools/qa/p1-01-scope.mjs", generatedAt: new Date().toISOString(), node: process.version, browser: edgeExe, summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length }, checks: results };
  writeFileSync(join(outDir, "p1-01-scope.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[p1-01-scope] ringkasan pass=${report.summary.pass}/${report.summary.total}`);
  process.exit(code);
}
finish(results.some((r) => !r.pass) ? 1 : 0);
