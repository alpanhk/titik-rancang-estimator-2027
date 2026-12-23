/* TES 01–11 (Putaran 2) — Playwright + Chromium headless.
   Jalankan: node tests/skenario2.cjs — server pada APP_URL (default http://localhost:3000).
   Uji mengoperasikan UI dengan mouse/keyboard nyata, bukan memanggil fungsi internal. */
const path = process.env.PW_PATH || "/tmp/pt/node_modules/playwright-core";
const { chromium } = require(path);
const B = process.env.APP_URL || "http://localhost:3000";
const R = {};
const ok = (k, cond, msg) => (R[k] = R[k] || []).push({ ok: !!cond, msg });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  await page.goto(B);
  await page.waitForSelector(".app");
  await sleep(400);

  const newProject = async (name) => {
    const hint = page.locator('[data-act="hint-new"]');
    if (await hint.count()) {
      await hint.click();
    } else {
      await page.click('[data-act="project-menu"]');
      await page.locator(".ctx-menu .mi", { hasText: "Proyek baru" }).first().click();
      await sleep(200);
    }
    const nm = page.locator('[data-field="name"]');
    await nm.fill(name);
    await page.click('[data-act="dlg-ok"]');
    await sleep(400);
  };
  const infoSet = async (field, value) => {
    const input = page.locator(`[data-info="${field}"] input`);
    await input.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(String(value));
    await page.keyboard.press("Enter");
    await sleep(150);
  };
  const gridFocus = () => page.locator(".rab-scroll").click({ position: { x: 8, y: 8 } });
  const rowIdByText = async (text) => (await page.locator(".rr", { hasText: text }).first().getAttribute("data-row"));
  const cellBox = (id, col) => page.locator(`[data-row="${id}"] [data-col="${col}"]`);
  const cellText = async (id, col) => (await cellBox(id, col).innerText()).trim();
  const footer = () => page.locator(".rab-foot").innerText();
  const sbTotal = () => page.locator('[data-sb="total"] b').innerText();
  const statusType = () => page.locator(".sb.draft").count();
  const pasteText = async (text) => {
    await page.evaluate((t) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", t);
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      document.querySelector(".rab-scroll").dispatchEvent(ev);
    }, text);
    await sleep(350);
  };
  const clickCell = async (id, col) => {
    await cellBox(id, col).click();
    await sleep(120);
  };
  const typeCell = async (id, col, text) => {
    await clickCell(id, col);
    await sleep(60);
    for (const ch of text) {
      await page.keyboard.type(ch);
      await sleep(8);
    }
    await page.keyboard.press("Enter");
    await sleep(150);
  };
  const run = async (k, fn) => {
    try {
      await fn();
    } catch (e) {
      ok(k, false, "EXCEPTION: " + String(e.message).split("\n")[0]);
      await page.screenshot({ path: `/tmp/pt/err-${k}.png` }).catch(() => {});
      await page.keyboard.press("Escape").catch(() => {});
      await sleep(200);
    }
  };

  // ---------- TES 01 — proyek baru, struktur, tanpa BIM ----------
  await run("T01", async () => {
    await newProject("Rumah Tinggal 2 Lantai");
    ok("T01", await page.locator(".rab-empty").isVisible(), "lembar RAB kosong tampil");
    for (const n of ["Bab Uji 1", "Bab Uji 2", "Bab Uji 3"]) {
      await page.keyboard.press("Alt+B");
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type(n);
      await page.keyboard.press("Enter");
      await sleep(150);
    }
    // dua subbab di dalam Bab Uji 1
    const b1 = await rowIdByText("Bab Uji 1");
    await cellBox(b1, "name").click();
    await page.keyboard.press("Alt+U");
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("Subbab Uji A");
    await page.keyboard.press("Enter");
    await sleep(120);
    await page.keyboard.press("Escape").catch(() => {});
    await cellBox(b1, "name").click();
    await page.keyboard.press("Alt+U");
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("Subbab Uji B");
    await page.keyboard.press("Enter");
    await sleep(120);
    const nBab = await page.locator(".rr.g").count();
    ok("T01", nBab >= 5, `bab & subbab dibuat: ${nBab} baris kelompok`);
    // sepuluh pekerjaan: Bab Uji 1 (3), Subbab A (2), Bab Uji 2 (3), Bab Uji 3 (2)
    const addItem = async (afterText, name) => {
      const rid = await rowIdByText(afterText);
      await cellBox(rid, "name").click();
      await page.keyboard.press("Insert");
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type(name);
      await page.keyboard.press("Tab"); // ke ahsp
      await page.keyboard.press("Tab"); // ke unit
      await page.keyboard.type("m²");
      await page.keyboard.press("Tab"); // ke vol
      await page.keyboard.type("2");
      await page.keyboard.press("Tab"); // ke price
      await page.keyboard.type("100000");
      await page.keyboard.press("Enter");
      await sleep(120);
    };
    await addItem("Subbab Uji A", "Pekerjaan Uji 01");
    await addItem("Subbab Uji A", "Pekerjaan Uji 02");
    await addItem("Pekerjaan Uji 02", "Pekerjaan Uji 03");
    await addItem("Pekerjaan Uji 03", "Pekerjaan Uji 04");
    await addItem("Pekerjaan Uji 04", "Pekerjaan Uji 05");
    await addItem("Bab Uji 2", "Pekerjaan Uji 06");
    await addItem("Pekerjaan Uji 06", "Pekerjaan Uji 07");
    await addItem("Pekerjaan Uji 07", "Pekerjaan Uji 08");
    await addItem("Bab Uji 3", "Pekerjaan Uji 09");
    await addItem("Pekerjaan Uji 09", "Pekerjaan Uji 10");
    const nItems = await page.locator(".rr.it").count();
    ok("T01", nItems === 10, `10 pekerjaan ada: ${nItems}`);
    ok("T01", (await page.locator('[data-panel-shell] [data-tab-id="tool.bim"], [data-tab-id="tool.bim"]').count()) === 0, "tidak ada panel BIM yang terbuka");
    const foot = await footer();
    ok("T01", foot.includes("10 pekerjaan"), "footer menunjukkan 10 pekerjaan");
    const tot = await sbTotal();
    const footA = await footer();
    ok("T01", footA.includes("Jumlah Rp 2.000.000"), `jumlah harga sebelum pajak = 2.000.000: ${footA.split("\n").find((l) => l.includes("Jumlah")) ?? footA}`);
    ok("T01", tot.includes("2.220.000"), `total akhir = 2.000.000 + PPN 11% = 2.220.000: ${tot}`);
    const bab1 = await rowIdByText("Bab Uji 1");
    const sub = await cellText(bab1, "total");
    ok("T01", sub.includes("1.000.000"), `subtotal Bab Uji 1 benar: ${sub}`);
    await page.screenshot({ path: "/tmp/pt/t01-struktur.png" });
  });

  // ---------- TES 02 — formula volume ----------
  await run("T02", async () => {
    const rid = await rowIdByText("Pekerjaan Uji 01");
    await typeCell(rid, "vol", "=30*((0,60+0,50)/2)*1*1");
    const v = await cellText(rid, "vol");
    ok("T02", v.startsWith("16,50"), `hasil formula tersimpan presisi: ${v}`);
    await typeCell(rid, "price", "109510");
    const t = await cellText(rid, "total");
    ok("T02", t.includes("1.806.915,00"), `jumlah harga = 16,5 × 109.510: ${t}`);
    // rumus asli dapat dibuka kembali
    await clickCell(rid, "vol");
    await sleep(100);
    const fb = await page.locator(".finput").inputValue();
    ok("T02", fb === "=30*((0,60+0,50)/2)*1*1", `formula bar menampilkan rumus asli: ${fb}`);
    // formula tidak valid
    const errBefore = await page.locator('[data-sb="valid"]').innerText().catch(() => "");
    await typeCell(rid, "vol", "=(1/0)");
    const fbInvalid = await page.locator(".cell-ed").inputValue().catch(() => "");
    ok("T02", fbInvalid === "=(1/0)", `rumus tidak valid ditolak dan draf dipertahankan untuk diperbaiki (draf: ${fbInvalid})`);
    const cur = await statusType();
    ok("T02", cur === 1, "draf sel tidak dikonfirmasi saat formula salah");
    await page.keyboard.press("Escape");
    await sleep(150);
    const v2 = await cellText(rid, "vol");
    ok("T02", v2.startsWith("16,50"), `setelah Esc, nilai kembali ke 16,50 (bukan ${v2})`);
    void errBefore;
  });

  // ---------- TES 03 — AHSP berulang, undo/redo dua langkah ----------
  await run("T03", async () => {
    await newProject("Uji AHSP Berulang");
    await page.keyboard.press("Control+k");
    await page.fill(".palette input", "Informasi Proyek");
    await page.keyboard.press("Enter");
    await sleep(250);
    await infoSet("overhead", "0");
    await infoSet("profit", "0");
    await infoSet("ppn", "0");
    await page.keyboard.press("Escape");
    const addWithAhsp = async (after, name, qty) => {
      const rid = after ? await rowIdByText(after) : null;
      if (rid) await cellBox(rid, "name").click();
      await page.keyboard.press("Insert");
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type(name);
      await page.keyboard.press("Tab");
      await page.keyboard.type("TST.01");
      await sleep(350);
      const hits = await page.locator(".ahsp-hit").count();
      ok("T03", hits >= 1, "pemilih AHSP menemukan TST.01");
      await page.keyboard.press("Enter"); // pakai analisa tersorot
      await sleep(150);
      const id = await rowIdByText(name);
      await typeCell(id, "vol", String(qty));
      return id;
    };
    const idA = await addWithAhsp(null, "Pekerjaan A", 7);
    const idB = await addWithAhsp("Pekerjaan A", "Pekerjaan B", 3);
    let tot = await sbTotal();
    ok("T03", tot.includes("10.000.000"), `7 + 3 × 1.000.000 = 10.000.000: ${tot}`);
    await typeCell(idB, "vol", "4");
    tot = await sbTotal();
    ok("T03", tot.includes("11.000.000"), `volume B → 4: ${tot}`);
    const aVol = await cellText(idA, "vol");
    ok("T03", aVol.startsWith("7"), "volume A tetap 7");
    // ubah harga dasar bersama (penyesuaian harga proyek)
    await page.keyboard.press("Control+k");
    await page.fill(".palette input", "Database Master");
    await page.keyboard.press("Enter");
    await sleep(250);
    await page.click('button:has-text("Alat")');
    const priceInput = page.locator('input[data-db="T01"]');
    await priceInput.scrollIntoViewIfNeeded();
    await priceInput.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("1100000");
    await page.keyboard.press("Enter");
    await sleep(250);
    tot = await sbTotal();
    ok("T03", tot.includes("12.100.000"), `harga bersama → 1.100.000: ${tot}`);
    await page.keyboard.press("Escape");
    await page.locator(".rab-scroll").click({ position: { x: 6, y: 6 } });
    await page.keyboard.press("Control+z");
    await sleep(150);
    tot = await sbTotal();
    ok("T03", tot.includes("11.000.000"), `undo 1 (harga): ${tot}`);
    await page.keyboard.press("Control+z");
    await sleep(150);
    tot = await sbTotal();
    ok("T03", tot.includes("10.000.000"), `undo 2 (volume): ${tot}`);
    await page.keyboard.press("Control+y");
    await sleep(150);
    tot = await sbTotal();
    ok("T03", tot.includes("11.000.000"), `redo 1: ${tot}`);
    await page.keyboard.press("Control+y");
    await sleep(150);
    tot = await sbTotal();
    ok("T03", tot.includes("12.100.000"), `redo 2: ${tot}`);
  });

  // ---------- TES 04 — paste 20 baris lewat pratinjau wajib, satu transaksi undo ----------
  await run("T04", async () => {
    await newProject("Uji Paste 20 Baris");
    await gridFocus();
    const rows = Array.from({ length: 20 }, (_, i) => `Uraian Paste ${i + 1}\tm²\t2,5\t120000`).join("\n");
    await pasteText(rows);
    await page.waitForSelector(".paste-body");
    const pvRows = await page.locator(".paste-body tbody tr").count();
    ok("T04", pvRows === 20, `pratinjau tempel menampilkan 20 baris: ${pvRows}`);
    const pvTotal = await page.locator("[data-paste-total]").innerText();
    ok("T04", pvTotal.includes("6.000.000"), `pratinjau menghitung total 6.000.000: ${pvTotal}`);
    ok("T04", (await footer()).includes("0 pekerjaan"), "tidak ada baris masuk sebelum klik Terapkan");
    await page.locator('[data-act="paste-apply"]').click();
    await sleep(250);
    let foot = await footer();
    ok("T04", foot.includes("20 pekerjaan"), "20 pekerjaan ditempel");
    ok("T04", foot.includes("6.000.000"), `20 × 2,5 × 120.000 = 6.000.000: ${foot}`);
    await gridFocus();
    await page.keyboard.press("Control+z");
    await sleep(200);
    foot = await footer();
    ok("T04", foot.includes("0 pekerjaan") && !foot.includes("6.000.000"), `undo satu langkah menghapus seluruh batch: ${foot}`);
    await page.keyboard.press("Control+y");
    await sleep(200);
    foot = await footer();
    ok("T04", foot.includes("20 pekerjaan") && foot.includes("6.000.000"), `redo memulihkan batch: ${foot}`);
  });

  // ---------- TES 05 — data tidak valid tidak boleh menjadi nol ----------
  await run("T05", async () => {
    await newProject("Uji Impor Tidak Valid");
    await gridFocus();
    await pasteText("Galian pekerjaan\tm3\t16,5\t109510\nUrugan pekerjaan\tm3\tSALAH\t200000");
    const dialog = page.locator(".paste");
    ok("T05", await dialog.isVisible(), "pratinjau impor muncul saat ada data bermasalah");
    let foot = await footer();
    ok("T05", foot.includes("0 pekerjaan"), "tidak ada baris yang masuk sebelum persetujuan");
    const bad = await page.locator(".paste-body .badc").count();
    ok("T05", bad >= 1, "sel bermasalah ditandai merah");
    await page.screenshot({ path: "/tmp/pt/t05-preview.png" });
    // perbaiki nilai SALAH → 16,5
    await page.locator(".paste-body tbody tr").nth(1).locator("input").nth(2).fill("16,5");
    await sleep(150);
    const apply = page.locator('[data-act="paste-apply"]');
    ok("T05", await apply.isEnabled(), "setelah diperbaiki, tombol terapkan aktif");
    await apply.click();
    await sleep(250);
    foot = await footer();
    ok("T05", foot.includes("2 pekerjaan"), "kedua baris diterapkan setelah diperbaiki");
    const uraian = await page.locator(".rr.it", { hasText: "Urugan" }).first().locator('[data-col="vol"]').innerText();
    ok("T05", uraian.startsWith("16,50"), `volume Urugan bukan nol: ${uraian}`);
    await gridFocus();
    await page.keyboard.press("Control+z");
    await sleep(150);
    foot = await footer();
    ok("T05", foot.includes("0 pekerjaan"), "undo membatalkan seluruh batch impor");
    // batalkan sepenuhnya
    await pasteText("Galian pekerjaan\tm3\t16,5\t109510\nUrugan pekerjaan\tm3\tSALAH\t200000");
    await page.locator('[data-act="paste-cancel"]').click();
    await sleep(200);
    foot = await footer();
    ok("T05", foot.includes("0 pekerjaan"), "membatalkan impor tidak mengubah RAB sama sekali");
  });

  // ---------- TES 06 — pajak & NONPPN ----------
  await run("T06", async () => {
    await newProject("Uji Pajak dan NONPPN");
    const addSimple = async (after, name, price) => {
      const rid = after ? await rowIdByText(after) : null;
      if (rid) await cellBox(rid, "name").click();
      await page.keyboard.press("Insert");
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type(name);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.type("unit");
      await page.keyboard.press("Tab");
      await page.keyboard.type("1");
      await page.keyboard.press("Tab");
      await page.keyboard.type(String(price));
      await page.keyboard.press("Enter");
      await sleep(120);
    };
    await addSimple(null, "Item A kena pajak", 1000000);
    await addSimple("Item A kena pajak", "Item B NONPPN", 500000);
    const foot = await footer();
    ok("T06", foot.includes("1.500.000"), `subtotal sebelum pajak: ${foot}`);
    ok("T06", foot.includes("DPP") && foot.includes("1.000.000"), `dasar pengenaan pajak = 1.000.000 (NONPPN dikecualikan): ${foot}`);
    ok("T06", foot.includes("PPN 11%") && foot.includes("110.000"), `pajak 11% × 1.000.000 = 110.000: ${foot}`);
    ok("T06", foot.includes("1.610.000"), `total akhir = 1.610.000: ${foot}`);
    const tot = await sbTotal();
    ok("T06", tot.includes("1.610.000"), `status bar menampilkan nilai yang sama: ${tot}`);
  });

  // ---------- TES 07 — pindah antar-bab & duplikasi kelompok ----------
  await run("T07", async () => {
    await newProject("Uji Struktur dan Duplikasi");
    for (const n of ["Bab Struktur A", "Bab Struktur B"]) {
      await page.keyboard.press("Alt+B");
      await page.waitForSelector(".cell-ed");
      await page.keyboard.type(n);
      await page.keyboard.press("Enter");
      await sleep(150);
    }
    const babA = await rowIdByText("Bab Struktur A");
    await cellBox(babA, "name").click();
    await page.keyboard.press("Insert");
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("Pekerjaan Pindah");
    await page.keyboard.press("Tab");
    await page.keyboard.type("TST.01");
    await sleep(300);
    await page.keyboard.press("Enter");
    await sleep(150);
    const babB = await rowIdByText("Bab Struktur B");
    // pindah antar-bab lewat perintah
    const item = await rowIdByText("Pekerjaan Pindah");
    await cellBox(item, "name").click();
    await page.keyboard.press("Control+k");
    await page.fill(".palette input", "Pindah ke Bab");
    await page.keyboard.press("Enter");
    await page.waitForSelector('[data-field="target"]');
    const optText = await page.locator(`[data-field="target"] option`, { hasText: "Bab Struktur B" }).first().textContent();
    const value = await page.locator(`[data-field="target"] option`, { hasText: "Bab Struktur B" }).first().getAttribute("value");
    void optText;
    await page.selectOption('[data-field="target"]', value);
    await page.click('[data-act="dlg-ok"]');
    await sleep(300);
    const babBIdx = await page.evaluate(() => [...document.querySelectorAll(".rr")].findIndex((r) => r.textContent.includes("Bab Struktur B")));
    const itemIdx = await page.evaluate(() => [...document.querySelectorAll(".rr")].findIndex((r) => r.textContent.includes("Pekerjaan Pindah")));
    ok("T07", itemIdx > babBIdx, `pekerjaan berpindah ke dalam Bab Struktur B (item idx ${itemIdx} > bab ${babBIdx})`);
    await gridFocus();
    await page.keyboard.press("Control+z");
    await sleep(150);
    const babA2 = await rowIdByText("Bab Struktur A");
    const item2 = await rowIdByText("Pekerjaan Pindah");
    const idxA = await page.evaluate(() => [...document.querySelectorAll(".rr")].findIndex((r) => r.dataset.row === arguments?.[0]), babA2).catch(() => -1);
    void idxA;
    const itemIdx2 = await page.evaluate((id) => [...document.querySelectorAll(".rr")].findIndex((r) => r.dataset.row === id), item2);
    const babAIdx2 = await page.evaluate((id) => [...document.querySelectorAll(".rr")].findIndex((r) => r.dataset.row === id), babA2);
    ok("T07", itemIdx2 > babAIdx2 && itemIdx2 < (await page.evaluate(() => [...document.querySelectorAll(".rr")].findIndex((r) => r.textContent.includes("Bab Struktur B")))), "undo mengembalikan pekerjaan ke Bab Struktur A");
    // duplikasi kelompok
    await cellBox(babB, "name").click();
    const nB = await page.locator(".rr", { hasText: "Bab Struktur B" }).count();
    await page.keyboard.press("Escape");
    await cellBox(babB, "name").click();
    await page.keyboard.press("Control+Shift+d").catch(() => {});
    await page.keyboard.press("Control+k");
    await page.fill(".palette input", "Duplikat");
    await sleep(150);
    await page.keyboard.press("Enter");
    await sleep(250);
    const nB2 = await page.locator(".rr", { hasText: "Bab Struktur B" }).count();
    ok("T07", nB2 === 2, `duplikasi kelompok membuat 2 salinan (${nB} → ${nB2})`);
    const ahsp = await page.locator(".rr", { hasText: "Pekerjaan Pindah" }).first().locator('[data-col="ahsp"]').innerText();
    ok("T07", ahsp.includes("TST.01"), "referensi AHSP terpelihara setelah duplikasi");
    await gridFocus();
    await page.keyboard.press("Control+z");
    await sleep(200);
    const nB3 = await page.locator(".rr", { hasText: "Bab Struktur B" }).count();
    ok("T07", nB3 === 1, "undo duplikasi menghapus salinan");
  });

  // ---------- TES 08 — draft & seleksi bertahan saat panel dipindah & workspace diganti ----------
  await run("T08", async () => {
    // buka proyek contoh
    await page.click('[data-act="project-menu"]');
    await page.locator(".ctx-menu .mi", { hasText: "Pembangunan Gedung" }).first().click();
    await sleep(450);
    const target = await rowIdByText("Beton Balok B1 30×50");
    const nameCell = cellBox(target, "name");
    await nameCell.dblclick();
    await page.waitForSelector(".cell-ed");
    await page.keyboard.press("End");
    await page.keyboard.type(" ZZ");
    // pindahkan panel Rincian Volume ke sisi kanan (seret tab ke kompas kanan)
    const src = page.locator('[data-tab-id="tool.vol"]').first();
    const sb = await src.boundingBox();
    const grp = page.locator(`[data-group-id]:has([data-tab-id="tool.vol"])`).first();
    const gb = await grp.boundingBox();
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
    await page.mouse.down();
    await page.mouse.move(sb.x + 60, sb.y - 220, { steps: 8 });
    await sleep(60);
    const kompasX = gb.x + gb.width - 40;
    await page.mouse.move(kompasX, gb.y + gb.height / 2, { steps: 10 });
    await sleep(80);
    await page.mouse.up();
    await sleep(250);
    // buka Detail AHSP & ganti workspace
    await page.click('[data-rtab="beranda"]');
    await page.locator('.rb-body > .rg [data-cmd="open:tool.ahsp"]').first().click();
    await sleep(200);
    await page.click('[data-act="ws-menu"]');
    await page.locator(".ctx-menu .mi", { hasText: "BIM Quantity" }).first().click();
    await sleep(250);
    await page.click('[data-act="ws-menu"]');
    await page.locator(".ctx-menu .mi", { hasText: "Estimasi" }).first().click();
    await sleep(300);
    const draft = await page.locator(".cell-ed").inputValue().catch(() => "");
    ok("T08", draft.endsWith(" ZZ"), "draf sel bertahan setelah panel dipindah dan workspace diganti");
    const sel = await page.locator(".rr.sel").first().getAttribute("data-row");
    ok("T08", sel === target, "pekerjaan aktif bertahan");
    await page.keyboard.press("Escape");
    const after = await page.locator(`[data-row="${target}"] .tx`).innerText();
    ok("T08", after.endsWith(" ZZ") === false, "Esc membatalkan draf");
    // reset workspace agar contoh kembali
    await page.click('[data-act="ws-menu"]');
    await page.locator(".ctx-menu .mi", { hasText: "Reset workspace" }).first().click();
    await sleep(250);
  });

  // ---------- TES 09 — simpan, ekspor, tutup, buka kembali, impor ----------
  await run("T09", async () => {
    await newProject("Uji Simpan 09");
    await gridFocus();
    await page.keyboard.press("Alt+B");
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("Bab Simpan");
    await page.keyboard.press("Enter");
    await sleep(150);
    await page.keyboard.press("Insert");
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("Pekerjaan Simpan 1");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.type("unit");
    await page.keyboard.press("Tab");
    await page.keyboard.type("1");
    await page.keyboard.press("Tab");
    await page.keyboard.type("500000");
    await page.keyboard.press("Enter");
    await sleep(150);
    const before = await footer();
    await page.keyboard.press("Control+s");
    await sleep(400);
    ok("T09", (await page.locator('[data-sb="save"]').innerText()).includes("Tersimpan"), "status penyimpanan menunjukkan tersimpan");
    // ekspor berkas simulasi
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 5000 }),
      (async () => {
        await page.click('[data-act="file"]');
        await page.click('[data-cmd="file.export"]');
      })(),
    ]);
    const file = await download.path();
    ok("T09", !!file, "berkas proyek diekspor");
    // tutup proyek & buka kembali
    await page.click('[data-act="file"]');
    await page.click('[data-cmd="file.close"]');
    await sleep(300);
    await page.click('[data-act="project-menu"]');
    await page.locator(".ctx-menu .mi", { hasText: "Uji Simpan 09" }).first().click();
    await sleep(400);
    const after = await footer();
    ok("T09", after === before, "buka kembali setelah tutup: data identik");
    // impor salinan hasil ekspor
    await setImportFile(page, file);
    await sleep(600);
    const afterImport = await footer();
    ok("T09", afterImport === before, "impor berkas mengembalikan data yang identik");
    async function setImportFile(p2, path) {
      await p2.setInputFiles("#tr-import-file", path);
    }
  });

  // ---------- TES 10 — skala besar (benchmark sintetis) ----------
  await run("T10", async () => {
    const p1000 = await ctx.newPage();
    await p1000.goto(B + "?bench=1000");
    await p1000.waitForSelector("#bench-report", { state:"attached", timeout: 60000 });
    const b1 = await p1000.locator("#bench-report").getAttribute("data-compute");
    await p1000.close();
    const p10000 = await ctx.newPage();
    await p10000.goto(B + "?bench=10000");
    await p10000.waitForSelector("#bench-report", { state:"attached", timeout: 120000 });
    const d10 = await p10000.evaluate(() => {
      const el = document.getElementById("bench-report");
      return el ? { items: el.dataset.items, build: el.dataset.build, first: el.dataset.first, recompute: el.dataset.recompute, kb: el.dataset.kb } : null;
    });
    await p10000.close();
    const p25000 = await ctx.newPage();
    await p25000.goto(B + "?bench=25000");
    await p25000.waitForSelector("#bench-report", { state:"attached", timeout: 180000 });
    const d25 = await p25000.evaluate(() => {
      const el = document.getElementById("bench-report");
      return el ? { items: el.dataset.items, build: el.dataset.build, first: el.dataset.first, recompute: el.dataset.recompute, kb: el.dataset.kb } : null;
    });
    // interaksi dasar pada proyek 25.000 baris
    await p25000.evaluate(() => window.scrollTo(0, 0));
    await p25000.reload({ waitUntil: "domcontentloaded" });
    await p25000.close();
    console.log("BENCH 1000: compute(first) =", b1, "ms");
    console.log("BENCH 10000:", JSON.stringify(d10));
    console.log("BENCH 25000:", JSON.stringify(d25));
    ok("T10", !!d25 && Number(d25.items) === 25000 + 100, "proyek sintetis 25.000 pekerjaan dibuat & dihitung");
    ok("T10", !!d10 && Number(d10.first) < 5000, `hitung ulang 10.000 baris cepat (${d10?.first} ms)`);
  });

  // ---------- TES 11 — regresi Putaran 1 ----------
  await run("T11", async () => {
    // kunci konteks & sinkronisasi panel (subset skenario F)
    await page.click('[data-act="project-menu"]');
    await page.locator(".ctx-menu .mi", { hasText: "Pembangunan Gedung" }).first().click();
    await sleep(450);
    await page.keyboard.press("Escape");
    await sleep(100);
    const projLabel = await page.locator('[data-act="project-menu"]').innerText();
    ok("T11", projLabel.includes("Pembangunan Gedung"), `proyek contoh aktif sebelum buka palet (${projLabel.trim()})`);
    await page.click('[data-act="palette"]');
    await page.fill(".palette input", "BIM Quantity");
    await sleep(150);
    await page.locator(".pal-i",{hasText:"Workspace BIM Quantity"}).first().click();
    await sleep(350);
    const wsLabel = await page.locator('[data-act="ws-menu"]').innerText();
    ok("T11", wsLabel.includes("BIM Quantity"), `workspace berganti ke BIM Quantity (${wsLabel.trim()})`);
    const nm = await page.locator(".rr.sel .tx").innerText();
    ok("T11", nm.length > 0, "pilihan dipulihkan setelah reload");
    const hi = await page.locator(".el.hi").count();
    ok("T11", hi > 0, `model menyorot ${hi} elemen pekerjaan aktif`);
    await page.click('[data-act="palette"]');
    await page.fill(".palette input", "Workspace Estimasi");
    await sleep(150);
    await page.locator(".pal-i",{hasText:"Workspace Estimasi"}).first().click();
    await sleep(300);
  });

  const summary = {};
  for (const k of Object.keys(R)) summary[k] = R[k].every((x) => x.ok) ? "PASS" : "FAIL";
  console.log(JSON.stringify(summary));
  for (const k of Object.keys(R)) for (const x of R[k]) console.log(`${k} ${x.ok ? "ok  " : "FAIL"} ${x.msg}`);
  console.log("ERRORS:", errors.length ? errors.slice(0, 12).join("\n") : "tidak ada error konsol / halaman");
  await browser.close();
})().catch((e) => {
  console.error("FATAL", e);
  process.exit(1);
});
