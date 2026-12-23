// O16 · sinkronisasi SATU proyek antarjendela (bagian domain murni).
//
// Prinsip:
// - Satu otoritas data per proyek (kepemilikan lewat lease + epoch), jendela lain pengikut.
// - Setiap perubahan adalah INTENT dengan ID operasi stabil (opId), revisi dasar, target
//   stabil (item/node/sheet/harga) dan perintah JSON yang deterministik.
// - Otoritas memberi REVISI monoton per commit; pengikut meng-ACK revisi yang sudah
//   diterapkan. Pesan yang hilang dapat dikirim ulang tanpa efek ganda (idempoten via opId
//   dan revisi).
// - Dua intent dari dasar yang sama: target terpisah digabung (rebase); target/harga
//   bertabrakan menjadi KONFLIK yang dilaporkan utuh (tidak pernah dibuang diam-diam).
// - Undo/redo adalah riwayat TUNGGAL milik otoritas, bukan tumpukan per jendela.
// - Harga HSD memakai target `price:<resourceId>` + klaim harga agar dua jendela tidak
//   saling menimpa harga sumber daya yang sama.
// - Jurnal berantai-checksum untuk pemulihan crash; entri robek (torn) di ujung dipotong,
//   kerusakan di tengah dilaporkan.
// - Autosave hanya oleh pemegang lease; revisi tersimpan tidak pernah melewati revisi
//   yang benar-benar ditulis.
//
// Berkas ini tidak menyentuh React, penyimpanan, jaringan, atau jam nyata: waktu selalu
// argumen agar uji balapan dapat diulang. Wiring aplikasi dikerjakan A12.
import type { Project } from "./types";

export const O16_PROTOCOL = 1 as const;
/** Batas aman pesan antarjendela (karakter JSON). */
export const O16_MAX_MESSAGE_CHARS = 8 * 1024 * 1024;
export const O16_MAX_TARGETS = 10000;
export const O16_MAX_PRICE_CLAIMS = 10000;
export const O16_MAX_LABEL = 300;
export const O16_MAX_ID = 128;
export const O16_MAX_TEXT = 4 * 1024 * 1024;
export const O16_MAX_JOURNAL_ENTRIES = 5000;
export const O16_LEASE_TTL_MS = 15000;
export const O16_ACK_RETRY_MS = 2000;
export const O16_AUTOSAVE_MIN_MS = 1000;
export const O16_MAX_HISTORY = 60;
export const O16_MAX_APPLIED = 200;
export const O16_MAX_CONFLICTS = 50;
export const O16_MAX_DELTA = 200;
export const O16_HISTORY_TARGET = "@history";
export const O16_HSD_COMMAND = "hsd/apply";

// ---------- JSON aman & kanonik ----------

export type O16Json = null | boolean | number | string | O16Json[] | { [key: string]: O16Json };

const O16_DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** JSON murni: objek/daftar/teks/angka hingga/boolean/null, tanpa kunci berbahaya. */
export function isO16Json(v: unknown, depth = 0): v is O16Json {
  if (depth > 64) return false;
  if (v === null || typeof v === "boolean" || typeof v === "string") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) {
    // Lubang array bukan JSON: `every` melewatinya dan JSON.stringify diam-diam
    // mengubahnya menjadi null. Tolak agar isi pesan tidak berubah saat dikirim.
    for (let i = 0; i < v.length; i++) {
      if (!(i in v)) return false;
      if (!isO16Json(v[i], depth + 1)) return false;
    }
    return true;
  }
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const proto = Object.getPrototypeOf(o);
    // Hanya objek JSON biasa: Date/Map/kelas lain akan diserialisasi berbeda
    // dari bentuk yang divalidasi di sini.
    if (proto !== Object.prototype && proto !== null) return false;
    for (const k of Object.keys(o)) {
      if (O16_DANGEROUS_KEYS.has(k)) return false;
      if (!isO16Json(o[k], depth + 1)) return false;
    }
    return true;
  }
  return false;
}

/** Serialisasi kanonik (kunci objek terurut) untuk checksum yang stabil. */
export function o16CanonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map((x) => o16CanonicalJson(x)).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${o16CanonicalJson(o[k])}`)
    .join(",")}}`;
}

