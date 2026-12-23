// Uji A1 (P1) — model & identitas volume: metadata warisan, konteks Multi-RAB,
// identitas stabil terpisah nomor cetak, normalisasi referensi/templat, validasi.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP1/1-model.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute } from "@/domain/compute";
import { addNode, enableMulti, replaceSheet, switchSheet } from "@/domain/multiO";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";
import {
  VOLUME_MAX_META_LEN,
  cleanItemMeta,
  collectVolumeIds,
  inheritedItemMeta,
  inheritedItemMetaWithSources,
  mergeItemMeta,
  newVolumeId,
  normalizeItemMeta,
  normalizeVolRef,
  normalizeVolumeSettings,
  normalizeVolumeTemplates,
  printNumberOf,
  sheetViews,
  validateVolumeProject,
  volumeContextOf,
  volumeIdentityOf,
  withItemMeta,
} from "@/domain/volumeP1";

const info = (name = "Proyek Volume"): ProjectInfo => ({
  name, lokasi: "Lampung", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "",
  overhead: 0, profit: 0, ppn: 11, durasi: 10, minggu: 0, luas: 0, lantai: 3,
});

const wi = (id: string, level = 0, type: "group" | "item" = "item", extra: Partial<WorkItem> = {}): WorkItem => ({
  id, level, type, name: `Pekerjaan ${id}`, unit: "m²",
  ...(type === "item" ? { qty: 1, price: 1000 } : {}),
  ...extra,
});

function proj(items: WorkItem[] = [], extra: Partial<Project> = {}): Project {
  return { id: "P-VOL", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra };
}

/** Multi: MN-1 (aktif) → L1 (area 3604) → G1 → R2 (aktif setelah switch). */
function buildMulti(): Project {
  let p = enableMulti(proj([wi("BAB0", 0, "group"), wi("i0", 1)]), "RAB Utama");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "3604" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Simulasi A" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "MEP" });
  p = replaceSheet(p, "R2", {
    ...proj([
      wi("BAB2", 0, "group", { meta: { lantai: "2", zona: "B" } }),
      wi("i2", 1, "item", { meta: { grid: "A-3", gambar: "E-05", revisi: "1" } }),
    ]),
    id: p.id,
    info: p.info,
  });
  return switchSheet(p, "R2");
}

// ---------- metadata ----------

test("metadata: normalisasi menolak medan rusak eksplisit, bukan membuang diam-diam", () => {
  assert.deepEqual(normalizeItemMeta({ lantai: " 3 ", zona: "", grid: "A-1" }), { lantai: "3", grid: "A-1" });
  assert.deepEqual(normalizeItemMeta(undefined), {});
  for (const [raw, re] of [
    [{ lantai: 3 }, /lantai bukan teks/],
    [{ tingkat: "3" }, /tak dikenal/],
    [{ zona: "x".repeat(VOLUME_MAX_META_LEN + 1) }, /melebihi/],
    [{ catatan: "a\u0000b" }, /NUL/],
    ["bukan-objek", /bukan objek/],
    [[], /bukan objek/],
  ] as const) {
    const r = normalizeItemMeta(raw);
    assert.equal(typeof r, "string");
    assert.match(r as string, re);
  }
  assert.deepEqual(cleanItemMeta({ lantai: " ", zona: "A", grid: 3 as unknown as string }), { zona: "A" });
  assert.deepEqual(mergeItemMeta({ lantai: "1", zona: "A" }, { zona: "B" }), { lantai: "1", zona: "B" });
});

