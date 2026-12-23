"use client";
// Gerbang startup Estimator 2027: satu komponen untuk entry desktop Tauri (split
// offline) dan entry browser/Next. Splash tampil lebih dulu; modul berat dimuat
// dinamis sebagai unit kerja nyata sehingga persen = unit selesai / total.
import { Component, useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { EstimatorSplash } from "./EstimatorSplash";
import "./StartupGate.css";
import {
  createStartupRunner,
  describeStartupError,
  STARTUP_IDLE_LABEL,
  type StartupRunner,
  type StartupSnapshot,
  type StartupUnit,
} from "./units";

// Batas pengaman khusus gambar rusak; bukan durasi progres.
const ART_FALLBACK_MS = 2000;

const IDLE_SNAPSHOT: StartupSnapshot = {
  phase: "idle",
  completed: 0,
  total: null,
  percent: null,
  label: STARTUP_IDLE_LABEL,
  system: null,
  error: null,
  attempt: 0,
};

interface MountWaiter {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}

/**
 * Dua frame (satu lukis penuh). Dokumen tersembunyi (mis. WebView2 tersembunyi)
 * langsung dilepas karena tidak punya frame; saat terlihat kita menunggu frame
 * nyata tanpa timeout agar tidak menyatakan siap palsu.
 */
function nextPaint(): Promise<void> {
  if (typeof window === "undefined" || typeof document === "undefined") return Promise.resolve();
  if (document.visibilityState === "hidden" || typeof window.requestAnimationFrame !== "function") return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      resolve();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") finish();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(finish);
    });
  });
}

