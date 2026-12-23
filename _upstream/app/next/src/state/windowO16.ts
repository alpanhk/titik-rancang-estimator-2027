"use client";
// O16 (A5) · Mesin sinkronisasi SATU proyek antarjendela.
//
// - Otoritas tunggal per proyek: lease + epoch di `shared` (CAS). Jendela lain
//   pengikut; bila lease kedaluwarsa (pemimpin crash) salah satu mengklaim epoch baru.
// - Semua perubahan lewat INTENT ber-ID stabil. Otoritas memberi revisi monoton,
//   menyiarkan COMMIT, dan mencatat ACK tiap jendela (kirim ulang bila hilang).
// - Konflik target/harga dilaporkan utuh; intent yang ditolak DIPARKIR di outbox
//   (tidak dibuang diam-diam) agar pengguna dapat meninjau/mencoba ulang.
// - Undo/redo memakai riwayat tunggal otoritas, bukan tumpukan per jendela.
// - Jurnal berantai-checksum + snapshot autosave untuk pemulihan crash; entri
//   robek di ujung dipotong, entri yang tak dapat diputar ulang disimpan sebagai
//   `pending` dengan laporan, bukan dihapus.
// - Autosave hanya oleh pemegang lease dan hanya untuk revisi yang belum tersimpan.
//
// Wiring UI/desktop (A12) memakai API ekspor di bawah; modul ini tidak mengubah
// state/project.ts milik A1.
import { createStore, useStore } from "@/core/store";
import type { Project } from "@/domain/types";
import {
  appendJournalEntry,
  claimsRecord,
  classifyIntent,
  decideAutosave,
  forgetAckWindow,
  leaseRenew,
  leaseValid,
  maxO16Revision,
  o16CanonicalJson,
  o16OpId,
  parseO16OpId,
  planSync,
  recordAck,
  unackedWindows,
  validateO16Command,
  validateO16Message,
  verifyJournal,
  O16_ACK_RETRY_MS,
  O16_AUTOSAVE_MIN_MS,
  O16_HISTORY_TARGET,
  O16_LEASE_TTL_MS,
  O16_MAX_APPLIED,
  O16_MAX_CONFLICTS,
  O16_MAX_DELTA,
  O16_MAX_HISTORY,
  O16_MAX_JOURNAL_ENTRIES,
  O16_MAX_MESSAGE_CHARS,
  O16_PROTOCOL,
  type O16AckTable,
  type O16Ack,
  type O16AppliedOp,
  type O16AutosaveDecision,
  type O16Bye,
  type O16Command,
  type O16Commit,
  type O16Conflict,
  type O16Intent,
  type O16IntentKind,
  type O16JournalEntry,
  type O16Lease,
  type O16Message,
  type O16PriceClaim,
  type O16Reject,
  type O16RejectCode,
  type O16SeenOp,
  type O16State,
  type O16Welcome,
} from "@/domain/windowO16";
import { hsdReducer, planHsd, type O16HsdOptions } from "@/domain/windowO16hsd";

// ---------- port & kontrak integrasi ----------

/** Kanal pesan antarjendela (BroadcastChannel, event Tauri, hub uji). */
export interface O16Transport {
  send(message: O16Message): void;
  onMessage(fn: (message: O16Message) => void): () => void;
}

/** Catatan bersama proyek: pemegang lease. CAS harus atomik antarjendela. */
export interface O16SharedRecord {
  protocol: 1;
  projectId: string;
  lease: O16Lease;
}
export interface O16SharedStore {
  read(): O16SharedRecord | null;
  /** Tulis hanya bila isi masih `expected` (null = kosong). True bila berhasil. */
  cas(expected: O16SharedRecord | null, next: O16SharedRecord): boolean;
}

/** Jurnal otoritas: dasar proyek + entri commit berantai. */
export interface O16JournalRecord {
  protocol: 1;
  projectId: string;
  epoch: number;
  baseRevision: number;
  baseProject: Project;
  entries: O16JournalEntry[];
  /** opId → revisi commit (idempotensi tetap berlaku setelah pemadatan jurnal). */
  seen?: Record<string, number>;
  /** Entri yang belum dapat diputar ulang setelah crash (dipertahankan, tidak dibuang). */
  pending?: O16JournalEntry[];
}
export interface O16JournalAppendMeta {
  projectId: string;
  epoch: number;
  baseRevision: number;
}
export interface O16JournalStore {
  load(): O16JournalRecord | null;
  save(record: O16JournalRecord | null): void;
  /**
   * Opsional: tambahkan SATU entri tanpa menulis ulang dasar proyek.
   * True bila berhasil; false/absen → mesin menulis seluruh rekaman lewat save().
   */
  append?(entry: O16JournalEntry, meta: O16JournalAppendMeta): boolean;
}

/** Antrean lokal SATU jendela: belum dikonfirmasi + yang ditolak/diparkir. */
export interface O16OutboxRecord {
  pending: O16Intent[];
  parked: O16Intent[];
}
export interface O16OutboxStore {
  load(): O16OutboxRecord;
  save(record: O16OutboxRecord): void;
}

/** Port autosave tunggal (berkas .trnext.json / penyimpanan proyek). */
export interface O16AutosaveSnapshot {
  project: Project;
  revision: number;
  epoch: number;
  savedAt: number;
  sha256?: string;
}
export interface O16AutosaveInput {
  projectId: string;
  windowId: string;
  revision: number;
  epoch: number;
  project: Project;
}
export type O16AutosaveOutcome =
  | { ok: true; savedAt: number; sha256?: string }
  | { ok: false; error: string };
export interface O16AutosavePort {
  save(input: O16AutosaveInput): O16AutosaveOutcome;
  /** Snapshot terakhir yang benar-benar tertulis (untuk pemulihan). */
  load?(): O16AutosaveSnapshot | null;
}

export interface O16ReducerContext {
  projectId: string;
  revision: number;
  opId: string;
  windowId: string;
}
export interface O16ReducerResult {
  project: Project;
  changed: boolean;
  reason?: string;
}
/** Fungsi murni: proyek masuk → proyek keluar; tidak boleh memutasi masukan. */
export type O16Reducer = (project: Project, command: O16Command, ctx: O16ReducerContext) => O16ReducerResult;
export interface O16ReducerRegistry {
  register(type: string, fn: O16Reducer): () => void;
  get(type: string): O16Reducer | undefined;
  types(): string[];
}

export function createReducerRegistry(seed: Record<string, O16Reducer> = {}): O16ReducerRegistry {
  const map = new Map<string, O16Reducer>(Object.entries(seed));
  return {
    register(type, fn) {
      if (!/^[A-Za-z][A-Za-z0-9/_.-]*$/.test(type)) throw new Error(`Tipe perintah "${type}" tidak sah`);
      map.set(type, fn);
      return () => {
        if (map.get(type) === fn) map.delete(type);
      };
    },
    get: (type) => map.get(type),
    types: () => [...map.keys()].sort(),
  };
}

export type O16Role = "authority" | "follower" | "candidate";
export type O16ProjectSource = "authority-commit" | "remote-commit" | "snapshot" | "recovery" | "undo" | "redo";

export interface O16ProjectMeta {
  projectId: string;
  revision: number;
  epoch: number;
  source: O16ProjectSource;
  opId?: string;
}

export interface O16Status {
  projectId: string;
  windowId: string;
  role: O16Role;
  authorityId: string | null;
  epoch: number;
  revision: number;
  savedRevision: number;
  dirty: boolean;
  pendingOutbox: number;
  parked: number;
  conflicts: number;
  unacked: string[];
  connected: string[];
  leaseExpiresAt: number | null;
  closed: boolean;
  lastError: string | null;
}

export interface O16Options {
  projectId: string;
  windowId: string;
  /** Salinan proyek saat jendela dibuka. */
  project: Project;
  revision?: number;
  epoch?: number;
  savedRevision?: number;
  transport: O16Transport;
  shared: O16SharedStore;
  /** Default: hanya reducer HSD. A12 mendaftarkan reducer edit aplikasi. */
  reducers?: O16ReducerRegistry;
  journal?: O16JournalStore;
  outbox?: O16OutboxStore;
  autosave?: O16AutosavePort;
  now?: () => number;
  leaseTtlMs?: number;
  ackRetryMs?: number;
  autosaveMinMs?: number;
  historyLimit?: number;
  maxDelta?: number;
  onProject?: (project: Project, meta: O16ProjectMeta) => void;
  onStatus?: (status: O16Status) => void;
  onConflict?: (conflict: O16Conflict) => void;
}

export interface O16SubmitInput {
  intent?: "edit" | "hsd";
  label: string;
  targets: string[];
  priceClaims?: O16PriceClaim[];
  command: O16Command;
}
export interface O16SubmitResult {
  ok: boolean;
  opId?: string;
  reason?: string;
}
export interface O16AutosaveResult {
  ran: boolean;
  ok?: boolean;
  reason: string;
  revision?: number;
  savedAt?: number;
}

export interface O16Handle {
  readonly projectId: string;
  readonly windowId: string;
  start(): void;
  stop(): void;
  receive(message: O16Message): void;
  submit(input: O16SubmitInput): O16SubmitResult;
  submitHsd(input: { text: string; options?: O16HsdOptions; label?: string }): O16SubmitResult;
  undo(label?: string): O16SubmitResult;
  redo(label?: string): O16SubmitResult;
  tick(): void;
  autosaveNow(opts?: { force?: boolean }): O16AutosaveResult;
  rejoin(): void;
  close(): void;
  status(): O16Status;
  snapshot(): { project: Project; revision: number; epoch: number };
  conflicts(): O16Conflict[];
  outbox(): O16OutboxRecord;
  retryParked(opId: string): O16SubmitResult;
  clearParked(): void;
}

// ---------- implementasi memori (uji & fallback) ----------

export function createMemorySharedStore(initial: O16SharedRecord | null = null): O16SharedStore & { peek(): O16SharedRecord | null } {
  let cur = initial;
  // Bandingkan ISI, bukan identitas objek: pemanggil sah boleh memberi salinan
  // dari read() (mis. setelah serialisasi) selama isinya masih sama.
  const sama = (a: O16SharedRecord | null, b: O16SharedRecord | null): boolean => {
    if (a === b) return true;
    if (!a || !b) return false;
    return o16CanonicalJson(a) === o16CanonicalJson(b);
  };
  return {
    read: () => cur,
    cas(expected, next) {
      if (!sama(cur, expected)) return false;
      cur = next;
      return true;
    },
    peek: () => cur,
  };
}

export function createMemoryJournalStore(initial: O16JournalRecord | null = null): O16JournalStore & { current(): O16JournalRecord | null } {
  let cur = initial;
  return {
    load: () => cur,
    save: (r) => { cur = r; },
    append(entry, meta) {
      if (!cur || cur.projectId !== meta.projectId) return false;
      cur = { ...cur, entries: [...cur.entries, entry] };
      return true;
    },
    current: () => cur,
  };
}

export function createMemoryOutboxStore(initial: Partial<O16OutboxRecord> = {}): O16OutboxStore & { current(): O16OutboxRecord } {
  let cur: O16OutboxRecord = { pending: [...(initial.pending ?? [])], parked: [...(initial.parked ?? [])] };
  return { load: () => ({ pending: [...cur.pending], parked: [...cur.parked] }), save: (r) => { cur = { pending: [...r.pending], parked: [...r.parked] }; }, current: () => cur };
}

export interface O16MemoryAutosavePort extends O16AutosavePort {
  snapshot(): O16AutosaveSnapshot | null;
  calls(): number;
  failNext(error: string): void;
}
export function createMemoryAutosavePort(initial: O16AutosaveSnapshot | null = null): O16MemoryAutosavePort {
  let snap = initial;
  let calls = 0;
  let fail: string | null = null;
  return {
    save(input) {
      calls += 1;
      if (fail !== null) {
        const error = fail;
        fail = null;
        return { ok: false, error };
      }
      snap = { project: input.project, revision: input.revision, epoch: input.epoch, savedAt: Date.now() };
      return { ok: true, savedAt: snap.savedAt };
    },
    load: () => snap,
    snapshot: () => snap,
    calls: () => calls,
    failNext: (error) => { fail = error; },
  };
}

const o16IsRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function o16JournalRecordValid(v: unknown): v is O16JournalRecord {
  if (!o16IsRecord(v)) return false;
  if (v.protocol !== O16_PROTOCOL) return false;
  if (typeof v.projectId !== "string" || !v.projectId) return false;
  if (!Number.isInteger(v.epoch) || (v.epoch as number) < 0) return false;
  if (!Number.isInteger(v.baseRevision) || (v.baseRevision as number) < 0) return false;
  if (!o16IsRecord(v.baseProject) || !Array.isArray((v.baseProject as Record<string, unknown>).items)) return false;
  if (!Array.isArray(v.entries)) return false;
  if (v.seen !== undefined && !o16IsRecord(v.seen)) return false;
  if (v.pending !== undefined && !Array.isArray(v.pending)) return false;
  return true;
}

