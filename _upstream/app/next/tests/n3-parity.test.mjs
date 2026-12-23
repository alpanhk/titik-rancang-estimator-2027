// Uji paritas N3-T01..T09 sisi TS (LOT L20, fase 2) — kontrak L02: kontrak/fixture-paritas.json,
// N3-DTO.md, N3-putusan-K1-K8.md, N3-T01-T09-harapan.md. Angka harapan di sini adalah hitung-tangan
// kontrak tersebut (seluruhnya sintetis). Mesin yang diuji = kanonis TS (domain/n3canonical via
// adapters/compute); jalur desktop diuji dengan MOCK invoke (bukan bukti Windows/IPC sungguhan —
// Rust next_compute adalah LOT L21). Jalankan dari repo/next: node --test tests/n3-parity.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const esbuild = await import(pathToFileURL(join(nextRoot, "node_modules", "esbuild", "lib", "main.js")).href);
const outDir = join(tmpdir(), `tr-next-n3-${process.pid}`);
mkdirSync(outDir, { recursive: true });
process.on("exit", () => { try { rmSync(outDir, { recursive: true, force: true }); } catch { /* noop */ } });

async function bundle(entry, name) {
  const outfile = join(outDir, name);
  await esbuild.build({
    entryPoints: [join(nextRoot, entry)],
    outfile, bundle: true, platform: "node", format: "esm", target: "node20",
    alias: { "@": join(nextRoot, "src") }, logLevel: "warning",
  });
  return import(pathToFileURL(outfile).href);
}

const adapter = await bundle("src/adapters/compute.ts", "compute-adapter.mjs");
const legacy = await bundle("src/domain/compute.ts", "domain-compute.mjs");

const {
  NEXT_COMPUTE_SCHEMA_VERSION, NEXT_COMPUTE_LIMITS, buildNextComputeRequest,
  computeCanonical, computeViaAdapter, engineMode, engineModeLabel,
  validateNextComputeRequest, hasNonppnSource, nonppnConfirmationList,
} = adapter;

