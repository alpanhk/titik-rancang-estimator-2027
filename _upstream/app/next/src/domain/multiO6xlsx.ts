// O6 MultiEkspor — emitter .xlsx offline (OOXML ZIP stored, tanpa dependensi baru).
//
// Isi buku kerja untuk satu lingkup:
//   REKAP        ringkasan tiap RAB + formula antar-sheet ke baris Jumlah di rincian
//   <rincian>    satu sheet per RAB (baris volume × harga berformula, subtotal kelompok SUM)
//   SUMBER DAYA  kebutuhan sumber daya lintas RAB; harga berbeda tidak digabung
//   AHSP         dedup kode AHSP; kode berharga beda tampil terpisah (tidak dicampur)
//   MASALAH      galat/peringatan data yang ditemukan saat ekspor (tidak disembunyikan)
//
// Semua angka uang dari jalur kanonis (multiO6model.totalsOf → computeCanonical);
// tidak ada total paralel. Nama sheet dibersihkan, dipotong 31, dan unik tanpa
// membedakan huruf besar/kecil. Nilai cache ditulis bersama formula agar berkas
// tetap benar dibaca tanpa hitung ulang; Excel diminta menghitung ulang saat dibuka.
import { terbilang } from "@/core/format";
import { compute } from "@/domain/compute";
import { crc32 } from "@/domain/reports/xlsxEmit";
import type { CanonicalTotals } from "@/domain/catalogProject";
import type { Project } from "@/domain/types";
import {
  ahspRecap,
  allocationFactor,
  assertExportable,
  resourceRecap,
  scopedMultiWarnings,
  sheetsForScope,
  totalsOf,
  type SheetRef,
} from "./multiO6model";

