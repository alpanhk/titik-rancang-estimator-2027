// Uji headless DPI berbeda + offline untuk splash Estimator 2027 (mandat R8).
// Memuat bundel split offline dari file:// lalu, untuk tiap skenario skala tampilan
// Windows (100/125/150/200%), memeriksa: splash tidak terpotong horizontal,
// rel progres berada di dalam splash, tidak ada permintaan jaringan http(s),
// dan tidak ada galat konsol. Pada mode ringkas yang dapat digulir, luapan
// vertikal hanya diterima bila overlay memang dapat digulir.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(nextRoot, "..");
const splitDir = join(repoRoot, "koordinasi", "mandat", "loading-2027", "demo-test", "startup-2027-dpi");
const profileDir = mkdtempSync(join(tmpdir(), "tr-startup-2027-dpi-"));

// Skenario = efek skala tampilan Windows: viewport CSS mengecil, DPR naik.
const scenarios = [
  { label: "100% 1366x768", width: 1366, height: 768, dpr: 1 },
  { label: "125% 1366x768", width: 1093, height: 614, dpr: 1.25 },
  { label: "150% 1366x768", width: 911, height: 512, dpr: 1.5 },
  { label: "200% 1366x768", width: 683, height: 384, dpr: 2 },
  { label: "125% 1920x1080", width: 1536, height: 864, dpr: 1.25 },
];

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
  console.log("[startup-2027-dpi] LEWATI: Edge/Chrome tidak ditemukan pada mesin ini.");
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

  // Perekam metrik: berjalan sebelum kode aplikasi pada tiap dokumen baru.
  const recorder = `(() => {
    window.__splashMetrics = [];
    const measure = () => {
      const splash = document.querySelector('.estimator-splash');
      if (!splash) return;
      const r = splash.getBoundingClientRect();
      const overlayEl = document.querySelector('.tr-startup');
      const trackEl = document.querySelector('.es-track');
      const t = trackEl ? trackEl.getBoundingClientRect() : null;
      const entry = {
        vw: window.innerWidth, vh: window.innerHeight, dpr: window.devicePixelRatio,
        overflowY: overlayEl ? getComputedStyle(overlayEl).overflowY : null,
        splash: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height },
        track: t ? { left: t.left, top: t.top, right: t.right, bottom: t.bottom } : null,
      };
      const last = window.__splashMetrics[window.__splashMetrics.length - 1];
      if (!last || last.splash.width !== entry.splash.width || last.splash.height !== entry.splash.height
        || last.vw !== entry.vw || last.vh !== entry.vh || !!last.track !== !!entry.track) {
        window.__splashMetrics.push(entry);
      }
    };
    new MutationObserver(measure).observe(document, { subtree: true, childList: true, attributes: true });
    const loop = () => {
      measure();
      if (!document.querySelector('.app') || document.querySelector('.tr-startup')) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  })();`;

  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Network.enable", {}, sessionId);
  await send("Log.enable", {}, sessionId);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: recorder }, sessionId);

  const stateExpression = `(() => ({
    app: !!document.querySelector('.app'),
    overlay: !!document.querySelector('.tr-startup'),
  }))()`;

  const results = [];
  for (const scenario of scenarios) {
    await send("Emulation.setDeviceMetricsOverride", {
      width: scenario.width,
      height: scenario.height,
      deviceScaleFactor: scenario.dpr,
      mobile: false,
    }, sessionId);
    const from = events.length;
    await send("Page.navigate", { url: pageUrl }, sessionId);

    let state = null;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const result = await send("Runtime.evaluate", { expression: stateExpression, returnByValue: true }, sessionId);
      state = result.result.value;
      if (state?.app && !state?.overlay) break;
      await wait(25);
    }
    assert.ok(state?.app, `${scenario.label}: shell tidak terpasang (${JSON.stringify(state)})`);
    assert.equal(state.overlay, false, `${scenario.label}: overlay masih tampil`);

    const traceResult = await send(
      "Runtime.evaluate",
      { expression: "JSON.stringify(window.__splashMetrics || [])", returnByValue: true },
      sessionId,
    );
    const metrics = JSON.parse(traceResult.result.value);
    assert.ok(metrics.length > 0, `${scenario.label}: tidak ada metrik splash terekam`);

    let maxBottom = 0;
    for (const m of metrics) {
      assert.ok(m.splash.left >= -0.75, `${scenario.label}: splash terpotong kiri (${JSON.stringify(m.splash)})`);
      assert.ok(m.splash.right <= m.vw + 0.75, `${scenario.label}: splash meluber kanan ${m.splash.right} > ${m.vw}`);
      assert.ok(m.splash.top >= -0.75, `${scenario.label}: splash terpotong atas (${JSON.stringify(m.splash)})`);
      assert.ok(m.splash.width > 100, `${scenario.label}: lebar splash tidak wajar ${m.splash.width}`);
      if (m.track) {
        assert.ok(m.track.left >= m.splash.left - 0.75 && m.track.right <= m.splash.right + 0.75,
          `${scenario.label}: rel progres keluar splash horizontal`);
        assert.ok(m.track.top >= m.splash.top - 0.75 && m.track.bottom <= m.splash.bottom + 0.75,
          `${scenario.label}: rel progres keluar splash vertikal`);
      }
      maxBottom = Math.max(maxBottom, m.splash.bottom);
    }
    const last = metrics[metrics.length - 1];
    const verticalOverflow = maxBottom > last.vh + 0.75;
    if (verticalOverflow) {
      assert.match(String(last.overflowY), /auto|scroll/, `${scenario.label}: luapan vertikal tanpa gulir`);
    }

    const requests = events
      .slice(from)
      .filter((event) => event.method === "Network.requestWillBeSent")
      .map((event) => event.params.request.url);
    const network = requests.filter((url) => /^https?:/i.test(url));
    assert.deepEqual(network, [], `${scenario.label}: permintaan jaringan pada mode offline: ${network.join(", ")}`);

    const errors = events.slice(from).filter((event) => {
      if (event.method === "Runtime.exceptionThrown") return true;
      if (event.method === "Runtime.consoleAPICalled") return event.params.type === "error";
      if (event.method === "Log.entryAdded") return event.params.entry.level === "error";
      return false;
    });
    assert.equal(errors.length, 0, `${scenario.label}: galat konsol ${errors.length}`);

    results.push({
      label: scenario.label,
      vw: last.vw,
      vh: last.vh,
      dpr: last.dpr,
      splash: `${last.splash.width.toFixed(1)}x${last.splash.height.toFixed(1)}`,
      bottom: maxBottom.toFixed(1),
      overflowY: last.overflowY,
      gulirVertikal: verticalOverflow,
      permintaanJaringan: requests.length,
    });
  }

  for (const r of results) {
    console.log(`[startup-2027-dpi] PASS ${r.label}: viewport=${r.vw}x${r.vh} dpr=${r.dpr} splash=${r.splash} bawah=${r.bottom} gulir=${r.gulirVertikal ? r.overflowY : "tidak"} jaringan=${r.permintaanJaringan} (http=0) galat=0`);
  }
  console.log(`[startup-2027-dpi] PASS ${browserPath} - ${results.length} skenario DPI, offline tanpa permintaan http`);
} finally {
  try {
    socket?.close();
  } catch {
    /* noop */
  }
  child.kill();
}
