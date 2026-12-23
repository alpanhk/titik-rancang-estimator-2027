// G3 Dokumen60 (ID 20–26): dokumen penawaran + RAP. Satu sumber data: compute()/summarize().
// Realitas data: hanya SATU daftar harga proyek (master × buku harga + priceOv + snapshot terpin) —
// tidak ada daftar harga penawaran terpisah di model (lihat types.ts Project.priceOv). Karena itu
// 20–22 memakai harga proyek berjalan apa adanya (jejak basis wajib jujur) dan menahan final
// (blockers) bila priceOv kosong, tanpa mengarang angka penawaran.
import { ahspCalc, ohpPct, projectResources, snapshotPriceOf } from "../compute";
import { AHSP_MAP } from "@/data/master";
import { analysisRate, canonicalAnalysisForCode } from "../n3canonical";
import type { Project } from "../types";
import {
  canonDirectAmount, canonDirectUnit, canonFactor, canonGroupAmount, canonItemAmount, canonItemPrice,
  chapterRows, descendantItemRows, doc, heldSection, itemRows, pcell, pctcell, pctOf, scl,
  type Cell, type ReportBuilder, type ReportCtx, type Section,
} from "./contract";

/** Jumlah langsung (basis RAP) satu baris bab/item: kanonis bila ada, legacy bila tidak. */
const chapterDirect = (ctx: ReportCtx, r: ReturnType<typeof chapterRows>[number]): number =>
  r.type === "item" ? canonDirectAmount(ctx, r) : descendantItemRows(ctx.c, r).reduce((s, x) => s + canonDirectAmount(ctx, x), 0);

export const BID_BLOCKER =
  "Belum ada harga penawaran terpisah dari RAB pemilik; isi override harga penawaran di Database Harga (per proyek) agar dokumen ini berbeda — final ditahan sampai itu ada.";

const hasBidOverride = (p: Project): boolean => !!p.priceOv && Object.keys(p.priceOv).length > 0;
const bidBlockers = (ctx: ReportCtx): string[] => (hasBidOverride(ctx.p) ? [] : [BID_BLOCKER]);
const emptyBlockers = (ctx: ReportCtx): string[] =>
  ctx.c.nItems > 0 ? [] : ["Belum ada pekerjaan dalam proyek — tambah pekerjaan pada RAB sebelum dokumen ini diterbitkan."];

function bidTraces(ctx: ReportCtx): string[] {
  const { p } = ctx;
  const n = p.priceOv ? Object.keys(p.priceOv).length : 0;
  return [
    `Basis harga penawaran = dokumen proyek saat ini: compute() dengan daftar harga proyek berjalan (master${p.info.priceBookId ? ` × faktor buku harga ${p.info.priceBookId}` : " × faktor buku harga berjalan"} + override priceOv + snapshotProyek bila terpin; urutan efektif priceOv > snapshot > master×faktor). Model tidak punya daftar harga penawaran terpisah, jadi harga penawaran di dokumen ini adalah harga proyek berjalan itu — tidak dikarang dan tidak dibuatkan daftar kedua.`,
    `priceOv (override harga per proyek di Database Harga): ${n > 0 ? `${n} entri terisi (${Object.keys(p.priceOv ?? {}).sort().join(", ")}) — override inilah yang membedakan harga penawaran dari harga master/pemilik` : "kosong — belum ada harga penawaran terpisah dari RAB pemilik (final ditahan, lihat blockers)"}.`,
  ];
}

const codesUsed = (ctx: ReportCtx): string[] => {
  const seen = new Set<string>();
  for (const r of itemRows(ctx.c)) if (r.ahsp && !seen.has(r.ahsp)) seen.add(r.ahsp);
  return [...seen].sort((a, b) => a.localeCompare(b));
};
const unknownBlockers = (ctx: ReportCtx, codes: string[]): string[] =>
  codes
    .filter((code) => !ahspCalc(code, ohpPct(ctx.p), ctx.p.priceOv, ctx.p))
    .map((code) => `AHSP ${code} tidak ditemukan di database proyek/master — lengkapi master atau ganti kode AHSP pada pekerjaan terkait sebelum final.`);

