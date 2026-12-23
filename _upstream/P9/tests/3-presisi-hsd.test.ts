// Uji regresi P9-3 - presisi angka dan perubahan HSD.
// - Presisi penuh internal; pembulatan hanya tampilan.
// - Ambiguitas desimal ditolak, bukan ditebak.
// - Perubahan HSD (harga satuan dasar) mengubah biaya, TIDAK mengubah volume manual/tabel.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compute } from "@/domain/compute";
import { switchSheet } from "@/domain/multiO";
import type { Project, VolumeTable, WorkItem } from "@/domain/types";
import { applyUniversal, previewUniversal, type UniversalEntry } from "@/domain/universalHsd";
import { cellDisplay, evaluateTable, setColumnDecimals } from "@/domain/volumeP2";
import { evaluateFormula, parseNumberText } from "@/domain/volumeP3";
import { buildVolumeDoc } from "@/domain/volumeP7";
import { cellIssues, detailVsRabDetailed, itemDetailValue, itemRabValue, validateFinal } from "@/domain/volumeP9";
import { multiTwoBuildings, proj, SHEET_A, SHEET_B } from "../support/fixture";
import { close, round } from "../support/num";
import { mulDec } from "../support/target";

const num = (r: ReturnType<typeof evaluateFormula>): number => {
  assert.equal(r.ok, true, r.ok ? "" : r.error);
  return (r as { ok: true; value: number }).value;
};

// ---------- presisi ----------

test("presisi: 1.293,991 x 72.745 (ribuan) = 94.131.375,295 (target desimal eksak BigInt)", () => {
  const target = mulDec("1293.991", "72745");
  assert.equal(target, "94131375.295");
  const got = num(evaluateFormula("=1.293,991*72.745", { decimalComma: true }));
  close(got, Number(target), 1e-6, "hasil mesin vs target eksak");
});

test("presisi: desimal koma dwi-arti ditolak di mode otomatis, tegas di mode eksplisit", () => {
  const auto = parseNumberText("1,234");
  assert.equal(auto.ok, false);
  assert.match(auto.error ?? "", /ambigu/);
  assert.equal(parseNumberText("1,234", true).value, 1.234);
  assert.equal(parseNumberText("1,234", false).value, 1234);
  assert.equal(num(evaluateFormula("=1,234", { decimalComma: true })), 1.234);
});

test("presisi: mode titik memperlakukan koma sebagai pemisah argumen (pesan galat kurang jelas)", () => {
  const r = evaluateFormula("=1,234", { decimalComma: false });
  assert.equal(r.ok, false);
  // Catatan bukti: pesan "angka \"\" tidak lengkap" tidak menjelaskan bahwa koma
  // bukan desimal pada mode titik; parseNumberText("1,234", false) = 1234.
  assert.match((r as { error: string }).error, /tidak lengkap/);
  assert.equal(parseNumberText("1,234", false).value, 1234);
});

test("presisi: mode koma menolak titik desimal tunggal (0.5 harus 0,5)", () => {
  const r = evaluateFormula("=0.5", { decimalComma: true });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /titik tidak sah/);
  assert.equal(num(evaluateFormula("=0,5", { decimalComma: true })), 0.5);
});

test("presisi: f64 apa adanya (0,1+0,2) tanpa pembulatan dini; tampilan boleh dibulatkan", () => {
  const v = num(evaluateFormula("=0,1+0,2", { decimalComma: true }));
  assert.equal(v, 0.1 + 0.2, "nilai internal harus f64 apa adanya");
  assert.equal(v === 0.3, false, "bukti bahwa tidak ada pembulatan dini");
  assert.equal(round(v, 2), 0.3);
});

test("presisi: ubah desimal tampilan tidak mengubah nilai tersimpan", () => {
  const t: VolumeTable = {
    id: "VT-P",
    name: "Presisi",
    schema: 1,
    columns: [
      { id: "C-P", name: "P", type: "number" },
      { id: "C-L", name: "L", type: "number" },
      { id: "C-OUT", name: "O", type: "formula", dec: 6, role: "output" },
    ],
    rows: [{ id: "R1", cells: { "C-P": { raw: "10,123456789", value: 10.123456789 }, "C-L": { raw: "3", value: 3 }, "C-OUT": { raw: "=C-P*C-L" } } }],
    outputColumnId: "C-OUT",
  };
  const before = evaluateTable(t);
  const full = before.rows[0].cells["C-OUT"].value as number;
  close(full, 30.370370367, 1e-9, "presisi penuh");
  const two = setColumnDecimals(t, "C-OUT", 2);
  const after = evaluateTable(two);
  assert.equal(after.rows[0].cells["C-OUT"].value, full, "nilai tersimpan tidak boleh berubah oleh presisi tampilan");
  assert.equal(cellDisplay(after.rows[0].cells["C-OUT"], two.columns.find((c) => c.id === "C-OUT")!), "30,37");
});

