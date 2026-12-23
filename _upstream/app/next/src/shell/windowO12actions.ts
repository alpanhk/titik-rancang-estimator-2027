"use client";
// Aksi "jendela OS" untuk tab panel dan tab worksheet RAB/Multi-RAB.
//
// Model menu di sini MURNI terhadap UI: tidak menyentuh OS langsung, hanya
// memanggil sesi O12 yang disuntikkan (uji memakai sesi palsu). Entry hanya
// dibuat saat shell jendela OS tersedia; di browser tidak ada menu sama sekali
// sehingga perilaku float internal tetap utuh.
import { Dock, ExternalLink, Locate, Monitor, Undo2, X } from "lucide-react";
import { openDialog, toast, type MenuItem } from "@/state/app";
import type { WindowO12Record } from "@/state/windowO12";

export type WindowTabKind = "sheet" | "panel";

/** Hasil aksi sesi O12 yang ditampilkan ke pengguna. */
export interface WindowTabResult {
  ok: boolean;
  message: string;
}

/** Bagian sesi O12 yang dipakai menu tab (memudahkan uji tanpa jembatan nyata). */
export interface WindowTabSession {
  openSheet(sheetId: string): Promise<WindowTabResult>;
  openPanel(panelId: string): Promise<WindowTabResult>;
  focus(label: string): Promise<WindowTabResult>;
  reattach(label: string): Promise<WindowTabResult>;
  closeWindow(label: string): Promise<WindowTabResult>;
  /** Opsional: batalkan permintaan tutup yang belum dikonfirmasi. */
  cancelClose?(label: string): Promise<WindowTabResult>;
  moveToMonitor(label: string, monitorId: string): Promise<WindowTabResult>;
  records(): readonly WindowO12Record[];
  snapshot(): {
    projectId?: string | null;
    monitors: readonly { id: string; name?: string | null; primary?: boolean; width: number; height: number; scaleFactor: number }[];
  };
}

/**
 * Catatan jendela OS milik satu target (jenis sama, id sama) — atau null.
 * Bila projectId diberikan, catatan proyek lain tidak boleh cocok: label jendela
 * bisa sama setelah proyek berganti.
 */
export function windowRecordForTabO12(
  records: readonly (Pick<WindowO12Record, "label" | "kind" | "targetId" | "phase"> & { projectId?: string })[],
  kind: WindowTabKind,
  targetId: string,
  projectId?: string,
): Pick<WindowO12Record, "label" | "kind" | "targetId" | "phase"> | null {
  return (
    records.find(
      (r) =>
        r.kind === kind &&
        r.targetId === targetId &&
        // Bila proyek diminta, catatan tanpa proyek tidak boleh dianggap cocok:
        // label jendela bisa sama setelah proyek berganti.
        (projectId === undefined || r.projectId === projectId),
    ) ?? null
  );
}

/** Pilihan monitor untuk dialog: id, penanda utama, ukuran dan skala DPI. */
export function monitorOptionsO12(
  monitors: readonly { id: string; primary?: boolean; width: number; height: number; scaleFactor: number }[],
): [string, string][] {
  return monitors.map((m) => [m.id, `${m.id}${m.primary ? " (utama)" : ""} · ${m.width}×${m.height} @ ${m.scaleFactor}×`]);
}

/** Dialog pilih monitor untuk jendela OS; monitor yang hilang dilaporkan oleh sesi. */
export function windowO12MonitorDialog(label: string, session: WindowTabSession): void {
  const mons = session.snapshot().monitors;
  if (!mons.length) {
    toast("Tidak ada monitor yang terbaca");
    return;
  }
  const awal = mons.find((m) => m.primary) ?? mons[0];
  openDialog({
    title: "Pindahkan Jendela ke Monitor",
    message: "Bila monitor pilihan sudah dilepas, jendela dipindah ke monitor utama dan alasannya dilaporkan.",
    fields: [{ key: "mon", label: "Monitor", value: awal.id, options: monitorOptionsO12(mons) }],
    okLabel: "Pindahkan",
    onOk: (v) => {
      void session.moveToMonitor(label, v.mon).then(
        (r) => toast(r.message),
        (e: unknown) => toast(`Gagal memindahkan jendela: ${e instanceof Error ? e.message : String(e)}`),
      );
    },
  });
}

/**
 * Menu jendela OS untuk satu tab:
 * - belum ada jendela → "Lepas ke jendela OS…" (buka sekali; klik lagi = fokus, bukan duplikat),
 * - sudah ada → fokus / pindah monitor / kembalikan ke induk / tutup.
 * Selama menunggu konfirmasi tutup, aksi yang membuat permintaan baru dinonaktifkan
 * agar token tutup tidak ditimpa; fokus dan pembatalan tutup tetap tersedia.
 */
export function windowTabMenu(
  kind: WindowTabKind,
  targetId: string,
  session: WindowTabSession,
  opts: { available?: boolean } = {},
): MenuItem[] {
  if (opts.available === false) return [];
  const snap = session.snapshot();
  const rec = windowRecordForTabO12(session.records(), kind, targetId, snap.projectId ?? undefined);
  const run = (label: string, fn: () => Promise<WindowTabResult>) => () => {
    let hasil: Promise<WindowTabResult>;
    try {
      hasil = fn();
    } catch (e) {
      // Lemparan sinkron tetap dilaporkan, bukan menjadi unhandled.
      toast(`[${label}] Gagal: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    void hasil.then(
      (r) => toast(`[${label}] ${r.message}`),
      // Aksi jendela yang menolak/melempar tetap harus terlihat, bukan unhandled.
      (e: unknown) => toast(`[${label}] Gagal: ${e instanceof Error ? e.message : String(e)}`),
    );
  };
  if (!rec) {
    return [
      {
        label: "Lepas ke jendela OS…",
        icon: ExternalLink,
        run: run("jendela", () => (kind === "sheet" ? session.openSheet(targetId) : session.openPanel(targetId))),
      },
    ];
  }
  const pending = rec.phase === "close-requested";
  const items: MenuItem[] = [
    { label: "Fokuskan jendela OS", icon: Locate, run: run("fokus", () => session.focus(rec.label)) },
    { label: "Pindahkan jendela ke monitor…", icon: Monitor, disabled: pending, run: () => windowO12MonitorDialog(rec.label, session) },
    { label: "Kembalikan ke jendela utama", icon: Dock, disabled: pending, run: run("kembali", () => session.reattach(rec.label)) },
    { label: pending ? "Tutup jendela OS (menunggu konfirmasi)" : "Tutup jendela OS", icon: X, disabled: pending, run: run("tutup", () => session.closeWindow(rec.label)) },
  ];
  // Jalan keluar bila konfirmasi tutup tidak pernah datang: batalkan tanpa
  // menutup jendela, lalu pengguna dapat memilih aksi lain.
  const batal = session.cancelClose;
  if (pending && batal) items.push({ label: "Batalkan permintaan tutup", icon: Undo2, run: run("batal", () => batal(rec.label)) });
  return items;
}