/** Baris footer: label di labelCol, nilai di amountCol, selebihnya null (selaras jumlah kolom section). */
const footRow = (ncols: number, labelCol: number, label: string, amountCol: number, amount: Cell): Cell[] => {
  const row: Cell[] = Array<Cell>(ncols).fill(null);
  row[labelCol] = label;
  row[amountCol] = amount;
  return row;
};

/** Footer summarize 7 baris ala RAB (A/X/DPP/PPN/total akhir/dibulatkan/pembulatan). */
const rabFoot = (ctx: ReportCtx, aCell: Cell): Cell[][] => {
  const s = ctx.sum;
  return [
    ["", "Jumlah (A — sebelum pajak)", "", null, null, aCell],
    ["", "Pekerjaan tidak dikenakan pajak (X)", "", null, null, s.x],
    ["", "Dasar pengenaan pajak (A − X)", "", null, null, s.dpp],
    ["", `PPN ${s.ppnRate}%`, "", null, null, s.pajak],
    ["", "Total akhir", "", null, null, s.totalAkhir],
    ["", "Dibulatkan", "", null, null, s.bulat],
    ["", "Pembulatan (koreksi)", "", null, null, s.pembulatan],
  ];
};
const RAB_COLS = [
  { label: "No", kind: "text" as const, width: 56 },
  { label: "Uraian Pekerjaan", kind: "text" as const },
  { label: "Sat", kind: "text" as const, width: 44 },
  { label: "Volume", kind: "num" as const },
  { label: "Harga Satuan Penawaran (Rp)", kind: "money" as const },
  { label: "Jumlah Harga (Rp)", kind: "money" as const },
];

// 20 — RAB penawaran: struktur RAB penuh dari compute (harga proyek berjalan, sudah termasuk priceOv).
const rabPenawaran: ReportBuilder = (ctx) => {
  const rows: Cell[][] = ctx.c.rows.map((r) =>
    r.type === "group"
      ? [r.no, r.name, "", null, null, canonGroupAmount(ctx, r)]
      : [r.path, r.name, r.unit, r.volume, canonItemPrice(ctx, r), pcell(canonItemAmount(ctx, r), 3, 4)],
  );
  const section: Section = {
    title: "Rincian RAB Penawaran",
    note: "Harga satuan = harga proyek berjalan termasuk priceOv; jumlah item = volume × harga satuan.",
    columns: RAB_COLS,
    rows,
    // A dari summarize apa adanya (bukan scl): kolom Jumlah memuat subtotal bab, SUM kolom .xlsx akan menggandakan.
    foot: rabFoot(ctx, ctx.sum.a),
  };
  return doc(ctx, "20", "RAB penawaran", "Penawaran",
    "Rencana anggaran biaya lengkap dengan harga penawaran berjalan untuk dokumen penawaran.",
    [section],
    {
      blockers: [...bidBlockers(ctx), ...emptyBlockers(ctx)],
      traces: [...bidTraces(ctx), "Jumlah tiap item memakai pcell (volume × harga satuan penawaran); baris bab = agregat compute() apa adanya. Footer A/X/DPP/PPN/total akhir/dibulatkan/pembulatan dari summarize()."],
      terbilang: ctx.sum.bulat,
    });
};

// 21 — Daftar kuantitas dan harga penawaran: item saja + footer.
const daftarKuantitasHargaPenawaran: ReportBuilder = (ctx) => {
  const rows: Cell[][] = itemRows(ctx.c).map((r) => [r.path, r.name, r.unit, r.volume, canonItemPrice(ctx, r), pcell(canonItemAmount(ctx, r), 3, 4)]);
  const section: Section = {
    title: "Daftar Kuantitas dan Harga Penawaran per Pekerjaan",
    note: "Hanya baris pekerjaan (tanpa baris bab); harga satuan penawaran = harga proyek berjalan.",
    columns: RAB_COLS,
    rows,
    foot: rabFoot(ctx, scl(ctx.sum.a, 5)),
  };
  return doc(ctx, "21", "Daftar kuantitas dan harga penawaran", "Penawaran",
    "Daftar per pekerjaan berisi volume, harga satuan penawaran, dan jumlah harga penawaran.",
    [section],
    {
      blockers: [...bidBlockers(ctx), ...emptyBlockers(ctx)],
      traces: [...bidTraces(ctx), "Jumlah tiap baris memakai pcell (volume × harga satuan penawaran); total A pada footer memakai scl atas kolom jumlah baris pekerjaan."],
      terbilang: ctx.sum.bulat,
    });
};

