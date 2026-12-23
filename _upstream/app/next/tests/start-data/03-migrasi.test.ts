// Migrasi penyimpanan: bentuk rincian lama → tabel fleksibel (bolak-balik tanpa
// kehilangan data), penolakan bentuk campuran/rusak, serta gerbang amplop skema.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { Project } from "../../src/domain/types";
import { legacyVolToTable, migrateVolumeTables, tableToLegacyRows } from "../../src/domain/volumeP1";
import { MAX_SCHEMA, serializeProjectPayload, validateImported } from "../../src/state/project";
import { legacyVolRows, multiProject, simpleProject, volumeProject } from "./fixtures/projects";

const sha256 = (v: unknown) => createHash("sha256").update(JSON.stringify(v), "utf8").digest("hex");
const inti = (p: Project) => ({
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
function asProject(v: ReturnType<typeof validateImported>): Project {
  assert.notEqual(typeof v, "string", typeof v === "string" ? v : "");
  return (v as { project: Project }).project;
}

test("migrasi rincian lama → tabel: bolak-balik tanpa kehilangan data", () => {
  const rows = legacyVolRows();
  const m = migrateVolumeTables(rows);
  assert.notEqual(typeof m, "string");
  if (typeof m === "string") return;
  assert.equal(m.fromSchema, 0);
  assert.equal(m.migrated, true);
  assert.equal(m.tables.length, 1);
  assert.ok(m.warnings.some((w) => w.includes(String(rows.length))), "jumlah rincian dilaporkan");
  const back = tableToLegacyRows(m.tables[0]);
  assert.deepEqual(back, rows, "setiap medan lama harus kembali");
  assert.equal(sha256(back), sha256(rows));
  // Idempoten pada bentuk tabel saat ini.
  const m2 = migrateVolumeTables({ version: 1, tables: m.tables });
  assert.notEqual(typeof m2, "string");
  if (typeof m2 === "string") return;
  assert.equal(m2.fromSchema, 1);
  assert.equal(m2.migrated, false);
  assert.deepEqual(m2.tables, m.tables);
  // Bentuk berversi 0 diperlakukan sama seperti daftar lama telanjang.
  const m0 = migrateVolumeTables({ version: 0, tables: rows });
  assert.notEqual(typeof m0, "string");
  if (typeof m0 === "string") return;
  assert.deepEqual(m0.tables, m.tables);
});

test("bentuk campuran, versi asing, dan baris lama rusak ditolak eksplisit", () => {
  const rows = legacyVolRows();
  const table = legacyVolToTable(rows);
  const kasus: [string, unknown, RegExp][] = [
    ["versi tabel asing", { version: 2, tables: [] }, /versi/],
    ["campuran lama+baru", [rows[0], table], /campuran/],
    ["baris tanpa ID", [{ kind: "n", n: 1 }], /tanpa ID/],
    ["jenis tak dikenal", [{ id: "X", kind: "aneh", n: 1 }], /jenis/],
    ["nilai tak hingga", [{ id: "X", kind: "n", n: Number.POSITIVE_INFINITY }], /berhingga/],
    ["parameter negatif", [{ id: "X", kind: "n", n: 1, p: -1 }], /tidak sah/],
    ["bukan daftar", "bukan", /bukan daftar/],
  ];
  for (const [label, raw, pola] of kasus) {
    const out = migrateVolumeTables(raw);
    assert.equal(typeof out, "string", label);
    assert.match(out as string, pola, label);
  }
});

test("amplop skema lama + data volume: dibuka, disimpan skema 8, inti tidak berubah", () => {
  const p = volumeProject();
  const v = validateImported({ schema: 6, project: { ...p, info: { ...p.info, schema: 6 } } });
  const opened = asProject(v);
  assert.ok((v as { warnings: string[] }).warnings.some((w) => /skema 8/.test(w)), "peringatan skema 8 dilaporkan");
  const teks = serializeProjectPayload(opened);
  const amplop = JSON.parse(teks) as { schema: number; project: Project };
  assert.equal(amplop.schema, 8);
  assert.equal(amplop.project.info.schema, 8);
  const v2 = validateImported(amplop);
  const reopened = asProject(v2);
  assert.equal(sha256(inti(opened)), sha256(inti(reopened)), "simpan→muat tidak mengubah inti proyek");
  const tabel = reopened.items[0].volTables;
  assert.ok(tabel && tabel.length);
  assert.deepEqual(tableToLegacyRows(tabel[0]), legacyVolRows(), "rincian lama tetap utuh setelah migrasi");
});

test("gerbang skema multi dan masa depan: tidak membuka data yang akan dibuang diam-diam", () => {
  const m = multiProject();
  const env = JSON.parse(serializeProjectPayload(m)) as { schema: number; project: Project };
  assert.equal(env.schema, 7);
  const opened = asProject(validateImported(env));
  assert.deepEqual(opened.multiRab?.nodes, m.multiRab?.nodes);
  assert.deepEqual(Object.keys(opened.multiRab?.sheets ?? {}).sort(), Object.keys(m.multiRab?.sheets ?? {}).sort());
  // Skema 6 yang membawa multi ditolak (aplikasi lama akan membuang sheet diam-diam).
  assert.match(validateImported({ ...env, schema: 6 }) as string, /skema 7/);
  // Skema 7 tanpa data multi ditolak (jangan dibuka sebagai proyek tunggal).
  assert.match(validateImported({ schema: 7, project: simpleProject() }) as string, /tidak berisi data multi/);
  // Skema masa depan ditolak utuh dengan nomor batas dukungan.
  assert.match(validateImported({ schema: MAX_SCHEMA + 1, project: simpleProject() }) as string, new RegExp(`${MAX_SCHEMA + 1}.*${MAX_SCHEMA}`));
});