function makeProject(items, info = {}, extra = {}) {
  return {
    id: "P-UJI-N3",
    info: {
      name: "Proyek Uji N3", lokasi: "Sintetis", tahun: 2026, pemilik: "Sintetis",
      sumberHarga: "Sintetis-L20", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 10, minggu: 0, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (p) => ({ level: 1, type: "item", ...p });
const rowOf = (res, id) => res.rows.find((r) => r.id === id);
const build = (p, opts) => buildNextComputeRequest(p, opts);
const canonicalOf = (p, opts) => {
  const { request, builderIssues } = build(p, opts);
  const res = computeCanonical(request);
  if (res.ok && builderIssues.length) res.issues = [...builderIssues, ...res.issues];
  return { request, res };
};

test("N3-T01: harga langsung 2,5 x Rp120.000, PPN 11% -> 300.000 / 33.000 / 333.000", () => {
  const p = makeProject([it({ id: "i1", name: "Pekerjaan uji", unit: "m2", qty: 2.5, price: 120000 })], { ppn: 11 });
  const { res } = canonicalOf(p, { master: null });
  assert.equal(res.ok, true);
  assert.equal(rowOf(res, "i1").amount, 300000);
  assert.equal(rowOf(res, "i1").hsp, 120000);
  assert.equal(rowOf(res, "i1").componentDirect, 300000);
  assert.equal(res.direct, 300000);
  assert.equal(res.taxAmount, 33000);
  assert.equal(res.totalBeforeRounding, 333000);
  assert.equal(res.roundingApplied, 0);
  assert.equal(res.total, 333000);
  assert.equal(res.factorAppliedInCompute, 1);
});

test("N3-T02a: markup proyek 0 -> tarif AHSP hidup (A 15% = 115.000, B 10% = 110.000; total 225.000)", () => {
  const p = makeProject(
    [it({ id: "i-a", name: "Item A", unit: "unit", ahsp: "A", qty: 1 }), it({ id: "i-b", name: "Item B", unit: "unit", ahsp: "B", qty: 1 })],
    {},
    {
      customResources: [{ id: "R100", kind: "bahan", name: "Sumber uji R100", unit: "unit", price: 100000 }],
      customAhsp: [
        { code: "A", name: "Analisa A", unit: "unit", overhead: 15, comps: [["R100", 1]] },
        { code: "B", name: "Analisa B", unit: "unit", overhead: 10, comps: [["R100", 1]] },
      ],
    },
  );
  const { request, res } = canonicalOf(p, { master: null });
  assert.equal(rowOf(res, "i-a").hsp, 115000);
  assert.equal(rowOf(res, "i-b").hsp, 110000);
  assert.equal(res.direct, 225000);
  assert.equal(res.total, 225000);
  // Tarif asli AHSP disimpan utuh di DTO (tidak ditimpa markup proyek).
  assert.deepEqual(request.local.analyses.map((a) => a.overhead), [15, 10]);
  // Beda terdokumentasi K1: mesin legacy per-AHSP pc=0 -> Rp200.000 (bukan kegagalan paritas).
  assert.equal(legacy.compute(p).total, 200000);
});

test("N3-T02b: profit proyek 5% mematikan tarif AHSP; markup sekali di rekap -> 210.000", () => {
  const p = makeProject(
    [it({ id: "i-a", name: "Item A", unit: "unit", ahsp: "A", qty: 1 }), it({ id: "i-b", name: "Item B", unit: "unit", ahsp: "B", qty: 1 })],
    { profit: 5 },
    {
      customResources: [{ id: "R100", kind: "bahan", name: "Sumber uji R100", unit: "unit", price: 100000 }],
      customAhsp: [
        { code: "A", name: "Analisa A", unit: "unit", overhead: 15, comps: [["R100", 1]] },
        { code: "B", name: "Analisa B", unit: "unit", overhead: 10, comps: [["R100", 1]] },
      ],
    },
  );
  const { request, res } = canonicalOf(p, { master: null });
  assert.equal(rowOf(res, "i-a").hsp, 100000);
  assert.equal(rowOf(res, "i-b").hsp, 100000);
  assert.equal(res.direct, 200000);
  assert.equal(res.markupAmount, 10000);
  assert.equal(res.subtotal, 210000);
  assert.equal(res.total, 210000);
  assert.deepEqual(request.local.analyses.map((a) => a.overhead), [15, 10]); // tarif tersimpan, penerapan mati
});

test("N3-T02c: overhead 10% + profit 5% -> direct 200.000, markup 30.000, total 230.000", () => {
  const p = makeProject(
    [it({ id: "i-a", name: "Item A", unit: "unit", ahsp: "A", qty: 1 }), it({ id: "i-b", name: "Item B", unit: "unit", ahsp: "B", qty: 1 })],
    { overhead: 10, profit: 5 },
    {
      customResources: [{ id: "R100", kind: "bahan", name: "Sumber uji R100", unit: "unit", price: 100000 }],
      customAhsp: [
        { code: "A", name: "Analisa A", unit: "unit", overhead: 15, comps: [["R100", 1]] },
        { code: "B", name: "Analisa B", unit: "unit", overhead: 10, comps: [["R100", 1]] },
      ],
    },
  );
  const { res } = canonicalOf(p, { master: null });
  assert.equal(res.direct, 200000);
  assert.equal(res.markupAmount, 30000);
  assert.equal(res.total, 230000);
});

test("overhead sekali (bukti pendamping): Rp1.000.000 + markup proyek 10% = Rp1.100.000 sebelum pajak; tarif AHSP 10% tidak dobel", () => {
  const mk = (info, ahspOverhead) => makeProject(
    [it({ id: "i1", name: "Item AHSP", unit: "unit", ahsp: "AHSP-UJI", qty: 1 })], info,
    {
      customResources: [{ id: "T01", kind: "bahan", name: "Sumber uji T01", unit: "unit", price: 1000000 }],
      customAhsp: [{ code: "AHSP-UJI", name: "AHSP uji", unit: "unit", overhead: ahspOverhead, comps: [["T01", 1]] }],
    },
  );
  // Markup proyek 10%, tarif AHSP tersimpan 10% -> tetap Rp1.100.000 (bukan Rp1.210.000).
  const a = canonicalOf(mk({ overhead: 10 }, 10), { master: null }).res;
  assert.equal(rowOf(a, "i1").componentDirect, 1000000);
  assert.equal(rowOf(a, "i1").hsp, 1000000);
  assert.equal(a.direct, 1000000);
  assert.equal(a.markupAmount, 100000);
  assert.equal(a.subtotal, 1100000);
  assert.equal(a.totalBeforeRounding, 1100000);
  assert.equal(a.total, 1100000);
});

test("N3-T03: tarif AHSP 10% tersimpan + markup proyek 0 -> hsp Rp1.100.000 (legacy Rp1.000.000 = beda K1)", () => {
  const p = makeProject(
    [it({ id: "i1", name: "Item AHSP uji", unit: "unit", ahsp: "AHSP-UJI", qty: 1 })], {},
    {
      customResources: [{ id: "T01", kind: "bahan", name: "Sumber daya uji T01", unit: "unit", price: 1000000 }],
      customAhsp: [{ code: "AHSP-UJI", name: "AHSP uji", unit: "unit", overhead: 10, comps: [["T01", 1]] }],
    },
  );
  const { res } = canonicalOf(p, { master: null });
  assert.equal(rowOf(res, "i1").hsp, 1100000);
  assert.equal(res.direct, 1100000);
  assert.equal(res.total, 1100000);
  assert.equal(legacy.compute(p).total, 1000000); // Ahsp legacy tidak menyimpan tarif internal
});

test("N3-T04: override lokal T01 -> Rp500.000; snapshot master/lokal tidak berubah", () => {
  const p = makeProject(
    [it({ id: "i1", name: "Item override", unit: "unit", ahsp: "AHSP-UJI", qty: 1 })], {},
    {
      priceOv: { T01: 500000 },
      customResources: [{ id: "T01", kind: "bahan", name: "Sumber daya uji T01", unit: "unit", price: 1000000 }],
      customAhsp: [{ code: "AHSP-UJI", name: "AHSP uji", unit: "unit", comps: [["T01", 1]] }],
    },
  );
  const { request, res } = canonicalOf(p, { master: null });
  assert.equal(rowOf(res, "i1").hsp, 500000);
  assert.equal(res.total, 500000);
  assert.equal(request.local.resources[0].price, 1000000); // override hidup hanya pada salinan hitung
  assert.equal(request.priceOv.T01, 500000);
  assert.equal(p.customResources[0].price, 1000000); // proyek asal tidak ditulis
});

test("N3-T05: NONPPN kanonis dari Item.source token [NONPPN] -> ppnExcluded 100.000, pajak 11.000, total 211.000", () => {
  const p = makeProject(
    [
      it({ id: "i-kena", name: "Kena PPN", unit: "unit", qty: 1, price: 100000 }),
      it({ id: "i-bebas", name: "Bebas pajak", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" }),
    ],
    { ppn: 11 },
  );
  const { res } = canonicalOf(p, { master: null });
  assert.equal(res.ppnExcluded, 100000);
  assert.equal(res.taxBase, 100000);
  assert.equal(res.taxAmount, 11000);
  assert.equal(res.total, 211000);
  // Batas token persis seperti Rust has_nonppn.
  assert.equal(hasNonppnSource("[NONPPN]"), true);
  assert.equal(hasNonppnSource("sumber [NONPPN] 2026"), true);
  assert.equal(hasNonppnSource("x[NONPPN]"), false);
  assert.equal(hasNonppnSource("[NONPPNx]"), false);
  assert.equal(hasNonppnSource("NONPPN"), false);
  assert.equal(hasNonppnSource(""), false);
  assert.equal(hasNonppnSource(undefined), false);
});

test("N3-T05-penjaga/K2 migrasi: token hanya di uraian lama TIDAK dipindah diam-diam (kena pajak + daftar konfirmasi)", () => {
  const p = makeProject(
    [
      it({ id: "i-kena", name: "Kena PPN", unit: "unit", qty: 1, price: 100000 }),
      it({ id: "i-lama", name: "Bebas NONPPN", unit: "unit", qty: 1, price: 100000 }),
      it({ id: "i-kanon", name: "Sudah kanonis", unit: "unit", qty: 1, price: 100000, source: "[NONPPN]" }),
    ],
    { ppn: 11 },
  );
  const { res } = canonicalOf(p, { master: null });
  assert.equal(res.ppnExcluded, 100000); // hanya i-kanon; i-lama tetap kena pajak
  assert.ok(res.issues.some((i) => i.id === "i-lama" && i.code === "nonppn-name-only" && i.sev === "warn"));
  const list = nonppnConfirmationList(p);
  assert.deepEqual(list.map((x) => x.id), ["i-lama"]);
  assert.equal(list[0].code, "nonppn-name-only");
  // Legacy summarize masih membaca uraian (Rp211.000 untuk dua item pertama sejenis) — beda migrasi dinyatakan.
  const p2 = makeProject(p.items.slice(0, 2), { ppn: 11 });
  assert.equal(legacy.summarize(p2).x, 100000);
  assert.equal(legacy.summarize(p2).totalAkhir, 211000);
});

test("N3-T06: pembulatan 1000 floor: sebelum bulat 100.500 -> total 100.000, koreksi -500 eksplisit", () => {
  const p = makeProject([it({ id: "i1", name: "Uji bulat", unit: "unit", qty: 1, price: 100500 })]);
  const { res } = canonicalOf(p, { master: null });
  assert.equal(res.totalBeforeRounding, 100500);
  assert.equal(res.total, 100000);
  assert.equal(res.roundingApplied, -500);
});

test("N3-T07: volume plt=6, trapesium=45; sumber ganda hanya rincian yang aktif (+isu)", () => {
  const p = makeProject([
    it({ id: "i-plt", name: "Cor plt", unit: "m3", price: 100000, vol: [{ id: "v1", ket: "cor", kind: "plt", n: 2, p: 3, l: 2, t: 0.5 }] }),
    it({ id: "i-trap", name: "Galian trap", unit: "m3", price: 100000, vol: [{ id: "v1", ket: "galian", kind: "trap", n: 1, p: 10, l: 2, l2: 4, t: 1.5 }] }),
    it({ id: "i-ganda", name: "Sumber ganda", unit: "m3", price: 100000, qty: 999, vol: [{ id: "v1", ket: "cor", kind: "plt", n: 2, p: 3, l: 2, t: 0.5 }] }),
  ]);
  const { request, res } = canonicalOf(p, { master: null });
  assert.equal(rowOf(res, "i-plt").qty, 6);
  assert.equal(rowOf(res, "i-trap").qty, 45);
  assert.equal(rowOf(res, "i-ganda").qty, 6); // bukan 1005, bukan 999
  assert.equal(res.total, 5700000);
  assert.ok(res.issues.some((i) => i.id === "i-ganda" && i.code === "volume-source-duplicate"));
  const ganda = request.project.items.find((x) => x.id === "i-ganda");
  assert.equal(ganda.overrideQty, undefined);
  assert.equal(ganda.details[0].qty, 6);
  assert.equal(ganda.details[0].note, "next-vol:v1:plt:cor");
});

test("N3-T08: kebutuhan sumber daya vol 3 x coef 1 -> 3 unit Rp3.000.000", () => {
  const p = makeProject([it({ id: "i1", name: "Item kebutuhan", unit: "unit", ahsp: "AHSP-UJI", qty: 3 })], {},
    {
      customResources: [{ id: "T01", kind: "bahan", name: "Sumber daya uji T01", unit: "unit", price: 1000000 }],
      customAhsp: [{ code: "AHSP-UJI", name: "AHSP uji", unit: "unit", comps: [["T01", 1]] }],
    });
  const { res } = canonicalOf(p, { master: null });
  assert.equal(rowOf(res, "i1").componentDirect, 3000000);
  assert.deepEqual(res.resourceNeeds, [{ code: "T01", qty: 3, unitPrice: 1000000, amount: 3000000 }]);
  assert.equal(res.total, 3000000);
});

test("N3-T09: penolakan adapter struktural (payload raksasa, __proto__, ID ganda, skema 999, divisor negatif) tanpa hitungan parsial", () => {
  assert.equal(NEXT_COMPUTE_SCHEMA_VERSION, 1);
  assert.equal(NEXT_COMPUTE_LIMITS.maxPayloadBytes, 8388608);
  // 1) payload > 8 MiB
  const big = validateNextComputeRequest("x".repeat(8388609));
  assert.equal(big.ok, false);
  assert.equal(big.code, "PAYLOAD_TOO_LARGE");
  // 2) kunci berbahaya di kedalaman mana pun
  const evil = JSON.parse('{"schemaVersion":1,"project":{"items":[{"id":"i1","__proto__":{"polluted":true}}]}}');
  const dk = validateNextComputeRequest(evil);
  assert.equal(dk.ok, false);
  assert.equal(dk.code, "DANGEROUS_KEY");
  assert.equal({}.polluted, undefined);
  // 3) ID ganda
  const dupP = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 1000 }), it({ id: "i1", name: "B", unit: "unit", qty: 1, price: 1000 })]);
  const dupReq = build(dupP, { master: null }).request;
  const dup = validateNextComputeRequest(dupReq);
  assert.equal(dup.ok, false);
  assert.equal(dup.code, "DUPLICATE_ID");
  // 4) skema tak didukung
  const okReq = build(makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 1000 })]), { master: null }).request;
  const badSchema = validateNextComputeRequest({ ...okReq, schemaVersion: 999 });
  assert.equal(badSchema.ok, false);
  assert.equal(badSchema.code, "UNSUPPORTED_SCHEMA");
  // Divisor negatif ditolak struktural (K4).
  const negDiv = structuredClone(okReq);
  negDiv.local.analyses = [{ code: "X", name: "X", unit: "unit", overhead: 0, roundComponents: false, group: "", source: "", components: [{ code: "T01", coef: 1, divisor: -1 }] }];
  assert.equal(validateNextComputeRequest(negDiv).code, "INVALID_DIVISOR");
  // Mesin kanonis mengembalikan ok:false tanpa rows/total parsial untuk payload ditolak.
  const rejected = computeCanonical({ ...okReq, schemaVersion: 999 });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, "UNSUPPORTED_SCHEMA");
  assert.ok(!("rows" in rejected) || rejected.rows == null);
  assert.ok(!("total" in rejected) || rejected.total == null);
});