// 22 — AHSP penawaran: ahspCalc per kode terpakai dengan harga efektif proyek (priceOv ikut).
const ahspPenawaran: ReportBuilder = (ctx) => {
  const { p } = ctx;
  const pc = ohpPct(p);
  const codes = codesUsed(ctx);
  const sections: Section[] = codes.map((code) => {
    const canonCalc = ctx.canon?.request ? canonicalAnalysisForCode(ctx.canon.request, code) : null;
    if (canonCalc) {
      const def = p.customAhsp?.find((a) => a.code === code) ?? AHSP_MAP.get(code);
      const resById = new Map(projectResources(p).map((r) => [r.id, r]));
      const kindOf = (rid: string) => resById.get(rid)?.kind ?? "";
      const rowsC: Cell[][] = canonCalc.lines.map((l) => {
        const res = resById.get(l.code);
        const effCoef = l.divisor !== 0 ? l.coef / l.divisor : l.coef;
        const overridden = (p.priceOv && Object.prototype.hasOwnProperty.call(p.priceOv, l.code)) || snapshotPriceOf(p, l.code) !== undefined;
        return [l.code, res?.name ?? l.code, kindOf(l.code), res?.unit ?? "", effCoef, l.unitPrice, pcell(l.amount, 4, 5), overridden ? "efektif proyek (override/snapshot)" : "master × faktor buku harga"];
      });
      const byKind = (k: string) => canonCalc.lines.filter((l) => kindOf(l.code) === k).reduce((s, l) => s + l.amount, 0);
      const allocTotal = canonCalc.hsp * canonFactor(ctx);
      const missingNote = canonCalc.missing.length ? ` Komponen hilang dari master/proyek: ${canonCalc.missing.join(", ")} (harga satuan tidak lengkap sampai komponen dilengkapi).` : "";
      return {
        title: `${code} — ${def?.name ?? code} (${def?.unit ?? ""})`,
        note: `Komponen × harga efektif (priceOv > snapshot > master×faktor)${canonCalc.divisorZero ? ", pembagi 0 diperlakukan 1" : ""} + markup overhead/profit proyek sekali.${missingNote}`,
        columns: [
          { label: "Kode", kind: "text" as const },
          { label: "Sumber Daya", kind: "text" as const },
          { label: "Jenis", kind: "text" as const },
          { label: "Sat", kind: "text" as const },
          { label: "Koefisien", kind: "num" as const },
          { label: "Harga Efektif (Rp)", kind: "money" as const },
          { label: "Jumlah (Rp)", kind: "money" as const },
          { label: "Keterangan Harga", kind: "text" as const },
        ],
        rows: rowsC,
        foot: [
          footRow(8, 1, "Subtotal upah", 6, byKind("upah")),
          footRow(8, 1, "Subtotal bahan", 6, byKind("bahan")),
          footRow(8, 1, "Subtotal alat", 6, byKind("alat")),
          footRow(8, 1, "Langsung (upah + bahan + alat)", 6, canonCalc.perUnit),
          footRow(8, 1, `Overhead dan keuntungan proyek (${pc}%)`, 6, allocTotal - canonCalc.perUnit),
          footRow(8, 1, "Harga satuan penawaran (total)", 6, allocTotal),
        ],
      } satisfies Section;
    }
    const calc = ahspCalc(code, pc, p.priceOv, p);
    if (!calc) {
      return {
        title: `${code} — AHSP tidak ditemukan`,
        columns: [{ label: "Keterangan", kind: "text" as const }],
        rows: [[`Kode AHSP ${code} tidak ada di database proyek/master — lengkapi master atau ganti kode pada pekerjaan terkait.`]],
      } satisfies Section;
    }
    const rows: Cell[][] = calc.lines.map((l) => [
      l.r.id, l.r.name, l.r.kind, l.r.unit, l.coef, l.effPrice, pcell(l.amount, 4, 5),
      l.overridden ? "efektif proyek (override/snapshot)" : "master × faktor buku harga",
    ]);
    const missingNote = calc.missing.length ? ` Komponen hilang dari master/proyek: ${calc.missing.join(", ")} (harga satuan tidak lengkap sampai komponen dilengkapi).` : "";
    return {
      title: `${code} — ${calc.a.name} (${calc.a.unit})`,
      note: `Komponen × harga efektif (priceOv > snapshot > master×faktor) + markup overhead/profit proyek ${pc}%.${missingNote}`,
      columns: [
        { label: "Kode", kind: "text" as const },
        { label: "Sumber Daya", kind: "text" as const },
        { label: "Jenis", kind: "text" as const },
        { label: "Sat", kind: "text" as const },
        { label: "Koefisien", kind: "num" as const },
        { label: "Harga Efektif (Rp)", kind: "money" as const },
        { label: "Jumlah (Rp)", kind: "money" as const },
        { label: "Keterangan Harga", kind: "text" as const },
      ],
      rows,
      foot: [
        footRow(8, 1, "Subtotal upah", 6, calc.upah),
        footRow(8, 1, "Subtotal bahan", 6, calc.bahan),
        footRow(8, 1, "Subtotal alat", 6, calc.alat),
        footRow(8, 1, "Langsung (upah + bahan + alat)", 6, calc.direct),
        footRow(8, 1, `Overhead dan keuntungan proyek (${pc}%)`, 6, calc.ohp),
        footRow(8, 1, "Harga satuan penawaran (total)", 6, calc.total),
      ],
    } satisfies Section;
  });
  const blockers = [...bidBlockers(ctx), ...unknownBlockers(ctx, codes), ...emptyBlockers(ctx)];
  if (sections.length === 0) {
    sections.push(heldSection("AHSP Penawaran", "Belum ada pekerjaan yang memakai AHSP — rincian AHSP penawaran tidak dapat dibuat dari data saat ini. Pilih AHSP pada pekerjaan (panel RAB/Database Master) bila dokumen analisa per satuan diperlukan; pekerjaan harga langsung tetap tercantum di ID 21."));
  }
  if (codes.length === 0 && ctx.c.nItems > 0) {
    blockers.push("Belum ada pekerjaan yang memakai AHSP — rincian AHSP penawaran kosong; pilih AHSP pada pekerjaan bila dokumen analisa per satuan diperlukan (pekerjaan harga langsung tetap tercantum di ID 21).");
  }
  return doc(ctx, "22", "AHSP penawaran", "Penawaran",
    "Analisa harga satuan penawaran per kode AHSP terpakai dengan harga efektif proyek.",
    sections,
    {
      blockers,
      traces: [...bidTraces(ctx), "Per kode terpakai: ahspCalc(code, ohpPct(p), p.priceOv, p) — jumlah komponen memakai pcell (koefisien × harga efektif), harga satuan total = langsung + overhead/profit proyek. Pekerjaan harga langsung tanpa AHSP tidak punya rincian komponen di dokumen ini."],
    });
};

