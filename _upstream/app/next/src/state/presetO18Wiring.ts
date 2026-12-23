"use client";
// Integrasi A12 (O18): konteks layar dan aksi preset workspace.
// Tidak menulis kunci O18 sendiri - semua data lewat state/presetO18.ts.
import { windowO15 } from "@/adapters/windowO15";
import { secondScreenOf } from "@/docking/presets";
import type { Layout } from "@/docking/model";
import { PANEL_MAP } from "@/registry/meta";
import { layoutStore } from "@/state/layout";
import { getProject, hasSchedule } from "@/state/project";
import { getWindowO12, windowO12Store } from "@/state/windowO12";
import {
  applyPresetO18, presetO18Name, rememberLayoutO18, screenConfigKeyO18, syncScreensO18,
  type PresetCtxO18, type ScreenO18,
} from "@/state/presetO18";

/** Ukuran area dock (sama dengan DockView); undefined saat SSR. */
export function areaDockO18(): { w: number; h: number } | undefined {
  const el = typeof document !== "undefined" ? document.getElementById("dock-area") : null;
  return el ? { w: el.clientWidth, h: el.clientHeight } : undefined;
}

/** Monitor nyata dari snapshot O15; fallback satu layar browser bila shell belum melapor. */
export function screensO18(projectId?: string): ScreenO18[] {
  const id = projectId ?? getProject()?.id;
  const snap = id ? windowO12Store.get().byProject[id] : undefined;
  const dariShell = (snap?.monitors ?? []).map((m) => ({
    id: m.id, name: m.name ?? undefined, width: m.width, height: m.height, scaleFactor: m.scaleFactor, primary: m.primary,
  }));
  if (dariShell.length) return dariShell;
  const scr = typeof window !== "undefined" ? window.screen : undefined;
  if (!scr) return [];
  return [{ id: "browser", width: scr.width, height: scr.height, scaleFactor: (typeof window !== "undefined" && window.devicePixelRatio) || 1, primary: true }];
}

/** Konteks O18: area dock, monitor, layar aktif, validitas panel, dan status jadwal. */
export function presetCtxO18(projectId?: string): PresetCtxO18 {
  const id = projectId ?? getProject()?.id;
  const screens = screensO18(id);
  const snap = id ? windowO12Store.get().byProject[id] : undefined;
  return {
    area: areaDockO18(),
    screens,
    currentScreen: snap?.primary ?? screens.find((s) => s.primary)?.id ?? screens[0]?.id,
    valid: (panel) => PANEL_MAP.has(panel),
    hasSchedule: hasSchedule(getProject()),
  };
}

/**
 * Terapkan preset dari menu/pintasan. Panel `secondScreen` (dual-monitor) dibuka
 * sebagai jendela OS bila desktop tersedia; bila tidak, panel tetap float bertag
 * layar (fallback jujur, tidak ada klaim jendela kedua).
 */
export async function pakaiPresetO18(id: string): Promise<{ ok: boolean; message: string }> {
  const ctx = presetCtxO18();
  const r = applyPresetO18(id, ctx);
  if (!r.ok) return { ok: false, message: r.reason ?? "Preset tidak dapat diterapkan" };
  // Layar tujuan panel kedua: tag layar float tersimpan (bila ada) lebih tepat
  // daripada menebak; selain itu layar selain layar aktif.
  const layarKedua = secondScreenOf({ screens: (ctx.screens ?? []).map((s) => s.id), currentScreen: ctx.currentScreen });
  const layarPanel = (layout: Layout, panel: string): string | undefined =>
    layout.floats.find((f) => f.screen && f.group.tabs.includes(panel))?.screen;
  let dibuka = 0;
  if (r.secondScreen.length && windowO15.available()) {
    for (const panel of r.secondScreen) {
      const monitorId = layarPanel(r.layout, panel) ?? layarKedua;
      const out = await getWindowO12().openPanel(panel, monitorId ? { monitorId } : undefined);
      if (out.ok) dibuka += 1;
    }
  }
  const layar = r.secondScreen.length ? ` · layar kedua ${dibuka}/${r.secondScreen.length} jendela` : "";
  return { ok: true, message: `Workspace ${presetO18Name(r.id)} diterapkan${layar}` };
}

/**
 * Menyimpan susunan workspace aktif ke memori konfigurasi layar sekarang.
 * Dipakai sesudah aksi dock/auto-hide manual (mis. Navigator) agar susunan
 * tersimpan tidak kembali ke posisi lama saat konfigurasi layar berubah.
 * Tanpa localStorage atau saat daftar layar belum siap mengembalikan false
 * tanpa mengubah layout (tidak menulis ke kunci "0|tanpa-layar").
 */
export function simpanSusunanAktifO18(ctx: PresetCtxO18 = presetCtxO18()): boolean {
  // Layar belum siap (SSR / shell belum melapor): jangan simpan ke kunci
  // "0|tanpa-layar" yang bukan konfigurasi layar nyata.
  const screens = (ctx.screens ?? []).filter((s) => !!s && typeof s.id === "string" && s.id.length > 0);
  if (!screens.length) return false;
  const s = layoutStore.get();
  const layout = s.live[s.ws];
  if (!layout) return false;
  return rememberLayoutO18(screenConfigKeyO18(screens), s.ws, layout);
}

/** Sinkronkan konfigurasi layar (idempoten): dipanggil saat shell siap, resize, dan monitor berubah. */
export function sinkronLayarO18(): void {
  const ctx = presetCtxO18();
  syncScreensO18(ctx.screens ?? [], ctx.area, { currentScreen: ctx.currentScreen, valid: ctx.valid });
}