// ===================== util XML / sel =====================
const esc = (s: unknown): string =>
  String(s ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const colLetter = (idx: number): string => {
  let s = "";
  let n = idx + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};

const numText = (n: number): string => (isFinite(n) ? String(n) : "0");

interface FVal {
  f: string;
  v: number;
}
type Val = string | number | null | FVal;
const isF = (v: Val): v is FVal => typeof v === "object" && v !== null;
interface Styled {
  value: Val;
  style?: number;
}
const isStyled = (v: Val | Styled): v is Styled => typeof v === "object" && v !== null && "value" in v;

// Gaya cellXfs (indeks harus cocok dengan STYLES di bawah).
const S_DEFAULT = 0;
const S_HEAD = 1;
const S_MONEY = 2;
const S_PCT = 3;
const S_TITLE = 4;
const S_SUB = 5;
const S_GROUP = 6;
const S_LINK = 7;
const S_TOTAL_LABEL = 8;
const S_TOTAL_MONEY = 9;
const S_WRAP = 10;

function cellXml(ref: string, val: Val, style = S_DEFAULT): string {
  const s = style ? ` s="${style}"` : "";
  if (val === null || val === "") return `<c r="${ref}"${s}/>`;
  if (isF(val)) return `<c r="${ref}"${s}><f>${esc(val.f)}</f><v>${numText(val.v)}</v></c>`;
  if (typeof val === "number") return `<c r="${ref}"${s}><v>${numText(val)}</v></c>`;
  const space = /^\s|\s$/.test(val) ? ' xml:space="preserve"' : "";
  return `<c r="${ref}" t="inlineStr"${s}><is><t${space}>${esc(val)}</t></is></c>`;
}

interface Link {
  ref: string;
  location: string;
  display: string;
}

/** Penulis baris satu sheet: referensi sel selalu cocok dengan nomor baris nyata. */
class SheetRows {
  rows: string[] = [];
  links: Link[] = [];
  r = 0;
  add(cells: (Val | Styled)[]): number {
    this.r += 1;
    const row = this.r;
    const xml = cells
      .map((c, i) => {
        const st = isStyled(c) ? c : { value: c };
        return cellXml(`${colLetter(i)}${row}`, st.value, st.style ?? S_DEFAULT);
      })
      .join("");
    this.rows.push(`<row r="${row}">${xml}</row>`);
    return row;
  }
  link(ref: string, location: string, display: string): void {
    this.links.push({ ref, location, display });
  }
}

const TH = (s: string): Styled => ({ value: s, style: S_HEAD });
const TT = (s: string, style = S_DEFAULT): Styled => ({ value: s, style });
const TN = (n: number, style = S_MONEY): Styled => ({ value: n, style });
const TF = (f: string, v: number, style = S_MONEY): Styled => ({ value: { f, v }, style });

function worksheetXml(body: SheetRows, widths: number[], maxCol: number, landscape: boolean, freezeRows = 0): string {
  const cols = widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join("");
  const links = body.links.length
    ? `<hyperlinks>${body.links.map((l) => `<hyperlink ref="${l.ref}" location="${esc(l.location)}" display="${esc(l.display)}"/>`).join("")}</hyperlinks>`
    : "";
  const pane = freezeRows
    ? `<pane ySplit="${freezeRows}" topLeftCell="A${freezeRows + 1}" activePane="bottomLeft" state="frozen"/>`
    : "";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${colLetter(Math.max(0, maxCol - 1))}${Math.max(1, body.r)}"/><sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${body.rows.join("")}</sheetData>${links}<pageMargins left="0.35" right="0.35" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

// ===================== nama sheet aman =====================
const EXCEL_BAD = /[\[\]:*?/\\]/g;
/**
 * Nama sheet Excel: tanpa [ ] : * ? / \, tanpa kutip di tepi, maks 31 karakter,
 * unik tanpa membedakan huruf besar/kecil. "History" dihindari (nama cadangan Excel).
 */
export function safeSheetName(raw: string, used: Set<string>): string {
  let base = String(raw ?? "")
    .replace(EXCEL_BAD, " ")
    .replace(/'/g, "\u2019")
    .replace(/[\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[’']+|[’']+$/g, "")
    .trim();
  if (!base) base = "Sheet";
  if (/^history$/i.test(base)) base = "Riwayat";
  base = base.slice(0, 31);
  let name = base;
  let i = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${i})`;
    name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    i += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

// ===================== rincian per RAB =====================
interface DetailBuilt {
  name: string;
  xml: string;
  footerRow: number;
  total: number;
}

const INDENT = "   ";

function detailBase(ref: SheetRef): string {
  const scope = ref.gedung?.name ?? ref.lokasi?.name ?? "";
  return [scope, ref.title].filter(Boolean).join(" - ") || ref.project.info.name || "RAB";
}

function breadcrumb(ref: SheetRef): string {
  if (!ref.node) return ref.project.info.name || "RAB tunggal";
  return [...ref.path.map((n) => n.name), ref.title].filter(Boolean).join(" / ");
}

function buildDetail(ref: SheetRef, t: CanonicalTotals, name: string, rekapName: string): DetailBuilt {
  const p = ref.project;
  const c = compute(p);
  const factor = allocationFactor(t);
  const rows = new SheetRows();

  rows.add([TT(`RAB \u2014 ${ref.title}`, S_TITLE)]);
  rows.add([TT(`\u2190 Kembali ke REKAP`, S_LINK)]);
  rows.link("A2", `'${rekapName}'!A1`, rekapName);
  rows.add([TT(breadcrumb(ref), S_SUB)]);
  rows.add([TT(`Lokasi: ${ref.lokasi?.name ?? p.info.lokasi ?? "\u2014"} \u00b7 Area: ${ref.area || "\u2014"} \u00b7 ${ref.locked ? "TERKUNCI" : ref.active ? "sheet aktif" : "sheet nonaktif"}`)]);
  rows.add([TT(`Sumber harga: ${p.info.sumberHarga || "\u2014"} \u00b7 Acuan: ${p.info.acuan || "\u2014"} \u00b7 PPN: ${t.summary.ppnRate}%`)]);
  rows.add([]);
  const headRow = rows.add([TH("No"), TH("Uraian"), TH("Kode AHSP"), TH("Satuan"), TH("Volume"), TH("Harga Satuan"), TH("Jumlah")]);

  // Nomor baris data diketahui sebelum menulis agar formula kelompok menunjuk anak yang benar.
  const firstData = headRow + 1;
  const rowNo = new Map<string, number>();
  c.rows.forEach((r, i) => rowNo.set(r.id, firstData + i));
  const children = new Map<string, string[]>();
  const top: string[] = [];
  for (const r of c.rows) {
    if (r.parent) {
      const arr = children.get(r.parent) ?? [];
      arr.push(r.id);
      children.set(r.parent, arr);
    } else top.push(r.id);
  }
  const amountOf = (id: string): number => {
    const r = c.byId.get(id);
    if (!r) return 0;
    if (r.type === "item") {
      const cr = t.byId.get(id);
      return (cr?.qty ?? r.volume) * ((cr?.hsp ?? r.price) * factor);
    }
    return (children.get(id) ?? []).reduce((s, kid) => s + amountOf(kid), 0);
  };

  for (const r of c.rows) {
    if (r.type === "group") {
      const kids = (children.get(r.id) ?? []).map((id) => `G${rowNo.get(id)}`);
      const amount = (children.get(r.id) ?? []).reduce((s, kid) => s + amountOf(kid), 0);
      const val: Val = kids.length ? { f: `SUM(${kids.join(",")})`, v: amount } : 0;
      rows.add([r.no, TT(`${INDENT.repeat(Math.max(0, r.level))}${r.name || "(tanpa uraian)"}`, S_GROUP), null, null, null, null, { value: val, style: S_MONEY }]);
    } else {
      const cr = t.byId.get(r.id);
      const qty = cr?.qty ?? r.volume;
      const price = (cr?.hsp ?? r.price) * factor;
      const row = rowNo.get(r.id)!;
      rows.add([
        r.path,
        `${INDENT.repeat(Math.max(0, r.level))}${r.name || "(tanpa uraian)"}`,
        r.ahsp,
        r.unit,
        { value: qty, style: S_MONEY },
        { value: price, style: S_MONEY },
        { value: { f: `E${row}*F${row}`, v: qty * price }, style: S_MONEY },
      ]);
    }
  }

  rows.add([]);
  const jumlahRow = rows.add([
    null, null, null, null, null, TT("Jumlah", S_TOTAL_LABEL),
    top.length ? TF(`SUM(${top.map((id) => `G${rowNo.get(id)}`).join(",")})`, t.summary.a, S_TOTAL_MONEY) : TN(0, S_TOTAL_MONEY),
  ]);
  const xRow = rows.add([null, null, null, null, null, TT("NONPPN (kanonis)", S_TOTAL_LABEL), TN(t.summary.x)]);
  const dppRow = rows.add([null, null, null, null, null, TT("DPP", S_TOTAL_LABEL), TF(`G${jumlahRow}-G${xRow}`, t.summary.dpp)]);
  const ppnRow = rows.add([null, null, null, null, null, TT(`PPN ${t.summary.ppnRate}%`, S_TOTAL_LABEL), TF(`G${dppRow}*${t.summary.ppnRate}/100`, t.summary.pajak)]);
  const basisRow = rows.add([null, null, null, null, null, TT("Total sebelum pembulatan", S_TOTAL_LABEL), TF(`G${jumlahRow}+G${ppnRow}`, t.summary.totalAkhir, S_TOTAL_MONEY)]);
  const roundRow = rows.add([null, null, null, null, null, TT("Pembulatan (selisih)", S_TOTAL_LABEL), TN(t.summary.pembulatan)]);
  rows.add([null, null, null, null, null, TT("Total resmi setelah pembulatan (Dibulatkan)", S_TOTAL_LABEL), TF(`G${basisRow}+G${roundRow}`, t.summary.bulat, S_TOTAL_MONEY)]);
  rows.add([null, TT(`Terbilang: ${terbilang(t.summary.bulat)}`, S_WRAP)]);

  return { name, xml: worksheetXml(rows, [10, 46, 12, 8, 12, 16, 18], 7, false, headRow), footerRow: jumlahRow, total: t.summary.a };
}

// ===================== REKAP =====================
const quoteSheet = (name: string): string => name.replace(/'/g, "''");

function buildRekap(p: Project, refs: SheetRef[], details: DetailBuilt[], totals: CanonicalTotals[], problemCount: number): { xml: string; grand: { dasar: number; ppn: number; basis: number; pembulatan: number; total: number; totalResmi: number } } {
  const rows = new SheetRows();
  rows.add([TT("REKAP MULTI RAB", S_TITLE)]);
  rows.add([TT(`${p.info.name || p.id} \u00b7 ${refs.length} RAB \u00b7 ${problemCount ? `DRAF: ${problemCount} masalah data` : "tanpa masalah data"}`)]);
  const lokasi = [...new Set(refs.map((r) => r.lokasi?.name).filter((x): x is string => !!x))];
  const gedung = [...new Set(refs.map((r) => r.gedung?.name).filter((x): x is string => !!x))];
  rows.add([TT(`Lokasi (${lokasi.length}): ${lokasi.join(", ") || "\u2014"} \u00b7 Gedung (${gedung.length}): ${gedung.join(", ") || "\u2014"}`)]);
  rows.add([]);
  rows.add([TH("No"), TH("Lingkup"), TH("RAB"), TH("Jumlah"), TH("NONPPN"), TH("DPP"), TH("PPN %"), TH("PPN"), TH("Sebelum pembulatan"), TH("Pembulatan"), TH("Total resmi"), TH("Rincian")]);
  const firstData = rows.r + 1;
  refs.forEach((ref, i) => {
    const t = totals[i];
    const d = details[i];
    const r = firstData + i;
    rows.add([
      i + 1,
      ref.path.map((n) => n.name).join(" / ") || (ref.node ? "\u2014" : "Proyek tunggal"),
      ref.title,
      TF(`'${quoteSheet(d.name)}'!$G$${d.footerRow}`, t.summary.a),
      TN(t.summary.x),
      TF(`D${r}-E${r}`, t.summary.dpp),
      TN(t.summary.ppnRate / 100, S_PCT),
      TF(`F${r}*G${r}`, t.summary.pajak),
      TF(`D${r}+H${r}`, t.summary.totalAkhir),
      TN(t.summary.pembulatan),
      TF(`I${r}+J${r}`, t.summary.bulat),
      TT("Buka", S_LINK),
    ]);
    rows.link(`L${r}`, `'${d.name}'!A1`, d.name);
  });
  const lastData = firstData + refs.length - 1;
  const grandDasar = totals.reduce((s, t) => s + t.summary.a, 0);
  const grandPpn = totals.reduce((s, t) => s + t.summary.pajak, 0);
  const grandBasis = totals.reduce((s, t) => s + t.summary.totalAkhir, 0);
  const grandPembulatan = totals.reduce((s, t) => s + t.summary.pembulatan, 0);
  const grandTotal = totals.reduce((s, t) => s + t.summary.bulat, 0);
  rows.add([
    null,
    TT("TOTAL RESMI (tiap RAB dijumlah sekali)", S_TOTAL_LABEL),
    null,
    TF(`SUM(D${firstData}:D${lastData})`, grandDasar, S_TOTAL_MONEY),
    TF(`SUM(E${firstData}:E${lastData})`, totals.reduce((s, t) => s + t.summary.x, 0)),
    TF(`SUM(F${firstData}:F${lastData})`, totals.reduce((s, t) => s + t.summary.dpp, 0)),
    null,
    TF(`SUM(H${firstData}:H${lastData})`, grandPpn),
    TF(`SUM(I${firstData}:I${lastData})`, grandBasis),
    TF(`SUM(J${firstData}:J${lastData})`, grandPembulatan),
    TF(`SUM(K${firstData}:K${lastData})`, grandTotal, S_TOTAL_MONEY),
    null,
  ]);
  rows.add([]);
  rows.add([TT(`Terbilang total resmi: ${terbilang(grandTotal)}`, S_WRAP)]);
  rows.add([TT("Angka per RAB dari mesin kanonis (computeCanonical); baris TOTAL menjumlah tiap sheet sekali. NONPPN adalah nilai pra-markup kanonis, DPP = Jumlah \u2212 NONPPN. Sebelum pembulatan = Jumlah + PPN; Pembulatan = selisih kanonis; Total resmi = Sebelum pembulatan + Pembulatan (tidak ada pembulatan per baris).", S_WRAP)]);
  return { xml: worksheetXml(rows, [5, 40, 22, 15, 13, 15, 7, 14, 17, 13, 17, 13], 12, true), grand: { dasar: grandDasar, ppn: grandPpn, basis: grandBasis, pembulatan: grandPembulatan, total: grandTotal, totalResmi: grandTotal } };
}

// ===================== SUMBER DAYA =====================
function buildResourceSheet(refs: SheetRef[]): string {
  const recap = resourceRecap(refs);
  const rows = new SheetRows();
  rows.add([TT("REKAP SUMBER DAYA", S_TITLE)]);
  rows.add([TT("Kebutuhan = \u03a3 volume pekerjaan \u00d7 koefisien AHSP (kanonis). Harga berbeda TIDAK digabung; tiap harga punya baris sendiri.")]);
  rows.add([]);
  rows.add([TH("Kode"), TH("Sumber daya"), TH("Satuan"), TH("Harga Satuan"), TH("Kebutuhan"), TH("Jumlah"), TH("Dipakai (RAB)")]);
  const first = rows.r + 1;
  for (const l of recap.lines) {
    const r = rows.r + 1;
    rows.add([l.code, l.name, l.unit, TN(l.unitPrice), TN(l.qty), TF(`D${r}*E${r}`, l.amount), l.sheets.join("; ")]);
  }
  const last = rows.r;
  if (recap.lines.length) rows.add([null, TT("TOTAL", S_TOTAL_LABEL), null, null, null, TF(`SUM(F${first}:F${last})`, recap.lines.reduce((s, l) => s + l.amount, 0), S_TOTAL_MONEY), null]);
  for (const s of recap.skipped) rows.add([null, TT(`Sheet dilewati: ${s.sheet} \u2014 ${s.reason}`)]);
  return worksheetXml(rows, [12, 34, 8, 14, 14, 16, 40], 7, true);
}

// ===================== AHSP =====================
function buildAhspSheet(refs: SheetRef[]): string {
  const recap = ahspRecap(refs);
  const rows = new SheetRows();
  rows.add([TT("REKAP AHSP \u2014 DEDUP TANPA MENCAMPUR HARGA", S_TITLE)]);
  rows.add([TT("Satu baris = kode + satuan + harga satuan. Kode berharga berbeda tampil terpisah dan diberi catatan.")]);
  rows.add([]);
  rows.add([TH("Kode"), TH("Nama AHSP"), TH("Satuan"), TH("Harga Satuan"), TH("Volume"), TH("Jumlah"), TH("Kelompok Harga"), TH("Dipakai (RAB)"), TH("Catatan")]);
  const first = rows.r + 1;
  for (const l of recap.lines) {
    const r = rows.r + 1;
    rows.add([
      l.code,
      l.name,
      l.unit,
      TN(l.price),
      TN(l.qty),
      TF(`D${r}*E${r}`, l.amount),
      l.priceGroups,
      l.sheets.join("; "),
      l.priceGroups > 1 ? "harga berbeda antar sheet \u2014 tidak digabung" : "",
    ]);
  }
  const last = rows.r;
  if (recap.lines.length) rows.add([null, TT("TOTAL", S_TOTAL_LABEL), null, null, null, TF(`SUM(F${first}:F${last})`, recap.lines.reduce((s, l) => s + l.amount, 0), S_TOTAL_MONEY)]);
  for (const s of recap.skipped) rows.add([null, TT(`Sheet dilewati: ${s.sheet} \u2014 ${s.reason}`)]);
  return worksheetXml(rows, [10, 34, 8, 14, 12, 16, 8, 40, 34], 9, true);
}

// ===================== MASALAH =====================
interface ProblemRow {
  sheet: string;
  id: string;
  sev: string;
  msg: string;
}

function problemsOf(refs: SheetRef[]): ProblemRow[] {
  const out: ProblemRow[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    for (const i of compute(ref.project).issues) {
      const key = `${ref.title}|${i.id}|${i.sev}|${i.msg}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ sheet: ref.title, id: i.id, sev: i.sev, msg: i.msg });
    }
  }
  return out;
}