// 23 — RAP: dasar biaya langsung per item (volume × direct), tanpa markup AHSP sesuai summarize.rap.
const rap: ReportBuilder = (ctx) => {
  const rows: Cell[][] = itemRows(ctx.c).map((r) => [r.path, r.name, r.unit, r.volume, canonDirectUnit(ctx, r), pcell(canonDirectAmount(ctx, r), 3, 4)]);
  const section: Section = {
    title: "Rincian RAP per Pekerjaan (Biaya Langsung)",
    note: "Jumlah langsung per pekerjaan = volume × harga satuan langsung (direct), sebelum overhead/profit dan sebelum PPN.",
    columns: [
      { label: "No", kind: "text" as const, width: 56 },
      { label: "Uraian Pekerjaan", kind: "text" as const },
      { label: "Sat", kind: "text" as const, width: 44 },
      { label: "Volume", kind: "num" as const },
      { label: "Harga Satuan Langsung (Rp)", kind: "money" as const },
      { label: "Jumlah Langsung (Rp)", kind: "money" as const },
    ],
    rows,
    foot: [
      footRow(6, 0, "RAP — total biaya langsung", 5, scl(ctx.sum.rap, 5)),
      footRow(6, 0, "Jumlah sebelum pajak (A)", 5, ctx.sum.a),
      footRow(6, 0, "Selisih ke total sebelum pajak (A − RAP)", 5, ctx.sum.a - ctx.sum.rap),
    ],
  };
  return doc(ctx, "23", "RAP", "Penawaran",
    "Rencana anggaran pelaksanaan berbasis total biaya langsung per pekerjaan tanpa markup overhead/profit AHSP.",
    [section],
    {
      blockers: emptyBlockers(ctx),
      traces: [ctx.canon ? "RAP kanonis = Σ (volume × direct kanonis) per item; footer RAP memakai scl atas kolom jumlah langsung. Direct kanonis: komponen AHSP per satuan (termasuk pembagi) dan harga langsung apa adanya sebagai dasar. RAP di sini belum termasuk PPN dan tidak dibulatkan. Selisih A − RAP pada footer adalah markup proyek yang diterapkan sekali, bukan komponen RAP." : "RAP = summarize(p).rap = compute(p).totalDirect = Σ (volume × direct) per item; footer RAP memakai scl atas kolom jumlah langsung. Direct dari ahspCalc().direct; untuk item harga langsung tanpa AHSP compute() memakai price/(1+ohpPct/100) (asumsi harga langsung sudah termasuk penambahan biaya — lihat Summary.rap di compute.ts). RAP di sini belum termasuk PPN dan tidak dibulatkan. Selisih A − RAP pada footer adalah informasi overhead/profit tertanam, bukan komponen RAP."],
      terbilang: ctx.sum.rap,
    });
};

