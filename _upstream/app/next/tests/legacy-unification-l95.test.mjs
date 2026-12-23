// Uji penyatuan legacy L95 (fase 8, tutup P2/P3/M5 register L80):
// (1) baris per-baris grid RAB/details + endpoint audit memakai jalur versioned
//     (adapters/compute + canonical) yang sama dengan total resmi; label mesin terlihat.
// (2) Isolasi master: snapshotProyek (skema L41) ditegakkan di jalur legacy
//     (effPrice) — ubah master tidak mengubah RAB lama; regresi cache ikut teruji.
// (3) Pasokan dm.woff2 dari sumber N read-only ke tempat build frontend W membutuhkannya.
// Jalankan dari repo/next: node --test tests/legacy-unification-l95.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
const outDir = join(tmpdir(), `tr-next-l95-${process.pid}`);
mkdirSync(outDir, { recursive: true });
process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* noop */ } });

async function bundle(entry, name) {
  const outfile = join(outDir, name);
  await esbuild.build({
    entryPoints: [join(nextRoot, entry)],
    outfile, bundle: true, platform: "node", format: "esm", target: "node20",
    alias: { "@": join(nextRoot, "src") }, logLevel: "warning",
  });
  return import(pathToFileURL(outfile).href + `?v=${Date.now()}-${Math.random()}`);
}
async function bundleOpt(entry, name) {
  try { return await bundle(entry, name); } catch (e) { console.log(`bundleOpt ${entry} gagal: ${e.message}`); return null; }
}

const adapter = await bundle("src/adapters/compute.ts", "compute-adapter.mjs");
const legacy = await bundle("src/domain/compute.ts", "legacy-compute.mjs");
const master = await bundle("src/data/master.ts", "master.mjs");
const gridIO = await bundle("src/panels/gridIO.ts", "gridio.mjs");
const projState = await bundle("src/state/project.ts", "project-state.mjs");
const nextRequest = await bundleOpt("src/domain/nextRequest.ts", "next-request.mjs");
const auditRoute = await bundleOpt("src/app/api/audit/route.ts", "audit-route.mjs");

const priceOf = (id) => master.RESOURCES.find((r) => r.id === id)?.price;

// AHSP uji: L01×1 + M01×10, tarif AHSP tersimpan 10 (K1). Buku harga default faktor 1.
const UJI_AHSP = { code: "UJI.95", name: "Analisa uji L95", unit: "unit", overhead: 10, comps: [["L01", 1], ["M01", 10]] };
const PER_UNIT = priceOf("L01") + 10 * priceOf("M01");

