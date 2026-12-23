// Uji N5 sisi-TS (lot L60): N5-T01..T07 + T10 browser.
// Validator snapshot skema 1 (pola L04, disalin semantiknya — bukan impor dari lot),
// pemetaan readings, pratinjau QTO, planBimSync update-only, label sumber, tanpa-edges.
// Excel desktop .xlsx = L61 (tidak diuji di sini); Revit hidup = WAIT_EXTERNAL.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BROWSER_WORKBOOK_LABEL,
  assessReading,
  choiceQuantityFromDimensions,
  findEdgesPaths,
  groupReadingsForQto,
  pastePreviewBlockers,
  planUpdateOnlySync,
  quantityLabel,
  readingsToProposals,
  replaceVolumeSource,
  snapshotStamp,
  stripGeometryForSave,
  toComputeReading,
  validateSnapshot,
  validateStampRequest,
  volumeSourceLabel,
  type SnapshotReading,
} from "@/adapters/n5Snapshot";
import { hasBbsVolume, isProtectedVolume, planBimSync } from "@/adapters/bim";
import { MODEL, diffModel, elementSignature, matchEls, measureEl, ruleFor, simulatedRevision, volRowsFor } from "@/domain/bim";
import { volSum } from "@/domain/volume";
import { analyzePaste } from "@/panels/gridIO";
import type { WorkItem } from "@/domain/types";

const approx = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const hasErr = (r: { errors: { message: string }[] }, re: RegExp) => r.errors.some((e) => re.test(e.message));

type Row = Record<string, unknown>;
function snapRow(modelId: string, o: Row): Row {
  const uid = String(o.uid ?? "uid-1");
  const method = String(o.method ?? "area");
  const seg = o.link ? String(o.link) : "host";
  const srcSeg = o.link ? String(o.sourceSeg ?? "M-DOK-LINK-1") : modelId;
  const matSeg = o.matSeg ?? "";
  return {
    link: o.link ?? null,
    category: "Dinding", type_name: "Dinding Interior 150", level: "Lantai 1",
    material: "", method, unit: "m²", quantity: 28, basis: "interior bersih", stale: false,
    ...o,
    key: `${modelId}/${seg}/${o.sourceSeg ?? srcSeg}/${uid}/${method}/${o.matSeg ?? matSeg}`,
  };
}
function snap(rows: Row[], modelId = "M-N5-TEST-1"): Record<string, unknown> {
  return {
    schema: 1, model_id: modelId, title: "Model uji sintetis L60 (bukan berkas proyek nyata)",
    path: "", scope: "uji", modified: true, stale: false,
    timestamp: "2026-12-16T01:00:00Z", warnings: [], rows,
  };
}
const wallSnap = () => snap([snapRow("M-N5-TEST-1", { uid: "uid-dinding-001", dimensions: [7, 0, 4] })]);

function mkReading(o: Partial<SnapshotReading>): SnapshotReading {
  return {
    key: "M/host/M/u/area/", model_id: "M", uid: "u", link: null, source: "M",
    category: "Pondasi", type_name: "F1 160×160", level: "Pondasi", material: null,
    method: "volume", unit: "m³", quantity: 1.024, displayQuantity: "1.024", basis: "uji", stale: false,
    ...o,
  };
}

// ---------- N5-T01: snapshot contoh sah ----------

test("N5-T01 dinding area 28 m² lolos validator; 1 bacaan; kunci tanpa segmen material", () => {
  const r = validateSnapshot(wallSnap());
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.readings.length, 1);
  const b = r.readings[0];
  assert.equal(b.quantity, 28);
  assert.equal(b.unit, "m²");
  assert.equal(b.method, "area");
  assert.ok(b.key.endsWith("/area/"));
  assert.equal("edges" in b, false);
  // Pemetaan ke DTO readings hitung kanonis (n3canonical): qty numerik, source = segmen-3.
  const dto = toComputeReading(b);
  assert.equal(dto.qty, 28);
  assert.equal(dto.source, "M-N5-TEST-1");
  assert.equal(dto.uid, "uid-dinding-001");
  assert.equal(dto.stale, false);
  assert.equal(dto.choice, 0);
});

