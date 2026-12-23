// Uji A18: laporan 39/40 (CCO/VO & addendum) + input addendum tersimpan di Project.
// Fixture sintetis deterministik sama pola dengan reports-g5.test.ts:
// kontrak Rp400.000 (gA Rp100rb + gB Rp300rb), durasi 8, minggu laporan 5, overhead/PPN 0.
// Termin: T1 mgg3 gross80rb, T2 mgg5 gross180rb (Σ gross 260rb) — hanya acuan, bukan addendum.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute, reportWeekOf, summarize } from "@/domain/compute";
import { cellVal } from "@/domain/reports/contract";
import { G5 } from "@/domain/reports/g5";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import {
  addAddendumEntry, auditAddendum, emptyAddendumEntry, nextAddendumNumber,
  parseAddendumImport, removeAddendumEntry, setAddendumKontrakAwal, updateAddendumEntry,
} from "@/domain/addendum";
import type { AddendumEntry, AddendumState } from "@/domain/addendum";
import type { CommercialState, Project, ProjectInfo, WorkItem } from "@/domain/types";
import { serializeProjectPayload } from "@/state/project";

const val = (c: unknown): string | number | null => cellVal(c as never);
const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function commercialFixture(): CommercialState {
  return {
    retentionPct: 5,
    downPaymentPct: 10,
    opname: [
      { id: "OP-1", week: 3, activityId: "gA", pct: 80, note: "Opname A mgg 3" },
      { id: "OP-2", week: 5, activityId: "gB", pct: 60, note: "Opname B mgg 5" },
    ],
    actualEntries: [
      { id: "AC-1", week: 2, activityId: "gA", category: "Material", amount: 40000, note: "Material A" },
      { id: "AC-2", week: 5, activityId: "gB", category: "Tenaga kerja", amount: 50000, note: "Upah B" },
    ],
    terms: [
      { id: "TRM-1", name: "Termin 1", week: 3, gross: 80000, retention: 4000, downPayment: 8000, previous: 0, net: 68000 },
      { id: "TRM-2", name: "Termin 2", week: 5, gross: 180000, retention: 9000, downPayment: 18000, previous: 80000, net: 153000 },
    ],
    payments: [{ id: "PAY-1", week: 4, termId: "TRM-1", amount: 68000, note: "Lunas Termin 1" }],
  };
}

function makeP(over: Partial<Project> = {}): Project {
  const info: ProjectInfo = {
    name: "Proyek Uji A18", lokasi: "Uji", tahun: 2026, pemilik: "Pemilik Uji", sumberHarga: "Master uji", acuan: "Uji",
    overhead: 0, profit: 0, ppn: 0, durasi: 8, minggu: 5, luas: 0, lantai: 1,
  };
  const it = (x: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...x });
  const items: WorkItem[] = [
    it({ id: "gA", type: "group", name: "Aktivitas A" }),
    it({ id: "iA", level: 1, type: "item", name: "Pekerjaan A", unit: "unit", qty: 1, price: 100000 }),
    it({ id: "gB", type: "group", name: "Aktivitas B" }),
    it({ id: "iB", level: 1, type: "item", name: "Pekerjaan B", unit: "unit", qty: 1, price: 300000 }),
  ];
  return {
    id: "P-A18-UJI", info, items, notes: {}, sched: { gA: { start: 0, dur: 4 }, gB: { start: 4, dur: 4 } },
    prog: {}, act: {}, hasModel: false, commercial: commercialFixture(), ...over,
  };
}
const ctxOf = (p: Project) => ({ p, c: compute(p), sum: summarize(p), week: reportWeekOf(p, 5) });
const entry = (over: Partial<AddendumEntry> & Pick<AddendumEntry, "id" | "kind" | "nomor">): AddendumEntry => ({
  tanggal: "2026-08-01", dasar: "BA uji", penambahan: 0, pengurangan: 0, ...over,
});

test("A18: proyek lama tanpa addendum tetap menahan 39 dan 40 seperti sebelumnya", () => {
  const ctx = ctxOf(makeP());
  const d39 = G5["39"](ctx);
  assert.ok(d39.blockers.some((b) => /CCO\/VO ditahan/.test(b)));
  assert.equal(d39.sections.length, 1);
  assert.match(d39.sections[0].title ?? "", /Ditahan/);
  const d40 = G5["40"](ctx);
  assert.ok(d40.blockers.some((b) => /Addendum belum ada/.test(b)));
  assert.equal(val(d40.sections[0].rows[0][1]), 400000);
  assert.equal(val(d40.sections[0].rows[1][1]), "belum ada");
  assert.equal(val(d40.sections[0].rows[2][1]), "belum ada");
});

