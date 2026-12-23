// REF comparator — implementasi acuan independen.
//
// Berkas ini sengaja TIDAK mengimpor apa pun dari aplikasi. Algoritmenya ditulis
// ulang dari spesifikasi kontrak (bukan memanggil kode yang diuji) sehingga hasil
// aplikasi dapat dibandingkan dengan sisi kedua yang benar-benar terpisah.
// - Rumus: recursive-descent, sedangkan aplikasi memakai shunting-yard.
// - Kurva S: jumlah bobot tertimbang per minggu dari jadwal eksplisit.
// - Harga: penjumlahan komponen per jenis dari data mentah.
//
// Tidak ada impor runtime maupun tipe dari aplikasi: bentuk data dideklarasikan lokal.

// ---------------------------------------------------------------------------
// Rumus aritmetika
// ---------------------------------------------------------------------------

export type RumusError = "kosong" | "token" | "kurung" | "operator" | "nol" | "hasil";
export interface RumusHasil {
  ok: boolean;
  value: number | null;
  error?: RumusError;
}

type Tok =
  | { t: "num"; v: number }
  | { t: "op"; v: string }
  | { t: "lp" }
  | { t: "rp" }
  | { t: "id"; v: string };

class RumusErr extends Error {
  constructor(readonly code: RumusError) {
    super(code);
  }
}

/** Normalisasi token angka gaya Indonesia (1.250,50 -> 1250.5; 12,5 -> 12.5). */
export function angkaId(tok: string): number | null {
  if (tok.includes(",") && tok.includes(".")) {
    if (!/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(tok)) return null;
    return Number(tok.replace(/\./g, "").replace(",", "."));
  }
  if (tok.includes(",")) {
    const parts = tok.split(",");
    if (parts.length > 2) return null;
    const v = Number(parts.join("."));
    return Number.isFinite(v) ? v : null;
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(tok)) return Number(tok.replace(/\./g, ""));
  const v = Number(tok);
  return Number.isFinite(v) ? v : null;
}

function tokenizeRumus(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.,]/.test(ch)) {
      let j = i;
      while (j < src.length && /[0-9.,]/.test(src[j])) j++;
      const v = angkaId(src.slice(i, j));
      if (v === null) throw new RumusErr("token");
      out.push({ t: "num", v });
      i = j;
      continue;
    }
    if ("+-*/×:".includes(ch)) {
      out.push({ t: "op", v: ch === "×" ? "*" : ch === ":" ? "/" : ch });
      i++;
      continue;
    }
    if (ch === "%") {
      out.push({ t: "op", v: "%" });
      i++;
      continue;
    }
    if (ch === "(" || ch === ")") {
      out.push(ch === "(" ? { t: "lp" } : { t: "rp" });
      i++;
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: "id", v: src.slice(i, j) });
      i = j;
      continue;
    }
    throw new RumusErr("token");
  }
  return out;
}

/**
 * Evaluator acuan: expr := term (('+'|'-') term)* ; term := unary (('*'|'/') unary)* ;
 * unary := '-' unary | postfix ; postfix := primary '%'* ; primary := angka | nama | '(' expr ')'.
 * `scope` dipakai untuk rumus tabel bervolume (nama kolom).
 */
export function evalRumus(src: string, scope: Record<string, number> = {}): RumusHasil {
  const raw = src.trim().replace(/^=/, "");
  if (!raw.trim()) return { ok: false, value: null, error: "kosong" };
  let toks: Tok[];
  try {
    toks = tokenizeRumus(raw);
  } catch (e) {
    return { ok: false, value: null, error: e instanceof RumusErr ? e.code : "token" };
  }
  let i = 0;
  const peek = (): Tok | undefined => toks[i];
  const parseExpr = (): number => {
    let v = parseTerm();
    for (;;) {
      const t = peek();
      if (t?.t === "op" && (t.v === "+" || t.v === "-")) {
        i++;
        const r = parseTerm();
        v = t.v === "+" ? v + r : v - r;
      } else break;
    }
    return v;
  };
  const parseTerm = (): number => {
    let v = parseUnary();
    for (;;) {
      const t = peek();
      if (t?.t === "op" && (t.v === "*" || t.v === "/")) {
        i++;
        const r = parseUnary();
        if (t.v === "/") {
          if (r === 0) throw new RumusErr("nol");
          v = v / r;
        } else v = v * r;
      } else break;
    }
    return v;
  };
  const parseUnary = (): number => {
    const t = peek();
    if (t?.t === "op" && t.v === "-") {
      i++;
      return -parseUnary();
    }
    return parsePostfix();
  };
  const parsePostfix = (): number => {
    let v = parsePrimary();
    for (;;) {
      const t = peek();
      if (t?.t === "op" && t.v === "%") {
        i++;
        v = v / 100;
      } else break;
    }
    return v;
  };
  const parsePrimary = (): number => {
    const t = toks[i++];
    if (!t) throw new RumusErr("operator");
    if (t.t === "num") return t.v;
    if (t.t === "id") {
      if (!(t.v in scope)) throw new RumusErr("token");
      return scope[t.v];
    }
    if (t.t === "lp") {
      const v = parseExpr();
      const close = toks[i++];
      if (!close || close.t !== "rp") throw new RumusErr("kurung");
      return v;
    }
    throw new RumusErr("operator");
  };
  try {
    const v = parseExpr();
    if (i !== toks.length) return { ok: false, value: null, error: "operator" };
    if (!Number.isFinite(v)) return { ok: false, value: null, error: "hasil" };
    return { ok: true, value: v };
  } catch (e) {
    return { ok: false, value: null, error: e instanceof RumusErr ? e.code : "operator" };
  }
}

