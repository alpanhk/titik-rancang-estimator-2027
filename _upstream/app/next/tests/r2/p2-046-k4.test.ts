// Agen 4, putaran K-1 (tugas 046): tes untuk K-F-01 dan K-F-02.
// K-F-01: baris status Final Account (50) tidak boleh berada di kolom uang
//         (kolom "Nilai (Rp)" melebar 1057 px karena teks panjang nowrap).
// K-F-02: label overhead AHSP (04) terformat, tanpa artefak floating point.
// Jangkar MANDAT tetap dijaga: 153.180/153.000 dan 4.327.335.
// Jalankan: node tests/run-report-group.mjs tests/r2/p2-046-k4.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { summarize } from "@/domain/compute";
import { cellVal } from "@/domain/reports/contract";
import { ctxOf60 } from "@/domain/reports";
import { G1 } from "@/domain/reports/g1";
import { G6 } from "@/domain/reports/g6";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

function makeProject(items: WorkItem[], info: Partial<ProjectInfo> = {}, extra: Partial<Project> = {}): Project {
  return {
    id: "P-046-UJI",
    info: {
      name: "Proyek Uji K1", lokasi: "", tahun: 2026, pemilik: "PT Uji", sumberHarga: "uji", acuan: "",
      overhead: 0, profit: 0, ppn: 0, durasi: 6, minggu: 2, luas: 0, lantai: 1, ...info,
    },
    items, notes: {}, sched: {}, prog: {}, act: {}, hasModel: false, ...extra,
  };
}
const it = (partial: Partial<WorkItem> & Pick<WorkItem, "id" | "type" | "name">): WorkItem => ({ level: 0, ...partial });
const semuaTeks = (doc: { sections: { rows: unknown[][] }[] }): string =>
  doc.sections.flatMap((s) => s.rows).flat().map((v) => String(cellVal(v as never) ?? "")).join(" ");

test("K-F-01: sel kolom uang Final Account hanya angka; status ada di bagian teks", () => {
  const p = makeProject([
    it({ id: "g1", type: "group", name: "Grup A" }),
    it({ id: "i1", level: 1, type: "item", name: "Item A", unit: "m2", qty: 2, price: 50000 }),
  ], { durasi: 4, minggu: 2 }, {
    sched: { g1: { start: 0, dur: 4 } },
    prog: { g1: 50 },
    commercial: {
      terms: [{ id: "TRM1", name: "Termin 1", week: 1, gross: 50000, retention: 2500, downPayment: 0, previous: 0, net: 47500 }],
      payments: [{ id: "PAY1", week: 2, termId: "TRM1", amount: 47500, note: "uji" }],
    },
  });
  const doc = G6["50"](ctxOf60(p));
  for (const s of doc.sections) {
    const idxUang = s.columns.map((c, i) => (c.kind === "money" ? i : -1)).filter((i) => i >= 0);
    for (const r of s.rows) {
      for (const i of idxUang) {
        const v = cellVal(r[i] as never);
        assert.ok(typeof v === "number" || v === null,
          `sel non-angka di kolom uang bagian "${s.title}": ${String(v)}`);
      }
    }
  }
  assert.match(semuaTeks(doc), /lunas|Belum lunas/i, "status pelunasan tetap tercetak");
});

test("K-F-02: label overhead AHSP terformat 15%, tanpa 14.999…", () => {
  const p = makeProject([
    it({ id: "i1", type: "item", name: "Item A", unit: "m3", qty: 10, ahsp: "SYN-A" }),
  ], { overhead: 5, profit: 10 }, {
    customResources: [{ id: "SYN-M", kind: "bahan", name: "Material Uji", unit: "kg", price: 113000 }],
    customAhsp: [{ code: "SYN-A", name: "Analisa Uji A", unit: "m3", comps: [["SYN-M", 1]] }],
  });
  const doc = G1["04"](ctxOf60(p));
  const teks = semuaTeks(doc);
  const label = teks.match(/Overhead & profit ([^%]+)% dari biaya langsung/)?.[1];
  assert.ok(label !== undefined, `label overhead tidak ditemukan: ${teks.slice(0, 300)}`);
  assert.match(String(label), /^\d+(,\d{1,2})?$/, `persen tidak terformat: ${label}`);
  assert.equal(String(label), "15", `persen harus 15, bukan ${label}`);
});

test("Jangkar MANDAT tetap: 153.180/153.000 dan 4.327.335", () => {
  const satu = makeProject([
    it({ id: "i1", type: "item", name: "Satu", unit: "m3", qty: 12, ahsp: "SYN-A" }),
  ], { overhead: 5, profit: 10, ppn: 11, rounding: 1000, roundDown: true, durasi: 1, minggu: 0 }, {
    customResources: [{ id: "SYN-M", kind: "bahan", name: "Material Uji", unit: "kg", price: 10000 }],
    customAhsp: [{ code: "SYN-A", name: "Analisa Uji Satu", unit: "m3", comps: [["SYN-M", 1]] }],
  });
  const s1 = summarize(satu);
  assert.equal(Math.round(s1.totalAkhir * 100) / 100, 153180);
  assert.equal(s1.bulat, 153000);

  const tiga = makeProject([
    it({ id: "i1", type: "item", name: "A", unit: "m3", qty: 10, ahsp: "SYN-A" }),
    it({ id: "i2", type: "item", name: "B", unit: "m3", qty: 5, ahsp: "SYN-B" }),
    it({ id: "i3", type: "item", name: "C", unit: "m3", qty: 2, ahsp: "SYN-C" }),
  ], { overhead: 5, profit: 10, ppn: 11, rounding: 1000, roundDown: true }, {
    customResources: [{ id: "SYN-M", kind: "bahan", name: "Material Uji", unit: "kg", price: 113000 }],
    customAhsp: [
      { code: "SYN-A", name: "A", unit: "m3", comps: [["SYN-M", 1]] },
      { code: "SYN-B", name: "B", unit: "m3", comps: [["SYN-M", 2]] },
      { code: "SYN-C", name: "C", unit: "m3", comps: [["SYN-M", 5]] },
    ],
  });
  const s3 = summarize(tiga);
  assert.equal(Math.round(s3.totalAkhir * 100) / 100, 4327335);
});
