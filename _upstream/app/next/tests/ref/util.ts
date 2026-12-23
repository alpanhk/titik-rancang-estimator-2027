// REF comparator — utilitas uji (toleransi numerik, direktori artefak, pencarian baris).
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellText, type Cell } from "./readback";

/** Bandingkan angka f64 dengan toleransi relatif (default 1e-9). */
export function approx(actual: number | null | undefined, expected: number, eps = 1e-9, msg = ""): void {
  assert.notEqual(actual, null, `${msg}: nilai null, harus ${expected}`);
  assert.notEqual(actual, undefined, `${msg}: nilai undefined, harus ${expected}`);
  const a = actual as number;
  assert.ok(
    Math.abs(a - expected) <= eps * Math.max(1, Math.abs(expected)),
    `${msg}: ${a} ≠ ${expected} (selisih ${Math.abs(a - expected)})`,
  );
}

/** Direktori artefak bukti (bisa diarahkan ke direktori bukti MC4 lewat TR_REF_OUT). */
export function artifactsDir(): string {
  const d = process.env.TR_REF_OUT ?? join(tmpdir(), "estimator-ref-out");
  mkdirSync(d, { recursive: true });
  return d;
}

export function writeArtifact(name: string, bytes: Uint8Array): string {
  const path = join(artifactsDir(), name);
  writeFileSync(path, bytes);
  return path;
}

export interface SheetRow {
  row: number;
  cells: Map<number, Cell>;
}

/** Semua baris sheet (indeks kolom -> sel), urut nomor baris. */
export function sheetRows(cells: Map<string, Cell>): SheetRow[] {
  const rows = new Map<number, Map<number, Cell>>();
  for (const c of cells.values()) {
    const m = rows.get(c.row) ?? new Map<number, Cell>();
    m.set(c.col, c);
    rows.set(c.row, m);
  }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, m]) => ({ row, cells: m }));
}

/** Baris pertama yang salah satu selnya berisi teks `needle`. */
export function rowWithText(cells: Map<string, Cell>, needle: string): SheetRow | undefined {
  return sheetRows(cells).find((r) => [...r.cells.values()].some((c) => cellText(c).includes(needle)));
}

/** Nilai numerik pada kolom (0-based) suatu baris. */
export function numAt(row: SheetRow | undefined, col: number): number | null {
  const c = row?.cells.get(col);
  if (!c || c.v === undefined || c.v === "") return null;
  const n = Number(c.v);
  return Number.isFinite(n) ? n : null;
}
