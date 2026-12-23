// Uji Q2 tingkat EVENT: worksheet volume NYATA dipasang di browser Edge headless
// (DOM sungguhan), lalu keyboard/mouse/pointer dikirim lewat CDP Input sehingga
// handler React benar-benar dieksekusi. Bukan tes SSR: setiap cek membaca efek
// pada store proyek, preferensi UI, atau DOM sesudah event.
//
// Cakupan wajib III-D Q2: Enter, Tab, Shift+Tab, F2, Delete, Ctrl+C, Ctrl+V,
// Ctrl+Z, Ctrl+Y, Ctrl+F, Ctrl+S (diteruskan), undo/redo sel dan rentang,
// pemulihan fokus, ubah lebar kolom dan beku kolom secara interaktif.
//
// Catatan kejujuran: tombol keyboard/pointer dikirim NATIF lewat Input.dispatch*.
// Copy/paste adalah event ClipboardEvent yang di-dispatch ke DOM dengan
// clipboardData stub (DataTransfer): Ctrl+C/Ctrl+V tidak punya handler keydown di
// grid, aksi nyatanya memang event copy/paste, dan clipboard sistem headless
// menggantung (CDP Ctrl+C timeout). Handler React aslinya tetap dieksekusi.
//
// Jalankan dari app/next: node tests/volumeP2/7-q2-events.mjs
// Keluar 0 bila semua cek lulus, 1 bila ada yang gagal.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const nextRoot = resolve(here, "..", "..");
const tmp = join(nextRoot, "test-tmp", "q2-events");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
let step = 0;
function check(id, pass, detail) {
  step += 1;
  results.push({ id, pass: !!pass, detail: String(detail).slice(0, 400) });
  console.log(`${pass ? "PASS" : "FAIL"} ${String(step).padStart(2, "0")} ${id} - ${String(detail).slice(0, 300)}`);
}

// ---------- bangun fixture (esbuild browser) ----------
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const esbuildPath = join(nextRoot, "node_modules", "esbuild", "lib", "main.js");
if (!existsSync(esbuildPath)) {
  console.error("[q2-events] esbuild lokal tidak ditemukan (jalankan npm ci di app/next)");
  process.exit(2);
}
const esbuild = await import(pathToFileURL(esbuildPath).href);
const built = await esbuild.build({
  entryPoints: [join(here, "fixture-q2-events.tsx")],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  alias: { "@": join(nextRoot, "src") },
  loader: { ".css": "empty" },
  logLevel: "warning",
});
const js = built.outputFiles.map((f) => f.text).join("\n");
const htmlPath = join(tmp, "q2-events.html");
writeFileSync(
  htmlPath,
  `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Q2 event-level</title></head><body><div id="root"></div><script>${js.replace(/<\/script>/gi, "<\\/script>")}</script></body></html>`,
  "utf8",
);
console.log(`# fixture dibangun: ${htmlPath} (${Buffer.byteLength(js)} B js)`);

// ---------- Edge headless + CDP ----------
const edgeExe = [
  process.env.EDGE_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
].find((p) => p && existsSync(p));
if (!edgeExe) {
  console.error("[q2-events] Edge/Chrome tidak ditemukan");
  process.exit(2);
}
const port = await new Promise((res) => {
  const srv = createServer();
  srv.listen(0, "127.0.0.1", () => {
    const p = srv.address().port;
    srv.close(() => res(p));
  });
});
const profileDir = join(tmp, "edge-profile");
const child = spawn(
  edgeExe,
  ["--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, "about:blank"],
  { windowsHide: true, stdio: "ignore" },
);

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  return res.json();
}
async function waitTarget(timeoutMs = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const l = await listTargets();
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
              }, 30000);
            });
          },
        }),
      { once: true },
    );
    ws.addEventListener("error", rej, { once: true });
  });
}