test("metadata warisan: bab → sub → item menimpa per medan dan sumber tercatat", () => {
  const items: WorkItem[] = [
    wi("bab", 0, "group", { meta: { lantai: "3", zona: "A" } }),
    wi("sub", 1, "group", { meta: { zona: "B", grid: "C-2" } }),
    wi("it", 2, "item", { meta: { revisi: "2" } }),
    wi("lain", 1, "item"),
  ];
  const { meta, sources } = inheritedItemMetaWithSources(items, "it");
  assert.deepEqual(meta, { lantai: "3", zona: "B", grid: "C-2", revisi: "2" });
  assert.equal(sources.lantai, "bab");
  assert.equal(sources.zona, "sub");
  assert.equal(sources.revisi, "it");
  // item saudara tidak mewarisi sub yang bukan leluhurnya
  assert.deepEqual(inheritedItemMeta(items, "lain"), { lantai: "3", zona: "A" });
  // metadata kosong dihapus dari salinan
  const without = withItemMeta(items[0], { lantai: " ", zona: "" });
  assert.equal("meta" in without, false);
});

// ---------- konteks & identitas ----------

test("konteks Multi-RAB: lokasi/gedung/sheet diwarisi, area & kunci efektif ikut", () => {
  const p = buildMulti();
  const ctx = volumeContextOf(p, "i2");
  assert.ok(ctx);
  assert.equal(ctx.lokasi?.id, "L1");
  assert.equal(ctx.lokasi?.area, "3604");
  assert.equal(ctx.gedung?.id, "G1");
  assert.equal(ctx.sheet.id, "R2");
  assert.equal(ctx.sheet.name, "MEP");
  assert.equal(ctx.bab?.id, "BAB2");
  assert.deepEqual(ctx.meta, { lantai: "2", zona: "B", grid: "A-3", gambar: "E-05", revisi: "1" });
  assert.equal(ctx.metaSources.grid, "i2");
  // sheet lain dipilih eksplisit saat tidak aktif
  const other = volumeContextOf(p, "i0", { sheetId: "MN-1" });
  assert.ok(other);
  assert.equal(other.sheet.id, "MN-1");
  assert.equal(other.lokasi, undefined);
  // pekerjaan grup bukan item → null; id tak dikenal → null
  assert.equal(volumeContextOf(p, "BAB2"), null);
  assert.equal(volumeContextOf(p, "TIDAK-ADA"), null);
  // proyek tunggal: tanpa lokasi/gedung, metadata tetap diwarisi
  const single = proj([wi("b", 0, "group", { meta: { lantai: "1" } }), wi("i", 1)]);
  const sc = volumeContextOf(single, "i");
  assert.ok(sc);
  assert.equal(sc.lokasi, undefined);
  assert.equal(sc.gedung, undefined);
  assert.equal(sc.sheet.id, "P-VOL");
  assert.deepEqual(sc.meta, { lantai: "1" });
});

test("identitas stabil terpisah nomor cetak: id tidak berubah, nomor dihitung dari posisi", () => {
  const p = proj([
    wi("g1", 0, "group", { name: "BAB I" }),
    wi("a", 1),
    wi("b", 1),
  ]);
  const rowB = compute(p).byId.get("b");
  assert.ok(rowB);
  assert.equal(printNumberOf(p, "b"), rowB.path);
  const idB = volumeIdentityOf(p, "b");
  assert.ok(idB);
  assert.equal(idB.kind, "item");
  assert.equal(idB.id, "b");
  assert.notEqual(idB.printNo, "b");
  assert.equal(volumeIdentityOf(p, "g1")?.kind, "bab");
  assert.equal(volumeIdentityOf(p, p.id)?.kind, "project");
  // menambah baris sebelumnya mengubah NOMOR b tetapi TIDAK id
  const p2 = proj([wi("g1", 0, "group", { name: "BAB I" }), wi("z", 1), wi("a", 1), wi("b", 1)]);
  assert.notEqual(printNumberOf(p2, "b"), printNumberOf(p, "b"));
  assert.equal(volumeIdentityOf(p2, "b")?.id, "b");
  // rincian
  const withRow = proj([wi("it", 0, "item", { vol: [{ id: "v1", ket: "baris", kind: "n", n: 1 }] })]);
  const ident = volumeIdentityOf(withRow, "v1");
  assert.equal(ident?.kind, "rincian");
  assert.equal(ident?.itemId, "it");
});

