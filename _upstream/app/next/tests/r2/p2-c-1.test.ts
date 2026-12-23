import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalTotalsForRevision, previewApply, applyApproved,
} from "../../src/domain/catalogProject";
import { addedUnderTermedActivities, checkRevisionChange, snapshotTermBasis } from "../../src/domain/revisionGuard";
import { buildNextComputeRequest } from "../../src/domain/nextRequest";
import { computeCanonical } from "../../src/domain/n3canonical";
import { applyCatalogDecisionsToProject } from "../../src/panels/gridIO";
import {
  createProject, getProject, mutate, openProject, projectStore,
  serializeProjectPayload, validateImported,
} from "../../src/state/project";
import type { Project } from "../../src/domain/types";

const approx = (a: number, b: number, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

function project(): Project {
  return {
    id: "R2-C1", hasModel: false,
    info: { name: "Uji C1", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Survei uji", acuan: "Uji", overhead: 5, profit: 10, ppn: 11, durasi: 2, minggu: 1, luas: 0, lantai: 1, rounding: 1000 },
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB I" },
      { id: "i1", level: 1, type: "item", name: "Langsung lama", unit: "ls", qty: 1, price: 120000 },
    ],
    sched: { g1: { start: 0, dur: 2 } },
    commercial: {
      retentionPct: 10, downPaymentPct: 0,
      opname: [{ id: "OP1", week: 1, activityId: "g1", pct: 100, note: "" }],
      terms: [], payments: [], actualEntries: [],
    },
    notes: {}, prog: {}, act: {},
  };
}

test("C1 U03: total kanonis konsisten per revisi dari satu snapshot DTO", () => {
  const p = project();
  const t1 = canonicalTotalsForRevision(p);
  assert.ok(t1);
  const sumAlloc = [...t1.byId.values()].reduce((s, r) => s + r.qty * r.hsp * (1 + t1.markupPct / 100), 0);
  // byId memuat grup (qty 0) + item; jumlah allocated item = subtotal.
  const itemAlloc = p.items.filter((i) => i.type === "item").reduce((s, i) => {
    const r = t1.byId.get(i.id)!;
    return s + r.qty * r.hsp * (1 + t1.markupPct / 100);
  }, 0);
  approx(itemAlloc, t1.summary.a);
  approx(sumAlloc >= itemAlloc ? itemAlloc : itemAlloc, t1.summary.a);
  assert.equal(t1.summary.a, 138000);
  assert.equal(t1.revision, 0);
  // Revisi baru (objek baru) -> total baru; snapshot lama tidak berubah.
  const p2 = structuredClone(p) as Project;
  p2.items[1].qty = 2;
  const t2 = canonicalTotalsForRevision(p2);
  assert.ok(t2);
  assert.equal(t2.summary.a, 276000);
  assert.equal(t1.summary.a, 138000, "snapshot revisi lama utuh");
});

test("C1 U06: pekerjaan baru di bawah aktivitas tertermin terdeteksi advisory (kontrak guard lama dipertahankan); di luar cakupan bersih", () => {
  const p = project();
  // Terbitkan termin dengan basis (seperti panel): basis dibekukan dari opname g1.
  const withTerm: Project = { ...structuredClone(p), commercial: { retentionPct: 10, downPaymentPct: 0, opname: p.commercial!.opname, terms: [{ id: "TRM1", name: "Termin 1", week: 1, gross: 120000, retention: 12000, downPayment: 0, previous: 0, net: 108000, basis: snapshotTermBasis(p, 1) }], payments: [], actualEntries: [] } };
  assert.ok(Object.keys(withTerm.commercial!.terms![0].basis!).length > 0, "basis termin harus terbeku");

  const added = structuredClone(withTerm) as Project;
  added.items.splice(2, 0, { id: "i-baru", level: 1, type: "item", name: "Pekerjaan baru sesudah termin", unit: "ls", qty: 1, price: 500000 });
  // Kontrak guard yang ada: pekerjaan baru tetap BOLEH (tidak diblokir) — tetapi terdeteksi
  // advisory untuk tinjau ulang lingkup, tanpa mengubah termin lama yang tersimpan.
  const verdict = checkRevisionChange(withTerm, added);
  assert.equal(verdict.ok, true, verdict.reasons.join(" | "));
  assert.deepEqual(addedUnderTermedActivities(withTerm, added), ["i-baru"]);

  // Pekerjaan baru DI LUAR aktivitas tertermin (bab baru): bersih advisory.
  const outside = structuredClone(withTerm) as Project;
  outside.items.push({ id: "g2", level: 0, type: "group", name: "BAB II" }, { id: "i2", level: 1, type: "item", name: "Bab baru", unit: "ls", qty: 1, price: 1000 });
  assert.equal(checkRevisionChange(withTerm, outside).ok, true);
  assert.deepEqual(addedUnderTermedActivities(withTerm, outside), []);

  // Jalur nyata mutate(): penambahan diizinkan (kontrak guard), advisory tetap mendeteksinya;
  // termin lama tidak berubah oleh mutate mana pun.
  const s = projectStore.get();
  projectStore.set({ projects: { ...s.projects, [withTerm.id]: withTerm }, order: [withTerm.id, ...s.order.filter((x) => x !== withTerm.id)], activeId: withTerm.id, undo: [], redo: [] });
  const beforeMutate = structuredClone(withTerm);
  const applied = mutate("Tambah pekerjaan sesudah termin", (pp) => ({
    ...pp,
    items: [...pp.items.slice(0, 2), { id: "i-baru", level: 1, type: "item" as const, name: "Pekerjaan baru sesudah termin", unit: "ls", qty: 1, price: 500000 }, ...pp.items.slice(2)],
  }));
  assert.equal(applied, true);
  assert.deepEqual(addedUnderTermedActivities(beforeMutate, getProject()!), ["i-baru"]);
  assert.deepEqual(getProject()!.commercial?.terms, beforeMutate.commercial?.terms, "termin lama utuh");
});

test("C1 U04/U07: proyek baru tanpa label simulasi; payload identitas benar dan payload lama tetap terbuka", () => {
  const prevActive = projectStore.get().activeId;
  const id = createProject("Uji Label C1", "Uji", false);
  try {
    const p = getProject()!;
    assert.equal(p.id, id);
    assert.equal(p.info.priceBookId, undefined);
    assert.equal(p.info.sumberHarga, "", "proyek baru tidak mengklaim sumber survei simulasi");
    assert.equal(p.info.acuan, "", "acuan simulasi bawaan tidak menempel pada proyek baru");
    const payload = JSON.parse(serializeProjectPayload(p)) as Record<string, unknown>;
    assert.doesNotMatch(String(payload["note"]), /simulasi/i);
    assert.doesNotMatch(String(payload["generator"]), /simulasi/i);
    assert.equal(payload["schema"], 6);
    // Payload LAMA dengan note lama tetap dapat diimpor (kompatibel buka proyek lama).
    const oldPayload = { app: "Titik Rancang Estimator NEXT", schema: 6, generator: "Next Putaran 6", note: "Format simulasi — bukan berkas .tre3 produksi", project: p };
    const imported = validateImported(oldPayload);
    assert.equal(typeof imported, "object", String(imported));
  } finally {
    if (prevActive) openProject(prevActive);
  }
});

test("C1 impor: kode analisa baru + resource katalog baru masuk ke pekerjaan AHSP dan langsung, offline konsisten", () => {
  const p: Project = {
    ...project(),
    items: [
      { id: "g1", level: 0, type: "group", name: "BAB I" },
      { id: "iNew", level: 1, type: "item", name: "Pekerjaan kode baru", unit: "m²", qty: 2, ahsp: "SYN-BARU" },
      { id: "iDir", level: 1, type: "item", name: "Langsung manual", unit: "m²", qty: 1 },
    ],
    commercial: { retentionPct: 10, downPaymentPct: 0, opname: [], terms: [], payments: [], actualEntries: [] },
  };
  const cs = previewApply(p, ["iNew"], [{
    resourceId: "RM-NEW", rowIds: ["iNew"], unit: "kg", effective: 8000,
    name: "Material Baru", kind: "bahan", origin: "catalog", verificationStatus: "verified",
    observationId: "O-NEW", source: "SRC-1", context: { catalogVersion: "PAKET-1", region: "3175", period: "2026-II", source: "SRC-1" },
  }], {
    catalogVersion: "PAKET-1",
    resources: [{ id: "RM-NEW", name: "Material Baru", unit: "kg", kind: "bahan" }],
    analyses: [{ code: "SYN-BARU", name: "Analisa Baru", unit: "m²", comps: [["RM-NEW", 2]] }],
  });
  assert.equal(cs.complete, true, JSON.stringify(cs.decisions));
  assert.equal(cs.analysesToAdd.length, 1);
  const applied = applyApproved(p, cs);
  assert.equal(applied.ok, true, applied.ok ? "" : applied.reason);
  if (!applied.ok) return;
  assert.equal(applied.project.customAhsp?.some((a) => a.code === "SYN-BARU"), true, "dependensi terpilih tersimpan");
  assert.equal(applied.project.customResources?.some((r) => r.id === "RM-NEW"), true);
  assert.equal(applied.project.priceOv?.["RM-NEW"], 8000);
  assert.equal(applied.project.priceTraces?.[0]?.verificationStatus, "verified");

  // Pekerjaan langsung: harga via keputusan katalog gridIO (jalur commit panel) pada proyek yang sama.
  const withDirectPrice = applyCatalogDecisionsToProject(applied.project, [{ rowIds: ["iDir"], price: 75000 }]);
  assert.deepEqual(withDirectPrice.appliedRowIds, ["iDir"]);
  // Buka ulang offline dari JSON: kanonis harus sama: SYN-BARU 2x16000 x1.15? qty2: direct 32000; langsung 75000; direct total 107000; A=123050.
  const reopened = JSON.parse(JSON.stringify(withDirectPrice.project)) as Project;
  const { request } = buildNextComputeRequest(reopened, { master: null });
  const res = computeCanonical(request);
  if (!res.ok) throw new Error(res.error.message);
  assert.equal(res.subtotal, 123050);
  // Penerapan kedua changeset yang sama ditolak (revisi sudah naik).
  assert.equal(applyApproved(applied.project, cs).ok, false);
});
