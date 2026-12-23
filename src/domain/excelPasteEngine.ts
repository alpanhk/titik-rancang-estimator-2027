// INTELLIGENT MICROSOFT EXCEL COPY & PASTE ENGINE — Titik Rancang Estimator 2027 (Requirement 5 & TEST 08)
// Mendukung Ctrl+C langsung dari Microsoft Excel dan Ctrl+V ke RAB maupun Lembar Kerja Volume:
// - Sel tunggal, banyak baris, banyak kolom, hingga ribuan baris (1.000–10.000+ baris) dalam satu transaksi atomik.
// - Deteksi otomatis format angka Indonesia (1.250.000,50) dan Internasional (1,250,000.50).
// - Pelestarian rumus asli Excel (=...) tanpa diubah diam-diam menjadi teks rusak.
// - Pengenalan kode pekerjaan, hierarki bab/sub-bab (I, II, A, 1.1), satuan, volume, koefisien, dan harga satuan.
// - Pemetaan kolom cerdas bila urutan kolom ambigu; tempel instan tanpa dialog bila kompatibel.
// - Isolasi baris bermasalah: sorot sel/baris, jelaskan masalah & saran perbaikan, pertahankan seluruh baris valid!

import { ahspByCode } from "./compute";
import { evaluateExcelFormula, parseSmartNumber } from "./excelFormulaEngine";
import type { Project, VolKind, VolRow, WorkItem } from "./types";

export type PasteTargetColumn =
  | "ignore"
  | "no"
  | "code"
  | "name"
  | "ahsp"
  | "unit"
  | "qty"
  | "price"
  | "pjg"
  | "lbr"
  | "tinggi"
  | "jml"
  | "koef";

export interface SmartColumnMap {
  colIndex: number;
  headerSample: string;
  mappedTo: PasteTargetColumn;
  confidence: "high" | "medium" | "ambiguous";
}

export interface SmartPasteIssue {
  rowIndex: number;
  colIndex: number;
  field: PasteTargetColumn;
  rawValue: string;
  problem: string;
  suggestion: string;
}

export interface SmartPasteAcceptedRow {
  sourceRowIndex: number;
  type: "group" | "item";
  level: number;
  code?: string;
  name: string;
  ahsp?: string;
  unit: string;
  qty?: number;
  qtyExpr?: string;
  price?: number;
  priceExpr?: string;
  volRow?: Omit<VolRow, "id">;
}

export interface SmartExcelPasteResult {
  totalInputRows: number;
  hasHeaderRow: boolean;
  ambiguousMapping: boolean;
  columnMapping: SmartColumnMap[];
  acceptedRows: SmartPasteAcceptedRow[];
  rejectedRows: { sourceRowIndex: number; rawCells: string[]; issues: SmartPasteIssue[] }[];
  cellIssues: SmartPasteIssue[];
}

const KNOWN_UNITS = new Set([
  "m", "m'", "m1", "m2", "m²", "m3", "m³", "kg", "ton", "gr", "l", "ltr", "liter",
  "bh", "buah", "unit", "set", "ttk", "titik", "ls", "lumpsum", "bln", "bulan",
  "hr", "hari", "jam", "oh", "ob", "btg", "batang", "lbr", "lembar", "zak", "sak", "rol", "m2'",
]);

function normalizeUnitText(u: string): string {
  const raw = u.trim();
  const low = raw.toLowerCase();
  if (low === "m2" || low === "m^2") return "m²";
  if (low === "m3" || low === "m^3") return "m³";
  if (low === "m1" || low === "ml") return "m'";
  if (low === "lumpsum" || low === "lump sum") return "ls";
  if (low === "buah") return "bh";
  if (low === "titik") return "ttk";
  if (low === "batang") return "btg";
  if (low === "lembar") return "lbr";
  if (low === "bulan") return "bln";
  if (low === "oh") return "OH";
  return raw;
}

/** Urai TSV dari clipboard Excel (mendukung sel multi-baris dalam tanda kutip "..."). */
export function parseExcelClipboardTsv(raw: string): string[][] {
  const text = String(raw ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (!text.trim()) return [];
  const rows: string[][] = [];
  let curRow: string[] = [];
  let curCell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        curCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        curCell += ch;
      }
    } else if (ch === '"' && curCell === "") {
      inQuotes = true;
    } else if (ch === "\t") {
      curRow.push(curCell);
      curCell = "";
    } else if (ch === "\n") {
      curRow.push(curCell);
      curCell = "";
      if (curRow.some((c) => c.trim() !== "")) rows.push(curRow);
      curRow = [];
    } else {
      curCell += ch;
    }
  }
  if (curCell !== "" || curRow.length > 0) {
    curRow.push(curCell);
    if (curRow.some((c) => c.trim() !== "")) rows.push(curRow);
  }
  return rows;
}

