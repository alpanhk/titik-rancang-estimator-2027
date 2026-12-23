// Uji integrasi A12 (P12) — menyambung modul volume P1–P9 ke jalur produksi:
// compute.itemVolume memakai keluaran tabel aktif (A3), revisionGuard menahan
// perubahan volume tertermin, blank sheet multi mewarisi pengaturan/templat,
// save/reopen skema 8 mempertahankan ref, duplikasi meremap referensi, dokumen
// 08/09 sepakat dengan RAB, gerbang final P9, dan registry panel.
// Jalankan dari app/next: node tests/volumeP12/run.mjs tests/volumeP12/1-integrasi.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, ProjectInfo, VolumeTable, WorkItem } from "@/domain/types";
import { compute } from "@/domain/compute";
import { checkRevisionChange } from "@/domain/revisionGuard";
import { addNode, validateMulti } from "@/domain/multiO";
import { itemVolumeSource } from "@/domain/volumeP1";
import { buildVolumeDoc, reconcileWithRab } from "@/domain/volumeP7";
import { validateFinal } from "@/domain/volumeP9";
import { TEMPLATE_K1 } from "@/domain/volumeP5";
import { MAX_SCHEMA, duplicateProject, projectStore, serializeProjectPayload, validateImported } from "@/state/project";
import { PANELS } from "@/registry/meta";
import { PANEL_COMPONENTS } from "@/registry/panels";
import { VolumeRefPanel } from "@/panels/volumeP4";
import { VolumeP5Panel } from "@/panels/volumeP5";
import { VolumeExportPanel } from "@/panels/volumeP8";
import { VolumeValidationPanel } from "@/panels/volumeP9";
import { buildNextComputeRequest } from "@/domain/nextRequest";
import { canonicalTotalsForRevision } from "@/domain/catalogProject";
import { computeViaAdapter, summarizeVersionedSync, summarizeViaVersioned } from "@/adapters/compute";
import { sheetsForScope, scopeSummary } from "@/domain/multiO6model";

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

const info = (name = "Proyek Integrasi Uji"): ProjectInfo => ({
  name, lokasi: "Lampung Selatan", tahun: 2026, pemilik: "Uji", sumberHarga: "Sintetis", acuan: "Uji",
  overhead: 5, profit: 5, ppn: 11, durasi: 20, minggu: 1, luas: 100, lantai: 2,
});
const proj = (items: WorkItem[], extra: Partial<Project> = {}): Project => ({
  id: "P-INT", info: info(), items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
});
const item = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({
  id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m²", ...extra,
});

/** Tabel uji: 10×3,5×1 + 2×1×2 = 35 + 4 = 39. */
const tabelDinding = (): VolumeTable => ({
  id: "VT-1",
  name: "Dinding A-05",
  schema: 1,
  columns: [
    { id: "VC-P", name: "P", type: "number", unit: "m", role: "dimension" },
    { id: "VC-L", name: "L", type: "number", unit: "m", role: "dimension" },
    { id: "VC-N", name: "N", type: "number" },
    { id: "VC-OUT", name: "Volume", type: "formula", role: "output" },
  ],
  rows: [
    { id: "VTR-1", cells: { "VC-P": { raw: "10", value: 10 }, "VC-L": { raw: "3,5", value: 3.5 }, "VC-N": { value: 1 }, "VC-OUT": { raw: "=VC-P*VC-L*VC-N", value: 35 } } },
    { id: "VTR-2", cells: { "VC-P": { value: 2 }, "VC-L": { value: 1 }, "VC-N": { value: 2 }, "VC-OUT": { raw: "=VC-P*VC-L*VC-N", value: 4 } } },
  ],
  outputColumnId: "VC-OUT",
});

// ---------- 1. compute memakai keluaran tabel aktif ----------
test("compute.itemVolume memakai keluaran tabel aktif dan mengabaikan rincian lama/qty", () => {
  const p = proj([
    item("WI-1", {
      qty: 999,
      vol: [{ id: "VR-LAMA", ket: "rincian lama", kind: "n", n: 999 }],
      volTables: [tabelDinding()],
      activeVolTableId: "VT-1",
    }),
  ]);
  const row = compute(p).byId.get("WI-1");
  assert.equal(row?.volume, 39);
  // Sumber model P1 dan RAB kini sepakat untuk item bertabel.
  assert.equal(row?.volume, itemVolumeSource(p.items[0]).value);
});

