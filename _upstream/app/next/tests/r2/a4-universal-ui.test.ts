// A4 · Uji antarmuka HSD universal (panel Database Estimator).
// Memakai mesin A3 yang nyata (domain/universalHsd) dengan referensi fixture sintetis
// lewat options.refs; tidak memakai data pelanggan dan tidak menulis JSON A1.
import test from "node:test";
import assert from "node:assert/strict";
import { isValidElement, type ReactNode } from "react";
import type { Project, Resource, SnapshotProyek } from "../../src/domain/types";
import {
  applyUniversal, getUniversalReference, previewUniversal, setUniversalReference,
  universalOf, type UniversalEntry,
} from "../../src/domain/universalHsd";
import { compute } from "../../src/domain/compute";
import { mutate, projectStore, redo, undo } from "../../src/state/project";
import {
  ahspMatchesUniversalQuery, applyInternalPrice, entryOf, executeTrHsdApply, isTrHsdPreviewStale,
  previewImpact, resourceMatchesUniversalQuery, rowsSignature, universalCodeOf, universalCoverage,
  universalQueryTokens, universalTagModel,
} from "../../src/panels/universalHsdView";
import { UniversalTag } from "../../src/panels/UniversalIdentity";
import { ensureUniversalReference, reference } from "../../src/panels/universalReference";

// ---------- fixture referensi (bentuk JSON A1) ----------
const REF: UniversalEntry[] = [
  { code: "L.01", kind: "upah", name: "Pekerja", unit: "OH", legacyId: "L01", ref: "SE47 2022 · bidang C · L.01 · hlm 12" },
  { code: "L.01", kind: "upah", name: "Pekerja", unit: "OJ", legacyId: null, ref: "SE47 2022 · bidang C · L.01 · hlm 12" },
  { code: "L.04", kind: "upah", name: "Mandor", unit: "OH", legacyId: "L07", ref: "SE47 2022 · bidang C · L.04 · hlm 14" },
  { code: "M.01", kind: "bahan", name: "Semen Portland", unit: "kg", legacyId: "M01", ref: "SE47 2022 · bidang C · M.01 · hlm 30" },
  { code: "U.10", kind: "upah", name: "Pekerja Uji", unit: "OH", legacyId: null, ref: "SE47 2022 · bidang C · U.10 · hlm 99" },
];

const info = (name = "Uji A4") => ({
  name, lokasi: "Kota Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "uji", acuan: "",
  overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1,
});

function activate(p: Project) {
  const s = projectStore.get();
  projectStore.set({
    projects: { ...s.projects, [p.id]: p }, order: [p.id, ...s.order.filter((x) => x !== p.id)],
    activeId: p.id, undo: [], redo: [], dirty: { ...s.dirty, [p.id]: 0 },
  });
}

function baseProject(over: Partial<Project> = {}): Project {
  return {
    id: "A4-HSD", hasModel: false, info: info(),
    items: [
      { id: "grp", type: "group", level: 0, name: "PEKERJAAN UJI" },
      { id: "row-A", type: "item", level: 1, name: "Plester A", unit: "m2", qty: 10, ahsp: "SYN-A" },
      { id: "row-B", type: "item", level: 1, name: "Plester B", unit: "m2", qty: 4, ahsp: "SYN-A" },
      { id: "row-C", type: "item", level: 1, name: "Lain C", unit: "m2", qty: 2, ahsp: "SYN-C" },
    ],
    customResources: [
      { id: "C-KERJA", kind: "upah", name: "Pekerja Uji", unit: "OH", price: 1000 },
      { id: "C-BAHAN", kind: "bahan", name: "Bahan Lain", unit: "kg", price: 500 },
    ],
    customAhsp: [
      { code: "SYN-A", name: "Analisa Uji A", unit: "m2", comps: [["C-KERJA", 2]] },
      { code: "SYN-C", name: "Analisa Uji C", unit: "m2", comps: [["C-BAHAN", 1]] },
    ],
    notes: {}, sched: {}, prog: {}, act: {},
    ...over,
  };
}

