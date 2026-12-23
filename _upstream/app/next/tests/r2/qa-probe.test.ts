import test from "node:test";
import { buildSample } from "../../src/data/sample";
import { summarizeVersionedSync } from "../../src/adapters/compute";
import { compute } from "../../src/domain/compute";

test("probe faktor buku pada proyek contoh", () => {
  const p = buildSample();
  console.log("[probe] snapshotAda=", !!p.snapshotProyek, "priceOv=" + JSON.stringify(p.priceOv ?? null)?.slice(0, 120), "priceBookId=" + (p.info.priceBookId ?? "(kosong)"), "customRes=" + (p.customResources?.length ?? 0), "customAhsp=" + (p.customAhsp?.length ?? 0));
  const s2 = summarizeVersionedSync(p);
  console.log("[probe] S2(default)=", s2.status === "ok" ? `a=${s2.summary.a} rap=${s2.summary.rap}` : s2.status);
  const p1 = structuredClone(p);
  p1.info.priceBookId = "SMG-2026-S1";
  const s1 = summarizeVersionedSync(p1);
  console.log("[probe] S1=", s1.status === "ok" ? `a=${s1.summary.a} rap=${s1.summary.rap}` : s1.status);
  console.log("[probe] legacyComputeS1=", compute(p1).total, "legacyS2=", compute(p).total);
});
