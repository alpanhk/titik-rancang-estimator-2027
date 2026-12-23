// Peta kebutuhan 11 arsip R2 (Q10-KONTRAK) - penjaga agar peta tetap sesuai sumber.
// Tidak membuka arsip privat: hanya membaca berkas tes dan manifest di dalam repo.
// Dijalankan otomatis oleh tools/qa/run-p1p2.mjs (prefix p2-), atau langsung:
//   node tests/run-report-group.mjs tests/r2/p2-000-arsip-kebutuhan.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const r2Dir = join(process.cwd(), "tests", "r2");
type Konsumen = { berkas: string; kebutuhan?: string; tanpaArsip: string };
type Arsip = { id: string; path: string; jenis: string; konsumen: Konsumen[] };
const manifest = JSON.parse(readFileSync(join(r2Dir, "arsip-kebutuhan.json"), "utf8")) as {
  arsip: Arsip[];
  bundelRc: { path: string[]; konsumen: Konsumen[] };
};

test("P2-00 peta 11 arsip R2: jumlah, id, dan jalur unik", () => {
  assert.equal(manifest.arsip.length, 11, "peta harus memuat tepat 11 arsip R2");
  assert.equal(new Set(manifest.arsip.map((a) => a.id)).size, 11, "id arsip unik");
  assert.equal(new Set(manifest.arsip.map((a) => a.path)).size, 11, "jalur arsip unik");
  for (const a of manifest.arsip) {
    assert.match(a.path, /^koordinasi\/[a-z0-9-]+$/, a.path);
    assert.ok(a.konsumen.length > 0, `${a.id} tanpa konsumen`);
  }
  assert.ok(manifest.bundelRc.path.every((p) => p.startsWith("koordinasi/")), "bundel RC berada di koordinasi/");
});

test("P2-00 setiap konsumen benar-benar menyebut arsipnya di sumber", () => {
  const semua = [
    ...manifest.arsip.flatMap((a) => a.konsumen.map((k) => ({ ...k, arsip: a as Arsip | null }))),
    ...manifest.bundelRc.konsumen.map((k) => ({ ...k, arsip: null as Arsip | null })),
  ];
  for (const k of semua) {
    const berkas = join(r2Dir, k.berkas);
    assert.ok(existsSync(berkas), `konsumen hilang: ${k.berkas}`);
    const src = readFileSync(berkas, "utf8");
    assert.ok(src.includes('"koordinasi"'), `${k.berkas} tidak menyebut koordinasi`);
    if (k.arsip) {
      const leaf = k.arsip.path.split("/")[1];
      assert.ok(src.includes(`"${leaf}"`), `${k.berkas} tidak menyebut "${leaf}" untuk ${k.arsip.id}`);
    }
    assert.ok(["skip", "gagal", "kondisional"].includes(k.tanpaArsip), `${k.berkas}: klasifikasi ${k.tanpaArsip}`);
  }
});

test("P2-00 tidak ada berkas R2 yang menyebut koordinasi di luar peta", () => {
  const tercatat = new Set([
    ...manifest.arsip.flatMap((a) => a.konsumen.map((k) => k.berkas)),
    ...manifest.bundelRc.konsumen.map((k) => k.berkas),
  ]);
  const berkas = readdirSync(r2Dir).filter((f) => /^p[12]-.*\.test\.ts$/.test(f) && f !== "p2-000-arsip-kebutuhan.test.ts");
  for (const f of berkas) {
    if (!readFileSync(join(r2Dir, f), "utf8").includes('"koordinasi"')) continue;
    assert.ok(tercatat.has(f), `${f} memakai koordinasi tetapi tidak tercatat di peta`);
  }
});