/** FNV-1a 32-bit heksadesimal 8 digit. Bukan kriptografi, hanya deteksi korupsi/robek. */
export function o16Checksum(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const o16IsRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const o16Str = (v: unknown): string => (typeof v === "string" ? v : "");
const o16NonEmpty = (v: unknown, max = O16_MAX_ID): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const o16Int = (v: unknown, min = 0): v is number => typeof v === "number" && Number.isInteger(v) && v >= min;

// ---------- ID stabil ----------

const O16_WINDOW_RE = /^[A-Za-z0-9._-]{1,128}$/;

/** ID jendela stabil (mis. dari sesi shell): huruf/angka/titik/garis. */
export function isO16WindowId(v: unknown): v is string {
  return typeof v === "string" && O16_WINDOW_RE.test(v);
}

/**
 * ID operasi stabil: `O16:<windowId>:<stempel36>:<urut36>`.
 * `stamp` mencegah tabrakan setelah jendela ditutup/dibuka ulang (outbox lama
 * dipertahankan dengan opId yang sama; operasi baru memakai stempel baru).
 */
export function o16OpId(windowId: string, stamp: number, seq: number): string {
  // Nilai tak hingga/NaN tidak boleh menjadi bagian "NaN" yang tidak dapat
  // di-parse; perlakukan sebagai 0 seperti cap waktu yang belum tersedia.
  const s = Number.isFinite(stamp) ? Math.max(0, Math.trunc(stamp)) : 0;
  const n = Number.isFinite(seq) ? Math.max(0, Math.trunc(seq)) : 0;
  return `O16:${windowId}:${s.toString(36)}:${n.toString(36)}`;
}

export function parseO16OpId(id: string): { windowId: string; stamp: number; seq: number } | null {
  const m = /^O16:([A-Za-z0-9._-]{1,128}):([0-9a-z]+):([0-9a-z]+)$/.exec(id);
  if (!m) return null;
  const stamp = parseInt(m[2], 36);
  const seq = parseInt(m[3], 36);
  if (!Number.isFinite(stamp) || !Number.isFinite(seq)) return null;
  return { windowId: m[1], stamp, seq };
}

export type O16TargetKind = "item" | "node" | "sheet" | "price" | "meta" | "history";

/** Target stabil ber-namespace agar ID item/node/harga tidak saling bertabrakan. */
export function o16Target(kind: O16TargetKind, id = ""): string {
  return kind === "history" ? O16_HISTORY_TARGET : `${kind}:${id}`;
}

export function parseO16Target(t: string): { kind: string; id: string } | null {
  if (t === O16_HISTORY_TARGET) return { kind: "history", id: "" };
  const i = t.indexOf(":");
  if (i <= 0 || i === t.length - 1) return null;
  return { kind: t.slice(0, i), id: t.slice(i + 1) };
}

// ---------- perintah & intent ----------

export interface O16Command {
  type: string;
  payload: O16Json;
}

export type O16IntentKind = "edit" | "hsd" | "undo" | "redo";

export interface O16PriceClaim {
  resourceId: string;
  /** Harga yang diusulkan.
   * @minimum 0 */
  after: number;
  before?: number | null;
}

export interface O16Intent {
  protocol: 1;
  kind: "intent";
  projectId: string;
  windowId: string;
  opId: string;
  baseRevision: number;
  intent: O16IntentKind;
  label: string;
  targets: string[];
  priceClaims?: O16PriceClaim[];
  command?: O16Command;
  at: number;
}

export function validateO16Command(v: unknown): string[] {
  const out: string[] = [];
  if (!o16IsRecord(v)) return ["perintah bukan objek"];
  if (!o16NonEmpty(v.type, 200)) out.push("perintah tanpa type");
  else if (!/^[A-Za-z][A-Za-z0-9/_.-]*$/.test(v.type as string)) out.push(`type perintah "${String(v.type)}" tidak sah`);
  if (!("payload" in v)) out.push("perintah tanpa payload");
  else if (!isO16Json(v.payload)) out.push("payload perintah bukan JSON aman");
  return out;
}

export function validateO16Intent(v: unknown): string[] {
  const out: string[] = [];
  if (!o16IsRecord(v)) return ["intent bukan objek"];
  if (v.protocol !== O16_PROTOCOL) out.push(`protokol ${String(v.protocol)} tidak dikenal`);
  if (v.kind !== "intent") out.push("kind bukan intent");
  if (!o16NonEmpty(v.projectId)) out.push("projectId kosong");
  if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
  if (!o16NonEmpty(v.opId, 300)) out.push("opId kosong");
  else {
    const parsed = parseO16OpId(v.opId as string);
    if (!parsed) out.push("opId tidak berformat O16");
    // opId adalah identitas penulis: jendela lain tidak boleh memakai prefix
    // jendela ini (dedup/outbox akan salah pemilik).
    else if (isO16WindowId(v.windowId) && parsed.windowId !== v.windowId) out.push("opId bukan milik windowId");
  }
  if (!o16Int(v.baseRevision)) out.push("baseRevision bukan bilangan bulat ≥ 0");
  if (v.intent !== "edit" && v.intent !== "hsd" && v.intent !== "undo" && v.intent !== "redo") out.push("jenis intent tidak dikenal");
  if (typeof v.label !== "string" || v.label.length > O16_MAX_LABEL) out.push("label tidak sah");
  if (!Array.isArray(v.targets) || !v.targets.length) out.push("targets kosong");
  else {
    if (v.targets.length > O16_MAX_TARGETS) out.push(`targets melebihi ${O16_MAX_TARGETS}`);
    const seen = new Set<string>();
    for (const [i, t] of v.targets.entries()) {
      if (typeof t !== "string" || !t || t.length > 300) out.push(`target ke-${i + 1} tidak sah`);
      else if (seen.has(t)) out.push(`target ganda "${t}"`);
      else seen.add(t);
    }
  }
  if (v.priceClaims !== undefined) {
    if (!Array.isArray(v.priceClaims)) out.push("priceClaims bukan daftar");
    else {
      if (v.priceClaims.length > O16_MAX_PRICE_CLAIMS) out.push(`priceClaims melebihi ${O16_MAX_PRICE_CLAIMS}`);
      const seen = new Set<string>();
      for (const [i, c] of v.priceClaims.entries()) {
        if (!o16IsRecord(c)) { out.push(`klaim harga ke-${i + 1} bukan objek`); continue; }
        if (!o16NonEmpty(c.resourceId)) out.push(`klaim harga ke-${i + 1} tanpa resourceId`);
        else if (seen.has(c.resourceId)) out.push(`klaim harga ganda "${c.resourceId}"`);
        else seen.add(c.resourceId);
        if (typeof c.after !== "number" || !Number.isFinite(c.after) || c.after < 0) out.push(`harga klaim ke-${i + 1} tidak sah`);
        if (c.before !== undefined && c.before !== null && (typeof c.before !== "number" || !Number.isFinite(c.before) || c.before < 0))
          out.push(`harga sebelum klaim ke-${i + 1} tidak sah`);
      }
    }
  }
  if (v.intent === "edit" || v.intent === "hsd") {
    if (v.command === undefined) out.push("intent edit/hsd wajib membawa command");
    else out.push(...validateO16Command(v.command).map((e) => `command: ${e}`));
  } else {
    if (v.command !== undefined) out.push("intent undo/redo tidak boleh membawa command");
    if (v.priceClaims !== undefined) out.push("intent undo/redo tidak boleh membawa priceClaims");
  }
  if (typeof v.at !== "number" || !Number.isFinite(v.at) || v.at < 0) out.push("at tidak sah");
  return out;
}

export function uniqueO16Targets(targets: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of targets) {
    if (typeof t !== "string" || !t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

export function claimsRecord(claims: readonly O16PriceClaim[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of claims ?? []) out[c.resourceId] = c.after;
  return out;
}

// ---------- pesan ----------

export interface O16Commit {
  protocol: 1;
  kind: "commit";
  projectId: string;
  authorityId: string;
  epoch: number;
  revision: number;
  baseRevision: number;
  opId: string;
  windowId: string;
  intent: O16IntentKind;
  label: string;
  targets: string[];
  command?: O16Command;
  /** Revisi operasi yang dibatalkan (khusus intent undo). */
  undoTarget?: number;
  at: number;
}

export interface O16Ack {
  protocol: 1;
  kind: "ack";
  projectId: string;
  windowId: string;
  authorityId: string;
  epoch: number;
  revision: number;
  opId?: string;
  at: number;
}

export interface O16PriceConflict {
  resourceId: string;
  incoming: number;
  current: number;
  opId: string;
  windowId: string;
  revision: number;
}

export interface O16Conflict {
  projectId: string;
  opId: string;
  windowId: string;
  code: O16RejectCode;
  reason: string;
  currentRevision: number;
  overlapping: string[];
  priceConflicts: O16PriceConflict[];
  incoming: O16Intent;
  at: number;
}

export type O16RejectCode =
  | "CONFLICT"
  | "STALE"
  | "DUPLICATE"
  | "INVALID"
  | "NO_HISTORY"
  | "NO_CHANGE"
  | "NOT_AUTHORITY"
  | "UNKNOWN_COMMAND"
  | "REDUCER_FAILED"
  | "LEADER_CHANGED";

const O16_REJECT_CODES = new Set<O16RejectCode>([
  "CONFLICT", "STALE", "DUPLICATE", "INVALID", "NO_HISTORY", "NO_CHANGE",
  "NOT_AUTHORITY", "UNKNOWN_COMMAND", "REDUCER_FAILED", "LEADER_CHANGED",
]);

export interface O16Reject {
  protocol: 1;
  kind: "reject";
  projectId: string;
  authorityId: string;
  windowId: string;
  opId: string;
  revision: number;
  code: O16RejectCode;
  reason: string;
  conflict?: O16Conflict;
  at: number;
}

export interface O16Hello {
  protocol: 1;
  kind: "hello";
  projectId: string;
  windowId: string;
  lastRevision: number;
  lastEpoch?: number;
  at: number;
}

export interface O16Welcome {
  protocol: 1;
  kind: "welcome";
  projectId: string;
  authorityId: string;
  epoch: number;
  revision: number;
  /** Bila diisi, hanya jendela ini yang memproses. */
  targetWindowId?: string;
  at: number;
}

export interface O16SyncRequest {
  protocol: 1;
  kind: "sync-request";
  projectId: string;
  windowId: string;
  lastRevision: number;
  lastEpoch?: number;
  reason?: string;
  at: number;
}

export interface O16StateSnapshot {
  project: Project;
  revision: number;
}

export interface O16State {
  protocol: 1;
  kind: "state";
  projectId: string;
  authorityId: string;
  epoch: number;
  revision: number;
  mode: "snapshot" | "delta";
  snapshot?: O16StateSnapshot;
  commits?: O16Commit[];
  reason?: string;
  /** Bila diisi, hanya jendela ini yang memproses. */
  targetWindowId?: string;
  at: number;
}

export interface O16Bye {
  protocol: 1;
  kind: "bye";
  projectId: string;
  windowId: string;
  lastRevision: number;
  pending: number;
  at: number;
}

export interface O16LeaseMessage {
  protocol: 1;
  kind: "lease";
  projectId: string;
  holder: string;
  epoch: number;
  expiresAt: number;
  at: number;
}

export interface O16Ping {
  protocol: 1;
  kind: "ping";
  projectId: string;
  windowId: string;
  at: number;
}

export type O16Message =
  | O16Intent
  | O16Commit
  | O16Ack
  | O16Reject
  | O16Hello
  | O16Welcome
  | O16SyncRequest
  | O16State
  | O16Bye
  | O16LeaseMessage
  | O16Ping;

export function validateO16Message(v: unknown): string[] {
  const out: string[] = [];
  if (!o16IsRecord(v)) return ["pesan bukan objek"];
  if (v.protocol !== O16_PROTOCOL) out.push(`protokol ${String(v.protocol)} tidak dikenal`);
  if (!o16NonEmpty(v.projectId)) out.push("projectId kosong");
  const kind = v.kind;
  if (kind === "intent") return [...out, ...validateO16Intent(v)];
  if (typeof v.at !== "number" || !Number.isFinite(v.at) || v.at < 0) out.push("at tidak sah");
  switch (kind) {
    case "commit": {
      if (!isO16WindowId(v.authorityId)) out.push("authorityId tidak sah");
      if (!o16Int(v.epoch)) out.push("epoch tidak sah");
      if (!o16Int(v.revision, 1)) out.push("revision tidak sah");
      if (!o16Int(v.baseRevision)) out.push("baseRevision tidak sah");
      const parsedOp = o16NonEmpty(v.opId, 300) ? parseO16OpId(v.opId as string) : null;
      if (!parsedOp) out.push("opId tidak sah");
      if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
      else if (parsedOp && parsedOp.windowId !== v.windowId) out.push("opId bukan milik windowId");
      if (v.intent !== "edit" && v.intent !== "hsd" && v.intent !== "undo" && v.intent !== "redo") out.push("jenis intent tidak dikenal");
      if (typeof v.label !== "string" || v.label.length > O16_MAX_LABEL) out.push("label tidak sah");
      if (!Array.isArray(v.targets) || !v.targets.every((t) => typeof t === "string")) out.push("targets tidak sah");
      else if (new Set(v.targets).size !== v.targets.length) out.push("targets ganda");
      if (v.command !== undefined) out.push(...validateO16Command(v.command).map((e) => `command: ${e}`));
      if (v.undoTarget !== undefined && !o16Int(v.undoTarget, 1)) out.push("undoTarget tidak sah");
      if ((v.intent === "edit" || v.intent === "hsd") && v.command === undefined) out.push("commit edit/hsd tanpa command");
      if (v.intent === "undo" && v.undoTarget === undefined) out.push("commit undo tanpa undoTarget");
      break;
    }
    case "ack": {
      if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
      if (!isO16WindowId(v.authorityId)) out.push("authorityId tidak sah");
      if (!o16Int(v.epoch)) out.push("epoch tidak sah");
      if (!o16Int(v.revision)) out.push("revision tidak sah");
      if (v.opId !== undefined && (!o16NonEmpty(v.opId, 300) || !parseO16OpId(v.opId as string))) out.push("opId tidak sah");
      break;
    }
    case "reject": {
      if (!isO16WindowId(v.authorityId)) out.push("authorityId tidak sah");
      if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
      if (!o16NonEmpty(v.opId, 300) || !parseO16OpId(v.opId as string)) out.push("opId tidak sah");
      if (!o16Int(v.revision)) out.push("revision tidak sah");
      if (typeof v.reason !== "string") out.push("reason tidak sah");
      if (!O16_REJECT_CODES.has(v.code as O16RejectCode)) out.push("code tidak sah");
      if (v.conflict !== undefined && !o16IsRecord(v.conflict)) out.push("conflict tidak sah");
      break;
    }
    case "hello":
    case "ping": {
      if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
      if (kind === "hello") {
        if (!o16Int(v.lastRevision)) out.push("lastRevision tidak sah");
        if (v.lastEpoch !== undefined && !o16Int(v.lastEpoch)) out.push("lastEpoch tidak sah");
      }
      break;
    }
    case "sync-request": {
      if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
      if (!o16Int(v.lastRevision)) out.push("lastRevision tidak sah");
      if (v.lastEpoch !== undefined && !o16Int(v.lastEpoch)) out.push("lastEpoch tidak sah");
      break;
    }
    case "welcome": {
      if (!isO16WindowId(v.authorityId)) out.push("authorityId tidak sah");
      if (!o16Int(v.epoch)) out.push("epoch tidak sah");
      if (!o16Int(v.revision)) out.push("revision tidak sah");
      if (v.targetWindowId !== undefined && !isO16WindowId(v.targetWindowId)) out.push("targetWindowId tidak sah");
      break;
    }
    case "state": {
      if (!isO16WindowId(v.authorityId)) out.push("authorityId tidak sah");
      if (!o16Int(v.epoch)) out.push("epoch tidak sah");
      if (!o16Int(v.revision)) out.push("revision tidak sah");
      if (v.targetWindowId !== undefined && !isO16WindowId(v.targetWindowId)) out.push("targetWindowId tidak sah");
      if (v.mode === "snapshot") {
        if (!o16IsRecord(v.snapshot) || !o16IsRecord(v.snapshot.project) || !Array.isArray((v.snapshot.project as Record<string, unknown>).items))
          out.push("snapshot proyek tidak sah");
        else if (!o16Int(v.snapshot.revision)) out.push("snapshot revision tidak sah");
        else if (o16Int(v.revision) && v.snapshot.revision > v.revision)
          out.push("snapshot revision melebihi revision otoritas");
        else {
          const snapId = (v.snapshot.project as Record<string, unknown>).id;
          // Bentuk minimal tanpa id tetap diterima aturan lama; id yang ADA
          // wajib menunjuk proyek yang sama (bukan data proyek lain).
          if (typeof snapId === "string" && snapId !== v.projectId) out.push("snapshot proyek bukan milik projectId");
        }
      } else if (v.mode === "delta") {
        if (!Array.isArray(v.commits)) out.push("commits bukan daftar");
        else v.commits.forEach((c, i) => {
          for (const e of validateO16Message(c)) out.push(`commits[${i}]: ${e}`);
          if (o16IsRecord(c) && c.projectId !== v.projectId) out.push(`commits[${i}]: projectId tidak cocok dengan state`);
        });
      } else out.push("mode state tidak dikenal");
      break;
    }
    case "bye": {
      if (!isO16WindowId(v.windowId)) out.push("windowId tidak sah");
      if (!o16Int(v.lastRevision)) out.push("lastRevision tidak sah");
      if (!o16Int(v.pending)) out.push("pending tidak sah");
      break;
    }
    case "lease": {
      if (!isO16WindowId(v.holder)) out.push("holder tidak sah");
      if (!o16Int(v.epoch)) out.push("epoch tidak sah");
      if (!o16Int(v.expiresAt)) out.push("expiresAt tidak sah");
      break;
    }
    default:
      out.push(`jenis pesan "${String(kind)}" tidak dikenal`);
  }
  return out;
}

export function parseO16Message(text: string): { ok: true; message: O16Message } | { ok: false; error: string } {
  if (typeof text !== "string") return { ok: false, error: "Pesan bukan teks" };
  if (text.length > O16_MAX_MESSAGE_CHARS) return { ok: false, error: `Pesan melebihi batas ${O16_MAX_MESSAGE_CHARS} karakter` };
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, error: "Pesan bukan JSON sah" };
  }
  const errors = validateO16Message(raw);
  if (errors.length) return { ok: false, error: errors.join("; ") };
  return { ok: true, message: raw as O16Message };
}

// ---------- jurnal (rantai checksum) ----------

export interface O16JournalEntry {
  protocol: 1;
  seq: number;
  revision: number;
  opId: string;
  windowId: string;
  at: number;
  intent: O16IntentKind;
  label: string;
  targets: string[];
  command?: O16Command;
  priceClaims?: O16PriceClaim[];
  undoTarget?: number;
  prevChecksum: string;
  checksum: string;
}

export type O16JournalEntryInput = Omit<O16JournalEntry, "protocol" | "prevChecksum" | "checksum">;

/** Isi yang dicakup checksum (tanpa checksum itu sendiri). */
function journalChecksumBody(e: Omit<O16JournalEntry, "checksum">): Record<string, unknown> {
  return {
    protocol: e.protocol,
    seq: e.seq,
    revision: e.revision,
    opId: e.opId,
    windowId: e.windowId,
    at: e.at,
    intent: e.intent,
    label: e.label,
    targets: e.targets,
    command: e.command ?? null,
    priceClaims: e.priceClaims ?? null,
    undoTarget: e.undoTarget ?? null,
    prevChecksum: e.prevChecksum,
  };
}

export function appendJournalEntry(entries: readonly O16JournalEntry[], input: O16JournalEntryInput): O16JournalEntry {
  const prev = entries[entries.length - 1];
  const body = {
    protocol: O16_PROTOCOL,
    ...input,
    prevChecksum: prev?.checksum ?? "",
  } as Omit<O16JournalEntry, "checksum">;
  return { ...body, checksum: o16Checksum(o16CanonicalJson(journalChecksumBody(body))) };
}

export interface O16JournalVerify {
  ok: boolean;
  /** Jumlah entri awal yang sah. */
  valid: number;
  errors: string[];
  /** Entri terakhir tampak robek (crash saat menulis), bukan rusak di tengah. */
  tailTorn: boolean;
}

export function verifyJournal(entries: readonly unknown[]): O16JournalVerify {
  const errors: string[] = [];
  let valid = 0;
  let tailTorn = false;
  let prev: O16JournalEntry | null = null;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    // `torn` hanya untuk kegagalan yang benar-benar menandakan tulisan terpotong
    // (checksum). Galat semantik pada entri terakhir (mis. celah revisi) bukan
    // bukti robek: entri itu harus dipertahankan untuk tinjauan, bukan dibuang.
    const bad = (why: string, torn = false) => {
      errors.push(`entri ke-${i + 1}: ${why}`);
      tailTorn = torn && i === entries.length - 1;
      return { ok: false, valid, errors, tailTorn };
    };
    if (!o16IsRecord(e)) return bad("bukan objek");
    if (e.protocol !== O16_PROTOCOL) return bad(`protokol ${String(e.protocol)} tidak dikenal`);
    if (!o16Int(e.seq)) return bad("seq tidak sah");
    if (!o16Int(e.revision, 1)) return bad("revision tidak sah");
    const opId = o16NonEmpty(e.opId, 300) ? parseO16OpId(e.opId) : null;
    if (!opId) return bad("opId tidak sah");
    if (!isO16WindowId(e.windowId)) return bad("windowId tidak sah");
    if (opId.windowId !== e.windowId) return bad("opId bukan milik windowId");
    if (typeof e.at !== "number" || !Number.isFinite(e.at) || e.at < 0) return bad("at tidak sah");
    if (e.intent !== "edit" && e.intent !== "hsd" && e.intent !== "undo" && e.intent !== "redo") return bad("jenis intent tidak dikenal");
    if (typeof e.label !== "string") return bad("label tidak sah");
    if (!Array.isArray(e.targets) || !e.targets.every((t) => typeof t === "string")) return bad("targets tidak sah");
    if (e.command !== undefined) {
      const ce = validateO16Command(e.command);
      if (ce.length) return bad(`command: ${ce.join("; ")}`);
    }
    if (e.priceClaims !== undefined) {
      if (!Array.isArray(e.priceClaims)) return bad("priceClaims bukan daftar");
      for (const c of e.priceClaims as unknown[]) {
        if (!o16IsRecord(c) || !o16NonEmpty(c.resourceId) || typeof c.after !== "number" || !Number.isFinite(c.after) || c.after < 0)
          return bad("priceClaims tidak sah");
      }
    }
    if (e.undoTarget !== undefined && !o16Int(e.undoTarget, 1)) return bad("undoTarget tidak sah");
    if (typeof e.prevChecksum !== "string" || typeof e.checksum !== "string") return bad("checksum tidak sah", true);
    if (prev) {
      if (e.seq !== prev.seq + 1) return bad(`seq ${String(e.seq)} tidak berurutan setelah ${prev.seq}`);
      if (e.revision !== prev.revision + 1) return bad(`revision ${String(e.revision)} tidak berurutan setelah ${prev.revision}`);
      if (e.prevChecksum !== prev.checksum) return bad("rantai checksum terputus (prevChecksum tidak cocok)");
    }
    const body = { ...(e as unknown as Omit<O16JournalEntry, "checksum">) };
    const expect = o16Checksum(o16CanonicalJson(journalChecksumBody(body)));
    if (expect !== e.checksum) return bad("checksum tidak cocok (isi berubah/robek)", true);
    prev = e as unknown as O16JournalEntry;
    valid = i + 1;
  }
  return { ok: valid === entries.length, valid, errors, tailTorn };
}