test("compute menilai ulang rumus A3, bukan memakai cache basi sel keluaran", () => {
  const t = tabelDinding();
  t.rows[0].cells["VC-OUT"] = { raw: "=VC-P*VC-L*VC-N", value: 1 }; // cache sengaja salah
  const p = proj([item("WI-1", { volTables: [t], activeVolTableId: "VT-1" })]);
  assert.equal(compute(p).byId.get("WI-1")?.volume, 39); // 35 + 4, bukan 1 + 4
});

test("tanpa kolom keluaran, compute kembali ke perilaku lama (rincian lalu qty)", () => {
  const t = tabelDinding();
  delete t.outputColumnId;
  const p = proj([
    item("WI-1", { volTables: [t], activeVolTableId: "VT-1", vol: [{ id: "VR-1", ket: "lama", kind: "pl", n: 1, p: 10, l: 3.5 }] }),
    item("WI-2", { qty: 5 }),
  ]);
  assert.equal(compute(p).byId.get("WI-1")?.volume, 35);
  assert.equal(compute(p).byId.get("WI-2")?.volume, 5);
});

test("compute menyelesaikan referensi berantai P4 (dinding 25,82 → plesteran 2 sisi 51,64)", () => {
  const p = proj([
    item("WI-1", { unit: "m²", vol: [
      { id: "VR-1", ket: "Dinding bersih", kind: "pl", n: 1, p: 10, l: 3.5 },
      { id: "VR-2", ket: "Dikurangi pintu", kind: "pl", n: -2, p: 0.9, l: 2.1 },
      { id: "VR-3", ket: "Dikurangi jendela", kind: "pl", n: -3, p: 1.5, l: 1.2 },
    ] }),
    item("WI-2", { unit: "m²", vol: [{ id: "VR-4", ket: "Plesteran 2 sisi", kind: "n", n: 1, ref: { kind: "item", id: "WI-1", factor: 2 } }] }),
  ]);
  const c = compute(p);
  approx(c.byId.get("WI-1")?.volume ?? NaN, 25.82);
  approx(c.byId.get("WI-2")?.volume ?? NaN, 51.64);
  // Dokumen 08/09 memakai resolusi yang sama: subtotal item = jumlah rincian.
  const doc = buildVolumeDoc(p, {});
  const g = doc.groups.find((x) => x.itemId === "WI-2");
  assert.ok(g);
  approx(g.total, 51.64);
  const detailSum = g.rows.filter((r) => r.kind === "detail").reduce((s, r) => s + (r.isi ?? 0), 0);
  approx(detailSum, 51.64);
});

// ---------- 2. revision guard ----------
test("revisionGuard menahan perubahan volTables/activeVolTableId pada aktivitas tertermin; meta tidak", () => {
  const before = proj(
    [
      { id: "AKT", level: 0, type: "group", name: "Aktivitas tertermin" },
      item("WI-1", { level: 1, volTables: [tabelDinding()], activeVolTableId: "VT-1" }),
    ],
    { commercial: { terms: [{ id: "T1", name: "Termin 1", week: 1, gross: 100, retention: 0, downPayment: 0, previous: 0, net: 100, basis: { AKT: { pct: 10, amount: 10 } } }] } },
  );
  const ubahTabel: Project = {
    ...before,
    items: before.items.map((it) => (it.id === "WI-1" ? { ...it, volTables: [{ ...tabelDinding(), name: "Berubah" }] } : it)),
  };
  const v = checkRevisionChange(before, ubahTabel);
  assert.equal(v.ok, false);
  assert.match(v.reasons.join(" "), /WI-1|Pekerjaan WI-1/);

  const ubahMeta: Project = {
    ...before,
    items: before.items.map((it) => (it.id === "WI-1" ? { ...it, meta: { lantai: "2", catatan: "ganti lantai" } } : it)),
  };
  assert.equal(checkRevisionChange(before, ubahMeta).ok, true);
});

