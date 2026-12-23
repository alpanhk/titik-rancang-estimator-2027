// Uji N4 sisi-TS (lot L30): konverter salinan JSON<->JSON (batas A), loss report,
// rollback & hash invariant. Kontrak: lots/L03/kontrak (skema lossless-report +
// skema-laporan-kesetaraan + rencana-uji N4-T01..T10). Leg .tre3 = gate L21.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  convertNextJsonCopy,
  openNextJsonReadOnly,
  sha256Text,
} from "@/adapters/n4JsonConverter";
import { convertJsonCopyFile } from "@/adapters/n4JsonConverterNode";
import { projectStore } from "@/state/project";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function payloadProject(project: Record<string, unknown>, envelope: Record<string, unknown> = {}) {
  return JSON.stringify({
    app: "Titik Rancang Estimator NEXT",
    schema: 6,
    exportedAt: "2026-12-16T00:00:00.000Z",
    generator: "Next Putaran 6",
    note: "Format simulasi — bukan berkas .tre3 produksi",
    ...envelope,
    project,
  });
}

function baseInfo(info: Record<string, unknown> = {}) {
  return {
    schema: 6, name: "Proyek Sintetis L30", lokasi: "", tahun: 2026, pemilik: "",
    sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 10,
    minggu: 0, luas: 0, lantai: 1, ...info,
  };
}