const pin = (resourceId: string, harga: number): SnapshotProyek => ({
  datasetId: "uji", versiDatasetDipin: "1.0.0", priceBookId: "SMG-2026-S2", faktorSaatPin: 1,
  schemaVersion: "1", dikunciPada: "2026-12-18T00:00:00Z", hashSnapshot: "catalog-pin:uji",
  hargaEfektif: [{ resourceId, datasetId: "uji", versiDataset: "1.0.0", satuan: "OH", hargaDasarSaatPin: 1000, faktorSaatPin: 1, hargaEfektif: harga, statusVerifikasiSaatPin: "uji" }],
});

const AT = "2026-12-18T00:00:00.000Z";
const opts = { refs: REF, at: AT };
const trRow = (over: Record<string, unknown> = {}) => ({
  code: "U.10", kind: "upah", name: "Pekerja Uji", unit: "OH", value: 2000,
  sourceId: "tenaga:3939", note: "simulasi", ...over,
});
const trDoc = (rows: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({ format: "TR-HSD/1", area: "3374", period: "2026", rows, ...over });

// ---------- pemetaan identitas: kode universal ≠ sekadar kemiripan ----------
test("universal: L.04 Mandor dan L04 Tukang besi tidak pernah saling tertukar", () => {
  const mandor = universalTagModel({ id: "L07", kind: "upah", name: "Mandor", unit: "OH" }, REF);
  assert.equal(mandor.state, "mapped");
  assert.equal(mandor.code, "L.04");
  assert.equal(mandor.legacyId, "L07");
  assert.equal(mandor.unit, "OH");

  const besi = universalTagModel({ id: "L04", kind: "upah", name: "Tukang besi", unit: "OH" }, REF);
  assert.equal(besi.state, "unmapped");
  assert.equal(besi.code, null, "Tukang besi (ID lama L04) tidak boleh mendapat kode universal L.04");
  assert.equal(besi.legacyId, "L04");
  assert.match(besi.reason ?? "", /belum dipetakan/i);
});

test("universal: OH dan OJ dibedakan identitas lengkap, bukan ID saja", () => {
  const oh = universalOf({ id: "L01", kind: "upah", name: "Pekerja", unit: "OH", price: 0 }, REF);
  assert.equal(oh?.code, "L.01");
  const oj = universalCodeOf({ id: "C-OJ", kind: "upah", name: "Pekerja", unit: "OJ" }, REF);
  assert.equal(oj?.code, "L.01");
  assert.equal(entryOf({ id: "C-OJ", kind: "upah", name: "Pekerja", unit: "OJ" }, REF)?.unit, "OJ");
  assert.equal(universalCodeOf({ id: "L01", kind: "upah", name: "Pekerja", unit: "kg" }, REF), null);
});

test("universal: referensi kosong = belum dipetakan (bukan otomatis cocok)", () => {
  assert.deepEqual(getUniversalReference(), []);
  const m = universalTagModel({ id: "L01", kind: "upah", name: "Pekerja", unit: "OH" }, []);
  assert.equal(m.state, "unmapped");
  assert.match(m.reason ?? "", /referensi universal a1 belum dipasang/i);
});

test("universal: referensi A1 dapat dipasang lewat API A3 dan entri yang salah dikarantina", () => {
  const errors = setUniversalReference(REF);
  assert.deepEqual(errors, []);
  assert.equal(getUniversalReference().length, REF.length);
  // legacyId L04 untuk entri Mandor bertentangan dengan master (L04 = Tukang besi) → dikarantina.
  const bad = setUniversalReference([{ code: "L.04", kind: "upah", name: "Mandor", unit: "OH", legacyId: "L04", ref: "x" }]);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /dikarantina/i);
  assert.equal(universalCodeOf({ id: "L07", kind: "upah", name: "Mandor", unit: "OH" }), null);
  setUniversalReference([]);
});

test("universal: cakupan dihitung dari sumber daya nyata, bukan asumsi", () => {
  const res = [
    { id: "L01", kind: "upah" as const, name: "Pekerja", unit: "OH" },
    { id: "L04", kind: "upah" as const, name: "Tukang besi", unit: "OH" },
    { id: "M01", kind: "bahan" as const, name: "Semen Portland", unit: "kg" },
    { id: "C-OJ", kind: "upah" as const, name: "Pekerja", unit: "OJ" },
  ];
  assert.deepEqual(universalCoverage(REF, res), { reference: true, mapped: 3, unmapped: 1 });
  assert.equal(universalCoverage([], res).reference, false);
});