/** Jurnal di localStorage (dipakai A12); aman saat SSR/localStorage tidak tersedia. */
export function createLocalStorageJournalStore(key: string): O16JournalStore {
  const available = () => typeof localStorage !== "undefined";
  return {
    load() {
      if (!available()) return null;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        return o16JournalRecordValid(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },
    save(record) {
      if (!available()) return;
      try {
        if (record === null) {
          localStorage.removeItem(key);
          return;
        }
        const text = JSON.stringify(record);
        localStorage.setItem(key, text);
        // Kuota penuh bisa membuat setItem "berhasil" sebagian di lingkungan aneh:
        // jangan pernah menganggap jurnal tersimpan tanpa baca-balik.
        if (typeof localStorage.getItem === "function" && localStorage.getItem(key) !== text) throw new Error("isi tidak terbaca kembali");
      } catch (e) {
        throw new Error(`Jurnal tidak dapat ditulis: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}

/** Outbox di localStorage per jendela (cegah edit hilang saat jendela ditutup/crash). */
export function createLocalStorageOutboxStore(key: string): O16OutboxStore {
  const available = () => typeof localStorage !== "undefined";
  return {
    load() {
      if (!available()) return { pending: [], parked: [] };
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return { pending: [], parked: [] };
        const v: unknown = JSON.parse(raw);
        if (!o16IsRecord(v)) return { pending: [], parked: [] };
        const arr = (x: unknown): O16Intent[] => (Array.isArray(x) ? (x.filter((i) => o16IsRecord(i) && i.kind === "intent") as unknown as O16Intent[]) : []);
        return { pending: arr(v.pending), parked: arr(v.parked) };
      } catch {
        return { pending: [], parked: [] };
      }
    },
    save(record) {
      if (!available()) return;
      try {
        const text = JSON.stringify(record);
        localStorage.setItem(key, text);
        if (typeof localStorage.getItem === "function" && localStorage.getItem(key) !== text) throw new Error("isi tidak terbaca kembali");
      } catch (e) {
        throw new Error(`Outbox tidak dapat ditulis: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}

/** Lease bersama di localStorage. CATATAN: CAS di sini best-effort (bukan atomik lintas proses);
 *  desktop multi-jendela sebaiknya memakai perintah backend Tauri sebagai CAS sejati. */
export function createLocalStorageSharedStore(key: string): O16SharedStore {
  const available = () => typeof localStorage !== "undefined";
  const read = (): O16SharedRecord | null => {
    if (!available()) return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const v: unknown = JSON.parse(raw);
      if (!o16IsRecord(v) || v.protocol !== O16_PROTOCOL || typeof v.projectId !== "string" || !o16IsRecord(v.lease)) return null;
      const l = v.lease;
      if (typeof l.holder !== "string" || !Number.isInteger(l.epoch) || typeof l.expiresAt !== "number") return null;
      return { protocol: 1, projectId: v.projectId, lease: { holder: l.holder, epoch: l.epoch as number, expiresAt: l.expiresAt as number } };
    } catch {
      return null;
    }
  };
  return {
    read,
    cas(expected, next) {
      if (!available()) return false;
      const cur = read();
      // Urutan kunci objek tidak boleh menentukan hasil CAS.
      if (o16CanonicalJson(cur) !== o16CanonicalJson(expected)) return false;
      try {
        localStorage.setItem(key, JSON.stringify(next));
        return true;
      } catch {
        return false;
      }
    },
  };
}

// ---------- status UI untuk A12 ----------

interface O16UiState {
  byProject: Record<string, O16Status>;
}
export const windowO16Store = createStore<O16UiState>({ byProject: {} });
export const useWindowO16 = (projectId: string): O16Status | undefined =>
  useStore(windowO16Store, (s) => s.byProject[projectId]);

export function publishO16Status(status: O16Status): void {
  const cur = windowO16Store.get().byProject;
  windowO16Store.set({ byProject: { ...cur, [status.projectId]: status } });
}

// ---------- mesin ----------

interface O16HistoryEntry {
  revision: number;
  opId: string;
  label: string;
  windowId: string;
  intent: O16IntentKind;
  before: Project;
  targets: string[];
  command?: O16Command;
  priceClaims?: O16PriceClaim[];
}

interface O16RedoEntry {
  label: string;
  windowId: string;
  targets: string[];
  command: O16Command;
  priceClaims?: O16PriceClaim[];
}

interface O16Replay {
  project: Project;
  revision: number;
  history: O16HistoryEntry[];
  redo: O16RedoEntry[];
  applied: O16AppliedOp[];
  pending: O16JournalEntry[];
  /** Entri yang berhasil diputar ulang; revisi/seq sudah unik dan rantai checksum sah. */
  entries: O16JournalEntry[];
  error?: string;
}

/** Batas aman jumlah opId yang dipertahankan untuk deduplikasi. */
const O16_MAX_SEEN = 5000;

/** Gabung entri jurnal tanpa membuang cabang: satu entri per opId, urut revisi.
 *  Entri memori (otoritas saat ini) didahulukan pada revisi yang sama. */
function gabungEntri5(memori: readonly O16JournalEntry[], jurnal: readonly O16JournalEntry[]): O16JournalEntry[] {
  const byOp = new Map<string, { e: O16JournalEntry; pri: number; idx: number }>();
  const tambah = (list: readonly O16JournalEntry[], pri: number) => {
    list.forEach((e, idx) => {
      if (!byOp.has(e.opId)) byOp.set(e.opId, { e, pri, idx });
    });
  };
  tambah(memori, 0);
  tambah(jurnal, 1);
  return [...byOp.values()]
    .sort((a, b) => a.e.revision - b.e.revision || a.pri - b.pri || a.idx - b.idx)
    .map((x) => x.e);
}

function gabungPending5(a: readonly O16JournalEntry[], b: readonly O16JournalEntry[]): O16JournalEntry[] {
  const byOp = new Map<string, O16JournalEntry>();
  for (const e of [...a, ...b]) if (e && typeof e.opId === "string") byOp.set(e.opId, e);
  return [...byOp.values()];
}

/** Bangun ulang rantai jurnal dari daftar entri: seq 1..n dan revisi berurutan mulai `mulaiRevisi`.
 *  Dipakai setelah rekonsiliasi split-brain agar checksum/prevChecksum kembali sah. */
function bangunRantai5(entries: readonly O16JournalEntry[], mulaiRevisi: number): O16JournalEntry[] {
  const out: O16JournalEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const { protocol: _prot, prevChecksum: _prev, checksum: _sum, ...isi } = entries[i];
    void _prot;
    void _prev;
    void _sum;
    out.push(appendJournalEntry(out, { ...isi, seq: i + 1, revision: mulaiRevisi + i }));
  }
  return out;
}

export function createWindowO16(opts: O16Options): O16Handle {
  const projectId = opts.projectId;
  const windowId = opts.windowId;
  if (!projectId) throw new Error("O16: projectId wajib diisi");
  if (typeof windowId !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(windowId)) throw new Error(`O16: windowId "${windowId}" tidak sah`);
  // Proyek awal dan kunci proyek harus sama: jurnal/lease satu proyek tidak boleh
  // dipakai untuk menulis proyek lain.
  if (!opts.project || opts.project.id !== projectId) {
    throw new Error(`O16: proyek awal "${opts.project?.id ?? "?"}" bukan proyek "${projectId}"`);
  }

  const clock = opts.now ?? (() => Date.now());
  const ttl = opts.leaseTtlMs ?? O16_LEASE_TTL_MS;
  const ackRetry = opts.ackRetryMs ?? O16_ACK_RETRY_MS;
  const autosaveMin = opts.autosaveMinMs ?? O16_AUTOSAVE_MIN_MS;
  const historyLimit = Math.max(1, opts.historyLimit ?? O16_MAX_HISTORY);
  const maxDelta = opts.maxDelta ?? O16_MAX_DELTA;
  const reducers = opts.reducers ?? createReducerRegistry({ "hsd/apply": hsdReducer });

  let project = opts.project;
  let revision = Math.max(0, Math.trunc(opts.revision ?? 0));
  let epoch = Math.max(0, Math.trunc(opts.epoch ?? 0));
  // Tanpa savedRevision eksplisit, snapshot autosave terakhir adalah bukti revisi
  // yang benar-benar tersimpan: jangan menandai kotor dan menulis ulang tanpa perlu.
  let snapAwal: number | undefined;
  try {
    const awal = opts.autosave?.load?.();
    snapAwal = awal && awal.project?.id === projectId ? awal.revision : undefined;
  } catch {
    snapAwal = undefined;
  }
  let savedRevision = Math.max(0, Math.trunc(opts.savedRevision ?? snapAwal ?? 0));
  let role: O16Role = "candidate";
  let lease: O16Lease | null = null;
  let started = false;
  let closed = false;
  let unsubscribe: (() => void) | null = null;

  // Jurnal otoritas
  let baseRevision = revision;
  let baseProject = project;
  let entries: O16JournalEntry[] = [];
  let seen = new Map<string, O16SeenOp>();
  let seenPersisted: Record<string, number> = {};
  let pendingJournal: O16JournalEntry[] = [];
  /** opId entri yang dipisahkan saat recover terakhir (termasuk ekor robek yang
   *  dipotong tanpa pending). Dipakai persistJournal agar entri lama yang
   *  sudah dipisahkan tidak digabung kembali sebagai entri aktif. Op yang
   *  berhasil diputar ulang pada recover berikutnya dihapus dari set ini. */
  let separatedJournalOps = new Set<string>();

  // Riwayat tunggal (otoritas) / cermin (pengikut)
  let history: O16HistoryEntry[] = [];
  let redoStack: O16RedoEntry[] = [];
  let applied: O16AppliedOp[] = [];
  let commitLog: O16Commit[] = [];
  /** Snapshot terakhir yang diadopsi: commit s.d. revisi ini dari otoritas itu sudah termasuk. */
  let snapshotAt = -1;
  let snapshotAuthority: string | null = null;

  // Sinkronisasi & ACK
  let acks: O16AckTable = {};
  let windows = new Set<string>();
  let lastAckRetryAt = -Infinity;

  // Antrean lokal
  let outboxRecord: O16OutboxRecord = { pending: [], parked: [] };
  let opStamp = 0;
  let opSeq = 0;
  let authorityId: string | null = null;
  let lastError: string | null = null;
  /**
   * Peringatan jurnal rusak/robek yang dipertahankan di status walau pesan
   * sinkronisasi kemudian mencatat kesalahan lain. Ekor robek dipotong tanpa
   * tersisa sebagai pending, jadi tanpa catatan terpisah ini peringatan itu
   * hanya ada di `lastError` dan hilang ketika welcome/state otoritas lama
   * menimpanya hanya dengan pesan "salinan lokal lebih maju".
   */
  let peringatanJurnalTetap: string[] = [];
  function gabungPeringatan(...pesan: (string | null | undefined)[]): string {
    const bagian: string[] = [];
    for (const satu of pesan) {
      if (!satu) continue;
      for (const segmen of satu.split("; ")) {
        const bersih = segmen.trim();
        if (bersih && !bagian.includes(bersih)) bagian.push(bersih);
      }
    }
    return bagian.join("; ");
  }
  function ingatPeringatanJurnal(pesan: string): void {
    const bersih = pesan.trim();
    if (!bersih) return;
    if (!peringatanJurnalTetap.includes(bersih)) peringatanJurnalTetap.push(bersih);
    if (!lastError?.includes(bersih)) lastError = gabungPeringatan(bersih, lastError);
  }
  /** Catat pesan baru tanpa menghapus peringatan jurnal yang dipertahankan. */
  function catatPeringatan(pesan: string): void {
    lastError = gabungPeringatan(...peringatanJurnalTetap, lastError, pesan) || pesan;
  }
  let conflicts: O16Conflict[] = [];
  let rejectedOps = new Map<string, O16Reject>();
  let autosaveInFlight = false;
  let lastAutosaveAt = -Infinity;
  let autosaveFailures = 0;

  const now = clock;
  const journalBase = () => baseRevision;

  /**
   * opId unik per jendela. Stempel waktu dimonotonic-kan per sesi dan urutan
   * diwarisi dari outbox/jurnal/seen, sehingga operasi baru setelah buka-ulang
   * tidak bertabrakan dengan opId lama (O9-08).
   */
  function catatOpId(opId: string | undefined): void {
    if (!opId) return;
    const parsed = parseO16OpId(opId);
    if (!parsed || parsed.windowId !== windowId) return;
    if (parsed.stamp > opStamp || (parsed.stamp === opStamp && parsed.seq > opSeq)) {
      opStamp = parsed.stamp;
      opSeq = parsed.seq;
    }
  }

  function nextOpId(): string {
    const t = Math.max(0, Math.trunc(now()));
    if (t <= opStamp) opSeq += 1;
    else {
      opStamp = t;
      opSeq = 0;
    }
    return o16OpId(windowId, opStamp, opSeq);
  }

  function seedOpStamp(): void {
    for (const it of [...outboxRecord.pending, ...outboxRecord.parked]) catatOpId(it.opId);
    for (const e of entries) catatOpId(e.opId);
    for (const k of seen.keys()) catatOpId(k);
    for (const h of history) catatOpId(h.opId);
    for (const a of applied) catatOpId(a.opId);
    for (const c of commitLog) catatOpId(c.opId);
  }

  // ---------- outbox ----------

  const persistOutbox = () => {
    try {
      opts.outbox?.save(outboxRecord);
    } catch (e) {
      // Jangan jatuhkan mesin karena kuota/IO: intent tetap di memori dan
      // kegagalan terlihat di status, bukan dianggap tersimpan.
      lastError = `Outbox gagal disimpan: ${e instanceof Error ? e.message : String(e)}`;
    }
  };
  const outboxAdd = (intent: O16Intent) => {
    outboxRecord = { ...outboxRecord, pending: [...outboxRecord.pending, intent] };
    persistOutbox();
  };
  const outboxRemove = (opId: string) => {
    const pending = outboxRecord.pending.filter((i) => i.opId !== opId);
    if (pending.length === outboxRecord.pending.length) return;
    outboxRecord = { ...outboxRecord, pending };
    persistOutbox();
  };
  const outboxPark = (intent: O16Intent) => {
    const pending = outboxRecord.pending.filter((i) => i.opId !== intent.opId);
    const parked = [...outboxRecord.parked.filter((i) => i.opId !== intent.opId), intent];
    outboxRecord = { pending, parked };
    persistOutbox();
  };

  // ---------- status ----------

  function status(): O16Status {
    const others = [...windows].filter((w) => w !== windowId);
    // Peringatan jurnal dipertahankan apa adanya di tampilan status walau
    // jalur lain menimpa lastError internal setelah pemulihan.
    const lastErrorTerlihat = gabungPeringatan(...peringatanJurnalTetap, lastError);
    return {
      projectId,
      windowId,
      role,
      authorityId: role === "authority" ? windowId : authorityId ?? lease?.holder ?? null,
      epoch,
      revision,
      savedRevision,
      dirty: revision > savedRevision,
      pendingOutbox: outboxRecord.pending.length,
      parked: outboxRecord.parked.length,
      conflicts: conflicts.length,
      unacked: role === "authority" ? unackedWindows(acks, others, revision) : [],
      connected: others,
      leaseExpiresAt: lease?.expiresAt ?? null,
      closed,
      lastError: lastErrorTerlihat || null,
    };
  }
  function publish(): O16Status {
    const s = status();
    // Pendengar status tidak boleh menjatuhkan mesin di tengah commit.
    try {
      opts.onStatus?.(s);
    } catch (e) {
      lastError = `Pendengar status gagal: ${e instanceof Error ? e.message : String(e)}`;
    }
    return s;
  }
  function notify(source: O16ProjectSource, opId?: string): void {
    try {
      opts.onProject?.(project, { projectId, revision, epoch, source, ...(opId ? { opId } : {}) });
    } catch (e) {
      lastError = `Pendengar proyek gagal: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  // ---------- pesan keluar ----------

  const send = (message: O16Message) => {
    // Transport yang sudah tertutup tidak boleh menjatuhkan otoritas di tengah
    // commit: keadaan lokal tetap sah dan delta dapat dikirim ulang saat hello.
    try {
      opts.transport.send(message);
    } catch (e) {
      lastError = `Transport gagal mengirim ${message.kind}: ${e instanceof Error ? e.message : String(e)}`;
    }
  };

  function sendHello(): void {
    send({ protocol: 1, kind: "hello", projectId, windowId, lastRevision: revision, lastEpoch: epoch, at: now() });
  }
  // Satu permintaan sinkron per (epoch, revisi) lokal dalam satu jeda retry:
  // mencegah badai hello/state, tetapi tetap mencoba lagi setelah respons hilang.
  let lastSyncKey: string | null = null;
  let lastSyncAt = -Infinity;
  // Salinan lokal yang LEBIH MAJU dari otoritas tidak boleh memicu balas
  // hello↔welcome tanpa akhir: satu pemberitahuan per tupel
  // (otoritas, epoch, revisi lokal, revisi otoritas). Kunci disimpan SEBELUM
  // mengirim agar welcome balasan yang datang sinkron (Hub langsung
  // meneruskan pesan) langsung terdeteksi sebagai keadaan yang sama dan
  // dihentikan, bukan dikirim ulang. Tupel berubah (revisi/epoch/otoritas
  // baru) selalu boleh memberi tahu lagi, jadi rekonsiliasi sah tidak ditolak.
  let newerLocalNotifyKey: string | null = null;
  // Sisi otoritas: welcome balasan untuk klien yang lebih maju dari otoritas
  // juga cukup sekali per tupel yang sama (jendela, epoch, revisi otoritas,
  // revisi klien). Ini memutus perulangan walau pesan hello yang sama
  // dikirimkan berulang secara asinkron.
  let lastNewerClientWelcomeKey: string | null = null;
  function sendSyncRequest(reason: string): void {
    const key = `${epoch}:${revision}`;
    const at = now();
    if (lastSyncKey === key && at - lastSyncAt < ackRetry) return;
    lastSyncKey = key;
    lastSyncAt = at;
    send({ protocol: 1, kind: "sync-request", projectId, windowId, lastRevision: revision, lastEpoch: epoch, reason, at });
  }
  function sendAck(rev: number, opId?: string): void {
    const target = authorityId ?? lease?.holder ?? "";
    if (!target) return;
    send({ protocol: 1, kind: "ack", projectId, windowId, authorityId: target, epoch, revision: rev, ...(opId ? { opId } : {}), at: now() });
  }
  function broadcastLease(): void {
    if (!lease) return;
    send({ protocol: 1, kind: "lease", projectId, holder: lease.holder, epoch: lease.epoch, expiresAt: lease.expiresAt, at: now() });
  }
  function broadcastWelcome(target?: string): void {
    send({ protocol: 1, kind: "welcome", projectId, authorityId: windowId, epoch, revision, ...(target ? { targetWindowId: target } : {}), at: now() });
  }

  // ---------- jurnal ----------

  function seenRecord(): Record<string, number> {
    const list = [...seen.entries()]
      .filter(([, v]) => v.outcome === "commit")
      .sort((a, b) => b[1].revision - a[1].revision)
      .slice(0, O16_MAX_SEEN);
    const out: Record<string, number> = {};
    for (const [k, v] of list) out[k] = v.revision;
    return out;
  }

  function persistJournal(): boolean {
    // Tanpa port jurnal tidak ada yang perlu ditulis; bukan kegagalan.
    if (!opts.journal) return true;
    // Gabung dengan jurnal yang sudah ada: dua otoritas saat split-brain tidak
    // boleh saling menimpa entri (O9-07), dan entri setelah kerusakan tetap
    // tersimpan sebagai pending (O9-10).
    let lama: O16JournalRecord | null = null;
    try {
      lama = opts.journal.load();
    } catch (e) {
      // Jangan menulis dari memori saja saat jurnal lama tidak terbaca: entri
      // lama (dan pending) akan tertimpa hilang. Pemanggil memperlakukan ini
      // sebagai kegagalan simpan sehingga commit dirollback dan intent tetap
      // di outbox untuk dicoba lagi.
      lastError = `Jurnal gagal dibaca saat menyimpan: ${e instanceof Error ? e.message : String(e)}`;
      return false;
    }
    let baseRev = baseRevision;
    let baseProj = baseProject;
    let epochTulis = epoch;
    let entriesGabung = entries;
    let pendingGabung = pendingJournal;
    const seenGabung = { ...seenPersisted, ...seenRecord() };
    if (lama && lama.projectId === projectId) {
      epochTulis = Math.max(epochTulis, lama.epoch);
      if (lama.baseRevision > baseRev) {
        // Entri kita di bawah dasar jurnal lama sudah tercakup baseProject lama.
        // Simpan sebagai pending untuk tinjauan, bukan dibuang diam-diam.
        const terdasar = entries.filter((e) => e.revision <= lama.baseRevision);
        if (terdasar.length) pendingGabung = gabungPending5(pendingGabung, terdasar);
        baseRev = lama.baseRevision;
        baseProj = lama.baseProject;
      }
      const pByOp = new Map<string, O16JournalEntry>();
      // Pending di memori lebih baru dari salinan lama: jangan ditimpa lama.
      for (const e of [...(lama.pending ?? []), ...pendingGabung]) pByOp.set(e.opId, e);
      pendingGabung = [...pByOp.values()];
      // Entri yang sudah dipisahkan sebagai pending (rusak/tidak terpulihkan,
      // tercakup dasar baru, atau sisa cabang lokal yang lebih maju) TIDAK
      // boleh ditambahkan kembali sebagai entri aktif saat jurnal ditulis
      // ulang: jurnal lama masih memuatnya di `entries`, dan menggabungnya
      // tanpa saringan akan membatalkan pemisahan itu pada pemulihan
      // berikutnya (prefiks sah terancam terputar ulang bersama rantai
      // rusak). Pengecualian berlaku untuk pending dari jurnal lama juga,
      // bukan hanya memori sesi ini.
      const pendingOps = new Set(pendingGabung.map((e) => e.opId));
      const byOp = new Map<string, O16JournalEntry>();
      for (const e of entries) if (e.revision > baseRev && !pendingOps.has(e.opId)) byOp.set(e.opId, e);
      for (const e of lama.entries) if (e.revision > baseRev && !byOp.has(e.opId) && !pendingOps.has(e.opId) && !separatedJournalOps.has(e.opId)) byOp.set(e.opId, e);
      entriesGabung = [...byOp.values()].sort((a, b) => a.revision - b.revision || a.seq - b.seq);
      for (const [k, v] of Object.entries(lama.seen ?? {})) seenGabung[k] = Math.max(seenGabung[k] ?? 0, v);
    }
    // Cap tetap juga setelah penggabungan: catatan lama tidak boleh membuat
    // `seen` tumbuh tanpa batas pada setiap penyimpanan.
    const seenAkhir: Record<string, number> = {};
    for (const [k, v] of Object.entries(seenGabung).sort((a, b) => b[1] - a[1]).slice(0, O16_MAX_SEEN)) seenAkhir[k] = v;
    try {
      opts.journal.save({
        protocol: 1,
        projectId,
        epoch: epochTulis,
        baseRevision: baseRev,
        baseProject: baseProj,
        entries: entriesGabung,
        seen: seenAkhir,
        ...(pendingGabung.length ? { pending: pendingGabung } : {}),
      });
      return true;
    } catch (e) {
      lastError = `Jurnal gagal disimpan: ${e instanceof Error ? e.message : String(e)}`;
      return false;
    }
  }

  function nextSeq(): number {
    return entries.length ? entries[entries.length - 1].seq + 1 : 1;
  }

  function compaction(saved: number, proj: Project): void {
    if (saved <= baseRevision) return;
    baseRevision = saved;
    baseProject = proj;
    entries = entries.filter((e) => e.revision > saved);
    persistJournal();
  }

  // ---------- pemulihan ----------

  function replay(from: Project, fromRev: number, list: readonly O16JournalEntry[]): O16Replay {
    let proj = from;
    let rev = fromRev;
    const hist: O16HistoryEntry[] = [];
    let redo: O16RedoEntry[] = [];
    const ops: O16AppliedOp[] = [];
    const pending: O16JournalEntry[] = [];
    const ulang: O16JournalEntry[] = [];
    const sudah = new Set<string>();
    let error: string | undefined;
    let adaRebase = false;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (sudah.has(e.opId)) continue;
      if (e.revision <= rev) {
        // Revisi sudah dipakai cabang lain (split-brain). Edit murni diputar
        // ulang sebagai revisi berikutnya; undo/redo diparkir agar tidak salah target.
        const reducer = e.intent === "undo" || e.intent === "redo" ? undefined : reducers.get(e.command?.type ?? "");
        if (!reducer) {
          error = `Entri ${e.intent} revisi ${e.revision} berada pada revisi yang sudah dipakai dan tidak dapat diputar ulang otomatis — disimpan pending`;
          pending.push(...list.slice(i));
          break;
        }
        try {
          const res = reducer(proj, e.command as O16Command, { projectId, revision: rev + 1, opId: e.opId, windowId: e.windowId });
          if (!res.changed || res.project === proj) {
            error = `Reducer tidak mengubah proyek saat memutar ulang entri divergen revisi ${e.revision} — disimpan pending`;
            pending.push(...list.slice(i));
            break;
          }
          hist.push({
            revision: rev + 1,
            opId: e.opId,
            label: e.label,
            windowId: e.windowId,
            intent: e.intent,
            before: proj,
            targets: e.targets,
            ...(e.command ? { command: e.command } : {}),
            ...(e.priceClaims ? { priceClaims: e.priceClaims } : {}),
          });
          proj = res.project;
          rev += 1;
          redo = [];
          ulang.push({ ...e, revision: rev });
          ops.push({ opId: e.opId, windowId: e.windowId, revision: rev, intent: e.intent, targets: e.targets, priceClaims: claimsRecord(e.priceClaims) });
          sudah.add(e.opId);
          adaRebase = true;
        } catch (err) {
          error = `Reducer melempar saat memutar ulang entri divergen revisi ${e.revision}: ${err instanceof Error ? err.message : String(err)}`;
          pending.push(...list.slice(i));
          break;
        }
        continue;
      }
      if (e.revision !== rev + 1) {
        error = `Celah revisi jurnal: entri ${e.revision}, diharapkan ${rev + 1}`;
        pending.push(...list.slice(i));
        break;
      }
      if ((e.intent === "undo" || e.intent === "redo") && adaRebase) {
        error = `Entri ${e.intent} revisi ${e.revision} setelah rekonsiliasi tidak dapat diputar ulang dengan target lama — disimpan pending`;
        pending.push(...list.slice(i));
        break;
      }
      sudah.add(e.opId);
      if (e.intent === "undo") {
        const idx = hist.map((h) => h.revision).lastIndexOf(e.undoTarget ?? -1);
        if (idx < 0) {
          error = `Entri undo revisi ${e.revision} menargetkan ${e.undoTarget} yang riwayatnya sudah dipadatkan — tidak dapat diputar ulang`;
          pending.push(...list.slice(i));
          break;
        }
        if (idx !== hist.length - 1) {
          error = `Entri undo revisi ${e.revision} menargetkan ${e.undoTarget} bukan langkah terakhir — tidak dapat diputar ulang`;
          pending.push(...list.slice(i));
          break;
        }
        const undone = hist[idx];
        proj = undone.before;
        hist.splice(idx);
        if (undone.command) {
          redo = [
            ...redo.slice(-(historyLimit - 1)),
            { label: undone.label, windowId: undone.windowId, targets: undone.targets, command: undone.command, ...(undone.priceClaims ? { priceClaims: undone.priceClaims } : {}) },
          ];
        } else {
          redo = [];
        }
        ops.push({ opId: e.opId, windowId: e.windowId, revision: e.revision, intent: "undo", targets: [O16_HISTORY_TARGET], priceClaims: {} });
        rev = e.revision;
        ulang.push(e);
        continue;
      }
      const reducer = reducers.get(e.command?.type ?? "");
      if (!reducer) {
        error = `Reducer "${e.command?.type ?? "?"}" tidak terdaftar saat memutar ulang jurnal revisi ${e.revision}`;
        pending.push(...list.slice(i));
        break;
      }
      try {
        const res = reducer(proj, e.command as O16Command, { projectId, revision: e.revision, opId: e.opId, windowId: e.windowId });
        if (!res.changed || res.project === proj) {
          error = `Reducer tidak mengubah proyek saat memutar ulang jurnal revisi ${e.revision}`;
          pending.push(...list.slice(i));
          break;
        }
        hist.push({
          revision: e.revision,
          opId: e.opId,
          label: e.label,
          windowId: e.windowId,
          intent: e.intent,
          before: proj,
          targets: e.targets,
          ...(e.command ? { command: e.command } : {}),
          ...(e.priceClaims ? { priceClaims: e.priceClaims } : {}),
        });
        proj = res.project;
        rev = e.revision;
        if (e.intent === "redo") redo = redo.slice(0, -1);
        else redo = [];
        ops.push({
          opId: e.opId,
          windowId: e.windowId,
          revision: e.revision,
          intent: e.intent,
          targets: e.targets,
          priceClaims: claimsRecord(e.priceClaims),
        });
        ulang.push(e);
      } catch (err) {
        error = `Reducer melempar saat memutar ulang jurnal revisi ${e.revision}: ${err instanceof Error ? err.message : String(err)} `;
        pending.push(...list.slice(i));
        break;
      }
    }
    const entries = bangunRantai5(ulang, fromRev + 1);
    return { project: proj, revision: rev, history: hist, redo, applied: ops, pending, entries, ...(error ? { error } : {}) };
  }

  function recover(): void {
    const localProject = project;
    const localRevision = revision;
    const seenLama = seen;
    const memoriAwal = entries;
    // Pemulihan membangun ulang riwayat: jangan pertahankan klaim cakupan snapshot
    // lama yang mungkin berasal dari cabang lain.
    snapshotAt = -1;
    snapshotAuthority = null;
    let raw: O16JournalRecord | null = null;
    try {
      raw = opts.journal?.load() ?? null;
    } catch (e) {
      lastError = `Jurnal gagal dibaca: ${e instanceof Error ? e.message : String(e)}`;
    }
    // Jurnal proyek lain (atau dasar proyek lain) tidak boleh dipakai: proyek
    // hasil pemulihan harus tetap proyek ini.
    const journal = raw && raw.projectId === projectId && raw.baseProject?.id === projectId ? raw : null;
    let snap: O16AutosaveSnapshot | null = null;
    try {
      snap = opts.autosave?.load?.() ?? null;
    } catch (e) {
      lastError = `Snapshot autosave gagal dibaca: ${e instanceof Error ? e.message : String(e)}`;
    }
    const snapValid = !!snap && Number.isInteger(snap.revision) && snap.revision >= 0 && snap.project?.id === projectId;
    let startProject = project;
    let startRev = revision;
    let journalEpoch = 0;
    let list: O16JournalEntry[] = [];
    if (journal) {
      journalEpoch = journal.epoch;
      list = gabungEntri5(entries, journal.entries);
      seenPersisted = { ...(journal.seen ?? {}) };
      pendingJournal = [...(journal.pending ?? [])];
      const maxEntri = list.reduce((m, e) => Math.max(m, Number.isFinite(e.revision) ? e.revision : 0), 0);
      // Epoch snapshot lama yang tidak lengkap dianggap 0 (Number(undefined) = NaN).
      const snapEpoch = snapValid ? Number(snap!.epoch) || 0 : 0;
      // Snapshot hanya boleh dipakai bila MENCAKUP seluruh entri jurnal. Snapshot
      // yang lebih baru dari dasar tetapi lebih lama dari entri akan memutar ulang
      // entri yang sudah termasuk di dalamnya (edit non-idempoten bisa berlipat).
      if (snapValid && snapEpoch >= journal.epoch && snap!.revision >= journal.baseRevision && snap!.revision >= maxEntri) {
        startProject = snap!.project;
        startRev = snap!.revision;
        const tercakup = list.filter((e) => e.revision <= snap!.revision);
        // Jangan dibuang diam-diam: entri yang sudah tercakup disimpan sebagai
        // pending untuk tinjauan (biasanya kosong karena jurnal dipadatkan).
        if (tercakup.length) pendingJournal = gabungPending5(pendingJournal, tercakup);
        list = list.filter((e) => e.revision > snap!.revision);
      } else {
        startProject = journal.baseProject;
        startRev = journal.baseRevision;
        // Entri s.d. dasar jurnal sudah termasuk baseProject (mis. otoritas lain
        // memadatkan saat kita offline): memutarnya ulang akan menggandakan edit.
        const tercakup = list.filter((e) => e.revision <= journal.baseRevision);
        if (tercakup.length) pendingJournal = gabungPending5(pendingJournal, tercakup);
        list = list.filter((e) => e.revision > journal.baseRevision);
      }
    } else if (snapValid) {
      startProject = snap!.project;
      startRev = snap!.revision;
    }
    epoch = maxO16Revision(epoch, journalEpoch, snapValid ? snap!.epoch : 0);
    // Dasar jurnal adalah keadaan yang benar-benar sudah tersimpan: jangan
    // menandainya kotor hanya karena snapshot autosave tidak tersedia.
    if (journal) savedRevision = Math.max(savedRevision, journal.baseRevision);
    project = startProject;
    revision = startRev;

    // Pisahkan rantai sah, cabang divergen (split-brain, O9-04/O9-07), dan entri rusak (O9-10).
    const verified = verifyJournal(list);
    const kandidat: O16JournalEntry[] = [];
    const sisaRusak: O16JournalEntry[] = [];
    // Peringatan jurnal disimpan terpisah agar tidak tertimpa pesan lain
    // selama pemulihan (mis. galat putar ulang atau cabang lokal lebih maju):
    // status harus tetap melaporkan entri robek/rusak apa adanya.
    let journalWarning: string | null = null;
    if (verified.ok) {
      kandidat.push(...list);
    } else {
      journalWarning = `Jurnal rusak: ${verified.errors[0]}${verified.tailTorn ? " (entri terakhir robek karena crash, dipotong)" : ""}`;
      ingatPeringatanJurnal(journalWarning);
      const prefix = list.slice(0, verified.valid);
      kandidat.push(...prefix);
      const rest = list.slice(verified.valid);
      let prev: O16JournalEntry | null = prefix.length ? prefix[prefix.length - 1] : null;
      let rusak = false;
      for (let i = 0; i < rest.length; i++) {
        const e = rest[i];
        if (rusak) {
          sisaRusak.push(e);
          continue;
        }
        const sahSendiri = verifyJournal([e]).valid === 1;
        if (!sahSendiri) {
          // Ekor robek karena crash boleh dipotong; kerusakan lain menyisakan pending.
          if (!(verified.tailTorn && i === rest.length - 1)) {
            rusak = true;
            sisaRusak.push(...rest.slice(i));
          } else {
            // Ekor robek dipotong dari rantai aktif: catat opId-nya agar
            // persistJournal tidak menggabungkan kembali entri robek dari
            // jurnal lama (commit berikutnya harus menempel pada rantai
            // bersih, bukan di belakang entri yang checksum-nya mati).
            separatedJournalOps.add(e.opId);
          }
          continue;
        }
        const sambung = !!prev && e.prevChecksum === prev.checksum;
        if (sambung || (prev && e.revision <= prev.revision)) {
          // Rantai normal, atau cabang otoritas lain pada revisi yang sudah dipakai.
          kandidat.push(e);
          prev = e;
        } else {
          rusak = true;
          sisaRusak.push(...rest.slice(i));
        }
      }
    }

    const result = replay(project, revision, kandidat);
    if (result.revision < localRevision) {
      // Jangan pernah menurunkan salinan lokal yang lebih baru secara diam-diam.
      // Entri jurnal dipertahankan sebagai pending untuk tinjauan, bukan dibuang.
      project = localProject;
      revision = localRevision;
      history = [];
      applied = [];
      baseRevision = localRevision;
      baseProject = localProject;
      entries = [];
      commitLog = [];
      redoStack = [];
      pendingJournal = gabungPending5(
        pendingJournal,
        [...sisaRusak, ...result.pending, ...kandidat.filter((e) => !memoriAwal.some((x) => x.opId === e.opId))],
      );
      seen = new Map(Object.entries(seenPersisted).map(([op, rev]) => [op, { revision: rev, outcome: "commit" as const }]));
      for (const [op, v] of seenLama) if (!seen.has(op)) seen.set(op, v);
      // Penolakan lama tidak boleh menang atas commit yang kini ada di jurnal.
      for (const op of [...rejectedOps.keys()]) if (seen.get(op)?.outcome === "commit") rejectedOps.delete(op);
      const peringatanLokal: string[] = [];
      if (journalWarning) peringatanLokal.push(journalWarning);
      if (result.error && result.error !== journalWarning) peringatanLokal.push(result.error);
      if (!peringatanLokal.length && journal?.pending?.length)
        peringatanLokal.push(`Jurnal rusak: ${pendingJournal.length} entri tidak diputar ulang dan disimpan sebagai pending untuk ditinjau`);
      else if (!peringatanLokal.length && pendingJournal.length)
        peringatanLokal.push(`${pendingJournal.length} entri jurnal disimpan sebagai pending untuk ditinjau`);
      for (const satu of peringatanLokal) if (satu.startsWith("Jurnal rusak")) ingatPeringatanJurnal(satu);
      catatPeringatan(
        `Jurnal/snapshot (revisi ${result.revision}) lebih lama dari salinan lokal (${localRevision}) — salinan lokal dipertahankan untuk tinjauan${peringatanLokal.length ? `; ${peringatanLokal.join("; ")}` : ""}`,
      );
      seedOpStamp();
      persistJournal();
      return;
    }
    project = result.project;
    revision = result.revision;
    history = result.history;
    applied = result.applied;
    pendingJournal = gabungPending5(pendingJournal, [...sisaRusak, ...result.pending]);
    // Gabungkan peringatan alih-alih saling menimpa: peringatan jurnal
    // robek/rusak dan galat putar ulang keduanya harus terlihat. Pada
    // pemulihan kedua jurnal sudah bersih (entri rusak tinggal sebagai
    // pending; ekor robek bahkan tidak tinggal sebagai pending), jadi
    // peringatan juga dipertahankan lewat peringatanJurnalTetap dan/atau
    // diturunkan dari pending yang dimuat agar tidak hilang hanya karena
    // rantai aktif kini sah.
    const peringatan: string[] = [];
    if (journalWarning) peringatan.push(journalWarning);
    if (result.error && result.error !== journalWarning) peringatan.push(result.error);
    if (!peringatan.length && journal?.pending?.length)
      peringatan.push(`Jurnal rusak: ${pendingJournal.length} entri tidak diputar ulang dan disimpan sebagai pending untuk ditinjau`);
    for (const satu of peringatan) if (satu.startsWith("Jurnal rusak")) ingatPeringatanJurnal(satu);
    if (peringatan.length) catatPeringatan(peringatan.join("; "));
    baseRevision = startRev;
    baseProject = startProject;
    entries = result.entries.filter((e) => e.revision > startRev);
    seen = new Map(Object.entries(seenPersisted).map(([op, rev]) => [op, { revision: rev, outcome: "commit" as const }]));
    for (const [op, v] of seenLama) if (!seen.has(op)) seen.set(op, v);
    for (const e of entries) seen.set(e.opId, { revision: e.revision, outcome: "commit" });
    for (const op of [...rejectedOps.keys()]) if (seen.get(op)?.outcome === "commit") rejectedOps.delete(op);
    commitLog = entries.map(commitOfEntry);
    // Bukti simpan tidak boleh mundur (snapshot lama < savedRevision eksplisit).
    if (snapValid) savedRevision = Math.max(savedRevision, snap!.revision);
    redoStack = result.redo;
    // Entri yang kini berhasil diputar ulang bukan lagi entri terpisah.
    for (const e of entries) separatedJournalOps.delete(e.opId);
    seedOpStamp();
    acks = recordAck(acks, windowId, revision);
    persistJournal();
    if (result.revision !== startRev) notify("recovery");
  }

  /**
   * Rekonsiliasi jurnal setelah split-brain: bila ada entri otoritas lain yang
   * belum dikenal di memori, putar ulang (rebase revisi ganda) dan nomori unik.
   */
  function rekonsiliasiJurnal(): void {
    if (role !== "authority" || !opts.journal) return;
    const j = opts.journal.load();
    if (!j || j.projectId !== projectId) return;
    const dikenal = new Set<string>([...entries.map((e) => e.opId), ...seen.keys(), ...applied.map((a) => a.opId)]);
    if (!j.entries.some((e) => e.revision > baseRevision && !dikenal.has(e.opId))) return;
    recover();
  }

  function commitOfEntry(e: O16JournalEntry): O16Commit {
    return {
      protocol: 1,
      kind: "commit",
      projectId,
      authorityId: windowId,
      epoch,
      revision: e.revision,
      baseRevision: Math.max(0, e.revision - 1),
      opId: e.opId,
      windowId: e.windowId,
      intent: e.intent,
      label: e.label,
      targets: e.targets,
      ...(e.command ? { command: e.command } : {}),
      ...(e.undoTarget !== undefined ? { undoTarget: e.undoTarget } : {}),
      at: e.at,
    };
  }

  // ---------- kepemimpinan ----------

  function becomeAuthority(): void {
    role = "authority";
    authorityId = windowId;
    // Epoch tidak boleh mundur: pesan/lease lama tidak boleh menurunkan epoch
    // yang sudah diketahui sesi ini (epoch hanya dipakai untuk menolak pesan basi).
    epoch = Math.max(epoch, lease?.epoch ?? 0);
    recover();
    windows = new Set([windowId]);
    acks = { [windowId]: revision };
    broadcastLease();
    broadcastWelcome();
    for (const intent of [...outboxRecord.pending]) processIntent(intent);
    publish();
  }

  function tryClaim(): void {
    // Port bersama yang melempar (IO/izin) tidak boleh menjatuhkan tick/pesan.
    try {
      tryClaimUnsafe();
    } catch (e) {
      lastError = `Klaim otoritas gagal: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  function tryClaimUnsafe(): void {
    const rec = opts.shared.read();
    const cur = rec && rec.projectId === projectId ? rec.lease : null;
    if (leaseValid(cur, now()) && cur.holder !== windowId) {
      lease = cur;
      epoch = Math.max(epoch, cur.epoch);
      if (role === "authority") demote("Lease diambil jendela lain");
      else role = "follower";
      return;
    }
    if (leaseValid(cur, now()) && cur.holder === windowId) {
      // Lease sendiri masih sah (mis. setelah reload): pakai apa adanya, jangan
      // menaikkan epoch dan memaksa jendela lain melakukan snapshot ulang.
      lease = cur;
      if (role !== "authority") becomeAuthority();
      return;
    }
    // Epoch tidak boleh mundur dari riwayat yang tersimpan (jurnal/snapshot)
    // maupun epoch yang sudah diadopsi sesi ini: bila catatan lease hilang,
    // klaim baru tetap lebih tinggi dari epoch lama.
    let jurnalEpoch = 0;
    try {
      const j = opts.journal?.load();
      if (j && j.projectId === projectId) jurnalEpoch = j.epoch;
    } catch {
      /* jurnal rusak: epoch sesi tetap dipakai */
    }
    let snapEpoch = 0;
    try {
      const s = opts.autosave?.load?.();
      if (s && s.project?.id === projectId) snapEpoch = s.epoch;
    } catch {
      /* snapshot rusak: epoch sesi tetap dipakai */
    }
    const angka = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.trunc(v) : 0);
    const floor = Math.max(angka(cur?.epoch), angka(lease?.epoch), angka(epoch), angka(jurnalEpoch), angka(snapEpoch));
    const next: O16Lease = { holder: windowId, epoch: floor + 1, expiresAt: now() + ttl };
    const nextRec: O16SharedRecord = { protocol: 1, projectId, lease: next };
    const expected = rec && rec.projectId === projectId ? rec : null;
    if (opts.shared.cas(expected, nextRec)) {
      lease = next;
      becomeAuthority();
      return;
    }
    const after = opts.shared.read();
    // Catatan bersama bisa milik proyek LAIN (store satu kunci di uji/lama):
    // jangan pernah mengadopsi lease proyek lain sebagai milik proyek ini.
    const afterLease = after && after.projectId === projectId ? after.lease : null;
    if (!afterLease) {
      lease = null;
      if (role === "authority") demote("Lease proyek ini tidak ada lagi di catatan bersama");
      else role = "candidate";
      return;
    }
    lease = afterLease;
    epoch = Math.max(epoch, lease.epoch);
    role = leaseValid(lease, now()) && lease.holder !== windowId ? "follower" : "candidate";
  }

  function demote(reason?: string): void {
    if (role !== "authority") return;
    role = "follower";
    if (lease) {
      // Otoritas berganti: klaim cakupan snapshot otoritas lama tidak berlaku.
      if (authorityId !== lease.holder) {
        snapshotAt = -1;
        snapshotAuthority = null;
      }
      authorityId = lease.holder;
      epoch = Math.max(epoch, lease.epoch);
    }
    // Demosi adalah bagian jalur welcome/state: gabung alasan ini, jangan
    // menimpa peringatan jurnal robek yang baru dipulihkan.
    if (reason) catatPeringatan(reason);
    sendHello();
    publish();
  }

  /**
   * Apakah otoritas ini harus menyerah kepada klaim `id`/`epoch`?
   * Hanya bila lease sendiri tidak sah/held lain, epoch pengirim lebih tinggi,
   * atau epoch sama DAN pengirim benar-benar pemegang lease di shared store.
   * Ini mencegah klaim palsu ber-epoch sama (mis. state basi setelah demosi) menurunkan otoritas sah.
   */
  function shouldYieldTo(id: string, ep: number): boolean {
    if (role !== "authority") return false;
    if (!lease || !leaseValid(lease, now()) || lease.holder !== windowId) return true;
    if (ep > lease.epoch) return true;
    if (ep < lease.epoch) return false;
    const rec = opts.shared.read();
    return !!rec && rec.projectId === projectId && rec.lease.holder === id && rec.lease.epoch === ep;
  }

  function adoptLease(msg: { holder: string; epoch: number; expiresAt: number }): boolean {
    if (msg.expiresAt <= now()) return false;
    const mine = leaseValid(lease, now()) ? lease! : null;
    const incoming: O16Lease = { holder: msg.holder, epoch: msg.epoch, expiresAt: msg.expiresAt };
    if (!mine) {
      // Epoch yang sudah diketahui sesi ini tidak boleh diturunkan lease basi.
      if (incoming.epoch < epoch) return false;
      lease = incoming;
      return true;
    }
    if (mine.holder === incoming.holder) {
      if (incoming.expiresAt <= mine.expiresAt) return false;
      lease = incoming;
      return true;
    }
    if (incoming.epoch !== mine.epoch) {
      if (incoming.epoch < mine.epoch) return false;
      lease = incoming;
      return true;
    }
    // Epoch sama, pemegang berbeda (split-brain): utamakan pemegang lease di shared
    // store; bila catatan tidak tersedia, ID terkecil menang agar tidak saling menyerah.
    const rec = opts.shared.read();
    if (rec && rec.projectId === projectId && rec.lease.epoch === incoming.epoch) {
      if (rec.lease.holder === incoming.holder) {
        lease = incoming;
        return true;
      }
      if (rec.lease.holder === mine.holder) return false;
    }
    if (incoming.holder < mine.holder) {
      lease = incoming;
      return true;
    }
    return false;
  }

  // ---------- intent lokal ----------

  function newIntent(input: O16SubmitInput | { intent: "undo" | "redo"; label?: string }): O16Intent {
    const isHistory = input.intent === "undo" || input.intent === "redo";
    const targets = isHistory ? [O16_HISTORY_TARGET] : (input as O16SubmitInput).targets;
    const command = isHistory ? undefined : (input as O16SubmitInput).command;
    const priceClaims = isHistory ? undefined : (input as O16SubmitInput).priceClaims;
    return {
      protocol: 1,
      kind: "intent",
      projectId,
      windowId,
      opId: nextOpId(),
      baseRevision: revision,
      intent: input.intent ?? "edit",
      label: input.label ?? (input.intent === "undo" ? "Urungkan" : "Ulangi"),
      targets,
      ...(priceClaims && priceClaims.length ? { priceClaims } : {}),
      ...(command ? { command } : {}),
      at: now(),
    };
  }

  function dispatch(intent: O16Intent): O16SubmitResult {
    outboxAdd(intent);
    if (role === "authority") processIntent(intent);
    else send(intent);
    return { ok: true, opId: intent.opId };
  }

  // ---------- penerapan commit ----------

  function applyRemoteCommit(c: O16Commit, ack = true): boolean {
    if (c.projectId !== projectId) return false;
    if (c.revision <= revision) {
      // Revisi yang sama bisa berasal dari cabang otoritas lain (split-brain).
      // Hanya ACK bila operasi ini memang ada di riwayat yang diterapkan, atau
      // sudah pasti tercakup snapshot otoritas yang sama; kalau tidak, ACK akan
      // menyembunyikan kehilangan data dari otoritas.
      const tercakupSnapshot = c.revision <= snapshotAt && c.authorityId === snapshotAuthority;
      if (tercakupSnapshot || applied.some((a) => a.opId === c.opId)) {
        if (ack) sendAck(revision, c.opId);
        return true;
      }
      sendSyncRequest(`Commit ${c.opId} revisi ${c.revision} bukan cabang lokal (revisi ${revision})`);
      return false;
    }
    if (c.revision !== revision + 1) {
      sendSyncRequest(`Celah commit: lokal ${revision}, diterima ${c.revision}`);
      return false;
    }
    if (c.intent === "undo") {
      const target = c.undoTarget ?? -1;
      const idx = history.map((h) => h.revision).lastIndexOf(target);
      if (idx < 0) {
        sendSyncRequest(`Undo revisi ${target} tidak ada di riwayat lokal`);
        return false;
      }
      if (idx !== history.length - 1) {
        // Undo hanya sah untuk langkah terakhir. Menerapkannya di tengah akan
        // membuang langkah sesudahnya tanpa commit pembatalnya.
        sendSyncRequest(`Undo revisi ${target} bukan langkah terakhir (lokal ${history[history.length - 1]?.revision})`);
        return false;
      }
      const undone = history[idx];
      project = undone.before;
      history = history.slice(0, idx);
      // Cermin tumpukan redo otoritas: undo yang sama juga membuka langkah redo.
      if (undone.command) {
        redoStack = [
          ...redoStack.slice(-(historyLimit - 1)),
          { label: undone.label, windowId: undone.windowId, targets: undone.targets, command: undone.command, ...(undone.priceClaims ? { priceClaims: undone.priceClaims } : {}) },
        ];
      } else {
        redoStack = [];
      }
    } else {
      const reducer = reducers.get(c.command?.type ?? "");
      if (!reducer) {
        sendSyncRequest(`Reducer "${c.command?.type ?? "?"}" tidak terdaftar`);
        return false;
      }
      const before = project;
      try {
        const res = reducer(project, c.command as O16Command, { projectId, revision: c.revision, opId: c.opId, windowId: c.windowId });
        if (!res.changed || res.project === project) {
          sendSyncRequest(`Reducer tidak mengubah proyek pada revisi ${c.revision}`);
          return false;
        }
        project = res.project;
        history = [
          ...history.slice(-(historyLimit - 1)),
          {
            revision: c.revision,
            opId: c.opId,
            label: c.label,
            windowId: c.windowId,
            intent: c.intent,
            before,
            targets: c.targets,
            ...(c.command ? { command: c.command } : {}),
          },
        ];
        // Edit baru membatalkan redo; redo yang diterapkan menghabiskan satu entri.
        if (c.intent === "redo") redoStack = redoStack.slice(0, -1);
        else redoStack = [];
      } catch (err) {
        sendSyncRequest(`Reducer gagal pada revisi ${c.revision}: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    }
    revision = c.revision;
    catatOpId(c.opId);
    applied = [...applied.slice(-(O16_MAX_APPLIED - 1)), { opId: c.opId, windowId: c.windowId, revision: c.revision, intent: c.intent, targets: c.targets, priceClaims: {} }];
    if (ack) sendAck(revision, c.opId);
    if (c.windowId === windowId) outboxRemove(c.opId);
    notify(c.intent === "undo" ? "undo" : c.intent === "redo" ? "redo" : "remote-commit", c.opId);
    publish();
    return true;
  }

  // ---------- otoritas: proses intent ----------

  function conflictOf(intent: O16Intent, code: O16RejectCode, reason: string, overlapping: string[], priceConflicts: O16Conflict["priceConflicts"]): O16Conflict {
    return { projectId, opId: intent.opId, windowId: intent.windowId, code, reason, currentRevision: revision, overlapping, priceConflicts, incoming: intent, at: now() };
  }

  function pushConflict(c: O16Conflict): void {
    conflicts = [...conflicts.slice(-(O16_MAX_CONFLICTS - 1)), c];
    try {
      opts.onConflict?.(c);
    } catch (e) {
      lastError = `Pendengar konflik gagal: ${e instanceof Error ? e.message : String(e)}`;
    }
  }

  function sendReject(intent: O16Intent, code: O16RejectCode, reason: string, extra: { conflict?: O16Conflict; revision?: number } = {}): void {
    const reject: O16Reject = {
      protocol: 1,
      kind: "reject",
      projectId,
      authorityId: windowId,
      windowId: intent.windowId,
      opId: intent.opId,
      revision: extra.revision ?? revision,
      code,
      reason,
      ...(extra.conflict ? { conflict: extra.conflict } : {}),
      at: now(),
    };
    rejectedOps.set(intent.opId, reject);
    if (rejectedOps.size > O16_MAX_SEEN) rejectedOps.delete(rejectedOps.keys().next().value as string);
    // Jangan menimpa catatan COMMIT dengan REJECT hanya karena kiriman duplikat:
    // dedup setelah reload bergantung pada catatan commit yang asli.
    const sebelumnya = seen.get(intent.opId);
    if (!sebelumnya || sebelumnya.outcome === "reject") seen.set(intent.opId, { revision: reject.revision, outcome: "reject" });
    if (intent.windowId === windowId) handleReject(reject);
    else send(reject);
  }

  function currentPrices(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const r of project.customResources ?? []) out[r.id] = r.price;
    for (const [k, v] of Object.entries(project.priceOv ?? {})) out[k] = v;
    return out;
  }

  function processIntent(intent: O16Intent): void {
    if (role !== "authority") return;
    if (intent.projectId !== projectId) return;
    windows.add(intent.windowId);
    acks = recordAck(acks, intent.windowId, intent.baseRevision);
    // Dedup yang pernah ditolak: kirim ulang keputusan asli bila masih ada.
    const priorReject = rejectedOps.get(intent.opId);
    // Penolakan lama tidak boleh menang atas commit yang kini ada di jurnal
    // (mis. operasi sama diterima otoritas lain saat split-brain): kirim ulang
    // keputusan DUPLICATE lewat jalur klasifikasi, bukan REJECT basi.
    if (priorReject && seen.get(intent.opId)?.outcome !== "commit") {
      const sebelumnya = seen.get(intent.opId);
      if (!sebelumnya || sebelumnya.outcome === "reject") seen.set(intent.opId, { revision: priorReject.revision, outcome: "reject" });
      if (intent.windowId === windowId) handleReject(priorReject);
      else send(priorReject);
      return;
    }
    if (intent.baseRevision < journalBase()) {
      const c = conflictOf(intent, "STALE", `Jendela tertinggal (dasar revisi ${intent.baseRevision}, otoritas mempertahankan riwayat sejak ${journalBase()}) — muat ulang lalu ulangi`, [], []);
      pushConflict(c);
      sendReject(intent, "STALE", c.reason, { conflict: c });
      return;
    }
    // Jangan hanya memakai 200 operasi terakhir: dasar intent masih boleh berada
    // di dalam riwayat jurnal, jadi benturan target/harga harus diperiksa sejak
    // dasar itu (entri jurnal memuat target dan klaim harga yang sama).
    const appliedPenuh = (() => {
      const byOp = new Map<string, O16AppliedOp>();
      for (const e of entries) {
        if (e.revision <= journalBase()) continue;
        byOp.set(e.opId, {
          opId: e.opId,
          windowId: e.windowId,
          revision: e.revision,
          intent: e.intent,
          targets: e.targets,
          priceClaims: claimsRecord(e.priceClaims),
        });
      }
      for (const a of applied) byOp.set(a.opId, a);
      return [...byOp.values()].sort((a, b) => a.revision - b.revision);
    })();
    const decision = classifyIntent({ intent, currentRevision: revision, currentPrices: currentPrices(), seen, applied: appliedPenuh });
    if (decision.decision === "duplicate") {
      sendReject(intent, "DUPLICATE", `Operasi ${intent.opId} sudah diterima sebelumnya`, { revision: decision.revision ?? revision });
      return;
    }
    if (decision.decision === "no-change") {
      const c = conflictOf(intent, "NO_CHANGE", decision.reason, [], []);
      pushConflict(c);
      sendReject(intent, "NO_CHANGE", decision.reason, { conflict: c });
      return;
    }
    if (decision.decision === "conflict") {
      const c = conflictOf(intent, decision.code, decision.reason, decision.overlapping, decision.priceConflicts);
      pushConflict(c);
      sendReject(intent, decision.code, decision.reason, { conflict: c });
      return;
    }
    if (intent.intent === "undo") {
      applyUndo(intent);
      return;
    }
    if (intent.intent === "redo") {
      applyRedo(intent);
      return;
    }
    const reducer = reducers.get(intent.command?.type ?? "");
    if (!reducer) {
      sendReject(intent, "UNKNOWN_COMMAND", `Perintah "${intent.command?.type ?? "?"}" tidak dikenal otoritas`);
      return;
    }
    let res: O16ReducerResult;
    try {
      // Revisi konteks = revisi commit yang akan dibuat (bukan revisi lama),
      // sama dengan konteks reducer saat replay/penerapan commit remote.
      res = reducer(project, intent.command as O16Command, { projectId, revision: revision + 1, opId: intent.opId, windowId: intent.windowId });
    } catch (err) {
      sendReject(intent, "REDUCER_FAILED", `Reducer gagal: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (!res.changed || res.project === project) {
      const c = conflictOf(intent, "NO_CHANGE", res.reason ?? "Perubahan tidak menghasilkan apa pun", [], []);
      pushConflict(c);
      sendReject(intent, "NO_CHANGE", c.reason, { conflict: c });
      return;
    }
    commitIntent(intent, res.project);
  }

  function applyUndo(intent: O16Intent): void {
    if (intent.baseRevision !== revision) {
      const c = conflictOf(intent, "STALE", `Riwayat berubah sejak revisi ${intent.baseRevision} (otoritas ${revision})`, [O16_HISTORY_TARGET], []);
      pushConflict(c);
      sendReject(intent, "STALE", c.reason, { conflict: c });
      return;
    }
    const top = history[history.length - 1];
    if (!top) {
      sendReject(intent, "NO_HISTORY", "Tidak ada langkah untuk diurungkan");
      return;
    }
    // Riwayat baru diubah SETELAH commit benar-benar diterima: penolakan jurnal
    // penuh tidak boleh menghapus langkah undo yang tidak jadi diterapkan.
    if (!commitIntent(intent, top.before, { undoTarget: top.revision, keepRedo: true, source: "undo" })) return;
    history = history.slice(0, -1);
    if (top.command) {
      redoStack = [...redoStack.slice(-(historyLimit - 1)), { label: top.label, windowId: top.windowId, targets: top.targets, command: top.command, ...(top.priceClaims ? { priceClaims: top.priceClaims } : {}) }];
    }
  }

  function applyRedo(intent: O16Intent): void {
    if (intent.baseRevision !== revision) {
      const c = conflictOf(intent, "STALE", `Riwayat berubah sejak revisi ${intent.baseRevision} (otoritas ${revision})`, [O16_HISTORY_TARGET], []);
      pushConflict(c);
      sendReject(intent, "STALE", c.reason, { conflict: c });
      return;
    }
    const top = redoStack[redoStack.length - 1];
    if (!top) {
      sendReject(intent, "NO_HISTORY", "Tidak ada langkah untuk diulangi");
      return;
    }
    const reducer = reducers.get(top.command.type);
    if (!reducer) {
      sendReject(intent, "UNKNOWN_COMMAND", `Perintah "${top.command.type}" tidak dikenal otoritas`);
      return;
    }
    let res: O16ReducerResult;
    try {
      res = reducer(project, top.command, { projectId, revision: revision + 1, opId: intent.opId, windowId: intent.windowId });
    } catch (err) {
      sendReject(intent, "REDUCER_FAILED", `Reducer gagal: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    if (!res.changed || res.project === project) {
      sendReject(intent, "REDUCER_FAILED", res.reason ?? "Ulangi tidak dapat diterapkan pada keadaan sekarang");
      return;
    }
    const ok = commitIntent(
      { ...intent, command: top.command, targets: top.targets, ...(top.priceClaims ? { priceClaims: top.priceClaims } : {}), label: `Ulangi: ${top.label}` },
      res.project,
      { keepRedo: true, source: "redo" },
    );
    // Hanya habiskan entri redo bila commit benar-benar diterima.
    if (ok) redoStack = redoStack.slice(0, -1);
  }

  function commitIntent(intent: O16Intent, next: Project, o: { undoTarget?: number; keepRedo?: boolean; source?: O16ProjectSource } = {}): boolean {
    if (entries.length >= O16_MAX_JOURNAL_ENTRIES) {
      autosaveNow();
      if (entries.length >= O16_MAX_JOURNAL_ENTRIES) {
        sendReject(intent, "INVALID", "Jurnal penuh dan autosave belum berhasil memadatkannya — simpan proyek lalu ulangi");
        return false;
      }
    }
    const before = project;
    // Transaksi: bila jurnal tidak dapat ditulis, seluruh perubahan memori
    // dikembalikan dan intent tetap di outbox untuk dicoba lagi. Jangan pernah
    // menghapus antrean draf sebelum catatannya benar-benar tersimpan.
    const sebelum = { project, revision, entries, history, redoStack, applied, acks, commitLog };
    const seenAda = seen.has(intent.opId);
    const seenNilai = seen.get(intent.opId);
    const pulihkan = () => {
      project = sebelum.project;
      revision = sebelum.revision;
      entries = sebelum.entries;
      history = sebelum.history;
      redoStack = sebelum.redoStack;
      applied = sebelum.applied;
      acks = sebelum.acks;
      commitLog = sebelum.commitLog;
      if (seenAda) seen.set(intent.opId, seenNilai!);
      else seen.delete(intent.opId);
      publish();
    };
    project = next;
    revision += 1;
    const entry = appendJournalEntry(entries, {
      seq: nextSeq(),
      revision,
      opId: intent.opId,
      windowId: intent.windowId,
      at: now(),
      intent: intent.intent,
      label: intent.label,
      targets: intent.targets,
      ...(intent.command ? { command: intent.command } : {}),
      ...(intent.priceClaims ? { priceClaims: intent.priceClaims } : {}),
      ...(o.undoTarget !== undefined ? { undoTarget: o.undoTarget } : {}),
    });
    entries = [...entries, entry];
    // Catat commit SEBELUM jurnal ditulis agar `seen` yang dipersist memuat op ini.
    seen.set(intent.opId, { revision, outcome: "commit" });
    let ditambahkan = false;
    try {
      ditambahkan = opts.journal?.append?.(entry, { projectId, epoch, baseRevision }) ?? false;
    } catch (e) {
      lastError = `Jurnal gagal menambahkan entri: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (!ditambahkan) ditambahkan = persistJournal();
    if (!ditambahkan) {
      pulihkan();
      return false;
    }
    if (intent.intent !== "undo") {
      history = [
        ...history.slice(-(historyLimit - 1)),
        {
          revision,
          opId: intent.opId,
          label: intent.label,
          windowId: intent.windowId,
          intent: intent.intent,
          before,
          targets: intent.targets,
          ...(intent.command ? { command: intent.command } : {}),
          ...(intent.priceClaims ? { priceClaims: intent.priceClaims } : {}),
        },
      ];
      if (!o.keepRedo) redoStack = [];
    }
    applied = [...applied.slice(-(O16_MAX_APPLIED - 1)), { opId: intent.opId, windowId: intent.windowId, revision, intent: intent.intent, targets: intent.targets, priceClaims: claimsRecord(intent.priceClaims) }];
    acks = recordAck(acks, windowId, revision);
    const commit: O16Commit = {
      protocol: 1,
      kind: "commit",
      projectId,
      authorityId: windowId,
      epoch,
      revision,
      baseRevision: intent.baseRevision,
      opId: intent.opId,
      windowId: intent.windowId,
      intent: intent.intent,
      label: intent.label,
      targets: intent.targets,
      ...(intent.command ? { command: intent.command } : {}),
      ...(o.undoTarget !== undefined ? { undoTarget: o.undoTarget } : {}),
      at: now(),
    };
    commitLog = [...commitLog.slice(-(maxDelta * 2)), commit];
    outboxRemove(intent.opId);
    catatOpId(intent.opId);
    send(commit);
    notify(o.source ?? "authority-commit", intent.opId);
    publish();
    return true;
  }

  // ---------- penolakan ----------

  function handleReject(reject: O16Reject): void {
    if (reject.windowId !== windowId) return;
    catatOpId(reject.opId);
    const intent = outboxRecord.pending.find((i) => i.opId === reject.opId);
    if (intent && reject.code !== "DUPLICATE") outboxPark(intent);
    if (intent && reject.code === "DUPLICATE") outboxRemove(intent.opId);
    if (reject.code === "DUPLICATE") {
      // Bila operasi itu tidak ada di riwayat lokal, kita mungkin berada di
      // cabang lain pada revisi yang sama: minta keadaan otoritas, bukan diam.
      if (reject.revision > revision || !applied.some((a) => a.opId === reject.opId)) {
        sendSyncRequest(`Operasi ${reject.opId} sudah diterima otoritas pada revisi ${reject.revision}`);
      }
      return;
    }
    // Otoritas lokal sudah mencatat konflik saat memproses; jangan gandakan.
    if (reject.conflict) {
      if (!conflicts.some((c) => c.opId === reject.conflict!.opId)) pushConflict(reject.conflict);
    } else if (intent && !conflicts.some((c) => c.opId === intent.opId)) {
      pushConflict(conflictOf(intent, reject.code, reject.reason, [], []));
    }
    publish();
  }

  // ---------- penerimaan pesan ----------

  function onLease(msg: { holder: string; epoch: number; expiresAt: number }): void {
    if (adoptLease(msg)) {
      epoch = Math.max(epoch, msg.epoch);
      if (role === "authority" && leaseValid(lease, now()) && lease!.holder !== windowId) demote(`Lease diambil ${lease!.holder} (epoch ${lease!.epoch})`);
      else if (role !== "authority") role = "follower";
      publish();
    }
    if (role !== "authority" && !leaseValid(lease, now())) tryClaim();
  }

  function onHello(msg: { windowId: string; lastRevision: number; lastEpoch?: number }): void {
    if (role !== "authority") {
      if (leaseValid(lease, now()) && lease!.holder !== windowId) return;
      tryClaim();
      return;
    }
    // Gabung ulang setelah split-brain: entri otoritas lain di jurnal harus
    // diputar ulang sebelum snapshot dikirim (O9-04/O9-07).
    const revSebelum = revision;
    rekonsiliasiJurnal();
    windows.add(msg.windowId);
    // Klien dari epoch lain tidak boleh mewarisi ACK lama: snapshot/delta untuk
    // epoch ini harus benar-benar terkirim dan di-ACK.
    if (msg.lastEpoch !== undefined && msg.lastEpoch !== epoch) acks = forgetAckWindow(acks, msg.windowId);
    acks = recordAck(acks, msg.windowId, Math.min(msg.lastRevision, revision));
    if (msg.lastRevision > revision) {
      // Klien lebih maju dari otoritas setelah rekonsiliasi: snapshot/delta
      // otoritas yang lebih lama tidak dapat menimpanya dan welcome berulang
      // hanya memancing hello balasan tanpa akhir (sinkron: stack overflow;
      // asinkron: badai pesan). Beri tahu cukup sekali per keadaan yang
      // sama; kunci disimpan sebelum mengirim agar hello balasan yang
      // datang sinkron langsung berhenti. Bila revisi otoritas/klien atau
      // epoch berubah, welcome ini dikirim lagi pada hello berikutnya.
      const key = `${msg.windowId}:${epoch}:${revision}:${msg.lastRevision}`;
      if (lastNewerClientWelcomeKey !== key) {
        lastNewerClientWelcomeKey = key;
        broadcastWelcome(msg.windowId);
      }
      publish();
      return;
    }
    broadcastWelcome(msg.windowId);
    if (revision !== revSebelum) {
      // Revisi bergeser karena rebase: delta berbasis nomor revisi lama tidak
      // mungkin menyambung, jadi kirim snapshot penuh untuk jendela ini.
      sendStateSnapshot("Rekonsiliasi jurnal setelah split-brain", msg.windowId);
      publish();
      return;
    }
    const plan = planSync({ clientEpoch: msg.lastEpoch, clientRevision: Math.min(msg.lastRevision, revision), authorityEpoch: epoch, authorityRevision: revision, commits: commitLog, maxDelta });
    if (plan.mode === "delta") sendStateDelta(msg.windowId, plan.commits);
    else if (plan.mode === "snapshot") sendStateSnapshot(`Sinkron penuh: ${plan.reason}`, msg.windowId);
    publish();
  }

  function sendStateSnapshot(reason: string, target?: string): void {
    const msg: O16State = {
      protocol: 1,
      kind: "state",
      projectId,
      authorityId: windowId,
      epoch,
      revision,
      mode: "snapshot",
      snapshot: { project, revision },
      reason,
      ...(target ? { targetWindowId: target } : {}),
      at: now(),
    };
    send(msg);
  }
  function sendStateDelta(windowIdTarget: string, commits: O16Commit[]): void {
    if (!commits.length) return;
    const msg: O16State = {
      protocol: 1,
      kind: "state",
      projectId,
      authorityId: windowId,
      epoch,
      revision,
      mode: "delta",
      commits,
      reason: `Delta ke ${windowIdTarget}`,
      targetWindowId: windowIdTarget,
      at: now(),
    };
    send(msg);
  }

  function onWelcome(msg: O16Welcome): void {
    if (msg.targetWindowId && msg.targetWindowId !== windowId) return;
    if (msg.authorityId === windowId) return;
    if (role === "authority") {
      if (!shouldYieldTo(msg.authorityId, msg.epoch)) return;
      demote(`Otoritas ${msg.authorityId} epoch ${msg.epoch}`);
      // Demosi mengadopsi pemegang lease yang sah; welcome epoch lebih lama
      // tidak boleh mengganti alamat ACK kembali ke otoritas lama.
      if (msg.epoch < epoch) return;
    } else {
      // Welcome dari epoch lama tidak boleh mengganti otoritas yang lebih baru
      // (ACK bisa salah alamat dan delta hilang). Epoch sama: hanya percaya bila
      // shell mencatat pengirim sebagai pemegang lease.
      if (msg.epoch < epoch) return;
      if (msg.epoch === epoch && authorityId && authorityId !== msg.authorityId) {
        const rec = opts.shared.read();
        if (!rec || rec.projectId !== projectId || rec.lease.holder !== msg.authorityId) return;
      }
    }
    if (authorityId !== msg.authorityId) {
      snapshotAt = -1;
      snapshotAuthority = null;
    }
    authorityId = msg.authorityId;
    epoch = Math.max(epoch, msg.epoch);
    if (role !== "authority") {
      if (msg.revision > revision) sendSyncRequest("Welcome dari otoritas");
      // Konfirmasi revisi yang sama agar otoritas berhenti menganggap kita
      // belum ACK (mis. setelah reject DUPLICATE tanpa delta baru).
      else if (msg.revision === revision) sendAck(revision);
      // Kita lebih maju dari otoritas (cabang lama): beri tahu agar otoritas
      // merekonsiliasi jurnal, bukan diam menunggu snapshot yang lebih lama.
      // Pemberitahuan cukup sekali per tupel keadaan: welcome balasan pada
      // revisi yang sama berarti otoritas sudah menerima pemberitahuan ini
      // dan tetap berada di revisi tersebut, jadi hello lagi hanya berputar
      // (sinkron: rekursi tak berujung/stack overflow; asinkron: pesan
      // berulang tak berhenti). Kunci disimpan SEBELUM mengirim hello agar
      // balasan sinkron terdeteksi sebagai keadaan yang sama. Revisi lokal,
      // revisi otoritas, epoch, atau otoritas yang berubah membuka kunci
      // ini lagi, sehingga sinkronisasi sah berikutnya tidak ditolak.
      // Pesan ini DIGABUNG ke peringatan yang ada, bukan menimpanya: bila
      // salinan ini baru dipulihkan dari jurnal ekor robek, peringatan
      // "Jurnal rusak … robek" tidak tersisa sebagai pending sehingga
      // lastError/peringatanJurnalTetap adalah satu-satunya catatannya.
      // Menimpanya di sini akan menghapus peringatan itu hanya karena
      // welcome otoritas yang lebih lama diterima.
      else {
        const key = `${msg.authorityId}:${msg.epoch}:${revision}:${msg.revision}`;
        if (newerLocalNotifyKey !== key) {
          newerLocalNotifyKey = key;
          catatPeringatan(
            `Salinan lokal (revisi ${revision}) lebih maju dari otoritas ${msg.authorityId} (revisi ${msg.revision}) — salinan lokal dipertahankan, otoritas diberi tahu untuk rekonsiliasi jurnal`,
          );
          sendHello();
        }
      }
    }
  }

  function onState(msg: O16State): void {
    if (msg.targetWindowId && msg.targetWindowId !== windowId) return;
    if (msg.authorityId === windowId) return;
    if (msg.epoch < epoch) return;
    if (role === "authority") {
      if (!shouldYieldTo(msg.authorityId, msg.epoch)) return;
      demote(`State dari otoritas ${msg.authorityId} epoch ${msg.epoch}`);
      // State dari epoch di bawah lease sah tidak boleh mengarahkan ACK mundur.
      if (msg.epoch < epoch) return;
    } else if (msg.epoch === epoch && authorityId && authorityId !== msg.authorityId) {
      // Epoch sama tetapi pengirim berbeda: hanya percaya pemegang lease.
      const rec = opts.shared.read();
      if (!rec || rec.projectId !== projectId || rec.lease.holder !== msg.authorityId) return;
    }
    if (authorityId !== msg.authorityId) {
      snapshotAt = -1;
      snapshotAuthority = null;
    }
    authorityId = msg.authorityId;
    epoch = Math.max(epoch, msg.epoch);
    role = "follower";
    if (msg.mode === "snapshot" && msg.snapshot) {
      if (msg.snapshot.revision > revision) {
        project = msg.snapshot.project;
        revision = msg.snapshot.revision;
        history = [];
        redoStack = [];
        applied = [];
        commitLog = [];
        // Retry commit lama dari otoritas ini tidak boleh dianggap cabang asing.
        snapshotAt = msg.snapshot.revision;
        snapshotAuthority = msg.authorityId;
        sendAck(revision);
        notify("snapshot");
      } else if (msg.snapshot.revision === revision) {
        // Revisi sama tetapi isi berbeda = split-brain. Jangan timpa edit lokal;
        // minta otoritas merekonsiliasi jurnal lalu kirim snapshot baru.
        if (o16CanonicalJson(msg.snapshot.project) === o16CanonicalJson(project)) {
          snapshotAt = revision;
          snapshotAuthority = msg.authorityId;
          sendAck(revision);
        } else {
          catatPeringatan(`Snapshot otoritas pada revisi sama (${revision}) berbeda isi — salinan lokal dipertahankan, menunggu rekonsiliasi jurnal`);
          sendSyncRequest("Snapshot berbeda pada revisi sama");
        }
      } else {
        catatPeringatan(`Snapshot otoritas (revisi ${msg.snapshot.revision}) lebih lama dari salinan lokal (revisi ${revision}) — salinan lokal dipertahankan`);
      }
      publish();
      return;
    }
    let last = revision;
    for (const c of msg.commits ?? []) {
      if (!applyRemoteCommit(c, false)) return;
      last = c.revision;
    }
    if (last >= revision) sendAck(revision);
    publish();
  }

  function onCommit(msg: O16Commit): void {
    if (msg.authorityId === windowId && role === "authority") {
      // Commit sendiri sudah diterapkan sebelum disiarkan.
      return;
    }
    if (msg.epoch < epoch) {
      // Commit otoritas lama setelah epoch baru tidak boleh diterapkan; minta
      // otoritas sah mengirim keadaan yang menutup revisi ini.
      sendSyncRequest(`Commit epoch ${msg.epoch} lebih lama dari epoch lokal ${epoch}`);
      return;
    }
    if (msg.epoch === epoch && authorityId && authorityId !== msg.authorityId) {
      const rec = opts.shared.read();
      if (rec && rec.projectId === projectId && rec.lease.holder === authorityId) {
        sendSyncRequest(`Commit dari ${msg.authorityId}, otoritas sah ${authorityId}`);
        return;
      }
    }
    if (role === "authority" && msg.authorityId !== windowId) {
      // Commit dari otoritas lain: bila lease sah miliknya, serahkan peran
      // sebelum menerapkan; bila bukan, jangan terapkan commit cabang asing.
      if (!shouldYieldTo(msg.authorityId, msg.epoch)) {
        sendSyncRequest(`Commit dari ${msg.authorityId}, otoritas sah ${windowId}`);
        return;
      }
      demote(`Commit dari otoritas ${msg.authorityId} epoch ${msg.epoch}`);
      if (msg.epoch < epoch) {
        sendSyncRequest(`Commit epoch ${msg.epoch} lebih lama dari epoch lokal ${epoch}`);
        return;
      }
    }
    if (authorityId !== msg.authorityId) {
      snapshotAt = -1;
      snapshotAuthority = null;
    }
    authorityId = msg.authorityId;
    if (msg.epoch > epoch) epoch = msg.epoch;
    applyRemoteCommit(msg);
  }

  function onAck(msg: O16Ack): void {
    if (role !== "authority") return;
    // ACK yang dialamatkan ke otoritas lain (epoch sama, cabang lain) tidak boleh
    // menandai jendela ini sudah menerima commit kita.
    if (msg.authorityId !== windowId) return;
    if (msg.epoch !== epoch) return;
    // Jendela yang meng-ACK adalah peserta hidup: catat agar ACK yang hilang
    // kemudian benar-benar dikirim ulang, bukan dianggap tidak ada.
    windows.add(msg.windowId);
    acks = recordAck(acks, msg.windowId, msg.revision);
    publish();
  }

  function onIntent(msg: O16Intent): void {
    if (role !== "authority") return;
    processIntent(msg);
  }

  function onBye(msg: O16Bye): void {
    windows.delete(msg.windowId);
    acks = forgetAckWindow(acks, msg.windowId);
    publish();
  }

  function receive(msg: O16Message): void {
    // Satu pesan rusak/port yang melempar tidak boleh menghentikan kanal pesan
    // atau kehilangan keadaan yang sudah sah: laporkan lewat status.
    try {
      receiveUnsafe(msg);
    } catch (e) {
      const jenis = (msg as { kind?: unknown } | null)?.kind;
      lastError = `Pesan ${typeof jenis === "string" ? jenis : "?"} gagal diproses: ${e instanceof Error ? e.message : String(e)}`;
      try {
        publish();
      } catch {
        /* status pun tidak dapat dilaporkan */
      }
    }
  }

  function receiveUnsafe(msg: O16Message): void {
    if (closed) return;
    // Jalur objek (BroadcastChannel/event) tidak melewati parseO16Message: batas
    // ukuran tetap harus ditegakkan sebelum validasi/penyalinan.
    let ukuran: number;
    try {
      ukuran = JSON.stringify(msg)?.length ?? 0;
    } catch {
      lastError = "Pesan tidak dapat diserialisasi sebagai JSON; ditolak";
      publish();
      return;
    }
    if (ukuran > O16_MAX_MESSAGE_CHARS) {
      lastError = `Pesan ${ukuran} karakter melebihi batas ${O16_MAX_MESSAGE_CHARS}; ditolak`;
      publish();
      return;
    }
    const errors = validateO16Message(msg);
    if (errors.length) {
      lastError = `Pesan ditolak: ${errors.join("; ")}`;
      publish();
      return;
    }
    if (msg.projectId !== projectId) return;
    switch (msg.kind) {
      case "lease": onLease(msg); break;
      case "hello": onHello(msg); break;
      case "sync-request": onHello({ windowId: msg.windowId, lastRevision: msg.lastRevision, lastEpoch: msg.lastEpoch }); break;
      case "welcome": onWelcome(msg); break;
      case "state": onState(msg); break;
      case "commit": onCommit(msg); break;
      case "ack": onAck(msg); break;
      case "intent": onIntent(msg); break;
      case "reject": handleReject(msg); break;
      case "bye": onBye(msg); break;
      case "ping": if (role === "authority") broadcastLease(); break;
    }
  }

  // ---------- tick & autosave ----------

  function tick(): void {
    if (closed) return;
    // Port bersama/transport boleh melempar (IO, izin, kuota): satu tick gagal
    // tidak boleh menghentikan mesin atau kehilangan keadaan yang sudah sah.
    try {
      tickUnsafe();
    } catch (e) {
      lastError = `Tick gagal: ${e instanceof Error ? e.message : String(e)}`;
      try {
        publish();
      } catch {
        /* status pun tidak dapat dilaporkan */
      }
    }
  }

  function tickUnsafe(): void {
    if (closed) return;
    if (role === "authority" && lease) {
      if (lease.expiresAt - now() < ttl / 2) {
        const renewed = leaseRenew(lease, windowId, now(), ttl);
        if (renewed) {
          const rec = opts.shared.read();
          if (rec && rec.projectId === projectId && rec.lease.holder === windowId && rec.lease.epoch === lease.epoch && opts.shared.cas(rec, { ...rec, lease: renewed })) {
            lease = renewed;
            broadcastLease();
          } else {
            const after = opts.shared.read();
            const afterLease = after && after.projectId === projectId ? after.lease : null;
            const diadopsi = afterLease ? adoptLease(afterLease) : false;
            // Catatan bersama hilang/kedaluwarsa: lepaskan lease lokal agar jalur
            // klaim di bawah menulis ulang dengan epoch yang lebih tinggi, bukan
            // terus menjadi otoritas dengan lease yang tidak ada di shell.
            if (!diadopsi && !leaseValid(afterLease, now())) lease = null;
            if (leaseValid(lease, now()) && lease!.holder !== windowId) demote(`Lease hilang saat perpanjangan (${lease!.holder})`);
          }
        }
      }
    }
    // Periksa ulang peran: demosi di atas tidak boleh dilanjutkan dengan retry ACK
    // yang mengaku otoritas (O9-06).
    if (role === "authority" && lease) {
      if (now() - lastAckRetryAt >= ackRetry) {
        const others = [...windows].filter((w) => w !== windowId);
        const un = unackedWindows(acks, others, revision);
        if (un.length) {
          for (const target of un) {
            const from = acks[target] ?? 0;
            const plan = planSync({ clientEpoch: epoch, clientRevision: from, authorityEpoch: epoch, authorityRevision: revision, commits: commitLog, maxDelta });
            if (plan.mode === "delta") sendStateDelta(target, plan.commits);
            else if (plan.mode === "snapshot") sendStateSnapshot(`ACK hilang s.d. revisi ${revision}`, target);
          }
          lastAckRetryAt = now();
        }
      }
    } else if (!leaseValid(lease, now())) {
      tryClaim();
    }
    // Kirim ulang intent yang belum dikonfirmasi (idempoten di otoritas via opId).
    for (const intent of outboxRecord.pending) if (now() - intent.at >= ackRetry) send(intent);
  }

  function autosaveNow(o: { force?: boolean } = {}): O16AutosaveResult {
    if (closed) return { ran: false, reason: "Jendela sudah ditutup" };
    const decision: O16AutosaveDecision = decideAutosave({
      isAuthority: role === "authority",
      leaseHolder: lease?.holder ?? null,
      self: windowId,
      now: now(),
      currentRevision: revision,
      savedRevision,
      inFlight: autosaveInFlight,
      lastAttemptAt: lastAutosaveAt,
      minIntervalMs: autosaveMin,
      failures: autosaveFailures,
      force: o.force,
    });
    if (!decision.run) return { ran: false, reason: decision.reason };
    if (!opts.autosave) return { ran: false, reason: "Port autosave belum terpasang" };
    const ticketRevision = revision;
    const ticketEpoch = epoch;
    const written = project;
    autosaveInFlight = true;
    lastAutosaveAt = now();
    let outcome: O16AutosaveOutcome;
    try {
      outcome = opts.autosave.save({ projectId, windowId, revision: ticketRevision, epoch: ticketEpoch, project: written });
    } catch (err) {
      outcome = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    autosaveInFlight = false;
    if (!outcome.ok) {
      autosaveFailures += 1;
      lastError = `Autosave gagal: ${outcome.error}`;
      publish();
      return { ran: true, ok: false, reason: outcome.error, revision: ticketRevision };
    }
    autosaveFailures = 0;
    if (role !== "authority" || lease?.epoch !== ticketEpoch) {
      // Tulisan terjadi tetapi kepemimpinan berubah; jangan klaim tersimpan untuk revisi baru.
      publish();
      return { ran: true, ok: true, reason: "Tertulis, tetapi otoritas berubah saat menyimpan", revision: ticketRevision, savedAt: outcome.savedAt };
    }
    if (ticketRevision > savedRevision) savedRevision = ticketRevision;
    compaction(ticketRevision, written);
    publish();
    return { ran: true, ok: true, reason: `Tersimpan revisi ${ticketRevision}`, revision: ticketRevision, savedAt: outcome.savedAt };
  }

  // ---------- API ----------

  function start(): void {
    if (started || closed) return;
    started = true;
    try {
      unsubscribe = opts.transport.onMessage(receive);
    } catch (e) {
      // Transport rusak: sesi tetap hidup untuk menyimpan/melaporkan, bukan crash.
      unsubscribe = null;
      lastError = `Transport gagal berlangganan: ${e instanceof Error ? e.message : String(e)}`;
    }
    let loaded: O16OutboxRecord = { pending: [], parked: [] };
    try {
      loaded = opts.outbox?.load() ?? loaded;
    } catch (e) {
      // Outbox rusak tidak boleh mencegah jendela dibuka; antrean di memori tetap.
      lastError = `Outbox gagal dibaca: ${e instanceof Error ? e.message : String(e)}`;
    }
    const valid = (list: O16Intent[]) =>
      list.filter((i) => validateO16Message(i).length === 0 && i.windowId === windowId && i.projectId === projectId);
    const dropped = [...loaded.pending, ...loaded.parked].filter((i) => validateO16Message(i).length > 0 || i.windowId !== windowId).length;
    if (dropped) lastError = `${dropped} intent outbox lama tidak sah dan diabaikan (bukan dari jendela ini)`;
    // Gabung dengan antrean di memori: penyimpanan yang sempat gagal (kuota)
    // tidak boleh menghapus intent yang belum dikonfirmasi saat buka ulang.
    const gabung = (a: readonly O16Intent[], b: readonly O16Intent[]): O16Intent[] => {
      const map = new Map<string, O16Intent>();
      for (const i of [...a, ...b]) if (!map.has(i.opId)) map.set(i.opId, i);
      return [...map.values()];
    };
    const pending = gabung(outboxRecord.pending, valid(loaded.pending));
    const adaPending = new Set(pending.map((i) => i.opId));
    const parked = gabung(outboxRecord.parked, valid(loaded.parked)).filter((i) => !adaPending.has(i.opId));
    outboxRecord = { pending, parked };
    seedOpStamp();
    tryClaim();
    if (role !== "authority") {
      sendHello();
      // Kirim ulang intent tertunda (mis. setelah jendela ditutup/crash): opId sama,
      // otoritas akan mendeteksi duplikat bila sudah pernah diterapkan.
      for (const intent of outboxRecord.pending) send(intent);
      // Status "closed" dari sesi sebelumnya tidak boleh tertinggal setelah gabung ulang.
      publish();
    }
  }

  function stop(): void {
    unsubscribe?.();
    unsubscribe = null;
    started = false;
  }

  function rejoin(): void {
    if (closed) closed = false;
    if (!started) start();
    else {
      sendHello();
      for (const intent of outboxRecord.pending) send(intent);
    }
  }

  function close(): void {
    if (closed) return;
    if (role === "authority" && lease) {
      // Pelepasan lease bersifat best-effort: kegagalan penyimpanan tidak boleh
      // mencegah bye/outbox tersimpan dan jendela tetap ditutup dengan jujur.
      try {
        const rec = opts.shared.read();
        if (rec && rec.projectId === projectId && rec.lease.holder === windowId && rec.lease.epoch === lease.epoch) {
          const released: O16Lease = { holder: windowId, epoch: rec.lease.epoch + 1, expiresAt: 0 };
          opts.shared.cas(rec, { ...rec, lease: released });
          send({ protocol: 1, kind: "lease", projectId, holder: windowId, epoch: released.epoch, expiresAt: 0, at: now() });
        }
      } catch (e) {
        lastError = `Lease gagal dilepas: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    const bye: O16Bye = { protocol: 1, kind: "bye", projectId, windowId, lastRevision: revision, pending: outboxRecord.pending.length, at: now() };
    send(bye);
    persistOutbox();
    closed = true;
    stop();
    publish();
  }

  function submit(input: O16SubmitInput): O16SubmitResult {
    if (closed) return { ok: false, reason: "Jendela sudah ditutup" };
    const commandErrors = validateO16Command(input.command);
    if (commandErrors.length) return { ok: false, reason: commandErrors.join("; ") };
    const targets = [...new Set(input.targets.filter((t) => typeof t === "string" && t.length > 0 && t.length <= 300))];
    if (!targets.length) return { ok: false, reason: "Target stabil wajib diisi" };
    const intent = newIntent({ ...input, targets });
    const errors = validateO16Message(intent);
    if (errors.length) return { ok: false, reason: errors.join("; ") };
    return dispatch(intent);
  }

  function submitHsd(input: { text: string; options?: O16HsdOptions; label?: string }): O16SubmitResult {
    if (closed) return { ok: false, reason: "Jendela sudah ditutup" };
    const plan = planHsd(project, input.text, input.options);
    if (!plan.ok || !plan.command) return { ok: false, reason: plan.errors.join("; ") || "Dokumen HSD tidak sah" };
    return submit({
      intent: "hsd",
      label: input.label ?? `Terapkan HSD ${plan.area || ""} ${plan.period || ""}`.trim(),
      targets: plan.targets,
      priceClaims: plan.priceClaims,
      command: plan.command,
    });
  }

  function undo(label = "Urungkan"): O16SubmitResult {
    if (closed) return { ok: false, reason: "Jendela sudah ditutup" };
    if (role === "authority" && !history.length) return { ok: false, reason: "Tidak ada langkah untuk diurungkan" };
    return dispatch(newIntent({ intent: "undo", label }));
  }

  function redo(label = "Ulangi"): O16SubmitResult {
    if (closed) return { ok: false, reason: "Jendela sudah ditutup" };
    if (role === "authority" && !redoStack.length) return { ok: false, reason: "Tidak ada langkah untuk diulangi" };
    return dispatch(newIntent({ intent: "redo", label }));
  }

  function retryParked(opId: string): O16SubmitResult {
    const old = outboxRecord.parked.find((i) => i.opId === opId);
    if (!old) return { ok: false, reason: `Intent parkir "${opId}" tidak ditemukan` };
    // Coba dulu; intent parkir hanya boleh hilang setelah benar-benar dikirim.
    const res: O16SubmitResult =
      old.intent === "hsd" && old.command
        ? submit({ intent: "hsd", label: `${old.label} (ulang)`, targets: old.targets, ...(old.priceClaims ? { priceClaims: old.priceClaims } : {}), command: old.command })
        : old.command
          ? submit({ intent: "edit", label: `${old.label} (ulang)`, targets: old.targets, ...(old.priceClaims ? { priceClaims: old.priceClaims } : {}), command: old.command })
          : { ok: false, reason: "Intent parkir tidak membawa perintah yang dapat diulang" };
    if (!res.ok) return res;
    outboxRecord = { ...outboxRecord, parked: outboxRecord.parked.filter((i) => i.opId !== opId) };
    persistOutbox();
    return res;
  }

  function clearParked(): void {
    outboxRecord = { ...outboxRecord, parked: [] };
    persistOutbox();
  }

  return {
    projectId,
    windowId,
    start,
    stop,
    receive,
    submit,
    submitHsd,
    undo,
    redo,
    tick,
    autosaveNow,
    rejoin,
    close,
    status,
    snapshot: () => ({ project, revision, epoch }),
    conflicts: () => [...conflicts],
    outbox: () => ({ pending: [...outboxRecord.pending], parked: [...outboxRecord.parked] }),
    retryParked,
    clearParked,
  };
}

/** Registry siap pakai berisi reducer HSD (A12 menambah reducer edit aplikasi). */
export function createDefaultO16Reducers(): O16ReducerRegistry {
  return createReducerRegistry({ "hsd/apply": hsdReducer });
}

/** True bila intent membawa perintah HSD (untuk routing/introspeksi A12). */
export function isHsdO16Intent(intent: O16Intent): boolean {
  return intent.intent === "hsd" || intent.command?.type === "hsd/apply";
}
