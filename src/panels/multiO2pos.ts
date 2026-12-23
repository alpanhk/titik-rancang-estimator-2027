"use client";
// Posisi kerja per sheet Multi RAB (A2/O14): posisi scroll dan sel aktif
// disimpan terpisah untuk tiap sheet, sehingga berpindah tab mengembalikan
// konteks sheet itu sendiri dan tidak mencampur posisi milik sheet lain.
// Proyek tunggal tetap memakai kunci scroll lama `rab:<id>` persis seperti 02.
import { useLayoutEffect, useRef } from "react";
import type { Project } from "@/domain/types";
import { getUi, pkey, setUi } from "@/state/ui";

const SCROLL_KEY = "tr.multi.sheetpos.v1";

export interface ScrollPos {
  top: number;
  left: number;
}

/** Isi kerja grid yang diingat per sheet (bukan data proyek). */
export interface SheetUi {
  sel: string | null;
  gsel: unknown;
  col: string;
}

const isBrowser = typeof window !== "undefined" && typeof localStorage !== "undefined";
let scrollMap: Record<string, ScrollPos> = {};
if (isBrowser) {
  try {
    scrollMap = JSON.parse(localStorage.getItem(SCROLL_KEY) || "{}") as Record<string, ScrollPos>;
  } catch {
    scrollMap = {};
  }
  const save = () => {
    try {
      localStorage.setItem(SCROLL_KEY, JSON.stringify(scrollMap));
    } catch {
      /* penyimpanan penuh/ditolak: posisi tetap hidup di memori */
    }
  };
  window.addEventListener("beforeunload", save);
  window.addEventListener("pagehide", save);
}

/** Id sheet aktif; kosong untuk proyek tunggal lama atau multiRab yang bentuknya rusak. */
export const activeSheetIdOf = (p: Project | null | undefined): string => {
  const id = p?.multiRab?.activeId;
  return typeof id === "string" ? id : "";
};

/**
 * Kunci scroll: proyek tunggal memakai kunci lama `rab:<id>` agar posisi dari 02
 * tidak hilang; proyek multi menyimpan posisi tiap sheet secara terpisah.
 */
export function sheetScrollKey(p: Project | null | undefined): string {
  const pid = p?.id ?? "-";
  const sid = activeSheetIdOf(p);
  return sid ? `rab:${pid}:${sid}` : `rab:${pid}`;
}

export const getScrollPos = (key: string): ScrollPos | undefined => scrollMap[key];
export function setScrollPos(key: string, pos: ScrollPos): void {
  scrollMap[key] = { top: Math.max(0, pos.top), left: Math.max(0, pos.left) };
}
/** Buang seluruh posisi scroll tersimpan (mis. proyek ditutup). */
export function clearScrollPos(): void {
  scrollMap = {};
  if (!isBrowser) return;
  try {
    localStorage.removeItem(SCROLL_KEY);
  } catch {
    /* penyimpanan diblokir: posisi di memori sudah dibuang */
  }
}

/**
 * Ref kontainer scroll yang menyimpan dan memulihkan posisi per kunci.
 * Saat kunci berganti dan `resetWhenMissing`, sheet baru tanpa posisi
 * tersimpan dimulai dari atas-kiri (bukan melanjutkan posisi sheet lama).
 */
export function useSheetScroll<E extends HTMLElement = HTMLDivElement>(key: string, resetWhenMissing = false) {
  const ref = useRef<E>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const s = scrollMap[key];
    if (s) {
      el.scrollTop = s.top;
      el.scrollLeft = s.left;
    } else if (resetWhenMissing) {
      el.scrollTop = 0;
      el.scrollLeft = 0;
    }
    let ready = false;
    const t = setTimeout(() => (ready = true), 60);
    const on = () => {
      if (!ready || !el.isConnected || el.clientHeight <= 0) return;
      scrollMap[key] = { top: el.scrollTop, left: el.scrollLeft };
    };
    el.addEventListener("scroll", on, { passive: true });
    return () => {
      clearTimeout(t);
      el.removeEventListener("scroll", on);
    };
  }, [key, resetWhenMissing]);
  return ref;
}

// ---------- Sel aktif per sheet (uiStore, ikut proyek aktif) ----------

const uiKeyOf = (sheetId: string) => pkey(`sheetui:${sheetId}`);

