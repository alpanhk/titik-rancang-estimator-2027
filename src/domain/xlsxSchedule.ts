// Workbook "Time Schedule": bar per pekerjaan dengan rumus aktif, baris progres, dan grafik kurva S di atas bar.
import { pohonJadwal, type BarisJadwal, type PohonJadwal } from "./jadwalPohon";
import { addDays } from "./harianNotes";
import type { ScheduleFilter } from "./projectModel";
import { paketTeks } from "./siklus/hitung";
import { C, CF, colLet, packXlsxArchive, SheetBuilder, ST_BAR, type GrafikGaris } from "./smartWorkbookXlsx";
import { defaultPageSetup } from "./printLayout";
import type { DocumentPageSetup, Project } from "./types";

const HEAD = 1, QTY = 3, TITLE = 5, SUB = 6, GROUP = 7, TOTAL = 9, INPUT = 11, MONEY = 2;

export function buildTimeScheduleXlsx(p: Project, filter: ScheduleFilter = {}): Uint8Array {
  const { sch, baris, kurva } = pohonJadwal(p, filter), N = sch.horizon, K0 = 8, sb = new SheetBuilder("full-formula");
  const teks = (k: string, d = "") => paketTeks(p, k) || d, tgl = (s: string) => s.split("-").reverse().join("/");
  sb.addRow([C("TIME SCHEDULE (JADWAL PELAKSANAAN) DAN KURVA S", TITLE)]);
  sb.addRow([C(`Pekerjaan: ${teks("paket", p.info.name)}`, SUB)]);
  sb.addRow([C(`Lokasi: ${teks("lokasi", p.info.lokasi || "-")} · Tahun anggaran ${teks("tahun", String(p.info.tahun))}${sch.startDate ? ` · mulai ${tgl(sch.startDate)}, ${N} minggu` : ""}`, SUB)]);
  sb.addRow([]);
  const head = sb.addRow([C("No", HEAD), C("Uraian pekerjaan", HEAD), C("Volume", HEAD), C("Satuan", HEAD), C("Jumlah harga (Rp)", HEAD), C("Bobot (%)", HEAD), C("Mulai (mgg)", HEAD), C("Durasi (mgg)", HEAD), ...Array.from({ length: N }, (_, w) => C(`M${w + 1}`, HEAD))]);
  const awal = head + 1, akhir = head + Math.max(1, baris.length), total = `SUMIF($G$${awal}:$G$${akhir},">0",$E$${awal}:$E$${akhir})`;
  // satuan jadwal = baris yang punya Mulai; hanya itu yang dijumlahkan ke kurva
  const dasar = baris.filter((b) => b.kegiatan).reduce((n, b) => n + b.nilai, 0);
  baris.forEach((b, i) => {
    const r = awal + i, grup = b.jenis !== "item" && !b.kegiatan;
    let z = i;
    while (z + 1 < baris.length && baris[z + 1].induk.includes(b.key)) z++;
    const gaya = b.jenis === "item" ? 0 : GROUP, anak = awal + z;
    sb.addRow([
      C(b.no, gaya), C(`${"   ".repeat(b.kedalaman)}${b.nama}`, gaya), b.jenis === "item" ? C(b.volume, QTY) : C(""), C(b.jenis === "item" ? b.satuan : ""), C(b.nilai, MONEY),
      b.kegiatan && dasar > 0 ? CF(`IF(${total}>0,E${r}/${total}*100,0)`, (b.nilai / dasar) * 100, QTY) : C(b.bobot, QTY),
      b.kegiatan ? C(b.start! + 1, INPUT) : C(""), b.kegiatan ? C(b.dur, INPUT) : C(""),
      ...Array.from({ length: N }, (_, w) => {
        const col = colLet(K0 + w);
        if (b.kegiatan) return CF(`IF($H${r}>0,$F${r}*MAX(0,MIN(${w + 1},$G${r}-1+$H${r})-MAX(${w},$G${r}-1))/$H${r},0)`, b.mingguan[w], ST_BAR);
        if (grup && z > i) return CF(`SUMIF($G$${r + 1}:$G$${anak},">0",${col}${r + 1}:${col}${anak})`, b.mingguan[w], ST_BAR);
        return C("", ST_BAR);
      }),
    ]);
  });
  const jml = (col: string) => `SUMIF($G$${awal}:$G$${akhir},">0",${col}${awal}:${col}${akhir})`, lbl = (t: string) => [C("", TOTAL), C(t, TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL)];
  const rMinggu = sb.addRow([...lbl("Rencana per minggu (%)"), ...Array.from({ length: N }, (_, w) => CF(jml(colLet(K0 + w)), sch.weekly[w] ?? 0, ST_BAR))]);
  const rKum = sb.addRow([...lbl("Rencana kumulatif (%)"), ...Array.from({ length: N }, (_, w) => CF(w ? `${colLet(K0 + w - 1)}${rMinggu + 1}+${colLet(K0 + w)}${rMinggu}` : `${colLet(K0)}${rMinggu}`, sch.cumulative[w] ?? 0, ST_BAR))]);
  const nyata = kurva.slice(1).map((k) => k.real);
  const rNyata = sb.addRow([...lbl("Realisasi kumulatif (%)"), ...Array.from({ length: N }, (_, w) => (nyata[w] == null ? C("") : C(nyata[w]!, ST_BAR)))]);
  sb.addRow([...lbl("Deviasi (%)"), ...Array.from({ length: N }, (_, w) => (nyata[w] == null ? C("") : CF(`${colLet(K0 + w)}${rNyata}-${colLet(K0 + w)}${rKum}`, nyata[w]! - (sch.cumulative[w] ?? 0), ST_BAR)))]);
  sb.addRow([]);
  const ttd = (teksKiri: string, teksTengah: string, teksKanan: string) => sb.addRow([C(""), C(teksKiri), C(""), C(""), C(teksTengah), C(""), C(""), C(""), C(""), C(""), C(teksKanan)]);
  ttd("", "", `${teks("kota_surat", "")}${teks("kota_surat") ? ", " : ""}${sch.startDate ? tgl(addDays(sch.startDate, Math.max(0, Math.round(sch.week) * 7 - 1))) : ""}`);
  ttd("Dibuat oleh,", "Diperiksa oleh,", "Disetujui oleh,");
  ttd(teks("ktr_nama", "Kontraktor Pelaksana"), teks("pws_nama", "Konsultan Pengawas"), teks("ppk_instansi", "Pejabat Pembuat Komitmen"));
  sb.addRow([]); sb.addRow([]); sb.addRow([]);
  ttd(teks("ktr_wakil", "(................)"), teks("pws_wakil", "(................)"), teks("ppk_nama", "(................)"));
  ttd(teks("ktr_jabatan"), teks("pws_jabatan"), "Pejabat Pembuat Komitmen");

  if (baris.length) sb.arsir = `${colLet(K0)}${awal}:${colLet(K0 + N - 1)}${akhir}`;
  const nama = "TIME SCHEDULE", ref = (r: number) => `'${nama}'!$${colLet(K0)}$${r}:$${colLet(K0 + N - 1)}$${r}`;
  if (N > 1 && sch.rows.some((r) => r.start !== null)) sb.grafik = { dari: [K0, awal - 1], ke: [K0 + N, akhir], kategori: ref(head), seri: [{ nama: "Rencana", ref: ref(rKum), warna: "1F5FBF", tebal: 2.25, titik: false, nilai: sch.cumulative }, { nama: "Realisasi", ref: ref(rNyata), warna: "D9532F", tebal: 2.75, titik: true, nilai: nyata }] };
  const setup = { ...defaultPageSetup(), paper: "A3" as const, orient: "landscape" as const, marginLeftMm: 10, marginRightMm: 10, marginTopMm: 12, marginBottomMm: 12, gutterMm: 0, scaleMode: "fit-width" as const };
  const lebar = [7, 56, 11, 8, 18, 9, 9, 9, ...Array.from({ length: N }, () => 5.2)];
  const rinci = { name: nama, hidden: false, grafik: sb.grafik, xml: sb.toXml(lebar, setup, head, true) };
  return packXlsxArchive([ringkas(p, baris, N, sch, nyata, { awal, rMinggu, rKum, rNyata }, lebar, setup, sb.grafik?.seri), rinci]);
}