// ---------- 3. sheet multi baru ----------
test("sheet RAB baru mewarisi pengaturan volume dan templat dari root", () => {
  const p = proj([], {
    multiRab: { version: 1, activeId: "R1", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "RAB 1" }], sheets: {} },
    volume: { unit: "cm", dec: 3 },
    volumeTemplates: [TEMPLATE_K1],
  });
  const p2 = addNode(p, { id: "R2", parentId: null, kind: "rab", name: "RAB 2" });
  assert.deepEqual(p2.multiRab?.sheets.R2.volume, { unit: "cm", dec: 3 });
  assert.equal(p2.multiRab?.sheets.R2.volumeTemplates?.[0]?.id, TEMPLATE_K1.id);
  assert.deepEqual(validateMulti(p2), []);
});

// ---------- 4. save/reopen skema 8 ----------
test("save/reopen skema 8 mempertahankan tabel, ref dan refIds; skema masa depan ditolak", () => {
  const t = tabelDinding();
  t.columns.push({ id: "VC-REF", name: "Ref", type: "reference", ref: { kind: "row", id: "VR-1" } });
  t.rows = t.rows.map((r) => ({ ...r, cells: { ...r.cells, "VC-REF": { value: 25.82, refIds: ["VR-1"] } } }));
  const p = proj([
    item("WI-1", {
      vol: [{ id: "VR-1", ket: "manual", kind: "pl", n: 1, p: 2, l: 3, ref: { kind: "item", id: "WI-2", factor: 2, op: "kurang" } }],
      volTables: [t],
      activeVolTableId: "VT-1",
    }),
    item("WI-2", { qty: 5 }),
  ]);
  const wire = JSON.parse(serializeProjectPayload(p)) as { schema: number };
  assert.equal(wire.schema, 8);
  const v = validateImported(wire);
  assert.ok(typeof v !== "string");
  const back = v.project;
  assert.equal(back.items[0].volTables?.[0].id, "VT-1");
  assert.deepEqual(back.items[0].volTables?.[0].columns.find((c) => c.id === "VC-REF")?.ref, { kind: "row", id: "VR-1" });
  assert.deepEqual(back.items[0].volTables?.[0].rows[0].cells["VC-REF"].refIds, ["VR-1"]);
  assert.deepEqual(back.items[0].vol?.[0].ref, { kind: "item", id: "WI-2", factor: 2, op: "kurang" });

  const future = { ...(wire as Record<string, unknown>), schema: MAX_SCHEMA + 1 };
  assert.match(String(validateImported(future)), /lebih baru/);
});

test("impor memberi peringatan referensi karena target hilang (bukan menolak draf)", () => {
  const p = proj([
    item("WI-1", { vol: [{ id: "VR-1", ket: "x", kind: "n", n: 1, ref: { kind: "row", id: "TIDAK-ADA", itemId: "WI-9" } }] }),
  ]);
  const wire = JSON.parse(serializeProjectPayload(p));
  const v = validateImported(wire);
  assert.ok(typeof v !== "string", String(v));
  assert.ok(v.warnings.some((w) => w.includes("VOL-REF-TARGET") || w.includes("TIDAK-ADA")), v.warnings.join(" | "));
});

