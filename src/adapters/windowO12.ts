// Integrasi O12 (persiapan): jendela native O15 ↔ docking O3 ↔ monitor ↔ tutup dua fase.
//
// Lapisan ini MURNI terhadap data: tidak memanggil Tauri, tidak menyentuh store, dan
// tidak menulis penyimpanan proyek. Perintah nyata dijalankan oleh state/windowO12.ts.
// Kontrak pemilik: agen/O4 (jendela O15), agen/O3 (docking), agen/O2 (panel Multi).
//
// Semantik penting:
// - Monitor pilihan yang sudah dilepas TIDAK menggagalkan perintah: jatuh ke monitor
//   utama lalu monitor pertama, dan alasan fallback dilaporkan (bukan diam-diam).
// - Jendela anak tidak pernah menebak target: query rusak / proyek / sheet / panel
//   asing ditolak sebelum menyentuh proyek aktif.
// - Tutup dua fase hanya mengonfirmasi setelah penyimpanan O11 terverifikasi;
//   kegagalan membatalkan tutup dengan alasan jujur.

import { applyDockAction, reconcileLayout, type Area, type ReconcileResult } from "@/docking/api";
import * as M from "@/docking/model";
import type { Layout } from "@/docking/model";
import {
  parseWindowO15Query, validWindowO15Ident, windowO15Query,
  type WindowO15Kind, type WindowO15Monitor, type WindowO15Target,
} from "./windowO15";

// ---------- pemilihan monitor ----------

export interface MonitorPickO12 {
  id: string | null;
  fallback: boolean;
  reason: string;
}

/**
 * Pilih monitor tujuan. Pilihan yang masih ada dipakai apa adanya; bila hilang
 * (monitor dilepas) pakai primary lalu monitor pertama. Tanpa monitor = null.
 */
export function pickMonitorO12(
  monitors: readonly Pick<WindowO15Monitor, "id" | "primary">[],
  preferred?: string | null,
): MonitorPickO12 {
  if (!monitors.length) {
    return { id: null, fallback: true, reason: "Tidak ada monitor yang terbaca dari sistem" };
  }
  if (preferred) {
    const hit = monitors.find((m) => m.id === preferred);
    if (hit) return { id: hit.id, fallback: false, reason: `Monitor '${preferred}' tersedia` };
  }
  const utama = monitors.find((m) => m.primary) ?? monitors[0];
  return {
    id: utama.id,
    fallback: !!preferred,
    reason: preferred
      ? `Monitor '${preferred}' tidak tersedia (mungkin sudah dilepas) → memakai '${utama.id}'`
      : `Memakai monitor utama '${utama.id}'`,
  };
}

// ---------- target & bootstrap jendela anak ----------

export interface TargetO12 {
  target: WindowO15Target;
  query: string;
}

/** Target jendela + query URL-nya. Id tidak sah dilempar sebelum query dibentuk. */
export function targetO12(kind: WindowO15Kind, projectId: string, targetId: string): TargetO12 {
  if (!validWindowO15Ident(projectId) || !validWindowO15Ident(targetId)) {
    throw new Error("Target jendela O12 tidak valid (kind, projectId, targetId).");
  }
  const target: WindowO15Target = { kind, projectId, targetId };
  return { target, query: windowO15Query(target) };
}

export interface ProjectResolveO12 {
  multi: boolean;
  activeSheetId: string;
  sheetIds: readonly string[];
  panelIds: readonly string[];
}

export type BootstrapO12 =
  | { mode: "main" }
  | { mode: "child"; target: WindowO15Target; isActiveSheet: boolean }
  | { mode: "invalid"; message: string };

/**
 * Baca query jendela anak lalu pastikan targetnya MILIK proyek itu.
 * Tidak pernah menebak: proyek tak dikenal atau target asing = invalid.
 */
export function bootstrapO12(search: string, resolve: (projectId: string) => ProjectResolveO12 | null): BootstrapO12 {
  const q = parseWindowO15Query(search);
  if (q.status === "none") return { mode: "main" };
  if (q.status === "invalid") return { mode: "invalid", message: q.message };
  const info = resolve(q.target.projectId);
  if (!info) {
    return { mode: "invalid", message: `Proyek '${q.target.projectId}' tidak ditemukan di jendela ini.` };
  }
  if (q.target.kind === "sheet") {
    if (!info.sheetIds.includes(q.target.targetId)) {
      return { mode: "invalid", message: `Sheet '${q.target.targetId}' bukan milik proyek '${q.target.projectId}'.` };
    }
    return { mode: "child", target: q.target, isActiveSheet: info.activeSheetId === q.target.targetId };
  }
  if (!info.panelIds.includes(q.target.targetId)) {
    return { mode: "invalid", message: `Panel '${q.target.targetId}' tidak terdaftar di aplikasi ini.` };
  }
  return { mode: "child", target: q.target, isActiveSheet: false };
}

// ---------- operasi layout (docking O3) ----------

export interface LayoutOpO12 {
  layout: Layout;
  changed: boolean;
  reason?: string;
}

