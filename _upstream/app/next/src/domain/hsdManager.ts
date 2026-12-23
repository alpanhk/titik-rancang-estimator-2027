// MESIN MANAJEMEN HSD TERPUSAT & DAPAT DIPERBARUI (Requirement 3B & 3C)
// Alur dependensi tunggal:
// MASTER RESOURCE -> HSD -> AHSP COMPONENTS -> UNIT PRICE -> RAB -> MULTI-RAB -> REPORTS -> EXCEL & PDF
//
// Jaminan integritas:
// 1. Pembaruan harga TIDAK PERNAH mengubah ID permanen sumber daya atau memutus relasi AHSP.
// 2. Harga yang hilang/kosong/<=0 TIDAK PERNAH dianggap 0 diam-diam (ditolak & dilaporkan).
// 3. Sumber daya yang dikunci manual (`lockedResources`) atau proyek yang dikunci historis (`snapshotProyek`) dilindungi.
// 4. Mendukung impor CSV/TSV & buku kerja Excel (.xlsx OOXML stored/deflate), konversi satuan kompatibel,
//    pratinjau dampak penuh, riwayat versi, dan rollback satu klik.

import { EMBEDDED_DB_VERSION, PRICE_BOOKS, priceBook } from "@/data/master";
import { ahspCalc, compute, effPriceOfResource, ohpPct, projectAhsp, projectResources } from "./compute";
import { parseSmartNumber } from "./excelFormulaEngine";
import { listSheets } from "./multiO";
import { sheetModels, totalsFor } from "./projectModel";
import type { HsdDatasetMeta, HsdVersionSnapshot, PriceTrace, Project, Resource } from "./types";

export interface HsdImportCandidate {
  rowNumber: number;
  rawCode: string;
  rawName: string;
  rawSpec: string;
  rawUnit: string;
  rawPrice: string;
  parsedPrice: number | null;
  rawSource?: string;
}

export type HsdMatchMethod = "exact-id" | "std-code" | "alias-spec" | "unit-converted" | "unmapped" | "ambiguous" | "invalid-price" | "locked";

export interface HsdMatchedItem {
  rowNumber: number;
  resourceId: string | null;
  resourceUid?: string;
  resourceName: string;
  inputCode: string;
  inputName: string;
  inputUnit: string;
  canonicalUnit: string;
  conversionFactor: number;
  inputPrice: number | null;
  priceBefore: number | null;
  priceAfter: number | null;
  deltaPct: number | null;
  method: HsdMatchMethod;
  affectedAhspCount: number;
  affectedRabItemCount: number;
  warning?: string;
  error?: string;
}

export interface HsdImpactPreview {
  meta: HsdDatasetMeta;
  matched: HsdMatchedItem[];
  acceptedCount: number;
  lockedSkippedCount: number;
  missingPriceWarnings: HsdMatchedItem[];
  unmappedResources: HsdMatchedItem[];
  conflicts: HsdMatchedItem[];
  affectedAhspCodes: string[];
  affectedRabItems: number;
  rabTotalBefore: number;
  rabTotalAfter: number;
  multiRabTotalBefore: number;
  multiRabTotalAfter: number;
  projectHistoricalLocked: boolean;
}