// ---------- ACK ----------

/** Peta jendela → revisi tertinggi yang sudah diterapkan & di-ACK. */
export type O16AckTable = Record<string, number>;

export function createAckTable(windows: readonly string[], revision: number): O16AckTable {
  const out: O16AckTable = {};
  for (const w of windows) out[w] = revision;
  return out;
}

/** ACK monoton: revisi lama tidak pernah menurunkan ACK. */
export function recordAck(t: O16AckTable, windowId: string, revision: number): O16AckTable {
  // Revisi adalah nomor commit bulat: 1,5 bukan revisi yang pernah ada dan akan
  // membuat perbandingan ACK menyesatkan.
  if (!Number.isInteger(revision) || revision < 0) return t;
  if (revision <= (t[windowId] ?? -1)) return t;
  return { ...t, [windowId]: revision };
}

export function ackedAt(t: O16AckTable, windowId: string): number {
  return t[windowId] ?? -1;
}

export function unackedWindows(t: O16AckTable, windows: readonly string[], revision: number): string[] {
  return windows.filter((w) => ackedAt(t, w) < revision);
}

export function allAcked(t: O16AckTable, windows: readonly string[], revision: number): boolean {
  return unackedWindows(t, windows, revision).length === 0;
}

export function forgetAckWindow(t: O16AckTable, windowId: string): O16AckTable {
  if (!(windowId in t)) return t;
  const out = { ...t };
  delete out[windowId];
  return out;
}