// ---------- pencarian: titik dipertahankan, bukan dihapus ----------
test("cari: token L.04 (universal) dibedakan dari L04 (ID lama)", () => {
  const besi = { id: "L04", kind: "upah" as const, name: "Tukang besi", unit: "OH" };
  const mandor = { id: "L07", kind: "upah" as const, name: "Mandor", unit: "OH" };
  assert.equal(resourceMatchesUniversalQuery(besi, "L.04", REF), false);
  assert.equal(resourceMatchesUniversalQuery(besi, "L04", REF), true);
  assert.equal(resourceMatchesUniversalQuery(mandor, "L.04", REF), true);
  assert.equal(resourceMatchesUniversalQuery(mandor, "L04", REF), false);
});

test("cari: uraian/unit/konteks dan gabungan token; OH bukan OJ", () => {
  const pekerjaOH = { id: "L01", kind: "upah" as const, name: "Pekerja", unit: "OH" };
  const pekerjaOJ = { id: "C-OJ", kind: "upah" as const, name: "Pekerja", unit: "OJ" };
  assert.equal(resourceMatchesUniversalQuery(pekerjaOH, "pekerja", REF), true);
  assert.equal(resourceMatchesUniversalQuery(pekerjaOH, "L.01 oh", REF), true);
  assert.equal(resourceMatchesUniversalQuery(pekerjaOJ, "L.01 oh", REF), false);
  assert.equal(resourceMatchesUniversalQuery(pekerjaOJ, "L.01 oj", REF), true);
  assert.equal(resourceMatchesUniversalQuery(pekerjaOH, "upah", REF), true);
  assert.equal(resourceMatchesUniversalQuery(pekerjaOH, "", REF), true);
  assert.deepEqual(universalQueryTokens("  L.04   OH "), [{ kind: "universal-code", text: "l.04" }, { kind: "text", text: "oh" }]);
});

test("cari: komponen AHSP mengikuti pemetaan sumber daya yang sama", () => {
  const resources = [
    { id: "L04", kind: "upah" as const, name: "Tukang besi", unit: "OH" },
    { id: "L07", kind: "upah" as const, name: "Mandor", unit: "OH" },
  ];
  const compsBesi: [string, number][] = [["L04", 1]];
  const compsMandor: [string, number][] = [["L07", 1]];
  assert.equal(ahspMatchesUniversalQuery(resources, compsBesi, "L.04", REF), false);
  assert.equal(ahspMatchesUniversalQuery(resources, compsBesi, "L04", REF), true);
  assert.equal(ahspMatchesUniversalQuery(resources, compsMandor, "L.04", REF), true);
  assert.equal(ahspMatchesUniversalQuery(resources, compsMandor, "L04", REF), false);
});

// ---------- tampilan: pohon elemen komponen (tanpa DOM) ----------
type ElProps = Record<string, unknown>;
function propsOf(node: ReactNode): ElProps {
  assert.ok(isValidElement(node), "komponen harus mengembalikan elemen React");
  return node.props as ElProps;
}
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return "";
}

test("tampilan: kode universal dan ID lama tampil terpisah, belum dipetakan berlabel", () => {
  const mapped = UniversalTag({ resource: { id: "L07", kind: "upah", name: "Mandor", unit: "OH" }, refs: REF, showLegacy: true });
  const mp = propsOf(mapped);
  assert.equal(mp["data-universal-code"], "L.04");
  assert.equal(mp["data-legacy-id"], "L07");
  assert.match(textOf(mapped), /upah · OH/);
  assert.match(String(mp.title), /SE47/);
  const un = UniversalTag({ resource: { id: "L04", kind: "upah", name: "Tukang besi", unit: "OH" }, refs: REF });
  const up = propsOf(un);
  assert.equal(up["data-universal-state"], "unmapped");
  assert.equal(up["data-universal-code"], undefined);
  assert.match(textOf(un), /belum dipetakan/);
  assert.doesNotMatch(textOf(un), /L\.04/);
  assert.doesNotMatch(String(up.title), /L\.04/);
});