// ---------- rekonsiliasi detail vs RAB ----------

const reconItem = (over: Partial<WorkItem> = {}): WorkItem => ({
  id: "WI-R",
  level: 1,
  type: "item",
  name: "Rekon",
  unit: "m³",
  ...over,
});

test("rekonsiliasi: tabel aktif sah 9 menang atas qty manual 2 (delta 0, bukan selisih semu 7)", () => {
  // Parameter bernama ("Panjang") dan desimal koma ("0,5") harus dibaca
  // konteks P2/A12 yang sama, bukan arti kedua milik P9.
  const t: VolumeTable = {
    id: "VT-R",
    name: "Rekonsiliasi",
    schema: 1,
    columns: [
      { id: "R-P", name: "Panjang", type: "number", role: "dimension" },
      { id: "R-OUT", name: "Volume", type: "formula", role: "output" },
    ],
    rows: [{ id: "RR1", cells: { "R-P": { raw: "18", value: 18 }, "R-OUT": { raw: "=0,5*Panjang", value: 9 } } }],
    outputColumnId: "R-OUT",
  };
  const w = reconItem({ qty: 2, volTables: [t], activeVolTableId: "VT-R" });
  assert.equal(itemDetailValue(w), 9);
  assert.equal(itemRabValue(w), 9, "qty manual 2 tidak boleh menandingi tabel aktif 9");
  const row = detailVsRabDetailed(proj([w]))[0];
  assert.equal(row.detail, 9);
  assert.equal(row.rab, 9);
  assert.equal(row.delta, 0, "selisih semu 7 tidak boleh muncul");
});

test("rekonsiliasi: nol eksplisit diterbitkan; kosong, tidak sah dan siklus = NaN", () => {
  const table = (id: string, columns: VolumeTable["columns"], cells: Record<string, VolumeTable["rows"][number]["cells"][string]>): VolumeTable => ({
    id,
    name: id,
    schema: 1,
    columns,
    rows: [{ id: `${id}-R1`, cells }],
    outputColumnId: columns.find((c) => c.role === "output")?.id,
  });
  const pair = (id: string): VolumeTable["columns"] => [
    { id: `${id}-P`, name: "P", type: "number" },
    { id: `${id}-OUT`, name: "O", type: "formula", role: "output" },
  ];

  const zero = table("VT-Z", pair("Z"), { "Z-P": { raw: "0", value: 0 }, "Z-OUT": { raw: "=Z-P*5", value: 0 } });
  const wZero = reconItem({ qty: 0, volTables: [zero], activeVolTableId: "VT-Z" });
  assert.equal(itemDetailValue(wZero), 0, "nol eksplisit bukan kosong");
  assert.equal(itemRabValue(wZero), 0);
  assert.equal(detailVsRabDetailed(proj([wZero]))[0].delta, 0, "nol eksplisit vs nol eksplisit = delta 0");

  const empty = table("VT-E", pair("E"), { "E-P": { raw: "2", value: 2 }, "E-OUT": {} });
  const wEmpty = reconItem({ qty: 2, volTables: [empty], activeVolTableId: "VT-E" });
  assert.ok(Number.isNaN(itemDetailValue(wEmpty)), "keluaran kosong ≠ 0");
  assert.ok(Number.isNaN(itemRabValue(wEmpty)), "hasil tak lengkap tidak boleh jatuh ke qty");
  assert.ok(Number.isNaN(detailVsRabDetailed(proj([wEmpty]))[0].delta), "delta kosong bukan 0");

  const invalid = table("VT-X", pair("X"), { "X-P": { raw: "2", value: 2 }, "X-OUT": { raw: "=X-P/0" } });
  const wInvalid = reconItem({ volTables: [invalid], activeVolTableId: "VT-X" });
  assert.ok(Number.isNaN(itemDetailValue(wInvalid)), "hasil tidak sah bukan 0");
  assert.ok(Number.isNaN(itemRabValue(wInvalid)));
  const wInvalidLegacy = reconItem({ vol: [{ id: "VL", ket: "", kind: "n", n: 2 }], volTables: [invalid], activeVolTableId: "VT-X" });
  assert.ok(Number.isNaN(itemRabValue(wInvalidLegacy)), "tabel tidak sah menahan walau ada rincian lama");

  const cycle: VolumeTable = {
    id: "VT-C",
    name: "Siklus",
    schema: 1,
    columns: [
      { id: "C-A", name: "A", type: "formula", role: "output" },
      { id: "C-B", name: "B", type: "formula" },
    ],
    rows: [{ id: "CR1", cells: { "C-A": { raw: "=B1" }, "C-B": { raw: "=A1" } } }],
    outputColumnId: "C-A",
  };
  const wCycle = reconItem({ volTables: [cycle], activeVolTableId: "VT-C" });
  assert.ok(Number.isNaN(itemDetailValue(wCycle)), "siklus bukan angka");
  assert.ok(Number.isNaN(itemRabValue(wCycle)));

  const legacyZero = reconItem({ vol: [{ id: "VZ", ket: "", kind: "n", n: 0 }] });
  assert.equal(itemDetailValue(legacyZero), 0, "rincian lama nol eksplisit tetap 0");
  assert.equal(itemRabValue(legacyZero), 0);
  const legacyEmpty = reconItem({ vol: [{ id: "VE", ket: "", kind: "pl", n: 1, p: 2 }] });
  assert.ok(Number.isNaN(itemDetailValue(legacyEmpty)), "dimensi lama kosong = NaN");
  assert.ok(Number.isNaN(itemRabValue(legacyEmpty)));
});