// ---------- lease otoritas ----------

export interface O16Lease {
  holder: string;
  epoch: number;
  expiresAt: number;
}

export function leaseValid(l: O16Lease | null | undefined, now: number): l is O16Lease {
  return (
    !!l &&
    typeof l.holder === "string" &&
    l.holder.length > 0 &&
    Number.isInteger(l.epoch) &&
    l.epoch >= 0 &&
    Number.isFinite(l.expiresAt) &&
    l.expiresAt > now
  );
}

/** Klaim baru selalu menaikkan epoch (mencegah pemimpin lama diterima kembali). */
export function leaseClaim(cur: O16Lease | null | undefined, claimant: string, now: number, ttl = O16_LEASE_TTL_MS): O16Lease {
  // Epoch rusak (NaN/negatif) tidak boleh membuat epoch baru NaN. Epoch pecahan
  // (mis. 5.5 dari catatan lama) dibulatkan KE BAWAH, bukan dianggap 0: klaim
  // baru wajib lebih tinggi dari epoch yang sudah pernah beredar.
  const lama =
    cur && typeof cur.epoch === "number" && Number.isFinite(cur.epoch) && cur.epoch >= 0
      ? Math.trunc(cur.epoch)
      : 0;
  const epoch = lama + 1;
  return { holder: claimant, epoch, expiresAt: now + ttl };
}

