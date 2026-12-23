// Uji cakupan Kurva S (P1-01): empat pilihan eksplisit (RAB aktif, Gedung aktif,
// gedung terpilih, seluruh proyek), fixture audit 100/50/62,5%, tanggal mulai
// berbeda, gedung belum terjadwal, nilai nol, pergantian sheet, dan kesamaan
// angka UI/Kendali dengan Dokumen 29 + ekspor XLSX.
// Jalankan dari app/next:
//   node tests/run-report-group.mjs tests/multiO/7c-cakupan.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { switchSheet } from "@/domain/multiO";
import { kendaliO, resolveScheduleScope, type O7Node } from "@/domain/multiO7";
import { scheduleCalendarValid, scheduleCoverage, scheduleReconciliation } from "@/domain/scheduleCoverage";
import { ctxOf60 } from "@/domain/reports";
import { G4 } from "@/domain/reports/g4";
import { emitReportXlsx } from "@/domain/reports/xlsxEmit";
import { openXlsx, parseCells } from "../../../../P9/support/xlsx";
import type { Project, ProjectInfo, WorkItem } from "@/domain/types";

const approx = (a: number | null | undefined, b: number, eps = 1e-9) => {
  assert.ok(a !== null && a !== undefined, `nilai kosong, diharapkan ${b}`);
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
};
const finite = (a: number | null | undefined) => assert.ok(typeof a === "number" && isFinite(a), `${a} bukan angka terbatas`);

interface GroupSpec { id: string; start: number; dur: number; price: number }
function mkSheet(id: string, groups: GroupSpec[], o: { info?: Partial<ProjectInfo>; calendar?: string } = {}): Project {
  const items: WorkItem[] = [];
  const sched: Project["sched"] = {};
  for (const g of groups) {
    items.push({ id: g.id, level: 0, type: "group", name: `Bab ${g.id}` });
    sched[g.id] = { start: g.start, dur: g.dur };
    items.push({ id: `${g.id}-I`, level: 1, type: "item", name: `Item ${g.id}`, unit: "m2", qty: 1, price: g.price });
  }
  return {
    id,
    info: { name: `Sheet ${id}`, lokasi: "Sintetis", tahun: 2026, pemilik: "Uji", sumberHarga: "Sintetis", acuan: "Uji", overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 2, luas: 0, lantai: 1, ...o.info },
    items, notes: {}, sched, prog: {}, act: {}, hasModel: false,
    schedule: { calendar: { startDate: o.calendar ?? "2026-01-05", workdays: [1, 2, 3, 4, 5, 6], holidays: [] } },
  };
}
const node = (id: string, kind: O7Node["kind"], parentId: string | null, name: string): O7Node => ({ id, kind, parentId, name });
function multi(root: Project, activeId: string, nodes: O7Node[], sheets: Record<string, Project>): Project {
  return { ...root, multiRab: { version: 1, activeId, nodes, sheets } } as Project;
}

// Dua gedung: A bernilai 100.000 (selesai minggu 2), B bernilai 300.000 (separuh minggu 2).
const gedungAB = (bStart = 0, bCalendar = "2026-01-05") => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, price: 100000 }]);
  // Kontrak A1: semua sheet berbagi identitas kontainer proyek induk.
  const b: Project = { ...mkSheet("PB", [{ id: "gB", start: bStart, dur: 4, price: 300000 }], { calendar: bCalendar }), id: a.id };
  return multi(a, "RA", [
    node("GA", "gedung", null, "Gedung A"),
    node("RA", "rab", "GA", "RAB A"),
    node("GB", "gedung", null, "Gedung B"),
    node("RB", "rab", "GB", "RAB B"),
  ], { RB: b });
};

