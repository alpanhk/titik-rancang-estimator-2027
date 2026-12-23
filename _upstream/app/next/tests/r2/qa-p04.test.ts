// QA agen 5: persiapan P0.4 (integritas RAB & berkas), TUGAS P0.4.
// Hijau sekarang = perilaku fondasi yang sudah ada (skema 6, roundtrip impor,
// gerbang final, kerja offline tanpa katalog). { todo } = syarat P0.4 yang
// implementasinya milik agen 3/4 dan belum tersedia (repro-p03.md R3/R4).
import test from "node:test";
import assert from "node:assert/strict";
import { compute, canFinalize, finalBlockMessage } from "../../src/domain/compute";
import { SCHEMA, validateImported, makeBenchProject, projectStore, getProject, undo, redo, applyApprovedPrices } from "../../src/state/project";
import { previewApply, applyApproved } from "../../src/domain/catalogProject";
import { buildNextComputeRequest } from "../../src/domain/nextRequest";
import { computeCanonical } from "../../src/domain/n3canonical";
import { summarizeVersionedSync } from "../../src/adapters/compute";
import { PRINT_CSS, buildPrintCss } from "../../src/panels/exportFiles";
import { existsSync as qaExistsSync, readFileSync as qaReadFileSync } from "node:fs";
import { dirname as qaDirname, join as qaJoin } from "node:path";
import { fileURLToPath as qaFileURLToPath } from "node:url";

function qaFindNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (qaExistsSync(qaJoin(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = qaDirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return qaJoin(qaDirname(qaFileURLToPath(import.meta.url)), "..", "..");
}
import type { Project } from "../../src/domain/types";
import pilot from "./pilot.json";

function pilotProject(): Project {
  const a = pilot.analysis as Project["customAhsp"] extends (infer T)[] | undefined ? NonNullable<Project["customAhsp"]>[number] : never;
  return {
    id: "QA-P04", hasModel: false,
    info: { name: "Uji QA P0.4", lokasi: pilot.region, tahun: 2026, pemilik: "Uji", sumberHarga: pilot.edition, acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1 },
    items: [{ id: "row-A", type: "item", level: 1, name: a.name, unit: a.unit, qty: pilot.qty, ahsp: a.code }],
    customResources: structuredClone(pilot.resources), customAhsp: [structuredClone(a)],
    notes: {}, sched: {}, prog: {}, act: {},
    priceOv: { "SYN-M": 5000 },
  } as Project;
}

test("QA-F1 skema lama 6 dipertahankan", () => {
  assert.equal(SCHEMA, 6);
});

test("QA-F2 roundtrip impor: ID, volume, priceOv, snapshot utuh; hitung sama", () => {
  const p = pilotProject();
  p.snapshotProyek = {
    datasetId: "TEST", versiDatasetDipin: pilot.edition, priceBookId: "TEST", faktorSaatPin: 1,
    schemaVersion: "1", dikunciPada: "2026-01-01T00:00:00Z", hashSnapshot: "synthetic-fixture",
    hargaEfektif: pilot.resources.map((r) => ({ resourceId: r.id, datasetId: "TEST", versiDataset: pilot.edition, satuan: r.unit, hargaDasarSaatPin: r.price, faktorSaatPin: 1, hargaEfektif: r.price, statusVerifikasiSaatPin: "test" })),
  };
  p.revision = 3;
  p.priceTraces = [{ resourceId: "SYN-M", catalogVersion: "TEST-1", unit: "kg", effectiveBefore: null, effectiveAfter: 5000, origin: "manual", replacedOrigin: null, reason: "QA-F2", decidedAt: "2026-01-01T00:00:00.000Z", rowIds: ["row-A"] }];
  const before = compute(p).total;
  const v = validateImported(JSON.parse(JSON.stringify({ schema: SCHEMA, project: p })));
  assert.ok(typeof v !== "string", typeof v === "string" ? v : "");
  assert.equal(v.project.items[0].id, "row-A");
  assert.equal(v.project.items[0].qty, pilot.qty);
  assert.equal(v.project.priceOv?.["SYN-M"], 5000);
  assert.equal(v.project.snapshotProyek?.hargaEfektif.length, pilot.resources.length);
  assert.equal(v.project.customAhsp?.[0].code, (pilot.analysis as { code: string }).code);
  assert.equal(v.project.revision, 3, "revision domain dipertahankan saat impor (api-3 §10)");
  assert.equal(v.project.priceTraces?.length, 1);
  assert.equal(v.project.priceTraces?.[0].effectiveAfter, 5000);
  assert.equal(compute(v.project).total, before);
});

test("QA-F3 gerbang final: blokir bermasalah, draf tetap terhitung; lolos bila lengkap", () => {
  const p = pilotProject();
  p.customAhsp = [];
  p.items[0].ahsp = "SYN-TIDAK-ADA";
  assert.equal(canFinalize(p), false);
  assert.match(finalBlockMessage(p) ?? "", /Draf tetap dapat disimpan/);
  assert.ok(compute(p).rows.length > 0, "hitung draf tidak ikut terblokir");
  const ok = pilotProject();
  assert.equal(canFinalize(ok), true);
});

test("QA-F4 offline tanpa paket katalog: manual/terpin tetap terhitung via jalur kanonis", () => {
  const p = pilotProject();
  const { request, builderIssues } = buildNextComputeRequest(p, { master: null });
  assert.equal(builderIssues.some((i) => i.sev === "error"), false);
  const r = computeCanonical(request);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.subtotal, pilot.expected.withManual);
});

test("QA-F5 ukuran payload proyek sintetis terukur (informasi batas P0.4)", () => {
  const bytes = new TextEncoder().encode(JSON.stringify(makeBenchProject(100))).length;
  console.log(`[qa-p04] payload100pekerjaan=${bytes} B`);
  assert.ok(bytes > 0 && bytes < 8 * 1024 * 1024);
});

test("QA-F6 batas payload tanpa potong diam-diam (lapis TS)", () => {
  const many = Array.from({ length: 60001 }, (_, i) => ({ id: "SYN-R" + i, kind: "bahan", name: "R" + i, unit: "kg", price: 1 }));
  const v = validateImported({ schema: SCHEMA, project: { info: { name: "QA" }, items: [{ id: "w1", level: 0, type: "item", name: "X", unit: "kg" }], customResources: many, notes: {}, sched: {}, prog: {}, act: {} } });
  assert.equal(typeof v, "string", "kelebihan batas harus ditolak eksplisit, bukan dipotong");
});

test("QA-F7 transaksi harga: preview tanpa mutasi, apply satu langkah, basi ditolak, undo store", () => {
  const NOW = "2026-12-17T00:00:00.000Z";
  const p = pilotProject();
  delete p.priceOv;
  const decision = [{ resourceId: "SYN-M", rowIds: ["row-A"], effective: 5000, unit: "kg", reason: "Harga wilayah QA", at: NOW }];
  const snap = JSON.stringify(p);
  const cs = previewApply(p, ["row-A"], decision, { catalogVersion: "TEST-1", now: NOW });
  assert.equal(JSON.stringify(p), snap, "previewApply tidak memutasi proyek");
  assert.equal(cs.complete, true);
  assert.equal(cs.before, 320000);
  assert.equal(cs.after, 350000);
  const r = applyApproved(p, cs);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.project.revision, 1);
  assert.equal(r.project.priceOv?.["SYN-M"], 5000);
  assert.deepEqual(r.project.items, p.items, "ID/volume pekerjaan tidak disentuh");
  assert.equal(compute(r.project).total, 350000, "harga efektif tampil di hitungan RAB");
  assert.equal(r.project.priceTraces?.[0].effectiveBefore, 4000);
  assert.equal(applyApproved(r.project, cs).ok, false, "penerapan kedua atas changeset sama ditolak");
  const changed = structuredClone(p);
  changed.items[0].qty = 99;
  assert.equal(applyApproved(changed, cs).ok, false, "revisi/sidik jari berubah sejak preview → tolak utuh");
  // Integrasi store: satu applyApprovedPrices = satu langkah undo.
  const sp = { ...pilotProject(), id: "QA-F7" };
  delete sp.priceOv;
  projectStore.set({ projects: { ...projectStore.get().projects, [sp.id]: sp }, order: [sp.id, ...projectStore.get().order], activeId: sp.id, undo: [], redo: [] });
  const cs2 = previewApply(getProject()!, ["row-A"], decision, { catalogVersion: "TEST-1", now: NOW });
  assert.equal(applyApprovedPrices(cs2).ok, true);
  assert.equal(compute(getProject()!).total, 350000);
  assert.ok(undo(), "satu Ctrl+Z membatalkan transaksi harga");
  assert.equal(compute(getProject()!).total, 320000);
  assert.ok(redo());
  assert.equal(compute(getProject()!).total, 350000);
});