export function leaseRenew(cur: O16Lease | null | undefined, holder: string, now: number, ttl = O16_LEASE_TTL_MS): O16Lease | null {
  if (!cur || cur.holder !== holder) return null;
  return { ...cur, expiresAt: now + ttl };
}

/** True bila ada pemegang sah lain: jendela ini harus menyerah (demote). */
export function leaseShouldYield(l: O16Lease | null | undefined, self: string, now: number): boolean {
  return leaseValid(l, now) && l.holder !== self;
}

// ---------- konflik ----------

export interface O16AppliedOp {
  opId: string;
  windowId: string;
  revision: number;
  intent: O16IntentKind;
  targets: readonly string[];
  priceClaims: Readonly<Record<string, number>>;
}

export interface O16SeenOp {
  revision: number;
  outcome: "commit" | "reject";
}

export type O16IntentDecision =
  | { decision: "apply"; rebased: boolean; overlapping: string[] }
  | { decision: "duplicate"; revision: number | null }
  | { decision: "no-change"; reason: string }
  | {
      decision: "conflict";
      code: "CONFLICT" | "STALE";
      reason: string;
      overlapping: string[];
      priceConflicts: O16PriceConflict[];
    };

export interface O16ClassifyInput {
  intent: O16Intent;
  currentRevision: number;
  currentPrices: Readonly<Record<string, number>>;
  seen: ReadonlyMap<string, O16SeenOp>;
  applied: readonly O16AppliedOp[];
}