test("label mode mesin + adapter browser: tanpa Tauri mode Browser (demo), mesin TS menghitung", async () => {
  const origWin = globalThis.window;
  try {
    delete globalThis.window;
    assert.equal(engineMode(), "browser-ts");
    assert.equal(engineModeLabel(), "Mesin: Browser (demo)");
    assert.equal(engineModeLabel("desktop-rust"), "Mesin: Rust (desktop)");
    const p = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 100000 })]);
    const out = await computeViaAdapter(p, { master: null });
    assert.equal(out.status, "ok");
    assert.equal(out.mode, "browser-ts");
    assert.equal(out.modeLabel, "Mesin: Browser (demo)");
    assert.equal(out.response.total, 100000);
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
  }
});

test("adapter desktop TANPA Tauri: stub jelas 'belum tersedia' (bukan klaim IPC/Windows, tanpa fallback senyap)", async () => {
  const origWin = globalThis.window;
  try {
    delete globalThis.window;
    const p = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 100000 })]);
    const out = await computeViaAdapter(p, { mode: "desktop", master: null });
    assert.equal(out.status, "unavailable");
    assert.equal(out.mode, "desktop-rust");
    assert.equal(out.modeLabel, "Mesin: Rust (desktop)");
    assert.match(out.message, /belum tersedia/);
    assert.match(out.message, /next_compute/);
    assert.ok(!("response" in out));
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
  }
});

