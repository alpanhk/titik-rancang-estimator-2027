// Skenario rollback data & migrasi RECOVERY_PLAN.
//
// Mengimpor kode produk ASLI (app/next/src) di atas shim localStorage dan
// fixture sintetis. Fokus: rollback transaksi impor, migrasi skema tanpa
// kehilangan data, dan gerbang skema agar aplikasi lama tidak menurunkan skema
// secara diam-diam. Ini BUKAN PASS produk: hasil hanya menunjukkan invariant
// yang dapat diperiksa tanpa Windows/installer/browser nyata.
//
// Dijalankan lewat bundle-and-run.mjs (esbuild). Tanpa dependensi luar selain
// devDependency produk itu sendiri.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { makeStorage } from "./storage-shim.mjs";

// ---------- isolasi global sebelum kode produk dievaluasi ----------
const shim = makeStorage();
Object.defineProperty(globalThis, "window", { configurable: true, value: { addEventListener() {} } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: shim.storage });
const setIntervalAsli = globalThis.setInterval;
globalThis.setInterval = ((...args) => setIntervalAsli(...args).unref());

const KEY = "tr.project.v1";
const sha = (v) => createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v), "utf8").digest("hex");

// ---------- kode produk asli ----------
const P = await import("../../../app/next/src/state/project.ts");
const V = await import("../../../app/next/src/domain/volumeP1.ts");
const M = await import("../../../app/next/src/domain/multiO.ts");
const S = await import("../../../app/next/src/data/sample.ts");

// ---------- fixture sintetis milik harness ini ----------
function simpleProject(id = "P-SEDERHANA") {
  const base = S.emptyProject(id, `Proyek ${id}`, "", false);
  return {
    ...base,
    items: [
      { id: "WI-A", level: 1, type: "item", name: "Galian tanah", unit: "m3", qty: 2, price: 1000 },
      { id: "WI-B", level: 1, type: "item", name: "Pasangan bata", unit: "m2", qty: 3, price: 2000 },
    ],
    notes: { "WI-A": "catatan A" },
    sched: { "WI-A": { start: 1, dur: 2 } },
    prog: { "WI-A": 25 },
    act: { "WI-A": 500 },
  };
}

/** Baris rincian bentuk lama (sebelum tabel fleksibel), termasuk medan opsional. */
function legacyRows() {
  return [
    { id: "VR-1", ket: "Panjang", kind: "p", n: 1, p: 12.5 },
    { id: "VR-2", ket: "Lebar", kind: "pl", n: 2, p: 3, l: 2, unit: "m", dec: 2 },
    { id: "VR-3", ket: "Kurang", kind: "n", n: -1.5 },
  ];
}

function volumeProject(id = "P-VOLUME") {
  const p = simpleProject(id);
  p.items[0] = { ...p.items[0], volTables: [V.legacyVolToTable(legacyRows())] };
  return p;
}