// ---------- HSD ----------

const REF: UniversalEntry[] = [
  { code: "U.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: "L01", ref: "UJI-SE47|bidang:C.3|kode:U.01|hal:1" },
  { code: "U.03", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "UJI-SE47|bidang:C.3|kode:U.03|hal:2" },
];
const AT = "2026-12-19T00:00:00.000Z";
const hsdRow = (over: Record<string, unknown> = {}) => ({
  code: "U.01",
  kind: "upah",
  name: "Pekerja",
  unit: "OH",
  value: 200000,
  sourceId: "tenaga:3939",
  note: "simulasi",
  ...over,
});
const hsdDoc = (rows: unknown[]) => JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows });

function hsdProject(): Project {
  const p = multiTwoBuildings();
  const ia1 = p.items.find((x) => x.id === "IA-1")!;
  ia1.ahsp = "T.01";
  const ia3 = p.items.find((x) => x.id === "IA-3")!;
  ia3.ahsp = "T.01";
  return p;
}

const volumeOf = (p: Project, sheetId: string): [string, number][] =>
  compute(switchSheet(p, sheetId))
    .rows.filter((r) => r.type === "item")
    .map((r) => [r.id, r.volume]);

test("konteks rumus P9 sama dengan P2/A12: 0.5 ditolak mode koma, parameter bernama dikenal", () => {
  // Q10-P9: "0.5" ditolak P2/A12 (mode koma desimal); P9 harus melihat galat
  // yang sama dari evaluator yang sama, bukan menerima arti titik desimal.
  const t: VolumeTable = {
    id: "VT-K",
    name: "Konteks",
    schema: 1,
    columns: [
      { id: "K-P", name: "Panjang", type: "number" },
      { id: "K-OUT", name: "O", type: "formula", role: "output" },
    ],
    rows: [{ id: "KR1", cells: { "K-P": { raw: "4", value: 4 }, "K-OUT": { raw: "=0.5*K-P", value: 2 } } }],
    outputColumnId: "K-OUT",
  };
  const ev = evaluateTable(t);
  assert.equal(ev.rows[0].cells["K-OUT"].value, null, "P2 menolak 0.5 pada mode koma desimal");
  const sp = proj([{ id: "KI", level: 0, type: "item", name: "Konteks", unit: "m²", volTables: [t], activeVolTableId: "VT-K" }]);
  const issues = cellIssues(sp);
  assert.ok(
    issues.some((i) => /galat rumus/.test(i.msg) && /KR1\/K-OUT/.test(i.msg) && /titik tidak sah/.test(i.msg)),
    `P9 harus melihat galat 0.5 yang P2 laporkan: ${JSON.stringify(issues)}`,
  );
  assert.ok(!issues.some((i) => /dimensi wajib|nilai wajib/.test(i.msg)), `0.5 manual invalid bukan dimensi wajib: ${JSON.stringify(issues)}`);
  assert.ok(Number.isNaN(itemDetailValue(sp.items[0])), "hasil invalid diblokir NaN; cache 2 tidak diterbitkan");
  assert.equal(validateFinal(sp).blocked, true, "formula manual invalid menahan final");

  // Parameter bernama + desimal koma sah dalam konteks yang sama: "=0,5*Panjang".
  const tNamed: VolumeTable = {
    ...t,
    id: "VT-KN",
    columns: [
      { id: "K-P", name: "Panjang", type: "number", role: "dimension" },
      { id: "K-OUT", name: "O", type: "formula", role: "output" },
    ],
    rows: [{ id: "KR1", cells: { "K-P": { raw: "4", value: 4 }, "K-OUT": { raw: "=0,5*Panjang", value: 2 } } }],
  };
  assert.equal(evaluateTable(tNamed).rows[0].cells["K-OUT"].value, 2, "P2 menerima 0,5 dan parameter Panjang");
  const wNamed = { id: "KI", level: 0, type: "item" as const, name: "Konteks", unit: "m²", volTables: [tNamed], activeVolTableId: "VT-KN" };
  const issuesNamed = cellIssues(proj([wNamed]));
  assert.ok(!issuesNamed.some((i) => /galat rumus|dimensi wajib|nilai wajib|kedaluwarsa/.test(i.msg)), `konteks sama harus bersih: ${JSON.stringify(issuesNamed)}`);
  assert.equal(itemDetailValue(wNamed), 2);
});