/**
 * Klasifikasi intent terhadap keadaan otoritas SAAT INI.
 * - opId yang pernah diproses = duplikat (kiriman ulang tidak berefek ganda).
 * - revisi dasar dari masa depan = STALE.
 * - target bertabrakan atau harga sumber daya sama berbeda = KONFLIK.
 * - target terpisah = boleh diterapkan sebagai rebase di atas revisi terkini.
 */
export function classifyIntent(input: O16ClassifyInput): O16IntentDecision {
  const { intent, currentRevision, currentPrices, seen, applied } = input;
  const dup = seen.get(intent.opId);
  if (dup) return { decision: "duplicate", revision: dup.outcome === "commit" ? dup.revision : null };
  if (intent.baseRevision > currentRevision)
    return { decision: "conflict", code: "STALE", reason: `Revisi dasar ${intent.baseRevision} melebihi revisi otoritas ${currentRevision}`, overlapping: [], priceConflicts: [] };
  // Undo/redo bergantung pada riwayat terkini: dasar basi berarti riwayat sudah
  // berubah, jadi jangan pernah membatalkan operasi yang salah.
  if ((intent.intent === "undo" || intent.intent === "redo") && intent.baseRevision !== currentRevision)
    return {
      decision: "conflict",
      code: "STALE",
      reason: `Riwayat berubah sejak revisi ${intent.baseRevision} (otoritas di ${currentRevision}) — muat ulang sebelum ${intent.intent === "undo" ? "urungkan" : "ulangi"}`,
      overlapping: [O16_HISTORY_TARGET],
      priceConflicts: [],
    };
  const relevant = applied.filter((a) => a.revision > intent.baseRevision);
  const targetSet = new Set(intent.targets);
  const overlapping = uniqueO16Targets(relevant.flatMap((a) => a.targets.filter((t) => targetSet.has(t))));
  const priceConflicts: O16PriceConflict[] = [];
  for (const claim of intent.priceClaims ?? []) {
    // Nilai "sekarang" adalah klaim pada REVISI TERTINGGI, bukan entri terakhir
    // di array: daftar applied boleh datang tidak urut setelah penggabungan.
    let latest: O16AppliedOp | null = null;
    for (const a of relevant) {
      if (a.priceClaims[claim.resourceId] === undefined) continue;
      if (!latest || a.revision >= latest.revision) latest = a;
    }
    if (!latest) continue;
    const cur = latest.priceClaims[claim.resourceId];
    if (cur === undefined) continue;
    if (cur !== claim.after) {
      priceConflicts.push({ resourceId: claim.resourceId, incoming: claim.after, current: cur, opId: latest.opId, windowId: latest.windowId, revision: latest.revision });
    }
  }
  if (priceConflicts.length) {
    const first = priceConflicts[0];
    return {
      decision: "conflict",
      code: "CONFLICT",
      reason: `Harga ${first.resourceId} sudah diubah menjadi ${first.current} oleh jendela ${first.windowId} pada revisi ${first.revision} (diusulkan ${first.incoming})`,
      overlapping,
      priceConflicts,
    };
  }
  // HSD yang seluruh harganya sudah sama = tidak ada perubahan (bukan konflik).
  if (intent.intent === "hsd" && (intent.priceClaims?.length ?? 0) > 0 && intent.priceClaims!.every((c) => currentPrices[c.resourceId] === c.after))
    return { decision: "no-change", reason: "Semua harga HSD sudah bernilai sama dengan yang diusulkan" };
  if (intent.baseRevision < currentRevision && overlapping.length) {
    return {
      decision: "conflict",
      code: "CONFLICT",
      reason: `Target yang sama diubah jendela lain sejak revisi ${intent.baseRevision}: ${overlapping.slice(0, 5).join(", ")}${overlapping.length > 5 ? " …" : ""}`,
      overlapping,
      priceConflicts: [],
    };
  }
  return { decision: "apply", rebased: intent.baseRevision < currentRevision, overlapping };
}

