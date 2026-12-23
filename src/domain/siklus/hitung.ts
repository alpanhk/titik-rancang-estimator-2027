// Perhitungan siklus proyek. Semua angka turun dari RAB, jadwal, opname dan register; tidak ada total yang diketik ulang.
import { effectiveProgressMap } from "../compute";
import { addDays, dateMs } from "../harianNotes";
import { projectSchedule, sheetModels, totalsFor, weekShare, type ProjectSchedule } from "../projectModel";
import type { Project } from "../types";
import { angka, siklusKosong, teks, tingkatRisiko, risiko, type Baris, type Siklus } from "./model";

const DAY = 86_400_000;
export const siklusOf = (p: Project): Siklus => p.siklus ?? siklusKosong();
export const barisOf = (p: Project, id: string): Baris[] => p.siklus?.reg[id] ?? [];
export const paketTeks = (p: Project, k: string): string => teks(p.siklus?.paket[k]);
export const paketAngka = (p: Project, k: string, d = 0): number => { const v = p.siklus?.paket[k]; return typeof v === "number" ? v : d; };

const schMemo = new WeakMap<Project, ProjectSchedule>();
export function jadwalOf(p: Project): ProjectSchedule {
  let s = schMemo.get(p);
  if (!s) schMemo.set(p, (s = projectSchedule(p)));
  return s;
}

export const hariAntara = (a: string, b: string): number | null => { const x = dateMs(a), y = dateMs(b); return x === null || y === null ? null : Math.round((y - x) / DAY); };
export const hariIni = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** Tanggal status: akhir minggu laporan bila jadwal punya tanggal mulai, selain itu hari ini. */
export function tanggalStatus(p: Project): string {
  const s = jadwalOf(p);
  return s.startDate && s.week > 0 ? addDays(s.startDate, Math.round(s.week * 7)) : hariIni();
}

export interface Kontrak { nilai: number; dpp: number; ppn: number; ppnPct: number; hps: number; dariRab: boolean; mulai: string; hari: number; akhir: string; um: number; retensi: number; pph: number }
export function kontrakOf(p: Project): Kontrak {
  const t = totalsFor(p), isi = paketAngka(p, "nilai_kontrak"), nilai = isi > 0 ? isi : t.rounded, r = t.ppnRate;
  // Bagian non-PPN pada RAB dipertahankan proporsinya di nilai kontrak.
  const dpp = t.total > 0 ? nilai * (t.subtotal / t.total) : nilai / (1 + r / 100);
  const mulai = paketTeks(p, "tgl_spmk") || jadwalOf(p).startDate || "", hari = paketAngka(p, "hari") || (p.info.durasi || 0) * 7;
  return { nilai, dpp, ppn: nilai - dpp, ppnPct: r, hps: paketAngka(p, "hps") || t.rounded, dariRab: isi <= 0, mulai, hari, akhir: mulai && hari ? addDays(mulai, hari - 1) : "", um: paketAngka(p, "um", 20), retensi: paketAngka(p, "retensi", 5), pph: paketAngka(p, "pph", 2.65) };
}