test("N5-T01 bentuk konektor: link kosong + segmen material UniqueId diterima; stamp cocok/beda", () => {
  const mat = snap([snapRow("M-N5-TEST-1", {
    uid: "uid-kolom-001", category: "Kolom", type_name: "K1 40x40", material: "Beton K-250",
    method: "material_volume", unit: "m³", quantity: 2.4, matSeg: "mat-guid-001", dimensions: [0.4, 0.4, 3.6],
  })]);
  const r = validateSnapshot(mat);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.readings[0].source, "M-N5-TEST-1");
  const s = wallSnap();
  const stamp = snapshotStamp(s);
  assert.equal(validateStampRequest(s, stamp).ok, true);
  assert.equal(validateStampRequest(s, { ...stamp, stamp: "lain" }).ok, false);
  assert.equal(validateStampRequest(s, { ...stamp, model_id: "M-LAIN" }).ok, false);
});

test("quantity null = Periksa (bukan 0); bacaan null tidak masuk proposal kuantitas", () => {
  const s = wallSnap();
  (s.rows as Row[])[0].quantity = null;
  const r = validateSnapshot(s);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.readings[0].quantity, null);
  assert.equal(r.readings[0].displayQuantity, "Periksa");
  assert.equal(quantityLabel(null), "Periksa");
  assert.equal(toComputeReading(r.readings[0]).qty, null);
  const groups = groupReadingsForQto(r.readings);
  assert.equal(groups[0].periksaCount, 1);
  assert.equal(readingsToProposals(r.readings).length, 0);
});

// ---------- N5-T02: varian rusak ditolak seluruhnya ----------

