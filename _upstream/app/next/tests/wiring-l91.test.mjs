// Uji wiring UI produksi L91 (fase 8): panel memakai modul produksi N3/N4/N5/xlsx,
// BUKAN domain/compute legacy untuk total/status/rekap/ekspor.
// Titik: (1) adapters/compute versionedCompute (browser->kanonis TS, desktop->invoke
// next_compute, unavailable jujur), (2) NONPPN kanonis Item.source + daftar konfirmasi,
// (3) n4JsonConverter browser-safe dipakai dataCenter, (4) n5Snapshot validator di BIM,
// (5) adapters/xlsx -> next_export_xlsx. Mock invoke Node = BUKAN bukti Windows.
// Jalankan dari repo/next: node --test tests/wiring-l91.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
const outDir = join(tmpdir(), `tr-next-l91-${process.pid}`);
mkdirSync(outDir, { recursive: true });
process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* noop */ } });

async function bundle(entry, name, platform = "node") {
  const outfile = join(outDir, name);
  await esbuild.build({
    entryPoints: [join(nextRoot, entry)],
    outfile, bundle: true, platform, format: "esm", target: "node20",
    alias: { "@": join(nextRoot, "src") }, logLevel: "warning",
  });
  return import(pathToFileURL(outfile).href + `?v=${Date.now()}-${Math.random()}`);
}

const adapter = await bundle("src/adapters/compute.ts", "compute-adapter.mjs");
const n4 = await bundle("src/adapters/n4JsonConverter.ts", "n4.mjs");
const n5 = await bundle("src/adapters/n5Snapshot.ts", "n5.mjs");
const xlsx = await bundle("src/adapters/xlsx.ts", "xlsx.mjs");
const projState = await bundle("src/state/project.ts", "project-state.mjs");

const {
  versionedCompute, summarizeViaVersioned, summarizeVersionedSync,
  summaryFromComputeSuccess, useVersionedSummary, nonppnConfirmationList,
} = adapter;

function makeProject(items, info = {}, extra = {}) {
  return {
    id: "P-UJI-L91",
    info: {
      name: "Proyek Uji L91", lokasi: "Sintetis", tahun: 2026, pemilik: "Sintetis",
      sumberHarga: "Sintetis-L91", acuan: "",
      overhead: 0, profit: 0, ppn: 11, durasi: 10, minggu: 0, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (p) => ({ level: 1, type: "item", ...p });
const srcOf = (rel) => readFileSync(join(nextRoot, rel), "utf8");
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");

// ---------- (1) versionedCompute: browser kanonis, markup sekali (bukan legacy) ----------
test("L91-W1 browser: summarizeVersionedSync kanonis — markup proyek sekali di A, label Browser", () => {
  assert.equal(typeof versionedCompute, "function", "alias versionedCompute harus ada di adapters/compute");
  assert.equal(typeof summarizeViaVersioned, "function");
  assert.equal(typeof summarizeVersionedSync, "function");
  assert.equal(typeof summaryFromComputeSuccess, "function");
  assert.equal(typeof useVersionedSummary, "function", "hook useVersionedSummary untuk panel harus ada");
  const p = makeProject([
    it({ id: "i1", name: "Item satu", unit: "unit", qty: 1, price: 100000 }),
    it({ id: "i2", name: "Item dua", unit: "unit", qty: 1, price: 100000 }),
  ], { overhead: 10, ppn: 0 });
  const out = summarizeVersionedSync(p, { master: null });
  assert.equal(out.status, "ok", JSON.stringify(out));
  assert.equal(out.mode, "browser-ts");
  assert.equal(out.modeLabel, "Mesin: Browser (demo)");
  // Kanonis: direct 200.000 + markup SEKALI 20.000 = A 220.000 (legacy summarize = 200.000)
  assert.equal(out.summary.a, 220000);
  assert.equal(out.summary.markupAmount, 20000);
  assert.equal(out.summary.totalAkhir, 220000);
});

test("L91-W1 desktop mock: summarizeViaVersioned memanggil next_compute dan memetakan respons Rust", async () => {
  const calls = [];
  const canned = {
    ok: true, schemaVersion: 1, masterId: "MOCK", factorAppliedInCompute: 1,
    rows: [{ id: "i1", path: "1", type: "item", qty: 1, hsp: 100000, componentDirect: 100000, amount: 100000, lines: [], issues: [] }],
    direct: 100000, componentDirect: 100000, markupAmount: 0, subtotal: 100000,
    ppnExcluded: 0, taxBase: 100000, taxAmount: 11000, totalBeforeRounding: 111000, roundingApplied: 0, total: 111000,
    resourceNeeds: [], issues: [],
  };
  const invoke = async (cmd, args) => { calls.push({ cmd, args }); return canned; };
  const p = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 100000 })]);
  const out = await summarizeViaVersioned(p, { mode: "desktop", master: null, invoke });
  assert.equal(out.status, "ok");
  assert.equal(out.mode, "desktop-rust");
  assert.equal(out.modeLabel, "Mesin: Rust (desktop)");
  assert.equal(out.summary.totalAkhir, 111000);
  assert.equal(out.summary.pajak, 11000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "next_compute");
  assert.equal(calls[0].args.payload.schemaVersion, 1);
});

