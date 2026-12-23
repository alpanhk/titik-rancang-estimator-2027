// A23 · Integrator Estimator: pemasangan panel input per ID laporan, persistensi impor
// (addendum/harian/alatSmkk) pada skema proyek desktop lama & baru, dokumen 10/11/34/39/40
// (lengkap vs ditahan), dan EVM 47 = 48.
// Jalankan dari W/next: node tests/run-report-group.mjs tests/a23-integrasi.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildSample, emptyProject } from "@/data/sample";
import { ctxOf60 } from "@/domain/reports";
import { cellVal, type ReportDoc } from "@/domain/reports/contract";
import { G1 } from "@/domain/reports/g1";
import { G5 } from "@/domain/reports/g5";
import { G6 } from "@/domain/reports/g6";
import { emitReportsXlsx } from "@/domain/reports/xlsxEmit";
import { convertNextJsonCopy } from "@/adapters/n4JsonConverter";
import { serializeProjectPayload, validateImported } from "@/state/project";
import type { Project } from "@/domain/types";
import { AdendumInputs } from "@/panels/AdendumInputs";
import { AlatSmkkInputs } from "@/panels/AlatSmkkInputs";
import { EvmReportView } from "@/panels/EvmReport";
import { HarianInputs } from "@/panels/HarianInputs";

// ---------- pembacaan sumber (runner membundel tes ke folder temp, jadi cari akar lewat cwd) ----------
const here = dirname(fileURLToPath(import.meta.url));
function nextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src", "panels", "laporan.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..");
}
const read = (rel: string) => readFileSync(join(nextRoot(), "src", rel), "utf8");