test("adapter desktop dengan MOCK invoke: memanggil next_compute(schemaVersion 1) dan memetakan respons (mock Node, bukan Windows)", async () => {
  const origWin = globalThis.window;
  const calls = [];
  const canned = {
    ok: true, schemaVersion: 1, masterId: "SYNTH-N3-2026", factorAppliedInCompute: 1,
    rows: [{ id: "i1", path: "1", type: "item", qty: 1, hsp: 100000, componentDirect: 100000, amount: 100000, lines: [], issues: [] }],
    direct: 100000, componentDirect: 100000, markupAmount: 0, subtotal: 100000,
    ppnExcluded: 0, taxBase: 100000, taxAmount: 0, totalBeforeRounding: 100000, roundingApplied: 0, total: 100000,
    resourceNeeds: [], issues: [],
  };
  try {
    globalThis.window = {
      __TAURI__: {
        core: {
          invoke: async (cmd, args) => {
            calls.push({ cmd, args });
            return canned;
          },
        },
      },
    };
    assert.equal(engineMode(), "desktop-rust");
    const p = makeProject([it({ id: "i1", name: "A", unit: "unit", qty: 1, price: 100000 })]);
    const out = await computeViaAdapter(p, { mode: "desktop", master: null });
    assert.equal(out.status, "ok");
    assert.equal(out.mode, "desktop-rust");
    assert.equal(out.modeLabel, "Mesin: Rust (desktop)");
    assert.equal(out.response.total, 100000);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, "next_compute");
    assert.equal(calls[0].args.payload.schemaVersion, 1);
    assert.equal(calls[0].args.payload.project.items[0].id, "i1");
  } finally {
    if (origWin === undefined) delete globalThis.window; else globalThis.window = origWin;
  }
});