export function rememberSheetUi(sheetId: string): void {
  if (!sheetId) return;
  const pack: SheetUi = {
    sel: getUi<string | null>(pkey("sel"), null),
    gsel: getUi<unknown>(pkey("gsel"), null),
    col: getUi<string>(pkey("col"), "name"),
  };
  setUi(uiKeyOf(sheetId), pack);
}

export function savedSheetUi(sheetId: string): SheetUi | null {
  if (!sheetId) return null;
  return getUi<SheetUi | null>(uiKeyOf(sheetId), null);
}

/**
 * Pulihkan posisi sel sheet. Tanpa posisi tersimpan:
 * - clearIfMissing=false (saat mount) → biarkan pilihan global apa adanya;
 * - clearIfMissing=true (saat pindah sheet) → bersihkan agar konteks sheet lama tidak bocor.
 */
export function recallSheetUi(sheetId: string, clearIfMissing = true): boolean {
  const saved = savedSheetUi(sheetId);
  if (!saved) {
    if (clearIfMissing) {
      setUi(pkey("sel"), null);
      setUi(pkey("gsel"), null);
    }
    return false;
  }
  setUi(pkey("sel"), saved.sel);
  setUi(pkey("gsel"), saved.gsel);
  setUi(pkey("col"), saved.col);
  return true;
}

/** Lingkup memori posisi: proyek + sheet (sheet kosong = proyek tunggal). */
export const sheetScopeOf = (projectId: string, sheetId: string) => `${projectId}|${sheetId}`;

export type SheetMemoryStep =
  | { kind: "none" }
  | { kind: "mount"; recallSheet: string }
  | { kind: "switch"; rememberSheet: string; recallSheet: string };

/**
 * Keputusan saat lingkup berubah:
 * - proyek berganti / mount / aktivasi multi → "mount" (jangan simpan posisi proyek lama,
 *   jangan bersihkan pilihan bila tidak ada posisi tersimpan);
 * - sheet berganti dalam proyek yang sama → "switch" (simpan sheet lama, pulihkan sheet baru);
 * - tidak berubah → "none".
 */
export function sheetMemoryStep(before: string, now: string): SheetMemoryStep {
  const cut = (s: string): [string, string] => {
    const i = s.indexOf("|");
    return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
  };
  const [pidB, sheetB] = cut(before);
  const [pidN, sheetN] = cut(now);
  if (pidB !== pidN) return { kind: "mount", recallSheet: sheetN };
  if (sheetB === sheetN) return { kind: "none" };
  // Aktivasi multi dari proyek tunggal: isi RAB sama, pilihan lama tidak dibersihkan.
  if (!sheetB) return { kind: "mount", recallSheet: sheetN };
  return { kind: "switch", rememberSheet: sheetB, recallSheet: sheetN };
}

/**
 * Ikuti perpindahan sheet Multi RAB: simpan posisi sheet lama, pulihkan sheet
 * baru, dan batalkan konteks sementara (draf sel, permintaan gulir) seperti
 * perilaku lama saat ganti sheet. Proyek tunggal tidak tersentuh.
 */
export function usePerSheetUi(p: Project | null | undefined): void {
  const pid = p?.id ?? "";
  const activeId = activeSheetIdOf(p);
  const multi = !!p?.multiRab;
  const scope = sheetScopeOf(pid, activeId);
  const prev = useRef("");
  // Layout effect: pemulihan sel harus terjadi sebelum efek gulir-ke-sel grid
  // (hook dipasang lebih dulu di RabDocument), agar posisi scroll sheet tidak ditimpa.
  useLayoutEffect(() => {
    if (!multi) {
      prev.current = scope;
      return;
    }
    const step = sheetMemoryStep(prev.current, scope);
    prev.current = scope;
    if (step.kind === "mount") {
      if (step.recallSheet && savedSheetUi(step.recallSheet)) recallSheetUi(step.recallSheet, false);
      return;
    }
    if (step.kind !== "switch") return;
    if (step.rememberSheet) rememberSheetUi(step.rememberSheet);
    setUi(pkey("edit"), null);
    setUi(pkey("reveal"), null);
    if (step.recallSheet) recallSheetUi(step.recallSheet, true);
  }, [pid, activeId, multi, scope]);
}
