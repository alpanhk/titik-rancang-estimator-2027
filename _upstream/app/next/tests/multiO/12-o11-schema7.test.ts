// O11 (A12): skema 7 di jalur desktop TS tetap utuh.
// Membuktikan: SEMUA sheet tersimpan lalu dipulihkan tepat, skema masa depan tetap
// ditolak, berkas rusak ditolak utuh tanpa memutasi masukan, dan kegagalan tulis
// tidak mengklaim berhasil / tidak menghapus dirty. Data sintetis.
import test from "node:test";
import assert from "node:assert/strict";
import { emptyProject } from "../../src/data/sample";
import { addNode, enableMulti, replaceSheet } from "../../src/domain/multiO";
import { readProjectFile, sha256Hex } from "../../src/adapters/desktop";
import { convertNextJsonCopy } from "../../src/adapters/n4JsonConverter";
import {
  MAX_SCHEMA, desktopSaveStore, getProject, projectStore, saveProjectDesktop, serializeProjectPayload, validateImported,
} from "../../src/state/project";
import type { Project, SnapshotProyek, WorkItem } from "../../src/domain/types";

const item = (id: string, extra: Partial<WorkItem> = {}): WorkItem => ({
  id, level: 0, type: "item", name: `Pekerjaan ${id}`, unit: "m3", qty: 2, price: 1000, ...extra,
});

const PIN: SnapshotProyek = {
  datasetId: "DS-UJI", versiDatasetDipin: "UJI-1", priceBookId: "SMG-2026-S1", faktorSaatPin: 1,
  schemaVersion: "1",
  hargaEfektif: [{
    resourceId: "TRDB:1801:tenaga:3939", datasetId: "DS-UJI", versiDataset: "UJI-1", satuan: "OH",
    hargaDasarSaatPin: 1000, faktorSaatPin: 1, hargaEfektif: 1000, statusVerifikasiSaatPin: "uji",
  }],
  dikunciPada: "2026-12-19T00:00:00.000Z", hashSnapshot: "pin-uji",
};

function sheet(id: string, extra: Partial<Project> = {}): Project {
  const p = emptyProject(id, "Proyek O11", "Lampung Selatan", false);
  return {
    ...p,
    info: { ...p.info, schema: 7, overhead: 10, profit: 5, ppn: 11, priceBookId: "SMG-2026-S1" },
    items: [
      { id: "G1", level: 0, type: "group", name: "BAB STRUKTUR" },
      item("I1", { level: 1, ahsp: "AH-UJI", vol: [{ id: "v1", ket: "Dikurangi uji", kind: "p", n: -1, p: 2, l: 1, t: 0.5 }] }),
      item("I2", { level: 1, qtyExpr: "=2*3", priceExpr: "=1000*2" }),
    ],
    notes: { I1: "catatan" },
    sched: { I1: { start: 0, dur: 2 } },
    prog: { I1: 25 },
    act: { I1: 500 },
    priceOv: { "TRDB:1801:tenaga:3939": 155000 },
    customResources: [{ id: "TRDB:1801:tenaga:3939", kind: "upah", name: "Pekerja", unit: "OH", price: 150000 }],
    customAhsp: [{ code: "AH-UJI", name: "Analisa uji", unit: "m3", comps: [["TRDB:1801:tenaga:3939", 0.5]] }],
    priceTraces: [{
      resourceId: "TRDB:1801:tenaga:3939", catalogVersion: "MULTI-HSD/1", unit: "OH",
      effectiveBefore: 150000, effectiveAfter: 155000, origin: "manual", replacedOrigin: "catalog",
      reason: "HSD bersama uji", decidedAt: "2026-12-19T00:00:00.000Z", rowIds: ["I1"],
    }],
    revision: 3,
    ...extra,
  };
}

/** Multi 3 RAB: aktif di root + R2 (dengan pin) dan R3 nonaktif. */
function multiPenuh(): Project {
  let p = sheet("P-O11");
  p = enableMulti(p, "RAB Induk");
  p = addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" });
  p = addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Asrama" });
  p = addNode(p, { id: "R2", parentId: "G1", kind: "rab", name: "Struktur" });
  p = addNode(p, { id: "R3", parentId: "G1", kind: "rab", name: "Arsitektur" });
  p = replaceSheet(p, "R2", sheet("P-O11", { items: [item("S1")], snapshotProyek: PIN }));
  p = replaceSheet(p, "R3", sheet("P-O11", { items: [item("A1", { price: 777 })] }));
  return p;
}

