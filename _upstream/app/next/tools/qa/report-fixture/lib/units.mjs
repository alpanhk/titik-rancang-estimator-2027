// Pembanding unit untuk QA laporan: angka gaya Indonesia + satuan dinormalkan,
// lalu dibandingkan dengan toleransi dan konversi metrik eksplisit.
//
// Batas: tidak menebak satuan yang tidak ditulis. Bila hanya satu sisi punya
// satuan, perbandingan angka tetap dilakukan tetapi dilaporkan VALUE_ONLY
// (kecuali opsi requireUnit).

const UNIT_ALIASES = new Map(
  Object.entries({
    rp: "Rp",
    idr: "Rp",
    rupiah: "Rp",
    "%": "%",
    persen: "%",
    percent: "%",
    mm: "mm",
    cm: "cm",
    m: "m",
    km: "km",
    "m2": "m²",
    "m²": "m²",
    "m^2": "m²",
    sqm: "m²",
    "cm2": "cm²",
    "cm²": "cm²",
    "m3": "m³",
    "m³": "m³",
    "m^3": "m³",
    "cm3": "cm³",
    "cm³": "cm³",
    l: "liter",
    liter: "liter",
    litre: "liter",
    g: "g",
    kg: "kg",
    kilogram: "kg",
    ton: "ton",
    t: "ton",
    bh: "bh",
    buah: "bh",
    unit: "bh",
    pcs: "bh",
    ls: "ls",
    "lump sum": "ls",
    lumpsum: "ls",
    oh: "OH",
    "orang-jam": "OH",
    "orang jam": "OH",
    hari: "hari",
    hr: "hari",
    jam: "jam",
  }),
);

// dimensi -> [{unit, faktor ke satuan dasar}]
const DIMENSIONS = {
  currency: [{ unit: "Rp", factor: 1 }],
  percent: [{ unit: "%", factor: 1 }],
  length: [
    { unit: "mm", factor: 0.001 },
    { unit: "cm", factor: 0.01 },
    { unit: "m", factor: 1 },
    { unit: "km", factor: 1000 },
  ],
  area: [
    { unit: "cm²", factor: 1e-4 },
    { unit: "m²", factor: 1 },
  ],
  volume: [
    { unit: "cm³", factor: 1e-6 },
    { unit: "liter", factor: 0.001 },
    { unit: "m³", factor: 1 },
  ],
  mass: [
    { unit: "g", factor: 0.001 },
    { unit: "kg", factor: 1 },
    { unit: "ton", factor: 1000 },
  ],
};

// Satuan hitung/waktu: hanya cocok dengan dirinya sendiri (tidak ada konversi).
const COUNT_UNITS = new Set(["bh", "ls", "OH", "hari", "jam"]);

export function normalizeUnit(unit) {
  if (unit === null || unit === undefined || unit === "") return null;
  const key = String(unit).trim().toLowerCase();
  return UNIT_ALIASES.get(key) ?? String(unit).trim();
}

/** Dimensi satuan (currency/percent/length/area/volume/mass/count:<unit>/unknown). */
export function dimensionOf(unit) {
  const u = normalizeUnit(unit);
  if (u === null) return null;
  for (const [dim, list] of Object.entries(DIMENSIONS)) {
    if (list.some((x) => x.unit === u)) return dim;
  }
  if (COUNT_UNITS.has(u)) return `count:${u}`;
  return "unknown";
}

function factorOf(unit) {
  const u = normalizeUnit(unit);
  for (const list of Object.values(DIMENSIONS)) {
    const hit = list.find((x) => x.unit === u);
    if (hit) return hit.factor;
  }
  return null;
}

/**
 * Angka gaya Indonesia: "1.234.567,89" -> 1234567.89; "790.000" -> 790000;
 * "2.5" -> 2.5 (bukan ribuan karena grup bukan 3 digit).
 */
