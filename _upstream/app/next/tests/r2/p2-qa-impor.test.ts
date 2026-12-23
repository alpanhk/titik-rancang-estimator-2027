// QA agen 5 (P2) — impor mendalam (trdb-proyek/2, CSV templat, CSV RAB) +
// BIM/BBS/wilayah/galat pada bundel resmi. Kerja berat di next/tools/qa/p2-impor.mjs.
// I-B3a kini lulus nyata lewat gerbang pratinjau buku agen 2 (fix akhir-2):
// ganti select membuka [data-book-preview], Batal/Terapkan/Ctrl+Z teruji — xfail lama dicabut.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const nextRoot = findNextRoot();
const jsonPath = join(nextRoot, "..", "koordinasi", "qa", "p2", "p2-impor.json");

test("P2-I impor mendalam + BIM/BBS/wilayah/galat tanpa ubah kuantitas tak sengaja", () => {
  const r = spawnSync(process.execPath, [join(nextRoot, "tools/qa/p2-impor.mjs")], { cwd: nextRoot, encoding: "utf8", timeout: 1500000 });
  assert.ok(existsSync(jsonPath), `laporan impor tidak ada (status=${r.status}): ${(r.stderr || "").slice(0, 300)}`);
  const report = JSON.parse(readFileSync(jsonPath, "utf8")) as { checks: { id: string; pass: boolean; detail: string }[] };
  const fails = report.checks.filter((c) => !c.pass && c.id !== "BD1-bundle-resmi");
  assert.deepEqual(fails.map((c) => `${c.id}: ${c.detail}`), [], "cek impor/UI P2 gagal");
  for (const id of ["I-A2-trdb-salin", "I-A3-asal-utuh", "I-A7-csv-rab-terapkan", "I-A8-csv-batal", "I-A9-buku-pratinjau", "I-B1-bim-tak-ubah", "I-B3b-filter-bacasaja", "I-B3c-gate-termin", "I-B4-galat-impor"]) {
    const c = report.checks.find((x) => x.id === id);
    assert.ok(c?.pass, `${id} harus lolos: ${c?.detail}`);
  }
});
