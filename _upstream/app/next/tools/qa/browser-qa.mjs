// QA agen 5 — uji browser lokal (Edge headless, profil terpisah) atas demo offline.
// Jalur: node tools/qa/browser-qa.mjs [--keep-profile]
// Membangun demo bila belum ada (tools/bundle-demo.mjs --out koordinasi/qa/demo-qa.html),
// mengemudi lewat CDP/WebSocket bawaan Node: keyboard grid, pemilih AHSP, tempel→pratinjau→
// terapkan→Ctrl+Z, Enter tidak menyetujui massal, zoom 100–150% × layar 1366×768 & 1920×1080.
// Bukti: koordinasi/qa/browser-qa.json + koordinasi/qa/shots/*.png. Demo & profil dihapus
// sesudah jalan (script membangun ulang bila dijalankan lagi). Keluar 1 bila ada cek FAIL.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const qaDir = resolve(nextRoot, "..", "koordinasi", "qa");
const shotsDir = join(qaDir, "shots");
mkdirSync(shotsDir, { recursive: true });
const keepProfile = process.argv.includes("--keep-profile");
const results = [];
const check = (id, pass, detail) => { results.push({ id, pass: !!pass, detail: String(detail).slice(0, 400) }); console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 160)}`); };
const sha = (rel) => { try { return createHash("sha256").update(readFileSync(join(nextRoot, rel))).digest("hex").slice(0, 16); } catch { return "tidak-ada"; } };

// --- build demo bila belum ada; bila bundel patah (mis. impor CSS panel), catat temuan
// lalu mundur ke dev server Next lokal agar bukti UI tetap dapat diambil (R7, agen2/tooling).
const demoHtml = join(qaDir, "demo-qa.html");
if (!process.env.QA_REUSE_DEMO) { try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ } }
let demoUrl = null, devChild = null;
const DEV_PORT = 3199;
if (!existsSync(demoHtml)) {
  // Utama: bundel resmi. Bila patah (temuan BD1), bangun dengan varian QA ber-loader CSS.
  const b = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  if (b.status !== 0) {
    const firstErr = ((b.stdout || "") + (b.stderr || "")).split("\n").find((l) => l.includes("ERROR")) || "build gagal";
    check("BD1-bundle-demo", false, `bundel demo resmi gagal: ${firstErr.trim().slice(0, 200)} — bukti memakai tools/qa/build-demo.mjs`);
    const b2 = spawnSync(process.execPath, [join(here, "build-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
    if (b2.status !== 0) console.error(b2.stdout, b2.stderr);
  }
}
if (existsSync(demoHtml)) {
  demoUrl = pathToFileURL(demoHtml).href;
} else {
  const nextBin = join(nextRoot, "node_modules", "next", "dist", "bin", "next");
  devChild = spawn(process.execPath, [nextBin, "dev", "--webpack", "-p", String(DEV_PORT)], { cwd: nextRoot, windowsHide: true, stdio: "ignore" });
  demoUrl = `http://127.0.0.1:${DEV_PORT}/`;
  const t0 = Date.now(); let up = false;
  while (Date.now() - t0 < 150000) {
    try { const r = await fetch(demoUrl, { redirect: "manual" }); if (r.status < 500) { up = true; break; } } catch { /* tunggu */ }
    await new Promise((r) => setTimeout(r, 1000));
  }
  if (!up) { console.error("[qa-browser] dev server tidak bangun"); try { devChild.kill(); } catch { /* abaikan */ } process.exit(2); }
  console.log(`[qa-browser] cadangan dev server: ${demoUrl}`);
}
const edgeExe = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));
if (!edgeExe) { console.error("[qa-browser] Edge/Chrome tidak ditemukan"); process.exit(2); }