test("A18: 40 rantai addendum tervalidasi; saldo akhir bukan jumlah saldo", () => {
  const addendum: AddendumState = {
    kontrakAwal: 400000,
    entries: [
      entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", tanggal: "2026-08-01", penambahan: 50000, saldoAwal: 400000, saldoAkhir: 450000 }),
      entry({ id: "A-2", kind: "addendum", nomor: "ADD-02", tanggal: "2026-08-08", pengurangan: 10000, saldoAwal: 450000, saldoAkhir: 440000 }),
    ],
  };
  const p = makeP({ addendum });
  const d = G5["40"](ctxOf(p));
  assert.deepEqual(d.blockers, []);
  assert.equal(val(d.sections[0].rows[0][1]), 400000); // kontrak awal
  assert.equal(val(d.sections[0].rows[4][1]), 40000); // neto
  assert.equal(val(d.sections[0].rows[5][1]), 440000); // kontrak akhir tervalidasi
  assert.equal(d.terbilang, 440000);
  const row2 = d.sections[1].rows[1];
  assert.equal(val(row2[8]), 450000); // saldo awal = saldo akhir dokumen sebelumnya
  assert.equal(val(row2[9]), 440000);
  const a = auditAddendum(p, 400000);
  assert.equal(a.totalPerubahan, 40000); // bukan 450000 + 440000
  assert.equal(a.saldoAkhir, 440000);
  assert.equal(a.valid, true);
});

test("A18: 39 hanya CCO/VO aktif; yang tercakup addendum tidak dijumlahkan", () => {
  const addendum: AddendumState = {
    kontrakAwal: 400000,
    entries: [
      entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 30000 }),
      entry({ id: "C-1", kind: "cco", nomor: "CCO-01", penambahan: 30000, indukId: "A-1" }),
      entry({ id: "V-1", kind: "vo", nomor: "VO-01", pengurangan: 5000 }),
    ],
  };
  const d = G5["39"](ctxOf(makeP({ addendum })));
  assert.deepEqual(d.blockers, []);
  const foot = d.sections[0].foot![0];
  assert.equal(val(foot[4]), 0); // CCO tercakup tidak ikut
  assert.equal(val(foot[5]), 5000);
  assert.equal(val(foot[6]), -5000);
  assert.equal(d.sections[1].rows[0][0], "CCO-01");
  assert.match(String(d.sections[1].rows[0][4]), /tidak dijumlahkan/);
  assert.equal(d.terbilang, null); // neto negatif tidak dieja sebagai nol
});

test("A18: addendum murni menahan 39 dan diarahkan ke laporan 40", () => {
  const addendum: AddendumState = { entries: [entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 1000 })] };
  const d = G5["39"](ctxOf(makeP({ addendum })));
  assert.ok(d.blockers.some((b) => /belum ada dokumen berjenis CCO atau VO/.test(b)));
  assert.match(d.sections[0].title ?? "", /Ditahan/);
});

test("A18: nomor ganda dikarantina sehingga tidak dihitung dua kali", () => {
  const addendum: AddendumState = {
    entries: [
      entry({ id: "A-1", kind: "cco", nomor: "CCO-01", penambahan: 10000 }),
      entry({ id: "A-2", kind: "cco", nomor: "cco-01", penambahan: 10000 }),
    ],
  };
  const a = auditAddendum(makeP({ addendum }), 400000);
  assert.equal(a.rows[1].status, "ganda");
  assert.equal(a.totalPerubahan, 10000); // hanya kemunculan pertama
  assert.equal(a.valid, false);
  const d = G5["39"](ctxOf(makeP({ addendum })));
  assert.ok(d.blockers.some((b) => /ganda/.test(b)));
  assert.match(d.sections[1].title ?? "", /dikarantina/);
});

test("A18: saldo tersimpan tidak cocok menahan final tanpa angka tervalidasi", () => {
  const addendum: AddendumState = {
    kontrakAwal: 400000,
    entries: [entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 50000, saldoAkhir: 999999 })],
  };
  const d = G5["40"](ctxOf(makeP({ addendum })));
  assert.ok(d.blockers.some((b) => /saldo akhir tersimpan/.test(b)));
  assert.equal(d.terbilang, null);
  assert.equal(val(d.sections[0].rows[5][1]), "belum tervalidasi");
});

test("A18: identitas kosong dan tanggal mundur ditandai, rantai tidak diklaim", () => {
  const addendum: AddendumState = {
    entries: [
      entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", tanggal: "2026-08-10", penambahan: 1000 }),
      entry({ id: "A-2", kind: "addendum", nomor: "ADD-02", tanggal: "2026-08-01", penambahan: 1000, dasar: "" }),
    ],
  };
  const a = auditAddendum(makeP({ addendum }), 400000);
  assert.ok(a.rows[1].issues.some((i) => /lebih awal/.test(i)));
  assert.ok(a.rows[1].issues.some((i) => /dasar belum diisi/.test(i)));
  assert.equal(a.saldoAkhir, null);
  assert.equal(a.valid, false);
});

