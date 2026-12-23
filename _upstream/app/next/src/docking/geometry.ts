// O12 DOCKING GEOMETRY — batas ukuran, penjepitan persegi, dan pembagian ukuran split.
// Murni: tanpa React/DOM, tanpa data proyek. Semua unit adalah piksel CSS (DPI scaling
// sudah ditangani browser: clientX/offsetWidth/clientWidth sama-sama piksel CSS).

export interface Size {
  w: number;
  h: number;
}
export interface RectLike {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Batas bawah jendela floating (masih nyaman: tab + tombol menu/tutup terlihat). */
export const MIN_FLOAT_W = 240;
export const MIN_FLOAT_H = 150;
/** Batas bawah sel grid docked; sama dengan min-width/min-height pada globals.css. */
export const MIN_GROUP_W = 64;
export const MIN_GROUP_H = 27;
/** Tinggi title bar grup (grp-head) dan jendela OS (titlebar). */
export const HEAD_H = 24;
export const TITLEBAR_H = 28;
/** Margin aman flyout auto-hide terhadap tepi area. */
export const FLYOUT_MARGIN = 48;

export const num = (v: unknown, d = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : d);

/** clamp yang aman walau a > b (selalu menghasilkan nilai di antara kedua batas). */
export function clamp(v: number, a: number, b: number): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  return Math.max(lo, Math.min(hi, v));
}

const px = (v: number): number => Math.round(v * 100) / 100;

/**
 * Menempatkan persegi di dalam area TANPA memotong titlebar/tombol:
 * - ukuran minimal MIN_FLOAT_* hanya bila area cukup; bila area lebih kecil, pakai area.
 * - x/y dijepit sehingga seluruh persegi (bukan sebagian) berada dalam area.
 * Idempoten: fitRect(fitRect(r)) === fitRect(r) untuk masukan yang sama.
 */
export function fitRect(r: Partial<RectLike> | null | undefined, area: Size, minW = MIN_FLOAT_W, minH = MIN_FLOAT_H): RectLike {
  const aw = Math.max(1, num(area?.w, 1));
  const ah = Math.max(1, num(area?.h, 1));
  const loW = Math.min(Math.max(1, minW), aw);
  const loH = Math.min(Math.max(1, minH), ah);
  const w = px(clamp(num(r?.w, loW), loW, aw));
  const h = px(clamp(num(r?.h, loH), loH, ah));
  const x = px(clamp(num(r?.x, 0), 0, Math.max(0, aw - w)));
  const y = px(clamp(num(r?.y, 0), 0, Math.max(0, ah - h)));
  return { x, y, w, h };
}

/**
 * Menormalkan bobot split agar tiap anak memperoleh porsi minimum.
 * Bila ruang cukup, tiap bagian >= minPx/totalPx. Bila ruang tidak cukup, semua dibagi rata.
 * Mengembalikan array sepanjang count; representasi asli dipertahankan bila sudah memenuhi.
 */
export function fitShares(sizes: unknown, count: number, totalPx = 0, minPx = MIN_GROUP_W): number[] {
  const n = Math.max(0, Math.floor(count));
  if (!n) return [];
  const src = Array.isArray(sizes) ? sizes : [];
  const raw = Array.from({ length: n }, (_, i) => Math.max(0, num(src[i], 1)));
  let sum = raw.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) {
    raw.fill(1);
    sum = n;
  }
  if (!(totalPx > 0)) return raw;
  const minShare = Math.min(1 / n, Math.max(0, minPx) / totalPx);
  const share = raw.map((v) => v / sum);
  if (share.every((s) => s >= minShare - 1e-9)) return raw;

  const sh = [...share];
  const fixed = new Array<boolean>(n).fill(false);
  for (let pass = 0; pass < n; pass++) {
    let deficit = 0;
    let freshly = 0;
    for (let i = 0; i < n; i++) {
      if (!fixed[i] && sh[i] < minShare - 1e-12) {
        deficit += minShare - sh[i];
        sh[i] = minShare;
        fixed[i] = true;
        freshly++;
      }
    }
    if (!freshly) break;
    const freeSum = sh.reduce((a, v, i) => a + (!fixed[i] ? v : 0), 0);
    if (freeSum <= 1e-12) break;
    for (let i = 0; i < n; i++) if (!fixed[i]) sh[i] = Math.max(minShare, sh[i] - (deficit * sh[i]) / freeSum);
  }
  const tot = sh.reduce((a, b) => a + b, 0) || 1;
  return sh.map((s) => (s / tot) * sum);
}
