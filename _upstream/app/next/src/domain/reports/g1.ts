// Builder laporan kelompok G1 Dokumen60 (ID 01–14). Satu sumber data: compute()/summarize() +
// fungsi domain yang ada. Sel turunan memakai scl/pcell/dcell/pctcell dari contract.ts.
// Input wajib hilang -> blockers + petunjuk (tahan final), tidak mengarang angka.
import { ahspCalc, ohpPct, projectResources, snapshotPriceOf } from "@/domain/compute";
import type { Computed, Summary } from "@/domain/compute";
import { bacaAlatSmkk, ringkasAlat, ringkasSmkk } from "@/domain/alatSmkk";
import type { AlatRingkas } from "@/domain/alatSmkk";
import type { Project, Resource } from "@/domain/types";
import { canonicalAnalysisForCode } from "@/domain/n3canonical";
import {
  buildVolumeDoc,
  flattenVolumeDoc,
  reconcileWithRab,
  volumeDocCellsFor,
} from "@/domain/volumeP7";
import type { VolumeDocColumn, VolumeDocModel, VolumeDocOptions, VolumeDocRow } from "@/domain/volumeP7";
import { AHSP_MAP, PRICE_BOOKS, priceBook } from "@/data/master";
import { effectiveRounding } from "@/domain/nextRequest";
import {
  canonDirectAmount,
  canonDirectUnit,
  canonFactor,
  canonGroupAmount,
  canonItemAmount,
  canonItemPrice,
  doc,
  fadd,
  fpct,
  fsub,
  heldSection,
  itemRows,
  pctsum,
  scl,
  pcell,
  sumidx,
  vadd,
  vpct,
  vsub,
} from "./contract";
import type { Cell, Column, FCell, ReportBuilder, ReportCtx, Section } from "./contract";

const col = (label: string, kind: Column["kind"], unit?: string): Column => ({ label, kind, ...(unit ? { unit } : {}) });
/** Persen tampil tanpa artefak floating point (15, bukan 14.999999999999991); tarif hitung tidak diubah. */
const pctLabel = (v: number): string => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v).toLocaleString("id-ID");
const errBlockers = (c: Computed): string[] => c.issues.filter((i) => i.sev === "error").map((i) => `${i.id}: ${i.msg}`);
const signRoleOf = (p: Project): string | undefined => (p.info.pemilik?.trim() ? p.info.pemilik : undefined);
const padFoot = (label: string, value: Cell, amtCol: number, nCols: number): Cell[] => {
  const r: Cell[] = Array.from({ length: nCols }, () => "");
  r[0] = label;
  r[amtCol] = value;
  return r;
};
type RoundMode = "nearest" | "down" | "none";
interface RoundEffect {
  /** Total akhir resmi sesudah pembulatan proyek — satu nilai untuk footer, terbilang, PDF, dan cache XLSX. */
  bulat: number;
  /** Selisih resmi (bulat − dasar sebelum pembulatan), ditampilkan terpisah; 0 pada mode tanpa pembulatan. */
  pembulatan: number;
  /** Dasar sebelum pembulatan (totalAkhir = A + PPN), tidak pernah diubah oleh pembulatan. */
  totalAkhir: number;
  multiple: number;
  mode: RoundMode;
  blockers: string[];
  label: string;
}

/** Unit terdekat dengan titik tengah tepat menjauhi nol (aturan Excel ROUND/Rust, bukan Math.round untuk negatif). */
const halfAwayUnits = (q: number): number => (q >= 0 ? Math.floor(q + 0.5) : Math.ceil(q - 0.5));

/**
 * Turunkan total resmi dari dasar sebelum pembulatan sesuai kebijakan proyek:
 * DTO kanonis bila ada (sudah lewat effectiveRounding di nextRequest), selain itu
 * info proyek langsung. summarize() legacy mengabaikan setelan ini (selalu floor
 * Rp1.000), jadi sum.bulat tidak lagi dipercaya pada jalur legacy — totalAkhir dari
 * summarize yang dipakai sebagai dasar, lalu dibulatkan di sini sekali di total
 * akhir (tidak per baris, tidak menimpa PPN/dasar). Kelipatan tidak sah tidak
 * ditebak: final ditahan dan cache legacy dipertahankan apa adanya.
 */
function roundEffectOf(ctx: ReportCtx): RoundEffect {
  const src = ctx.canon?.request
    ? { rounding: ctx.canon.request.project.rounding, roundDown: ctx.canon.request.project.roundDown }
    : { rounding: ctx.p.info.rounding, roundDown: ctx.p.info.roundDown };
  const eff = effectiveRounding(src);
  const total = ctx.sum.totalAkhir;
  if (!Number.isFinite(eff.multiple) || eff.multiple < 0) {
    return {
      bulat: ctx.sum.bulat,
      pembulatan: ctx.sum.pembulatan,
      totalAkhir: total,
      multiple: 1000,
      mode: "down",
      blockers: [`Pengaturan kelipatan pembulatan proyek tidak sah (${String(src.rounding)}) — tentukan kelipatan pembulatan secara eksplisit pada proyek; final ditahan dan tidak ada kelipatan baru yang ditebak.`],
      label: "kelipatan tidak sah (final ditahan)",
    };
  }
  if (eff.multiple === 0) {
    return { bulat: total, pembulatan: 0, totalAkhir: total, multiple: 0, mode: "none", blockers: [], label: "tanpa pembulatan (kelipatan 0)" };
  }
  const mode: RoundMode = eff.roundDown ? "down" : "nearest";
  const bulat = (mode === "down" ? Math.floor(total / eff.multiple) : halfAwayUnits(total / eff.multiple)) * eff.multiple;
  const asal = eff.multipleExplicit || eff.roundDownExplicit ? "setelan proyek" : "default paritas proyek";
  const label = `${mode === "down" ? "ke bawah" : "terdekat (titik tengah menjauhi nol)"} kelipatan Rp${eff.multiple.toLocaleString("id-ID")} (${asal})`;
  return { bulat, pembulatan: bulat - total, totalAkhir: total, multiple: eff.multiple, mode, blockers: [], label };
}

const roundTrace = (eff: RoundEffect): string =>
  `Pembulatan resmi atas total akhir: dasar sebelum pembulatan Rp${eff.totalAkhir.toLocaleString("id-ID")} dibulatkan menjadi Rp${eff.bulat.toLocaleString("id-ID")} (${eff.label}); selisih pembulatan Rp${eff.pembulatan.toLocaleString("id-ID")} ditampilkan terpisah pada baris koreksi/selisih — pembulatan hanya pada total akhir, bukan per baris.`;

/** Sel bulat footer (fround) / baris data (vround) dengan kebijakan eksplisit pada bentuk formula
 *  agar emitter XLSX menghitung ulang tepat dengan kelipatan+arah yang sama dengan cache `v`. */
const froundCell = (eff: RoundEffect, col: number, footIdx: number): FCell => ({ v: eff.bulat, f: `fround:${col}:${footIdx}:${eff.multiple}:${eff.mode}` });
const vroundCell = (eff: RoundEffect, col: number, rowIdx: number): FCell => ({ v: eff.bulat, f: `vround:${col}:${rowIdx}:${eff.multiple}:${eff.mode}` });

/** Footer summarize 7 baris (pola laporan RAB lama laporan.tsx:100-129).
 *  aCell dari pemanggil (populasi murni: scl utk BoQ / sumidx baris level-0 utk RAB);
 *  X polos dari summarize (subhimpunan NONPPN tak terpetakan ke sel baris); sisanya formula antar-foot.
 *  Baris Total akhir adalah dasar sebelum pembulatan; Dibulatkan/Pembulatan dari roundEffectOf. */