const normText = (s: string | undefined): string =>
  (s ?? "")
    .toLowerCase()
    .replace(/[×x]/g, "x")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const normUnit = (u: string | undefined): string =>
  (u ?? "")
    .trim()
    .toLowerCase()
    .replace(/m2|m\^2/g, "m²")
    .replace(/m3|m\^3/g, "m³")
    .replace(/m1|m'/g, "m'");

/** Hitung harga efektif satu sumber daya pada proyek saat ini. */
export function currentEffectiveResourcePrice(p: Project, r: Resource): number {
  return effPriceOfResource(p, r);
}

const activeTotal = (p: Project) => sheetModels(p).find((m) => !p.multiRab || m.sheetId === p.multiRab.activeId)?.total ?? 0;
/** Hitung total konsolidasi seluruh sheet pada Multi-RAB (atau RAB tunggal bila bukan Multi-RAB). */
export function consolidatedDirectTotal(p: Project): number {
  return totalsFor(p).subtotal;
}

/** Parse teks CSV / TSV (termasuk hasil ekspor Excel regional Indonesia berpemisah ';' atau '\t' atau ','). */
export function parseHsdDelimitedText(text: string): HsdImportCandidate[] {
  const lines = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (!lines.length) return [];

  const detectSep = (line: string): string => {
    if (line.includes("\t")) return "\t";
    const semi = (line.match(/;/g) ?? []).length;
    const comma = (line.match(/,/g) ?? []).length;
    return semi >= comma ? ";" : ",";
  };
  const sep = detectSep(lines[0]);

  const splitRow = (line: string): string[] => {
    const out: string[] = [];
    let cur = "";
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQ = !inQ;
      } else if (ch === sep && !inQ) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };

  const rows = lines.map(splitRow);
  const h0 = rows[0].map((x) => normText(x));
  const hasHeader = h0.some((h) => ["id", "kode", "code", "uraian", "nama", "harga", "price", "satuan", "unit"].includes(h));

  const findIdx = (keys: string[], fallback: number): number => {
    if (!hasHeader) return fallback;
    const idx = h0.findIndex((c) => keys.some((k) => c === k || c.includes(k)));
    return idx >= 0 ? idx : fallback;
  };

  const idxCode = findIdx(["id", "kode", "code"], 0);
  const idxName = findIdx(["uraian", "nama", "name", "sumber daya", "material"], 1);
  const idxSpec = hasHeader ? h0.findIndex((c) => c.includes("spesifikasi") || c === "spec") : -1;
  const idxUnit = findIdx(["satuan", "sat", "unit"], 2);
  const idxPrice = findIdx(["harga", "price", "hsd", "nilai"], 3);
  const idxSrc = hasHeader ? h0.findIndex((c) => c.includes("sumber") || c.includes("source")) : -1;

  const start = hasHeader ? 1 : 0;
  const out: HsdImportCandidate[] = [];
  for (let i = start; i < rows.length; i++) {
    const r = rows[i];
    if (r.every((c) => !c.trim())) continue;
    const rawCode = idxCode >= 0 ? (r[idxCode] ?? "") : "";
    const rawName = idxName >= 0 ? (r[idxName] ?? "") : "";
    const rawSpec = idxSpec >= 0 ? (r[idxSpec] ?? "") : "";
    const rawUnit = idxUnit >= 0 ? (r[idxUnit] ?? "") : "";
    const rawPrice = idxPrice >= 0 ? (r[idxPrice] ?? "") : "";
    const rawSource = idxSrc >= 0 ? (r[idxSrc] ?? "") : undefined;
    const parsedPrice = rawPrice.trim() === "" ? null : parseSmartNumber(rawPrice);
    out.push({
      rowNumber: i + 1,
      rawCode,
      rawName,
      rawSpec,
      rawUnit,
      rawPrice,
      parsedPrice,
      rawSource,
    });
  }
  return out;
}

