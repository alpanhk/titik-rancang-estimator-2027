// Parser penawaran pemasok (agen 1 · tahap D butir 1) — murni, tanpa store/UI.
// Kontrak panel: koordinasi/api-1.md addendum D1. CSV khusus penawaran terpisah dari
// paket database utama; harga penawaran adalah penawaran lapangan (bukan harga acuan
// resmi) dan hanya dapat dipakai sesudah konfirmasi pengguna pada jalur transaksi lama.
import { parseNumeric } from "./formula";
import type { PriceDecisionInput } from "./catalogProject";

export interface SupplierQuote {
  id: string;
  supplier: string;
  evidence: string;
  date: string;
  validUntil: string;
  region: string;
  description: string;
  spec: string;
  unit: string;
  price: number;
  minQty: number;
  taxIncluded: boolean | null;
  deliveryIncluded: boolean | null;
}

export const SUPPLIER_HEADER: string[] = [
  "id", "supplier", "evidence", "date", "validUntil", "region", "description",
  "spec", "unit", "price", "minQty", "taxIncluded", "deliveryIncluded",
];

/** Baris header CSV persis untuk templat/unduhan (panel PustakaHarga). */
export const SUPPLIER_CSV_HEADER = SUPPLIER_HEADER.join(";");

const REQUIRED = ["id", "supplier", "evidence", "date", "validUntil", "region", "description", "unit", "price", "minQty"] as const;

interface CsvRecord { fields: string[]; line: number }

/** Scanner CSV satu pemisah dengan dukungan kutip ganda (termasuk baris baru dalam kutip). */
function splitCsv(text: string, delim = ";"): CsvRecord[] {
  const src = text.replace(/^\ufeff/, "");
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let cur = "";
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  const pushField = () => { fields.push(cur); cur = ""; };
  const pushRecord = () => { pushField(); records.push({ fields, line: recordLine }); fields = []; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cur += '"'; i++; } else quoted = false;
      } else {
        cur += ch;
        if (ch === "\n") line++;
      }
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delim) pushField();
    else if (ch === "\r") { /* abaikan CR (CRLF ditutup LF) */ }
    else if (ch === "\n") { pushRecord(); line++; recordLine = line; }
    else cur += ch;
  }
  if (quoted) {
    // Kutip tak tertutup: rekaman terakhir tetap diteruskan; validasi header/baris akan menolak isinya.
  }
  if (cur.length > 0 || fields.length > 0) pushRecord();
  return records;
}

function parseRupiah(raw: string): number | null {
  const cleaned = raw.trim().replace(/^rp\.?\s*/i, "");
  if (!cleaned || cleaned.startsWith("=")) return null;
  const v = parseNumeric(cleaned);
  return v.ok && v.value !== null && Number.isFinite(v.value) ? v.value : null;
}

function isIsoDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [, y, mo, d] = m;
  const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  return dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(mo) - 1 && dt.getUTCDate() === Number(d);
}

function parseBool(raw: string): boolean | null | undefined {
  const v = raw.trim().toLowerCase();
  if (v === "") return null;
  if (v === "true") return true;
  if (v === "false") return false;
  return undefined;
}

/** Identitas impor ulang: penawaran yang sama (id+bukti+tanggal+harga+satuan) tidak masuk dua kali. */
export function supplierQuoteIdentity(q: SupplierQuote): string {
  return [q.id, q.evidence, q.date, q.validUntil, String(q.price), q.unit].join("|");
}

