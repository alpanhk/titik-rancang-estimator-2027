// Uji race dua penulis DENGAN kunci cadangan bakery localStorage (default store).
// Dua PROSES menjalankan src/core/store.ts asli di atas localStorage tiruan berbasis
// berkas. Penulis kedua ditahan di dalam getItem (setelah membaca nilai) sehingga
// penulis pertama mencoba menulis di jendela itu. Penulis pertama memegang kunci,
// jadi penulis kedua HARUS menunggu lalu berkonflik tanpa menimpa: update tidak
// hilang diam-diam, versi kalah tersimpan sebagai draf darurat.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";

const KEY = "tr.project.v1";
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

function findArtifact(rel: string): string {
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    for (const prefix of ["", "app/next/"]) {
      const candidate = join(dir, prefix, rel);
      if (existsSync(candidate)) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`artefak ${rel} tidak ditemukan dari ${process.cwd()}`);
}

function waitForFile(path: string, timeoutMs: number): Promise<void> {
  return new Promise((selesai, gagal) => {
    const t0 = Date.now();
    const cek = () => {
      if (existsSync(path)) return selesai();
      if (Date.now() - t0 > timeoutMs) return gagal(new Error(`menunggu ${path} melewati ${timeoutMs} ms`));
      setTimeout(cek, 20);
    };
    cek();
  });
}

interface WorkerResult {
  writer: string;
  payload: string;
  payloadHash: string;
  status: string;
  error: string | null;
  conflictCause: string | null;
  conflictBase: string | null;
  draftKey: string | null;
  draftLocal: string | null;
  guardReadHash: string | null;
  overwroteConcurrent: boolean;
}

function exitOf(child: ChildProcess): Promise<{ code: number | null; stderr: string }> {
  return new Promise((selesai) => {
    let stderr = "";
    child.stderr?.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("close", (code) => selesai({ code, stderr }));
  });
}

test("race dua penulis berkunci: tidak ada update hilang; versi kalah berkonflik dan tersimpan sebagai draf", async () => {
  const worker = findArtifact("tests/start-data/race-worker.mjs");
  const appNext = resolve(dirname(worker), "..", "..");
  const storeTs = join(appNext, "src", "core", "store.ts");
  const dir = mkdtempSync(join(tmpdir(), "start-data-race-lock-"));
  const keyFile = join(dir, encodeURIComponent(KEY));
  const BASE = JSON.stringify({ items: 0, writer: "base", pad: "" });
  writeFileSync(keyFile, BASE, "utf8");
  const ready = join(dir, "b-ready");
  const resultA = join(dir, "result-a.json");
  const resultB = join(dir, "result-b.json");
  const env = (extra: Record<string, string>) => ({ ...process.env, RACE_DIR: dir, RACE_STORE_TS: storeTs, ...extra });
  const anak: ChildProcess[] = [];
  try {
    // B lebih dulu dan memberi tanda SETELAH ia berada di jendela tahanan sambil
    // memegang kunci. A menyusul dengan flushLocked (menunggu kunci).
    const childB = spawn(process.execPath, ["--no-warnings", worker], {
      env: env({
        RACE_WRITER: "B",
        RACE_ITEMS: "2",
        RACE_HOLD_GET_MS: "4000",
        RACE_READY_AT_HOLD: "1",
        RACE_LOCK: "local",
        RACE_READY_FILE: ready,
        RACE_RESULT_FILE: resultB,
      }),
      stdio: ["ignore", "ignore", "pipe"],
    });
    anak.push(childB);
    await waitForFile(ready, 15000);
    const childA = spawn(process.execPath, ["--no-warnings", worker], {
      env: env({ RACE_WRITER: "A", RACE_ITEMS: "1", RACE_FLUSH: "locked", RACE_LOCK: "local", RACE_RESULT_FILE: resultA }),
      stdio: ["ignore", "ignore", "pipe"],
    });
    anak.push(childA);
    const [exitA, exitB] = await Promise.all([exitOf(childA), exitOf(childB)]);
    assert.equal(exitA.code, 0, exitA.stderr);
    assert.equal(exitB.code, 0, exitB.stderr);
    const a = JSON.parse(readFileSync(resultA, "utf8")) as WorkerResult;
    const b = JSON.parse(readFileSync(resultB, "utf8")) as WorkerResult;
    const finalRaw = readFileSync(keyFile, "utf8");
    // Jendela race benar-benar terjadi: B membaca acuan basi sebelum A dapat menulis.
    assert.equal(b.guardReadHash, sha256(BASE), "B membaca acuan sebelum A menulis");
    assert.equal(b.status, "ok", "pemegang kunci menulis terverifikasi");
    assert.equal(finalRaw, b.payload, "tulisan akhir utuh milik pemegang kunci");
    // A tidak menimpa: ia menunggu kunci lalu berkonflik jujur.
    assert.equal(a.status, "failed", `A harus berkonflik, bukan ok (status ${a.status})`);
    assert.equal(a.conflictCause, "precheck");
    assert.equal(a.conflictBase, BASE);
    assert.equal(a.overwroteConcurrent, false, "A tidak pernah menulis di atas B");
    assert.ok(a.draftKey, "draf darurat A tercatat");
    assert.equal(a.draftLocal, a.payload, "payload A tidak hilang: tersimpan utuh di draf");
    assert.notEqual(finalRaw, a.payload);
    console.log(
      `[race-lock] final=${(JSON.parse(finalRaw) as { writer: string }).writer} statusA=${a.status} causeA=${a.conflictCause} ` +
        `drafA=${a.draftKey ? "ada" : "tidak"} hilang=0`,
    );
  } finally {
    for (const k of anak) if (k.exitCode === null) k.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
