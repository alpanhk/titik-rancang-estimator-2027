"use client";
// Adapter compute berversi N3 sisi-TS (LOT L20).
// - Browser (tanpa Tauri): mesin TS kanonis (domain/n3canonical) atas DTO yang sama.
// - Desktop (Tauri): memanggil perintah `next_compute(payload)` lewat invoke yang sama
//   dengan adapters/desktop.ts. Perintah Rust-nya adalah LOT L21 — di lot ini jalur itu
//   hanya stub jujur: tanpa invoke / invoke menolak, hasilnya `unavailable` berpesan
//   "belum tersedia", BUKAN hitungan TS yang disamarkan dan BUKAN klaim IPC Windows.
// - Satu mode = satu mesin aktif; label mode disediakan engineModeLabel() untuk status bar UI.
import { useEffect, useMemo, useState } from "react";
import {
  canonicalAnalysisForCode,
  computeCanonical,
  hasNonppnSource,
  isCanonicalNonTaxable,
  NEXT_COMPUTE_LIMITS,
  NEXT_COMPUTE_SCHEMA_VERSION,
  nonppnConfirmationList,
  validateNextComputeRequest,
} from "../domain/n3canonical";
import type {
  NextComputeFailure,
  NextComputeRequest,
  NextComputeRow,
  NextComputeSuccess,
} from "../domain/n3canonical";
import { buildNextComputeRequest, summaryFromComputeSuccess } from "../domain/nextRequest";
import type { BuildNextComputeRequestOptions, MasterOverride, VersionedSummary } from "../domain/nextRequest";
import type { Project } from "../domain/types";
import { getInvoke, isDesktop } from "./desktop";

// Builder DTO + pemetaan ringkasan tinggal di domain/nextRequest (server-safe, L95):
// audit server dan adapter ini memakai builder yang sama persis. Re-export menjaga impor panel lama.
export { buildNextComputeRequest, summaryFromComputeSuccess };
export type { BuildNextComputeRequestOptions, MasterOverride, VersionedSummary };

export {
  computeCanonical,
  hasNonppnSource,
  isCanonicalNonTaxable,
  NEXT_COMPUTE_LIMITS,
  NEXT_COMPUTE_SCHEMA_VERSION,
  nonppnConfirmationList,
  validateNextComputeRequest,
};
export type {
  NextComputeAnalysis,
  NextComputeFailure,
  NextComputeIssue,
  NextComputeItem,
  NextComputeLine,
  NextComputeRequest,
  NextComputeResource,
  NextComputeResponse,
  NextComputeRow,
  NextComputeSuccess,
  NonppnConfirmation,
  ValidationResult,
} from "../domain/n3canonical";

export type EngineMode = "desktop-rust" | "browser-ts";

/** Mode mesin saat ini berdasarkan keberadaan jembatan Tauri (cermin isDesktop). */
export function engineMode(): EngineMode {
  return isDesktop() ? "desktop-rust" : "browser-ts";
}

/** Label status bar (brief N3 §5.6): persis `Mesin: Rust (desktop)` / `Mesin: Browser (demo)`. */
export function engineModeLabel(mode: EngineMode = engineMode()): string {
  return mode === "desktop-rust" ? "Mesin: Rust (desktop)" : "Mesin: Browser (demo)";
}

export const DESKTOP_COMPUTE_UNAVAILABLE = "Mesin Rust desktop (next_compute) belum tersedia";

/** Masalah builder DTO (nextRequest): error = input volume tak sah yang membatalkan total final. */
export type BuilderIssue = { id: string; sev: "error" | "warn" | "info"; code: string; msg: string };

export type ComputeAdapterOutcome =
  | { status: "ok"; mode: EngineMode; modeLabel: string; request: NextComputeRequest; response: NextComputeSuccess; builderIssues?: BuilderIssue[] }
  | { status: "rejected"; mode: EngineMode; modeLabel: string; request: NextComputeRequest; response: NextComputeFailure; builderIssues?: BuilderIssue[] }
  | { status: "unavailable"; mode: "desktop-rust"; modeLabel: string; message: string; builderIssues?: BuilderIssue[] }
  | { status: "error"; mode: EngineMode; modeLabel: string; message: string; builderIssues?: BuilderIssue[] };

