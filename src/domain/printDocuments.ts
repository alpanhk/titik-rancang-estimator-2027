// Dokumen cetak dari model proyek bersama. Angka di sini tidak dihitung ulang: sama dengan layar dan Excel.
import { fmt, rp, terbilang } from "@/core/format";
import { ahspCalc, effPriceOfResource, ohpPct, projectAhsp, projectResources } from "./compute";
import { defaultPageSetup, type PrintableDocModel, type PrintableRowItem } from "./printLayout";
import { cashPolicy, isSmkkRow, projectCashFlow, projectSchedule, sheetModels, totalsFor, type SheetModel } from "./projectModel";
import type { DocumentPageSetup, Project } from "./types";
import { VOL_KINDS } from "./volume";
import { detailValue } from "./volumeSheet";

export const PRINT_DOCS = [
  ["rekap-proyek", "Rekapitulasi Proyek"], ["rekap-gedung", "Rekapitulasi per Gedung"], ["rab", "RAB"], ["backup-vol", "Backup Volume"], ["ahsp", "Analisa Harga Satuan (AHSP)"], ["hsd", "Harga Satuan Dasar (HSD)"],
  ["keb-bahan", "Kebutuhan Bahan"], ["keb-upah", "Kebutuhan Tenaga"], ["keb-alat", "Kebutuhan Alat"], ["rap", "Rencana Anggaran Pelaksanaan (RAP)"], ["smkk", "Biaya SMKK / K3"], ["jadwal", "Jadwal & Kurva S"], ["cash-flow", "Arus Kas"],
] as const;
export type PrintDocId = (typeof PRINT_DOCS)[number][0];
/** Cakupan: "semua", "gedung:<id>", atau "rab:<id>". */
export type PrintScope = string;
export function scopedSheets(p: Project, scope: PrintScope): SheetModel[] {
  const all = sheetModels(p);
  if (scope.startsWith("gedung:")) return all.filter((s) => s.buildingId === scope.slice(7));
  if (scope.startsWith("rab:")) return all.filter((s) => s.sheetId === scope.slice(4));
  return all;
}
/** Pengaturan halaman efektif; Jadwal bawaannya lanskap karena memuat garis waktu. */
export function setupFor(p: Project, doc: PrintDocId): DocumentPageSetup {
  const ps = p.printSettings;
  return { ...(ps?.defaultSetup ?? defaultPageSetup()), ...(doc === "jadwal" ? { orient: "landscape" as const } : {}), ...(ps?.byDocument?.[doc] ?? {}) };
}

const col = (label: string, widthWeight: number, align: "left" | "right" | "center" = "left", timeline = false) => ({ label, widthWeight, align, ...(timeline ? { timeline } : {}) });
const pct = (a: number, b: number) => (b > 0 ? `${fmt((a / b) * 100, 2)}%` : "–");