/** URL gambar dari computed style .es-art (data URL pada split, aset Next pada mode browser). */
function splashArtUrl(scope: HTMLElement | null): string | null {
  if (!scope || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
  const art = scope.querySelector(".es-art");
  if (!art) return null;
  const value = window.getComputedStyle(art).backgroundImage.trim();
  const match = /^url\((.*)\)$/.exec(value);
  if (!match) return null;
  const url = match[1].trim().replace(/^["']|["']$/g, "");
  return url || null;
}

/**
 * Menunggu gambar splash selesai didekode agar lukisan cold start utuh.
 * Kegagalan gambar (onerror) atau batas waktu selalu melepas tunggu: startup
 * tidak boleh terblokir selamanya karena aset tampilan.
 */
function waitForSplashArt(scope: HTMLElement | null): Promise<void> {
  if (typeof window === "undefined" || typeof window.Image !== "function") return Promise.resolve();
  const url = splashArtUrl(scope);
  if (!url) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = window.setTimeout(finish, ART_FALLBACK_MS);
    const image = new window.Image();
    image.onload = () => {
      const decoded = typeof image.decode === "function" ? image.decode() : Promise.resolve();
      decoded.catch(() => undefined).then(() => {
        window.clearTimeout(timer);
        finish();
      });
    };
    image.onerror = () => {
      window.clearTimeout(timer);
      finish();
    };
    image.src = url;
    if (image.complete && image.naturalWidth > 0) {
      window.clearTimeout(timer);
      finish();
    }
  });
}

interface ShellBoundaryProps {
  onError: (error: unknown) => void;
  children: ReactNode;
}

/** Menangkap kegagalan render/mount shell agar splash berubah menjadi status gagal + coba lagi. */
class ShellBoundary extends Component<ShellBoundaryProps, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Efek ini berjalan setelah shell benar-benar ter-commit ke DOM. */
function ShellCommitProbe({ onCommit }: { onCommit: () => void }) {
  useEffect(() => {
    onCommit();
  }, [onCommit]);
  return null;
}

export function StartupGate() {
  const splashRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<MountWaiter | null>(null);
  const shellModuleRef = useRef<ComponentType | null>(null);
  const runnerRef = useRef<StartupRunner | null>(null);
  const bootedRef = useRef(false);
  const [Shell, setShell] = useState<ComponentType | null>(null);
  const [shellMounted, setShellMounted] = useState(false);
  const [mountKey, setMountKey] = useState(0);
  const [lateError, setLateError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<StartupSnapshot>(IDLE_SNAPSHOT);
  const [dismissed, setDismissed] = useState(false);

  // Commit hanya menandai selesai; waiter tetap disimpan sampai unit mount
  // selesai meng-awaits-nya (hindari error hilang antara commit dan konsumsi).
  const commitShell = useCallback(() => {
    setShellMounted(true);
    mountRef.current?.resolve();
  }, []);

  const failShell = useCallback((error: unknown) => {
    const message = describeStartupError(error);
    const waiter = mountRef.current;
    if (waiter) {
      // Ref tidak dibuang di sini: unit mount yang mengonsumsinya lalu membersihkan.
      waiter.reject(error instanceof Error ? error : new Error(message));
      return;
    }
    // Boundary tetap hidup setelah startup: jangan telan diam-diam.
    console.error("[startup] Ruang kerja gagal setelah siap:", error);
    setLateError(message);
  }, []);

  /**
   * Unit mount: siapkan waiter DULU, baru pasang shell. Bila shell melempar saat
   * render, failShell sudah punya waiter untuk ditolak. Setelah selesai/gagal,
   * shell dilepas agar percobaan berikutnya memasang ulang dengan waiter baru.
   */
  const mountShell = useCallback(async (): Promise<void> => {
    const shellModule = shellModuleRef.current;
    if (!shellModule) throw new Error("Modul antarmuka belum tersedia");
    if (!mountRef.current) {
      let resolve!: () => void;
      let reject!: (error: Error) => void;
      const promise = new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      // Cegah unhandled rejection; promise asli tetap dikonsumsi unit mount.
      promise.catch(() => undefined);
      mountRef.current = { promise, resolve, reject };
    }
    const waiter = mountRef.current;
    setLateError(null);
    // Remount boundary yang sedang gagal, lalu pasang shell setelah waiter siap.
    setMountKey((value) => value + 1);
    setShell(() => shellModule);
    try {
      await waiter.promise;
    } catch (error) {
      setShell(null);
      throw error;
    } finally {
      if (mountRef.current === waiter) mountRef.current = null;
    }
  }, []);

  // Runner dibuat di efek agar tidak menyentuh ref saat render; StrictMode memakai
  // runner yang sama pada pemanggilan efek kedua (tidak menggandakan impor).
  useEffect(() => {
    let runner = runnerRef.current;
    if (!runner) {
      const units: StartupUnit[] = [
        {
          id: "master",
          label: "Memuat data master…",
          system: "Data master",
          run: () => import("@/data/master"),
        },
        {
          id: "project",
          label: "Memulihkan proyek tersimpan…",
          system: "Pemulihan proyek",
          run: () => import("@/state/project"),
        },
        {
          id: "shell",
          label: "Menyiapkan antarmuka…",
          system: "Antarmuka",
          // Simpan modul saja; pemasangan dilakukan unit mount setelah waiter siap.
          run: async () => {
            const mod = await import("@/shell/AppShell");
            shellModuleRef.current = mod.default;
          },
        },
        { id: "mount", label: "Memasang ruang kerja…", system: "Pemasangan shell", run: mountShell },
        {
          id: "frame",
          label: "Memastikan ruang kerja siap…",
          system: "Pemeriksaan tampilan",
          run: async () => {
            // Bila shell sempat gagal setelah mount, pasang ulang dengan waiter baru
            // sebelum memeriksa. Ini kerja nyata, bukan menyatakan siap tanpa bukti.
            if (typeof document !== "undefined" && !document.querySelector(".app")) {
              await mountShell();
            }
            await nextPaint();
            if (typeof document === "undefined" || !document.querySelector(".app")) {
              throw new Error("Ruang kerja belum terpasang di halaman");
            }
          },
        },
      ];
      runner = createStartupRunner(units, { beforeUnit: nextPaint });
      runnerRef.current = runner;
    }
    const activeRunner = runner;
    const unsubscribe = activeRunner.subscribe(setSnapshot);
    setSnapshot(activeRunner.getSnapshot());
    if (!bootedRef.current) {
      bootedRef.current = true;
      const boot = async () => {
        // Biarkan splash terlukis dahulu, lalu pastikan gambarnya siap (dengan fallback).
        await nextPaint();
        await waitForSplashArt(splashRef.current);
        void activeRunner.start();
      };
      void boot();
    }
    return unsubscribe;
  }, [mountShell]);

  const ready = snapshot.phase === "ready";

  // Jangan sembunyikan overlay sebelum nilai 100 dan caption siap benar-benar terlukis.
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void nextPaint().then(() => {
      if (active) setDismissed(true);
    });
    return () => {
      active = false;
    };
  }, [ready]);

  const retry = useCallback(() => {
    setLateError(null);
    void runnerRef.current?.retry();
  }, []);

  const recover = useCallback(() => {
    setLateError(null);
    setMountKey((value) => value + 1);
  }, []);

  const failed = snapshot.phase === "failed";
  const complete = snapshot.percent === 100;

  return (
    <>
      <div className="tr-startup-shell" inert={Shell && !shellMounted ? true : undefined}>
        {Shell ? (
          <ShellBoundary key={mountKey} onError={failShell}>
            <Shell />
            <ShellCommitProbe onCommit={commitShell} />
          </ShellBoundary>
        ) : null}
      </div>
      {(!ready || !dismissed) && (
        // data-identity-placeholder menandai versi publik yang aset splash-nya
        // masih placeholder; gerbang rilis menolak penanda ini (docs/IDENTITAS-R8.md).
        <div className="tr-startup" ref={splashRef} data-complete={complete ? "true" : undefined} data-identity-placeholder="true">
          <EstimatorSplash
            progress={snapshot.percent}
            message={failed ? "Gagal menyiapkan ruang kerja." : snapshot.label}
            systemMessage={snapshot.system ?? undefined}
          />
          {failed && (
            <div className="tr-startup-recovery" role="alert">
              <p className="tr-startup-recovery-title">Ruang kerja gagal dimuat</p>
              <p className="tr-startup-recovery-detail">{snapshot.error}</p>
              <button type="button" className="tr-startup-retry" onClick={retry}>
                Coba lagi
              </button>
            </div>
          )}
        </div>
      )}
      {ready && lateError && (
        <div className="tr-startup">
          <EstimatorSplash progress={null} message="Ruang kerja mengalami gangguan." systemMessage="Gagal dimuat" />
          <div className="tr-startup-recovery" role="alert">
            <p className="tr-startup-recovery-title">Ruang kerja berhenti karena galat</p>
            <p className="tr-startup-recovery-detail">{lateError}</p>
            <button type="button" className="tr-startup-retry" onClick={recover}>
              Coba pulihkan
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export default StartupGate;