test("P1-01 resolve: empat cakupan eksplisit dan label yang jelas", () => {
  const p = gedungAB();
  const aktif = resolveScheduleScope(p, "aktif");
  assert.equal(aktif.mode, "aktif");
  assert.equal(aktif.onlyActive, true);
  assert.equal(aktif.rootId, undefined);
  assert.equal(aktif.error, undefined);
  assert.match(aktif.label, /RAB aktif/);

  const semua = resolveScheduleScope(p, "semua");
  assert.equal(semua.mode, "semua");
  assert.equal(semua.rootId, undefined);
  assert.equal(semua.onlyActive, undefined);
  assert.equal(semua.error, undefined);

  const gedungAktif = resolveScheduleScope(p, "gedung-aktif");
  assert.equal(gedungAktif.mode, "gedung-aktif");
  assert.equal(gedungAktif.buildingId, "GA");
  assert.equal(gedungAktif.rootId, "GA");
  assert.match(gedungAktif.label, /Gedung A/);

  const terpilih = resolveScheduleScope(p, "gedung:GB");
  assert.equal(terpilih.mode, "gedung");
  assert.equal(terpilih.buildingId, "GB");
  assert.equal(terpilih.rootId, "GB");
  assert.match(terpilih.label, /Gedung B/);

  // Kosong = bawaan RAB aktif (perilaku lama Dokumen 29).
  assert.equal(resolveScheduleScope(p, "").mode, "aktif");
  assert.equal(resolveScheduleScope(p, undefined).mode, "aktif");
});

test("P1-01 resolve: nilai tidak sah ditahan dengan alasan, tidak jatuh ke RAB aktif", () => {
  const p = gedungAB();
  for (const [scope, pola] of [["gedung:hilang", /tidak ditemukan/], ["gedung:RA", /bukan gedung/], ["ngawur", /tidak dikenal/]] as const) {
    const r = resolveScheduleScope(p, scope);
    assert.ok(r.error, `${scope} harus memberi alasan`);
    assert.match(r.error!, pola);
    assert.equal(r.rootId, undefined, `${scope} tidak boleh memberi rootId`);
  }
  // Gedung aktif tidak ada bila sheet aktif berada langsung di akar.
  const p2 = multi(mkSheet("PA", [{ id: "gA", start: 0, dur: 2, price: 1000 }]), "RA",
    [node("RA", "rab", null, "RAB A")], {});
  assert.match(resolveScheduleScope(p2, "gedung-aktif").error ?? "", /tidak ditemukan/);
  // Proyek tunggal: hanya satu RAB, semua cakupan menunjuk isi yang sama tanpa error.
  const tunggal = resolveScheduleScope(mkSheet("PS", [{ id: "g", start: 0, dur: 1, price: 1 }]), "gedung:X");
  assert.equal(tunggal.error, undefined);
  assert.equal(tunggal.rootId, undefined);
});

test("P1-01 fixture audit: Gedung A minggu 2 = 100%, Gedung B = 50%, gabungan berbobot = 62,5%", () => {
  const p = gedungAB();
  const semua = kendaliO(p, { week: 2 });
  const a = semua.sheets.find((s) => s.id === "RA")!;
  const b = semua.sheets.find((s) => s.id === "RB")!;
  approx(a.planPct, 100);
  approx(b.planPct, 50);
  approx(semua.points[2].planPct, 62.5);
  approx(a.weight, 0.25);
  approx(b.weight, 0.75);
  // Cakupan per gedung memakai angka masing-masing, bukan rata-rata sederhana.
  approx(kendaliO(p, { rootId: "GA", week: 2 }).points[2].planPct, 100);
  approx(kendaliO(p, { rootId: "GB", week: 2 }).points[2].planPct, 50);
  approx(kendaliO(p, { rootId: "GB", week: 2 }).points.at(-1)?.planCost, 300000);
});

test("P1-01 RAB aktif (onlyActive) mengikuti sheet aktif, bukan seluruh proyek", () => {
  const p = gedungAB();
  const aktifA = kendaliO(p, { onlyActive: true, week: 2 });
  assert.deepEqual(aktifA.sheets.map((s) => s.id), ["RA"]);
  approx(aktifA.points[2].planPct, 100);
  const aktifB = kendaliO(switchSheet(p, "RB"), { onlyActive: true, week: 2 });
  assert.deepEqual(aktifB.sheets.map((s) => s.id), ["RB"]);
  approx(aktifB.points[2].planPct, 50);
  approx(aktifB.points.at(-1)?.planCost, 300000);
});