export function parseSupplierQuotes(
  text: string,
  opts?: { seenIdentities?: Iterable<string> },
): { rows: SupplierQuote[]; errors: string[] } {
  const errors: string[] = [];
  const rows: SupplierQuote[] = [];
  const records = splitCsv(text ?? "").filter((r) => r.fields.some((f) => f.trim() !== ""));
  if (!records.length) {
    return { rows, errors: ["Berkas kosong — header penawaran tidak ditemukan"] };
  }
  const header = records[0].fields.map((f) => f.trim());
  if (header.length !== SUPPLIER_HEADER.length || header.some((h, i) => h !== SUPPLIER_HEADER[i])) {
    return {
      rows,
      errors: [`Header CSV tidak cocok: terdeteksi "${header.join(";")}" — wajib persis "${SUPPLIER_HEADER.join(";")}"`],
    };
  }
  const seenIds = new Set<string>();
  const seen = new Set(opts?.seenIdentities ?? []);
  for (const rec of records.slice(1)) {
    const at = `Baris ${rec.line}`;
    if (rec.fields.length > SUPPLIER_HEADER.length) {
      errors.push(`${at}: jumlah kolom ${rec.fields.length} melebihi header (${SUPPLIER_HEADER.length})`);
      continue;
    }
    const get = (name: string) => (rec.fields[SUPPLIER_HEADER.indexOf(name)] ?? "").trim();
    const missing = REQUIRED.filter((f) => get(f) === "");
    if (missing.length) {
      errors.push(`${at}: komponen wajib kosong (${missing.join(", ")})`);
      continue;
    }
    const id = get("id");
    const problems: string[] = [];
    if (seenIds.has(id)) problems.push(`ID duplikat "${id}" dalam berkas — baris pertama dipertahankan`);
    const date = get("date");
    const validUntil = get("validUntil");
    if (!isIsoDate(date)) problems.push(`tanggal date tidak sah (ISO YYYY-MM-DD): "${date}"`);
    if (!isIsoDate(validUntil)) problems.push(`tanggal validUntil tidak sah (ISO YYYY-MM-DD): "${validUntil}"`);
    if (isIsoDate(date) && isIsoDate(validUntil) && validUntil < date) problems.push("validUntil berakhir sebelum date");
    const price = parseRupiah(get("price"));
    if (price === null || !(price > 0)) problems.push(`harga price tidak sah/nol: "${get("price")}"`);
    const minQtyRaw = get("minQty");
    const minQty = minQtyRaw.startsWith("=") ? null : parseRupiah(minQtyRaw);
    if (minQty === null || minQty < 0) problems.push(`minQty tidak sah: "${minQtyRaw}"`);
    const taxIncluded = parseBool(get("taxIncluded"));
    if (taxIncluded === undefined) problems.push(`taxIncluded harus true/false/kosong: "${get("taxIncluded")}"`);
    const deliveryIncluded = parseBool(get("deliveryIncluded"));
    if (deliveryIncluded === undefined) problems.push(`deliveryIncluded harus true/false/kosong: "${get("deliveryIncluded")}"`);
    if (problems.length) {
      errors.push(`${at} (${id}): ${problems.join("; ")}`);
      continue;
    }
    const quote: SupplierQuote = {
      id, supplier: get("supplier"), evidence: get("evidence"), date, validUntil,
      region: get("region"), description: get("description"), spec: get("spec"),
      unit: get("unit"), price: price as number, minQty: minQty as number,
      taxIncluded: taxIncluded as boolean | null, deliveryIncluded: deliveryIncluded as boolean | null,
    };
    const identity = supplierQuoteIdentity(quote);
    if (seen.has(identity)) {
      // FIX REV-D3: tandai ID-nya agar baris varian ber-ID sama pada parse ulang ikut tertolak.
      seenIds.add(id);
      errors.push(`${at} (${id}): sudah pernah diimpor (id+bukti+tanggal+harga+satuan sama) — dilewati`);
      continue;
    }
    seenIds.add(id);
    seen.add(identity);
    rows.push(quote);
  }
  return { rows, errors };
}

/**
 * Biaya sampai lokasi hanya bila lengkap: status pajak DAN ongkir dinyatakan sumber.
 * Ongkir belum termasuk (tanpa nilai ongkir terpisah pada skema) tidak pernah disimpulkan
 * sebagai nol — landed tetap null dengan alasan.
 */