test("tampilan: OH dan OJ menghasilkan kode sama dengan konteks satuan berbeda", () => {
  const oh = UniversalTag({ resource: { id: "L01", kind: "upah", name: "Pekerja", unit: "OH" }, refs: REF });
  const oj = UniversalTag({ resource: { id: "C-OJ", kind: "upah", name: "Pekerja", unit: "OJ" }, refs: REF });
  assert.equal(propsOf(oh)["data-universal-code"], "L.01");
  assert.equal(propsOf(oj)["data-universal-code"], "L.01");
  assert.match(textOf(oh), /upah · OH/);
  assert.match(textOf(oj), /upah · OJ/);
});

// ---------- edit HSD internal: semua AHSP/RAB terkait, undo, pin ----------
test("harga internal: helper menolak nilai tak sah tanpa membuat langkah undo kosong", () => {
  const p = baseProject();
  assert.equal(applyInternalPrice(p, "C-KERJA", Number.NaN, 1000), p);
  assert.equal(applyInternalPrice(p, "C-KERJA", -5, 1000), p);
  const next = applyInternalPrice(p, "C-KERJA", 2000, 1000);
  assert.notEqual(next, p);
  assert.equal(next.priceOv?.["C-KERJA"], 2000);
  assert.equal(p.priceOv, undefined, "proyek asal tidak dimutasi");
  assert.equal(applyInternalPrice(next, "C-KERJA", 1000, 1000).priceOv?.["C-KERJA"], undefined, "harga buku melepas override");
});

test("harga internal: satu edit memperbarui semua AHSP dan RAB terkait, bukan yang tak terkait", () => {
  const p = baseProject();
  const c0 = compute(p);
  const beforeA = c0.byId.get("row-A")!.total, beforeB = c0.byId.get("row-B")!.total, beforeC = c0.byId.get("row-C")!.total;
  const p2 = applyInternalPrice(p, "C-KERJA", 2000, 1000);
  const c2 = compute(p2);
  assert.equal(c2.byId.get("row-A")!.total, beforeA * 2);
  assert.equal(c2.byId.get("row-B")!.total, beforeB * 2);
  assert.equal(c2.byId.get("row-C")!.total, beforeC, "AHSP tak terkait tidak berubah");
  assert.ok(c2.total > c0.total);
});

test("harga internal: mutate memberi tepat satu langkah undo dan redo memulihkan", () => {
  const p = baseProject();
  activate(p);
  const before = compute(projectStore.get().projects[p.id]).total;
  const ok = mutate("Ubah harga C-KERJA", (pp) => applyInternalPrice(pp, "C-KERJA", 2000, 1000));
  assert.equal(ok, true);
  const edited = projectStore.get().projects[p.id];
  assert.equal(edited.priceOv?.["C-KERJA"], 2000);
  assert.ok(compute(edited).total > before);
  assert.equal(undo(), "Ubah harga C-KERJA");
  const undone = projectStore.get().projects[p.id];
  assert.equal(undone.priceOv?.["C-KERJA"], undefined);
  assert.equal(compute(undone).total, before);
  assert.equal(redo(), "Ubah harga C-KERJA");
  assert.equal(projectStore.get().projects[p.id].priceOv?.["C-KERJA"], 2000);
});

test("harga internal: pin snapshot utuh; override tetap menang lalu jatuh ke harga beku", () => {
  const p = { ...baseProject(), snapshotProyek: pin("C-KERJA", 777) };
  const pinned = p.snapshotProyek;
  const over = applyInternalPrice(p, "C-KERJA", 500, 1000);
  assert.equal(over.snapshotProyek, pinned, "snapshot tidak ditulis ulang");
  const hp = (proj: Project) => compute(proj).byId.get("row-A")!.price;
  const frozen = hp(p);
  assert.equal(frozen, 777 * 2, "tanpa override memakai harga pin");
  assert.equal(hp(over), 500 * 2, "override eksplisit menang atas pin");
  const released = applyInternalPrice(over, "C-KERJA", 1000, 1000);
  assert.equal(hp(released), frozen, "melepas override kembali ke harga pin, bukan master hidup");
});

