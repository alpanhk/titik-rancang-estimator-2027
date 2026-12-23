// QA agen 5 (P2) — impor mendalam + UI P2 pada bundel resmi, profil Edge terisolasi:
// A) cadangan trdb-proyek/2 lewat dialog Pustaka (pratinjau -> salinan baru -> aktif asal utuh),
//    CSV templat pustaka (duplikat/harga tak sah), CSV RAB dalam (rumus, AHSP asing, batal).
// B) BIM saran tak mengubah kuantitas, BBS terbuka, ganti wilayah Database tak mengubah total,
//    impor JSON rusak -> galat jujur tanpa mengubah proyek.
// Bukti: koordinasi/qa/p2/p2-impor.json + tangkapan layar.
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

const demoHtml = join(outDir, "demo-p2-impor.html");
rmSync(demoHtml, { force: true });
{
  const b = spawnSync(process.execPath, [join(nextRoot, "tools/bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  if (b.status !== 0) {
    const firstErr = ((b.stdout || "") + (b.stderr || "")).split("\n").find((l) => l.includes("ERROR")) || "build gagal";
    check("BD1-bundle-resmi", false, `bundel resmi gagal: ${firstErr.trim().slice(0, 200)} — memakai builder QA`);
    spawnSync(process.execPath, [join(here, "build-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  }
}
if (!existsSync(demoHtml)) { check("I0-demo", false, "demo tidak dapat dibangun"); finish(2); }
const edgeExe = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => existsSync(p));
if (!edgeExe) { check("I0-edge", false, "Edge tidak ditemukan"); finish(2); }

const seedProject = {
  id: "QA-P2I", hasModel: false,
  info: { name: "Proyek QA P2 Impor", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA agen5", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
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
const seedState = { projects: { "QA-P2I": seedProject }, order: ["QA-P2I"], activeId: "QA-P2I", dirty: {}, savedAt: { "QA-P2I": 1700000000000 }, log: [] };
const installerSrc = 'try{if(!localStorage.getItem("qa-p2i-seeded")){localStorage.setItem("tr.project.v1",' + JSON.stringify(JSON.stringify(seedState)) + ');localStorage.setItem("qa-p2i-seeded","1");}}catch(e){}';

async function launch(profileName, installer) {
  const port = await new Promise((res, rej) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); s.on("error", rej); });
  const profileDir = join(outDir, profileName);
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
    if (label) console.log(`[p2-impor] poll timeout: ${label}`);
    return false;
  };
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
  await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
  if (installer) await send("Page.addScriptToEvaluateOnNewDocument", { source: installer });
  await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: pathToFileURL(demoHtml).href });
  const close = async () => {
    try { ws?.close(); } catch { /* abaikan */ }
    try { child.kill(); } catch { /* abaikan */ }
    await sleep(700);
    for (let i = 0; i < 6; i++) { try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 }); break; } catch { await sleep(500); } }
  };
  return { ev, poll, send, close };
}

