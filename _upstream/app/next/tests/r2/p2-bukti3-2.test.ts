import test from "node:test";
import assert from "node:assert/strict";
import { pickCatalogContext } from "../../src/panels/catalogReviewModel";
import { exportReadiness } from "../../src/domain/revisionGuard";
import { snapshotTermBasis } from "../../src/domain/revisionGuard";
import { createProject, getProject, mutate, openProject, revisionBlockStore } from "../../src/state/project";
import type { Project } from "../../src/domain/types";
import type { CatalogPackageStatus } from "../../src/adapters/national";

const pkgs: CatalogPackageStatus[] = [
  { id: "aktual-metro", version: "V3", available: true, regions: ["1872"], regionNames: { "1872": "Metro" }, periods: ["2026-II", "2026-I"], reason: null },
  { id: "aktual-semarang", version: "V3", available: true, regions: ["3374"], regionNames: { "3374": "Semarang" }, periods: ["2026-II"], reason: null },
];

test("konteks katalog: cocokkan nama proyek Metro → paket Metro, bukan paket pertama", () => {
  const pick = pickCatalogContext(pkgs, { lokasi: "Metro, Lampung (sintetis)", sumberHarga: "" });
  assert.equal(pick.packageId, "aktual-metro");
  assert.equal(pick.region, "1872");
  assert.equal(pick.period, ""); // periode tak disebut konteks → dipilih sadar pengguna
  const withPeriod = pickCatalogContext(pkgs, { lokasi: "Metro", sumberHarga: "periode 2026-I" });
  assert.equal(withPeriod.period, "2026-I");
});

test("konteks katalog: tanpa kecocokan unik tolak ambigu (multi paket → kosong; satu paket → wilayah kosong)", () => {
  const none = pickCatalogContext(pkgs, { lokasi: "Proyek Tanpa Nama Wilayah", sumberHarga: "" });
  assert.equal(none.packageId, "");
  assert.equal(none.region, "");
  const single = pickCatalogContext([pkgs[1]], { lokasi: "Tempat Lain", sumberHarga: "" });
  assert.equal(single.packageId, "aktual-semarang"); // paket tak ambigu, wilayah tetap wajib dipilih
  assert.equal(single.region, "");
  assert.equal(single.period, "");
  const amb = pickCatalogContext(
    [
      { id: "p1", version: "1", available: true, regions: ["1111"], regionNames: { "1111": "Metro" }, periods: ["2026-I"] },
      { id: "p2", version: "1", available: true, regions: ["2222"], regionNames: { "2222": "Metro" }, periods: ["2026-I"] },
    ],
    { lokasi: "Metro", sumberHarga: "" },
  );
  assert.equal(amb.packageId, ""); // dua paket sama-sama cocok → ambigu, jangan tebak pertama
});

function project(): Project {
  return {
    id: "R2-BUKTI3", hasModel: false,
    info: { name: "Bukti3", lokasi: "Metro (sintetis)", tahun: 2026, pemilik: "Uji", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 0, luas: 0, lantai: 1 },
    items: [
      { id: "ACT1", level: 0, type: "group", name: "Utama" },
      { id: "row-A", level: 1, type: "item", name: "A", unit: "m2", qty: 10, price: 12000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    notes: {}, prog: {}, act: {},
    commercial: {
      retentionPct: 5,
      opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "awal" }],
      terms: [],
    },
  };
}

test("kesiapan ekspor terpisah dari integritas layar: 0 galat layar + 8 galat versi → ekspor terblokir, draf boleh", () => {
  const p = project();
  const r = exportReadiness(p, { integrityErrors: 0, versionedErrors: Array.from({ length: 8 }, (_, i) => ({ id: `BF-${i}`, msg: `masalah ${i}` })) });
  assert.equal(r.integrityErrors, 0);
  assert.equal(r.versionedErrors.length, 8);
  assert.equal(r.exportBlocked, true);
  assert.equal(r.draftAllowed, true);
  assert.ok(r.blockers.length >= 8);
  const clean = exportReadiness(p, { integrityErrors: 0, versionedErrors: [] });
  assert.equal(clean.exportBlocked, false);
});

test("kesiapan ekspor: riwayat termin ambigu ikut memblokir final walau mesin bersih", () => {
  const p = project();
  p.commercial = {
    retentionPct: 5,
    opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "lama" }],
    terms: [{ id: "T-L", name: "Termin lama", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000 }],
  };
  const r = exportReadiness(p, { integrityErrors: 0, versionedErrors: [] });
  assert.equal(r.exportBlocked, true);
  assert.ok(r.finalizationBlockers.length >= 1);
});

test("mutate mengembalikan hasil nyata: ditolak guard = false dan proyek tak berubah; lolos = true", () => {
  const id = createProject("Bukti3 Guard", "Metro (sintetis)", false);
  openProject(id);
  const setupOk = mutate("Siapkan", (p) => ({
    ...p,
    info: { ...p.info, overhead: 0, profit: 0, ppn: 0 },
    items: [
      { id: "ACT1", level: 0, type: "group" as const, name: "Utama" },
      { id: "row-A", level: 1, type: "item" as const, name: "A", unit: "m2", qty: 10, price: 12000 },
    ],
    sched: { ACT1: { start: 0, dur: 4 } },
    commercial: { retentionPct: 5, opname: [{ id: "OP-1", week: 0, activityId: "ACT1", pct: 100, note: "awal" }], terms: [] },
  }));
  assert.equal(setupOk, true);
  const basis = snapshotTermBasis(getProject()!, 0);
  assert.equal(mutate("Terbitkan", (p) => ({
    ...p,
    commercial: { ...p.commercial, terms: [{ id: "T1", name: "Termin 1", week: 0, gross: 120000, retention: 6000, downPayment: 0, previous: 0, net: 114000, basis }] },
  })), true);
  const beforeAt = revisionBlockStore.get().at;
  const rejected = mutate("Ubah volume", (p) => ({ ...p, items: p.items.map((i) => (i.id === "row-A" ? { ...i, qty: 99 } : i)) }));
  assert.equal(rejected, false);
  assert.equal(getProject()?.items.find((i) => i.id === "row-A")?.qty, 10);
  assert.ok(revisionBlockStore.get().at > beforeAt);
  const allowed = mutate("Ganti nama", (p) => ({ ...p, items: p.items.map((i) => (i.id === "row-A" ? { ...i, name: "A2" } : i)) }));
  assert.equal(allowed, true);
});