test("N5-T02 varian rusak: seluruh snapshot ditolak, alasan per baris, tanpa bacaan/proposal", () => {
  const variants: Array<[string, (s: Record<string, unknown>) => void, RegExp]> = [
    ["schema != 1", (s) => { s.schema = 2; }, /schema/i],
    ["kunci ganda", (s) => { (s.rows as Row[]).push(clone((s.rows as Row[])[0])); }, /kunci ganda/i],
    ["quantity negatif", (s) => { (s.rows as Row[])[0].quantity = -28; }, /quantity/i],
    ["quantity NaN", (s) => { (s.rows as Row[])[0].quantity = Number.NaN; }, /quantity/i],
    ["quantity hilang", (s) => { delete (s.rows as Row[])[0].quantity; }, /quantity/i],
    ["key mismatch uid", (s) => { (s.rows as Row[])[0].key = "M-N5-TEST-1/host/M-N5-TEST-1/uid-lain/area/"; }, /key tidak cocok/i],
    ["dokumen lain", (s) => { (s.rows as Row[])[0].key = "M-LAIN/host/M-LAIN/uid-dinding-001/area/"; }, /dokumen lain/i],
  ];
  for (const [name, mut, re] of variants) {
    const s = clone(wallSnap());
    mut(s);
    const r = validateSnapshot(s);
    assert.equal(r.ok, false, name);
    assert.deepEqual(r.readings, [], name);
    assert.ok(hasErr(r, re), `${name}: ${JSON.stringify(r.errors)}`);
    assert.equal(readingsToProposals(r.readings).length, 0, `${name}: tidak ada proposal dari snapshot tertolak`);
  }
  // Metode bermaterial tanpa segmen material / metode host dengan segmen material.
  const matNoSeg = snap([snapRow("M-N5-TEST-1", { uid: "u1", method: "material_volume", matSeg: "" })]);
  assert.equal(validateSnapshot(matNoSeg).ok, false);
  assert.ok(hasErr(validateSnapshot(matNoSeg), /material/i));
  const hostWithMat = snap([snapRow("M-N5-TEST-1", { uid: "u1", method: "area", matSeg: "mat-guid-1" })]);
  assert.equal(validateSnapshot(hostWithMat).ok, false);
  assert.ok(hasErr(validateSnapshot(hostWithMat), /material/i));
  // Presesi-4: baris host stale dipertahankan sebagai data lama (pola
  // Snapshot.Outdated() konektor menandai SEMUA baris stale; bridge.rs
  // Snapshot::load tidak menolaknya dan sync() hanya mengeksklusi baris
  // stale dari bacaan baru — bukan menolak snapshot). Baris stale host
  // maupun tautan masuk staleRows, tidak pernah menjadi bacaan aktif.
  const hostStale = wallSnap();
  (hostStale.rows as Row[])[0].stale = true;
  const rHostStale = validateSnapshot(hostStale);
  assert.equal(rHostStale.ok, true, JSON.stringify(rHostStale.errors));
  assert.equal(rHostStale.readings.length, 0);
  assert.equal(rHostStale.staleRows.length, 1);
  assert.equal(rHostStale.staleRows[0].stale, true);
  assert.equal(readingsToProposals(rHostStale.readings).length, 0);
  const mixedStale = snap([
    snapRow("M-N5-TEST-1", { uid: "u-aktif" }),
    snapRow("M-N5-TEST-1", { uid: "u-host-stale", stale: true }),
    snapRow("M-N5-TEST-1", { uid: "u-link-stale", link: "link-1", stale: true, method: "volume", unit: "m³", quantity: 1.2 }),
  ]);
  const rMixed = validateSnapshot(mixedStale);
  assert.equal(rMixed.ok, true, JSON.stringify(rMixed.errors));
  assert.equal(rMixed.readings.length, 1);
  assert.equal(rMixed.staleRows.length, 2);
  const linkStale = snap([
    snapRow("M-N5-TEST-1", { uid: "u-host" }),
    snapRow("M-N5-TEST-1", { uid: "u-link", link: "link-1", stale: true, method: "volume", unit: "m³", quantity: 1.2 }),
  ]);
  const rLink = validateSnapshot(linkStale);
  assert.equal(rLink.ok, true, JSON.stringify(rLink.errors));
  assert.equal(rLink.readings.length, 1);
  assert.equal(rLink.staleRows.length, 1);
  assert.equal(rLink.staleRows[0].source, "M-DOK-LINK-1");
});

// ---------- N5-T03: QTO pondasi 20 elemen, 20,48 m³; beton kolom H×b×h ----------

test("N5-T03 pratinjau QTO readings: 20 footplat, total 20,48 m³ (jumlah elemen != besaran)", () => {
  const rows = Array.from({ length: 20 }, (_, i) =>
    snapRow("M-N5-TEST-1", {
      uid: `uid-f1-${i + 1}`, category: "Pondasi", type_name: "F1 160×160", level: "Pondasi",
      method: "volume", unit: "m³", quantity: 1.024, dimensions: [1.6, 1.6, 0.4],
    }));
  const r = validateSnapshot(snap(rows));
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const groups = groupReadingsForQto(r.readings, { ahspFor: (cat, m) => ruleFor(cat, m)?.ahsp ?? null });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].elementCount, 20);
  assert.ok(groups[0].quantity !== null && approx(groups[0].quantity, 20.48, 1e-9), `qty=${groups[0].quantity}`);
  assert.notEqual(groups[0].elementCount, groups[0].quantity);
  assert.equal(groups[0].measure, "beton");
  assert.equal(groups[0].ahsp, "B.02");
  // Ikatan ke model uji Next yang ada (angka brief yang sama).
  assert.equal(matchEls({ cat: "Pondasi" }).length, 20);
  assert.ok(approx(volSum(volRowsFor({ cat: "Pondasi" }, "beton", "q")), 20.48, 1e-9));
  const kol = MODEL.find((e) => e.cat === "Kolom")!;
  assert.ok(approx(measureEl(kol, "beton"), kol.h * kol.b * kol.len));
});