test("konteks P9=A12: baris templat berisi rumus tanpa input bukan isi/galat, masukan eksplisit nol dihitung 0", () => {
  const cols: VolumeTable["columns"] = [
    { id: "TPL-P", name: "Panjang", type: "number", role: "dimension" },
    { id: "TPL-L", name: "Lebar", type: "number", role: "dimension" },
    { id: "TPL-OUT", name: "Volume", type: "formula", role: "output" },
  ];
  // Definisi templat A12: baris berisi RUMUS pada keluaran
  // ("=Panjang*Lebar") tanpa sel input non-formula terisi
  // (Panjang/Lebar hanya placeholder kosong) — bukan baris berisi
  // berbentuk keluaran kosong. Rumusnya belum dapat menghasilkan
  // angka selama dimensinya sengaja kosong, tanpa itu menjadi
  // dimensi wajib kosong pada baris nyata.
  const t: VolumeTable = {
    id: "VT-TPL", name: "Templat", schema: 1, columns: cols, outputColumnId: "TPL-OUT",
    rows: [
      { id: "TPL-TEM", cells: { "TPL-P": {}, "TPL-L": { raw: "", value: null }, "TPL-OUT": { raw: "=Panjang*Lebar" } } },
      { id: "TPL-NOL", cells: { "TPL-P": { raw: "0", value: 0 }, "TPL-L": { raw: "2", value: 2 }, "TPL-OUT": { raw: "=Panjang*Lebar", value: 0 } } },
    ],
  };
  const ev = evaluateTable(t);
  assert.equal(ev.output.filled, 1, "A12 hanya menghitung baris masukan eksplisit");
  assert.equal(ev.output.value, 0, "total A12 adalah nol eksplisit dari baris eksplisit");
  const w = reconItem({ qty: 99, volTables: [t], activeVolTableId: "VT-TPL" });
  assert.equal(itemDetailValue(w), 0, "nol eksplisit diterbitkan; baris templat tidak meracuni total");
  assert.equal(itemRabValue(w), 0, "qty manual 99 tidak menandingi tabel aktif yang sah");
  const issues = cellIssues(proj([w]));
  assert.ok(!issues.some((i) => i.rowId === "TPL-TEM"), `baris templat berisi rumus tanpa input bukan galat/dimensi/tanpa-angka: ${JSON.stringify(issues)}`);
  assert.ok(!issues.some((i) => i.rowId === "TPL-TEM" && /dimensi wajib|nilai wajib/.test(i.msg)), `templat berisi rumus bukan dimensi wajib kosong: ${JSON.stringify(issues)}`);
  assert.ok(!issues.some((i) => i.rowId === "TPL-TEM" && /tanpa angka/.test(i.msg)), `templat berisi rumus bukan keluaran tanpa angka: ${JSON.stringify(issues)}`);
  assert.ok(!issues.some((i) => i.rowId === "TPL-NOL"), `nol eksplisit bukan dimensi wajib kosong: ${JSON.stringify(issues)}`);
  // Templat saja (unfilled) berbeda dari tidak lengkap: tetap NaN, tak jatuh ke qty.
  const tEmpty: VolumeTable = { ...t, id: "VT-TPL0", rows: [{ id: "TPL-KOS", cells: { "TPL-P": {}, "TPL-L": { raw: "  ", value: null }, "TPL-OUT": { raw: "=Panjang*Lebar" } } }] };
  assert.equal(evaluateTable(tEmpty).output.filled, 0, "templat saja tidak terisi");
  const wEmpty = reconItem({ qty: 5, volTables: [tEmpty], activeVolTableId: "VT-TPL0" });
  assert.ok(Number.isNaN(itemDetailValue(wEmpty)), "tabel templat saja = unfilled NaN, bukan 0");
  assert.ok(Number.isNaN(itemRabValue(wEmpty)), "unfilled tidak jatuh ke qty 5");
  const issuesKos = cellIssues(proj([wEmpty]));
  assert.ok(!issuesKos.some((i) => i.rowId === "TPL-KOS"), "templat berisi rumus saja (unfilled) bukan galat rumus");
  assert.ok(!issuesKos.some((i) => /dimensi wajib|nilai wajib|tanpa angka|galat rumus/.test(i.msg)), `unfilled bukan dimensi wajib/keluaran tanpa angka: ${JSON.stringify(issuesKos)}`);
});

