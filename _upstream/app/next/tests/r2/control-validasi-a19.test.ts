// A19 · L3/L5 validasi kendali U3: progres >100%, biaya negatif, batas minggu,
// lag ekstrem, siklus dependensi, status SPI/CPI. Uji murni + wiring sumber panel.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkCost,
  checkCrew,
  checkDuration,
  checkLag,
  checkProgressPct,
  checkStartWeek,
  checkWeek,
  cyclicDependencyIds,
  dependencyCycle,
  fmtNum,
  horizonOf,
  indexStatus,
} from "../../src/panels/controlValidation";
import type { Dependency } from "../../src/domain/types";

const dep = (id: string, from: string, to: string): Dependency => ({ id, from, to, type: "FS", lag: 0 });

test("horizon minggu = durasi proyek atau akhir aktivitas, mana yang lebih jauh", () => {
  assert.equal(horizonOf(28, []), 28);
  assert.equal(horizonOf(28, [6, 12]), 28);
  assert.equal(horizonOf(28, [30.5]), 31);
  assert.equal(horizonOf(0, []), 0);
  assert.equal(horizonOf(NaN, [3]), 3);
});

test("progres ditolak di luar 0–100 tanpa menjepit", () => {
  for (const v of [0, 37.5, 100]) assert.equal(checkProgressPct(v).ok, true, `${v} sah`);
  for (const v of [-1, 100.01, 150]) {
    const r = checkProgressPct(v);
    assert.equal(r.ok, false, `${v} ditolak`);
    assert.match(r.message!, /0–100/);
    assert.ok(r.message!.includes(fmtNum(v)), `pesan memuat nilai ${v}: ${r.message}`);
  }
  for (const v of [NaN, Infinity]) {
    const r = checkProgressPct(v);
    assert.equal(r.ok, false);
    assert.match(r.message!, /angka yang valid/);
  }
});

test("biaya aktual: negatif dan nol ditolak dengan pesan, positif diterima", () => {
  assert.equal(checkCost(1).ok, true);
  assert.equal(checkCost(250000).ok, true);
  const neg = checkCost(-1000);
  assert.equal(neg.ok, false);
  assert.match(neg.message!, /negatif/);
  assert.match(neg.message!, /-1\.000/);
  assert.match(checkCost(0).message!, /lebih dari 0/);
  assert.equal(checkCost(NaN).ok, false);
});

test("minggu dibatasi horizon proyek; nilai lama tidak diubah", () => {
  assert.equal(checkWeek(0, 28).ok, true);
  assert.equal(checkWeek(28, 28).ok, true);
  assert.equal(checkWeek(12.5, 28).ok, true);
  for (const v of [-1, 28.5, 99]) {
    const r = checkWeek(v, 28);
    assert.equal(r.ok, false, `${v} ditolak`);
    assert.match(r.message!, /0–28/);
    assert.ok(r.message!.includes(fmtNum(v)), `pesan memuat nilai ${v}: ${r.message}`);
  }
  assert.equal(checkWeek(NaN, 28).ok, false);
});

test("lag ekstrem ditolak, lag wajar (termasuk lead) diterima", () => {
  for (const v of [-28, -1, 0, 1, 28]) assert.equal(checkLag(v, 28).ok, true, `${v} sah`);
  const r = checkLag(-99, 28);
  assert.equal(r.ok, false);
  assert.match(r.message!, /-99/);
  assert.match(r.message!, /±28/);
  assert.equal(checkLag(29, 28).ok, false);
  assert.equal(checkLag(NaN, 28).ok, false);
});

test("mulai, durasi dan regu divalidasi tanpa penjepitan diam-diam", () => {
  assert.equal(checkStartWeek(0).ok, true);
  assert.equal(checkStartWeek(-1).ok, false);
  assert.equal(checkDuration(0.25).ok, true);
  assert.equal(checkDuration(0).ok, false);
  assert.equal(checkDuration(-2).ok, false);
  assert.equal(checkCrew(1).ok, true);
  assert.equal(checkCrew(0.5).ok, false);
});