// ---------- 5. duplikasi meremap referensi ----------
test("duplikasi proyek meremap referensi dalam sheet dan menjaga target lintas sheet", () => {
  const prev = projectStore.get();
  try {
    const root = proj([
      item("WI-1", { vol: [{ id: "VR-1", ket: "sumber", kind: "pl", n: 1, p: 2, l: 3 }] }),
      item("WI-2", {
        vol: [
          { id: "VR-2", ket: "sesama sheet", kind: "n", n: 1, ref: { kind: "row", id: "VR-1", itemId: "WI-1" } },
          { id: "VR-3", ket: "lintas sheet", kind: "n", n: 1, ref: { kind: "row", id: "VR-B", itemId: "WI-B", sheetId: "R2" } },
        ],
        volTables: [{
          ...tabelDinding(),
          columns: [...tabelDinding().columns, { id: "VC-REF", name: "Ref", type: "reference" }],
          rows: [{ id: "VTR-1", cells: { "VC-REF": { value: 1, refIds: ["VR-1", "VR-B"] } } }],
        }],
        activeVolTableId: "VT-1",
      }),
    ]);
    const sheet2 = proj([item("WI-B", { vol: [{ id: "VR-B", ket: "target", kind: "pl", n: 1, p: 1, l: 1 }] })]);
    const multi: Project = {
      ...root,
      multiRab: { version: 1, activeId: "R1", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "R1" }, { id: "R2", parentId: null, kind: "rab", name: "R2" }], sheets: { R2: sheet2 } },
    };
    projectStore.set({ projects: { "P-INT": multi }, order: ["P-INT"], activeId: "P-INT", undo: [], redo: [], dirty: {}, savedAt: {}, log: [] });
    const nid = duplicateProject("P-INT");
    assert.ok(nid);
    const np = projectStore.get().projects[nid as string];
    const wi2 = np.items.find((x) => x.id.endsWith("WI-2"));
    assert.ok(wi2);
    const sesama = wi2.vol?.[0].ref;
    assert.equal(sesama?.id, `${nid}-WI-1-v1`);
    assert.equal(sesama?.itemId, `${nid}-WI-1`);
    const lintas = wi2.vol?.[1].ref;
    assert.equal(lintas?.id, "VR-B");
    assert.equal(lintas?.itemId, "WI-B");
    assert.equal(lintas?.sheetId, "R2");
    // ID kolom/baris tabel ikut dikloning P1 (<tabel baru>-<id lama>), jadi cari lewat nama.
    const refCol = wi2.volTables?.[0].columns.find((c) => c.name === "Ref");
    assert.ok(refCol);
    assert.deepEqual(wi2.volTables?.[0].rows[0].cells[refCol.id].refIds, [`${nid}-WI-1-v1`, "VR-B"]);
  } finally {
    projectStore.set(prev);
  }
});

// ---------- 6. dokumen 08/09 sepakat dengan RAB ----------
test("dokumen 08/09 dan RAB sepakat setelah compute memakai tabel aktif", () => {
  const p = proj([item("WI-1", { volTables: [tabelDinding()], activeVolTableId: "VT-1" })]);
  const doc = buildVolumeDoc(p, {});
  const rec = reconcileWithRab(p, doc).find((x) => x.itemId === "WI-1");
  assert.ok(rec);
  assert.equal(rec.status, "cocok");
  approx(rec.rab, 39);
  approx(rec.detail, 39);
  approx(rec.delta, 0);
});

test("multi-sheet: dokumen lingkup semua menghitung tiap sheet sekali dan rekonsiliasi cocok", () => {
  const root = proj([item("WI-A", { volTables: [tabelDinding()], activeVolTableId: "VT-1" })]);
  const r2 = proj([item("WI-B", { volTables: [{ ...tabelDinding(), id: "VT-2" }], activeVolTableId: "VT-2" })]);
  const multi: Project = {
    ...root,
    multiRab: { version: 1, activeId: "R1", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "R1" }, { id: "R2", parentId: null, kind: "rab", name: "R2" }], sheets: { R2: r2 } },
  };
  const doc = buildVolumeDoc(multi, { scope: { sheetIds: ["R1", "R2", "R1"] } });
  assert.equal(doc.groups.length, 2); // sheet aktif tidak dobel
  const rec = reconcileWithRab(multi, doc);
  assert.ok(rec.every((r) => r.status === "cocok"), rec.map((r) => `${r.itemId}:${r.status}`).join(","));
});

// ---------- 7. gerbang final ----------
test("gerbang final: proyek bersih lolos, referensi putus menahan final", () => {
  assert.equal(validateFinal(proj([])).blocked, false);
  const broken = proj([
    item("WI-1", { vol: [{ id: "VR-1", ket: "x", kind: "n", n: 1, ref: { kind: "row", id: "TIDAK-ADA", itemId: "WI-9" } }] }),
  ]);
  const v = validateFinal(broken);
  assert.equal(v.blocked, true);
  assert.ok(v.reasons.length > 0);
});

