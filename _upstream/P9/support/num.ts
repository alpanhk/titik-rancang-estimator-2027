// Utilitas angka untuk uji P9: perbandingan dengan toleransi f64 eksplisit.
import assert from "node:assert/strict";

export function close(actual: number, expected: number, eps = 1e-9, label = ""): void {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= eps,
    `${label ? label + ": " : ""}${actual} != ${expected} (toleransi ${eps})`,
  );
}

export function round(v: number, d = 6): number {
  const p = 10 ** d;
  return Math.round(v * p) / p;
}