export function appliedOpOf(intent: O16Intent, revision: number): O16AppliedOp {
  return {
    opId: intent.opId,
    windowId: intent.windowId,
    revision,
    intent: intent.intent,
    targets: [...intent.targets],
    priceClaims: claimsRecord(intent.priceClaims),
  };
}

// ---------- sinkronisasi ulang ----------

export interface O16SyncPlanInput {
  clientEpoch?: number;
  clientRevision: number;
  authorityEpoch: number;
  authorityRevision: number;
  /** Commit berurutan (boleh memuat revisi lama); dicari yang menutup rentang klien. */
  commits: readonly O16Commit[];
  maxDelta?: number;
}

export type O16SyncPlan =
  | { mode: "up-to-date" }
  | { mode: "delta"; commits: O16Commit[]; from: number; to: number }
  | { mode: "snapshot"; reason: string };

/**
 * Rencana pemulihan untuk jendela yang bergabung ulang.
 * Snapshot dipilih bila epoch berbeda, klien dari masa depan, ada celah revisi,
 * atau delta terlalu panjang. Delta hanya bila rantai revisi lengkap & bersambung.
 */
export function planSync(input: O16SyncPlanInput): O16SyncPlan {
  const { clientEpoch, clientRevision, authorityEpoch, authorityRevision, commits } = input;
  const maxDelta = input.maxDelta ?? O16_MAX_DELTA;
  if (!Number.isInteger(clientRevision) || clientRevision < 0) return { mode: "snapshot", reason: "Revisi klien tidak sah" };
  if (clientRevision > authorityRevision) return { mode: "snapshot", reason: `Klien (revisi ${clientRevision}) lebih maju dari otoritas (${authorityRevision})` };
  if (clientEpoch !== undefined && clientEpoch !== authorityEpoch)
    return { mode: "snapshot", reason: `Epoch klien ${clientEpoch} berbeda dari otoritas ${authorityEpoch}` };
  if (clientRevision === authorityRevision) return { mode: "up-to-date" };
  const need = authorityRevision - clientRevision;
  if (need > maxDelta) return { mode: "snapshot", reason: `Selisih ${need} revisi melebihi batas delta ${maxDelta}` };
  const byRev = new Map<number, O16Commit>();
  for (const c of commits) {
    if (c.revision <= clientRevision || c.revision > authorityRevision) continue;
    const prev = byRev.get(c.revision);
    // Dua commit berbeda pada revisi sama = cabang otoritas ganda; delta tidak
    // dapat dipilih tanpa menebak. Snapshot memuat keadaan otoritas yang sah.
    if (prev && prev.opId !== c.opId) {
      return { mode: "snapshot", reason: `Revisi ${c.revision} punya lebih dari satu commit (${prev.opId}, ${c.opId})` };
    }
    byRev.set(c.revision, c);
  }
  const out: O16Commit[] = [];
  for (let r = clientRevision + 1; r <= authorityRevision; r++) {
    const c = byRev.get(r);
    if (!c) return { mode: "snapshot", reason: `Commit revisi ${r} tidak tersedia untuk delta` };
    if (c.epoch !== authorityEpoch) return { mode: "snapshot", reason: `Commit revisi ${r} dari epoch ${c.epoch}, bukan ${authorityEpoch}` };
    out.push(c);
  }
  return { mode: "delta", commits: out, from: clientRevision + 1, to: authorityRevision };
}

