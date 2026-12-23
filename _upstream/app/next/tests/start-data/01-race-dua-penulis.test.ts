// Uji race dua penulis: dua PROSES menjalankan src/core/store.ts asli di atas
// localStorage tiruan berbasis berkas. Kunci sengaja DINONAKTIFKAN eksplisit
// (RACE_NO_LOCK) untuk mengukur risiko residual bila tidak ada primitif kunci;
// jalur default berkunci diuji di 05-race-dua-penulis-berkunci.test.ts.
// Penulis kedua ditahan di dalam getItem
// (setelah membaca nilai) sehingga penulis pertama menulis di jendela itu.
// Ini pengukuran dan invarian, BUKAN PASS produk: update yang hilang dilaporkan.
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

interface WorkerWrite {
  key: string;
  atWriteHash: string | null;
  payloadHash: string;
}

interface WorkerResult {
  writer: string;
  payload: string;
  payloadHash: string;
  status: string;
  error: string | null;
  finalValueHash: string | null;
  guardReadHash: string | null;
  writes: WorkerWrite[];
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

test("race dua penulis: tulisan akhir utuh, update hilang terukur (bukan PASS produk)", async () => {
  const worker = findArtifact("tests/start-data/race-worker.mjs");
  const appNext = resolve(dirname(worker), "..", "..");
  const storeTs = join(appNext, "src", "core", "store.ts");
  const dir = mkdtempSync(join(tmpdir(), "start-data-race-"));
  const keyFile = join(dir, encodeURIComponent(KEY));
  const BASE = JSON.stringify({ items: 0, writer: "base", pad: "" });
  writeFileSync(keyFile, BASE, "utf8");
  const ready = join(dir, "b-ready");
  const resultA = join(dir, "result-a.json");
  const resultB = join(dir, "result-b.json");
  const env = (extra: Record<string, string>) => ({ ...process.env, RACE_DIR: dir, RACE_STORE_TS: storeTs, ...extra });
  const anak: ChildProcess[] = [];
  try {
    // B lebih dulu: ia menahan getItem 4000 ms setelah membaca acuan.
    const childB = spawn(process.execPath, ["--no-warnings", worker], {
      env: env({ RACE_WRITER: "B", RACE_ITEMS: "2", RACE_HOLD_GET_MS: "4000", RACE_NO_LOCK: "1", RACE_READY_FILE: ready, RACE_RESULT_FILE: resultB }),
      stdio: ["ignore", "ignore", "pipe"],
    });
    anak.push(childB);
    await waitForFile(ready, 15000);
    // A baru berjalan setelah B dipastikan berada di jendela tahanan.
    const childA = spawn(process.execPath, ["--no-warnings", worker], {
      env: env({ RACE_WRITER: "A", RACE_ITEMS: "1", RACE_NO_LOCK: "1", RACE_RESULT_FILE: resultA }),
      stdio: ["ignore", "ignore", "pipe"],
    });
    anak.push(childA);
    const [exitA, exitB] = await Promise.all([exitOf(childA), exitOf(childB)]);
    assert.equal(exitA.code, 0, exitA.stderr);
    assert.equal(exitB.code, 0, exitB.stderr);
    const a = JSON.parse(readFileSync(resultA, "utf8")) as WorkerResult;
    const b = JSON.parse(readFileSync(resultB, "utf8")) as WorkerResult;
    const finalRaw = readFileSync(keyFile, "utf8");
    const finalHash = sha256(finalRaw);
    assert.equal(a.status, "ok");
    assert.equal(b.status, "ok");
    // Tidak robek: isi akhir persis salah satu payload utuh, bukan campuran.
    assert.ok(finalRaw === a.payload || finalRaw === b.payload, "tulisan akhir harus utuh milik salah satu penulis");
    // Jendela race benar-benar terjadi: B membaca acuan basi lalu menimpa A.
    assert.equal(b.guardReadHash, sha256(BASE), "B membaca acuan sebelum A menulis");
    assert.equal(b.writes.filter((w) => w.key === KEY).at(-1)?.atWriteHash, a.payloadHash, "saat B menulis, isi aktual sudah tulisan A");
    assert.equal(b.overwroteConcurrent, true, "B harus menimpa tulisan yang tidak dilihatnya");
    assert.equal(a.overwroteConcurrent, false);
    // Hasil: B menang, A hilang, meski keduanya melaporkan status "ok".
    assert.equal(finalHash, b.payloadHash, "penulis B menulis terakhir");
    assert.notEqual(finalHash, a.payloadHash, "tulisan A tertimpa");
    console.log(
      `[race] final=${(JSON.parse(finalRaw) as { writer: string }).writer} sha256=${finalHash.slice(0, 16)} ` +
        `lost=${a.writer} guardStale=${b.guardReadHash !== b.writes.filter((w) => w.key === KEY).at(-1)?.atWriteHash} ` +
        `statusA=${a.status} statusB=${b.status}`,
    );
  } finally {
    for (const k of anak) if (k.exitCode === null) k.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
