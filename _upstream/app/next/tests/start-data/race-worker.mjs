// Worker uji race dua penulis, dipanggil oleh 01-race-dua-penulis.test.ts.
// Menjalankan src/core/store.ts ASLI di atas localStorage tiruan berbasis berkas.
// Jendela race dikendalikan: getItem membaca nilai, menahan (Atomics.wait), lalu
// mengembalikan nilai lama itu; penulis lain dapat menulis selama tahanan.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const dir = process.env.RACE_DIR;
const writer = process.env.RACE_WRITER ?? "?";
const holdMs = Number(process.env.RACE_HOLD_GET_MS ?? "0");
const readyFile = process.env.RACE_READY_FILE ?? "";
const readyAtHold = process.env.RACE_READY_AT_HOLD === "1";
const noLock = process.env.RACE_NO_LOCK === "1";
const lockMode = process.env.RACE_LOCK ?? "";
const flushMode = process.env.RACE_FLUSH ?? "sync";
const resultFile = process.env.RACE_RESULT_FILE ?? "";
const storeTs = process.env.RACE_STORE_TS ?? "";
const items = Number(process.env.RACE_ITEMS ?? "1");
if (!dir || !resultFile || !storeTs) {
  console.error("[race-worker] RACE_DIR/RACE_RESULT_FILE/RACE_STORE_TS wajib");
  process.exit(2);
}

const KEY = "tr.project.v1";
const hash = (s) => createHash("sha256").update(String(s), "utf8").digest("hex");
const fileOf = (k) => join(dir, encodeURIComponent(k));
const readKey = (k) => {
  try {
    return readFileSync(fileOf(k), "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
};
const writeKey = (k, v) => {
  const f = fileOf(k);
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, v, "utf8");
  renameSync(tmp, f); // atomik: pembaca tidak pernah melihat tulisan separuh
};
const removeKey = (k) => {
  try {
    unlinkSync(fileOf(k));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
};
const sleep = (ms) => {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

let holdArmed = false;
let holdDone = false;
let flushStarted = false;
let guardReadHash;
const writes = [];
const api = {
  get length() {
    try {
      return readdirSync(dir).filter((f) => !f.endsWith(".tmp")).length;
    } catch {
      return 0;
    }
  },
  key(i) {
    try {
      const names = readdirSync(dir).filter((f) => !f.endsWith(".tmp"));
      return names[i] === undefined ? null : decodeURIComponent(names[i]);
    } catch {
      return null;
    }
  },
  getItem(k) {
    const v = readKey(k);
    // Catat HANYA pembacaan guard pertama saat flush; baca-balik setelah tulis bukan guard.
    if (k === KEY && flushStarted && guardReadHash === undefined) {
      guardReadHash = v === null ? null : hash(v);
      if (holdArmed && holdMs > 0) {
        holdDone = true;
        if (readyFile && readyAtHold) writeFileSync(readyFile, writer, "utf8");
        sleep(holdMs); // nilai lama tetap dikembalikan: jendela race terbuka
      }
    }
    return v;
  },
  setItem(k, v) {
    const atWrite = readKey(k);
    writes.push({ key: k, atWriteHash: atWrite === null ? null : hash(atWrite), payloadHash: hash(v) });
    writeKey(k, String(v));
  },
  removeItem(k) {
    removeKey(k);
  },
};

globalThis.window = { addEventListener() {} };
globalThis.localStorage = api;
const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...a) => origSetInterval(...a).unref();

const { createStore } = await import(pathToFileURL(storeTs).href);
// Uji lintas PROSES: Web Locks Node hanya berlaku per proses, jadi sembunyikan agar
// kunci cadangan bakery localStorage (yang memang lintas proses di direktori ini) diuji.
if (lockMode === "local") Object.defineProperty(globalThis, "navigator", { configurable: true, value: {} });
const store = createStore({ items: 0, writer: "base", pad: "" }, KEY, undefined, noLock ? { lock: null } : {});
store.set({ items, writer, pad: "x".repeat(200) });
const payload = JSON.stringify(store.get());

if (readyFile && !readyAtHold) writeFileSync(readyFile, writer, "utf8");
holdArmed = holdMs > 0;
flushStarted = true;
if (flushMode === "locked") await store.flushLocked();
else store.flush();
flushStarted = false;
const status = store.persistState();
const finalValue = readKey(KEY);
const projectWrite = writes.filter((w) => w.key === KEY).at(-1);
const draftKey = status.conflict?.draftKey ?? null;
let draftLocal = null;
if (draftKey) {
  try {
    const rec = JSON.parse(readKey(draftKey));
    if (rec && typeof rec.local === "string") draftLocal = rec.local;
  } catch {
    /* draf tidak terbaca: dilaporkan null */
  }
}
writeFileSync(
  resultFile,
  JSON.stringify({
    writer,
    payload,
    payloadHash: hash(payload),
    status: status.status,
    error: status.error,
    conflictCause: status.conflict?.cause ?? null,
    conflictBase: status.conflict?.base ?? null,
    conflictRemoteHash: status.conflict?.remote == null ? null : hash(status.conflict.remote),
    draftKey,
    draftLocal,
    finalValueHash: finalValue === null ? null : hash(finalValue),
    guardReadHash: guardReadHash ?? null,
    writes,
    overwroteConcurrent:
      !!projectWrite &&
      projectWrite.atWriteHash !== null &&
      projectWrite.atWriteHash !== guardReadHash &&
      projectWrite.atWriteHash !== projectWrite.payloadHash,
  }),
  "utf8",
);
process.exit(0);