test("P1-01 tanggal mulai berbeda: kalender diselaraskan absolut, bukan dipaksa minggu 0", () => {
  const p = gedungAB(0, "2026-01-12"); // B mulai sepekan setelah A
  const k = kendaliO(p, { week: 3 });
  assert.equal(k.anchorDate, "2026-01-05");
  approx(k.sheets.find((s) => s.id === "RB")!.offsetWeeks, 1);
  // Minggu global 3 = minggu lokal 2 untuk B: B 50%, A 100% -> gabungan 62,5%.
  approx(k.points[3].planPct, 62.5);
  approx(k.points[3].planCost, 250000);
  // Dokumen 29 memakai titik Kendali yang sama untuk cakupan yang sama.
  const doc = G4["29"]({ ...ctxOf60(p), scheduleScope: "semua" });
  assert.deepEqual(doc.blockers, []);
  const rows = doc.sections[0].rows;
  approx(Number(rows[3][2]), 62.5);
  approx(Number(rows.at(-1)?.[4]), 400000);
});

test("P1-01 gedung belum terjadwal: nol PV dengan peringatan, bukan angka karangan", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, price: 100000 }]);
  const b: Project = { ...mkSheet("PB", [{ id: "gB", start: 0, dur: 4, price: 300000 }]), id: a.id, sched: {} };
  const p = multi(a, "RA", [node("GA", "gedung", null, "Gedung A"), node("RA", "rab", "GA", "RAB A"), node("GB", "gedung", null, "Gedung B"), node("RB", "rab", "GB", "RAB B")], { RB: b });
  const k = kendaliO(p, { rootId: "GB", week: 2 });
  assert.ok(k.issues.some((i) => i.code === "tanpa-jadwal" && i.sheetId === "RB"));
  approx(k.points[2].planPct, 0);
  approx(k.points.at(-1)?.planCost, 0);
  approx(k.totals.dasar, 300000); // nilai RAB tetap dilaporkan
  const doc = G4["29"]({ ...ctxOf60(p), scheduleScope: "gedung:GB" });
  assert.ok(doc.blockers.some((m) => /kalender yang sah/.test(m)));
});

test("P1-01 nilai nol: tidak NaN/Infinity; bobot nol tidak menggeser persentase", () => {
  const a = mkSheet("PA", [{ id: "gA", start: 0, dur: 2, price: 100000 }]);
  const b: Project = { ...mkSheet("PB", [{ id: "gB", start: 0, dur: 4, price: 0 }]), id: a.id };
  const p = multi(a, "RA", [node("RA", "rab", null, "A"), node("RB", "rab", null, "B")], { RB: b });
  const k = kendaliO(p, { week: 2 });
  approx(k.sheets.find((s) => s.id === "RB")!.weight, 0);
  approx(k.points[2].planPct, 100);
  approx(k.points.at(-1)?.planCost, 100000);
  for (const pt of k.points) { finite(pt.planPct); finite(pt.progressPct); finite(pt.planCost); }
  // Semua nol: persentase total null (tidak ada pembagi), titik tetap 0 dan terbatas.
  const nol = multi(mkSheet("PZ", [{ id: "gZ", start: 0, dur: 2, price: 0 }]), "RZ", [node("RZ", "rab", null, "Z")], {});
  const kz = kendaliO(nol, { week: 1 });
  assert.equal(kz.totals.planPct, null);
  approx(kz.points[1].planPct, 0);
  approx(kz.points[1].planCost, 0);
  for (const pt of kz.points) { finite(pt.planPct); finite(pt.progressPct); finite(pt.planCost); }
});

test("P1-01 pergantian sheet: cakupan gedung dan seluruh proyek stabil, RAB aktif mengikuti", () => {
  const p = gedungAB();
  const build = (project: Project, scope: string) => G4["29"]({ ...ctxOf60(project), scheduleScope: scope });
  // gedung-aktif sengaja mengikuti sheet aktif, jadi yang diuji di sini hanya cakupan tetap.
  for (const scope of ["semua", "gedung:GA", "gedung:GB"]) {
    assert.deepEqual(build(p, scope).sections, build(switchSheet(p, "RB"), scope).sections, `cakupan ${scope} berubah saat pindah sheet`);
  }
  assert.match(build(switchSheet(p, "RB"), "gedung-aktif").sections[0].title ?? "", /Gedung B/);
  // RAB aktif memang harus berubah ketika sheet aktif berganti.
  const aktif = (project: Project) => G4["29"](ctxOf60(project)).sections[0].rows.at(-1)?.[3];
  assert.equal(aktif(p), 100000);
  assert.equal(aktif(switchSheet(p, "RB")), 300000);
});

