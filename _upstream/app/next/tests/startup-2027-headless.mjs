// Uji headless tanpa fokus untuk startup 2027 (Edge/Chrome via CDP).
// Memuat bundel split offline dari demo-test, merekam setiap perubahan DOM
// (persen, caption, systemMessage, overlay, .app) lalu memeriksa:
// 0→20→40→60→80→100 terlukis berurutan, 100 punya caption siap + fill penuh
// tanpa transisi, overlay baru dilepas sesudahnya, dan tidak ada galat konsol.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(nextRoot, "..");
const outDir = join(repoRoot, "koordinasi", "mandat", "loading-2027", "demo-test");
const splitDir = join(outDir, "startup-2027-split");
// Profil sementara baru tiap jalan (terisolasi, tanpa sisa port lama).
const profileDir = mkdtempSync(join(tmpdir(), "tr-startup-2027-edge-"));

const browserCandidates = [
  process.env.EDGE_PATH,
  process.env.EXEC_PATH,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
].filter(Boolean);
const browserPath = browserCandidates.find((candidate) => existsSync(candidate));
if (!browserPath) {
  console.log("[startup-2027-headless] LEWATI: Edge/Chrome tidak ditemukan pada mesin ini.");
  process.exit(0);
}

const { buildDesktopSplit } = await import(pathToFileURL(join(nextRoot, "tools", "bundle-demo.mjs")).href);
await buildDesktopSplit(splitDir, { clean: false });
const pageUrl = pathToFileURL(join(splitDir, "index.html")).href;

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const child = spawn(
  browserPath,
  [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--hide-scrollbars",
    `--user-data-dir=${profileDir}`,
    "--remote-debugging-port=0",
    "about:blank",
  ],
  { stdio: "ignore", windowsHide: true },
);

let socket;
try {
  const portFile = join(profileDir, "DevToolsActivePort");
  for (let i = 0; i < 300 && !existsSync(portFile); i += 1) await wait(50);
  if (!existsSync(portFile)) throw new Error("DevToolsActivePort tidak muncul (peramban gagal dimulai)");
  const [port, browserPathWs] = readFileSync(portFile, "utf8").trim().split(/\r?\n/);

  socket = new WebSocket(`ws://127.0.0.1:${port}${browserPathWs}`);
  await new Promise((ok, fail) => {
    socket.addEventListener("open", ok, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  // Setelah tersambung, galat soket tidak boleh menjadi uncaught ErrorEvent.
  socket.addEventListener("error", () => undefined);

  let nextId = 1;
  const pending = new Map();
  const events = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve: done, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else done(message.result);
      return;
    }
    if (message.method) events.push(message);
  });
  const send = (method, params = {}, sessionId) => {
    const id = nextId;
    nextId += 1;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    socket.send(JSON.stringify(payload));
    return new Promise((done, fail) => pending.set(id, { resolve: done, reject: fail }));
  };

  const traceScript = `(() => {
    const trace = [];
    window.__startupTrace = trace;
    let observer = null;
    const record = () => {
      const track = document.querySelector('.es-track');
      const fill = document.querySelector('.es-fill');
      const entry = {
        t: Math.round(performance.now()),
        value: track ? track.getAttribute('aria-valuenow') : null,
        caption: document.querySelector('.es-caption span')?.textContent ?? null,
        system: document.querySelector('.es-system span')?.textContent ?? null,
        overlay: !!document.querySelector('.tr-startup'),
        app: !!document.querySelector('.app'),
        transition: fill ? getComputedStyle(fill).transitionDuration : null,
        transform: fill ? getComputedStyle(fill).transform : null,
      };
      const last = trace[trace.length - 1];
      if (!last || last.value !== entry.value || last.caption !== entry.caption || last.system !== entry.system || last.overlay !== entry.overlay || last.app !== entry.app) {
        trace.push(entry);
      }
      if (observer && entry.app && !entry.overlay && trace.length > 3) observer.disconnect();
    };
    observer = new MutationObserver(record);
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    record();
  })();`;

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Log.enable", {}, sessionId);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: traceScript }, sessionId);
  await send("Page.navigate", { url: pageUrl }, sessionId);

  const stateExpression = `(() => {
    const track = document.querySelector('.es-track');
    return {
      app: !!document.querySelector('.app'),
      overlay: !!document.querySelector('.tr-startup'),
      value: track ? track.getAttribute('aria-valuenow') : null,
      caption: document.querySelector('.es-caption span')?.textContent ?? null,
      system: document.querySelector('.es-system span')?.textContent ?? null,
      traceLength: (window.__startupTrace || []).length,
      appChildren: document.querySelector('.app')?.childElementCount ?? 0,
    };
  })()`;

  let state = null;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const result = await send("Runtime.evaluate", { expression: stateExpression, returnByValue: true }, sessionId);
    state = result.result.value;
    if (state?.app && !state?.overlay) break;
    await wait(25);
  }
  assert.ok(state?.app, `Shell tidak terpasang: ${JSON.stringify(state)}`);
  assert.equal(state.overlay, false, `Overlay masih tampil: ${JSON.stringify(state)}`);
  assert.ok(state.appChildren > 0, "Shell terpasang tetapi kosong");

  const traceResult = await send(
    "Runtime.evaluate",
    { expression: "JSON.stringify(window.__startupTrace || [])", returnByValue: true },
    sessionId,
  );
  const trace = JSON.parse(traceResult.result.value);
  const values = trace.map((entry) => entry.value).filter((value) => value !== null);
  const milestones = values.filter((value, index) => values.indexOf(value) === index);
  assert.deepEqual(milestones, ["0", "20", "40", "60", "80", "100"], `Milestone tidak berurutan: ${JSON.stringify(milestones)}`);

  const final = trace.find((entry) => entry.value === "100");
  assert.ok(final, "Milestone 100 tidak pernah tampil di DOM");
  assert.match(final.caption ?? "", /Ruang kerja siap/);
  assert.match(final.system ?? "", /Siap digunakan/);
  assert.equal(final.app, true);
  assert.equal(final.overlay, true, "100 harus tampil selagi overlay masih ada");
  assert.equal(final.transition, "0s", "transisi fill harus dimatikan pada 100");
  assert.match(final.transform ?? "", /^matrix\(1, 0, 0, 1, 0, 0\)$/);

  const after = trace.slice(trace.indexOf(final) + 1);
  assert.ok(after.some((entry) => entry.overlay === false), "Overlay harus dilepas setelah 100 terlukis");

  const errors = events.filter((event) => {
    if (event.method === "Runtime.exceptionThrown") return true;
    if (event.method === "Runtime.consoleAPICalled") return event.params.type === "error";
    if (event.method === "Log.entryAdded") return event.params.entry.level === "error";
    return false;
  });
  assert.equal(errors.length, 0, `Galat konsol: ${JSON.stringify(errors.map((e) => e.params).slice(0, 3))}`);

  console.log(`[startup-2027-headless] PASS ${browserPath}`);
  console.log(`[startup-2027-headless] milestone=${milestones.join(" → ")}`);
  console.log(`[startup-2027-headless] 100 caption="${final.caption}" system="${final.system}" transition=${final.transition} transform=${final.transform}`);
  console.log(`[startup-2027-headless] overlay dilepas setelah 100; .app anak=${state.appChildren}; galat konsol=0`);
} finally {
  try {
    socket?.close();
  } catch {
    /* noop */
  }
  child.kill();
}