const foot7 = (sum: Summary, amtCol: number, nCols: number, aCell: Cell, eff: RoundEffect): Cell[][] => [
  padFoot("Jumlah (sebelum pajak)", aCell, amtCol, nCols),
  padFoot("Pekerjaan tidak dikenakan pajak (NONPPN)", sum.x, amtCol, nCols),
  padFoot("Dasar pengenaan pajak (A − NONPPN)", fsub(sum.dpp, amtCol, 0, 1), amtCol, nCols),
  padFoot(`PPN ${sum.ppnRate}%`, fpct(sum.pajak, amtCol, 2, sum.ppnRate), amtCol, nCols),
  padFoot("Total akhir", fadd(sum.totalAkhir, amtCol, 0, 3), amtCol, nCols),
  padFoot("Dibulatkan", froundCell(eff, amtCol, 4), amtCol, nCols),
  padFoot("Pembulatan (koreksi)", fsub(eff.pembulatan, amtCol, 5, 4), amtCol, nCols),
];
const EMPTY_MSG = "Belum ada pekerjaan (item) pada proyek — isi pekerjaan pada RAB terlebih dahulu; laporan ditahan, bukan templat kosong.";

// ---------- 01 RAB ----------
const rab: ReportBuilder = (ctx) => {
  const { p, c, sum } = ctx;
  const eff = roundEffectOf(ctx);
  if (c.nItems === 0) {
    return doc(ctx, "01", "RAB", "Perencanaan",
      "Rencana Anggaran Biaya lengkap per baris pekerjaan beserta rekap pajak dan pembulatan.",
      [heldSection("RAB", EMPTY_MSG)],
      { blockers: [EMPTY_MSG, ...eff.blockers], traces: ["Sumber: compute() (c.rows) + summarize() (sum.a/x/dpp/pajak/totalAkhir); total resmi dibulatkan dari totalAkhir sesuai setelan pembulatan proyek."], signRole: signRoleOf(p) });
  }
  const AMT = 5;
  const rows: Cell[][] = c.rows.map((r, gi) => {
    if (r.type === "item") return [r.no, r.name, r.unit, r.volume, canonItemPrice(ctx, r), pcell(canonItemAmount(ctx, r), 3, 4)];
    const idxs: number[] = [];
    for (let j = gi + 1; j < c.rows.length && c.rows[j].level > r.level; j++) if (c.rows[j].type === "item") idxs.push(j);
    return [r.no, r.name, r.unit, "", "", sumidx(canonGroupAmount(ctx, r), AMT, idxs)];
  });
  const topIdx = c.rows.flatMap((r, i) => (r.level === 0 ? [i] : []));
  const topSum = c.rows.filter((r) => r.level === 0).reduce((s, r) => s + canonGroupAmount(ctx, r), 0);
  // Populasi kolom Jumlah = baris item. Baris level-0 (bab) menutup item keturunannya;
  // proyek flat tanpa bab (item level > 0 tanpa induk) tidak punya baris level-0 sehingga
  // sumidx kosong menulis footer A = 0 padahal total nonzero. Bila tidak semua item tertutup,
  // jumlahkan indeks item langsung (tanpa baris bab -> tidak ada dobel hitung).
  const itemIdx = c.rows.flatMap((r, i) => (r.type === "item" ? [i] : []));
  const coveredByTop = c.rows.every((r) => {
    if (r.type !== "item" || r.level === 0) return true;
    let cur = r.parent ? c.byId.get(r.parent) : undefined;
    while (cur) {
      if (cur.level === 0) return true;
      cur = cur.parent ? c.byId.get(cur.parent) : undefined;
    }
    return false;
  });
  const totalIdx = coveredByTop ? topIdx : itemIdx;
  const totalSum = coveredByTop ? topSum : c.rows.filter((r) => r.type === "item").reduce((s, r) => s + canonItemAmount(ctx, r), 0);
  return doc(ctx, "01", "RAB", "Perencanaan",
    "Rencana Anggaran Biaya lengkap per baris pekerjaan beserta rekap pajak dan pembulatan.",
    [{
      title: "Rencana Anggaran Biaya",
      columns: [col("No", "text"), col("Uraian Pekerjaan", "text"), col("Sat", "text"), col("Volume", "num"), col("Harga Satuan (Rp)", "money"), col("Jumlah Harga (Rp)", "money")],
      rows,
      foot: foot7(sum, AMT, 6, sumidx(totalSum, AMT, totalIdx), eff),
    }],
    {
      blockers: [...errBlockers(c), ...eff.blockers],
      traces: ["Baris dari compute() c.rows apa adanya (bab+sub bab+item); jumlah item = volume × harga satuan (pcell prod:3,4); jumlah bab = SUM baris item keturunannya (sumidx), footer A = SUM baris level-0 (atau baris item bila proyek flat tanpa bab). Footer 7 baris dari summarize(); baris Dibulatkan/Pembulatan dari dasar sebelum pembulatan sesuai setelan proyek.", roundTrace(eff)],
      terbilang: eff.bulat,
      signRole: signRoleOf(p),
    });
};

// ---------- 02 Rekap RAB ----------
const rekapRab: ReportBuilder = (ctx) => {
  const { p, c, sum } = ctx;
  const eff = roundEffectOf(ctx);
  // Tingkat atas = parent null, bukan hanya level 0: proyek flat tanpa bab (item level > 0
  // tanpa induk) tetap direkap dan tidak ditahan palsu sebagai "belum ada pekerjaan".
  const chapters = c.rows.filter((r) => r.parent === null);
  if (c.nItems === 0) {
    return doc(ctx, "02", "Rekap RAB", "Perencanaan",
      "Rekap jumlah dan bobot tiap bab level-0.",
      [heldSection("Rekap RAB", EMPTY_MSG)],
      { blockers: [EMPTY_MSG, ...eff.blockers], traces: ["Sumber: baris tingkat atas c.rows (parent null) + summarize()."], signRole: signRoleOf(p) });
  }
  const AMT = 2;
  const rows: Cell[][] = chapters.map((r) => {
    const amt = canonGroupAmount(ctx, r);
    const bobot = sum.a > 0 ? (amt / sum.a) * 100 : null;
    return [r.type === "group" ? r.no : "—", r.name, amt, pctsum(bobot, AMT)];
  });
  const foot: Cell[][] = [
    padFoot("A. Jumlah (sebelum pajak)", scl(sum.a, AMT), AMT, 4),
    padFoot("B. Dasar pengenaan pajak", sum.dpp, AMT, 4),
    padFoot(`C. PPN ${sum.ppnRate}%`, fpct(sum.pajak, AMT, 1, sum.ppnRate), AMT, 4),
    padFoot("D. Total akhir (sebelum pembulatan)", fadd(sum.totalAkhir, AMT, 0, 2), AMT, 4),
    padFoot("E. Dibulatkan", froundCell(eff, AMT, 3), AMT, 4),
    padFoot("F. Pembulatan (selisih)", fsub(eff.pembulatan, AMT, 4, 3), AMT, 4),
  ];
  return doc(ctx, "02", "Rekap RAB", "Perencanaan",
    "Rekap jumlah dan bobot tiap bab level-0.",
    [{
      title: "Rekapitulasi per bab",
      columns: [col("No", "text"), col("Uraian Pekerjaan", "text"), col("Jumlah Harga (Rp)", "money"), col("Bobot (%)", "pct")],
      rows,
      foot,
    }],
    {
      blockers: [...errBlockers(c), ...eff.blockers],
      traces: [`Bab/baris tingkat atas dari c.rows (parent null, termasuk proyek flat tanpa bab); bobot = jumlah baris / summarize().a × 100 (pctsum kolom Jumlah terhadap total kolom Jumlah/footer A). Footer A–F: D adalah dasar sebelum pembulatan, E total resmi sesudah pembulatan proyek, F selisihnya.`, roundTrace(eff)],
      terbilang: eff.bulat,
      signRole: signRoleOf(p),
    });
};

