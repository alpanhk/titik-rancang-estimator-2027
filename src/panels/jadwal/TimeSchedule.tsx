"use client";
// Time schedule: bar chart per pekerjaan dengan kurva S rencana dan realisasi di atasnya (format lazim proyek Indonesia).
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPE, type ReactNode } from "react";
import { ChevronDown, ChevronRight, FileSpreadsheet, FileText, Lock, Plus, Split, WandSparkles } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { bulanMinggu, pohonJadwal, type BarisJadwal } from "@/domain/jadwalPohon";
import { addDays } from "@/domain/harianNotes";
import { aturMinggu, aturProgres, aturRevisi, aturTanggalMulai, bisaDirinci, jadwalOtomatis, jadwalTerkunci, rincikanJadwal, sedangRevisi, ubahJadwal } from "@/domain/jadwalRinci";
import { switchSheet } from "@/domain/multiO";
import { sheetModels, type ScheduleFilter } from "@/domain/projectModel";
import { cekKritis } from "@/domain/siklus/hitung";
import type { Project } from "@/domain/types";
import { urai } from "@/panels/siklus/Grid";
import { bukaDokumen } from "@/panels/siklus/umum";
import { openDialog, toast } from "@/state/app";
import { openPanel } from "@/state/layout";
import { multiBlockStore, mutate, mutateMulti, revisionBlockStore } from "@/state/project";
import { selectItem, usePUi, useUi } from "@/state/ui";
import { unduhTimeSchedule } from "./unduh";
import "./jadwal.css";

const TINGGI = 26, KEPALA = 46, KAKI = 19;
const PESAN_KUNCI = "Sudah ditagih di termin. Buka Revisi jadwal untuk mengubah jadwalnya.";
type Tingkat = "gedung" | "bab" | "item";

/** Ubah proyek (satu langkah urungkan) dan laporkan bila ditolak penjaga revisi. */
function ubah(p: Project, label: string, fn: (q: Project) => Project) {
  const ok = p.multiRab ? mutateMulti(label, fn) : mutate(label, fn);
  if (!ok) toast(multiBlockStore.get().reason ?? revisionBlockStore.get().reason ?? "Perubahan tidak dapat disimpan");
}

function Sel({ nilai, label, onSimpan, min = 0, maks = 100000, redup, kunci }: { nilai: number | null; label: string; onSimpan: (n: number) => void; min?: number; maks?: number; redup?: boolean; kunci?: boolean }) {
  const [d, setD] = useState<string | null>(null);
  const tampil = nilai === null ? "" : String(Math.round(nilai * 100) / 100).replace(".", ",");
  const selesai = () => {
    if (d === null) return;
    setD(null);
    if (!d.trim()) return;
    const r = urai({ jenis: "angka", label, min, max: maks }, d);
    if ("galat" in r) toast(r.galat); else if (r.v !== "" && Number(r.v) !== nilai) onSimpan(Number(r.v));
  };
  return <input className={cls(redup && "redup", kunci && "kunci")} readOnly={kunci} title={kunci ? PESAN_KUNCI : undefined} aria-label={label} inputMode="decimal" value={d ?? tampil} placeholder="–" onFocus={(e) => e.target.select()} onChange={(e) => setD(e.target.value)} onBlur={selesai} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setD(null); }} />;
}

export function dialogJadwalOtomatis(p: Project, mulai: string | null) {
  openDialog({
    title: "Susun jadwal otomatis",
    message: "Bab diurutkan dari struktur RAB (struktur, lalu arsitektur dan MEP), kemudian dirinci per pekerjaan. Jadwal yang ada akan diganti; Ctrl+Z mengembalikannya.",
    fields: [
      { key: "durasi", label: "Durasi proyek (minggu)", value: String(p.info.durasi || 24) },
      { key: "mulai", label: "Tanggal mulai (hh/bb/tttt)", value: (mulai ?? new Date().toISOString().slice(0, 10)).split("-").reverse().join("/") },
    ],
    okLabel: "Susun jadwal",
    onOk: (v) => {
      const d = urai({ jenis: "angka", label: "Durasi", min: 4, max: 520 }, v.durasi ?? ""), t = urai({ jenis: "tanggal", label: "Tanggal mulai" }, v.mulai ?? "");
      if ("galat" in d) return toast(d.galat);
      if ("galat" in t || !t.v || !d.v) return toast("galat" in t ? t.galat : "Isi durasi dan tanggal mulai");
      // Menyusun ulang adalah revisi jadwal penuh, termasuk pekerjaan yang sudah ditagih.
      ubah(p, "Susun jadwal otomatis", (q) => jadwalOtomatis(jadwalTerkunci(q).size ? aturRevisi(q, true) : q, Number(d.v), String(t.v)));
    },
  });
}

