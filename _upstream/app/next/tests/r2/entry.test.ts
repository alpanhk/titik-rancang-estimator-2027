import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AHSP_HIT_LIMIT, analyzePaste, applyCatalogDecisionsToProject, findAhspHit,
  matchAhspQuery, nearestVisibleRowId, nextAhspPickerKey, pastePreviewTotals, pasteRowSubtotal,
  recheckPasteRow, resolveAhspPasteToken, searchAhsp,
} from "../../src/panels/gridIO";
import { commitCatalogDecision, selectedRowIds, setAllRowIds, setGridSel, setVisibleRows } from "../../src/panels/rabActions";
import { choiceFromManual, previewCatalogApply } from "../../src/panels/catalogReviewModel";
import { getProject, projectStore, redo, undo, updateItem } from "../../src/state/project";
import type { Project } from "../../src/domain/types";

const hereDir = dirname(fileURLToPath(import.meta.url));
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(hereDir, "..", "..");
}
const nextRoot = findNextRoot();
const src = (rel: string) => readFileSync(join(nextRoot, "src", rel), "utf8");
function activate(p: Project) {
  const s = projectStore.get();
  projectStore.set({
    projects: { ...s.projects, [p.id]: p },
    order: [p.id, ...s.order.filter((x) => x !== p.id)],
    activeId: p.id, undo: [], redo: [],
    dirty: { ...s.dirty, [p.id]: 0 },
  });
}

