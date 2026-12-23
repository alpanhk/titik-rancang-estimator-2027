// Uji A1 (koreksi regresi): proyek contoh/legacy dengan baris volume pengurang
// (n negatif, mis. "Dikurangi …") harus dapat dibuka ulang utuh; n nonangka dan
// parameter p/l/t/k negatif tetap ditolak; volume total negatif tetap galat compute.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/multiO/1-legacy-reopen.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSample } from "@/data/sample";
import { compute } from "@/domain/compute";
import type { Project, WorkItem } from "@/domain/types";
import { serializeProjectPayload, validateImported } from "@/state/project";

function reopen(p: Project): Project {
  const hasil = validateImported(JSON.parse(serializeProjectPayload(p)));
  assert.ok(typeof hasil !== "string", typeof hasil === "string" ? hasil : "");
  if (typeof hasil === "string") throw new Error(hasil);
  return hasil.project;
}

const rowsOf = (p: Project) =>
  p.items.flatMap((it) => (it.vol ?? []).map((v) => ({ item: it.id, n: v.n, ket: v.ket })));

test("proyek contoh: serialize → validateImported kembali utuh (termasuk n negatif)", () => {
  const asli = buildSample();
  const negatif = rowsOf(asli).filter((r) => r.n < 0);
  assert.ok(negatif.length > 0, "proyek contoh memang memuat baris pengurang");
  const buka = reopen(asli);
  assert.equal(buka.info.name, asli.info.name);
  assert.equal(buka.items.length, asli.items.length);
  assert.deepEqual(rowsOf(buka), rowsOf(asli)); // n negatif dipertahankan persis, bukan dinolkan
  assert.equal(compute(buka).total, compute(asli).total);
});

test("proyek berisi baris 'Dikurangi …' dapat dibuka dan volumenya tidak dinolkan", () => {
  const asli = buildSample();
  const buka = reopen(asli);
  const kurangi = buka.items.flatMap((it) => (it.vol ?? []).filter((v) => v.ket.startsWith("Dikurangi")).map((v) => ({ it: it.id, v })));
  assert.ok(kurangi.length > 0);
  assert.ok(kurangi.every((x) => typeof x.v.n === "number" && x.v.n < 0));
});

test("n nonangka dan parameter p/l/t/k negatif tetap ditolak saat impor", () => {
  const payload = () => JSON.parse(serializeProjectPayload(buildSample())) as { project: Project };
  const pertama = (raw: { project: Project }): WorkItem => {
    const it = raw.project.items.find((x) => (x.vol ?? []).length > 0);
    assert.ok(it);
    return it;
  };
  let x = payload();
  pertama(x).vol![0].n = "bukan-angka" as unknown as number;
  const r1 = validateImported(x);
  assert.equal(typeof r1, "string");
  assert.match(r1 as string, /n/);
  for (const k of ["p", "l", "l2", "t", "k"] as const) {
    x = payload();
    pertama(x).vol![0][k] = -1;
    const r = validateImported(x);
    assert.equal(typeof r, "string", `parameter ${k} negatif harus ditolak`);
    assert.match(r as string, new RegExp(`parameter ${k}`));
  }
  // n = 0 tetap diterima (bukan diisi paksa).
  x = payload();
  const nol = pertama(x);
  nol.vol = nol.vol!.map((v, idx) => ({ id: v.id || `v${idx}`, ket: v.ket, kind: "n" as const, n: 0 }));
  assert.ok(typeof validateImported(x) !== "string");
});

test("volume total negatif tetap dilaporkan compute sebagai galat, bukan diterima diam-diam", () => {
  const p: Project = {
    id: "P-NEG",
    info: { name: "Negatif", lokasi: "", tahun: 2026, pemilik: "", sumberHarga: "", acuan: "", overhead: 0, profit: 0, ppn: 0, durasi: 1, minggu: 0, luas: 0, lantai: 1 },
    items: [{ id: "i1", level: 0, type: "item", name: "Galian minus", unit: "m³", price: 1000, vol: [{ id: "v1", ket: "Dikurangi", kind: "n", n: -1 }] }],
    notes: {},
    sched: {},
    prog: {},
    act: {},
    hasModel: false,
  };
  // Impor menerima baris bertanda (data sah secara format)…
  assert.ok(typeof validateImported(JSON.parse(serializeProjectPayload(p))) !== "string");
  // …tetapi compute tetap menandainya sebagai galat volume.
  const issues = compute(p).byId.get("i1")?.issues ?? [];
  assert.ok(issues.some((i) => i.sev === "error" && /volume/i.test(i.msg)), JSON.stringify(issues));
});
