// Uji A7 (P7) — dokumen 08/09 lintas sheet: lingkup (aktif/daftar/node), tanpa hitung ganda,
// rekonsiliasi 08 vs RAB, dan integrasi builder G1 (12 kolom, subtotal sekali, rekap satuan).
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP7/2-multi.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, summarize } from "@/domain/compute";
import { addNode, enableMulti, replaceSheet } from "@/domain/multiO";
import { G1, backupVolumeWith, rekapVolumeWith } from "@/domain/reports/g1";
import type { ReportCtx } from "@/domain/reports/contract";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { buildVolumeDoc, flattenVolumeDoc, reconcileWithRab } from "@/domain/volumeP7";

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const info = (): ProjectInfo => ({
  name: "Proyek Multi Dokumen", lokasi: "Lampung Selatan", tahun: 2026, pemilik: "Pemilik Uji",
  sumberHarga: "Survei sintetis", acuan: "Acuan uji", overhead: 5, profit: 5, ppn: 11,
  durasi: 20, minggu: 1, luas: 100, lantai: 2,
});
const proj = (items: WorkItem[], extra: Partial<Project> = {}): Project => ({
  id: "P-MULTI-DOC", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
});

const tMulti: VolumeTable = {
  id: "VT-M", name: "Tabel Multi", schema: 1,
  columns: [{ id: "M-ISI", name: "Isi", type: "formula", role: "output" }],
  rows: [
    { id: "MR-1", cells: { "M-ISI": { raw: "=3", value: 3 } } },
    { id: "MR-2", cells: { "M-ISI": { raw: "=4", value: 4 } } },
  ],
  outputColumnId: "M-ISI",
};

const sheetA = (): WorkItem[] => [
  { id: "GA", level: 0, type: "group", name: "BAB I DINDING" },
  { id: "I-A", level: 1, type: "item", name: "Dinding A", unit: "m²", vol: [{ id: "VA-1", ket: "Dinding", kind: "pl", n: 1, p: 5, l: 2 }] },
  { id: "I-T", level: 1, type: "item", name: "Plesteran tabel", unit: "m²",
    vol: [{ id: "VT-OLD", ket: "Rincian lama", kind: "n", n: 100 }],
    volTables: [tMulti], activeVolTableId: "VT-M" },
];
const sheetB = (): WorkItem[] => [
  { id: "GB", level: 0, type: "group", name: "BAB I GALIAN" },
  { id: "I-B", level: 1, type: "item", name: "Galian B", unit: "m³", qty: 2.5 },
];

function multiProject(): Project {
  let p = enableMulti(proj(sheetA()), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "3604" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Uji" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Struktur" });
  p = replaceSheet(p, "R2", { ...proj(sheetB()), id: p.id, info: p.info });
  return p;
}
const ctxOf = (p: Project): ReportCtx => ({ p, c: compute(p), sum: summarize(p), week: 0 });
const itemIds = (p: Project, opts?: Parameters<typeof buildVolumeDoc>[1]) => buildVolumeDoc(p, opts).groups.map((g) => g.itemId);

test("lingkup bawaan = sheet aktif saja", () => {
  const d = buildVolumeDoc(multiProject());
  assert.deepEqual(d.sheets.map((s) => s.name), ["RAB Utama"]);
  assert.deepEqual(d.groups.map((g) => g.itemId), ["I-A", "I-T"]);
});

test("lingkup daftar sheet: terpilih, duplikat tidak dihitung dua kali", () => {
  const p = multiProject();
  assert.deepEqual(itemIds(p, { scope: { sheetIds: ["R2"] } }), ["I-B"]);
  assert.deepEqual(itemIds(p, { scope: { sheetIds: ["R2", "R2", "R2"] } }), ["I-B"]);
  const both = buildVolumeDoc(p, { scope: { sheetIds: ["R2", "MN-1"] } });
  assert.equal(both.sheets.length, 2);
  assert.equal(new Set(both.sheets.map((s) => s.id)).size, 2);
  assert.equal(both.groups.length, 3);
});

