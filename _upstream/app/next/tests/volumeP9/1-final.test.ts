// Uji A9 (P9) — validasi final: gerbang blokir, kosong ≠ nol, kolom tersembunyi/
// ditampilkan lagi/dihapus permanen, semua sheet, dan kemurnian masukan.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/volumeP9/1-final.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project } from "@/domain/types";
import { VOLUME_ISSUE_CODES } from "@/domain/volumeP1";
import { columnDeleteImpact, validateFinal } from "@/domain/volumeP9";
import { item, proj, proyekO, tabel, volRow } from "./fixture";

const codes = (f: ReturnType<typeof validateFinal>) => [...f.errors, ...f.warnings].map((i) => i.code);

test("proyek tanpa data volume: final aman tanpa alasan", () => {
  const f = validateFinal(proj([]));
  assert.equal(f.blocked, false);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.warnings, []);
  assert.deepEqual(f.reasons, []);
});

test("referensi putus menahan final dengan alasan eksplisit", () => {
  const p = proj([item({ vol: [volRow({ ref: { kind: "row", id: "VR-HILANG" } })] })]);
  const f = validateFinal(p);
  assert.equal(f.blocked, true);
  assert.ok(codes(f).includes(VOLUME_ISSUE_CODES.REF_TARGET));
  // P1 dan P4 sama-sama melaporkan target hilang, tetapi ringkasan alasan tidak menggelembung.
  assert.deepEqual(f.reasons, ["1 referensi putus/target hilang"]);
});

test("siklus referensi menahan final", () => {
  const p = proj([
    item({
      vol: [
        volRow({ id: "VR-A", kind: "n", p: undefined, l: undefined, ref: { kind: "row", id: "VR-B" } }),
        volRow({ id: "VR-B", kind: "n", p: undefined, l: undefined, ref: { kind: "row", id: "VR-A" } }),
      ],
    }),
  ]);
  const f = validateFinal(p);
  assert.equal(f.blocked, true);
  assert.ok(codes(f).includes(VOLUME_ISSUE_CODES.REF_CYCLE));
  assert.ok(f.reasons.some((r) => /siklus/.test(r)));
});

test("sel galat rumus dan nilai kedaluwarsa menahan final (bukan dianggap 0)", () => {
  const t = tabel({
    rows: [
      {
        id: "VTR-1",
        cells: {
          "VC-P": { raw: "10", value: 10 },
          "VC-L": { raw: "3,5", value: 3.5 },
          "VC-OUT": { raw: "=VC-P*VC-L", value: 99 }, // tersimpan 99, hasil hitung 35
        },
      },
    ],
  });
  const f = validateFinal(proj([item({ volTables: [t], activeVolTableId: "VT-1" })]));
  assert.equal(f.blocked, true);
  assert.ok(f.warnings.some((w) => w.code === VOLUME_ISSUE_CODES.CELL && /^Nilai kedaluwarsa/.test(w.msg)));
});

test("baris berisi tanpa angka keluaran: total tidak lengkap, bukan 0", () => {
  const t = tabel({
    rows: [
      { id: "VTR-1", cells: { "VC-P": { raw: "2", value: 2 }, "VC-OUT": { raw: "=VC-P*2", value: 4 } } },
      { id: "VTR-2", cells: { "VC-P": { raw: "3", value: 3 } } },
    ],
  });
  const p = proj([item({ volTables: [t], activeVolTableId: "VT-1" })]);
  const f = validateFinal(p);
  assert.equal(f.blocked, true);
  assert.ok(f.warnings.some((w) => w.code === VOLUME_ISSUE_CODES.TABLE_OUTPUT && w.rowId === "VTR-2"));
});

test("kolom disembunyikan, ditampilkan lagi: hasil validasi identik dan kolom tersembunyi tetap diperiksa", () => {
  const rows = [
    {
      id: "VTR-1",
      cells: {
        "VC-P": { raw: "10", value: 10 },
        "VC-L": { raw: "3,5", value: 3.5 },
        "VC-OUT": { raw: "=VC-P*VC-L", value: 99 },
      },
    },
  ];
  const shown = tabel({ rows });
  const hidden = tabel({ rows, columns: tabel().columns.map((c) => ({ ...c, hidden: true })) });
  const pShown = proj([item({ volTables: [shown], activeVolTableId: "VT-1" })]);
  const pHidden = proj([item({ volTables: [hidden], activeVolTableId: "VT-1" })]);
  const fShown = validateFinal(pShown);
  const fHidden = validateFinal(pHidden);
  assert.deepEqual(fHidden, fShown);
  assert.ok(fHidden.warnings.some((w) => /^Nilai kedaluwarsa/.test(w.msg)), "masalah pada kolom tersembunyi harus tetap muncul");
});