// ---------- 8. harga tidak mengubah volume ----------
test("harga HSD terhubung tidak mengubah volume manual", () => {
  const base = proj([
    item("WI-1", {
      unit: "m³", qty: 4.32,
      vol: [{ id: "VR-1", ket: "K1", kind: "plt", n: 12, p: 0.3, l: 0.3, t: 4 }],
    }),
  ], { priceOv: { "RES-1": 1000 } });
  const changed: Project = { ...base, priceOv: { "RES-1": 2500 } };
  approx(compute(changed).byId.get("WI-1")?.volume ?? NaN, compute(base).byId.get("WI-1")?.volume ?? NaN);
});

// ---------- 9. registry panel ----------
test("registry pusat memuat panel volume P4/P5/P8/P9", () => {
  assert.equal(PANEL_COMPONENTS["tool.volp5"], VolumeP5Panel);
  assert.equal(PANEL_COMPONENTS["tool.volref"], VolumeRefPanel);
  assert.equal(PANEL_COMPONENTS["tool.volexport"], VolumeExportPanel);
  assert.equal(PANEL_COMPONENTS["tool.volaudit"], VolumeValidationPanel);
  for (const id of ["tool.volp5", "tool.volref", "tool.volexport", "tool.volaudit"])
    assert.ok(PANELS.some((x) => x.id === id), `panel ${id} tidak terdaftar`);
});

// ---------- 10. UAT03-VOLUME: revisi kini, bukan cache; tak sah bukan final ----------

/** Tabel aktif Volume = P × Ref(sumber); cache ref/output sengaja basi. */
const proyekTabelRef = (sumberN = 9, cacheRef = 5): Project => proj([
  item("WI-S", { price: 1000, vol: [{ id: "VR-S", ket: "sumber", kind: "n", n: sumberN }] }),
  item("WI-T", {
    price: 1000,
    qty: 2,
    vol: [{ id: "VR-M", ket: "manual lama", kind: "n", n: 2 }],
    volTables: [{
      id: "VT-R", name: "Ref", schema: 1,
      columns: [
        { id: "VC-P", name: "P", type: "number", unit: "m", role: "dimension" },
        { id: "VC-REF", name: "Ref", type: "reference", ref: { kind: "row", id: "VR-S", itemId: "WI-S" } },
        { id: "VC-OUT", name: "Volume", type: "formula", role: "output" },
      ],
      rows: [{
        id: "VTR-R",
        cells: {
          "VC-P": { raw: "1", value: 1 },
          "VC-REF": { value: cacheRef, refIds: ["VR-S"] },
          "VC-OUT": { raw: "=VC-P*VC-REF", value: 999 },
        },
      }],
      outputColumnId: "VC-OUT",
    }],
    activeVolTableId: "VT-R",
  }),
]);

test("UAT03 compute: parameter sumber berubah tanpa F2 — tabel aktif 9, manual 2 riwayat", () => {
  const p = proyekTabelRef(9, 5);
  // Basi = 5 (cache ref), gabungan = 11, manual saja = 2. Yang sah: 9.
  assert.equal(compute(p).byId.get("WI-T")?.volume, 9);
  const totals = canonicalTotalsForRevision(p);
  assert.equal(totals?.byId.get("WI-T")?.qty, 9, "jalur kanonis membaca tabel revisi yang sama");
});

test("UAT03 dimensi tabel: kosong wajib menahan total; nol eksplisit menghasilkan 0", () => {
  const tKosong = tabelDinding();
  delete tKosong.rows[1].cells["VC-P"];
  const pKosong = proj([item("WI-1", { volTables: [tKosong], activeVolTableId: "VT-1" })]);
  assert.ok(Number.isNaN(compute(pKosong).byId.get("WI-1")?.volume), "total sebagian 35 tidak diterbitkan");

  const tNol = tabelDinding();
  tNol.rows = [{
    id: "VTR-Z",
    cells: {
      "VC-P": { raw: "0", value: 0 },
      "VC-L": { raw: "3", value: 3 },
      "VC-N": { value: 1 },
      "VC-OUT": { raw: "=VC-P*VC-L*VC-N", value: 999 },
    },
  }];
  const pNol = proj([item("WI-1", { volTables: [tNol], activeVolTableId: "VT-1" })]);
  assert.equal(compute(pNol).byId.get("WI-1")?.volume, 0, "nol eksplisit bukan kosong");
});

