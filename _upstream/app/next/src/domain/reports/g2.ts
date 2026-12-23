// G2 Dokumen60 (ID 15-19): kebutuhan sumber daya + BBS + rekap besi.
// Satu sumber: resourceNeeds()/ahspCalc (compute.ts) dan p.bbs via bbsLength/bbsWeight/bbsTotal (integration.ts).
import { ahspCalc, projectResources, resourceNeeds, type Need } from "../compute";
import { barWeightPerM, bbsLength, bbsTotal, bbsWeight } from "../integration";
import type { BbsRow, Resource } from "../types";
import {
  doc,
  heldSection,
  itemRows,
  pcell,
  scl,
  sumOf,
  type ReportBuilder,
  type ReportCtx,
  type Section,
} from "./contract";

type Kind = Resource["kind"];

// Harga efektif per sumber daya dari ahspCalc (jalur sama dengan resourceNeeds); cadangan bila qty agregat = 0.
function effPriceMap(ctx: ReportCtx): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of itemRows(ctx.c)) {
    if (!r.ahsp) continue;
    const calc = ahspCalc(r.ahsp, 0, ctx.p.priceOv, ctx.p);
    if (!calc) continue;
    for (const l of calc.lines) m.set(l.r.id, l.effPrice);
  }
  return m;
}

function needsBuilder(id: string, title: string, kind: Kind, label: string, purpose: string): ReportBuilder {
  return (ctx) => {
    const { p, c } = ctx;
    // Basis kanonis bila tersedia: kebutuhan dari DTO (pembagi sudah diterapkan mesin).
    const canonNeeds = ctx.canon?.needs;
    const needs: { r: Resource; qty: number; amount: number; eff?: number }[] = canonNeeds
      ? canonNeeds.flatMap((n) => {
          const r = projectResources(p).find((x) => x.id === n.code);
          return r && r.kind === kind ? [{ r, qty: n.qty, amount: n.amount, eff: n.unitPrice }] : [];
        })
      : resourceNeeds(p).filter((n) => n.r.kind === kind);
    const traces = [
      `Sumber: resourceNeeds(p) (compute.ts) = Σ volume pekerjaan × koefisien AHSP via ahspCalc(ahsp,0,priceOv,p), difilter r.kind="${kind}".`,
      `Harga efektif = amount/qty dari resourceNeeds() (effPrice ahspCalc: override proyek/snapshot/buku harga); bila qty=0, dari peta effPrice ahspCalc.`,
      `Jumlah = pcell(amount,3,4) (qty×harga efektif); kaki = scl(total,5) hanya uang Rp — kuantitas per satuan tetap per baris, tidak dijumlah lintas satuan.`,
    ];
    if (!needs.length) {
      const hasAhsp = itemRows(c).some((r) => !!r.ahsp);
      const msg = hasAhsp
        ? `Belum ada kebutuhan ${label}: tidak ada komponen AHSP berjenis ${kind} pada proyek ini, sehingga kebutuhan ${label} tidak dapat dilaporkan (bukan Rp0). Petunjuk: periksa AHSP pekerjaan di panel RAB/database dan pastikan komponen ${label} terpasang dengan koefisien sah.`
        : `Belum ada kebutuhan ${label}: proyek tidak memakai AHSP (harga langsung / belum ada item AHSP), sehingga kebutuhan ${label} tidak dapat dihitung dari analisa — tidak ada angka yang dikarang. Petunjuk: pasang AHSP pada pekerjaan (panel RAB/database) agar kebutuhan ${label} terhitung dari volume × koefisien AHSP.`;
      return doc(ctx, id, title, "Perencanaan", purpose, [heldSection(title, msg)], {
        blockers: [msg],
        traces,
      });
    }
    const effMap = effPriceMap(ctx);
    const rows = needs.map((n) => {
      const eff = "eff" in n && n.eff !== undefined ? n.eff : n.qty !== 0 ? n.amount / n.qty : (effMap.get(n.r.id) ?? n.r.price);
      return [n.r.id, n.r.name, n.r.unit, n.qty, eff, pcell(n.amount, 3, 4)];
    });
    const total = sumOf(needs.map((n) => n.amount));
    const section: Section = {
      title,
      note: `Kebutuhan per baris sumber daya sesuai satuannya masing-masing (satuan apa adanya dari master/proyek); kaki hanya menjumlahkan uang (Rp).`,
      columns: [
        { label: "Kode", kind: "text" },
        { label: "Sumber daya", kind: "text" },
        { label: "Satuan", kind: "text" },
        { label: "Kebutuhan", kind: "num" },
        { label: "Harga efektif (Rp)", kind: "money" },
        { label: "Jumlah (Rp)", kind: "money" },
      ],
      rows,
      foot: [["TOTAL", "", "", null, "Jumlah (Rp)", scl(total, 5)]],
    };
    return doc(ctx, id, title, "Perencanaan", purpose, [section], { traces, terbilang: total });
  };
}

