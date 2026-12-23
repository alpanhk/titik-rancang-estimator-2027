import test from "node:test";
import assert from "node:assert/strict";
import { addedUnderTermedActivities, snapshotTermBasis } from "../../src/domain/revisionGuard";
import { createProject, getProject, mutate, openProject, revisionAdvisoryStore } from "../../src/state/project";

// Advisory U06 jalur UI nyata: mutate() mencatat addedUnderTermedActivities
// (domain/revisionGuard) ke revisionAdvisoryStore; RabDocument menampilkannya.
// Penambahan TIDAK diblokir (kontrak guard), termin lama tidak berubah.
function setupTermedProject(name: string): string {
  const id = createProject(name, "Metro (sintetis)", false);
  openProject(id);
  mutate("Siapkan aktivitas", (p) => ({
    ...p,
    info: { ...p.info, overhead: 0, profit: 0, ppn: 0 },
    items: [
      { id: "ACT1", level: 0, type: "group" as const, name: "Pekerjaan utama" },
      { id: "row-A", level: 1, type: "item" as const, name: "Pekerjaan A", unit: "m2", qty: 10, price: 12000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    commercial: { retentionPct: 5, opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "awal" }], terms: [] },
  }));
  const basis = snapshotTermBasis(getProject()!, 0);
  mutate("Terbitkan termin", (p) => ({
    ...p,
    commercial: { ...p.commercial, terms: [{ id: "T1", name: "Termin 1", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000, basis }] },
  }));
  return id;
}

test("advisory: pekerjaan baru di bawah aktivitas tertermin tercatat dari jalur addedUnderTermedActivities, termin utuh", () => {
  setupTermedProject("Advisory C2");
  const before = structuredClone(getProject()!) ;
  const applied = mutate("Tambah pekerjaan sesudah termin", (p) => ({
    ...p,
    items: [...p.items.slice(0, 2), { id: "i-baru", level: 1, type: "item" as const, name: "Pekerjaan baru", unit: "m2", qty: 1, price: 500000 }, ...p.items.slice(2)],
  }));
  assert.equal(applied, true); // bukan blokir keras — kontrak guard
  assert.deepEqual(addedUnderTermedActivities(before, getProject()!), ["i-baru"]); // fungsi domain yang sama
  assert.deepEqual(revisionAdvisoryStore.get().ids, ["i-baru"]); // yang dibaca UI RabDocument
  assert.deepEqual(getProject()!.commercial?.terms, before.commercial?.terms, "termin lama tidak berubah");
  assert.equal(getProject()!.commercial?.terms?.[0]?.net, 114000);
});

test("advisory: pekerjaan baru di luar aktivitas tertermin tidak tercatat", () => {
  setupTermedProject("Advisory Luar C2");
  const atBefore = revisionAdvisoryStore.get().at;
  const applied = mutate("Tambah bab baru", (p) => ({
    ...p,
    items: [...p.items, { id: "g2", level: 0, type: "group" as const, name: "BAB II" }, { id: "i-luar", level: 1, type: "item" as const, name: "Di luar", unit: "m2", qty: 1, price: 1000 }],
  }));
  assert.equal(applied, true);
  assert.equal(revisionAdvisoryStore.get().at, atBefore); // tak ada advisory baru
  assert.equal(revisionAdvisoryStore.get().ids.includes("i-luar"), false);
});

test("advisory: mutasi ditolak guard tidak mencatat advisory dan tidak lapor sukses", () => {
  setupTermedProject("Advisory Tolak C2");
  const atBefore = revisionAdvisoryStore.get().at;
  const applied = mutate("Ubah volume sesudah termin", (p) => ({
    ...p,
    items: p.items.map((i) => (i.id === "row-A" ? { ...i, qty: 99 } : i)),
  }));
  assert.equal(applied, false);
  assert.equal(revisionAdvisoryStore.get().at, atBefore);
  assert.equal(getProject()?.items.find((i) => i.id === "row-A")?.qty, 10);
});
