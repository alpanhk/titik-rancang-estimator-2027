// O8 · Uji utilitas optimasi + fixture deterministik skala kecil (cepat).
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/8-fixture.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  M8_FIXTURE_SMALL, applyHsdEditRef, buildMultiFixture, buildResourceUsageIndex,
  checkMultiLimits, createSheetValueCache, fixtureCounts, hashText, indexMulti,
  roundtripMulti, serializeMulti, sheetProjectOf, sheetRefsOf, sheetsUsing,
  sumSheetValues, switchSheetRef, timing, validateMultiInvariants,
} from "../../src/domain/multiO8";
import type { M8Node, M8Project } from "../../src/domain/multiO8";
import { areaOf, listSheets, lockedO, switchSheet, validateMulti } from "../../src/domain/multiO";
import { rekapO } from "../../src/domain/rekapO";
import { RESOURCES } from "../../src/data/master";
import type { Project } from "../../src/domain/types";

const fixture = buildMultiFixture(M8_FIXTURE_SMALL);
const project = fixture.project;
const multi = project.multiRab!;
const index = indexMulti(multi);

/** Telusur naif area/kunci: dipakai sebagai pembanding indeks O(1). */
function naiveArea(id: string): string {
  const byId = new Map(multi.nodes.map((n) => [n.id, n] as const));
  let area = "";
  let cur: M8Node | undefined = byId.get(id);
  while (cur) {
    if (cur.area) area = cur.area;
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return area;
}

test("O8-1 fixture deterministik: dua bangunan menghasilkan JSON identik", () => {
  const a = serializeMulti(buildMultiFixture(M8_FIXTURE_SMALL).project);
  const b = serializeMulti(buildMultiFixture(M8_FIXTURE_SMALL).project);
  assert.equal(a, b);
  assert.equal(hashText(a), hashText(b));
});

test("O8-2 jumlah fixture kecil sesuai permintaan", () => {
  assert.equal(fixture.counts.lokasi, 3);
  assert.equal(fixture.counts.gedung, 6);
  assert.equal(fixture.counts.rab, 8);
  assert.equal(fixture.counts.sheetsStored, 7);
  assert.equal(fixture.counts.items, 300);
  assert.equal(fixture.counts.nodes, 17);
  assert.equal(fixture.meta.rabAtRoot + fixture.meta.rabAtLokasi + fixture.meta.rabAtGedung, 8);
});

test("O8-3 invarian pohon: validasi bersih, area/kunci warisan indeks = telusur naif", () => {
  assert.deepEqual(validateMultiInvariants(multi), []);
  assert.deepEqual(index.duplicates, []);
  assert.deepEqual(index.unreachable, []);
  assert.equal(index.sheetIds.length, fixture.counts.rab);
  for (const n of multi.nodes) {
    assert.equal(index.areaOf.get(n.id), naiveArea(n.id), `area ${n.id}`);
  }
  // Lokasi pertama terkunci (i % 17 === 0): seluruh keturunannya ikut terkunci.
  const lockedLokasi = multi.nodes.find((n) => n.kind === "lokasi" && n.locked);
  assert.ok(lockedLokasi);
  for (const [id, locked] of index.lockedOf) {
    if (index.order.indexOf(id) > index.order.indexOf(lockedLokasi.id) && index.parentOf.get(id) === lockedLokasi.id) assert.equal(locked, true);
  }
});

test("O8-4 sheet: aktif = Project root, nonaktif = multi.sheets, refs urut pohon", () => {
  const refs = sheetRefsOf(project, index);
  assert.equal(refs.length, 8);
  assert.equal(refs[0].id, index.sheetIds[0]);
  assert.equal(sheetProjectOf(project, index, multi.activeId), project);
  for (const ref of refs) {
    if (ref.id !== multi.activeId) assert.equal(ref.project, multi.sheets[ref.id]);
  }
});

test("O8-5 batas: fixture kecil tanpa error/warn, ringkasan terukur ada", () => {
  const findings = checkMultiLimits(project);
  assert.deepEqual(findings.filter((f) => f.severity === "error"), []);
  assert.deepEqual(findings.filter((f) => f.severity === "warn"), []);
  const ringkas = findings.find((f) => f.code === "ringkasan");
  assert.ok(ringkas);
  assert.ok(ringkas.measured > 0);
});

test("O8-6 ekspor/impor roundtrip setara hash dan jumlah", () => {
  const r = roundtripMulti(project);
  assert.equal(r.ok, true);
  assert.equal(r.hashBefore, r.hashAfter);
  assert.deepEqual(r.countsBefore, r.countsAfter);
  assert.ok(r.bytes > 0);
  const parsed = JSON.parse(serializeMulti(project)) as M8Project;
  assert.deepEqual(fixtureCounts(parsed), fixture.counts);
  for (const s of Object.values(parsed.multiRab!.sheets)) assert.equal((s as M8Project).multiRab, undefined);
});

test("O8-7 switch sheet: structural sharing, bolak-balik pulih, input tetap", () => {
  const before = serializeMulti(project);
  const target = index.sheetIds.find((id) => id !== multi.activeId)!;
  const targetItems = sheetProjectOf(project, index, target)!.items;
  const next = switchSheetRef(project, target, index);
  assert.equal(next.multiRab!.activeId, target);
  assert.equal(next.items, targetItems);
  assert.equal(next.multiRab!.nodes, multi.nodes);
  assert.equal(next.multiRab!.sheets[multi.activeId] !== undefined, true);
  assert.equal(serializeMulti(project), before);
  const back = switchSheetRef(next, multi.activeId, index);
  assert.equal(back.multiRab!.activeId, multi.activeId);
  assert.equal(back.items, project.items);
  assert.equal(switchSheetRef(project, multi.activeId, index), project);
  assert.throws(() => switchSheetRef(project, "TIDAK-ADA", index));
  assert.throws(() => switchSheetRef(project, multi.nodes.find((n) => n.kind === "lokasi")!.id, index));
});

test("O8-8 edit HSD: sheet lain tetap objek sama, input tidak berubah, harga tak sah ditolak", () => {
  const res = RESOURCES[0].id;
  const activeId = multi.activeId;
  const otherId = index.sheetIds.find((id) => id !== activeId)!;
  const edited = applyHsdEditRef(project, activeId, { [res]: 999 }, index);
  assert.equal(edited.priceOv![res], 999);
  assert.equal(project.priceOv?.[res], undefined);
  assert.equal(edited.multiRab!.sheets[otherId], multi.sheets[otherId]);
  const edited2 = applyHsdEditRef(project, otherId, { [res]: 777 }, index);
  assert.equal(edited2.multiRab!.sheets[otherId].priceOv![res], 777);
  assert.equal(edited2.priceOv, project.priceOv);
  assert.throws(() => applyHsdEditRef(project, otherId, { [res]: 0 }, index));
  assert.throws(() => applyHsdEditRef(project, otherId, { [res]: Number.NaN }, index));
});

test("O8-9 indeks pemakaian resource: AHSP kustom & bawaan terpetakan", () => {
  const refs = sheetRefsOf(project, index);
  const usage = buildResourceUsageIndex(refs);
  assert.equal(usage.sheets, refs.length);
  assert.ok(usage.byResource.size > 0);
  const some = [...usage.byResource.keys()][0];
  const affected = sheetsUsing(usage, [some]);
  assert.ok(affected.size >= 1 && affected.size <= refs.length);
  for (const sid of affected) assert.ok(refs.some((r) => r.id === sid));
  const base = refs[0].project;
  const custom: Project = {
    ...base,
    customResources: [{ id: "CR-T", kind: "bahan", name: "uji", unit: "kg", price: 10 }],
    customAhsp: [{ code: "CA-T", name: "uji", unit: "m2", comps: [["CR-T", 2]] }],
    items: [{ id: "i1", level: 1, type: "item", name: "x", ahsp: "CA-T", qty: 1 }],
  };
  const u2 = buildResourceUsageIndex([{ id: "s1", name: "S1", project: custom }]);
  assert.equal(u2.byResource.get("CR-T")?.has("s1"), true);
  assert.equal(u2.byAhsp.get("CA-T")?.has("s1"), true);
});

test("O8-10 cache per sheet: identitas sama tidak dihitung ulang, identitas baru dihitung", () => {
  let calls = 0;
  const cache = createSheetValueCache((p: Project) => { calls++; return p.items.length; });
  const p1 = sheetRefsOf(project, index)[0].project;
  assert.equal(cache(p1), p1.items.length);
  assert.equal(cache(p1), p1.items.length);
  assert.equal(calls, 1);
  const p2 = { ...p1 };
  assert.equal(cache(p2), p2.items.length);
  assert.equal(calls, 2);
});

test("O8-11 agregasi sheet menjumlah tepat", () => {
  const refs = sheetRefsOf(project, index);
  const sum = sumSheetValues(refs, (p) => p.items.length);
  assert.equal(sum.rows.length, refs.length);
  assert.equal(sum.total, refs.reduce((s, r) => s + r.project.items.length, 0));
  assert.deepEqual(sum.rows.map((r) => r.id), refs.map((r) => r.id));
});

test("O8-12 timing: p50/p95/max sesuai contoh", () => {
  const t = timing([1, 2, 3, 4, 5]);
  assert.equal(t.n, 5);
  assert.equal(t.max, 5);
  assert.equal(t.p50, 3);
  assert.equal(t.p95, 5);
  assert.equal(timing([]).n, 0);
});

test("O8-13 integrasi A1 multiO: validateMulti bersih, areaOf/lockedO/listSheets/switchSheet cocok", () => {
  assert.deepEqual(validateMulti(project), []);
  const sheets = listSheets(project);
  assert.equal(sheets.length, fixture.counts.rab);
  for (const n of multi.nodes) {
    assert.equal(areaOf(project, n.id), index.areaOf.get(n.id), `areaOf ${n.id}`);
    assert.equal(lockedO(project, n.id), index.lockedOf.get(n.id), `lockedO ${n.id}`);
  }
  const target = index.sheetIds.find((id) => id !== multi.activeId)!;
  const switched = switchSheet(project, target);
  assert.equal(switched.multiRab!.activeId, target);
  assert.equal(switched.multiRab!.sheets[multi.activeId] !== undefined, true);
  assert.equal(switched.multiRab!.sheets[target], undefined);
  const back = switchSheet(switched, multi.activeId);
  assert.equal(back.multiRab!.activeId, multi.activeId);
  assert.equal(back.items.length, project.items.length);
});

test("O8-14 integrasi A4 rekapO: 8 sheet dihitung, dedup hanya untuk objek Project yang sama", () => {
  assert.deepEqual(validateMulti(project), []);
  const r = rekapO(project);
  // A4 mendedup berdasarkan identitas objek Project, bukan Project.id: 8 sheet = 8.
  assert.equal(r.sheetCount, fixture.counts.rab);
  assert.equal(r.issues.some((s) => s.includes("dipakai dua node")), false, "tidak boleh ada isu duplikat untuk objek berbeda");
  assert.ok(Math.abs(r.total - (r.dasar + r.ppn)) < 1e-6, `total ${r.total} != dasar ${r.dasar} + ppn ${r.ppn}`);

  // Regresi: objek sheet yang SAMA dipakai dua node tetap dihitung sekali + dilaporkan.
  const inactive = index.sheetIds.filter((id) => id !== multi.activeId);
  const [a, b] = inactive;
  const aliased: M8Project = { ...project, multiRab: { ...multi, sheets: { ...multi.sheets, [b]: multi.sheets[a] } } };
  const ra = rekapO(aliased);
  assert.equal(ra.sheetCount, fixture.counts.rab - 1);
  assert.equal(ra.issues.some((s) => s.includes("dipakai dua node")), true, "duplikat identitas harus dilaporkan");
});
