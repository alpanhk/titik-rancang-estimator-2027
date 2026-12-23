"use client";
// Grid register: isi langsung seperti Excel, tempel banyak baris, cari, dan formulir untuk teks panjang.
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { ChevronDown, ClipboardList, Copy, FileSpreadsheet, FileText, ImagePlus, PanelRight, Plus, Search, Trash2, X } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt } from "@/core/format";
import { parseNumeric } from "@/domain/formula";
import { DOKUMEN } from "@/domain/siklus/dokumen";
import { angka, nilaiKolom, nomorBerikut, POLA_FOTO, teks, tglSah, type Baris, type Kolom, type Nilai, type Register } from "@/domain/siklus/model";
import { downloadXlsx } from "@/panels/pro/ui";
import { openDialog, openMenu, toast } from "@/state/app";
import { daftarId, muatFoto, unggahFoto, urlFoto, useFoto } from "@/state/foto";
import { useProject } from "@/state/project";
import { bukaDokumen, Cap, idBaru, lembarRegister, nada, ubahRegister } from "./umum";

const BLN3 = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
export const tglPendek = (s: string) => (s ? `${+s.slice(8)} ${BLN3[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : "");
export function tampil(k: Kolom, v: Nilai): string {
  if (v === "") return "";
  if (k.jenis === "foto") return `${daftarId(v).length} foto`;
  if (k.jenis === "tanggal") return tglPendek(String(v));
  if (typeof v !== "number") return String(v);
  return k.jenis === "uang" ? fmt(Math.round(v), 0) : fmt(v, Number.isInteger(v) ? 0 : 2);
}
/** Ubah teks ketikan/tempelan menjadi nilai kolom; pesan galat bila tidak sah. */
export function urai(k: Pick<Kolom, "jenis" | "opsi" | "min" | "max" | "label">, raw: string): { v: Nilai } | { galat: string } {
  const s = raw.trim();
  if (!s) return { v: "" };
  if (k.jenis === "teks" || k.jenis === "panjang") return { v: s };
  if (k.jenis === "foto") return POLA_FOTO.test(s) ? { v: s } : { galat: "Foto ditambahkan lewat tombol Tambah foto di formulir baris" };
  if (k.jenis === "pilih") { const o = k.opsi?.find((x) => x.toLowerCase() === s.toLowerCase()); return o ? { v: o } : { galat: `${k.label}: pilih ${k.opsi?.join(", ")}` }; }
  if (k.jenis === "tanggal") {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s), iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
    let ok = false; try { ok = tglSah(iso); } catch { ok = false; }
    return ok ? { v: iso } : { galat: `${k.label}: tulis tanggal sebagai hh/bb/tttt` };
  }
  const r = parseNumeric(s.replace(/^rp\.?\s*/i, "").replace(/%$/, ""));
  if (!r.ok || r.value === null) return { galat: `${k.label}: "${s}" bukan angka` };
  if ((k.min !== undefined && r.value < k.min) || (k.max !== undefined && r.value > k.max)) return { galat: `${k.label}: isi antara ${k.min ?? "−∞"} dan ${k.max ?? "∞"}` };
  return { v: r.value };
}
const isian = (k: Pick<Kolom, "jenis">, v: Nilai | undefined): string => (v === undefined || v === "" ? "" : typeof v !== "number" ? v : k.jenis === "uang" && Number.isInteger(v) ? fmt(v, 0) : String(v).replace(".", ","));

export function Isian({ k, v, onSimpan, id, auto, baris = 3, onTombol }: { k: Pick<Kolom, "jenis" | "opsi" | "min" | "max" | "label">; v: Nilai | undefined; onSimpan: (v: Nilai) => void; id?: string; auto?: boolean; baris?: number; onTombol?: (e: KeyboardEvent, simpan: () => boolean) => void }) {
  const [d, setD] = useState<string | null>(null), nilai = d ?? isian(k, v), hasil = d === null ? null : urai(k, d), salah = !!hasil && "galat" in hasil;
  const simpan = (): boolean => { if (d === null) return true; const r = urai(k, d); if ("galat" in r) { toast(r.galat); return false; } setD(null); if (r.v !== (v ?? "")) onSimpan(r.v); return true; };
  const umum = { id, autoFocus: auto, "aria-label": k.label, "aria-invalid": salah || undefined, className: cls("sk-in", salah && "salah"), value: nilai, onKeyDown: (e: KeyboardEvent) => { if (e.key === "Escape") setD(null); onTombol?.(e, simpan); }, onBlur: () => { if (!simpan()) setD(null); } };
  if (k.jenis === "pilih") return <select {...umum} onBlur={undefined} onChange={(e) => { setD(null); onSimpan(e.target.value); }}><option value="" />{k.opsi?.map((o) => <option key={o}>{o}</option>)}</select>;
  if (k.jenis === "panjang") return <textarea {...umum} rows={baris} onChange={(e) => setD(e.target.value)} />;
  if (k.jenis === "tanggal") return <input {...umum} type="date" onChange={(e) => setD(e.target.value)} />;
  return <input {...umum} inputMode={k.jenis === "teks" ? undefined : "decimal"} onChange={(e) => setD(e.target.value)} />;
}

const Mini = ({ id }: { id: string }) => {
  const url = urlFoto(id);
  // eslint-disable-next-line @next/next/no-img-element -- foto berupa data URL
  return url ? <img src={url} alt="" /> : <i />;
};

/** Foto pada satu baris: unggah, lihat, dan lepas. */
function FotoBaris({ v, onSimpan }: { v: Nilai | undefined; onSimpan: (v: Nilai) => void }) {
  const p = useProject(), ids = daftarId(v), [sibuk, setSibuk] = useState(false);
  useFoto();
  useEffect(() => { void muatFoto(daftarId(v)); }, [v]);
  return (
    <div className="sk-foto">
      {ids.map((id) => <figure key={id}>
        {/* eslint-disable-next-line @next/next/no-img-element -- foto berupa data URL */}
        {urlFoto(id) ? <img src={urlFoto(id)} alt="Foto dokumentasi" /> : <span>memuat…</span>}
        <button type="button" aria-label="Lepas foto" title="Lepas foto dari baris ini" onClick={() => onSimpan(ids.filter((x) => x !== id).join(","))}><X /></button></figure>)}
      <label className="btn sm"><ImagePlus /> {sibuk ? "Mengunggah…" : "Tambah foto"}<input type="file" accept="image/*" multiple hidden disabled={sibuk} onChange={async (e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (!p || !f.length) return; setSibuk(true); const baru = await unggahFoto(p.id, f); setSibuk(false); if (baru.length) onSimpan([...ids, ...baru].slice(0, 20).join(",")); }} /></label>
    </div>
  );
}

export function GridRegister({ def }: { def: Register }) {
  const p = useProject(), semua = useMemo(() => p?.siklus?.reg[def.id] ?? [], [p, def.id]);
  useFoto();
  const fotoIds = useMemo(() => semua.flatMap((r) => daftarId(r.foto)).slice(0, 60), [semua]);
  useEffect(() => { if (fotoIds.length) void muatFoto(fotoIds); }, [fotoIds]);
  const [cari, setCari] = useState(""), [sel, setSel] = useState<{ id: string; k: number } | null>(null), [edit, setEdit] = useState(false), [form, setForm] = useState<string | null>(null), wadah = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => { const q = cari.trim().toLowerCase(); return q ? semua.filter((r) => def.kolom.some((k) => tampil(k, nilaiKolom(k, r)).toLowerCase().includes(q))) : semua; }, [semua, cari, def]);
  const dok = DOKUMEN.filter((d) => d.reg === def.id), dokBaris = dok.find((d) => d.pilihan && d.reg === def.id && !["mingguan", "bulanan", "ba_progres"].includes(d.id)), buka = semua.find((r) => r.id === form), jumlah = def.kolom.some((k) => k.jumlah);
  const isi = (id: string, k: string, v: Nilai) => ubahRegister(def.id, `Ubah ${def.judul}`, (l) => l.map((r) => { if (r.id !== id) return r; const n = { ...r, [k]: v }; if (v === "") delete n[k]; return n; }));
  const tambah = () => { const id = idBaru(def.id), awal: Baris = { id, ...(def.nomor ? { no: nomorBerikut(def, semua) } : {}) }; if (ubahRegister(def.id, `Tambah ${def.judul}`, (l) => [...l, awal])) { setCari(""); setForm(id); setSel({ id, k: 0 }); } };
  const hapus = (r: Baris) => openDialog({ title: "Hapus baris", message: `Hapus "${teks(r.no) || tampil(def.kolom[0], nilaiKolom(def.kolom[0], r)) || "baris ini"}" dari ${def.judul}? Ctrl+Z mengembalikannya.`, okLabel: "Hapus", danger: true, onOk: () => { ubahRegister(def.id, `Hapus baris ${def.judul}`, (l) => l.filter((x) => x.id !== r.id)); setForm(null); } });
  const salin = (r: Baris) => { const id = idBaru(def.id); if (ubahRegister(def.id, `Salin baris ${def.judul}`, (l) => { const i = l.findIndex((x) => x.id === r.id); return [...l.slice(0, i + 1), { ...r, id, ...(def.nomor ? { no: nomorBerikut(def, l) } : {}) }, ...l.slice(i + 1)]; })) setForm(id); };
  const fokus = () => requestAnimationFrame(() => wadah.current?.focus({ preventScroll: true }));
  const pindah = (dr: number, dk: number) => { if (!sel || !rows.length) return; const i = rows.findIndex((r) => r.id === sel.id), n = rows[Math.max(0, Math.min(rows.length - 1, i + dr))], k = Math.max(0, Math.min(def.kolom.length - 1, sel.k + dk)); setSel({ id: n.id, k }); requestAnimationFrame(() => wadah.current?.querySelector(".sk-sel")?.scrollIntoView({ block: "nearest", inline: "nearest" })); };
  const tombol = (e: KeyboardEvent) => {
    if (edit || !sel || (e.target as HTMLElement).closest("input,textarea,select,button")) return;
    const g: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }, kol = def.kolom[sel.k];
    if (e.key in g && !e.altKey && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); pindah(...g[e.key]); }
    else if (e.key === "Tab") { e.preventDefault(); pindah(0, e.shiftKey ? -1 : 1); }
    else if ((e.key === "Enter" || e.key === "F2") && !kol.hitung) { e.preventDefault(); e.stopPropagation(); if (kol.jenis === "foto") setForm(sel.id); else setEdit(true); }
    else if (e.key === "Delete" && !e.ctrlKey && !kol.hitung) { e.preventDefault(); e.stopPropagation(); isi(sel.id, kol.k, ""); }
  };
  const tempel = (e: ClipboardEvent) => {
    if (edit || (e.target as HTMLElement).closest("input,textarea,select")) return;
    const t = e.clipboardData.getData("text/plain"); if (!t.trim()) return;
    e.preventDefault(); e.stopPropagation();
    const g = t.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((x) => x.split("\t")), kol0 = sel?.k ?? 0, mulai = sel ? semua.findIndex((r) => r.id === sel.id) : semua.length;
    let tolak = 0, masuk = 0;
    ubahRegister(def.id, `Tempel ${g.length} baris ke ${def.judul}`, (l) => {
      const out = l.map((r) => ({ ...r })), pos = cari ? rows.map((r) => out.findIndex((x) => x.id === r.id)).slice(Math.max(0, rows.findIndex((r) => r.id === sel?.id))) : null;
      g.forEach((sels, i) => {
        let at = pos ? pos[i] ?? out.length : mulai + i;
        if (at >= out.length) { out.push({ id: idBaru(def.id), ...(def.nomor && kol0 > 0 ? { no: nomorBerikut(def, out) } : {}) }); at = out.length - 1; }
        sels.forEach((s, j) => { const k = def.kolom[kol0 + j]; if (!k || k.hitung) return; const r = urai(k, s); if ("galat" in r) tolak++; else { if (r.v === "") delete out[at][k.k]; else out[at][k.k] = r.v; masuk++; } });
      });
      return out;
    });
    toast(tolak ? `${masuk} sel ditempel, ${tolak} sel ditolak karena jenis datanya tidak cocok` : `${masuk} sel ditempel`);
  };
  return (
    <div className="sk-kerja">
      <div className="ptool sk-alat">
        <button className="btn sm primary" onClick={tambah}><Plus /> Tambah</button>
        <label className="sk-cari"><Search /><input value={cari} onChange={(e) => setCari(e.target.value)} placeholder="Cari di tabel ini" aria-label={`Cari di ${def.judul}`} />{cari && <button aria-label="Hapus pencarian" onClick={() => setCari("")}><X /></button>}</label>
        <span className="muted">{cari ? `${rows.length} dari ${semua.length}` : semua.length} baris</span><span className="grow" />
        {dok.length > 0 && <button className="btn sm" onClick={(e) => { const baris = (d: (typeof dok)[number]) => (d === dokBaris && sel ? sel.id : ""); if (dok.length === 1) return bukaDokumen(dok[0].id, baris(dok[0])); const r = e.currentTarget.getBoundingClientRect(); openMenu({ x: r.left, y: r.bottom + 2 }, dok.map((d) => ({ label: d.judul, icon: FileText, run: () => bukaDokumen(d.id, baris(d)) }))); }}><FileText /> Dokumen{dok.length > 1 && <ChevronDown />}</button>}
        <button className="btn sm" disabled={!semua.length} onClick={() => downloadXlsx(`${def.judul} - ${p?.info.name ?? ""}`, [lembarRegister(def, rows)])}><FileSpreadsheet /> Excel</button>
      </div>
      <div className="sk-dua">
        <div className="sk-gulir" ref={wadah} tabIndex={0} role="grid" aria-label={def.judul} onKeyDown={tombol} onPaste={tempel} onFocus={() => { if (!sel && rows[0]) setSel({ id: rows[0].id, k: 0 }); }}>
          {semua.length === 0 ? <div className="empty"><ClipboardList className="empty-ico" /><div className="empty-t">Belum ada data</div><div className="empty-b"><span>{def.ket}. Tambah satu per satu, atau salin baris dari Excel lalu tempel di sini dengan Ctrl+V.</span><button className="btn primary" onClick={tambah}><Plus /> Tambah baris pertama</button></div></div> :
            <table className="tbl sk-grid"><colgroup><col style={{ width: 40 }} />{def.kolom.map((k) => <col key={k.k} style={{ width: k.w }} />)}</colgroup>
              <thead><tr><th className="num">No</th>{def.kolom.map((k) => <th key={k.k} className={cls((k.jenis === "uang" || k.jenis === "angka" || k.jenis === "persen") && "num")} title={k.hitung ? "Dihitung otomatis" : undefined}>{k.label}</th>)}</tr></thead>
              <tbody>{rows.map((r, i) => <tr key={r.id} className={cls(form === r.id && "sel")}>
                <td className="num"><button className="sk-no" title="Buka formulir baris ini" onClick={() => { setForm(form === r.id ? null : r.id); setSel({ id: r.id, k: sel?.k ?? 0 }); }}>{i + 1}</button></td>
                {def.kolom.map((k, j) => { const v = nilaiKolom(k, r), on = sel?.id === r.id && sel.k === j, num = k.jenis === "uang" || k.jenis === "angka" || k.jenis === "persen", s = tampil(k, v);
                  return <td key={k.k} role="gridcell" aria-selected={on} className={cls(num && "num", on && "sk-sel", k.hitung && "sk-hitung", k.jenis === "panjang" && "sk-panjang")} onMouseDown={() => { if (!on) { setEdit(false); setSel({ id: r.id, k: j }); } }} onDoubleClick={() => { if (k.jenis === "foto") setForm(r.id); else if (!k.hitung) setEdit(true); }}>
                    {on && edit && !k.hitung ? <Isian k={k} v={r[k.k]} auto baris={4} onSimpan={(x) => { isi(r.id, k.k, x); if (k.jenis === "pilih") { setEdit(false); fokus(); } }} onTombol={(e, simpan) => { e.stopPropagation(); if (e.key === "Escape") { setEdit(false); fokus(); } else if ((e.key === "Enter" && !(k.jenis === "panjang" && e.shiftKey)) || e.key === "Tab") { e.preventDefault(); if (simpan()) { setEdit(false); fokus(); if (e.key === "Tab") pindah(0, e.shiftKey ? -1 : 1); else pindah(1, 0); } } }} />
                      : k.jenis === "foto" ? <span className="sk-mini">{daftarId(v).slice(0, 3).map((id) => <Mini key={id} id={id} />)}<button type="button" className="sk-no" onClick={() => setForm(r.id)}>{s || "Tambah"}</button></span> : nada(s) && (k.jenis === "pilih" || k.hitung) ? <Cap v={s} /> : <span className="sk-isi" title={k.jenis === "panjang" ? s : undefined}>{s}</span>}</td>; })}
              </tr>)}</tbody>
              {jumlah && <tfoot><tr><td />{def.kolom.map((k, j) => <td key={k.k} className="num">{k.jumlah ? tampil(k, rows.reduce((n, r) => n + angka(nilaiKolom(k, r)), 0)) : j === 0 ? <span style={{ float: "left" }}>Jumlah</span> : ""}</td>)}</tr></tfoot>}
            </table>}
        </div>
        {buka && <aside className="sk-form" aria-label="Formulir baris">
          <header><PanelRight /><b>{teks(buka.no) || tampil(def.kolom[0], nilaiKolom(def.kolom[0], buka)) || "Baris baru"}</b><span className="grow" /><button className="xbtn" aria-label="Tutup formulir" onClick={() => setForm(null)}><X /></button></header>
          <div className="sk-form-isi" key={buka.id}>{def.kolom.map((k) => <div key={k.k} className="sk-field"><span>{k.label}{k.wajib && !teks(buka[k.k]) && <em> perlu diisi</em>}</span>{k.hitung ? <output>{tampil(k, nilaiKolom(k, buka)) || "–"}</output> : k.jenis === "foto" ? <FotoBaris v={buka[k.k]} onSimpan={(v) => isi(buka.id, k.k, v)} /> : <Isian k={k} v={buka[k.k]} onSimpan={(v) => isi(buka.id, k.k, v)} />}</div>)}</div>
          <footer>{dokBaris && <button className="btn sm" onClick={() => bukaDokumen(dokBaris.id, buka.id)}><FileText /> Dokumen</button>}<button className="btn sm" onClick={() => salin(buka)}><Copy /> Salin baris</button><span className="grow" /><button className="btn sm sk-hapus" onClick={() => hapus(buka)}><Trash2 /> Hapus</button></footer>
        </aside>}
      </div>
      <div className="sk-bantu">Klik dua kali atau tekan Enter untuk mengisi. Tempel beberapa baris dari Excel dengan Ctrl+V. Klik nomor baris untuk membuka formulir.</div>
    </div>
  );
}