// ---------- 03 BoQ ----------
const boq: ReportBuilder = (ctx) => {
  const { p, c, sum } = ctx;
  const eff = roundEffectOf(ctx);
  const items = itemRows(c);
  if (items.length === 0) {
    return doc(ctx, "03", "BoQ", "Perencanaan",
      "Daftar kuantitas pekerjaan (item saja tanpa baris bab) dengan harga satuan dan jumlah.",
      [heldSection("BoQ", EMPTY_MSG)],
      { blockers: [EMPTY_MSG, ...eff.blockers], traces: ["Sumber: itemRows(c) + summarize()."], signRole: signRoleOf(p) });
  }
  const AMT = 6;
  const rows: Cell[][] = items.map((r) => [r.path, r.ahsp || "—", r.name, r.unit, r.volume, canonItemPrice(ctx, r), pcell(canonItemAmount(ctx, r), 4, 5)]);
  return doc(ctx, "03", "BoQ", "Perencanaan",
    "Daftar kuantitas pekerjaan (item saja tanpa baris bab) dengan harga satuan dan jumlah.",
    [{
      title: "Bill of Quantity (item saja, tanpa baris bab — beda dari 01 RAB)",
      columns: [col("No", "text"), col("Kode AHSP", "text"), col("Uraian", "text"), col("Satuan", "text"), col("Volume", "num"), col("Harga Satuan (Rp)", "money"), col("Jumlah (Rp)", "money")],
      rows,
      foot: foot7(sum, AMT, 7, scl(sum.a, AMT), eff),
    }],
    {
      blockers: [...errBlockers(c), ...eff.blockers],
      traces: ["Item saja dari itemRows(c); jumlah = volume × harga satuan (pcell prod:4,5) baris compute(); footer summarize() sama seperti 01.", roundTrace(eff)],
      terbilang: eff.bulat,
      signRole: signRoleOf(p),
    });
};

// ---------- 04 AHSP ----------
const ahspReport: ReportBuilder = (ctx) => {
  const { p, c } = ctx;
  const pc = ohpPct(p);
  const codes = [...new Set(itemRows(c).map((r) => r.ahsp).filter(Boolean))].sort();
  const blockers: string[] = [];
  const traces: string[] = [`Per kode: ahspCalc(code, ohpPct(p)=${pc}%, p.priceOv, p) — baris komponen koefisien × harga efektif.`];
  const sections: Section[] = [];
  for (const code of codes) {
    // Jalur kanonis (U08): satu kalkulator analisa DTO yang sama dengan layar/Rust —
    // termasuk pembagi komponen — bila konteks produksi menyediakan DTO.
    const canonCalc = ctx.canon?.request ? canonicalAnalysisForCode(ctx.canon.request, code) : null;
    if (canonCalc) {
      if (!canonCalc.lines.length) blockers.push(`AHSP ${code} belum memiliki komponen (comps kosong) — harga satuan menjadi Rp0; lengkapi komponen analisa.`);
      if (canonCalc.missing.length) blockers.push(`Komponen AHSP ${code} hilang dari master/proyek: ${canonCalc.missing.join(", ")} — lengkapi sumber daya.`);
      const AMT = 5;
      const resById = new Map(projectResources(p).map((r) => [r.id, r]));
      const rows: Cell[][] = canonCalc.lines.map((l) => {
        const res = resById.get(l.code);
        const effCoef = l.divisor !== 0 ? l.coef / l.divisor : l.coef;
        return [l.code, res?.name ?? l.code, res?.unit ?? "", effCoef, l.unitPrice, pcell(l.amount, 3, 4)];
      });
      const nLines = canonCalc.lines.length;
      // Kanonis: markup proyek diterapkan sekali di rekap (rate analisa 0 bila markup proyek >0).
      // Harga satuan tampil di laporan dialokasikan markup yang sama agar konsisten dengan 01/02.
      const allocTotal = canonCalc.hsp * canonFactor(ctx);
      const ohpAmt = allocTotal - canonCalc.perUnit;
      const effRate = canonCalc.perUnit > 0 ? (allocTotal / canonCalc.perUnit - 1) * 100 : canonCalc.rate;
      rows.push(["Jumlah biaya langsung (direct: upah+bahan+alat)", "", "", "", "", sumidx(canonCalc.perUnit, AMT, Array.from({ length: nLines }, (_, i) => i))]);
      rows.push(["", `Overhead & profit ${pctLabel(effRate)}% dari biaya langsung`, "", effRate / 100, canonCalc.perUnit, pcell(ohpAmt, 3, 4)]);
      rows.push(["", "Harga satuan pekerjaan (direct + overhead)", "", "", "", vadd(allocTotal, AMT, nLines, nLines + 1)]);
      traces.push(`${code}: kanonis direct Rp${canonCalc.perUnit.toLocaleString("id-ID")}, overhead Rp${ohpAmt.toLocaleString("id-ID")}, total Rp${allocTotal.toLocaleString("id-ID")}${canonCalc.divisorZero ? " (pembagi 0 diperlakukan 1)" : ""}.`);
      const def = p.customAhsp?.find((a) => a.code === code) ?? AHSP_MAP.get(code);
      sections.push({
        title: `${code} — ${def?.name ?? code} (${def?.unit ?? ""})`,
        columns: [col("Kode", "text"), col("Uraian Sumber Daya", "text"), col("Sat", "text"), col("Koefisien", "num"), col("Harga Efektif (Rp)", "money"), col("Jumlah (Rp)", "money")],
        rows,
      });
      continue;
    }
    const calc = ahspCalc(code, pc, p.priceOv, p);
    if (!calc) {
      blockers.push(`Kode AHSP ${code} tidak dikenal di database (ahspCalc null) — perbaiki kode AHSP pada pekerjaan terkait atau tambahkan analisa; rincian kode ini ditahan.`);
      continue;
    }
    if (calc.empty) blockers.push(`AHSP ${code} belum memiliki komponen (comps kosong) — harga satuan menjadi Rp0; lengkapi komponen analisa.`);
    if (calc.missing.length) blockers.push(`Komponen AHSP ${code} hilang dari master/proyek: ${calc.missing.join(", ")} — lengkapi sumber daya.`);
    if (calc.badCoef.length) blockers.push(`Koefisien komponen AHSP ${code} tidak sah: ${calc.badCoef.join(", ")}.`);
    if (calc.badPrice.length) blockers.push(`Harga efektif komponen AHSP ${code} tidak positif (koefisien > 0): ${calc.badPrice.join(", ")} — isi harga dasar/override.`);
    const AMT = 5;
    const rows: Cell[][] = calc.lines.map((l) => [l.r.id, l.r.name, l.r.unit, l.coef, l.effPrice, pcell(l.amount, 3, 4)]);
    const nLines = calc.lines.length;
    rows.push(["Jumlah biaya langsung (direct: upah+bahan+alat)", "", "", "", "", sumidx(calc.direct, AMT, Array.from({ length: nLines }, (_, i) => i))]);
    rows.push(["", `Overhead & profit ${pc}% dari biaya langsung`, "", pc / 100, calc.direct, pcell(calc.ohp, 3, 4)]);
    rows.push(["", "Harga satuan pekerjaan (direct + overhead)", "", "", "", vadd(calc.total, AMT, nLines, nLines + 1)]);
    traces.push(`${code}: direct Rp${calc.direct.toLocaleString("id-ID")} (upah ${calc.upah.toLocaleString("id-ID")} + bahan ${calc.bahan.toLocaleString("id-ID")} + alat ${calc.alat.toLocaleString("id-ID")}), overhead Rp${calc.ohp.toLocaleString("id-ID")}, total Rp${calc.total.toLocaleString("id-ID")}.`);
    sections.push({
      title: `${code} — ${calc.a.name} (${calc.a.unit})`,
      columns: [col("Kode", "text"), col("Uraian Sumber Daya", "text"), col("Sat", "text"), col("Koefisien", "num"), col("Harga Efektif (Rp)", "money"), col("Jumlah (Rp)", "money")],
      rows,
    });
  }
  if (sections.length === 0) {
    const msg = codes.length
      ? "Seluruh kode AHSP terpakai tidak dikenal/kosong — rincian AHSP ditahan; perbaiki kode AHSP pada pekerjaan."
      : "Belum ada pekerjaan yang memakai AHSP — isi kode AHSP pada item RAB; laporan ditahan, bukan templat kosong.";
    return doc(ctx, "04", "AHSP", "Perencanaan",
      "Analisis harga satuan per kode AHSP terpakai: komponen, harga efektif, dan overhead.",
      [heldSection("Analisa Harga Satuan", msg)],
      { blockers: [...blockers, msg], traces, signRole: signRoleOf(p) });
  }
  return doc(ctx, "04", "AHSP", "Perencanaan",
    "Analisis harga satuan per kode AHSP terpakai: komponen, harga efektif, dan overhead.",
    sections,
    { blockers, traces, signRole: signRoleOf(p) });
};

