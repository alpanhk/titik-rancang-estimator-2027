"use client";
// Pratinjau satu dokumen: cetak / PDF / Word / Excel, pengaturan, dan mode "Ubah isi" langsung di atas kertas.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Ellipsis, FileSpreadsheet, FileText, ImagePlus, Minus, PencilLine, Plus, Printer, RotateCcw, Scan } from "lucide-react";
import { useVersionedSummary } from "@/adapters/compute";
import { cls } from "@/core/cls";
import { DOK, DOKUMEN } from "@/domain/siklus/dokumen";
import { buatDokumen, DOK_CSS, halamanHtml, isiHtml, keMhtml, kunciDok, type Dokumen } from "@/domain/siklus/dokInti";
import { KATALOG, NAMA_KATEGORI, type Entri } from "@/domain/siklus/katalog";
import { isiTemplat, kamusData, keTemplat, LABEL_DATA, untaian } from "@/domain/siklus/kustom";
import { LAPORAN_MAP } from "@/domain/siklus/laporanDok";
import { PERAN, siklusKosong, type IsianDokumen, type Kustom, type Nilai, type Peran, type Siklus } from "@/domain/siklus/model";
import { exportBlockerSummary, exportReadiness } from "@/domain/revisionGuard";
import type { Project } from "@/domain/types";
import { AdendumInputs } from "@/panels/AdendumInputs";
import { AlatSmkkInputs } from "@/panels/AlatSmkkInputs";
import { HarianInputs } from "@/panels/HarianInputs";
import { unduhTimeSchedule } from "@/panels/jadwal/unduh";
import { LapPengaturan } from "@/panels/laporan";
import { runCmd } from "@/registry/commands";
import { openDialog, openMenu, toast, type MenuItem } from "@/state/app";
import { fotoSebagaiData, muatFoto, urlFoto, useFoto } from "@/state/foto";
import { useComputed } from "@/state/project";
import { usePUi, useUi } from "@/state/ui";
import { Empty } from "../common";
import { Isian } from "./Grid";
import { bukaDokumen, bukaKerja, bukaRegister, cetakAktif, cetakHtml, terbaca, ubahSiklus, unduh } from "./umum";
import "./siklus.css";

const PX = 96 / 25.4;
const lebarKertas = (d: Dokumen, kertas: "A4" | "F4") => { const [w, h] = d.kertas === "A3" ? [297, 420] : kertas === "F4" ? [215, 330] : [210, 297]; return Math.round((d.tegak ? w : h) * PX); };
const acak = () => Math.random().toString(36).slice(2, 10);

/** Perkecil gambar logo agar ringan disimpan di berkas proyek. */
function pasangLogo(peran: Peran, f: File) {
  if (!/^image\/(png|jpeg)$/.test(f.type)) return toast("Pakai gambar PNG atau JPG");
  const url = URL.createObjectURL(f), img = new Image();
  img.onload = () => {
    const skala = Math.min(1, 240 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.width * skala)); c.height = Math.max(1, Math.round(img.height * skala));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    let data = c.toDataURL("image/png");
    if (data.length > 380_000) data = c.toDataURL("image/jpeg", 0.85);
    URL.revokeObjectURL(url);
    ubahSiklus(`Pasang logo ${PERAN[peran].pendek}`, (s) => ({ ...s, logo: { ...s.logo, [peran]: data } }));
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast("Gambar tidak dapat dibaca"); };
  img.src = url;
}