test("P1-01 Dokumen 29 = Kendali per cakupan (minggu 2 dan PV akhir)", () => {
  const p = gedungAB();
  const cases: [string, number, number][] = [
    ["semua", 62.5, 400000],
    ["gedung:GA", 100, 100000],
    ["gedung:GB", 50, 300000],
  ];
  for (const [scope, pct2, pv] of cases) {
    const doc = G4["29"]({ ...ctxOf60(p), scheduleScope: scope });
    assert.deepEqual(doc.blockers, [], scope);
    const rows = doc.sections[0].rows;
    approx(Number(rows[2][2]), pct2);
    approx(Number(rows.at(-1)?.[4]), pv);
    const k = kendaliO(p, { ...(scope === "semua" ? {} : { rootId: scope.slice(7) }), week: 2 });
    approx(k.points[2].planPct, pct2);
    approx(k.points.at(-1)?.planCost, pv);
  }
  // Cakupan gedung aktif = gedung leluhur sheet aktif (A), sama dengan gedung:GA.
  assert.deepEqual(
    G4["29"]({ ...ctxOf60(p), scheduleScope: "gedung-aktif" }).sections,
    G4["29"]({ ...ctxOf60(p), scheduleScope: "gedung:GA" }).sections,
  );
});

test("P1-01 cakupan dinormalisasi: spasi tidak mengubah arti, nilai tak dikenal ditahan di Dokumen 29", () => {
  const p = gedungAB();
  const build = (project: Project, scope: string) => G4["29"]({ ...ctxOf60(project), scheduleScope: scope });
  assert.deepEqual(build(p, " aktif ").sections, build(p, "aktif").sections);
  for (const bad of ["ngawur", "gedung:hilang", "gedung:RA"]) {
    const doc = build(p, bad);
    assert.ok(doc.blockers.length > 0, `${bad} harus ditahan dengan alasan`);
  }
});

test("P1-01 ekspor XLSX seluruh proyek membaca kembali PV gabungan", () => {
  const p = gedungAB();
  const report = G4["29"]({ ...ctxOf60(p), scheduleScope: "semua" });
  const cells = openXlsx(emitReportXlsx(report, p)).sheets.flatMap((sheet) => parseCells(sheet.xml));
  assert.ok(cells.some((cell) => Number(cell.v) === 400000), "PV akhir Rp400.000 ada di XLSX");
  assert.ok(cells.some((cell) => Number(cell.v) === 62.5), "rencana minggu 2 62,5% ada di XLSX");
  assert.ok(cells.some((cell) => cell.text?.includes("Gedung A")), "RAB gedung A tercantum");
  assert.ok(cells.some((cell) => cell.text?.includes("Gedung B")), "RAB gedung B tercantum");
});

test("UAT03-JADWAL jadwal lengkap sah: rekonsiliasi setara dengan basis yang sama bertahan", () => {
  const p = mkSheet("PUAT-LENGKAP", [
    { id: "gA", start: 0, dur: 2, price: 100000 },
    { id: "gB", start: 0, dur: 2, price: 300000 },
  ]);
  const sebelum = JSON.stringify(p);
  // Kalender bawaan/kosong dan ISO nyata sama-sama sah; kalender absent pun sah.
  assert.equal(scheduleCalendarValid(p), true);
  assert.equal(scheduleCalendarValid(mkSheet("PUAT-BAWAAN", [{ id: "gA", start: 0, dur: 1, price: 1 }], { calendar: "" })), true);
  assert.equal(scheduleCalendarValid({ ...p, schedule: undefined }), true);

  const cov = scheduleCoverage(p);
  assert.equal(cov.budget, 400000);
  assert.equal(cov.scheduled, 400000);
  assert.equal(cov.unscheduled, 0);
  assert.equal(cov.contract, 400000);
  assert.equal(cov.scheduledContract, 400000);
  assert.equal(cov.unscheduledContract, 0);
  assert.deepEqual(cov.unscheduledItems, []);

  const r = scheduleReconciliation(p);
  // Status summarize(p) dan baris compute(p) adalah basis yang sama dengan
  // scheduleCoverage default, jadi rekonsiliasi sah tidak boleh berubah.
  assert.equal(r.calendarValid, true);
  assert.equal(r.jumlahItem, 2);
  assert.equal(r.jumlahItemTerjadwal, 2);
  assert.equal(r.cakupanLengkap, true);
  assert.equal(r.persenCakupanLangsung, 100);
  assert.equal(r.persenCakupanKontrak, 100);
  assert.equal(r.activityCount, 2);
  assert.equal(r.activityInvalid, 0);
  assert.equal(r.activityContract, 400000);
  assert.equal(r.activityDirect, 400000);
  assert.equal(r.selisih, 0);
  assert.equal(r.nominalSama, true);
  assert.equal(r.setara, true);
  assert.equal(r.terjelaskan, true);
  assert.equal(r.perluPerhatian, false);
  assert.deepEqual(r.warnings, []);
  assert.equal(JSON.stringify(p), sebelum, "nominal RAB, sched, dan tanggal kalender tidak dimutasi");
});