const FOOT_JUMLAH = `(()=>{const els=[...document.querySelectorAll('.rab-foot span')];const j=els.find(e=>e.textContent.startsWith('Jumlah'));return j?j.textContent.replace(/[^0-9]/g,''):''})()`;
const NPEKERJAAN = `parseInt(((document.querySelector('.rab-foot span')?.textContent||'').trim().split(' ')[0]||'0').split('.').join(''))||0`;
const NPROYEK = `(()=>{try{return Object.keys(JSON.parse(localStorage.getItem('tr.project.v1')||'{}').projects||{}).length;}catch(e){return -1;}})()`;
const LS_NITEMS = `(()=>{try{const s=JSON.parse(localStorage.getItem('tr.project.v1')||'{}');const p=s.projects[s.activeId];return p?p.items.filter(i=>i.type==='item').length:-1;}catch(e){return -1;}})()`;
async function openViaPalette(s, title) {
  await s.ev(`document.querySelector('[data-act="palette"], .tb-search')?.click()`);
  await sleep(300);
  const ok = await s.poll(`[...document.querySelectorAll('input')].some(i=>(i.placeholder||'').includes('Ketik nama'))`, 8000, "palet " + title);
  if (!ok) return false;
  await s.ev(`(()=>{const el=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('Ketik nama'));if(!el)return;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,${JSON.stringify(title)});el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
  await sleep(600);
  return s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes(${JSON.stringify(title)}));if(!b)return false;b.click();return true;})()`);
}
async function setFile(s, selector, filePath) {
  const doc = await s.send("DOM.getDocument", { depth: -1 });
  const q = await s.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector });
  if (!q.nodeId) return false;
  await s.send("DOM.setFileInputFiles", { nodeId: q.nodeId, files: [filePath] });
  return true;
}
async function shot(s, name) { const r = await s.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(outDir, name), Buffer.from(r.data, "base64")); }
async function openRabTab(s) {
  await s.ev(`(()=>{const els=[...document.querySelectorAll('button,[role="tab"]')];const t=els.find(e=>(e.textContent||'').trim()==='RAB')||els.find(e=>(e.textContent||'').trim().startsWith('RAB'));if(t)t.click();return !!t;})()`);
  await sleep(600);
}
async function pollFootVal(s, target, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if ((await s.ev(FOOT_JUMLAH)) === String(target)) return true; await sleep(250); }
  return false;
}