// ---------- TR-HSD/1: pratinjau nyata A3, stale, konflik, konfirmasi, mutate ----------
test("TR-HSD: pratinjau A3 murni menampilkan before/after dan total RAB tanpa mutasi", () => {
  const p = baseProject();
  const pv = previewUniversal(p, trDoc([trRow()]), opts);
  assert.deepEqual(pv.errors, []);
  assert.equal(pv.area, "3374");
  assert.equal(pv.period, "2026");
  assert.equal(pv.rows.length, 1);
  assert.equal(pv.rows[0].id, "C-KERJA");
  assert.equal(pv.rows[0].code, "U.10");
  assert.equal(pv.rows[0].before, 1000);
  assert.equal(pv.rows[0].after, 2000);
  assert.equal(pv.totalBefore, compute(p).total);
  assert.equal(pv.totalAfter, compute({ ...p, priceOv: { "C-KERJA": 2000 } }).total);
  assert.equal(p.priceOv, undefined, "pratinjau tidak memutasi proyek");
});

test("TR-HSD: konfirmasi wajib, revisi stale ditolak, pratinjau tanpa baris ditolak", () => {
  const p = baseProject();
  const preview = previewUniversal(p, trDoc([trRow()]), opts);
  const noConfirm = executeTrHsdApply({ current: p, previewed: p, preview, text: trDoc([trRow()]), confirmed: false, options: opts });
  assert.equal(noConfirm.ok, false);
  if (noConfirm.ok === false) assert.match(noConfirm.reason, /konfirmasi/i);
  const changed = { ...p, priceOv: { "C-BAHAN": 900 } };
  assert.equal(isTrHsdPreviewStale(p, changed), true);
  const stale = executeTrHsdApply({ current: changed, previewed: p, preview, text: trDoc([trRow()]), confirmed: true, options: opts });
  assert.equal(stale.ok, false);
  if (stale.ok === false) assert.match(stale.reason, /berubah/i);
  const empty = executeTrHsdApply({ current: p, previewed: p, preview: { ...preview, rows: [] }, text: trDoc([trRow()]), confirmed: true, options: opts });
  assert.equal(empty.ok, false);
});

test("TR-HSD: konflik harga manual dan pin ditolak tanpa mutasi (aturan A3)", () => {
  const manual = baseProject({ priceOv: { "C-KERJA": 111 } });
  const pvM = previewUniversal(manual, trDoc([trRow()]), opts);
  assert.ok(pvM.errors.some((e) => /manual/i.test(e)), pvM.errors.join("; "));
  const resM = executeTrHsdApply({ current: manual, previewed: manual, preview: pvM, text: trDoc([trRow()]), confirmed: true, options: opts });
  assert.equal(resM.ok, false);
  if (resM.ok === false) assert.match(resM.reason, /ditolak/i);

  const pinned = baseProject({ snapshotProyek: pin("C-KERJA", 1500) });
  const pvP = previewUniversal(pinned, trDoc([trRow()]), opts);
  assert.ok(pvP.errors.some((e) => /pin/i.test(e)), pvP.errors.join("; "));
  const resP = executeTrHsdApply({ current: pinned, previewed: pinned, preview: pvP, text: trDoc([trRow()]), confirmed: true, options: opts });
  assert.equal(resP.ok, false);
});

test("TR-HSD: teks berubah setelah pratinjau ditolak (harga/dampak berbeda)", () => {
  const p = baseProject();
  const preview = previewUniversal(p, trDoc([trRow()]), opts);
  const res = executeTrHsdApply({ current: p, previewed: p, preview, text: trDoc([trRow({ value: 9000 })]), confirmed: true, options: opts });
  assert.equal(res.ok, false);
  if (res.ok === false) assert.match(res.reason, /pratinjau/i);
});

test("TR-HSD: tanpa perubahan nyata tidak dilaporkan sukses", () => {
  const p0 = baseProject();
  const p = applyUniversal(p0, trDoc([trRow()]), opts);
  assert.equal(p.priceOv?.["C-KERJA"], 2000);
  const preview = previewUniversal(p, trDoc([trRow()]), opts);
  assert.deepEqual(preview.errors, []);
  const res = executeTrHsdApply({ current: p, previewed: p, preview, text: trDoc([trRow()]), confirmed: true, options: opts });
  assert.equal(res.ok, false);
  if (res.ok === false) assert.match(res.reason, /tidak ada perubahan/i);
});