// Baris BBS turunan — dipakai bersama ID 18 dan 19 agar rekap memakai baris yang sama persis.
interface BbsDerived {
  r: BbsRow;
  pekerjaan: string;
  length: number;
  totalLength: number;
  perM: number;
  weight: number;
}
function derivedBbs(ctx: ReportCtx): BbsDerived[] {
  const { p, c } = ctx;
  return (p.bbs ?? []).map((r) => {
    const length = bbsLength(r);
    return {
      r,
      pekerjaan: c.byId.get(r.itemId)?.name ?? r.itemId,
      length,
      totalLength: length * r.qty,
      perM: barWeightPerM(r.diameter),
      weight: bbsWeight(r),
    };
  });
}

const EMPTY_BBS_MSG =
  "BBS kosong: belum ada baris Bar Bending Schedule pada proyek (p.bbs kosong), sehingga berat besi tidak dapat dilaporkan (bukan 0 kg). Petunjuk: isi BBS lewat panel BBS/database pada pekerjaan pembesian — tambah batang (mark, diameter, bentuk, A/B/C/kait/lap dalam m, jumlah) — lalu kembali ke laporan.";

const bbsTraces = [
  "Sumber: baris p.bbs; pekerjaan via c.byId.get(itemId). Panjang/btg = bbsLength(r) = a+b+c+hook+lap (m); berat = bbsWeight(r) = 0,006165·diameter²×panjang×qty (integration.ts, barWeightPerM).",
  "Sel turunan: panjang total = pcell(panjang/btg×jumlah); berat = pcell(panjang total×berat/m) dengan cache bbsWeight(r); kaki = scl(total kolom) dan total berat = bbsTotal(p.bbs).",
];

const report18: ReportBuilder = (ctx) => {
  const derived = derivedBbs(ctx);
  if (!derived.length) {
    return doc(ctx, "18", "BBS", "Perencanaan", "Merinci Bar Bending Schedule per batang: panjang, jumlah, dan berat besi beton.", [heldSection("BBS", EMPTY_BBS_MSG)], {
      blockers: [EMPTY_BBS_MSG],
      traces: bbsTraces,
    });
  }
  const totalBatang = sumOf(derived.map((d) => d.r.qty));
  const totalLength = sumOf(derived.map((d) => d.totalLength));
  const totalWeight = bbsTotal(ctx.p.bbs ?? []);
  const section: Section = {
    title: "Bar Bending Schedule",
    note: "Panjang/btg dan A/B/C/kait/lap dalam meter; berat per baris dihitung bbsWeight(r).",
    columns: [
      { label: "Pekerjaan", kind: "text" },
      { label: "Mark", kind: "text" },
      { label: "Diameter (mm)", unit: "mm", kind: "num" },
      { label: "Bentuk", kind: "text" },
      { label: "Panjang/btg (m)", unit: "m", kind: "num" },
      { label: "Jumlah (btg)", kind: "num" },
      { label: "Panjang total (m)", unit: "m", kind: "num" },
      { label: "Berat/m (kg/m)", unit: "kg/m", kind: "num" },
      { label: "Berat (kg)", unit: "kg", kind: "num" },
    ],
    rows: derived.map((d) => [
      d.pekerjaan,
      d.r.mark,
      d.r.diameter,
      d.r.shape,
      d.length,
      d.r.qty,
      pcell(d.totalLength, 4, 5),
      d.perM,
      pcell(d.weight, 6, 7),
    ]),
    foot: [["TOTAL", "", "", "", "", scl(totalBatang, 5), scl(totalLength, 6), null, scl(totalWeight, 8)]],
  };
  return doc(ctx, "18", "BBS", "Perencanaan", "Merinci Bar Bending Schedule per batang: panjang, jumlah, dan berat besi beton.", [section], {
    traces: bbsTraces,
  });
};

