// Inti pembuat dokumen: blok isi netral → HTML untuk pratinjau, cetak/PDF, dan Word. Data kosong ditulis titik-titik dan dilaporkan.
import { fmt, terbilang } from "@/core/format";
import type { Project } from "../types";
import { jadwalOf, kontrakOf, paketTeks, barisOf, tanggalStatus, type Kontrak } from "./hitung";
import { beriKunci, kamusData, terapkan, untaian, type BlokK } from "./kustom";
import { angka, REG, siklusKosong, teks, type Baris, type IsianDokumen, type Nilai, type Peran, type Siklus } from "./model";

export type Rata = "l" | "r" | "c";
export interface KolomDok { l: string; a?: Rata; w?: number }
export interface Ttd { atas: string; instansi: string; nama: string; jabatan: string; nip?: string }
export type Blok =
  | { t: "judul"; teks: string; nomor?: string }
  | { t: "sub"; teks: string }
  | { t: "p"; teks: string; rata?: "tengah"; tebal?: boolean }
  | { t: "kv"; baris: [string, string][] }
  | { t: "tabel"; kolom: KolomDok[]; baris: string[][]; kaki?: string[][]; kecil?: boolean }
  | { t: "daftar"; butir: string[]; gaya?: "1" | "a" | "-" }
  | { t: "ttd"; tempat?: string; pihak: Ttd[] }
  | { t: "halaman" }
  | { t: "foto"; foto: { id: string; ket: string }[] }
  | BlokJadwal;
/** Time schedule: bar per baris dengan kurva S di atasnya. */
export interface BarisCetak { no: string; nama: string; level: number; tebal: boolean; rangkum: boolean; bobot: number; start: number | null; dur: number; prog: number; mingguan: number[] }
export interface BlokJadwal { t: "jadwal"; n: number; bulan: { label: string; span: number }[]; baris: BarisCetak[]; rencana: number[]; real: (number | null)[]; status: number; angka: boolean }
export interface Dokumen {
  judul: string; kop: Peran; tegak: boolean; kertas?: "A3"; blok: BlokK[]; kurang: string[];
  /** Kunci ubahan yang teks bawaannya sudah berubah. */
  basi: string[];
  /** Teks bawaan per kunci, untuk menyimpan ubahan baru. */
  asli: Map<string, string>;
  /** Jangan tampilkan kop bila identitas penyusun belum ada. */
  kopOpsional?: boolean;
}

export type Fase = "Persiapan" | "Perencanaan" | "Pemilihan" | "Mulai kerja" | "Pelaksanaan" | "Pengendalian" | "Serah terima";
export const FASE: readonly Fase[] = ["Persiapan", "Perencanaan", "Pemilihan", "Mulai kerja", "Pelaksanaan", "Pengendalian", "Serah terima"];
export interface DokDef {
  id: string; judul: string; fase: Fase; peran: Peran; ket: string;
  /** Kode pada nomor surat bawaan. */
  kode?: string;
  /** Register sumber agar pengguna dapat langsung melengkapi. */
  reg?: string;
  lanskap?: boolean;
  kertas?: "A3";
  /** Laporan estimasi: melintang bila tabelnya lebar; kop dan penanda tangan boleh kosong. */
  otomatis?: boolean;
  /** Dokumen per baris register atau per periode. */
  pilihan?: (p: Project) => [string, string][];
  isi: (d: K, pilih: string) => Blok[];
}
/** Pengaturan tampilan khusus laporan (mis. format perhitungan volume). */
export type OpsiDok = Record<string, unknown>;

