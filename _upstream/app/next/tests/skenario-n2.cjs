// Skenario uji E2E Tahap N2 (N2-T01..N2-T07) + 4 perbaikan manual N1.
// HISTORIS (Q10-KONTRAK): skenario ini membaca konfigurasi shell `app/next/src-tauri`
// yang tidak ada di checkout ini. Shell kanonis adalah `app/studio/src-tauri`;
// skenario E2E aktif ada di tests/r2/qa-e2e.test.ts. Berkas ini tidak dijalankan
// skrip npm mana pun dan dipertahankan sebagai bukti tanpa mengubah target.
// Menjalankan verifikasi pada:
//   - Demo-Next.html (file://, browser fallback, 0 request jaringan)
//   - dist-desktop/index.html via server HTTP lokal dengan header CSP KETAT Tauri
//     (script-src 'self' tanpa 'unsafe-inline') + mock window.__TAURI__ (uji atomik/batal/gagal/schema-99)
//   - Viewport minimum 970x640, 1366x768, 1920x1080 + capture screenshot untuk inspeksi visual.
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { chromium } = require(process.env.PW_PATH || "playwright-core");
const executablePath = process.env.EXEC_PATH || undefined;
const nextRoot = path.resolve(__dirname, "..");
const demoFile = path.join(nextRoot, "Demo-Next.html");
const distDir = path.join(nextRoot, "dist-desktop");
const tauriCfg = JSON.parse(fs.readFileSync(path.join(nextRoot, "src-tauri", "tauri.conf.json"), "utf8"));
const shotDir = process.env.N2_SHOT_DIR || "/tmp/n2-evidence/screenshots";
fs.mkdirSync(shotDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
const sha = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

let pass = 0;
let fail = 0;
const failures = [];
function ok(group, cond, msg) {
  if (cond) {
    pass++;
    console.log(`  [OK]   ${group}: ${msg}`);
  } else {
    fail++;
    failures.push(`${group}: ${msg}`);
    console.error(`  [FAIL] ${group}: ${msg}`);
  }
}

function startStaticCspServer(dir, csp) {
  const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "application/javascript; charset=utf-8" };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const clean = (req.url || "/").split("?")[0];
      const rel = clean === "/" ? "index.html" : clean.replace(/^\/+/, "");
      const fp = path.join(dir, path.normalize(rel));
      if (!fp.startsWith(dir) || !fs.existsSync(fp)) {
        res.writeHead(404);
        res.end("not found");
        return;
      }
      const ext = path.extname(fp);
      res.writeHead(200, {
        "Content-Type": mime[ext] || "application/octet-stream",
        ...(ext === ".html" ? { "Content-Security-Policy": csp } : {}),
      });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      resolve({ server: srv, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

(async () => {
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox"] });
  const { server, url: distUrl } = await startStaticCspServer(distDir, tauriCfg.app.security.csp);
  const tmpFs = fs.mkdtempSync(path.join(os.tmpdir(), "tr-n2-e2e-"));

  try {
    // =========================================================================
    // 1. N2-T01 & N2-T02: Browser fallback Demo-Next.html via file:// (offline)
    // =========================================================================
    console.log("\n=== 1. N2-T01/T02: Browser fallback file:// (Demo-Next.html) ===");
    {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
      const page = await ctx.newPage();
      const errs = [];
      const netReqs = [];
      page.on("pageerror", (e) => errs.push(String(e)));
      page.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
      page.on("request", (r) => {
        const u = r.url();
        if (/^https?:\/\//i.test(u)) netReqs.push(u);
      });
      await page.goto(pathToFileURL(demoFile).href);
      await page.waitForSelector(".app", { timeout: 20000 });
      await sleep(300);

      const tot = norm(await page.locator('[data-sb="total"] b').innerText());
      const rabFoot = norm(await page.locator(".rab-foot").innerText());
      const saveInit = norm(await page.locator('[data-sb="save"]').innerText());
      const hasMinMax = await page.locator(".winctl button").count();
      const ribbonMode = await page.locator(".rb-body").evaluate((el) => el.getBoundingClientRect().height);

      // Tekan Ctrl+S di browser -> harus terverifikasi "Tersimpan" & reload utuh
      await page.keyboard.press("Control+s");
      await sleep(250);
      const saveAfter = norm(await page.locator('[data-sb="save"]').innerText());
      const sampleRows = await page.evaluate(() => {
        const s = JSON.parse(localStorage.getItem("tr.project.v1") || "{}");
        return s.projects?.[s.activeId]?.items?.length ?? 0;
      });
      await page.reload();
      await page.waitForSelector(".app", { timeout: 20000 });
      await sleep(250);
      const totReload = norm(await page.locator('[data-sb="total"] b').innerText());

      ok("N2-T01", netReqs.length === 0, `Demo-Next.html 0 request http/https (${netReqs.length})`);
      ok("N2-T02", tot === "Rp 4.778.074.135" && totReload === "Rp 4.778.074.135", `total sampel file:// Rp 4.778.074.135, reload utuh (${totReload})`);
      ok("N2-T02", sampleRows === 163 && rabFoot.includes("baris"), `jumlah baris sampel tepat (${sampleRows} baris, footer="${rabFoot.slice(0, 60)}")`);
      ok("N2-T02", /belum tersimpan/i.test(saveInit) && /Tersimpan/.test(saveAfter), `indikator simpan browser jujur: awal="${saveInit}" -> Ctrl+S="${saveAfter}"`);
      ok("N2-T02", hasMinMax === 3, `browser fallback tetap menampilkan 3 tombol .winctl (${hasMinMax})`);
      ok("N2-T02", ribbonMode >= 80, `Ribbon Klasik tetap default (tinggi rb-body=${ribbonMode}px)`);
      ok("N2-T02", errs.length === 0, `0 error console/pageerror (${errs.join("; ")})`);
      await page.screenshot({ path: path.join(shotDir, "01-estimasi-1366x768.png") });

      // N2-T02b: Impor schema 99 & JSON rusak di browser ditolak tanpa mengubah proyek aktif
      const bad99 = path.join(tmpFs, "schema99.trnext.json");
      const corrupt = path.join(tmpFs, "rusak.trnext.json");
      fs.writeFileSync(bad99, JSON.stringify({ schema: 99, project: { items: [] } }), "utf8");
      fs.writeFileSync(corrupt, "{bukan-json", "utf8");

      const projBefore = norm(await page.locator(".tb-proj span").first().innerText());
      await page.setInputFiles("#tr-import-file", bad99);
      await sleep(300);
      const toast99 = norm(await page.locator(".statusbar").innerText());
      const projAfter99 = norm(await page.locator(".tb-proj span").first().innerText());
      ok("N2-T04", /skema|99|gagal/i.test(toast99) && projAfter99 === projBefore, `schema 99 ditolak & proyek aktif tetap "${projAfter99}"`);

      await page.setInputFiles("#tr-import-file", corrupt);
      await sleep(300);
      const toastBad = norm(await page.locator(".statusbar").innerText());
      const projAfterBad = norm(await page.locator(".tb-proj span").first().innerText());
      ok("N2-T04", /json|valid|gagal/i.test(toastBad) && projAfterBad === projBefore, `JSON rusak ditolak & proyek aktif tetap "${projAfterBad}"`);
      await ctx.close();
    }

    // =========================================================================
    // 2. N2-T01/T03/T05/T06: dist-desktop dengan CSP ketat Tauri + mock __TAURI__
    // =========================================================================
    console.log("\n=== 2. dist-desktop CSP ketat + mock Tauri desktop adapter ===");
    {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
      const page = await ctx.newPage();
      const errs = [];
      const cspViolations = [];
      page.on("pageerror", (e) => errs.push(String(e)));
      page.on("console", (m) => {
        if (m.type() === "error") errs.push(m.text());
        if (/content security policy/i.test(m.text())) cspViolations.push(m.text());
      });

      const savedPath = path.join(tmpFs, "proyek-uji-n2.trnext.json");
      let pickQueue = [];
      let forceWriteFail = false;

      await page.exposeFunction("__mockTauriInvoke", async (cmd, args = {}) => {
        if (cmd === "next_ping") {
          return { shell: "tr_next_desktop", shellVersion: "0.2.0", adapterVersion: 1, schemaMax: 6, platform: "win32", offline: true };
        }
        if (cmd === "next_project_pick") {
          return pickQueue.shift() ?? { cancelled: true, path: null };
        }
        if (cmd === "next_project_write_atomic") {
          if (forceWriteFail) throw "Akses ditolak (simulasi error disk)";
          const p = args.path;
          if (!path.isAbsolute(p) || !/\.json$/i.test(p) || p.includes("\0")) throw "Path tidak valid";
          const hash = sha(args.content);
          if (args.expectedSha256 && args.expectedSha256 !== hash) throw "Checksum tidak cocok";
          const tmp = path.join(path.dirname(p), `.${path.basename(p)}.tmp.1`);
          fs.writeFileSync(tmp, args.content, "utf8");
          fs.renameSync(tmp, p);
          const rb = sha(fs.readFileSync(p, "utf8"));
          return { path: p, bytes: Buffer.byteLength(args.content), sha256: rb, savedAtMs: Date.now() };
        }
        if (cmd === "next_project_read") {
          const content = fs.readFileSync(args.path, "utf8");
          const parsed = JSON.parse(content);
          if (parsed.schema > 6) throw `Versi skema proyek (${parsed.schema}) lebih baru dari 6`;
          return { path: args.path, content, bytes: Buffer.byteLength(content), sha256: sha(content) };
        }
        throw `Unknown IPC command: ${cmd}`;
      });

      await page.addInitScript(() => {
        window.__TAURI__ = {
          core: { invoke: (cmd, args) => window.__mockTauriInvoke(cmd, args || {}) },
        };
      });

      await page.goto(distUrl);
      await page.waitForSelector(".app", { timeout: 20000 });
      await sleep(300);

      ok("N2-CSP", cspViolations.length === 0 && errs.length === 0, `dist-desktop lolos CSP ketat Tauri (0 violation, 0 console error)`);
      const winctlCount = await page.locator(".winctl button").count();
      ok("N2-WIN", winctlCount === 1, `mode desktop menyembunyikan tombol min/max ganda (sisa 1 tombol tutup proyek, aktual=${winctlCount})`);

      // N2-T03 + Catatan 1: Buat proyek baru, pastikan Timeline 4D TIDAK terbuka, tambah 1 item 2,5 m² × Rp120.000
      await page.locator('[data-cmd="file.new"]').first().click();
      await page.waitForSelector(".dlg", { timeout: 5000 });
      await page.locator(".dlg input").first().fill("Uji N2 Atomik");
      await page.locator(".dlg button.primary").click();
      await sleep(300);

      const hasTlOnNew = await page.locator('[data-tab-id="tool.tl"], [data-ah="tool.tl"], [data-panel="tool.tl"]').count();
      ok("FB-1", hasTlOnNew === 0, `proyek baru TIDAK langsung menampilkan Timeline 4D (count=${hasTlOnNew})`);
      await page.screenshot({ path: path.join(shotDir, "05-proyek-baru-tanpa-timeline.png") });

      // Pindah ke workspace Planning & Control pada proyek kosong → Timeline 4D tetap tidak muncul otomatis
      await page.locator('[data-act="ws-menu"]').click();
      await page.locator(".ctx-menu .mi", { hasText: "Planning & Control" }).first().click();
      await sleep(250);
      const hasTlOnPlan = await page.locator('[data-tab-id="tool.tl"], [data-panel="tool.tl"]').count();
      ok("FB-1", hasTlOnPlan === 0, `workspace Planning pada proyek tanpa jadwal TIDAK menampilkan Timeline 4D (count=${hasTlOnPlan})`);

      // Kembali ke Estimasi via pintasan Alt+Shift+1 (Catatan 2)
      await page.keyboard.press("Alt+Shift+1");
      await sleep(250);
      const wsLabel = norm(await page.locator('[data-act="ws-menu"]').innerText());
      ok("FB-2", wsLabel.includes("Estimasi"), `pintasan Alt+Shift+1 kembali ke workspace Estimasi (${wsLabel})`);

      // Tambah 1 pekerjaan: 2,5 m² × Rp 120.000 (PPN 11% -> 300k / 33k / 333k)
      await page.locator('.rb-body > .rg [data-cmd="rab.addItem"]').first().click();
      await sleep(150);
      await page.keyboard.type("Plesteran Uji");
      await page.keyboard.press("Enter");
      await sleep(120);
      const rowId = await page.locator('.rr[data-row]').first().getAttribute("data-row");
      const setCell = async (col, val) => {
        const cell = page.locator(`[data-row="${rowId}"] [data-col="${col}"]`).first();
        await cell.click();
        await cell.dblclick();
        await sleep(80);
        await page.keyboard.press("Control+A");
        await page.keyboard.type(val);
        await page.keyboard.press("Enter");
        await sleep(140);
      };
      await setCell("unit", "m²");
      await setCell("vol", "2,5");
      await setCell("price", "120000");

      // Cek panel kontekstual mengikuti kolom (Catatan 1): klik vol -> tool.vol aktif, klik price -> tool.ahsp aktif
      await page.locator(`[data-row="${rowId}"] [data-col="vol"]`).first().click();
      await sleep(140);
      const volActive = await page.locator('[data-tab-id="tool.vol"].active').count();
      await page.locator(`[data-row="${rowId}"] [data-col="price"]`).first().click();
      await sleep(140);
      const ahspActive = await page.locator('[data-tab-id="tool.ahsp"].active').count();
      ok("FB-1", volActive === 1 && ahspActive === 1, `panel detail kontekstual mengikuti kolom aktif (vol->tool.vol=${volActive}, price->tool.ahsp=${ahspActive})`);

      // Cek indikator "belum disimpan" (Catatan 3)
      const kindDirty = await page.locator('[data-sb="save"]').getAttribute("data-save-kind");
      const textDirty = norm(await page.locator('[data-sb="save"]').innerText());
      ok("FB-3", kindDirty === "dirty" && /belum disimpan/i.test(textDirty), `indikator dirty desktop jelas: kind=${kindDirty}, "${textDirty}"`);

      // N2-T06: Ctrl+S lalu BATAL dialog -> status "Dibatalkan", tidak ada file temp
      pickQueue.push({ cancelled: true, path: null });
      await page.keyboard.press("Control+s");
      await sleep(250);
      const kindCancel = await page.locator('[data-sb="save"]').getAttribute("data-save-kind");
      const textCancel = norm(await page.locator('[data-sb="save"]').innerText());
      const leftoversAfterCancel = fs.readdirSync(tmpFs).filter((f) => f.includes("proyek-uji-n2"));
      ok("N2-T06", kindCancel === "cancelled" && /dibatalkan/i.test(textCancel) && leftoversAfterCancel.length === 0, `batal simpan -> kind=${kindCancel}, "${textCancel}", berkas tercipta=0`);

      // N2-T03b: Ctrl+S lalu GAGAL disk -> indikator merah "failed", bukan "Tersimpan"
      forceWriteFail = true;
      pickQueue.push({ cancelled: false, path: savedPath });
      await page.keyboard.press("Control+s");
      await sleep(250);
      const kindFail = await page.locator('[data-sb="save"]').getAttribute("data-save-kind");
      const textFail = norm(await page.locator('[data-sb="save"]').innerText());
      const hasErrCls = await page.locator('[data-sb="save"].err').count();
      ok("FB-3", kindFail === "failed" && hasErrCls === 1 && /gagal/i.test(textFail) && !/tersimpan/i.test(textFail), `gagal simpan -> kind=${kindFail}, class err=${hasErrCls}, "${textFail}"`);
      await page.screenshot({ path: path.join(shotDir, "06-indikator-gagal-simpan.png") });
      forceWriteFail = false;

      // N2-T03: Ctrl+S SUKSES -> tersimpan atomik & baca-balik, tidak ada .tmp
      pickQueue.push({ cancelled: false, path: savedPath });
      await page.keyboard.press("Control+s");
      await sleep(300);
      const kindOk = await page.locator('[data-sb="save"]').getAttribute("data-save-kind");
      const textOk = norm(await page.locator('[data-sb="save"]').innerText());
      const tmpLeft = fs.readdirSync(tmpFs).filter((f) => f.includes(".tmp."));
      ok("N2-T03", kindOk === "saved" && /Tersimpan/.test(textOk) && fs.existsSync(savedPath) && tmpLeft.length === 0, `simpan atomik sukses: kind=${kindOk}, "${textOk}", tmp sisa=${tmpLeft.length}`);

      // Verifikasi angka 300.000 / 33.000 / 333.000 di statusbar & Rekapitulasi, lalu reload & buka ulang dari disk
      const grandBefore = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N2-T03", grandBefore === "Rp 333.000", `total akhir 2,5 × 120.000 + PPN 11% = Rp 333.000 (${grandBefore})`);

      // Buka ulang lewat dialog StartScreen ("Buka berkas") pada konteks bersih
      await ctx.close();
    }

    // Buka kembali berkas savedPath pada konteks bersih (simulasi restart aplikasi desktop)
    {
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
      const page = await ctx.newPage();
      const savedPath = path.join(tmpFs, "proyek-uji-n2.trnext.json");
      await page.exposeFunction("__mockTauriInvoke", async (cmd, args = {}) => {
        if (cmd === "next_project_pick") return { cancelled: false, path: savedPath };
        if (cmd === "next_project_read") {
          const content = fs.readFileSync(args.path, "utf8");
          return { path: args.path, content, bytes: Buffer.byteLength(content), sha256: sha(content) };
        }
        return {};
      });
      await page.addInitScript(() => {
        window.__TAURI__ = { core: { invoke: (c, a) => window.__mockTauriInvoke(c, a || {}) } };
      });
      await page.goto(distUrl);
      await page.waitForSelector(".app", { timeout: 20000 });
      await page.locator(".winctl .close").click();
      await sleep(200);
      if (await page.locator(".dlg button.primary").count()) {
        await page.locator(".dlg button.primary").click();
        await sleep(200);
      }
      await page.locator('[data-act="start-open-file"]').click();
      await sleep(350);
      const grandAfter = norm(await page.locator('[data-sb="total"] b').innerText());
      const projName = norm(await page.locator(".tb-proj span").first().innerText());
      await page.locator('.rb-body > .rg [data-cmd="open:doc.rekap"]').first().click();
      await sleep(200);
      const rekapTxt = norm(await page.locator('[data-panel="doc.rekap"]').innerText());
      ok("N2-T03", projName === "Uji N2 Atomik" && grandAfter === "Rp 333.000", `buka ulang dari disk: "${projName}", total ${grandAfter}`);
      ok("N2-T03", rekapTxt.includes("300.000") && rekapTxt.includes("33.000") && rekapTxt.includes("333.000"), `rekapitulasi tepat: subtotal 300.000, PPN 33.000, total 333.000`);
      await ctx.close();
    }

    // =========================================================================
    // 3. Catatan 4: Analisa Harga & Database Master (tanpa redundansi AHSP + ruang koefisien)
    // =========================================================================
    console.log("\n=== 3. FB-4: Analisa Harga & Database Master @1920x1080 ===");
    {
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
      const page = await ctx.newPage();
      await page.goto(distUrl);
      await page.waitForSelector(".app", { timeout: 20000 });
      await sleep(200);
      await page.locator('[data-act="ws-menu"]').click();
      await page.locator(".ctx-menu .mi", { hasText: "Analisa Harga" }).first().click();
      await sleep(350);

      const dbTabs = await page.locator('[data-panel="tool.db"] .seg button').allInnerTexts();
      const hasDupAhsp = dbTabs.some((t) => norm(t) === "AHSP");
      const splitRatio = await page.locator('[data-panel="doc.ahsp"]').evaluate((root) => {
        const a = root.querySelector(".two-a")?.getBoundingClientRect();
        const b = root.querySelector(".two-b")?.getBoundingClientRect();
        return { ah: Math.round(a?.height ?? 0), bh: Math.round(b?.height ?? 0) };
      });
      ok("FB-4", !hasDupAhsp && dbTabs.length === 3, `Database Master sembunyikan tab AHSP duplikat saat Analisa Harga terlihat: tabs=${JSON.stringify(dbTabs)}`);
      ok("FB-4", splitRatio.bh > splitRatio.ah * 1.7, `ruang rincian AHSP & koefisien mendominasi (daftar=${splitRatio.ah}px, rincian=${splitRatio.bh}px)`);
      await page.screenshot({ path: path.join(shotDir, "04-analisa-harga-1920x1080.png") });

      // Klik kode sumber daya L01 di AhspTable -> langsung melompat ke Database Master tersaring L01 (Catatan 2)
      const firstCodeBtn = page.locator('[data-panel="doc.ahsp"] .ahsp-tbl .code-lnk').first();
      const resCode = norm(await firstCodeBtn.innerText());
      await firstCodeBtn.click();
      await sleep(220);
      const dbFilter = await page.locator('[data-panel="tool.db"] .srch input').inputValue();
      ok("FB-2", dbFilter === resCode, `klik kode ${resCode} di tabel AHSP langsung menyaring Database Master ("${dbFilter}")`);

      // Uji tombol Lipat daftar -> .two-a hilang, .two-b memakai penuh tinggi
      await page.locator('[data-act="ahsp-toggle-list"]').click();
      await sleep(180);
      const listGone = (await page.locator('[data-panel="doc.ahsp"] .two-a').count()) === 0;
      const fullH = await page.locator('[data-panel="doc.ahsp"] .two-b').evaluate((el) => Math.round(el.getBoundingClientRect().height));
      ok("FB-4", listGone && fullH > splitRatio.bh + 150, `tombol Lipat daftar memperluas rincian AHSP (${splitRatio.bh}px -> ${fullH}px)`);
      await ctx.close();
    }

    // =========================================================================
    // 4. N2-T07: Viewport minimum 970x640, 1366x768, 1920x1080
    // =========================================================================
    console.log("\n=== 4. N2-T07: Viewport 970x640 & 1920x1080 ===");
    for (const [w, h, fname] of [
      [970, 640, "02-min-viewport-970x640.png"],
      [1920, 1080, "03-estimasi-1920x1080.png"],
    ]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h } });
      const page = await ctx.newPage();
      await page.goto(distUrl);
      await page.waitForSelector(".app", { timeout: 20000 });
      await sleep(300);

      const m = await page.evaluate(() => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const inV = (sel) => {
          const el = document.querySelector(sel);
          if (!el) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= vw + 1 && r.top >= -1 && r.bottom <= vh + 1;
        };
        const tb = document.querySelector(".titlebar");
        const rab = document.querySelector(".rab-scroll");
        return {
          hscroll: document.documentElement.scrollWidth > vw + 1,
          tbOver: tb ? Math.max(0, Math.round(tb.scrollWidth - tb.clientWidth)) : -1,
          file: inV(".rb-file"),
          save: inV('[data-sb="save"]'),
          total: inV('[data-sb="total"]'),
          ws: inV('[data-act="ws-menu"]'),
          close: inV(".winctl .close"),
          rabW: rab ? Math.round(rab.clientWidth) : 0,
          rabH: rab ? Math.round(rab.clientHeight) : 0,
        };
      });
      ok("N2-T07", !m.hscroll && m.tbOver <= 1 && m.file && m.save && m.total && m.ws && m.close && m.rabW >= 600 && m.rabH >= 150, `${w}×${h}: hscroll=${m.hscroll}, tbOver=${m.tbOver}px, RAB=${m.rabW}×${m.rabH}, kontrol=${JSON.stringify({ file: m.file, save: m.save, total: m.total, ws: m.ws, close: m.close })}`);
      await page.screenshot({ path: path.join(shotDir, fname) });

      // Di 970x640, uji juga dialog Proyek Baru tetap dapat ditutup & tidak melebihi viewport
      if (w === 970) {
        await page.locator('[data-cmd="file.new"]').first().click();
        await page.waitForSelector(".dlg", { timeout: 5000 });
        const dlgOk = await page.locator(".dlg").evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
        });
        ok("N2-T07", dlgOk, `970×640: dialog Proyek Baru utuh di dalam viewport`);
        await page.keyboard.press("Escape");
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
    try { fs.rmSync(tmpFs, { recursive: true, force: true }); } catch { /* noop */ }
  }

  console.log(`\nRINGKASAN N2: ${pass} PASS, ${fail} FAIL`);
  if (fail > 0) {
    console.error("Daftar gagal:\n - " + failures.join("\n - "));
    process.exit(1);
  }
})();