// ---------- 05/06/07 Daftar harga ----------
const effOf = (p: Project, r: Resource): number => p.priceOv?.[r.id] ?? snapshotPriceOf(p, r.id) ?? r.price;
const effNoteOf = (p: Project, r: Resource): string =>
  p.priceOv?.[r.id] !== undefined ? "override proyek (priceOv)" : snapshotPriceOf(p, r.id) !== undefined ? "pin snapshot proyek" : "harga master";
function daftarHarga(kind: Resource["kind"], id: string, title: string, purpose: string): ReportBuilder {
  return (ctx) => {
    const { p } = ctx;
    const book = priceBook(p.info.priceBookId);
    const byId = new Map<string, Resource>();
    for (const r of projectResources(p)) if (r.kind === kind) byId.set(r.id, r); // custom proyek menimpa master (entri terakhir menang)
    const list = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
    const traces = [
      `Sumber: projectResources(p) filter kind=${kind} (master + customResources proyek).`,
      `Harga efektif daftar ini: priceOv proyek > pin snapshotProyek > harga master (r.price) apa adanya; buku harga proyek ${book.id} (${book.region} ${book.period}, sumber: ${book.source}, faktor ${book.factor}) dipakai compute() untuk harga satuan — faktor buku harga tidak dikalikan ulang di daftar ini.`,
    ];
    if (list.length === 0) {
      const msg = `Tidak ada sumber daya kind=${kind} pada master/proyek — lengkapi database sumber daya; laporan ditahan.`;
      return doc(ctx, id, title, "Perencanaan", purpose, [heldSection(title, msg)], { blockers: [msg], traces, signRole: signRoleOf(p) });
    }
    const rows: Cell[][] = list.map((r) => [r.id, r.name, r.unit, r.price, effOf(p, r), r.source || "—", effNoteOf(p, r)]);
    return doc(ctx, id, title, "Perencanaan", purpose,
      [{
        title,
        columns: [col("Kode", "text"), col("Uraian Sumber Daya", "text"), col("Sat", "text"), col("Harga Dasar Master (Rp)", "money"), col("Harga Efektif (Rp)", "money"), col("Sumber", "text"), col("Keterangan Harga", "text")],
        rows,
      }],
      { blockers: [], traces, signRole: signRoleOf(p) });
  };
}

// ---------- 08/09 Dokumen volume (P7/A7) ----------
// Satu model: volumeP7.buildVolumeDoc → 12 kolom persis aturan KOLOM. VOLUME hanya dicetak
// sekali pada baris item; rincian membawa ISI bertanda. Hierarki bab/subbab diratakan
// flattenVolumeDoc sehingga nomor sama persis dengan RAB (bukan urutan buatan laporan).
const docRowCells = (r: VolumeDocRow, columns: readonly VolumeDocColumn[]): Cell[] => volumeDocCellsFor(r, columns).map((x) => x ?? "");
/** Pita bab/subbab: nomor & nama di kolom NO/URAIAN sesuai pilihan kolom; sel lain kosong. */
const bandCells = (no: string, name: string, columns: readonly VolumeDocColumn[]): Cell[] => {
  const r: Cell[] = Array.from({ length: columns.length }, () => "");
  const ino = columns.indexOf("NO");
  const iur = columns.indexOf("URAIAN PEKERJAAN");
  if (ino >= 0) r[ino] = no;
  if (iur >= 0) r[iur] = name;
  return r;
};
const DOC_TEXT_COLUMNS = new Set<VolumeDocColumn>(["NO", "URAIAN PEKERJAAN", "KET", "SAT"]);
const DOC_COL_WIDTH: Partial<Record<VolumeDocColumn, number>> = { NO: 64, "URAIAN PEKERJAAN": 220, KET: 220 };
const docCols = (columns: readonly VolumeDocColumn[]): Column[] =>
  columns.map((label) => {
    const width = DOC_COL_WIDTH[label];
    return {
      label,
      kind: DOC_TEXT_COLUMNS.has(label) ? "text" : "num",
      ...(width ? { width } : {}),
    };
  });
