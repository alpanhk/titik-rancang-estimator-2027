// WindowLab UX · bootstrap jendela anak O15: target benar-benar diterapkan dan
// ditampilkan, query rusak tidak menyentuh proyek/panel, dan fallback jujur.
import assert from "node:assert/strict";
import { test } from "node:test";
import { env, multiProyek } from "./fixture";

test("anak sheet: proyek dibuka, sheet diaktifkan, panel RAB ditampilkan", async () => {
  const e = env();
  const r = await e.session.bootstrap(`?o15=sheet&project=P-WL&target=S2`);
  assert.equal(r.mode, "child");
  assert.equal("applied" in r ? r.applied : false, true);
  assert.deepEqual(e.opened, ["P-WL"]);
  assert.equal(e.applied.length, 1);
  assert.equal(e.applied[0].project.multiRab?.activeId, "S2");
  assert.deepEqual(e.shownTargets, [{ kind: "sheet", projectId: "P-WL", targetId: "S2" }]);
});

test("anak sheet yang sudah aktif: tetap memastikan panel RAB tampil tanpa menulis proyek", async () => {
  const p = multiProyek();
  const e = env({ projects: [p] });
  const aktif = p.multiRab?.activeId ?? p.id;
  const r = await e.session.bootstrap(`?o15=sheet&project=P-WL&target=${encodeURIComponent(aktif)}`);
  assert.equal(r.mode, "child");
  assert.equal(e.applied.length, 0);
  assert.equal(e.shownTargets.length, 1);
});

test("anak panel: panel target dibuka, bukan sheet", async () => {
  const e = env();
  const r = await e.session.bootstrap(`?o15=panel&project=P-WL&target=tool.props`);
  assert.equal(r.mode, "child");
  assert.deepEqual(e.opened, ["P-WL", "panel:tool.props"]);
  assert.equal(e.shownTargets.length, 0);
});

test("query rusak / target asing: tidak ada proyek, panel, atau tampilan yang disentuh", async () => {
  for (const q of [
    `?o15=sheet&project=P-LAIN&target=S2`,
    `?o15=sheet&project=P-WL&target=S9`,
    `?o15=panel&project=P-WL&target=tool.tidak-ada`,
    `?o15=sheet&project=P-WL`,
  ]) {
    const e = env();
    const r = await e.session.bootstrap(q);
    assert.equal(r.mode, "invalid", q);
    assert.deepEqual(e.opened, [], q);
    assert.equal(e.applied.length, 0, q);
    assert.equal(e.shownTargets.length, 0, q);
  }
});

test("tanpa query: jendela utama, tidak menyentuh apa pun", async () => {
  const e = env();
  const r = await e.session.bootstrap("");
  assert.deepEqual(r, { mode: "main" });
  assert.deepEqual(e.opened, []);
});