test("lingkup node Multi-RAB: subtree gedung/lokasi", () => {
  const p = multiProject();
  assert.deepEqual(itemIds(p, { scope: { nodeId: "G1" } }), ["I-B"]);
  assert.deepEqual(itemIds(p, { scope: { nodeId: "L1" } }), ["I-B"]);
  // Node tak dikenal jatuh ke bawaan (sheet aktif), bukan melempar.
  assert.deepEqual(itemIds(p, { scope: { nodeId: "TIDAK-ADA" } }), ["I-A", "I-T"]);
});

test("tanpa hitung ganda lintas sheet: satuan sama dijumlah sekali", () => {
  const d = buildVolumeDoc(multiProject(), { scope: { sheetIds: ["MN-1", "R2"] } });
  const by = new Map(d.units.map((u) => [u.unit, u.total]));
  approx(by.get("m²")!, 10 + 7);
  approx(by.get("m³")!, 2.5);
  assert.equal(d.totalMixed, true);
  assert.equal(d.total, 0);
  assert.equal(d.groups.flatMap((g) => g.rows).filter((r) => r.kind === "item").length, 3);
});

test("rekonsiliasi 08 vs RAB: tabel aktif dijelaskan, yang cocok ditandai", () => {
  const p = multiProject();
  const d = buildVolumeDoc(p, { scope: { sheetIds: ["MN-1", "R2"] } });
  const rec = reconcileWithRab(p, d);
  const by = new Map(rec.map((r) => [r.itemId, r]));
  const ra = by.get("I-A")!;
  approx(ra.rab, 10);
  approx(ra.detail, 10);
  approx(ra.delta, 0);
  assert.equal(ra.status, "cocok");
  const rt = by.get("I-T")!;
  // A12: RAB kini memakai keluaran tabel aktif (compute.itemVolume), jadi rekonsiliasi cocok.
  approx(rt.rab, 7, 1e-9);
  approx(rt.detail, 7);
  approx(rt.delta, 0);
  assert.equal(rt.status, "cocok");
  assert.ok(rt.note.includes("cocok"), rt.note);
  const rb = by.get("I-B")!;
  approx(rb.rab, 2.5);
  approx(rb.delta, 0);
  assert.equal(rb.status, "cocok");
});

test("G1 08: tabel 12 kolom persis, pita bab, VOLUME sekali per item", () => {
  const d = G1["08"](ctxOf(multiProject()));
  assert.equal(d.sections.length, 1); // bawaan sheet aktif
  const sec = d.sections[0];
  assert.equal(sec.columns.length, 12);
  assert.deepEqual(sec.columns.map((c) => c.label), ["NO", "URAIAN PEKERJAAN", "KET", "PJG", "LBR", "TINGGI", "LUAS/ISI", "JML", "KOEFISIEN", "ISI", "VOLUME", "SAT"]);
  assert.ok(sec.rows.every((r) => r.length === 12), "ada baris bukan 12 kolom");
  // Pita bab hadir (NO + URAIAN, sel lain kosong).
  const band = sec.rows.find((r) => r[0] === "I" && r[1] === "BAB I DINDING");
  assert.ok(band);
  assert.ok(band.slice(2).every((x) => x === ""));
  // Satu baris item per pekerjaan; VOLUME hanya di baris item.
  const withVolume = sec.rows.filter((r) => r[10] !== "");
  assert.equal(withVolume.length, 2, "VOLUME tidak tepat sekali per item");
  const itemA = sec.rows.find((r) => r[0] === "I·1")!;
  assert.equal(itemA[1], "Dinding A");
  assert.equal(itemA[10], 10);
  assert.equal(itemA[11], "m²");
  const detailRows = sec.rows.filter((r) => r[9] !== "");
  assert.equal(detailRows.length, 3); // 1 rincian lama I-A + 2 baris tabel aktif I-T (rincian lama I-T diabaikan)
  assert.ok(!sec.rows.some((r) => r[9] === 100), "rincian lama tabel nonaktif tercetak");
  assert.ok(d.blockers.length === 0 || d.blockers.every((b) => !b.includes("I-T")), d.blockers.join(" | "));
});

