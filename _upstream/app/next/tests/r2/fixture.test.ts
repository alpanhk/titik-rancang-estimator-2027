import assert from "node:assert/strict";
import test from "node:test";
import data from "./mapping-cases.json";
import pilot from "./pilot.json";

test("R2: data sintetis lengkap dan ID rujukan konsisten", () => {
  assert.ok(data.synthetic && pilot.synthetic);
  const ids = new Set(data.resources.map(r => r.id));
  assert.equal(ids.size, 3);
  assert.equal(data.resources.length, ids.size);
  assert.equal(new Set(data.observations.map(o => o.id)).size, 4);
  assert.equal(data.observations.length, 4);
  assert.equal(new Set(data.analyses.map(a => a.code)).size, 3);
  assert.equal(data.analyses.length, 3);
  for (const o of data.observations) {
    assert.ok(ids.has(o.resource) && data.regions.includes(o.region));
    assert.ok(o.min > 0 && o.min <= o.max);
  }
  for (const a of data.analyses) {
    for (const [id, coef] of a.components) {
      assert.ok(typeof id === "string" && ids.has(id));
      assert.ok(typeof coef === "number" && coef > 0);
    }
  }
  assert.deepEqual(data.analyses[0].components, pilot.analysis.comps);
  assert.equal(new Set(data.cases.map(c => c.id)).size, 7);
  assert.deepEqual(new Set(data.cases.map(c => c.expect)), new Set(["ready", "review", "blocked", "missing"]));
});