/** Pembaca ringan .xlsx (OOXML ZIP Stored & Deflate via DecompressionStream/zlib jika tersedia, atau XML sheet pertama). */
export async function parseHsdXlsxBytes(bytes: Uint8Array): Promise<HsdImportCandidate[]> {
  const entries = await unzipOoxmlEntries(bytes);
  const sharedStringsXml = entries.get("xl/sharedStrings.xml") ?? "";
  const sharedStrings: string[] = [];
  if (sharedStringsXml) {
    const siRegex = /<si[\s>][\s\S]*?<\/si>/g;
    let m: RegExpExecArray | null;
    while ((m = siRegex.exec(sharedStringsXml)) !== null) {
      const texts: string[] = [];
      const tRegex = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRegex.exec(m[0])) !== null) texts.push(unescapeXml(tm[1]));
      sharedStrings.push(texts.join(""));
    }
  }

  // Utamakan sheet bernama HSD jika ada, selain itu sheet1.xml
  let targetPath = "xl/worksheets/sheet1.xml";
  const wbXml = entries.get("xl/workbook.xml") ?? "";
  const relsXml = entries.get("xl/_rels/workbook.xml.rels") ?? "";
  if (wbXml && relsXml) {
    const hsdMatch = /<sheet\b[^>]*name="([^"]*hsd[^"]*)"[^>]*r:id="([^"]+)"/i.exec(wbXml);
    if (hsdMatch) {
      const rid = hsdMatch[2];
      const relMatch = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`, "i").exec(relsXml);
      if (relMatch) {
        const clean = relMatch[1].replace(/^\/+/, "");
        targetPath = clean.startsWith("xl/") ? clean : `xl/${clean}`;
      }
    }
  }

  const sheetXml = entries.get(targetPath) ?? [...entries.entries()].find(([k]) => k.startsWith("xl/worksheets/sheet"))?.[1] ?? "";
  if (!sheetXml) return [];

  const matrix: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;
  while ((rm = rowRegex.exec(sheetXml)) !== null) {
    const rowCells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let cm: RegExpExecArray | null;
    while ((cm = cellRegex.exec(rm[1])) !== null) {
      const attrs = cm[1];
      const body = cm[2];
      const refM = /\br="([A-Z]+)\d+"/.exec(attrs);
      const colIdx = refM ? colLettersToIndex(refM[1]) : rowCells.length;
      const typeM = /\bt="([^"]+)"/.exec(attrs);
      const t = typeM ? typeM[1] : "";
      let val = "";
      if (t === "inlineStr") {
        const im = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(body);
        val = im ? unescapeXml(im[1]) : "";
      } else if (t === "s") {
        const vm = /<v>(\d+)<\/v>/.exec(body);
        val = vm ? (sharedStrings[Number(vm[1])] ?? "") : "";
      } else {
        const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
        val = vm ? unescapeXml(vm[1]) : "";
      }
      while (rowCells.length <= colIdx) rowCells.push("");
      rowCells[colIdx] = val;
    }
    if (rowCells.some((c) => c.trim() !== "")) matrix.push(rowCells);
  }
  return parseHsdDelimitedText(matrix.map((r) => r.map((c) => c.replace(/\t/g, " ")).join("\t")).join("\n"));
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function colLettersToIndex(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return Math.max(0, n - 1);
}

async function unzipOoxmlEntries(bytes: Uint8Array): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  const decoder = new TextDecoder("utf-8");
  while (offset + 30 <= bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const method = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) break;
    const raw = bytes.subarray(dataStart, dataEnd);
    if (name.endsWith(".xml") || name.endsWith(".rels")) {
      if (method === 0) {
        out.set(name, decoder.decode(raw));
      } else if (method === 8) {
        const inflated = await inflateRawBytes(raw);
        if (inflated) out.set(name, decoder.decode(inflated));
      }
    }
    offset = dataEnd;
  }
  return out;
}

async function inflateRawBytes(raw: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream !== "undefined") {
    try {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      void writer.write(new Uint8Array(raw));
      void writer.close();
      const resp = new Response(ds.readable);
      const buf = await resp.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      return null;
    }
  }
  return null;
}

/** Hitung pemakaian setiap sumber daya di seluruh AHSP & RAB proyek. */
function buildResourceUsageMap(p: Project): Map<string, { ahspCodes: Set<string>; rabItems: number }> {
  const map = new Map<string, { ahspCodes: Set<string>; rabItems: number }>();
  const allAhsp = projectAhsp(p);
  const ahspByC = new Map(allAhsp.map((a) => [a.code, a]));
  for (const a of allAhsp) {
    for (const [rid] of a.comps) {
      const entry = map.get(rid) ?? { ahspCodes: new Set<string>(), rabItems: 0 };
      entry.ahspCodes.add(a.code);
      map.set(rid, entry);
    }
  }
  const sheets = p.multiRab ? listSheets(p).map((s) => s.project) : [p];
  for (const sp of sheets) {
    for (const it of sp.items) {
      if (it.type !== "item" || !it.ahsp) continue;
      const a = ahspByC.get(it.ahsp);
      if (!a) continue;
      for (const [rid] of a.comps) {
        const entry = map.get(rid) ?? { ahspCodes: new Set<string>(), rabItems: 0 };
        entry.rabItems += 1;
        map.set(rid, entry);
      }
    }
  }
  return map;
}

/** Pratinjau pencocokan & dampak pembaruan HSD sebelum diterapkan ke proyek. */
export function previewHsdUpdate(
  p: Project,
  candidates: readonly HsdImportCandidate[],
  meta: HsdDatasetMeta,
  opts?: { allowOverrideLocked?: boolean },
): HsdImpactPreview {
  const resources = projectResources(p);
  const byId = new Map<string, Resource>();
  const byUid = new Map<string, Resource>();
  const byStdCode = new Map<string, Resource[]>();
  const byNameOrAlias = new Map<string, Resource[]>();

  for (const r of resources) {
    byId.set(r.id.toUpperCase(), r);
    if (r.uid) byUid.set(r.uid.toUpperCase(), r);
    if (r.stdCode) {
      const k = r.stdCode.toUpperCase();
      byStdCode.set(k, [...(byStdCode.get(k) ?? []), r]);
    }
    const names = [r.name, ...(r.aliases ?? [])];
    for (const nm of names) {
      const nk = normText(nm);
      if (!nk) continue;
      const arr = byNameOrAlias.get(nk) ?? [];
      if (!arr.some((x) => x.id === r.id)) arr.push(r);
      byNameOrAlias.set(nk, arr);
    }
  }

  const usage = buildResourceUsageMap(p);
  const locked = p.lockedResources ?? {};
  const historicalLocked = !!p.snapshotProyek;
  const matched: HsdMatchedItem[] = [];
  const nextOv: Record<string, number> = {};
  const seenResourceRow = new Map<string, number>();

  for (const c of candidates) {
    const codeU = c.rawCode.trim().toUpperCase();
    const nameN = normText(c.rawName);
    let target: Resource | null = null;
    let method: HsdMatchMethod = "unmapped";

    if (codeU && byId.has(codeU)) {
      target = byId.get(codeU)!;
      method = "exact-id";
    } else if (codeU && byUid.has(codeU)) {
      target = byUid.get(codeU)!;
      method = "exact-id";
    } else if (codeU && byStdCode.has(codeU)) {
      const hits = byStdCode.get(codeU)!;
      if (hits.length === 1) {
        target = hits[0];
        method = "std-code";
      } else {
        method = "ambiguous";
      }
    } else if (nameN && byNameOrAlias.has(nameN)) {
      const hits = byNameOrAlias.get(nameN)!;
      if (hits.length === 1) {
        target = hits[0];
        method = "alias-spec";
      } else {
        const specHits = c.rawSpec ? hits.filter((h) => normText(h.spec) === normText(c.rawSpec)) : [];
        if (specHits.length === 1) {
          target = specHits[0];
          method = "alias-spec";
        } else {
          method = "ambiguous";
        }
      }
    }

    if (!target) {
      matched.push({
        rowNumber: c.rowNumber,
        resourceId: null,
        resourceName: c.rawName || "(tanpa nama)",
        inputCode: c.rawCode,
        inputName: c.rawName,
        inputUnit: c.rawUnit,
        canonicalUnit: "",
        conversionFactor: 1,
        inputPrice: c.parsedPrice,
        priceBefore: null,
        priceAfter: null,
        deltaPct: null,
        method,
        affectedAhspCount: 0,
        affectedRabItemCount: 0,
        warning:
          method === "ambiguous"
            ? ` Baris #${c.rowNumber}: kode/nama "${c.rawCode || c.rawName}" cocok ke lebih dari satu spesifikasi sumber daya — perlu pemetaan manual eksplisit.`
            : ` Baris #${c.rowNumber}: sumber daya "${c.rawCode || c.rawName}" belum terpetakan ke Master Resource Database.`,
      });
      continue;
    }

    const uInfo = usage.get(target.id);
    const affectedAhspCount = uInfo?.ahspCodes.size ?? 0;
    const affectedRabItemCount = uInfo?.rabItems ?? 0;
    const before = currentEffectiveResourcePrice(p, target);

    // Pemeriksaan duplikasi baris dalam satu berkas impor
    if (seenResourceRow.has(target.id)) {
      matched.push({
        rowNumber: c.rowNumber,
        resourceId: target.id,
        resourceUid: target.uid,
        resourceName: target.name,
        inputCode: c.rawCode,
        inputName: c.rawName,
        inputUnit: c.rawUnit,
        canonicalUnit: target.unit,
        conversionFactor: 1,
        inputPrice: c.parsedPrice,
        priceBefore: before,
        priceAfter: null,
        deltaPct: null,
        method: "ambiguous",
        affectedAhspCount,
        affectedRabItemCount,
        error: `Konflik duplikasi: sumber daya ${target.id} sudah muncul pada baris #${seenResourceRow.get(target.id)}.`,
      });
      continue;
    }
    seenResourceRow.set(target.id, c.rowNumber);

    // Harga hilang / kosong / <= 0 TIDAK PERNAH dianggap Rp 0 diam-diam!
    if (c.parsedPrice === null || !Number.isFinite(c.parsedPrice) || c.parsedPrice <= 0) {
      matched.push({
        rowNumber: c.rowNumber,
        resourceId: target.id,
        resourceUid: target.uid,
        resourceName: target.name,
        inputCode: c.rawCode,
        inputName: c.rawName,
        inputUnit: c.rawUnit,
        canonicalUnit: target.unit,
        conversionFactor: 1,
        inputPrice: c.parsedPrice,
        priceBefore: before,
        priceAfter: null,
        deltaPct: null,
        method: "invalid-price",
        affectedAhspCount,
        affectedRabItemCount,
        error: `Harga tidak tersedia atau tidak positif ("${c.rawPrice}") untuk ${target.id} (${target.name}) — tidak pernah dianggap Rp0.`,
      });
      continue;
    }

    // Pemeriksaan satuan & konversi satuan kompatibel
    let convFactor = 1;
    const inUnit = normUnit(c.rawUnit);
    const canUnit = normUnit(target.unit);
    if (inUnit && inUnit !== canUnit) {
      const convMap = target.unitConversions ?? {};
      const convKey = Object.keys(convMap).find((k) => normUnit(k) === inUnit);
      if (convKey && convMap[convKey] > 0) {
        // 1 inUnit = convMap[convKey] canonicalUnit -> harga per canonicalUnit = inputPrice / convMap[convKey]
        convFactor = 1 / convMap[convKey];
        method = "unit-converted";
      } else {
        matched.push({
          rowNumber: c.rowNumber,
          resourceId: target.id,
          resourceUid: target.uid,
          resourceName: target.name,
          inputCode: c.rawCode,
          inputName: c.rawName,
          inputUnit: c.rawUnit,
          canonicalUnit: target.unit,
          conversionFactor: 1,
          inputPrice: c.parsedPrice,
          priceBefore: before,
          priceAfter: null,
          deltaPct: null,
          method: "ambiguous",
          affectedAhspCount,
          affectedRabItemCount,
          error: `Satuan "${c.rawUnit}" tidak kompatibel dengan satuan master "${target.unit}" untuk ${target.id}.`,
        });
        continue;
      }
    }

    // Perlindungan harga terkunci manual atau proyek historis terkunci
    if (historicalLocked || (locked[target.id] && !opts?.allowOverrideLocked)) {
      matched.push({
        rowNumber: c.rowNumber,
        resourceId: target.id,
        resourceUid: target.uid,
        resourceName: target.name,
        inputCode: c.rawCode,
        inputName: c.rawName,
        inputUnit: c.rawUnit || target.unit,
        canonicalUnit: target.unit,
        conversionFactor: convFactor,
        inputPrice: c.parsedPrice,
        priceBefore: before,
        priceAfter: before,
        deltaPct: 0,
        method: "locked",
        affectedAhspCount,
        affectedRabItemCount,
        warning: historicalLocked
          ? `Proyek sedang dikunci historis (snapshot pin aktif) — harga ${target.id} dipertahankan.`
          : `Harga manual ${target.id} terkunci — dilindungi dari pembaruan massal.`,
      });
      continue;
    }

    const after = Math.round(c.parsedPrice * convFactor * 100) / 100;
    nextOv[target.id] = after;
    const deltaPct = before > 0 ? ((after - before) / before) * 100 : null;
    matched.push({
      rowNumber: c.rowNumber,
      resourceId: target.id,
      resourceUid: target.uid,
      resourceName: target.name,
      inputCode: c.rawCode,
      inputName: c.rawName,
      inputUnit: c.rawUnit || target.unit,
      canonicalUnit: target.unit,
      conversionFactor: convFactor,
      inputPrice: c.parsedPrice,
      priceBefore: before,
      priceAfter: after,
      deltaPct,
      method,
      affectedAhspCount,
      affectedRabItemCount,
      ...(method === "unit-converted"
        ? { warning: `Dikonversi otomatis dari ${c.rawUnit} ke ${target.unit} (×${convFactor.toFixed(4)}).` }
        : {}),
    });
  }

  const rabTotalBefore = activeTotal(p);
  const multiRabTotalBefore = consolidatedDirectTotal(p);

  const previewProj = applyPriceOvAcrossProject(p, nextOv, meta);
  const rabTotalAfter = activeTotal(previewProj);
  const multiRabTotalAfter = consolidatedDirectTotal(previewProj);

  const affectedAhspSet = new Set<string>();
  let affectedRabItems = 0;
  for (const m of matched) {
    if (m.priceAfter !== null && m.resourceId && m.method !== "locked") {
      const u = usage.get(m.resourceId);
      u?.ahspCodes.forEach((code) => affectedAhspSet.add(code));
      affectedRabItems += m.affectedRabItemCount;
    }
  }

  return {
    meta,
    matched,
    acceptedCount: matched.filter((m) => m.priceAfter !== null && m.method !== "locked").length,
    lockedSkippedCount: matched.filter((m) => m.method === "locked").length,
    missingPriceWarnings: matched.filter((m) => m.method === "invalid-price"),
    unmappedResources: matched.filter((m) => m.method === "unmapped"),
    conflicts: matched.filter((m) => m.method === "ambiguous"),
    affectedAhspCodes: [...affectedAhspSet],
    affectedRabItems,
    rabTotalBefore,
    rabTotalAfter,
    multiRabTotalBefore,
    multiRabTotalAfter,
    projectHistoricalLocked: historicalLocked,
  };
}