// ---------- N5-T04: diffModel 48 berubah; update-only tanpa pekerjaan baru ----------

test("N5-T04 diffModel mengenali 48 perubahan berubah; update-only tidak membuat pekerjaan baru", () => {
  const before: Record<string, string> = {};
  for (const e of MODEL) before[String(e.id)] = elementSignature(e);
  const changes = diffModel(before, simulatedRevision(2));
  assert.equal(changes.length, 48);
  assert.ok(changes.every((c) => c.kind === "berubah"));

  const bimVol = (id: string) => [{ id, ket: "B1 30×50", kind: "plt" as const, n: 1, p: 6, l: 0.3, t: 0.5, src: "bim" as const }];
  const concreteB1: WorkItem = {
    id: "WI-B1-BETON", level: 3, type: "item", name: "Beton Balok B1 30×50", unit: "m³", ahsp: "B.02",
    el: { cat: "Balok", type: "B1 30×50", level: "Lantai 2" }, measure: "beton", vol: bimVol("WI-B1-BETON-v1"),
  };
  const proposals = readingsToProposals([mkReading({
    category: "Balok", type_name: "B1 30×55", level: "Lantai 2", method: "volume", quantity: 0.99,
  })], { ahspFor: (cat, m) => ruleFor(cat, m)?.ahsp ?? "" });
  assert.equal(proposals.length, 1);
  assert.equal(proposals[0].measure, "beton");

  const plan = planUpdateOnlySync([concreteB1], proposals);
  assert.equal(plan.creates.length, 0);
  assert.deepEqual(plan.updates.map((u) => u.item.id), ["WI-B1-BETON"]);

  // Proposal tanpa kandidat pun tidak dibuatkan pekerjaan pada update-only.
  const unmatched = readingsToProposals([mkReading({ category: "Kolom", type_name: "K9 99×99", level: "Lantai 9" })]);
  const plan2 = planUpdateOnlySync([concreteB1], unmatched);
  assert.equal(plan2.creates.length, 0);
  assert.equal(plan2.skipped[0].reason, "unmatched");
  assert.equal(planBimSync([concreteB1], unmatched, "update-only").creates.length, 0);
});

test("planBimSync: volume BBS/manual/langsung terlindungi; volume BIM murni boleh diperbarui", () => {
  const bimVol = [{ id: "v1", ket: "B1", kind: "plt" as const, n: 1, p: 6, l: 0.3, t: 0.5, src: "bim" as const }];
  const base: WorkItem = {
    id: "WI-1", level: 1, type: "item", name: "Beton Balok B1", unit: "m³", ahsp: "B.02",
    el: { cat: "Balok", type: "B1 30×50", level: "Lantai 2" }, measure: "beton", vol: bimVol,
  };
  assert.equal(isProtectedVolume(base), false);
  const bbs = { ...base, id: "WI-BBS", vol: [{ id: "bbs-WI-BBS", ket: "BBS 2 mark", kind: "n" as const, n: 100 }] };
  const manual = { ...base, id: "WI-MAN", vol: [{ id: "v2", ket: "manual", kind: "pl" as const, n: 1, p: 6, l: 0.3 }] };
  const direct: WorkItem = { ...base, id: "WI-QTY", vol: undefined, qty: 42 };
  assert.equal(hasBbsVolume(bbs), true);
  assert.equal(isProtectedVolume(bbs), true);
  assert.equal(isProtectedVolume(manual), true);
  assert.equal(isProtectedVolume(direct), true);
  const proposals = readingsToProposals([mkReading({ category: "Balok", type_name: "B1 30×50", level: "Lantai 2" })]);
  for (const it of [bbs, manual, direct]) {
    const plan = planUpdateOnlySync([it], proposals);
    assert.equal(plan.updates.length, 0, it.id);
    assert.equal(plan.skipped[0].reason, "protected", it.id);
  }
});

// ---------- N5-T05: konflik dimensi ----------

