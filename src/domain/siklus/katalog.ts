// Katalog tunggal 120 dokumen: 60 dokumen siklus + 60 laporan estimasi/pengendalian, dikelompokkan menurut urutan kerja.
import type { Computed } from "../compute";
import { ctxOf60, REPORT60_META, REPORT_BUILDERS } from "../reports";
import type { Project } from "../types";
import { buatDokumen, type Fase } from "./dokInti";
import { katLaporan, NAMA_LAPORAN, penyusunLaporan } from "./laporanDok";
import { DOKUMEN } from "./dokumen";
import type { Peran } from "./model";

export const KATEGORI = [
  ["siap", "Persiapan"], ["rencana", "Perencanaan teknis"], ["biaya", "Volume, harga & RAB"], ["pilih", "HPS, pemilihan & penawaran"], ["mulai", "Mulai kerja"], ["jadwal", "Jadwal & sumber daya"],
  ["laksana", "Pelaksanaan, mutu & K3"], ["bayar", "Progres, pembayaran & perubahan"], ["kendali", "Kendali biaya & kinerja"], ["serah", "Serah terima"], ["bim", "BIM"],
] as const;
export type Kategori = (typeof KATEGORI)[number][0];
export const NAMA_KATEGORI = new Map<string, string>(KATEGORI);

export interface Entri { id: string; kode: string; judul: string; ket: string; kat: Kategori; penyusun: Peran }

const FASE_KAT: Record<Fase, Kategori> = { Persiapan: "siap", Perencanaan: "rencana", Pemilihan: "pilih", "Mulai kerja": "mulai", Pelaksanaan: "laksana", Pengendalian: "bayar", "Serah terima": "serah" };
const urut = new Map<string, number>(KATEGORI.map(([k], i) => [k, i]));
export const KATALOG: readonly Entri[] = [
  ...DOKUMEN.map((d): Entri => ({ id: d.id, kode: d.kode ?? d.id.toUpperCase(), judul: d.judul, ket: d.ket, kat: FASE_KAT[d.fase], penyusun: d.peran })),
  ...REPORT60_META.map((r): Entri => ({ id: `lap:${r.id}`, kode: `L-${r.id}`, judul: NAMA_LAPORAN[r.id]?.[0] ?? r.title, ket: NAMA_LAPORAN[r.id]?.[1] ?? "", kat: katLaporan(+r.id), penyusun: penyusunLaporan(+r.id) })),
].map((e, i) => ({ e, i })).sort((a, b) => urut.get(a.e.kat)! - urut.get(b.e.kat)! || a.i - b.i).map((x) => x.e);
export const ENTRI = new Map(KATALOG.map((e) => [e.id, e]));

const memo = new WeakMap<Project, Map<string, string[]>>();
/** Hal yang belum lengkap per dokumen; daftar kosong berarti siap dicetak. Nomor surat tidak dihitung karena boleh diisi terakhir. */
export function kelengkapan(p: Project, c?: Computed): Map<string, string[]> {
  const hit = memo.get(p);
  if (hit) return hit;
  const out = new Map<string, string[]>(), ctx = ctxOf60(p, c);
  for (const d of DOKUMEN) try { out.set(d.id, buatDokumen(p, d, d.pilihan?.(p)[0]?.[0] ?? "").kurang.filter((x) => x !== "Nomor dokumen")); } catch { out.set(d.id, ["Data sumber tidak dapat dibaca"]); }
  for (const r of REPORT60_META) try { out.set(`lap:${r.id}`, REPORT_BUILDERS[r.id](ctx).blockers); } catch { out.set(`lap:${r.id}`, ["Data sumber tidak dapat dibaca"]); }
  memo.set(p, out);
  return out;
}
