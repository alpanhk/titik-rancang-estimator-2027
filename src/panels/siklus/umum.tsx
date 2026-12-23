"use client";
// Bersama untuk panel siklus: penyimpanan (undo & versi server ikut), navigasi, warna status, dan unduhan.
import { cls } from "@/core/cls";
import { H } from "@/panels/pro/ui";
import { nilaiKolom, REG, siklusKosong, type Baris, type Peran, type Register, type Siklus } from "@/domain/siklus/model";
import type { Project } from "@/domain/types";
import type { TableSheet } from "@/domain/smartWorkbookXlsx";
import { toast } from "@/state/app";
import { openPanel } from "@/state/layout";
import { sheetModels } from "@/domain/projectModel";
import { reportIdOf } from "@/domain/reports";
import { getProject, multiBlockStore, mutate } from "@/state/project";
import { pkey, setUi } from "@/state/ui";

export function ubahSiklus(label: string, fn: (s: Siklus) => Siklus): boolean {
  const ok = mutate(label, (p) => ({ ...p, siklus: fn(p.siklus ?? siklusKosong()) }));
  if (!ok) toast(multiBlockStore.get().reason ?? "Perubahan tidak dapat disimpan");
  return ok;
}
export const ubahRegister = (id: string, label: string, fn: (r: Baris[]) => Baris[]) => ubahSiklus(label, (s) => ({ ...s, reg: { ...s.reg, [id]: fn(s.reg[id] ?? []) } }));
let urut = 0;
export const idBaru = (reg: string): string => `${reg}-${Date.now().toString(36)}${(urut++).toString(36)}`;

export const PANEL: Record<Peran, string> = { ppk: "doc.paket", perencana: "doc.perencana", pengawas: "doc.pengawas", kontraktor: "doc.kontraktor" };
/** Buka panel kerja langsung pada register atau tampilan khusus (awalan "@"). */
export function bukaKerja(panel: string, reg?: string) { if (reg) setUi(pkey(`sk:${panel}`), reg); openPanel(panel); }
export function bukaRegister(id: string) { const r = REG.get(id); if (r) bukaKerja(PANEL[r.peran], id); }
/** Buka satu dokumen ("" = kembali ke tabel; "lap:NN" = laporan estimasi/pengendalian). */
export function bukaDokumen(id: string, pilih = "") { if (id.startsWith("lap:")) setUi("lap.type", `r${id.slice(4)}`); setUi(pkey("sk:dok"), id); setUi(pkey("sk:dokpilih"), pilih); openPanel("doc.dokumen"); }
export const bukaLaporan = (jenis: string) => bukaDokumen(`lap:${reportIdOf(jenis)}`);
/** Dokumen siklus yang sedang tampil, agar Ctrl+P mencetak yang terlihat. */
export const cetakAktif: { kini: { cetak: () => void; word: () => void; laporan?: boolean } | null } = { kini: null };

const OK = /^(Disetujui|Selesai|Diterima|Dibayar|Memenuhi|Berfungsi|Berhasil|Aktif|Di lapangan|Baik|Terbit untuk konstruksi|Diserahkan)$/, ERR = /^(Ditolak|Gagal|Tidak memenuhi|Rusak|Putus|Dicairkan|Berakhir|Perlu perbaikan)$/, WARN = /^(Diajukan|Proses|Terbuka|Berjalan|Diverifikasi|Diperiksa|Dikirim sebagian|Dipesan|Dikaji|Negosiasi|Perbaikan|.*dengan catatan)$/;
export const nada = (v: string): string => (OK.test(v) ? "ok" : ERR.test(v) || /· Besar$/.test(v) ? "err" : WARN.test(v) || /· Sedang$/.test(v) ? "warn" : "");
export const Cap = ({ v }: { v: string }) => (v ? <span className={cls("sk-cap", nada(v))}>{v}</span> : null);
export const Peranan = ({ x, nama }: { x: Peran; nama: string }) => <span className={`sk-peran ${x}`}>{nama}</span>;

export function lembarRegister(r: Register, rows: readonly Baris[]): TableSheet {
  return {
    name: r.judul, widths: [6, ...r.kolom.map((k) => Math.max(10, Math.round((k.w ?? 100) / 7)))], freeze: 1,
    rows: [[H("No"), ...r.kolom.map((k) => H(k.label))], ...rows.map((b, i) => [{ v: i + 1, s: "text" as const }, ...r.kolom.map((k) => { const v = k.jenis === "foto" && b[k.k] ? `${String(b[k.k]).split(",").length} foto` : nilaiKolom(k, b); return typeof v === "number" ? { v, s: k.jenis === "uang" ? ("money" as const) : ("qty" as const) } : { v, s: "text" as const }; })])],
  };
}
export function unduh(nama: string, isi: BlobPart, tipe: string) {
  const url = URL.createObjectURL(new Blob([isi], { type: tipe })), a = document.createElement("a");
  a.href = url; a.download = nama.replace(/[\\/:*?"<>|]+/g, " ").trim(); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000); toast(`${a.download} diunduh`);
}
/** Cetak HTML mandiri lewat iframe tersembunyi; peramban menyediakan pilihan simpan PDF. */
export function cetakHtml(html: string) {
  document.getElementById("sk-cetak")?.remove();
  const f = document.createElement("iframe");
  f.id = "sk-cetak"; f.setAttribute("aria-hidden", "true"); f.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0";
  f.onload = () => { const w = f.contentWindow; if (!w) return toast("Cetak tidak tersedia di peramban ini"); w.addEventListener("afterprint", () => setTimeout(() => f.remove(), 500)); w.focus(); w.print(); };
  f.srcdoc = html; document.body.appendChild(f);
}
/** Ganti ID internal pada pesan pemeriksaan dengan nomor dan nama pekerjaannya. */
export function terbaca(p: Project, pesan: string): string {
  const nama = new Map(sheetModels(p).flatMap((s) => s.rows.map((r): [string, string] => [r.row.id, `${p.multiRab ? `${s.name} ` : ""}${r.row.path} ${r.row.name || "(tanpa uraian)"}`])));
  return pesan.replace(/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)+/g, (id) => nama.get(id) ?? id);
}
export const proyekAda = (): Project | null => getProject();