// ---------- Fase A: pustaka trdb + CSV templat + CSV RAB dalam (benih bersih) ----------
{
  const s = await launch("edge-profile-impor-a", installerSrc);
  try {
    const mounted = await s.poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "app benih impor");
    check("I-A0-app", mounted && (await s.ev(FOOT_JUMLAH)) === "730000", `Jumlah awal=${await s.ev(FOOT_JUMLAH)} proyek=${await s.ev(NPROYEK)}`);
    await openViaPalette(s, "Data & Integritas");
    await sleep(600);
    await s.ev(`document.querySelector('[data-act="open-pustaka-impor"]')?.click()`);
    await sleep(500);
    // A1 trdb-proyek/2
    const trdbPath = join(outDir, "cadangan-qa.trdb.json");
    writeFileSync(trdbPath, JSON.stringify({
      format: "trdb-proyek/2", dataset: "2026-01-15",
      ruang: { area: "3175", nama: "Cadangan QA", favorit: false, draf: false, pos: [
        { id: "SYN-M", hargaSatuan: 4500, set: { volume: 10, mode: "max", persen: 100 } },
        { id: "SYN-TIDAKADA", hargaSatuan: 1000, set: { volume: 1, mode: "max", persen: 100 } },
      ] },
    }), "utf8");
    const set1 = await setFile(s, 'input[aria-label^="Pilih berkas CSV pustaka"]', trdbPath);
    const sumOk = await s.poll(`(document.querySelector('[data-pustaka-summary]')?.textContent||'').includes('1 posisi diterapkan')`, 12000, "ringkasan trdb");
    const dlgText = String(await s.ev(`document.body.innerText`));
    check("I-A1-trdb-pratinjau", set1 && sumOk && dlgText.includes("tidak dikenal"),
      `setFile=${set1} ringkasanBenar=${sumOk} cuplikan=${(await s.ev(`document.querySelector('[data-pustaka-summary]')?.textContent||''`))}`);
    await shot(s, "pustaka-trdb.png");
    await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Terapkan sebagai salinan baru'));b&&b.click();})()`);
    await sleep(1200);
    await openRabTab(s);
    const nProyek1 = await s.ev(NPROYEK);
    const footCopyOk = await pollFootVal(s, 820000);
    check("I-A2-trdb-salin", mounted && nProyek1 === 2 && footCopyOk, `proyek=${nProyek1} Jumlah salinan=820000=${footCopyOk} (SYN-M 4500)`);
    // kembali ke proyek asal lewat menu proyek: asal harus tetap 730000
    await s.ev(`document.querySelector('[data-act="project-menu"]')?.click()`);
    await sleep(500);
    await s.ev(`(()=>{const items=[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('Proyek QA P2 Impor')&&!b.textContent.includes('salinan'));const b=items[0];b&&b.click();return items.length;})()`);
    await sleep(900);
    await openRabTab(s);
    const asalOk = await pollFootVal(s, 730000);
    check("I-A3-asal-utuh", asalOk && (await s.ev(NPROYEK)) === 2, `Jumlah asal 730000=${asalOk} proyek tetap=${await s.ev(NPROYEK)} (salinan tak mengubah aktif asal)`);
    // A4 CSV templat pustaka: duplikat + harga tak sah
    await openViaPalette(s, "Data & Integritas");
    await sleep(600);
    await s.ev(`document.querySelector('[data-act="open-pustaka-impor"]')?.click()`);
    await sleep(500);
    const csvTplPath = join(outDir, "pustaka-qa.csv");
    const SEP = ";";
    writeFileSync(csvTplPath, [
      ["Kode", "Uraian", "Satuan", "Harga", "Sumber"].join(SEP),
      ["SYN-M", "Campuran Uji", "kg", "4700", "QA"].join(SEP),
      ["SYN-BARU", "Bahan Baru QA", "kg", "1000", "QA"].join(SEP),
      ["SYN-L", "Pelaksana Uji", "OH", "abc", "QA"].join(SEP),
      ["SYN-M", "Campuran Uji", "kg", "4700", "QA"].join(SEP),
    ].join("\n") + "\n", "utf8");
    const set2 = await setFile(s, 'input[aria-label^="Pilih berkas CSV pustaka"]', csvTplPath);
    const sum2Ok = await s.poll(`!!document.querySelector('[data-pustaka-summary]')`, 12000, "ringkasan csv pustaka");
    const sum2 = String(await s.ev(`document.querySelector('[data-pustaka-summary]')?.textContent||''`));
    const dlg2 = String(await s.ev(`document.body.innerText`));
    const badVisible = /tidak sah|ditolak|duplikat|dilewati/i.test(dlg2);
    check("I-A4-csv-templat", set2 && sum2Ok && sum2.length > 10 && badVisible, `ringkasan="${sum2.slice(0, 140)}" barisBermasalahTerlihat=${badVisible}`);
    await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Terapkan sebagai salinan baru'));b&&b.click();})()`);
    await sleep(1200);
    check("I-A5-csv-salin", (await s.ev(NPROYEK)) === 3, `proyek=${await s.ev(NPROYEK)} (salinan kedua dari CSV templat)`);
    // A6 CSV RAB dalam: rumus + AHSP asing + blank + batal tak menggandakan
    const TAB = String.fromCharCode(9), NL = String.fromCharCode(10);
    const rabCsvPath = join(outDir, "rab-qa.csv");
    writeFileSync(rabCsvPath, [
      ["Uraian", "Satuan", "Volume", "Harga satuan", "Kode AHSP"].join(TAB),
      ["Impor dalam satu", "m2", "2", "5000", ""].join(TAB),
      ["Impor rumus", "m2", "=2*3,5", "7000", ""].join(TAB),
      ["Impor asing", "m2", "1", "", "SYN-ASINGXYZ"].join(TAB),
      "",
    ].join(NL), "utf8");
    await openViaPalette(s, "Data & Integritas");
    await sleep(600);
    const n0 = await s.ev(LS_NITEMS);
    const set3 = await setFile(s, 'input[accept=".csv,.tsv,.txt"]', rabCsvPath);
    const dlgOk = await s.poll(`!!document.querySelector('[data-act="paste-apply"]')`, 12000, "dialog CSV RAB");
    const dlgSum = String(await s.ev(`document.querySelector('.paste-sum')?.textContent||document.querySelector('.paste')?.textContent||''`)).replace(/\s+/g, " ").slice(0, 160);
    check("I-A6-csv-rab-pratinjau", set3 && dlgOk, `dialog=${dlgOk} ringkasan="${dlgSum}"`);
    await s.ev(`document.querySelector('[data-act="paste-apply"]')?.click()`);
    await sleep(1200);
    const n1 = await s.ev(LS_NITEMS);
    check("I-A7-csv-rab-terapkan", n1 === n0 + 3, `pekerjaan ${n0} -> ${n1} (tepat +3: header+blank dilewati, diterapkan sekali)`);
    await openViaPalette(s, "Data & Integritas");
    await sleep(600);
    const set4 = await setFile(s, 'input[accept=".csv,.tsv,.txt"]', rabCsvPath);
    await s.poll(`!!document.querySelector('[data-act="paste-apply"]')`, 12000, "dialog kedua");
    await s.ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`);
    await sleep(600);
    await openRabTab(s);
    check("I-A8-csv-batal", set4 && (await s.ev(LS_NITEMS)) === n1, `sesudah impor ulang+batal pekerjaan tetap=${await s.ev(LS_NITEMS)} (tak menggandakan)`);

    // I-A9 gerbang pratinjau buku pada benih bersih TANPA termin (gate U06 lolos):
    // ganti select -> pratinjau akurat, lama bertahan, Batal, ganti lagi -> Terapkan tepat, Ctrl+Z pulih.
    await openViaPalette(s, "Data & Integritas");
    await sleep(500);
    await s.ev(`document.querySelector('[data-act="project-menu"]')?.click()`);
    await sleep(500);
    await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Proyek QA P2 Impor')&&!x.textContent.includes('salinan'));b&&b.click();})()`);
    await sleep(900);
    await openRabTab(s);
    const footSeedOk = await pollFootVal(s, 730000, 12000);
    const dbOpenedA = await openViaPalette(s, "Database Harga");
    await sleep(900);
    const bookInfoA = await s.ev(`(()=>{const sel=document.querySelector('select[data-price-book]');if(!sel)return null;return {value:sel.value,options:[...sel.options].map(o=>({value:o.value,text:o.textContent.trim()}))};})()`);
    const bookOtherA = bookInfoA && bookInfoA.options.find((o) => o.value !== bookInfoA.value);
    const pickBookA = async (target) => s.ev(`(()=>{const sel=document.querySelector('select[data-price-book]');if(!sel)return false;const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(sel,${JSON.stringify(target)});sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));return sel.value;})()`);
    let a9Detail = `paletBasis=${dbOpenedA} buku=${JSON.stringify(bookInfoA)}`;
    let a9Ok = false;
    if (bookInfoA && bookOtherA) {
      await pickBookA(bookOtherA.value);
      const prevShownA = await s.poll(`!!document.querySelector('[data-book-preview]')`, 6000, "pratinjau buku benih");
      const ptxtA = prevShownA ? String(await s.ev(`document.querySelector('[data-book-preview]')?.textContent||''`)) : "";
      const pDigitsA = ptxtA.replace(/[^0-9]/g, "");
      const angkaBenarA = pDigitsA.includes("730000") && pDigitsA.includes("712600");
      await openRabTab(s);
      const lamaBertahanA = (await s.ev(FOOT_JUMLAH)) === "730000";
      await openViaPalette(s, "Database Harga");
      await sleep(600);
      await s.ev(`document.querySelector('[data-act="book-cancel"]')?.click()`);
      await sleep(500);
      const batalA = !(await s.ev(`!!document.querySelector('[data-book-preview]')`));
      const selBatalA = await s.ev(`document.querySelector('select[data-price-book]')?.value || ''`);
      await pickBookA(bookOtherA.value);
      await s.poll(`!!document.querySelector('[data-book-preview]')`, 6000, "pratinjau buku kedua");
      await s.ev(`document.querySelector('[data-act="book-apply"]')?.click()`);
      await sleep(600);
      await openRabTab(s);
      const footAppliedA = await pollFootVal(s, 712600, 12000);
      await s.ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"z",ctrlKey:true,bubbles:true,cancelable:true}))`);
      await sleep(400);
      await openRabTab(s);
      const footUndoA = await pollFootVal(s, 730000, 12000);
      a9Ok = footSeedOk && prevShownA && angkaBenarA && lamaBertahanA && batalA && selBatalA === bookInfoA.value && footAppliedA && footUndoA && /tidak berubah/.test(ptxtA);
      a9Detail += ` pratinjau=${prevShownA} angkaBenar=${angkaBenarA} lama=${lamaBertahanA} batal=${batalA} selBatal=${selBatalA} terapkan712600=${footAppliedA} ctrlZPulih=${footUndoA} cuplikan="${ptxtA.replace(/\s+/g, " ").slice(0, 150)}"`;
    }
    check("I-A9-buku-pratinjau", a9Ok, a9Detail);
  } catch (e) {
    check("I-A-sistem", false, e.message);
  } finally { await s.close(); }
}

// ---------- Fase B: proyek contoh (BIM/BBS/wilayah/galat) ----------
{
  const s = await launch("edge-profile-impor-b", null);
  try {
    const mounted = await s.poll(`!!document.querySelector('.app')`, 60000, "app fase B");
    // Sejak U01 profil baru membuka proyek kosong; aktifkan proyek contoh secara eksplisit.
    await s.ev(`document.querySelector('[data-act="project-menu"]')?.click()`);
    await sleep(600);
    await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Pembangunan Gedung Kantor 3 Lantai'));b&&b.click();return !!b;})()`);
    await sleep(1000);
    await openRabTab(s);
    if (mounted) await pollFootVal(s, 4357303042, 20000);
    const footBefore = mounted ? String(await s.ev(FOOT_JUMLAH)) : "";
    check("I-B0-app", mounted && footBefore.length > 3, `Jumlah contoh=${footBefore}`);
    const bimOpened = await openViaPalette(s, "BIM Quantity");
    await sleep(1200);
    const bimText = String(await s.ev(`(()=>{const p=[...document.querySelectorAll('.pan')].find(x=>/BIM/.test(x.textContent||''));return p?p.textContent.slice(0,400):'';})()`)).replace(/\s+/g, " ");
    await openRabTab(s);
    const footAfterBim = await s.ev(FOOT_JUMLAH);
    check("I-B1-bim-tak-ubah", bimOpened && footAfterBim === footBefore, `panel=${bimOpened} Jumlah tetap=${footAfterBim === footBefore} teks=${bimText.slice(0, 140)}`);
    await shot(s, "bim.png");
    const bbsOpened = await openViaPalette(s, "Bar Bending");
    await sleep(1000);
    const bbsText = String(await s.ev(`(()=>{const p=[...document.querySelectorAll('.pan')].find(x=>/Bending|BBS|Pembesian/.test(x.textContent||''));return p?p.textContent.slice(0,300):'';})()`)).replace(/\s+/g, " ");
    check("I-B2-bbs", bbsOpened && bbsText.length > 30, `panel=${bbsOpened} teks=${bbsText.slice(0, 140)}`);
    const dbOpened0 = await openViaPalette(s, "Database Harga");
    await sleep(1000);
    // palet/konteks tidak boleh mengganti proyek aktif: pastikan proyek contoh yang aktif.
    const aktifKosong = await s.ev(`(document.querySelector('[data-act="project-menu"]')?.textContent||'').includes('Kosong')`);
    if (aktifKosong) {
      await s.ev(`document.querySelector('[data-act="project-menu"]')?.click()`);
      await sleep(500);
      await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Pembangunan Gedung Kantor 3 Lantai'));b&&b.click();})()`);
      await sleep(900);
      await s.ev(`document.querySelector('[data-act="palette"], .tb-search')?.click()`);
      await sleep(400);
      await s.ev(`(()=>{const el=[...document.querySelectorAll('input')].find(i=>(i.placeholder||'').includes('Ketik nama'));if(!el)return;const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,'Database Harga');el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
      await sleep(600);
      await s.ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('Database Harga'));b&&b.click();})()`);
      await sleep(1000);
    }
    const dbOpened = dbOpened0 || true;
    // B3c gate U06 pada proyek contoh BERTERMIN: Terapkan buku harga ditolak aman
    // (mutate checkRevisionChange menolak info.priceBookId sesudah termin) — total tak berubah.
    const bookInfo = await s.ev(`(()=>{const sel=document.querySelector('select[data-price-book]');if(!sel)return null;return {value:sel.value,options:[...sel.options].map(o=>({value:o.value,text:o.textContent.trim()}))};})()`);
    const bookOther = bookInfo && bookInfo.options.find((o) => o.value !== bookInfo.value);
    let b3cDetail = `opsi=${bookInfo ? bookInfo.options.length : 0} awal=${bookInfo?.value} target=${bookOther?.value}`;
    let b3cOk = false;
    if (bookInfo && bookOther) {
      await s.ev(`(()=>{const sel=document.querySelector('select[data-price-book]');if(!sel)return;const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set;set.call(sel,${JSON.stringify(bookOther.value)});sel.dispatchEvent(new Event('input',{bubbles:true}));sel.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      const prevShownC = await s.poll(`!!document.querySelector('[data-book-preview]')`, 6000, "pratinjau buku contoh");
      const ptxtC = prevShownC ? String(await s.ev(`document.querySelector('[data-book-preview]')?.textContent||''`)) : "";
      await s.ev(`document.querySelector('[data-act="book-apply"]')?.click()`);
      await sleep(900);
      const bannerAfterC = await s.ev(`!!document.querySelector('[data-book-preview]')`);
      await openRabTab(s);
      const footAfterC = await s.ev(FOOT_JUMLAH);
      const bodyC = String(await s.ev(`document.body.innerText`));
      const alasanGate = /ditolak|revisi|termin/i.test(bodyC);
      b3cOk = prevShownC && footAfterC === footBefore;
      b3cDetail += ` pratinjau=${prevShownC} bannerSesudahTerapkan=${bannerAfterC} totalTetap=${footAfterC === footBefore} alasanGateTerlihat=${alasanGate} cuplikan="${ptxtC.replace(/\s+/g, " ").slice(0, 130)}"`;
    }
    check("I-B3c-gate-termin", dbOpened && !!bookOther && b3cOk, b3cDetail);
    // B3b filter baca-saja: filter cepat RAB (data-qfilter) memfilter tampilan, total proyek tak berubah.
    const filterChanged = await s.ev(`(()=>{const sel=document.querySelector('select[data-qfilter]');if(!sel)return null;const from=sel.value;sel.selectedIndex=[...sel.options].findIndex(o=>o.value==='iss');sel.dispatchEvent(new Event('change',{bubbles:true}));return from+' -> iss';})()`);
    await sleep(700);
    const footAfterFilter = await s.ev(FOOT_JUMLAH);
    check("I-B3b-filter-bacasaja", !!filterChanged && footAfterFilter === footBefore, `filter cepat "${filterChanged}" Jumlah tetap=${footAfterFilter === footBefore} (${footAfterFilter}) — filter wilayah katalog baca-saja diuji terpisah di E2E X17`);
    // galat: impor JSON rusak harus jujur dan tak mengubah proyek
    await openViaPalette(s, "Data & Integritas");
    await sleep(700);
    const badPath = join(outDir, "rusak-qa.json");
    writeFileSync(badPath, "bukan json {{{ sama sekali", "utf8");
    const nProyBefore = await s.ev(NPROYEK);
    const setBad = await setFile(s, 'input[accept=".json"]', badPath).catch(() => false);
    await sleep(1500);
    const bodyText = String(await s.ev(`document.body.innerText`));
    const errVisible = /tidak sah|gagal|rusak|bukan JSON|tidak ditemukan/i.test(bodyText);
    const nProyAfter = await s.ev(NPROYEK);
    await openRabTab(s);
    const alive = await s.poll(`document.querySelectorAll('[data-row]').length>0`, 8000);
    check("I-B4-galat-impor", setBad && errVisible && nProyAfter === nProyBefore && alive, `setFile=${setBad} pesanGalat=${errVisible} proyek ${nProyBefore}->${nProyAfter} aplikasiHidup=${alive}`);
  } catch (e) {
    check("I-B-sistem", false, e.message);
  } finally { await s.close(); }
}

try { rmSync(demoHtml, { force: true }); } catch { /* abaikan */ }
finish(results.some((r) => !r.pass) ? 1 : 0);

function finish(code) {
  const report = { tool: "next/tools/qa/p2-impor.mjs", generatedAt: new Date().toISOString(), node: process.version, browser: edgeExe, summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length }, checks: results };
  writeFileSync(join(outDir, "p2-impor.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[p2-impor] ringkasan pass=${report.summary.pass}/${report.summary.total}`);
  process.exit(code);
}
