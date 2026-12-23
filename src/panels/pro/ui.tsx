"use client";
// Komponen kecil bersama panel analisis: isian angka format Indonesia, unduh Excel, dan navigasi ke baris RAB.
import { useState } from "react";
import { fmt } from "@/core/format";
import { cls } from "@/core/cls";
import { parseNumeric } from "@/domain/formula";
import { switchSheet } from "@/domain/multiO";
import type { CostLine } from "@/domain/pro/costMatrix";
import type { ProjectAnalysis } from "@/domain/pro/store";
import { buildTableXlsx, type TableSheet } from "@/domain/smartWorkbookXlsx";
import { toast } from "@/state/app";
import { openPanel } from "@/state/layout";
import { getProject, multiBlockStore, mutate, mutateMulti } from "@/state/project";
import { selectItem } from "@/state/ui";

export const plain = (n: number, d = 6) => String(+n.toFixed(d)).replace(".", ",");

export function NumField({ value, onCommit, label, min = -Infinity, max = Infinity, placeholder, wide }: { value: number | null; onCommit: (v: number | null) => void; label: string; min?: number; max?: number; placeholder?: string; wide?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? (value === null ? "" : wide ? fmt(value, 0) : plain(value));
  const parsed = draft === null ? null : draft.trim() === "" ? { ok: true as const, value: null } : parseNumeric(draft);
  const bad = !!parsed && (!parsed.ok || (parsed.value !== null && (parsed.value < min || parsed.value > max)));
  const commit = () => {
    if (draft === null) return;
    if (bad) toast(`${label}: nilai harus angka${Number.isFinite(min) ? ` ${plain(min)}` : ""}${Number.isFinite(max) ? `–${plain(max)}` : ""}`);
    else if (parsed && parsed.value !== value) onCommit(parsed.value ?? null);
    setDraft(null);
  };
  return <input className={cls("pro-num", wide && "wide", bad && "err")} aria-label={label} aria-invalid={bad} inputMode="decimal" placeholder={placeholder} value={shown}
    onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } else if (e.key === "Escape" && draft !== null) { e.stopPropagation(); setDraft(null); } }} />;
}

/** Simpan pengaturan analisis ke proyek (ikut undo, berkas, dan cadangan server). */
export function setAnalysis(label: string, patch: Partial<ProjectAnalysis>): boolean {
  const ok = mutate(label, (p) => ({ ...p, analysis: { ...p.analysis, ...patch } }));
  if (!ok) toast(multiBlockStore.get().reason ?? "Pengaturan tidak dapat disimpan");
  return ok;
}

export function goLine(l: Pick<CostLine, "sheetId" | "id">) {
  const p = getProject();
  if (!p) return;
  if (p.multiRab && p.multiRab.activeId !== l.sheetId && !mutateMulti("Pindah lembar", (q) => switchSheet(q, l.sheetId))) return toast(multiBlockStore.get().reason ?? "Lembar tidak dapat dibuka");
  openPanel("doc.rab");
  selectItem(l.id, true);
}

export function downloadXlsx(name: string, sheets: TableSheet[]) {
  const url = URL.createObjectURL(new Blob([buildTableXlsx(sheets).slice()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 120)}.xlsx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  toast(`${a.download} diunduh`);
}
export const H = (v: string) => ({ v, s: "head" as const });
export const juta = (n: number) => (Math.abs(n) >= 1e9 ? `${fmt(n / 1e9, 2)} M` : `${fmt(n / 1e6, 1)} jt`);
export const signed = (n: number, d = 0) => `${n > 0 ? "+" : ""}${fmt(n, d)}`;