/** Bagian yang wajib pulih PERSIS (id kontainer selalu baru pada impor). */
const inti = (x: Project) => ({
  items: x.items, notes: x.notes, sched: x.sched, prog: x.prog, act: x.act,
  priceOv: x.priceOv, customResources: x.customResources, customAhsp: x.customAhsp,
  priceTraces: x.priceTraces, revision: x.revision, snapshotProyek: x.snapshotProyek,
  overhead: x.info.overhead, profit: x.info.profit, ppn: x.info.ppn, priceBookId: x.info.priceBookId,
});

test("O11 roundtrip: skema 7 menyimpan semua sheet dan memulihkannya tepat", () => {
  const m = multiPenuh();
  const teks = serializeProjectPayload(m);
  const amplop = JSON.parse(teks) as { schema: number; project: Project };
  assert.equal(amplop.schema, 7, "multi wajib skema 7");
  assert.equal(amplop.project.info.schema, 7);
  const v = validateImported(amplop);
  assert.notEqual(typeof v, "string", typeof v === "string" ? v : "");
  const h = (v as { project: Project }).project;
  assert.equal(h.multiRab?.activeId, m.multiRab?.activeId);
  assert.deepEqual(h.multiRab?.nodes, m.multiRab?.nodes);
  assert.deepEqual(Object.keys(h.multiRab?.sheets ?? {}).sort(), ["R2", "R3"]);
  assert.equal(h.multiRab?.sheets[h.multiRab.activeId], undefined, "sheet aktif tidak boleh disimpan di sheets");
  assert.deepEqual(inti(h), inti(m), "sheet aktif pulih tepat");
  for (const k of ["R2", "R3"]) {
    assert.deepEqual(inti(h.multiRab!.sheets[k]), inti(m.multiRab!.sheets[k]), `sheet ${k} pulih tepat`);
  }
  // Baris volume bertanda negatif ("Dikurangi …") tetap terbawa, bukan dinolkan.
  assert.equal(h.items.find((i) => i.id === "I1")?.vol?.[0].n, -1);
});

test("O11 validasi skema: masa depan, multi tanpa skema 7, dan sheet rusak ditolak utuh", () => {
  const m = multiPenuh();
  const dasar = JSON.parse(serializeProjectPayload(m)) as { schema: number; project: Project };
  const kasus: [string, (x: typeof dasar) => void, RegExp][] = [
    // A12: skema yang didukung kini 8 (kontrak P1 §5.2). Perilaku yang diuji tetap
    // sama: skema masa depan ditolak utuh dan pesan menyebut nomor berkas + batas dukungan.
    ["skema masa depan", (x) => { x.schema = MAX_SCHEMA + 1; }, new RegExp(`Versi skema.*${MAX_SCHEMA + 1}.*${MAX_SCHEMA}`)],
    ["skema 7 tanpa multi", (x) => { delete (x.project as { multiRab?: unknown }).multiRab; }, /tidak berisi data multi/i],
    ["multi pada skema 6", (x) => { x.schema = 6; }, /hanya boleh dibuka dari berkas skema 7/i],
    ["sheet rusak", (x) => { (x.project.multiRab!.sheets.R2 as unknown as { items: unknown }).items = "bukan daftar"; }, /Sheet "R2"/],
  ];
  for (const [label, rusak, pola] of kasus) {
    const x = JSON.parse(JSON.stringify(dasar)) as typeof dasar;
    rusak(x);
    const beku = JSON.stringify(x);
    const v = validateImported(x);
    assert.equal(typeof v, "string", `${label} harus ditolak`);
    assert.match(v as string, pola, label);
    assert.equal(JSON.stringify(x), beku, `${label}: masukan tidak dimutasi`);
  }
});