// ---------- Kurva rencana dan realisasi ----------
export interface TitikKurva { minggu: number; rencana: number; real: number | null }
const kurvaMemo = new WeakMap<Project, TitikKurva[]>();
export function kurvaOf(p: Project): TitikKurva[] {
  let out = kurvaMemo.get(p);
  if (!out) kurvaMemo.set(p, (out = kurvaDari(p, jadwalOf(p))));
  return out;
}
/** Kurva rencana dan realisasi untuk jadwal seluruh proyek atau satu cakupan (gedung / lembar). */
export function kurvaDari(p: Project, sch: ProjectSchedule): TitikKurva[] {
  const now = Math.floor(sch.week), sheets = new Map(sheetModels(p).map((s) => [s.sheetId, s.project]));
  const out: TitikKurva[] = [{ minggu: 0, rencana: 0, real: 0 }];
  for (let w = 1; w <= sch.horizon; w++) {
    let real: number | null = null, bertanggal = w === now;
    if (w <= now) {
      real = 0;
      const maps = new Map<string, ReturnType<typeof effectiveProgressMap>>();
      for (const r of sch.rows) {
        const q = sheets.get(r.sheetId);
        if (!q) continue;
        let m = maps.get(r.sheetId);
        if (!m) maps.set(r.sheetId, (m = effectiveProgressMap(q, Math.max(0, w - r.offset))));
        // Progres lama tanpa tanggal hanya diakui pada minggu status, tidak disebar ke minggu-minggu sebelumnya.
        const x = m.get(r.activityId);
        if (x?.source === "opname") { bertanggal = true; real += (r.weight * x.pct) / 100; }
        else if (w === now) real += (r.weight * (x?.pct ?? 0)) / 100;
      }
      if (!bertanggal) real = null;
    }
    out.push({ minggu: w, rencana: sch.cumulative[w - 1] ?? 100, real });
  }
  return out;
}

/** Rencana dan realisasi per bab/kegiatan pada akhir minggu tertentu. */
export function progresKegiatan(p: Project, minggu: number) {
  const sch = jadwalOf(p), sheets = new Map(sheetModels(p).map((s) => [s.sheetId, s.project]));
  const at = (w: number) => { const m = new Map<string, ReturnType<typeof effectiveProgressMap>>(); return (sheetId: string, off: number, id: string) => { let x = m.get(sheetId); if (!x) m.set(sheetId, (x = effectiveProgressMap(sheets.get(sheetId)!, Math.max(0, w - off)))); return w > 0 ? x.get(id)?.pct ?? 0 : 0; }; };
  const now = at(minggu), prev = at(minggu - 1);
  return sch.rows.map((r) => {
    let plan = 0;
    if (r.start !== null) for (let w = Math.floor(r.start); w < Math.min(minggu, Math.ceil(r.start + r.dur)); w++) plan += weekShare(r.start, r.dur, w);
    const real = now(r.sheetId, r.offset, r.activityId), lalu = prev(r.sheetId, r.offset, r.activityId);
    return { key: r.key, gedung: r.buildingName, lembar: r.sheetName, nama: r.name, bobot: r.weight, nilai: r.value, rencana: plan * 100, lalu, real };
  });
}

// ---------- Kontrak kritis ----------
export type TingkatKritis = "aman" | "terlambat" | "kritis" | "belum";
export interface HasilKritis { tingkat: TingkatKritis; periode: 1 | 2; dev: number; batas: number; pesan: string }
/** Kriteria kontrak kritis pada syarat umum kontrak: periode I (rencana 0–70%) terlambat > 10%, periode II (70–100%) > 5%. */
export function cekKritis(rencana: number, real: number, lewatTahun = false): HasilKritis {
  const periode = rencana <= 70 ? 1 : 2, batas = periode === 1 ? 10 : 5, dev = real - rencana, telat = -dev;
  if (rencana <= 0) return { tingkat: "belum", periode, dev, batas, pesan: "Belum ada rencana progres sampai minggu ini." };
  if (telat > batas + 1e-9) return { tingkat: "kritis", periode, dev, batas, pesan: `Terlambat ${telat.toFixed(2).replace(".", ",")}%, melewati batas ${batas}% periode ${periode === 1 ? "I" : "II"}. PPK memberi peringatan tertulis lalu mengadakan rapat pembuktian (SCM).` };
  if (periode === 2 && telat > 1e-9 && lewatTahun) return { tingkat: "kritis", periode, dev, batas, pesan: "Terlambat kurang dari 5%, tetapi penyelesaian melampaui tahun anggaran berjalan." };
  if (telat > 1e-9) return { tingkat: "terlambat", periode, dev, batas, pesan: `Terlambat ${telat.toFixed(2).replace(".", ",")}%, masih di bawah batas ${batas}% periode ${periode === 1 ? "I" : "II"}. Minta program percepatan.` };
  return { tingkat: "aman", periode, dev, batas, pesan: "Realisasi sama dengan atau mendahului rencana." };
}
export function kritisOf(p: Project): HasilKritis & { rencana: number; real: number; minggu: number } {
  const s = jadwalOf(p);
  return { ...cekKritis(s.planNow, s.progress), rencana: s.planNow, real: s.progress, minggu: s.week };
}