/** Baris kaki total per satuan: label di URAIAN, total di VOLUME. */
const totalFootRow = (label: string, total: number, items: number, columns: readonly VolumeDocColumn[]): Cell[] => {
  const r: Cell[] = Array.from({ length: columns.length }, () => "");
  const iur = columns.indexOf("URAIAN PEKERJAAN");
  const ivol = columns.indexOf("VOLUME");
  const ket = `${label} · ${items} pekerjaan`;
  if (iur >= 0) r[iur] = ket;
  else if (columns.length) r[0] = ket;
  if (ivol >= 0) r[ivol] = total;
  return r;
};
const volumeBlockers = (d: VolumeDocModel): string[] => {
  const gate = new Set(["VOL-ROW-VALUE", "VOL-TABLE-OUTPUT", "VOL-REF-TARGET", "VOL-REF-CYCLE", "VOL-TABLE-ACTIVE", "VOL-CELL"]);
  const out = d.issues
    .filter((i) => i.sev === "error" || gate.has(i.code))
    .map((i) => `${i.code}: ${i.msg}${i.sheetId ? ` [sheet ${i.sheetId}]` : ""}${i.itemId ? ` [item ${i.itemId}]` : ""}`);
  return [...new Set(out)];
};
const docHeaderNote = (d: VolumeDocModel): string => {
  const h = d.header;
  const parts = [
    `Proyek: ${h.project}`,
    h.lokasi ? `Lokasi: ${h.lokasi}` : "",
    h.gedung.length ? `Gedung: ${h.gedung.join(", ")}` : "",
    `Sheet: ${h.sheets.join(", ")}`,
    h.drawings.length ? `Referensi gambar: ${h.drawings.join(" · ")}` : "Referensi gambar: belum diisi pada metadata pekerjaan",
  ];
  return parts.filter(Boolean).join(" · ");
};
const docSections = (d: VolumeDocModel): Section[] => {
  const columns = d.columns;
  const boxes = new Map(d.sheets.map((s) => [s.id, { name: s.name, rows: [] as Cell[][] }]));
  for (const b of flattenVolumeDoc(d)) {
    let box = boxes.get(b.sheetId);
    if (!box) {
      box = { name: b.sheetId, rows: [] };
      boxes.set(b.sheetId, box);
    }
    box.rows.push(b.kind === "chapter" ? bandCells(b.chapter.no, b.chapter.name, columns) : docRowCells(b.row, columns));
  }
  const sections: Section[] = [...boxes.values()].filter((b) => b.rows.length > 0).map(({ name, rows }, i) => ({
    title: `BACK UP DATA VOLUME${d.sheets.length > 1 ? ` — ${name}` : ""}`,
    ...(i === 0 ? { note: docHeaderNote(d) } : {}),
    columns: docCols(columns),
    rows,
  }));
  // Grand total per satuan di kaki tabel terakhir (beda satuan tidak pernah dijumlahkan).
  const last = sections[sections.length - 1];
  if (last) {
    const foot: Cell[][] = d.totalMixed
      ? d.units.map((u) => totalFootRow(`Total ${u.unit || "(tanpa satuan)"}`, u.total, u.items, columns))
      : d.totalUnit
        ? [totalFootRow(`Total (${d.totalUnit})`, d.total, d.units[0]?.items ?? 0, columns)]
        : [];
    if (foot.length) last.foot = foot;
  }
  return sections;
};
/** Dokumen 08 dengan opsi tampilan cetak (dipakai UI laporan; bawaan = konvensional). */
export const backupVolumeWith = (opts: Partial<VolumeDocOptions> = {}): ReportBuilder => (ctx) => {
  const { p } = ctx;
  const d = buildVolumeDoc(p, opts);
  const traces = [
    "Model bersama A8: volumeP7.buildVolumeDoc (12 kolom KOLOM; item = keluaran aktif volumeP1.itemVolumeSource; rincian lama via domain/volume volRowValue; baris tabel aktif masuk lewat keluaran tabel aktif saja).",
    "VOLUME hanya ditulis pada baris item (subtotal neto sekali); baris rincian memuat ISI bertanda = LUAS/ISI × JML × KOEFISIEN. Sel tidak relevan dibiarkan kosong, bukan 0.",
    "Hierarki: pita bab/subbab dari compute().rows (nomor sama persis RAB) diratakan volumeP7.flattenVolumeDoc; satu sheet dihitung sekali.",
    "KET memuat lokasi/as/gambar+revisi/tipe/lantai serta sumber volume (manual langsung + ekspresi asli, referensi terhubung, BIM, atau keluaran tabel aktif).",
  ];
  if (!d.groups.length) {
    return doc(ctx, "08", "Backup data perhitungan volume", "Perencanaan",
      "Rincian perhitungan volume tiap pekerjaan dari baris vol domain/volume.",
      [heldSection("Backup Volume", EMPTY_MSG)],
      { blockers: [EMPTY_MSG], traces, signRole: signRoleOf(p) });
  }
  return doc(ctx, "08", "Backup data perhitungan volume", "Perencanaan",
    "Rincian perhitungan volume tiap pekerjaan dari baris vol domain/volume.",
    docSections(d),
    { blockers: volumeBlockers(d), traces, signRole: signRoleOf(p) });
};

/** Rekap 09: per satuan, per bab (bila bukan ringkas) dan rekonsiliasi 08 vs RAB. */
export const rekapVolumeWith = (opts: Partial<VolumeDocOptions> = {}): ReportBuilder => (ctx) => {
  const { p } = ctx;
  const mode = opts.mode ?? "konvensional";
  const d = buildVolumeDoc(p, { ...opts, mode });
  const traces = [
    "Sumber: volumeP7.buildVolumeDoc (sama dengan 08, satu model) + volumeP7.reconcileWithRab (compute() per sheet apa adanya).",
    "Rekap per satuan dan per bab hanya menjumlah dalam satuan yang sama; tidak ada total lintas satuan.",
    "Rekonsiliasi membandingkan volume dokumen 08 dengan volume RAB per item; selisih dilaporkan per baris, bukan diterbitkan sebagai total palsu.",
  ];
  const purpose = "Rekap volume per satuan dan per bab, serta rekonsiliasi volume RAB dengan rincian dokumen 08.";
  if (!d.groups.length) {
    return doc(ctx, "09", "Rekap volume", "Perencanaan",
      purpose,
      [heldSection("Rekap Volume", EMPTY_MSG)],
      { blockers: [EMPTY_MSG], traces });
  }
  const rec = reconcileWithRab(p, d);
  const multi = d.sheets.length > 1;
  const sheetName = new Map(d.sheets.map((s) => [s.id, s.name]));
  const sections: Section[] = [{
    title: "Rekap volume per satuan",
    note: d.totalMixed
      ? "Satuan berbeda tidak dijumlahkan menjadi satu angka; total tiap pekerjaan ada pada dokumen 08."
      : "Total volume per satuan dari rincian pekerjaan pada dokumen 08.",
    columns: [col("Satuan", "text"), col("Jumlah Item", "num"), col("Total Volume", "num")],
    rows: d.units.map((u) => [u.unit, u.items, u.total]),
  }];
  if (mode !== "ringkas") {
    const m = new Map<string, { sheet: string; no: string; name: string; unit: string; total: number }>();
    for (const g of d.groups) {
      if (g.empty) continue;
      const ch = g.chapterPath?.[0];
      const unit = g.unit || "(tanpa satuan)";
      const key = `${g.sheetId ?? ""}\u0000${ch?.no ?? ""}\u0000${unit}`;
      const cur = m.get(key) ?? { sheet: sheetName.get(g.sheetId ?? "") ?? "", no: ch?.no ?? "—", name: ch?.name ?? "(tanpa bab)", unit, total: 0 };
      cur.total += g.total;
      m.set(key, cur);
    }
    const rows: Cell[][] = [...m.values()]
      .sort((a, b) => a.sheet.localeCompare(b.sheet) || a.no.localeCompare(b.no) || a.unit.localeCompare(b.unit))
      .map((x) => (multi ? [x.sheet, x.no, x.name, x.unit, x.total] : [x.no, x.name, x.unit, x.total]));
    sections.push({
      title: "Rekap per bab dan satuan",
      note: "Dijumlah hanya dalam satuan yang sama; tidak ada total lintas satuan.",
      columns: multi
        ? [col("Lembar", "text"), col("Bab", "text"), col("Uraian Bab", "text"), col("Satuan", "text"), col("Total Volume", "num")]
        : [col("Bab", "text"), col("Uraian Bab", "text"), col("Satuan", "text"), col("Total Volume", "num")],
      rows });
  }
  const shown = mode === "ringkas" ? rec.filter((r) => r.status !== "cocok") : rec;
  sections.push({
    title: "Rekonsiliasi volume RAB dengan dokumen 08 per pekerjaan",
    note: mode === "ringkas"
      ? "Satu baris per pekerjaan. Mode ringkas hanya menampilkan pekerjaan yang belum cocok; selisih ada pada kolom Selisih dan alasannya pada kolom Catatan."
      : "Satu baris per pekerjaan. Volume RAB dibandingkan dengan volume rincian dokumen 08; selisih ada pada kolom Selisih dan alasannya pada kolom Catatan.",
    columns: [col("Lembar", "text"), col("No", "text"), col("Uraian", "text"), col("Satuan", "text"), col("Volume RAB", "num"), col("Volume Dokumen 08", "num"), col("Selisih", "num"), col("Catatan", "text")],
    rows: shown.map((r) => [sheetName.get(r.sheetId ?? "") ?? "", r.no ?? "", r.name ?? r.itemId, r.unit ?? "", r.rab, r.detail, r.delta, r.note]),
  });
  return doc(ctx, "09", "Rekap volume", "Perencanaan",
    purpose,
    sections,
    { blockers: volumeBlockers(d), traces });
};

