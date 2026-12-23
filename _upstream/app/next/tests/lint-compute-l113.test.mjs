// Uji L113 (fase 9): lint compute.ts exit 0 untuk react-hooks/set-state-in-effect
// TANPA eslint-disable blanket, dengan semantik versioned tetap:
// - loading-state desktop diturunkan saat render dari hasil async yang ter-tag
//   proyek (asyncResult.project !== project -> loading), bukan setState sinkron
//   di badan effect;
// - setState hanya di callback async (.then) dan cleanup live-flag dipertahankan
//   di kedua hook (useVersionedSummary, useVersionedRows).
// Jalankan dari repo/next: node --test tests/lint-compute-l113.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const nextRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const computePath = join(nextRoot, "src", "adapters", "compute.ts");
const src = readFileSync(computePath, "utf8");

test("L113-1 eslint compute.ts: nol error set-state-in-effect (dan nol error total)", async () => {
  const eslint = new ESLint({ cwd: nextRoot });
  const [result] = await eslint.lintFiles(["src/adapters/compute.ts"]);
  const setStateErrors = result.messages.filter((m) => m.ruleId === "react-hooks/set-state-in-effect");
  assert.equal(
    setStateErrors.length,
    0,
    `masih ada ${setStateErrors.length} error set-state-in-effect: ` +
      setStateErrors.map((m) => `${m.line}:${m.column}`).join(", "),
  );
  assert.equal(result.errorCount, 0, JSON.stringify(result.messages, null, 2));
});

test("L113-2 tanpa pengecualian lint: tidak ada eslint-disable di compute.ts", () => {
  assert.doesNotMatch(src, /eslint-disable/, "perbaikan L113 dilarang memakai eslint-disable");
});

test("L113-3 loading desktop diturunkan dari tag proyek; live-flag cleanup dipertahankan", () => {
  const tagged = src.match(/asyncResult\.project === project/g) ?? [];
  assert.equal(tagged.length, 2, "kedua hook harus menurunkan loading bila proyek berubah (tag proyek beda)");
  const liveOff = src.match(/live = false/g) ?? [];
  assert.ok(liveOff.length >= 2, "cleanup live=false harus ada di kedua hook");
  assert.match(src, /if \(live\) setAsyncResult\(/, "setState hasil hanya di callback async .then dengan guard live");
  assert.doesNotMatch(
    src,
    /setAsyncState\(\{ status: "loading"/,
    "tidak boleh ada setState loading sinkron di badan effect",
  );
});
