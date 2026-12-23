// Kustomisasi isi dokumen. Ubahan disimpan sebagai templat: nilai yang berasal dari data ditulis {{medan}}, sehingga tetap
// mengikuti data terbaru. Ubahan hanya diterapkan bila teks bawaannya masih sama; bila tidak, pengguna diberi tahu.
import { fmt, terbilang } from "@/core/format";
import type { Project } from "../types";
import type { Blok } from "./dokInti";
import { kontrakOf } from "./hitung";
import { PAKET, type Kustom, type Ubahan } from "./model";

export type BlokK = Blok & { k: string; sembunyi?: boolean };
export interface Kamus { isi: Map<string, string>; urut: [string, string][] }

const BLN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const tgl = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? `${+m[3]} ${BLN[+m[2] - 1]} ${m[1]}` : ""; };
/** Daftar nilai data yang dikenali di dalam teks. Nilai pendek tidak dipakai agar tidak salah ganti. */
export function kamusData(p: Project): Kamus {
  const isi = new Map<string, string>(), tambah = (k: string, v: string) => { if (v && v.trim().length >= 6) isi.set(k, v.trim()); };
  for (const g of PAKET) for (const m of g.medan) {
    const v = p.siklus?.paket[m.k];
    if (typeof v === "number" && m.jenis === "uang") tambah(m.k, `Rp${fmt(Math.round(v), 0)}`);
    else if (typeof v === "string") tambah(m.k, m.jenis === "tanggal" ? tgl(v) : v);
  }
  const k = kontrakOf(p), nilai = Math.round(k.nilai);
  if (nilai > 0) { tambah("nilai", `Rp${fmt(nilai, 0)}`); tambah("terbilang", terbilang(nilai).replace(/\s*rupiah$/i, "").replace(/(^|\s)\S/g, (c) => c.toUpperCase())); }
  tambah("mulai", tgl(k.mulai)); tambah("selesai", tgl(k.akhir)); tambah("proyek", p.info.name);
  return { isi, urut: [...isi].sort((a, b) => b[1].length - a[1].length) };
}
export const keTemplat = (s: string, k: Kamus): string => k.urut.reduce((t, [nama, v]) => t.split(v).join(`{{${nama}}}`), s);
export const isiTemplat = (s: string, k: Kamus): string => s.replace(/\{\{([a-z_]+)\}\}/g, (m, nama) => k.isi.get(nama) ?? "………………");
export const LABEL_DATA: Record<string, string> = { ...Object.fromEntries(PAKET.flatMap((g) => g.medan.map((m) => [m.k, `${m.label} (${g.judul.toLowerCase()})`]))), nilai: "Nilai kontrak", terbilang: "Terbilang nilai kontrak", mulai: "Tanggal mulai", selesai: "Tanggal selesai", proyek: "Nama proyek" };

export interface Untai { k: string; s: string; set: (v: string) => void }
/** Semua teks yang dapat diubah pada satu blok. */
export function untaian(b: BlokK): Untai[] {
  const x = b.k, u = (k: string, s: string, set: (v: string) => void): Untai => ({ k, s, set });
  switch (b.t) {
    case "judul": case "sub": case "p": return [u(x, b.teks, (v) => { b.teks = v; })];
    case "kv": return b.baris.flatMap((r, i) => [u(`${x}:l${i}`, r[0], (v) => { r[0] = v; }), u(`${x}:v${i}`, r[1], (v) => { r[1] = v; })]);
    case "daftar": return b.butir.map((s, i) => u(`${x}:i${i}`, s, (v) => { b.butir[i] = v; }));
    case "tabel": return [...b.kolom.map((c, i) => u(`${x}:h${i}`, c.l, (v) => { c.l = v; })), ...b.baris.flatMap((r, i) => r.map((s, j) => u(`${x}:r${i}c${j}`, s, (v) => { r[j] = v; }))), ...(b.kaki ?? []).flatMap((r, i) => r.map((s, j) => u(`${x}:f${i}c${j}`, s, (v) => { r[j] = v; })))];
    case "ttd": return [...(b.tempat !== undefined ? [u(`${x}:tempat`, b.tempat, (v) => { b.tempat = v; })] : []), ...b.pihak.flatMap((t, i) => [u(`${x}:a${i}`, t.atas, (v) => { t.atas = v; }), u(`${x}:s${i}`, t.instansi, (v) => { t.instansi = v; }), u(`${x}:n${i}`, t.nama, (v) => { t.nama = v; }), u(`${x}:j${i}`, t.jabatan, (v) => { t.jabatan = v; })])];
    case "foto": return b.foto.map((f, i) => u(`${x}:c${i}`, f.ket, (v) => { f.ket = v; }));
    default: return [];
  }
}

/** Salin blok lalu beri kunci menurut jenis dan urutannya: p0, p1, tabel0, … */
export function beriKunci(blok: readonly Blok[]): BlokK[] {
  const n: Record<string, number> = {};
  return blok.map((b) => {
    const k = `${b.t}${(n[b.t] = (n[b.t] ?? -1) + 1)}`;
    if (b.t === "jadwal") return { ...b, k };
    return { ...(structuredClone(b) as Blok), k };
  });
}

export function terapkan(blok: BlokK[], daftar: readonly (Kustom | undefined)[], kamus: Kamus): { blok: BlokK[]; basi: string[]; asli: Map<string, string> } {
  const ubah: Record<string, Ubahan> = {}, sembunyi = new Set<string>(), tambah = new Map<string, NonNullable<Kustom["tambah"]>[number]>();
  for (const x of daftar) { Object.assign(ubah, x?.ubah); for (const s of x?.sembunyi ?? []) sembunyi.add(s); for (const t of x?.tambah ?? []) tambah.set(t.id, t); }
  const semua = blok.flatMap(untaian), peta = new Map(semua.map((u) => [u.k, u])), asli = new Map(semua.map((u) => [u.k, u.s])), basi: string[] = [], dipakai = new Set<string>();
  const sama = (u: Untai, a: string) => keTemplat(u.s, kamus) === a || u.s === a;
  for (const [k, x] of Object.entries(ubah)) {
    if (k.startsWith("x:")) continue;
    let u = peta.get(k);
    if (!u || !sama(u, x.a)) {
      // Baris atau paragraf bergeser: cari teks bawaan yang sama, hanya bila cukup khas.
      const jenis = k.replace(/\d+/g, "#");
      u = x.a.length >= 12 ? semua.find((y) => !dipakai.has(y.k) && !ubah[y.k] && y.k.replace(/\d+/g, "#") === jenis && sama(y, x.a)) : undefined;
    }
    if (!u) { basi.push(k); continue; }
    dipakai.add(u.k);
    u.set(isiTemplat(x.t, kamus));
  }
  for (const b of blok) if (sembunyi.has(b.k)) b.sembunyi = true;
  for (const t of tambah.values()) {
    const isi = isiTemplat(t.teks, kamus), k = `x:${t.id}`;
    const baru: BlokK = t.jenis === "daftar" ? { t: "daftar", butir: isi.split("\n"), k } : t.jenis === "sub" ? { t: "sub", teks: isi, k } : { t: "p", teks: isi, k };
    baru.sembunyi = sembunyi.has(k);
    let at = blok.findIndex((b) => b.k === t.setelah);
    if (at >= 0) { while (at + 1 < blok.length && blok[at + 1].k.startsWith("x:")) at++; blok.splice(at + 1, 0, baru); }
    else { const ttd = blok.findIndex((b) => b.t === "ttd"); blok.splice(ttd < 0 ? blok.length : ttd, 0, baru); }
  }
  return { blok, basi, asli };
}