export function Pratinjau({ p, e }: { p: Project; e: Entri }) {
  const def = DOK.get(e.id) ?? LAPORAN_MAP.get(e.id), laporan = e.id.startsWith("lap:"), nomorLap = laporan ? e.id.slice(4) : "";
  const [pil, setPil] = usePUi<string>("sk:dokpilih", ""), [kertas, setKertas] = useUi<"A4" | "F4">("sk.kertas", "A4"), [atur, setAtur] = useUi("sk.dokatur", typeof window === "undefined" || window.innerWidth > 900), [zoom, setZoom] = useUi<number>("sk.zoom", 0);
  const [ubah, setUbah] = useState(false), [aktif, setAktif] = useState<string | null>(null), [lingkup, setLingkup] = useUi<"dok" | "tpl">("sk.lingkup", "dok"), [isiData, setIsiData] = useState(false), [lebar, setLebar] = useState(900);
  const [volMode] = useUi("lap.volmode", "konvensional"), [volScope] = useUi("lap.volscope", "aktif"), [volGrid] = useUi("lap.volgrid", true), [volFloor] = useUi("lap.volfloor", true), [volDrawing] = useUi("lap.voldrawing", true), [volFormula] = useUi("lap.volformula", false), [volSource] = useUi("lap.volsource", false), [volHide] = useUi("lap.volcolumns.hidden", "");
  const wadah = useRef<HTMLDivElement>(null), paper = useRef<HTMLElement>(null), fokusNanti = useRef<string | null>(null);
  const fotoV = useFoto();
  const opsi = useMemo(() => def?.pilihan?.(p) ?? [], [p, def]), kini = opsi.some(([k]) => k === pil) ? pil : opsi[0]?.[0] ?? "";
  const dok = useMemo(() => {
    if (!def) return null;
    try { const d = buatDokumen(p, def, kini, { volMode, volScope, volGrid, volFloor, volDrawing, volFormula, volSource, volHide }); return { d, html: isiHtml(p, d, { edit: ubah, foto: urlFoto }) }; }
    catch (er) { console.error("[dokumen]", er); return null; }
    // fotoV: hitung ulang setelah foto selesai dimuat.
  }, [p, def, kini, ubah, fotoV, volMode, volScope, volGrid, volFloor, volDrawing, volFormula, volSource, volHide]); // eslint-disable-line react-hooks/exhaustive-deps
  const idFoto = useMemo(() => dok?.d.blok.flatMap((b) => (b.t === "foto" ? b.foto.map((f) => f.id) : [])) ?? [], [dok]);
  useEffect(() => { if (idFoto.length) void muatFoto(idFoto); }, [idFoto]);

  // ----- keluaran -----
  const c = useComputed(), ver = useVersionedSummary(p);
  const siap = useMemo(() => (laporan && c ? exportReadiness(p, { integrityErrors: c.issues.filter((i) => i.sev === "error").length, versionedErrors: ver.status === "ok" ? ver.response.issues.filter((i) => i.sev === "error") : [] }) : null), [laporan, p, c, ver]);
  const boleh = () => { if (siap?.exportBlocked) { toast(terbaca(p, exportBlockerSummary(siap))); return false; } return true; };
  const nama = `${e.judul}${kini && opsi.length ? ` ${opsi.find(([k]) => k === kini)?.[1].split(" · ")[0]}` : ""} - ${p.info.name}`;
  const cetak = () => { if (dok && boleh()) void muatFoto(idFoto).then(() => cetakHtml(halamanHtml(p, [dok.d], kertas, false, urlFoto))); };
  const word = () => { if (dok && boleh()) void fotoSebagaiData(idFoto).then((foto) => unduh(`${nama}.doc`, `\ufeff${keMhtml(halamanHtml(p, [dok.d], kertas, true, (id) => foto[id]))}`, "application/msword")); };
  const excel = () => (nomorLap === "28" || nomorLap === "29" ? unduhTimeSchedule(p, kini.startsWith("g:") ? { buildingId: kini.slice(2) } : {}) : runCmd("lap.csv"));
  // Ctrl+P dan tombol ribbon mencetak dokumen yang sedang tampil, apa pun jenisnya.
  useEffect(() => { const x = { cetak, word, laporan }; cetakAktif.kini = x; return () => { if (cetakAktif.kini === x) cetakAktif.kini = null; }; });

  // ----- ukuran tampilan -----
  useEffect(() => { const el = wadah.current; if (!el) return; const ro = new ResizeObserver(() => setLebar(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  const asliLebar = dok ? lebarKertas(dok.d, kertas) : 794, z = zoom || Math.min(1, Math.max(0.2, (lebar - 32) / asliLebar));

  // ----- mode ubah -----
  const kunci = def ? kunciDok(def.id, kini) : "", isian = p.siklus?.dok?.[kunci] ?? {}, templat = def ? p.siklus?.tpl?.[def.id] ?? {} : {};
  useLayoutEffect(() => {
    const el = paper.current;
    if (!el || !ubah) return;
    el.querySelectorAll<HTMLElement>("[data-k]:not(.dk-sembunyi)").forEach((x) => { x.contentEditable = "true"; x.spellcheck = false; });
    const k = fokusNanti.current;
    if (k) { fokusNanti.current = null; const t = el.querySelector<HTMLElement>(`[data-k="${CSS.escape(k)}"]`); if (t) { t.focus(); const r = document.createRange(); r.selectNodeContents(t); const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(r); } }
  }, [dok?.html, ubah]);

  const simpanSiklus = (label: string, fn: (s: Siklus) => Siklus) => ubahSiklus(label, (s) => fn(s ?? siklusKosong()));
  /** Ubah kustomisasi pada lingkup yang dipilih: dokumen ini saja, atau semua dokumen sejenis. */
  const kustom = (label: string, fn: (k: Kustom) => Kustom, lk: "dok" | "tpl" = lingkup) => {
    if (!def) return;
    simpanSiklus(label, (s) => (lk === "tpl" ? { ...s, tpl: { ...s.tpl, [def.id]: fn(s.tpl?.[def.id] ?? {}) } } : { ...s, dok: { ...s.dok, [kunci]: fn(s.dok?.[kunci] ?? {}) as IsianDokumen } }));
  };
  const teksKini = (k: string) => dok?.d.blok.flatMap(untaian).find((u) => u.k === k)?.s ?? "";
  const simpanTeks = (k: string, baru: string) => {
    if (!dok || baru === teksKini(k)) return;
    const kam = kamusData(p);
    if (k.startsWith("x:")) {
      const [, id, item] = k.split(":"), di = (templat.tambah ?? []).some((t) => t.id === id) ? "tpl" : "dok";
      return kustom("Ubah bagian tambahan", (x) => ({ ...x, tambah: x.tambah?.map((t) => { if (t.id !== id) return t; if (item === undefined) return { ...t, teks: keTemplat(baru, kam) }; const baris = isiTemplat(t.teks, kam).split("\n"); baris[Number(item.slice(1))] = baru; return { ...t, teks: keTemplat(baris.join("\n"), kam) }; }) }), di);
    }
    const asli = dok.d.asli.get(k) ?? "", a = keTemplat(asli, kam);
    const bersih = (x: Kustom): Kustom => ({ ...x, ubah: Object.fromEntries(Object.entries(x.ubah ?? {}).filter(([kk, u]) => kk !== k && !(u.a === a && a.length >= 12))) });
    simpanSiklus("Ubah isi dokumen", (s) => {
      const tpl = bersih(s.tpl?.[def!.id] ?? {}), dk = bersih(s.dok?.[kunci] ?? {}) as IsianDokumen, asal = s.dok?.[kunci] ?? {};
      if (baru !== asli) (lingkup === "tpl" ? tpl : dk).ubah![k] = { t: keTemplat(baru, kam), a };
      return { ...s, tpl: { ...s.tpl, [def!.id]: lingkup === "tpl" || baru === asli ? tpl : s.tpl?.[def!.id] ?? {} }, dok: { ...s.dok, [kunci]: { ...asal, ubah: dk.ubah } } };
    });
  };
  const elemen = () => (aktif ? paper.current?.querySelector<HTMLElement>(`[data-k="${CSS.escape(aktif)}"]`) ?? null : null);
  const baca = (el: HTMLElement) => el.innerText.replace(/\u00a0/g, " ").replace(/\n+$/, "");
  const lepas = (ev: FocusEvent<HTMLElement>) => { const t = ev.target as HTMLElement, k = t.dataset.k; if (ubah && k && !t.classList.contains("dk-sembunyi")) { const lanjut = (ev.relatedTarget as HTMLElement | null)?.dataset?.k; if (lanjut) fokusNanti.current = lanjut; simpanTeks(k, baca(t)); } };
  const blokAktif = aktif ? (aktif.startsWith("x:") ? aktif.split(":").slice(0, 2).join(":") : aktif.split(":")[0]) : null;
  const selesaikan = () => { const el = elemen(); if (el && aktif && !el.classList.contains("dk-sembunyi")) simpanTeks(aktif, baca(el)); };
  const sembunyikan = () => { if (!blokAktif) return; selesaikan(); kustom("Sembunyikan bagian", (x) => ({ ...x, sembunyi: [...new Set([...(x.sembunyi ?? []), blokAktif])] })); setAktif(null); };
  const tampilkan = (k: string) => { if (!def) return; simpanSiklus("Tampilkan bagian", (s) => { const buang = (x: Kustom) => ({ ...x, sembunyi: x.sembunyi?.filter((y) => y !== k) }); return { ...s, tpl: { ...s.tpl, [def.id]: buang(s.tpl?.[def.id] ?? {}) }, dok: { ...s.dok, [kunci]: buang(s.dok?.[kunci] ?? {}) as IsianDokumen } }; }); };
  const tambah = (jenis: "p" | "sub" | "daftar") => {
    if (!dok) return;
    selesaikan();
    const id = acak(), induk = blokAktif ?? [...dok.d.blok].reverse().find((b) => b.t !== "ttd")?.k ?? "judul0";
    const setelah = induk.startsWith("x:") ? [...(templat.tambah ?? []), ...(isian.tambah ?? [])].find((t) => t.id === induk.slice(2))?.setelah ?? "judul0" : induk;
    fokusNanti.current = jenis === "daftar" ? `x:${id}:i0` : `x:${id}`;
    kustom("Tambah bagian dokumen", (x) => ({ ...x, tambah: [...(x.tambah ?? []), { id, setelah, jenis, teks: jenis === "sub" ? "Subjudul baru" : jenis === "daftar" ? "Butir pertama\nButir kedua" : "Tulis paragraf di sini." }] }));
  };
  const asliKan = () => { if (!aktif || !def) return; simpanSiklus("Kembalikan teks bawaan", (s) => { const buang = (x: Kustom) => ({ ...x, ubah: Object.fromEntries(Object.entries(x.ubah ?? {}).filter(([k]) => k !== aktif)) }); return { ...s, tpl: { ...s.tpl, [def.id]: buang(s.tpl?.[def.id] ?? {}) }, dok: { ...s.dok, [kunci]: buang(s.dok?.[kunci] ?? {}) as IsianDokumen } }; }); };
  const hapusTambahan = () => { if (!blokAktif?.startsWith("x:")) return; const id = blokAktif.slice(2); kustom("Hapus bagian tambahan", (x) => ({ ...x, tambah: x.tambah?.filter((t) => t.id !== id) }), (templat.tambah ?? []).some((t) => t.id === id) ? "tpl" : "dok"); setAktif(null); };
  const sisipkan = (v: string) => { const el = elemen(); if (!el) return toast("Klik dulu pada teks yang akan disisipi"); el.focus(); document.execCommand("insertText", false, v); };
  const resetSemua = () => openDialog({ title: "Kembalikan ke bawaan", message: `Semua ubahan isi pada "${e.judul}"${templat.ubah || templat.sembunyi || templat.tambah ? ", termasuk ubahan untuk semua dokumen sejenis," : ""} akan dibuang. Ctrl+Z mengembalikannya.`, okLabel: "Kembalikan", danger: true, onOk: () => { if (!def) return; simpanSiklus("Kembalikan dokumen ke bawaan", (s) => { const { ubah: _u, sembunyi: _s, tambah: _t, ...sisa } = s.dok?.[kunci] ?? {}; void _u; void _s; void _t; const tpl = { ...s.tpl }; delete tpl[def.id]; return { ...s, tpl, dok: { ...s.dok, [kunci]: sisa } }; }); } });
  const selesaiBasi = (k: string, pakai: boolean) => {
    if (!dok || !def) return;
    const kam = kamusData(p), a = keTemplat(dok.d.asli.get(k) ?? "", kam);
    simpanSiklus(pakai ? "Pakai ubahan lama" : "Buang ubahan lama", (s) => { const olah = (x: Kustom): Kustom => { if (!x.ubah?.[k]) return x; const u = { ...x.ubah }; if (pakai && dok.d.asli.has(k)) u[k] = { ...u[k], a }; else delete u[k]; return { ...x, ubah: u }; }; return { ...s, tpl: { ...s.tpl, [def.id]: olah(s.tpl?.[def.id] ?? {}) }, dok: { ...s.dok, [kunci]: olah(s.dok?.[kunci] ?? {}) as IsianDokumen } }; });
  };

  const i = KATALOG.indexOf(e), ke = (d: number) => { const t = KATALOG[i + d]; if (t) { setUbah(false); bukaDokumen(t.id); } };
  const jilid = () => { const d0 = DOK.get(e.id); if (!d0) return; const ds = DOKUMEN.filter((d) => d.fase === d0.fase && !!d.lanskap === !!d0.lanskap); const jadi = ds.map((d) => buatDokumen(p, d, d.pilihan?.(p)[0]?.[0] ?? "")); void muatFoto(jadi.flatMap((x) => x.blok.flatMap((b) => (b.t === "foto" ? b.foto.map((f) => f.id) : [])))).then(() => cetakHtml(halamanHtml(p, jadi, kertas, false, urlFoto))); toast(`${ds.length} dokumen tahap ${d0.fase} disiapkan untuk dicetak`); };
  const lain: MenuItem[] = [
    ...(laporan ? [{ label: "Susun satu workbook Excel atau jilid buku", icon: FileSpreadsheet, run: () => runCmd("open:doc.exportStudio") }] : [{ label: `Cetak semua dokumen ${DOK.get(e.id)?.fase.toLowerCase()}`, icon: Printer, run: jilid }]),
    { sep: true }, { label: "Kembalikan isi ke bawaan…", icon: RotateCcw, run: resetSemua },
  ];
  const tersembunyi = dok?.d.blok.filter((b) => b.sembunyi) ?? [], inputLap = ["10", "11"].includes(nomorLap) ? <AlatSmkkInputs /> : nomorLap === "34" ? <HarianInputs /> : nomorLap === "39" || nomorLap === "40" ? <AdendumInputs /> : null;
  const adaUbahan = !!(isian.ubah || isian.tambah || isian.sembunyi || templat.ubah || templat.tambah || templat.sembunyi);

  return (
    <div className="pan sk">
      <header className="sk-dbar">
        <button className="btn" onClick={() => bukaDokumen("")}><ArrowLeft /> Semua dokumen</button>
        <div className="sk-dj"><h1>{e.judul}</h1><p>{NAMA_KATEGORI.get(e.kat)} · {PERAN[e.penyusun].nama}{adaUbahan ? " · sudah diubah" : ""}</p></div>
        <span className="sk-geser"><button className="xbtn" aria-label="Dokumen sebelumnya" title="Dokumen sebelumnya" disabled={i <= 0} onClick={() => ke(-1)}><ChevronLeft /></button><button className="xbtn" aria-label="Dokumen berikutnya" title="Dokumen berikutnya" disabled={i >= KATALOG.length - 1} onClick={() => ke(1)}><ChevronRight /></button></span>
        <button className={cls("btn", ubah && "primary")} aria-pressed={ubah} onClick={() => { setUbah(!ubah); setAktif(null); if (!ubah) setAtur(true); }}><PencilLine /> {ubah ? "Selesai mengubah" : "Ubah isi"}</button>
        <button className="btn" aria-pressed={atur} onClick={() => setAtur(!atur)}>Pengaturan</button>
        {laporan ? <button className="btn" onClick={excel}><FileSpreadsheet /> Excel</button> : null}
        <button className="btn" onClick={word}><FileText /> Word</button>
        <button className="btn primary" onClick={cetak}><Printer /> Cetak / PDF</button>
        <button className="btn ikon" aria-label="Tindakan lain" title="Tindakan lain" onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); openMenu({ x: r.right - 280, y: r.bottom + 2 }, lain); }}><Ellipsis /></button>
      </header>
      <div className={cls("sk-disi", atur && "atur")}>
        <div className="sk-pratinjau" ref={wadah}>
          <style>{DOK_CSS}</style>
          {isiData && inputLap && <div className="sk-isidata">{inputLap}</div>}
          {siap?.exportBlocked && <div className="notice bad" role="alert"><b>Belum dapat dicetak.</b> {terbaca(p, siap.blockers.slice(0, 3).join("; "))}{siap.blockers.length > 3 ? `; dan ${siap.blockers.length - 3} hal lain` : ""}</div>}
          {dok ? <article ref={paper} className={cls("dk sk-kertas", !dok.d.tegak && "lanskap", kertas === "F4" && "f4", dok.d.kertas === "A3" && "a3", ubah && "ubah")} style={{ zoom: z }} onFocus={(ev) => { const k = (ev.target as HTMLElement).dataset.k; if (ubah && k) setAktif(k); }} onBlur={lepas} onClick={(ev) => { const t = (ev.target as HTMLElement).closest<HTMLElement>(".dk-sembunyi"); if (t?.dataset.k) setAktif(t.dataset.k); }} dangerouslySetInnerHTML={{ __html: dok.html }} />
            : <Empty icon={FileText} title="Dokumen tidak dapat dibuat">Periksa data sumbernya.</Empty>}
          <div className="sk-zoom" role="group" aria-label="Perbesaran"><button aria-label="Perkecil" onClick={() => setZoom(Math.max(0.3, Math.round((z - 0.1) * 10) / 10))}><Minus /></button><span>{Math.round(z * 100)}%</span><button aria-label="Perbesar" onClick={() => setZoom(Math.min(2, Math.round((z + 0.1) * 10) / 10))}><Plus /></button><button aria-pressed={!zoom} title="Pas lebar" onClick={() => setZoom(0)}><Scan /> Pas lebar</button></div>
        </div>
        {atur && <aside className="sk-atur" aria-label="Pengaturan dokumen">
          {ubah ? <>
            <section className="pertama"><h2>Ubah isi</h2><p className="muted">Klik teks mana saja di kertas lalu ketik. Nama, nomor, nilai dan tanggal dari data tetap ikut diperbarui.</p>
              <div className="seg penuh" role="group" aria-label="Berlaku untuk">{([["dok", "Dokumen ini"], ["tpl", "Semua sejenis"]] as const).map(([k, t]) => <button key={k} className={cls(lingkup === k && "on")} aria-pressed={lingkup === k} onMouseDown={(x) => x.preventDefault()} onClick={() => setLingkup(k)}>{t}</button>)}</div></section>
            <section><h2>Bagian terpilih</h2>
              {blokAktif ? <div className="sk-tombol" onMouseDown={(x) => x.preventDefault()}>
                <button className="btn sm" onClick={() => tambah("p")}><Plus /> Paragraf</button><button className="btn sm" onClick={() => tambah("sub")}><Plus /> Subjudul</button><button className="btn sm" onClick={() => tambah("daftar")}><Plus /> Daftar</button>
                {tersembunyi.some((b) => b.k === blokAktif) ? <button className="btn sm" onClick={() => tampilkan(blokAktif)}>Tampilkan lagi</button> : <button className="btn sm" onClick={sembunyikan}>Sembunyikan</button>}
                {blokAktif.startsWith("x:") ? <button className="btn sm" onClick={hapusTambahan}>Hapus tambahan</button> : <button className="btn sm" onClick={asliKan}><RotateCcw /> Teks bawaan</button>}
              </div> : <><p className="muted">Belum ada. Klik satu teks di kertas.</p><div className="sk-tombol"><button className="btn sm" onClick={() => tambah("p")}><Plus /> Tambah paragraf</button></div></>}
            </section>
            <details className="sk-data"><summary>Sisipkan data ke teks</summary><div>{kamusData(p).urut.map(([k, v]) => <button key={k} title={v} onMouseDown={(x) => x.preventDefault()} onClick={() => sisipkan(v)}><b>{LABEL_DATA[k] ?? k}</b><span>{v}</span></button>)}</div></details>
            <section><h2>Logo kop</h2>{(["ppk", "perencana", "pengawas", "kontraktor"] as Peran[]).map((x) => <div key={x} className="sk-logo"><span>{PERAN[x].pendek}</span>{p.siklus?.logo?.[x] ? <>
              {/* eslint-disable-next-line @next/next/no-img-element -- logo tersimpan sebagai data URL */}
              <img src={p.siklus.logo[x]} alt={`Logo ${PERAN[x].nama}`} /><button className="btn sm" onClick={() => simpanSiklus(`Hapus logo ${PERAN[x].pendek}`, (s) => { const logo = { ...s.logo }; delete logo[x]; return { ...s, logo }; })}>Hapus</button></> : <label className="btn sm"><ImagePlus /> Unggah<input type="file" accept="image/png,image/jpeg" hidden onChange={(ev) => { const f = ev.target.files?.[0]; if (f) pasangLogo(x, f); ev.target.value = ""; }} /></label>}</div>)}</section>
            {tersembunyi.length > 0 && <section><h2>Disembunyikan</h2>{tersembunyi.map((b) => <div key={b.k} className="sk-logo"><span className="potong">{untaian(b).map((u) => u.s).join(" ") || b.t}</span><button className="btn sm" onClick={() => tampilkan(b.k)}>Tampilkan</button></div>)}</section>}
            {adaUbahan && <button className="btn" onClick={resetSemua}><RotateCcw /> Kembalikan ke bawaan</button>}
          </> : <>
            {opsi.length > 0 && <label className="sk-field"><span>Data yang dicetak</span><select className="sk-in" value={kini} onChange={(x) => setPil(x.target.value)}>{opsi.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>}
            <label className="sk-field"><span>Nomor dokumen</span><Isian key={`${kunci}n`} k={{ jenis: "teks", label: "Nomor dokumen" }} v={isian.no} onSimpan={(v: Nilai) => kustom("Ubah nomor dokumen", (x) => ({ ...x, no: String(v) || undefined }) as Kustom, "dok")} /></label>
            <label className="sk-field"><span>Tanggal dokumen</span><Isian key={`${kunci}t`} k={{ jenis: "tanggal", label: "Tanggal dokumen" }} v={isian.tgl} onSimpan={(v: Nilai) => kustom("Ubah tanggal dokumen", (x) => ({ ...x, tgl: String(v) || undefined }) as Kustom, "dok")} /></label>
            <label className="sk-field"><span>Catatan tambahan</span><Isian key={`${kunci}c`} k={{ jenis: "panjang", label: "Catatan tambahan" }} baris={3} v={isian.catatan} onSimpan={(v: Nilai) => kustom("Ubah catatan", (x) => ({ ...x, catatan: String(v) || undefined }) as Kustom, "dok")} /></label>
            {dok?.d.kertas !== "A3" && <label className="sk-field"><span>Ukuran kertas</span><select className="sk-in" value={kertas} onChange={(x) => setKertas(x.target.value as "A4" | "F4")}><option value="A4">A4</option><option value="F4">F4 (folio)</option></select></label>}
            {(nomorLap === "08" || nomorLap === "09") && <LapPengaturan />}
          </>}
          {dok && dok.d.basi.length > 0 && <section><h2>Perlu ditinjau</h2><p className="muted">Data sumber berubah, jadi ubahan berikut belum dipakai.</p>{dok.d.basi.map((k) => <div key={k} className="sk-basi"><span>{isiTemplat((isian.ubah?.[k] ?? templat.ubah?.[k])?.t ?? "", kamusData(p)).slice(0, 90)}</span><div>{dok.d.asli.has(k) && <button className="btn sm" onClick={() => selesaiBasi(k, true)}>Pakai</button>}<button className="btn sm" onClick={() => selesaiBasi(k, false)}>Buang</button></div></div>)}</section>}
          {!ubah && <section><h2>Kelengkapan data</h2>{dok?.d.kurang.length ? <ul className="sk-kurang">{dok.d.kurang.slice(0, 8).map((k) => <li key={k}>{k === "Nomor dokumen" ? "Nomor dokumen belum diisi" : terbaca(p, k)}</li>)}{dok.d.kurang.length > 8 && <li>dan {dok.d.kurang.length - 8} hal lain</li>}</ul> : <p className="sk-lengkap">Semua data yang dibutuhkan sudah terisi.</p>}
            <div className="acts"><button className="btn sm" onClick={() => bukaKerja("doc.paket", "@paket")}>Data paket</button>{DOK.get(e.id)?.reg && <button className="btn sm" onClick={() => bukaRegister(DOK.get(e.id)!.reg!)}>Tabel sumber</button>}{inputLap && <button className="btn sm" aria-pressed={isiData} onClick={() => setIsiData(!isiData)}>{isiData ? "Tutup isian" : "Isi data laporan"}</button>}{(nomorLap === "28" || nomorLap === "29") && <button className="btn sm" onClick={() => runCmd("open:doc.jadwal")}>Buka jadwal</button>}</div></section>}
        </aside>}
      </div>
    </div>
  );
}