export function parseNumberId(input) {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  let s = input.trim().replace(/\s/g, "");
  if (!s) return null;
  let sign = 1;
  if (s.startsWith("-")) {
    sign = -1;
    s = s.slice(1);
  } else if (s.startsWith("+")) {
    s = s.slice(1);
  }
  if (!/^[\d.,]+$/.test(s)) return null;
  if (s.includes(".") && s.includes(",")) {
    s = s.replace(/\./g, "").replace(/,/g, ".");
  } else if (s.includes(",")) {
    s = s.replace(/,/g, ".");
  } else if (s.includes(".")) {
    const thousands = /^\d{1,3}(\.\d{3})+$/.test(s);
    if (!thousands) {
      // satu titik desimal biasa ("2.5"); lebih dari satu titik tanpa pola ribuan = ambigu
      if ((s.match(/\./g) ?? []).length > 1) return null;
    } else {
      s = s.replace(/\./g, "");
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? sign * n : null;
}

/** "Rp 1.234,56" / "2 m2" / "25%" / 2 / {value, unit} -> {value, unit, raw, valid}. */
export function parseQuantity(input) {
  if (input && typeof input === "object" && "value" in input) {
    const value = typeof input.value === "number" ? input.value : parseNumberId(input.value);
    return { value, unit: normalizeUnit(input.unit), raw: input.raw ?? String(input.value), valid: value !== null };
  }
  if (typeof input === "number") return { value: Number.isFinite(input) ? input : null, unit: null, raw: String(input), valid: Number.isFinite(input) };
  const raw = String(input ?? "").trim();
  if (!raw) return { value: null, unit: null, raw, valid: false };
  const num = "(-?[\\d][\\d.,\\s]*)";
  const unitAlt =
    "Rp|IDR|Rupiah|%|persen|m²|m2|m\\^2|sqm|cm²|cm2|m³|m3|m\\^3|cm³|cm3|liter|litre|kilogram|kg|gram|g|ton|mm|cm|km|m|bh|buah|unit|pcs|ls|lump ?sum|OH|hari|jam";
  const withUnit = new RegExp(`^(?:(${unitAlt})\\s*${num}|${num}\\s*(${unitAlt}))$`, "i").exec(raw);
  if (withUnit) {
    const unit = normalizeUnit(withUnit[1] ?? withUnit[4]);
    const value = parseNumberId(withUnit[2] ?? withUnit[3]);
    return { value, unit, raw, valid: value !== null };
  }
  const n = parseNumberId(raw);
  return { value: n, unit: null, raw, valid: n !== null };
}

const near = (a, b, abs, rel) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));

/**
 * Bandingkan dua kuantitas dengan satuan.
 * Kode: MATCH, VALUE_ONLY, VALUE_MISMATCH, UNIT_MISMATCH, UNPARSED.
 */