/** Lembar satu halaman per bab: semua angkanya merujuk lembar rinci, dengan kurva S di atas bar. */
function ringkas(p: Project, baris: BarisJadwal[], N: number, sch: PohonJadwal["sch"], nyata: (number | null)[], r: { awal: number; rMinggu: number; rKum: number; rNyata: number }, lebar: number[], setup: DocumentPageSetup, seri?: GrafikGaris["seri"]) {
  const sb = new SheetBuilder("full-formula"), sumber = "'TIME SCHEDULE'!", nama = "KURVA S";
  sb.addRow([C("TIME SCHEDULE DAN KURVA S (RINGKAS PER BAB)", TITLE)]);
  sb.addRow([C(`Pekerjaan: ${paketTeks(p, "paket") || p.info.name}`, SUB)]);
  sb.addRow([C("Terhubung rumus ke lembar TIME SCHEDULE (rinci per pekerjaan).", SUB)]);
  sb.addRow([]);
  const head = sb.addRow([C("No", HEAD), C("Uraian", HEAD), C(""), C(""), C("Jumlah harga (Rp)", HEAD), C("Bobot (%)", HEAD), C("Mulai", HEAD), C("Durasi", HEAD), ...Array.from({ length: N }, (_, w) => C(`M${w + 1}`, HEAD))]);
  baris.forEach((b, i) => {
    if (b.jenis === "item") return;
    const x = r.awal + i, gaya = b.jenis === "bab" ? 0 : GROUP;
    sb.addRow([C(b.no, gaya), C(`${"   ".repeat(b.kedalaman)}${b.nama}`, gaya), C(""), C(""), CF(`${sumber}E${x}`, b.nilai, MONEY), CF(`${sumber}F${x}`, b.bobot, QTY), C(b.start === null ? "" : b.start + 1), C(b.start === null ? "" : b.dur),
      ...Array.from({ length: N }, (_, w) => CF(`${sumber}${colLet(8 + w)}${x}`, b.mingguan[w], ST_BAR))]);
  });
  const akhirBab = sb.rowCount;
  const salin = (teks: string, dari: number, nilai: (w: number) => number | null) => sb.addRow([C("", TOTAL), C(teks, TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), C("", TOTAL), ...Array.from({ length: N }, (_, w) => { const v = nilai(w); return v === null ? C("") : CF(`${sumber}${colLet(8 + w)}${dari}`, v, ST_BAR); })]);
  salin("Rencana per minggu (%)", r.rMinggu, (w) => sch.weekly[w] ?? 0);
  const kum = salin("Rencana kumulatif (%)", r.rKum, (w) => sch.cumulative[w] ?? 0);
  const real = salin("Realisasi kumulatif (%)", r.rNyata, (w) => nyata[w] ?? null);
  salin("Deviasi (%)", r.rNyata + 1, (w) => (nyata[w] == null ? null : nyata[w]! - (sch.cumulative[w] ?? 0)));
  sb.arsir = `${colLet(8)}${head + 1}:${colLet(8 + N - 1)}${Math.max(head + 1, akhirBab)}`;
  const ref = (x: number) => `'${nama}'!$${colLet(8)}$${x}:$${colLet(8 + N - 1)}$${x}`;
  if (seri) sb.grafik = { dari: [8, head], ke: [8 + N, akhirBab], kategori: ref(head), seri: [{ ...seri[0], ref: ref(kum) }, { ...seri[1], ref: ref(real) }] };
  return { name: nama, hidden: false, grafik: sb.grafik, xml: sb.toXml(lebar, setup, head, true).replace('fitToHeight="0"', 'fitToHeight="1"') };
}
