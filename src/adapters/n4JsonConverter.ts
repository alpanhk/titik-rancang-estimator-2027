// N4 sisi-TS (lot L30, inti browser-safe L91) — konverter salinan JSON Next <-> JSON Next (batas A kontrak L03).
// BUKAN konverter .tre3: leg .tre3 dua-arah penuh menunggu L21 (gate). Arah di sini selalu
// "next-to-next-copy": parse -> PRE-SCAN loss/warnings -> validateImported -> serializeProjectPayload
// -> parse ulang -> validateImported -> compute/summarize asal vs hasil.
// Invariant: sumber tidak pernah ditulis (hash SHA256 sebelum = sesudah), tujuan harus berkas BARU,
// penulisan via berkas temp lalu rename; kegagalan di titik mana pun -> rollback (temp dibuang,
// status GAGAL, verdict GAGAL_ROLLBACK, salinan parsial tidak pernah tampak sah).
// Buka-saja (openNextJsonReadOnly) hanya parse+validate+compute: tidak memanggil simpan/impor store.
// L91: berkas ini TIDAK mengimpor modul Node (sha256 JS murni) agar dapat dibundel browser
// untuk panel dataCenter; varian berkas-disk `convertJsonCopyFile` pindah ke
// adapters/n4JsonConverterNode.ts (hanya dipakai alat uji Node).
import {
  ahspByCode,
  compute,
  isNonTaxable,
  summarize,
  type Summary,
} from "@/domain/compute";
import type { Project, WorkItem } from "@/domain/types";
import { MULTI_SCHEMA } from "@/domain/multiO";
import { SCHEMA, serializeProjectPayload, validateImported } from "@/state/project";