export function landedPriceCheck(q: SupplierQuote): { ok: boolean; landed: number | null; reason: string } {
  if (q.taxIncluded === null) {
    return { ok: false, landed: null, reason: "Pajak tidak dinyatakan pada penawaran — biaya sampai lokasi belum lengkap" };
  }
  if (q.deliveryIncluded === null) {
    return { ok: false, landed: null, reason: "Ongkir tidak dinyatakan pada penawaran — biaya sampai lokasi belum lengkap" };
  }
  if (q.deliveryIncluded === false) {
    return { ok: false, landed: null, reason: "Ongkir belum termasuk dan nilai ongkir terpisah tidak tersedia pada skema — landed tidak disimpulkan" };
  }
  return { ok: true, landed: q.price, reason: `Harga penawaran termasuk ongkir (pajak ${q.taxIncluded ? "termasuk" : "belum termasuk"} sesuai pernyataan sumber)` };
}

/** Biaya lengkap tersedia untuk landed (pajak + ongkir dinyatakan; lihat landedPriceCheck). */
export function quoteCostComplete(q: SupplierQuote): boolean {
  return landedPriceCheck(q).ok;
}

/** Kedaluwarsa menurut tanggal hari ini (ISO): validUntil sebelum hari ini. Hari ini masih berlaku. */
export function quoteExpired(q: SupplierQuote, todayIso: string): boolean {
  return q.validUntil < todayIso;
}

/**
 * Keputusan domain dari satu penawaran lengkap. Origin `manual` (pilihan sadar pengguna
 * atas penawaran lapangan); jejak mempertahankan bukti/identitas pemasok apa adanya.
 * Null bila biaya lengkap tidak tersedia. Proteksi pin/manual tetap ditegakkan previewApply
 * (panel dapat mengisi `explicit` hanya sesudah pengguna sadar mengganti).
 */
/**
 * Penegakan minimum pesanan terhadap kuantitas kebutuhan (satuan sama dengan unit
 * penawaran). Alasan selalu menyebut kedua angka agar dapat ditampilkan panel apa adanya.
 */
export function quoteMinQtyCheck(q: SupplierQuote, requiredQty: number): { ok: boolean; reason: string } {
  if (!Number.isFinite(requiredQty)) {
    return { ok: false, reason: `Kuantitas kebutuhan ${requiredQty} tidak sah — minimum penawaran ${q.minQty} ${q.unit}` };
  }
  if (requiredQty < q.minQty) {
    return { ok: false, reason: `Kebutuhan ${requiredQty} ${q.unit} di bawah minimum penawaran ${q.minQty} ${q.unit}` };
  }
  return { ok: true, reason: `Kebutuhan ${requiredQty} ${q.unit} memenuhi minimum penawaran ${q.minQty} ${q.unit}` };
}

export function supplierQuoteDecision(
  q: SupplierQuote,
  args: { targetResourceId: string; rowIds: string[]; explicit?: boolean; requiredQty?: number },
): PriceDecisionInput | null {
  const landed = landedPriceCheck(q);
  if (!landed.ok || landed.landed === null) return null;
  if (args.requiredQty !== undefined && !quoteMinQtyCheck(q, args.requiredQty).ok) return null;
  return {
    resourceId: args.targetResourceId,
    targetResourceId: args.targetResourceId,
    catalogResourceId: q.id,
    mappingExplicit: args.targetResourceId !== q.id,
    rowIds: args.rowIds,
    unit: q.unit,
    effective: landed.landed,
    name: q.description,
    origin: "manual",
    explicit: args.explicit === true,
    verificationStatus: "review",
    reason: `Penawaran pemasok ${q.supplier} (bukti ${q.evidence}, berlaku s.d. ${q.validUntil})`,
    source: q.supplier,
    sourceId: q.id,
    sourceLocator: q.evidence,
    kelas: "penawaran-lapangan",
    period: q.date,
    region: q.region,
    edition: q.validUntil,
    taxIncluded: q.taxIncluded,
    shippingIncluded: q.deliveryIncluded,
  };
}