test("TR-HSD: sukses = satu mutate ber-jejak A3, seluruh RAB terkait naik, undo mengembalikan", () => {
  const p = baseProject();
  activate(p);
  const base = projectStore.get().projects[p.id];
  const text = trDoc([trRow()]);
  const preview = previewUniversal(base, text, opts);
  assert.deepEqual(preview.errors, []);
  const before = compute(base);
  let reason = "";
  const ok = mutate("Impor HSD 3374/2026", (pp) => {
    const r = executeTrHsdApply({ current: pp, previewed: base, preview, text, confirmed: true, options: opts });
    if (!r.ok) { reason = r.reason; return pp; }
    return r.project;
  });
  assert.equal(ok, true, reason);
  const edited = projectStore.get().projects[p.id];
  assert.equal(edited.priceOv?.["C-KERJA"], 2000);
  assert.equal(edited.priceTraces?.length, 1);
  assert.equal(edited.priceTraces?.[0].source, "TR-HSD/1");
  assert.deepEqual(edited.priceTraces?.[0].rowIds.sort(), ["row-A", "row-B"]);
  const after = compute(edited);
  assert.equal(after.byId.get("row-A")!.total, before.byId.get("row-A")!.total * 2);
  assert.ok(after.total > before.total);
  undo();
  assert.equal(projectStore.get().projects[p.id].priceOv?.["C-KERJA"], undefined);
  assert.equal(compute(projectStore.get().projects[p.id]).total, before.total);
});

test("TR-HSD: dampak pratinjau memisahkan baris tanpa harga lama (bukan nol)", () => {
  const imp = previewImpact([
    { id: "L01", code: "L.01", name: "Pekerja", unit: "OH", before: null, after: 100, note: "", sourceId: "a" },
    { id: "M01", code: "M.01", name: "Semen", unit: "kg", before: 50, after: 80, note: "", sourceId: "b" },
    { id: "L07", code: "L.04", name: "Mandor", unit: "OH", before: 80, after: 80, note: "", sourceId: "c" },
  ]);
  assert.equal(imp.rows, 3);
  assert.equal(imp.changed, 2);
  assert.equal(imp.missingBefore, 1);
  assert.equal(imp.knownBefore, 130);
  assert.equal(imp.after, 260);
  assert.equal(imp.deltaKnown, 130);
  const allNew = previewImpact([{ id: "L01", code: "L.01", name: "Pekerja", unit: "OH", before: null, after: 100, note: "", sourceId: "a" }]);
  assert.equal(allNew.knownBefore, null);
  assert.equal(allNew.deltaKnown, null);
  assert.equal(rowsSignature([]), "");
  const sigRow = (after: number) => rowsSignature([{ id: "a", code: "b", name: "", unit: "", before: null, after, note: "", sourceId: "" }]);
  assert.notEqual(sigRow(1), sigRow(2));
});

// ---------- integrasi data A1 nyata (JSON di src/data) ----------
test("referensi A1 nyata: Mandor OH = L.04, Pekerja OH = L.01 OH, Tukang besi bukan L.04", () => {
  const errors = ensureUniversalReference();
  const refs = reference();
  assert.ok(refs.length > 0, "ahspUniversal.json harus berisi entri");
  const mandor = universalTagModel({ id: "L07", kind: "upah", name: "Mandor", unit: "OH" }, refs);
  assert.equal(mandor.code, "L.04", `entri dikarantina: ${errors.join(" | ")}`);
  assert.equal(mandor.unit, "OH");
  const pekerja = universalTagModel({ id: "L01", kind: "upah", name: "Pekerja", unit: "OH" }, refs);
  assert.equal(pekerja.code, "L.01");
  assert.equal(pekerja.unit, "OH");
  const besi = universalTagModel({ id: "L04", kind: "upah", name: "Tukang besi", unit: "OH" }, refs);
  assert.notEqual(besi.code, "L.04", "L.04 adalah Mandor, bukan Tukang besi");
});