const backupVolume: ReportBuilder = backupVolumeWith();
const rekapVolume: ReportBuilder = rekapVolumeWith();

// ---------- 10 Analisis biaya operasi alat ----------
/** Seksi masukan pengguna (Project.alatSmkk.alat) untuk laporan 10. */
const alatMasukanSections = (h: AlatRingkas): Section[] => {
  const out: Section[] = [];
  h.entries.forEach((e, ei) => {
    const rows: Cell[][] = e.komponen.map((k, i) => [
      i + 1,
      k.k.kelompok === "kepemilikan" ? "Kepemilikan" : "Operasi",
      k.k.nama || "—",
      k.k.satuan || "—",
      k.k.koefisien ?? "—",
      k.k.harga ?? "—",
      k.jumlah === null ? "—" : pcell(k.jumlah, 4, 5),
    ]);
    const idxMilik = e.komponen.flatMap((k, i) => (k.k.kelompok === "kepemilikan" && k.jumlah !== null ? [i] : []));
    const idxOperasi = e.komponen.flatMap((k, i) => (k.k.kelompok === "operasi" && k.jumlah !== null ? [i] : []));
    const foot: Cell[][] = [];
    const m = idxMilik.length ? foot.push(padFoot("Subtotal kepemilikan per jam", sumidx(e.kepemilikanPerJam, 6, idxMilik), 6, 7)) - 1 : -1;
    const o = idxOperasi.length ? foot.push(padFoot("Subtotal operasi per jam", sumidx(e.operasiPerJam, 6, idxOperasi), 6, 7)) - 1 : -1;
    if (m >= 0 && o >= 0) foot.push(padFoot("Total per jam", fadd(e.totalPerJam, 6, m, o), 6, 7));
    else if (m >= 0 || o >= 0) foot.push(padFoot("Total per jam", e.totalPerJam, 6, 7));
    out.push({
      title: `Alat ${ei + 1}: ${e.entry.kode || "TANPA KODE"} — ${e.entry.nama || "(belum bernama)"} (${e.entry.satuan || "satuan belum diisi"})`,
      note: e.lengkap
        ? `Jam pakai ${e.entry.jam} · total per jam Rp${e.totalPerJam.toLocaleString("id-ID")} · total biaya Rp${e.totalBiaya.toLocaleString("id-ID")}`
        : "Baris belum lengkap: sel jumlah yang belum dapat dihitung ditulis — (bukan 0).",
      columns: [col("No", "text"), col("Kelompok", "text"), col("Komponen", "text"), col("Satuan", "text"), col("Koefisien", "num"), col("Harga Satuan (Rp)", "money"), col("Jumlah (Rp)", "money")],
      rows,
      ...(foot.length ? { foot } : {}),
    });
  });
  const rekapRows: Cell[][] = h.entries.map((e, i) => [
    e.entry.kode || `AL-${i + 1}`, e.entry.nama, e.entry.satuan, e.entry.jam ?? "—",
    e.kepemilikanPerJam, e.operasiPerJam, e.totalPerJam,
    e.lengkap ? pcell(e.totalBiaya, 3, 6) : "ditahan",
  ]);
  out.push({
    title: "Rekap biaya per peralatan (jam pakai × total per jam)",
    columns: [col("Kode", "text"), col("Peralatan", "text"), col("Satuan", "text"), col("Jam Pakai", "num"), col("Kepemilikan/jam (Rp)", "money"), col("Operasi/jam (Rp)", "money"), col("Total/jam (Rp)", "money"), col("Total Biaya (Rp)", "money")],
    rows: rekapRows,
    ...(h.lengkap ? { foot: [padFoot("Total biaya operasi alat (masukan pengguna)", scl(h.totalBiaya, 7), 7, 8)] } : {}),
  });
  return out;
};

const biayaAlat: ReportBuilder = (ctx) => {
  const { p, c } = ctx;
  const pc = ohpPct(p);
  const masukan = bacaAlatSmkk(p);
  const alatUser = ringkasAlat(masukan);
  const blockers: string[] = [];
  if (!alatUser.adaData) {
    blockers.push("Rincian kepemilikan & pengoperasian alat per jam (ownership/operating cost: depresiasi, modal, bahan bakar, perawatan, operator per jam) belum diisi pengguna. Isi data nyata pada panel Masukan Alat & SMKK (komponen kepemilikan/operasi, koefisien, harga, jam pakai); laporan TIDAK mengarang tarif.");
  } else {
    blockers.push(...alatUser.issues);
    if (!alatUser.lengkap) blockers.push("Final analisis biaya operasi alat ditahan: lengkapi seluruh baris masukan pengguna atau hapus baris kosong.");
  }
  const traces: string[] = [
    "Per pekerjaan: baris kind=alat dari ahspCalc(ahsp, ohpPct(p), p.priceOv, p).lines; kebutuhan = volume pekerjaan × koefisien alat; biaya = kebutuhan × harga efektif alat.",
    "Bagian masukan pengguna: Project.alatSmkk.alat (module augmentation A16) dihitung domain/alatSmkk.ts — jumlah komponen = koefisien × harga, total per jam = kepemilikan + operasi, total biaya = jam pakai × total per jam. Bagian ini TERPISAH dan tidak boleh dijumlahkan dengan biaya alat AHSP di atas (AHSP sudah memuat komponen alatnya).",
  ];
  const rows: Cell[][] = [];
  let totalAlat = 0;
  for (const r of itemRows(c)) {
    const calc = ahspCalc(r.ahsp, pc, p.priceOv, p);
    if (r.ahsp && !calc) {
      blockers.push(`${r.path} ${r.name}: kode AHSP ${r.ahsp} tidak dikenal — kebutuhan alat pekerjaan ini ditahan.`);
      continue;
    }
    if (!calc) continue;
    for (const l of calc.lines) {
      if (l.r.kind !== "alat") continue;
      const need = r.volume * l.coef;
      const cost = need * l.effPrice;
      totalAlat += cost;
      rows.push([r.path, r.name, l.r.id, l.r.name, l.r.unit, r.volume, l.coef, pcell(need, 5, 6), l.effPrice, pcell(cost, 7, 8)]);
    }
  }
  const sections: Section[] = [];
  if (rows.length === 0) {
    sections.push(heldSection("Analisis Biaya Operasi Alat", "Tidak ada komponen alat (kind=alat) pada AHSP pekerjaan terpakai — bagian pemakaian alat AHSP ditahan; periksa kode AHSP pekerjaan."));
  } else {
    sections.push({
      title: "Kebutuhan & biaya alat per pekerjaan (komponen AHSP kind=alat)",
      columns: [col("No", "text"), col("Pekerjaan", "text"), col("Kode Alat", "text"), col("Uraian Alat", "text"), col("Sat", "text"), col("Volume Pekerjaan", "num"), col("Koefisien Alat", "num"), col("Kebutuhan Alat", "num"), col("Harga Efektif (Rp)", "money"), col("Biaya Alat (Rp)", "money")],
      rows,
      foot: [padFoot("Total biaya alat (komponen AHSP)", scl(totalAlat, 9), 9, 10)],
    });
  }
  if (alatUser.adaData) sections.push(...alatMasukanSections(alatUser));
  return doc(ctx, "10", "Analisis biaya operasi alat", "Perencanaan",
    "Kebutuhan dan biaya alat per pekerjaan dari komponen AHSP, plus rincian kepemilikan/operasi per jam dari masukan pengguna.",
    sections,
    { blockers, traces });
};

