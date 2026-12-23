import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PEMETAAN_ASLI, SUGGESTION_RULES, applySuggestionDecision, buildMappingSuggestions,
  externalFromSnapshotReading,
  type ExternalQuantity, type MappingSuggestion, type SuggestionDecision,
} from "../../src/domain/catalogSuggestions";
import type { Project } from "../../src/domain/types";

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

// Proyek sintetis: dua pekerjaan dinding cocok satu aturan, satu kolom beton — volume manual utuh.
function project(): Project {
  return {
    id: "R2-P2", hasModel: false,
    info: {
      name: "Uji P2 BIM", lokasi: "Uji", tahun: 2026, pemilik: "Uji",
      sumberHarga: "uji", acuan: "", overhead: 0, profit: 0, ppn: 0,
      durasi: 1, minggu: 0, luas: 0, lantai: 1, rounding: 1,
    },
    items: [
      { id: "wall-1", type: "item", level: 1, name: "Pasangan dinding A", unit: "m²", qty: 999, el: { cat: "Dinding", type: "Dinding bata 10cm", level: "Lantai 1" } },
      { id: "wall-2", type: "item", level: 1, name: "Pasangan dinding B", unit: "m²", qty: 555, el: { cat: "Dinding", type: "Dinding bata 10cm", level: "Lantai 1" } },
      { id: "kolom-1", type: "item", level: 1, name: "Beton kolom K1", unit: "m³", qty: 7, el: { cat: "Kolom", type: "K1 40×40", level: "Lantai 1" }, measure: "beton" },
    ],
    notes: {}, sched: {}, prog: {}, act: {},
  };
}

const q = (over: Partial<ExternalQuantity>): ExternalQuantity => ({
  uid: "U1", category: "Structural Columns", typeName: "K1 40×40", level: "Lantai 1",
  method: "volume", unit: "m³", quantity: 12.5,
  source: "revit-json", evidence: "EXT:r1:U1", version: "r1",
  ...over,
});

const decide = (s: MappingSuggestion, choice: "pilih" | "tolak"): SuggestionDecision => ({
  suggestionId: s.id, ruleId: s.ruleId, projectId: s.projectId, itemId: s.itemId ?? null,
  uid: s.uid, version: s.version, evidenceKey: s.evidenceKey, quantity: s.quantity,
  choice, at: "2026-12-17T00:00:00Z",
});

