import test from "node:test";
import assert from "node:assert/strict";
import { searchAhsp } from "../../src/panels/gridIO";
import { canonicalTotalsForRevision, previewApply, type PriceDecisionInput } from "../../src/domain/catalogProject";
import { resolvePrices } from "../../src/domain/catalogMatch";
import type { Project } from "../../src/domain/types";

function project100(): Project {
  const items: Project["items"] = [{ id: "g1", level: 0, type: "group", name: "BAB UJI" }];
  for (let i = 0; i < 100; i++) {
    items.push({ id: `r${i}`, level: 1, type: "item", name: `Pekerjaan ${i}`, unit: "m2", qty: 2, ahsp: "SYN-A" });
  }
  return {
    id: "R2-F1", hasModel: false,
    info: { name: "Uji F1", lokasi: "Uji", tahun: 2026, pemilik: "Uji", sumberHarga: "Uji", acuan: "Uji", overhead: 5, profit: 10, ppn: 11, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items,
    customResources: [
      { id: "M01", kind: "bahan", name: "Semen proyek", unit: "kg", price: 1500 },
      { id: "SYN-L", kind: "upah", name: "Pelaksana", unit: "OH", price: 80000 },
    ],
    customAhsp: [{ code: "SYN-A", name: "Lapisan Uji", unit: "m2", comps: [["M01", 3], ["SYN-L", 0.25]] }],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

function p95(times: number[]): number {
  const s = [...times].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] ?? 0;
}

test("F1: p95 100 pencarian hangat searchAhsp <= 300ms", () => {
  const p = project100();
  searchAhsp(p, "semen"); // hangat
  const times: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const hits = searchAhsp(p, i % 3 === 0 ? "syn-a" : i % 3 === 1 ? "lapisan" : "uji");
    times.push(performance.now() - t0);
    assert.ok(hits.length <= 8);
  }
  const v = p95(times);
  console.log(`[F1] searchAhsp p95=${v.toFixed(3)}ms max=${Math.max(...times).toFixed(3)}ms`);
  assert.ok(v <= 300, `p95 ${v}ms melebihi 300ms`);
});

test("F1: pratinjau 100 baris <= 2000ms dan cache total per identitas proyek", () => {
  const p = project100();
  const decisions: PriceDecisionInput[] = [{
    resourceId: "M01", rowIds: p.items.filter((i) => i.type === "item").map((i) => i.id),
    unit: "kg", effective: 4000, state: "ready", origin: "catalog", verificationStatus: "verified",
    context: { catalogVersion: "PAKET-1", region: "3175", period: "2026-II", source: "SRC-1" },
  }];
  const t0 = performance.now();
  const cs = previewApply(p, [], decisions, { catalogVersion: "PAKET-1", now: "2026-12-18T00:00:00Z" });
  const elapsed = performance.now() - t0;
  console.log(`[F1] previewApply 100 baris=${elapsed.toFixed(1)}ms complete=${cs.complete}`);
  assert.equal(cs.complete, true, JSON.stringify(cs.decisions.filter((d) => d.state !== "ready")));
  assert.ok(elapsed <= 2000, `pratinjau ${elapsed}ms melebihi 2000ms`);

  const t1 = canonicalTotalsForRevision(p);
  const t2 = canonicalTotalsForRevision(p);
  assert.ok(t1 && t2);
  assert.equal(t1, t2, "total revisi yang sama memakai cache identitas (tanpa hitung ulang)");
  const clone = structuredClone(p) as Project;
  const t3 = canonicalTotalsForRevision(clone);
  assert.ok(t3 && t3 !== t1);
  assert.equal(t3.fingerprint, t1.fingerprint);
  assert.equal(t3.summary.a, t1.summary.a);
});

test("F1: dukungan batal — sinyal terabort menolak pratinjau tanpa mengubah proyek", () => {
  const p = project100();
  const before = structuredClone(p);
  const ac = new AbortController();
  ac.abort();
  assert.throws(
    () => previewApply(p, [], [{ resourceId: "M01", rowIds: ["r0"], unit: "kg", effective: 4000 }], { signal: ac.signal }),
    (e: unknown) => e instanceof Error && (e.name === "AbortError" || /abort/i.test(e.message)),
  );
  assert.deepEqual(p, before);
});

test("F1: resolvePrices 100 analisis tetap cepat dan benar (p95 hangat <= 300ms)", () => {
  const scope = { period: "2026", source: "test", version: "TEST-1", region: "A" };
  const db = {
    version: "TEST-1",
    resources: [{ id: "SYN-M", kind: "bahan", name: "Campuran", spec: "T1", unit: "kg" }],
    observations: [{ id: "O1", resource: "SYN-M", unit: "kg", min: 4000, max: 4000, verified: true, ...scope }],
    analyses: Array.from({ length: 100 }, (_, i) => ({ code: `A-${i}`, components: [["SYN-M", 3]] as [string, number][] })),
  };
  const codes = db.analyses.map((a) => a.code);
  resolvePrices(db, { ...scope, analyses: codes, verified: true });
  const times: number[] = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const r = resolvePrices(db, { ...scope, analyses: codes, verified: true });
    times.push(performance.now() - t0);
    assert.equal(r.state, "ready");
    assert.equal(r.decisions.length, 1);
  }
  const v = p95(times);
  console.log(`[F1] resolvePrices(100 analisis) p95=${v.toFixed(3)}ms`);
  assert.ok(v <= 300, `p95 ${v}ms melebihi 300ms`);
});

test("F1: payload aman — proyek raksasa ditolak DTO (total null, bukan potong/angka karangan)", () => {
  const p = project100();
  p.items = Array.from({ length: 60001 }, (_, i) => ({ id: `x${i}`, level: 0, type: "item" as const, name: "Uji", unit: "m2", qty: 1, price: 1000 }));
  assert.equal(canonicalTotalsForRevision(p), null);
});