// ---------- 11 Rincian SMKK ----------
const smkk: ReportBuilder = (ctx) => {
  const { p } = ctx;
  const h = ringkasSmkk(bacaAlatSmkk(p).smkk);
  const traces = [
    "Acuan: Permen PUPR 10/2021 Sistem Manajemen Keselamatan Konstruksi (dokumen SMKK: RKK, RMPK, program mutu, RKPPL, RMLLP; komponen biaya Lampiran K) dan Permen PUPR 8/2023 Pasal 22 (biaya SMKK sebagai pokok pekerjaan tersendiri, bukan biaya umum).",
    "Sumber angka: masukan pengguna Project.alatSmkk.smkk (module augmentation A16) dihitung domain/alatSmkk.ts; jumlah baris = koefisien × harga. Tidak ada tarif resmi yang dikarang atau diklaim sebagai angka acuan.",
  ];
  if (!h.adaData) {
    const msg = "Rincian SMKK ditahan: belum ada komponen biaya SMKK yang diisi pengguna. Susun RKK/RMPK/RKPPL sesuai Permen PUPR 10/2021, rincikan komponen biayanya (Lampiran K), lalu isi kategori, uraian, satuan, koefisien dan harga pada panel Masukan Alat & SMKK; laporan tidak mengarang angka.";
    return doc(ctx, "11", "Rincian SMKK", "Perencanaan",
      "Rincian biaya penerapan SMKK dari masukan pengguna (RKK/RMPK/RKPPL).",
      [heldSection("Rincian SMKK", msg)],
      { blockers: [msg], traces });
  }
  const blockers = [...h.issues];
  if (!h.lengkap) blockers.push("Final rincian SMKK ditahan: lengkapi semua baris (kategori, uraian, satuan, koefisien, harga) atau hapus baris kosong.");
  const rows: Cell[][] = h.rows.map((r, i) => [
    i + 1, r.baris.kategori || "—", r.baris.uraian || "—", r.baris.satuan || "—",
    r.baris.koefisien ?? "—", r.baris.harga ?? "—",
    r.jumlah === null ? "—" : pcell(r.jumlah, 4, 5),
  ]);
  const sections: Section[] = [{
    title: "Rincian komponen biaya SMKK (masukan pengguna)",
    note: "Jumlah = koefisien × harga; baris belum lengkap ditulis — dan tidak dihitung (bukan 0).",
    columns: [col("No", "text"), col("Kategori", "text"), col("Uraian", "text"), col("Satuan", "text"), col("Koefisien", "num"), col("Harga Satuan (Rp)", "money"), col("Jumlah (Rp)", "money")],
    rows,
    ...(h.lengkap ? { foot: [padFoot("Total biaya SMKK", scl(h.total, 6), 6, 7)] } : {}),
  }];
  if (h.lengkap) {
    sections.push({
      title: "Rekap per kategori",
      columns: [col("Kategori", "text"), col("Jumlah (Rp)", "money")],
      rows: h.perKategori.map((k) => [k.kategori || "(tanpa kategori)", k.total]),
      foot: [padFoot("Total", scl(h.total, 1), 1, 2)],
    });
  }
  return doc(ctx, "11", "Rincian SMKK", "Perencanaan",
    "Rincian biaya penerapan SMKK dari masukan pengguna (RKK/RMPK/RKPPL).",
    sections,
    { blockers, traces, ...(h.lengkap ? { terbilang: h.total } : {}), signRole: signRoleOf(p) });
};

// ---------- 12 HPS ----------
const hps: ReportBuilder = (ctx) => {
  const { p, c, sum } = ctx;
  const eff = roundEffectOf(ctx);
  const traces = [
    `Sumber: summarize() — A (sum.a) sebelum pajak, X (sum.x) NONPPN, DPP (sum.dpp), PPN (sum.pajak = tarif × DPP), total akhir sebelum pembulatan, lalu ${eff.label}.`,
    roundTrace(eff),
    "Acuan penyusunan HPS: Peraturan LKPP No. 3 Tahun 2026 — definisi HPS Pasal 1 angka 22 (perkiraan harga barang/jasa oleh PPK yang memperhitungkan biaya tidak langsung, keuntungan, dan PPN) dan Lampiran II (penyusunan & penetapan HPS berdasar perkiraan biaya/RAB tahap perencanaan). Salinan teks acuan perlkpp3.txt tidak tersedia di salinan kerja ini; definisi mengikuti peta acuan Standar.md §2.2.",
  ];
  if (c.nItems === 0) {
    return doc(ctx, "12", "HPS", "Perencanaan",
      "Harga Perkiraan Sendiri: dasar, PPN, total, dan nilai dibulatkan dari perhitungan proyek.",
      [heldSection("HPS", EMPTY_MSG)],
      { blockers: [EMPTY_MSG, ...eff.blockers], traces, terbilang: eff.bulat, signRole: signRoleOf(p) });
  }
  const VAL = 1;
  const rows: Cell[][] = [
    ["A. Jumlah harga sebelum pajak", sum.a],
    ["X. Pekerjaan tidak dikenakan pajak (NONPPN)", sum.x],
    ["Dasar pengenaan pajak (DPP = A − X)", vsub(sum.dpp, VAL, 0, 1)],
    [`PPN ${sum.ppnRate}% × DPP`, vpct(sum.pajak, VAL, 2, sum.ppnRate)],
    ["Total HPS sebelum pembulatan", vadd(sum.totalAkhir, VAL, 0, 3)],
    ["Dibulatkan", vroundCell(eff, VAL, 4)],
    ["Pembulatan (koreksi)", vsub(eff.pembulatan, VAL, 5, 4)],
  ];
  return doc(ctx, "12", "HPS", "Perencanaan",
    "Harga Perkiraan Sendiri: dasar, PPN, total, dan nilai dibulatkan dari perhitungan proyek.",
    [{ title: "Harga Perkiraan Sendiri (HPS)", columns: [col("Uraian", "text"), col("Nilai (Rp)", "money")], rows }],
    { blockers: [...errBlockers(c), ...eff.blockers], traces, terbilang: eff.bulat, signRole: signRoleOf(p) });
};