test("QA-F8 layar = mesin kanonis = sumber cetak pada presisi sama (runtime)", () => {
  const p = pilotProject(); // priceOv SYN-M 5000 -> expected.withManual
  const sync = summarizeVersionedSync(p);
  assert.equal(sync.status, "ok");
  if (sync.status !== "ok") return;
  assert.equal(sync.summary.a, pilot.expected.withManual, "subtotal layar sinkron = kanonis");
  assert.equal(sync.summary.totalAkhir, pilot.expected.withManual, "PPN 0 -> total akhir sama");
  // Jembatan presisi: komponen langsung kanonis == total legacy (tarif AHSP hanya di rekap kanonis, sekali — K1).
  assert.equal(sync.summary.rap, 350000, "RAP kanonis (komponen langsung) = 3x5000+0.25x80000 x vol10");
  assert.equal(compute(p).total, 350000, "legacy layar = direct yang sama (tanpa tarif, jalur simulasi lama)");
  assert.match(PRINT_CSS, /@page/, "CSS cetak runtime memuat @page (bukan regex atas sumber)");
  assert.match(PRINT_CSS, /table-header-group/, "kop tabel berulang di setiap halaman cetak");
  assert.match(buildPrintCss({}), /210mm 297mm/, "kertas default A4 portrait dari builder runtime");
});

test("QA-F8b Excel fisik & PDF shell Windows pada presisi sama (bukti native agen4)", (t) => {
  const root = qaFindNextRoot();
  const nativeDir = qaJoin(root, "..", "koordinasi", "native");
  if (!qaExistsSync(qaJoin(nativeDir, "p2-parity.json")) || !qaExistsSync(qaJoin(nativeDir, "shell.json"))) {
    t.skip(`MISSING_FIXTURE: bukti native tidak tersedia di ${nativeDir} (p2-parity.json/shell.json); jalankan pada mesin dengan arsip koordinasi`);
    return;
  }
  const p2 = JSON.parse(qaReadFileSync(qaJoin(nativeDir, "p2-parity.json"), "utf8")) as {
    kasus: { nama: string; nilaiHarapan: number; pdf: { salinan: string }; xlsx: { salinan: string; selTotalAda: boolean } }[];
    dialog: Record<string, boolean>;
  };
  const shell = JSON.parse(qaReadFileSync(qaJoin(nativeDir, "shell.json"), "utf8")) as {
    ringkasan: { exeAsliDiluncurkan: boolean };
    langkah: { faseA: { step?: string; detail?: Record<string, unknown> }[] };
  };
  const byName = new Map(p2.kasus.map((k) => [k.nama, k]));
  assert.equal(byName.get("baseline")?.nilaiHarapan, pilot.expected.withMarkup);
  assert.equal(byName.get("manual")?.nilaiHarapan, pilot.expected.withManual);
  for (const k of p2.kasus) {
    assert.ok(qaExistsSync(qaJoin(root, "..", ...k.pdf.salinan.split(/[\\/]/))), `PDF fisik ${k.nama} ada`);
    assert.ok(qaExistsSync(qaJoin(root, "..", ...k.xlsx.salinan.split(/[\\/]/))), `XLSX fisik ${k.nama} ada`);
    assert.equal(k.xlsx.selTotalAda, true);
  }
  assert.ok(Object.values(p2.dialog).every(Boolean), "dialog B-07/simpan semua terpenuhi di WebView2 asli");
  assert.equal(shell.ringkasan.exeAsliDiluncurkan, true);
  assert.equal(shell.langkah.faseA.find((s) => s.step === "ekspor_xlsx_352000")?.detail?.total, pilot.expected.withMarkup);
  assert.equal(shell.langkah.faseA.find((s) => s.step === "ekspor_xlsx_385000_manual")?.detail?.total, pilot.expected.withManual);
});