function projectWith(items: unknown[], info: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  return {
    id: "P-SINTETIS-ASAL", info: baseInfo(info), items,
    notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}

test("N4-T01 pola JSON: qty 2,5 x 120.000, PPN 11% -> 300.000/33.000/333.000, id item bertahan", () => {
  const src = payloadProject(projectWith(
    [{ id: "WI-UJI-T01", level: 0, type: "item", name: "Pekerjaan uji T01", unit: "m²", qty: 2.5, price: 120000 }],
    { ppn: 11 },
  ));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T01", sourceFileName: "asal-t01.json", targetFileName: "hasil-t01.json" });
  assert.equal(r.ok, true, r.error);
  const t = r.equivalenceReport.totals;
  assert.deepEqual([t.a.asal, t.a.hasil, t.pajak.hasil, t.totalAkhir.hasil, t.bulat.hasil, t.pembulatan.hasil],
    [300000, 300000, 33000, 333000, 333000, 0]);
  assert.ok([t.a, t.x, t.dpp, t.pajak, t.totalAkhir, t.bulat, t.pembulatan, t.rap].every((p) => p.setara));
  const per = r.equivalenceReport.perItem.find((x) => x.itemId === "WI-UJI-T01");
  assert.ok(per);
  assert.equal(per.status, "SETARA");
  assert.equal(per.setara, true);
  assert.equal(per.volumeAsal, 2.5);
  assert.equal(per.volumeHasil, 2.5);
  assert.equal(per.hspAsal, 120000);
  assert.equal(per.hspHasil, 120000);
  assert.equal(per.jumlahHasil, 300000);
  assert.equal(per.satuanAsal, "m²");
  assert.equal(per.satuanHasil, "m²");
  assert.equal(r.equivalenceReport.verdict, "SETARA");
  assert.equal(r.lossReport.direction, "next-to-next-copy");
  assert.equal(r.lossReport.source.sha256, sha256(src));
  assert.equal(r.lossReport.rollback?.triggered, false);
  // amplop lama tidak hilang diam-diam
  assert.ok(r.lossReport.lossReport.some((e) => e.fieldPath === "app" && e.reasonCode === "IMPORT_DROPPED_FIELD"));
  // id proyek selalu baru pada impor (mapping 1.4)
  assert.ok(r.lossReport.warnings.some((w) => w.code === "ID_REGENERATED"));
});

test("N4-T03 NONPPN: token utuh di name -> x=100.000 total 211.000; XNONPPN tidak dikenali", () => {
  const src = payloadProject(projectWith([
    { id: "WI-KENA", level: 0, type: "item", name: "Pekerjaan kena pajak", unit: "ls", qty: 1, price: 100000 },
    { id: "WI-BEBAS", level: 0, type: "item", name: "Pekerjaan bebas NONPPN", unit: "ls", qty: 1, price: 100000 },
  ], { ppn: 11 }));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T03" });
  assert.equal(r.ok, true, r.error);
  const t = r.equivalenceReport.totals;
  assert.equal(t.a.hasil, 200000);
  assert.equal(t.x.hasil, 100000);
  assert.equal(t.dpp.hasil, 100000);
  assert.equal(t.pajak.hasil, 11000);
  assert.equal(t.totalAkhir.hasil, 211000);
  assert.ok(r.lossReport.warnings.some((w) => w.code === "TOKEN_NONPPN_RELOCATED" && w.itemId === "WI-BEBAS"),
    "warning relokasi NONPPN wajib ada");

  const edge = payloadProject(projectWith([
    { id: "WI-TEPI", level: 0, type: "item", name: "Pekerjaan XNONPPN menempel", unit: "ls", qty: 1, price: 100000 },
  ], { ppn: 11 }));
  const r2 = convertNextJsonCopy(edge, { scenarioId: "N4-T03" });
  assert.equal(r2.ok, true, r2.error);
  assert.equal(r2.equivalenceReport.totals.x.hasil, 0);
  assert.ok(r2.lossReport.warnings.some((w) => /menempel/.test(w.message)));
});

test("N4-T04 volume K5: trap=45 tanpa jumlah ganda; vol+qty -> 45 + warning K5", () => {
  const src = payloadProject(projectWith([
    { id: "WI-TRAP", level: 0, type: "item", name: "Galian trap", unit: "m³", price: 1000,
      vol: [{ id: "v1", ket: "galian", kind: "trap", n: 1, p: 10, l: 2, l2: 1, t: 3 }] },
    { id: "WI-LANGSUNG", level: 0, type: "item", name: "Pekerjaan langsung", unit: "m³", qty: 6, price: 1000 },
  ]));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T04" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.equivalenceReport.perItem.find((x) => x.itemId === "WI-TRAP")?.volumeHasil, 45);
  assert.equal(r.equivalenceReport.perItem.find((x) => x.itemId === "WI-LANGSUNG")?.volumeHasil, 6);
  assert.equal(r.equivalenceReport.totals.a.hasil, 45000 + 6000);
  assert.ok(r.lossReport.lossReport.some((e) => e.reasonCode === "ROUNDTRIP_FORMULA_LOST"));

  const both = payloadProject(projectWith([
    { id: "WI-KEDUA", level: 0, type: "item", name: "Vol dan qty", unit: "m³", qty: 999, price: 1000,
      vol: [{ id: "v1", ket: "galian", kind: "trap", n: 1, p: 10, l: 2, l2: 1, t: 3 }] },
  ]));
  const rb = convertNextJsonCopy(both, { scenarioId: "N4-T04" });
  assert.equal(rb.ok, true, rb.error);
  assert.equal(rb.equivalenceReport.perItem[0].volumeHasil, 45);
  assert.ok(rb.lossReport.warnings.some((w) => w.code === "MEANING_CHANGED_K5" && w.itemId === "WI-KEDUA"));
});

test("N4-T05 AHSP bersama: satu UJI-1 dipakai dua pekerjaan 7 & 3 -> 10.000.000", () => {
  const src = payloadProject(projectWith([
    { id: "WI-A", level: 0, type: "item", name: "Pakai UJI-1 A", unit: "ls", qty: 7, ahsp: "UJI-1" },
    { id: "WI-B", level: 0, type: "item", name: "Pakai UJI-1 B", unit: "ls", qty: 3, ahsp: "UJI-1" },
  ], {}, {
    customResources: [{ id: "RES-UJI", kind: "bahan", name: "Resource uji", unit: "ls", price: 1000000 }],
    customAhsp: [{ code: "UJI-1", name: "Analisa uji", unit: "ls", comps: [["RES-UJI", 1]] }],
  }));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T05" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.equivalenceReport.totals.a.hasil, 10000000);
  assert.equal(r.equivalenceReport.perItem.find((x) => x.itemId === "WI-A")?.jumlahHasil, 7000000);
  assert.equal(r.equivalenceReport.perItem.find((x) => x.itemId === "WI-B")?.jumlahHasil, 3000000);
  assert.equal(r.equivalenceReport.perItem.find((x) => x.itemId === "WI-A")?.koefisienAsal, "RES-UJI:1");
  assert.equal(r.project?.customAhsp?.filter((a) => a.code === "UJI-1").length, 1);
});

test("N4-T06 K1 priceOv: dasar 190.000 ditimpa 200.000, profit 5% -> hsp 210.000, asal tercatat", () => {
  const src = payloadProject(projectWith([
    { id: "WI-K1", level: 0, type: "item", name: "Pekerjaan K1", unit: "ls", qty: 1, ahsp: "UJI-K1" },
  ], { overhead: 0, profit: 5, ppn: 0 }, {
    priceOv: { "RES-K1": 200000 },
    customResources: [{ id: "RES-K1", kind: "bahan", name: "Resource K1", unit: "ls", price: 190000 }],
    customAhsp: [{ code: "UJI-K1", name: "Analisa K1", unit: "ls", comps: [["RES-K1", 1]] }],
  }));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T06" });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.equivalenceReport.perItem[0].hspHasil, 210000);
  assert.equal(r.equivalenceReport.totals.a.hasil, 210000);
  assert.ok(r.lossReport.warnings.some((w) => w.code === "PRICE_OV_PROVENANCE"));
  assert.equal(r.project?.customResources?.[0].price, 190000);
  assert.equal(r.project?.priceOv?.["RES-K1"], 200000);
});

test("N4-T07a schema=99 ditolak: GAGAL + rollback, hash asal (teks) tetap", () => {
  const src = payloadProject(projectWith([
    { id: "WI-X", level: 0, type: "item", name: "X", unit: "ls", qty: 1, price: 1 },
  ]), { schema: 99 });
  const before = sha256Text(src);
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T01" });
  assert.equal(r.ok, false);
  // Skema 99 harus ditolak dengan pesan batas versi AKTUAL (kini 8), bukan dilonggarkan.
  assert.match(r.error ?? "", /Versi skema.*99.*8/);
  assert.equal(r.lossReport.status, "GAGAL");
  assert.equal(r.lossReport.rollback?.triggered, true);
  assert.equal(r.lossReport.rollback?.sourceSha256Before, before);
  assert.equal(r.lossReport.rollback?.sourceSha256After, before);
  assert.equal(r.lossReport.rollback?.sourceUnchanged, true);
  assert.equal(r.equivalenceReport.verdict, "GAGAL_ROLLBACK");
  assert.equal(sha256Text(src), before);
});

test("N4-T07b/c/d berkas: tujuan ada & konflik revisi & gagal tulis -> rollback, asal hash tetap, tanpa salinan sah", () => {
  const dir = mkdtempSync(join(tmpdir(), "n4-l30-"));
  try {
    const srcPath = join(dir, "asal.json");
    const srcText = payloadProject(projectWith([
      { id: "WI-F", level: 0, type: "item", name: "Berkas", unit: "ls", qty: 1, price: 5000 },
    ]));
    writeFileSync(srcPath, srcText, "utf8");
    const srcHash = createHash("sha256").update(readFileSync(srcPath)).digest("hex");

    // (b) tujuan sudah ada -> tolak sebelum tulis
    const tgtB = join(dir, "hasil-b.json");
    writeFileSync(tgtB, "SENTINEL", "utf8");
    const rb = convertJsonCopyFile(srcPath, tgtB, { scenarioId: "N4-T01" });
    assert.equal(rb.ok, false);
    assert.match(rb.error ?? "", /sudah ada/);
    assert.equal(readFileSync(tgtB, "utf8"), "SENTINEL");
    assert.equal(rb.lossReport.rollback?.sourceUnchanged, true);
    assert.equal(rb.lossReport.target.existedBefore, true);

    // (c) konflik revisi tersimulasi (sisi TS; revisi .tre3 asli gate L21)
    const tgtC = join(dir, "hasil-c.json");
    const rc = convertJsonCopyFile(srcPath, tgtC, { scenarioId: "N4-T01", expectedTargetRevision: 3, simulatedTargetRevision: 4 });
    assert.equal(rc.ok, false);
    assert.match(rc.error ?? "", /revisi/);
    assert.equal(existsSync(tgtC), false);

    // (d) kegagalan tulis/verifikasi tiruan -> temp dibuang, tujuan tidak ada
    for (const fault of ["write-fail", "verify-fail"] as const) {
      const tgtD = join(dir, `hasil-d-${fault}.json`);
      const rd = convertJsonCopyFile(srcPath, tgtD, { scenarioId: "N4-T01", faultInjectionForTest: fault });
      assert.equal(rd.ok, false, fault);
      assert.equal(rd.lossReport.rollback?.triggered, true);
      assert.equal(rd.lossReport.rollback?.partialCopyDisposition, "dibuang");
      assert.equal(existsSync(tgtD), false, fault);
      assert.equal(existsSync(`${tgtD}.tmp-n4`), false, fault);
      assert.equal(createHash("sha256").update(readFileSync(srcPath)).digest("hex"), srcHash);
    }

    // jalur sukses: salinan baru terbaca & hash asal tetap
    const tgtOk = join(dir, "hasil-ok.json");
    const rok = convertJsonCopyFile(srcPath, tgtOk, { scenarioId: "N4-T01" });
    assert.equal(rok.ok, true, rok.error);
    assert.equal(existsSync(tgtOk), true);
    assert.equal(createHash("sha256").update(readFileSync(srcPath)).digest("hex"), srcHash);
    assert.equal(openNextJsonReadOnly(readFileSync(tgtOk, "utf8")).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("N4-T08 buka-saja: dua kali baca identik, hash tetap, store tidak berubah, tanpa versi baru", () => {
  const src = payloadProject(projectWith([
    { id: "WI-UJI-T01", level: 0, type: "item", name: "Pekerjaan uji T01", unit: "m²", qty: 2.5, price: 120000 },
  ], { ppn: 11 }));
  const storeBefore = JSON.stringify(projectStore.get());
  const hashBefore = sha256Text(src);
  const a = openNextJsonReadOnly(src);
  const b = openNextJsonReadOnly(src);
  assert.equal(a.ok, true, a.error);
  assert.equal(b.ok, true, b.error);
  assert.equal(a.sha256, hashBefore);
  assert.equal(b.sha256, hashBefore);
  assert.equal(a.summary?.totalAkhir, 333000);
  assert.deepEqual(
    { t: b.summary?.totalAkhir, a: b.summary?.a, x: b.summary?.x },
    { t: a.summary?.totalAkhir, a: a.summary?.a, x: a.summary?.x },
  );
  assert.equal(JSON.stringify(projectStore.get()), storeBefore);
  assert.equal(openNextJsonReadOnly("{ bukan json").ok, false);
  assert.equal(openNextJsonReadOnly(payloadProject(projectWith([]), { schema: 99 })).ok, false);
});

test("N4-T09 loss CPM/opname: pre-scan eksplisit, excludedDimensions, verdict PARSIAL, uang tetap setara", () => {
  const src = payloadProject(projectWith([
    { id: "WI-1", level: 0, type: "item", name: "Galian", unit: "m³", price: 1000,
      vol: [{ id: "v1", ket: "trap", kind: "trap", n: 1, p: 10, l: 2, l2: 1, t: 3 }] },
  ], {}, {
    schedule: {
      calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5], holidays: [] },
      dependencies: [{ id: "D1", from: "WI-1", to: "WI-1", type: "FS", lag: 2 }],
      crew: { "WI-1": 3 },
      baseline: { createdAt: 1, total: 45000, sched: {}, prog: {} },
    },
    commercial: {
      retentionPct: 5, downPaymentPct: 20,
      opname: [{ id: "OP1", week: 1, activityId: "WI-1", pct: 50, note: "uji" }],
      actualEntries: [{ id: "AC1", week: 1, activityId: "WI-1", category: "upah", amount: 1000, note: "" }],
      terms: [{ id: "TM1", name: "Termin 1", week: 2, gross: 45000, retention: 0, downPayment: 0, previous: 0, net: 45000 }],
      payments: [{ id: "PY1", week: 2, termId: "TM1", amount: 45000, note: "" }],
    },
    bim: {
      source: "simulated", revision: 1,
      elements: [{ id: 1, cat: "Kolom", type: "K1", level: "L1", mark: "K1", x: 0, y: 0, z: 0, dx: 1, dy: 1, dz: 3, b: 0.3, h: 0.3, len: 3 }],
      snapshot: { revision: 1, signatures: { "1": "abc" }, takenAt: 1 },
    },
  }));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T09" });
  assert.equal(r.ok, true, r.error);
  const paths = r.lossReport.lossReport.map((e) => e.fieldPath);
  for (const p of ["schedule.dependencies", "schedule.calendar", "schedule.crew", "commercial.opname",
    "commercial.actualEntries", "commercial.terms", "commercial.payments", "bim.snapshot"]) {
    assert.ok(paths.some((x) => x.startsWith(p)), `loss hilang untuk ${p}: ${paths.join(",")}`);
  }
  assert.ok(r.lossReport.lossReport.some((e) => e.reasonCode === "ROUNDTRIP_FORMULA_LOST"));
  assert.ok(r.lossReport.lossReport
    .filter((e) => e.fieldPath.startsWith("schedule.") || e.fieldPath.startsWith("commercial."))
    .every((e) => e.equivalenceImpact === "numeric-claim-excluded"));
  const excl = r.equivalenceReport.claims?.excludedDimensions ?? [];
  for (const d of ["schedule-cpm", "commercial-register", "volume-formula-roundtrip"]) assert.ok(excl.includes(d as never), d);
  assert.equal(r.equivalenceReport.verdict, "PARSIAL_TIDAK_DIKLAIM_SETARA");
  assert.equal(r.equivalenceReport.totals.a.setara, true);
  assert.equal(r.equivalenceReport.totals.a.hasil, 45000);
  assert.equal(r.lossReport.status, "PARSIAL");
});

test("N4-T10 sekolah pre-scan: kind tak sah, measure tanpa el, id ganda, priceExpr teks", () => {
  const src = payloadProject(projectWith([
    { id: "WI-DUP", level: 0, type: "item", name: "Pertama", unit: "ls", qty: 1, price: 100,
      vol: [{ ket: "kind aneh", kind: "aneh", n: 1 }] },
    { id: "WI-DUP", level: 99, type: "item", name: "Kedua", unit: "ls", qty: 1, priceExpr: "=2*50", measure: "beton" },
  ]));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T01" });
  assert.equal(r.ok, true, r.error);
  assert.ok(r.lossReport.lossReport.some((e) => e.fieldPath.includes("vol") && e.reasonCode === "IMPORT_DROPPED_FIELD"), "kind tak sah tercatat");
  assert.ok(r.lossReport.lossReport.some((e) => e.fieldPath.includes("measure") && e.reasonCode === "IMPORT_DROPPED_FIELD"), "measure tanpa el tercatat");
  assert.ok(r.lossReport.warnings.some((w) => w.code === "ID_DUPLICATE_RENAMED"));
  assert.ok(r.lossReport.warnings.some((w) => w.code === "LEVEL_CLAMPED"));
  assert.ok(r.lossReport.warnings.some((w) => w.code === "EXPR_STORED_AS_TEXT"), "priceExpr tercatat sebagai teks");
  assert.ok(r.project?.items.some((i) => i.id === "WI-DUP#2"));
});

test("bentuk laporan sesuai skema L03 inti (required + pola id + toleransi)", () => {
  const src = payloadProject(projectWith([
    { id: "WI-S", level: 0, type: "item", name: "Skema", unit: "ls", qty: 1, price: 10 },
  ]));
  const r = convertNextJsonCopy(src, { scenarioId: "N4-T01" });
  assert.equal(r.ok, true);
  for (const k of ["schemaVersion", "reportId", "generatedAt", "scenarioId", "direction", "source", "target", "toleranceRupiah", "totals", "perItem", "verdict"]) {
    assert.ok(k in r.equivalenceReport, `equivalence.${k}`);
  }
  assert.equal(r.equivalenceReport.schemaVersion, 1);
  assert.equal(r.equivalenceReport.toleranceRupiah, 0.01);
  assert.match(r.equivalenceReport.scenarioId, /^N4-T(0[1-9]|10)$/);
  for (const k of ["schemaVersion", "reportId", "generatedAt", "direction", "source", "target", "status", "lossReport", "warnings"]) {
    assert.ok(k in r.lossReport, `loss.${k}`);
  }
  for (const e of r.lossReport.lossReport) assert.match(e.id, /^LOSS-[0-9]+$/);
  for (const w of r.lossReport.warnings) assert.match(w.id, /^WARN-[0-9]+$/);
  assert.match(r.lossReport.source.sha256, /^[0-9a-f]{64}$/);
  assert.equal(sha256Text(src), sha256(src));
});
