"use client";
// Adapter Excel desktop Next (N5 §5 langkah 5, lot L61).
// - Ekspor: perintah Rust `next_export_xlsx` (crate next_xlsx di atas
//   `export::export` R17 salinan), digerbang draf.
// - Impor: perintah Rust `next_import_xlsx_preview` (calamine via
//   `import::load` R17, nilai tersimpan saja; rumus tidak dijalankan).
//   Hasilnya PRATINJAU — adapter ini tidak pernah menimpa proyek aktif.
// - Browser: tidak tersedia. Jalur browser tetap SpreadsheetML `.xls` +
//   tempel TSV dengan label jujur (BROWSER_WORKBOOK_LABEL di n5Snapshot).
import { getInvoke, pickExcelSaveFile, type PickOutcome } from "./desktop";
import { BROWSER_WORKBOOK_LABEL } from "./n5Snapshot";

export interface NextExportReport {
  path: string;
  bytes: number;
  sheets: string[];
  total: number;
  itemCount: number;
  draft: boolean;
  problemCount: number;
}

export interface NextPreviewItem {
  code: string;
  name: string;
  unit: string;
  qty: number;
  price: number;
  amount: number;
}

export interface NextPreviewResource {
  code: string;
  name: string;
  unit: string;
  kind: string;
  price: number;
}

export interface NextImportPreview {
  sourcePath: string;
  projectName: string;
  projectCode: string;
  itemCount: number;
  resourceCount: number;
  analysisCount: number;
  total: number;
  warnings: string[];
  items: NextPreviewItem[];
  resources: NextPreviewResource[];
  valuesOnly: boolean;
  formulaPolicy: string;
}

export type NextExportOutcome =
  | { status: "ok"; report: NextExportReport }
  | { status: "error"; message: string }
  | { status: "unavailable"; message: string };

export type NextImportOutcome =
  | { status: "ok"; preview: NextImportPreview }
  | { status: "error"; message: string }
  | { status: "unavailable"; message: string };

// ---------- Gerbang draf sisi-TS (cermin next_export_gate Rust) ----------

export type NextExportLevel = "clean" | "draft-confirm" | "blocked";

export interface NextExportAssessment {
  kind: string;
  known: boolean;
  ok: boolean;
  draft: boolean;
  level: NextExportLevel;
  blockers: string[];
  problems: string[];
  canDraft: boolean;
}

const KNOWN_KINDS = ["xlsx", "pdf", "ahsp", "print"];

/**
 * Penilaian gerbang ekspor mengikuti `next_export_gate` crate next_xlsx
 * (= `export_gate` studio/src-tauri/src/main.rs R17): kosong ditolak semua
 * format; bermasalah + xlsx/pdf = draf butuh konfirmasi sadar; bermasalah +
 * ahsp/print (tanpa tanda DRAF jelas) diblokir meski dikonfirmasi.
 * Rust tetap otoritas final — penilaian ini hanya untuk dialog konfirmasi.
 */
export function assessNextExport(input: {
  kind: string;
  itemCount: number;
  usedAhspCount: number;
  problems: string[];
  draftConfirmed: boolean;
}): NextExportAssessment {
  const kind = String(input.kind ?? "");
  const known = KNOWN_KINDS.includes(kind);
  const problems = (input.problems ?? []).filter((s) => typeof s === "string" && s.trim().length > 0);
  const canDraft = known && (kind === "xlsx" || kind === "pdf");
  const blockers: string[] = [];
  if (!known) blockers.push(`Jenis laporan tidak dikenal: ${kind || "(kosong)"}. Ekspor dibatalkan.`);
  if (input.itemCount === 0)
    blockers.push("Proyek belum memiliki pekerjaan. Tambahkan pekerjaan sebelum ekspor; laporan biaya kosong tidak dibuat.");
  if (kind === "ahsp" && input.itemCount > 0 && input.usedAhspCount === 0)
    blockers.push("Belum ada AHSP terpakai yang terhubung ke pekerjaan. Hubungkan pekerjaan ke AHSP sebelum mengekspor PDF AHSP.");
  if (problems.length > 0 && known && input.itemCount > 0 && !canDraft) {
    blockers.push(
      kind === "print"
        ? "Cetak jilid tidak memuat tanda DRAF yang jelas pada lembar terpilih, jadi jalur berisiko diblokir. Selesaikan pemeriksaan, atau ekspor draf Excel/PDF ringkas."
        : "PDF AHSP tidak memuat tanda DRAF yang jelas, jadi jalur berisiko diblokir. Selesaikan pemeriksaan sebelum mengekspor PDF AHSP.",
    );
  }
  const draft = problems.length > 0 && canDraft && blockers.length === 0;
  const ok = blockers.length === 0 && (!draft || input.draftConfirmed === true);
  const level: NextExportLevel = blockers.length > 0 ? "blocked" : draft ? "draft-confirm" : "clean";
  return { kind, known, ok, draft, level, blockers, problems, canDraft };
}