function buildProblemSheet(problems: ProblemRow[]): string {
  const rows = new SheetRows();
  rows.add([TT("MASALAH DATA", S_TITLE)]);
  rows.add([TT("Galat/peringatan hitung per baris dicatat di sini; ekspor tetap dibuat sebagai DRAF untuk masalah itu. Masalah penahan (RAB hilang dari pohon / total kanonis tidak tersedia) membatalkan ekspor sebelum berkas dibuat.")]);
  rows.add([]);
  rows.add([TH("RAB"), TH("Baris"), TH("Tingkat"), TH("Pesan")]);
  if (!problems.length) rows.add([null, null, null, TT("Tidak ada masalah data yang dilaporkan.", S_WRAP)]);
  for (const x of problems) rows.add([x.sheet, x.id, x.sev, TT(x.msg, S_WRAP)]);
  return worksheetXml(rows, [26, 16, 10, 90], 4, true);
}

// ===================== perakitan buku kerja =====================
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F1"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color auto="1"/></left><right style="thin"><color auto="1"/></right><top style="thin"><color auto="1"/></top><bottom style="thin"><color auto="1"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="11"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

function zipStored(entries: ZipEntry[]): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };
  for (const e of entries) {
    const nameB = enc.encode(e.name);
    const crc = crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, e.data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, nameB.length, true);
    const start = offset;
    push(new Uint8Array(local.buffer));
    push(nameB);
    push(e.data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, e.data.length, true);
    cen.setUint32(24, e.data.length, true);
    cen.setUint16(28, nameB.length, true);
    cen.setUint32(42, start, true);
    central.push(new Uint8Array(cen.buffer), nameB);
  }
  const centralStart = offset;
  let centralSize = 0;
  for (const b of central) {
    push(b);
    centralSize += b.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, centralStart, true);
  push(new Uint8Array(end.buffer));
  const out = new Uint8Array(offset);
  let o = 0;
  for (const b of chunks) {
    out.set(b, o);
    o += b.length;
  }
  return out;
}