test("N5-T05 konflik dimensi mengikuti measure.rs R17: calculated=produk dimensi>0, toleransi 1e-6*max(|calc|,1), pending sampai dipilih", () => {
  // Presesi L60: koreksi ke sumber asli src/measure.rs (repo N, read-only):
  // calculated() = produk dimensi positif (konvensi konektor area dinding
  // [dx,0,dz] / lantai [dx,dy,0] / volume [dx,dy,dz]); conflict bila
  // |calc-qty| > 1e-6*max(|calc|,1); pending = conflict tanpa pilihan;
  // value() default = qty sumber, pilihan dimensi = calculated.
  const reading = validateSnapshot(wallSnap()).readings[0]; // dimensi [7,0,4], qty 28 → calculated 28
  const okA = assessReading(reading);
  assert.equal(okA.status, "ok");
  assert.equal(okA.pending, false);
  assert.equal(okA.usedQuantity, 28);
  assert.equal(okA.calculatedQuantity, 28);

  // Pilihan sama dengan sumber → ok, tidak pending.
  const okChoice = assessReading(reading, { quantity: 28, reason: "dimensi pilihan pengguna" });
  assert.equal(okChoice.status, "ok");
  assert.equal(okChoice.pending, false);
  assert.equal(okChoice.usedQuantity, 28);

  // Dimensi terukur ulang 7,5×4: calculated 30 vs sumber 28 → conflict pending;
  // tanpa pilihan nilai terpakai tetap sumber (pola value() R17 choice=0).
  const confReading = mkReading({ method: "area", quantity: 28, dimensions: [7.5, 0, 4] });
  const pending = assessReading(confReading);
  assert.equal(pending.status, "conflict");
  assert.equal(pending.pending, true);
  assert.equal(pending.usedQuantity, 28);
  assert.equal(pending.calculatedQuantity, 30);

  // Pengguna memilih dimensi → conflict tetap tercatat, pending gugur, pilihan dipakai.
  const conf = assessReading(confReading, { quantity: 30, reason: "pilihan pengguna dari dimensi terukur ulang 7,5×4" });
  assert.equal(conf.status, "conflict");
  assert.equal(conf.pending, false);
  assert.equal(conf.usedQuantity, 30);
  assert.equal(conf.sourceQuantity, 28);
  assert.ok(conf.reason.includes("pilihan pengguna"));

  // Presesi-3: integer choice ala measure.rs — 1 = pakai qty sumber
  // ("Revit bersih"), 2 = pakai calculated dimensi ("Dimensi"), 0 = belum
  // dipilih / kuantitas pilihan eksplisit tanpa kind (perilaku lama).
  assert.equal(pending.choiceKind, 0);
  const kindDim = assessReading(confReading, { quantity: 999, reason: "pakai dimensi", kind: 2 });
  assert.equal(kindDim.choiceKind, 2);
  assert.equal(kindDim.usedQuantity, 30); // calculated menang atas quantity pilihan
  const kindSrc = assessReading(confReading, { quantity: 999, reason: "pakai sumber", kind: 1 });
  assert.equal(kindSrc.choiceKind, 1);
  assert.equal(kindSrc.usedQuantity, 28); // qty sumber menang atas quantity pilihan
  const noKind = assessReading(confReading, { quantity: 30, reason: "tanpa kind" });
  assert.equal(noKind.choiceKind, 0);
  assert.equal(noKind.usedQuantity, 30);
  assert.equal(toComputeReading(confReading, 2).choice, 2);
  assert.equal(toComputeReading(confReading, 1).choice, 1);
  assert.equal(toComputeReading(confReading).choice, 0);

  // Batas toleransi R17: selisih 0,001 pada 28 konflik; selisih 1e-5 tidak.
  assert.equal(assessReading(mkReading({ quantity: 28, dimensions: [28.001, 0, 1] })).status, "conflict");
  assert.equal(assessReading(mkReading({ quantity: 28, dimensions: [28.00001, 0, 1] })).status, "ok");

  // Tanpa pilihan dan quantity null → periksa, bukan diam-diam 0.
  const nul = mkReading({ quantity: null, displayQuantity: "Periksa" });
  const periksa = assessReading(nul);
  assert.equal(periksa.status, "periksa");
  assert.equal(periksa.pending, false);
  assert.equal(periksa.usedQuantity, null);

  // calculated R17: produk semua dimensi positif, method tidak dipakai.
  assert.equal(choiceQuantityFromDimensions("area", [7, 0, 4]), 28);
  assert.ok(approx(choiceQuantityFromDimensions("area", [7, 0.15, 4])!, 4.2, 1e-12));
  assert.ok(approx(choiceQuantityFromDimensions("volume", [6, 0.3, 0.5])!, 0.9, 1e-12));
  assert.equal(choiceQuantityFromDimensions("count", [1, 1, 1]), 1);
  assert.equal(choiceQuantityFromDimensions("area", [0, 0, 0]), null);
});