// 24 — Rekap RAP: per bab level-0 totalDirect + bobot % dari rap (tanpa pembulatan).
const rekapRap: ReportBuilder = (ctx) => {
  const rows: Cell[][] = chapterRows(ctx.c).map((r) => {
    const amt = chapterDirect(ctx, r);
    return [
      r.type === "group" ? r.no : r.path,
      r.name,
      amt,
      pctOf(amt, ctx.sum.rap),
    ];
  });
  const section: Section = {
    title: "Rekap RAP per Bab",
    note: "Bab level-0 sesuai perhitungan (pekerjaan level-0 langsung ikut sebagai baris sendiri); bobot = jumlah bab ÷ total RAP × 100.",
    columns: [
      { label: "No", kind: "text" as const, width: 56 },
      { label: "Uraian Bab", kind: "text" as const },
      { label: "Jumlah RAP (Rp)", kind: "money" as const },
      { label: "Bobot (%)", kind: "pct" as const },
    ],
    rows,
    foot: [["", "Total RAP", scl(ctx.sum.rap, 2), ctx.sum.rap > 0 ? 100 : null]],
  };
  return doc(ctx, "24", "Rekap RAP", "Penawaran",
    "Rekap biaya langsung (RAP) per bab level-0 beserta bobotnya terhadap total RAP.",
    [section],
    {
      blockers: emptyBlockers(ctx),
      traces: ["Jumlah per bab = Row.totalDirect agregat bab level-0 dari compute() (satu sumber, bukan hitung ulang); total footer = summarize(p).rap. RAP ditampilkan apa adanya tanpa pembulatan (bukan sum.bulat); terbilang diisi dengan rap apa adanya. Bobot % adalah angka cache bab/total RAP — kontrak tidak menyediakan formula pembagi total footer, sehingga bobot tidak memakai pctcell."],
      terbilang: ctx.sum.rap,
    });
};

