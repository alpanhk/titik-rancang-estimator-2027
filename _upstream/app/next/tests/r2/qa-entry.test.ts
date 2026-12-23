// QA agen 5 (P0.3): ketik/tempel, pratinjau, edit sel, rantai tempel→terapkan→undo.
// Batas agen 5: hanya menguji, tidak mengubah implementasi produk.
// Tes bertanda { todo } = perilaku yang diharapkan TUGAS P0.3 tetapi belum ada/blm benar
// (reproduksi: repro-p03.md); todo dicabut pemilik fitur/agen5 setelah diperbaiki.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzePaste, recheckPasteRow } from "../../src/panels/gridIO";
import { AHSP_LIST } from "../../src/data/master";
import { ahspByCode, compute, projectAhsp } from "../../src/domain/compute";
import { applyPasteRows } from "../../src/panels/rabActions";
import { projectStore, getProject, undo, redo, makeBenchProject } from "../../src/state/project";
import { startEdit, commitEdit, cancelEdit, getEdit } from "../../src/panels/rabActions";
import { resolvePrices } from "../../src/domain/catalogMatch";
import type { Project } from "../../src/domain/types";

const here = dirname(fileURLToPath(import.meta.url));
// Runner (run-report-group) menjalankan bundle dari folder temp: import.meta tidak
// menunjuk pohon sumber. Cari akar next dari cwd (diwarisi) dengan penanda berkas nyata.
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const nextRoot = findNextRoot();
const src = (rel: string) => readFileSync(join(nextRoot, "src", rel), "utf8");
const BUILTIN = AHSP_LIST[0].code;

test("QA-E1 tempel: angka Indonesia, Rp, header & kosong", () => {
  const a = analyzePaste([
    "Uraian\tSatuan\tVolume\tHarga satuan\tKode AHSP",
    "Galian uji QA\tm3\t1.234,5\tRp85.000,50",
    "",
    "Cor uji QA\tm3\t2\t120000",
  ].join("\n"));
  assert.equal(a.rows[0].status, "empty"); // header dilewati
  assert.equal(a.rows[1].status, "ok");
  assert.equal(a.rows[1].vol, 1234.5);
  assert.equal(a.rows[1].price, 85000.5);
  assert.equal(a.rows[2].status, "empty");
  assert.equal(a.rows[3].status, "ok");
});

test("QA-E2 tempel: rumus volume utuh, galat tidak di-skip diam-diam", () => {
  const a = analyzePaste("Beton uji QA\tm3\t=30*((0,6+0,5)/2)*1*1\t1100000");
  assert.equal(a.rows[0].volRaw, "=30*((0,6+0,5)/2)*1*1", "rumus tidak ditulis ulangjir");
  assert.ok(a.rows[0].vol !== null && a.rows[0].vol > 0, "rumus ter-parse");
  const bad = analyzePaste("\tm3\tdua\t1100000");
  assert.equal(bad.rows[0].status, "error");
  assert.equal(bad.rows[0].skip, false, "baris galat wajib diperbaiki/dilewati eksplisit");
  assert.equal(bad.nError, 1);
  const fixed = recheckPasteRow({ ...bad.rows[0], name: "Beton uji QA", volRaw: "2" });
  assert.equal(fixed.status, "ok");
});

test("QA-E3 ketik: pemilih menemukan AHSP proyek & bawaan, maks 8 hasil", () => {
  const p = { customAhsp: Array.from({ length: 20 }, (_, i) => ({ code: `SYN-QA-${i}`, name: `Bench QA ${i}`, unit: "m2", comps: [] })) } as unknown as Project;
  const hits = projectAhsp(p).filter((a) => a.code.toLowerCase().includes("syn-qa")).slice(0, 8);
  assert.equal(hits.length, 8);
  assert.equal(ahspByCode(p, "SYN-QA-3")?.name, "Bench QA 3");
  assert.equal(ahspByCode(p, BUILTIN)?.code, BUILTIN);
});

test("QA-E4 R1 tempel mengenal AHSP proyek seperti pemilih (jalur produksi berproyek)", () => {
  const p = { customAhsp: [{ code: "SYN-PROYEK-1", name: "Analisa proyek QA", unit: "m2", comps: [] }], customResources: [], items: [], info: {} } as unknown as Project;
  const withProj = analyzePaste("Pekerjaan proyek QA\tm2\t1\t\tSYN-PROYEK-1", p);
  assert.equal(withProj.rows[0].ahspUnknown, false, "kode proyek dikenal di jalur tempel berproyek");
  assert.equal(withProj.rows[0].ahspOrigin, "proyek");
  const noProj = analyzePaste("Pekerjaan proyek QA\tm2\t1\t\tSYN-PROYEK-1");
  assert.equal(noProj.rows[0].ahspUnknown, true, "fallback lama tanpa proyek tetap menandai asing (terdokumentasi)");
});

test("QA-E4b impor CSV dataCenter meneruskan proyek ke analyzePaste (agen1)", () => {
  assert.doesNotMatch(src("panels/dataCenter.tsx"), /analyzePaste\(text\)/, "jalur CSV harus memakai analyzePaste(text, proyek)");
});