test("O11 konverter salinan JSON: multi tetap skema 7, semua sheet terbawa, tanpa warning skema 6 palsu", () => {
  const m = multiPenuh();
  const r = convertNextJsonCopy(serializeProjectPayload(m), { scenarioId: "N4-T01" });
  assert.equal(r.ok, true, r.error);
  const amplop = JSON.parse(r.targetText ?? "") as { schema: number; project: Project };
  assert.equal(amplop.schema, 7);
  assert.deepEqual(Object.keys(amplop.project.multiRab?.sheets ?? {}).sort(), ["R2", "R3"]);
  assert.deepEqual(amplop.project.multiRab?.nodes, m.multiRab?.nodes);
  assert.equal(
    r.lossReport.warnings.some((x) => x.fieldPath === "info.schema"),
    false,
    "info.schema sudah 7; tidak boleh ada warning 'dipaksa ke 6'",
  );
});

// ---------- jalur desktop TS dengan invoke tiruan ----------
type Invoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function pasangTauri(invoke: Invoke): void {
  (globalThis as unknown as { window?: unknown }).window = { __TAURI__: { core: { invoke } } };
}
function lepasTauri(): void {
  delete (globalThis as unknown as { window?: unknown }).window;
}

function aktifkan(p: Project, dirty = 0): Project {
  projectStore.set({
    projects: { [p.id]: p }, order: [p.id], activeId: p.id,
    dirty: dirty ? { [p.id]: dirty } : {}, savedAt: {}, log: [], undo: [], redo: [],
  });
  return p;
}

test("O11 desktop simpan: skema 7 ditulis utuh dan dirty dibersihkan setelah sukses", async () => {
  const p = aktifkan(multiPenuh(), 1);
  const path = "C:\\QA\\multi-o11.trnext.json";
  let isi = "";
  pasangTauri(async (cmd, args) => {
    if (cmd === "next_project_write_atomic") {
      isi = String(args?.content ?? "");
      return { path, bytes: isi.length, sha256: await sha256Hex(isi), savedAtMs: 1700000000000 };
    }
    throw `Perintah tidak dikenal: ${cmd}`;
  });
  try {
    const r = await saveProjectDesktop({ explicitPath: path });
    assert.equal(r.status, "ok", r.message);
    assert.equal(projectStore.get().dirty[p.id] ?? 0, 0);
    assert.equal(desktopSaveStore.get().byId[p.id]?.status, "ok");
    const v = validateImported(JSON.parse(isi));
    assert.notEqual(typeof v, "string", typeof v === "string" ? v : "");
    const h = (v as { project: Project }).project;
    assert.deepEqual(h.multiRab?.nodes, p.multiRab?.nodes);
    assert.deepEqual(Object.keys(h.multiRab?.sheets ?? {}).sort(), ["R2", "R3"]);
    assert.deepEqual(h.multiRab?.sheets.R3.items, p.multiRab?.sheets.R3.items);
  } finally {
    lepasTauri();
  }
});

test("O11 desktop simpan gagal: dilaporkan gagal jujur, dirty & data tidak hilang", async () => {
  const p = aktifkan(multiPenuh(), 1);
  const path = "C:\\QA\\multi-o11.trnext.json";
  pasangTauri(async (cmd) => {
    if (cmd === "next_project_write_atomic") throw "Versi skema proyek (7) lebih baru dari yang didukung aplikasi ini (6).";
    throw `Perintah tidak dikenal: ${cmd}`;
  });
  try {
    const r = await saveProjectDesktop({ explicitPath: path });
    assert.equal(r.status, "failed");
    assert.match(r.message, /7/);
    assert.equal(projectStore.get().dirty[p.id], 1, "dirty tidak boleh diklaim tersimpan");
    assert.equal(desktopSaveStore.get().byId[p.id]?.status, "failed");
    assert.equal(getProject(), p, "data proyek tidak berubah setelah gagal tulis");
  } finally {
    lepasTauri();
  }
});

test("O11 desktop baca: isi skema 7 dari shell diteruskan apa adanya untuk validasi TS", async () => {
  const teks = serializeProjectPayload(multiPenuh());
  const path = "C:\\QA\\multi-o11.trnext.json";
  pasangTauri(async (cmd, args) => {
    if (cmd === "next_project_read") {
      return { path: args?.path, content: teks, bytes: teks.length, sha256: await sha256Hex(teks) };
    }
    throw `Perintah tidak dikenal: ${cmd}`;
  });
  try {
    const r = await readProjectFile(path);
    assert.equal(r.status, "ok");
    if (r.status === "ok") {
      assert.equal(r.content, teks);
      assert.notEqual(typeof validateImported(JSON.parse(r.content)), "string");
    }
  } finally {
    lepasTauri();
  }
});