function makeProject(items, info = {}, extra = {}) {
  return {
    id: "P-UJI-L95",
    info: {
      name: "Proyek Uji L95", lokasi: "Sintetis", tahun: 2026, pemilik: "Sintetis",
      sumberHarga: "Sintetis-L95", acuan: "",
      overhead: 10, profit: 0, ppn: 11, durasi: 10, minggu: 0, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    customAhsp: [UJI_AHSP], ...extra,
  };
}
const it = (p) => ({ level: 1, type: "item", ...p });
const SNAP_L01 = 100000; // harga L01 beku saat pin (master kini 110000)
const snapProyek = (faktorSaatPin = 1) => ({
  datasetId: "SMG-2026-S2", versiDatasetDipin: "1.0.0", priceBookId: "SMG-2026-S2",
  faktorSaatPin, schemaVersion: "1.0.0", dikunciPada: "2026-01-01T00:00:00Z",
  hashSnapshot: "0".repeat(64),
  hargaEfektif: [{
    resourceId: "L01", datasetId: "SMG-2026-S2", versiDataset: "1.0.0", satuan: "OH",
    hargaDasarSaatPin: priceOf("L01"), faktorSaatPin, hargaEfektif: SNAP_L01,
    statusVerifikasiSaatPin: "belum-diverifikasi",
  }],
});

// ---------- (1) Baris per-baris versioned: angka grid == respons kanonis total resmi ----------
test("L95-R1 versionedRowsSync: baris grid kanonis (markup sekali di rekap, bukan per baris legacy)", () => {
  assert.equal(typeof adapter.versionedRowsSync, "function", "versionedRowsSync harus ada di adapters/compute");
  assert.equal(typeof adapter.useVersionedRows, "function", "hook useVersionedRows harus ada");
  const p = makeProject([
    { id: "g1", level: 0, type: "group", name: "BAB I" },
    it({ id: "i-ahsp", name: "Pekerjaan AHSP", unit: "unit", qty: 2, ahsp: "UJI.95" }),
    it({ id: "i-langsung", name: "Pekerjaan langsung", unit: "unit", qty: 2, price: 100000 }),
  ]);
  const out = adapter.versionedRowsSync(p);
  assert.equal(out.status, "ok", JSON.stringify(out).slice(0, 300));
  assert.match(out.modeLabel, /^Mesin: /, "label mesin harus terlihat pada hasil baris");
  const rowAhsp = out.response.rows.find((r) => r.id === "i-ahsp");
  const rowLangsung = out.response.rows.find((r) => r.id === "i-langsung");
  // K1: proyek overhead 10 > 0 mematikan tarif AHSP per baris; markup diterapkan sekali di rekap.
  assert.equal(rowAhsp.hsp, PER_UNIT);
  assert.equal(rowAhsp.amount, PER_UNIT * 2);
  assert.equal(rowLangsung.amount, 200000);
  const sumItems = out.response.rows.filter((r) => r.type === "item").reduce((s, r) => s + r.amount, 0);
  assert.equal(sumItems, out.response.direct, "jumlah baris grid harus rekonsiliasi ke direct kanonis");
  assert.equal(out.response.subtotal, Math.round(out.response.direct * 1.1), "markup sekali di rekap");
  assert.equal(out.byId.get("i-ahsp").amount, PER_UNIT * 2);
  // Selisih lama didokumentasikan oleh tes ini: total legacy (markup per baris AHSP) berbeda.
  const legacyTotal = legacy.compute(p).total;
  assert.notEqual(legacyTotal, out.response.direct);
  assert.notEqual(legacyTotal, out.response.subtotal);
});

test("L95-R2 versionedAnalysisSync: details AHSP kanonis — tarif AHSP hidup hanya bila markup proyek 0", () => {
  assert.equal(typeof adapter.versionedAnalysisSync, "function", "versionedAnalysisSync harus ada");
  const pMarkup = makeProject([], { overhead: 10 });
  const a1 = adapter.versionedAnalysisSync(pMarkup, "UJI.95");
  assert.equal(a1.status, "ok", JSON.stringify(a1).slice(0, 300));
  assert.equal(a1.rate, 0, "markup proyek >0 mematikan tarif AHSP (K1)");
  assert.equal(a1.perUnit, PER_UNIT);
  assert.equal(a1.hsp, PER_UNIT);
  const pNol = makeProject([], { overhead: 0, profit: 0 });
  const a2 = adapter.versionedAnalysisSync(pNol, "UJI.95");
  assert.equal(a2.rate, 10);
  assert.equal(a2.hsp, PER_UNIT * 1.1);
  assert.equal(a2.lines.find((l) => l.code === "L01")?.unitPrice, priceOf("L01"));
});

// ---------- (2) Isolasi master di jalur legacy (effPrice snapshotProyek) ----------
test("L95-S1 legacy: snapshotProyek membekukan harga — master hidup tidak mengubah hitung (cache ikut)", () => {
  assert.equal(typeof legacy.snapshotPriceOf, "function", "snapshotPriceOf harus ada di domain/compute");
  const pPlain = makeProject([], { overhead: 0, profit: 0 });
  const plain = legacy.ahspCalc("UJI.95", 10, undefined, pPlain);
  assert.equal(plain.direct, PER_UNIT, "tanpa snapshot: harga master hidup × faktor");
  // Proyek sama + snapshot beku: cache ahspCalc TIDAK boleh menelan hasil snapshot ini.
  const pSnap = { ...makeProject([], { overhead: 0, profit: 0 }), snapshotProyek: snapProyek() };
  const frozen = legacy.ahspCalc("UJI.95", 10, undefined, pSnap);
  assert.equal(frozen.direct, SNAP_L01 + 10 * priceOf("M01"), "L01 dari snapshot, M01 dari master×faktorSaatPin");
  assert.equal(frozen.lines.find((l) => l.r.id === "L01")?.effPrice, SNAP_L01);
  assert.equal(frozen.lines.find((l) => l.r.id === "L01")?.overridden, true);
  assert.equal(legacy.snapshotPriceOf(pSnap, "L01"), SNAP_L01);
  assert.equal(legacy.snapshotPriceOf(pPlain, "L01"), undefined);
  // Urutan sebaliknya juga benar: plain tetap master setelah snapshot terhitung.
  assert.equal(legacy.ahspCalc("UJI.95", 10, undefined, pPlain).direct, PER_UNIT);
});

test("L95-S2 freezeProjectSnapshot: pin membekukan harga efektif saat ini persis (skema L41)", () => {
  assert.equal(typeof legacy.freezeProjectSnapshot, "function", "freezeProjectSnapshot harus ada");
  const p = makeProject([], { overhead: 0, profit: 0 });
  const frozen = legacy.freezeProjectSnapshot(p, {
    datasetId: "SMG-2026-S2", versiDatasetDipin: "1.0.0", schemaVersion: "1.0.0",
    dikunciPada: "2026-01-01T00:00:00Z", hashSnapshot: "a".repeat(64),
  });
  assert.equal(frozen.snapshotProyek.priceBookId, "SMG-2026-S2");
  assert.equal(frozen.snapshotProyek.faktorSaatPin, 1);
  const entL01 = frozen.snapshotProyek.hargaEfektif.find((e) => e.resourceId === "L01");
  assert.equal(entL01.hargaEfektif, priceOf("L01"));
  assert.equal(entL01.hargaDasarSaatPin, priceOf("L01"));
  assert.equal(legacy.ahspCalc("UJI.95", 0, undefined, frozen).direct, PER_UNIT);
  assert.equal(p.snapshotProyek, undefined, "proyek asal tidak boleh berubah");
});

test("L95-S3 builder berversi menghormati snapshotProyek (DTO master = harga beku, bukan master hidup×faktor)", () => {
  assert.ok(nextRequest, "src/domain/nextRequest.ts (builder server-safe) harus ada");
  assert.equal(typeof nextRequest.buildNextComputeRequest, "function");
  const pSnap = { ...makeProject([], {}), snapshotProyek: snapProyek() };
  const { request } = nextRequest.buildNextComputeRequest(pSnap);
  assert.equal(request.master.resources.find((r) => r.code === "L01")?.price, SNAP_L01);
  assert.equal(request.master.resources.find((r) => r.code === "M01")?.price, priceOf("M01"));
});

// ---------- (1b) Endpoint audit = jalur versioned yang sama ----------
function auditProjectBody(extra = {}) {
  return {
    id: "P-AUDIT-L95",
    info: {
      name: "Audit L95", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "Sintetis-L95", acuan: "",
      overhead: 10, profit: 0, ppn: 11, durasi: 10, minggu: 0, luas: 0, lantai: 1,
    },
    items: [
      { id: "i-ahsp", level: 1, type: "item", name: "Pekerjaan AHSP", unit: "unit", qty: 2, ahsp: "UJI.95" },
      { id: "i-bebas", level: 1, type: "item", name: "Bebas pajak", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" },
      { id: "i-lama", level: 1, type: "item", name: "Promo NONPPN", unit: "unit", qty: 1, price: 50000 },
    ],
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
    customAhsp: [UJI_AHSP], ...extra,
  };
}
async function postAudit(body) {
  const req = new Request("http://localhost/api/audit", {
    method: "POST",
    headers: { "content-type": "application/json", host: "localhost" },
    body: JSON.stringify(body),
  });
  const res = await auditRoute.POST(req);
  return { status: res.status, json: JSON.parse(await res.text()) };
}

test("L95-A1 audit POST: ringkasan kanonis sama dengan total resmi versioned + label mesin", async () => {
  assert.ok(auditRoute?.POST, "route audit harus terbundel");
  const body = auditProjectBody();
  const { status, json } = await postAudit(body);
  assert.equal(status, 200, JSON.stringify(json).slice(0, 400));
  assert.match(json.engineLabel ?? "", /^Mesin: /, "respons audit wajib membawa label mesin");
  const p = makeProject([
    it({ id: "i-ahsp", name: "Pekerjaan AHSP", unit: "unit", qty: 2, ahsp: "UJI.95" }),
    it({ id: "i-bebas", name: "Bebas pajak", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" }),
    it({ id: "i-lama", name: "Promo NONPPN", unit: "unit", qty: 1, price: 50000 }),
  ]);
  const ref = adapter.summarizeVersionedSync(p);
  assert.equal(ref.status, "ok");
  assert.equal(json.summary.a, ref.summary.a, "A audit == A resmi versioned");
  assert.equal(json.summary.x, ref.summary.x, "X audit == ppnExcluded kanonis (hanya Item.source)");
  assert.equal(json.summary.x, 100000);
  assert.equal(json.summary.dpp, ref.summary.dpp);
  assert.equal(json.summary.totalAkhir, ref.summary.totalAkhir);
  assert.equal(json.summary.bulat, ref.summary.bulat);
});

test("L95-A2 audit POST: snapshotProyek diteruskan validator & ditegakkan (A berubah mengikuti harga beku)", async () => {
  const body = auditProjectBody({ snapshotProyek: snapProyek() });
  const { status, json } = await postAudit(body);
  assert.equal(status, 200, JSON.stringify(json).slice(0, 400));
  const pRef = makeProject([
    it({ id: "i-ahsp", name: "Pekerjaan AHSP", unit: "unit", qty: 2, ahsp: "UJI.95" }),
    it({ id: "i-bebas", name: "Bebas pajak", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" }),
    it({ id: "i-lama", name: "Promo NONPPN", unit: "unit", qty: 1, price: 50000 }),
  ], {}, { snapshotProyek: snapProyek() });
  const ref = adapter.summarizeVersionedSync(pRef);
  assert.equal(ref.status, "ok");
  assert.equal(json.summary.a, ref.summary.a);
  // Harga beku L01 lebih murah dari master: A audit-snapshot < A audit-master-hidup.
  const plain = await postAudit(auditProjectBody());
  assert.ok(json.summary.a < plain.json.summary.a);
});

// ---------- Wiring sumber panel ----------
const srcOf = (rel) => readFileSync(join(nextRoot, rel), "utf8");

test("L95-W1 grid RAB: sel Harga/Jumlah dari baris versioned (vrow), label mesin footer, picker kanonis", () => {
  const rab = srcOf("src/panels/RabDocument.tsx");
  assert.match(rab, /useVersionedRows/, "grid harus membaca baris dari mesin berversi");
  assert.match(rab, /vrow\.hsp/, "sel Harga Satuan grid harus dari hsp kanonis");
  assert.match(rab, /vrow\.amount/, "sel Jumlah grid harus dari amount kanonis");
  assert.match(rab, /data-sb="engine"/, "label mesin harus terlihat di footer grid");
  assert.doesNotMatch(rab, /fmt\(r\.price, 2\)/, "grid tidak boleh menampilkan harga legacy per baris");
  assert.doesNotMatch(rab, /fmt\(r\.total, 2\)/, "grid tidak boleh menampilkan jumlah legacy per baris");
  assert.doesNotMatch(rab, /ahspCalc\(/, "picker AHSP grid tidak boleh memakai ahspCalc legacy");
});

test("L95-W1b details AHSP (estimasi): tabel analisa + daftar HSP dari versionedAnalysisSync", () => {
  const est = srcOf("src/panels/estimasi.tsx");
  assert.match(est, /versionedAnalysisSync/, "details AHSP harus memakai jalur kanonis");
  assert.doesNotMatch(est, /ahspCalc\(/, "estimasi tidak boleh memakai ahspCalc legacy untuk tampilan harga");
  const route = srcOf("src/app/api/audit/route.ts");
  assert.match(route, /buildNextComputeRequest/, "audit route harus memakai builder DTO berversi");
  assert.match(route, /computeCanonical/, "audit route harus menghitung dengan mesin kanonis");
  assert.doesNotMatch(route, /summarize\(project\)/, "audit route tidak boleh memakai summarize legacy");
});

test("L95-W2 gridIO cellRaw: dengan vmap, nilai salin Harga/Jumlah = kanonis", () => {
  const p = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 2, ahsp: "UJI.95" })], { overhead: 0, profit: 0 });
  const c = legacy.compute(p);
  const r = c.rows.find((x) => x.id === "i1");
  const vmap = new Map([["i1", { qty: 2, hsp: PER_UNIT, amount: PER_UNIT * 2 }]]);
  assert.equal(gridIO.cellRaw(r, "price", p, vmap), String(PER_UNIT).replace(".", ","));
  assert.equal(gridIO.cellRaw(r, "total", p, vmap), String(PER_UNIT * 2).replace(".", ","));
});

test("L95-W3 validateImported mempertahankan snapshotProyek (pulih/impor tidak melepas isolasi)", () => {
  const raw = {
    schema: 6,
    project: {
      id: "P-ASAL", info: { name: "Impor uji", tahun: 2026 },
      items: [{ id: "i1", level: 0, type: "item", name: "A", unit: "unit", qty: 1, price: 1000 }],
      notes: {}, sched: {}, prog: {}, act: {}, hasModel: false,
      snapshotProyek: snapProyek(),
    },
  };
  const v = projState.validateImported(raw);
  assert.equal(typeof v, "object", String(v));
  assert.equal(v.project.snapshotProyek?.hargaEfektif?.[0]?.hargaEfektif, SNAP_L01);
  assert.equal(v.project.snapshotProyek?.versiDatasetDipin, "1.0.0");
});

// ---------- (3) Font dm.woff2 ----------
test("L95-F1 dm.woff2 tersalin ke tempat build frontend W dengan hash sama sumber N", () => {
  const dest = join(nextRoot, "..", "studio", "public", "fonts", "dm.woff2");
  assert.ok(existsSync(dest), `font harus ada di ${dest}`);
  const bytes = readFileSync(dest);
  assert.equal(bytes.length, 36932);
  const hash = createHash("sha256").update(bytes).digest("hex");
  assert.equal(hash, "9fea608a947e67020c33cad9a6fe3d60c54119dfb8cff87768a8117a15ed7543");
});