// 25 — Perbandingan RAB penawaran vs RAP per bab/total. Basis RAB = c.total/sum.a (sebelum PPN).
const perbandingan: ReportBuilder = (ctx) => {
  const rows: Cell[][] = chapterRows(ctx.c).map((r) => {
    const rabAmt = canonGroupAmount(ctx, r);
    const rapAmt = chapterDirect(ctx, r);
    return [
      r.type === "group" ? r.no : r.path,
      r.name,
      rabAmt,
      rapAmt,
      rabAmt - rapAmt,
    ];
  });
  const section: Section = {
    title: "Perbandingan per Bab",
    note: "Selisih = RAB penawaran − RAP (overhead/profit tertanam per bab).",
    columns: [
      { label: "No", kind: "text" as const, width: 56 },
      { label: "Uraian Bab", kind: "text" as const },
      { label: "RAB Penawaran (Rp)", kind: "money" as const },
      { label: "RAP (Rp)", kind: "money" as const },
      { label: "Selisih (Rp)", kind: "money" as const },
    ],
    rows,
    foot: [["", "Total", scl(ctx.sum.a, 2), scl(ctx.sum.rap, 3), scl(ctx.sum.a - ctx.sum.rap, 4)]],
  };
  return doc(ctx, "25", "Perbandingan RAB penawaran RAP", "Penawaran",
    "Perbandingan per bab antara total harga satuan proyek (RAB penawaran sebelum pajak), RAP biaya langsung, dan selisihnya.",
    [section],
    {
      blockers: emptyBlockers(ctx),
      traces: [
        "Basis kolom RAB Penawaran = c.total = sum.a (Σ jumlah harga satuan seluruh item sebelum PPN, sudah termasuk markup overhead/profit AHSP dari compute()) — bukan sum.totalAkhir dan bukan sum.bulat. Kolom RAP = sum.rap = c.totalDirect (biaya langsung); selisih = RAB − RAP adalah overhead/profit tertanam sesuai compute() (untuk item harga langsung, porsi tertanam mengikuti fallback direct di compute()).",
        "Total footer memakai scl atas kolom bab level-0; selisih per baris adalah angka cache RAB−RAP karena kontrak tidak menyediakan formula pengurang. Bila priceOv kosong, kolom RAB penawaran tetap sama dengan RAB pemilik proyek berjalan (lihat jejak basis harga ID 20).",
      ],
    });
};

