"use client";
// Ruang kerja per peran: daftar register di kiri, isi di kanan, plus tampilan hitung (kontrak kritis, termin, mutu beton, biaya jasa, stok).
import { useState } from "react";
import { FileText, FolderKanban } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { biayaJasa, cekKritis, dendaHarian, evaluasiBeton, kontrakOf, kritisOf, kurvaOf, progresKegiatan, saldoStok, statistikK3, terminOf } from "@/domain/siklus/hitung";
import { fc28, PAKET, PERAN, REG, REGISTER, type Medan, type Nilai, type Peran } from "@/domain/siklus/model";
import type { Project } from "@/domain/types";
import { openPanel } from "@/state/layout";
import { useProject } from "@/state/project";
import { usePUi } from "@/state/ui";
import { Empty, type PanelProps } from "../common";
import { mulaiSiklus } from "./Dasbor";
import { GridRegister, Isian, tglPendek } from "./Grid";
import { Kurva } from "./Kurva";
import { bukaDokumen, Cap, PANEL, ubahSiklus } from "./umum";
import "./siklus.css";

interface Khusus { id: string; judul: string; grup: string; ket: string; isi: (x: { p: Project }) => React.ReactNode }
const Kartu = ({ data }: { data: [string, string, string?, string?][] }) => <dl className="sk-angka kecil">{data.map(([a, b, c, n]) => <div key={a} className={n}><dt>{a}</dt><dd>{b}</dd>{c && <small>{c}</small>}</div>)}</dl>;

