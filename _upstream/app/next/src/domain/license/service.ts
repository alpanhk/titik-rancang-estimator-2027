// R2 · Layanan status lisensi & trial.
//
// Tanggung jawab:
// - membaca/menulis rekaman trial dan lisensi berlapis (utama + cadangan),
// - memverifikasi berkas lisensi bertanda tangan secara lokal (offline),
// - menghitung status yang mudah dipahami tanpa pernah menyentuh data proyek.
//
// Prinsip perlindungan data: kegagalan lisensi APA PUN tidak menghapus,
// memindahkan atau menimpa proyek pengguna; modul ini hanya memakai kunci
// penyimpanannya sendiri.
import { parseLicenseText } from "./envelope";
import { readRedundant, removeRedundant, writeRedundant } from "./storage";
import { advanceTrial, newTrialRecord, observeTrial, parseTrialRecord, trialInfo } from "./trial";
import { verifyLicense } from "./verify";
import {
  LICENSE_RECORD_VERSION,
  type ImportOutcome,
  type LicenseEnvelope,
  type LicenseKeyRegistry,
  type LicenseProblem,
  type LicenseProblemCode,
  type LicenseSnapshot,
  type LicenseStorage,
  type LicenseVerifier,
  type StoredLicenseRecord,
  type TrialRecord,
  type VerifiedLicense,
} from "./types";

export const LICENSE_STORAGE_KEY = "tr.license.v1";
export const TRIAL_STORAGE_KEY = "tr.trial.v1";

