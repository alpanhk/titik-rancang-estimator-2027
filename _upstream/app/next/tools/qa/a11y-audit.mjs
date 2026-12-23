// Audit aksesibilitas P1-05: axe-core pada bundel resmi + uji keyboard/fokus/ARIA.
// Dijalankan di Edge/Chrome headless lewat CDP (tanpa puppeteer), profil terpisah,
// data proyek sintetis. Skrip ini TIDAK mengubah kode produksi.
//
// Pakai:
//   node tools/qa/a11y-audit.mjs [--out <dir-laporan>]
// Keluaran: a11y-audit.json + ringkasan PASS/FAIL di konsol. Keluar 1 bila ada
// pelanggaran axe atau cek keyboard/ARIA/fokus yang gagal.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)); // next/tools/qa
const nextRoot = resolve(here, "..", "..");
const args = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const outDir = resolve(opt("--out", join(tmpdir(), "estimator-next-a11y")));
// Folder kerja unik per proses: profil Edge lama yang masih terkunci tidak
// menggagalkan run berikutnya (EPERM saat rmSync).
const workDir = join(tmpdir(), `estimator-next-a11y-work-${process.pid}-${Date.now()}`);
mkdirSync(outDir, { recursive: true });
mkdirSync(workDir, { recursive: true });

const results = [];
const violations = {};
let axeVersion = "";
const check = (id, pass, detail) => {
  results.push({ id, pass: !!pass, detail: String(detail).slice(0, 1200) });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} — ${String(detail).slice(0, 200)}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- bundel resmi (satu berkas HTML offline) ---
const demoHtml = join(workDir, "demo-a11y.html");
rmSync(demoHtml, { force: true });
{
  const b = spawnSync(process.execPath, [join(nextRoot, "tools", "bundle-demo.mjs"), "--out", demoHtml], { cwd: nextRoot, encoding: "utf8" });
  const tail = ((b.stdout || "") + (b.stderr || "")).trim().split("\n").slice(-2).join(" | ");
  check("A0-bundle", b.status === 0 && existsSync(demoHtml), `bundle exit=${b.status} ${tail}`.slice(0, 500));
  if (b.status !== 0) finish(2);
}

// --- browser ---
const edgeExe = [
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((p) => p && existsSync(p));
if (!edgeExe) {
  check("A0-browser", false, "Edge/Chrome tidak ditemukan (setel EDGE_PATH)");
  finish(2);
}

// --- benih proyek sintetis (sama pola QA lain; tidak menyentuh berkas pengguna) ---
const seedProject = {
  id: "QA-A11Y",
  hasModel: false,
  info: { name: "Proyek QA A11Y", lokasi: "Kota Uji A", tahun: 2026, pemilik: "QA P1-05", sumberHarga: "TEST-1", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1, schema: 6 },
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
  notes: {},
  sched: {},
  prog: {},
  act: {},
};
const seedState = { projects: { "QA-A11Y": seedProject }, order: ["QA-A11Y"], activeId: "QA-A11Y", dirty: {}, savedAt: { "QA-A11Y": 1700000000000 }, log: [] };
// Multi RAB dengan dua sheet terbuka agar strip tab Multi ikut teruji.
const seedMultiProject = {
  ...seedProject,
  info: { ...seedProject.info, schema: 7 },
  multiRab: {
    version: 1,
    activeId: "MN-1",
    nodes: [
      { id: "MN-1", parentId: null, kind: "rab", name: "RAB Uji 1" },
      { id: "MN-2", parentId: null, kind: "rab", name: "RAB Uji 2" },
    ],
    sheets: { "MN-2": { ...seedProject, info: { ...seedProject.info, name: "Proyek QA A11Y" } } },
  },
};
const seedMultiState = { ...seedState, projects: { "QA-A11Y": seedMultiProject } };
const seedDocState = { v: { "QA-A11Y:multi.tabs": { "MN-1": true, "MN-2": true } } };
const installerSrc = `try{if(!localStorage.getItem("qa-a11y-seeded")){localStorage.setItem("tr.project.v1",${JSON.stringify(JSON.stringify(seedMultiState))});localStorage.setItem("tr.docstate.v1",${JSON.stringify(JSON.stringify(seedDocState))});localStorage.setItem("qa-a11y-seeded","1");}}catch(e){}`;

// --- CDP minimal (pola tools/qa/p1-browser.mjs) ---
const port = await new Promise((res, rej) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => {
    const p = s.address().port;
    s.close(() => res(p));
  });
  s.on("error", rej);
});
const profileDir = join(workDir, "edge-profile");
const child = spawn(edgeExe, ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"], { windowsHide: true, stdio: "ignore" });

async function waitTarget() {
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const p = l.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (p) return p;
    } catch {
      /* tunggu */
    }
    await sleep(250);
  }
  throw new Error("target CDP tidak muncul");
}
function connect(url) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let seq = 0;
    ws.addEventListener("message", (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        const { res: r2, rej: j2 } = pending.get(msg.id);
        pending.delete(msg.id);
        msg.error ? j2(new Error(JSON.stringify(msg.error))) : r2(msg.result);
      }
    });
    ws.addEventListener(
      "open",
      () =>
        res({
          ws,
          send(method, params = {}) {
            return new Promise((r2, j2) => {
              const id = ++seq;
              pending.set(id, { res: r2, rej: j2 });
              ws.send(JSON.stringify({ id, method, params }));
              setTimeout(() => {
                if (pending.has(id)) {
                  pending.delete(id);
                  j2(new Error("timeout " + method));
                }
              }, 60000);
            });
          },
        }),
      { once: true },
    );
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
  while (Date.now() - t0 < timeout) {
    try {
      if (await ev(expr)) return true;
    } catch {
      /* navigasi */
    }
    await sleep(150);
  }
  if (label) console.log(`[a11y] poll timeout: ${label}`);
  return false;
};
const key = (sel, k, mods = {}) =>
  ev(`(()=>{const el=document.querySelector(${JSON.stringify(sel)});if(!el)return "elemen-tidak-ada";el.focus();el.dispatchEvent(new KeyboardEvent("keydown",Object.assign({key:${JSON.stringify(k)},bubbles:true,cancelable:true},${JSON.stringify(mods)})));return "ok";})()`);
