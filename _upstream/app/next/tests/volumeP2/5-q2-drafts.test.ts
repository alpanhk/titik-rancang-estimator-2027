// Uji Q2 - penyimpanan draf edit sel lintas tab/panel/tabel/window (murni).
// Draf tidak boleh menimpa perubahan lain: pemulihan hanya bila basis sel sama.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_WORKSHEET_DRAFTS,
  clearWorksheetDrafts,
  dropWorksheetDraft,
  getWorksheetDraft,
  restorableDraftText,
  saveWorksheetDraft,
  worksheetDraftCount,
  worksheetDraftKey,
} from "@/panels/worksheetDrafts";

const key = (n = 0) => worksheetDraftKey("tool.vol", "WI-1", "VT-1", `VTR-${n}`, "VC-PJG");

test("simpan, ambil, buang: satu draf per sel dan hitungan benar", () => {
  clearWorksheetDrafts();
  assert.equal(worksheetDraftCount(), 0);
  saveWorksheetDraft(key(1), { text: "12", caret: 2, base: "1" });
  saveWorksheetDraft(key(2), { text: "=PJG*", caret: 5, base: "" });
  assert.equal(worksheetDraftCount(), 2);
  assert.deepEqual(getWorksheetDraft(key(1)), { text: "12", caret: 2, base: "1" });
  assert.equal(dropWorksheetDraft(key(1)), true);
  assert.equal(dropWorksheetDraft(key(1)), false, "membuang dua kali tidak berubah");
  assert.equal(getWorksheetDraft(key(1)), undefined);
  assert.equal(worksheetDraftCount(), 1);
  clearWorksheetDrafts();
});

test("kunci unik per panel, pekerjaan, tabel, baris dan kolom", () => {
  const a = worksheetDraftKey("tool.vol", "WI-1", "VT-1", "R1", "C1");
  assert.notEqual(a, worksheetDraftKey("tool.vol2", "WI-1", "VT-1", "R1", "C1"));
  assert.notEqual(a, worksheetDraftKey("tool.vol", "WI-2", "VT-1", "R1", "C1"));
  assert.notEqual(a, worksheetDraftKey("tool.vol", "WI-1", "VT-2", "R1", "C1"));
  assert.notEqual(a, worksheetDraftKey("tool.vol", "WI-1", "VT-1", "R2", "C1"));
  assert.notEqual(a, worksheetDraftKey("tool.vol", "WI-1", "VT-1", "R1", "C2"));
  assert.equal(a, worksheetDraftKey("tool.vol", "WI-1", "VT-1", "R1", "C1"));
});

test("pemulihan hanya bila isi dasar sel belum berubah", () => {
  clearWorksheetDrafts();
  saveWorksheetDraft(key(1), { text: "99", caret: 2, base: "10" });
  assert.equal(restorableDraftText(key(1), "10"), "99", "basis sama -> pulihkan");
  assert.equal(restorableDraftText(key(1), "20"), null, "sel berubah -> jangan timpa");
  assert.equal(restorableDraftText(key(9), "10"), null, "tanpa draf -> null");
  clearWorksheetDrafts();
});

test("batas draf: yang tertua dibuang, yang terbaru bertahan, simpan ulang memindah urutan", () => {
  clearWorksheetDrafts();
  for (let i = 0; i < MAX_WORKSHEET_DRAFTS; i++) saveWorksheetDraft(key(i), { text: String(i), caret: 0, base: "" });
  // Sentuh ulang draf tertua -> menjadi terbaru.
  saveWorksheetDraft(key(0), { text: "baru", caret: 4, base: "" });
  saveWorksheetDraft(key(MAX_WORKSHEET_DRAFTS), { text: "terakhir", caret: 8, base: "" });
  assert.equal(worksheetDraftCount(), MAX_WORKSHEET_DRAFTS);
  assert.equal(getWorksheetDraft(key(0))?.text, "baru", "yang disentuh ulang bertahan");
  assert.equal(getWorksheetDraft(key(1)), undefined, "yang paling lama tidak disentuh dibuang");
  assert.equal(getWorksheetDraft(key(MAX_WORKSHEET_DRAFTS))?.text, "terakhir");
  clearWorksheetDrafts();
});