const BLN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const ROMAWI = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];
export const TITIK = "………………";
export const tglId = (s: unknown): string => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(teks(s)); return m ? `${+m[3]} ${BLN[+m[2] - 1]} ${m[1]}` : TITIK; };
export const namaHari = (s: string): string => { const t = Date.parse(`${s}T00:00:00Z`); return Number.isFinite(t) ? HARI[new Date(t).getUTCDay()] : TITIK; };
const kata = (n: number) => { const s = terbilang(n).replace(/\s*rupiah$/i, ""); return s.replace(/(^|\s)\S/g, (c) => c.toUpperCase()); };
export const rupiah = (n: number): string => `Rp${fmt(Math.round(n), 0)}`;
export const rupiahKata = (n: number): string => `${rupiah(n)} (${kata(Math.round(n))} Rupiah)`;
export const persen = (n: number, d = 2): string => `${fmt(n, d)}%`;
/** Potong pada batas kata. */
export const ringkas = (s: string, n = 90): string => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(" ", n) > n / 2 ? s.lastIndexOf(" ", n) : n).replace(/[,;:]$/, "")}…`);

/** Konteks isi dokumen: pembaca data yang mencatat setiap medan kosong. */
export class K {
  readonly s: Siklus; readonly k: Kontrak; readonly tgl: string; readonly kurang = new Set<string>();
  constructor(readonly p: Project, readonly def: DokDef, readonly isian: IsianDokumen, readonly opsi: OpsiDok = {}) {
    this.s = p.siklus ?? siklusKosong(); this.k = kontrakOf(p); this.tgl = isian.tgl || tanggalStatus(p);
  }
  /** Medan paket; kosong → titik-titik dan masuk daftar kelengkapan. */
  v(k: string, label: string): string { const x = paketTeks(this.p, k).trim(); if (x) return x; this.kurang.add(label); return TITIK; }
  d(k: string, label: string): string { return paketTeks(this.p, k) ? tglId(paketTeks(this.p, k)) : (this.kurang.add(label), TITIK); }
  reg(id: string): Baris[] { const r = barisOf(this.p, id); if (!r.length) this.kurang.add(`Register "${REG.get(id)?.judul ?? id}" masih kosong`); return r; }
  baris(id: string, pilih: string): Baris { const r = this.reg(id); return r.find((x) => x.id === pilih) ?? r[r.length - 1] ?? { id: "" }; }
  get paket(): string { return paketTeks(this.p, "paket") || this.p.info.name; }
  get lokasi(): string { return paketTeks(this.p, "lokasi") || this.p.info.lokasi || TITIK; }
  get tahun(): string { return paketTeks(this.p, "tahun") || String(this.p.info.tahun); }
  get kota(): string { return paketTeks(this.p, "kota_surat") || (this.p.info.lokasi.split(",").map((x) => x.trim()).find((x) => /^(kota|kab)/i.test(x)) ?? "").replace(/^Kota\s+/i, "") || TITIK; }
  get sch() { return jadwalOf(this.p); }
  get nomor(): string {
    if (this.isian.no) return this.isian.no;
    this.kurang.add("Nomor dokumen");
    const m = /^(\d{4})-(\d{2})/.exec(this.tgl), bagian: Record<string, string> = { urut: "……", kode: this.def.kode ?? this.def.id.toUpperCase().replace(/_/g, "-"), bulan: m ? ROMAWI[+m[2] - 1] : "…", tahun: m?.[1] ?? this.tahun };
    return (paketTeks(this.p, "format_nomor") || "{urut}/{kode}/{bulan}/{tahun}").replace(/\{(urut|kode|bulan|tahun)\}/g, (_x, k: string) => bagian[k]);
  }
  nama(x: Peran): string { return x === "ppk" ? this.v("ppk_instansi", "Instansi PPK") : this.v({ perencana: "rcn_nama", pengawas: "pws_nama", kontraktor: "ktr_nama" }[x], `Nama ${x}`); }
  ttd(x: Peran, atas: string): Ttd {
    if (x === "ppk") return { atas, instansi: this.v("ppk_instansi", "Instansi PPK"), nama: this.v("ppk_nama", "Nama PPK"), jabatan: "Pejabat Pembuat Komitmen", nip: paketTeks(this.p, "ppk_nip") };
    const a = { perencana: "rcn", pengawas: "pws", kontraktor: "ktr" }[x];
    return { atas, instansi: this.nama(x), nama: this.v(`${a}_wakil`, `Penanda tangan ${x}`), jabatan: this.v(`${a}_jabatan`, `Jabatan penanda tangan ${x}`) };
  }
  tanda(...x: [Peran, string][]): Blok { return { t: "ttd", tempat: `${this.kota}, ${tglId(this.tgl)}`, pihak: x.map(([a, b]) => this.ttd(a, b)) }; }
  /** Identitas paket yang dipakai hampir semua dokumen. */
  identitas(kontrak = true): Blok {
    const r: [string, string][] = [["Pekerjaan", this.paket], ["Lokasi", this.lokasi], ["Sumber dana / TA", `${this.v("sumber_dana", "Sumber dana")} / ${this.tahun}`]];
    if (kontrak) r.push(["Nomor kontrak", `${this.v("no_kontrak", "Nomor kontrak")}, tanggal ${this.d("tgl_kontrak", "Tanggal kontrak")}`], ["Nilai kontrak", `${rupiah(this.k.nilai)} termasuk PPN`], ["Penyedia", this.nama("kontraktor")], ["Konsultan pengawas", this.nama("pengawas")]);
    return { t: "kv", baris: r };
  }
  /** Lampiran foto dari baris register (paling banyak `maks`). */
  dokumentasi(rows: readonly Baris[], ket: (r: Baris) => string, maks = 8): Blok[] {
    const foto = rows.flatMap((r) => teks(r.foto).split(",").filter(Boolean).map((id) => ({ id, ket: ringkas(ket(r)) }))).slice(0, maks);
    return foto.length ? [{ t: "sub", teks: "Dokumentasi" }, { t: "foto", foto }] : [];
  }
  /** Pembuka baku berita acara dengan hari dan tanggal terbilang. */
  pembuka(t = this.tgl): Blok {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
    return { t: "p", teks: m ? `Pada hari ini, ${namaHari(t)}, tanggal ${kata(+m[3])}, bulan ${BLN[+m[2] - 1]}, tahun ${kata(+m[1])} (${m[3]}-${m[2]}-${m[1]}), bertempat di ${this.lokasi}, kami yang bertanda tangan di bawah ini:` : `Pada hari ini, ${TITIK}, kami yang bertanda tangan di bawah ini:` };
  }
  pihakKv(...x: [Peran, string][]): Blok[] {
    return x.flatMap(([a, sebut], i): Blok[] => { const t = this.ttd(a, ""), al = a === "ppk" ? this.v("ppk_alamat", "Alamat PPK") : this.v(`${{ perencana: "rcn", pengawas: "pws", kontraktor: "ktr" }[a]}_alamat`, `Alamat ${a}`); return [{ t: "kv", baris: [[`${i + 1}. Nama`, t.nama], ["Jabatan", t.jabatan], ["Bertindak untuk", t.instansi], ["Alamat", al]] }, { t: "p", teks: `Selanjutnya disebut ${sebut}.` }]; });
  }
  surat(kepada: string, hal: string, lampiran = "1 (satu) berkas"): Blok[] {
    return [{ t: "kv", baris: [["Nomor", this.nomor], ["Lampiran", lampiran], ["Perihal", hal]] }, { t: "p", teks: `Kepada Yth.\n${kepada}\ndi Tempat` }, { t: "p", teks: "Dengan hormat," }];
  }
  /** Tabel langsung dari register memakai definisi kolomnya. */
  tabelReg(id: string, kolom: readonly string[], rows = this.reg(id), kecil = true): Blok {
    const def = REG.get(id)!, cs = kolom.map((k) => def.kolom.find((c) => c.k === k)!);
    const isiSel = (jenis: string, v: Nilai) => (v === "" ? "–" : jenis === "tanggal" ? tglId(v) : jenis === "uang" ? fmt(Math.round(angka(v)), 0) : jenis === "angka" || jenis === "persen" ? (typeof v === "number" ? fmt(v, Number.isInteger(v) ? 0 : 2) : v) : String(v));
    const num = (j: string) => j === "uang" || j === "angka" || j === "persen";
    const jml = cs.some((c) => c.jumlah && c.jenis === "uang");
    return {
      t: "tabel", kecil, kolom: [{ l: "No", a: "c", w: 5 }, ...cs.map((c): KolomDok => ({ l: c.label, a: num(c.jenis) ? "r" : "l", w: c.w ? c.w / 14 : undefined }))],
      baris: rows.length ? rows.map((r, i) => [String(i + 1), ...cs.map((c) => isiSel(c.jenis, c.hitung ? c.hitung(r) : r[c.k] ?? ""))]) : [["", ...cs.map((_, i) => (i ? "" : "Belum ada data"))]],
      ...(jml && rows.length ? { kaki: [["", ...cs.map((c, i) => (c.jumlah && c.jenis === "uang" ? fmt(Math.round(rows.reduce((n, r) => n + angka(c.hitung ? c.hitung(r) : r[c.k]), 0)), 0) : i === 0 ? "Jumlah" : ""))]] } : {}),
    };
  }
}

export const kunciDok = (id: string, pilih = ""): string => (pilih ? `${id}:${pilih}` : id);
export function buatDokumen(p: Project, def: DokDef, pilih = "", opsi: OpsiDok = {}): Dokumen {
  const isian = p.siklus?.dok?.[kunciDok(def.id, pilih)] ?? {}, d = new K(p, def, isian, opsi), dasar = beriKunci(def.isi(d, pilih));
  const tegak = def.lanskap !== undefined ? !def.lanskap : !(def.otomatis && dasar.some((b) => b.t === "jadwal" || (b.t === "tabel" && b.kolom.length > 7)));
  const { blok, basi, asli } = terapkan(dasar, [p.siklus?.tpl?.[def.id], isian], kamusData(p));
  if (isian.catatan?.trim()) { const at = blok.findIndex((b) => b.t === "ttd"), c: BlokK[] = [{ t: "sub", teks: "Catatan", k: "cat0" }, { t: "p", teks: isian.catatan.trim(), k: "cat1" }]; blok.splice(at < 0 ? blok.length : at, 0, ...c); }
  return { judul: def.judul, kop: def.peran, tegak, kertas: def.kertas, blok, basi, asli, kopOpsional: def.otomatis, kurang: [...d.kurang] };
}

// ---------- HTML ----------
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const br = (s: string) => esc(s).replace(/\n/g, "<br>");
const RATA: Record<Rata, string> = { l: "left", r: "right", c: "center" };

export function kopHtml(p: Project, x: Peran, opsional = false): string {
  const g = (k: string) => esc(paketTeks(p, k));
  const a = { perencana: "rcn", pengawas: "pws", kontraktor: "ktr", ppk: "" }[x], logo = p.siklus?.logo?.[x];
  let [atas, nama, bawah] = x === "ppk" ? [g("ppk_instansi"), g("ppk_unit") || esc(p.info.pemilik), g("ppk_alamat")] : [{ perencana: "KONSULTAN PERENCANA", pengawas: "KONSULTAN PENGAWAS", kontraktor: "KONTRAKTOR PELAKSANA" }[x], g(`${a}_nama`), [g(`${a}_alamat`), g(`${a}_npwp`) && `NPWP ${g(`${a}_npwp`)}`].filter(Boolean).join(" · ")];
  if (!nama && !(x === "ppk" && atas)) {
    const cetak = p.printSettings?.defaultSetup;
    if (cetak?.companyName) [atas, nama, bawah] = ["", esc(cetak.companyName), esc(cetak.companySubtitle ?? "")];
    else if (opsional && !logo) return "";
    else if (x !== "ppk") nama = "(nama perusahaan)";
  }
  const isi = `<div class="dk-kop1">${atas}</div><div class="dk-kop2">${nama}</div><div class="dk-kop3">${bawah}</div>`;
  return logo ? `<div class="dk-kop"><table class="dk-logo"><tbody><tr><td style="width:24mm"><img src="${esc(logo)}" width="72" alt="Logo"></td><td>${isi}</td><td style="width:24mm"></td></tr></tbody></table></div>` : `<div class="dk-kop">${isi}</div>`;
}

export interface OpsiHtml { edit?: boolean; word?: boolean; /** Alamat gambar untuk satu ID foto. */ foto?: (id: string) => string | undefined }
/** Tanpa mode ubah, atribut penanda tidak ditulis sehingga hasil cetak bersih. */
export function blokHtml(b: BlokK, o: OpsiHtml = {}): string {
  const k = (s: string) => (o.edit ? ` data-k="${esc(s)}"` : "");
  if (b.sembunyi) return o.edit ? `<div class="dk-sembunyi" data-k="${esc(b.k)}">Bagian disembunyikan: ${esc(untaian(b).map((u) => u.s).join(" ").slice(0, 70))}…</div>` : "";
  switch (b.t) {
    case "judul": return `<h1${k(b.k)}>${br(b.teks)}</h1>${b.nomor ? `<p class="dk-no">Nomor: ${esc(b.nomor)}</p>` : ""}`;
    case "sub": return `<h2${k(b.k)}>${br(b.teks)}</h2>`;
    case "p": return `<p class="${b.rata === "tengah" ? "dk-c" : ""}${b.tebal ? " dk-b" : ""}"${k(b.k)}>${br(b.teks)}</p>`;
    case "kv": return `<table class="dk-kv"><tbody>${b.baris.map(([l, v], i) => `<tr><td class="dk-k"${k(`${b.k}:l${i}`)}>${esc(l)}</td><td class="dk-t">:</td><td${k(`${b.k}:v${i}`)}>${br(v)}</td></tr>`).join("")}</tbody></table>`;
    case "daftar": { const tag = b.gaya === "-" ? "ul" : "ol"; return `<${tag}${tag === "ol" ? ` type="${b.gaya ?? "1"}"` : ""}>${b.butir.map((x, i) => `<li${k(`${b.k}:i${i}`)}>${br(x)}</li>`).join("")}</${tag}>`; }
    case "halaman": return `<div class="dk-pb"></div>`;
    case "foto": {
      const sel = b.foto.map((f, i) => { const u = o.foto?.(f.id); return `<td>${u ? `<img src="${esc(u)}" width="290" alt="">` : `<div class="dk-fk">Foto ${i + 1}</div>`}<div class="dk-ket"${k(`${b.k}:c${i}`)}>${br(f.ket)}</div></td>`; });
      return `<table class="dk-foto"><tbody>${Array.from({ length: Math.ceil(sel.length / 2) }, (_, i) => `<tr>${sel[i * 2]}${sel[i * 2 + 1] ?? "<td></td>"}</tr>`).join("")}</tbody></table>`;
    }
    case "jadwal": return o.word ? jadwalWord(b) : jadwalHtml(b);
    case "tabel": {
      const sum = b.kolom.reduce((n, c) => n + (c.w ?? 10), 0), al = (i: number) => ` style="text-align:${RATA[b.kolom[i]?.a ?? "l"]}"`;
      return `<table class="dk-tb${b.kecil ? " dk-s" : ""}"><colgroup>${b.kolom.map((c) => `<col style="width:${(((c.w ?? 10) / sum) * 100).toFixed(2)}%">`).join("")}</colgroup><thead><tr>${b.kolom.map((c, i) => `<th${k(`${b.k}:h${i}`)}>${esc(c.l)}</th>`).join("")}</tr></thead><tbody>${b.baris.map((r, x) => `<tr>${r.map((v, i) => `<td${al(i)}${k(`${b.k}:r${x}c${i}`)}>${br(v)}</td>`).join("")}</tr>`).join("")}</tbody>${b.kaki ? `<tfoot>${b.kaki.map((r, x) => `<tr>${r.map((v, i) => `<td${al(i)}${k(`${b.k}:f${x}c${i}`)}>${br(v)}</td>`).join("")}</tr>`).join("")}</tfoot>` : ""}</table>`;
    }
    case "ttd": {
      const n = b.pihak.length, per = n > 3 ? 2 : Math.max(1, n), rows: [Ttd, number][][] = [];
      for (let i = 0; i < n; i += per) rows.push(b.pihak.slice(i, i + per).map((t, j): [Ttd, number] => [t, i + j]));
      return `<div class="dk-ttd">${b.tempat ? `<p class="dk-r"${k(`${b.k}:tempat`)}>${esc(b.tempat)}</p>` : ""}<table class="dk-tt"><tbody>${rows.map((r) => `<tr>${n === 1 ? `<td style="width:55%"></td>` : ""}${r.map(([t, i]) => `<td><div${k(`${b.k}:a${i}`)}>${br(t.atas)}</div><div class="dk-b"${k(`${b.k}:s${i}`)}>${esc(t.instansi)}</div><div class="dk-sp">&nbsp;</div><div class="dk-u"${k(`${b.k}:n${i}`)}>${esc(t.nama)}</div><div${k(`${b.k}:j${i}`)}>${esc(t.jabatan)}</div>${t.nip ? `<div>NIP ${esc(t.nip)}</div>` : ""}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }
  }
}
export const isiHtml = (p: Project, d: Dokumen, o: OpsiHtml = {}): string => kopHtml(p, d.kop, d.kopOpsional) + d.blok.map((b) => blokHtml(b, o)).join("");

