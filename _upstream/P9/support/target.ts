// Dipakai ulang dari P13 (QA swarm P): ../Swarm-Dinamis-OP/P/agen/P13/support/target.ts
// Disalin ke P9/support agar bukti mandiri; isi logika tidak diubah.
// Target numerik independen: aritmetika desimal eksak memakai BigInt,
// bukan fungsi hitung aplikasi. Dipakai sebagai pembanding tangan.

interface Dec {
  i: bigint;
  scale: number;
}

function parseDec(s: string): Dec {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(String(s).trim());
  if (!m) throw new Error(`bukan desimal: ${s}`);
  const sign = m[1] === "-" ? -1n : 1n;
  const whole = m[2] || "0";
  const frac = m[3] ?? "";
  return { i: sign * BigInt(whole + frac), scale: frac.length };
}

function pow10(n: number): bigint {
  return 10n ** BigInt(n);
}

function formatDec(i: bigint, scale: number): string {
  const neg = i < 0n;
  const digits = (neg ? -i : i).toString().padStart(scale + 1, "0");
  const whole = digits.slice(0, digits.length - scale) || "0";
  const frac = scale ? digits.slice(digits.length - scale) : "";
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

/** Perkalian desimal eksak: "1293.991" Ã— "72.745" = "94131375.295". */
export function mulDec(a: string, b: string): string {
  const x = parseDec(a);
  const y = parseDec(b);
  return formatDec(x.i * y.i, x.scale + y.scale);
}

/** Penjumlahan desimal eksak. */
export function addDec(a: string, b: string): string {
  const x = parseDec(a);
  const y = parseDec(b);
  const scale = Math.max(x.scale, y.scale);
  const ax = x.i * pow10(scale - x.scale);
  const by = y.i * pow10(scale - y.scale);
  return formatDec(ax + by, scale);
}

/** Pengurangan desimal eksak. */
export function subDec(a: string, b: string): string {
  const x = parseDec(a);
  const y = parseDec(b);
  const scale = Math.max(x.scale, y.scale);
  return formatDec(x.i * pow10(scale - x.scale) - y.i * pow10(scale - y.scale), scale);
}

export function decToNumber(s: string): number {
  return Number(s);
}