test("L91-W1 desktop unavailable: tanpa invoke / invoke menolak -> unavailable jujur, TANPA summary TS lama", async () => {
  const p = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 100000 })]);
  const origWin = globalThis.window;
  try {
    delete globalThis.window;
    const noInvoke = await summarizeViaVersioned(p, { mode: "desktop", master: null });
    assert.equal(noInvoke.status, "unavailable");
    assert.match(noInvoke.message, /next_compute/);
    assert.ok(!("summary" in noInvoke), "tidak boleh ada summary diam-diam");
    const rejecting = await summarizeViaVersioned(p, {
      mode: "desktop", master: null,
      invoke: async () => { throw new Error("command next_compute not found"); },
    });
    assert.equal(rejecting.status, "unavailable");
    assert.match(rejecting.message, /next_compute/);
    assert.ok(!("summary" in rejecting));
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
  }
});

// ---------- (2) NONPPN kanonis dari Item.source + validateImported mempertahankan source ----------
test("L91-W2 NONPPN: hanya Item.source [NONPPN] yang dikeluarkan dari DPP; token di uraian tetap pajak + daftar konfirmasi", () => {
  const p = makeProject([
    it({ id: "i-kena", name: "Kena PPN", unit: "unit", qty: 1, price: 100000 }),
    it({ id: "i-bebas", name: "Bebas pajak", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" }),
    it({ id: "i-lama", name: "Lama NONPPN", unit: "unit", qty: 1, price: 100000 }),
  ], { ppn: 11 });
  const out = summarizeVersionedSync(p, { master: null });
  assert.equal(out.status, "ok");
  assert.equal(out.summary.x, 100000);
  assert.equal(out.summary.dpp, 200000);
  assert.equal(out.summary.pajak, 22000);
  assert.equal(out.summary.nonTaxItems, 1);
  assert.equal(out.summary.taxableItems, 2);
  assert.deepEqual(nonppnConfirmationList(p).map((x) => x.id), ["i-lama"]);
});

test("L91-W2 validateImported mempertahankan Item.source + rounding (pulih/impor tidak membuang klasifikasi)", () => {
  const raw = {
    schema: 6,
    project: {
      id: "P-ASAL", info: { name: "Impor uji", tahun: 2026, rounding: 5000, roundDown: false },
      items: [
        { id: "i1", level: 0, type: "item", name: "Bebas", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" },
      ],
      notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    },
  };
  const v = projState.validateImported(raw);
  assert.equal(typeof v, "object", String(v));
  assert.equal(v.project.items[0].source, "[NONPPN]");
  assert.equal(v.project.info.rounding, 5000);
  assert.equal(v.project.info.roundDown, false);
});

// ---------- (3) N4: konverter browser-safe + loss report ----------
test("L91-W3 N4 browser-safe: bundel platform browser lolos dan sha256 murni cocok node:crypto", async () => {
  const outfile = join(outDir, "n4-browser.mjs");
  await esbuild.build({
    entryPoints: [join(nextRoot, "src/adapters/n4JsonConverter.ts")],
    outfile, bundle: true, platform: "browser", format: "esm", target: "es2020",
    alias: { "@": join(nextRoot, "src") }, logLevel: "warning",
  });
  const browserN4 = await import(pathToFileURL(outfile).href);
  assert.equal(typeof browserN4.convertNextJsonCopy, "function");
  for (const s of ["", "abc", "Pekerjaan ünicode — Rp100.000", "x".repeat(10000)]) {
    assert.equal(browserN4.sha256Text(s), sha(s));
    assert.equal(n4.sha256Text(s), sha(s));
  }
});

test("L91-W3 N4 dipakai dataCenter: convertNextJsonCopy memberi lossReport terlihat & source bertahan", () => {
  const src = JSON.stringify({
    app: "Titik Rancang Estimator NEXT", schema: 6,
    project: {
      id: "P-ASAL", info: { name: "Migrasi uji", ppn: 11, overhead: 0, profit: 0, tahun: 2026 },
      items: [
        { id: "i1", level: 0, type: "item", name: "Bebas", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" },
        { id: "i2", level: 0, type: "item", name: "Galian", unit: "m3", price: 1000, vol: [{ id: "v1", ket: "galian", kind: "trap", n: 1, p: 10, l: 2, l2: 1, t: 3 }] },
      ],
      notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
      schedule: { dependencies: [{ id: "D1", from: "i1", to: "i2", type: "FS", lag: 0 }] },
    },
  });
  const r = n4.convertNextJsonCopy(src, { scenarioId: "N4-T01" });
  assert.equal(r.ok, true, r.error);
  assert.ok(r.lossReport.lossReport.length >= 1, "loss report harus terisi (bukan hilang diam-diam)");
  assert.ok(r.lossReport.lossReport.some((e) => e.fieldPath.startsWith("schedule.")));
  assert.equal(r.project.items.find((i) => i.id === "i1")?.source, "[NONPPN]");
  assert.equal(r.lossReport.rollback.sourceUnchanged, true);
});

// ---------- (4) N5: validator sebelum terapkan bacaan di panel BIM ----------
function snapRow(modelId, o) {
  const uid = String(o.uid ?? "u1");
  const method = String(o.method ?? "volume");
  return {
    link: null, category: "Pondasi", type_name: "F1 160x160", level: "Pondasi",
    material: "", method, unit: "m3", quantity: 1.024, basis: "uji", stale: false,
    ...o, key: `${modelId}/host/${modelId}/${uid}/${method}/`,
  };
}
const snap = (rows, modelId = "M-L91") => ({
  schema: 1, model_id: modelId, timestamp: "2026-12-16T00:00:00Z", warnings: [], rows,
});
const bimItem = () => ({
  id: "WI-F1", level: 1, type: "item", name: "Beton Pondasi F1", unit: "m3", ahsp: "B.02",
  el: { cat: "Pondasi", type: "F1 160x160", level: "Pondasi" }, measure: "beton",
  vol: [{ id: "v-lama", ket: "lama", kind: "n", n: 9, src: "bim" }],
});

test("L91-W4 snapshot sah: validateAndApplySnapshot menerapkan kuantitas bacaan (ganti sumber, bukan jumlah)", () => {
  assert.equal(typeof n5.validateAndApplySnapshot, "function", "helper validator+apply harus ada di n5Snapshot");
  const items = [bimItem()];
  const s = snap([snapRow("M-L91", { uid: "u1", quantity: 2.048 })]);
  const r = n5.validateAndApplySnapshot(s, items);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.result.applied.length, 1);
  const updated = r.result.items.find((i) => i.id === "WI-F1");
  assert.equal(updated.vol.length, 1);
  assert.equal(updated.vol[0].n, 2.048);
  assert.equal(updated.vol[0].src, "bim");
  assert.equal(updated.qty, undefined);
});

test("L91-W4 snapshot rusak/PERIKSA/stale: ditolak utuh / tidak diterapkan; items asal tidak berubah", () => {
  const items = [bimItem()];
  const bad = snap([snapRow("M-L91", { uid: "u1", quantity: -1 })]);
  const rb = n5.validateAndApplySnapshot(bad, items);
  assert.equal(rb.ok, false);
  assert.equal(rb.items, items, "snapshot rusak: array items harus identik (nol penerapan)");
  const periksa = snap([snapRow("M-L91", { uid: "u1", quantity: null })]);
  const rp = n5.validateAndApplySnapshot(periksa, items);
  assert.equal(rp.ok, true);
  assert.equal(rp.result.applied.length, 0, "quantity null = Periksa, tidak menjadi 0/proposal");
  assert.equal(rp.result.items[0].vol[0].n, 9);
  const stale = snap([
    snapRow("M-L91", { uid: "u-aktif", quantity: 3 }),
    snapRow("M-L91", { uid: "u-stale", quantity: 99, stale: true }),
  ]);
  const rs = n5.validateAndApplySnapshot(stale, items);
  assert.equal(rs.ok, true);
  assert.equal(rs.validation.readings.length, 1);
  assert.equal(rs.validation.staleRows.length, 1);
  assert.equal(rs.result.items[0].vol[0].n, 3, "hanya bacaan aktif yang diterapkan");
});

// ---------- (5) xlsx desktop via adapters/xlsx -> next_export_xlsx ----------
test("L91-W5 xlsx browser: unavailable jujur (SpreadsheetML), bukan diam-diam .xlsx", async () => {
  const origWin = globalThis.window;
  try {
    delete globalThis.window;
    const out = await xlsx.exportNextXlsx("C:\\tmp\\hasil.xlsx", { items: [] }, false);
    assert.equal(out.status, "unavailable");
    assert.match(out.message, /SpreadsheetML/);
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
  }
});

test("L91-W5 xlsx desktop mock: exportNextXlsx memanggil next_export_xlsx dengan path/project/draftConfirmed", async () => {
  const calls = [];
  const origWin = globalThis.window;
  try {
    globalThis.window = {
      __TAURI__: { core: { invoke: async (cmd, args) => {
        calls.push({ cmd, args });
        return { path: args.path, bytes: 123, sheets: ["RAB"], total: 111000, itemCount: 1, draft: false, problemCount: 0 };
      } } },
    };
    const out = await xlsx.exportNextXlsx("C:\\tmp\\hasil.xlsx", { id: "P1", items: [{ id: "i1" }] }, true);
    assert.equal(out.status, "ok", JSON.stringify(out));
    assert.equal(out.report.total, 111000);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, "next_export_xlsx");
    assert.equal(calls[0].args.path, "C:\\tmp\\hasil.xlsx");
    assert.equal(calls[0].args.draftConfirmed, true);
    assert.equal(calls[0].args.project.items[0].id, "i1");
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
  }
});

// ---------- Sumber panel: wiring nyata (impor modul produksi, bukan legacy untuk total) ----------
test("L91-S panel totals/status/rekap memakai adapters/compute; legacy summarize tidak lagi di panel total", () => {
  const appShell = srcOf("src/shell/AppShell.tsx");
  assert.match(appShell, /adapters\/compute/);
  assert.match(appShell, /useVersionedSummary/);
  assert.doesNotMatch(appShell, /summarize\(/, "AppShell tidak boleh memakai summarize legacy untuk status/total");

  const rab = srcOf("src/panels/RabDocument.tsx");
  // L95 menutup P2: baris grid + footer RAB dari hook baris versioned (respons yang sama);
  // hook ringkasan lama tetap dipakai panel lain. Maksud asersi L91-S tidak berubah.
  assert.match(rab, /useVersionedRows|useVersionedSummary/, "grid/footer RAB harus versioned");
  assert.doesNotMatch(rab, /summarize\(/, "footer RAB harus versioned");

  const pendukung = srcOf("src/panels/pendukung.tsx");
  assert.match(pendukung, /useVersionedSummary/);
  assert.match(pendukung, /nonppnConfirmationList/, "Validasi harus menampilkan daftar konfirmasi NONPPN");
  assert.doesNotMatch(pendukung, /summarize\(/, "Rekap harus versioned");

  const laporan = srcOf("src/panels/laporan.tsx");
  assert.match(laporan, /useVersionedSummary/);
  assert.doesNotMatch(laporan, /summarize\(/, "laporan/rekap cetak harus versioned");

  const commands = srcOf("src/registry/commands.tsx");
  assert.match(commands, /summarizeViaVersioned|versionedCompute/, "ekspor commands (CSV/cetak) harus versioned");
  assert.doesNotMatch(commands, /finalBlockMessage/, "gerbang ekspor commands harus dari jalur versioned");
});

test("L91-S dataCenter: N4 untuk pulih/migrasi + xlsx desktop; bimCenter: validator N5 sebelum terapkan", () => {
  const dc = srcOf("src/panels/dataCenter.tsx");
  assert.match(dc, /convertNextJsonCopy/, "dataCenter pulih/migrasi harus lewat n4JsonConverter");
  assert.match(dc, /adapters\/n4JsonConverter/);
  assert.match(dc, /exportNextXlsx/, "ekspor desktop dataCenter harus lewat adapters/xlsx");
  assert.match(dc, /useVersionedSummary|summarizeViaVersioned|versionedCompute/);
  assert.doesNotMatch(dc, /summarize\(/, "KPI/ekspor dataCenter tidak boleh summarize legacy");

  const bim = srcOf("src/panels/bimCenter.tsx");
  assert.match(bim, /adapters\/n5Snapshot/);
  assert.match(bim, /validateAndApplySnapshot|validateSnapshot/, "panel BIM harus memvalidasi snapshot sebelum menerapkan bacaan");
});

test("J4-I-PF-10 janji workbook desktop jujur: data NEXT jadwal/opname/termin tidak diklaim ada di .xlsx", () => {
  const dc = srcOf("src/panels/dataCenter.tsx");
  assert.doesNotMatch(
    dc,
    /Workbook berisi RAB, AHSP, kebutuhan, BBS, jadwal, cash flow, dan EVM dengan angka numerik\. Total dari mesin berversi/,
    "klaim lama menyatakan jadwal/cash flow ada di workbook tanpa membedakan jalur desktop",
  );
  assert.match(dc, /ekspor desktop \(\.xlsx\)/, "teks desktop harus dibedakan dari browser .xls");
  assert.match(dc, /templat kosong/, "lembar kosong harus dinyatakan");
  const lap = srcOf("src/panels/laporan.tsx");
  assert.match(lap, /Workbook desktop \(\.xlsx\)/, "bantuan harus mendokumentasikan batas workbook desktop");
});
