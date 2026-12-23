// Uji pemeriksa RELEASE-SCORE: kasus positif dan negatif rubrik 08 (S01-S20).
// Semua fixture sintetis; tidak ada klaim PASS produk.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateScore, exitCode, POIN_PER_KONTROL, RUBRIK } from "./check-score.mjs";

const AKAR = mkdtempSync(join(tmpdir(), "release-score-uji-"));
process.on("exit", () => {
  try {
    rmSync(AKAR, { recursive: true, force: true });
  } catch {
    /* noop */
  }
});

const SHA = "0123456789abcdef0123456789abcdef01234567";
const SHA_LAMA = "89abcdef0123456789abcdef0123456789abcdef";
const WAKTU = "2026-12-19T12:00:00Z";

// Satu studi = satu direktori bukti dengan berkas nyata dan hash sebenarnya.
function buatStudi(ubah = {}) {
  const dir = mkdtempSync(join(AKAR, "studi-"));
  const isi = `bukti sintetis ${dir}`;
  writeFileSync(join(dir, "bukti.txt"), isi, "utf8");
  const sha256 = createHash("sha256").update(isi, "utf8").digest("hex");
  const kontrol = (id) => {
    const r = RUBRIK.find((x) => x.id === id);
    return {
      id,
      status: "PASS",
      sha: SHA,
      build_id: "uji",
      requirements: [...r.syarat],
      environment: "Node sintetis",
      command: "node --test",
      expected: "lulus dengan bukti sah",
      actual: "lulus pada fixture",
      evidence: [{ path: "bukti.txt", sha256, build_sha: SHA }],
      executor: "pelaksana",
      verifier: "pemeriksa",
      checked_at: WAKTU,
      limitations: [],
    };
  };
  const doc = {
    schema: 1,
    build: { id: "uji", sha: SHA },
    open_bugs: [],
    controls: RUBRIK.map((r) => kontrol(r.id)),
    ...ubah,
  };
  return { doc, dir, sha256 };
}

function ubahKontrol(doc, id, ubah) {
  const k = doc.controls.find((c) => c.id === id);
  assert.ok(k, `kontrol ${id} tidak ada`);
  Object.assign(k, ubah);
}

const nilai = (doc, dir, opsi = {}) => evaluateScore(doc, { evidenceRoot: dir, ...opsi });

test("rubrik: 20 kontrol unik S01-S20, 5 poin per kontrol", () => {
  assert.equal(RUBRIK.length, 20);
  assert.equal(POIN_PER_KONTROL, 5);
  assert.deepEqual(
    RUBRIK.map((r) => r.id),
    Array.from({ length: 20 }, (_, i) => `S${String(i + 1).padStart(2, "0")}`),
  );
  assert.equal(new Set(RUBRIK.map((r) => r.id)).size, 20);
  assert.equal(new Set(RUBRIK.flatMap((r) => r.syarat)).size, RUBRIK.flatMap((r) => r.syarat).length);
});

test("POSITIF: 20 PASS sah = 100, siap, gerbang akhir lulus", () => {
  const { doc, dir } = buatStudi();
  const r = nilai(doc, dir, { expectSha: SHA, final: true });
  assert.equal(r.valid, true, r.errors.join("\n"));
  assert.equal(r.score, 100);
  assert.equal(r.max_score, 100);
  assert.equal(r.ready, true);
  assert.equal(r.summary.PASS, 20);
  assert.equal(r.final.pass, true);
  assert.equal(exitCode(r, { final: true }), 0);
});

test("POSITIF: satu BLOCKED = 95 dan belum siap", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S07", { status: "BLOCKED" });
  const r = nilai(doc, dir, { final: true, expectSha: SHA });
  assert.equal(r.valid, true);
  assert.equal(r.score, 95);
  assert.equal(r.ready, false);
  assert.equal(r.summary.PASS, 19);
  assert.equal(r.summary.BLOCKED, 1);
  assert.equal(exitCode(r, { final: true }), 1);
});

test("POSITIF: FAIL/BLOCKED/NOT_RUN/STALE dicatat terpisah tanpa poin parsial", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S01", { status: "FAIL" });
  ubahKontrol(doc, "S02", { status: "BLOCKED" });
  ubahKontrol(doc, "S03", { status: "NOT_RUN" });
  ubahKontrol(doc, "S04", { status: "STALE" });
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 80);
  assert.deepEqual(
    [r.summary.FAIL, r.summary.BLOCKED, r.summary.NOT_RUN, r.summary.STALE],
    [1, 1, 1, 1],
  );
});