// 26 — Overhead dan keuntungan: tarif proyek + markup per AHSP + total nilai (sum.a − sum.rap).
const overheadKeuntungan: ReportBuilder = (ctx) => {
  const { p } = ctx;
  const pc = ohpPct(p);
  const codes = codesUsed(ctx);
  const calcs = codes.map((code) => {
    const cc = ctx.canon?.request ? canonicalAnalysisForCode(ctx.canon.request, code) : null;
    if (cc) {
      const a = p.customAhsp?.find((x) => x.code === code) ?? AHSP_MAP.get(code);
      if (!a) return { code, calc: null };
      const allocTotal = cc.hsp * canonFactor(ctx);
      return { code, calc: { a, direct: cc.perUnit, ohp: allocTotal - cc.perUnit, total: allocTotal } };
    }
    return { code, calc: ahspCalc(code, pc, p.priceOv, p) };
  });

  const tarif: Section = {
    title: "Tarif Overhead dan Keuntungan Proyek",
    note: "Tarif gabungan = overhead + profit proyek — tarif markup yang diterapkan pada analisa.",
    columns: [
      { label: "Komponen", kind: "text" as const },
      { label: "Tarif (%)", kind: "pct" as const },
    ],
    rows: [
      ["Overhead (info.overhead)", p.info.overhead || 0],
      ["Keuntungan (info.profit)", p.info.profit || 0],
      ["Total markup proyek (ohpPct)", pc],
    ],
  };

  const perAhsp: Section = {
    title: "Markup per AHSP Terpakai (per Satuan)",
    note: "Markup per satuan = total − langsung; markup efektif = markup ÷ langsung. Nilai per satuan tidak dijumlah lintas kode/satuan.",
    columns: [
      { label: "Kode AHSP", kind: "text" as const },
      { label: "AHSP", kind: "text" as const },
      { label: "Sat", kind: "text" as const },
      { label: "Harga Langsung per Satuan (Rp)", kind: "money" as const },
      { label: "Markup per Satuan (Rp)", kind: "money" as const },
      { label: "Harga Satuan Total (Rp)", kind: "money" as const },
      { label: "Markup Efektif (%)", kind: "pct" as const },
    ],
    rows: calcs.map(({ code, calc }): Cell[] =>
      calc
        ? [code, calc.a.name, calc.a.unit, calc.direct, calc.ohp, calc.total, pctcell(pctOf(calc.ohp, calc.direct), 4, 3)]
        : [code, "(tidak ditemukan di database proyek/master)", "", null, null, null, null],
    ),
  };

  const sections: Section[] = [tarif, perAhsp];
  const internal = calcs.filter(({ calc }) => calc && calc.a.overhead !== undefined);
  if (internal.length > 0) {
    sections.push({
      title: "Tarif Internal AHSP Tersimpan (K1)",
      note: "Tarif internal hanya hidup bila markup proyek nol; markup proyek > 0 mematikan tarif internal tanpa menimpanya.",
      columns: [
        { label: "Kode AHSP", kind: "text" as const },
        { label: "Tarif Internal Tersimpan (%)", kind: "pct" as const },
        { label: "Tarif Kanonis Efektif (%)", kind: "pct" as const },
      ],
      rows: internal.map(({ code, calc }) => [
        code,
        calc!.a.overhead ?? 0,
        analysisRate(p.info.overhead || 0, p.info.profit || 0, calc!.a.overhead || 0),
      ]),
    });
  }

  sections.push({
    title: "Total Nilai Overhead dan Keuntungan Proyek",
    note: "Total nilai = jumlah sebelum pajak dikurangi total biaya langsung (sebelum PPN); bukan penjumlahan markup per satuan lintas satuan.",
    columns: [
      { label: "Keterangan", kind: "text" as const },
      { label: "Jumlah (Rp)", kind: "money" as const },
    ],
    rows: [
      ["Jumlah sebelum pajak (A)", ctx.sum.a],
      ["Total biaya langsung (RAP)", ctx.sum.rap],
      ["Total nilai overhead dan keuntungan (A − RAP)", ctx.sum.a - ctx.sum.rap],
    ],
  });

  return doc(ctx, "26", "Overhead dan keuntungan", "Penawaran",
    "Tarif overhead/profit proyek, markup per AHSP terpakai, dan total nilai overhead tertanam dalam RAB sebelum pajak.",
    sections,
    {
      blockers: [...emptyBlockers(ctx), ...unknownBlockers(ctx, codes)],
      traces: [
        `Tarif gabungan ohpPct(p) = info.overhead (${p.info.overhead || 0}%) + info.profit (${p.info.profit || 0}%) = ${pc}%. Markup per AHSP dari ahspCalc(code, ${pc}%, p.priceOv, p): ohp = total − direct per satuan.`,
        "Total nilai overhead dan keuntungan = sum.a − sum.rap dari summarize() (sebelum PPN), setara Σ volume×ohp AHSP ditambah porsi tertanam item harga langsung sesuai fallback compute().",
        ...(internal.length > 0
          ? [`Tarif internal AHSP (K1) tersimpan pada kode: ${internal.map(({ code, calc }) => `${code} ${calc!.a.overhead ?? 0}% (kanonis efektif ${analysisRate(p.info.overhead || 0, p.info.profit || 0, calc!.a.overhead || 0)}%)`).join(", ")} — disebut hanya karena tersimpan.`]
          : []),
      ],
    });
};

export const G3: Record<string, ReportBuilder> = {
  "20": rabPenawaran,
  "21": daftarKuantitasHargaPenawaran,
  "22": ahspPenawaran,
  "23": rap,
  "24": rekapRap,
  "25": perbandingan,
  "26": overheadKeuntungan,
};