export const N4_TOLERANCE_RUPIAH = 0.01;
const DIRECTION = "next-to-next-copy" as const;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 sinkron JS murni (tanpa node:crypto) — sama untuk browser dan Node. */
export function sha256Bytes(data: Uint8Array): string {
  const bitLenHi = Math.floor(data.length / 0x20000000);
  const bitLenLo = (data.length * 8) >>> 0;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[data.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 4, bitLenLo);
  dv.setUint32(paddedLen - 8, bitLenHi);
  const w = new Uint32Array(64);
  const rotr2 = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  for (let block = 0; block < paddedLen; block += 64) {
    for (let j = 0; j < 64; j++) {
      w[j] = (j < 16 ? dv.getUint32(block + j * 4) : (rotr2(w[j - 2], 17) ^ rotr2(w[j - 2], 19) ^ (w[j - 2] >>> 10)) + w[j - 7] + (rotr2(w[j - 15], 7) ^ rotr2(w[j - 15], 18) ^ (w[j - 15] >>> 3)) + w[j - 16]) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const s1 = rotr2(e, 6) ^ rotr2(e, 11) ^ rotr2(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + SHA256_K[j] + w[j]) >>> 0;
      const s0 = rotr2(a, 2) ^ rotr2(a, 13) ^ rotr2(a, 22);
      const maj = (a & b) ^ (b & c) ^ (c & a);
      const t2 = (s0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  const hex = (n: number) => n.toString(16).padStart(8, "0");
  return hex(h0) + hex(h1) + hex(h2) + hex(h3) + hex(h4) + hex(h5) + hex(h6) + hex(h7);
}

export function sha256Text(text: string): string {
  return sha256Bytes(new TextEncoder().encode(text));
}
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const finiteNum = (v: unknown): number | undefined =>
  typeof v === "number" && isFinite(v) ? v : undefined;

// ---- Bentuk laporan mengikuti skema L03 (skema-loss-report + skema-laporan-kesetaraan) ----
export type LossReasonCode =
  | "NO_COUNTERPART" | "ROUNDTRIP_FORMULA_LOST" | "GEOMETRY_NOT_STORED" | "LAYOUT_NOT_MIGRATED"
  | "OUT_OF_SCOPE_N6" | "IMPORT_DROPPED_FIELD" | "VALUE_CLAMPED_OR_CORRECTED" | "ID_REGENERATED"
  | "UNSUPPORTED_IN_TARGET" | "UNCHECKED_PASSTHROUGH";
export type EquivalenceImpact = "none" | "warning-only" | "numeric-claim-excluded" | "blocking";
export type WarningCode =
  | "TOKEN_NONPPN_RELOCATED" | "VOLUME_SOURCE_CHANGED" | "PRICE_OV_PROVENANCE" | "DIVISOR_MADE_EXPLICIT"
  | "EXPR_STORED_AS_TEXT" | "ID_DUPLICATE_RENAMED" | "ID_REGENERATED" | "LEVEL_CLAMPED"
  | "MEANING_CHANGED_K2" | "MEANING_CHANGED_K5" | "OTHER";
export type ExcludedDimension =
  | "layout" | "formula-per-jenis" | "geometry-edges" | "schedule-cpm"
  | "commercial-register" | "bim-snapshot" | "volume-formula-roundtrip";

export interface FileRef {
  kind: "next-json" | "tre3" | "json-copy-tmp";
  fileName: string;
  sha256: string;
  pathRole?: "source-copy" | "target-new-file" | "target-tmp";
  schemaOrRevision?: string;
  existedBefore?: boolean;
}
export interface RollbackInfo {
  triggered: boolean;
  reason?: string;
  sourceSha256Before: string;
  sourceSha256After: string;
  sourceUnchanged: boolean;
  partialCopyDisposition: "dibuang" | "ditandai-GAGAL-tidak-terbuka" | "tidak-ada" | "belum-dinilai";
}
export interface LossEntry {
  id: string;
  fieldPath: string;
  origin: "next" | "tre3" | "both";
  reasonCode: LossReasonCode;
  reason: string;
  affectedItemIds?: string[];
  affectedCount?: number;
  preservedAsText?: boolean;
  equivalenceImpact: EquivalenceImpact;
}
export interface WarningEntry {
  id: string;
  code: WarningCode;
  fieldPath: string;
  itemId?: string | null;
  message: string;
  before?: string;
  after?: string;
}
export interface LossReportDoc {
  schemaVersion: 1;
  reportId: string;
  generatedAt: string;
  direction: typeof DIRECTION;
  source: FileRef;
  target: FileRef;
  status: "LENGKAP" | "PARSIAL" | "GAGAL";
  partialReason?: string;
  lossReport: LossEntry[];
  warnings: WarningEntry[];
  summary: { fieldsChecked: number; mappedCount: number; lossCount: number; warningCount: number };
  rollback: RollbackInfo;
  equivalenceReportRef?: string;
}
export interface MoneyPair { asal: number; hasil: number; selisihAbs: number; setara: boolean }
export interface PerItemEquivalence {
  itemId: string;
  status: "SETARA" | "BERBEDA" | "HILANG" | "BARU";
  volumeAsal: number; volumeHasil: number; selisihVolumeAbs: number;
  hspAsal: number; hspHasil: number; selisihHspAbs: number;
  jumlahAsal: number; jumlahHasil: number; selisihJumlahAbs: number;
  // Bidang tambahan mandat prompt L30 (id/satuan/volume/koefisien/harga/sumber/total);
  // di luar skema inti L03 (additionalProperties:false) — subset inti tetap valid skema.
  satuanAsal: string; satuanHasil: string;
  koefisienAsal: string | null; koefisienHasil: string | null;
  sumberAsal: string; sumberHasil: string;
  setara: boolean;
}
export interface EquivalenceReport {
  schemaVersion: 1;
  reportId: string;
  generatedAt: string;
  scenarioId: string;
  direction: typeof DIRECTION;
  toleranceRupiah: 0.01;
  source: FileRef;
  target: FileRef;
  counts: { itemCountAsal: number; itemCountHasil: number; matchedCount: number; missingCount: number; extraCount: number };
  totals: {
    a: MoneyPair; x: MoneyPair; dpp: MoneyPair; ppnRate: number; pajak: MoneyPair;
    totalAkhir: MoneyPair; bulat: MoneyPair; pembulatan: MoneyPair; rap: MoneyPair;
    taxableItems: number; nonTaxItems: number;
  };
  perItem: PerItemEquivalence[];
  verdict: "SETARA" | "TIDAK_SETARA" | "PARSIAL_TIDAK_DIKLAIM_SETARA" | "GAGAL_ROLLBACK";
  claims: { numericEqualityClaimedForMappedFields: boolean; excludedDimensions: ExcludedDimension[] };
  lossReportRef?: string;
  warningsCount: number;
  sourceIntegrity: { sourceSha256Before: string; sourceSha256After: string; sourceUnchanged: boolean; readOnlyOpenNoNewVersion?: boolean };
  notes: string[];
}
export interface ConvertResult {
  ok: boolean;
  error?: string;
  project?: Project;
  targetText?: string;
  equivalenceReport: EquivalenceReport;
  lossReport: LossReportDoc;
  rollback: RollbackInfo;
}
export interface ConvertOpts {
  scenarioId?: string;
  sourceFileName?: string;
  targetFileName?: string;
  generatedAt?: string;
}

// ---- Draft pre-scan (dinomori LOSS-n/WARN-n saat laporan dibangun) ----
interface LossDraft {
  fieldPath: string; reasonCode: LossReasonCode; reason: string;
  equivalenceImpact: EquivalenceImpact; affectedItemIds?: string[]; affectedCount?: number; preservedAsText?: boolean;
}
interface WarnDraft {
  code: WarningCode; fieldPath: string; message: string; itemId?: string | null; before?: string; after?: string;
}
interface PreScan { losses: LossDraft[]; warnings: WarnDraft[]; fieldsChecked: number }

const VALID_KINDS = new Set(["n", "p", "pl", "plt", "trap", "keliling", "sisi2", "balok3", "faktor"]);
const ITEM_KEYS = new Set(["id", "level", "type", "name", "unit", "ahsp", "price", "priceExpr", "qty", "qtyExpr", "code", "loc", "cat", "vol", "el", "measure", "source"]);
const GROUP_BAD_KEYS = ["unit", "ahsp", "price", "priceExpr", "qty", "qtyExpr", "code", "loc", "cat", "vol", "el", "measure", "source"];
const ENVELOPE_KEYS = ["app", "exportedAt", "generator", "note"];

function prescan(raw: unknown): PreScan {
  const losses: LossDraft[] = [];
  const warnings: WarnDraft[] = [];
  let fieldsChecked = 0;
  if (!isObj(raw)) return { losses, warnings, fieldsChecked };
  const proj: Record<string, unknown> = isObj(raw.project) ? raw.project : raw;

  const loss = (d: LossDraft) => losses.push(d);
  const warn = (w: WarnDraft) => warnings.push(w);
  const nonEmpty = (v: unknown) =>
    v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0) &&
    !(isObj(v) && Object.keys(v).length === 0);

  // 1) Amplop berkas lama (mapping 1.1/1.3) + kunci atas asing (termasuk layout browser)
  if (proj !== raw) {
    for (const k of ENVELOPE_KEYS) {
      if (k in raw) {
        fieldsChecked++;
        loss({ fieldPath: k, reasonCode: k === "app" || k === "note" ? "IMPORT_DROPPED_FIELD" : "IMPORT_DROPPED_FIELD",
          reason: `Metadata amplop ekspor lama "${k}" tidak terbawa ke salinan (generator salinan wajib jujur-baru); tidak berdampak angka.`,
          equivalenceImpact: "none" });
      }
    }
    for (const k of Object.keys(raw)) {
      if (![...ENVELOPE_KEYS, "schema", "project"].includes(k)) {
        fieldsChecked++;
        loss({ fieldPath: k, reasonCode: "LAYOUT_NOT_MIGRATED",
          reason: `Kunci atas "${k}" di luar payload proyek; tidak dimigrasikan (kesetaraan hanya data bisnis).`,
          equivalenceImpact: "none" });
      }
    }
  }
  fieldsChecked++; // schema envelope
  if (str(proj.id)) {
    fieldsChecked++;
    warn({ code: "ID_REGENERATED", fieldPath: "project.id", before: str(proj.id),
      after: "id proyek baru P-… dari validateImported",
      message: "Id proyek asal tidak dipertahankan pada impor (selalu baru); id item bisnis yang dibandingkan." });
  }

  // 2) Info: clamp persen & schema dipaksa (mapping §2)
  if (isObj(proj.info)) {
    for (const k of Object.keys(proj.info)) fieldsChecked++;
    for (const k of ["overhead", "profit", "ppn"] as const) {
      const v = finiteNum(proj.info[k]);
      if (v !== undefined && (v < 0 || v > 100)) {
        loss({ fieldPath: `info.${k}`, reasonCode: "VALUE_CLAMPED_OR_CORRECTED",
          reason: `Persentase info.${k}=${v} di luar 0–100; validateImported men-clamp ke rentang sah.`,
          equivalenceImpact: "warning-only" });
      }
    }
    const infoSchema = finiteNum(proj.info.schema);
    // Salinan multi tetap skema 7 (serializeProjectPayload), jadi jangan menuduh "dipaksa ke 6".
    const targetSchema = isObj(proj.multiRab) ? MULTI_SCHEMA : SCHEMA;
    if (infoSchema !== undefined && infoSchema !== targetSchema) {
      warn({ code: "OTHER", fieldPath: "info.schema", before: String(infoSchema), after: String(targetSchema),
        message: `info.schema dipaksa ke skema berjalan (${targetSchema}${targetSchema === MULTI_SCHEMA ? " Multi-RAB" : ""}) pada impor; angka asal yang berbeda hilang sebagai angka.` });
    }
  }

  // 3) Harga asal terpisah dari tarif efektif (K1) — provenance priceOv
  if (isObj(proj.priceOv) && Object.keys(proj.priceOv).length > 0) {
    fieldsChecked++;
    warn({ code: "PRICE_OV_PROVENANCE", fieldPath: "priceOv",
      message: "priceOv menimpa harga dasar saat hitung tanpa menulis balik master; harga dasar dan override dicatat terpisah apa adanya pada salinan." });
  }

  // 4) Bidang yang pada batas B (.tre3) hilang — wajib dideklarasikan (N4-T09, mapping §5/§9)
  const bLoss = (fieldPath: string, reasonCode: LossReasonCode, reason: string, count?: number) => {
    fieldsChecked++;
    loss({ fieldPath, reasonCode, reason, equivalenceImpact: "numeric-claim-excluded", affectedCount: count });
  };
  if (isObj(proj.schedule)) {
    const s = proj.schedule;
    if (Array.isArray(s.dependencies) && s.dependencies.length) bLoss("schedule.dependencies", "OUT_OF_SCOPE_N6",
      "Dependensi CPM penuh adalah wilayah N6; tidak dinyatakan setara pada batas ini.", s.dependencies.length);
    if (nonEmpty(s.calendar)) bLoss("schedule.calendar", "NO_COUNTERPART", "Kalender jadwal tak disebut brief §3; padanan .tre3 belum terbukti (gate L21).");
    if (nonEmpty(s.crew)) bLoss("schedule.crew", "NO_COUNTERPART", "Register kru tak dipetakan brief §3 (gate L21).");
    if (nonEmpty(s.baseline)) bLoss("schedule.baseline", "OUT_OF_SCOPE_N6", "Baseline sched/prog adalah salinan-dasar, bukan padanan Baseline R17 terbukti (gate L21).");
  }
  if (isObj(proj.commercial)) {
    const c = proj.commercial;
    if (Array.isArray(c.opname) && c.opname.length) bLoss("commercial.opname", "OUT_OF_SCOPE_N6",
      "Register opname wilayah N6; tidak dinyatakan setara pada batas ini.", c.opname.length);
    if (Array.isArray(c.actualEntries) && c.actualEntries.length) bLoss("commercial.actualEntries", "OUT_OF_SCOPE_N6",
      "Register biaya aktual wilayah N6.", c.actualEntries.length);
    if (Array.isArray(c.terms) && c.terms.length) bLoss("commercial.terms", "NO_COUNTERPART", "Register termin komersial tak dipetakan brief §3.", c.terms.length);
    if (Array.isArray(c.payments) && c.payments.length) bLoss("commercial.payments", "NO_COUNTERPART", "Register pembayaran tak dipetakan brief §3.", c.payments.length);
    if (finiteNum(c.retentionPct) !== undefined) bLoss("commercial.retentionPct", "NO_COUNTERPART", "Persen retensi tak disebut brief §3 (gate L21).");
    if (finiteNum(c.downPaymentPct) !== undefined) bLoss("commercial.downPaymentPct", "NO_COUNTERPART", "Persen uang muka tak disebut brief §3 (gate L21).");
  }
  if (isObj(proj.bim)) {
    const b = proj.bim;
    if (nonEmpty(b.snapshot)) bLoss("bim.snapshot", "NO_COUNTERPART", "Snapshot BIM (signatures/takenAt) adalah tanda sinkronisasi; klaim setara mengecualikannya.");
    if (Array.isArray(b.elements) && b.elements.length) bLoss("bim.elements", "GEOMETRY_NOT_STORED",
      "Geometri/edges elemen tidak disimpan pada format proyek; kuantitas bacaan saja yang terbawa (gate L21/N5).", b.elements.length);
    if (nonEmpty(b.ifcEntities)) bLoss("bim.ifcEntities", "NO_COUNTERPART", "Entitas IFC tak disebut brief §3 (gate L21).");
    if (nonEmpty(b.rules)) bLoss("bim.rules", "NO_COUNTERPART", "Aturan override BIM tak disebut brief §3 (gate L21).");
    if (finiteNum(b.lastSync) !== undefined) bLoss("bim.lastSync", "NO_COUNTERPART", "Penanda sinkron terakhir tak disebut brief §3 (gate L21).");
  }
  if (Array.isArray(proj.bbs) && proj.bbs.length) bLoss("bbs", "NO_COUNTERPART",
    "Baris BBS dinyatakan terbawa apa adanya; representasi .tre3 belum terbukti menampung utuh (gate L21).", proj.bbs.length);
  if (isObj(proj.act) && Object.keys(proj.act).length) bLoss("act", "NO_COUNTERPART",
    "Biaya aktual legacy tak bertanggal tak dipetakan brief §3 (gate L21).", Object.keys(proj.act).length);

  // Passthrough tak dicek validateImported (mapping §8.2) — dinyatakan, bukan bukti valid
  for (const k of ["sched", "prog", "notes"] as const) {
    if (nonEmpty(proj[k])) {
      fieldsChecked++;
      loss({ fieldPath: k, reasonCode: "UNCHECKED_PASSTHROUGH",
        reason: `"${k}" disalin validateImported dengan cast tanpa validasi isi; terbawa ≠ tervalidasi.`,
        equivalenceImpact: "warning-only" });
    }
  }
  for (const k of ["customResources", "customAhsp"] as const) {
    if (Array.isArray(proj[k]) && proj[k].length) {
      fieldsChecked++;
      loss({ fieldPath: k, reasonCode: "UNCHECKED_PASSTHROUGH",
        reason: `"${k}" passthrough tanpa cek isi pada impor (dipotong maks 100.000); kesetaraan harga diukur lewat compute, bukan bentuk.`,
        equivalenceImpact: "warning-only" });
    }
  }

  // 5) Item per item — SEBELUM validateImported membuang sebagian diam-diam (mapping §8.1)
  if (Array.isArray(proj.items)) {
    const seen = new Set<string>();
    proj.items.forEach((rawIt, i) => {
      fieldsChecked++;
      if (!isObj(rawIt)) {
        loss({ fieldPath: "items[]", reasonCode: "IMPORT_DROPPED_FIELD",
          reason: `Baris ${i + 1} bukan objek; dilewati impor.`, equivalenceImpact: "numeric-claim-excluded", affectedCount: 1 });
        return;
      }
      const it = rawIt;
      const type = it.type === "group" ? "group" : it.type === "item" ? "item" : null;
      const id = str(it.id) || `IMP-${i}`;
      if (!type) {
        loss({ fieldPath: "items[]", reasonCode: "IMPORT_DROPPED_FIELD",
          reason: `Baris ${i + 1} berjenis tidak dikenal; dilewati impor.`, equivalenceImpact: "numeric-claim-excluded", affectedItemIds: [id] });
        return;
      }
      if (seen.has(id)) {
        warn({ code: "ID_DUPLICATE_RENAMED", fieldPath: "items[].id", itemId: id, before: id, after: `${id}#2`,
          message: `ID item ganda "${id}"; baris ini diubah impor menjadi "${id}#2".` });
      } else seen.add(id);
      const lvl = finiteNum(it.level) ?? 0;
      const clamped = Math.max(0, Math.min(9, Math.round(lvl)));
      if (lvl !== clamped) {
        warn({ code: "LEVEL_CLAMPED", fieldPath: "items[].level", itemId: id, before: String(lvl), after: String(clamped),
          message: `Level baris ${i + 1} di luar 0–9 / bukan bulat; dikoreksi impor menjadi ${clamped}.` });
      }
      if (type === "group") {
        const bad = GROUP_BAD_KEYS.filter((k) => nonEmpty(it[k]));
        if (bad.length) {
          loss({ fieldPath: `items[].${bad[0]}`, reasonCode: "IMPORT_DROPPED_FIELD",
            reason: `Baris group "${id}" membawa sub-bidang item (${bad.join(", ")}); impor hanya membawa id/level/type/name.`,
            equivalenceImpact: "warning-only", affectedItemIds: [id] });
        }
        return;
      }
      // type === "item"
      for (const k of Object.keys(it)) {
        fieldsChecked++;
        if (!ITEM_KEYS.has(k)) {
          loss({ fieldPath: `items[].${k}`, reasonCode: "IMPORT_DROPPED_FIELD",
            reason: `Bidang ekstra "${k}" pada item "${id}" dibuang impor tanpa jejak; adapter mencatatnya.`,
            equivalenceImpact: "warning-only", affectedItemIds: [id] });
        }
      }
      const name = str(it.name);
      if (isNonTaxable(name)) {
        warn({ code: "TOKEN_NONPPN_RELOCATED", fieldPath: "items[].name", itemId: id, before: name,
          after: "name (tetap pada salinan JSON); [NONPPN] di source = gate L21",
          message: "Token NONPPN utuh pada uraian mengeluarkan item dari DPP. Pada salinan JSON token tetap di name agar summarize TS setara; relokasi ke [NONPPN] pada source R17 menunggu L21 — makna berubah di batas B (K2)." });
      } else if (name.includes("NONPPN")) {
        warn({ code: "OTHER", fieldPath: "items[].name", itemId: id, before: name,
          message: "Uraian memuat NONPPN yang menempel huruf/angka sehingga TIDAK dikenali regex Next; ditandai apa adanya, tidak diperbaiki diam-diam." });
      }
      if (str(it.source).includes("[NONPPN]")) {
        warn({ code: "MEANING_CHANGED_K2", fieldPath: "items[].source", itemId: id, before: str(it.source),
          message: "Token [NONPPN] kanonis pada source tidak dibaca summarize jalur lama (hanya token di name); kedua bentuk diukur apa adanya, jangan disatukan diam-diam." });
      }
      if (typeof it.priceExpr === "string") {
        warn({ code: "EXPR_STORED_AS_TEXT", fieldPath: "items[].priceExpr", itemId: id, before: it.priceExpr,
          message: "priceExpr disimpan sebagai teks; nilai presisi adalah price numerik (tanpa price, harga terhitung 0)." });
      }
      if (typeof it.qtyExpr === "string") {
        warn({ code: "EXPR_STORED_AS_TEXT", fieldPath: "items[].qtyExpr", itemId: id, before: it.qtyExpr,
          message: "qtyExpr disimpan sebagai teks; nilai presisi adalah qty numerik (tanpa qty, volume 0 bila tanpa rincian)." });
      }
      if (Array.isArray(it.vol)) {
        if (it.vol.length && finiteNum(it.qty) !== undefined) {
          warn({ code: "MEANING_CHANGED_K5", fieldPath: "items[].vol", itemId: id, before: "vol + qty keduanya terisi",
            after: `vol menang (volume rincian)`,
            message: "Volume item adalah rincian ATAU langsung, bukan jumlah keduanya (K5): qty tidak terpakai selama vol ada." });
        }
        let validRows = 0;
        it.vol.forEach((vr, j) => {
          fieldsChecked++;
          if (!isObj(vr)) {
            loss({ fieldPath: "items[].vol[]", reasonCode: "IMPORT_DROPPED_FIELD",
              reason: `Baris vol ke-${j + 1} item "${id}" bukan objek; dibuang impor.`,
              equivalenceImpact: "numeric-claim-excluded", affectedItemIds: [id] });
            return;
          }
          if (!VALID_KINDS.has(str(vr.kind))) {
            loss({ fieldPath: "items[].vol[].kind", reasonCode: "IMPORT_DROPPED_FIELD",
              reason: `Baris vol ke-${j + 1} item "${id}" ber-kind "${str(vr.kind)}" tidak sah; validateImported membuangnya TANPA warning — adapter yang mencatat.`,
              equivalenceImpact: "numeric-claim-excluded", affectedItemIds: [id] });
            return;
          }
          validRows++;
          if (!str(vr.id)) {
            warn({ code: "ID_REGENERATED", fieldPath: "items[].vol[].id", itemId: id,
              message: "Baris vol tanpa id; impor mengganti id acak — uji kesetaraan tidak menuntut id baris vol ini." });
          }
          if ("src" in vr && vr.src !== "bim") {
            loss({ fieldPath: "items[].vol[].src", reasonCode: "IMPORT_DROPPED_FIELD",
              reason: `Nilai src selain "bim" pada baris vol item "${id}" dibuang impor.`,
              equivalenceImpact: "warning-only", affectedItemIds: [id] });
          } else if (vr.src === "bim") {
            warn({ code: "VOLUME_SOURCE_CHANGED", fieldPath: "items[].vol[].src", itemId: id, before: "src=bim",
              message: "Baris volume sumber BIM dipertahankan apa adanya pada salinan JSON; asal-usul baris yang diedit manual berubah makna resmi di jalur lain (gate L21 untuk readings)." });
          }
        });
        if (validRows > 0) {
          loss({ fieldPath: "items[].vol[].kind", reasonCode: "ROUNDTRIP_FORMULA_LOST",
            reason: `Jenis rumus per baris vol item "${id}" tidak round-trip ke .tre3; hanya nilai volRowValue + teks ket yang terbawa (gate L21).`,
            equivalenceImpact: "numeric-claim-excluded", affectedItemIds: [id], affectedCount: validRows, preservedAsText: true });
        }
      }
      if ("measure" in it && !(isObj(it.el))) {
        loss({ fieldPath: "items[].measure", reasonCode: "IMPORT_DROPPED_FIELD",
          reason: `Item "${id}" ber-measure tanpa objek el; impor membuang measure secara diam-diam — adapter mencatat sebelum bukti hilang.`,
          equivalenceImpact: "warning-only", affectedItemIds: [id] });
      }
      if (isObj(it.el) && !str(it.el.cat)) {
        loss({ fieldPath: "items[].el.cat", reasonCode: "IMPORT_DROPPED_FIELD",
          reason: `Filter el item "${id}" tanpa cat; impor membuang objek el (measure tetap hanya bila objek el ada).`,
          equivalenceImpact: "warning-only", affectedItemIds: [id] });
      }
    });
  }
  return { losses, warnings, fieldsChecked };
}

/** Petakan warnings string validateImported ke struktur; duplikat temuan pre-scan tidak didobel. */
function mapValidateWarnings(strings: string[], existing: WarnDraft[]): WarnDraft[] {
  const out: WarnDraft[] = [];
  for (const s of strings) {
    let code: WarningCode = "OTHER";
    if (/ID ganda/.test(s)) code = "ID_DUPLICATE_RENAMED";
    else if (/tingkat|level/i.test(s)) code = "LEVEL_CLAMPED";
    if ((code === "ID_DUPLICATE_RENAMED" || code === "LEVEL_CLAMPED") && existing.some((w) => w.code === code)) continue;
    out.push({ code, fieldPath: "items[]", message: s });
  }
  return out;
}

// ---- Laporan kesetaraan (mesin ukur: compute/summarize yang sama untuk asal & hasil) ----
const moneyPair = (asal: number, hasil: number): MoneyPair => {
  const selisihAbs = Math.abs(asal - hasil);
  return { asal, hasil, selisihAbs, setara: selisihAbs <= N4_TOLERANCE_RUPIAH };
};
const coefSignature = (p: Project, it: WorkItem): string | null => {
  if (!it.ahsp) return null;
  const a = ahspByCode(p, it.ahsp);
  if (!a) return `(ahsp ${it.ahsp} tidak ditemukan)`;
  return a.comps.map(([rid, c]) => `${rid}:${c}`).join(",");
};
const sourceSignature = (it: WorkItem): string =>
  it.source ?? (isNonTaxable(it.name) ? "name:NONPPN" : "");

function buildPerItem(asal: Project, hasil: Project): PerItemEquivalence[] {
  const ca = compute(asal);
  const ch = compute(hasil);
  const byIdHasil = new Map(hasil.items.filter((i) => i.type === "item").map((i) => [i.id, i]));
  const out: PerItemEquivalence[] = [];
  for (const it of asal.items) {
    if (it.type !== "item") continue;
    const ra = ca.byId.get(it.id);
    const hit = byIdHasil.get(it.id);
    const rh = hit ? ch.byId.get(hit.id) : undefined;
    const base = {
      itemId: it.id,
      volumeAsal: ra?.volume ?? 0, volumeHasil: rh?.volume ?? 0,
      hspAsal: ra?.price ?? 0, hspHasil: rh?.price ?? 0,
      jumlahAsal: ra?.total ?? 0, jumlahHasil: rh?.total ?? 0,
      satuanAsal: it.unit ?? "", satuanHasil: hit?.unit ?? "",
      koefisienAsal: coefSignature(asal, it), koefisienHasil: hit ? coefSignature(hasil, hit) : null,
      sumberAsal: sourceSignature(it), sumberHasil: hit ? sourceSignature(hit) : "",
    };
    if (!hit || !rh) {
      out.push({ ...base, status: "HILANG", selisihVolumeAbs: Math.abs(base.volumeAsal), selisihHspAbs: Math.abs(base.hspAsal),
        selisihJumlahAbs: Math.abs(base.jumlahAsal), setara: false });
      continue;
    }
    const selisihVolumeAbs = Math.abs(base.volumeAsal - base.volumeHasil);
    const selisihHspAbs = Math.abs(base.hspAsal - base.hspHasil);
    const selisihJumlahAbs = Math.abs(base.jumlahAsal - base.jumlahHasil);
    const sameMeta = base.satuanAsal === base.satuanHasil && base.koefisienAsal === base.koefisienHasil && base.sumberAsal === base.sumberHasil;
    const status = selisihVolumeAbs === 0 && selisihHspAbs <= N4_TOLERANCE_RUPIAH && selisihJumlahAbs <= N4_TOLERANCE_RUPIAH && sameMeta
      ? "SETARA" : "BERBEDA";
    out.push({ ...base, status, selisihVolumeAbs, selisihHspAbs, selisihJumlahAbs, setara: status === "SETARA" });
  }
  for (const it of hasil.items) {
    if (it.type !== "item" || asal.items.some((a) => a.id === it.id)) continue;
    const rh = ch.byId.get(it.id);
    out.push({
      itemId: it.id, status: "BARU",
      volumeAsal: 0, volumeHasil: rh?.volume ?? 0, selisihVolumeAbs: Math.abs(rh?.volume ?? 0),
      hspAsal: 0, hspHasil: rh?.price ?? 0, selisihHspAbs: Math.abs(rh?.price ?? 0),
      jumlahAsal: 0, jumlahHasil: rh?.total ?? 0, selisihJumlahAbs: Math.abs(rh?.total ?? 0),
      satuanAsal: "", satuanHasil: it.unit ?? "",
      koefisienAsal: null, koefisienHasil: coefSignature(hasil, it),
      sumberAsal: "", sumberHasil: sourceSignature(it), setara: false,
    });
  }
  return out;
}

function totalsOf(asal: Project, hasil: Project) {
  const sa: Summary = summarize(asal);
  const sh: Summary = summarize(hasil);
  return {
    a: moneyPair(sa.a, sh.a), x: moneyPair(sa.x, sh.x), dpp: moneyPair(sa.dpp, sh.dpp),
    ppnRate: sa.ppnRate, pajak: moneyPair(sa.pajak, sh.pajak),
    totalAkhir: moneyPair(sa.totalAkhir, sh.totalAkhir), bulat: moneyPair(sa.bulat, sh.bulat),
    pembulatan: moneyPair(sa.pembulatan, sh.pembulatan), rap: moneyPair(sa.rap, sh.rap),
    taxableItems: sa.taxableItems, nonTaxItems: sa.nonTaxItems,
  };
}

const zeroPair = (): MoneyPair => ({ asal: 0, hasil: 0, selisihAbs: 0, setara: true });
function zeroTotals() {
  return { a: zeroPair(), x: zeroPair(), dpp: zeroPair(), ppnRate: 0, pajak: zeroPair(),
    totalAkhir: zeroPair(), bulat: zeroPair(), pembulatan: zeroPair(), rap: zeroPair(), taxableItems: 0, nonTaxItems: 0 };
}

function deriveExcluded(losses: LossDraft[]): ExcludedDimension[] {
  const set = new Set<ExcludedDimension>();
  for (const l of losses) {
    if (l.reasonCode === "ROUNDTRIP_FORMULA_LOST") { set.add("volume-formula-roundtrip"); set.add("formula-per-jenis"); }
    if (l.fieldPath.startsWith("schedule.")) set.add("schedule-cpm");
    if (l.fieldPath.startsWith("commercial.")) set.add("commercial-register");
    if (l.fieldPath.startsWith("bim.snapshot")) set.add("bim-snapshot");
    if (l.reasonCode === "GEOMETRY_NOT_STORED") set.add("geometry-edges");
    if (l.reasonCode === "LAYOUT_NOT_MIGRATED") set.add("layout");
  }
  return [...set];
}

export interface BuildArgs {
  scenarioId: string;
  sourceRef: FileRef;
  targetRef: FileRef;
  sourceShaBefore: string;
  sourceShaAfter: string;
  generatedAt: string;
  pre: PreScan;
  asal?: Project;
  hasil?: Project;
  extraWarnings?: WarnDraft[];
  rollback: RollbackInfo;
  notes?: string[];
}

export function buildReports(a: BuildArgs): { equivalenceReport: EquivalenceReport; lossReport: LossReportDoc } {
  const failed = a.rollback.triggered;
  const warnings = [...a.pre.warnings, ...(a.extraWarnings ?? [])];
  const lossEntries: LossEntry[] = a.pre.losses.map((l, i) => ({
    id: `LOSS-${i + 1}`, fieldPath: l.fieldPath, origin: "next", reasonCode: l.reasonCode,
    reason: l.reason, equivalenceImpact: l.equivalenceImpact,
    ...(l.affectedItemIds ? { affectedItemIds: l.affectedItemIds } : {}),
    ...(l.affectedCount !== undefined ? { affectedCount: l.affectedCount } : {}),
    ...(l.preservedAsText !== undefined ? { preservedAsText: l.preservedAsText } : {}),
  }));
  const warnEntries: WarningEntry[] = warnings.map((w, i) => ({
    id: `WARN-${i + 1}`, code: w.code, fieldPath: w.fieldPath, message: w.message,
    ...(w.itemId !== undefined ? { itemId: w.itemId } : {}),
    ...(w.before !== undefined ? { before: w.before } : {}),
    ...(w.after !== undefined ? { after: w.after } : {}),
  }));
  const excluded = deriveExcluded(a.pre.losses);
  const reportTag = sha256Text(`${a.sourceRef.sha256}|${a.targetRef.sha256}|${a.scenarioId}`).slice(0, 12);
  const lossReport: LossReportDoc = {
    schemaVersion: 1,
    reportId: `N4-LOSS-${reportTag}`,
    generatedAt: a.generatedAt,
    direction: DIRECTION,
    source: a.sourceRef,
    target: a.targetRef,
    status: failed ? "GAGAL" : lossEntries.length ? "PARSIAL" : "LENGKAP",
    ...(lossEntries.length && !failed ? { partialReason: "Ada bidang tercatat hilang/berubah makna (lossReport); bidang terpetakan tetap dibandingkan." } : {}),
    lossReport: lossEntries,
    warnings: warnEntries,
    summary: {
      fieldsChecked: a.pre.fieldsChecked,
      mappedCount: Math.max(0, a.pre.fieldsChecked - lossEntries.length),
      lossCount: lossEntries.length,
      warningCount: warnEntries.length,
    },
    rollback: a.rollback,
    equivalenceReportRef: `N4-EQ-${reportTag}`,
  };

  let perItem: PerItemEquivalence[] = [];
  let totals = zeroTotals();
  let counts = { itemCountAsal: 0, itemCountHasil: 0, matchedCount: 0, missingCount: 0, extraCount: 0 };
  if (a.asal && a.hasil && !failed) {
    perItem = buildPerItem(a.asal, a.hasil);
    totals = totalsOf(a.asal, a.hasil);
    counts = {
      itemCountAsal: a.asal.items.filter((i) => i.type === "item").length,
      itemCountHasil: a.hasil.items.filter((i) => i.type === "item").length,
      matchedCount: perItem.filter((p) => p.status === "SETARA" || p.status === "BERBEDA").length,
      missingCount: perItem.filter((p) => p.status === "HILANG").length,
      extraCount: perItem.filter((p) => p.status === "BARU").length,
    };
  }
  const moneyOk = Object.values(totals).filter((v) => v && typeof v === "object" && "selisihAbs" in v)
    .every((v) => (v as MoneyPair).setara);
  const itemsOk = perItem.every((p) => p.status === "SETARA");
  const verdict: EquivalenceReport["verdict"] = failed
    ? "GAGAL_ROLLBACK"
    : !moneyOk || !itemsOk
      ? "TIDAK_SETARA"
      : excluded.length
        ? "PARSIAL_TIDAK_DIKLAIM_SETARA"
        : "SETARA";

  const equivalenceReport: EquivalenceReport = {
    schemaVersion: 1,
    reportId: `N4-EQ-${reportTag}`,
    generatedAt: a.generatedAt,
    scenarioId: /^N4-T(0[1-9]|10)$/.test(a.scenarioId) ? a.scenarioId : "N4-T01",
    direction: DIRECTION,
    toleranceRupiah: N4_TOLERANCE_RUPIAH,
    source: a.sourceRef,
    target: a.targetRef,
    counts,
    totals,
    perItem,
    verdict,
    claims: {
      numericEqualityClaimedForMappedFields: verdict === "SETARA" || verdict === "PARSIAL_TIDAK_DIKLAIM_SETARA",
      excludedDimensions: excluded,
    },
    lossReportRef: lossReport.reportId,
    warningsCount: warnEntries.length,
    sourceIntegrity: {
      sourceSha256Before: a.sourceShaBefore,
      sourceSha256After: a.sourceShaAfter,
      sourceUnchanged: a.sourceShaBefore === a.sourceShaAfter,
    },
    notes: a.notes ?? [
      "Leg .tre3 dua-arah penuh menunggu L21; laporan ini hanya cermin salinan JSON->JSON (batas A).",
      "Kesetaraan diukur mesin yang sama (validateImported -> serializeProjectPayload -> validateImported -> compute/summarize); id proyek selalu baru pada impor.",
    ],
  };
  return { equivalenceReport, lossReport };
}

function schemaOfParsed(raw: unknown): string | undefined {
  if (!isObj(raw)) return undefined;
  const s = finiteNum(raw.schema) ?? (isObj(raw.project) ? finiteNum(raw.project.schema) : undefined);
  return s !== undefined ? String(s) : undefined;
}

// ---- API utama ----
export function convertNextJsonCopy(sourceText: string, opts: ConvertOpts = {}): ConvertResult {
  const generatedAt = opts.generatedAt ?? new Date().toISOString();
  const scenarioId = opts.scenarioId ?? "N4-T01";
  const sourceSha = sha256Text(sourceText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(sourceText);
  } catch {
    const rollback: RollbackInfo = { triggered: true, reason: "Berkas bukan JSON yang valid — konversi dibatalkan (rollback), tidak ada salinan ditulis",
      sourceSha256Before: sourceSha, sourceSha256After: sha256Text(sourceText), sourceUnchanged: true, partialCopyDisposition: "tidak-ada" };
    const built = buildReports({
      scenarioId, generatedAt, sourceShaBefore: sourceSha, sourceShaAfter: rollback.sourceSha256After,
      sourceRef: { kind: "next-json", fileName: opts.sourceFileName ?? "asal.json", pathRole: "source-copy", sha256: sourceSha },
      targetRef: { kind: "json-copy-tmp", fileName: opts.targetFileName ?? "hasil.json", pathRole: "target-new-file", sha256: sha256Text(""), existedBefore: false },
      pre: { losses: [], warnings: [], fieldsChecked: 0 }, rollback,
    });
    return { ok: false, error: "Berkas bukan JSON yang valid — tidak ada yang dikonversi", ...built, rollback };
  }

  const pre = prescan(parsed);
  const v1 = validateImported(parsed);
  if (typeof v1 === "string") {
    const rollback: RollbackInfo = { triggered: true, reason: v1,
      sourceSha256Before: sourceSha, sourceSha256After: sha256Text(sourceText), sourceUnchanged: true, partialCopyDisposition: "tidak-ada" };
    const built = buildReports({
      scenarioId, generatedAt, sourceShaBefore: sourceSha, sourceShaAfter: rollback.sourceSha256After,
      sourceRef: { kind: "next-json", fileName: opts.sourceFileName ?? "asal.json", pathRole: "source-copy", sha256: sourceSha, schemaOrRevision: schemaOfParsed(parsed) },
      targetRef: { kind: "json-copy-tmp", fileName: opts.targetFileName ?? "hasil.json", pathRole: "target-new-file", sha256: sha256Text(""), existedBefore: false },
      pre, rollback,
    });
    return { ok: false, error: v1, ...built, rollback };
  }

  const targetText = serializeProjectPayload(v1.project);
  const v2 = validateImported(JSON.parse(targetText));
  if (typeof v2 === "string") {
    const rollback: RollbackInfo = { triggered: true, reason: `Salinan hasil gagal validasi ulang: ${v2}`,
      sourceSha256Before: sourceSha, sourceSha256After: sha256Text(sourceText), sourceUnchanged: true, partialCopyDisposition: "tidak-ada" };
    const built = buildReports({
      scenarioId, generatedAt, sourceShaBefore: sourceSha, sourceShaAfter: rollback.sourceSha256After,
      sourceRef: { kind: "next-json", fileName: opts.sourceFileName ?? "asal.json", pathRole: "source-copy", sha256: sourceSha, schemaOrRevision: schemaOfParsed(parsed) },
      targetRef: { kind: "json-copy-tmp", fileName: opts.targetFileName ?? "hasil.json", pathRole: "target-new-file", sha256: sha256Text(targetText), existedBefore: false },
      pre, rollback,
    });
    return { ok: false, error: rollback.reason, ...built, rollback };
  }

  const extra = mapValidateWarnings(v1.warnings, pre.warnings);
  const rollback: RollbackInfo = { triggered: false,
    sourceSha256Before: sourceSha, sourceSha256After: sha256Text(sourceText), sourceUnchanged: true, partialCopyDisposition: "tidak-ada" };
  const built = buildReports({
    scenarioId, generatedAt, sourceShaBefore: sourceSha, sourceShaAfter: rollback.sourceSha256After,
    sourceRef: { kind: "next-json", fileName: opts.sourceFileName ?? "asal.json", pathRole: "source-copy", sha256: sourceSha, schemaOrRevision: schemaOfParsed(parsed) },
    targetRef: { kind: "json-copy-tmp", fileName: opts.targetFileName ?? "hasil.json", pathRole: "target-new-file", sha256: sha256Text(targetText), existedBefore: false },
    pre, asal: v1.project, hasil: v2.project, extraWarnings: extra, rollback,
  });
  return { ok: true, project: v2.project, targetText, ...built, rollback };
}

/** Buka-baca-saja: parse + validateImported + compute/summarize. Tanpa simpan, tanpa store, tanpa versi baru. */
export function openNextJsonReadOnly(sourceText: string): {
  ok: boolean; error?: string; project?: Project; computed?: ReturnType<typeof compute>;
  summary?: Summary; sha256: string; warnings: string[];
} {
  const hash = sha256Text(sourceText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(sourceText);
  } catch {
    return { ok: false, error: "Berkas bukan JSON yang valid", sha256: hash, warnings: [] };
  }
  const v = validateImported(parsed);
  if (typeof v === "string") return { ok: false, error: v, sha256: hash, warnings: [] };
  return { ok: true, project: v.project, computed: compute(v.project), summary: summarize(v.project), sha256: hash, warnings: v.warnings };
}