test("NEGATIF: bukti kedaluwarsa = nol untuk kontrol terkait", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S05", { evidence: [{ path: "bukti.txt", sha256, build_sha: SHA_LAMA }] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 95);
  const s05 = r.controls.find((c) => c.id === "S05");
  assert.equal(s05.effective, "STALE");
  assert.equal(s05.points, 0);
});

test("POSITIF: bukti revisi lain diwariskan bila cakupan identik dan diperiksa ulang", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S05", {
    evidence: [{ path: "bukti.txt", sha256, build_sha: SHA_LAMA, scope_identical: true, rechecked: true, rechecked_by: "pemeriksa-lain" }],
  });
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 100);
  assert.equal(r.controls.find((c) => c.id === "S05").effective, "PASS");
});

test("NEGATIF: warisan tanpa pemeriksaan ulang = kedaluwarsa", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S05", {
    evidence: [{ path: "bukti.txt", sha256, build_sha: SHA_LAMA, scope_identical: true, rechecked: false, rechecked_by: "pemeriksa-lain" }],
  });
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 95);
  assert.equal(r.controls.find((c) => c.id === "S05").effective, "STALE");
});

test("NEGATIF: warisan yang diperiksa ulang oleh pelaksana sendiri = kedaluwarsa", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S05", {
    evidence: [{ path: "bukti.txt", sha256, build_sha: SHA_LAMA, scope_identical: true, rechecked: true, rechecked_by: "pelaksana" }],
  });
  const r = nilai(doc, dir);
  assert.equal(r.score, 95);
  assert.equal(r.controls.find((c) => c.id === "S05").effective, "STALE");
});

test("NEGATIF: hasil dari SHA lain tanpa warisan = kedaluwarsa", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S06", { sha: SHA_LAMA });
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 95);
  assert.equal(r.controls.find((c) => c.id === "S06").effective, "STALE");
});

test("POSITIF: hasil dari SHA lain berlaku bila warisan dibuktikan", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S06", {
    sha: SHA_LAMA,
    inherited: { from_sha: SHA_LAMA, scope_identical: true, rechecked: true, rechecked_by: "pemeriksa-lain" },
    evidence: [{ path: "bukti.txt", sha256, build_sha: SHA_LAMA }],
  });
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 100);
});

test("NEGATIF: bukti palsu (berkas tidak ada) = laporan tidak sah", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S01", { evidence: [{ path: "hantu.txt", sha256, build_sha: SHA }] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /tidak ada/);
});

test("NEGATIF: bukti palsu (hash tidak cocok) = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S01", { evidence: [{ path: "bukti.txt", sha256: "0".repeat(64), build_sha: SHA }] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /hash bukti tidak cocok/);
});

test("NEGATIF: bukti kosong untuk PASS = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S01", { evidence: [] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /bukti kosong/);
});

test("NEGATIF: ID ganda = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  doc.controls.push({ ...doc.controls[0] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /ID ganda/);
});

test("NEGATIF: ID hilang = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  doc.controls.pop();
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /S20: ID hilang/);
});

test("NEGATIF: ID tidak dikenal = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  doc.controls[19].id = "S21";
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /tidak dikenal/);
});

test("NEGATIF: pemeriksa mengesahkan pekerjaan sendiri = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S01", { verifier: "pelaksana" });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /pekerjaan sendiri/);
});

test("NEGATIF: PASS tanpa pemeriksa = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S01", { verifier: null });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /wajib punya pemeriksa/);
});

test("NEGATIF: bug kritis baru membuka kontrol terdampak walau tanpa ID lama", () => {
  const { doc, dir } = buatStudi();
  doc.open_bugs = [{ id: "BUG-BARU-1", severity: "critical", status: "open", affects: ["T4"], title: "regresi baru" }];
  const r = nilai(doc, dir);
  assert.equal(r.valid, true);
  assert.equal(r.score, 95);
  assert.equal(r.ready, false);
  const s01 = r.controls.find((c) => c.id === "S01");
  assert.equal(s01.effective, "REOPENED");
  assert.equal(s01.points, 0);
  assert.deepEqual(s01.affected_by_bugs, ["BUG-BARU-1"]);
});