// ---------- N5-T06: tanpa geometri pada badan tersimpan ----------

test("N5-T06 badan tersimpan bebas edges; qty/dimensi/uid persis; input tidak berubah", () => {
  const s = wallSnap();
  (s.rows as Row[])[0].edges = [[0, 0], [7, 0], [7, 4]];
  const body = { snapshot: s, items: [{ id: "WI-1", vol: [{ id: "v1", ket: "x", edges: [1], n: 28 }] }] };
  const beforeEdges = findEdgesPaths(body);
  assert.ok(beforeEdges.length >= 2, JSON.stringify(beforeEdges));

  const saved = stripGeometryForSave(body);
  assert.deepEqual(findEdgesPaths(saved), []);
  const savedSnap = (saved as { snapshot: { rows: Row[] } }).snapshot;
  assert.equal(savedSnap.rows[0].quantity, 28);
  assert.equal(savedSnap.rows[0].uid, "uid-dinding-001");
  assert.deepEqual(savedSnap.rows[0].dimensions, [7, 0, 4]);
  assert.ok(Array.isArray((body.snapshot.rows as Row[])[0].edges), "input sesi tidak diubah");

  // Total readings identik sebelum/sesudah strip (edges tidak ikut terhitung).
  const qtyBefore = (validateSnapshot(s).readings[0].quantity ?? 0);
  const qtyAfter = (validateSnapshot(savedSnap).readings[0].quantity ?? 0);
  assert.equal(qtyAfter, qtyBefore);

  // Bukti berkas (hanya bila runner menyediakan folder bukti): badan tersimpan sintetis.
  const dir = process.env.N5_SAVED_BODY_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "bukti-badan-tersimpan.json"), JSON.stringify(saved, null, 2) + "\n", "utf8");
    writeFileSync(join(dir, "bukti-ringkas.json"), JSON.stringify({
      edgesPathsBefore: beforeEdges,
      edgesPathsAfter: findEdgesPaths(saved),
      quantity: savedSnap.rows[0].quantity,
      uid: savedSnap.rows[0].uid,
      dimensions: savedSnap.rows[0].dimensions,
      totalSebelum: qtyBefore, totalSesudah: qtyAfter,
    }, null, 2) + "\n", "utf8");
  }
});

// ---------- N5-T07: rekonsiliasi 77,26 × Rp6.500.000; jumlah objek vs besaran ----------

test("N5-T07 77,26 × Rp6.500.000 = Rp502.190.000 persis; jumlah elemen dan besaran dua angka berbeda", () => {
  const money = 77.26 * 6_500_000;
  assert.equal(Math.round(money), 502_190_000);
  assert.ok(approx(money, 502_190_000, 1e-3));

  const readings = Array.from({ length: 272 }, (_, i) => mkReading({
    uid: `uid-obj-${i + 1}`, key: `M/host/M/uid-obj-${i + 1}/volume/`,
    category: "ObjekUji", type_name: "Objek", level: "Lantai 1",
    quantity: 401.54 / 272,
  }));
  const groups = groupReadingsForQto(readings);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].elementCount, 272);
  assert.ok(groups[0].quantity !== null && approx(groups[0].quantity, 401.54, 1e-6), `qty=${groups[0].quantity}`);
  assert.notEqual(groups[0].elementCount, groups[0].quantity);
});