// ---------- Termin ----------
export interface TerminHitung { id: string; nama: string; progres: number; tgl: string; bayar: string; status: string; bruto: number; um: number; retensi: number; bersih: number; ppn: number; pph: number; terima: number; kumulatif: number; ket: string }
export function terminOf(p: Project): { baris: TerminHitung[]; umNilai: number; retensiTertahan: number; dibayar: number } {
  const k = kontrakOf(p), umNilai = (k.dpp * k.um) / 100, ppnEff = k.dpp > 0 ? k.ppn / k.dpp : 0;
  let prev = 0, kum = 0, tahan = 0, dibayar = 0;
  const baris = barisOf(p, "termin").map((r): TerminHitung => {
    const nama = teks(r.nama), isUm = /uang\s*muka/i.test(nama), isRet = /retensi/i.test(nama), pr = Math.max(prev, Math.min(100, angka(r.progres)));
    let bruto = 0, um = 0, retensi = 0;
    if (isUm) bruto = umNilai;
    else if (isRet) { bruto = tahan; tahan = 0; }
    else { const d = (pr - prev) / 100; bruto = k.dpp * d; um = umNilai * d; retensi = (bruto * k.retensi) / 100; tahan += retensi; prev = pr; }
    const bersih = bruto - um - retensi, ppn = bersih * ppnEff, pph = (bersih * k.pph) / 100, terima = bersih + ppn - pph;
    kum += bersih;
    if (r.status === "Dibayar") dibayar += bersih + ppn;
    return { id: r.id, nama, progres: isUm || isRet ? 0 : pr, tgl: teks(r.tgl), bayar: teks(r.bayar), status: teks(r.status), bruto, um, retensi, bersih, ppn, pph, terima, kumulatif: kum, ket: teks(r.ket) };
  });
  return { baris, umNilai, retensiTertahan: tahan, dibayar };
}
export const dendaHarian = (p: Project): number => (kontrakOf(p).dpp * paketAngka(p, "denda", 1)) / 1000;

// ---------- Biaya jasa konsultansi ----------
export function biayaJasa(p: Project, siapa: "rencana" | "awas") {
  const tim = barisOf(p, `tim_${siapa}`), non = barisOf(p, `non_${siapa}`);
  const blp = tim.reduce((n, r) => n + angka(r.ob) * angka(r.tarif), 0), blnp = non.reduce((n, r) => n + angka(r.vol) * angka(r.harga), 0);
  const jumlah = blp + blnp, ppnPct = p.info.ppn ?? 11, ppn = (jumlah * ppnPct) / 100, fisik = totalsFor(p).subtotal;
  return { blp, blnp, jumlah, ppnPct, ppn, total: jumlah + ppn, porsi: fisik > 0 ? (jumlah / fisik) * 100 : 0, nonPorsi: jumlah > 0 ? (blnp / jumlah) * 100 : 0 };
}