test("indeks identitas: id sama antar sheet sah (lingkup terpisah), id baru selalu unik", () => {
  const p = buildMulti();
  const idx = collectVolumeIds(p);
  const kinds = new Set(idx.entries.map((e) => e.kind));
  for (const k of ["project", "lokasi", "gedung", "sheet", "bab", "item"]) assert.ok(kinds.has(k as never), k);
  const taken = new Set(idx.entries.map((e) => e.id));
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const id = newVolumeId("rincian", taken);
    assert.equal(taken.has(id), false);
    assert.equal(seen.has(id), false);
    seen.add(id);
    taken.add(id);
  }
  assert.match(newVolumeId("item"), /^WI-/);
  assert.match(newVolumeId("sheet"), /^SHT-/);
});

// ---------- normalisasi referensi, pengaturan, templat ----------

test("referensi rincian: bentuk sah dinormalkan, bentuk rusak ditolak", () => {
  assert.deepEqual(normalizeVolRef({ kind: "row", id: "v1" }), { kind: "row", id: "v1" });
  assert.deepEqual(normalizeVolRef({ kind: "item", id: "i1", factor: 2, op: "kurang", sheetId: "R2" }), {
    kind: "item", id: "i1", factor: 2, op: "kurang", sheetId: "R2",
  });
  for (const [raw, re] of [
    [null, /bukan objek/],
    [{ kind: "x", id: "a" }, /jenis referensi/],
    [{ kind: "row", id: "" }, /id referensi/],
    [{ kind: "row", id: "a", factor: 0 }, /faktor/],
    [{ kind: "row", id: "a", factor: -1 }, /faktor/],
    [{ kind: "row", id: "a", op: "kali" }, /operasi/],
    [{ kind: "row", id: "a", lain: 1 }, /tak dikenal/],
    [{ kind: "row", id: "a", itemId: 3 }, /itemId/],
  ] as const) {
    const r = normalizeVolRef(raw);
    assert.equal(typeof r, "string", JSON.stringify(raw));
    assert.match(r as string, re);
  }
});

test("pengaturan volume & templat: contoh K1 sah, penyimpangan ditolak", () => {
  assert.deepEqual(normalizeVolumeSettings({ unit: "cm", dec: 3 }), { unit: "cm", dec: 3 });
  assert.equal(typeof normalizeVolumeSettings({ unit: "km" }), "string");
  assert.equal(typeof normalizeVolumeSettings({ dec: 7 }), "string");
  assert.equal(typeof normalizeVolumeSettings({ dec: 1.5 }), "string");
  assert.equal(typeof normalizeVolumeSettings({ lain: 1 }), "string");
  assert.equal(typeof normalizeVolumeSettings({ unit: "x", dec: -1 }), "string");

  const k1 = {
    id: "TPL-K1", name: "Kolom K1", group: "struktur",
    inputs: [
      { key: "b", label: "Lebar", unit: "m", default: 0.3 },
      { key: "h", label: "Tinggi", unit: "m", default: 0.3 },
      { key: "L", label: "Panjang", unit: "m", default: 4 },
      { key: "n", label: "Jumlah", unit: "buah", default: 12 },
    ],
    outputs: [
      { name: "Beton K1", unit: "m³", expr: "b*h*L*n", kind: "plt" },
      { name: "Bekisting K1", unit: "m²", expr: "2*(b+h)*L*n", kind: "keliling" },
      { name: "Besi K1 (estimasi)", unit: "kg", expr: "b*h*L*n", kind: "faktor", ratio: 150, ratioUnit: "kg/m³", estimate: true },
    ],
  };
  const ok = normalizeVolumeTemplates([k1]);
  assert.ok(Array.isArray(ok));
  assert.equal((ok as { id: string }[])[0].id, "TPL-K1");
  assert.deepEqual(normalizeVolumeTemplates(undefined), []);
  const bad = (mut: (t: typeof k1) => void, re: RegExp) => {
    const t = JSON.parse(JSON.stringify(k1)) as typeof k1;
    mut(t);
    const r = normalizeVolumeTemplates([t]);
    assert.equal(typeof r, "string", re.source);
    assert.match(r as string, re);
  };
  bad((t) => { t.outputs[0].expr = ""; }, /ekspresi/);
  bad((t) => { t.outputs[0].ratio = -1; }, /rasio/);
  bad((t) => { t.outputs[0].kind = "salah" as never; }, /jenis rincian/);
  bad((t) => { t.inputs[0].key = "1x"; }, /kunci masukan/);
  bad((t) => { t.inputs.push({ ...t.inputs[0] }); }, /ganda/);
  bad((t) => { t.id = " "; }, /id templat/);
  assert.equal(typeof normalizeVolumeTemplates([k1, k1]), "string");
  assert.equal(typeof normalizeVolumeTemplates("bukan"), "string");
});