test("konteks P9=A12: dimensi wajib kosong vs wajib hilang vs formula manual invalid — semua NaN terblokir, pesan berbeda", () => {
  const dimCols: VolumeTable["columns"] = [
    { id: "D-P", name: "Panjang", type: "number", role: "dimension" },
    { id: "D-L", name: "Lebar", type: "number", role: "dimension" },
    { id: "D-OUT", name: "Volume", type: "formula", role: "output" },
  ];
  const mk = (id: string, columns: VolumeTable["columns"], row: VolumeTable["rows"][number]): VolumeTable => ({
    id, name: id, schema: 1, columns, rows: [row], outputColumnId: "D-OUT",
  });
  // 1) Dimensi wajib kosong: kolom Lebar ada, sel baris berisi kosong (bukan 0).
  const tDim = mk("VT-DIM", dimCols, { id: "DR1", cells: { "D-P": { raw: "2", value: 2 }, "D-L": {}, "D-OUT": { raw: "=Panjang*Lebar" } } });
  assert.equal(evaluateTable(tDim).rows[0].cells["D-OUT"].value, null, "P2 menolak dimensi wajib kosong");
  const wDim = reconItem({ qty: 7, volTables: [tDim], activeVolTableId: "VT-DIM" });
  assert.ok(Number.isNaN(itemDetailValue(wDim)), "dimensi wajib kosong NaN, bukan 0");
  assert.ok(Number.isNaN(itemRabValue(wDim)), "dimensi wajib kosong tidak jatuh ke qty 7");
  const issuesDim = cellIssues(proj([wDim]));
  assert.ok(issuesDim.some((i) => i.rowId === "DR1" && /dimensi wajib kosong/.test(i.msg)), `harus menyebut dimensi wajib kosong: ${JSON.stringify(issuesDim)}`);
  assert.ok(issuesDim.some((i) => i.rowId === "DR1" && /tanpa angka/.test(i.msg)), `keluaran baris berisi harus ditahan: ${JSON.stringify(issuesDim)}`);
  assert.equal(validateFinal(proj([wDim])).blocked, true, "dimensi wajib kosong menahan final");

  // 2) Dimensi wajib hilang: kolom Tinggi tidak ada sama sekali pada tabel aktif.
  const missCols: VolumeTable["columns"] = [
    { id: "D-P", name: "Panjang", type: "number", role: "dimension" },
    { id: "D-OUT", name: "Volume", type: "formula", role: "output" },
  ];
  const tMiss = mk("VT-MISS", missCols, { id: "MR1", cells: { "D-P": { raw: "2", value: 2 }, "D-OUT": { raw: "=Panjang*Tinggi" } } });
  assert.equal(evaluateTable(tMiss).rows[0].cells["D-OUT"].value, null, "P2 menolak parameter hilang");
  const wMiss = reconItem({ volTables: [tMiss], activeVolTableId: "VT-MISS" });
  assert.ok(Number.isNaN(itemDetailValue(wMiss)), "dimensi wajib hilang NaN");
  assert.ok(Number.isNaN(itemRabValue(wMiss)));
  const issuesMiss = cellIssues(proj([wMiss]));
  assert.ok(issuesMiss.some((i) => i.rowId === "MR1" && /galat rumus/.test(i.msg) && /parameter "Tinggi" tidak dikenal/.test(i.msg)), `harus galat parameter hilang: ${JSON.stringify(issuesMiss)}`);
  assert.ok(!issuesMiss.some((i) => /dimensi wajib kosong/.test(i.msg)), `kolom hilang bukan sel kosong: ${JSON.stringify(issuesMiss)}`);
  assert.equal(validateFinal(proj([wMiss])).blocked, true, "dimensi wajib hilang menahan final");

  // 3) Formula manual invalid: dimensi lengkap, rumus membagi nol.
  const tMan = mk("VT-MAN", dimCols, { id: "IR1", cells: { "D-P": { raw: "2", value: 2 }, "D-L": { raw: "3", value: 3 }, "D-OUT": { raw: "=Panjang*Lebar/0" } } });
  assert.equal(evaluateTable(tMan).rows[0].cells["D-OUT"].value, null, "P2 menolak bagi nol");
  const wMan = reconItem({ volTables: [tMan], activeVolTableId: "VT-MAN" });
  assert.ok(Number.isNaN(itemDetailValue(wMan)), "formula manual invalid NaN");
  assert.ok(Number.isNaN(itemRabValue(wMan)));
  const issuesMan = cellIssues(proj([wMan]));
  assert.ok(issuesMan.some((i) => i.rowId === "IR1" && /galat rumus/.test(i.msg) && /pembagian dengan nol/.test(i.msg)), `harus galat bagi nol: ${JSON.stringify(issuesMan)}`);
  assert.ok(!issuesMan.some((i) => /dimensi wajib|nilai wajib/.test(i.msg)), `manual invalid bukan dimensi wajib: ${JSON.stringify(issuesMan)}`);
  assert.equal(validateFinal(proj([wMan])).blocked, true, "formula manual invalid menahan final");
});

