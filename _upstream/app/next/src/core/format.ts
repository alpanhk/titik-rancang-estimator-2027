// Format angka Indonesia (1.234.567,89). Rumus & angka dibaca lewat parser aman di domain/formula.ts.
import { parseNumeric } from "@/domain/formula";
export { parseNumeric, evalFormula } from "@/domain/formula";
const cache = new Map<number, Intl.NumberFormat>();
const nf = (d: number) => {
  let f = cache.get(d);
  if (!f) {
    f = new Intl.NumberFormat("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
    cache.set(d, f);
  }
  return f;
};
export const fmt = (n: number, d = 2) => nf(d).format(Object.is(n, -0) || Math.abs(n) < 1e-9 ? 0 : n);
export const rp = (n: number) => fmt(Math.round(n), 0);
export const pct = (n: number, d = 2) => `${fmt(n, d)}%`;
export const fmtKoef = (n: number) => nf(4).format(n).replace(/0{1,2}$/, (m) => (m.length === 2 ? "" : ""));
export const fmtTime = (t: number) => new Date(t).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });

/** Menerima "12,5", "1.250,75", "12.5", "=2*3,5+1". Tidak valid → null (tidak pernah menjadi 0 diam-diam). */
export function parseNum(raw: string): number | null {
  const r = parseNumeric(raw);
  return r.ok ? r.value : null;
}

const S = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
function tb(n: number): string {
  if (n < 12) return S[n];
  if (n < 20) return `${tb(n - 10)} belas`;
  if (n < 100) return `${tb(Math.floor(n / 10))} puluh ${tb(n % 10)}`;
  if (n < 200) return `seratus ${tb(n - 100)}`;
  if (n < 1000) return `${tb(Math.floor(n / 100))} ratus ${tb(n % 100)}`;
  if (n < 2000) return `seribu ${tb(n - 1000)}`;
  if (n < 1e6) return `${tb(Math.floor(n / 1000))} ribu ${tb(n % 1000)}`;
  if (n < 1e9) return `${tb(Math.floor(n / 1e6))} juta ${tb(n % 1e6)}`;
  if (n < 1e12) return `${tb(Math.floor(n / 1e9))} miliar ${tb(n % 1e9)}`;
  return `${tb(Math.floor(n / 1e12))} triliun ${tb(n % 1e12)}`;
}
export const terbilang = (n: number) => `${tb(Math.max(0, Math.round(n))).replace(/\s+/g, " ").trim() || "nol"} rupiah`;