export function TimeSchedule({ p, filter = {}, awalan }: { p: Project; filter?: ScheduleFilter; awalan?: ReactNode }) {
  const pohon = useMemo(() => pohonJadwal(p, filter), [p, filter.buildingId, filter.sheetId]); // eslint-disable-line react-hooks/exhaustive-deps
  const { sch, baris, kurva } = pohon;
  const [tingkat, setTingkat] = usePUi<Tingkat>("ts.tingkat", "item"), [beda, setBeda] = usePUi<Record<string, boolean>>("ts.tutup", {});
  const [tampilKurva, setTampilKurva] = useUi<boolean>("jadwal.kurva", true), [angka, setAngka] = usePUi<boolean>("ts.angka", false), [rincian, setRincian] = usePUi<boolean>("ts.harga", false), [tabel, setTabel] = usePUi<boolean>("ts.tabel", true);
  const [ukuran, setUkuran] = useState({ w: 1200, h: 600 }), [arah, setArah] = useState<number | null>(null);
  const gulir = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = gulir.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setUkuran({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const terjadwal = sch.rows.some((r) => r.start !== null), n = terjadwal ? sch.horizon : Math.max(12, p.info.durasi || 0);
  const sempit = ukuran.w < 760;
  const kolom = sempit ? [["uraian", 142], ["bobot", 44]] as const
    : [["no", 46], ["uraian", ukuran.w < 1100 ? 220 : 264], ...(rincian ? [["volume", 108], ["harga", 118]] as const : []), ["bobot", 62], ["mulai", 46], ["durasi", 52], ["real", 56]] as const;
  const KIRI = kolom.reduce((a, [, w]) => a + w, 0), W = Math.max(24, Math.min(44, Math.floor((ukuran.w - KIRI - 2) / Math.max(1, n)))), LEBAR = n * W;
  const tutup = (b: BarisJadwal) => beda[b.key] ?? (tingkat === "gedung" ? b.jenis === "gedung" : tingkat === "bab" ? b.jenis === "bab" : false);
  const oleh = useMemo(() => new Map(baris.map((b) => [b.key, b])), [baris]);
  // Baris terkunci, termasuk bab yang memuat pekerjaan terkunci (menggesernya ikut memindahkan pekerjaan itu).
  const terkunci = useMemo(() => {
    const dasar = jadwalTerkunci(p), out = new Set<string>();
    for (const b of baris) if (dasar.has(b.key)) { out.add(b.key); for (const k of b.induk) out.add(k); }
    return out;
  }, [p, baris]);
  const revisi = sedangRevisi(p);
  const bukaRevisi = () => openDialog({ title: "Revisi time schedule", message: "Jadwal pekerjaan yang sudah ditagih akan bisa diubah, misalnya untuk jadwal percepatan setelah SCM atau setelah addendum. Volume, harga dan nilai termin yang sudah terbit tetap terkunci.", okLabel: "Buka revisi jadwal", onOk: () => ubah(p, "Buka revisi jadwal", (q) => aturRevisi(q, true)) });
  const tampak = baris.filter((b) => b.induk.every((k) => { const x = oleh.get(k); return !x || !tutup(x); }) && !(tingkat === "bab" && b.jenis === "item" && b.induk.some((k) => oleh.get(k)?.jenis === "bab" && beda[k] !== false)));
  const minggu = Math.min(n, Math.max(0, Math.floor(sch.week))), lembar = new Map(sheetModels(p).map((s) => [s.sheetId, s.project]));
  const bulan = bulanMinggu(sch.startDate, n);
  const tampilTabel = tabel && terjadwal && !sempit, tinggiKaki = tampilTabel ? KAKI * 5 : 0, tinggiKurva = Math.max(80, Math.min(ukuran.h - KEPALA - tinggiKaki - 2, tampak.length * TINGGI));
  const y = (v: number) => tinggiKurva - 7 - (Math.min(100, Math.max(0, v)) / 100) * (tinggiKurva - 16);
  const titik = (a: typeof kurva, f: (k: (typeof kurva)[number]) => number) => a.map((k) => `${(k.minggu * W).toFixed(1)},${y(f(k)).toFixed(1)}`).join(" ");
  const nyata = kurva.filter((k) => k.real !== null), akhir = nyata[nyata.length - 1];
  const lihat = arah ?? (minggu || null), dL = lihat ? kurva[Math.min(lihat, kurva.length - 1)] : null, status = dL && dL.real !== null ? cekKritis(dL.rencana, dL.real) : null;

  const buka = (b: BarisJadwal) => {
    if (p.multiRab && p.multiRab.activeId !== b.sheetId && !mutateMulti("Pindah lembar", (q) => switchSheet(q, b.sheetId))) return toast(multiBlockStore.get().reason ?? "Lembar tidak dapat dibuka");
    openPanel("doc.rab"); selectItem(b.id, true);
  };
  const flip = (b: BarisJadwal) => setBeda({ ...beda, [b.key]: tingkat === "bab" && b.jenis === "bab" ? !(beda[b.key] === false) === false : !tutup(b) });
  const bolehGeser = (b: BarisJadwal) => (b.jenis === "item" || b.jenis === "bab") && b.start !== null;
  /** Geser / ubah durasi bar. Pratinjau langsung pada elemen agar tetap lancar pada ratusan baris. */
  const seret = (e: RPE<HTMLDivElement>, b: BarisJadwal) => {
    if (e.button || !bolehGeser(b)) return;
    if (terkunci.has(b.key)) return toast(PESAN_KUNCI);
    e.preventDefault();
    const el = e.currentTarget, kotak = el.getBoundingClientRect(), lebarkan = b.jenis === "item" && e.clientX > kotak.right - 7, x0 = e.clientX, s0 = b.start!, d0 = b.dur;
    let s = s0, d = d0;
    el.setPointerCapture(e.pointerId);
    const gerak = (ev: PointerEvent) => { const g = Math.round((ev.clientX - x0) / W); if (lebarkan) d = Math.max(1, d0 + g); else s = Math.max(b.offset, s0 + g); el.style.left = `${s * W}px`; el.style.width = `${d * W}px`; };
    const usai = (ok: boolean) => {
      el.removeEventListener("pointermove", gerak); el.removeEventListener("pointerup", naik); el.removeEventListener("pointercancel", batal); window.removeEventListener("keydown", esc, true);
      el.style.left = `${s0 * W}px`; el.style.width = `${d0 * W}px`;
      if (ok && (s !== s0 || d !== d0)) ubah(p, `Jadwal: ${b.nama}`, (q) => ubahJadwal(q, b, s, d));
    };
    const naik = () => usai(true), batal = () => usai(false), esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); batal(); } };
    el.addEventListener("pointermove", gerak); el.addEventListener("pointerup", naik); el.addEventListener("pointercancel", batal); window.addEventListener("keydown", esc, true);
  };
  const progres = (b: BarisJadwal, v: number) => {
    const w = lembar.get(b.sheetId)?.info.minggu ?? 0;
    if (!w) return toast("Isi minggu laporan lebih dulu, lalu catat realisasinya");
    ubah(p, `Realisasi: ${b.nama}`, (q) => aturProgres(q, b.sheetId, b.id, v, w));
  };
  const rinci = () => ubah(p, "Rinci jadwal per pekerjaan", rincikanJadwal);
  const mulai = sch.startDate ?? "";

  const selKiri = (b: BarisJadwal) => kolom.map(([k]) => {
    if (k === "no") return <span key={k} className="no">{b.no}</span>;
    if (k === "uraian") return (
      <span key={k} className="ur" style={{ paddingLeft: 4 + b.kedalaman * (sempit ? 7 : 13) }}>
        {b.berisi ? <button type="button" className="tw" aria-expanded={!tutup(b)} aria-label={`${tutup(b) ? "Buka" : "Lipat"} ${b.nama}`} onClick={() => flip(b)}>{tutup(b) ? <ChevronRight /> : <ChevronDown />}</button> : <span className="tw" />}
        {b.id ? <button type="button" className="nm" title={`${b.nama}\nBuka di RAB`} onClick={() => buka(b)}>{b.nama}</button> : <span className="nm" title={b.nama}>{b.nama}</span>}
      </span>
    );
    if (k === "volume") return <span key={k} className="n">{b.jenis === "item" ? `${fmt(b.volume, 2)} ${b.satuan}` : ""}</span>;
    if (k === "harga") return <span key={k} className="n">{rp(b.nilai)}</span>;
    if (k === "bobot") return <span key={k} className="n">{fmt(b.bobot, b.bobot && b.bobot < 1 ? 2 : 1)}</span>;
    const edit = b.jenis === "item" || (b.jenis === "bab" && b.kegiatan), kunci = terkunci.has(b.key);
    if (k === "mulai") return <span key={k} className="n">{edit ? <Sel kunci={kunci} redup={b.ikut} label={`Mulai minggu ke: ${b.nama}`} nilai={b.start === null ? null : b.start + 1} min={1} onSimpan={(v) => ubah(p, `Jadwal: ${b.nama}`, (q) => ubahJadwal(q, { ...b, start: null }, v - 1, b.dur || 1))} /> : b.start === null ? "–" : fmt(b.start + 1, 0)}</span>;
    if (k === "durasi") return <span key={k} className="n">{edit ? <Sel kunci={kunci} redup={b.ikut} label={`Durasi minggu: ${b.nama}`} nilai={b.start === null ? null : b.dur} min={0.5} maks={520} onSimpan={(v) => ubah(p, `Durasi: ${b.nama}`, (q) => ubahJadwal(q, { ...b, start: null }, b.start ?? b.offset, v))} /> : b.start === null ? "–" : fmt(b.dur, 0)}</span>;
    return <span key={k} className="n">{b.kegiatan && b.id ? <Sel label={`Realisasi persen: ${b.nama}`} nilai={Math.round(b.progres * 10) / 10} maks={100} onSimpan={(v) => progres(b, v)} /> : <span className={cls(b.ikut && "redup")}>{b.start === null ? "–" : fmt(b.progres, 0)}</span>}</span>;
  });
  const grid = kolom.map(([, w]) => `${w}px`).join(" "), garis = { width: LEBAR, ["--w" as string]: `${W}px` };

  return (
    <div className={cls("ts", angka && "angka", sempit && "sempit")} data-testid="time-schedule">
      <div className="ptool ts-alat">
        {awalan}
        <div className="seg" role="group" aria-label="Tingkat rincian">{([["gedung", "Gedung"], ["bab", "Bab"], ["item", "Pekerjaan"]] as const).filter(([k]) => p.multiRab || k !== "gedung").map(([k, t]) => <button key={k} className={cls(tingkat === k && "on")} aria-pressed={tingkat === k} onClick={() => { setTingkat(k); setBeda({}); }}>{t}</button>)}</div>
        <label className="pilih-lembar">Mulai<input type="date" value={mulai} aria-label="Tanggal mulai proyek" onChange={(e) => e.target.value && ubah(p, "Ubah tanggal mulai", (q) => aturTanggalMulai(q, e.target.value))} /></label>
        <label className="pilih-lembar">Minggu laporan<input className="kecil" type="number" min={0} max={n} value={Math.floor(p.info.minggu || 0)} aria-label="Minggu laporan" onChange={(e) => ubah(p, "Ubah minggu laporan", (q) => aturMinggu(q, Number(e.target.value) || 0))} /></label>
        <span className="sep" />
        <label className="chk"><input type="checkbox" checked={tampilKurva} onChange={(e) => setTampilKurva(e.target.checked)} /> Kurva S</label>
        <label className="chk"><input type="checkbox" checked={angka} onChange={(e) => setAngka(e.target.checked)} /> Bobot per minggu</label>
        {!sempit && <label className="chk"><input type="checkbox" checked={tabel} onChange={(e) => setTabel(e.target.checked)} /> Tabel progres</label>}
        {!sempit && <label className="chk"><input type="checkbox" checked={rincian} onChange={(e) => setRincian(e.target.checked)} /> Volume dan harga</label>}
        <span className="grow" />
        <button className="btn sm" onClick={() => dialogJadwalOtomatis(p, sch.startDate)}><WandSparkles /> Susun otomatis</button>
        <button className="btn sm" onClick={() => bukaDokumen("lap:28", filter.buildingId ? `g:${filter.buildingId}` : "rinci")}><FileText /> Cetak</button>
        <button className="btn sm" disabled={!terjadwal} onClick={() => unduhTimeSchedule(p, filter)}><FileSpreadsheet /> Excel</button>
      </div>
      <div className="ts-ringkas">
        {!terjadwal ? <><b>Belum ada jadwal.</b><span>Susun otomatis dari RAB, atau isi kolom Mulai dan Durasi.</span><button className="btn sm primary" onClick={() => dialogJadwalOtomatis(p, sch.startDate)}><Plus /> Susun jadwal</button></>
          : sch.total <= 0 ? <><b>Nilai pekerjaan masih Rp 0.</b><span>Isi volume dan harga di RAB agar bobot dan kurva S terhitung.</span><button className="btn sm" onClick={() => openPanel("doc.rab")}>Buka RAB</button></>
          : <>
            {dL ? <><b>Minggu {lihat}{sch.startDate ? ` · ${addDays(sch.startDate, (lihat! - 1) * 7).split("-").reverse().join("/")}` : ""}</b><span><i className="kr" /> Rencana {fmt(dL.rencana, 2)}%</span>{dL.real !== null && <><span><i className="kn" /> Realisasi {fmt(dL.real, 2)}%</span><span className={cls("dev", status!.tingkat)}>Deviasi {dL.real - dL.rencana > 0 ? "+" : ""}{fmt(dL.real - dL.rencana, 2)}%{status!.tingkat === "kritis" ? " (kritis)" : status!.tingkat === "terlambat" ? " (terlambat)" : ""}</span></>}</> : <span className="muted">Isi minggu laporan untuk melihat realisasi.</span>}
            <span className="grow" />
            {revisi ? <><span className="chip warn">Revisi jadwal terbuka</span><button className="btn sm primary" onClick={() => ubah(p, "Tutup revisi jadwal", (q) => aturRevisi(q, false))}><Lock /> Selesai revisi</button></>
              : terkunci.size > 0 && <><span className="muted" title={PESAN_KUNCI}><Lock className="ik" /> Pekerjaan yang sudah ditagih terkunci.</span><button className="btn sm" onClick={bukaRevisi}>Revisi jadwal</button></>}
            {sch.unscheduled > 0.5 && <span className="chip warn">Rp {rp(sch.unscheduled)} belum dijadwalkan</span>}
            {bisaDirinci(p) && <><span className="muted">Sebagian jadwal masih per bab.</span><button className="btn sm primary" onClick={rinci}><Split /> Rinci per pekerjaan</button></>}
          </>}
      </div>
      <div className="ts-gulir" ref={gulir} onPointerLeave={() => setArah(null)} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left - KIRI + e.currentTarget.scrollLeft; setArah(e.clientX - r.left > KIRI && x >= 0 && x < LEBAR ? Math.floor(x / W) + 1 : null); }}>
        <div className="ts-isi" style={{ width: KIRI + LEBAR }}>
          <div className="ts-kepala" style={{ height: KEPALA }}>
            <div className="ki" style={{ width: KIRI, gridTemplateColumns: grid }}>{kolom.map(([k]) => <span key={k} className={k === "uraian" || k === "no" ? "" : "n"}>{{ no: "No", uraian: "Uraian pekerjaan", volume: "Volume", harga: "Jumlah (Rp)", bobot: "Bobot %", mulai: "Mulai", durasi: "Durasi", real: "Real %" }[k]}</span>)}</div>
            <div className="ka" style={{ width: LEBAR }}>
              <div className="bln">{bulan.map((b, i) => <span key={i} style={{ width: b.span * W }}>{b.span * W > 54 ? b.label : b.label.slice(0, 3)}</span>)}</div>
              <div className="mgg">{Array.from({ length: n }, (_, i) => <span key={i} style={{ width: W }} className={cls(i + 1 === minggu && "kini", i + 1 === arah && "arah")} title={sch.startDate ? `Minggu ${i + 1}: mulai ${addDays(sch.startDate, i * 7).split("-").reverse().join("/")}` : `Minggu ${i + 1}`}>{i + 1}</span>)}</div>
            </div>
          </div>
          {tampilKurva && terjadwal && (
            <div className="ts-lapis" style={{ top: KEPALA }}>
              <svg width={LEBAR} height={tinggiKurva} style={{ left: KIRI }} role="img" aria-label={akhir ? `Kurva S. Minggu ${akhir.minggu}: rencana ${fmt(kurva[akhir.minggu]?.rencana ?? 0)} persen, realisasi ${fmt(akhir.real ?? 0)} persen` : "Kurva S rencana"} data-testid="kurva-s">
                {[0, 25, 50, 75, 100].map((v) => <g key={v}><line className="g" x1={0} x2={LEBAR} y1={y(v)} y2={y(v)} /><text x={LEBAR - 3} y={y(v) - 3} textAnchor="end">{v}%</text></g>)}
                {minggu > 0 && <line className="kini" x1={minggu * W} x2={minggu * W} y1={0} y2={tinggiKurva} />}
                <polyline className="rencana" points={titik(kurva, (k) => k.rencana)} />
                {nyata.length > 1 && <polyline className="nyata" points={titik(nyata, (k) => k.real ?? 0)} />}
                {kurva.slice(1).map((k) => <circle key={k.minggu} className="tr" cx={k.minggu * W} cy={y(k.rencana)} r={2.2} />)}
                {nyata.slice(1).map((k) => <circle key={k.minggu} className="tn" cx={k.minggu * W} cy={y(k.real ?? 0)} r={2.8} />)}
                {akhir && akhir.minggu > 0 && <text className="nilai" x={akhir.minggu * W + 6} y={y(akhir.real ?? 0) + 14}>{fmt(akhir.real ?? 0, 1)}%</text>}
              </svg>
            </div>
          )}
          <div className="ts-badan">
            {tampak.map((b) => (
              <div key={b.key} className={cls("ts-baris", b.jenis)} style={{ height: TINGGI }}>
                <div className="ki" style={{ width: KIRI, gridTemplateColumns: grid }}>{selKiri(b)}</div>
                <div className="ka" style={garis}>
                  {b.start === null ? (b.jenis === "item" ? <span className="belum">belum dijadwalkan</span> : null)
                    : b.jenis === "item" || (b.jenis === "bab" && b.kegiatan && !b.ikut && !baris.some((x) => x.induk.includes(b.key) && x.kegiatan))
                      ? <div className={cls("bar", b.ikut && "ikut", terkunci.has(b.key) && "kunci")} style={{ left: b.start * W, width: Math.max(4, b.dur * W) }} title={`${b.nama}\nMinggu ${fmt(b.start + 1, 0)}–${fmt(b.start + b.dur, 0)}${b.ikut ? " (mengikuti bab)" : ""}\n${terkunci.has(b.key) ? PESAN_KUNCI : "Seret untuk menggeser, tarik ujung kanan untuk durasi"}`} onPointerDown={(e) => seret(e, b)}><i style={{ width: `${b.progres}%` }} /></div>
                      : <div className={cls("rangkum", b.jenis)} style={{ left: b.start * W, width: b.dur * W }} title={`${b.nama}: minggu ${fmt(b.start + 1, 0)}–${fmt(b.start + b.dur, 0)}`} onPointerDown={(e) => seret(e, b)} />}
                  {angka && b.mingguan.map((v, i) => (v > 0.0049 ? <span key={i} className="bb" style={{ left: i * W, width: W }}>{fmt(v, v < 1 ? 2 : 1)}</span> : null))}
                </div>
              </div>
            ))}
            {arah !== null && <div className="ts-sorot" style={{ left: KIRI + (arah - 1) * W, width: W }} />}
          </div>
          {tampilTabel && (
            <div className="ts-kaki">
              {([["Rencana per minggu", (i: number) => sch.weekly[i] ?? 0], ["Rencana kumulatif", (i: number) => kurva[i + 1]?.rencana ?? 100], ["Realisasi per minggu", (i: number) => (kurva[i + 1]?.real == null || kurva[i]?.real == null ? null : kurva[i + 1].real! - kurva[i].real!)], ["Realisasi kumulatif", (i: number) => kurva[i + 1]?.real ?? null], ["Deviasi", (i: number) => (kurva[i + 1]?.real == null ? null : kurva[i + 1].real! - kurva[i + 1].rencana)]] as const).map(([label, f]) => (
                <div key={label} className="ts-baris" style={{ height: KAKI }}>
                  <div className="ki" style={{ width: KIRI, gridTemplateColumns: "1fr" }}><span className="lbl">{label} (%)</span></div>
                  <div className="ka" style={{ width: LEBAR }}>{Array.from({ length: n }, (_, i) => { const v = f(i); return <span key={i} className={cls("sel", i + 1 === arah && "arah", v !== null && v < -0.05 && "minus")} style={{ width: W }}>{v === null ? "" : Math.abs(v) >= 99.95 ? "100" : fmt(v, W >= 32 ? 2 : 1)}</span>; })}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