test("UAT03-JADWAL kalender tak sah: cakupan 0% tidak pernah ditandai setara", () => {
  const p = mkSheet("PUAT-KALENDER", [
    { id: "gA", start: 0, dur: 2, price: 100000 },
    { id: "gB", start: 0, dur: 2, price: 300000 },
  ], { calendar: "2026-02-31" });
  const sebelum = JSON.stringify(p);
  assert.equal(scheduleCalendarValid(p), false, "tanggal berpola ISO tetapi tidak nyata tetap tidak sah");

  // Turunan default dari tanggal tersimpan dan flag eksplisit harus memberi hasil sama.
  for (const r of [scheduleReconciliation(p), scheduleReconciliation(p, { calendarValid: false })]) {
    assert.equal(r.calendarValid, false);
    assert.equal(r.coverage.budget, 400000);
    assert.equal(r.coverage.scheduled, 0);
    assert.equal(r.coverage.unscheduled, 400000);
    assert.equal(r.coverage.contract, 400000);
    assert.equal(r.coverage.scheduledContract, 0);
    assert.equal(r.coverage.unscheduledContract, 400000);
    assert.equal(r.coverage.unscheduledItems.length, 2);
    assert.ok(r.coverage.unscheduledItems.every((i) => /kalender.*tidak sah/.test(i.reason)));
    assert.equal(r.jumlahItem, 2);
    assert.equal(r.jumlahItemTerjadwal, 0);
    assert.equal(r.cakupanLengkap, false);
    assert.equal(r.persenCakupanLangsung, 0);
    assert.equal(r.persenCakupanKontrak, 0);
    // Kegiatan daun sah menurut minggu relatif tetap dijumlahkan apa adanya,
    // sehingga nominal tampak sama — tetapi itu bukan kesetaraan.
    assert.equal(r.activityCount, 2);
    assert.equal(r.activityContract, 400000);
    assert.equal(r.selisih, 0);
    assert.equal(r.nominalSama, true);
    assert.equal(r.setara, false);
    assert.equal(r.terjelaskan, false);
    assert.equal(r.selisihKegiatan, -400000);
    assert.equal(r.perluPerhatian, true);
    assert.ok(r.warnings.some((w) => /Tanggal mulai kalender jadwal tidak sah/.test(w)));
    assert.ok(r.warnings.some((w) => /gerbang kalender/.test(w)));
    assert.ok(r.warnings.some((w) => /belum dapat dinyatakan setara/.test(w)));
    assert.ok(r.warnings.some((w) => /cakupan jadwal dihitung 0%/.test(w)));
  }
  assert.equal(scheduleCoverage(p).scheduledContract, 0);
  assert.equal(p.schedule?.calendar?.startDate, "2026-02-31", "tanggal pengguna tidak diperbaiki diam-diam");
  assert.equal(JSON.stringify(p), sebelum);
});

