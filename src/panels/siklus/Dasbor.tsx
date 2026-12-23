"use client";
// Siklus Proyek: status sembilan tahap, tindak lanjut, dan pintu masuk ke setiap pekerjaan.
import { Check, CircleAlert, Ellipsis, FileText, Flag, FolderKanban, Info, Minus, RotateCcw, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { DEMO_METRO_ID, buildDemoMetroLampung } from "@/data/demoMetroLampung";
import { hariAntara, jadwalOf, kontrakOf, kritisOf, kurvaOf, paketTeks, peringatanOf, tanggalStatus, terminOf } from "@/domain/siklus/hitung";
import { statusAlur, tahapAktif, type ButirStatus } from "@/domain/siklus/alur";
import { DOK } from "@/domain/siklus/dokumen";
import { PAKET_BAWAAN, PERAN, type Peran } from "@/domain/siklus/model";
import { ENTRI } from "@/domain/siklus/katalog";
import { panelTitle } from "@/registry/meta";
import { openMenu, type MenuItem } from "@/state/app";
import { openPanel } from "@/state/layout";
import { useProject } from "@/state/project";
import { usePUi } from "@/state/ui";
import { Empty, type PanelProps } from "../common";
import { tglPendek } from "./Grid";
import { Kurva } from "./Kurva";
import { bukaDokumen, bukaKerja, bukaLaporan, Peranan, ubahSiklus } from "./umum";
import "./siklus.css";

const JUDUL_LAP = { get: (id: string) => ENTRI.get(`lap:${id}`)?.judul };
export function mulaiSiklus(nama: string, lokasi: string, tahun: number) {
  if (ubahSiklus("Mulai siklus proyek", (s) => ({ ...s, paket: { ...PAKET_BAWAAN, paket: nama, ...(lokasi ? { lokasi } : {}), tahun: String(tahun), ...s.paket } }))) bukaKerja("doc.paket", "@paket");
}

export function SiklusDoc(_: PanelProps) {
  const p = useProject(), [peran, setPeran] = usePUi<Peran | "semua">("sk:peran", "semua"), [pilih, setPilih] = usePUi<string>("sk:tahap", ""), [semuaTl, setSemuaTl] = useState(false);
  if (!p) return <Empty icon={FolderKanban} title="Buka proyek untuk melihat alur kerjanya" />;
  const st = statusAlur(p), aktif = tahapAktif(p, st), t = st.find((x) => x.id === pilih) ?? st.find((x) => x.id === aktif)!, k = kontrakOf(p), kr = kritisOf(p), jd = jadwalOf(p), tr = terminOf(p), per = peringatanOf(p), hari = tanggalStatus(p), sisa = k.akhir ? hariAntara(hari, k.akhir) : null;
  const butir = t.butir.filter((b) => peran === "semua" || b.peran === peran), berjalan = jd.week > 0;
  const tandai = (b: ButirStatus, s: "selesai" | "tidak-perlu" | null) => ubahSiklus(s ? `Tandai ${b.judul}` : `Kembalikan status ${b.judul}`, (x) => { const tahap = { ...x.tahap }, key = `${t.id}.${b.id}`; if (s) tahap[key] = { s, tgl: hari, catatan: "" }; else delete tahap[key]; return { ...x, tahap }; });
  const menuButir = (b: ButirStatus): MenuItem[] => [
    ...(b.dok && b.lap ? [{ label: JUDUL_LAP.get(b.lap)!, icon: FileText, run: () => bukaLaporan(b.lap!) }, { sep: true }] : []),
    ...(b.manual ? [{ label: "Pakai status dari data", icon: RotateCcw, run: () => tandai(b, null) }] : [{ label: "Tandai selesai", icon: Check, disabled: b.status === "selesai", run: () => tandai(b, "selesai") }, { label: "Tidak diperlukan", icon: Minus, run: () => tandai(b, "tidak-perlu") }]),
  ];
  return (
    <div className="pan sk"><div className="pan-body sk-das">
      <header className="sk-kepala">
        <div><h1>{paketTeks(p, "paket") || p.info.name}</h1><p>{[paketTeks(p, "ppk_unit") || p.info.pemilik, paketTeks(p, "ktr_nama"), k.akhir && `selesai ${tglPendek(k.akhir)}`].filter(Boolean).join(" · ") || "Data paket belum diisi"}</p></div>
        <button className="btn" onClick={() => bukaKerja("doc.paket", "@paket")}>Data paket & kontrak</button>
      </header>
      {!p.siklus && <div className="sk-mulai"><div><b>Siklus proyek belum diisi</b><p>RAB, volume dan jadwal proyek ini tetap dipakai. Isi data paket satu kali, lalu identitas, nilai kontrak dan nama para pihak muncul di semua dokumen.</p></div><div className="acts"><button className="btn primary" onClick={() => mulaiSiklus(p.info.name, p.info.lokasi, p.info.tahun)}>Isi data paket</button>{p.id === DEMO_METRO_ID && <button className="btn" onClick={() => { const d = buildDemoMetroLampung().siklus; if (d) ubahSiklus("Muat data contoh siklus", () => d); }}>Muat data contoh</button>}</div></div>}
      <dl className="sk-angka">
        <div><dt>Realisasi fisik</dt><dd>{fmt(kr.real)}%</dd><small>rencana {fmt(kr.rencana)}%</small></div>
        <div className={kr.tingkat === "kritis" ? "err" : kr.tingkat === "terlambat" ? "warn" : ""}><dt>Deviasi</dt><dd>{berjalan ? `${kr.dev > 0 ? "+" : ""}${fmt(kr.dev)}%` : "–"}</dd><small>{berjalan ? { aman: "sesuai rencana", terlambat: "terlambat, belum kritis", kritis: "kontrak kritis", belum: "belum dimulai" }[kr.tingkat] : "belum ada minggu laporan"}</small></div>
        <div><dt>{k.dariRab ? "Total RAB" : "Nilai kontrak"}</dt><dd>Rp {rp(k.nilai)}</dd><small>termasuk PPN</small></div>
        <div><dt>Sudah dibayar</dt><dd>{k.nilai ? fmt((tr.dibayar / k.nilai) * 100, 1) : "0"}%</dd><small>Rp {rp(tr.dibayar)}</small></div>
        <div className={sisa !== null && sisa < 0 ? "err" : ""}><dt>Sisa waktu</dt><dd>{sisa === null ? "–" : `${sisa} hari`}</dd><small>status {tglPendek(hari)}</small></div>
      </dl>
      <nav className="sk-alur" aria-label="Tahap proyek">{st.map((x) => <button key={x.id} aria-current={x.id === t.id ? "step" : undefined} className={cls(x.id === t.id && "on", x.pct >= 100 && "penuh", x.id === aktif && "kini")} onClick={() => setPilih(x.id)}><span className="sk-no2">{x.pct >= 100 ? <Check /> : x.no}</span><b>{x.judul}</b><small>{x.selesai}/{x.jumlah} selesai</small><i style={{ width: `${x.pct}%` }} /></button>)}</nav>
      <div className="sk-kolom">
        <section className="sk-tahap">
          <header><div><h2>{t.no}. {t.judul}</h2><p>{t.ringkas}{t.id === aktif ? " · tahap berjalan" : ""}</p></div><div className="seg" role="group" aria-label="Saring menurut peran">{(["semua", "ppk", "perencana", "pengawas", "kontraktor"] as const).map((x) => <button key={x} className={cls(peran === x && "on")} aria-pressed={peran === x} onClick={() => setPeran(x)}>{x === "semua" ? "Semua" : PERAN[x].pendek}</button>)}</div></header>
          <ul className="sk-butir">{butir.map((b) => <li key={b.id} className={b.status}>
            <span className="sk-ikon" title={b.status === "selesai" ? (b.manual ? "Ditandai selesai" : "Lengkap menurut data") : b.status === "belum" ? "Belum lengkap" : "Tidak diperlukan"}>{b.status === "selesai" ? <Check /> : b.status === "tidak-perlu" ? <Minus /> : null}</span>
            <div className="sk-judul"><b>{b.judul}</b><Peranan x={b.peran} nama={PERAN[b.peran].pendek} /></div>
            <div className="sk-aksi">
              {b.panel ? <button className="btn sm" onClick={() => bukaKerja(b.panel!, b.reg)} title={panelTitle(b.panel)}>Kerjakan</button> : <span />}
              {b.dok || b.lap ? <button className="btn sm" onClick={() => (b.dok ? bukaDokumen(b.dok) : bukaLaporan(b.lap!))} title={b.dok ? DOK.get(b.dok)?.judul : JUDUL_LAP.get(b.lap!)}><FileText /> Dokumen</button> : <span />}
              <button className="xbtn" aria-label={`Tindakan lain untuk ${b.judul}`} title="Tindakan lain" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openMenu({ x: r.right - 220, y: r.bottom + 2 }, menuButir(b)); }}><Ellipsis /></button>
            </div></li>)}
            {!butir.length && <li className="kosong">Tidak ada tugas {peran !== "semua" ? PERAN[peran].nama : ""} pada tahap ini.</li>}</ul>
        </section>
        <aside className="sk-samping">
          <section><h2>Perlu ditindaklanjuti{per.length ? ` (${per.length})` : ""}</h2>
            {per.length ? <ul className="sk-tl">{(semuaTl ? per : per.slice(0, 5)).map((x, i) => <li key={i}><button className={x.tone} onClick={() => bukaKerja(x.panel, x.reg)}>{x.tone === "err" ? <CircleAlert /> : x.tone === "warn" ? <TriangleAlert /> : <Info />}<span><b>{x.judul}</b><small>{x.ket}</small></span></button></li>)}{per.length > 5 && <li><button className="sk-lagi" onClick={() => setSemuaTl(!semuaTl)}>{semuaTl ? "Tampilkan lebih sedikit" : `Tampilkan ${per.length - 5} lainnya`}</button></li>}</ul> : <p className="sk-tenang"><Flag /> {p.siklus ? "Tidak ada temuan terbuka atau tenggat yang lewat." : "Muncul setelah data siklus diisi."}</p>}</section>
          <section><h2>Kurva S</h2>{jd.scheduled > 0 ? <Kurva data={kurvaOf(p)} /> : <p className="sk-tenang">Jadwal belum diisi. <button className="btn sm" onClick={() => openPanel("doc.jadwal")}>Buka jadwal</button></p>}</section>
        </aside>
      </div>
    </div></div>
  );
}