// ---------- Mutu beton ----------
export interface EvaluasiBeton { fc: number; n: number; rata: number; min: number; s: number | null; min3: number | null; batasMin: number; ok: boolean; catatan: string[] }
/** Kriteria penerimaan SNI 2847: rata-rata tiga hasil berurutan ≥ f'c, dan tidak ada hasil di bawah f'c − 3,5 MPa (f'c ≤ 35) atau 0,9 f'c. */
export function evaluasiBeton(rows: readonly Baris[], fc28: (r: Baris) => number): EvaluasiBeton[] {
  const g = new Map<number, Baris[]>();
  for (const r of rows) if (angka(r.fc) > 0 && fc28(r) > 0) g.set(angka(r.fc), [...(g.get(angka(r.fc)) ?? []), r]);
  return [...g].sort((a, b) => a[0] - b[0]).map(([fc, list]) => {
    const v = [...list].sort((a, b) => teks(a.cor).localeCompare(teks(b.cor))).map(fc28), n = v.length, rata = v.reduce((a, b) => a + b, 0) / n, min = Math.min(...v);
    const tiga = v.slice(2).map((_, i) => (v[i] + v[i + 1] + v[i + 2]) / 3), min3 = tiga.length ? Math.min(...tiga) : null, batasMin = fc <= 35 ? fc - 3.5 : 0.9 * fc;
    const catatan: string[] = [];
    if (min3 === null) catatan.push("Kurang dari tiga hasil uji; syarat rata-rata belum dapat dinilai.");
    else if (min3 < fc) catatan.push(`Ada rata-rata tiga hasil berurutan ${min3.toFixed(2).replace(".", ",")} MPa, di bawah f'c.`);
    if (min < batasMin) catatan.push(`Hasil terendah ${min.toFixed(2).replace(".", ",")} MPa, di bawah batas ${batasMin.toFixed(2).replace(".", ",")} MPa.`);
    return { fc, n, rata, min, s: n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - rata) ** 2, 0) / (n - 1)) : null, min3, batasMin, ok: min3 !== null && min3 >= fc && min >= batasMin, catatan };
  });
}

// ---------- K3 dan stok ----------
export const orangHari = (r: Baris): number => angka(r.mandor) + angka(r.tukang) + angka(r.pekerja) + angka(r.operator);
export function statistikK3(p: Project) {
  const jam = barisOf(p, "harian").reduce((n, r) => n + orangHari(r) * 8, 0), ins = barisOf(p, "insiden");
  const lti = ins.filter((r) => r.jenis === "Hilang hari kerja" || r.jenis === "Fatal").length, hari = ins.reduce((n, r) => n + angka(r.hari), 0);
  return { jam, lti, hari, hampir: ins.filter((r) => r.jenis === "Hampir celaka").length, fr: jam ? (lti * 1e6) / jam : 0, sr: jam ? (hari * 1e6) / jam : 0 };
}
export function saldoStok(p: Project) {
  const m = new Map<string, { barang: string; sat: string; masuk: number; keluar: number; akhir: string }>();
  for (const r of barisOf(p, "stok")) {
    const k = `${teks(r.barang).trim().toLowerCase()}|${teks(r.sat)}`, x = m.get(k) ?? { barang: teks(r.barang), sat: teks(r.sat), masuk: 0, keluar: 0, akhir: "" };
    x.masuk += angka(r.masuk); x.keluar += angka(r.keluar); if (teks(r.tgl) > x.akhir) x.akhir = teks(r.tgl);
    m.set(k, x);
  }
  return [...m.values()].map((x) => ({ ...x, saldo: x.masuk - x.keluar }));
}