test("NEGATIF: bug kritis affects * membuka semua kontrol = 0", () => {
  const { doc, dir } = buatStudi();
  doc.open_bugs = [{ id: "BUG-GLOBAL", severity: "critical", status: "open", affects: ["*"] }];
  const r = nilai(doc, dir);
  assert.equal(r.score, 0);
  assert.equal(r.summary.REOPENED, 20);
  assert.equal(r.ready, false);
});

test("POSITIF: bug tertutup tidak membuka kontrol", () => {
  const { doc, dir } = buatStudi();
  doc.open_bugs = [{ id: "BUG-LAMA", severity: "critical", status: "closed", affects: ["S01"] }];
  const r = nilai(doc, dir);
  assert.equal(r.score, 100);
  assert.equal(r.ready, true);
});

test("POSITIF: bug severity rendah tidak membuka kontrol", () => {
  const { doc, dir } = buatStudi();
  doc.open_bugs = [{ id: "BUG-KECIL", severity: "low", status: "open", affects: ["S01"] }];
  const r = nilai(doc, dir);
  assert.equal(r.score, 100);
});

test("NEGATIF: affects tak dikenal = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  doc.open_bugs = [{ id: "BUG-X", severity: "critical", status: "open", affects: ["XYZ"] }];
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /affects 'XYZ'/);
});

test("NEGATIF: ID bug ganda = laporan tidak sah", () => {
  const { doc, dir } = buatStudi();
  doc.open_bugs = [
    { id: "BUG-SAMA", severity: "low", status: "open", affects: ["S01"] },
    { id: "BUG-SAMA", severity: "low", status: "closed", affects: ["S02"] },
  ];
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /ID bug ganda/);
});

test("NEGATIF: hasil tidak berlaku untuk build sekarang ditolak saat --expect-sha", () => {
  const { doc, dir } = buatStudi();
  const r = nilai(doc, dir, { expectSha: SHA_LAMA });
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /tidak berlaku untuk build sekarang/);
});

test("NEGATIF: target skor tidak menyembunyikan masalah", () => {
  const { doc, dir } = buatStudi({ target_score: 100 });
  ubahKontrol(doc, "S10", { status: "BLOCKED" });
  const r = nilai(doc, dir);
  assert.equal(r.score, 95);
  assert.equal(r.ready, false);
});

test("NEGATIF: syarat rubrik tidak boleh dihapus dari kontrol", () => {
  const { doc, dir } = buatStudi();
  ubahKontrol(doc, "S03", { requirements: ["P0-03"] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /requirements harus P0-03, Q1/);
});

test("NEGATIF: penyebut rubrik tidak boleh diubah", () => {
  const { doc, dir } = buatStudi({ policy: { points_per_control: 4, max_score: 80 } });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /tidak boleh diubah/);
});

test("NEGATIF: path bukti tidak boleh keluar dari evidence root", () => {
  const { doc, dir, sha256 } = buatStudi();
  ubahKontrol(doc, "S01", { evidence: [{ path: "../luar.txt", sha256, build_sha: SHA }] });
  const r = nilai(doc, dir);
  assert.equal(r.valid, false);
  assert.match(r.errors.join("\n"), /keluar dari evidence root/);
});

test("POSITIF: 20 NOT_RUN = 0 dan belum siap", () => {
  const { doc, dir } = buatStudi();
  for (const k of doc.controls) {
    k.status = "NOT_RUN";
    k.verifier = null;
    k.evidence = [];
  }
  const r = nilai(doc, dir);
  assert.equal(r.valid, true, r.errors.join("\n"));
  assert.equal(r.score, 0);
  assert.equal(r.ready, false);
  assert.equal(r.summary.NOT_RUN, 20);
});

test("NEGATIF: gerbang akhir menolak kandidat tanpa --expect-sha", () => {
  const { doc, dir } = buatStudi();
  const r = nilai(doc, dir, { final: true });
  assert.equal(r.valid, true);
  assert.equal(r.final.pass, false);
  assert.match(r.final.reasons.join("\n"), /kandidat final tidak ditentukan/);
  assert.equal(exitCode(r, { final: true }), 1);
});

test("RELEASE-SCORE.json repo sah dan belum siap", () => {
  const berkas = fileURLToPath(new URL("../../RELEASE-SCORE.json", import.meta.url));
  const doc = JSON.parse(readFileSync(berkas, "utf8"));
  const r = evaluateScore(doc, { evidenceRoot: dirname(berkas) });
  assert.equal(r.valid, true, r.errors.join("\n"));
  assert.equal(r.controls.length, 20);
  assert.equal(r.ready, false);
  assert.equal(r.score, 0);
});
