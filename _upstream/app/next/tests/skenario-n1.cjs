/* Uji skenario N1-T01..N1-T10 + kontrak fokus/docking/file:// (Playwright, Chromium headless).
   Jalankan:
     PW_PATH=/tmp/pw/node_modules/playwright-core EXEC_PATH=/tmp/chromium APP_URL=file:///.../Demo-Next.html node tests/skenario-n1.cjs
   Semua angka fixture berasal dari docs/arena-next/N1.md §6 (data sintetis, bukan proyek nyata). */
const fs = require("node:fs");
const pwPath = process.env.PW_PATH || "/tmp/pw/node_modules/playwright-core";
const { chromium } = require(pwPath);

const B = process.env.APP_URL || "http://127.0.0.1:3000";
const EXEC = process.env.EXEC_PATH || undefined;
const JSON_OUT = process.env.N1_JSON || "";

const R = {};
const ok = (k, cond, msg) => {
  (R[k] = R[k] || []).push({ ok: !!cond, msg });
  if (!cond) console.log(`  [FAIL] ${k}: ${msg}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();

function launchOpts() {
  const opts = {
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-zygote", "--font-render-hinting=none"],
  };
  if (EXEC) {
    opts.executablePath = EXEC;
    opts.args.push("--headless=shell");
  }
  return opts;
}

(async () => {
  const browser = await chromium.launch(launchOpts());
  const errors = [];

  async function freshPage(url = B, vp = { width: 1366, height: 768 }) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push("pageerror: " + String(e)));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push("console: " + m.text());
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".rab-scroll", { timeout: 20000 });
    await sleep(300);
    return { ctx, page };
  }

  async function newProject(page, name, tpl = "kosong") {
    const hintBtn = page.locator('[data-act="hint-new"]');
    if (await hintBtn.isVisible().catch(() => false)) {
      await hintBtn.click();
    } else {
      await page.keyboard.press("Alt+n");
    }
    await page.waitForSelector('[data-act="dlg-ok"]');
    await page.fill('[data-field="name"]', name);
    await page.selectOption('[data-field="tpl"]', tpl);
    await page.click('[data-act="dlg-ok"]');
    await sleep(250);
  }

  async function dispatchPaste(page, text) {
    await page.locator(".rab-scroll").focus();
    await page.evaluate((t) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", t);
      document.querySelector(".rab-scroll").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    }, text);
    await sleep(200);
  }

  async function setCell(page, rowSelector, col, val) {
    const cell = page.locator(`${rowSelector} [data-col="${col}"]`).first();
    await cell.dblclick();
    await page.waitForSelector(".cell-ed");
    await page.fill(".cell-ed", val);
    await page.keyboard.press("Enter");
    await sleep(140);
  }

  async function run(id, fn) {
    console.log(`==> ${id}`);
    try {
      await fn();
    } catch (e) {
      ok(id, false, "EXCEPTION: " + String(e && e.message ? e.message : e).split("\n")[0]);
    }
  }

  // ---------- N1-T01: Harga langsung 2,5 m² × Rp120.000, PPN 11% = Rp333.000 ----------
  await run("N1-T01", async () => {
    const { ctx, page } = await freshPage();
    try {
      await newProject(page, "Uji N1-T01");
      // Proyek tanpa model tidak dipaksa membuka BIM
      const bimOpen = await page.locator('[data-tab-id="tool.bim"], [data-tab-id="doc.bim"]').count();
      ok("N1-T01", bimOpen === 0, "proyek baru tanpa model tidak membuka panel BIM");
      await page.click('[data-act="first-item"]');
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type("Pekerjaan Uji Langsung");
      await page.keyboard.press("Enter");
      await sleep(140);
      // Pastikan harga baru tidak diam-diam 0 (tampil em-dash '—')
      const initPrice = norm(await page.locator('.rr.it [data-col="price"]').first().innerText());
      ok("N1-T01", initPrice === "—", `harga baru belum diisi tampil '—' bukan 0 diam-diam: "${initPrice}"`);
      await setCell(page, ".rr.it", "unit", "m²");
      await setCell(page, ".rr.it", "vol", "2,5");
      await setCell(page, ".rr.it", "price", "120000");
      const foot = norm(await page.locator(".rab-foot").innerText());
      const sbTot = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N1-T01", foot.includes("Jumlah Rp 300.000"), `jumlah = Rp 300.000 (${foot})`);
      ok("N1-T01", foot.includes("PPN 11% Rp 33.000"), `PPN 11% = Rp 33.000 (${foot})`);
      ok("N1-T01", sbTot === "Rp 333.000", `total akhir = Rp 333.000 (${sbTot})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T02: Rincian galian trapesium 1 × 10 × ((2+4)/2) × 1,5 = 45 m³ ----------
  await run("N1-T02", async () => {
    const { ctx, page } = await freshPage();
    try {
      await newProject(page, "Uji N1-T02");
      await page.click('[data-act="first-item"]');
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type("Galian Trapesium Uji");
      await page.keyboard.press("Enter");
      await sleep(120);
      await setCell(page, ".rr.it", "unit", "m³");
      // Pilih kembali baris item (Enter turun/tetap di baris 1)
      await page.locator('.rr.it [data-col="vol"]').first().click();
      await page.locator('[data-tab-id="tool.vol"]').first().click();
      await sleep(150);
      await page.locator('[data-panel="tool.vol"] button', { hasText: /Buat rincian|Baris/i }).first().click();
      await sleep(180);
      const vp = page.locator('[data-panel="tool.vol"]');
      await vp.locator("select.ni").first().selectOption("trap");
      await sleep(120);
      const nums = vp.locator("tbody input.ni.num");
      const setNi = async (idx, v) => {
        const el = nums.nth(idx);
        await el.click();
        await el.fill(v);
        await el.press("Enter");
        await sleep(100);
      };
      // trap fields: n, p, l, l2, t (indices 0..4; k is not numeric/enabled or check count)
      const cnt = await nums.count();
      ok("N1-T02", cnt >= 5, `jumlah input numerik trapesium >= 5 (${cnt})`);
      await setNi(0, "1");
      await setNi(1, "10");
      await setNi(2, "2");
      await setNi(3, "4");
      await setNi(4, "1,5");
      await sleep(180);
      const vpText = norm(await vp.locator("tfoot, tbody").allInnerTexts().then((a) => a.join(" ")));
      const rabVol = norm(await page.locator('.rr.it [data-col="vol"]').first().innerText());
      ok("N1-T02", vpText.includes("45,000") || vpText.includes("45,00"), `panel Volume menampilkan 45 m³ (${vpText.slice(0, 140)})`);
      ok("N1-T02", rabVol.includes("45,00"), `kolom Volume RAB menampilkan 45,00 (${rabVol})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T03: Rincian plt 2 × 3 × 2 × 0,5 = 6 m³ ----------
  await run("N1-T03", async () => {
    const { ctx, page } = await freshPage();
    try {
      await newProject(page, "Uji N1-T03");
      await page.click('[data-act="first-item"]');
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type("Beton PLT Uji");
      await page.keyboard.press("Enter");
      await sleep(120);
      await setCell(page, ".rr.it", "unit", "m³");
      await page.locator('[data-tab-id="tool.vol"]').first().click();
      await sleep(150);
      await page.locator('[data-panel="tool.vol"] button', { hasText: /Buat rincian|Baris/i }).first().click();
      await sleep(180);
      const vp = page.locator('[data-panel="tool.vol"]');
      await vp.locator("select.ni").first().selectOption("plt");
      await sleep(120);
      const nums = vp.locator("tbody input.ni.num");
      const setNi = async (idx, v) => {
        const el = nums.nth(idx);
        await el.click();
        await el.fill(v);
        await el.press("Enter");
        await sleep(100);
      };
      // plt: n, p, l, t (0..3)
      await setNi(0, "2");
      await setNi(1, "3");
      await setNi(2, "2");
      await setNi(3, "0,5");
      await sleep(180);
      const rabVol = norm(await page.locator('.rr.it [data-col="vol"]').first().innerText());
      ok("N1-T03", rabVol.includes("6,00"), `kolom Volume RAB menampilkan 6,00 (${rabVol})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T04: Rumus =2*3,5+1 (=8), =(2+3)*4 (=20), =1/0 (err), =(2+3 (err) ----------
  await run("N1-T04", async () => {
    const { ctx, page } = await freshPage();
    try {
      await newProject(page, "Uji N1-T04");
      await page.click('[data-act="first-item"]');
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type("Uji Rumus");
      await page.keyboard.press("Enter");
      await sleep(120);
      await setCell(page, ".rr.it", "vol", "=2*3,5+1");
      let v = norm(await page.locator('.rr.it [data-col="vol"]').first().innerText());
      ok("N1-T04", v.includes("8,00"), `=2*3,5+1 → 8 (${v})`);
      await setCell(page, ".rr.it", "vol", "=(2+3)*4");
      v = norm(await page.locator('.rr.it [data-col="vol"]').first().innerText());
      ok("N1-T04", v.includes("20,00"), `=(2+3)*4 → 20 (${v})`);
      // Galat 1: =1/0
      await setCell(page, ".rr.it", "vol", "=1/0");
      const err1Pop = await page.locator(".cell-err").isVisible();
      const err1Ed = await page.locator(".cell-ed.err").inputValue().catch(() => "");
      const err1Focused = await page.evaluate(() => document.activeElement?.classList.contains("cell-ed"));
      ok("N1-T04", err1Pop && err1Ed === "=1/0" && err1Focused, `=1/0 ditandai galat & fokus tetap di sel (pop=${err1Pop}, val=${err1Ed}, focus=${err1Focused})`);
      await page.keyboard.press("Escape");
      await sleep(120);
      v = norm(await page.locator('.rr.it [data-col="vol"]').first().innerText());
      ok("N1-T04", v.includes("20,00"), `setelah Esc =1/0, nilai tetap 20 (bukan 0): ${v}`);
      // Galat 2: =(2+3
      await setCell(page, ".rr.it", "vol", "=(2+3");
      const err2Pop = await page.locator(".cell-err").isVisible();
      const err2Ed = await page.locator(".cell-ed.err").inputValue().catch(() => "");
      const err2Focused = await page.evaluate(() => document.activeElement?.classList.contains("cell-ed"));
      ok("N1-T04", err2Pop && err2Ed === "=(2+3" && err2Focused, `=(2+3 ditandai galat & fokus tetap di sel (pop=${err2Pop}, val=${err2Ed}, focus=${err2Focused})`);
      await page.keyboard.press("Escape");
      await sleep(120);
      v = norm(await page.locator('.rr.it [data-col="vol"]').first().innerText());
      ok("N1-T04", v.includes("20,00"), `setelah Esc =(2+3, nilai tetap 20 (bukan 0): ${v}`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T05: Satu AHSP dua lokasi + pindah panel AHSP + override harga + 2 Undo ----------
  await run("N1-T05", async () => {
    const { ctx, page } = await freshPage();
    try {
      await newProject(page, "Uji N1-T05");
      // Set OHP/profit 0 & PPN 0 agar sesuai fixture Rp10.000.000 -> Rp11.000.000 -> Rp12.100.000
      await page.keyboard.press("Control+k");
      await page.fill(".palette input", "Informasi Proyek");
      await page.keyboard.press("Enter");
      await sleep(200);
      const infoSet = async (field, val) => {
        const inp = page.locator(`[data-info="${field}"] input`);
        await inp.click();
        await page.keyboard.press("Control+A");
        await page.keyboard.type(val);
        await page.keyboard.press("Enter");
        await sleep(120);
      };
      await infoSet("overhead", "0");
      await infoSet("profit", "0");
      await infoSet("ppn", "0");
      await page.keyboard.press("Escape");

      const addItem = async (name, qty) => {
        await page.locator('.rb-body > .rg [data-cmd="rab.addItem"]').first().click();
        await page.waitForSelector(".cell-ed");
        await page.keyboard.type(name);
        await page.keyboard.press("Tab");
        await page.keyboard.type("TST.01");
        await sleep(250);
        await page.keyboard.press("Enter");
        await sleep(140);
        const row = page.locator(".rr.it", { hasText: name }).first();
        const rid = await row.getAttribute("data-row");
        await setCell(page, `[data-row="${rid}"]`, "vol", String(qty));
        return rid;
      };
      const idA = await addItem("Lokasi A", 7);
      const idB = await addItem("Lokasi B", 3);
      let tot = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N1-T05", tot === "Rp 10.000.000", `A 7 + B 3 × 1.000.000 = Rp 10.000.000 (${tot})`);

      // Pilih B, pindah panel AHSP ke kanan lalu kembali ke bawah
      await page.locator(`[data-row="${idB}"] [data-col="name"]`).click();
      await sleep(120);
      await page.locator('[data-tab-id="tool.ahsp"]').first().click({ button: "right" });
      await page.waitForSelector(".ctx-menu");
      await page.locator(".ctx-menu .mi", { hasText: "Kanan" }).first().click();
      await sleep(200);
      await page.locator('[data-tab-id="tool.ahsp"]').first().click({ button: "right" });
      await page.waitForSelector(".ctx-menu");
      await page.locator(".ctx-menu .mi", { hasText: "Bawah" }).first().click();
      await sleep(200);
      const volBAfterMove = norm(await page.locator(`[data-row="${idB}"] [data-col="vol"]`).innerText());
      ok("N1-T05", volBAfterMove === "3,00", `setelah AHSP dipindah kanan→bawah, B tetap 3,00 (${volBAfterMove})`);

      // Ubah B jadi 4 m³ -> Rp11.000.000
      await setCell(page, `[data-row="${idB}"]`, "vol", "4");
      tot = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N1-T05", tot === "Rp 11.000.000", `ubah B→4: total Rp 11.000.000 (${tot})`);

      // Ubah harga dasar T01 jadi Rp1.100.000 lewat Database Master
      await page.keyboard.press("Control+k");
      await page.fill(".palette input", "Database Master");
      await page.keyboard.press("Enter");
      await sleep(250);
      await page.locator('[data-panel="tool.db"] button:has-text("Alat")').first().click();
      await sleep(150);
      const priceInp = page.locator('input[data-db="T01"]');
      await priceInp.scrollIntoViewIfNeeded();
      await priceInp.click();
      await page.keyboard.press("Control+A");
      await page.keyboard.type("1100000");
      await page.keyboard.press("Enter");
      await sleep(220);
      await page.keyboard.press("Escape");
      const totA = norm(await page.locator(`[data-row="${idA}"] [data-col="total"]`).innerText());
      const totB = norm(await page.locator(`[data-row="${idB}"] [data-col="total"]`).innerText());
      tot = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N1-T05", totA.includes("7.700.000") && totB.includes("4.400.000") && tot === "Rp 12.100.000", `AHSP 1,1jt → A ${totA}, B ${totB}, total ${tot}`);

      // Undo harga -> 11jt, Undo volume -> 10jt
      await page.locator('[data-cmd="edit.undo"]').first().click();
      await sleep(180);
      tot = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N1-T05", tot === "Rp 11.000.000", `Undo 1 (harga) → Rp 11.000.000 (${tot})`);
      await page.locator('[data-cmd="edit.undo"]').first().click();
      await sleep(180);
      tot = norm(await page.locator('[data-sb="total"] b').innerText());
      ok("N1-T05", tot === "Rp 10.000.000", `Undo 2 (volume) → Rp 10.000.000 (${tot})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T06: Tempel TSV 2 baris -> pratinjau dulu -> Rp10.425.000 -> batal -> 1 Undo ----------
  await run("N1-T06", async () => {
    const { ctx, page } = await freshPage();
    try {
      await newProject(page, "Uji N1-T06");
      await dispatchPaste(page, "Galian tanah ujian\tm³\t45\t85000\nCor sloof ujian\tm³\t6\t1100000");
      ok("N1-T06", await page.locator(".paste").isVisible(), "pratinjau tempel selalu muncul walau data valid");
      const previewTot = norm(await page.locator("[data-paste-total]").innerText());
      ok("N1-T06", previewTot === "Rp 10.425.000", `pratinjau menampilkan Rp 10.425.000 (${previewTot})`);
      // Belum berubah sebelum terapkan
      let foot = norm(await page.locator(".rab-foot").innerText());
      ok("N1-T06", foot.includes("0 pekerjaan"), "belum ada baris masuk sebelum klik Terapkan");
      await page.click('[data-act="paste-apply"]');
      await sleep(200);
      foot = norm(await page.locator(".rab-foot").innerText());
      ok("N1-T06", foot.includes("2 pekerjaan") && foot.includes("Jumlah Rp 10.425.000"), `setelah Terapkan: ${foot}`);
      // Tempelan kedua dibatalkan lewat Esc
      await dispatchPaste(page, "Baris Batal\tm²\t10\t50000");
      ok("N1-T06", await page.locator(".paste").isVisible(), "pratinjau kedua muncul");
      await page.keyboard.press("Escape");
      await sleep(150);
      ok("N1-T06", !(await page.locator(".paste").isVisible()), "Esc menutup pratinjau");
      foot = norm(await page.locator(".rab-foot").innerText());
      ok("N1-T06", foot.includes("2 pekerjaan") && foot.includes("Jumlah Rp 10.425.000"), "batal tidak mengubah data");
      // Satu Undo membatalkan seluruh batch
      await page.locator(".rab-scroll").focus();
      await page.keyboard.press("Control+z");
      await sleep(200);
      foot = norm(await page.locator(".rab-foot").innerText());
      ok("N1-T06", foot.includes("0 pekerjaan") && foot.includes("Jumlah Rp 0"), `1× Undo membatalkan seluruh batch (${foot})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T07: Docking lengkap + 8-edge floating resize + Esc drag + flyout resize + lock ----------
  await run("N1-T07", async () => {
    const { ctx, page } = await freshPage();
    try {
      const undoBefore = await page.evaluate(() => document.querySelector('[data-cmd="edit.undo"]')?.hasAttribute("disabled"));
      // 1. Pindah hanya Rincian Volume ke kanan lewat menu "Pindahkan ke sisi workspace"
      await page.locator('[data-tab-id="tool.vol"]').first().click({ button: "right" });
      await page.waitForSelector(".ctx-menu");
      const hasMoveHead = await page.locator(".ctx-menu .mi-head", { hasText: "Pindahkan ke" }).count();
      ok("N1-T07", hasMoveHead >= 1, 'menu panel menyediakan label "Pindahkan ke …"');
      await page.locator(".ctx-menu .mi", { hasText: "Kanan" }).first().click();
      await sleep(200);
      const ahspStillWithValid = await page.evaluate(() => {
        const g = document.querySelector('[data-tab-id="tool.ahsp"]')?.closest("[data-group-id]");
        return !!g?.querySelector('[data-tab-id="tool.valid"]') && !g?.querySelector('[data-tab-id="tool.vol"]');
      });
      ok("N1-T07", ahspStillWithValid, "hanya Rincian Volume yang berpindah; AHSP & Validasi tetap di bawah");

      // 2. Ubah layout tidak masuk riwayat undo proyek
      const undoAfter = await page.evaluate(() => document.querySelector('[data-cmd="edit.undo"]')?.hasAttribute("disabled"));
      ok("N1-T07", undoBefore === undoAfter, "ubah layout tidak masuk riwayat undo proyek");

      // 3. Esc di tengah drag mengembalikan layout semula
      const sigBefore = await page.evaluate(() => [...document.querySelectorAll("[data-group-id]")].map((g) => [...g.querySelectorAll("[data-tab-id]")].map((t) => t.getAttribute("data-tab-id")).join(",")).join("|"));
      const tabBox = await page.locator('[data-tab-id="tool.vol"]').first().boundingBox();
      await page.mouse.move(tabBox.x + 20, tabBox.y + 10);
      await page.mouse.down();
      await page.mouse.move(tabBox.x - 300, tabBox.y + 10, { steps: 6 });
      await sleep(80);
      ok("N1-T07", (await page.locator(".drag-layer").count()) === 1, "overlay drag muncul saat menyeret tab");
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await sleep(180);
      const sigAfterEsc = await page.evaluate(() => [...document.querySelectorAll("[data-group-id]")].map((g) => [...g.querySelectorAll("[data-tab-id]")].map((t) => t.getAttribute("data-tab-id")).join(",")).join("|"));
      ok("N1-T07", sigBefore === sigAfterEsc, "Esc di tengah drag mengembalikan layout semula");

      // 4. Floating resize kedelapan sisi (n, s, e, w, ne, nw, se, sw) + tersimpan di FloatWin
      await page.locator('[data-group-id]:has([data-tab-id="tool.vol"]) [data-act="float"]').first().click();
      await sleep(220);
      const fl = page.locator(".float").first();
      ok("N1-T07", (await fl.count()) === 1, "Rincian Volume dilepas menjadi floating");
      const dirs = [
        ["e", 40, 0, (a, b) => b.width > a.width + 20],
        ["s", 0, 35, (a, b) => b.height > a.height + 15],
        ["w", -30, 0, (a, b) => b.width > a.width + 15 && b.x < a.x - 15],
        ["n", 0, -25, (a, b) => b.height > a.height + 10 && b.y < a.y - 10],
        ["se", -25, -20, (a, b) => b.width < a.width - 10 && b.height < a.height - 10],
        ["nw", 20, 15, (a, b) => b.width < a.width - 8 && b.height < a.height - 6],
        ["ne", 25, -12, (a, b) => b.width > a.width + 10 && b.height > a.height + 4],
        ["sw", -20, 18, (a, b) => b.width > a.width + 8 && b.height > a.height + 6],
      ];
      let passedDirs = [];
      for (const [d, dx, dy, check] of dirs) {
        const before = await fl.boundingBox();
        const h = fl.locator(`[data-rz="${d}"]`);
        const hb = await h.boundingBox();
        if (!hb) continue;
        await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
        await page.mouse.down();
        await page.mouse.move(hb.x + hb.width / 2 + dx, hb.y + hb.height / 2 + dy, { steps: 4 });
        await page.mouse.up();
        await sleep(100);
        const after = await fl.boundingBox();
        if (check(before, after)) passedDirs.push(d);
      }
      ok("N1-T07", passedDirs.length === 8, `8 pegangan resize floating lulus (${passedDirs.length}/8: ${passedDirs.join(",")})`);

      // 5. Esc di tengah resize floating membatalkan perubahan ukuran
      const bEsc = await fl.boundingBox();
      const hbE = await fl.locator('[data-rz="e"]').boundingBox();
      await page.mouse.move(hbE.x + hbE.width / 2, hbE.y + hbE.height / 2);
      await page.mouse.down();
      await page.mouse.move(hbE.x + 120, hbE.y, { steps: 3 });
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await sleep(120);
      const aEsc = await fl.boundingBox();
      ok("N1-T07", Math.abs(aEsc.width - bEsc.width) <= 2, `Esc membatalkan resize floating (${Math.round(bEsc.width)}→${Math.round(aEsc.width)})`);

      // 6. Auto-hide flyout resize + Esc
      await page.locator(".ah-strip.left .ah-tab").first().click();
      await sleep(180);
      const fly = page.locator(".flyout").first();
      const fb0 = await fly.boundingBox();
      const frz = await fly.locator("[data-fly-rz]").boundingBox();
      await page.mouse.move(frz.x + 3, frz.y + 80);
      await page.mouse.down();
      await page.mouse.move(frz.x + 73, frz.y + 80, { steps: 4 });
      await page.mouse.up();
      await sleep(150);
      const fb1 = await fly.boundingBox();
      ok("N1-T07", fb1.width > fb0.width + 50, `flyout auto-hide dapat di-resize (${Math.round(fb0.width)}→${Math.round(fb1.width)})`);
      await page.keyboard.press("Escape");
      await sleep(120);

      // 7. Kunci layout mencegah float resize & menonaktifkan aksi pindah menu
      await page.keyboard.press("Control+k");
      await page.fill(".palette input", "Kunci Layout");
      await page.keyboard.press("Enter");
      await sleep(150);
      const flB = await fl.boundingBox();
      const hbE2 = await fl.locator('[data-rz="e"]').boundingBox();
      await page.mouse.move(hbE2.x + hbE2.width / 2, hbE2.y + hbE2.height / 2);
      await page.mouse.down();
      await page.mouse.move(hbE2.x + 80, hbE2.y, { steps: 3 });
      await page.mouse.up();
      await sleep(120);
      const flA = await fl.boundingBox();
      ok("N1-T07", Math.abs(flA.width - flB.width) <= 2, "Kunci Layout mencegah resize floating");
      await page.locator('[data-tab-id="doc.rab"]').first().click({ button: "right" });
      await page.waitForSelector(".ctx-menu");
      const kananDisabled = await page.locator(".ctx-menu .mi", { hasText: "Kanan" }).first().isDisabled();
      ok("N1-T07", kananDisabled, "Kunci Layout menonaktifkan menu Pindahkan ke Kanan");
      await page.keyboard.press("Escape");

      // Lepas kunci & tutup semua tab kelompok bawah -> RAB dapat tinggi penuh
      await page.locator(".statusbar button", { hasText: "Layout terkunci" }).click();
      await sleep(120);
      const rabHBefore = (await page.locator('[data-panel="doc.rab"]').boundingBox()).height;
      await page.locator('[data-tab-id="tool.ahsp"]').first().click({ button: "right" });
      await page.waitForSelector(".ctx-menu");
      await page.locator(".ctx-menu .mi", { hasText: "Tutup semua tab" }).first().click();
      await sleep(200);
      const rabHAfter = (await page.locator('[data-panel="doc.rab"]').boundingBox()).height;
      ok("N1-T07", rabHAfter > rabHBefore + 100, `tutup kelompok bawah mengembalikan tinggi ke RAB (${Math.round(rabHBefore)}→${Math.round(rabHAfter)})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T08: Kontinuitas (gulir, cabang, pilihan, draf, filter, lebar kolom, ganti ws, reload) ----------
  await run("N1-T08", async () => {
    const { ctx, page } = await freshPage();
    try {
      // Buka semua bab, gulir ke tengah, pilih baris, ubah lebar kolom unit, aktifkan filter, ketik draf, ganti ws, reload
      await page.locator('.rab .ptool button[title="Buka semua bab"]').click();
      await sleep(250);
      const rowCountOpen = await page.locator(".rab-foot").innerText();
      // Ubah lebar kolom unit (+36px)
      const unitRz = await page.locator('.hc[data-col="unit"] .col-rz').boundingBox();
      const unitW0 = (await page.locator('.hc[data-col="unit"]').boundingBox()).width;
      await page.mouse.move(unitRz.x + 2, unitRz.y + 10);
      await page.mouse.down();
      await page.mouse.move(unitRz.x + 38, unitRz.y + 10, { steps: 3 });
      await page.mouse.up();
      await sleep(180);
      const unitW1 = (await page.locator('.hc[data-col="unit"]').boundingBox()).width;
      ok("N1-T08", unitW1 > unitW0 + 25, `resize kolom RAB bekerja (${Math.round(unitW0)}→${Math.round(unitW1)})`);

      // Gulir & pilih baris
      await page.evaluate(() => { document.querySelector(".rab-scroll").scrollTop = 360; });
      await sleep(200);
      const pickRow = page.locator(".rr.it").nth(6);
      const targetId = await pickRow.getAttribute("data-row");
      const origName = norm(await pickRow.locator(".tx").innerText());
      await pickRow.locator('[data-col="name"]').click();
      await page.keyboard.press("F2");
      await page.waitForSelector(".cell-ed");
      await page.keyboard.press("End");
      await page.keyboard.type(" DRAF-N1");
      await sleep(250);
      const totBefore = norm(await page.locator('[data-sb="total"] b').innerText());

      // Ganti workspace ke BIM lalu kembali ke Estimasi
      await page.click('[data-act="ws-menu"]');
      await page.locator(".ctx-menu .mi", { hasText: "BIM" }).first().click();
      await sleep(250);
      await page.click('[data-act="ws-menu"]');
      await page.locator(".ctx-menu .mi", { hasText: "Estimasi" }).first().click();
      await sleep(300);

      // Tunggu persist scroll/ui lalu reload
      await sleep(350);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector(".rab-scroll", { timeout: 20000 });
      await sleep(450);

      const selAfter = await page.locator(".rr.sel").first().getAttribute("data-row");
      const draftAfter = await page.locator(".cell-ed").inputValue().catch(() => "");
      const totAfter = norm(await page.locator('[data-sb="total"] b').innerText());
      const unitWAfter = (await page.locator('.hc[data-col="unit"]').boundingBox()).width;
      const footAfter = await page.locator(".rab-foot").innerText();
      ok("N1-T08", selAfter === targetId, `ID baris bertahan setelah ganti ws + reload (${selAfter})`);
      ok("N1-T08", draftAfter.endsWith(" DRAF-N1"), `draf sel bertahan setelah reload (${draftAfter})`);
      ok("N1-T08", Math.abs(unitWAfter - unitW1) <= 2, `lebar kolom bertahan (${Math.round(unitWAfter)})`);
      ok("N1-T08", totAfter === totBefore, `total bertahan (${totAfter})`);
      ok("N1-T08", footAfter.split("·")[1]?.trim() === rowCountOpen.split("·")[1]?.trim(), "keadaan lipatan cabang bertahan");
      // Esc batalkan draf
      await page.keyboard.press("Escape");
      await sleep(120);
      const restored = norm(await page.locator(`[data-row="${targetId}"] .tx`).innerText());
      ok("N1-T08", restored === origName, "Esc mengembalikan uraian asli");
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-T09: 1280×720, 1366×768, 1920×1080 (bawaan Klasik + opsi Ringkas) ----------
  await run("N1-T09", async () => {
    for (const [w, h, minClassic, minCompact] of [[1280, 720, 12, 13], [1366, 768, 13, 15], [1920, 1080, 22, 24]]) {
      const { ctx, page } = await freshPage(B, { width: w, height: h });
      try {
        const readMetrics = () => page.evaluate(() => {
          const sc = document.querySelector(".rab-scroll");
          const rh = document.querySelector(".rh").getBoundingClientRect();
          const sr = sc.getBoundingClientRect();
          const rows = [...document.querySelectorAll(".rr")].filter((r) => {
            const b = r.getBoundingClientRect();
            return b.top >= rh.bottom - 0.5 && b.bottom <= sr.top + sc.clientHeight + 0.5;
          }).length;
          const rbBody = document.querySelector(".rb-body").getBoundingClientRect();
          const rbGroups = [...document.querySelectorAll(".rb-body > .rg")];
          const clipped = rbGroups.some((g) => g.getBoundingClientRect().right > rbBody.right + 1);
          const hasMore = !!document.querySelector(".rb-body > .rb-more");
          const cols = [...document.querySelectorAll(".rh .hc")];
          const gap = Math.round((sr.left + sc.clientWidth) - cols[cols.length - 1].getBoundingClientRect().right);
          const sb = document.querySelector(".statusbar").getBoundingClientRect();
          const projSpan = document.querySelector(".tb-proj > span");
          const projClipped = projSpan ? projSpan.scrollWidth > projSpan.clientWidth + 1 : true;
          return { rows, rbH: Math.round(rbBody.height), rbGroupCount: rbGroups.length, clipped, hasMore, cols: cols.length, gap, horiz: sc.scrollWidth > sc.clientWidth + 1, sbInView: sb.bottom <= window.innerHeight + 1, projClipped };
        });
        const m = await readMetrics();
        ok("N1-T09", m.rbH >= 80 && m.rows >= minClassic, `${w}×${h} (Klasik): ${m.rows} baris penuh terlihat (target ≥${minClassic}, ribbon ${m.rbH}px)`);
        ok("N1-T09", m.rbGroupCount === 5 && !m.clipped && !m.hasMore, `${w}×${h} (Klasik): seluruh 5 grup Beranda muat tanpa kliping/overflow`);
        ok("N1-T09", m.cols === 8 && !m.horiz && m.gap <= 2, `${w}×${h}: 8 kolom bawaan penuh tanpa ruang mati (gap=${m.gap}px)`);
        ok("N1-T09", m.sbInView && !m.projClipped, `${w}×${h}: status bar utuh & judul proyek titlebar tidak terpotong`);
        await page.click('[data-act="ribbon-mode"]');
        await sleep(120);
        const mc = await readMetrics();
        ok("N1-T09", mc.rbH <= 46 && mc.rows >= minCompact, `${w}×${h} (Ringkas): ${mc.rows} baris penuh terlihat (target ≥${minCompact}, ribbon ${mc.rbH}px)`);
      } finally {
        await ctx.close();
      }
    }
  });

  // ---------- N1-T10: Beban 25.000 pekerjaan uji (virtualisasi) ----------
  let benchMeta = null;
  await run("N1-T10", async () => {
    const sep = B.includes("?") ? "&" : "?";
    const { ctx, page } = await freshPage(`${B}${sep}bench=25000&load=1`);
    try {
      await page.waitForSelector("#bench-report", { state: "attached", timeout: 30000 });
      await sleep(400);
      const b = await page.evaluate(() => {
        const el = document.getElementById("bench-report");
        return {
          items: Number(el.dataset.items),
          buildMs: Number(el.dataset.build),
          firstMs: Number(el.dataset.first),
          recomputeMs: Number(el.dataset.recompute),
          kb: Number(el.dataset.kb),
          rendered: document.querySelectorAll(".rr").length,
          foot: document.querySelector(".rab-foot")?.textContent?.replace(/\s+/g, " ").trim(),
          total: document.querySelector('[data-sb="total"] b')?.textContent?.trim(),
        };
      });
      benchMeta = b;
      ok("N1-T10", b.items >= 25000 && (b.foot.includes("25000 pekerjaan") || b.foot.includes("25.000 pekerjaan")), `benchmark 25.000 pekerjaan (total ${b.items} baris termasuk kelompok)`);
      ok("N1-T10", b.rendered > 10 && b.rendered < 120, `virtualisasi aktif: hanya ${b.rendered} baris DOM ter-render untuk 25.000 item`);
      ok("N1-T10", b.foot.includes("25000") || b.foot.includes("25.000"), `footer menampilkan 25.000 pekerjaan (${b.foot.slice(0, 45)})`);
      console.log(`  [BENCH] 25k items: build=${b.buildMs}ms first=${b.firstMs}ms recompute=${b.recomputeMs}ms size=${b.kb}KB domRows=${b.rendered} total=${b.total}`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-EXTRA: Kolom opsional, Shift+Enter, klik sel lain commit, F2 asal nilai, Alt+L ----------
  await run("N1-EXTRA", async () => {
    const { ctx, page } = await freshPage();
    try {
      // 1. Toggle kolom opsional Lokasi
      await page.click('[data-act="columns"]');
      await page.waitForSelector(".ctx-menu");
      await page.locator(".ctx-menu .mi", { hasText: /^Lokasi$/ }).click();
      await sleep(150);
      ok("N1-EXTRA", (await page.locator('.hc[data-col="loc"]').count()) === 1, "kolom opsional Lokasi dapat diaktifkan dan tampil");
      await page.click('[data-act="columns"]');
      await page.waitForSelector(".ctx-menu");
      await page.locator(".ctx-menu .mi", { hasText: "Kembalikan kolom bawaan" }).click();
      await sleep(150);
      ok("N1-EXTRA", (await page.locator('.hc').count()) === 8, "Kembalikan kolom bawaan mereset ke 8 kolom");

      // 2. Proyek baru -> 2 baris -> Shift+Enter naik & klik sel lain commit
      await newProject(page, "Uji Kontrak Fokus");
      await dispatchPaste(page, "Baris 1\tm²\t2\t10000\nBaris 2\tm²\t3\t20000");
      await page.click('[data-act="paste-apply"]');
      await sleep(150);
      const r0 = await page.locator(".rr.it").nth(0).getAttribute("data-row");
      const r1 = await page.locator(".rr.it").nth(1).getAttribute("data-row");
      // Edit r0 vol jadi 5 lalu klik r1 vol -> r0 harus ter-commit jadi 5
      await page.locator(`[data-row="${r0}"] [data-col="vol"]`).dblclick();
      await page.fill(".cell-ed", "5");
      await page.locator(`[data-row="${r1}"] [data-col="vol"]`).click();
      await sleep(150);
      const r0Vol = norm(await page.locator(`[data-row="${r0}"] [data-col="vol"]`).innerText());
      ok("N1-EXTRA", r0Vol === "5,00", `klik sel lain di grid sama mengonfirmasi edit aktif (${r0Vol})`);

      // Edit r1 vol jadi 6 lalu Shift+Enter -> fokus naik ke r0
      await page.keyboard.press("F2");
      await page.fill(".cell-ed", "6");
      await page.keyboard.press("Shift+Enter");
      await sleep(150);
      const activeAfterShift = await page.locator(".rr.sel").first().getAttribute("data-row");
      const r1Vol = norm(await page.locator(`[data-row="${r1}"] [data-col="vol"]`).innerText());
      ok("N1-EXTRA", r1Vol === "6,00" && activeAfterShift === r0, `Shift+Enter mengonfirmasi & naik ke baris atas (val=${r1Vol}, sel=${activeAfterShift === r0})`);

      // 3. F2 pada harga AHSP membuka panel Detail AHSP; AHSP dapat dikosongkan dengan Enter
      await page.locator(`[data-row="${r0}"] [data-col="ahsp"]`).dblclick();
      await page.fill(".cell-ed", "TST.01");
      await sleep(200);
      await page.keyboard.press("Enter");
      await sleep(150);
      // Tutup panel AHSP dulu, lalu F2 pada harga r0 -> harus membuka kembali AHSP
      await page.locator('[data-tab-id="tool.ahsp"] .tab-x').first().click();
      await sleep(120);
      await page.locator(`[data-row="${r0}"] [data-col="price"]`).click();
      await page.keyboard.press("F2");
      await sleep(180);
      ok("N1-EXTRA", (await page.locator('[data-panel="tool.ahsp"]').count()) === 1, "F2 pada harga AHSP membuka panel Detail AHSP");
      // Kosongkan kode AHSP dengan Enter
      await page.locator(`[data-row="${r0}"] [data-col="ahsp"]`).dblclick();
      await page.fill(".cell-ed", "");
      await page.keyboard.press("Enter");
      await sleep(150);
      const ahspAfterClear = norm(await page.locator(`[data-row="${r0}"] [data-col="ahsp"]`).innerText());
      ok("N1-EXTRA", ahspAfterClear === "", `kode AHSP dapat dikosongkan dengan Enter ("${ahspAfterClear}")`);

      // 4. Kunci konteks Alt+L pada Detail AHSP
      await page.locator(`[data-row="${r0}"] [data-col="name"]`).click();
      await page.locator('[data-panel="tool.ahsp"]').click({ position: { x: 120, y: 12 } });
      await page.keyboard.press("Alt+l");
      await sleep(150);
      const lockedTag = await page.locator('[data-panel="tool.ahsp"] .ctxbar.locked').count();
      await page.locator(`[data-row="${r1}"] [data-col="name"]`).click();
      await sleep(120);
      const ctxName = norm(await page.locator('[data-panel="tool.ahsp"] .ctx-name').innerText());
      ok("N1-EXTRA", lockedTag === 1 && ctxName.includes("Baris 1"), `Alt+L membekukan panel ke Baris 1 walau Baris 2 dipilih (${ctxName})`);

      // 5. Ribbon button Tempel Excel membuka kotak pratinjau manual saat clipboard kosong/dibatasi
      await page.locator('.rb-body > .rg [data-cmd="rab.paste"]').first().click();
      await sleep(200);
      ok("N1-EXTRA", await page.locator(".paste").isVisible(), "tombol ribbon Tempel Excel membuka dialog Pratinjau");
      await page.keyboard.press("Escape");
      await sleep(120);

      // 6. Toggle ribbon klasik (bawaan) ↔ ringkas (opsional)
      const initClassicH = (await page.locator(".rb-body").boundingBox()).height;
      ok("N1-EXTRA", initClassicH >= 80, `mode bawaan adalah ribbon klasik (${initClassicH}px)`);
      await page.click('[data-act="ribbon-mode"]');
      await sleep(150);
      const compactH = (await page.locator(".rb-body").boundingBox()).height;
      ok("N1-EXTRA", compactH <= 46, `opsi mode ribbon satu baris ringkas dapat diaktifkan (${compactH}px)`);
      await page.click('[data-act="ribbon-mode"]');
      await sleep(150);
      const backClassicH = (await page.locator(".rb-body").boundingBox()).height;
      ok("N1-EXTRA", backClassicH >= 80, `kembali ke mode ribbon klasik (${backClassicH}px)`);

      // 7. Proyek baru dengan template 12 bab -> fokus langsung ke baris pertama
      await newProject(page, "Uji Template Fokus", "template");
      await sleep(200);
      const firstSel = norm(await page.locator(".rr.sel .tx").first().innerText());
      const gridFocused = await page.evaluate(() => document.activeElement?.classList.contains("rab-scroll"));
      ok("N1-EXTRA", firstSel.length > 0 && gridFocused, `proyek baru template memilih baris pertama & memfokuskan grid ("${firstSel}", focused=${gridFocused})`);
    } finally {
      await ctx.close();
    }
  });

  // ---------- N1-R2: Penyempurnaan putaran 2 (fill handle, Rp paste, 6 tab ribbon, BIM split, scroll/filter/catatan, keyboard docking) ----------
  await run("N1-R2", async () => {
    // 1. Seluruh 6 tab ribbon (Klasik bawaan & Ringkas opsional) muat utuh di 1280x720 tanpa tombol Lainnya/kliping
    const { ctx: c1, page: p1 } = await freshPage(B, { width: 1280, height: 720 });
    try {
      const check6Tabs = async () => {
        const bad = [];
        for (const id of ["beranda", "estimasi", "bim", "jadwal", "laporan", "tampilan"]) {
          await p1.click(`[data-rtab="${id}"]`);
          await sleep(100);
          const st = await p1.evaluate(() => {
            const body = document.querySelector(".rb-body");
            const br = body.getBoundingClientRect();
            const clipped = [...document.querySelectorAll(".rb-body > .rg")].some((g) => {
              const r = g.getBoundingClientRect();
              return r.right > br.right + 1 || r.bottom > br.bottom + 1;
            }) || [...document.querySelectorAll(".rb-body > .rg button, .rb-body > .rg .rg-l")].some((el) => el.getBoundingClientRect().bottom > br.bottom + 1);
            return { more: !!document.querySelector(".rb-more"), clipped };
          });
          if (st.more || st.clipped) bad.push(`${id}(more=${st.more},clip=${st.clipped})`);
        }
        return bad;
      };
      const badClassic = await check6Tabs();
      ok("N1-R2", badClassic.length === 0, `1280×720: seluruh 6 tab ribbon klasik muat tanpa overflow (${badClassic.length ? badClassic.join(", ") : "6/6 bersih"})`);
      await p1.click('[data-act="ribbon-mode"]');
      await sleep(120);
      const badCompact = await check6Tabs();
      ok("N1-R2", badCompact.length === 0, `1280×720: seluruh 6 tab ribbon ringkas muat tanpa overflow (${badCompact.length ? badCompact.join(", ") : "6/6 bersih"})`);
      await p1.click('[data-act="ribbon-mode"]');
      await sleep(100);

      // Navigasi keyboard pada tab ribbon (ArrowRight/ArrowLeft)
      await p1.click('[data-rtab="beranda"]');
      await p1.keyboard.press("ArrowRight");
      await sleep(80);
      const rtabNext = await p1.evaluate(() => document.querySelector(".rb-tab.on")?.getAttribute("data-rtab"));
      ok("N1-R2", rtabNext === "estimasi", `ArrowRight pada tab ribbon berpindah ke Estimasi (${rtabNext})`);
      await p1.keyboard.press("ArrowLeft");
      await sleep(80);
    } finally {
      await c1.close();
    }

    // 2. Preset BIM Quantity 61/39 pada 1366x768: kolom Jumlah Harga & Total footer tidak terpotong
    const { ctx: c2, page: p2 } = await freshPage(B, { width: 1366, height: 768 });
    try {
      await p2.click('[data-act="ws-menu"]');
      await p2.locator(".ctx-menu .mi", { hasText: "BIM Quantity" }).first().click();
      await sleep(300);
      const bimFit = await p2.evaluate(() => {
        const rab = document.querySelector('[data-panel="doc.rab"]').getBoundingClientRect();
        const scr = document.querySelector(".rab-scroll").getBoundingClientRect();
        const totCol = document.querySelector('.hc[data-col="total"]').getBoundingClientRect();
        const totFoot = document.querySelector(".rab-foot .tot").getBoundingClientRect();
        return {
          totColVis: totCol.right <= scr.right + 2,
          totFootVis: totFoot.right <= rab.right + 2,
          totFootText: document.querySelector(".rab-foot .tot").textContent.trim(),
          totColRight: Math.round(totCol.right),
          scrRight: Math.round(scr.right),
        };
      });
      ok("N1-R2", bimFit.totColVis && bimFit.totFootVis, `BIM 61/39 (1366×768): kolom Jumlah Harga (${bimFit.totColRight}≤${bimFit.scrRight}) & footer ${bimFit.totFootText} terlihat utuh`);

      // Kontinuitas scrollTop, filter, catatan & FloatWin resize melewati reload
      await p2.click('[data-act="ws-menu"]');
      await p2.locator(".ctx-menu .mi", { hasText: "Estimasi —" }).first().click();
      await sleep(250);
      await p2.locator('.rb-body > .rg [data-cmd="rab.expandAll"]').first().click();
      await sleep(200);
      await p2.fill("#rab-filter", "Beton");
      await sleep(180);
      await p2.evaluate(() => { document.querySelector(".rab-scroll").scrollTop = 160; });
      await sleep(250);
      // F3 & tombol clear filter
      const selBeforeF3 = await p2.locator(".rr.sel").first().getAttribute("data-row");
      await p2.locator("#rab-filter").press("F3");
      await sleep(150);
      const selAfterF3 = await p2.locator(".rr.sel").first().getAttribute("data-row");
      ok("N1-R2", selAfterF3 !== selBeforeF3, `F3 pada kotak cari RAB melompat ke hasil berikutnya (${selBeforeF3} → ${selAfterF3})`);
      // Tulis draf catatan
      await p2.click('[data-tab-id="tool.note"]');
      await sleep(150);
      await p2.fill("textarea[data-note]", "DRAF CATATAN R2");
      await sleep(200);
      // Apungkan Rincian Volume lalu ubah ukuran lewat menu panel (tanpa mouse)
      await p2.locator('[data-group-id]:has([data-tab-id="tool.vol"]) [data-tab-id="tool.vol"]').first().click();
      await sleep(100);
      await p2.locator('[data-group-id]:has([data-tab-id="tool.vol"]) [data-act="float"]').first().click();
      await sleep(200);
      await p2.locator('[data-float-id] [data-act="menu"]').first().click();
      await p2.locator(".ctx-menu .mi", { hasText: "Pusatkan & ukuran sedang (560×400)" }).click();
      await sleep(200);
      // Set scrollTop lagi setelah F3 agar terukur eksak
      await p2.evaluate(() => { document.querySelector(".rab-scroll").scrollTop = 140; });
      await sleep(300);
      await p2.reload({ waitUntil: "domcontentloaded" });
      await p2.waitForSelector(".rr");
      await sleep(350);
      const persisted = await p2.evaluate(() => {
        const fl = document.querySelector("[data-float-id]")?.getBoundingClientRect();
        return {
          scrollTop: Math.round(document.querySelector(".rab-scroll").scrollTop),
          filter: document.getElementById("rab-filter").value,
          floatW: fl ? Math.round(fl.width) : 0,
          floatH: fl ? Math.round(fl.height) : 0,
        };
      });
      await p2.click('[data-tab-id="tool.note"]');
      await sleep(150);
      const noteDraft = await p2.locator("textarea[data-note]").inputValue();
      ok("N1-R2", persisted.scrollTop === 140 && persisted.filter === "Beton", `scrollTop (${persisted.scrollTop}) & filter ("${persisted.filter}") bertahan sesudah reload`);
      ok("N1-R2", noteDraft === "DRAF CATATAN R2", `draf catatan bertahan sesudah reload ("${noteDraft}")`);
      ok("N1-R2", Math.abs(persisted.floatW - 560) <= 2 && Math.abs(persisted.floatH - 400) <= 2, `ukuran FloatWin dari menu (560×400) bertahan sesudah reload (${persisted.floatW}×${persisted.floatH})`);

      // Keyboard splitter resize (role="separator")
      await p2.locator('[data-float-id] [data-act="close"]').first().click();
      await sleep(120);
      const hBefore = (await p2.locator('[data-panel="doc.rab"]').boundingBox()).height;
      await p2.locator('.splitter.col[role="separator"]').first().focus();
      await p2.keyboard.press("ArrowUp");
      await sleep(120);
      const hAfter = (await p2.locator('[data-panel="doc.rab"]').boundingBox()).height;
      ok("N1-R2", hAfter < hBefore - 8, `splitter merespons keyboard ArrowUp (${Math.round(hBefore)} → ${Math.round(hAfter)} px)`);

      // F6 / Shift+F6 group focus cycle
      const g0 = await p2.evaluate(() => document.querySelector(".grp.focus")?.getAttribute("data-group-id"));
      await p2.keyboard.press("F6");
      await sleep(100);
      const g1 = await p2.evaluate(() => document.querySelector(".grp.focus")?.getAttribute("data-group-id"));
      ok("N1-R2", g0 && g1 && g0 !== g1, `F6 memindahkan fokus antar-kelompok panel (${g0} → ${g1})`);

      // Palet Ctrl+K default tidak menampilkan Reset Simulasi di daftar awal
      await p2.keyboard.press("Control+k");
      await sleep(150);
      const palHasReset = await p2.locator(".pal-i", { hasText: "Reset Simulasi" }).count();
      const palRole = await p2.locator('.palette[role="dialog"]').count();
      await p2.keyboard.press("Escape");
      ok("N1-R2", palRole === 1 && palHasReset === 0, "palet Ctrl+K punya role=dialog & menyembunyikan Reset Simulasi dari daftar bawaan");
    } finally {
      await c2.close();
    }

    // 3. Fill handle hanya mengisi kolom terpilih, Delete harga → '—', sel-stat sum, Rp paste & perbaikan inline PasteReview, 2-step Esc AHSP
    const { ctx: c3, page: p3 } = await freshPage(B, { width: 1366, height: 768 });
    try {
      await newProject(p3, "Uji Fill & Paste R2");
      // Paste dengan awalan Rp + 1 baris volume invalid
      await dispatchPaste(p3, "Pekerjaan Alpha\tm³\t10\tRp 150.000\nPekerjaan Beta\tm³\tSALAH\tRp. 200.000");
      await sleep(180);
      const disabledInitially = await p3.locator('[data-act="paste-apply"]').isDisabled();
      // Perbaiki baris 2 volume SALAH -> 5; pastikan status berubah ok & alasan galat hilang
      const volInput2 = p3.locator(".paste tbody tr").nth(1).locator("input.pi").nth(2);
      await volInput2.fill("5");
      await sleep(150);
      const pasteState = await p3.evaluate(() => ({
        badRows: document.querySelectorAll(".paste tbody tr.bad").length,
        why2: document.querySelectorAll(".paste tbody tr")[1].querySelector(".why").textContent.trim(),
        total: document.querySelector("[data-paste-total]").textContent.trim(),
        disabled: document.querySelector('[data-act="paste-apply"]').disabled,
      }));
      ok("N1-R2", disabledInitially && !pasteState.disabled && pasteState.badRows === 0 && pasteState.why2 === "" && pasteState.total === "Rp 2.500.000", `paste Rp & perbaikan inline PasteReview: ${JSON.stringify(pasteState)}`);
      await p3.click('[data-act="paste-apply"]');
      await sleep(150);

      // Drag fill handle dari sel vol baris 0 (10) ke baris 1 -> hanya vol berubah, uraian Beta tetap utuh!
      const r0 = await p3.locator(".rr.it").nth(0).getAttribute("data-row");
      const r1 = await p3.locator(".rr.it").nth(1).getAttribute("data-row");
      await p3.locator(`[data-row="${r0}"] [data-col="vol"]`).click();
      await sleep(100);
      const fh = await p3.locator(".fill-handle").boundingBox();
      const dst = await p3.locator(`[data-row="${r1}"] [data-col="vol"]`).boundingBox();
      await p3.mouse.move(fh.x + fh.width / 2, fh.y + fh.height / 2);
      await p3.mouse.down();
      await p3.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2, { steps: 6 });
      await p3.mouse.up();
      await sleep(180);
      const betaName = norm(await p3.locator(`[data-row="${r1}"] .tx`).innerText());
      const betaVol = norm(await p3.locator(`[data-row="${r1}"] [data-col="vol"]`).innerText());
      ok("N1-R2", betaName === "Pekerjaan Beta" && betaVol === "10,00", `fill handle hanya mengisi kolom terpilih (nama="${betaName}", vol="${betaVol}")`);

      // Seleksi 2 sel total -> footer menampilkan sel-stat (1.500.000 + 2.000.000 = Rp 3.500.000)
      await p3.locator(`[data-row="${r0}"] [data-col="total"]`).click();
      await p3.locator(`[data-row="${r1}"] [data-col="total"]`).click({ modifiers: ["Shift"] });
      await sleep(120);
      const statTxt = norm(await p3.locator("[data-sel-stat]").innerText());
      ok("N1-R2", statTxt.includes("Dipilih 2") && statTxt.includes("Rp 3.500.000"), `ringkasan seleksi ala Excel tampil (${statTxt})`);

      // Delete pada harga baris 0 -> tampil '—' (bukan 0 diam-diam)
      await p3.locator(`[data-row="${r0}"] [data-col="price"]`).click();
      await p3.keyboard.press("Delete");
      await sleep(150);
      const clearedPrice = norm(await p3.locator(`[data-row="${r0}"] [data-col="price"]`).innerText());
      ok("N1-R2", clearedPrice === "—", `Delete pada harga menampilkan '—' bukan 0 diam-diam ("${clearedPrice}")`);

      // AHSP picker: Esc pertama tutup daftar sambil jaga editor, Esc kedua batal edit
      await p3.locator(`[data-row="${r0}"] [data-col="ahsp"]`).dblclick();
      await sleep(150);
      const popOpen = await p3.locator(".ahsp-pop").isVisible();
      await p3.keyboard.press("Escape");
      await sleep(100);
      const afterEsc1 = { pop: await p3.locator(".ahsp-pop").count(), ed: await p3.locator(".cell-ed").count() };
      await p3.keyboard.press("Escape");
      await sleep(100);
      const afterEsc2 = await p3.locator(".cell-ed").count();
      ok("N1-R2", popOpen && afterEsc1.pop === 0 && afterEsc1.ed === 1 && afterEsc2 === 0, `AHSP picker 2-langkah Esc (open=${popOpen}, esc1=${JSON.stringify(afterEsc1)}, esc2Ed=${afterEsc2})`);
    } finally {
      await c3.close();
    }

    // 4. Preset Analisa Harga @1920x1080: kolom Bobot & header RAB tidak terpotong; panel AHSP menumpuk vertikal tanpa scroll horizontal tabel AHSP
    const { ctx: c4, page: p4 } = await freshPage(B, { width: 1920, height: 1080 });
    try {
      await p4.click('[data-act="ws-menu"]');
      await p4.locator(".ctx-menu .mi", { hasText: "Analisa Harga" }).first().click();
      await sleep(300);
      const af = await p4.evaluate(() => {
        const sc = document.querySelector(".rab-scroll");
        const sr = sc.getBoundingClientRect();
        const visR = sr.left + sc.clientWidth;
        const bobot = document.querySelector('.hc[data-col="bobot"]').getBoundingClientRect();
        const hdrs = ["no", "ahsp", "unit", "vol", "price", "total", "bobot"].map((k) => {
          const el = document.querySelector(`.hc[data-col="${k}"]`);
          const r = document.createRange();
          r.selectNodeContents(el.firstChild);
          return { k, tw: Math.ceil(r.getBoundingClientRect().width), cw: Math.floor(el.clientWidth) };
        });
        const clipHdr = hdrs.filter((h) => h.tw > h.cw - 4);
        const two = document.querySelector('[data-panel="doc.ahsp"] .two');
        const dir = two ? getComputedStyle(two).flexDirection : "";
        const twoB = document.querySelector('[data-panel="doc.ahsp"] .two-b');
        const tbl = document.querySelector('[data-panel="doc.ahsp"] .ahsp-tbl');
        const list = document.querySelector('[data-panel="doc.ahsp"] .ahsp-list');
        const twoA = document.querySelector('[data-panel="doc.ahsp"] .two-a');
        return {
          bobotOver: Math.round(bobot.right - visR),
          clipHdr,
          dir,
          tblOver: tbl && twoB ? Math.round(tbl.scrollWidth - twoB.clientWidth) : -1,
          listOver: list && twoA ? Math.round(list.scrollWidth - twoA.clientWidth) : -1,
        };
      });
      ok("N1-R2", af.bobotOver <= 1 && af.clipHdr.length === 0, `Analisa Harga 1920×1080: kolom Bobot & header RAB utuh (bobotOver=${af.bobotOver}px, clipHdr=${JSON.stringify(af.clipHdr)})`);
      ok("N1-R2", af.dir === "column" && af.tblOver <= 1 && af.listOver <= 1, `Analisa Harga 1920×1080: panel AHSP bertumpuk vertikal & tabel AHSP terbaca tanpa geser horizontal (dir=${af.dir}, tblOver=${af.tblOver}px, listOver=${af.listOver}px)`);
    } finally {
      await c4.close();
    }
  });

  await browser.close();

  // Ringkasan
  let pass = 0;
  let fail = 0;
  console.log("\n=== RINGKASAN UJI N1 ===");
  for (const [k, list] of Object.entries(R)) {
    const p = list.filter((x) => x.ok).length;
    const f = list.length - p;
    pass += p;
    fail += f;
    console.log(`${f === 0 ? "PASS" : "FAIL"} ${k}: ${p}/${list.length}`);
  }
  console.log(`TOTAL: ${pass}/${pass + fail} lulus · ${fail} gagal · ${errors.length} error konsol/halaman`);
  if (errors.length) {
    console.log("ERRORS:");
    errors.forEach((e) => console.log("  -", e));
  }
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ url: B, pass, fail, errors, benchMeta, results: R }, null, 2));
  process.exit(fail > 0 || errors.length > 0 ? 1 : 0);
})();