test("penjaga K4/K8: divisor membagi kebutuhan (divisor 0 -> /1 + isu); faktor buku diterapkan sekali di snapshot, bukan di compute", () => {
  const mkDiv = (div) => makeProject([it({ id: "i1", name: "Div", unit: "unit", ahsp: "AHSP-DIV", qty: 1 })], {},
    {
      customResources: [{ id: "T01", kind: "bahan", name: "Sumber uji", unit: "unit", price: 100000 }],
      customAhsp: [{ code: "AHSP-DIV", name: "AHSP div", unit: "unit", comps: [["T01", 2, div]] }],
    });
  const d2 = canonicalOf(mkDiv(2), { master: null }).res;
  assert.equal(rowOf(d2, "i1").hsp, 100000); // 2 x 100000 / 2
  const d0 = canonicalOf(mkDiv(0), { master: null }).res;
  assert.equal(rowOf(d0, "i1").hsp, 200000); // divisor 0 diperlakukan 1
  assert.ok(d0.issues.some((i) => i.code === "divisor-zero-treated-as-1" && i.sev === "warn"));
  // K8: dasar 1.000.000 x faktor 1,13 = snapshot 1.130.000 yang dikirim; compute tidak menerapkan faktor lagi.
  const p8 = makeProject([it({ id: "i1", name: "Faktor", unit: "unit", ahsp: "AHSP-UJI", qty: 1 })], { priceBookId: "JKT-2026-S2", sumberHarga: "Sintetis" },
    {
      customResources: [{ id: "T01", kind: "bahan", name: "Sumber uji T01", unit: "unit", price: 1000000 }],
      customAhsp: [{ code: "AHSP-UJI", name: "AHSP uji", unit: "unit", comps: [["T01", 1]] }],
    });
  const { request, res } = canonicalOf(p8, { master: null });
  assert.equal(request.local.resources[0].price, 1130000);
  assert.equal(res.total, 1130000);
  assert.equal(res.factorAppliedInCompute, 1);
});
