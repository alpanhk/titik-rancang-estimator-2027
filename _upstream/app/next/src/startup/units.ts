// Model progres startup Estimator 2027.
// Persen hanya berasal dari unit kerja nyata yang selesai (import dinamis,
// pemulihan store, pemasangan shell, frame siap). Tidak ada timer, durasi
// kosmetik, atau angka yang dinaikkan tanpa pekerjaan.

export interface StartupUnit {
  id: string;
  /** Label kegiatan berbahasa Indonesia yang tampil pada splash (kiri). */
  label: string;
  /** Label status teknis tahap (kanan). */
  system?: string;
  run: () => Promise<unknown> | unknown;
}

export type StartupPhase = "idle" | "running" | "ready" | "failed";

export interface StartupSnapshot {
  phase: StartupPhase;
  /** Jumlah unit yang benar-benar selesai. */
  completed: number;
  /** Jumlah unit bila diketahui; null berarti progres indeterminate. */
  total: number | null;
  /** completed/total dalam persen, atau null bila total tidak diketahui. */
  percent: number | null;
  label: string;
  system: string | null;
  error: string | null;
  /** Bertambah setiap percobaan (start/retry) untuk memicu pemasangan ulang shell. */
  attempt: number;
}

export interface StartupRunnerOptions {
  /** Paksa total tidak diketahui (indeterminate) dengan nilai null. */
  total?: number | null;
  /**
   * Dijalankan setelah sebuah milestone diterbitkan dan sebelum unit berikutnya
   * bekerja. Dipakai entry untuk menyinkronkan ke frame nyata agar tiap persen
   * sempat terlukis. Bukan penunda buatan: tidak menaikkan angka apa pun.
   */
  beforeUnit?: () => Promise<void> | void;
}

export interface StartupRunner {
  getSnapshot(): StartupSnapshot;
  subscribe(listener: (snapshot: StartupSnapshot) => void): () => void;
  /** Mulai sekali; pemanggilan berikutnya saat berjalan mengembalikan janji yang sama. */
  start(): Promise<StartupSnapshot>;
  /** Lanjutkan dari unit yang gagal tanpa mengulang unit yang sudah selesai. */
  retry(): Promise<StartupSnapshot>;
}

export const STARTUP_IDLE_LABEL = "Menyiapkan ruang kerja…";
export const STARTUP_READY_LABEL = "Ruang kerja siap.";
export const STARTUP_READY_SYSTEM = "Siap digunakan";
export const STARTUP_FAILED_SYSTEM = "Gagal dimuat";

/** Persen nyata; 100 hanya tercapai bila seluruh unit selesai. */
export function startupPercent(completed: number, total: number | null): number | null {
  if (total === null || !Number.isFinite(total) || total <= 0) return null;
  if (completed <= 0) return 0;
  if (completed >= total) return 100;
  // Dibulatkan ke bawah agar 100 tidak pernah muncul sebelum unit terakhir.
  return Math.floor((completed / total) * 100);
}

export function describeStartupError(error: unknown): string {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return "Kesalahan tidak diketahui saat memuat ruang kerja";
}

export function createStartupRunner(units: StartupUnit[], options: StartupRunnerOptions = {}): StartupRunner {
  const total = options.total === undefined ? (units.length > 0 ? units.length : null) : options.total;
  let snapshot: StartupSnapshot = {
    phase: "idle",
    completed: 0,
    total,
    percent: startupPercent(0, total),
    label: STARTUP_IDLE_LABEL,
    system: null,
    error: null,
    attempt: 0,
  };
  const listeners = new Set<(value: StartupSnapshot) => void>();
  let running: Promise<StartupSnapshot> | null = null;
  let nextIndex = 0;

  const publish = (patch: Partial<StartupSnapshot>) => {
    snapshot = {
      ...snapshot,
      ...patch,
      percent: startupPercent(patch.completed ?? snapshot.completed, patch.total === undefined ? snapshot.total : patch.total),
    };
    for (const listener of [...listeners]) listener(snapshot);
  };

  const run = (): Promise<StartupSnapshot> => {
    if (running) return running;
    if (nextIndex >= units.length) {
      publish({ phase: "ready", completed: units.length, label: STARTUP_READY_LABEL, system: STARTUP_READY_SYSTEM, error: null });
      return Promise.resolve(snapshot);
    }
    publish({ phase: "running", label: units[nextIndex].label, system: units[nextIndex].system ?? null, error: null, attempt: snapshot.attempt + 1 });
    running = (async () => {
      try {
        while (nextIndex < units.length) {
          const unit = units[nextIndex];
          publish({ label: unit.label, system: unit.system ?? null });
          // Beri kesempatan milestone (persen + label) terlukis sebelum kerja berikutnya.
          await options.beforeUnit?.();
          await unit.run();
          nextIndex += 1;
          const upcoming = units[nextIndex];
          publish({
            completed: nextIndex,
            label: upcoming?.label ?? STARTUP_READY_LABEL,
            system: upcoming?.system ?? STARTUP_READY_SYSTEM,
          });
        }
        publish({ phase: "ready", label: STARTUP_READY_LABEL, system: STARTUP_READY_SYSTEM, error: null });
        return snapshot;
      } catch (error) {
        // Tetap pada unit yang gagal: retry melanjutkan dari sini, bukan dari nol.
        publish({ phase: "failed", system: STARTUP_FAILED_SYSTEM, error: describeStartupError(error) });
        return snapshot;
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: run,
    retry: run,
  };
}
