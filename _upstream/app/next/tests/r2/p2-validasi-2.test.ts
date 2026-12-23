import test from "node:test";
import assert from "node:assert/strict";
import {
  checkRevisionChange, finalizationBlockers, snapshotTermBasis,
} from "../../src/domain/revisionGuard";
import { buildSample } from "../../src/data/sample";
import { createProject, getProject, mutate, openProject, revisionBlockStore, undo } from "../../src/state/project";
import type { Project } from "../../src/domain/types";

// Fixture sintetis meniru agregat reproduksi U06 (bukan salinan berkas asli):
// satu aktivitas, opname 100% minggu 0, termin bruto 120000, retensi 6000.
function project(): Project {
  return {
    id: "R2-VAL", hasModel: false,
    info: {
      name: "Validasi", lokasi: "Metro (sintetis)", tahun: 2026, pemilik: "Uji",
      sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 4, minggu: 0, luas: 0, lantai: 1,
    },
    items: [
      { id: "ACT1", level: 0, type: "group", name: "Pekerjaan utama" },
      { id: "row-A", level: 1, type: "item", name: "Pekerjaan A", unit: "m2", qty: 10, price: 12000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    notes: {}, prog: {}, act: {},
    commercial: {
      retentionPct: 5,
      opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "opname awal" }],
      terms: [],
    },
  };
}

function withTerm(p: Project): Project {
  const basis = snapshotTermBasis(p, 0);
  return {
    ...p,
    commercial: {
      ...p.commercial,
      terms: [{ id: "TRM-1", name: "Termin 1", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000, basis }],
    },
  };
}

test("basis terbeku saat penerbitan: aktivitas ACT1 = 120000 pada opname 100%", () => {
  const p = project();
  const basis = snapshotTermBasis(p, 0);
  assert.equal(basis["ACT1"]?.amount, 120000);
  assert.equal(basis["ACT1"]?.pct, 100);
});

test("guard: tambah lingkup sesudah termin ditolak (volume, harga, hapus, opname lama, ubah termin)", () => {
  const before = withTerm(project());
  const qty = checkRevisionChange(before, {
    ...before,
    items: before.items.map((i) => (i.id === "row-A" ? { ...i, qty: 282.5 } : i)), // → Rp3.390.000
  });
  assert.equal(qty.ok, false);
  assert.match(qty.reasons.join(";"), /termin|revisi/i);
  const price = checkRevisionChange(before, {
    ...before,
    items: before.items.map((i) => (i.id === "row-A" ? { ...i, price: 13000 } : i)),
  });
  assert.equal(price.ok, false);
  const del = checkRevisionChange(before, { ...before, items: before.items.filter((i) => i.id !== "row-A") });
  assert.equal(del.ok, false);
  const opnameLama = checkRevisionChange(before, {
    ...before,
    commercial: { ...before.commercial, opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 50, note: "ubah" }] },
  });
  assert.equal(opnameLama.ok, false);
  const ubahTermin = checkRevisionChange(before, {
    ...before,
    commercial: { ...before.commercial, terms: [{ ...before.commercial!.terms![0], gross: 3390000 }] },
  });
  assert.equal(ubahTermin.ok, false);
});

test("guard: edit tak terkait tetap boleh (item baru, nama, opname minggu mendatang)", () => {
  const before = withTerm(project());
  const tambah = checkRevisionChange(before, {
    ...before,
    items: [...before.items, { id: "row-B", level: 1, type: "item" as const, name: "Baru", unit: "m2", qty: 1, price: 1000 }],
  });
  assert.equal(tambah.ok, true, tambah.reasons.join(";"));
  const nama = checkRevisionChange(before, {
    ...before,
    items: before.items.map((i) => (i.id === "row-A" ? { ...i, name: "Nama baru" } : i)),
  });
  assert.equal(nama.ok, true, nama.reasons.join(";"));
  const opnameMaju = checkRevisionChange(before, {
    ...before,
    commercial: {
      ...before.commercial,
      opname: [...(before.commercial!.opname ?? []), { id: "OP-2", week: 2, activityId: "ACT1", pct: 100, note: "berikutnya" }],
    },
  });
  assert.equal(opnameMaju.ok, true, opnameMaju.reasons.join(";"));
});

test("riwayat lama tanpa basis: finalisasi ditahan dengan alasan ambigu (tidak mengarang alokasi)", () => {
  const legacy = project();
  legacy.commercial = {
    retentionPct: 5,
    opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "lama" }],
    terms: [{ id: "TRM-L", name: "Termin lama", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000 }],
  };
  const blockers = finalizationBlockers(legacy);
  assert.ok(blockers.length >= 1);
  assert.match(blockers.join(";"), /ambigu|ditahan/i);
  assert.deepEqual(finalizationBlockers(withTerm(project())), []);
});

test("store:mutate sesudah termin menolak ubah volume, undo aman, edit tak terkait lolos", () => {
  const id = createProject("Validasi Guard", "Metro (sintetis)", false);
  openProject(id);
  mutate("Siapkan aktivitas", (p) => ({
    ...p,
    info: { ...p.info, overhead: 0, profit: 0, ppn: 0 },
    items: [
      { id: "ACT1", level: 0, type: "group" as const, name: "Pekerjaan utama" },
      { id: "row-A", level: 1, type: "item" as const, name: "Pekerjaan A", unit: "m2", qty: 10, price: 12000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    commercial: { retentionPct: 5, opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "awal" }], terms: [] },
  }));
  const withBasis = withTerm(getProject()!);
  mutate("Terbitkan termin", () => withBasis);
  assert.equal(getProject()?.commercial?.terms?.[0]?.basis?.["ACT1"]?.amount, 120000);
  const undoDepth = (getProject(), true);
  void undoDepth;
  mutate("Ubah volume sesudah termin", (p) => ({
    ...p,
    items: p.items.map((i) => (i.id === "row-A" ? { ...i, qty: 282.5 } : i)),
  }));
  assert.equal(getProject()?.items.find((i) => i.id === "row-A")?.qty, 10); // tidak berubah
  assert.match(revisionBlockStore.get().reason ?? "", /termin|revisi/i);
  undo(); // pulihkan ke sebelum termin terbit (jalur undo melewati guard)
  assert.equal(getProject()?.commercial?.terms?.length ?? 0, 0);
});

test("proyek baru kosong: tanpa nama sumber Semarang/simulasi; contoh hanya eksplisit berlabel", () => {
  const id = createProject("Kosong Metro", "Metro, Lampung (sintetis)", false);
  openProject(id);
  const p = getProject()!;
  assert.equal(p.items.length, 0);
  assert.equal(p.info.priceBookId, undefined);
  assert.doesNotMatch(p.info.sumberHarga, /Semarang|simulasi/i);
  assert.doesNotMatch(p.info.acuan, /simulasi/i);
  const sample = buildSample();
  assert.equal(sample.sample, true);
  assert.match(sample.info.sumberHarga, /simulasi/i); // contoh eksplisit tetap berlabel simulasi
});