test("A18: termin lama bukan addendum dan tidak menambah kontrak akhir", () => {
  const addendum: AddendumState = { kontrakAwal: 400000, entries: [entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 50000 })] };
  const d = G5["40"](ctxOf(makeP({ addendum })));
  assert.deepEqual(d.blockers, []);
  assert.equal(val(d.sections[0].rows[5][1]), 450000); // bukan 450000 + 260000 termin
  const termin = d.sections.find((s) => /Termin lama/.test(s.title ?? ""));
  assert.ok(termin);
  assert.equal(val(termin!.rows[1][1]), 260000); // Σ gross termin hanya acuan
  assert.match(String(termin!.rows[1][2]), /tidak ditambahkan/);
});

test("A18: Excel 39/40 formula aktif hanya pada kolom yang aman", () => {
  const addendum: AddendumState = {
    kontrakAwal: 400000,
    entries: [
      entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 50000 }),
      entry({ id: "C-1", kind: "cco", nomor: "CCO-01", penambahan: 20000 }),
      entry({ id: "V-1", kind: "vo", nomor: "VO-01", pengurangan: 5000 }),
    ],
  };
  const p = makeP({ addendum });
  const ctx = ctxOf(p);
  const bytes39 = emitReportXlsx(G5["39"](ctx), p);
  assert.equal(bytes39[0], 0x50);
  assert.equal(bytes39[1], 0x4b); // PK
  const x39 = new TextDecoder().decode(bytes39);
  assert.match(x39, /SUM\(E\d+:E\d+\)<\/f><v>20000<\/v>/);
  assert.match(x39, /SUM\(F\d+:F\d+\)<\/f><v>5000<\/v>/);
  assert.match(x39, /SUM\(G\d+:G\d+\)<\/f><v>15000<\/v>/);
  assert.ok(!/<f>SUM\(H\d/.test(x39), "saldo akhir 39 tidak boleh dijumlahkan");

  const x40 = new TextDecoder().decode(emitReportXlsx(G5["40"](ctx), p));
  assert.match(x40, /SUM\(F\d+:F\d+\)<\/f><v>70000<\/v>/); // penambahan semua dokumen aktif
  assert.match(x40, /SUM\(G\d+:G\d+\)<\/f><v>5000<\/v>/);
  assert.match(x40, /SUM\(H\d+:H\d+\)<\/f><v>65000<\/v>/);
  assert.ok(!/<f>SUM\(I\d/.test(x40), "saldo awal 40 tidak boleh dijumlahkan");
  assert.ok(!/<f>SUM\(J\d/.test(x40), "saldo akhir 40 tidak boleh dijumlahkan");
});

test("A18: addendum ikut terserialisasi pada payload proyek", () => {
  const addendum: AddendumState = {
    kontrakAwal: 400000,
    entries: [entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 50000 })],
  };
  const payload = JSON.parse(serializeProjectPayload(makeP({ addendum }))) as { project: Project };
  assert.equal(payload.project.addendum?.entries?.[0].nomor, "ADD-01");
  assert.equal(payload.project.addendum?.kontrakAwal, 400000);
});

test("A18: parser impor menolak data rusak dan pengubah proyek tidak membuat langkah kosong", () => {
  assert.equal(parseAddendumImport(undefined), undefined);
  const ok = parseAddendumImport({
    kontrakAwal: 400000,
    entries: [entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 50000, saldoAwal: 400000, saldoAkhir: 450000 })],
  });
  assert.ok(typeof ok === "object" && ok !== null);
  assert.equal((ok as AddendumState).entries?.[0].nomor, "ADD-01");
  assert.match(String(parseAddendumImport({ entries: [{ id: "x" }] })), /impor ditolak/);
  assert.match(String(parseAddendumImport({ entries: "bukan" })), /bukan daftar/);
  assert.match(String(parseAddendumImport({ entries: [entry({ id: "A-1", kind: "cco", nomor: "C-01" }), entry({ id: "A-1", kind: "cco", nomor: "C-02" })] })), /id entri ganda/);

  const p0 = makeP({
    addendum: {
      entries: [
        entry({ id: "A-1", kind: "addendum", nomor: "ADD-01", penambahan: 1000 }),
        entry({ id: "C-1", kind: "cco", nomor: "CCO-01", indukId: "A-1" }),
      ],
    },
  });
  assert.equal(updateAddendumEntry(p0, "A-1", { penambahan: 1000 }), p0); // tidak berubah → objek sama
  const p1 = updateAddendumEntry(p0, "A-1", { penambahan: 2000 });
  assert.notEqual(p1, p0);
  const p2 = removeAddendumEntry(p1, "A-1");
  assert.equal(p2.addendum?.entries?.find((e) => e.id === "C-1")?.indukId, null);
  const p3 = setAddendumKontrakAwal(p2, 400000);
  assert.equal(p3.addendum?.kontrakAwal, 400000);
  assert.equal(setAddendumKontrakAwal(p3, 400000), p3);
  assert.equal(nextAddendumNumber("cco", p2.addendum?.entries ?? []), "CCO-02");
  const p4 = addAddendumEntry(p2, emptyAddendumEntry("vo", "V-9", "VO-09"));
  assert.equal(p4.addendum?.entries?.length, 2);
  approx(compute(p4).total, 400000); // data addendum tidak mengubah hitungan RAB
});
