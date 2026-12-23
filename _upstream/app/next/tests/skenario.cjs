/* Uji skenario A–J Putaran 1 (Playwright, Chromium headless).
   Jalankan: node tests/skenario.cjs  — memerlukan playwright-core dan server pada http://localhost:3000.
   Skrip mengoperasikan UI lewat mouse/keyboard sungguhan (pointer event), bukan memanggil fungsi internal. */
const path = process.env.PW_PATH || "/tmp/pt/node_modules/playwright-core";
const { chromium } = require(path);
const B = process.env.APP_URL || "http://localhost:3000";
const OUT = process.env.SHOT_DIR || "/tmp/pt";
const R = {};
const ok = (k, cond, msg) => (R[k] = R[k] || []).push({ ok: !!cond, msg });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
  await page.goto(B);
  await page.waitForSelector(".app");
  await sleep(500);

  const groups = () =>
    page.evaluate(() =>
      [...document.querySelectorAll("[data-group-id]")].map((g) => {
        const r = g.getBoundingClientRect();
        return { id: g.dataset.groupId, tabs: [...g.querySelectorAll("[data-tab-id]")].map((t) => t.dataset.tabId), x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), float: !!g.closest("[data-float-id]") };
      }),
    );
  const gOf = async (id) => (await groups()).find((g) => g.tabs.includes(id));
  const sig = async () => JSON.stringify({ g: (await groups()).map((g) => [g.tabs, g.float]), ah: await page.evaluate(() => [...document.querySelectorAll("[data-ah]")].map((e) => e.dataset.ah)) });
  const tabPos = async (id) => {
    const b = await page.locator(`[data-tab-id="${id}"]`).first().boundingBox();
    return { x: b.x + b.width / 2 - 6, y: b.y + b.height / 2 };
  };
  const dragTo = async (from, to, hold) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 6, from.y + 6, { steps: 2 });
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await sleep(80);
    if (hold) await hold();
    await page.mouse.up();
    await sleep(220);
  };
  const menu = async (text) => {
    await page.locator(".ctx-menu .mi", { hasText: text }).first().click();
    await sleep(250);
  };
  const ws = async (name) => {
    await page.click('[data-act="ws-menu"]');
    await menu(name);
  };
  const palette = async (text) => {
    await page.keyboard.press("Control+k");
    await page.waitForSelector(".palette input");
    await page.fill(".palette input", text);
    await sleep(150);
    await page.keyboard.press("Enter");
    await sleep(300);
  };
  const rcmd = async (tabId, cmd, title) => {
    await page.click(`[data-rtab="${tabId}"]`);
    await sleep(100);
    const b = page.locator(`.rb-body > .rg [data-cmd="${cmd}"]`).first();
    if (await b.count()) await b.click();
    else await palette(title);
    await sleep(250);
  };
  const total = () => page.locator('[data-sb="total"] b').innerText();
  const selId = () => page.evaluate(() => document.querySelector(".rr.sel")?.dataset.row ?? null);
  const scrollTop = () => page.evaluate(() => document.querySelector(".rab-scroll")?.scrollTop ?? -1);
  const resetWs = async () => {
    await ws("Reset workspace ini");
    await sleep(200);
  };
  const run = async (k, fn) => {
    try {
      await fn();
    } catch (e) {
      ok(k, false, "EXCEPTION: " + String(e.message).split("\n")[0]);
      await page.screenshot({ path: `${OUT}/err-${k}.png` }).catch(() => {});
      await page.keyboard.press("Escape").catch(() => {});
    }
  };

  // ---------- A: pengguna baru ----------
  await run("A", async () => {
    await page.screenshot({ path: `${OUT}/s1-awal-1366.png` });
    const vis = await page.evaluate(() => {
      const r = document.querySelector(".rr.sel");
      const s = document.querySelector(".rab-scroll");
      if (!r || !s) return false;
      const a = r.getBoundingClientRect();
      const b = s.getBoundingClientRect();
      return a.top >= b.top + 24 && a.bottom <= b.bottom;
    });
    ok("A", vis, "baris aktif awal berada di dalam viewport tabel");
    await page.click('[data-act="hint-new"]');
    await page.fill('[data-field="name"]', "Rumah Tinggal Uji A");
    await page.click('[data-act="dlg-ok"]');
    await sleep(400);
    ok("A", await page.locator(".rab-empty").isVisible(), "lembar RAB kosong langsung tampil setelah proyek dibuat");
    ok("A", await page.locator('[data-act="first-bab"]').isVisible(), "tindakan 'Tambah Bab pertama' terlihat");
    ok("A", (await page.locator('[data-tab-id="tool.bim"]').count()) === 0, "tidak ada panel BIM yang wajib diatur");
    await page.screenshot({ path: `${OUT}/s2-proyek-kosong.png` });
    await page.click('[data-act="first-bab"]');
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("PEKERJAAN PERSIAPAN");
    await page.keyboard.press("Enter");
    await sleep(150);
    await page.keyboard.press("Insert");
    await page.waitForSelector(".cell-ed");
    await page.keyboard.type("Pembersihan lokasi");
    await page.keyboard.press("Tab");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.type("m2");
    await page.keyboard.press("Tab");
    await page.keyboard.type("2,5");
    await page.keyboard.press("Tab");
    await page.keyboard.type("120000");
    await page.keyboard.press("Enter");
    await sleep(250);
    const t = await page.locator('.rr.it [data-col="total"]').first().innerText();
    ok("A", t.includes("300.000,00"), `input keyboard ala Excel: 2,5 × Rp120.000 = ${t}`);
    ok("A", (await total()).includes("333.000"), "total akhir = 300.000 + PPN 11%: " + (await total()));
    const nm = await page.locator(".rr.g .tx").first().innerText();
    ok("A", nm === "PEKERJAAN PERSIAPAN", "nama bab tersimpan: " + nm);
  });

  // kembali ke proyek contoh
  await run("B", async () => {
    await page.click('[data-act="project-menu"]');
    await menu("Pembangunan Gedung");
    await sleep(400);
    await page.click('[data-ah="tool.nav"]');
    await page.click('.flyout [data-act="pin"]');
    await sleep(250);
    await page.click('[data-ah="tool.db"]');
    await page.click('.flyout [data-act="pin"]');
    await sleep(250);
    let gn = await gOf("tool.nav");
    let gd = await gOf("tool.db");
    if (gn.id === gd.id) await dragTo(await tabPos("tool.db"), { x: gn.x + gn.w / 2, y: gn.y + gn.h - 30 });
    await rcmd("bim", "open:tool.bim", "Model BIM");
    await page.click('[data-ah="tool.props"]');
    await page.click('.flyout [data-act="pin"]');
    await sleep(250);
    let gb = await gOf("tool.bim");
    let gp = await gOf("tool.props");
    if (gb.id === gp.id) await dragTo(await tabPos("tool.props"), { x: gb.x + gb.w / 2, y: gb.y + gb.h - 30 });
    gn = await gOf("tool.nav");
    gd = await gOf("tool.db");
    gb = await gOf("tool.bim");
    gp = await gOf("tool.props");
    const gr = await gOf("doc.rab");
    ok("B", gn.id !== gd.id && gn.x + gn.w <= gr.x + 2 && gd.x + gd.w <= gr.x + 2 && gd.y > gn.y, `Navigator (atas) & Database (bawah) di kiri RAB: nav x=${gn.x} y=${gn.y}, db y=${gd.y}, rab x=${gr.x}`);
    ok("B", gb.id !== gp.id && gb.x >= gr.x + gr.w - 2 && gp.x >= gr.x + gr.w - 2 && gp.y > gb.y, `Model BIM (atas) & Properties (bawah) di kanan RAB: bim x=${gb.x}, props y=${gp.y}`);
    ok("B", gr.w > 500, `RAB tetap di tengah dengan lebar ${gr.w}px`);
    await page.screenshot({ path: `${OUT}/s3-multi-panel.png` });
    await resetWs();
  });

  // ---------- C: docking tab individual ----------
  await run("C", async () => {
    const g0 = await gOf("tool.ahsp");
    ok("C", ["tool.ahsp", "tool.vol", "tool.valid"].every((t) => g0.tabs.includes(t)), "AHSP, Volume, Validasi berada dalam satu kelompok tab");
    await dragTo(await tabPos("tool.vol"), { x: g0.x + g0.w - 50, y: g0.y + g0.h / 2 + 12 }, () => page.screenshot({ path: `${OUT}/s4-drag-kompas.png` }));
    const gv = await gOf("tool.vol");
    const ga = await gOf("tool.ahsp");
    ok("C", gv.id !== ga.id && gv.tabs.length === 1, "hanya Rincian Volume yang berpindah (kelompok baru berisi 1 tab)");
    ok("C", ga.id === g0.id && ga.tabs.includes("tool.valid") && ga.tabs.includes("tool.ahsp"), "AHSP & Validasi tetap di kelompok semula (id kelompok sama)");
    ok("C", gv.x > ga.x, `Volume kini di kanan (x=${gv.x} > ${ga.x})`);
    await dragTo(await tabPos("tool.vol"), { x: ga.x + ga.w / 2, y: ga.y + ga.h / 2 + 12 });
    const gv2 = await gOf("tool.vol");
    ok("C", gv2.id === g0.id && gv2.tabs.includes("tool.ahsp"), "Volume digabung kembali dengan AHSP sebagai tab");
  });

  // ---------- D: floating ----------
  await run("D", async () => {
    await page.click('[data-tab-id="tool.ahsp"]');
    const g = await gOf("tool.ahsp");
    await page.locator(`[data-group-id="${g.id}"] [data-act="float"]`).click();
    await sleep(250);
    let f = await page.locator(".float").boundingBox();
    ok("D", !!f, "panel dilepas menjadi floating window");
    const still = await gOf("tool.vol");
    ok("D", still && !still.float, "panel lain di kelompok asal tetap ter-dock");
    const grip = await page.locator(".float .grip").boundingBox();
    await dragTo({ x: grip.x + 8, y: grip.y + 12 }, { x: grip.x + 8 - 150, y: grip.y + 12 + 70 });
    let f2 = await page.locator(".float").boundingBox();
    ok("D", Math.abs(f2.x - (f.x - 150)) < 8 && Math.abs(f2.y - (f.y + 70)) < 8, `dipindah: (${Math.round(f.x)},${Math.round(f.y)}) → (${Math.round(f2.x)},${Math.round(f2.y)})`);
    const se = await page.locator(".float .rz-se").boundingBox();
    await dragTo({ x: se.x + 6, y: se.y + 6 }, { x: se.x + 96, y: se.y + 56 });
    let f3 = await page.locator(".float").boundingBox();
    ok("D", f3.width > f2.width + 70 && f3.height > f2.height + 35, `diubah ukuran: ${Math.round(f2.width)}×${Math.round(f2.height)} → ${Math.round(f3.width)}×${Math.round(f3.height)}`);
    await page.screenshot({ path: `${OUT}/s5-floating.png` });
    await page.click('.float [data-act="max"]');
    await sleep(200);
    const area = await page.locator("#dock-area").boundingBox();
    let f4 = await page.locator(".float").boundingBox();
    ok("D", f4.width > area.width - 6 && f4.height > area.height - 6, "maksimal memenuhi area kerja");
    await page.click('.float [data-act="max"]');
    await sleep(200);
    let f5 = await page.locator(".float").boundingBox();
    ok("D", Math.abs(f5.width - f3.width) < 3 && Math.abs(f5.x - f3.x) < 3, "restore kembali ke ukuran & posisi sebelumnya");
    await page.click('.float [data-act="dock"]');
    await sleep(250);
    ok("D", (await page.locator(".float").count()) === 0 && !(await gOf("tool.ahsp")).float, "dock kembali ke workspace");
    const before = await sig();
    const from = await tabPos("tool.vol");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y - 220, { steps: 8 });
    await sleep(80);
    const overlay = await page.locator(".drag-layer").count();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await sleep(200);
    ok("D", overlay === 1 && (await sig()) === before && (await page.locator(".drag-layer").count()) === 0, "Esc membatalkan pemindahan; susunan tidak berubah");
    // posisi floating diingat
    const g2 = await gOf("tool.ahsp");
    await page.click('[data-tab-id="tool.ahsp"]');
    await page.locator(`[data-group-id="${g2.id}"] [data-act="float"]`).click();
    await sleep(250);
    const f6 = await page.locator(".float").boundingBox();
    ok("D", Math.abs(f6.x - f3.x) < 3 && Math.abs(f6.width - f3.width) < 3, "posisi & ukuran floating terakhir diingat saat dilepas lagi");
    await page.click('.float [data-act="dock"]');
    await sleep(200);
    await resetWs();
  });

  // ---------- E: kontinuitas ----------
  await run("E", async () => {
    const ids = await page.evaluate(() => [...document.querySelectorAll(".rr.g0")].filter((r) => r.querySelector(".cnt")).slice(4, 7).map((r) => r.dataset.row));
    for (const id of ids) await page.locator(`[data-row="${id}"] [data-tw]`).click();
    await sleep(150);
    await page.evaluate(() => (document.querySelector(".rab-scroll").scrollTop = 520));
    await sleep(250);
    const sc = await page.locator(".rab-scroll").boundingBox();
    await page.mouse.click(sc.x + 300, sc.y + sc.height / 2 + 20);
    await sleep(200);
    const sel1 = await selId();
    const top1 = await scrollTop();
    const name1 = await page.locator(".rr.sel .tx").innerText();
    await page.click('[data-tab-id="tool.note"]');
    await page.fill("[data-note]", "Draf uji kontinuitas - belum disimpan");
    await page.locator('.rr.sel [data-col="name"]').dblclick();
    await page.waitForSelector(".cell-ed");
    await page.keyboard.press("End");
    await page.keyboard.type(" ZZ");
    const tot1 = await total();
    const sig1 = await sig();
    await ws("BIM Quantity");
    await ws("Reporting");
    ok("E", (await page.locator('[data-tab-id="doc.laporan"]').count()) === 1, "laporan dibuka (workspace Reporting)");
    await ws("Estimasi —");
    await sleep(300);
    ok("E", (await selId()) === sel1, `pilihan bertahan setelah ganti workspace (${sel1} · ${name1})`);
    ok("E", Math.abs((await scrollTop()) - top1) <= 3, `posisi scroll bertahan: ${top1} → ${await scrollTop()}`);
    ok("E", ((await page.locator(".cell-ed").inputValue().catch(() => "")) || "").endsWith(" ZZ"), "draf sel yang belum dikonfirmasi bertahan setelah ganti workspace");
    await page.reload();
    await page.waitForSelector(".app");
    await sleep(700);
    ok("E", (await selId()) === sel1, "pilihan dipulihkan setelah reload");
    ok("E", Math.abs((await scrollTop()) - top1) <= 3, `posisi scroll dipulihkan setelah reload: ${await scrollTop()}`);
    const exp = await page.evaluate((ids) => ids.every((id) => !document.querySelector(`[data-row="${id}"] .cnt`)), ids);
    ok("E", exp, "ekspansi bab dipulihkan setelah reload");
    ok("E", ((await page.locator(".cell-ed").inputValue().catch(() => "")) || "").endsWith(" ZZ"), "draf sel dipulihkan setelah reload");
    ok("E", (await page.locator(".sb.draft").count()) === 1, "status bar memberi tahu ada draf sel");
    ok("E", (await page.locator("[data-note]").inputValue()) === "Draf uji kontinuitas - belum disimpan", "draf catatan dipulihkan setelah reload");
    ok("E", (await sig()) === sig1, "layout dipulihkan setelah reload");
    ok("E", (await total()) === tot1, "nilai proyek tidak berubah: " + tot1);
    await page.locator(".cell-ed").press("Escape");
    await sleep(150);
    ok("E", (await page.locator(".rr.sel .tx").innerText()) === name1, "Esc membatalkan draf; uraian tidak berubah");
    await page.fill("#rab-filter", "bekisting");
    await sleep(250);
    const n1 = await page.locator(".rr.it").count();
    await page.reload();
    await page.waitForSelector(".app");
    await sleep(600);
    ok("E", (await page.inputValue("#rab-filter")) === "bekisting" && (await page.locator(".rr.it").count()) === n1 && n1 > 5, `filter dipulihkan setelah reload (${n1} baris)`);
    await page.fill("#rab-filter", "");
    await sleep(150);
  });

  // ---------- F: sinkronisasi ----------
  await run("F", async () => {
    await ws("BIM Quantity");
    await sleep(300);
    await palette("Beton Balok B1 30×50");
    const nm = await page.locator(".rr.sel .tx").innerText();
    ok("F", nm.includes("Beton Balok B1"), "RAB menyorot: " + nm);
    ok("F", (await page.locator(".el.hi").count()) === 16, `Model BIM menyorot ${await page.locator(".el.hi").count()} elemen balok B1`);
    ok("F", (await page.locator('[data-panel="tool.vol"]').innerText()).includes("B1 30×50"), "Rincian Volume menampilkan dimensi B1");
    await page.click('[data-tab-id="tool.ahsp"]');
    ok("F", (await page.locator('[data-panel="tool.ahsp"]').innerText()).includes("B.02"), "Detail AHSP menampilkan analisa beton B.02");
    ok("F", (await page.locator('[data-panel="tool.els"] tbody tr').count()) === 16, "Daftar Elemen berisi 16 ID terkait");
    await page.screenshot({ path: `${OUT}/s6-bim-sync.png` });
    await rcmd("beranda", "open:tool.props", "Properties");
    ok("F", (await page.locator('[data-panel="tool.props"]').innerText()).includes("Beton Balok B1"), "Properties menampilkan pekerjaan B1");
    await rcmd("jadwal", "open:doc.jadwal", "Jadwal");
    const j1 = await page.locator(".g-body .g-row.sel").innerText();
    ok("F", j1.includes("Balok Lantai 2"), "Jadwal menyorot aktivitas: " + j1.replace(/\s+/g, " ").slice(0, 60));
    await page.click('[data-tab-id="doc.rab"]');
    await palette("Pembesian Kolom K1 40×40 Lantai 1");
    const nm2 = await page.locator(".rr.sel .tx").innerText();
    ok("F", nm2.includes("Pembesian Kolom K1"), "pilih pekerjaan lain: " + nm2);
    ok("F", (await page.locator(".el.hi").count()) === 20, `Model menyorot ${await page.locator(".el.hi").count()} kolom`);
    ok("F", (await page.locator('[data-panel="tool.ahsp"]').innerText()).includes("B.03"), "Detail AHSP berganti ke B.03 (pembesian)");
    ok("F", (await page.locator('[data-panel="tool.props"]').innerText()).includes("Pembesian Kolom K1"), "Properties berganti");
    await page.click('[data-tab-id="tool.vol"]');
    ok("F", (await page.locator('[data-panel="tool.vol"]').innerText()).includes("K1 40×40"), "Rincian Volume berganti ke K1");
    await page.click('[data-tab-id="doc.jadwal"]');
    const j2 = await page.locator(".g-body .g-row.sel").innerText();
    ok("F", j2.includes("Kolom K1 40×40 Lantai 1"), "Jadwal berganti aktivitas: " + j2.replace(/\s+/g, " ").slice(0, 60));
    // kunci konteks
    await page.click('[data-tab-id="doc.rab"]');
    await page.click('[data-tab-id="tool.ahsp"]');
    await page.click('[data-lock="tool.ahsp"]');
    await palette("Beton Balok B1 30×50");
    ok("F", (await page.locator('[data-panel="tool.ahsp"]').innerText()).includes("B.03") && (await page.locator('[data-panel="tool.ahsp"] .ctxbar.locked').count()) === 1, "kunci konteks: Detail AHSP tetap pada pekerjaan terkunci dengan indikator TERKUNCI");
    await page.click('[data-lock="tool.ahsp"]');
    ok("F", (await page.locator('[data-panel="tool.ahsp"]').innerText()).includes("B.02"), "kunci dilepas: kembali mengikuti pekerjaan aktif");
    // klik elemen model → memilih pekerjaan
    // klik titik pondasi yang benar-benar terlihat (elemen teratas pada piksel itu adalah pondasi tersebut)
    const pt = await page.evaluate(() => {
      for (const el of document.querySelectorAll(".el.cat-Pondasi")) {
        const r = el.getBoundingClientRect();
        for (const fy of [0.5, 0.3, 0.7])
          for (const fx of [0.5, 0.3, 0.7]) {
            const x = r.left + r.width * fx;
            const y = r.top + r.height * fy;
            if (document.elementFromPoint(x, y)?.closest("[data-el]") === el) return { x, y };
          }
      }
      return null;
    });
    if (!pt) throw new Error("tidak ada pondasi yang terlihat untuk diklik");
    await page.mouse.click(pt.x, pt.y);
    await sleep(300);
    ok("F", (await page.locator(".rr.sel .tx").innerText()).includes("Footplat"), "klik elemen di model memilih pekerjaan terkait: " + (await page.locator(".rr.sel .tx").innerText()));
    await resetWs();
  });

  // ---------- G: workspace custom ----------
  await run("G", async () => {
    await ws("Estimasi —");
    await resetWs();
    const tot = await total();
    const nItems = await page.locator(".rab-foot > span").first().innerText();
    await page.click('[data-ah="tool.nav"]');
    await page.click('.flyout [data-act="pin"]');
    await sleep(250);
    const sigA = await sig();
    await ws("Simpan workspace sebagai");
    await page.fill('[data-field="name"]', "Estimasi Pribadi");
    await page.click('[data-act="dlg-ok"]');
    await sleep(300);
    ok("G", (await page.locator('[data-act="ws-menu"]').innerText()).includes("Estimasi Pribadi"), "workspace disimpan dengan nama Estimasi Pribadi");
    await ws("Analisa Harga");
    ok("G", (await sig()) !== sigA, "pindah ke workspace lain (Analisa Harga)");
    await page.screenshot({ path: `${OUT}/s7-analisa.png` });
    await ws("Estimasi Pribadi");
    ok("G", (await sig()) === sigA, "kembali ke Estimasi Pribadi: susunan pribadi utuh");
    await page.reload();
    await page.waitForSelector(".app");
    await sleep(600);
    ok("G", (await page.locator('[data-act="ws-menu"]').innerText()).includes("Estimasi Pribadi") && (await sig()) === sigA, "setelah reload tetap di Estimasi Pribadi dengan susunan yang sama");
    const gn = await gOf("tool.nav");
    await page.locator(`[data-group-id="${gn.id}"] [data-act="close"]`).click();
    await sleep(200);
    ok("G", (await sig()) !== sigA, "susunan diubah (Navigator ditutup)");
    await resetWs();
    ok("G", (await sig()) === sigA, "Reset workspace mengembalikan susunan tersimpan");
    ok("G", (await total()) === tot && (await page.locator(".rab-foot > span").first().innerText()).startsWith(nItems.split(" ")[0]), `data proyek tidak berubah: ${tot} · ${nItems}`);
    await ws("Estimasi —");
  });

  // ---------- H: resize ----------
  await run("H", async () => {
    await resetWs();
    for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720]]) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(400);
      const m = await page.evaluate(() => {
        const inV = (s) => {
          const e = document.querySelector(s);
          if (!e) return false;
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1;
        };
        const body = document.querySelector(".rb-body").getBoundingClientRect();
        const clipped = [...document.querySelectorAll(".rb-body > .rg, .rb-body > .rb-more")].filter((g) => g.getBoundingClientRect().right > body.right + 1).length;
        const s = document.querySelector(".rab-scroll");
        return { total: inV('[data-sb="total"]'), ws: inV('[data-act="ws-menu"]'), close: inV(".winctl .close"), file: inV(".rb-file"), save: inV('[data-cmd="file.save"]'), palette: inV('[data-act="palette"]'), clipped, more: !!document.querySelector(".rb-more"), rab: `${s.clientWidth}×${s.clientHeight}`, selVisible: inV(".rr.sel"), hscroll: document.documentElement.scrollWidth > innerWidth };
      });
      ok("H", m.total && m.ws && m.close && m.file && m.save && m.palette && m.clipped === 0 && !m.hscroll, `${w}×${h}: kontrol penting terlihat, ribbon tidak terpotong — ${JSON.stringify(m)}`);
      await page.screenshot({ path: `${OUT}/s8-${w}.png` });
    }
    // overflow ribbon di 1280
    await page.click('[data-rtab="tampilan"]');
    await sleep(250);
    const more = await page.locator('[data-act="ribbon-more"]').count();
    if (more) {
      await page.click('[data-act="ribbon-more"]');
      await sleep(200);
      ok("H", (await page.locator(".ctx-menu .mi").count()) > 2, "1280×720: grup ribbon yang tidak muat dapat diakses lewat tombol 'Lainnya'");
      await page.keyboard.press("Escape");
    } else ok("H", true, "1280×720: seluruh grup tab Tampilan muat tanpa overflow");
    await page.click('[data-rtab="beranda"]');
    const before = await sig();
    const gr0 = await gOf("doc.rab");
    const sp = await page.locator(".splitter.col").first().boundingBox();
    await dragTo({ x: sp.x + sp.width / 2, y: sp.y + 2 }, { x: sp.x + sp.width / 2, y: sp.y + 2 - 70 });
    const gr1 = await gOf("doc.rab");
    ok("H", Math.abs(gr0.h - 70 - gr1.h) < 8, `splitter: tinggi RAB ${gr0.h} → ${gr1.h}`);
    await page.locator(".splitter.col").first().dblclick();
    await sleep(200);
    const gr2 = await gOf("doc.rab");
    const gb2 = await gOf("tool.ahsp");
    ok("H", Math.abs(gr2.h - gb2.h) < 4, `klik ganda splitter menyamakan ukuran (${gr2.h} ≈ ${gb2.h})`);
    await page.click('[data-act="ribbon-collapse"]');
    await sleep(250);
    ok("H", (await page.locator(".rb-body").count()) === 0, "ribbon diciutkan");
    await page.locator('[data-tab-id="doc.rab"]').dblclick();
    await sleep(250);
    const area = await page.locator("#dock-area").boundingBox();
    const gm = await page.locator(".grp.max").boundingBox();
    ok("H", !!gm && gm.height > area.height - 8 && gm.width > area.width - 8, `tabel RAB dimaksimalkan: ${Math.round(gm.width)}×${Math.round(gm.height)} pada 1280×720`);
    await page.screenshot({ path: `${OUT}/s9-rab-maks-1280.png` });
    await page.locator('[data-tab-id="doc.rab"]').dblclick();
    await sleep(200);
    await page.click('[data-act="ribbon-collapse"]');
    await sleep(250);
    ok("H", (await page.locator(".grp.max").count()) === 0 && (await page.locator(".rb-body").count()) === 1 && (await sig()) === before, "restore: seluruh layout kembali");
    await page.setViewportSize({ width: 1366, height: 768 });
    await sleep(300);
    await resetWs();
  });

  // ---------- I: tanpa BIM ----------
  await run("I", async () => {
    await rcmd("bim", "bim.closeAll", "Tutup Semua Panel BIM");
    await page.click('[data-rtab="beranda"]');
    const bim = await page.evaluate(() => [...document.querySelectorAll("[data-tab-id],[data-ah]")].map((e) => e.dataset.tabId || e.dataset.ah).filter((id) => ["tool.bim", "tool.els", "tool.elprop", "tool.rules", "tool.tl"].includes(id)));
    ok("I", bim.length === 0, "tidak ada panel BIM pada workspace Estimasi");
    await page.click('[data-tab-id="tool.ahsp"]');
    ok("I", (await page.locator('[data-panel="tool.ahsp"] .tbl').count()) >= 1, "Detail AHSP dapat dipakai tanpa BIM");
    await page.click('[data-tab-id="tool.vol"]');
    ok("I", (await page.locator('[data-panel="tool.vol"] .tbl').count()) >= 1, "Rincian Volume dapat dipakai tanpa BIM");
    await rcmd("beranda", "open:doc.rekap", "Rekapitulasi");
    ok("I", (await page.locator('[data-panel="doc.rekap"] .rekap').count()) === 1, "Rekapitulasi terbuka");
    const cov = await page.evaluate(() => {
      const a = document.getElementById("dock-area").getBoundingClientRect();
      let s = 0;
      document.querySelectorAll("#dock-area [data-group-id]").forEach((g) => {
        const r = g.getBoundingClientRect();
        s += r.width * r.height;
      });
      return s / (a.width * a.height);
    });
    ok("I", cov > 0.95, `tidak ada ruang kosong bekas viewer: panel menutupi ${(cov * 100).toFixed(1)}% area kerja`);
    await page.screenshot({ path: `${OUT}/s10-tanpa-bim.png` });
    await resetWs();
  });

  // ---------- J: multi dokumen ----------
  await run("J", async () => {
    await rcmd("beranda", "open:doc.ahsp", "Analisa Harga");
    await rcmd("beranda", "open:doc.rekap", "Rekapitulasi");
    const gd = await gOf("doc.rab");
    ok("J", ["doc.rab", "doc.ahsp", "doc.rekap"].every((t) => gd.tabs.includes(t)), "RAB, Analisa Harga, Rekapitulasi terbuka sebagai tab dokumen");
    await dragTo(await tabPos("doc.ahsp"), { x: gd.x + gd.w - 70, y: gd.y + gd.h / 2 });
    const gA = await gOf("doc.ahsp");
    const gR = await gOf("doc.rab");
    ok("J", gA.id !== gR.id && gA.x > gR.x && Math.abs(gA.y - gR.y) < 3, `dua dokumen berdampingan: RAB x=${gR.x} w=${gR.w} | Analisa x=${gA.x} w=${gA.w}`);
    await page.screenshot({ path: `${OUT}/s11-dua-dokumen.png` });
    await dragTo(await tabPos("doc.rekap"), { x: gA.x + gA.w / 2, y: gA.y + gA.h / 2 });
    const gK = await gOf("doc.rekap");
    ok("J", gK.id === gA.id && (await gOf("doc.rab")).id === gR.id, "tab Rekapitulasi dipindah ke kelompok dokumen kanan; RAB tidak ikut");
    await page.locator('[data-tab-id="doc.ahsp"]').dblclick();
    await sleep(250);
    ok("J", (await page.locator(".grp.max").count()) === 1, "satu dokumen dimaksimalkan");
    await page.locator('[data-tab-id="doc.ahsp"]').dblclick();
    await sleep(250);
    ok("J", (await page.locator(".grp.max").count()) === 0, "restore dari maksimal");
    await rcmd("tampilan", "ws.prev", "Pulihkan Layout Sebelumnya");
    const gK2 = await gOf("doc.rekap");
    ok("J", gK2.id === gR.id, "'Pulihkan layout sebelumnya' mengembalikan Rekapitulasi ke kelompok semula");
    await page.click('[data-rtab="beranda"]');
    await resetWs();
  });

  // ---------- K: tambahan (pemulihan panel, auto-hide, kunci layout, dock tanpa drag) ----------
  await run("K", async () => {
    const g = await gOf("doc.rab");
    await page.locator(`[data-group-id="${g.id}"] [data-act="close"]`).click();
    await sleep(200);
    ok("K", !(await gOf("doc.rab")), "dokumen RAB ditutup");
    await rcmd("beranda", "open:doc.rab", "RAB");
    ok("K", !!(await gOf("doc.rab")) && (await total()).includes("4.778.074.135"), "RAB dibuka kembali lewat ribbon; data utuh");
    await page.click('[data-tab-id="tool.ahsp"]');
    const gb = await gOf("tool.ahsp");
    await page.locator(`[data-group-id="${gb.id}"] [data-act="autohide"]`).click();
    await sleep(250);
    ok("K", (await page.locator('[data-ah="tool.ahsp"]').count()) === 1 && !(await gOf("tool.ahsp")), "auto-hide: panel menjadi tab di tepi");
    await page.click('[data-ah="tool.ahsp"]');
    await sleep(200);
    ok("K", (await page.locator('.flyout [data-panel="tool.ahsp"] .tbl').count()) >= 1, "klik tab tepi menampilkan panel sebagai flyout");
    await page.click('.flyout [data-act="pin"]');
    await sleep(250);
    ok("K", !!(await gOf("tool.ahsp")) && (await page.locator('[data-ah="tool.ahsp"]').count()) === 0, "pin mengembalikan panel ke dock");
    await rcmd("tampilan", "ws.lock", "Kunci Layout");
    const before = await sig();
    await dragTo(await tabPos("tool.vol"), { x: 420, y: 300 });
    ok("K", (await sig()) === before, "layout terkunci: menyeret tab tidak mengubah susunan");
    await rcmd("tampilan", "ws.lock", "Kunci Layout");
    await page.locator('[data-tab-id="tool.valid"]').click({ button: "right" });
    await sleep(150);
    await menu("Kanan");
    const gv = await gOf("tool.valid");
    const gr = await gOf("doc.rab");
    ok("K", gv.tabs.length === 1 && gv.x >= gr.x + gr.w - 2, "dock ke sisi kanan workspace lewat menu (tanpa drag)");
    await page.screenshot({ path: `${OUT}/s14-menu-dock.png` });
    await page.click('[data-rtab="beranda"]');
    await resetWs();
  });

  // tangkapan tambahan
  await run("X", async () => {
    await ws("Planning");
    await sleep(500);
    await page.screenshot({ path: `${OUT}/s12-planning.png` });
    await ws("Quantity Takeoff");
    await sleep(400);
    await page.screenshot({ path: `${OUT}/s13-qto.png` });
    await ws("Estimasi —");
  });

  const summary = {};
  for (const k of Object.keys(R)) if (k !== "X") summary[k] = R[k].every((x) => x.ok) ? "PASS" : "FAIL";
  console.log(JSON.stringify(summary));
  for (const k of Object.keys(R)) for (const x of R[k]) console.log(`${k} ${x.ok ? "ok  " : "FAIL"} ${x.msg}`);
  console.log("ERRORS:", errors.length ? errors.slice(0, 12).join("\n") : "tidak ada error konsol / halaman");
  await browser.close();
})().catch((e) => {
  console.error("FATAL", e);
  process.exit(1);
});
