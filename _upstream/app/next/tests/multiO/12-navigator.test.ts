// A12 · registrasi Navigator Proyek (A2/O13–O14) sebagai panel dock mandiri.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PANEL_MAP } from "../../src/registry/meta";

test("Navigator Proyek terdaftar di manifest dan dipetakan ke komponennya", () => {
  const m = PANEL_MAP.get("tool.multinav");
  assert.ok(m, "tool.multinav harus ada di PANEL_MAP");
  assert.equal(m?.kind, "tool");
  assert.equal(m?.side, "left");
  assert.equal(m?.cat, "Proyek");
  const src = readFileSync(join(process.cwd(), "src", "registry", "panels.tsx"), "utf8");
  assert.match(src, /"tool\.multinav":\s*MultiNavigatorPanel/);
});
