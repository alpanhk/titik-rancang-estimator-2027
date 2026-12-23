"use client";
// State aplikasi transien (tidak dipersist): menu konteks, dialog, palet perintah, pesan status.
import type { LucideIcon } from "lucide-react";
import { createStore } from "@/core/store";
import type { PasteAnalysis } from "@/panels/gridIO";

export interface MenuItem {
  label?: string;
  icon?: LucideIcon;
  run?: () => void;
  disabled?: boolean;
  checked?: boolean;
  sep?: boolean;
  head?: string;
  keys?: string;
  danger?: boolean;
}
export interface DialogField {
  key: string;
  label: string;
  value: string;
  placeholder?: string;
  options?: [string, string][];
}
export interface DialogSpec {
  title: string;
  message?: string;
  fields?: DialogField[];
  okLabel?: string;
  danger?: boolean;
  onOk: (v: Record<string, string>) => void;
}
interface AppState {
  menu: { x: number; y: number; items: MenuItem[] } | null;
  dialog: DialogSpec | null;
  palette: boolean;
  msg: { text: string; t: number } | null;
  file: boolean;
  paste: PasteAnalysis | null;
  findReplace: boolean;
}
export const appStore = createStore<AppState>({ menu: null, dialog: null, palette: false, msg: null, file: false, paste: null, findReplace: false });

export function openMenu(at: { clientX: number; clientY: number } | { x: number; y: number }, items: MenuItem[]) {
  const x = "clientX" in at ? at.clientX : at.x;
  const y = "clientY" in at ? at.clientY : at.y;
  appStore.set({ menu: { x, y, items } });
}
export const closeMenu = () => appStore.get().menu && appStore.set({ menu: null });
export const openDialog = (d: DialogSpec) => appStore.set({ dialog: d });
let msgTimer: ReturnType<typeof setTimeout> | null = null;
export function toast(text: string) {
  appStore.set({ msg: { text, t: Date.now() } });
  if (msgTimer) clearTimeout(msgTimer);
  msgTimer = setTimeout(() => appStore.set({ msg: null }), 5000);
}