// ---------- autosave tunggal ----------

export interface O16AutosaveInput {
  isAuthority: boolean;
  leaseHolder: string | null;
  self: string;
  now: number;
  currentRevision: number;
  savedRevision: number;
  inFlight: boolean;
  lastAttemptAt: number;
  minIntervalMs?: number;
  failures?: number;
  force?: boolean;
}

export interface O16AutosaveDecision {
  run: boolean;
  reason: string;
  waitMs?: number;
}

/**
 * Hanya pemegang lease yang menulis. Tidak ada tulisan tumpang tindih, tidak ada
 * tulisan bila tidak ada revisi baru, dan kegagalan berulang memberi backoff.
 */
export function decideAutosave(i: O16AutosaveInput): O16AutosaveDecision {
  const min = i.minIntervalMs ?? O16_AUTOSAVE_MIN_MS;
  if (!i.isAuthority || i.leaseHolder !== i.self) return { run: false, reason: "Bukan pemegang otoritas/lease" };
  if (i.inFlight) return { run: false, reason: "Penyimpanan sebelumnya masih berjalan" };
  // Jangan pernah menulis keadaan yang lebih lama di atas simpanan yang lebih baru.
  if (i.currentRevision < i.savedRevision) return { run: false, reason: "Revisi lokal lebih lama dari yang sudah tersimpan" };
  if (i.currentRevision === i.savedRevision) return { run: false, reason: "Tidak ada perubahan baru untuk disimpan" };
  const failures = Math.max(0, Math.trunc(i.failures ?? 0));
  const wait = min * Math.min(8, 2 ** Math.min(failures, 3));
  const since = i.now - i.lastAttemptAt;
  if (!i.force && Number.isFinite(i.lastAttemptAt) && since < wait)
    return { run: false, reason: `Menunggu jeda autosave (${Math.ceil(wait - since)} ms)`, waitMs: Math.ceil(wait - since) };
  return { run: true, reason: "Revisi baru siap disimpan" };
}

// ---------- util kecil ----------

export function intersectsO16(a: readonly string[], b: readonly string[]): string[] {
  const sb = new Set(b);
  return uniqueO16Targets(a.filter((x) => sb.has(x)));
}

export function maxO16Revision(...values: readonly (number | undefined)[]): number {
  let m = 0;
  for (const v of values) if (typeof v === "number" && Number.isFinite(v) && v > m) m = v;
  return m;
}