const report19: ReportBuilder = (ctx) => {
  const derived = derivedBbs(ctx);
  if (!derived.length) {
    return doc(ctx, "19", "Rekap besi", "Perencanaan", "Merekap besi per diameter: total batang, panjang, dan berat dari baris BBS yang sama.", [heldSection("Rekap besi", EMPTY_BBS_MSG)], {
      blockers: [EMPTY_BBS_MSG],
      traces: [
        "Sumber: baris p.bbs yang sama dengan ID 18 via derivedBbs() (bbsLength/bbsWeight per baris) — agregat per diameter, bukan hitung ulang terpisah.",
        "Total batang = Σ qty; panjang total = Σ panjang/btg×qty; berat = Σ bbsWeight(r) = panjang total×barWeightPerM(diameter) (pcell).",
      ],
    });
  }
  const groups = new Map<number, { diameter: number; marks: Set<string>; batang: number; totalLength: number; weight: number }>();
  for (const d of derived) {
    const g = groups.get(d.r.diameter) ?? { diameter: d.r.diameter, marks: new Set<string>(), batang: 0, totalLength: 0, weight: 0 };
    g.marks.add(d.r.mark);
    g.batang += d.r.qty;
    g.totalLength += d.totalLength;
    g.weight += d.weight;
    groups.set(d.r.diameter, g);
  }
  const ordered = [...groups.values()].sort((a, b) => a.diameter - b.diameter);
  const section: Section = {
    title: "Rekap besi per diameter",
    note: "Agregat dari baris BBS yang sama dengan ID 18; berat hanya dalam kg.",
    columns: [
      { label: "Diameter (mm)", unit: "mm", kind: "num" },
      { label: "Mark", kind: "text" },
      { label: "Jumlah batang (btg)", kind: "num" },
      { label: "Panjang total (m)", unit: "m", kind: "num" },
      { label: "Berat/m (kg/m)", unit: "kg/m", kind: "num" },
      { label: "Berat (kg)", unit: "kg", kind: "num" },
    ],
    rows: ordered.map((g) => [g.diameter, [...g.marks].sort().join(", "), g.batang, g.totalLength, barWeightPerM(g.diameter), pcell(g.weight, 3, 4)]),
    foot: [[
      "TOTAL",
      "",
      scl(sumOf(ordered.map((g) => g.batang)), 2),
      scl(sumOf(ordered.map((g) => g.totalLength)), 3),
      null,
      scl(sumOf(ordered.map((g) => g.weight)), 5),
    ]],
  };
  return doc(ctx, "19", "Rekap besi", "Perencanaan", "Merekap besi per diameter: total batang, panjang, dan berat dari baris BBS yang sama.", [section], {
    traces: [
      "Sumber: baris p.bbs yang sama dengan ID 18 via derivedBbs() (bbsLength/bbsWeight per baris) — agregat per diameter, bukan hitung ulang terpisah.",
      "Total batang = Σ qty; panjang total = Σ panjang/btg×qty; berat = Σ bbsWeight(r) = panjang total×barWeightPerM(diameter) (pcell). Kaki memakai scl per kolom (btg/m/kg terpisah, tidak dicampur).",
    ],
  });
};

export const G2: Record<string, ReportBuilder> = {
  "15": needsBuilder("15", "Kebutuhan material", "bahan", "material", "Merinci kebutuhan material dari volume pekerjaan × koefisien AHSP beserta nilai uangnya."),
  "16": needsBuilder("16", "Kebutuhan tenaga kerja", "upah", "tenaga kerja", "Merinci kebutuhan tenaga kerja dari volume pekerjaan × koefisien AHSP beserta nilai uangnya."),
  "17": needsBuilder("17", "Kebutuhan peralatan", "alat", "peralatan", "Merinci kebutuhan peralatan dari volume pekerjaan × koefisien AHSP beserta nilai uangnya."),
  "18": report18,
  "19": report19,
};