export function compareQuantity(actualInput, expectedInput, opts = {}) {
  const abs = opts.abs ?? 1e-9;
  const rel = opts.rel ?? 1e-9;
  const a = parseQuantity(actualInput);
  const e = parseQuantity(expectedInput);
  if (!a.valid || !e.valid) {
    return { ok: false, code: "UNPARSED", actual: a, expected: e, detail: `tidak dapat diurai: aktual=${JSON.stringify(a.raw)} acuan=${JSON.stringify(e.raw)}` };
  }
  let av = a.value;
  let ev = e.value;
  const au = a.unit;
  const eu = e.unit;
  if (au !== null && eu !== null) {
    const ad = dimensionOf(au);
    const ed = dimensionOf(eu);
    if (ad === null || ed === null || ad !== ed) {
      return { ok: false, code: "UNIT_MISMATCH", actual: a, expected: e, detail: `satuan berbeda dimensi: ${au} (${ad}) vs ${eu} (${ed})` };
    }
    if (normalizeUnit(au) !== normalizeUnit(eu)) {
      if (opts.convert === false) {
        return { ok: false, code: "UNIT_MISMATCH", actual: a, expected: e, detail: `satuan tidak sama: ${au} vs ${eu}` };
      }
      const af = factorOf(au);
      const ef = factorOf(eu);
      if (af === null || ef === null) {
        return { ok: false, code: "UNIT_MISMATCH", actual: a, expected: e, detail: `konversi ${eu} -> ${au} tidak dikenal` };
      }
      ev = (ev * ef) / af;
      e.unitAsli = eu;
      e.unit = au;
    }
  } else if (opts.requireUnit && (au === null) !== (eu === null)) {
    return { ok: false, code: "UNIT_MISMATCH", actual: a, expected: e, detail: `salah satu sisi tanpa satuan: ${au} vs ${eu}` };
  }
  if (!near(av, ev, abs, rel)) {
    return {
      ok: false,
      code: "VALUE_MISMATCH",
      actual: { ...a, value: av },
      expected: { ...e, value: ev },
      delta: av - ev,
      detail: `${av} ≠ ${ev} (selisih ${av - ev})`,
    };
  }
  const code = au === null || eu === null ? "VALUE_ONLY" : "MATCH";
  return { ok: true, code, actual: { ...a, value: av }, expected: { ...e, value: ev }, delta: av - ev, detail: code === "MATCH" ? `${av} ${au} = ${ev} ${eu}` : `${av} = ${ev} (satuan tidak lengkap)` };
}

/** Format angka gaya Indonesia untuk pesan/fixture. */
export function formatId(n, decimals = 2) {
  if (!Number.isFinite(n)) return String(n);
  const fixed = Math.abs(n).toFixed(decimals);
  const [whole, frac] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sign = n < 0 ? "-" : "";
  return `${sign}${grouped}${decimals > 0 ? `,${frac}` : ""}`;
}

/** Satuan yang tersirat pada kode format angka Excel, mis. `"Rp"#,##0.00`. */
export function unitFromNumberFormat(code) {
  if (!code) return null;
  const text = String(code);
  const literals = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join(" ");
  const haystack = `${literals} ${text.replace(/"[^"]*"/g, " ")}`;
  if (/%/.test(haystack)) return "%";
  if (/\bRp\b|\bIDR\b/i.test(haystack)) return "Rp";
  const token = /\b(m²|m2|m³|m3|kg|ton|liter|ls|bh|OH|hari|jam|cm|mm)\b/i.exec(haystack);
  return token ? normalizeUnit(token[1]) : null;
}

/** Semua kuantitas yang dapat diurai dari sebuah teks bebas. */
export function extractQuantities(text) {
  const src = String(text ?? "");
  const out = [];
  const seen = new Set();
  const push = (raw, index) => {
    const q = parseQuantity(raw);
    const key = `${index}:${raw}`;
    if (!q.valid || seen.has(key)) return;
    seen.add(key);
    out.push({ ...q, index, length: raw.length });
  };
  const patterns = [
    /Rp\s*-?\d[\d.,]*/gi,
    /-?\d[\d.,]*\s*%/g,
    /-?\d[\d.,]*\s*(?:m²|m2|m³|m3|kg|ton|liter|ls|bh|OH|hari|jam|cm|mm)\b/gi,
  ];
  const taken = [];
  for (const re of patterns) {
    for (const m of src.matchAll(re)) {
      const start = m.index ?? 0;
      if (taken.some(([s, e]) => start < e && start + m[0].length > s)) continue;
      taken.push([start, start + m[0].length]);
      push(m[0], start);
    }
  }
  // Angka polos yang belum tercakup (mis. "790.000,00" di teks PDF).
  for (const m of src.matchAll(/(?<![\w.,])-?\d[\d.,]*\d(?![\w.,])/g)) {
    const start = m.index ?? 0;
    if (taken.some(([s, e]) => start < e && start + m[0].length > s)) continue;
    push(m[0], start);
  }
  return out.sort((a, b) => a.index - b.index);
}