// --- port bebas + profil terpisah khusus QA ---
const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
const profileDir = join(qaDir, "edge-profile");
if (!profileDir.startsWith(qaDir)) { console.error("[qa-browser] profil di luar koordinasi/qa — berhenti"); process.exit(2); }
rmSync(profileDir, { recursive: true, force: true });
const child = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars",
  `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"], { windowsHide: true, stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitTarget(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* tunggu browser bangun */ }
    await sleep(250);
  }
  throw new Error("target CDP tidak muncul");
}

let seq = 0; const pending = new Map(); let ws;
function send(method, params = {}) {
  return new Promise((res, rej) => {
    const id = ++seq; pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); rej(new Error(`timeout ${method}`)); } }, 20000);
  });
}
const ev = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate gagal");
  return r.result?.value;
};
const poll = async (expr, timeout = 15000, label = expr) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { try { if (await ev(expr)) return true; } catch { /* navigasi ulang dsb */ } await sleep(120); }
  console.log(`[qa-browser] poll timeout: ${label}`);
  return false;
};
const key = (exprTarget, k, opts = "") => ev(`(()=>{const t=${exprTarget};if(!t)return; t.focus&&t.focus({preventScroll:true});
  t.dispatchEvent(new KeyboardEvent("keydown",{key:"${k}",bubbles:true,cancelable:true${opts}}));})()`);

// Profil baru membuka proyek kosong (onboarding pengguna baru), sehingga uji
// keyboard grid tidak punya baris untuk dinavigasi. Pasang benih proyek
// sintetis sebelum halaman dimuat (pola sama dengan tools/qa/a11y-audit.mjs);
// tidak menyentuh berkas atau data pengguna.
const seedProject = {
  id: "QA-UI", hasModel: false,
  info: { name: "Proyek QA UI", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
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
const seedState = { projects: { "QA-UI": seedProject }, order: ["QA-UI"], activeId: "QA-UI", dirty: {}, savedAt: { "QA-UI": 1700000000000 }, log: [] };
const seedSrc = `try{if(!localStorage.getItem("qa-browser-seeded")){localStorage.setItem("tr.project.v1",${JSON.stringify(JSON.stringify(seedState))});localStorage.setItem("qa-browser-seeded","1");}}catch(e){}`;

try {
  ws = new WebSocket(await waitTarget());
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener("open", res, { once: true }); ws.addEventListener("error", rej, { once: true }); });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: seedSrc });
  await send("Page.navigate", { url: demoUrl });
  check("B0-app-termunt", await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 120000, ".app+baris"), `dimuat dari ${demoUrl}`);

  const ROW = `document.querySelector('.rr.sel')?.dataset.row`;
  const COL = `document.querySelector('.rc.cur')?.dataset.col`;
  const FOOTITEMS = `(()=>{const m=(document.querySelector('.rab-foot span')?.textContent||'').match(/^\\s*([\\d.]+)/);return m?parseInt(m[1].replace(/\\./g,'')):0})()`;
  const SCROLL = `document.querySelector('.rab-scroll')`;

  // --- navigasi keyboard dasar ---
  await ev(`${SCROLL}.focus()`);
  const row0 = await ev(ROW);
  await key(SCROLL, "ArrowDown");
  await poll(`${ROW} && ${ROW}!=='${row0}'`, 5000, "baris berganti sesudah ArrowDown");
  check("B1-panah-bawah", (await ev(ROW)) !== row0, `aktif ${row0} -> ${await ev(ROW)}`);
  const col0 = await ev(COL);
  const colOrder = await ev(`[...document.querySelectorAll('.rh [data-col]')].map(e=>e.dataset.col)`);
  await key(SCROLL, "Tab");
  const col1 = await ev(COL);
  check("B2-tab-kanan", colOrder.indexOf(col1) === colOrder.indexOf(col0) + 1, `${col0} -> ${col1}`);
  await ev(`${SCROLL}.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",shiftKey:true,bubbles:true,cancelable:true}))`);
  check("B3-shift-tab-kiri", (await ev(COL)) === col0, `${col1} -> ${await ev(COL)}`);

  // --- pemilih AHSP: klik sel ahsp baris item pertama, ketik, panah, Esc berjenjang ---
  await ev(`document.querySelector('.rr.it [data-col="ahsp"]')?.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,cancelable:true,button:0}))`);
  await key(SCROLL, "Enter");
  const hasEditor = await poll(`!!document.querySelector('.cell-ed')`, 5000, "editor AHSP terbuka");
  check("B4-enter-buka-editor", hasEditor, "Enter pada sel ahsp");
  if (hasEditor) {
    await ev(`(()=>{const i=document.querySelector('.cell-ed');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      set.call(i,'a');i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const nHits = await poll(`document.querySelectorAll('.ahsp-hit').length`, 8000, "hit pemilih") ? await ev(`document.querySelectorAll('.ahsp-hit').length`) : 0;
    check("B5-picker-maks8", nHits >= 1 && nHits <= 8, `${nHits} hit tampak`);
    if (nHits > 1) {
      await key(`document.querySelector('.cell-ed')`, "ArrowDown");
      await sleep(250);
      const onIdx = await ev(`[...document.querySelectorAll('.ahsp-hit')].findIndex(e=>e.classList.contains('on'))`);
      check("B6-panah-picker", onIdx >= 1, `sorotan pada hit indeks ${onIdx}`);
    }
    await key(`document.querySelector('.cell-ed')`, "Escape");
    await sleep(300);
    const popGone = !(await ev(`!!document.querySelector('.ahsp-pop')`));
    const edStill = !!(await ev(`!!document.querySelector('.cell-ed')`));
    check("B7-esc-tutup-daftar", popGone && edStill, `popGone=${popGone} editorTetap=${edStill}`);
    await key(`document.querySelector('.cell-ed') || document.body`, "Escape");
    await poll(`!document.querySelector('.cell-ed')`, 5000, "editor batal");
    check("B8-esc-batal-edit", !(await ev(`!!document.querySelector('.cell-ed')`)) && (await ev(`${SCROLL}===document.activeElement`)), "fokus kembali ke grid");
  }

  // --- tempel: pratinjau, Enter biasa tidak menerapkan, terapkan, Ctrl+Z ---
  const items0 = await ev(FOOTITEMS);
  const TAB = String.fromCharCode(9), NL = String.fromCharCode(10);
  const pasteTwo = ["Baris QA browser", "m2", "2", "5000"].join(TAB) + NL + ["Baris QA dua", "m2", "3", "7000"].join(TAB);
  await ev(`(()=>{const s=${SCROLL};s.focus();const dt=new DataTransfer();dt.setData('text/plain',${JSON.stringify(pasteTwo)});
    s.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));})()`);
  const dlg = await poll(`!!document.querySelector('[data-act="paste-apply"]')`, 8000, "dialog pratinjau tempel");
  check("B9-tempel-pratinjau", dlg, "paste memunculkan pratinjau, belum mengubah RAB");
  check("B10-belum-berubah", (await ev(FOOTITEMS)) === items0, `pekerjaan tetap ${items0} selama pratinjau`);
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}))`);
  await sleep(400);
  check("B11-enter-tidak-menerapkan", !!(await ev(`!!document.querySelector('[data-act="paste-apply"]')`)), "Enter biasa tidak menyetujui tempel");
  await ev(`document.querySelector('[data-act="paste-apply"]')?.click()`);
  await poll(`${FOOTITEMS}===${items0}+2`, 8000, "2 baris diterapkan");
  check("B12-terapkan-tempel", (await ev(FOOTITEMS)) === items0 + 2, `pekerjaan ${items0} -> ${await ev(FOOTITEMS)}`);
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))`);
  await poll(`${FOOTITEMS}===${items0}`, 8000, "Ctrl+Z mengembalikan");
  check("B13-ctrl-z-satu-transaksi", (await ev(FOOTITEMS)) === items0, `sesudah Ctrl+Z pekerjaan=${await ev(FOOTITEMS)}`);

  // --- tempel 100 baris: waktu sampai pratinjau, Esc batal tanpa ubah ---
  const paste100 = Array.from({ length: 100 }, (_, i) => ["Baris QA 100-" + i, "m2", String(i + 1), "10000"].join(TAB)).join(NL);
  const t0 = Date.now();
  await ev(`(()=>{const s=${SCROLL};s.focus();const dt=new DataTransfer();dt.setData('text/plain',${JSON.stringify(paste100)});
    s.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));})()`);
  const dlg100 = await poll(`!!document.querySelector('[data-act="paste-apply"]')`, 15000, "pratinjau 100 baris");
  const pasteMs = Date.now() - t0;
  check("B14-pratinjau-100-baris", dlg100 && pasteMs <= 2000, `pratinjau 100 baris dalam ${pasteMs} ms (batas 2000)`);
  await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`);
  await sleep(400);
  check("B15-esc-batal-tempel", !(await ev(`!!document.querySelector('[data-act="paste-apply"]')`)) && (await ev(FOOTITEMS)) === items0, "Esc membatalkan; RAB tak berubah");

  // --- zoom tombol: 100% -> 120% -> klik label kembali 100% ---
  await ev(`document.querySelector('[aria-label="Perbesar"]')?.click()`);
  await ev(`document.querySelector('[aria-label="Perbesar"]')?.click()`);
  await sleep(300);
  const zoomLbl = await ev(`document.querySelector('.zoomlbl')?.textContent`);
  check("B16-zoom-tombol", zoomLbl === "120%", `label zoom=${zoomLbl}`);
  await ev(`document.querySelector('.zoomlbl')?.click()`);
  await sleep(200);
  check("B17-zoom-reset", (await ev(`document.querySelector('.zoomlbl')?.textContent`)) === "100%", "klik label mengembalikan 100%");

  // --- layar & skala: tangkapan + atribut keterlihatan ---
  const views = [
    ["1366x768-100", 1366, 768, 1], ["1366x768-125", 1366, 768, 1.25], ["1366x768-150", 1366, 768, 1.5],
    ["1920x1080-100", 1920, 1080, 1], ["1920x1080-150", 1920, 1080, 1.5],
  ];
  for (const [label, w, h, dsf] of views) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dsf, mobile: false });
    await sleep(450);
    const vis = await ev(`(()=>{const r=e=>{const b=e?.getBoundingClientRect();return b?{t:Math.round(b.top),b:Math.round(b.bottom)}:null};
      return {H:innerHeight, cur:r(document.querySelector('.rc.cur')), foot:r(document.querySelector('.rab-foot')), head:r(document.querySelector('.rh')),
        selCur:!!document.querySelector('.rc.cur'), selFoot:!!document.querySelector('.rab-foot'), selHead:!!document.querySelector('.rh')};})()`);
    const shot = await send("Page.captureScreenshot", { format: "png" });
    const file = join(shotsDir, `shot-${label}.png`);
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    const okVis = vis && vis.cur && vis.foot && vis.head && vis.cur.t >= 0 && vis.cur.b <= vis.H && vis.foot.b <= vis.H + 1 && vis.foot.t >= 0 && vis.head.t >= 0;
    check(`B18-${label}`, okVis, `H=${vis?.H} cur=${JSON.stringify(vis?.cur)} foot=${JSON.stringify(vis?.foot)} head=${JSON.stringify(vis?.head)} berkas=shots/shot-${label}.png`);
  }

  var perfOut = { pastePreview100ms: pasteMs };
} catch (e) {
  check("B-sistem", false, e.message);
  var perfOut = {};
} finally {
  try { ws?.close(); } catch { /* abaikan */ }
  try { child.kill(); } catch { /* abaikan */ }
  if (devChild) { try { spawnSync("taskkill", ["/PID", String(devChild.pid), "/T", "/F"], { stdio: "ignore" }); } catch { /* abaikan */ } }
  await sleep(800);
  if (!keepProfile) {
    for (let i = 0; i < 6; i++) {
      try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; }
      catch { await sleep(600); }
    }
  }
  try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
}

const report = {
  tool: "next/tools/qa/browser-qa.mjs", generatedAt: new Date().toISOString(),
  node: process.version, browser: edgeExe,
  snapshotSha256_16: { "src/panels/RabDocument.tsx": sha("src/panels/RabDocument.tsx"), "src/panels/gridIO.ts": sha("src/panels/gridIO.ts"), "src/panels/PasteReview.tsx": sha("src/panels/PasteReview.tsx"), "src/panels/CatalogReview.tsx": sha("src/panels/CatalogReview.tsx") },
  perf: perfOut || {},
  summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length },
  checks: results,
};
writeFileSync(join(qaDir, "browser-qa.json"), JSON.stringify(report, null, 2), "utf8");
console.log(`[qa-browser] ringkasan pass=${report.summary.pass}/${report.summary.total} bukti=${join(qaDir, "browser-qa.json")}`);
process.exit(report.summary.fail ? 1 : 0);