// ---------- Time schedule ----------
const f1 = (v: number) => (Math.abs(v) >= 99.95 ? "100" : fmt(v, 1));
const kakiJadwal = (b: BlokJadwal): [string, (i: number) => number | null][] => [
  ["Rencana per minggu (%)", (i) => b.rencana[i + 1] - b.rencana[i]], ["Rencana kumulatif (%)", (i) => b.rencana[i + 1]],
  ["Realisasi per minggu (%)", (i) => (b.real[i + 1] == null || b.real[i] == null ? null : b.real[i + 1]! - b.real[i]!)], ["Realisasi kumulatif (%)", (i) => b.real[i + 1] ?? null],
  ["Deviasi (%)", (i) => (b.real[i + 1] == null ? null : b.real[i + 1]! - b.rencana[i + 1])],
];
/** Halaman A3 melintang (lebar isi 400 mm): bar digambar per baris, kurva S ditumpangkan pada tiap halaman. */
function jadwalHtml(b: BlokJadwal): string {
  const NO = 9, BOBOT = 13, W = Math.min(9, (400 - NO - BOBOT - 96) / b.n), URAIAN = Math.min(150, 400 - NO - BOBOT - W * b.n), LEBAR = W * b.n, T = 4.3, KIRI = NO + URAIAN + BOBOT;
  const mm = (v: number) => `${+v.toFixed(3)}mm`, halaman: BarisCetak[][] = [];
  // Halaman terakhir menyisakan ruang untuk tabel progres dan tanda tangan (kira-kira 16 baris).
  for (let i = 0; i < b.baris.length; ) {
    const muat = halaman.length ? 55 : 44, sisa = b.baris.length - i, ambil = sisa <= muat - 16 ? sisa : Math.min(muat, Math.max(1, sisa - 6));
    halaman.push(b.baris.slice(i, i + ambil)); i += ambil;
  }
  const kepala = `<div class="js-k"><span style="width:${mm(NO)}">No</span><span style="width:${mm(URAIAN)}">Uraian pekerjaan</span><span style="width:${mm(BOBOT)}">Bobot %</span><div style="width:${mm(LEBAR)}"><div class="js-bln">${b.bulan.map((x) => `<span style="width:${mm(x.span * W)}">${esc(x.span * W >= 14 ? x.label : x.label.slice(0, 3))}</span>`).join("")}</div><div class="js-mgg">${Array.from({ length: b.n }, (_, i) => `<span style="width:${mm(W)}">${i + 1}</span>`).join("")}</div></div></div>`;
  const svg = (tinggi: number) => {
    const y = (v: number) => (990 - Math.min(100, Math.max(0, v)) * 9.8).toFixed(1), titik = (a: (number | null)[]) => a.flatMap((v, i) => (v === null ? [] : [`${i * 100},${y(v)}`])).join(" ");
    const garis = Array.from({ length: b.n + 1 }, (_, i) => `<line class="v" x1="${i * 100}" x2="${i * 100}" y1="0" y2="1000"/>`).join("") + [25, 50, 75, 100].map((v) => `<line class="h" x1="0" x2="${b.n * 100}" y1="${y(v)}" y2="${y(v)}"/>`).join("");
    return `<svg style="left:${mm(KIRI)};width:${mm(LEBAR)};height:${mm(tinggi)}" viewBox="0 0 ${b.n * 100} 1000" preserveAspectRatio="none">${garis}<polyline class="r" points="${titik(b.rencana)}"/><polyline class="n" points="${titik(b.real)}"/>${b.status > 0 ? `<line class="s" x1="${b.status * 100}" x2="${b.status * 100}" y1="0" y2="1000"/>` : ""}</svg>`
      + [0, 25, 50, 75, 100].map((v) => `<em style="left:${mm(KIRI + LEBAR + 0.6)};top:${mm(Math.max(0, Math.min(tinggi - 2.6, ((990 - v * 9.8) / 1000) * tinggi - 1.3)))}">${v}</em>`).join("");
  };
  const baris = (r: BarisCetak) => {
    const bar = r.start === null ? "" : r.rangkum ? `<i class="rk" style="left:${mm(r.start * W)};width:${mm(r.dur * W)}"></i>` : `<i style="left:${mm(r.start * W)};width:${mm(r.dur * W)}"><b style="width:${Math.min(100, r.prog).toFixed(1)}%"></b></i>`;
    const angka = b.angka ? r.mingguan.map((v, i) => (v > 0.0049 ? `<u style="left:${mm(i * W)};width:${mm(W)}">${fmt(v, v < 1 ? 2 : 1)}</u>` : "")).join("") : "";
    return `<div class="js-b${r.tebal ? " tb" : ""}${b.angka ? " ag" : ""}" style="height:${mm(T)}"><span style="width:${mm(NO)}">${esc(r.no)}</span><span class="nm" style="width:${mm(URAIAN)};padding-left:${mm(1 + r.level * 2)}">${esc(r.nama)}</span><span class="bb" style="width:${mm(BOBOT)}">${fmt(r.bobot, r.bobot < 1 ? 2 : 1)}</span><div style="width:${mm(LEBAR)}">${bar}${angka}</div></div>`;
  };
  const kaki = `<div class="js-kaki">${kakiJadwal(b).map(([l, f]) => `<div class="js-b" style="height:4mm"><span style="width:${mm(KIRI)}">${l}</span><div style="width:${mm(LEBAR)};display:flex">${Array.from({ length: b.n }, (_, i) => { const v = f(i); return `<span style="width:${mm(W)}">${v === null ? "" : f1(v)}</span>`; }).join("")}</div></div>`).join("")}<p class="js-leg"><span class="kr"></span> Rencana <span class="kn"></span> Realisasi</p></div>`;
  return halaman.map((h, i) => `<div class="js${i < halaman.length - 1 ? " dk-pbs" : ""}">${kepala}<div class="js-isi">${h.map(baris).join("")}${svg(h.length * T)}</div>${i === halaman.length - 1 ? kaki : ""}</div>`).join("");
}
/** Word tidak mendukung tumpang tindih SVG: bar menjadi sel berwarna dan kurva S menjadi titik pada sel. */
function jadwalWord(b: BlokJadwal): string {
  const n = b.baris.length, titik = (v: number) => Math.round((1 - v / 100) * (n - 1));
  const kepala = `<tr><th rowspan="2">No</th><th rowspan="2">Uraian pekerjaan</th><th rowspan="2">Bobot %</th>${b.bulan.map((x) => `<th colspan="${x.span}">${esc(x.label)}</th>`).join("")}</tr><tr>${Array.from({ length: b.n }, (_, i) => `<th>${i + 1}</th>`).join("")}</tr>`;
  const badan = b.baris.map((r, ri) => `<tr><td>${esc(r.no)}</td><td style="padding-left:${2 + r.level * 6}pt">${r.tebal ? `<b>${esc(r.nama)}</b>` : esc(r.nama)}</td><td style="text-align:right">${fmt(r.bobot, 2)}</td>${Array.from({ length: b.n }, (_, i) => {
    const isi = r.start !== null && i + 1 > r.start && i < r.start + r.dur, k = [b.rencana[i + 1] !== undefined && titik(b.rencana[i + 1]) === ri ? `<span style="color:#1f5fbf">●</span>` : "", b.real[i + 1] != null && titik(b.real[i + 1]!) === ri ? `<span style="color:#d9532f">●</span>` : ""].join("");
    return `<td style="text-align:center${isi ? `;background:${r.rangkum ? "#8595a8" : "#9fc7e8"}` : ""}">${k || (b.angka && r.mingguan[i] > 0.0049 ? fmt(r.mingguan[i], 1) : "")}</td>`;
  }).join("")}</tr>`).join("");
  const kaki = kakiJadwal(b).map(([l, f]) => `<tr><td colspan="3"><b>${l}</b></td>${Array.from({ length: b.n }, (_, i) => { const v = f(i); return `<td>${v === null ? "" : f1(v)}</td>`; }).join("")}</tr>`).join("");
  return `<table class="dk-tb" style="font-size:6pt"><thead>${kepala}</thead><tbody>${badan}${kaki}</tbody></table>`;
}
/** Gaya dokumen dinas; dipakai sama persis pada pratinjau, cetak dan Word. */
export const DOK_CSS = `.dk{font-family:"Bookman Old Style","Times New Roman",Times,serif;font-size:11pt;line-height:1.42;color:#111;background:#fff}
.dk p{margin:0 0 7pt;text-align:justify}.dk p.dk-c{text-align:center}.dk p.dk-r{text-align:right;margin:10pt 0 4pt}.dk .dk-b{font-weight:bold}
.dk h1{font-size:13pt;text-align:center;margin:10pt 0 2pt;font-weight:bold;text-transform:uppercase;line-height:1.3}.dk .dk-no{text-align:center;margin:0 0 12pt}
.dk h2{font-size:11.5pt;margin:12pt 0 4pt;font-weight:bold;break-after:avoid;page-break-after:avoid}
.dk .dk-kop{text-align:center;border-bottom:2.5pt double #111;padding-bottom:5pt;margin-bottom:10pt}.dk .dk-kop1{font-size:11pt}.dk .dk-kop2{font-size:14pt;font-weight:bold}.dk .dk-kop3{font-size:9pt}
.dk table{border-collapse:collapse;width:100%;margin:0 0 8pt}.dk .dk-kv td{padding:1pt 3pt;vertical-align:top;border:0}.dk .dk-k{width:28%}.dk .dk-t{width:2%}
.dk .dk-tb{table-layout:fixed}.dk .dk-tb th,.dk .dk-tb td{border:.75pt solid #333;padding:2.5pt 4pt;vertical-align:top;overflow-wrap:anywhere}.dk .dk-tb th{background:#e9edf0;text-align:center;font-weight:bold;vertical-align:middle}.dk .dk-tb tfoot td{font-weight:bold;background:#f5f6f7}.dk .dk-tb tr{break-inside:avoid;page-break-inside:avoid}.dk thead{display:table-header-group}.dk tfoot{display:table-row-group}.dk .dk-s{font-size:8.5pt;line-height:1.28}
.dk ol,.dk ul{margin:0 0 8pt;padding-left:20pt}.dk ol{list-style:decimal}.dk ol[type=a]{list-style:lower-alpha}.dk ul{list-style:disc}.dk li{margin:0 0 3pt;text-align:justify}
.dk .dk-ttd{break-inside:avoid;page-break-inside:avoid;margin-top:12pt}.dk .dk-tt td{text-align:center;vertical-align:top;padding:4pt;border:0}.dk .dk-sp{height:52pt}.dk .dk-u{font-weight:bold;text-decoration:underline}
.dk .dk-pb{break-after:page;page-break-after:always;height:0}
.dk .dk-logo td{vertical-align:middle;border:0;padding:0}.dk .dk-logo img{max-height:22mm;width:auto;max-width:22mm}.dk .dk-kop .dk-logo{margin:0}
.dk .dk-pbs{break-after:page;page-break-after:always}
.dk .dk-foto{table-layout:fixed}.dk .dk-foto td{width:50%;padding:0 3pt 8pt;vertical-align:top;border:0;text-align:center}.dk .dk-foto tr{break-inside:avoid;page-break-inside:avoid}.dk .dk-foto img{width:100%;height:auto;max-height:62mm;object-fit:cover;border:.75pt solid #555}.dk .dk-fk{height:52mm;border:.75pt dashed #888;display:flex;align-items:center;justify-content:center;color:#666;font-size:9pt}.dk .dk-ket{font-size:9pt;margin-top:2pt;text-align:center}
.dk .js{font-family:Arial,Helvetica,sans-serif;font-size:6.6pt;line-height:1.1;width:400mm;position:relative}.dk .js-k,.dk .js-b{display:flex;box-sizing:border-box}.dk .js-k{height:10mm;border:.2mm solid #222;background:#e9edf0;font-weight:bold}
.dk .js-k>span{display:flex;align-items:center;justify-content:center;border-right:.15mm solid #555;box-sizing:border-box}.dk .js-bln,.dk .js-mgg{display:flex;height:4.9mm}.dk .js-bln span,.dk .js-mgg span{display:flex;align-items:center;justify-content:center;border-right:.1mm solid #777;border-bottom:.1mm solid #777;box-sizing:border-box;overflow:hidden;white-space:nowrap}
.dk .js-isi{position:relative;border-left:.2mm solid #222;border-right:.2mm solid #222;border-bottom:.2mm solid #222}.dk .js-b{border-bottom:.1mm solid #bbb;align-items:center;overflow:hidden}
.dk .js-b>span{height:100%;display:flex;align-items:center;box-sizing:border-box;border-right:.15mm solid #777;padding:0 .8mm;white-space:nowrap;overflow:hidden}.dk .js-b .nm{display:block;line-height:4.2mm;text-overflow:ellipsis}.dk .js-b .bb{justify-content:flex-end}.dk .js-b.tb{font-weight:bold;background:#f1f4f6}
.dk .js-b>div{position:relative;height:100%}.dk .js-b i{position:absolute;top:1mm;height:2.3mm;background:#9fc7e8;border:.1mm solid #5b8fb9;box-sizing:border-box}.dk .js-b i b{display:block;height:100%;background:#0d6861}.dk .js-b i.rk{top:1.5mm;height:1.2mm;background:#44566b;border:0}
.dk .js-b.ag i{top:2.9mm;height:1.1mm}.dk .js-b u{position:absolute;top:.3mm;text-align:center;text-decoration:none;font-size:5.4pt}
.dk .js-isi svg{position:absolute;top:0;overflow:visible}.dk .js-isi svg .v{stroke:#c6ccd4;stroke-width:.5;vector-effect:non-scaling-stroke}.dk .js-isi svg .h{stroke:#8793a3;stroke-width:.5;stroke-dasharray:2 3;vector-effect:non-scaling-stroke}
.dk .js-isi svg polyline{fill:none;vector-effect:non-scaling-stroke}.dk .js-isi svg .r{stroke:#1f5fbf;stroke-width:1.8}.dk .js-isi svg .n{stroke:#d9532f;stroke-width:2.4}.dk .js-isi svg .s{stroke:#d9532f;stroke-width:.8;stroke-dasharray:4 3;vector-effect:non-scaling-stroke}
.dk .js-isi em{position:absolute;font-style:normal;font-size:5.5pt;color:#333}
.dk .js-kaki{break-inside:avoid;page-break-inside:avoid;border:.2mm solid #222;border-top:0}.dk .js-kaki .js-b>span{font-weight:bold}.dk .js-kaki .js-b>div>span{font-size:5.2pt;display:flex;align-items:center;justify-content:center;border-right:.1mm solid #999;box-sizing:border-box;overflow:hidden}
.dk .js-leg{margin:0;padding:1mm 2mm;text-align:left}.dk .js-leg span{display:inline-block;width:8mm;vertical-align:middle;border-top:.6mm solid #1f5fbf}.dk .js-leg .kn{border-color:#d9532f;margin-left:4mm}
.dk .js,.dk .js *{print-color-adjust:exact;-webkit-print-color-adjust:exact}`;

/** Halaman mandiri untuk cetak (peramban) atau Word (.doc berbasis HTML). */
export function halamanHtml(p: Project, list: readonly Dokumen[], kertas: "A4" | "F4" = "A4", word = false, foto?: OpsiHtml["foto"]): string {
  const a3 = list[0]?.kertas === "A3", [w, h] = a3 ? [297, 420] : kertas === "F4" ? [215, 330] : [210, 297], land = !list[0]?.tegak, mm = land ? `${h}mm ${w}mm` : `${w}mm ${h}mm`, m = a3 ? "10mm" : "20mm 18mm 18mm 25mm";
  const ns = word ? ` xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"` : "";
  return `<!doctype html><html lang="id"${ns}><head><meta charset="utf-8"><title>${esc(list.length === 1 ? `${list[0].judul} - ${p.info.name}` : p.info.name)}</title><style>@page{size:${mm};margin:${m}}@page S1{size:${mm};margin:${m}${land ? ";mso-page-orientation:landscape" : ""}}div.S1{page:S1}body{margin:0}${DOK_CSS}</style></head><body><div class="S1">${list.map((d, i) => `<div class="dk"${i ? ' style="page-break-before:always"' : ""}>${isiHtml(p, d, { word, foto })}</div>`).join("")}</div></body></html>`;
}

/** Bungkus HTML bergambar (logo, foto) menjadi MHTML agar Word menampilkan gambarnya. */
export function keMhtml(html: string): string {
  const gambar: { nama: string; tipe: string; data: string }[] = [];
  const isi = html.replace(/src="data:(image\/(png|jpeg));base64,([A-Za-z0-9+/=]+)"/g, (_m, tipe: string, ext: string, data: string) => { const nama = `gambar${gambar.length + 1}.${ext === "jpeg" ? "jpg" : "png"}`; gambar.push({ nama, tipe, data }); return `src="${nama}"`; });
  if (!gambar.length) return html;
  const B = "----=_TR_DOKUMEN", bagian = (nama: string, tipe: string, sandi: string, x: string) => `--${B}\r\nContent-Location: file:///C:/tr/${nama}\r\nContent-Transfer-Encoding: ${sandi}\r\nContent-Type: ${tipe}\r\n\r\n${x}\r\n`;
  return `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${B}"\r\n\r\n${bagian("dokumen.htm", 'text/html; charset="utf-8"', "8bit", isi)}${gambar.map((g) => bagian(g.nama, g.tipe, "base64", g.data.match(/.{1,76}/g)!.join("\r\n"))).join("")}--${B}--\r\n`;
}