test("kolom dihapus permanen: sel yatim ditolak validasi, keluaran & rujukan memblokir hapus", () => {
  const t = tabel();
  const p = proj([item({ volTables: [t], activeVolTableId: "VT-1" })]);

  const out = columnDeleteImpact(p, "WI-1", "VT-1", "VC-OUT");
  assert.equal(out.isOutput, true);
  assert.equal(out.allowed, false);
  assert.ok(out.reasons.some((r) => /keluaran aktif/.test(r)));

  const dep = columnDeleteImpact(p, "WI-1", "VT-1", "VC-P");
  assert.equal(dep.allowed, false);
  assert.ok(dep.dependents.some((d) => d.columnId === "VC-OUT" && d.via === "id"));
  assert.equal(dep.cellsWithData, 1);

  const bebas = tabel({ columns: [...tabel().columns, { id: "VC-CAT", name: "Catatan", type: "text" }], rows: [{ id: "VTR-1", cells: { "VC-CAT": { value: "x" } } }] });
  const pBebas = proj([item({ volTables: [bebas], activeVolTableId: "VT-1" })]);
  const ok = columnDeleteImpact(pBebas, "WI-1", "VT-1", "VC-CAT");
  assert.equal(ok.allowed, true);
  assert.equal(ok.cellsWithData, 1);

  // Sel yang masih menunjuk kolom terhapus = tabel tidak sah → final ditahan.
  const rusak = { ...tabel(), rows: [{ id: "VTR-1", cells: { "VC-HILANG": { value: 1 } } }] };
  const f = validateFinal(proj([item({ volTables: [rusak], activeVolTableId: "VT-1" })]));
  assert.equal(f.blocked, true);
  assert.ok(f.errors.some((e) => e.code === VOLUME_ISSUE_CODES.TABLE));
});

test("masalah di sheet nonaktif Multi-RAB ikut dilaporkan", () => {
  const multi = proyekO();
  const sheetB = multi.multiRab?.sheets["SHT-B"];
  assert.ok(sheetB);
  multi.multiRab!.sheets["SHT-B"] = {
    ...sheetB,
    items: [item({ id: "WI-B", name: "B", vol: [volRow({ id: "VR-B", ref: { kind: "row", id: "VR-TIDAK-ADA" } })] })],
  };
  const f = validateFinal(multi);
  assert.equal(f.blocked, true);
  assert.ok(f.warnings.some((w) => w.sheetId === "SHT-B" && w.code === VOLUME_ISSUE_CODES.REF_TARGET));
});

test("validasi tidak mengubah masukan dan draf tetap boleh disimpan saat ditahan", () => {
  const p: Project = proj([item({ vol: [volRow({ ref: { kind: "row", id: "VR-HILANG" } })] })]);
  const snapshot = JSON.stringify(p);
  const f = validateFinal(p);
  assert.equal(f.blocked, true);
  assert.equal(JSON.stringify(p), snapshot);
  // "blocked" hanya gerbang final; tidak ada fungsi di sini yang menolak penyimpanan draf.
  assert.ok(f.reasons.length > 0);
});

test("beban ringan: 2.000 baris tabel diperiksa tanpa kehilangan masalah", () => {
  const rows = Array.from({ length: 2000 }, (_, i) => ({
    id: `VTR-${i}`,
    cells: {
      "VC-P": { raw: "2", value: 2 },
      "VC-OUT": { raw: "=VC-P*2", value: i === 1500 ? 99 : 4 },
    },
  }));
  const p = proj([item({ volTables: [tabel({ rows })], activeVolTableId: "VT-1" })]);
  const f = validateFinal(p);
  // Hanya baris ke-1500 yang menyimpan nilai kedaluwarsa (99 ≠ 4); 2.000 baris lain bersih.
  assert.equal(f.warnings.filter((w) => /^Nilai kedaluwarsa/.test(w.msg)).length, 1);
  assert.equal(f.warnings.find((w) => /^Nilai kedaluwarsa/.test(w.msg))?.rowId, "VTR-1500");
});

import { buildNextComputeRequest } from "@/domain/nextRequest";
test("Q10 nama kolom dan keluaran aktif menggantikan qty lama pada mesin harga", () => {
  const t = tabel();
  const names = ["PJG", "LBR", "TINGGI"];
  t.columns.splice(0, 2, ...names.map((name) => ({ id: "VCSTD-" + name, name, type: "number" as const, unit: "m", role: "dimension" as const })));
  const cells = t.rows[0].cells = {
    "VCSTD-PJG": { raw: "2", value: 2 },
    "VCSTD-LBR": { raw: "3", value: 3 },
    "VCSTD-TINGGI": { raw: "1,5", value: 1.5 },
    "VC-OUT": { raw: "=PJG*LBR*TINGGI", value: 9 },
  };
  const p = proj([item({ qty: 2, volTables: [t], activeVolTableId: t.id })]);
  assert.equal(validateFinal(p).blocked, false);
  assert.equal(buildNextComputeRequest(p).request.project.items[0].overrideQty, 9);
  assert.equal(p.items[0].qty, 2);
  cells["VC-OUT"].raw = "=PJG*HILANG";
  assert.equal(validateFinal(p).blocked, true);
});
