"use client";
// Dokumen & Laporan: satu tabel ke bawah untuk seluruh dokumen; satu klik membuka pratinjaunya.
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, ChevronUp, FolderKanban, Search, X } from "lucide-react";
import { cls } from "@/core/cls";
import { tahapAktif } from "@/domain/siklus/alur";
import { ENTRI, KATALOG, KATEGORI, kelengkapan, NAMA_KATEGORI, type Entri, type Kategori } from "@/domain/siklus/katalog";
import { PERAN, type Peran } from "@/domain/siklus/model";
import type { Project } from "@/domain/types";
import { useComputed, useProject } from "@/state/project";
import { usePUi } from "@/state/ui";
import { Empty, type PanelProps } from "../common";
import { Pratinjau } from "./Pratinjau";
import { bukaDokumen } from "./umum";
import "./siklus.css";

type Status = "semua" | "siap" | "kurang";
const KAT_TAHAP: Record<string, Kategori> = { siap: "siap", konsep: "rencana", ded: "rencana", pilih: "pilih", mulai: "mulai", bangun: "laksana", bayar: "bayar", pho: "serah", fho: "serah" };

export function DokumenDoc(_: PanelProps) {
  const p = useProject(), [id] = usePUi<string>("sk:dok", "");
  if (!p) return <Empty icon={FolderKanban} title="Buka proyek untuk membuat dokumen" />;
  const e = ENTRI.get(id);
  return e ? <Pratinjau key={e.id} p={p} e={e} /> : <Daftar p={p} />;
}

// ---------- Tabel ----------
function Daftar({ p }: { p: Project }) {
  const c = useComputed(), [cari, setCari] = useState(""), [peran, setPeran] = usePUi<Peran | "">("sk:dokperan", ""), [status, setStatus] = usePUi<Status>("sk:dokstatus", "semua");
  const [buka, setBuka] = usePUi<string[] | null>("sk:dokbuka", null), [lengkap, setLengkap] = useState<{ p: Project; m: Map<string, string[]> } | null>(null);
  // Pemeriksaan 120 dokumen berjalan setelah tabel tampil agar halaman langsung terbuka.
  useEffect(() => { const t = setTimeout(() => setLengkap({ p, m: kelengkapan(p, c ?? undefined) }), 30); return () => clearTimeout(t); }, [p, c]);
  const awal = useMemo(() => [KAT_TAHAP[tahapAktif(p)] ?? "siap"], [p]), terbuka = new Set(buka ?? awal), q = cari.trim().toLowerCase(), saring = !!q || !!peran || status !== "semua";
  const kurang = (e: Entri) => lengkap?.m.get(e.id) ?? null;
  const cocok = KATALOG.filter((e) => (!peran || e.penyusun === peran) && (!q || `${e.kode} ${e.judul} ${e.ket}`.toLowerCase().includes(q)) && (status === "semua" || (kurang(e) !== null && (status === "siap") === (kurang(e)!.length === 0))));
  const lipat = (k: string) => setBuka(terbuka.has(k) ? [...terbuka].filter((y) => y !== k) : [...terbuka, k]), semua = terbuka.size >= KATEGORI.length;
  const kosongkan = () => { setCari(""); setPeran(""); setStatus("semua"); };
  return (
    <div className="pan sk"><div className="sk-hal">
      <header className="sk-hkepala"><div><h1>Dokumen & Laporan</h1><p>{KATALOG.length} dokumen, disusun menurut urutan pekerjaan</p></div></header>
      <div className="sk-saring">
        <label className="sk-cari lebar"><Search /><input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari nama atau kode dokumen" aria-label="Cari dokumen" />{cari && <button aria-label="Hapus pencarian" onClick={() => setCari("")}><X /></button>}</label>
        <select className="sk-in" value={peran} aria-label="Penyusun" onChange={(e) => setPeran(e.target.value as Peran | "")}><option value="">Semua penyusun</option>{(Object.keys(PERAN) as Peran[]).map((y) => <option key={y} value={y}>{PERAN[y].nama}</option>)}</select>
        <select className="sk-in" value={status} aria-label="Kelengkapan" onChange={(e) => setStatus(e.target.value as Status)}><option value="semua">Semua kelengkapan</option><option value="siap">Siap dicetak</option><option value="kurang">Perlu dilengkapi</option></select>
        <span className="grow" />
        {saring ? <><span className="muted">{cocok.length} dari {KATALOG.length} dokumen</span><button className="btn" onClick={kosongkan}>Hapus saringan</button></> : <button className="btn" onClick={() => setBuka(semua ? [] : KATEGORI.map(([k]) => k))}>{semua ? <ChevronUp /> : <ChevronDown />}{semua ? "Tutup semua" : "Buka semua"}</button>}
      </div>
      <div className="sk-dtabel">
        <table><colgroup><col className="k" /><col className="j" /><col className="t" /><col className="p" /><col className="s" /></colgroup>
          <thead><tr><th>Kode</th><th>Dokumen</th><th className="t">Isi</th><th className="p">Penyusun</th><th>Kelengkapan</th></tr></thead>
          {KATEGORI.map(([k, nama]) => {
            const isi = cocok.filter((e) => e.kat === k), on = saring || terbuka.has(k), n = isi.filter((e) => (kurang(e)?.length ?? 0) > 0).length;
            if (!isi.length) return null;
            return <tbody key={k}>
              <tr className="grup"><td colSpan={5}><button aria-expanded={on} disabled={saring} onClick={() => lipat(k)}><ChevronRight className={cls(on && "buka")} /><b>{nama}</b><span>{isi.length} dokumen{lengkap && n > 0 ? `, ${n} perlu dilengkapi` : ""}</span></button></td></tr>
              {on && isi.map((e) => { const kr = kurang(e); return <tr key={e.id} className="baris" onClick={() => bukaDokumen(e.id)}>
                <td className="kode">{e.kode}</td><td className="nama"><button onClick={(ev) => { ev.stopPropagation(); bukaDokumen(e.id); }}>{e.judul}</button></td><td className="t">{e.ket}</td><td className="p">{PERAN[e.penyusun].nama}</td>
                <td>{kr === null ? <span className="muted">Memeriksa…</span> : kr.length ? <span className="kl warn" title={kr.join("\n")}>Perlu dilengkapi</span> : <span className="kl ok">Siap</span>}</td></tr>; })}
            </tbody>; })}
        </table>
        {!cocok.length && <div className="sk-nihil"><b>Tidak ada dokumen yang cocok</b><button className="btn" onClick={kosongkan}>Hapus saringan</button></div>}
      </div>
    </div></div>
  );
}