// ---------- Tindak lanjut ----------
export interface Peringatan { tone: "err" | "warn" | "info"; judul: string; ket: string; panel: string; reg?: string }
const PANEL_PERAN = { ppk: "doc.paket", perencana: "doc.perencana", pengawas: "doc.pengawas", kontraktor: "doc.kontraktor" } as const;
export function peringatanOf(p: Project): Peringatan[] {
  if (!p.siklus) return [];
  const out: Peringatan[] = [], hari = tanggalStatus(p), k = kontrakOf(p), pagu = paketAngka(p, "pagu"), kr = kritisOf(p);
  const push = (tone: Peringatan["tone"], judul: string, ket: string, peran: keyof typeof PANEL_PERAN, reg?: string) => out.push({ tone, judul, ket, panel: PANEL_PERAN[peran], reg });
  if (kr.tingkat === "kritis") push("err", "Kontrak kritis", kr.pesan, "pengawas", "@jadwal");
  else if (kr.tingkat === "terlambat") push("warn", "Progres terlambat", kr.pesan, "pengawas", "@jadwal");
  if (pagu > 0 && k.hps > pagu) push("err", "HPS melebihi pagu", "Nilai HPS lebih besar dari pagu anggaran. Kurangi lingkup atau revisi pagu.", "ppk", "@paket");
  if (!k.dariRab && k.nilai > k.hps) push("err", "Nilai kontrak di atas HPS", "Periksa nilai kontrak atau HPS pada data paket.", "ppk", "@paket");
  for (const j of barisOf(p, "jaminan")) {
    if (j.status !== "Aktif" || !j.akhir) continue;
    const s = hariAntara(hari, teks(j.akhir));
    if (s !== null && s < 0) push("err", `${teks(j.jenis)} sudah berakhir`, `Berakhir ${-s} hari lalu dan belum diperpanjang.`, "ppk", "jaminan");
    else if (s !== null && s <= 30) push("warn", `${teks(j.jenis)} berakhir ${s} hari lagi`, "Minta perpanjangan kepada penerbit sebelum jatuh tempo.", "ppk", "jaminan");
  }
  const jp = barisOf(p, "jaminan").find((j) => j.jenis === "Jaminan Pelaksanaan");
  if (jp && !k.dariRab) { const min = k.nilai < 0.8 * k.hps ? 0.05 * k.hps : 0.05 * k.nilai; if (angka(jp.nilai) < min - 1) push("err", "Jaminan pelaksanaan kurang", `Minimal 5% dari ${k.nilai < 0.8 * k.hps ? "HPS karena kontrak di bawah 80% HPS" : "nilai kontrak"}.`, "ppk", "jaminan"); }
  const terbuka = (id: string, judul: string, peran: keyof typeof PANEL_PERAN) => {
    const rows = barisOf(p, id).filter((r) => r.status !== "Selesai"), telat = rows.filter((r) => r.batas && teks(r.batas) < hari);
    if (telat.length) push("err", `${telat.length} ${judul} melewati batas`, telat.slice(0, 2).map((r) => teks(r.no) || teks(r.uraian)).join("; "), peran, id);
    else if (rows.length) push("warn", `${rows.length} ${judul} belum selesai`, rows.slice(0, 2).map((r) => teks(r.no) || teks(r.uraian)).join("; "), peran, id);
  };
  terbuka("ncr", "NCR", "pengawas"); terbuka("instruksi", "instruksi lapangan", "pengawas"); terbuka("cacat", "cacat pekerjaan", "pengawas");
  for (const [id, judul] of [["izin", "izin mulai kerja"], ["material", "persetujuan material"], ["shop", "gambar kerja"]] as const) { const n = barisOf(p, id).filter((r) => r.status === "Diajukan").length; if (n) push("warn", `${n} ${judul} menunggu persetujuan`, "Pengawas perlu memberi keputusan.", "kontraktor", id); }
  const besar = barisOf(p, "ibprp").filter((r) => tingkatRisiko(risiko(r.k2, r.a2)) === "Besar").length;
  if (besar) push("err", `${besar} kegiatan masih berisiko besar`, "Risiko sisa setelah pengendalian belum turun. Tambah pengendalian sebelum bekerja.", "kontraktor", "ibprp");
  const minus = saldoStok(p).filter((x) => x.saldo < -1e-9).length;
  if (minus) push("err", `${minus} saldo stok negatif`, "Pemakaian melebihi penerimaan yang tercatat.", "kontraktor", "stok");
  const uji = barisOf(p, "uji").filter((r) => r.putus === "Tidak memenuhi").length;
  if (uji) push("warn", `${uji} hasil uji tidak memenuhi`, "Pastikan sudah ada NCR dan uji ulang.", "pengawas", "uji");
  const rank = { err: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.tone] - rank[b.tone]);
}