test("p2-bim: 16 entri ASLI PEMETAAN_REVIT terintegrasi — tiap sumber terwakili aturan", () => {
  assert.equal(PEMETAAN_ASLI.length, 16);
  assert.deepEqual(PEMETAAN_ASLI.map((x) => x.kategori), [
    "Walls", "Walls", "Structural Columns", "Structural Framing", "Floors",
    "Structural Foundation", "Roofs", "Ceilings", "Doors / Windows", "Pipes",
    "Plumbing Fixtures", "Ducts / Mechanical Equipment", "Electrical Fixtures / Conduits",
    "Topography / Site", "Planting", "Structural Framing (Steel)",
  ]);
  for (let no = 1; no <= 16; no++) {
    assert.ok(SUGGESTION_RULES.some((r) => r.sumberNo === no), `sumber ${no} tidak terwakili`);
  }
  assert.ok(SUGGESTION_RULES.length >= 16);
  const ex = join(findNextRoot(), "tools/extract-pemetaan-revit.py");
  assert.ok(existsSync(ex), "ekstraktor statis harus ada");
  const tool = readFileSync(ex, "utf8");
  assert.match(tool, /PEMETAAN_REVIT/);
  assert.doesNotMatch(tool, /\beval\s*\(|\bexec\s*\(/, "ekstraktor tidak menjalankan kode arsip");
});

test("p2-bim: tiap aturan turunan memicu saran dari sumber sintetis yang sesuai", () => {
  const p = project();
  for (const rule of SUGGESTION_RULES) {
    const input = q({
      uid: `T-${rule.id}`,
      category: rule.categories[0],
      typeName: rule.typeKeywords?.[0] ?? null,
      method: rule.methods[0],
      unit: rule.unit,
      material: rule.materialKeywords?.[0] ?? null,
      quantity: 12.5,
      evidence: `EXT:r1:T-${rule.id}`,
    });
    const out = buildMappingSuggestions([input], p);
    const hit = out.find((s) => s.ruleId === rule.id);
    assert.ok(hit, `${rule.id} (sumber ${rule.sumberNo}) tidak memicu: ${JSON.stringify(out)}`);
    assert.equal(hit!.status, "saran", `${rule.id}: ${hit!.reason}`);
    assert.equal(hit!.sumberNo, rule.sumberNo);
    assert.ok(hit!.wbs.length > 0, `${rule.id} tanpa WBS asli`);
    assert.equal(hit!.expectedUnit, rule.unit);
  }
});

test("p2-bim: dinding dipisah pasangan/plester/acian/cat; uid ambigu tidak dihitung ganda", () => {
  const p = project();
  const inputs: ExternalQuantity[] = [
    q({ uid: "W-AREA", category: "Walls", typeName: "Dinding bata 10cm", method: "area", unit: "m²", quantity: 40, evidence: "EXT:r1:W-AREA" }),
    q({ uid: "W-PLASTER", category: "Dinding", typeName: "Dinding bata 10cm", method: "material_area", unit: "m²", material: "Plester Mortar", quantity: 38, evidence: "EXT:r1:W-PLASTER" }),
    q({ uid: "W-ACIAN", category: "Dinding", typeName: "Dinding bata 10cm", method: "material_area", unit: "m²", material: "Acian semen", quantity: 36, evidence: "EXT:r1:W-ACIAN" }),
    q({ uid: "W-CAT", category: "Dinding", typeName: "Dinding bata 10cm", method: "material_area", unit: "m²", material: "Cat tembok", quantity: 36, evidence: "EXT:r1:W-CAT" }),
  ];
  const out = buildMappingSuggestions(inputs, p);
  const byPurpose = new Map(out.filter((s) => s.itemId === "wall-1").map((s) => [s.purpose, s]));
  assert.equal(byPurpose.get("pasangan")?.status, "saran");
  assert.equal(byPurpose.get("pasangan")?.ahsp, "D.01");
  assert.equal(byPurpose.get("plester")?.ahsp, "D.02");
  assert.equal(byPurpose.get("acian")?.ahsp, "D.03");
  assert.equal(byPurpose.get("cat")?.ahsp, "C.01");
  const ambigu = buildMappingSuggestions([
    q({ uid: "W-AMB", category: "Dinding", typeName: "Dinding bata 10cm", method: "material_area", unit: "m²", material: "Acian dan cat", quantity: 10, evidence: "EXT:r1:W-AMB" }),
  ], p);
  assert.equal(ambigu.filter((s) => s.status === "saran").length, 1, JSON.stringify(ambigu));
  assert.ok(ambigu.some((s) => s.status === "massa-ganda"), JSON.stringify(ambigu));
});

test("p2-bim: unit tak kompatibel (incl OJ), duplikat, periksa, stale ditolak beralasan", () => {
  const p = project();
  const out = buildMappingSuggestions([
    q({ uid: "BAD-UNIT", unit: "kg" }),
    q({ uid: "OH-UJI", method: "weight", unit: "OJ", quantity: 5, evidence: "EXT:r1:OH" }),
    q({ uid: "DUP", quantity: 3, evidence: "EXT:r1:DUP" }),
    q({ uid: "DUP", quantity: 3, evidence: "EXT:r1:DUP" }),
    q({ uid: "NULL-Q", quantity: null, evidence: "EXT:r1:NQ" }),
    q({ uid: "STALE-Q", quantity: 3, stale: true, evidence: "EXT:r1:SQ" }),
  ], p);
  const byUid = (uid: string) => out.filter((s) => s.readingUids.includes(uid));
  assert.ok(byUid("BAD-UNIT").some((s) => s.status === "tolak-unit"), JSON.stringify(out));
  assert.ok(byUid("OH-UJI").some((s) => s.status === "tolak-unit"), "OJ tidak kompatibel kg");
  const dup = byUid("DUP");
  assert.equal(dup.filter((s) => s.status === "saran").length, 1, JSON.stringify(dup));
  assert.ok(dup.some((s) => s.status === "duplikat"));
  assert.ok(byUid("NULL-Q").some((s) => s.status === "periksa"));
  assert.ok(byUid("STALE-Q").some((s) => s.status === "stale"));
});

test("p2-bim: asal simulasi vs eksternal; kandidat per pekerjaan; masukan snapshot N5 tanpa Revit", () => {
  const p = project();
  const ext = buildMappingSuggestions([q({ uid: "E1", evidence: "EXT:r1:E1" })], p);
  const sim = buildMappingSuggestions([q({ uid: "S1", source: "simulasi", evidence: "SIM:r1:S1" })], p);
  assert.match(ext[0].origin, /eksternal/i);
  assert.doesNotMatch(ext[0].origin, /simulasi/i);
  assert.match(sim[0].origin, /simulasi/i);
  assert.equal(ext[0].itemId, "kolom-1");
  const tanpaKandidat = buildMappingSuggestions([
    q({ uid: "B1", category: "Structural Framing", typeName: "B1 30×50", quantity: 4, evidence: "EXT:r1:B1" }),
  ], p);
  assert.equal(tanpaKandidat[0].status, "saran");
  assert.equal(tanpaKandidat[0].itemId, undefined);
  assert.match(tanpaKandidat[0].reason, /calon pekerjaan baru/i);
  // Bacaan snapshot N5 (struktur adapter) dipetakan tanpa Revit hidup.
  const mapped = externalFromSnapshotReading({
    key: "EXT-MODEL/host/EXT-MODEL/U99/volume/", uid: "U99", category: "Structural Columns",
    type_name: "K1 40×40", level: "Lantai 1", material: null, method: "volume",
    unit: "m³", quantity: 9, source: "EXT-MODEL",
  });
  const fromSnap = buildMappingSuggestions([mapped], p);
  assert.equal(fromSnap[0].status, "saran");
  assert.equal(fromSnap[0].version, "EXT-MODEL");
  assert.equal(fromSnap[0].itemId, "kolom-1");
});

test("p2-bim: cakupan per proyek/pekerjaan/elemen/versi/bukti/kuantitas — satu keputusan tidak menekan kandidat lain", () => {
  const p = project();
  const beforeItems = structuredClone(p.items);
  const wall = (qty: number, version = "r1") => q({
    uid: "W1", category: "Walls", typeName: "Dinding bata 10cm", method: "area", unit: "m²",
    quantity: qty, evidence: `EXT:${version}:W1`, version,
  });
  const first = buildMappingSuggestions([wall(40)], p);
  const w1 = first.filter((s) => s.purpose === "pasangan");
  assert.deepEqual(w1.map((s) => s.itemId).sort(), ["wall-1", "wall-2"], "dua pekerjaan cocok satu aturan");
  const target = w1.find((s) => s.itemId === "wall-1")!;
  let decisions = applySuggestionDecision([], decide(target, "tolak"));
  decisions = applySuggestionDecision(decisions, decide(target, "tolak"));
  assert.equal(decisions.length, 1, "keputusan sama tidak berulang");
  const after = buildMappingSuggestions([wall(40)], p, decisions);
  assert.equal(after.some((s) => s.itemId === "wall-1"), false, "pekerjaan terputuskan hilang");
  assert.ok(after.some((s) => s.itemId === "wall-2" && s.status === "saran"), "pekerjaan lain TIDAK ikut tertekan");
  // Data berubah: kuantitas beda -> minta tinjau lagi (muncul kembali sebagai saran).
  const changedQty = buildMappingSuggestions([wall(41)], p, decisions);
  assert.ok(changedQty.some((s) => s.itemId === "wall-1" && s.status === "saran"), "kuantitas berubah meminta tinjau ulang");
  // Versi berubah -> muncul kembali.
  const changedVer = buildMappingSuggestions([wall(40, "r2")], p, decisions);
  assert.ok(changedVer.some((s) => s.itemId === "wall-1" && s.status === "saran"), "versi berubah meminta tinjau ulang");
  // Proyek lain dengan cakupan sama (id proyek beda) tidak terpengaruh.
  const p2 = { ...project(), id: "R2-P2-LAIN" };
  const other = buildMappingSuggestions([wall(40)], p2, decisions);
  assert.ok(other.some((s) => s.itemId === "wall-1" && s.status === "saran"));
  // Snapshot kuantitas identik: volume manual tidak berubah oleh saran/keputusan.
  assert.deepEqual(p.items, beforeItems);
  assert.equal(p.items.find((i) => i.id === "wall-1")!.qty, 999);
  assert.equal(p.items.find((i) => i.id === "wall-2")!.qty, 555);
});