export function buildPrintableDocModel(p: Project, docId: PrintDocId, scope: PrintScope = "semua"): PrintableDocModel {
  const sheets = scopedSheets(p, scope), multi = sheetModels(p).length > 1;
  const title = PRINT_DOCS.find((d) => d[0] === docId)![1];
  const scopeName = scope.startsWith("gedung:") ? sheets[0]?.buildingName : scope.startsWith("rab:") && sheets[0] ? `${sheets[0].buildingName} — ${sheets[0].name}` : "";
  const t = totalsFor(p, sheets);
  const money = {
    summaryRows: [
      { label: "Jumlah sebelum PPN", value: `Rp ${rp(t.subtotal)}` },
      ...(t.nonPpn > 0 ? [{ label: "Bagian tidak kena PPN", value: `Rp ${rp(t.nonPpn)}` }, { label: "Dasar pengenaan pajak", value: `Rp ${rp(t.dpp)}` }] : []),
      { label: `PPN ${fmt(t.ppnRate, 2).replace(/,00$/, "")}%`, value: `Rp ${rp(t.ppn)}` }, { label: "Jumlah termasuk PPN", value: `Rp ${rp(t.total)}` }, { label: "Dibulatkan", value: `Rp ${rp(t.rounded)}`, bold: true },
    ],
    terbilangText: terbilang(t.rounded),
  };
  const base = {
    docId, docTitle: scopeName && multi ? `${title} — ${scopeName}` : title, projectName: p.info.name,
    projectMetaLines: [`Lokasi: ${p.info.lokasi || "–"}`, `Tahun anggaran: ${p.info.tahun}`, `Sumber harga: ${p.hsdMeta ? `${p.hsdMeta.kabupatenKota}, ${p.hsdMeta.periode}` : p.info.sumberHarga || "–"}`, ...(p.info.pemilik ? [`Pemilik: ${p.info.pemilik}`] : []), ...(p.sample ? ["DATA CONTOH — harga simulasi"] : [])],
    signatureBlocks: [{ role: "Menyetujui,", name: p.info.pemilik || "(............................)", title: "Pengguna Jasa" }, { role: "Disusun oleh,", name: "(............................)", title: "Quantity Surveyor" }],
  };
  const rows: PrintableRowItem[] = [];
  const head = (s: SheetModel, n: number) => { if (sheets.length > 1) rows.push({ id: `h-${s.sheetId}`, isGroupHeading: true, cells: Object.assign(Array<string>(n).fill(""), { 1: `${s.buildingName} — ${s.name}`.toUpperCase() }) }); };

  switch (docId) {
    case "rab": {
      for (const s of sheets) {
        head(s, 7);
        for (const m of s.rows) { const g = m.row.type === "group"; rows.push({ id: `${s.sheetId}/${m.row.id}`, isGroupHeading: g, cells: [g ? m.row.no : m.row.path, m.row.name, g ? "" : m.row.ahsp || "Langsung", g ? "" : m.row.unit, g ? "" : fmt(m.qty, 2), g ? "" : fmt(m.price, 2), fmt(m.total, 2)] }); }
        if (sheets.length > 1) rows.push({ id: `s-${s.sheetId}`, isSubtotal: true, cells: ["", `Jumlah ${s.buildingName} — ${s.name}`, "", "", "", "", fmt(s.total, 2)] });
      }
      return { ...base, ...money, rows, columns: [col("No", 8), col("Uraian Pekerjaan", 40), col("Kode AHSP", 11), col("Sat", 6, "center"), col("Volume", 11, "right"), col("Harga Satuan (Rp)", 15, "right"), col("Jumlah Harga (Rp)", 17, "right")] };
    }
    case "rekap-proyek":
    case "rekap-gedung": {
      const groups = new Map<string, SheetModel[]>();
      for (const s of sheets) groups.set(s.buildingId, [...(groups.get(s.buildingId) ?? []), s]);
      let i = 0;
      for (const list of groups.values()) {
        i++;
        const sum = list.reduce((a, s) => a + s.total, 0);
        rows.push({ id: `b${i}`, bold: true, isGroupHeading: docId === "rekap-proyek" && multi, cells: [String(i), list[0].buildingName, String(list.reduce((a, s) => a + s.c.nItems, 0)), fmt(sum, 2), pct(sum, t.subtotal)] });
        if (docId === "rekap-proyek") for (const [j, s] of list.entries()) if (multi) rows.push({ id: s.sheetId, cells: [`${i}.${j + 1}`, s.name, String(s.c.nItems), fmt(s.total, 2), pct(s.total, t.subtotal)] });
          else for (const m of s.rows) if (m.row.type === "group" && m.row.level === 0) rows.push({ id: m.row.id, cells: [m.row.no, m.row.name, String(m.row.nItems), fmt(m.total, 2), pct(m.total, t.subtotal)] });
      }
      return { ...base, ...money, rows, columns: [col("No", 7), col(docId === "rekap-gedung" ? "Gedung / Zona" : "Uraian", 52), col("Item", 8, "right"), col("Jumlah Harga (Rp)", 22, "right"), col("Bobot", 11, "right")] };
    }
    case "backup-vol": {
      for (const s of sheets) {
        head(s, 8);
        for (const m of s.rows) {
          const r = m.row;
          if (r.type === "group") { rows.push({ id: `${s.sheetId}/${r.id}`, isGroupHeading: true, cells: [r.no, r.name, "", "", "", "", "", ""] }); continue; }
          const vs = r.item.vol ?? [], k = `${s.sheetId}/${r.id}`;
          rows.push({ id: k, bold: true, keepTogetherGroup: vs.length ? k : undefined, cells: [r.path, r.name + (r.item.qtyExpr && !vs.length ? `  [${r.item.qtyExpr}]` : ""), "", "", "", "", fmt(m.qty, 2), r.unit] });
          for (const v of vs) rows.push({ id: `${k}/${v.id}`, keepTogetherGroup: k, cells: ["", `– ${v.ket || "Rincian"}${["keliling", "sisi2", "balok3", "trap", "faktor"].includes(v.kind) ? `  (${VOL_KINDS[v.kind].expr}${v.kind === "faktor" ? `, k = ${fmt(v.k ?? 0, 3)}` : ""})` : ""}`, ...[v.p, v.l, v.t].map((x) => (x === undefined ? "" : fmt(x, 2))), fmt(v.n, 2), fmt(detailValue(v).isi, 2), ""] });
        }
      }
      return { ...base, rows, columns: [col("No", 8), col("Uraian / Rincian", 46), col("Pjg", 8, "right"), col("Lbr", 8, "right"), col("Tinggi", 8, "right"), col("Jml", 8, "right"), col("Volume", 12, "right"), col("Sat", 6, "center")] };
    }
    case "ahsp": {
      const used = new Set(sheets.flatMap((s) => s.rows.map((m) => m.row.ahsp).filter(Boolean)));
      for (const a of projectAhsp(p)) {
        const c = used.has(a.code) ? ahspCalc(a.code, ohpPct(p), p.priceOv, p) : null;
        if (!c) continue;
        rows.push({ id: a.code, isGroupHeading: true, keepTogetherGroup: a.code, cells: [a.code, a.name, a.unit, "", "", ""] });
        for (const l of c.lines) rows.push({ id: `${a.code}/${l.r.id}`, keepTogetherGroup: a.code, cells: [l.r.id, l.r.name, l.r.unit, fmt(l.coef, 4), fmt(l.effPrice, 2), fmt(l.amount, 2)] });
        rows.push({ id: `${a.code}/o`, keepTogetherGroup: a.code, cells: ["", `Overhead & keuntungan ${fmt(ohpPct(p), 1)}%`, "", "", "", fmt(c.ohp, 2)] }, { id: `${a.code}/t`, isSubtotal: true, keepTogetherGroup: a.code, cells: ["", `Harga satuan per ${a.unit}`, "", "", "", fmt(c.total, 2)] });
      }
      return { ...base, rows, columns: [col("Kode", 12), col("Uraian", 46), col("Sat", 7, "center"), col("Koefisien", 11, "right"), col("Harga (Rp)", 15, "right"), col("Jumlah (Rp)", 16, "right")] };
    }
    case "hsd": {
      let n = 0;
      for (const [k, l] of [["upah", "TENAGA KERJA"], ["bahan", "BAHAN"], ["alat", "PERALATAN"]] as const) {
        rows.push({ id: k, isGroupHeading: true, cells: ["", "", l, "", "", ""] });
        for (const r of projectResources(p)) if (r.kind === k && r.id !== "T01") rows.push({ id: r.id, cells: [String(++n), r.id, r.name, r.unit, fmt(effPriceOfResource(p, r), 2), p.lockedResources?.[r.id] ? "Terkunci" : r.priceStatus === "terverifikasi-aktual" ? "Aktual" : "Simulasi"] });
      }
      return { ...base, rows, columns: [col("No", 6), col("ID", 9), col("Uraian", 48), col("Sat", 8, "center"), col("Harga (Rp)", 16, "right"), col("Status", 11)] };
    }
    case "keb-bahan": case "keb-upah": case "keb-alat": {
      const kind = docId.slice(4), acc = new Map<string, { name: string; unit: string; qty: number; amount: number }>();
      for (const s of sheets) for (const m of s.rows) if (m.row.type === "item" && m.row.ahsp) for (const l of ahspCalc(m.row.ahsp, 0, s.project.priceOv, s.project)?.lines ?? []) {
        if (l.r.kind !== kind) continue;
        const x = acc.get(l.r.id) ?? { name: l.r.name, unit: l.r.unit, qty: 0, amount: 0 };
        x.qty += l.coef * m.qty; x.amount += l.amount * m.qty; acc.set(l.r.id, x);
      }
      let tot = 0;
      [...acc].sort((a, b) => b[1].amount - a[1].amount).forEach(([id, x], i) => { tot += x.amount; rows.push({ id, cells: [String(i + 1), id, x.name, x.unit, fmt(x.qty, 2), fmt(x.qty ? x.amount / x.qty : 0, 2), fmt(x.amount, 2)] }); });
      return { ...base, rows, summaryRows: [{ label: "Jumlah (biaya langsung)", value: `Rp ${rp(tot)}`, bold: true }], columns: [col("No", 6), col("ID", 9), col("Uraian", 40), col("Sat", 7, "center"), col("Jumlah", 13, "right"), col("Harga (Rp)", 14, "right"), col("Biaya (Rp)", 16, "right")] };
    }
    case "rap":
      sheets.forEach((s, i) => rows.push({ id: s.sheetId, cells: [String(i + 1), multi ? `${s.buildingName} — ${s.name}` : s.name, fmt(s.total, 2), fmt(s.direct, 2), fmt(s.total - s.direct, 2)] }));
      return { ...base, rows, summaryRows: [{ label: "Nilai RAB sebelum PPN", value: `Rp ${rp(t.subtotal)}` }, { label: "Biaya langsung (RAP)", value: `Rp ${rp(t.direct)}`, bold: true }, { label: "Overhead & keuntungan", value: `Rp ${rp(t.subtotal - t.direct)}` }], columns: [col("No", 6), col("Lembar Pekerjaan", 46), col("Nilai RAB (Rp)", 18, "right"), col("RAP (Rp)", 18, "right"), col("OHP (Rp)", 16, "right")] };
    case "smkk": {
      let tot = 0;
      for (const s of sheets) for (const m of s.rows) if (m.row.type === "item" && isSmkkRow(m.row)) { tot += m.total; rows.push({ id: `${s.sheetId}/${m.row.id}`, cells: [String(rows.length + 1), m.row.name, m.row.unit, fmt(m.qty, 2), fmt(m.price, 2), fmt(m.total, 2)] }); }
      return { ...base, rows, summaryRows: [{ label: "Jumlah biaya SMKK", value: `Rp ${rp(tot)}`, bold: true }, { label: "Porsi terhadap RAB", value: pct(tot, t.subtotal) }], columns: [col("No", 6), col("Komponen", 48), col("Sat", 7, "center"), col("Volume", 10, "right"), col("Harga (Rp)", 15, "right"), col("Jumlah (Rp)", 16, "right")] };
    }
    case "jadwal": {
      const sch = projectSchedule(p, { sheetIds: sheets.map((s) => s.sheetId) }), bars: Record<string, { start: number; dur: number; sum?: boolean }> = {};
      let lastS = "";
      for (const r of sch.rows) {
        if (r.sheetId !== lastS) {
          lastS = r.sheetId;
          const g = sch.rows.filter((x) => x.sheetId === r.sheetId), on = g.filter((x) => x.start !== null), id = `h-${r.sheetId}`;
          if (on.length) { const a = Math.min(...on.map((x) => x.start!)); bars[id] = { start: a, dur: Math.max(...on.map((x) => x.start! + x.dur)) - a, sum: true }; }
          rows.push({ id, isGroupHeading: true, cells: [multi ? `${r.buildingName} — ${r.sheetName}` : r.sheetName, fmt(g.reduce((a, x) => a + x.weight, 0), 2), "", "", ""] });
        }
        if (r.start !== null) bars[r.key] = { start: r.start, dur: r.dur };
        rows.push({ id: r.key, cells: [`${r.no} ${r.name}${r.start === null ? " (belum dijadwalkan)" : ""}`, fmt(r.weight, 2), r.start === null ? "–" : fmt(r.start + 1, 0), r.start === null ? "–" : fmt(r.dur, 0), ""] });
      }
      return { ...base, rows, timeline: { weeks: sch.horizon, bars, weekly: sch.weekly, cumulative: sch.cumulative }, columns: [col("Gedung / Kegiatan", 34), col("Bobot %", 6, "right"), col("Mulai", 5, "right"), col("Durasi", 5, "right"), col("Minggu", 60, "center", true)] };
    }
    case "cash-flow": {
      const pol = cashPolicy(p);
      for (const f of projectCashFlow(p, projectSchedule(p, { sheetIds: sheets.map((s) => s.sheetId) }))) rows.push({ id: String(f.week), cells: [String(f.week), `${fmt(f.cumPct, 2)}%`, fmt(f.cashIn, 0), fmt(f.cashOut, 0), fmt(f.net, 0), fmt(f.balance, 0)] });
      return { ...base, rows, summaryRows: [{ label: "Uang muka / retensi", value: `${pol.downPct}% / ${pol.retentionPct}%` }, { label: "Basis", value: "Di luar PPN; retensi cair setelah FHO" }], columns: [col("Minggu", 10), col("Progres", 13, "right"), col("Kas Masuk (Rp)", 19, "right"), col("Kas Keluar (Rp)", 19, "right"), col("Bersih (Rp)", 19, "right"), col("Saldo (Rp)", 20, "right")] };
    }
  }
}