test("UAT03-JADWAL kosong: tanpa kegiatan selisih dijelaskan item, tanpa item tidak ada basis setara", () => {
  const pTanpaKegiatan = { ...mkSheet("PUAT-KOSONG", [
    { id: "gA", start: 0, dur: 2, price: 100000 },
    { id: "gB", start: 0, dur: 2, price: 300000 },
  ]), sched: {} };
  const r = scheduleReconciliation(pTanpaKegiatan);
  assert.equal(r.activityCount, 0);
  assert.equal(r.activityContract, 0);
  assert.equal(r.selisih, 400000);
  assert.equal(r.nominalSama, false);
  assert.equal(r.setara, false);
  assert.equal(r.terjelaskan, true);
  assert.equal(r.cakupanLengkap, false);
  assert.equal(r.persenCakupanLangsung, 0);
  assert.equal(r.persenCakupanKontrak, 0);
  assert.equal(r.jumlahItemTerjadwal, 0);
  assert.equal(r.coverage.unscheduledItems.length, 2);
  assert.ok(r.coverage.unscheduledItems.every((i) => /Tidak ada aktivitas jadwal yang mencakup pekerjaan/.test(i.reason)));
  assert.equal(r.perluPerhatian, true);
  assert.ok(r.warnings.some((w) => /Belum ada kegiatan terjadwal; seluruh nilai RAB 400000 belum masuk jadwal/.test(w)));
  assert.ok(r.warnings.some((w) => /seluruh selisih itu adalah nilai 2 item yang belum tercakup jadwal/.test(w)));

  const pTanpaItem = { ...mkSheet("PUAT-TANPA-ITEM", []), sched: {} };
  const rz = scheduleReconciliation(pTanpaItem);
  assert.equal(rz.jumlahItem, 0);
  assert.equal(rz.jumlahItemTerjadwal, 0);
  assert.equal(rz.activityContract, 0);
  assert.equal(rz.selisih, 0);
  assert.equal(rz.nominalSama, true);
  assert.equal(rz.setara, false, "0 = 0 tanpa item/kegiatan bukan bukti kesetaraan");
  assert.equal(rz.cakupanLengkap, false);
  assert.equal(rz.persenCakupanLangsung, null);
  assert.equal(rz.persenCakupanKontrak, null);
  assert.equal(rz.perluPerhatian, true);
  assert.ok(rz.warnings.some((w) => /tidak ada basis untuk menyatakan kesetaraan/.test(w)));
  assert.ok(rz.warnings.some((w) => /tidak ada item RAB sebagai pembanding/.test(w)));
});

test("UAT03-JADWAL bobot nol: persen null, nol terjadwal sah tetap setara, nol tak terjadwal/tak sah tidak", () => {
  const pTerjadwal = mkSheet("PUAT-NOL-OK", [{ id: "gZ", start: 0, dur: 2, price: 0 }]);
  const covOk = scheduleCoverage(pTerjadwal);
  assert.equal(covOk.budget, 0);
  assert.equal(covOk.contract, 0);
  assert.deepEqual(covOk.unscheduledItems, []);
  const rOk = scheduleReconciliation(pTerjadwal);
  assert.equal(rOk.jumlahItem, 1);
  assert.equal(rOk.jumlahItemTerjadwal, 1);
  assert.equal(rOk.cakupanLengkap, true);
  assert.equal(rOk.persenCakupanLangsung, null, "pembagi nol: bukan 0%, bukan NaN");
  assert.equal(rOk.persenCakupanKontrak, null);
  assert.equal(rOk.activityCount, 1);
  assert.equal(rOk.activityContract, 0);
  finite(rOk.activityContract);
  assert.equal(rOk.selisih, 0);
  assert.equal(rOk.nominalSama, true);
  assert.equal(rOk.setara, true, "item nol yang benar-benar terjadwal sah memenuhi syarat kesetaraan");
  assert.equal(rOk.perluPerhatian, false);
  assert.deepEqual(rOk.warnings, []);

  const pBelum = { ...mkSheet("PUAT-NOL-BELUM", [{ id: "gZ", start: 0, dur: 2, price: 0 }]), sched: {} };
  const rBelum = scheduleReconciliation(pBelum);
  assert.equal(rBelum.coverage.unscheduledItems.length, 1);
  assert.equal(rBelum.coverage.unscheduledItems[0].amount, 0);
  assert.equal(rBelum.coverage.unscheduledItems[0].contract, 0);
  assert.equal(rBelum.selisih, 0);
  assert.equal(rBelum.nominalSama, true);
  assert.equal(rBelum.setara, false, "item nol belum terjadwal tidak boleh disembunyikan oleh 0 = 0");
  assert.equal(rBelum.cakupanLengkap, false);
  assert.equal(rBelum.persenCakupanLangsung, null);
  assert.equal(rBelum.persenCakupanKontrak, null);
  assert.equal(rBelum.perluPerhatian, true);
  assert.ok(rBelum.warnings.some((w) => /Belum ada kegiatan terjadwal dan nilai RAB masih nol/.test(w)));
  assert.ok(rBelum.warnings.some((w) => /belum dapat dinyatakan setara/.test(w)));
  assert.ok(rBelum.warnings.some((w) => /nilai nol pada item tersebut tidak menghapus status belum tercakup/.test(w)));

  const pTakSah = mkSheet("PUAT-NOL-TAKSAH", [{ id: "gZ", start: 0, dur: 0, price: 0 }]);
  const rTakSah = scheduleReconciliation(pTakSah);
  assert.equal(rTakSah.activityInvalid, 1);
  assert.equal(rTakSah.activityContract, 0);
  assert.equal(rTakSah.selisih, 0);
  assert.equal(rTakSah.setara, false);
  assert.equal(rTakSah.cakupanLengkap, false);
  assert.ok(rTakSah.coverage.unscheduledItems.every((i) => /Jadwal bab induk tidak sah/.test(i.reason)));
  assert.ok(rTakSah.warnings.some((w) => /1 kegiatan daun tidak sah/.test(w)));
});