/** Campuran baris valid (6) dan tak sah (dimensi L kosong). */
const proyekCampur = (): Project => proj([item("WI-M", {
  price: 1000,
  vol: [
    { id: "VR-OK", ket: "valid", kind: "pl", n: 1, p: 2, l: 3 },
    { id: "VR-BAD", ket: "dimensi kurang", kind: "pl", n: 1, p: 2 },
  ],
})]);

test("UAT03 campuran valid/tak valid: builder menandai error; total kanonis tidak diterbitkan", () => {
  const p = proyekCampur();
  const { builderIssues } = buildNextComputeRequest(p, { master: null });
  assert.ok(
    builderIssues.some((i) => i.sev === "error" && i.code === "volume-row-invalid" && /VR-BAD/.test(i.msg)),
    JSON.stringify(builderIssues),
  );
  assert.equal(canonicalTotalsForRevision(p), null, "total parsial 6 tidak boleh tampil sebagai kanonis");
  const sync = summarizeVersionedSync(p, { master: null });
  assert.equal(sync.status, "rejected");
  assert.ok(!("summary" in sync), "ringkasan parsial tidak diterbitkan");
});

test("UAT03 desktop: invoke sukses pun rejected bila builderIssues error (bukan total final)", async () => {
  const p = proyekCampur();
  const calls: string[] = [];
  const canned = {
    ok: true, schemaVersion: 1, masterId: "MOCK", factorAppliedInCompute: 1,
    rows: [{ id: "WI-M", path: "1", type: "item", qty: 6, hsp: 1000, componentDirect: 6000, amount: 6000, lines: [], issues: [] }],
    direct: 6000, componentDirect: 6000, markupAmount: 0, subtotal: 6000,
    ppnExcluded: 0, taxBase: 6000, taxAmount: 0, totalBeforeRounding: 6000, roundingApplied: 0, total: 6000,
    resourceNeeds: [], issues: [],
  };
  const invoke = async (cmd: string): Promise<unknown> => { calls.push(cmd); return canned; };
  const out = await computeViaAdapter(p, { mode: "desktop", master: null, invoke: invoke as never });
  assert.equal(out.status, "rejected", JSON.stringify(out.status));
  assert.ok(out.builderIssues?.some((i) => i.sev === "error" && i.code === "volume-row-invalid"));
  if (out.status === "rejected") {
    assert.equal(out.response.ok, false);
    assert.ok(!("total" in out.response), "respons sukses parsial tidak diteruskan sebagai final");
  }
  const sum = await summarizeViaVersioned(p, { mode: "desktop", master: null, invoke: invoke as never });
  assert.equal(sum.status, "rejected");
  assert.ok(!("summary" in sum), "ringkasan desktop parsial tidak diterbitkan");
  assert.ok(calls.length >= 2 && calls.every((c) => c === "next_compute"), JSON.stringify(calls));
});

test("UAT03 gabungan Multi-RAB: sheet tak sah unavailable, tidak terhitung final", () => {
  const root = proj([item("WI-A", { price: 1000, volTables: [tabelDinding()], activeVolTableId: "VT-1" })]);
  const buruk = proj([item("WI-B", { price: 1000, vol: [{ id: "VR-BAD", ket: "x", kind: "pl", n: 1, p: 2 }] })]);
  const multi: Project = {
    ...root,
    multiRab: { version: 1, activeId: "R1", nodes: [{ id: "R1", parentId: null, kind: "rab", name: "R1" }, { id: "R2", parentId: null, kind: "rab", name: "R2" }], sheets: { R2: buruk } },
  };
  const sum = scopeSummary(sheetsForScope(multi, "semua"));
  assert.equal(sum.sheets, 2);
  assert.equal(sum.unavailable, 1, "sheet dengan volume tak sah ditandai, bukan diam-diam menjadi total gabungan");
  assert.equal(sum.counted, 1);
});