// ---------------------------------------------------------------------------
// Harga
// ---------------------------------------------------------------------------

export interface KomponenHarga {
  id: string;
  kind: "upah" | "bahan" | "alat";
  price: number;
  coef: number;
}

export interface HargaAcuan {
  lines: { id: string; kind: "upah" | "bahan" | "alat"; coef: number; price: number; amount: number }[];
  upah: number;
  bahan: number;
  alat: number;
  direct: number;
  ohp: number;
  total: number;
}

/** Harga satuan = Σ koefisien × harga per komponen, lalu OHP% dari biaya langsung. */
export function hargaAhsp(komps: readonly KomponenHarga[], ohpPct: number): HargaAcuan {
  const lines = komps.map((k) => ({ id: k.id, kind: k.kind, coef: k.coef, price: k.price, amount: k.coef * k.price }));
  const per = (kind: KomponenHarga["kind"]): number => lines.filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0);
  const upah = per("upah");
  const bahan = per("bahan");
  const alat = per("alat");
  const direct = upah + bahan + alat;
  const ohp = (direct * ohpPct) / 100;
  return { lines, upah, bahan, alat, direct, ohp, total: direct + ohp };
}

// ---------------------------------------------------------------------------
// Kurva S, progres, EVM
// ---------------------------------------------------------------------------

export interface BobotAktivitas {
  id: string;
  start: number;
  end: number;
  weight: number;
}

export const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

/** Rencana kumulatif (%) per minggu: Σ bobot×clamp01((t-start)/durasi) / Σ bobot × 100. */
export function kurvaSRencana(rows: readonly BobotAktivitas[], durasi: number): number[] {
  const total = rows.reduce((s, r) => s + r.weight, 0) || 1;
  return Array.from({ length: durasi + 1 }, (_, t) =>
    (rows.reduce((s, r) => s + r.weight * clamp01((t - r.start) / Math.max(1, r.end - r.start)), 0) / total) * 100,
  );
}

/** PV kumulatif (Rp) pada minggu t. */
export function pvKumulatif(rows: readonly BobotAktivitas[], t: number): number {
  return rows.reduce((s, r) => s + r.weight * clamp01((t - r.start) / Math.max(1, r.end - r.start)), 0);
}

export interface EntriOpname {
  week: number;
  activityId: string;
  pct: number;
}

/** Progres efektif: entri opname terbesar ≤ minggu laporan; minggu sama → entri terakhir menang. */
export function progresEfektif(entries: readonly EntriOpname[], activityId: string, week: number): number {
  let best: { week: number; pct: number } | undefined;
  for (const e of entries) {
    if (e.activityId !== activityId || e.week > week) continue;
    if (!best || e.week >= best.week) best = { week: e.week, pct: e.pct };
  }
  return best ? best.pct : 0;
}

/** Aktual kumulatif (%) pada minggu t, dibatasi minggu laporan (pola laporan 29). */
export function kurvaSAktual(
  rows: readonly BobotAktivitas[],
  entries: readonly EntriOpname[],
  t: number,
  weekLaporan: number,
): number {
  const total = rows.reduce((s, r) => s + r.weight, 0);
  if (!total) return 0;
  const w = Math.min(t, weekLaporan);
  // pct entri opname sudah dalam persen (50 = 50%), jadi tidak dikali 100 lagi.
  return rows.reduce((s, r) => s + r.weight * progresEfektif(entries, r.id, w), 0) / total;
}

export interface EvmAcuan {
  bac: number;
  pv: number;
  ev: number;
  ac: number;
  cpi: number;
  spi: number;
  forecast: number;
  pctComplete: number;
}

/** EVM basis RAP: BAC = Σ bobot, PV = rencana kumulatif, EV = Σ bobot×progres, AC = biaya aktual. */
export function evmOracle(
  rows: readonly BobotAktivitas[],
  entries: readonly EntriOpname[],
  actualById: Record<string, number>,
  week: number,
  durasi: number,
): EvmAcuan {
  const bac = rows.reduce((s, r) => s + r.weight, 0);
  const pv = pvKumulatif(rows, week);
  const ev = rows.reduce((s, r) => s + (r.weight * progresEfektif(entries, r.id, week)) / 100, 0);
  const ac = rows.reduce((s, r) => s + (actualById[r.id] ?? 0), 0);
  const cpi = ac ? ev / ac : 1;
  const spi = pv ? ev / pv : 1;
  return { bac, pv, ev, ac, cpi, spi, forecast: spi > 0 ? durasi / spi : durasi, pctComplete: bac ? (ev / bac) * 100 : 0 };
}