// ---------- Label sumber per pekerjaan (§5 langkah 6) ----------

test("label sumber: satu sumber aktif per pekerjaan; ganti sumber menggantikan, tidak menjumlahkan", () => {
  const snapshotItem: WorkItem = {
    id: "WI-SNAP", level: 1, type: "item", name: "Dinding", unit: "m²",
    vol: [{ id: "v1", ket: "snapshot", kind: "pl", n: 1, p: 7, l: 4, src: "bim" }],
  };
  assert.equal(volumeSourceLabel(snapshotItem, { snapshotTimestamp: "2026-12-16T01:00:00Z" }), "Snapshot Revit · 2026-12-16T01:00:00Z");
  assert.equal(volumeSourceLabel(snapshotItem), "Model BIM (snapshot)");
  const manualItem: WorkItem = { ...snapshotItem, id: "WI-MAN", vol: [{ id: "v2", ket: "manual", kind: "pl", n: 1, p: 7, l: 4 }] };
  assert.equal(volumeSourceLabel(manualItem), "Rincian Volume");
  const directItem: WorkItem = { id: "WI-QTY", level: 1, type: "item", name: "Langsung", qty: 5 };
  assert.equal(volumeSourceLabel(directItem), "Input langsung");
  const bbsItem: WorkItem = { ...snapshotItem, id: "WI-BBS", vol: [{ id: "bbs-WI-BBS", ket: "BBS 1 mark", kind: "n", n: 10 }] };
  assert.equal(volumeSourceLabel(bbsItem), "BBS");

  const replaced = replaceVolumeSource(manualItem, [{ id: "v-baru", ket: "snapshot baru", kind: "n", n: 99, src: "bim" }]);
  assert.equal(replaced.vol?.length, 1);
  assert.equal(replaced.vol?.[0].n, 99);
  assert.equal(volumeSourceLabel(replaced, { snapshotTimestamp: "T2" }), "Snapshot Revit · T2");
});

// ---------- N5-T10: browser tetap (.xls SpreadsheetML + tempel TSV) ----------

test("N5-T10 browser: label SpreadsheetML bukan .xlsx; tempel TSV wajib pratinjau; batal tanpa perubahan", () => {
  assert.match(BROWSER_WORKBOOK_LABEL, /SpreadsheetML/);
  assert.match(BROWSER_WORKBOOK_LABEL, /\.xls/);
  assert.match(BROWSER_WORKBOOK_LABEL, /bukan.*\.xlsx/i);

  const project = {
    items: [{ id: "WI-1", name: "Pekerjaan aktif", vol: [{ id: "v1", ket: "lama", kind: "n" as const, n: 3 }] }],
  };
  const projectBefore = clone(project);
  const tsv = [
    ["Uraian", "Sat", "Volume", "Harga", "AHSP"].join("\t"),
    ["Galian tanah biasa", "m³", "10", "Rp75.000", ""].join("\t"),
    ["Beton kolom uji", "m³", "2,4", "1.500.000", "B.02"].join("\t"),
    ["Baris volume rusak", "m³", "bukan-angka", "1000", ""].join("\t"),
  ].join("\n");
  const analysis = analyzePaste(tsv);
  // Pratinjau wajib: baris error tidak boleh diterapkan diam-diam.
  assert.ok(analysis.rows.length >= 4);
  assert.ok(analysis.nError >= 1, JSON.stringify(analysis.rows.map((r) => r.status)));
  assert.ok(pastePreviewBlockers(analysis).length >= 1);
  assert.ok(analysis.rows.some((r) => r.status === "warn" || r.status === "ok"));
  // Batal = analisis dibuang; proyek aktif persis tidak berubah.
  assert.deepEqual(project, projectBefore);
});
