// Uji A9 (P9) — audit perubahan dari log, selisih snapshot, jejak relasi, kompatibilitas
// skema 02/O/P dan integritas ID.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP9/2-audit.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { LogEntry } from "@/domain/types";
import { VOLUME_ISSUE_CODES } from "@/domain/volumeP1";
import { refKey } from "@/domain/volumeP4";
import { auditEntries, compatReport, diffProjectVolumes, identityIssues, traceRow, type VolumeAuditLogEntry } from "@/domain/volumeP9";
import { item, proj, proyek02, proyekO, proyekP, tabel, volRow } from "./fixture";

test("auditEntries: log polos dipetakan tanpa mengarang angka (NaN, bukan 0)", () => {
  const log: LogEntry[] = [
    { t: 1000, pid: "P-A", label: "Ubah volume", itemId: "WI-1" },
    { t: 2000, pid: "P-A", label: "Hapus baris" },
  ];
  const snapshot = JSON.stringify(log);
  const out = auditEntries(log);
  assert.equal(out.length, 2);
  assert.equal(out[0].id, "LOG-0-1000");
  assert.equal(out[0].at, 1000);
  assert.equal(out[0].label, "Ubah volume");
  assert.equal(out[0].itemId, "WI-1");
  assert.ok(Number.isNaN(out[0].before));
  assert.ok(Number.isNaN(out[0].after));
  assert.ok(Number.isNaN(out[0].delta));
  assert.deepEqual(out[0].rowIds, []);
  assert.deepEqual(out[0].impact, []);
  assert.equal(out[1].itemId, undefined);
  assert.equal(JSON.stringify(log), snapshot, "masukan tidak boleh berubah");
});

test("auditEntries: entri log yang diperkaya menghitung selisih dan menyalin dampak", () => {
  const log: VolumeAuditLogEntry[] = [
    { t: 3000, pid: "P-A", label: "Massal", itemId: "WI-1", before: 10, after: 25.82, rowIds: ["VR-1", "VR-2"], impact: ["WI-2"] },
  ];
  const out = auditEntries(log);
  assert.equal(out[0].before, 10);
  assert.equal(out[0].after, 25.82);
  assert.equal(out[0].delta, 15.82);
  assert.deepEqual(out[0].rowIds, ["VR-1", "VR-2"]);
  assert.deepEqual(out[0].impact, ["WI-2"]);
  out[0].rowIds.push("X");
  assert.deepEqual(log[0].rowIds, ["VR-1", "VR-2"], "array masukan tidak boleh ikut berubah");
});

test("diffProjectVolumes: nilai detail sebelum/sesudah dan ID baris yang berubah", () => {
  const before = proj([item({ vol: [volRow({ p: 10, l: 3.5 })] })]); // 35
  const after = proj([item({ vol: [volRow({ p: 12, l: 3.5 })] })]); // 42
  const d = diffProjectVolumes(before, after);
  assert.equal(d.length, 1);
  assert.equal(d[0].sheetId, "P-P9");
  assert.equal(d[0].itemId, "WI-1");
  assert.deepEqual(d[0].rowIds, ["VR-1"]);
  assert.equal(d[0].before, 35);
  assert.equal(d[0].after, 42);
  assert.equal(d[0].delta, 7);
  assert.deepEqual(diffProjectVolumes(before, before), []);
});

test("traceRow: rantai pekerjaan → baris → target referensi berurutan", () => {
  const p = proj([
    item({
      vol: [
        volRow({ id: "VR-1", kind: "pl", p: 10, l: 3.5 }),
        volRow({ id: "VR-2", kind: "n", p: undefined, l: undefined, n: 1, ref: { kind: "row", id: "VR-1" } }),
      ],
    }),
  ]);
  const tr = traceRow(p, "VR-2");
  assert.ok(tr);
  assert.equal(tr.sheetId, "P-P9");
  assert.equal(tr.itemId, "WI-1");
  assert.equal(tr.chain[0], refKey("P-P9", "item", "WI-1"));
  assert.equal(tr.chain[1], refKey("P-P9", "row", "VR-2"));
  assert.ok(tr.chain.includes(refKey("P-P9", "row", "VR-1")));
  assert.equal(traceRow(p, "VR-TIDAK-ADA"), null);
});

test("traceRow: baris tabel fleksibel juga dapat ditelusuri", () => {
  const p = proj([item({ volTables: [tabel()], activeVolTableId: "VT-1" })]);
  const tr = traceRow(p, "VTR-1");
  assert.ok(tr);
  assert.equal(tr.sheetId, "P-P9");
  assert.equal(tr.chain[1], refKey("P-P9", "row", "VTR-1"));
});

test("compatReport: proyek 02 → 6, O → 7, data P → 8; bentuk sah tanpa masalah", () => {
  const c02 = compatReport(proyek02());
  assert.deepEqual([c02.schema, c02.multi, c02.volumeData], [6, false, false]);
  assert.deepEqual(c02.issues, []);

  const cO = compatReport(proyekO());
  assert.deepEqual([cO.schema, cO.multi, cO.volumeData], [7, true, false]);
  assert.deepEqual(cO.issues, []);

  const cP = compatReport(proyekP());
  assert.deepEqual([cP.schema, cP.multi, cP.volumeData], [8, false, true]);
  assert.deepEqual(cP.issues, []);

  // Data P di proyek multi tetap skema 8.
  const multiP = { ...proyekO(), volume: { unit: "m" as const } };
  assert.equal(compatReport(multiP).schema, 8);
});

test("compatReport: data rusak dilaporkan, bukan disembunyikan", () => {
  const rusak = proj([item({ volTables: [{ ...tabel(), columns: [] }], activeVolTableId: "VT-1" })]);
  const c = compatReport(rusak);
  assert.equal(c.schema, 8);
  assert.ok(c.issues.some((i) => i.sev === "error" && i.code === VOLUME_ISSUE_CODES.TABLE));
});

test("identityIssues: ID baris tabel ganda antar tabel/sheet dilaporkan", () => {
  const p = proj([
    item({ id: "WI-1", volTables: [{ ...tabel(), id: "VT-1", rows: [{ id: "VTR-X", cells: {} }] }] }),
    item({ id: "WI-2", volTables: [{ ...tabel(), id: "VT-2", rows: [{ id: "VTR-X", cells: {} }] }] }),
  ]);
  const ids = identityIssues(p);
  assert.equal(ids.length, 1);
  assert.equal(ids[0].code, VOLUME_ISSUE_CODES.ROW_DUP);
  assert.equal(ids[0].rowId, "VTR-X");
  assert.match(ids[0].msg, /VTR-X/);
});