let client;
let exitCode = 1;
try {
  const t0 = await waitTarget();
  client = await connect(t0.webSocketDebuggerUrl);
  const cdp = (method, params = {}) => client.send(method, params);
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url: pathToFileURL(htmlPath).href });

  const ev = async (expr) => {
    const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate gagal");
    return r.result?.value;
  };
  const poll = async (expr, timeout = 15000) => {
    const t = Date.now();
    while (Date.now() - t < timeout) {
      try {
        if (await ev(expr)) return true;
      } catch {
        /* navigasi */
      }
      await sleep(150);
    }
    return false;
  };

  const mounted = await poll(`!!window.__Q2 && !!document.querySelector('[data-testid="vp2-grid"]')`, 30000);
  const rows0 = mounted ? await ev(`window.__Q2.rows()`) : [];
  check("E0-mount-4-baris", mounted && rows0.join(",") === "R1,R2,R3,R4", `grid terpasang, baris=${JSON.stringify(rows0)}`);
  if (!mounted) throw new Error("fixture tidak terpasang");

  // ---------- helper aksi ----------
  const KEYS = {
    Enter: { key: "Enter", code: "Enter", vk: 13 },
    Tab: { key: "Tab", code: "Tab", vk: 9 },
    Escape: { key: "Escape", code: "Escape", vk: 27 },
    F2: { key: "F2", code: "F2", vk: 113 },
    Delete: { key: "Delete", code: "Delete", vk: 46 },
    ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
    ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
    ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
    ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
    z: { key: "z", code: "KeyZ", vk: 90 },
    y: { key: "y", code: "KeyY", vk: 89 },
    f: { key: "f", code: "KeyF", vk: 70 },
    c: { key: "c", code: "KeyC", vk: 67 },
    v: { key: "v", code: "KeyV", vk: 86 },
    s: { key: "s", code: "KeyS", vk: 83 },
    d: { key: "d", code: "KeyD", vk: 68 },
    a: { key: "a", code: "KeyA", vk: 65 },
    x: { key: "x", code: "KeyX", vk: 88 },
  };
  async function press(name, { shift = false, ctrl = false } = {}) {
    const k = KEYS[name];
    if (!k) throw new Error("tombol tidak dikenal: " + name);
    const modifiers = (shift ? 8 : 0) | (ctrl ? 2 : 0);
    await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers });
    await sleep(60);
  }
  async function typeChar(ch) {
    const vk = ch.toUpperCase().charCodeAt(0);
    await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: vk, text: ch, unmodifiedText: ch });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: vk });
    await sleep(60);
  }
  async function insertText(text) {
    await cdp("Input.insertText", { text });
    await sleep(80);
  }
  async function rectOf(tid) {
    return ev(`(()=>{const el=document.querySelector('[data-testid="${tid}"]');if(!el)return null;el.scrollIntoView({block:'center',inline:'center'});const r=el.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height};})()`);
  }
  async function mouseClick(x, y, { shift = false } = {}) {
    const modifiers = shift ? 8 : 0;
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1, modifiers });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1, modifiers });
    await sleep(80);
  }
  async function clickTid(tid, opts = {}) {
    const r = await rectOf(tid);
    if (!r) throw new Error("elemen tidak ada: " + tid);
    await mouseClick(r.x, r.y, opts);
  }
  async function dragTid(tid, dx, dy) {
    const r = await rectOf(tid);
    if (!r) throw new Error("elemen tidak ada: " + tid);
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y });
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", clickCount: 1 });
    const steps = 4;
    for (let i = 1; i <= steps; i++) {
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x + (dx * i) / steps, y: r.y + (dy * i) / steps, button: "left", buttons: 1 });
      await sleep(30);
    }
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x + dx, y: r.y + dy, button: "left", clickCount: 1 });
    await sleep(120);
  }
  const cell = (r, c) => `vp2-cell-${r}-${c}`;
  const CJ = (v) => JSON.stringify(v);
  const activeCell = () => ev(`document.querySelector('[data-sel="active"]')?.getAttribute('data-testid') ?? null`);
  const focused = () => ev(`document.activeElement?.getAttribute('data-testid') || document.activeElement?.tagName || null`);
  const selStatus = () => ev(`document.querySelector('[data-testid="vp2-selection-status"]')?.textContent ?? ""`);
  const notice = () => ev(`document.querySelector('[data-testid="vp2-notice"]')?.textContent ?? ""`);
  const rawCell = (r, c) => ev(`(()=>{const t=window.__Q2.activeTable();const row=t?.rows.find(x=>x.id===${CJ(r)});return row?.cells[${CJ(c)}]?.raw ?? null;})()`);
  const rowIds = () => ev(`window.__Q2.rows()`);
  const prefs = () => ev(`window.__Q2.uiStore.get().v`);
  const exists = (tid) => ev(`!!document.querySelector('[data-testid="${tid}"]')`);
  const editValue = (r, c) => ev(`document.querySelector('[data-testid="vp2-edit-${r}-${c}"]')?.value ?? null`);
  const editFocused = (r, c) => ev(`document.activeElement === document.querySelector('[data-testid="vp2-edit-${r}-${c}"]')`);
  const waitFor = async (expr, timeout = 5000) => poll(expr, timeout);
  const P = "VCSTD-PJG";
  const L = "VCSTD-LBR";
  const T = "VCSTD-TINGGI";
  const K = "VCSTD-KET";
  const U = "VCSTD-URAIAN";
  const ISI = "VCSTD-ISI";

  // ---------- K: keyboard ----------
  await clickTid(cell("R1", P));
  check("K1-klik-sel-fokus", (await activeCell()) === cell("R1", P) && (await focused()) === "vp2-grid", `aktif=${await activeCell()} fokus=${await focused()}`);

  await press("ArrowRight");
  check("K2-panah-kanan", (await activeCell()) === cell("R1", L), `aktif=${await activeCell()}`);

  await press("Tab");
  const afterTab = await activeCell();
  await press("Tab", { shift: true });
  const afterShiftTab = await activeCell();
  check("K3-tab-shifttab", afterTab === cell("R1", T) && afterShiftTab === cell("R1", L), `Tab->${afterTab}; Shift+Tab->${afterShiftTab}`);

  await clickTid(cell("R1", P));
  await press("Enter");
  const editOpen = (await exists(`vp2-edit-R1-${P}`)) && (await editFocused("R1", P));
  const editVal = await editValue("R1", P);
  await press("a", { ctrl: true }); // pilih semua isi input
  await insertText("15");
  await press("Enter");
  const afterEnter = { raw: await rawCell("R1", P), active: await activeCell(), focused: await focused(), editLeft: await ev(`document.querySelector('[data-testid^="vp2-edit-"]')?.getAttribute('data-testid') ?? null`) };
  check(
    "K4-enter-edit-simpan",
    editOpen && editVal === "10" && afterEnter.raw === "15" && afterEnter.active === cell("R2", P) && afterEnter.focused === "vp2-grid" && afterEnter.editLeft === null,
    `edit terbuka=${editOpen} nilai awal=${CJ(editVal)} sesudah Enter raw=${CJ(afterEnter.raw)} aktif=${afterEnter.active} fokus=${afterEnter.focused} edit tersisa=${CJ(afterEnter.editLeft)}`,
  );

  await clickTid(cell("R1", ISI));
  await press("F2");
  const f2Open = (await exists(`vp2-edit-R1-${ISI}`)) && (await editValue("R1", ISI)) === "=PJG*2";
  await press("Escape");
  const f2After = { gone: !(await exists(`vp2-edit-R1-${ISI}`)), focused: await focused(), raw: await rawCell("R1", ISI) };
  check(
    "K5-f2-escape-fokus-kembali",
    f2Open && f2After.gone && f2After.focused === "vp2-grid" && f2After.raw === "=PJG*2",
    `F2 buka=${f2Open}; Esc tutup=${f2After.gone} fokus=${f2After.focused} sel tetap=${CJ(f2After.raw)}`,
  );

  await clickTid(cell("R1", K));
  await typeChar("a");
  const typeVal = await editValue("R1", K);
  await press("Escape");
  check("K6-ketik-mulai-edit", typeVal === "a", `nilai input setelah ketik 'a'=${CJ(typeVal)}`);

  await clickTid(cell("R1", P));
  await press("Delete");
  const delRaw = await rawCell("R1", P);
  await press("z", { ctrl: true });
  const undoRaw = await rawCell("R1", P);
  await press("y", { ctrl: true });
  const redoRaw = await rawCell("R1", P);
  await press("z", { ctrl: true }); // pulihkan untuk cek berikutnya
  check(
    "K7-delete-undo-redo",
    delRaw === null && undoRaw === "15" && redoRaw === null && (await rawCell("R1", P)) === "15",
    `Delete=${CJ(delRaw)}; Ctrl+Z=${CJ(undoRaw)}; Ctrl+Y=${CJ(redoRaw)}; Z lagi=${CJ(await rawCell("R1", P))}`,
  );

  await press("f", { ctrl: true });
  const findOpen = (await exists("vp2-find-input")) && (await focused()) === "vp2-find-input";
  await insertText("15");
  const findVal = await ev(`document.querySelector('[data-testid="vp2-find-input"]')?.value ?? null`);
  const findCount = await ev(`document.querySelector('[data-testid="vp2-find-count"]')?.textContent ?? ""`);
  await press("Enter");
  const findActive = await activeCell();
  await press("Escape");
  const findAfter = { closed: !(await exists("vp2-find-input")), focused: await focused() };
  check(
    "K8-ctrl-f-cari-escape",
    findOpen && findVal === "15" && /1\/1/.test(findCount) && findActive === cell("R1", P) && findAfter.closed && findAfter.focused === "vp2-grid",
    `buka=${findOpen} isi=${CJ(findVal)} hitungan=${findCount} sel hasil=${findActive}; Esc tutup=${findAfter.closed} fokus=${findAfter.focused}`,
  );

  await ev(`window.__ctrlS = "belum"; document.addEventListener('keydown', function h(e){ if((e.ctrlKey||e.metaKey) && e.key==='s'){ window.__ctrlS = e.defaultPrevented; e.preventDefault(); document.removeEventListener('keydown', h); } }); true`);
  await press("s", { ctrl: true });
  const ctrlS = await ev(`window.__ctrlS`);
  check("K9-ctrl-s-diteruskan", ctrlS === false, `defaultPrevented oleh grid = ${CJ(ctrlS)} (false = diteruskan ke perintah global Simpan)`);

  await clickTid(cell("R1", P));
  await press("ArrowRight", { shift: true });
  await press("ArrowDown", { shift: true });
  const rangeStatus = await selStatus();
  check("K10-rentang-shift-panah", /Rentang 2×2 \(4 sel\)/.test(rangeStatus), `status=${CJ(rangeStatus)}`);

  // ---------- C: copy / paste ----------
  // Ctrl+C/Ctrl+V di browser TIDAK ditangani keydown grid: aksi nyatanya adalah
  // event copy/paste DOM. Clipboard sistem headless menggantung (CDP
  // Input.dispatchKeyEvent Ctrl+C timeout), jadi event copy/paste di-dispatch ke
  // DOM dengan clipboardData stub - handler React asli tetap dieksekusi.
  const copied = await ev(`(()=>{const dt=new DataTransfer();const g=document.querySelector('[data-testid="vp2-grid"]');g.dispatchEvent(new ClipboardEvent('copy',{bubbles:true,cancelable:true,clipboardData:dt}));return dt.getData('text/plain');})()`);
  check("C1-copy-event-rentang-tsv", copied === "15\t\n7\t", `ClipboardEvent copy (clipboardData stub); TSV=${CJ(copied)}`);

  await clickTid(cell("R1", P));
  const pasteTsv = "5\t2\n6\t3";
  const previewShown = await ev(`(()=>{const dt=new DataTransfer();dt.setData('text/plain',${CJ(pasteTsv)});const g=document.querySelector('[data-testid="vp2-grid"]');g.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));return true;})()`);
  await waitFor(`!!document.querySelector('[data-testid="vp2-paste-preview"]')`);
  const previewInfo = await ev(`document.querySelector('[data-testid="vp2-paste-preview"]')?.textContent ?? ""`);
  await clickTid("vp2-bulk-apply");
  const pasted = { a: await rawCell("R1", P), b: await rawCell("R1", L), c: await rawCell("R2", P), d: await rawCell("R2", L) };
  const pasteNotice = await notice();
  const pasteFocus = await focused();
  check(
    "C2-paste-event-pratinjau-terapkan",
    previewShown && /4 sel berubah/.test(previewInfo) && pasted.a === "5" && pasted.b === "2" && pasted.c === "6" && pasted.d === "3",
    `pratinjau=${CJ(previewInfo.slice(0, 80))}; sel=${JSON.stringify(pasted)}; catatan=${CJ(pasteNotice)}`,
  );
  check("F1-fokus-pulih-setelah-tempel", pasteFocus === "vp2-grid", `activeElement=${pasteFocus}`);

  // ---------- U: undo/redo rentang ----------
  await press("z", { ctrl: true });
  const undoPaste = { a: await rawCell("R1", P), b: await rawCell("R1", L), c: await rawCell("R2", P), d: await rawCell("R2", L) };
  await press("y", { ctrl: true });
  const redoPaste = { a: await rawCell("R1", P), b: await rawCell("R1", L), c: await rawCell("R2", P), d: await rawCell("R2", L) };
  check(
    "U1-undo-redo-tempel-rentang",
    undoPaste.a === "15" && undoPaste.b === null && undoPaste.c === "7" && undoPaste.d === null && redoPaste.a === "5" && redoPaste.b === "2" && redoPaste.c === "6" && redoPaste.d === "3",
    `sesudah Z=${JSON.stringify(undoPaste)}; sesudah Y=${JSON.stringify(redoPaste)}`,
  );

  await clickTid(cell("R1", P));
  await press("ArrowDown", { shift: true });
  await press("Delete");
  const cleared = { a: await rawCell("R1", P), c: await rawCell("R2", P) };
  await press("z", { ctrl: true });
  const restored = { a: await rawCell("R1", P), c: await rawCell("R2", P) };
  check(
    "U2-hapus-rentang-satu-undo",
    cleared.a === null && cleared.c === null && restored.a === "5" && restored.c === "6",
    `dihapus=${JSON.stringify(cleared)}; dipulihkan=${JSON.stringify(restored)}`,
  );

  // ---------- Z: resize kolom ----------
  // Fokus pemisah lewat Tab tidak mungkin dari grid (header berada di dalam grid),
  // jadi fokuskan elemen tabIndex=0 itu secara eksplisit lalu kirim panah natif.
  await ev(`document.querySelector('[data-testid="vp2-resize-${P}"]').focus(); true`);
  const w0 = (await prefs())["vol.columns:tool.vol"]?.width?.[P] ?? null;
  await press("ArrowRight");
  const w1 = (await prefs())["vol.columns:tool.vol"]?.width?.[P] ?? null;
  const thStyle = await ev(`document.querySelector('[data-testid="vp2-head-${P}"]')?.closest('th')?.style.width ?? ""`);
  check("Z1-resize-panah-tombol", typeof w1 === "number" && (w0 === null ? w1 > 0 : w1 === w0 + 8), `lebar ${CJ(w0)} -> ${CJ(w1)}; th=${CJ(thStyle)}`);

  await dragTid(`vp2-resize-${P}`, 40, 0);
  const w2 = (await prefs())["vol.columns:tool.vol"]?.width?.[P] ?? null;
  const resizeNotice = await notice();
  check(
    "Z2-resize-drag-pointer",
    typeof w2 === "number" && typeof w1 === "number" && Math.abs(w2 - w1 - 40) <= 1 && /lebar kolom/i.test(resizeNotice),
    `lebar ${CJ(w1)} -> ${CJ(w2)} (delta ${w2 - w1}); catatan=${CJ(resizeNotice)}`,
  );

  // ---------- Y: freeze kolom ----------
  await clickTid("vp2-freeze");
  const freezeOff = await ev(`(()=>{const b=document.querySelector('[data-testid="vp2-freeze"]');return {pressed:b.getAttribute('aria-pressed'),text:b.textContent};})()`);
  await clickTid("vp2-freeze");
  const freezeOn = await ev(`(()=>{const b=document.querySelector('[data-testid="vp2-freeze"]');return {pressed:b.getAttribute('aria-pressed'),text:b.textContent};})()`);
  check(
    "Y1-freeze-toggle-tombol",
    freezeOff.pressed === "false" && /Bebas/.test(freezeOff.text) && freezeOn.pressed === "true" && /Beku 3/.test(freezeOn.text),
    `mati=${JSON.stringify(freezeOff)}; hidup=${JSON.stringify(freezeOn)}`,
  );

  await clickTid(`vp2-head-${L}`); // LBR = kolom terlihat ke-5 (indeks 4)
  const menuOpen = await exists("vp2-colmenu");
  await clickTid("vp2-colmenu-freeze");
  const freezeLabel = await ev(`document.querySelector('[data-testid="vp2-freeze"]')?.textContent ?? ""`);
  const sticky = await ev(`(()=>{const ths=[...document.querySelectorAll('.vp2-grid thead th')];return ths.slice(0,7).map(th=>getComputedStyle(th).position);})()`);
  await clickTid("vp2-colmenu-close");
  check(
    "Y2-freeze-dari-menu-kolom",
    menuOpen && /Beku 5/.test(freezeLabel) && sticky.slice(0, 5).every((s) => s === "sticky") && !sticky.slice(5, 7).includes("sticky"),
    `menu=${menuOpen} label=${CJ(freezeLabel)} posisi th=${JSON.stringify(sticky)}`,
  );

  // ---------- P: seleksi rentang pointer ----------
  await clickTid(cell("R1", K));
  const from = await rectOf(cell("R1", L));
  const to = await rectOf(cell("R2", T));
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: from.x, y: from.y });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: from.x, y: from.y, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: to.x, y: to.y, button: "left", buttons: 1 });
  await sleep(120);
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: to.x, y: to.y, button: "left", clickCount: 1 });
  const dragStatus = await selStatus();
  check("P1-drag-rentang-pointer", /Rentang 2×2 \(4 sel\)/.test(dragStatus), `status=${CJ(dragStatus)}`);

  // ---------- I: sisip baris lewat tombol + undo ----------
  const rowsBefore = await rowIds();
  await clickTid("vp2-insert-below");
  const rowsAfter = await rowIds();
  await ev(`document.querySelector('[data-testid="vp2-grid"]').focus(); true`);
  await press("z", { ctrl: true });
  const rowsUndo = await rowIds();
  check(
    "I1-sisip-baris-undo",
    rowsAfter.length === rowsBefore.length + 1 && rowsUndo.length === rowsBefore.length,
    `baris ${rowsBefore.length} -> ${rowsAfter.length} -> undo ${rowsUndo.length}`,
  );

  const fails = results.filter((r) => !r.pass);
  console.log(`# ringkasan: ${results.length - fails.length}/${results.length} cek lulus, ${fails.length} gagal`);
  if (fails.length) console.log(`# gagal: ${fails.map((f) => f.id).join(", ")}`);
  exitCode = fails.length ? 1 : 0;
} catch (err) {
  console.error(`# galat harness: ${err?.stack || err}`);
  exitCode = 2;
} finally {
  try {
    if (client) client.ws.close();
  } catch {
    /* abaikan */
  }
  child.kill();
  await sleep(200);
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* Edge masih memegang profil */
  }
}
process.exit(exitCode);