// Proyek sintetis: satu AHSP khusus proyek (SYN.99) yang hanya dikenal pemilih sel,
// plus salinan proyek berkode sama dengan master (B.02) untuk uji dedup.
function project(): Project {
  return {
    id: "R2-ENTRY", hasModel: false,
    info: {
      name: "Uji entry sintetis", lokasi: "Uji", tahun: 2026, pemilik: "Uji",
      sumberHarga: "uji", acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1,
    },
    items: [
      { id: "grp-A", type: "group", level: 0, name: "PEKERJAAN UJI" },
      { id: "row-A", type: "item", level: 1, name: "Galian uji", unit: "", qty: 10 },
      { id: "row-B", type: "item", level: 1, name: "Beton uji", unit: "m³", qty: 2, ahsp: "B.02" },
      { id: "row-C", type: "item", level: 1, name: "Langsung uji", unit: "m²", qty: 3 },
    ],
    customAhsp: [
      { code: "SYN.99", name: "Pekerjaan sintetis proyek", unit: "m²", comps: [["L01", 1]] },
      { code: "B.02", name: "Beton proyek sintetis", unit: "m³", comps: [["M06", 1]] },
      ...Array.from({ length: 10 }, (_, i) => ({
        code: `SYN.U${i}`, name: `Uji massal ${i}`, unit: "unit" as const, comps: [["L01", 1]] as [string, number][],
      })),
    ],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

test("entry: pencarian ketik menemukan AHSP proyek; tempel memakai himpunan yang sama", () => {
  const p = project();
  const byCode = searchAhsp(p, "syn.99");
  assert.equal(byCode.length, 1);
  assert.equal(byCode[0].origin, "proyek");
  assert.equal(searchAhsp(p, "sintetis proyek")[0].code, "SYN.99");

  // Reproduksi P0.3: kode proyek valid yang ditemukan pemilih sel sebelumnya
  // ditandai "tidak ada di database" oleh pemeriksaan tempel AHSP_MAP bawaan.
  const text = "Galian tempel uji\tm²\t2\t\tSYN.99";
  const withP = analyzePaste(text, p);
  assert.equal(withP.rows[0].ahspUnknown, false, withP.rows[0].reason.join("; "));
  assert.equal(withP.rows[0].ahspOrigin, "proyek");
  assert.equal(withP.rows[0].status, "ok");

  const builtin = analyzePaste("Beton tempel\tm³\t1\t\tB.02", p);
  assert.equal(builtin.rows[0].ahspUnknown, false);
  assert.equal(builtin.rows[0].ahspOrigin, "proyek"); // proyek menang atas master (dedup)

  const unknown = analyzePaste("Asing\tm²\t1\t\tZZZ.99", p);
  assert.equal(unknown.rows[0].ahspUnknown, true);

  // Tanpa proyek (pemanggil lama): fallback bawaan saja, perilaku lama dipertahankan.
  assert.equal(analyzePaste(text).rows[0].ahspUnknown, true);
  // Menyunting sel AHSP di pratinjau ke kode proyek membersihkan status asing.
  const fixed = recheckPasteRow({ ...withP.rows[0], ahsp: "SYN.99" }, p);
  assert.equal(fixed.ahspUnknown, false);
});

test("entry: pencarian dibatasi 8, kode persis teratas, dedup proyek menang", () => {
  const p = project();
  assert.equal(AHSP_HIT_LIMIT, 8);
  assert.equal(searchAhsp(p, "uji massal").length, 8);
  assert.equal(searchAhsp(p, "").length, 8);
  assert.equal(searchAhsp(p, "T.01")[0].code, "T.01");
  const dup = searchAhsp(p, "B.02");
  assert.equal(dup.length, 1);
  assert.equal(dup[0].origin, "proyek");
  assert.equal(dup[0].name, "Beton proyek sintetis");
  assert.equal(findAhspHit(p, " syn.99 ")?.code, "SYN.99");
  assert.equal(findAhspHit(p, "ZZZ"), null);
  assert.equal(matchAhspQuery("B.02", "Beton", "bet"), true);
  assert.equal(matchAhspQuery("B.02", "Beton", "xyz"), false);
  assert.equal(matchAhspQuery("B.02", "Beton", "  "), true);
});

test("entry: token tempel satu sel — dikenal commit, asing buka editor tanpa commit", () => {
  const p = project();
  assert.deepEqual(resolveAhspPasteToken(p, "syn.99"), { action: "commit", code: "SYN.99" });
  const asing = resolveAhspPasteToken(p, "ZZZ.99");
  assert.equal(asing.action, "edit");
  assert.match(asing.action === "edit" ? asing.reason : "", /tidak dikenal/i);
});

test("entry: commit katalog mengubah hanya baris terpilih, harga manual & ID/volume utuh", () => {
  const p = project();
  p.items[1].price = 5000; // row-A harga manual tersimpan
  const before = structuredClone(p.items[1]);
  const r = applyCatalogDecisionsToProject(p, [
    { rowIds: ["row-A", "grp-A", "missing"], ahspCode: "SYN.99" },
  ]);
  assert.deepEqual(r.appliedRowIds, ["row-A"]);
  assert.deepEqual(r.skipped.map((s) => s.rowId).sort(), ["grp-A", "missing"]);
  const after = r.project.items.find((i) => i.id === "row-A")!;
  assert.equal(after.ahsp, "SYN.99");
  assert.equal(after.unit, "m²"); // satuan kosong diisi dari analisa
  assert.equal(after.name, "Galian uji");
  assert.equal(after.price, 5000); // harga manual tersimpan tidak dihapus diam-diam
  assert.equal(after.qty, before.qty);
  assert.equal(p.items[1].ahsp, undefined); // proyek asal tidak termutasi (inti murni)
});

test("entry: commit katalog menolak nol/tak sah, baris ber-AHSP, dan kode asing — tanpa mengisi nol", () => {
  const p = project();
  const r = applyCatalogDecisionsToProject(p, [
    { rowIds: ["row-B"], price: 1234 },                    // ber-AHSP: tolak
    { rowIds: ["row-C"], price: 0 },                       // nol: tolak, bukan tulis 0
    { rowIds: ["row-C"], ahspCode: "ZZZ.99" },             // asing di jalur panel: tolak
    { rowIds: ["row-C"], price: 65000 },                   // sah: terapkan
    { rowIds: [], resourceId: "M01", price: 777 },         // override sumber daya
    { rowIds: [], priceOv: { M02: 0 } },                   // override nol: tolak
  ]);
  assert.deepEqual(r.appliedRowIds, ["row-C"]);
  assert.equal(r.project.items.find((i) => i.id === "row-C")?.price, 65000);
  assert.equal(r.project.items.find((i) => i.id === "row-B")?.price, undefined);
  assert.equal(r.project.priceOv?.["M01"], 777);
  assert.equal(r.project.priceOv?.["M02"], undefined);
  assert.ok(r.skipped.length >= 4, JSON.stringify(r.skipped));
});

test("entry: keyboard pemilih — panah clamp & buka ulang, Enter pilih, Esc berlapis", () => {
  const k = (key: string, hi: number, count: number, open: boolean, canPick = true) =>
    nextAhspPickerKey({ key }, { hi, count }, open, canPick);
  assert.deepEqual(k("ArrowDown", 0, 8, true), { hi: 1, open: true, pick: false, closePop: false });
  assert.deepEqual(k("ArrowDown", 7, 8, true), { hi: 7, open: true, pick: false, closePop: false });
  assert.deepEqual(k("ArrowUp", 0, 8, true), { hi: 0, open: true, pick: false, closePop: false });
  assert.deepEqual(k("ArrowDown", 0, 8, false), { hi: 0, open: true, pick: false, closePop: false });
  assert.deepEqual(k("Enter", 2, 8, true), { hi: 2, open: true, pick: true, closePop: false });
  assert.equal(k("Enter", 2, 8, true, false).pick, false);
  assert.equal(k("Enter", 0, 0, true).pick, false);
  assert.deepEqual(k("Escape", 0, 8, true), { hi: 0, open: false, pick: false, closePop: true });
  assert.deepEqual(k("Escape", 0, 8, false), { hi: 0, open: false, pick: false, closePop: false });
});

test("fix1: subtotal pratinjau campuran 3 baris — manual & AHSP proyek terhitung, kode asing draf bukan Rp0", () => {
  const p = project(); // overhead/profit 0; SYN.99 = 1×L01
  const a = analyzePaste([
    "Manual langsung uji\tm²\t2\t5000",
    "AHSP proyek dikenal\tm²\t2\t\tSYN.99",
    "Kode asing tanpa harga\tm²\t5\t\tZZZ.99",
  ].join("\n"), p);
  const subs = a.rows.map((r) => pasteRowSubtotal(r, p));
  assert.equal(subs[0].amount, 10000);
  assert.equal(subs[0].draft, false);
  assert.ok(subs[1].amount !== null && subs[1].amount > 0, JSON.stringify(subs[1]));
  assert.equal(subs[1].draft, false);
  assert.equal(subs[2].amount, null, "kode asing tanpa harga tidak boleh menjadi 0");
  assert.equal(subs[2].draft, true);
  assert.match(subs[2].reason ?? "", /ZZZ\.99/);
  const totals = pastePreviewTotals(a.rows, p);
  assert.equal(totals.knownCount, 2);
  assert.equal(totals.draftCount, 1);
  assert.equal(totals.complete, false);
  assert.equal(totals.knownTotal, 10000 + (subs[1].amount ?? -1));

  // Kode asing DENGAN harga langsung: terhitung dari harga langsung (seperti compute sesudah terapkan).
  const asingHarga = analyzePaste("Asing berdiag harga\tm²\t3\t7000\tZZZ.99", p).rows[0];
  assert.equal(asingHarga.ahspUnknown, true);
  assert.deepEqual(pasteRowSubtotal(asingHarga, p), { amount: 21000, draft: false });
});

test("fix1: subtotal kehilangan harga/komponen/koefisien/kode menjadi draf beralasan, bukan nol/total final", () => {
  const p = project();
  p.customAhsp!.push(
    { code: "SYN.HILANG", name: "Komponen hilang", unit: "m²", comps: [["M-TIDAK-ADA", 2]] },
    { code: "SYN.KOSONG", name: "Tanpa komponen", unit: "m²", comps: [] },
    { code: "SYN.NOL", name: "Koefisien nol", unit: "m²", comps: [["L01", 0]] },
  );
  const hilang = analyzePaste("Hilang\tm²\t2\t\tSYN.HILANG", p).rows[0];
  const sHilang = pasteRowSubtotal(hilang, p);
  assert.equal(sHilang.amount, null);
  assert.match(sHilang.reason ?? "", /hilang/i);
  const kosong = pasteRowSubtotal(analyzePaste("Kosong\tm²\t2\t\tSYN.KOSONG", p).rows[0], p);
  assert.equal(kosong.amount, null);
  assert.match(kosong.reason ?? "", /komponen/i);
  const nol = pasteRowSubtotal(analyzePaste("Nol\tm²\t2\t\tSYN.NOL", p).rows[0], p);
  assert.equal(nol.amount, null);
  assert.match(nol.reason ?? "", /koefisien/i);
  const hargaNol = pasteRowSubtotal(analyzePaste("Harga nol\tm²\t2\t0", p).rows[0], p);
  assert.equal(hargaNol.amount, null);
  assert.equal(hargaNol.draft, true);
  const tanpaHarga = pasteRowSubtotal(analyzePaste("Tanpa harga\tm²\t2", p).rows[0], p);
  assert.equal(tanpaHarga.amount, null);
  // Baris dilewati/galat dikecualikan, bukan draf: tidak mengotori total diketahui.
  const dilewati = pastePreviewTotals([{ ...hilang, skip: true }], p);
  assert.deepEqual(dilewati, { knownTotal: 0, knownCount: 0, draftCount: 0, complete: true });
});

test("fix1: CSV dataCenter meneruskan proyek aktif (customAhsp dikenal seperti tempel grid)", () => {
  const p = project();
  // Transformasi persis dataCenter: pikir titik koma -> tab bila tak ada tab.
  const csv = "Baris CSV uji;m²;4;;SYN.99";
  const text = !csv.includes("\t") && csv.includes(";") ? csv.replace(/;/g, "\t") : csv;
  const a = analyzePaste(text, p);
  assert.equal(a.rows[0].ahspUnknown, false, a.rows[0].reason.join("; "));
  assert.equal(a.rows[0].ahspOrigin, "proyek");
  const dc = src("panels/dataCenter.tsx");
  assert.match(dc, /analyzePaste\(text,\s*p\)/, "dataCenter wajib meneruskan proyek aktif");
  assert.doesNotMatch(dc, /analyzePaste\(text\)/);
});

test("fix1: transaksi panel aktual catalogReviewModel -> commitCatalogDecision (1 undo/redo, stale, ID utuh)", () => {
  const p = project();
  activate(p);
  const idsBefore = getProject()!.items.map((i) => i.id);
  const built = choiceFromManual({ effective: 65000 });
  assert.equal(built.ok, true); if (!built.ok) return;
  const choice = built.choice;
  // Closur apply persis pola CatalogReview.applyPreview (preview ulang + cek sidik jari).
  const panelApply = (shownFp: string | null) => (cur: Project) => {
    const fresh = previewCatalogApply(cur, ["row-C"], choice);
    if (!fresh.complete || !fresh.candidate) throw new Error(fresh.reasons.join("; ") || "Pratinjau belum lengkap — tidak diterapkan");
    const freshFp = fresh.changeSet?.fingerprint ?? fresh.fingerprint;
    if (freshFp && shownFp && freshFp !== shownFp)
      throw new Error("Pratinjau basi — proyek berubah sejak pratinjau dibuat. Buat pratinjau ulang sebelum menerapkan.");
    return fresh.candidate;
  };

  const shown = previewCatalogApply(getProject()!, ["row-C"], choice);
  assert.equal(shown.complete, true, shown.reasons.join("; "));
  assert.equal(shown.rows[0].after, 3 * 65000);
  const res = commitCatalogDecision({
    projectId: p.id, label: "Terapkan harga katalog (uji)",
    decisions: [{ rowIds: ["row-C"] }],
    apply: panelApply(shown.changeSet?.fingerprint ?? shown.fingerprint),
  });
  assert.equal(res.ok, true, res.reason ?? "");
  assert.deepEqual(res.appliedRowIds, ["row-C"]);
  assert.equal(getProject()!.items.find((i) => i.id === "row-C")?.price, 65000);
  assert.deepEqual(getProject()!.items.map((i) => i.id), idsBefore, "ID & urutan pekerjaan utuh");

  assert.ok(undo(), "satu Ctrl+Z membatalkan transaksi panel");
  assert.equal(getProject()!.items.find((i) => i.id === "row-C")?.price, undefined);
  assert.ok(redo(), "satu redo mengembalikan transaksi panel");
  assert.equal(getProject()!.items.find((i) => i.id === "row-C")?.price, 65000);

  // Stale: pratinjau dibuat, lalu proyek berubah (volume) sebelum diterapkan -> ditolak utuh.
  const shown2 = previewCatalogApply(getProject()!, ["row-C"], choice);
  updateItem("row-C", { qty: 4 }, "Ubah volume uji stale");
  const stale = commitCatalogDecision({
    projectId: p.id, label: "Terapkan harga katalog (uji stale)",
    decisions: [{ rowIds: ["row-C"] }],
    apply: panelApply(shown2.changeSet?.fingerprint ?? shown2.fingerprint),
  });
  assert.equal(stale.ok, false);
  assert.match(stale.reason ?? "", /basi/i);
  const rowC = getProject()!.items.find((i) => i.id === "row-C")!;
  assert.equal(rowC.qty, 4, "perubahan pemakai tidak ditimpa");
  assert.equal(rowC.price, 65000, "harga dari transaksi sebelumnya utuh, stale tidak menerapkan ulang");
  assert.deepEqual(getProject()!.items.map((i) => i.id), idsBefore);
});

test("fix1: seleksi stabil saat filter — ujung tersembunyi tidak membuang rentang; sel aktif terdekat", () => {
  const p = project();
  activate(p);
  const all = p.items.map((i) => i.id);
  setAllRowIds(all);
  setVisibleRows(["grp-A", "row-B", "row-C"]); // row-A tersembunyi oleh filter
  setGridSel({ boxes: [{ a: { id: "row-A", col: "name" }, b: { id: "row-C", col: "name" } }], active: { id: "row-A", col: "name" } });
  assert.deepEqual(selectedRowIds(), ["row-B", "row-C"]);
  assert.equal(nearestVisibleRowId(all, ["grp-A", "row-B", "row-C"], "row-A"), "row-B");
  assert.equal(nearestVisibleRowId(all, ["grp-A", "row-B"], "row-C"), "row-B");
  assert.equal(nearestVisibleRowId(all, ["row-C"], "row-A"), "row-C");
  assert.equal(nearestVisibleRowId(all, [], "row-A"), null);
  setVisibleRows(all);
  setGridSel(null);
});

test("fix1: pemilih AHSP memakai semantik combobox benar (bukan aria-expanded menggantung)", () => {
  const rab = src("panels/RabDocument.tsx");
  const seg = rab.slice(rab.indexOf("function CellEditor"), rab.indexOf("function FormulaBar"));
  assert.match(seg, /"combobox"/);
  assert.match(seg, /aria-controls=\{isAhsp && showPop \? "ahsp-hit-listbox"/);
  assert.match(seg, /aria-activedescendant=/);
  assert.match(seg, /id="ahsp-hit-listbox"/);
  assert.match(seg, /id=\{`ahsp-hit-\$\{i\}`\}/);
  // Panel katalog terdaftar: menu membukanya tanpa toast fallback ketersediaan lama.
  assert.match(rab, /openPanel\("tool\.catalog"\)/);
  assert.doesNotMatch(rab, /Panel harga katalog belum tersedia pada build ini/);
});
