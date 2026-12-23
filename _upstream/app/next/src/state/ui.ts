"use client";
// DOCUMENT STATE + SELECTION MANAGER.
// Menyimpan konteks kerja (pilihan, kolom aktif, lipatan bab, filter, lebar kolom, draf sel, draf catatan) per proyek.
// Tidak berisi data bisnis dan tidak berisi layout → mengganti workspace / memindah panel tidak menyentuhnya.
import { useCallback } from "react";
import { createStore, useStore } from "@/core/store";
import { sampleDefaults, SAMPLE_ID } from "@/data/sample";
import { ancestors, compute } from "@/domain/compute";
import { getProject, projectStore } from "./project";

export const uiStore = createStore<{ v: Record<string, unknown> }>({ v: {} }, "tr.docstate.v1");

export function getUi<T>(key: string, def: T): T {
  const x = uiStore.get().v[key];
  return x === undefined ? def : (x as T);
}
export function setUi(key: string, val: unknown) {
  uiStore.set((s) => ({ v: { ...s.v, [key]: val } }));
}
export function useUi<T>(key: string, def: T): [T, (v: T) => void] {
  const val = useStore(uiStore, (s) => s.v[key]);
  const set = useCallback((v: T) => setUi(key, v), [key]);
  return [(val === undefined ? def : val) as T, set];
}

const pid = () => projectStore.get().activeId ?? "-";
export const pkey = (k: string) => `${pid()}:${k}`;
export const usePid = () => useStore(projectStore, (s) => s.activeId ?? "-");
/** useUi dengan cakupan proyek aktif. */
export function usePUi<T>(key: string, def: T) {
  const p = usePid();
  return useUi<T>(`${p}:${key}`, def);
}

// ---- Selection Manager: satu pilihan pekerjaan mengendalikan semua panel terkait ----
export const getSel = () => getUi<string | null>(pkey("sel"), null);
export function useSel(): string | null {
  const p = usePid();
  return useStore(uiStore, (s) => (s.v[`${p}:sel`] as string | undefined) ?? null);
}
/** reveal=true → RAB membuka bab induk dan menggulir ke baris tersebut. */
export function selectItem(id: string | null, reveal = false) {
  const s = uiStore.get().v;
  const next: Record<string, unknown> = { ...s, [pkey("sel")]: id };
  if (reveal && id) {
    next[pkey("reveal")] = { id, n: Date.now() };
    // buka bab induk yang terlipat agar baris dapat ditampilkan
    const p = getProject();
    if (p) {
      const col = { ...((s[pkey("collapsed")] as Record<string, true> | undefined) ?? {}) };
      let changed = false;
      ancestors(compute(p), id).forEach((a) => {
        if (col[a.id]) {
          delete col[a.id];
          changed = true;
        }
      });
      if (changed) next[pkey("collapsed")] = col;
    }
  }
  uiStore.set({ v: next });
}
/** Konteks panel: mengikuti pilihan aktif, atau terkunci pada satu pekerjaan untuk perbandingan. */
export function useCtx(panelId: string): { id: string | null; locked: boolean } {
  const sel = useSel();
  const p = usePid();
  const lock = useStore(uiStore, (s) => s.v[`${p}:lock:${panelId}`] as string | undefined);
  return lock ? { id: lock, locked: true } : { id: sel, locked: false };
}
export function toggleLock(panelId: string) {
  const k = pkey(`lock:${panelId}`);
  const cur = getUi<string | null>(k, null);
  setUi(k, cur ? null : getSel());
}
export const isLocked = (panelId: string) => !!getUi<string | null>(pkey(`lock:${panelId}`), null);

export const useSelEl = () => usePUi<number | null>("el", null)[0];
export const selectEl = (id: number | null) => setUi(pkey("el"), id);

export function applySampleDefaults(force = false) {
  const s = uiStore.get().v;
  if (!force && s[`${SAMPLE_ID}:init`]) return;
  const p = projectStore.get().projects[SAMPLE_ID];
  if (!p) return;
  const d = sampleDefaults(p);
  uiStore.set({ v: { ...s, [`${SAMPLE_ID}:init`]: 1, [`${SAMPLE_ID}:sel`]: d.sel, [`${SAMPLE_ID}:collapsed`]: d.collapsed, [`${SAMPLE_ID}:reveal`]: d.sel ? { id: d.sel, n: 1 } : null } });
}
if (typeof window !== "undefined") applySampleDefaults();