test("siklus dependensi terdeteksi sebelum ditambahkan", () => {
  const deps = [dep("d1", "A", "B"), dep("d2", "B", "C")];
  assert.deepEqual(dependencyCycle(deps, "C", "A"), ["C", "A", "B", "C"]);
  assert.equal(dependencyCycle(deps, "A", "C"), null);
  assert.deepEqual(dependencyCycle(deps, "A", "A"), ["A", "A"]);
  // Dependensi paralel A→B bukan siklus.
  assert.equal(dependencyCycle(deps, "A", "B"), null);
});

test("hanya dependensi yang berada di siklus yang ditandai untuk pembersihan", () => {
  const deps = [dep("d1", "A", "B"), dep("d2", "B", "A"), dep("d3", "C", "D"), dep("d4", "D", "E"), dep("d5", "E", "E")];
  assert.deepEqual(cyclicDependencyIds(deps).sort(), ["d1", "d2", "d5"]);
  assert.deepEqual(cyclicDependencyIds([dep("x", "A", "B")]), []);
});

test("properti acak: deteksi siklus = keterjangkauan graf, jalur yang dikembalikan sah", () => {
  let seed = 20261218;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const reach = (edges: Array<[string, string]>, a: string, b: string) => {
    const seen = new Set([a]);
    const q = [a];
    while (q.length) {
      const x = q.shift()!;
      if (x === b) return true;
      for (const [u, v] of edges) if (u === x && !seen.has(v)) { seen.add(v); q.push(v); }
    }
    return false;
  };
  for (let i = 0; i < 200; i++) {
    const n = 2 + Math.floor(rnd() * 6);
    const ids = Array.from({ length: n }, (_, j) => `N${j}`);
    const edges: Array<[string, string]> = [];
    const count = Math.floor(rnd() * n * 2);
    for (let j = 0; j < count; j++) edges.push([ids[Math.floor(rnd() * n)], ids[Math.floor(rnd() * n)]]);
    const deps = edges.map(([from, to], j) => dep(`e${j}`, from, to));
    const a = ids[Math.floor(rnd() * n)];
    const b = ids[Math.floor(rnd() * n)];
    const expected = a === b || reach(edges, b, a);
    const cyc = dependencyCycle(deps, a, b);
    assert.equal(cyc !== null, expected, `graf ${JSON.stringify(edges)} + ${a}→${b}`);
    if (cyc) {
      assert.equal(cyc[0], a);
      assert.equal(cyc[cyc.length - 1], a);
      for (let k = 0; k < cyc.length - 1; k++) {
        const [u, v] = [cyc[k], cyc[k + 1]];
        assert.ok((u === a && v === b) || edges.some(([x, y]) => x === u && y === v), `langkah ${u}→${v} sah`);
      }
    }
  }
});

test("status indeks SPI/CPI konsisten dengan ambang 1", () => {
  assert.equal(indexStatus(0.99), "bad");
  assert.equal(indexStatus(1), "good");
  assert.equal(indexStatus(1.05), "good");
  assert.equal(indexStatus(NaN), "bad");
});

// Wiring sumber: panel memakai validasi yang sama, bukan jepitan senyap / parse teks rupiah.
const here = dirname(fileURLToPath(import.meta.url));
function nextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src", "panels", "control.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const read = (rel: string) => readFileSync(join(nextRoot(), "src", rel), "utf8");

test("control.tsx memakai validasi bersama, bukan jepitan diam-diam atau parse teks SPI/CPI", () => {
  const src = read("panels/control.tsx");
  assert.match(src, /checkProgressPct/);
  assert.match(src, /checkLag/);
  assert.match(src, /dependencyCycle/);
  assert.match(src, /indexStatus/);
  assert.doesNotMatch(src, /Math\.max\(0,v\)/, "mulai aktivitas tidak dijepit diam-diam");
  assert.doesNotMatch(src, /Math\.max\(\.25,v\)/, "durasi aktivitas tidak dijepit diam-diam");
  assert.doesNotMatch(src, /form\.amount<=0/, "biaya negatif tidak lagi ditolak tanpa pesan");
  assert.doesNotMatch(src, /String\(v\)\.replace/, "status SPI/CPI tidak diparse dari teks rupiah");
});

test("plan.tsx hanya menambah validasi input progres (render EVM A14 tidak disentuh)", () => {
  const src = read("panels/plan.tsx");
  assert.match(src, /checkProgressPct\(n, "Progres fisik"\)/);
  assert.match(src, /setProgress\(a\.id, n\)/);
});