export interface LicenseServiceOptions {
  storage: LicenseStorage;
  now: () => number;
  keys: LicenseKeyRegistry;
  verifier: LicenseVerifier | null;
  trialId?: () => string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function defaultTrialId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `trial-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Validasi rekaman lisensi tersimpan (struktur amplop + metadata). */
export function parseStoredLicense(raw: string): StoredLicenseRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.v !== LICENSE_RECORD_VERSION) return null;
  if (typeof value.importedAt !== "number" || !Number.isFinite(value.importedAt) || value.importedAt < 0) return null;
  if (!isRecord(value.envelope)) return null;
  const env = value.envelope;
  if (typeof env.format !== "string" || typeof env.keyId !== "string" || typeof env.payload !== "string" || typeof env.signature !== "string") return null;
  const parsed = parseLicenseText(JSON.stringify(env));
  if (!parsed.ok) return null;
  const sourceName = typeof value.sourceName === "string" && value.sourceName.length <= 260 ? value.sourceName : undefined;
  return {
    v: LICENSE_RECORD_VERSION,
    envelope: parsed.envelope,
    importedAt: value.importedAt,
    ...(sourceName ? { sourceName } : {}),
  };
}

function parseTrialRaw(raw: string): TrialRecord | null {
  try {
    return parseTrialRecord(JSON.parse(raw));
  } catch {
    return null;
  }
}

type SnapshotListener = (snapshot: LicenseSnapshot) => void;

export class LicenseService {
  private readonly storage: LicenseStorage;
  private readonly now: () => number;
  private readonly keys: LicenseKeyRegistry;
  private readonly verifier: LicenseVerifier | null;
  private readonly trialId: () => string;
  private trial: TrialRecord | null = null;
  private license: VerifiedLicense | null = null;
  private problems: LicenseProblem[] = [];
  private ready = false;
  private readonly listeners = new Set<SnapshotListener>();

  constructor(options: LicenseServiceOptions) {
    this.storage = options.storage;
    this.now = options.now;
    this.keys = options.keys;
    this.verifier = options.verifier;
    this.trialId = options.trialId ?? defaultTrialId;
  }

  isReady(): boolean {
    return this.ready;
  }

  /** Pantau perubahan status (dipakai UI). Mengembalikan fungsi berhenti. */
  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): LicenseSnapshot {
    const snap = this.snapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        /* pendengar rusak tidak boleh menjatuhkan layanan */
      }
    }
    return snap;
  }

  private addProblem(problem: LicenseProblem): void {
    if (this.problems.some((p) => p.code === problem.code && p.message === problem.message)) return;
    this.problems.push(problem);
  }

  /**
   * Muat status saat aplikasi mulai: pulihkan cadangan bila perlu, verifikasi
   * lisensi tersimpan, lalu catat peluncuran trial. Tidak pernah melempar.
   */
  async init(): Promise<LicenseSnapshot> {
    this.problems = [];
    const now = this.now();
    await this.loadStoredLicense();
    this.loadTrial(now);
    this.ready = true;
    return this.emit();
  }

  private async loadStoredLicense(): Promise<void> {
    const read = readRedundant(this.storage, LICENSE_STORAGE_KEY, parseStoredLicense);
    if (read.primaryCorrupt) {
      this.addProblem({
        code: "STORAGE_READ",
        severity: "warning",
        message: read.source === "backup"
          ? "Rekaman lisensi utama rusak; lisensi dipulihkan dari cadangan."
          : "Rekaman lisensi utama rusak dan tidak ada cadangan yang sah. Impor ulang berkas lisensi.",
      });
    }
    if (read.source === "backup" && read.raw !== null) {
      // Perbaiki salinan utama dari cadangan yang sudah tervalidasi struktur.
      try {
        this.storage.setItem(LICENSE_STORAGE_KEY, read.raw);
      } catch {
        /* perbaikan bersifat best-effort */
      }
    }
    if (!read.value) return;
    const parsed = parseLicenseText(JSON.stringify(read.value.envelope));
    if (!parsed.ok) {
      this.addProblem({ code: "LICENSE_STORED_INVALID", severity: "error", message: `Lisensi tersimpan tidak dapat dibaca: ${parsed.message}` });
      return;
    }
    const verified = await verifyLicense(parsed, this.keys, this.verifier);
    if (!verified.ok) {
      this.addProblem({
        code: "LICENSE_STORED_INVALID",
        severity: "error",
        message: `Lisensi tersimpan ditolak: ${verified.message} Trial tetap berlaku; impor berkas lisensi yang sah.`,
      });
      return;
    }
    this.license = this.toVerified(verified.license.payload, verified.license.envelope, read.value.importedAt, read.value.sourceName ?? null);
  }

  private loadTrial(now: number): void {
    const read = readRedundant(this.storage, TRIAL_STORAGE_KEY, parseTrialRaw);
    if (read.primaryCorrupt) {
      this.addProblem({
        code: "STORAGE_READ",
        severity: "warning",
        message: read.source === "backup"
          ? "Catatan masa uji utama rusak; dipulihkan dari cadangan."
          : "Catatan masa uji rusak di kedua salinan.",
      });
    }
    if (read.value) {
      this.trial = advanceTrial(read.value, now);
    } else if (!read.primaryCorrupt && !read.backupCorrupt) {
      // Pemasangan baru: mulai trial sekarang.
      this.trial = newTrialRecord(now, this.trialId());
    } else {
      // Rusak total: JANGAN memulai trial baru diam-diam (itu hadiah untuk perusakan data).
      this.addProblem({
        code: "TRIAL_CORRUPT",
        severity: "error",
        message: "Catatan masa uji tidak terbaca. Aplikasi tidak memulai trial baru secara diam-diam; impor lisensi atau hubungi dukungan dengan berkas cadangan proyek Anda.",
      });
      this.trial = null;
    }
    if (this.trial) this.persistTrial();
    if (this.trial?.lastClockAnomaly) {
      this.addProblem({
        code: "CLOCK_ROLLBACK",
        severity: "warning",
        message: "Jam sistem lebih lambat daripada waktu terakhir yang tercatat. Sisa masa uji dihitung dari waktu tertinggi yang pernah terlihat, jadi memundurkan jam tidak memperpanjang trial.",
      });
    }
  }

  private persistTrial(): void {
    if (!this.trial) return;
    const write = writeRedundant(this.storage, TRIAL_STORAGE_KEY, JSON.stringify(this.trial), (raw) => parseTrialRaw(raw) !== null);
    if (!write.ok) {
      this.addProblem({
        code: "STORAGE_WRITE",
        severity: "warning",
        message: `Catatan masa uji gagal disimpan: ${write.error ?? "penyimpanan menolak"}. Data proyek tidak terpengaruh.`,
      });
    }
  }

  private toVerified(
    payload: { licenseId: string; kind: string; customer?: { name?: string; organization?: string }; seats?: number; features?: string[]; issuedAt: string },
    envelope: LicenseEnvelope,
    importedAt: number,
    sourceName: string | null,
  ): VerifiedLicense {
    return {
      licenseId: payload.licenseId,
      kind: "lifetime",
      customer: payload.customer ? { ...payload.customer } : null,
      seats: payload.seats ?? null,
      features: payload.features ? [...payload.features] : [],
      issuedAt: payload.issuedAt,
      keyId: envelope.keyId,
      importedAt,
      sourceName,
    };
  }

  private importFail(code: LicenseProblemCode, message: string): ImportOutcome {
    return { ok: false, code, message, snapshot: this.snapshot() };
  }

  /** Impor berkas lisensi (teks). Verifikasi lokal penuh; state lama dipertahankan bila gagal. */
  async importText(text: string, sourceName?: string): Promise<ImportOutcome> {
    const now = this.now();
    const parsed = parseLicenseText(text);
    if (!parsed.ok) return this.importFail(parsed.code, parsed.message);
    const verified = await verifyLicense(parsed, this.keys, this.verifier);
    if (!verified.ok) return this.importFail(verified.code, verified.message);
    const record: StoredLicenseRecord = {
      v: LICENSE_RECORD_VERSION,
      envelope: parsed.envelope,
      importedAt: now,
      ...(sourceName ? { sourceName } : {}),
    };
    const write = writeRedundant(this.storage, LICENSE_STORAGE_KEY, JSON.stringify(record), (raw) => parseStoredLicense(raw) !== null);
    if (!write.ok) {
      return this.importFail("STORAGE_WRITE", `Lisensi sah tetapi gagal disimpan: ${write.error ?? "penyimpanan menolak"}. Lisensi lama tetap berlaku.`);
    }
    const accepted = this.toVerified(verified.license.payload, parsed.envelope, now, sourceName ?? null);
    this.license = accepted;
    this.problems = this.problems.filter((p) => p.code !== "LICENSE_STORED_INVALID");
    return { ok: true, snapshot: this.emit(), license: accepted };
  }

  /** Hapus lisensi (dengan konfirmasi UI). Trial tidak dihapus; data proyek tidak disentuh. */
  removeLicense(): LicenseSnapshot {
    removeRedundant(this.storage, LICENSE_STORAGE_KEY);
    this.license = null;
    this.problems = this.problems.filter((p) => p.code !== "LICENSE_STORED_INVALID");
    return this.emit();
  }

  /** Periksa ulang waktu sekarang (mis. panel dibuka/lama berjalan) tanpa menambah hitungan peluncuran. */
  refresh(): LicenseSnapshot {
    const now = this.now();
    if (this.trial) {
      const observed = observeTrial(this.trial, now);
      if (observed.lastSeenAt !== this.trial.lastSeenAt || observed.lastClockAnomaly !== this.trial.lastClockAnomaly) {
        this.trial = observed;
        this.persistTrial();
      }
    }
    return this.emit();
  }

  /** Status sekarang; dihitung terhadap jam saat ini (tanpa menulis apa pun). */
  snapshot(): LicenseSnapshot {
    const now = this.now();
    const trial = this.trial ? trialInfo(this.trial, now) : null;
    const state = this.license ? "licensed" : trial ? (trial.expired ? "trial-expired" : "trial") : "trial-unknown";
    return {
      state,
      license: this.license,
      trial,
      problems: this.problems.map((p) => ({ ...p })),
      checkedAt: now,
    };
  }
}