/** Lepas panel dari workspace (handoff ke jendela OS). Memori posisi dipertahankan docking. */
export function detachPanelO12(layout: Layout, panel: string, area?: Area): LayoutOpO12 {
  const id = typeof panel === "string" ? panel.trim() : "";
  if (!id) return { layout, changed: false, reason: "Id panel kosong" };
  if (!M.isOpen(layout, id)) return { layout, changed: false, reason: `Panel '${id}' tidak terbuka` };
  const res = applyDockAction(layout, { kind: "detach", panels: [id] }, area);
  return { layout: res.layout, changed: res.changed };
}

/** Kembalikan panel ke workspace: gabung ke grup dokumen bila ada, jika tidak ke kanan. */
export function reattachPanelO12(layout: Layout, panel: string, area?: Area): LayoutOpO12 {
  const id = typeof panel === "string" ? panel.trim() : "";
  if (!id) return { layout, changed: false, reason: "Id panel kosong" };
  // Sudah ter-dock = tidak ada yang perlu dilakukan. Panel yang sedang float atau
  // auto-hide tetap di-redock (tahap akhir pengembalian dari jendela OS), bukan
  // dibiarkan di tempat lama hanya karena "terbuka".
  const grup = M.groupOf(layout, id);
  const sudahDock = !!grup && M.dockedGroups(layout.root).some((g) => g.id === grup.id);
  if (sudahDock) return { layout, changed: false, reason: `Panel '${id}' sudah terbuka` };
  const docGroup = M.dockedGroups(layout.root).find((g) => g.tabs.some((t) => t.startsWith("doc.")));
  const res = applyDockAction(
    layout,
    { kind: "dock", panels: [id], target: docGroup ? { zone: "center", gid: docGroup.id } : { zone: "right" }, ratio: 0.3 },
    area,
  );
  const out = res.layout;
  // Saat ditolak, applyDockAction mengembalikan layout masukan; jangan memutasi
  // objek milik pemanggil tanpa lewat setLayout.
  if (res.changed) {
    const g = M.groupOf(out, id);
    if (g) g.active = id;
    return { layout: out, changed: true };
  }
  const alasan = res.refused.find((r) => r.panel === id)?.reason;
  return { layout: out, changed: false, reason: alasan ? `Docking menolak: ${alasan}` : `Panel '${id}' tidak dapat di-dock` };
}

/** Rekonsiliasi layout saat daftar monitor berubah (lepas/pasang) atau DPI berubah. */
export function reconcileMonitorsO12(
  layout: Layout,
  area: Area | undefined,
  screens: readonly string[],
  dpr?: number,
): ReconcileResult {
  return reconcileLayout(layout, area, {
    screens: screens.length ? screens : undefined,
    currentScreen: screens[0],
    dpr,
  });
}

// ---------- tutup dua fase ----------

export interface ClosePortsO12 {
  flush(): { ok: boolean; message: string } | Promise<{ ok: boolean; message: string }>;
  confirm(): void | Promise<void>;
  cancel(reason: string): void | Promise<void>;
}

export type CloseStepO12 = { kind: "confirm" } | { kind: "cancel"; reason: string };

/**
 * Dua fase: simpan dulu, baru konfirmasi. Token tidak sah atau simpan gagal =
 * batal dengan alasan; tidak pernah ada konfirmasi tanpa penyimpanan terverifikasi.
 */
export async function stepCloseO12(
  ticket: { label: string; token: number },
  ports: ClosePortsO12,
): Promise<CloseStepO12> {
  /** Batal adalah jawaban terakhir: kegagalan port batal tidak boleh menggantung/menolak. */
  const batal = async (reason: string): Promise<CloseStepO12> => {
    try {
      await ports.cancel(reason);
    } catch {
      /* kanal batal sudah rusak; alasan tetap dilaporkan ke pemanggil */
    }
    return { kind: "cancel", reason };
  };
  // Token host adalah u32: nilai di luar itu tidak mungkin cocok dan hanya
  // menghasilkan galat deserialisasi IPC.
  if (!Number.isInteger(ticket.token) || ticket.token <= 0 || ticket.token > 0xffff_ffff) {
    return batal("Token tutup tidak sah");
  }
  let res: { ok: boolean; message: string };
  try {
    res = await ports.flush();
  } catch (e) {
    // Simpan yang melempar tidak boleh membuat jendela menggantung tanpa jawaban.
    return batal(`Penyimpanan gagal: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res || typeof res.ok !== "boolean") {
    return batal("Penyimpanan mengembalikan hasil yang tidak sah");
  }
  if (!res.ok) {
    return batal(`Penyimpanan gagal: ${res.message}`);
  }
  try {
    await ports.confirm();
  } catch (e) {
    // Konfirmasi yang gagal/melempar harus tetap membatalkan tiket; jangan
    // meninggalkan jendela "menunggu konfirmasi" tanpa jawaban.
    return batal(`Konfirmasi gagal: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { kind: "confirm" };
}