/** Terapkan HANYA harga yang berubah ke semua lembar. Harga khusus tiap gedung dipertahankan; lembar terkunci historis dilewati. */
function applyPriceOvAcrossProject(p: Project, changes: Record<string, number>, meta: HsdDatasetMeta): Project {
  const sumberHarga = `${meta.sumberHarga} · ${meta.kabupatenKota}, ${meta.provinsi} (${meta.periode} ${meta.tahun})`;
  const patch = (q: Project): Project => (q.snapshotProyek ? q : { ...q, info: { ...q.info, sumberHarga }, priceOv: { ...(q.priceOv ?? {}), ...changes } });
  const next: Project = { ...patch(p), hsdMeta: meta };
  return next.multiRab ? { ...next, multiRab: { ...next.multiRab, sheets: Object.fromEntries(Object.entries(next.multiRab.sheets).map(([id, q]) => [id, patch(q)])) } } : next;
}

/** Bekukan / lepas harga historis pada SELURUH lembar proyek. */
export function setHistoricalLock(p: Project, freeze: ((q: Project) => Project) | null): Project {
  const patch = (q: Project): Project => { if (freeze) return q.snapshotProyek ? q : freeze(q); const n = { ...q }; delete n.snapshotProyek; return n; };
  const next = patch(p);
  return next.multiRab ? { ...next, multiRab: { ...next.multiRab, sheets: Object.fromEntries(Object.entries(next.multiRab.sheets).map(([id, q]) => [id, patch(q)])) } } : next;
}