function detectHeaderAndMapping(rows: string[][], p?: Project | null): {
  hasHeader: boolean;
  mapping: SmartColumnMap[];
  ambiguous: boolean;
} {
  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  if (maxCols === 0) return { hasHeader: false, mapping: [], ambiguous: false };

  const r0 = rows[0].map((c) => c.trim().toLowerCase());
  const headerKeywords: [RegExp, PasteTargetColumn][] = [
    [/^(no|nomor|#)$/, "no"],
    [/^(kode\s*pekerjaan|item\s*code|wbs)$/, "code"],
    [/^(kode\s*ahsp|analisa|ahsp)$/, "ahsp"],
    [/^(uraian|uraian\s*pekerjaan|deskripsi|pekerjaan|nama\s*pekerjaan|ket|keterangan)$/, "name"],
    [/^(sat|satuan|unit|uom)$/, "unit"],
    [/^(vol|volume|kuantitas|qty|quantity)$/, "qty"],
    [/^(harga|harga\s*satuan|unit\s*price|hsp)$/, "price"],
    [/^(pjg|panjang|p|length)$/, "pjg"],
    [/^(lbr|lebar|l|width)$/, "lbr"],
    [/^(tgi|tinggi|tebal|t|height|depth)$/, "tinggi"],
    [/^(jml|jumlah\s*unit|n)$/, "jml"],
    [/^(koef|koefisien|faktor|k)$/, "koef"],
  ];

  let headerHits = 0;
  const fromHeader: (PasteTargetColumn | null)[] = [];
  for (let c = 0; c < maxCols; c++) {
    const cell = r0[c] ?? "";
    const hit = headerKeywords.find(([re]) => re.test(cell));
    if (hit) {
      headerHits++;
      fromHeader.push(hit[1]);
    } else {
      fromHeader.push(null);
    }
  }

  const hasHeader = headerHits >= 2 && rows.length > 1;
  if (hasHeader) {
    const mapping: SmartColumnMap[] = [];
    for (let c = 0; c < maxCols; c++) {
      const m = fromHeader[c];
      mapping.push({
        colIndex: c,
        headerSample: rows[0][c] ?? "",
        mappedTo: m ?? "ignore",
        confidence: m ? "high" : "medium",
      });
    }
    const hasName = mapping.some((m) => m.mappedTo === "name");
    return { hasHeader: true, mapping, ambiguous: !hasName && maxCols > 1 };
  }

  // Inferensi berbasis pola isi pada sampel hingga 20 baris pertama
  const sample = rows.slice(0, Math.min(25, rows.length));
  if (maxCols === 1) {
    const allNumOrFormula = sample.every((r) => {
      const v = (r[0] ?? "").trim();
      return v.startsWith("=") || parseSmartNumber(v) !== null;
    });
    return {
      hasHeader: false,
      mapping: [{ colIndex: 0, headerSample: rows[0]?.[0] ?? "", mappedTo: allNumOrFormula ? "qty" : "name", confidence: "high" }],
      ambiguous: false,
    };
  }

  // Pola standar RAB Indonesia:
  // 6 kolom: No | Uraian | Kode AHSP | Sat | Volume | Harga Satuan
  // 5 kolom: No | Uraian | Sat | Volume | Harga Satuan  ATAU  Uraian | Kode AHSP | Sat | Volume | Harga
  // 4 kolom: Uraian | Sat | Volume | Harga Satuan
  // 3 kolom: Uraian | Sat | Volume
  const colStats = Array.from({ length: maxCols }, (_, ci) => {
    let unitCount = 0;
    let ahspCount = 0;
    let numCount = 0;
    let noCount = 0;
    let longTextCount = 0;
    let nonEmpty = 0;
    for (const r of sample) {
      const v = (r[ci] ?? "").trim();
      if (!v) continue;
      nonEmpty++;
      if (KNOWN_UNITS.has(v.toLowerCase())) unitCount++;
      if ((p && ahspByCode(p, v)) || /^[A-Z]{1,4}\.\d+(\.\d+)*[A-Za-z]?$/.test(v)) ahspCount++;
      if (v.startsWith("=") || parseSmartNumber(v) !== null) numCount++;
      if (/^([IVXLCDM]+|[A-Z]|\d+(\.\d+){0,3})\.?$/.test(v)) noCount++;
      if (v.length >= 10 && /[A-Za-z]{3,}/.test(v)) longTextCount++;
    }
    return { ci, nonEmpty: Math.max(1, nonEmpty), unitCount, ahspCount, numCount, noCount, longTextCount };
  });

  const assigned = new Array<PasteTargetColumn>(maxCols).fill("ignore");
  const conf = new Array<"high" | "medium" | "ambiguous">(maxCols).fill("medium");

  // 1. Cari kolom Uraian (teks panjang tertinggi)
  const nameCol = [...colStats].sort((a, b) => b.longTextCount - a.longTextCount)[0];
  if (nameCol && nameCol.longTextCount > 0) {
    assigned[nameCol.ci] = "name";
    conf[nameCol.ci] = "high";
  }

  // 2. Cari kolom No di sebelah kiri Uraian
  if (nameCol && nameCol.ci > 0 && colStats[0].noCount / colStats[0].nonEmpty >= 0.5) {
    assigned[0] = "no";
    conf[0] = "high";
  }

  // 3. Cari kolom Satuan
  const unitCol = colStats.find((s) => assigned[s.ci] === "ignore" && s.unitCount / s.nonEmpty >= 0.45);
  if (unitCol) {
    assigned[unitCol.ci] = "unit";
    conf[unitCol.ci] = "high";
  }

  // 4. Cari kolom Kode AHSP
  const ahspCol = colStats.find((s) => assigned[s.ci] === "ignore" && s.ahspCount / s.nonEmpty >= 0.35);
  if (ahspCol) {
    assigned[ahspCol.ci] = "ahsp";
    conf[ahspCol.ci] = "high";
  }

  // 5. Kolom numerik tersisa: pertama = qty (Volume), kedua = price (Harga Satuan)
  const numericCols = colStats.filter((s) => assigned[s.ci] === "ignore" && s.numCount / s.nonEmpty >= 0.5);
  if (numericCols[0]) {
    assigned[numericCols[0].ci] = "qty";
    conf[numericCols[0].ci] = "high";
  }
  if (numericCols[1]) {
    assigned[numericCols[1].ci] = "price";
    conf[numericCols[1].ci] = "high";
  }

  const ambiguous = !assigned.includes("name") && !assigned.includes("qty");
  return {
    hasHeader: false,
    ambiguous,
    mapping: assigned.map((m, ci) => ({
      colIndex: ci,
      headerSample: rows[0]?.[ci] ?? "",
      mappedTo: m,
      confidence: ambiguous ? "ambiguous" : conf[ci],
    })),
  };
}

function inferHierarchyLevel(noToken: string, rawName: string, hasQtyOrPrice: boolean): { type: "group" | "item"; level: number } {
  const cleanNo = noToken.trim().replace(/\.$/, "");
  if (/^[IVXLCDM]+$/.test(cleanNo)) return { type: "group", level: 0 };
  if (/^[A-Z]$/.test(cleanNo) && !hasQtyOrPrice) return { type: "group", level: 1 };
  const indentSpaces = rawName.match(/^(\s+)/)?.[1].length ?? 0;
  if (!hasQtyOrPrice && rawName.trim() === rawName.trim().toUpperCase() && rawName.trim().length >= 5) {
    return { type: "group", level: indentSpaces >= 2 ? 1 : 0 };
  }
  if (/^\d+\.\d+\.\d+$/.test(cleanNo)) return { type: "item", level: 2 };
  return { type: "item", level: 1 };
}

/** Analisis & validasi ribuan baris tempelan Excel secara deterministik tanpa merusak data valid. */
export function analyzeSmartExcelPaste(
  clipboardText: string,
  p?: Project | null,
  overrideMapping?: Record<number, PasteTargetColumn>,
): SmartExcelPasteResult {
  const rows = parseExcelClipboardTsv(clipboardText);
  if (!rows.length) {
    return {
      totalInputRows: 0,
      hasHeaderRow: false,
      ambiguousMapping: false,
      columnMapping: [],
      acceptedRows: [],
      rejectedRows: [],
      cellIssues: [],
    };
  }

  const detected = detectHeaderAndMapping(rows, p);
  const mapping = detected.mapping.map((m) =>
    overrideMapping && overrideMapping[m.colIndex]
      ? { ...m, mappedTo: overrideMapping[m.colIndex], confidence: "high" as const }
      : m,
  );
  const startRow = detected.hasHeader ? 1 : 0;

  const colOf = (field: PasteTargetColumn): number => mapping.find((m) => m.mappedTo === field)?.colIndex ?? -1;
  const cNo = colOf("no");
  const cCode = colOf("code");
  const cName = colOf("name");
  const cAhsp = colOf("ahsp");
  const cUnit = colOf("unit");
  const cQty = colOf("qty");
  const cPrice = colOf("price");
  const cPjg = colOf("pjg");
  const cLbr = colOf("lbr");
  const cTgi = colOf("tinggi");
  const cJml = colOf("jml");
  const cKoef = colOf("koef");

  const acceptedRows: SmartPasteAcceptedRow[] = [];
  const rejectedRows: { sourceRowIndex: number; rawCells: string[]; issues: SmartPasteIssue[] }[] = [];
  const cellIssues: SmartPasteIssue[] = [];

  for (let r = startRow; r < rows.length; r++) {
    const cells = rows[r];
    const rowIssues: SmartPasteIssue[] = [];
    const get = (ci: number) => (ci >= 0 ? (cells[ci] ?? "").trim() : "");

    const rawNo = get(cNo);
    const rawCode = get(cCode);
    const rawNameFull = cName >= 0 ? (cells[cName] ?? "") : "";
    const rawName = rawNameFull.trim();
    const rawAhsp = get(cAhsp);
    const rawUnit = get(cUnit);
    const rawQty = get(cQty);
    const rawPrice = get(cPrice);

    if (!rawName && !rawQty && !rawPrice) continue;

    const hasQtyOrPrice = Boolean(rawQty || rawPrice || rawUnit || rawAhsp);
    const hier = inferHierarchyLevel(rawNo, rawNameFull, hasQtyOrPrice);

    if (hier.type === "group") {
      acceptedRows.push({
        sourceRowIndex: r + 1,
        type: "group",
        level: hier.level,
        name: rawName || `KELOMPOK BARIS ${r + 1}`,
        unit: "",
      });
      continue;
    }

    if (!rawName && cName >= 0) {
      rowIssues.push({
        rowIndex: r + 1,
        colIndex: cName,
        field: "name",
        rawValue: "",
        problem: "Uraian pekerjaan kosong.",
        suggestion: "Isi nama pekerjaan yang jelas sebelum menempelkan baris ini.",
      });
    }

    let qty: number | undefined;
    let qtyExpr: string | undefined;
    if (rawQty) {
      if (rawQty.startsWith("=")) {
        const ev = evaluateExcelFormula(rawQty);
        if (!ev.ok || ev.value === null) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cQty,
            field: "qty",
            rawValue: rawQty,
            problem: `Rumus volume tidak sah (${ev.errorCode ?? "galat"}: ${ev.message ?? "periksa sintaks"}).`,
            suggestion: "Perbaiki tanda kurung/pembagi nol pada rumus, mis. =(12*4)-(2*3).",
          });
        } else if (ev.value < 0) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cQty,
            field: "qty",
            rawValue: rawQty,
            problem: `Hasil rumus volume bernilai negatif (${ev.value}).`,
            suggestion: "Pastikan pengurangan bukaan tidak melebihi volume kotor.",
          });
        } else {
          qty = ev.value;
          qtyExpr = rawQty; // Rumus asli dipertahankan utuh!
        }
      } else {
        const parsed = parseSmartNumber(rawQty);
        if (parsed === null) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cQty,
            field: "qty",
            rawValue: rawQty,
            problem: `Angka volume "${rawQty}" tidak dikenali.`,
            suggestion: "Gunakan angka desimal koma (12,50) atau titik (12.50) tanpa teks satuan di sel angka.",
          });
        } else if (parsed < 0) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cQty,
            field: "qty",
            rawValue: rawQty,
            problem: `Volume negatif (${parsed}) tidak diizinkan pada item RAB.`,
            suggestion: "Gunakan volume positif; untuk pengurangan bukaan gunakan baris rincian bertanda minus.",
          });
        } else {
          qty = parsed;
        }
      }
    }

    let price: number | undefined;
    let priceExpr: string | undefined;
    if (rawPrice) {
      if (rawPrice.startsWith("=")) {
        const ev = evaluateExcelFormula(rawPrice);
        if (!ev.ok || ev.value === null || ev.value <= 0) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cPrice,
            field: "price",
            rawValue: rawPrice,
            problem: `Rumus harga satuan tidak sah atau <= 0 (${ev.message ?? rawPrice}).`,
            suggestion: "Pastikan rumus harga menghasilkan nilai Rupiah positif.",
          });
        } else {
          price = ev.value;
          priceExpr = rawPrice;
        }
      } else {
        const parsed = parseSmartNumber(rawPrice);
        if (parsed === null || parsed < 0) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cPrice,
            field: "price",
            rawValue: rawPrice,
            problem: `Harga satuan "${rawPrice}" tidak sah.`,
            suggestion: "Masukkan angka Rupiah positif (contoh: 185000 atau 185.000,00).",
          });
        } else if (parsed === 0 && !rawAhsp) {
          rowIssues.push({
            rowIndex: r + 1,
            colIndex: cPrice,
            field: "price",
            rawValue: rawPrice,
            problem: "Harga satuan langsung bernilai 0 tanpa kode AHSP.",
            suggestion: "Pilih kode AHSP yang sesuai atau isi harga satuan lebih besar dari Rp0.",
          });
        } else if (parsed > 0) {
          price = parsed;
        }
      }
    }

    // Periksa dimensi opsional jika ditempel dari sheet perhitungan volume
    let volRow: Omit<VolRow, "id"> | undefined;
    const pjg = cPjg >= 0 && get(cPjg) ? parseSmartNumber(get(cPjg)) : null;
    const lbr = cLbr >= 0 && get(cLbr) ? parseSmartNumber(get(cLbr)) : null;
    const tgi = cTgi >= 0 && get(cTgi) ? parseSmartNumber(get(cTgi)) : null;
    const jml = cJml >= 0 && get(cJml) ? parseSmartNumber(get(cJml)) : null;
    const koef = cKoef >= 0 && get(cKoef) ? parseSmartNumber(get(cKoef)) : null;
    if (pjg !== null || lbr !== null || tgi !== null) {
      const kind: VolKind = pjg !== null && lbr !== null && tgi !== null ? "plt" : pjg !== null && lbr !== null ? "pl" : "p";
      volRow = {
        ket: rawName || "Rincian Excel",
        kind,
        n: (jml ?? 1) * (koef ?? 1),
        ...(pjg !== null ? { p: pjg } : {}),
        ...(lbr !== null ? { l: lbr } : {}),
        ...(tgi !== null ? { t: tgi } : {}),
      };
    }

    if (rowIssues.length > 0) {
      cellIssues.push(...rowIssues);
      rejectedRows.push({ sourceRowIndex: r + 1, rawCells: cells, issues: rowIssues });
      continue;
    }

    const knownAhsp = rawAhsp && p ? ahspByCode(p, rawAhsp) : undefined;
    const unitFinal = normalizeUnitText(rawUnit || knownAhsp?.unit || "ls");

    acceptedRows.push({
      sourceRowIndex: r + 1,
      type: "item",
      level: hier.level,
      ...(rawCode ? { code: rawCode } : {}),
      name: rawName || knownAhsp?.name || `Pekerjaan Baris ${r + 1}`,
      ...(rawAhsp ? { ahsp: rawAhsp } : {}),
      unit: unitFinal,
      ...(qty !== undefined ? { qty } : {}),
      ...(qtyExpr ? { qtyExpr } : {}),
      ...(!knownAhsp && price !== undefined ? { price } : {}),
      ...(!knownAhsp && priceExpr ? { priceExpr } : {}),
      ...(volRow ? { volRow } : {}),
    });
  }

  return {
    totalInputRows: Math.max(0, rows.length - startRow),
    hasHeaderRow: detected.hasHeader,
    ambiguousMapping: detected.ambiguous && !overrideMapping,
    columnMapping: mapping,
    acceptedRows,
    rejectedRows,
    cellIssues,
  };
}

/** Konversi baris hasil analisis tempel yang valid menjadi daftar WorkItem baru ber-ID permanen unik. */
export function buildWorkItemsFromSmartPaste(
  accepted: readonly SmartPasteAcceptedRow[],
  idGenerator: () => string,
): WorkItem[] {
  return accepted.map((r) => {
    const id = idGenerator();
    if (r.type === "group") {
      return { id, level: r.level, type: "group", name: r.name };
    }
    const item: WorkItem = {
      id,
      level: r.level,
      type: "item",
      name: r.name,
      unit: r.unit,
      ...(r.code ? { code: r.code } : {}),
      ...(r.ahsp ? { ahsp: r.ahsp } : {}),
      ...(r.qty !== undefined && !r.volRow ? { qty: r.qty } : {}),
      ...(r.qtyExpr && !r.volRow ? { qtyExpr: r.qtyExpr } : {}),
      ...(r.price !== undefined ? { price: r.price } : {}),
      ...(r.priceExpr ? { priceExpr: r.priceExpr } : {}),
      ...(r.volRow ? { vol: [{ id: `${id}-v1`, ...r.volRow }] } : {}),
    };
    return item;
  });
}