// ---------- 13 Kertas kerja HPS ----------
const kertasKerja: ReportBuilder = (ctx) => {
  const { p, c, sum } = ctx;
  const eff = roundEffectOf(ctx);
  const pc = ohpPct(p);
  const items = itemRows(c);
  const traces = ["Per item: dasar HPS item = volume × harga satuan dasar (direct dari ahspCalc; item tanpa analisa memakai direct compute() dari harga langsung/(1+OHP%)). Jejak komponen upah/bahan/alat per kode pada seksi kedua.", roundTrace(eff)];
  if (items.length === 0) {
    return doc(ctx, "13", "Kertas kerja HPS", "Perencanaan",
      "Kertas kerja dasar HPS per item: volume × harga satuan dasar (direct AHSP).",
      [heldSection("Kertas Kerja HPS", EMPTY_MSG)],
      { blockers: [EMPTY_MSG, ...eff.blockers], traces, terbilang: eff.bulat, signRole: signRoleOf(p) });
  }
  const blockers: string[] = [...errBlockers(c), ...eff.blockers];
  const DASAR = 6;
  const rows: Cell[][] = [];
  let totalDasar = 0;
  for (const r of items) {
    const dUnit = canonDirectUnit(ctx, r);
    const dAmt = canonDirectAmount(ctx, r);
    totalDasar += dAmt;
    rows.push([r.path, r.ahsp || "—", r.name, r.unit, r.volume, dUnit, pcell(dAmt, 4, 5)]);
    traces.push(`${r.path} ${r.name}: volume ${r.volume} ${r.unit} × direct Rp${dUnit.toLocaleString("id-ID")} (AHSP ${r.ahsp || "langsung"}) = Rp${dAmt.toLocaleString("id-ID")} (compute() row.direct${r.ahsp ? " = ahspCalc.direct" : ""}).`);
  }
  // Jejak komponen per kode AHSP terpakai.
  const compRows: Cell[][] = [];
  for (const code of [...new Set(items.map((r) => r.ahsp).filter(Boolean))].sort()) {
    const calc = ahspCalc(code, pc, p.priceOv, p);
    if (!calc) continue; // sudah ter-blocker via errBlockers compute()
    compRows.push([code, calc.a.name, calc.a.unit, calc.upah, calc.bahan, calc.alat, calc.direct]);
  }
  const foot: Cell[][] = [
    padFoot("Total dasar HPS (biaya langsung)", scl(totalDasar, DASAR), DASAR, 7),
    padFoot("A. Jumlah harga sebelum pajak", sum.a, DASAR, 7),
    padFoot("X. Pekerjaan tidak dikenakan pajak (NONPPN)", sum.x, DASAR, 7),
    padFoot("Dasar pengenaan pajak (DPP = A - X)", fsub(sum.dpp, DASAR, 1, 2), DASAR, 7),
    padFoot(`PPN ${sum.ppnRate}% x DPP`, fpct(sum.pajak, DASAR, 3, sum.ppnRate), DASAR, 7),
    padFoot("Total akhir", fadd(sum.totalAkhir, DASAR, 1, 4), DASAR, 7),
    padFoot("Dibulatkan", froundCell(eff, DASAR, 5), DASAR, 7),
    padFoot("Pembulatan (koreksi)", fsub(eff.pembulatan, DASAR, 6, 5), DASAR, 7),
    padFoot(`Overhead & profit ${pc}% (selisih jumlah sebelum pajak - dasar)`, fsub(sum.a - totalDasar, DASAR, 1, 0), DASAR, 7),
  ];
  return doc(ctx, "13", "Kertas kerja HPS", "Perencanaan",
    "Kertas kerja dasar HPS per item: volume × harga satuan dasar (direct AHSP).",
    [
      {
        title: "Kertas kerja HPS per item (volume × harga satuan dasar/direct)",
        columns: [col("No", "text"), col("Kode AHSP", "text"), col("Uraian", "text"), col("Satuan", "text"), col("Volume", "num"), col("Harga Satuan Dasar (direct, Rp)", "money"), col("Dasar HPS Item (Rp)", "money")],
        rows,
        foot,
      },
      ...(compRows.length ? [{
        title: "Jejak komponen harga satuan dasar per kode AHSP (direct)",
        columns: [col("Kode AHSP", "text"), col("Uraian AHSP", "text"), col("Satuan", "text"), col("Upah (direct, Rp)", "money"), col("Bahan (direct, Rp)", "money"), col("Alat (direct, Rp)", "money"), col("Direct (Rp)", "money")],
        rows: compRows,
      } satisfies Section] : []),
    ],
    { blockers, traces, terbilang: eff.bulat, signRole: signRoleOf(p) });
};

// ---------- 14 Rekap survei dan sumber harga ----------
const rekapSurvei: ReportBuilder = (ctx) => {
  const { p } = ctx;
  const book = priceBook(p.info.priceBookId);
  const snap = p.snapshotProyek;
  const blockers: string[] = [];
  if (!p.info.sumberHarga?.trim()) {
    blockers.push("Sumber harga proyek (Info Proyek.sumberHarga) kosong — isi sumber survei harga (mis. survei pasar/unit pelaksana) sebelum rekap survei diterbitkan; buku harga master tidak menggantikan pencatatan sumber proyek.");
  }
  const traces = [
    `Buku harga tersedia: PRICE_BOOKS master (faktor dipakai compute() untuk proyek tak terpin; proyek terpin memakai faktorSaatPin snapshot).`,
    `Buku dipakai proyek ini: ${book.id} — ${book.region}, ${book.period} (sumber: ${book.source}, faktor ${book.factor}).`,
    snap
      ? `Snapshot terpin: dataset ${snap.datasetId} versi ${snap.versiDatasetDipin} @ ${snap.dikunciPada} (hash ${snap.hashSnapshot}, ${snap.hargaEfektif.length} harga beku).`
      : "Snapshot proyek: belum dipin (harga mengikuti master × faktor buku harga terkini).",
  ];
  const sections: Section[] = [
    {
      title: "Buku harga tersedia (PRICE_BOOKS)",
      columns: [col("ID Buku Harga", "text"), col("Wilayah", "text"), col("Periode", "text"), col("Sumber", "text"), col("Faktor", "num"), col("Keterangan", "text")],
      rows: PRICE_BOOKS.map((b) => [b.id, b.region, b.period, b.source, b.factor, b.id === book.id ? "Dipakai proyek ini" : ""]),
    },
    {
      title: "Sumber harga & pin proyek",
      columns: [col("Uraian", "text"), col("Keterangan", "text")],
      rows: [
        ["Sumber harga tercatat (Info Proyek.sumberHarga)", p.info.sumberHarga?.trim() || "— belum diisi di Info Proyek —"],
        ["Buku harga dipakai", `${book.id} — ${book.region}, ${book.period} (faktor ${book.factor})`],
        ["Acuan proyek (Info Proyek.acuan)", p.info.acuan || "—"],
        ["Snapshot proyek terpin", snap ? `${snap.versiDatasetDipin} @ ${snap.dikunciPada} — hash ${snap.hashSnapshot} (${snap.hargaEfektif.length} harga beku)` : "— belum dipin —"],
      ],
    },
  ];
  if (snap) {
    sections.push({
      title: "Harga efektif beku snapshot proyek",
      columns: [col("Kode Sumber Daya", "text"), col("Satuan", "text"), col("Harga Dasar Saat Pin (Rp)", "money"), col("Faktor Saat Pin", "num"), col("Harga Efektif Beku (Rp)", "money"), col("Status Verifikasi Saat Pin", "text")],
      rows: snap.hargaEfektif.map((e) => [e.resourceId, e.satuan, e.hargaDasarSaatPin, e.faktorSaatPin, e.hargaEfektif, e.statusVerifikasiSaatPin]),
    });
  }
  return doc(ctx, "14", "Rekap survei dan sumber harga", "Perencanaan",
    "Rekap buku harga, sumber harga proyek, dan pin snapshot harga.",
    sections,
    { blockers, traces, signRole: signRoleOf(p) });
};

export const G1: Record<string, ReportBuilder> = {
  "01": rab,
  "02": rekapRab,
  "03": boq,
  "04": ahspReport,
  "05": daftarHarga("upah", "05", "Daftar harga upah", "Daftar harga sumber daya upah proyek beserta harga efektif dan sumbernya."),
  "06": daftarHarga("bahan", "06", "Daftar harga bahan", "Daftar harga sumber daya bahan proyek beserta harga efektif dan sumbernya."),
  "07": daftarHarga("alat", "07", "Daftar harga alat", "Daftar harga sumber daya alat proyek beserta harga efektif dan sumbernya."),
  "08": backupVolume,
  "09": rekapVolume,
  "10": biayaAlat,
  "11": smkk,
  "12": hps,
  "13": kertasKerja,
  "14": rekapSurvei,
};
