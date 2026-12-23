import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gridHooks, restoreGridFocus } from "../../src/panels/rabActions";

const hereDir = dirname(fileURLToPath(import.meta.url));
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(hereDir, "..", "..");
}
const src = (rel: string) => readFileSync(join(findNextRoot(), "src", rel), "utf8");

test("p1-focus: restoreGridFocus menunda sampai sesudah commit (tidak sinkron)", async () => {
  let calls = 0;
  gridHooks.focusGrid = () => { calls++; };
  try {
    restoreGridFocus();
    assert.equal(calls, 0, "fokus tidak dipaksa sinkron sebelum teardown React");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(calls, 1, "fokus dipulihkan pada frame berikutnya");
  } finally {
    gridHooks.focusGrid = undefined;
  }
});

test("p1-focus: sumber — panel memakai restore tertunda, registrasi grid stabil, tanpa curi fokus", () => {
  const catalog = src("panels/CatalogReview.tsx");
  assert.match(catalog, /restoreGridFocus\(\)/, "doClose panel katalog memakai restore tertunda");
  assert.doesNotMatch(catalog, /gridHooks\.focusGrid\?\.\(\)/, "tidak lagi fokus sinkron sebelum unmount");
  assert.match(catalog, /searchRef\.current\?\.\s*focus/, "panel fokus ke pencarian saat dibuka");
  const rab = src("panels/RabDocument.tsx");
  assert.match(rab, /gridHooks\.focusGrid = \(\) => \{[^}]*\.rab-scroll/, "focusGrid menunjuk .rab-scroll yang terhubung");
  const rabActions = src("panels/rabActions.ts");
  assert.match(rabActions, /requestAnimationFrame/, "restore dijadwalkan sesudah commit");
  assert.match(rabActions, /activeElement/, "guard tidak mencuri fokus panel lain");
});