function PaketIsian({ p }: { p: Project }) {
  const s = p.siklus?.paket ?? {}, set = (m: Medan, v: Nilai) => ubahSiklus(`Ubah ${m.label}`, (x) => { const paket = { ...x.paket, [m.k]: v }; if (v === "") delete paket[m.k]; return { ...x, paket }; });
  const k = kontrakOf(p);
  return <div className="sk-lembar">{PAKET.map((g) => <fieldset key={g.judul} className="sk-paket"><legend>{g.judul}</legend><p>{g.ket}</p><div>{g.medan.map((m) => <label key={m.k} className={cls("sk-field", m.lebar && "lebar")}><span>{m.label}</span><Isian k={{ jenis: m.jenis, opsi: m.opsi, label: m.label, ...(m.jenis === "uang" || m.jenis === "angka" || m.jenis === "persen" ? { min: 0 } : {}), ...(m.jenis === "persen" ? { max: 100 } : {}) }} v={s[m.k]} onSimpan={(v) => set(m, v)} />{m.ket && <small>{m.ket}</small>}</label>)}</div></fieldset>)}
    <fieldset className="sk-paket"><legend>Hasil perhitungan</legend><p>Diturunkan dari data di atas, RAB dan jadwal</p><Kartu data={[["Selesai kontrak", tglPendek(k.akhir) || "–"], ["Nilai sebelum PPN", `Rp ${rp(k.dpp)}`], ["Uang muka", `Rp ${rp((k.dpp * k.um) / 100)}`, `${fmt(k.um, 0)}% sebelum PPN`], ["Denda per hari", `Rp ${rp(dendaHarian(p))}`]]} /></fieldset></div>;
}
function Termin({ p }: { p: Project }) {
  const t = terminOf(p), k = kontrakOf(p), sum = (f: (x: (typeof t.baris)[number]) => number) => rp(t.baris.reduce((n, x) => n + f(x), 0));
  return <div className="sk-lembar"><Kartu data={[["Sudah dibayar", `Rp ${rp(t.dibayar)}`, "termasuk PPN"], ["Sisa kontrak", `Rp ${rp(k.nilai - t.dibayar)}`], ["Uang muka", `Rp ${rp(t.umNilai)}`, "sebelum PPN"]]} />
    <div className="sk-tabel"><table className="tbl"><thead><tr><th>Termin</th><th className="num">Progres %</th><th className="num">Prestasi (Rp)</th><th className="num">Angsuran UM</th><th className="num">Retensi</th><th className="num">Tagihan</th><th className="num">PPN</th><th className="num">PPh final</th><th className="num">Diterima</th><th>Bayar</th><th>Status</th><th /></tr></thead>
      <tbody>{t.baris.map((x) => <tr key={x.id}><td className="b">{x.nama}</td><td className="num">{x.progres ? fmt(x.progres) : "–"}</td><td className="num">{rp(x.bruto)}</td><td className="num">{rp(x.um)}</td><td className="num">{rp(x.retensi)}</td><td className="num">{rp(x.bersih)}</td><td className="num">{rp(x.ppn)}</td><td className="num">{rp(x.pph)}</td><td className="num b">{rp(x.terima)}</td><td className="tgl">{tglPendek(x.bayar) || "–"}</td><td><Cap v={x.status} /></td><td><button className="btn sm" onClick={() => bukaDokumen("ba_bayar", x.id)}><FileText /> BA</button></td></tr>)}</tbody>
      <tfoot><tr><td>Jumlah</td><td /><td /><td className="num">{sum((x) => x.um)}</td><td /><td className="num">{sum((x) => x.bersih)}</td><td className="num">{sum((x) => x.ppn)}</td><td className="num">{sum((x) => x.pph)}</td><td className="num">{sum((x) => x.terima)}</td><td /><td /><td /></tr></tfoot></table></div>
    <GridRegister def={REG.get("termin")!} /></div>;
}
function Jadwal({ p }: { p: Project }) {
  const k = kritisOf(p), kur = kurvaOf(p), w = Math.max(1, Math.floor(k.minggu)), telat = progresKegiatan(p, w).filter((x) => x.rencana - x.real > 0.5).map((x) => ({ ...x, d: ((x.real - x.rencana) * x.bobot) / 100 })).sort((a, b) => a.d - b.d).slice(0, 8), riw = kur.filter((x) => x.minggu > 0 && x.real !== null).reverse();
  return <div className="sk-lembar"><div className={cls("sk-status", k.tingkat)}><b>{{ aman: "Sesuai rencana", terlambat: "Terlambat, belum kritis", kritis: "Kontrak kritis", belum: "Belum dimulai" }[k.tingkat]}</b><p>{k.pesan}</p><span className="acts"><button className="btn sm" onClick={() => openPanel("doc.kontrol")}>Isi opname</button><button className="btn sm" onClick={() => bukaDokumen("teguran")}><FileText /> Surat peringatan</button><button className="btn sm" onClick={() => bukaDokumen("ba_progres")}><FileText /> BA kemajuan</button></span></div>
    <Kurva data={kur} tinggi={260} />
    <div className="sk-belah"><section><h3>Kegiatan yang paling memengaruhi keterlambatan</h3>{telat.length ? <table className="tbl"><thead><tr><th>Kegiatan</th><th className="num">Rencana %</th><th className="num">Realisasi %</th><th className="num">Pengaruh %</th></tr></thead><tbody>{telat.map((x) => <tr key={x.key}><td><b>{x.nama}</b><br /><small className="muted">{x.gedung} · {x.lembar}</small></td><td className="num">{fmt(x.rencana, 1)}</td><td className="num">{fmt(x.real, 1)}</td><td className="num bad">{fmt(x.d)}</td></tr>)}</tbody></table> : <p className="muted">Tidak ada kegiatan yang terlambat.</p>}</section>
      <section><h3>Riwayat mingguan</h3><div className="sk-tabel pendek"><table className="tbl"><thead><tr><th className="num">Minggu</th><th className="num">Rencana %</th><th className="num">Realisasi %</th><th className="num">Deviasi %</th><th>Status</th></tr></thead><tbody>{riw.map((x) => { const c = cekKritis(x.rencana, x.real!); return <tr key={x.minggu}><td className="num">{x.minggu}</td><td className="num">{fmt(x.rencana)}</td><td className="num">{fmt(x.real!)}</td><td className="num">{fmt(c.dev)}</td><td><span className={cls("sk-cap", c.tingkat === "kritis" ? "err" : c.tingkat === "terlambat" ? "warn" : "ok")}>{{ aman: "Sesuai", terlambat: "Terlambat", kritis: "Kritis", belum: "–" }[c.tingkat]}</span></td></tr>; })}</tbody></table></div></section></div>
    <p className="muted">Batas kritis: terlambat lebih dari 10% saat rencana 0–70%, dan lebih dari 5% saat rencana 70–100%.</p></div>;
}
function Beton({ p }: { p: Project }) {
  const rows = p.siklus?.reg.beton ?? [], ev = evaluasiBeton(rows, fc28);
  return <div className="sk-lembar">{ev.length > 0 && <div className="sk-tabel"><table className="tbl"><thead><tr><th className="num">f&apos;c rencana</th><th className="num">Jumlah uji</th><th className="num">Rata-rata</th><th className="num">Simpangan baku</th><th className="num">3 berurutan terendah</th><th className="num">Terendah</th><th className="num">Batas terendah</th><th>Hasil</th><th>Catatan</th></tr></thead><tbody>{ev.map((e) => <tr key={e.fc}><td className="num b">{fmt(e.fc, 0)} MPa</td><td className="num">{e.n}</td><td className="num">{fmt(e.rata)}</td><td className="num">{e.s === null ? "–" : fmt(e.s)}</td><td className="num">{e.min3 === null ? "–" : fmt(e.min3)}</td><td className="num">{fmt(e.min)}</td><td className="num">{fmt(e.batasMin)}</td><td><span className={cls("sk-cap", e.min3 === null ? "" : e.ok ? "ok" : "err")}>{e.min3 === null ? "Belum cukup" : e.ok ? "Memenuhi" : "Tidak memenuhi"}</span></td><td className="sk-bungkus">{e.catatan.join(" ") || "–"}</td></tr>)}</tbody></table></div>}
    <p className="muted">SNI 2847: rata-rata tiga hasil berurutan minimal f&apos;c, dan tidak ada hasil di bawah f&apos;c − 3,5 MPa (0,90 f&apos;c bila f&apos;c di atas 35 MPa). Hasil sebelum 28 hari adalah perkiraan; keputusan memakai uji 28 hari.</p><GridRegister def={REG.get("beton")!} /></div>;
}
function BiayaJasa({ p, siapa }: { p: Project; siapa: "rencana" | "awas" }) {
  const b = biayaJasa(p, siapa);
  return <div className="sk-lembar"><Kartu data={[["Biaya personel (BLP)", `Rp ${rp(b.blp)}`], ["Non-personel (BLNP)", `Rp ${rp(b.blnp)}`, `${fmt(b.nonPorsi, 1)}% dari biaya`], ["Total termasuk PPN", `Rp ${rp(b.total)}`], ["Terhadap konstruksi", `${fmt(b.porsi)}%`, "sebelum PPN"]]} /><div className="acts kiri"><button className="btn sm" onClick={() => bukaDokumen(`rab_${siapa}`)}><FileText /> RAB jasa konsultansi</button></div><h3>Personel</h3><GridRegister def={REG.get(`tim_${siapa}`)!} /><h3>Non-personel</h3><GridRegister def={REG.get(`non_${siapa}`)!} /></div>;
}
function Stok({ p }: { p: Project }) {
  const s = saldoStok(p);
  return <div className="sk-lembar">{s.length ? <div className="sk-tabel"><table className="tbl"><thead><tr><th>Material</th><th>Satuan</th><th className="num">Masuk</th><th className="num">Keluar</th><th className="num">Saldo</th><th>Gerakan terakhir</th></tr></thead><tbody>{s.map((x) => <tr key={x.barang + x.sat}><td className="b">{x.barang}</td><td>{x.sat}</td><td className="num">{fmt(x.masuk)}</td><td className="num">{fmt(x.keluar)}</td><td className={cls("num b", x.saldo < 0 && "bad")}>{fmt(x.saldo)}</td><td>{tglPendek(x.akhir)}</td></tr>)}</tbody></table></div> : null}<GridRegister def={REG.get("stok")!} /></div>;
}
function Keselamatan({ p }: { p: Project }) {
  const s = statistikK3(p);
  return <div className="sk-lembar"><Kartu data={[["Jam kerja tercatat", fmt(s.jam, 0), "8 jam per orang-hari"], ["Kecelakaan hilang hari", String(s.lti), `${fmt(s.hari, 0)} hari hilang`], ["Kekerapan (FR)", fmt(s.fr), "per 1 juta jam"], ["Keparahan (SR)", fmt(s.sr), "per 1 juta jam"]]} /><GridRegister def={REG.get("insiden")!} /></div>;
}
const KHUSUS: Record<Peran, Khusus[]> = {
  ppk: [{ id: "@paket", judul: "Data paket & kontrak", grup: "Paket", ket: "Dipakai pada kop, identitas dan perhitungan semua dokumen", isi: PaketIsian }, { id: "@termin", judul: "Perhitungan termin", grup: "Pembayaran & perubahan", ket: "Prestasi, angsuran uang muka, retensi, PPN dan PPh", isi: Termin }],
  perencana: [{ id: "@biaya", judul: "Biaya jasa perencanaan", grup: "Penugasan", ket: "BLP + BLNP dan perbandingannya dengan biaya konstruksi", isi: ({ p }) => <BiayaJasa p={p} siapa="rencana" /> }],
  pengawas: [{ id: "@biaya", judul: "Biaya jasa pengawasan", grup: "Penugasan", ket: "BLP + BLNP dan perbandingannya dengan biaya konstruksi", isi: ({ p }) => <BiayaJasa p={p} siapa="awas" /> }, { id: "@jadwal", judul: "Kendali jadwal & kontrak kritis", grup: "Pengendalian", ket: "Deviasi mingguan terhadap batas kontrak kritis", isi: Jadwal }, { id: "@beton", judul: "Evaluasi mutu beton", grup: "Mutu", ket: "Penerimaan kuat tekan menurut SNI 2847", isi: Beton }],
  kontraktor: [{ id: "@stok", judul: "Saldo stok material", grup: "Logistik", ket: "Masuk, keluar dan saldo per material", isi: Stok }, { id: "@k3", judul: "Statistik keselamatan", grup: "Keselamatan konstruksi", ket: "FR dan SR dari laporan harian dan insiden", isi: Keselamatan }],
};
/** Register yang sudah tampil di dalam tampilan khusus tidak didaftarkan dua kali. */
const TERGABUNG: Record<string, string> = { termin: "@termin", tim_rencana: "@biaya", non_rencana: "@biaya", tim_awas: "@biaya", non_awas: "@biaya", beton: "@beton", stok: "@stok", insiden: "@k3" };
const AWAL: Record<Peran, string> = { ppk: "@paket", perencana: "tahap_rencana", pengawas: "@jadwal", kontraktor: "harian" };
/** Pekerjaan inti yang dikerjakan di panel estimasi dan jadwal. */
const TERKAIT: Record<Peran, [string, string][]> = { ppk: [["doc.tender", "Evaluasi penawaran"], ["doc.commercial", "Kendali biaya"]], perencana: [["doc.volume", "Lembar volume"], ["doc.ahsp", "Analisa harga"], ["doc.rab", "RAB"], ["doc.analisis", "Analisis biaya"]], pengawas: [["doc.kontrol", "Opname & progres"], ["doc.commercial", "Kendali biaya"]], kontraktor: [["doc.jadwal", "Jadwal & kurva S"], ["doc.planning", "Jaringan kerja (CPM)"], ["doc.commercial", "Kendali biaya"], ["tool.resources", "Kebutuhan sumber daya"]] };