export interface MultiXlsxResult {
  bytes: Uint8Array<ArrayBuffer>;
  fileName: string;
  sheetNames: string[];
  detailSheetNames: string[];
  warnings: string[];
  /** total/totalResmi = Σ bulat kanonis (total resmi); basis = Σ totalAkhir; pembulatan = Σ selisih. */
  grand: { dasar: number; ppn: number; basis: number; pembulatan: number; total: number; totalResmi: number };
  problemCount: number;
}

const fileSafe = (s: string): string => String(s || "Proyek").replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim() || "Proyek";

/**
 * Bangun buku kerja .xlsx untuk satu lingkup. Melempar Error beralasan −
 * sebelum berkas apa pun dibuat − bila lingkup kosong, ada node RAB dalam
 * lingkup yang sheet-nya hilang, atau ada RAB terpilih yang tidak dapat
 * dihitung kanonis / ringkasannya tidak konsisten. Lembar di luar lingkup
 * tidak menahan dan tidak ikut dilaporkan.
 */
export function buildMultiXlsx(p: Project, scopeId = "semua"): MultiXlsxResult {
  const refs = sheetsForScope(p, scopeId);
  // assertExportable lebih dulu: bila satu-satunya RAB dalam lingkup hilang
  // dari pohon, refs kosong — penahannya harus menyebut lembar itu (intended
  // node), bukan berhenti pada pesan lingkup kosong yang generik.
  assertExportable(p, refs, scopeId);
  if (!refs.length) throw new Error(`Tidak ada RAB dalam lingkup "${scopeId || "semua"}" \u2014 ekspor dibatalkan.`);
  const warnings = scopedMultiWarnings(p, refs);
  const totals: CanonicalTotals[] = refs.map((ref) => {
    const t = totalsOf(ref.project);
    if (!t) throw new Error(`RAB "${ref.title}" tidak dapat dihitung kanonis (data tidak lengkap) \u2014 ekspor dibatalkan agar tidak ada angka palsu.`);
    return t;
  });

  const used = new Set<string>();
  const rekapName = safeSheetName("REKAP", used);
  const resName = safeSheetName("SUMBER DAYA", used);
  const ahspName = safeSheetName("AHSP", used);
  const masalahName = safeSheetName("MASALAH", used);
  const detailNames = refs.map((ref) => safeSheetName(detailBase(ref), used));
  const details = refs.map((ref, i) => buildDetail(ref, totals[i], detailNames[i], rekapName));
  const problems = problemsOf(refs);
  const rekap = buildRekap(p, refs, details, totals, problems.length);

  const entries: { name: string; xml: string }[] = [
    { name: rekapName, xml: rekap.xml },
    ...details.map((d) => ({ name: d.name, xml: d.xml })),
    { name: resName, xml: buildResourceSheet(refs) },
    { name: ahspName, xml: buildAhspSheet(refs) },
    { name: masalahName, xml: buildProblemSheet(problems) },
  ];
  const names = entries.map((e) => e.name);

  const enc = new TextEncoder();
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${entries.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${entries.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${entries.map((e, i) => `<sheet name="${esc(e.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;

  const bytes = zipStored([
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rels) },
    { name: "xl/workbook.xml", data: enc.encode(workbook) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(wbRels) },
    { name: "xl/styles.xml", data: enc.encode(STYLES) },
    ...entries.map((e, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(e.xml) })),
  ]);

  return {
    bytes,
    fileName: `${fileSafe(p.info.name)} - Multi RAB.xlsx`,
    sheetNames: names,
    detailSheetNames: details.map((d) => d.name),
    warnings,
    grand: rekap.grand,
    problemCount: problems.length,
  };
}