test("HSD: harga berubah, volume manual dan tabel TIDAK berubah", () => {
  const p = hsdProject();
  const beforeA = volumeOf(p, SHEET_A);
  const beforeB = volumeOf(p, SHEET_B);
  const beforeCost = compute(switchSheet(p, SHEET_A)).byId.get("IA-1")!;
  const pv = previewUniversal(p, hsdDoc([hsdRow()]), { refs: REF, at: AT });
  assert.deepEqual(pv.errors, [], JSON.stringify(pv.errors));
  const before = pv.totalBefore ?? 0;
  const after = pv.totalAfter ?? 0;
  assert.ok(after > before, `total HSD harus naik: ${before} -> ${after}`);
  const p2 = applyUniversal(p, hsdDoc([hsdRow()]), { refs: REF, at: AT });
  assert.notEqual(p2, p);
  assert.equal(p2.priceOv?.L01, 200000);
  assert.equal(p2.revision, 1);
  assert.deepEqual(volumeOf(p2, SHEET_A), beforeA, "volume sheet A tidak boleh berubah oleh HSD");
  assert.deepEqual(volumeOf(p2, SHEET_B), beforeB, "volume sheet B tidak boleh berubah oleh HSD");
  const afterCost = compute(switchSheet(p2, SHEET_A)).byId.get("IA-1")!;
  assert.equal(afterCost.volume, beforeCost.volume);
  assert.notEqual(afterCost.price, beforeCost.price, "harga satuan harus berubah");
  assert.notEqual(afterCost.total, beforeCost.total, "biaya harus berubah");
});

test("HSD: dokumen 08 sebelum/sesudah identik volumenya", () => {
  const p = hsdProject();
  const p2 = applyUniversal(p, hsdDoc([hsdRow()]), { refs: REF, at: AT });
  const sum = (x: Project) =>
    buildVolumeDoc(x, { scope: { sheetIds: [SHEET_A, SHEET_B] } }).groups.map((g) => [g.sheetId, g.itemId, g.total]);
  assert.deepEqual(sum(p2), sum(p));
});

test("HSD: proyek asal tidak termutasi oleh preview maupun apply", () => {
  const p = hsdProject();
  const snap = JSON.stringify(p);
  previewUniversal(p, hsdDoc([hsdRow()]), { refs: REF, at: AT });
  assert.equal(JSON.stringify(p), snap, "preview tidak boleh memutasi");
  applyUniversal(p, hsdDoc([hsdRow()]), { refs: REF, at: AT });
  assert.equal(JSON.stringify(p), snap, "apply mengembalikan proyek baru");
});