function Ruang({ peran }: { peran: Peran }) {
  const p = useProject(), [pilih, setPilih] = usePUi<string>(`sk:${PANEL[peran]}`, AWAL[peran]), [menu, setMenu] = useState(false), [, setPeranDok] = usePUi<string>("sk:dokperan", "");
  if (!p) return <Empty icon={FolderKanban} title="Buka proyek terlebih dahulu" />;
  const regs = REGISTER.filter((r) => r.peran === peran && !(r.id in TERGABUNG)), khusus = KHUSUS[peran], id = TERGABUNG[pilih] ?? pilih, kh = khusus.find((x) => x.id === id), reg = kh ? undefined : regs.find((r) => r.id === id) ?? regs[0];
  const grup = [...new Set([...(peran === "ppk" ? ["Paket"] : []), ...REGISTER.filter((r) => r.peran === peran).map((r) => r.grup)])], judul = kh?.judul ?? reg?.judul ?? "", ket = kh?.ket ?? reg?.ket ?? "";
  const buka = (x: string) => { setPilih(x); setMenu(false); }, Isi = kh?.isi;
  return (
    <div className="pan sk"><div className="sk-ruang">
      <nav className={cls("sk-nav", menu && "buka")} aria-label={`Menu ${PERAN[peran].nama}`}>
        {grup.map((g) => <section key={g}><h3>{g}</h3>{khusus.filter((x) => x.grup === g).map((x) => <button key={x.id} aria-current={x.id === id ? "page" : undefined} onClick={() => buka(x.id)}>{x.judul}</button>)}{regs.filter((r) => r.grup === g).map((r) => <button key={r.id} aria-current={!kh && r.id === reg?.id ? "page" : undefined} onClick={() => buka(r.id)}><span>{r.judul}</span><small>{p.siklus?.reg[r.id]?.length || ""}</small></button>)}</section>)}
        <section><h3>Panel terkait</h3>{TERKAIT[peran].map(([x, t]) => <button key={x} onClick={() => openPanel(x)}>{t}</button>)}<button onClick={() => { setPeranDok(peran); bukaDokumen(""); }}>Dokumen & laporan</button></section>
      </nav>
      <main className="sk-isi-ruang"><header className="sk-kepala2"><button className="btn sm sk-menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>Menu</button><div><h2>{judul}</h2><p>{ket}</p></div></header>
        {!p.siklus && <div className="notice sk-ajak">Data paket belum diisi, jadi dokumen masih memuat titik-titik. <button className="btn sm" onClick={() => mulaiSiklus(p.info.name, p.info.lokasi, p.info.tahun)}>Isi data paket</button></div>}
        {Isi ? <Isi p={p} /> : reg && <GridRegister key={reg.id} def={reg} />}</main>
    </div></div>
  );
}
export const PaketDoc = (_: PanelProps) => <Ruang peran="ppk" />;
export const PerencanaDoc = (_: PanelProps) => <Ruang peran="perencana" />;
export const PengawasDoc = (_: PanelProps) => <Ruang peran="pengawas" />;
export const KontraktorDoc = (_: PanelProps) => <Ruang peran="kontraktor" />;