/** Terapkan pratinjau pembaruan HSD yang valid sambil menyimpan snapshot riwayat versi untuk rollback. */
export function applyHsdUpdate(
  p: Project,
  preview: HsdImpactPreview,
  label = `Pembaruan HSD ${preview.meta.kabupatenKota} (${preview.meta.periode})`,
): Project {
  if (preview.projectHistoricalLocked || preview.acceptedCount === 0) return p;

  const nowIso = new Date().toISOString();
  const prevMeta: HsdDatasetMeta = p.hsdMeta ?? {
    provinsi: priceBook(p.info.priceBookId).provinsi ?? "Lampung",
    kabupatenKota: priceBook(p.info.priceBookId).kabupatenKota ?? "Kota Metro",
    tahun: p.info.tahun || 2027,
    periode: priceBook(p.info.priceBookId).period,
    sumberHarga: p.info.sumberHarga || priceBook(p.info.priceBookId).source,
    versiDatabase: EMBEDDED_DB_VERSION,
    statusVerifikasi: "simulasi-demo",
  };

  const snap: HsdVersionSnapshot = {
    id: `HSD-SNAP-${Date.now().toString(36).toUpperCase()}`,
    version: `v${(p.hsdHistory?.length ?? 0) + 1}`,
    createdAt: nowIso,
    label: `Sebelum: ${label}`,
    meta: prevMeta,
    priceBookId: p.info.priceBookId,
    priceOv: { ...(p.priceOv ?? {}) },
    ...(p.multiRab ? { sheetOv: { ...Object.fromEntries(Object.entries(p.multiRab.sheets).map(([id, q]) => [id, { ...(q.priceOv ?? {}) }])), [p.multiRab.activeId]: { ...(p.priceOv ?? {}) } } } : {}),
    lockedResources: p.lockedResources ? { ...p.lockedResources } : undefined,
  };

  const nextOv: Record<string, number> = {};
  const traces: PriceTrace[] = [...(p.priceTraces ?? [])];
  for (const m of preview.matched) {
    if (m.resourceId && m.priceAfter !== null && m.method !== "locked") {
      nextOv[m.resourceId] = m.priceAfter;
      traces.push({
        resourceId: m.resourceId,
        source: preview.meta.sumberHarga,
        period: `${preview.meta.periode} ${preview.meta.tahun}`,
        region: `${preview.meta.kabupatenKota}, ${preview.meta.provinsi}`,
        edition: preview.meta.versiDatabase,
        verificationStatus: preview.meta.statusVerifikasi,
        catalogVersion: preview.meta.versiDatabase,
        unit: m.canonicalUnit,
        effectiveBefore: m.priceBefore,
        effectiveAfter: m.priceAfter,
        origin: "catalog",
        replacedOrigin: p.priceOv?.[m.resourceId] !== undefined ? "manual" : null,
        reason: label,
        decidedAt: nowIso,
        rowIds: [],
      });
    }
  }

  const applied = applyPriceOvAcrossProject(p, nextOv, { ...preview.meta, updatedAt: nowIso });
  return {
    ...applied,
    revision: (p.revision ?? 0) + 1,
    priceTraces: traces.slice(-500),
    hsdHistory: [snap, ...(p.hsdHistory ?? [])].slice(0, 30),
  };
}