function multiProject(id = "P-MULTI") {
  let p = M.enableMulti(simpleProject(id), "RAB Induk");
  p = M.addNode(p, { id: "L1", parentId: null, kind: "lokasi", name: "Lokasi Uji" });
  p = M.addNode(p, { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Uji" });
  p = M.addNode(p, { id: "R1", parentId: "G1", kind: "rab", name: "RAB Uji" });
  p = M.replaceSheet(p, "R1", simpleProject(`${id}-R1`));
  return p;
}

/** Medan inti proyek yang tidak boleh berubah oleh migrasi/simpan-muat. */
const inti = (p) => ({
  items: p.items,
  notes: p.notes,
  sched: p.sched,
  prog: p.prog,
  act: p.act,
  priceOv: p.priceOv,
  customResources: p.customResources,
  customAhsp: p.customAhsp,
  priceTraces: p.priceTraces,
  revision: p.revision,
  snapshotProyek: p.snapshotProyek,
});

function buka(v) {
  assert.notEqual(typeof v, "string", typeof v === "string" ? v : "");
  return v;
}

const ampas = (teks) => JSON.parse(teks);

// ---------- runner ----------
const hasil = [];
async function jalankan(id, nama, fn) {
  const t0 = Date.now();
  try {
    await fn();
    hasil.push({ id, nama, status: "LULUS", ms: Date.now() - t0 });
    console.log(`LULUS ${id} ${nama}`);
  } catch (e) {
    hasil.push({ id, nama, status: "GAGAL", ms: Date.now() - t0, error: String(e?.message ?? e) });
    console.error(`GAGAL ${id} ${nama}: ${e?.message ?? e}`);
  }
}

// ---------- D01–D05: migrasi & gerbang skema (murni) ----------
await jalankan("D01", "migrasi rincian lama -> tabel -> baris lama tanpa kehilangan data", () => {
  const rows = legacyRows();
  const m = buka(V.migrateVolumeTables(rows));
  assert.equal(m.migrated, true);
  assert.equal(m.tables.length, 1);
  const back = V.tableToLegacyRows(m.tables[0]);
  assert.deepEqual(back, rows);
  assert.equal(sha(back), sha(rows), "hash baris lama harus sama setelah bolak-balik");
  const m2 = buka(V.migrateVolumeTables({ version: 1, tables: m.tables }));
  assert.equal(m2.migrated, false, "tabel versi saat ini harus idempoten");
  assert.deepEqual(m2.tables, m.tables);
});

await jalankan("D02", "migrasi menolak bentuk campuran/asing/rusak secara eksplisit", () => {
  const rows = legacyRows();
  const table = V.legacyVolToTable(rows);
  const kasus = [
    ["versi tabel asing", { version: 2, tables: [] }, /versi/],
    ["campuran lama+baru", [rows[0], table], /campuran/],
    ["baris tanpa ID", [{ kind: "n", n: 1 }], /tanpa ID/],
    ["jenis tak dikenal", [{ id: "X", kind: "aneh", n: 1 }], /jenis/],
    ["nilai tak hingga", [{ id: "X", kind: "n", n: Number.POSITIVE_INFINITY }], /berhingga/],
    ["bukan daftar", "bukan", /bukan daftar/],
  ];
  for (const [label, raw, pola] of kasus) {
    const out = V.migrateVolumeTables(raw);
    assert.equal(typeof out, "string", `${label}: harus ditolak, bukan fallback diam-diam`);
    assert.match(out, pola, label);
  }
});

await jalankan("D03", "amplop skema lama + data volume: dibuka, disimpan skema 8, inti utuh", () => {
  const p = volumeProject();
  const raw = { schema: 6, project: { ...p, info: { ...p.info, schema: 6 } } };
  const v = buka(P.validateImported(raw));
  assert.ok(v.warnings.some((w) => /skema 8/.test(w)), "peringatan skema 8 harus dilaporkan");
  const teks = P.serializeProjectPayload(v.project);
  const amplop = ampas(teks);
  assert.equal(amplop.schema, 8);
  assert.equal(amplop.project.info.schema, 8);
  const v2 = buka(P.validateImported(amplop));
  assert.equal(sha(inti(v.project)), sha(inti(v2.project)), "simpan->muat tidak mengubah inti");
  const tabel = v2.project.items[0].volTables;
  assert.ok(tabel && tabel.length);
  assert.deepEqual(V.tableToLegacyRows(tabel[0]), legacyRows(), "rincian lama tetap utuh setelah migrasi");
});

await jalankan("D04", "tidak ada penurunan skema: 6/7/8 naik sesuai data, skema masa depan ditolak", () => {
  assert.equal(ampas(P.serializeProjectPayload(simpleProject())).schema, 6);
  assert.equal(ampas(P.serializeProjectPayload(multiProject())).schema, 7);
  assert.equal(ampas(P.serializeProjectPayload(volumeProject())).schema, 8);
  for (const p of [simpleProject(), multiProject(), volumeProject()]) {
    const teks = P.serializeProjectPayload(p);
    const v = buka(P.validateImported(ampas(teks)));
    assert.ok(v.project.id, "payload yang diserialisasi harus dapat dibuka ulang");
  }
  const tolak = P.validateImported({ schema: 99, project: simpleProject() });
  assert.equal(typeof tolak, "string");
  assert.match(tolak, /99.*8/, "penolakan harus menyebut nomor skema dan batas dukungan");
  // Berkas skema 6 dengan data volume tidak boleh ditulis kembali sebagai skema 6.
  const v6 = buka(P.validateImported({ schema: 6, project: { ...volumeProject(), info: { ...volumeProject().info, schema: 6 } } }));
  assert.ok(ampas(P.serializeProjectPayload(v6.project)).schema >= 6);
});

await jalankan("D05", "gerbang multi: skema 6+multi dan skema 7 tanpa multi ditolak; skema 7+multi utuh", () => {
  const m = multiProject();
  const env = ampas(P.serializeProjectPayload(m));
  assert.equal(env.schema, 7);
  const opened = buka(P.validateImported(env));
  assert.deepEqual(opened.project.multiRab?.nodes, m.multiRab?.nodes);
  assert.deepEqual(Object.keys(opened.project.multiRab?.sheets ?? {}).sort(), Object.keys(m.multiRab?.sheets ?? {}).sort());
  assert.match(P.validateImported({ ...env, schema: 6 }), /skema 7/);
  assert.match(P.validateImported({ schema: 7, project: simpleProject() }), /tidak berisi data multi/);
});

// ---------- D06–D09: transaksi impor / rollback penyimpanan ----------
const snapshot = () => {
  const st = P.projectStore.get();
  return JSON.stringify({
    projects: st.projects,
    order: st.order,
    activeId: st.activeId,
    dirty: st.dirty,
    savedAt: st.savedAt,
    filePaths: st.filePaths,
    log: st.log,
    undo: st.undo,
    redo: st.redo,
  });
};

function resetStore() {
  shim.failAll = false;
  shim.failKey = null;
  P.projectStore.set({ projects: {}, order: [], activeId: "", dirty: {}, savedAt: {}, log: [], undo: [], redo: [], filePaths: {} });
  P.projectStore.flush();
}

function siapkanBasis() {
  resetStore();
  const base = S.emptyProject("P-BASE", "Basis", "", false);
  P.projectStore.set({ projects: { "P-BASE": base }, order: ["P-BASE"], activeId: "P-BASE", undo: [], redo: [] });
  P.addRow("item", null, { name: "Baris 1" });
  P.addRow("item", null, { name: "Baris 2" });
  assert.ok(P.undo(), "undo harus menyiapkan riwayat redo");
  assert.ok(P.saveProjectNow().ok, "basis harus tersimpan terverifikasi");
}

await jalankan("D06", "impor gagal tulis: state, undo/redo, dan isi tersimpan pulih tepat", async () => {
  siapkanBasis();
  const storedBefore = shim.data.get(KEY);
  const before = snapshot();
  shim.failKey = KEY;
  const res = await P.importProjectText(P.serializeProjectPayload(simpleProject("P-IMP-A")));
  assert.equal(res.ok, false);
  assert.match(res.message, /dibatalkan|tidak ada yang berubah/);
  assert.equal(shim.data.get(KEY), storedBefore, "payload tersimpan tidak boleh berubah");
  assert.equal(sha(shim.data.get(KEY) ?? ""), sha(storedBefore ?? ""));
  assert.equal(snapshot(), before, "state termasuk undo/redo harus pulih tepat");
  shim.failKey = null;
});

await jalankan("D07", "impor sukses: cadangan terverifikasi ditulis SEBELUM proyek baru, proyek lama tetap ada", async () => {
  resetStore();
  P.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", undo: [], redo: [] });
  assert.ok(P.saveProjectNow().ok);
  shim.writes.length = 0;
  const res = await P.importProjectText(P.serializeProjectPayload(simpleProject("P-IMPOR")));
  assert.equal(res.ok, true, res.message);
  const newId = res.projectId;
  assert.ok(newId && newId !== "P-IMPOR");
  const storedRaw = shim.data.get(KEY);
  const parsed = ampas(storedRaw);
  assert.equal(parsed.activeId, newId);
  assert.ok(parsed.projects["P-AKTIF"], "proyek lama tidak boleh hilang");
  assert.equal(storedRaw, JSON.stringify(parsed), "isi tersimpan adalah JSON rapat yang dibaca balik");
  const backupKeys = [...shim.data.keys()].filter((k) => k.startsWith("tr.backup.")).sort();
  assert.ok(backupKeys.length >= 1, "cadangan sebelum impor harus ada");
  const backup = ampas(shim.data.get(backupKeys[backupKeys.length - 1]));
  assert.ok(backup.projects["P-AKTIF"], "cadangan memuat proyek pra-impor");
  assert.equal(backup.projects[newId], undefined, "cadangan bukan salinan pasca-impor");
  const idxBackup = shim.writes.findIndex((k) => k.startsWith("tr.backup."));
  const idxWrite = shim.writes.lastIndexOf(KEY);
  assert.ok(idxBackup >= 0 && idxBackup < idxWrite, "cadangan harus tertulis sebelum transaksi proyek");
});

await jalankan("D08", "berkas JSON terpotong/bukan objek: ditolak tanpa mengubah state atau simpanan", async () => {
  resetStore();
  P.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", undo: [], redo: [] });
  assert.ok(P.saveProjectNow().ok);
  const before = snapshot();
  const stored = shim.data.get(KEY);
  const r1 = await P.importProjectText('{"schema":8,"project":');
  assert.equal(r1.ok, false);
  const r2 = await P.importProjectText('"bukan objek"');
  assert.equal(r2.ok, false);
  assert.equal(snapshot(), before);
  assert.equal(shim.data.get(KEY), stored);
});

await jalankan("D09", "impor skema masa depan ditolak sebelum menulis apa pun (tanpa cadangan baru)", async () => {
  resetStore();
  P.projectStore.set({ projects: { "P-AKTIF": simpleProject("P-AKTIF") }, order: ["P-AKTIF"], activeId: "P-AKTIF", undo: [], redo: [] });
  assert.ok(P.saveProjectNow().ok);
  const before = snapshot();
  const stored = shim.data.get(KEY);
  const backupsBefore = [...shim.data.keys()].filter((k) => k.startsWith("tr.backup.")).length;
  const res = await P.importProjectText(JSON.stringify({ schema: 99, project: simpleProject("P-FUTUR") }));
  assert.equal(res.ok, false);
  assert.match(res.message, /99.*8/);
  assert.equal(snapshot(), before);
  assert.equal(shim.data.get(KEY), stored);
  const backupsAfter = [...shim.data.keys()].filter((k) => k.startsWith("tr.backup.")).length;
  assert.equal(backupsAfter, backupsBefore, "validasi harus menolak sebelum cadangan/penulisan");
});

await jalankan("D10", "validasi tidak mengubah masukan (berkas asli tetap utuh saat dibuka)", () => {
  const p = volumeProject();
  const raw = { schema: 6, project: { ...p, info: { ...p.info, schema: 6 } } };
  const sebelum = sha(raw);
  P.validateImported(raw);
  assert.equal(sha(raw), sebelum, "objek masukan tidak boleh dimutasi");
});

// ---------- ringkasan ----------
const gagal = hasil.filter((h) => h.status !== "LULUS");
const ringkasan = {
  task: "RECOVERY_PLAN",
  attempt: "RECOVERY_PLAN-att4-292104",
  klaim: "TIDAK_ADA_PASS_PRODUK",
  catatan: "Harness data/migrasi sintetis di atas kode produk asli; bukan PASS produk, bukan uji Windows/installer.",
  jumlah: hasil.length,
  lulus: hasil.length - gagal.length,
  gagal: gagal.length,
  hasil,
};
console.log("");
console.log(`RINGKASAN ${ringkasan.lulus}/${ringkasan.jumlah} skenario lulus (data/migrasi; TIDAK ADA PASS PRODUK).`);
const outPath = process.env.RECOVERY_PLAN_HASIL;
if (outPath) {
  writeFileSync(outPath, JSON.stringify(ringkasan, null, 2) + "\n", "utf8");
  console.log(`HASIL_JSON ${outPath}`);
}
process.exit(gagal.length ? 1 : 0);