// ---------- Validasi bentuk path .xlsx ----------

/** Path absolut berekstensi `.xlsx`, tanpa '..', karakter kontrol, atau spasi tepi. */
export function hasValidXlsxPathShape(path: string): boolean {
  if (!path || path !== path.trim()) return false;
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\");
  const isPosixAbs = path.startsWith("/");
  if (!isWinAbs && !isPosixAbs) return false;
  const parts = path.split(/[\\/]/);
  if (parts.includes("..")) return false;
  return /\.xlsx$/i.test(parts[parts.length - 1] ?? "");
}

function errMsg(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "Kesalahan tidak diketahui pada jembatan desktop";
}

const BROWSER_MSG =
  `Excel .xlsx biner hanya tersedia pada aplikasi desktop. Di browser jalur yang ada adalah ${BROWSER_WORKBOOK_LABEL} + tempel TSV dengan pratinjau.`;

/**
 * Memilih tujuan ekspor `.xlsx` lewat dialog OS khusus Excel (mode "save_xlsx"),
 * BUKAN pemilih simpan proyek: pemilih proyek akan mengubah ".xlsx" menjadi
 * ".xlsx.trnext.json". Cancel diteruskan sebagai "cancelled" — tidak menulis berkas.
 */
export async function pickXlsxExportPath(defaultName?: string): Promise<PickOutcome> {
  return pickExcelSaveFile(defaultName);
}

/** Ekspor `.xlsx` desktop. `project` adalah JSON proyek Next/R17 apa adanya. */
export async function exportNextXlsx(
  path: string,
  project: unknown,
  draftConfirmed: boolean,
): Promise<NextExportOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: BROWSER_MSG };
  if (!hasValidXlsxPathShape(path)) {
    return { status: "error", message: "Path tujuan tidak valid (harus path absolut berekstensi .xlsx tanpa karakter kontrol atau '..')." };
  }
  try {
    const report = await invoke<NextExportReport>("next_export_xlsx", {
      path,
      project,
      draftConfirmed: draftConfirmed === true,
    });
    if (!report || typeof report.path !== "string") {
      return { status: "error", message: "Respons ekspor dari shell tidak lengkap." };
    }
    return { status: "ok", report };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}

/**
 * Impor `.xlsx` PRATINJAU (baca nilai tersimpan saja). Tidak menimpa proyek
 * aktif; pemanggil menampilkan pratinjau lalu memutuskan sendiri penerapan.
 */
export async function importNextXlsxPreview(path: string): Promise<NextImportOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: BROWSER_MSG };
  if (!hasValidXlsxPathShape(path)) {
    return { status: "error", message: "Path sumber tidak valid (harus path absolut berekstensi .xlsx tanpa karakter kontrol atau '..')." };
  }
  try {
    const preview = await invoke<NextImportPreview>("next_import_xlsx_preview", { path });
    if (!preview || typeof preview.sourcePath !== "string" || typeof preview.total !== "number") {
      return { status: "error", message: "Respons pratinjau impor dari shell tidak lengkap." };
    }
    return { status: "ok", preview };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}
