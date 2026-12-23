// Tahap J · tugas 037 · agen 2 — regresi temuan I milik antarmuka:
// I-PF-02 basis termin terdokumentasi, I-PF-04 CSV = footer kanonis,
// I-PF-06 footer laporan netral, I-PF-07 Ctrl+Delete = hapus baris,
// I-PF-11 orientasi cetak otomatis, I-PF-03/12/13 pratinjau memakai builder Dokumen60.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { compute } from "../../src/domain/compute";
import { snapshotTermBasis } from "../../src/domain/revisionGuard";
import { buildRabCsv, choosePrintOrientation, rabCsvRows, reportFooterText } from "../../src/panels/exportFiles";
import { gridDeleteKeyAction } from "../../src/panels/gridIO";
import type { Project } from "../../src/domain/types";

const here = dirname(fileURLToPath(import.meta.url));
// Runner membundel tes ke folder temp: cari akar next dari cwd (diwarisi runner).
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src", "panels", "laporan.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const nextRoot = findNextRoot();

function proyekMarkup(): Project {
  return {
    id: "P-J2", hasModel: false,
    info: { name: "J2", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "", acuan: "", overhead: 5, profit: 10, ppn: 11, durasi: 4, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "ACT1", level: 0, type: "group", name: "Pekerjaan utama" },
      { id: "row-A", level: 1, type: "item", name: "Pekerjaan A", unit: "m2", qty: 1, price: 120000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    notes: {}, prog: {}, act: {},
    commercial: { retentionPct: 5, opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "" }], terms: [] },
  };
}

test("I-PF-02: basis termin = nilai RAB (row.total x pct), bukan totalDirect hasil balik markup", () => {
  const p = proyekMarkup();
  const row = compute(p).byId.get("ACT1")!;
  const basis = snapshotTermBasis(p, 0);
  assert.equal(row.total, 120000);
  assert.ok(Math.abs(row.totalDirect - 104347.826) < 0.01, `totalDirect lama ${row.totalDirect}`);
  assert.equal(basis["ACT1"]?.pct, 100);
  assert.equal(basis["ACT1"]?.amount, 120000, "basis terdokumentasi = nilai RAB, tanpa pembalikan markup");
});

test("I-PF-04: baris CSV RAB memakai basis kanonis yang sama dengan footer", () => {
  const rows = [
    { id: "g", type: "group" as const, no: "I", path: "I", name: "BAB", ahsp: "", unit: "", volume: 0, price: 0, total: 120000 },
    { id: "i", type: "item" as const, no: "1", path: "I·1", name: "Item", ahsp: "", unit: "m2", volume: 1, price: 120000, total: 120000 },
  ];
  const canon = new Map([["g", { qty: 0, hsp: 0, amount: 120000 }], ["i", { qty: 1, hsp: 120000, amount: 120000 }]]);
  const out = rabCsvRows(rows, canon, 15);
  assert.equal(out[0][6], 138000, "bab = alokasi markup kanonis");
  assert.equal(out[1][5], 138000, "harga satuan item = alokasi markup kanonis");
  assert.equal(out[1][6], 138000, "jumlah item = alokasi markup kanonis");
  const sum = { a: 138000, x: 0, dpp: 138000, ppnRate: 11, pajak: 15180, totalAkhir: 153180, bulat: 153000, pembulatan: -180 };
  const csv = buildRabCsv(out, sum);
  assert.match(csv, /"Jumlah";"";"";"";"";"";"138000"/, "footer 138000 ada di berkas yang sama");
  assert.match(csv, /"I·1";"Item";"";"m2";"1";"138000";"138000"/, "baris item 138000");
});

test("I-PF-06: footer laporan netral tanpa penanda generasi/simulasi", () => {
  const final = reportFooterText(false);
  assert.match(final, /Titik Rancang Estimator NEXT/);
  assert.doesNotMatch(final, /Putaran \d|simulasi/i);
  assert.match(reportFooterText(true), /data contoh/, "label hanya untuk proyek contoh");
});

test("I-PF-07: Delete polos menghapus isi sel, Ctrl/Command+Delete diteruskan ke perintah Hapus Baris", () => {
  assert.equal(gridDeleteKeyAction({ key: "Delete" }), "clear");
  assert.equal(gridDeleteKeyAction({ key: "Delete", ctrlKey: true }), "command");
  assert.equal(gridDeleteKeyAction({ key: "Delete", metaKey: true }), "command");
  assert.equal(gridDeleteKeyAction({ key: "Backspace", ctrlKey: true }), null);
});

test("I-PF-11: isi lebar otomatis dicetak lanskap dengan pemberitahuan, pilihan pengguna dihormati", () => {
  const sempit = choosePrintOrientation(700, { paper: "A4", orient: "portrait" });
  assert.equal(sempit.orient, "portrait");
  assert.equal(sempit.notice, "");
  const lebar = choosePrintOrientation(1000, { paper: "A4", orient: "portrait" });
  assert.equal(lebar.orient, "landscape");
  assert.match(lebar.notice, /lanskap otomatis/);
  const pilih = choosePrintOrientation(1000, { paper: "A4", orient: "landscape" });
  assert.equal(pilih.orient, "landscape");
  assert.equal(pilih.notice, "");
});

test("I-PF-03/12/13: pratinjau 01/02/04 memakai builder Dokumen60, bukan tabel legacy", () => {
  const src = readFileSync(join(nextRoot, "src", "panels", "laporan.tsx"), "utf8");
  for (const id of ["01", "02", "04"]) assert.ok(!src.includes(`effId === "${id}"`), `cabang legacy ${id} sudah tidak ada`);
  assert.match(src, /REPORT_BUILDERS\[effId\]/, "jalur builder Dokumen60 dipertahankan");
});