// ---------- validasi menyeluruh ----------

test("validasi volume: proyek bersih tanpa masalah; rusak = error, draf bermasalah = warn", () => {
  const clean = proj([wi("i1", 0, "item", { vol: [{ id: "v1", ket: "", kind: "pl", n: 1, p: 2, l: 3 }] })]);
  assert.deepEqual(validateVolumeProject(clean), []);

  const badMeta = proj([wi("i1", 0, "item", { meta: { lantai: 2 as unknown as string } })]);
  assert.ok(validateVolumeProject(badMeta).some((i) => i.sev === "error" && i.code === "VOL-META"));

  const badRow = proj([wi("i1", 0, "item", { vol: [
    { id: "v1", ket: "", kind: "pl", n: 1, unit: "km" as never },
    { id: "v1", ket: "ganda", kind: "n", n: 1, dec: 9 },
  ] })]);
  const issues = validateVolumeProject(badRow);
  assert.ok(issues.some((i) => i.sev === "error" && i.code === "VOL-UNIT"));
  assert.ok(issues.some((i) => i.sev === "error" && i.code === "VOL-DEC"));
  assert.ok(issues.some((i) => i.sev === "warn" && i.code === "VOL-ROW-DUP"));

  const refs = proj([
    wi("a", 0, "item", { unit: "m²", vol: [{ id: "va", ket: "", kind: "n", n: 1, ref: { kind: "row", id: "vb" } }] }),
    wi("b", 0, "item", { unit: "m³", vol: [{ id: "vb", ket: "", kind: "n", n: 1, ref: { kind: "row", id: "va" } }] }),
    wi("c", 0, "item", { unit: "m", vol: [{ id: "vc", ket: "", kind: "n", n: 1, ref: { kind: "item", id: "HILANG" } }] }),
  ]);
  const rIssues = validateVolumeProject(refs);
  assert.ok(rIssues.some((i) => i.code === "VOL-REF-CYCLE"), JSON.stringify(rIssues));
  assert.ok(rIssues.some((i) => i.code === "VOL-REF-TARGET"));
  assert.ok(rIssues.some((i) => i.code === "VOL-REF-UNIT"));
  assert.ok(rIssues.every((i) => i.sev === "warn"));

  const badTpl = proj([], { volumeTemplates: [{ id: "T", name: "x", group: "", inputs: [], outputs: [] }] });
  assert.ok(validateVolumeProject(badTpl).some((i) => i.sev === "error" && i.code === "VOL-TEMPLATE"));
});

test("sheetViews: urut pohon dan sheet aktif tidak dobel", () => {
  const p = buildMulti();
  const views = sheetViews(p);
  assert.equal(views.length, 2);
  assert.equal(views.filter((v) => v.sheetId === "R2").length, 1);
  assert.equal(views.find((v) => v.sheetId === "R2")?.project.id, p.id);
  // semua sheet berbagi identitas kontainer
  assert.ok(views.every((v) => v.project.id === p.id));
});
