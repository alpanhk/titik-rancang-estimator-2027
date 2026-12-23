// P2-01 (schema) - matriks kontrak versi skema bersama TypeScript dan Rust.
// Sumber kasus: tests/schema-matrix.json, dibaca juga oleh tes Rust
// app/studio/src-tauri/src/n2storage.rs::matriks_kontrak_skema_sama_dengan_ts
// supaya kedua validator tidak menyimpang diam-diam.
// Jalankan dari app/next: node tests/run-report-group.mjs tests/schema-matrix.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MULTI_SCHEMA } from "@/domain/multiO";
import { VOLUME_SCHEMA } from "@/domain/volumeP1";
import { MAX_SCHEMA, validateImported } from "@/state/project";
import matrixJson from "./schema-matrix.json";

const matrix = matrixJson as unknown as {
  maxSchema: number;
  multiSchema: number;
  cases: { name: string; payload?: unknown; raw?: string; expect: "accept" | "reject" }[];
};

// Runner membundel tes ke folder temp: cari sumber Rust lewat cwd (app/next),
// sama seperti tes lain yang membaca berkas repo.
const rustStorage = readFileSync(join(process.cwd(), "..", "studio", "src-tauri", "src", "n2storage.rs"), "utf8");
const rustConst = (name: string): number => {
  const m = rustStorage.match(new RegExp(`pub const ${name}: u64 = (\\d+);`));
  assert.ok(m, `konstanta Rust ${name} tidak ditemukan di n2storage.rs`);
  return Number(m[1]);
};

test("P2-01 konstanta skema TS sama dengan matriks dan sumber Rust", () => {
  assert.equal(MAX_SCHEMA, matrix.maxSchema);
  assert.equal(MULTI_SCHEMA, matrix.multiSchema);
  assert.equal(VOLUME_SCHEMA, matrix.maxSchema);
  assert.equal(rustConst("MAX_SCHEMA"), MAX_SCHEMA, "MAX_SCHEMA Rust dan TS harus sama");
  assert.equal(rustConst("MULTI_SCHEMA"), MULTI_SCHEMA, "MULTI_SCHEMA Rust dan TS harus sama");
  // Nilai kontrak saat ini: 6 tunggal lama, 7 Multi-RAB, 8 data volume P.
  assert.equal(MAX_SCHEMA, 8);
  assert.equal(MULTI_SCHEMA, 7);
});

test("P2-01 gerbang Rust membedakan skema 7 (wajib multiRab) dari skema 8 (multiRab opsional)", () => {
  assert.match(rustStorage, /multi\.is_none\(\) && schema_is\(MULTI_SCHEMA\)/, "skema 7 harus mewajibkan amplop multiRab");
  assert.match(rustStorage, /multi\.is_some\(\) && !schema_is\(MULTI_SCHEMA\) && !schema_is\(MAX_SCHEMA\)/, "multiRab hanya sah pada skema 7/8");
  assert.match(rustStorage, /f > MAX_SCHEMA as f64/, "skema masa depan (> maksimum) harus tetap ditolak");
  assert.match(rustStorage, /f\.fract\(\) != 0\.0 \|\| f < 0\.0/, "skema tidak sah harus ditolak");
  assert.match(rustStorage, /validate_multi_envelope/, "amplop multiRab yang hadir harus tetap divalidasi");
});

for (const kase of matrix.cases) {
  test(`P2-01 matriks skema: ${kase.name} -> ${kase.expect}`, () => {
    if (kase.raw !== undefined) {
      assert.throws(() => JSON.parse(kase.raw!), SyntaxError);
      return;
    }
    const r = validateImported(kase.payload);
    if (kase.expect === "accept") {
      assert.notEqual(typeof r, "string", typeof r === "string" ? r : "");
    } else {
      assert.equal(typeof r, "string", `harus ditolak, tetapi diterima: ${JSON.stringify(r).slice(0, 200)}`);
    }
  });
}

test("P2-01 MAX_SCHEMA diterima dan MAX_SCHEMA + 1 ditolak sebagai versi masa depan", () => {
  const base = { project: { items: [] } };
  assert.notEqual(typeof validateImported({ ...base, schema: MAX_SCHEMA }), "string");
  const future = validateImported({ ...base, schema: MAX_SCHEMA + 1 });
  assert.equal(typeof future, "string");
  assert.match(future as string, /lebih baru/);
});

test("P2-01 skema tidak sah (bukan bilangan bulat >= 0) ditolak", () => {
  const base = { project: { items: [] } };
  for (const bad of ["8", true, -1, 7.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const r = validateImported({ ...base, schema: bad });
    assert.equal(typeof r, "string", `skema ${String(bad)} harus ditolak`);
    assert.match(r as string, /tidak valid/, `skema ${String(bad)}: ${String(r)}`);
  }
});