const activeInfo = () =>
  ev(`(()=>{const a=document.activeElement;if(!a)return null;return {tag:a.tagName,cls:String(a.className||"").split(" ")[0],id:a.id||"",tab:a.getAttribute&&a.getAttribute("data-tab-id"),rtab:a.getAttribute&&a.getAttribute("data-rtab"),mtab:a.getAttribute&&a.getAttribute("data-testid"),role:a.getAttribute&&a.getAttribute("role"),text:(a.textContent||"").trim().slice(0,40)};})()`);

// Buka perintah lewat palet perintah berdasarkan judul yang terlihat.
async function openCommand(title) {
  await ev(`(()=>{const t=document.querySelector('[data-act="palette"], .tb-search');if(t){t.focus();t.click();}})()`);
  if (!(await poll(`!!document.querySelector('.palette input')`, 8000, "palet perintah"))) return false;
  await ev(`(()=>{const el=document.querySelector('.palette input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(el,${JSON.stringify(title)});el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();})()`);
  await sleep(350);
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('.palette .pal-i')].find(x=>x.textContent.includes(${JSON.stringify(title)}));if(!b)return false;b.click();return true;})()`);
  await sleep(450);
  return clicked;
}

async function runAxe(label) {
  const raw = await ev(`axe.run(document,{runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]}}).then(r=>JSON.stringify(r.violations.map(v=>({id:v.id,impact:v.impact,help:v.help,nodes:v.nodes.map(n=>({target:n.target,html:(n.html||"").slice(0,180),summary:(n.failureSummary||"").replace(/\\n/g," ").slice(0,220)}))}))))`);
  const v = JSON.parse(raw);
  violations[label] = v;
  const nodeCount = v.reduce((a, b) => a + b.nodes.length, 0);
  check(`A2-axe-${label}`, v.length === 0, v.length === 0 ? "0 pelanggaran" : `${v.length} aturan / ${nodeCount} node: ${v.map((x) => `${x.id}(${x.nodes.length})`).join(", ")}`);
  return v;
}

async function axInfo(sel) {
  const doc = await client.send("DOM.getDocument", { depth: 1 });
  const q = await client.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: sel });
  if (!q.nodeId) return null;
  const ax = await client.send("Accessibility.getPartialAXTree", { nodeId: q.nodeId, fetchRelatives: false });
  const node = ax.nodes.find((n) => !n.ignored) ?? ax.nodes[0];
  if (!node) return null;
  return { role: node.role?.value ?? "", name: node.name?.value ?? "", ignored: !!node.ignored };
}

try {
  const target = await waitTarget();
  client = await connect(target.webSocketDebuggerUrl);
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("DOM.enable");
  await client.send("Accessibility.enable");
  await client.send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false });
  await client.send("Page.addScriptToEvaluateOnNewDocument", { source: installerSrc });
  await client.send("Page.navigate", { url: pathToFileURL(demoHtml).href });
  const mounted = await poll(`!!document.querySelector('.app') && document.querySelectorAll('[data-row]').length>0`, 60000, "app benih");
  check("A1-app", mounted, "proyek benih termuat");
  if (!mounted) finish(2);

  // --- suntik axe-core dari node_modules lokal ---
  const axePath = join(nextRoot, "node_modules", "axe-core", "axe.min.js");
  check("A1-axe-ada", existsSync(axePath), axePath);
  if (!existsSync(axePath)) finish(2);
  const axeSrc = readFileSync(axePath, "utf8");
  axeVersion = await ev(`(()=>{${axeSrc};window.axe=axe;return axe.version;})()`);
  check("A1-axe-inject", !!axeVersion, `axe-core ${axeVersion}`);

  // ================= SKENARIO AXE =================
  await runAxe("worksheet-awal");

  // Palet perintah
  await ev(`(()=>{const t=document.querySelector('[data-act="palette"], .tb-search');if(t){t.focus();t.click();}})()`);
  const palOpen = await poll(`!!document.querySelector('.palette')`, 8000, "palet");
  check("A3-palet-terbuka", palOpen, "palet perintah terbuka");
  if (palOpen) {
    await runAxe("palet");
    // focus masuk ke input palet
    const inPal = await ev(`(()=>{const a=document.activeElement;return !!(a&&a.closest('.palette'));})()`);
    check("K7a-palet-fokus-masuk", inPal, `activeElement di palet=${inPal}`);
    await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`);
    await poll(`!document.querySelector('.palette')`, 5000, "palet tertutup");
    await sleep(120);
    const back = await activeInfo();
    check("K7b-palet-fokus-kembali", back && back.tag !== "BODY", `fokus sesudah Esc=${JSON.stringify(back)}`);
  }

  // Dialog (Proyek Baru) lewat menu Berkas
  await ev(`(()=>{const t=document.querySelector('[data-act="file"]');if(t){t.focus();t.click();}})()`);
  const fileOpen = await poll(`!!document.querySelector('.filemenu')`, 5000, "menu berkas");
  if (fileOpen) {
    await runAxe("menu-berkas");
    await ev(`document.querySelector('.filemenu [data-cmd="file.new"]')?.click()`);    const dlgOpen = await poll(`!!document.querySelector('.dlg')`, 5000, "dialog");
    check("A4-dialog-terbuka", dlgOpen, "dialog Proyek Baru terbuka");
    if (dlgOpen) {
      await sleep(120);
      await runAxe("dialog-proyek-baru");
      const inDlg = await ev(`(()=>{const a=document.activeElement;return !!(a&&a.closest('.dlg'));})()`);
      check("K5a-dialog-fokus-masuk", inDlg, `activeElement di dialog=${inDlg}`);
      // Tab berulang tidak boleh keluar dialog
      let escaped = false;
      for (let i = 0; i < 12; i++) {
        await ev(`document.activeElement && document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{key:"Tab",bubbles:true,cancelable:true}))`);
        const inside = await ev(`(()=>{const a=document.activeElement;return !!(a&&a.closest('.dlg'));})()`);
        if (!inside) {
          escaped = true;
          break;
        }
      }
      check("K5b-dialog-isolasi-tab", !escaped, escaped ? "fokus keluar dialog saat Tab" : "12x Tab tetap di dalam dialog");
      const before = await activeInfo();
      await ev(`document.body.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))`);
      await poll(`!document.querySelector('.dlg')`, 5000, "dialog tertutup");
      await sleep(120);
      const after = await activeInfo();
      check("K6-dialog-fokus-kembali", after && after.tag !== "BODY", `sebelum=${JSON.stringify(before)} sesudah=${JSON.stringify(after)}`);
    }
  } else {
    check("A4-dialog-terbuka", false, "menu Berkas tidak terbuka");
  }

  // Multi drawer (Navigator / alat)
  await ev(`document.querySelector('#multi-open')?.click()`);
  const multiOpen = await poll(`!!document.querySelector('#multi-rab-drawer, #multi-tools-drawer')`, 8000, "drawer multi");
  check("A5-multi-terbuka", multiOpen, "drawer Multi terbuka");
  if (multiOpen) {
    await runAxe("multi-drawer");
    // Aktifkan Multi RAB lewat UI (data sintetis) agar strip tab Multi benar-benar dirender.
    const enablePresent = await ev(`!!document.querySelector('#multi-enable-go')`);
    if (enablePresent) {
      await ev(`(()=>{const i=document.querySelector('#multi-enable-name');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i,'RAB Uji');i.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#multi-enable-go').click();})()`);
      await poll(`!document.querySelector('#multi-enable-go')`, 8000, "multi aktif");
    }
    const hasMultiTabs = await ev(`!!document.querySelector('#multi-tabs [role="tab"]')`);
    if (hasMultiTabs) {
      await runAxe("multi-aktif");
      const mt = await ev(`(async()=>{const ts=[...document.querySelectorAll('#multi-tabs [role="tab"]')];const t=ts.find(x=>x.getAttribute("aria-selected")==="true")||ts[0];t.focus();const before=t.getAttribute("data-testid");t.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,200));const a=document.activeElement;return {before,after:a&&a.getAttribute&&a.getAttribute("data-testid"),sel:document.querySelector('#multi-tabs [aria-selected="true"]')?.getAttribute("data-testid"),n:ts.length};})()`);
      check("K3-multitabs-panah", mt && mt.after && mt.after !== mt.before && mt.sel === mt.after, `sebelum=${mt?.before} fokus-sesudah=${mt?.after} terpilih=${mt?.sel} n=${mt?.n}`);
    } else {
      check("K3-multitabs-panah", false, "#multi-tabs tidak dirender setelah aktivasi Multi RAB");
    }
    // Tab Navigator: panah memindah tab aktif + fokus.
    const navRes = await ev(`(async()=>{const t=document.querySelector('[data-testid^="multi-nav-tab-"][aria-selected="true"]');if(!t)return null;t.focus();const before=t.getAttribute("data-testid");t.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,150));const a=document.activeElement;return {before,after:a&&a.getAttribute&&a.getAttribute("data-testid")};})()`);
    check("K3b-navtab-panah", navRes && navRes.after && navRes.after !== navRes.before, JSON.stringify(navRes));
    await ev(`(()=>{const b=document.querySelector('#multi-rab-drawer [data-testid="multi-nav-close"], #multi-tools-drawer [data-testid="multi-close"]');if(b)b.click();})()`);
    await poll(`!document.querySelector('#multi-rab-drawer, #multi-tools-drawer')`, 5000, "drawer multi tertutup");
  }

  // ================= KEYBOARD =================
  // Mode ribbon ringkas (ikon saja): tombol ikon wajib punya aria-label.
  await ev(`document.querySelector('[data-act="ribbon-mode"]')?.click()`);
  await sleep(250);
  await runAxe("ribbon-ringkas");
  await ev(`document.querySelector('[data-act="ribbon-mode"]')?.click()`);
  await sleep(150);

  // Ribbon tablist: panah kanan/kiri + Home/End memindah fokus dan pilihan.
  {
    const before = await ev(`(()=>{const t=document.querySelector('.rb-tablist [role="tab"]');t.focus();return t.getAttribute("data-rtab");})()`);
    await key('.rb-tablist [role="tab"]', "ArrowRight");
    await sleep(80);
    const a = await activeInfo();
    const sel = await ev(`document.querySelector('.rb-tablist [aria-selected="true"]')?.getAttribute("data-rtab")`);
    check("K1-ribbon-panah", a && a.rtab && a.rtab !== before && sel === a.rtab, `awal=${before} fokus=${a?.rtab} terpilih=${sel}`);
    await key('.rb-tablist [role="tab"]:focus', "End");
    await sleep(80);
    const b = await activeInfo();
    check("K1b-ribbon-end", b && b.rtab, `End → fokus=${b?.rtab}`);
  }

  // Dock tablist: panah kanan memindah tab aktif + fokus (pilih strip dengan tab terbanyak).
  {
    const res = await ev(`(async()=>{const strips=[...document.querySelectorAll('.tabstrip')];if(!strips.length)return null;strips.sort((a,b)=>b.querySelectorAll('[role="tab"]').length-a.querySelectorAll('[role="tab"]').length);const strip=strips[0];const tabs=[...strip.querySelectorAll('[role="tab"]')];const cur=tabs.find(t=>t.getAttribute("aria-selected")==="true")||tabs[0];cur.focus();const before=cur.id;cur.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,150));const act=document.activeElement;return {before,afterFocus:act&&act.id,afterSel:strip.querySelector('[aria-selected="true"]')?.id,n:tabs.length,stripLabel:strip.querySelector('[role="tablist"]')?.getAttribute("aria-label")};})()`);
    check("K2-dock-panah", res && res.afterFocus && res.afterFocus !== res.before && res.afterSel === res.afterFocus, JSON.stringify(res));
  }

  // Grid RAB: fokus container, panah bawah mengubah sel aktif (id rab-ac) dan fokus tetap di .rab-scroll.
  {
    await ev(`document.querySelector('.rab-scroll')?.focus()`);
    const id0 = await ev(`(()=>{const ac=document.getElementById('rab-ac');return ac?ac.getAttribute('data-col')+':'+ac.closest('[data-row]')?.dataset.row:null;})()`);
    await ev(`document.querySelector('.rab-scroll')?.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true,cancelable:true}))`);
    await sleep(150);
    const res = await ev(`(()=>{const ac=document.getElementById('rab-ac');return {id1:ac?ac.getAttribute('data-col')+':'+ac.closest('[data-row]')?.dataset.row:null,focusTetap:document.activeElement===document.querySelector('.rab-scroll')};})()`);
    check("K4-grid-panah", res && res.id1 && res.id1 !== id0 && res.focusTetap, JSON.stringify({ id0, ...res }));
  }

  // ================= STRUKTUR ARIA =================
  {
    const refs = await ev(`(()=>{const ids=new Set([...document.querySelectorAll('[id]')].map(e=>e.id));const dup=[...document.querySelectorAll('[id]')].map(e=>e.id).filter((v,i,a)=>a.indexOf(v)!==i);const attrs=["aria-controls","aria-labelledby","aria-describedby","aria-owns","aria-activedescendant"];const bad=[];for(const el of document.querySelectorAll("*")){for(const a of attrs){const v=el.getAttribute(a);if(!v)continue;for(const t of v.split(/\\s+/)){if(t&&!ids.has(t))bad.push({a,v:t,el:el.tagName+"."+String(el.className||"").split(" ")[0]});}}}return {bad:bad.slice(0,40),nBad:bad.length,dup:dup.slice(0,20)};})()`);
    check("R1-aria-referensi", refs && refs.nBad === 0 && refs.dup.length === 0, `referensi putus=${refs?.nBad} duplikat-id=${JSON.stringify(refs?.dup)} contoh=${JSON.stringify(refs?.bad?.slice(0, 6))}`);
  }
  {
    const tabs = await ev(`(()=>{const out={tabsTanpaTablist:[],tabTanpaSelected:[],tablistMultiTabindex0:[],tabpanelTanpaTab:[],tabTanpaKontrol:[]};const ownsOf=l=>(l.getAttribute('aria-owns')||'').split(/\\s+/).filter(Boolean);const ownerOf=t=>[...document.querySelectorAll('[role="tablist"]')].find(l=>l.contains(t)||ownsOf(l).includes(t.id));for(const t of document.querySelectorAll('[role="tab"]')){if(!ownerOf(t))out.tabsTanpaTablist.push(t.id||t.textContent.trim().slice(0,20));if(!t.hasAttribute("aria-selected"))out.tabTanpaSelected.push(t.textContent.trim().slice(0,20));const c=t.getAttribute("aria-controls");if(c&&!document.getElementById(c))out.tabTanpaKontrol.push(c);}for(const l of document.querySelectorAll('[role="tablist"]')){const owns=ownsOf(l);const n=[...document.querySelectorAll('[role="tab"]')].filter(t=>t.closest('[role="tablist"]')===l||owns.includes(t.id));const zero=n.filter(t=>t.tabIndex===0);if(zero.length>1)out.tablistMultiTabindex0.push({n:n.length,zero:zero.length});}for(const p of document.querySelectorAll('[role="tabpanel"]')){const lb=p.getAttribute("aria-labelledby");if(!lb||!document.getElementById(lb))out.tabpanelTanpaTab.push(p.id||"(tanpa id)");}return out;})()`);
    const ok = tabs && !tabs.tabsTanpaTablist.length && !tabs.tabTanpaSelected.length && !tabs.tablistMultiTabindex0.length && !tabs.tabpanelTanpaTab.length && !tabs.tabTanpaKontrol.length;
    check("R2-struktur-tab", ok, JSON.stringify(tabs));
  }

  // ================= AX TREE (proksi pembaca layar) =================
  {
    const targets = [
      ["A6-ax-ribbon-tablist", ".rb-tablist"],
      ["A6-ax-ribbon-tab", ".rb-tablist [role=tab][aria-selected=true]"],
      ["A6-ax-dock-tablist", ".tabstrip [role=tablist]"],
      ["A6-ax-dock-tab", ".tabstrip [role=tab][aria-selected=true]"],
      ["A6-ax-multi-open", "#multi-open"],
      ["A6-ax-treegrid", "[role=treegrid]"],
      ["A6-ax-filter", "#rab-filter"],
      ["A6-ax-foot-toggle", "[data-testid=rab-foot-toggle]"],
    ];
    for (const [id, sel] of targets) {
      const info = await axInfo(sel);
      check(id, info && info.name.length > 0, info ? `role=${info.role} name="${info.name}"` : "tidak ditemukan");
    }
    // Proksi pembaca layar: seluruh widget terlihat harus punya nama aksesibel.
    const tree = await client.send("Accessibility.getFullAXTree");
    const widgetRoles = new Set(["button", "tab", "tablist", "tabpanel", "dialog", "textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "listbox", "option", "menu", "menuitem", "menuitemcheckbox", "tree", "treegrid", "grid", "treeitem"]);
    const unnamed = (tree.nodes || [])
      .filter((n) => !n.ignored && widgetRoles.has(n.role?.value) && !String(n.name?.value ?? "").trim())
      .map((n) => `${n.role?.value}${n.backendDOMNodeId ? `#${n.backendDOMNodeId}` : ""}`);
    check("A7-ax-nama-widget", unnamed.length === 0, unnamed.length ? `${unnamed.length} widget tanpa nama: ${unnamed.slice(0, 20).join(", ")}` : "semua widget terlihat punya nama aksesibel");
  }

  await client.send("Page.captureScreenshot", { format: "png" }).then((s) => writeFileSync(join(outDir, "worksheet-awal.png"), Buffer.from(s.data, "base64"))).catch(() => {});

  // ================= PANEL TAMBAHAN (input, label, kontras) =================
  // Dibuka lewat palet perintah; tiap panel dipindai lalu ditutup kembali.
  const PANEL_SCENARIOS = [
    ["Data & Integritas", "data"],
    ["Database Harga & AHSP", "database"],
    ["Parameter Laporan", "parameter-laporan"],
    ["Analisa Harga", "analisa"],
    ["Rincian Volume", "volume"],
    ["Validasi", "validasi"],
    ["Properti", "properti"],
    ["Catatan", "catatan"],
  ];
  for (const [title, slug] of PANEL_SCENARIOS) {
    const ok = await openCommand(title);
    check(`A8-buka-${slug}`, ok, `perintah "${title}" dari palet`);
    if (!ok) continue;
    await runAxe(`panel-${slug}`);
    // Tutup panel aktif agar panel berikutnya diuji dari keadaan bersih.
    await openCommand("Tutup Panel Aktif");
  }
} catch (e) {
  check("A-sistem", false, e.message);
} finally {
  try {
    client?.ws?.close();
  } catch {
    /* abaikan */
  }
  try {
    child.kill();
  } catch {
    /* abaikan */
  }
  await sleep(600);
  for (let i = 0; i < 6; i++) {
    try {
      rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 300 });
      break;
    } catch {
      await sleep(500);
    }
  }
  try {
    rmSync(demoHtml, { force: true });
  } catch {
    /* abaikan */
  }
}

finish(results.some((r) => !r.pass) ? 1 : 0);

function finish(code) {
  const totalViol = Object.values(violations).reduce((a, vs) => a + vs.reduce((b, v) => b + v.nodes.length, 0), 0);
  const report = {
    tool: "next/tools/qa/a11y-audit.mjs",
    generatedAt: new Date().toISOString(),
    node: process.version,
    browser: edgeExe ?? "(tidak ada)",
    axe: axeVersion,
    wcag: "WCAG 2.0/2.1 A dan AA (axe-core)",
    summary: { total: results.length, pass: results.filter((r) => r.pass).length, fail: results.filter((r) => !r.pass).length, axeViolationNodes: totalViol },
    checks: results,
    violations,
  };
  writeFileSync(join(outDir, "a11y-audit.json"), JSON.stringify(report, null, 2), "utf8");
  console.log(`[a11y] ringkasan pass=${report.summary.pass}/${report.summary.total} gagal=${report.summary.fail} node-pelanggaran-axe=${totalViol} → ${join(outDir, "a11y-audit.json")}`);
  process.exit(code);
}