// ---------- data sintetis lengkap (semua milik pengguna; bukan tarif resmi) ----------
const ALAT_SMKK = {
  alat: [
    {
      id: "AL-1", kode: "E.01", nama: "Excavator", satuan: "jam", jam: 4,
      komponen: [
        { id: "K-1", kelompok: "kepemilikan" as const, nama: "Depresiasi", satuan: "jam", koefisien: 1, harga: 100000 },
        { id: "K-2", kelompok: "operasi" as const, nama: "Bahan bakar", satuan: "liter", koefisien: 2, harga: 15000 },
      ],
    },
  ],
  smkk: [{ id: "S-1", kategori: "RKK", uraian: "APD pekerja", satuan: "orang", koefisien: 10, harga: 25000 }],
};
const HARIAN = [
  { id: "HD-1", tanggal: "2026-08-04", catatan: "Galian tanah", cuaca: "Cerah", tenaga: 4 },
  { id: "HD-2", tanggal: "2026-08-05", catatan: "Pengecoran", tenaga: 6 },
];
const ADDENDUM = {
  kontrakAwal: 1000000000,
  entries: [
    { id: "ADD-1", kind: "addendum" as const, nomor: "ADD-01", tanggal: "2026-08-10", dasar: "BA-01", penambahan: 50000000, pengurangan: 0, saldoAwal: 1000000000, saldoAkhir: 1050000000 },
    { id: "CCO-1", kind: "cco" as const, nomor: "CCO-01", tanggal: "2026-08-12", dasar: "BA-02", penambahan: 0, pengurangan: 10000000, saldoAwal: 1050000000, saldoAkhir: 1040000000 },
  ],
};
// Proyek dasar kecil yang dapat diekspor-impor (proyek contoh bawaan memuat baris volume
// pengurang ber-n negatif yang memang ditolak validateImported; bukan urusan integrasi ini).
const dasar = (): Project => ({
  ...emptyProject("P-A23", "Proyek Uji A23", "Uji", false),
  items: [
    { id: "gA", level: 0, type: "group", name: "Pekerjaan A" },
    { id: "iA", level: 1, type: "item", name: "Item A", unit: "m3", qty: 2, price: 100000 },
  ],
  sched: { gA: { start: 0, dur: 4 } },
  schedule: { calendar: { startDate: "2026-08-03", workdays: [1, 2, 3, 4, 5, 6], holidays: [] } },
  commercial: {
    opname: [{ id: "OP-1", week: 2, activityId: "gA", pct: 50, note: "Opname 50%" }],
    actualEntries: [{ id: "AC-1", week: 1, activityId: "gA", category: "Material", amount: 50000, note: "Material" }],
  },
});
const lengkap = (): Project => ({ ...dasar(), alatSmkk: structuredClone(ALAT_SMKK), harian: structuredClone(HARIAN), addendum: structuredClone(ADDENDUM) });
const json = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ---------- 1. wiring panel laporan ----------
test("A23-wiring: LaporanDoc memasang input per ID laporan dan EVM 47 dari builder G6", () => {
  const src = read("panels/laporan.tsx");
  for (const [komp, berkas] of [["AlatSmkkInputs", "AlatSmkkInputs"], ["HarianInputs", "HarianInputs"], ["AdendumInputs", "AdendumInputs"], ["EvmReportView", "EvmReport"]] as const) {
    assert.match(src, new RegExp(`import \\{ ${komp} \\} from "\\./${berkas}"`), `${komp} diimpor`);
    assert.match(src, new RegExp(`<${komp}[ />]`), `${komp} dirender`);
  }
  assert.match(src, /effId === "10" \|\| effId === "11"/, "Alat & SMKK dipasang untuk 10/11");
  assert.match(src, /effId === "34"/, "Harian dipasang untuk 34");
  assert.match(src, /effId === "39" \|\| effId === "40"/, "Addendum dipasang untuk 39/40");
  assert.match(src, /<EvmReportView p=\{p\} \/>/, "47 memakai tampilan EVM yang sama dengan Excel");
  // Input tidak boleh disembunyikan oleh status penahan dokumen.
  assert.doesNotMatch(src, /blockers\.length === 0 && \(effId === "10"/, "input tidak digerbangi blockers");
  assert.match(src, /lap-input-host/, "input punya wadah sendiri di luar .paper (tidak tercetak)");
  assert.match(src, /@media print\{\.lap-input-host\{display:none!important\}\}/, "wadah input disembunyikan saat cetak");
});

// ---------- 2. persistensi impor skema baru ----------
test("A23-impor: addendum/harian/alatSmkk bertahan utuh lewat serializeProjectPayload → validateImported", () => {
  const p = lengkap();
  const v = validateImported(JSON.parse(serializeProjectPayload(p)));
  assert.ok(typeof v === "object", `impor ditolak: ${String(v)}`);
  if (typeof v === "string") return;
  assert.deepEqual(json(v.project.addendum), json(ADDENDUM));
  assert.deepEqual(json(v.project.harian), json(HARIAN));
  assert.deepEqual(json(v.project.alatSmkk), json(ALAT_SMKK));
});

test("A23-impor: data rusak ditolak utuh dengan alasan, bukan dibuang diam-diam", () => {
  const cases: [string, Record<string, unknown>, RegExp][] = [
    ["addendum", { addendum: { entries: [{ id: "X", kind: "cco" }] } }, /addendum/i],
    ["harian", { harian: [{ id: "HD-X", tanggal: "2026-08-04", catatan: "ok", tenaga: "empat" }] }, /harian/i],
    ["alatSmkk", { alatSmkk: { alat: [{ id: "AL-X", komponen: [], jam: -1 }], smkk: [] } }, /alatSmkk/i],
  ];
  for (const [label, patch, pola] of cases) {
    const raw = JSON.parse(serializeProjectPayload({ ...dasar(), ...patch }));
    const v = validateImported(raw);
    assert.equal(typeof v, "string", `${label}: harus ditolak`);
    assert.match(String(v), pola);
  }
});

test("A23-impor: konverter skema lama→baru (N4) mempertahankan addendum/harian/alatSmkk", () => {
  const r = convertNextJsonCopy(serializeProjectPayload(lengkap()), { scenarioId: "A23", sourceFileName: "a23.json", targetFileName: "a23-copy.json" });
  assert.equal(r.ok, true, r.error);
  const v = validateImported(JSON.parse(r.targetText ?? "null"));
  assert.ok(typeof v === "object", `hasil konversi ditolak impor: ${String(v)}`);
  if (typeof v === "string") return;
  assert.deepEqual(json(v.project.addendum), json(ADDENDUM));
  assert.deepEqual(json(v.project.harian), json(HARIAN));
  assert.deepEqual(json(v.project.alatSmkk), json(ALAT_SMKK));
});

test("A23-impor: proyek lama tanpa medan baru tetap sah dan tidak dikarangkan", () => {
  const v = validateImported(JSON.parse(serializeProjectPayload(dasar())));
  assert.ok(typeof v === "object", `impor ditolak: ${String(v)}`);
  if (typeof v === "string") return;
  assert.equal(v.project.addendum, undefined);
  assert.equal(v.project.harian, undefined);
  assert.equal(v.project.alatSmkk, undefined);
});

// ---------- 3. dokumen 10/11/34/39/40: lengkap vs kosong ----------
const DOCS: [string, (p: Project) => ReportDoc][] = [
  ["10", (p) => G1["10"](ctxOf60(p))],
  ["11", (p) => G1["11"](ctxOf60(p))],
  ["34", (p) => G5["34"](ctxOf60(p))],
  ["39", (p) => G5["39"](ctxOf60(p))],
  ["40", (p) => G5["40"](ctxOf60(p))],
];

test("A23-dokumen: 10/11/34/39/40 final dengan data lengkap", () => {
  const p = lengkap();
  for (const [id, build] of DOCS) {
    const d = build(p);
    assert.equal(d.blockers.length, 0, `${id} masih ditahan: ${d.blockers.join(" || ")}`);
    assert.ok(d.sections.length > 0, `${id} tanpa seksi`);
  }
});

test("A23-dokumen: 10/11/34/39/40 ditahan saat data kosong (bukan angka karangan)", () => {
  const p = emptyProject("P-KOSONG", "Kosong", "", false);
  for (const [id, build] of DOCS) {
    const d = build(p);
    assert.ok(d.blockers.length > 0, `${id} tidak menahan final saat kosong`);
  }
});

test("A23-xlsx: data lengkap 10/11/34/39/40 ikut pada paket Excel", () => {
  const p = lengkap();
  const teks: [string, string][] = [["10", "Excavator"], ["11", "APD pekerja"], ["34", "Galian tanah"], ["39", "CCO-01"], ["40", "ADD-01"]];
  for (const [id, bukti] of teks) {
    const d = DOCS.find(([x]) => x === id)![1](p);
    const bytes = emitReportsXlsx([d], p);
    assert.equal(new TextDecoder().decode(bytes.slice(0, 2)), "PK", `${id} bukan paket xlsx`);
    assert.match(Buffer.from(bytes).toString("latin1"), new RegExp(bukti), `${id} tidak memuat ${bukti}`);
  }
});

// ---------- 4. EVM 47 = 48 ----------
test("A23-evm: angka layar 47 sama dengan 48 pada kolom yang sama", () => {
  const ctx = ctxOf60(buildSample());
  const r47 = G6["47"](ctx).sections[0].rows[0].map(cellVal);
  const r48 = G6["48"](ctx).sections[0].rows[0].map(cellVal);
  assert.equal(r47[0], r48[0], "BAC");
  assert.equal(r47[2], r48[1], "EV");
  assert.equal(r47[3], r48[2], "AC");
  assert.equal(r47[4], r48[3], "CPI");
});

// ---------- 5. komponen input siap dipasang tanpa props ----------
test("A23-panel: input diekspor bernama tanpa props", () => {
  // Runner Node tanpa DOM: yang dibuktikan adalah modul beserta impornya ter-resolve dan
  // komponen berparameter nol (dipasang tanpa props oleh LaporanDoc).
  for (const k of [AlatSmkkInputs, HarianInputs, AdendumInputs]) {
    assert.equal(typeof k, "function");
    assert.equal(k.length, 0);
  }
  assert.equal(typeof EvmReportView, "function");
});

// ---------- 6. sumber pembaruan HSD di UI ----------
test("A23-hsd: panel Database memakai jalur HSD bersama, bukan pembaruan paralel", () => {
  const db = read("panels/database.tsx");
  assert.match(db, /TrHsdImportSection/, "impor TR-HSD dipasang di Database");
  assert.match(db, /applyInternalPrice/, "edit harga master lewat jalur HSD bersama");
  const uni = read("panels/UniversalHsd.tsx");
  assert.match(uni, /executeTrHsdApply/, "UI memakai gerbang penerapan bersama");
  assert.match(uni, /mutate\(/, "penerapan lewat satu transaksi undo");
  assert.doesNotMatch(uni, /priceOv\[[^\]]+\]\s*=/, "UI tidak menulis priceOv langsung");
});