/** Pembaruan massal HSD berdasarkan persentase per kategori (Upah / Bahan / Alat / Semua), menghormati sumber daya terkunci. */
export function bulkAdjustHsdByFactor(
  p: Project,
  opts: { kind: "all" | "upah" | "bahan" | "alat"; pctChange: number; meta: HsdDatasetMeta },
): HsdImpactPreview {
  const resources = projectResources(p).filter((r) => r.id !== "T01" && (opts.kind === "all" || r.kind === opts.kind));
  const candidates: HsdImportCandidate[] = resources.map((r, i) => {
    const cur = currentEffectiveResourcePrice(p, r);
    const next = Math.round(cur * (1 + opts.pctChange / 100));
    return {
      rowNumber: i + 1,
      rawCode: r.id,
      rawName: r.name,
      rawSpec: r.spec ?? "",
      rawUnit: r.unit,
      rawPrice: String(next),
      parsedPrice: next,
    };
  });
  return previewHsdUpdate(p, candidates, opts.meta);
}

/** Rollback HSD ke snapshot riwayat sebelumnya tanpa merusak ID sumber daya atau relasi AHSP. */
export function rollbackHsdSnapshot(p: Project, snapshotId: string): Project {
  const snap = p.hsdHistory?.find((s) => s.id === snapshotId);
  if (!snap) return p;
  const restored: Project = {
    ...p,
    info: { ...p.info, priceBookId: snap.priceBookId, sumberHarga: snap.meta.sumberHarga },
    priceOv: { ...((p.multiRab && snap.sheetOv?.[p.multiRab.activeId]) || snap.priceOv) },
    hsdMeta: snap.meta,
    lockedResources: snap.lockedResources ? { ...snap.lockedResources } : undefined,
    ...(p.multiRab ? { multiRab: { ...p.multiRab, sheets: Object.fromEntries(Object.entries(p.multiRab.sheets).map(([id, q]) => [id, snap.sheetOv?.[id] ? { ...q, priceOv: { ...snap.sheetOv[id] } } : q])) } } : {}),
  };
  return {
    ...restored,
    revision: (p.revision ?? 0) + 1,
    hsdHistory: (p.hsdHistory ?? []).filter((s) => s.id !== snapshotId),
  };
}

