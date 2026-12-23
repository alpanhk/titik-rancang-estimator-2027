// Q5 · RESOURCE MASTER AND PRICING — pencatat peta kasus.
//
// Setiap kasus menulis SATU baris ke stdout: [ID] VERDICT expected=… observed=…
// sehingga log dapat dipindai dan dipetakan kembali ke README. `sama` gagal
// keras bila nilai pembanding tidak cocok; `temuan` hanya mencatat
// ketidaksesuaian kontrak dan tes pemanggil tetap memaku hasil amatan.
import assert from "node:assert/strict";

const fmt = (v: unknown): string => {
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(10)));
  if (typeof v === "string") return JSON.stringify(v);
  return JSON.stringify(v) ?? String(v);
};

function dekat(a: unknown, b: unknown, tol: number): boolean {
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) && Number.isNaN(b);
    return Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => dekat(x, b[i], tol));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object).sort();
    const kb = Object.keys(b as object).sort();
    return ka.length === kb.length
      && ka.every((k, i) => k === kb[i] && dekat((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol));
  }
  return Object.is(a, b);
}

export type Verdict = "SAMA" | "BEDA" | "TEMUAN";

export function catat(id: string, verdict: Verdict, expected: unknown, observed: unknown, note = ""): void {
  console.log(`[${id}] ${verdict} expected=${fmt(expected)} observed=${fmt(observed)}${note ? ` note=${note}` : ""}`);
}

/** Bandingkan nilai pembanding dengan hasil; gagal tes bila beda. */
export function sama(id: string, expected: unknown, observed: unknown, tol = 1e-12): void {
  const ok = dekat(expected, observed, tol);
  catat(id, ok ? "SAMA" : "BEDA", expected, observed);
  assert.ok(ok, `${id}: expected ${fmt(expected)} observed ${fmt(observed)}`);
}

/**
 * Catat ketidaksesuaian kontrak (bukan kelulusan). Tes pemanggil wajib memaku
 * hasil amatan (assert) agar perubahan perilaku membuka kembali peta ini.
 */
export function temuan(id: string, kontrak: unknown, observed: unknown, catatan: string): void {
  catat(id, "TEMUAN", kontrak, observed, catatan);
}