test("G1 08 opsi: ringkas lebih pendek; detail-teknis memuat sumber", () => {
  const p = multiProject();
  const len = (r: ReturnType<typeof backupVolumeWith>) => r(ctxOf(p)).sections[0].rows.length;
  const kon = len(backupVolumeWith({}));
  const ring = len(backupVolumeWith({ mode: "ringkas" }));
  assert.ok(ring < kon, `${ring} !< ${kon}`);
  const tek = backupVolumeWith({ mode: "detail-teknis" })(ctxOf(p));
  const flat = tek.sections[0].rows.map((r) => r.map(String).join(" ")).join(" ");
  assert.ok(flat.includes("ID VR-1") || flat.includes("ID VA-1"), "sumber/ID tidak tampil di detail-teknis");
});

test("G1 09: rekap per satuan dan bab tanpa total lintas satuan + rekonsiliasi", () => {
  const d = G1["09"](ctxOf(multiProject()));
  assert.equal(d.sections.length, 3);
  const unitSec = d.sections[0];
  assert.deepEqual(unitSec.columns.map((c) => c.label), ["Satuan", "Jumlah Item", "Total Volume"]);
  const by = new Map(unitSec.rows.map((r) => [String(r[0]), Number(r[2])]));
  approx(by.get("m²")!, 17);
  assert.ok(!by.has("m³"), "sheet nonaktif ikut pada lingkup bawaan");
  const babSec = d.sections[1];
  assert.equal(babSec.rows.length, 1);
  assert.equal(babSec.rows[0][0], "I");
  assert.equal(babSec.rows[0][1], "BAB I DINDING");
  assert.equal(babSec.rows[0][2], "m²");
  approx(Number(babSec.rows[0][3]), 17);
  const recSec = d.sections[2];
  assert.equal(recSec.columns.length, 8);
  const rowT = recSec.rows.find((r) => r[2] === "Plesteran tabel")!;
  // A12: RAB dan dokumen sama-sama memakai keluaran tabel aktif → tidak ada selisih.
  assert.equal(rowT[4], 7);
  assert.equal(rowT[5], 7);
  assert.equal(rowT[6], 0);
  assert.ok(String(rowT[7]).includes("cocok"), String(rowT[7]));
});

test("G1 09 ringkas: hanya baris rekonsiliasi yang tidak cocok", () => {
  const p = multiProject();
  const kon = rekapVolumeWith({ mode: "konvensional" })(ctxOf(p));
  const ring = rekapVolumeWith({ mode: "ringkas" })(ctxOf(p));
  assert.equal(kon.sections.length, 3);
  assert.equal(ring.sections.length, 2); // tanpa rekap bab
  const recKon = kon.sections[2].rows.length;
  // A12: setelah RAB memakai keluaran tabel aktif, semua item cocok → tidak ada baris ringkas.
  assert.equal(recKon, 2);
  assert.equal(ring.sections[1].rows.length, 0);
});

test("aliran cetak mengikuti urutan RAB (pita bab tidak diulang sembarang)", () => {
  const d = buildVolumeDoc(multiProject(), { scope: { sheetIds: ["MN-1", "R2"] } });
  const blocks = flattenVolumeDoc(d);
  const seq = blocks.map((b) => (b.kind === "chapter" ? `#${b.chapter.no}` : `${b.group.itemId}:${b.row.kind}`));
  // Dua sheet, tiap sheet membuka pitanya sendiri sekali.
  assert.deepEqual(seq.filter((x) => x.startsWith("#")), ["#I", "#I"]);
  assert.equal(seq.filter((x) => x === "I-A:item").length, 1);
  assert.equal(seq.filter((x) => x === "I-T:item").length, 1);
  assert.equal(seq.filter((x) => x === "I-B:item").length, 1);
});