/** Toggle kunci perlindungan harga manual pada satu ID sumber daya permanen. */
export function toggleResourceLock(p: Project, resourceId: string): Project {
  const cur = { ...(p.lockedResources ?? {}) };
  if (cur[resourceId]) delete cur[resourceId];
  else cur[resourceId] = true;
  return { ...p, lockedResources: cur };
}

/** Laporan diagnostik harga hilang & referensi sumber daya tak terpetakan pada proyek. */
export function diagnoseProjectHsdAndAhsp(p: Project): {
  missingResourceRefs: { ahspCode: string; ahspName: string; resourceId: string }[];
  invalidResourcePrices: { resourceId: string; name: string; price: number }[];
  lockedResourceIds: string[];
  historicalLocked: boolean;
  priceSources: string[];
} {
  const resources = projectResources(p);
  const resMap = new Map(resources.map((r) => [r.id, r]));
  const missingResourceRefs: { ahspCode: string; ahspName: string; resourceId: string }[] = [];
  const invalidResourcePrices: { resourceId: string; name: string; price: number }[] = [];
  const sources = new Set<string>();

  if (p.info.sumberHarga) sources.add(p.info.sumberHarga);
  if (p.hsdMeta?.sumberHarga) sources.add(p.hsdMeta.sumberHarga);
  for (const b of PRICE_BOOKS) sources.add(`${b.region} · ${b.period} (${b.source})`);

  for (const r of resources) {
    const eff = currentEffectiveResourcePrice(p, r);
    if (!(eff > 0) || !Number.isFinite(eff)) {
      invalidResourcePrices.push({ resourceId: r.id, name: r.name, price: eff });
    }
    if (r.source) sources.add(r.source);
  }

  for (const a of projectAhsp(p)) {
    const calc = ahspCalc(a.code, ohpPct(p), p.priceOv, p);
    for (const rid of calc?.missing ?? []) {
      if (!resMap.has(rid)) missingResourceRefs.push({ ahspCode: a.code, ahspName: a.name, resourceId: rid });
    }
  }

  return {
    missingResourceRefs,
    invalidResourcePrices,
    lockedResourceIds: Object.keys(p.lockedResources ?? {}),
    historicalLocked: !!p.snapshotProyek,
    priceSources: [...sources],
  };
}