test("UAT03-JADWAL cakupan sebagian: selisih dijelaskan item belum terjadwal, bukan angka hilang", () => {
  const dasar = mkSheet("PUAT-SEBAGIAN", [
    { id: "gA", start: 0, dur: 2, price: 100000 },
    { id: "gB", start: 0, dur: 2, price: 300000 },
  ]);
  const p = { ...dasar, sched: { gA: { start: 0, dur: 2 } } };
  const sebelum = JSON.stringify(p);
  const r = scheduleReconciliation(p);
  assert.equal(r.coverage.budget, 400000);
  assert.equal(r.coverage.scheduled, 100000);
  assert.equal(r.coverage.unscheduled, 300000);
  assert.equal(r.coverage.contract, 400000);
  assert.equal(r.coverage.scheduledContract, 100000);
  assert.equal(r.coverage.unscheduledContract, 300000);
  assert.equal(r.coverage.unscheduledItems.length, 1);
  assert.equal(r.coverage.unscheduledItems[0].itemId, "gB-I");
  assert.equal(r.coverage.unscheduledItems[0].amount, 300000);
  assert.equal(r.coverage.unscheduledItems[0].contract, 300000);
  assert.match(r.coverage.unscheduledItems[0].reason, /Tidak ada aktivitas jadwal yang mencakup pekerjaan/);
  assert.equal(r.jumlahItem, 2);
  assert.equal(r.jumlahItemTerjadwal, 1);
  assert.equal(r.persenCakupanLangsung, 25);
  assert.equal(r.persenCakupanKontrak, 25);
  assert.equal(r.activityContract, 100000);
  assert.equal(r.activityDirect, 100000);
  assert.equal(r.selisih, 300000);
  assert.equal(r.nominalSama, false);
  assert.equal(r.setara, false);
  assert.equal(r.terjelaskan, true);
  assert.equal(r.cakupanLengkap, false);
  assert.equal(r.perluPerhatian, true);
  assert.ok(r.warnings.some((w) => /seluruh selisih itu adalah nilai 1 item yang belum tercakup jadwal/.test(w)));
  assert.equal(JSON.stringify(p), sebelum, "nominal RAB dan sched pengguna tidak dimutasi");

  const pTakSah = { ...dasar, sched: { gA: { start: 0, dur: 2 }, gB: { start: 0, dur: 0 } } };
  const rt = scheduleReconciliation(pTakSah);
  assert.equal(rt.activityInvalid, 1);
  assert.equal(rt.activityContract, 100000);
  assert.equal(rt.selisih, 300000);
  assert.equal(rt.setara, false);
  assert.equal(rt.terjelaskan, true);
  assert.equal(rt.persenCakupanKontrak, 25);
  assert.ok(rt.coverage.unscheduledItems.every((i) => /Jadwal bab induk tidak sah/.test(i.reason)));
  assert.ok(rt.warnings.some((w) => /1 kegiatan daun tidak sah/.test(w)));
});
