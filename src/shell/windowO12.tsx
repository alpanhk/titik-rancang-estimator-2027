"use client";
// Integrasi shell O12: bootstrap jendela anak O15, event tutup/kembali dua fase,
// pemantauan monitor, dan entri menu docking untuk melepas/mengembalikan panel.
//
// Hanya aktif pada desktop Tauri (windowO15.available()); di browser semua entri
// menu disembunyikan dan hook tidak mendaftarkan apa pun. Tidak menulis data sendiri.

import { useEffect } from "react";
import { listenWindowO15, windowO15, type WindowO15Listener } from "@/adapters/windowO15";
import { getWindowO12, labelJendelaSendiri } from "@/state/windowO12";
import { toast, type MenuItem } from "@/state/app";
import { projectStore } from "@/state/project";
import { windowTabMenu } from "./windowO12actions";

/**
 * Dipasang sekali di AppShell. Pada desktop:
 * - jendela anak membaca query O15 dan hanya mengaktifkan proyek/target miliknya,
 * - permintaan tutup disimpan dulu lalu dikonfirmasi/dibatalkan,
 * - jendela proyek lama ditutup sebelum pengguna pindah proyek,
 * - daftar monitor disegarkan saat fokus/resize (fallback bila monitor dilepas).
 */
export function useWindow12Shell(): void {
  useEffect(() => {
    if (!windowO15.available()) return; // browser: tidak ada jendela OS
    const session = getWindowO12();
    let alive = true;
    let listener: WindowO15Listener | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    let lastProject = projectStore.get().activeId;
    const unsubProject = projectStore.subscribe(() => {
      const cur = projectStore.get().activeId;
      if (cur === lastProject) return;
      const prev = lastProject;
      lastProject = cur;
      // Hanya jendela yang MEMANG membuka jendela proyek lama yang menutupnya;
      // jendela anak yang baru pindah proyek tidak boleh menutup jendela proyek lain.
      // Kegagalan teardown (mis. simpan draf gagal) tidak boleh hilang diam-diam.
      if (prev && session.records().some((r) => r.projectId === prev)) {
        void session
          .closeProject(prev)
          .then((r) => {
            if (!r.ok) toast(r.message);
          })
          .catch((e: unknown) => toast(`Gagal menutup jendela proyek lama: ${e instanceof Error ? e.message : String(e)}`));
      }
      // Proyek baru bisa sudah punya jendela OS dari sesi sebelumnya: segarkan
      // catatan agar menu/tab jendela tidak kosong sampai fokus berikutnya.
      void session.refreshMonitors().catch((e: unknown) => toast(`Gagal menyegarkan jendela: ${e instanceof Error ? e.message : String(e)}`));
    });

    void (async () => {
      // Bootstrap gagal/invalid TIDAK boleh membuat jendela kehilangan
      // pendengar tutup: host akan mencegah tutup OS dan menunggu jawaban yang
      // tidak pernah datang. Tetap pasang pendengar, laporkan alasannya.
      let boot: Awaited<ReturnType<typeof session.bootstrap>> | null = null;
      try {
        boot = await session.bootstrap(window.location.search);
      } catch (e) {
        toast(`Gagal memulai jendela: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!alive) return;
      if (boot && boot.mode === "invalid") toast(boot.message);
      listener = await listenWindowO15(
        {
          closeRequested: (ticket) => {
            void session
              .onCloseRequested(ticket)
              .catch((e: unknown) => toast(`Gagal memproses tutup jendela: ${e instanceof Error ? e.message : String(e)}`));
          },
          windowClosed: (closed) => {
            try {
              session.onClosed(closed);
            } catch (e) {
              toast(`Gagal memulihkan jendela yang ditutup: ${e instanceof Error ? e.message : String(e)}`);
            }
          },
        },
        { windowLabel: labelJendelaSendiri() },
      );
      if (!alive) {
        listener.unsubscribe();
        return;
      }
      if (listener.errors.length) toast(`Sebagian event jendela tidak tersedia: ${listener.errors.join("; ")}`);
      await session.refreshMonitors();
    })().catch((e: unknown) => {
      // Bootstrap/monitor yang gagal tidak boleh menjadi unhandled rejection;
      // jendela tetap terbuka dengan pesan yang jujur.
      toast(`Gagal menyiapkan jendela: ${e instanceof Error ? e.message : String(e)}`);
    });

    const onArea = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void session.refreshMonitors();
      }, 250);
    };
    window.addEventListener("resize", onArea);
    window.addEventListener("focus", onArea);
    return () => {
      alive = false;
      unsubProject();
      listener?.unsubscribe();
      if (timer) clearTimeout(timer);
      window.removeEventListener("resize", onArea);
      window.removeEventListener("focus", onArea);
    };
  }, []);
}

/** Entri menu panel (dockHooks.extraMenu) untuk jendela OS. Kosong di browser. */
export function windowO12MenuItems(panelId: string): MenuItem[] {
  if (!windowO15.available()) return [];
  return windowTabMenu("panel", panelId, getWindowO12());
}