export interface ComputeViaAdapterOptions extends BuildNextComputeRequestOptions {
  /** auto (default): desktop bila ada invoke, browser bila tidak. desktop/browser: paksa jalur itu. */
  mode?: "auto" | "desktop" | "browser";
  /** Override invoke (uji/unit); default jembatan Tauri dari adapters/desktop. */
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

/** BuilderIssue error (volume tak sah: rincian kosong/tidak sah, keluaran tabel tak lengkap) membatalkan total final; warn/info (riwayat manual, qty duplikat) tidak. */
function blockingBuilderIssues(issues: readonly BuilderIssue[]): BuilderIssue[] {
  return issues.filter((i) => i.sev === "error");
}

function builderIssuesField(issues: readonly BuilderIssue[]): { builderIssues?: BuilderIssue[] } {
  return issues.length ? { builderIssues: [...issues] } : {};
}

/** Kegagalan terstruktur untuk builderIssues error: tanpa total apa pun. */
function builderFailure(blocking: readonly BuilderIssue[]): NextComputeFailure {
  return {
    ok: false,
    schemaVersion: NEXT_COMPUTE_SCHEMA_VERSION,
    error: {
      code: "volume-invalid",
      message: blocking.map((i) => `${i.id ? `${i.id}: ` : ""}${i.msg}`).join("; "),
    },
  };
}

/**
 * Gabungkan builderIssues ke respons sukses (global + per baris) TANPA
 * memutasi respons asal — invoke desktop dapat memakai ulang obyek yang
 * sama antar panggilan. Dipakai semua jalur agar masalah builder terlihat
 * sama di browser dan desktop.
 */
function withBuilderIssues(res: NextComputeSuccess, issues: readonly BuilderIssue[]): NextComputeSuccess {
  if (!issues.length) return res;
  const byId = new Map<string, BuilderIssue[]>();
  for (const bi of issues) {
    const arr = byId.get(bi.id);
    if (arr) arr.push(bi);
    else byId.set(bi.id, [bi]);
  }
  const rows = res.rows.map((r) => {
    const mine = byId.get(r.id);
    return mine?.length ? { ...r, issues: [...mine, ...r.issues] } : r;
  });
  return { ...res, rows, issues: [...issues, ...res.issues] };
}

function errString(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "kesalahan tidak diketahui";
}

/**
 * Satu titik masuk hitung berversi. Browser -> mesin TS kanonis. Desktop -> IPC `next_compute`;
 * tanpa Tauri/invoke yang menolak, hasilnya `unavailable` yang jelas (stub L20; Rust = L21).
 * Tidak pernah menggabungkan dua mesin dan tidak pernah mengklaim bukti Windows dari jalur ini.
 */
export async function computeViaAdapter(
  project: Project,
  opts: ComputeViaAdapterOptions = {},
): Promise<ComputeAdapterOutcome> {
  const { request, builderIssues } = buildNextComputeRequest(project, opts);
  const wanted = opts.mode ?? "auto";
  const invoke = opts.invoke ?? getInvoke();
  const useDesktop = wanted === "desktop" || (wanted === "auto" && invoke !== null);

  if (!useDesktop) {
    const mode: EngineMode = "browser-ts";
    const res = computeCanonical(request);
    if (!res.ok) {
      return { status: "rejected", mode, modeLabel: engineModeLabel(mode), request, response: res, ...builderIssuesField(builderIssues) };
    }
    const blocking = blockingBuilderIssues(builderIssues);
    if (blocking.length) {
      // Input volume tak sah: total atas rincian yang tersisa adalah total
      // sebagian, bukan final — masalah ditunjukkan, draf tetap tersimpan.
      return {
        status: "rejected", mode, modeLabel: engineModeLabel(mode), request,
        response: builderFailure(blocking), builderIssues: [...builderIssues],
      };
    }
    return {
      status: "ok", mode, modeLabel: engineModeLabel(mode), request,
      response: withBuilderIssues(res, builderIssues), ...builderIssuesField(builderIssues),
    };
  }

  const mode: EngineMode = "desktop-rust";
  const modeLabel = engineModeLabel(mode);
  if (!invoke) {
    return {
      status: "unavailable",
      mode,
      modeLabel,
      message: `${DESKTOP_COMPUTE_UNAVAILABLE} pada runtime ini (tanpa Tauri invoke); perintah Rust next_compute dikerjakan sebagai lot terpisah (L21). Mode browser tetap dapat menghitung dengan mesin TS.`,
      ...builderIssuesField(builderIssues),
    };
  }
  try {
    const res = await invoke<NextComputeSuccess | NextComputeFailure>("next_compute", { payload: request });
    if (res && typeof res === "object" && res.ok === true) {
      const success = res as NextComputeSuccess;
      const blocking = blockingBuilderIssues(builderIssues);
      if (blocking.length) {
        // Desktop tidak boleh menerbitkan total final dari DTO yang builder
        // tandai tak sah — builderIssues wajib ikut terbawa, bukan diabaikan
        // hanya karena invoke menjawab sukses.
        return {
          status: "rejected", mode, modeLabel, request,
          response: builderFailure(blocking), builderIssues: [...builderIssues],
        };
      }
      return {
        status: "ok", mode, modeLabel, request,
        response: withBuilderIssues(success, builderIssues), ...builderIssuesField(builderIssues),
      };
    }
    if (res && typeof res === "object" && res.ok === false) {
      return {
        status: "rejected", mode, modeLabel, request,
        response: res as NextComputeFailure, ...builderIssuesField(builderIssues),
      };
    }
    return {
      status: "error", mode, modeLabel,
      message: "Respons next_compute dari shell tidak dikenal (bukan sukses/gagal terstruktur).",
      ...builderIssuesField(builderIssues),
    };
  } catch (e) {
    return {
      status: "unavailable",
      mode,
      modeLabel,
      message: `${DESKTOP_COMPUTE_UNAVAILABLE}: ${errString(e)}`,
      ...builderIssuesField(builderIssues),
    };
  }
}

/** Nama pintu hitung berversi pada brief L91 (alias computeViaAdapter). */
export const versionedCompute = computeViaAdapter;

export type VersionedSummaryOutcome =
  | { status: "ok"; mode: EngineMode; modeLabel: string; summary: VersionedSummary; response: NextComputeSuccess; builderIssues?: BuilderIssue[] }
  | { status: "rejected"; mode: EngineMode; modeLabel: string; message: string; response: NextComputeFailure; builderIssues?: BuilderIssue[] }
  | { status: "unavailable"; mode: "desktop-rust"; modeLabel: string; message: string; builderIssues?: BuilderIssue[] }
  | { status: "error"; mode: EngineMode; modeLabel: string; message: string; builderIssues?: BuilderIssue[] };

export type VersionedSummaryState =
  | { status: "loading"; mode: EngineMode; modeLabel: string }
  | VersionedSummaryOutcome;

/** Ringkasan sinkron jalur browser: mesin TS kanonis atas DTO yang sama (tanpa invoke). */
export function summarizeVersionedSync(
  project: Project,
  opts: BuildNextComputeRequestOptions = {},
): VersionedSummaryOutcome {
  const mode: EngineMode = "browser-ts";
  const modeLabel = engineModeLabel(mode);
  const { request, builderIssues } = buildNextComputeRequest(project, opts);
  const res = computeCanonical(request);
  if (!res.ok) {
    return {
      status: "rejected", mode, modeLabel,
      message: `${res.error.code}: ${res.error.message}`, response: res,
      ...builderIssuesField(builderIssues),
    };
  }
  const blocking = blockingBuilderIssues(builderIssues);
  if (blocking.length) {
    // Ringkasan dari rincian tak sah yang dibuang builder adalah total
    // sebagian — jangan terbitkan sebagai ringkasan final.
    const failure = builderFailure(blocking);
    return {
      status: "rejected", mode, modeLabel,
      message: `${failure.error.code}: ${failure.error.message}`,
      response: failure, builderIssues: [...builderIssues],
    };
  }
  const merged = withBuilderIssues(res, builderIssues);
  return {
    status: "ok", mode, modeLabel,
    summary: summaryFromComputeSuccess(project, merged), response: merged,
    ...builderIssuesField(builderIssues),
  };
}

/**
 * Ringkasan lewat pintu berversi: desktop -> invoke next_compute Rust (unavailable
 * ditampilkan apa adanya, TIDAK diam-diam memakai TS), browser -> kanonis TS.
 */
export async function summarizeViaVersioned(
  project: Project,
  opts: ComputeViaAdapterOptions = {},
): Promise<VersionedSummaryOutcome> {
  const out = await computeViaAdapter(project, opts);
  if (out.status === "ok") {
    return {
      status: "ok", mode: out.mode, modeLabel: out.modeLabel,
      summary: summaryFromComputeSuccess(project, out.response), response: out.response,
      ...builderIssuesField(out.builderIssues ?? []),
    };
  }
  if (out.status === "rejected") {
    return {
      status: "rejected", mode: out.mode, modeLabel: out.modeLabel,
      message: `${out.response.error.code}: ${out.response.error.message}`, response: out.response,
      ...builderIssuesField(out.builderIssues ?? []),
    };
  }
  return out;
}

/**
 * Hook panel untuk total/status/rekap (L91): browser menghitung kanonis sinkron;
 * desktop hanya lewat invoke Rust secara async — saat unavailable panel menampilkan
 * pesan itu apa adanya dan tidak memakai angka TS lama.
 */
export function useVersionedSummary(project: Project | null | undefined): VersionedSummaryState {
  const desk = isDesktop();
  const browser = useMemo(
    () => (!project || desk ? null : summarizeVersionedSync(project)),
    [project, desk],
  );
  // Hasil async ter-tag proyek sumbernya: loading diturunkan saat render bila
  // proyek berubah (tag beda), jadi effect tidak perlu setState loading sinkron.
  const [asyncResult, setAsyncResult] = useState<{ project: Project; state: VersionedSummaryOutcome } | null>(null);
  useEffect(() => {
    if (!project || !desk) return;
    let live = true;
    void summarizeViaVersioned(project, { mode: "desktop" }).then((o) => { if (live) setAsyncResult({ project, state: o }); });
    return () => { live = false; };
  }, [project, desk]);
  if (!project) return { status: "loading", mode: "browser-ts", modeLabel: engineModeLabel("browser-ts") };
  if (!desk) return browser ?? { status: "loading", mode: "browser-ts", modeLabel: engineModeLabel("browser-ts") };
  return asyncResult && asyncResult.project === project
    ? asyncResult.state
    : { status: "loading", mode: "desktop-rust", modeLabel: engineModeLabel("desktop-rust") };
}

// ---------- Baris per-baris + details analisa (L95, tutup P2) ----------
// Grid RAB dan panel details AHSP membaca baris dari respons kanonis yang SAMA dengan
// total resmi (versionedCompute/summarizeViaVersioned), bukan domain/compute legacy.
// Selisih lama (markup per baris legacy vs markup sekali kanonis) hilang dari tampilan:
// jumlah baris item kanonis = direct, lalu markup proyek sekali di rekap (K1).

export type VersionedRowsOutcome =
  | { status: "ok"; mode: EngineMode; modeLabel: string; response: NextComputeSuccess; byId: Map<string, NextComputeRow>; builderIssues?: BuilderIssue[] }
  | { status: "rejected"; mode: EngineMode; modeLabel: string; message: string; response: NextComputeFailure; builderIssues?: BuilderIssue[] }
  | { status: "unavailable"; mode: "desktop-rust"; modeLabel: string; message: string; builderIssues?: BuilderIssue[] }
  | { status: "error"; mode: EngineMode; modeLabel: string; message: string; builderIssues?: BuilderIssue[] };

export type VersionedRowsState =
  | { status: "loading"; mode: EngineMode; modeLabel: string }
  | VersionedRowsOutcome;

function rowsOutcomeFromAdapter(out: ComputeAdapterOutcome): VersionedRowsOutcome {
  if (out.status === "ok") {
    return {
      status: "ok", mode: out.mode, modeLabel: out.modeLabel, response: out.response,
      byId: new Map(out.response.rows.map((r) => [r.id, r])),
      ...builderIssuesField(out.builderIssues ?? []),
    };
  }
  if (out.status === "rejected") {
    return {
      status: "rejected", mode: out.mode, modeLabel: out.modeLabel,
      message: `${out.response.error.code}: ${out.response.error.message}`, response: out.response,
      ...builderIssuesField(out.builderIssues ?? []),
    };
  }
  return out;
}

/**
 * Baris kanonis sinkron jalur browser (untuk grid/details yang dirender sinkron).
 * Di desktop fungsi ini TIDAK menghitung TS diam-diam: kembalikan unavailable —
 * panel desktop memakai useVersionedRows (async lewat next_compute).
 */
export function versionedRowsSync(
  project: Project,
  opts: BuildNextComputeRequestOptions = {},
): VersionedRowsOutcome {
  if (isDesktop()) {
    const mode: EngineMode = "desktop-rust";
    return {
      status: "unavailable", mode, modeLabel: engineModeLabel(mode),
      message: `${DESKTOP_COMPUTE_UNAVAILABLE} pada jalur sinkron; gunakan useVersionedRows (async next_compute) di desktop.`,
    };
  }
  const mode: EngineMode = "browser-ts";
  const modeLabel = engineModeLabel(mode);
  const { request, builderIssues } = buildNextComputeRequest(project, opts);
  const res = computeCanonical(request);
  if (!res.ok) {
    return {
      status: "rejected", mode, modeLabel,
      message: `${res.error.code}: ${res.error.message}`, response: res,
      ...builderIssuesField(builderIssues),
    };
  }
  const blocking = blockingBuilderIssues(builderIssues);
  if (blocking.length) {
    // Baris atas rincian tak sah yang dibuang adalah tampilan sebagian —
    // grid tidak boleh menampilkannya seolah total resmi lengkap.
    const failure = builderFailure(blocking);
    return {
      status: "rejected", mode, modeLabel,
      message: `${failure.error.code}: ${failure.error.message}`,
      response: failure, builderIssues: [...builderIssues],
    };
  }
  const merged = withBuilderIssues(res, builderIssues);
  return {
    status: "ok", mode, modeLabel, response: merged,
    byId: new Map(merged.rows.map((r) => [r.id, r])),
    ...builderIssuesField(builderIssues),
  };
}

/**
 * Hook baris untuk grid RAB/details (L95): browser kanonis sinkron; desktop async lewat
 * invoke next_compute — loading/unavailable/rejected ditampilkan apa adanya (label mesin),
 * tidak pernah memakai baris TS legacy sebagai pengganti diam-diam.
 */
export function useVersionedRows(project: Project | null | undefined): VersionedRowsState {
  const desk = isDesktop();
  const browser = useMemo(
    () => (!project || desk ? null : versionedRowsSync(project)),
    [project, desk],
  );
  // Hasil async ter-tag proyek sumbernya: loading diturunkan saat render bila
  // proyek berubah (tag beda), jadi effect tidak perlu setState loading sinkron.
  const [asyncResult, setAsyncResult] = useState<{ project: Project; state: VersionedRowsOutcome } | null>(null);
  useEffect(() => {
    if (!project || !desk) return;
    let live = true;
    void computeViaAdapter(project, { mode: "desktop" }).then((o) => { if (live) setAsyncResult({ project, state: rowsOutcomeFromAdapter(o) }); });
    return () => { live = false; };
  }, [project, desk]);
  if (!project) return { status: "loading", mode: "browser-ts", modeLabel: engineModeLabel("browser-ts") };
  if (!desk) return browser ?? { status: "loading", mode: "browser-ts", modeLabel: engineModeLabel("browser-ts") };
  return asyncResult && asyncResult.project === project
    ? asyncResult.state
    : { status: "loading", mode: "desktop-rust", modeLabel: engineModeLabel("desktop-rust") };
}

export type VersionedAnalysisOutcome =
  | { status: "ok"; mode: "browser-ts"; modeLabel: string; code: string; perUnit: number; hsp: number; rate: number; missing: string[]; divisorZero: boolean; lines: { code: string; coef: number; divisor: number; unitPrice: number; amount: number }[]; builderIssues?: BuilderIssue[] }
  | { status: "missing"; mode: EngineMode; modeLabel: string; code: string; builderIssues?: BuilderIssue[] }
  | { status: "rejected"; mode: EngineMode; modeLabel: string; message: string; builderIssues?: BuilderIssue[] }
  | { status: "unavailable"; mode: "desktop-rust"; modeLabel: string; message: string };

/**
 * Satu analisa kanonis untuk panel details AHSP (L95): komponen per satuan dari mesin yang sama
 * (canonicalAnalysisForCode atas DTO yang sama). Sinkron browser saja; di desktop unavailable
 * jujur (panel details tidak memakai ahspCalc legacy sebagai pengganti diam-diam).
 */
export function versionedAnalysisSync(
  project: Project,
  code: string,
  opts: BuildNextComputeRequestOptions = {},
): VersionedAnalysisOutcome {
  if (isDesktop()) {
    const mode: EngineMode = "desktop-rust";
    return {
      status: "unavailable", mode, modeLabel: engineModeLabel(mode),
      message: `${DESKTOP_COMPUTE_UNAVAILABLE} — details analisa per komponen belum tersedia pada jalur sinkron desktop.`,
    };
  }
  const mode: EngineMode = "browser-ts";
  const modeLabel = engineModeLabel(mode);
  const { request, builderIssues } = buildNextComputeRequest(project, opts);
  const v = validateNextComputeRequest(request);
  if (!v.ok) {
    return { status: "rejected", mode, modeLabel, message: `${v.code}: ${v.message}`, ...builderIssuesField(builderIssues) };
  }
  const calc = canonicalAnalysisForCode(request, code);
  if (!calc) return { status: "missing", mode, modeLabel, code, ...builderIssuesField(builderIssues) };
  // Analisa per satuan tidak bergantung qty rincian, jadi builderIssues
  // tidak memblokirnya — tetapi tetap dibawa agar tidak hilang diam-diam.
  return {
    status: "ok", mode, modeLabel, code,
    perUnit: calc.perUnit, hsp: calc.hsp, rate: calc.rate,
    missing: calc.missing, divisorZero: calc.divisorZero, lines: calc.lines,
    ...builderIssuesField(builderIssues),
  };
}