test("QA-E5 rantai: tempel→pratinjau(analyze)→terapkan→harga di RAB→satu Ctrl+Z→redo", () => {
  const bench = makeBenchProject(3);
  bench.id = "QA-CHAIN";
  projectStore.set({ projects: { ...projectStore.get().projects, [bench.id]: bench }, order: [bench.id, ...projectStore.get().order], activeId: bench.id, undo: [], redo: [] });
  const before = compute(getProject()!).total;
  const n0 = getProject()!.items.length;
  const analysis = analyzePaste([
    `Baris QA satu\tm2\t2\t5000`,
    `Baris QA dua\tm2\t3\t7000`,
  ].join("\n"));
  assert.equal(analysis.nOk, 2);
  // pratinjau tidak memutasi: jumlah baris & total belum berubah sesudah analyzePaste
  assert.equal(getProject()!.items.length, n0);
  assert.equal(compute(getProject()!).total, before);
  applyPasteRows(analysis.rows, null);
  assert.equal(getProject()!.items.length, n0 + 2);
  assert.equal(compute(getProject()!).total, before + 2 * 5000 + 3 * 7000);
  assert.ok(undo(), "satu undo untuk seluruh tempelan");
  assert.equal(getProject()!.items.length, n0);
  assert.ok(redo(), "redo mengembalikan satu transaksi");
  assert.equal(getProject()!.items.length, n0 + 2);
});

test("QA-E6 edit sel: Enter konfirmasi, rumus galat menahan draf, Esc batal tanpa ubah", () => {
  const bench = makeBenchProject(2);
  bench.id = "QA-EDIT";
  projectStore.set({ projects: { ...projectStore.get().projects, [bench.id]: bench }, order: [bench.id, ...projectStore.get().order], activeId: bench.id, undo: [], redo: [] });
  const item = getProject()!.items.find((i) => i.type === "item")!;
  assert.equal(startEdit(item.id, "vol", "7,5"), true);
  assert.equal(commitEdit(), true);
  assert.equal(getProject()!.items.find((i) => i.id === item.id)!.qty, 7.5);
  assert.equal(startEdit(item.id, "vol", "=1/0"), true);
  assert.equal(commitEdit(), false, "commit ditolak");
  assert.ok(getEdit()?.error, "alasan galat tampil di draf sel");
  cancelEdit();
  assert.equal(getEdit(), null);
  assert.equal(getProject()!.items.find((i) => i.id === item.id)!.qty, 7.5, "Esc tidak mengubah nilai");
});

test("QA-E7 domain: tiga analisis sumber sama = satu keputusan, ID baris utuh", () => {
  const scope = { period: "2026", source: "test", version: "TEST-1", region: "A", verified: true };
  const db = { version: "TEST-1",
    resources: [{ id: "SYN-M", kind: "bahan", name: "M", spec: "T1", unit: "kg" }],
    observations: [{ id: "O1", resource: "SYN-M", unit: "kg", min: 3500, max: 4000, ...scope }],
    analyses: [
      { code: "SYN-A", unit: "m2", components: [["SYN-M", 3]] },
      { code: "SYN-B", unit: "m2", components: [["SYN-M", 1.5]] },
      { code: "SYN-C", unit: "m2", components: [["SYN-M", 2]] },
    ] };
  const r = resolvePrices(db, { ...scope, analyses: ["SYN-A", "SYN-B", "SYN-C"], policy: "max" });
  assert.equal(r.decisions.length, 1);
  assert.deepEqual(r.decisions[0].rowIds, ["SYN-A", "SYN-B", "SYN-C"]);
  assert.deepEqual(r.rows.map((x) => x.rowId), ["SYN-A", "SYN-B", "SYN-C"]);
  assert.equal(r.rows[0].directPerUnit, 12000);
});

test("QA-E8 manual menang atas harga wilayah dan tidak tertulis balik", () => {
  const scope = { period: "2026", source: "test", version: "TEST-1", region: "A", verified: true };
  const db = { version: "TEST-1",
    resources: [{ id: "SYN-M", kind: "bahan", name: "M", spec: "T1", unit: "kg" }],
    observations: [{ id: "O1", resource: "SYN-M", unit: "kg", min: 3500, max: 4000, ...scope }],
    analyses: [{ code: "SYN-A", unit: "m2", components: [["SYN-M", 3]] }] };
  const r = resolvePrices(db, { ...scope, analysis: "SYN-A", policy: "max", prices: { "SYN-M": { override: 5000 } } });
  assert.equal(r.decisions[0].effective, 5000);
  assert.equal(db.observations[0].max, 4000, "observasi asal tidak berubah");
});

test("QA-E9 panel pengecualian CatalogReview + registrasi tool.catalog (agen2)", () => {
  assert.ok(existsSync(join(nextRoot, "src/panels/CatalogReview.tsx")), "panel samping harus ada");
  assert.ok(existsSync(join(nextRoot, "src/panels/catalogReviewModel.ts")), "model murni panel harus ada");
  assert.match(src("registry/meta.ts") + src("registry/panels.tsx"), /tool\.catalog/, "panel terdaftar");
});

test("QA-E10 subtotal pratinjau tempel: AHSP tak dikenal bukan Rp0 senyap (agen1)", () => {
  assert.doesNotMatch(src("panels/PasteReview.tsx"), /v \* \(pr \?\? 0\)/);
});

test("QA-E11 pemilih mengambil rincian hanya pilihan aktif (agen1)", () => {
  const rab = src("panels/RabDocument.tsx");
  const seg = rab.slice(rab.indexOf("function CellEditor"), rab.indexOf("function FormulaBar"));
  assert.match(seg, /const activeCode = hits\[hiClamped\]\?\.code/, "kode aktif diturunkan dari sorotan");
  assert.match(seg, /const activeHsp = useMemo/, "HSP dihitung sekali untuk pilihan aktif");
  assert.doesNotMatch(seg, /hits\.map\([\s\S]*?versionedAnalysisSync/, "daftar hit tidak memuat rincian per hit");
  assert.match(seg, /searchAhsp\(p, draft\.value\)/, "pencarian bersama gridIO, bukan filter lokal");
});
