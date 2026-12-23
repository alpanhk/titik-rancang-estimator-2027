// REF comparator 2/4 — RUMUS.
//
// Aplikasi (shunting-yard) dibandingkan terhadap oracle recursive-descent yang
// ditulis terpisah, dan keduanya terhadap nilai hitung tangan. Tabel A12 diuji
// dari data mentah: LUAS = P*L, VOL = LUAS*T (rujukan antar-kolom).
import assert from "node:assert/strict";
import { test } from "node:test";
import { itemVolume } from "@/domain/compute";
import { evalFormula, parseNumeric } from "@/domain/formula";
import type { WorkItem } from "@/domain/types";
import { evaluateTableA12 } from "@/domain/volumeA12";
import { numericCases, rumusCases, rumusErrorCases, volumeTableFixture } from "./fixture";
import { evalRumus } from "./oracle";
import { approx } from "./util";

test("rumus REF: setiap ekspresi = nilai acuan = oracle independen", () => {
  for (const k of rumusCases()) {
    const app = evalFormula(k.expr);
    const oracle = evalRumus(k.expr);
    assert.equal(app.ok, true, `${k.expr} (${k.note}) harus ok, dapat ${app.error}`);
    assert.equal(oracle.ok, true, `${k.expr} oracle harus ok, dapat ${oracle.error}`);
    approx(app.value, k.expected, 1e-12, `${k.expr} aplikasi`);
    approx(oracle.value, k.expected, 1e-12, `${k.expr} oracle`);
  }
});

test("rumus REF: kesalahan tidak pernah menjadi 0 diam-diam", () => {
  for (const k of rumusErrorCases()) {
    const app = evalFormula(k.expr);
    const oracle = evalRumus(k.expr);
    assert.equal(app.ok, false, `${k.expr} harus gagal`);
    assert.equal(app.error, k.error, `${k.expr} kode galat aplikasi`);
    assert.equal(app.value, null);
    assert.equal(oracle.ok, false, `${k.expr} oracle harus gagal`);
    assert.equal(oracle.error, k.error, `${k.expr} kode galat oracle`);
  }
});

test("rumus REF: pembacaan angka Indonesia (parseNumeric)", () => {
  for (const k of numericCases()) {
    const r = parseNumeric(k.raw);
    if (k.expected === null) {
      assert.equal(r.ok, false, `"${k.raw}" harus ditolak`);
    } else {
      assert.equal(r.ok, true, `"${k.raw}" harus diterima`);
      approx(r.value, k.expected, 1e-12, `"${k.raw}"`);
    }
  }
});

test("rumus REF: tabel A12 lintas kolom = oracle per baris = 60", () => {
  const { table, expectedOutput } = volumeTableFixture();
  const ev = evaluateTableA12(table);
  assert.deepEqual(ev.issues.filter((i) => i.sev === "error"), []);
  approx(ev.output.value, expectedOutput, 1e-12, "keluaran tabel");
  for (const [idx, row] of table.rows.entries()) {
    const scope = {
      P: Number(row.cells.cP.value),
      L: Number(row.cells.cL.value),
      T: Number(row.cells.cT.value),
    };
    const luas = evalRumus("=P*L", scope).value!;
    const vol = evalRumus("=LUAS*T", { ...scope, LUAS: luas }).value!;
    const kel = evalRumus("=2*(P+L)", scope).value!;
    approx(Number(ev.rows[idx].cells.cLuas.value), luas, 1e-12, `baris ${idx} LUAS`);
    approx(Number(ev.rows[idx].cells.cVol.value), vol, 1e-12, `baris ${idx} VOL`);
    approx(Number(ev.rows[idx].cells.cKel.value), kel, 1e-12, `baris ${idx} KEL`);
  }
  const item: WorkItem = { id: "iT", level: 0, type: "item", name: "Tabel REF", volTables: [table], activeVolTableId: table.id };
  approx(itemVolume(item), expectedOutput, 1e-12, "volume pekerjaan");

  // Kolom disembunyikan: data dan hasil tidak berubah.
  const hidden = {
    ...table,
    columns: table.columns.map((c) => (c.id === "cT" || c.id === "cLuas" ? { ...c, hidden: true } : c)),
  };
  approx(evaluateTableA12(hidden).output.value, expectedOutput, 1e-12, "keluaran saat kolom disembunyikan");
});
