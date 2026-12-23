"use client";
// Panel AHSP Nasional (agen 3 · RAB-Langsung) untuk doc.database.
// Memakai kontrak T/domain/rabDb.ts (agen 1) dan T/domain/rabLink.ts (agen 2):
// daftar AHSP nasional, pemilih HSD per komponen, harga manual, pratinjau, dan
// satu transaksi "Tambah ke RAB". HSD yang sudah terpakai dapat diubah harganya
// lewat pratinjau dampak lalu satu mutate priceOv (undo), dengan snapshot/pin dilindungi.
import { useEffect, useMemo, useState } from "react";
import {
  ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Info,
  Lock, Plus, RefreshCw, Search, TriangleAlert, X,
} from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, parseNum, rp } from "@/core/format";
import { ahspCalc, compute, ohpPct } from "@/domain/compute";
import type { Project, WorkItem } from "@/domain/types";
import { muatPustaka, type Analisis, type Dasar, type Pustaka } from "@/domain/rabDb";
import { indeks, pratinjau, terapkan, type Baris } from "@/domain/rabLink";
import { mutate, newItemId, revisionBlockStore, useProject } from "@/state/project";
import { openPanel } from "@/state/layout";
import { selectItem, usePUi, useSel } from "@/state/ui";
import { toast } from "@/state/app";
import type { PanelProps } from "./common";
import "./RabPustaka.css";

type Pratinjau = ReturnType<typeof pratinjau>;
type Indeks = ReturnType<typeof indeks>;
type Pilihan = { id?: string; harga?: number };
type PetaPilihan = Record<string, Record<number, Pilihan>>;

export const AHSP_PAGE = 40;
export const HSD_PAGE = 8;
const KOSONG: Record<number, Pilihan> = {};

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" && e.trim() ? e : "Kesalahan tidak diketahui");

export function normalisasi(teks: string): string {
  return teks.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

export function cocokAhsp(a: Analisis, q: string): boolean {
  const n = normalisasi(q);
  if (!n) return true;
  return [a.kode, a.uraian, a.bidang, a.id].some((x) => normalisasi(x).includes(n));
}

export function saringAhsp(list: Analisis[], q: string, bidang = "semua"): Analisis[] {
  return list.filter((a) => (bidang === "semua" || a.bidang === bidang) && cocokAhsp(a, q));
}

export function bidangAhsp(list: Analisis[]): string[] {
  return [...new Set(list.map((a) => a.bidang).filter(Boolean))].sort((a, b) => a.localeCompare(b, "id"));
}

/** Potongan halaman yang selalu sah: halaman di luar rentang dijepit, bukan kosong diam-diam. */
export function halaman<T>(list: T[], page: number, size: number): { rows: T[]; page: number; pages: number; total: number } {
  const pages = Math.max(1, Math.ceil(list.length / size));
  const pg = Math.min(Math.max(0, Math.floor(page) || 0), pages - 1);
  return { rows: list.slice(pg * size, (pg + 1) * size), page: pg, pages, total: list.length };
}

export function cocokDasar(d: Dasar, q: string): boolean {
  const n = normalisasi(q);
  if (!n) return true;
  return normalisasi(d.id).includes(n) || normalisasi(d.uraian).includes(n);
}

export function saringDasar(list: Dasar[], q: string): Dasar[] {
  return list.filter((d) => cocokDasar(d, q));
}

/** Semua HSD berjenis/satuan setara komponen; opsi mesin dipakai bila tersedia. */
export function opsiHsd(b: Baris, idx?: Pick<Indeks, "opsi"> | null): Dasar[] {
  if (b.opsi.length) return b.opsi;
  return idx ? idx.opsi(b.komponen) : [];
}

/** Volume pekerjaan wajib angka positif; teks kosong/tidak sah bukan 0. */
export function parseVolume(raw: string): number | null {
  const n = parseNum(raw);
  return n !== null && isFinite(n) && n > 0 ? n : null;
}

export function subtotalBaris(b: Baris): number | null {
  const k = b.komponen.koefisien;
  if (k === null || b.harga === undefined || !isFinite(b.harga)) return null;
  return k * b.harga;
}

export type StatusBaris = { tone: "ok" | "warn" | "err" | "info"; teks: string };

export function statusBaris(b: Baris): StatusBaris[] {
  const out: StatusBaris[] = [];
  if (b.masalah) out.push({ tone: "err", teks: b.masalah });
  if (b.harga === undefined) {
    if (b.min !== undefined || b.max !== undefined)
      out.push({ tone: "warn", teks: `Rentang ${fmt(b.min ?? 0, 0)}–${fmt(b.max ?? 0, 0)}: pilih harga` });
    else out.push({ tone: "warn", teks: "Harga belum tersedia" });
  } else if (b.min !== undefined && b.max !== undefined && b.min !== b.max) {
    out.push({ tone: "warn", teks: `Rentang ${fmt(b.min, 0)}–${fmt(b.max, 0)}: dipakai ${fmt(b.harga, 0)}` });
  }
  if (b.terpakai) out.push({ tone: "info", teks: "Dapat dipakai" });
  if (!out.length) out.push({ tone: "ok", teks: "Siap" });
  return out;
}

export function ringkasPratinjau(prev: Pratinjau | null): { berharga: number; tinjau: number; kosong: number; total: number; siap: boolean } {
  if (!prev) return { berharga: 0, tinjau: 0, kosong: 0, total: 0, siap: false };
  let berharga = 0;
  let tinjau = 0;
  let kosong = 0;
  let total = 0;
  for (const b of prev.baris) {
    const h = b.harga;
    if (h !== undefined && h > 0) {
      berharga++;
      total += (b.komponen.koefisien ?? 0) * h;
    } else kosong++;
    if (b.masalah || (b.min !== undefined && b.max !== undefined && b.min !== b.max) || h === undefined) tinjau++;
  }
  return { berharga, tinjau, kosong, total, siap: prev.siap };
}

/** Titik sisip pekerjaan baru: akhir bab aktif (leluhur grup terdekat) atau root RAB. */
export function targetSisip(items: WorkItem[], selId: string | null): { label: string; level: number; at: number } {
  const i = selId ? items.findIndex((x) => x.id === selId) : -1;
  if (i >= 0) {
    let g = i;
    if (items[i].type !== "group") {
      g = i - 1;
      while (g >= 0 && items[g].type !== "group") g--;
    }
    if (g >= 0) {
      let j = g + 1;
      while (j < items.length && items[j].level > items[g].level) j++;
      return { label: `Bab aktif: ${items[g].name || "(tanpa nama)"}`, level: items[g].level + 1, at: j };
    }
  }
  return { label: "Root RAB (akhir daftar)", level: 0, at: items.length };
}

export function sisipkanItem(
  pp: Project,
  selId: string | null,
  isi: { id: string; name: string; unit: string; ahsp: string; qty: number },
): Project {
  const t = targetSisip(pp.items, selId);
  const item: WorkItem = { id: isi.id, level: t.level, type: "item", name: isi.name, unit: isi.unit, ahsp: isi.ahsp, qty: isi.qty };
  return { ...pp, items: [...pp.items.slice(0, t.at), item, ...pp.items.slice(t.at)] };
}

/** Harga pada snapshot/pin tidak boleh ditimpa dari panel ini. */
export function perlindunganHarga(p: Project | null | undefined, key: string): string | null {
  if (!p?.snapshotProyek) return null;
  const pin = p.snapshotProyek.hargaEfektif.find((e) => e.resourceId === key);
  const detail = pin ? ` (termasuk ${key})` : "";
  return `Proyek terkunci snapshot harga${detail} · pin ${p.snapshotProyek.versiDatasetDipin} — buka pin sebelum mengubah harga`;
}

const jenisLabel = (j: string) => {
  const k = normalisasi(j);
  if (k === "tenaga" || k === "upah") return "Tenaga";
  if (k === "bahan") return "Bahan";
  if (k === "peralatan" || k === "alat") return "Peralatan";
  return j || "?";
};

const uang = (n: number | undefined) => (n === undefined ? "—" : `Rp ${rp(n)}`);

function IkonStatus({ tone }: { tone: StatusBaris["tone"] }) {
  return tone === "ok" ? <CircleCheck /> : tone === "err" ? <CircleAlert /> : tone === "warn" ? <TriangleAlert /> : <Info />;
}

export interface PakaiHsd {
  key: string;
  dasar: Dasar | null;
  harga?: number;
  min?: number;
  max?: number;
  manual: boolean;
  wilayah?: string;
  ahsp: string[];
  items: string[];
}

/** Wilayah tercatat pada key proyek `TRDB:<wilayah>:<Dasar.id>` (tanpa mengubah ID). */
export function wilayahDariKey(key: string): string | undefined {
  const bagian = key.split(":");
  return bagian[0] === "TRDB" && bagian.length > 2 && bagian[2] !== "manual" ? bagian[1] : undefined;
}

/**
 * HSD yang sudah terpakai proyek, diturunkan dari customResources/priceOv (bukan dari
 * pilihan sesi), sehingga tetap lengkap setelah muat ulang. Satu key proyek per HSD,
 * dipakai ulang semua AHSP terkait. Tidak menulis apa pun.
 */
export function hsdTerpakai(p: Project, idx: Indeks): PakaiHsd[] {
  const map = new Map<string, PakaiHsd>();
  const kodeDari = (key: string): string[] =>
    (p.customAhsp ?? []).filter((a) => (a.comps ?? []).some((c) => c[0] === key)).map((a) => a.code);
  const hargaEfektif = (key: string, kode: string[]): number | undefined => {
    if (p.priceOv?.[key] !== undefined) return p.priceOv[key];
    for (const k of kode) {
      const line = ahspCalc(k, ohpPct(p), p.priceOv, p)?.lines.find((l) => l.r.id === key);
      if (line) return line.effPrice;
    }
    return (p.customResources ?? []).find((r) => r.id === key)?.price;
  };
  const tambah = (key: string, dasar: Dasar | null, manual: boolean, wilayah?: string) => {
    if (map.has(key)) return;
    const ahsp = kodeDari(key);
    const items = p.items.filter((it) => it.type === "item" && it.ahsp && ahsp.includes(it.ahsp)).map((it) => it.id);
    map.set(key, { key, dasar, harga: hargaEfektif(key, ahsp), manual, wilayah, ahsp, items });
  };
  for (const r of p.customResources ?? []) {
    if (!r.id.startsWith("TRDB:")) continue;
    const bagian = r.id.split(":");
    if (bagian[2] === "manual") continue; // harga manual tanpa identitas HSD
    tambah(r.id, idx.dasarById(bagian.slice(2).join(":")) ?? null, p.priceOv?.[r.id] !== undefined, wilayahDariKey(r.id));
  }
  for (const key of Object.keys(p.priceOv ?? {})) {
    if (!key.startsWith("TRDB:") || map.has(key)) continue;
    const bagian = key.split(":");
    if (bagian[2] === "manual") continue;
    tambah(key, idx.dasarById(bagian.slice(2).join(":")) ?? null, true, wilayahDariKey(key));
  }
  return [...map.values()].sort((x, y) => (x.dasar?.uraian ?? x.key).localeCompare(y.dasar?.uraian ?? y.key, "id"));
}

// ---------------- Panel pembungkus: muat pustaka malas ----------------

export function RabPustaka(_: PanelProps) {
  const [db, setDb] = useState<Pustaka | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [coba, setCoba] = useState(0);

  useEffect(() => {
    let hidup = true;
    muatPustaka()
      .then((x) => {
        if (hidup) setDb(x);
      })
      .catch((e) => {
        if (hidup) setErr(errText(e));
      })
      .finally(() => {
        if (hidup) setBusy(false);
      });
    return () => {
      hidup = false;
    };
  }, [coba]);

  const cobaMuat = () => {
    setBusy(true);
    setErr(null);
    setCoba((n) => n + 1);
  };

  if (!db) {
    return (
      <div className="pan rnp" data-rabp="panel">
        <div className="rnp-empty">
          <b>AHSP Nasional</b>
          {err ? (
            <>
              <span className="chip err">Gagal memuat: {err}</span>
              <button className="btn sm" onClick={cobaMuat}>
                <RefreshCw /> Muat ulang
              </button>
            </>
          ) : (
            <span className="muted">{busy ? "Memuat pustaka AHSP & HSD nasional…" : "Pustaka kosong."}</span>
          )}
          <span className="rnp-note">Data modul lokal; tidak ada unggahan. Harga bukan otomatis resmi.</span>
        </div>
      </div>
    );
  }
  return <IsiRabPustaka db={db} />;
}

// ---------------- Isi panel (murni terhadap data yang diberikan) ----------------

export function IsiRabPustaka({ db, awal }: { db: Pustaka; awal?: { pick?: string; peta?: PetaPilihan; volume?: string } }) {
  const p = useProject();
  const sel = useSel();
  const [area, setArea] = usePUi<string>("rabp.area", "");
  const [q, setQ] = useState("");
  const [bidang, setBidang] = useState("semua");
  const [page, setPage] = useState(0);
  const [pick, setPick] = useState(awal?.pick ?? "");
  const [peta, setPeta] = useState<PetaPilihan>(awal?.peta ?? {});
  const [hsdTerbuka, setHsdTerbuka] = useState<string | null>(null);
  const [volume, setVolume] = useState(awal?.volume ?? "1");
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [editKey, setEditKey] = useState<string | null>(null);
  const [editVal, setEditVal] = useState("");
  const [bukaHsd, setBukaHsd] = useState(true);

  const lokasiProyek = p?.info.lokasi ?? "";
  const areaBawaan = useMemo(() => {
    if (!db.wilayah.length) return "";
    const lokasi = normalisasi(lokasiProyek);
    if (lokasi) {
      const cocok = db.wilayah.find(
        (w) => normalisasi(w.nama).includes(lokasi) || lokasi.includes(normalisasi(w.nama)) || normalisasi(w.kode) === lokasi,
      );
      if (cocok) return cocok.kode;
    }
    return db.wilayah[0]?.kode ?? "";
  }, [db, lokasiProyek]);
  const areaAktif = db.wilayah.some((w) => w.kode === area) ? area : areaBawaan;
  const pickA = useMemo(() => db.ahsp.find((a) => a.id === pick) ?? null, [db, pick]);
  const pilihan = pickA ? (peta[pickA.id] ?? KOSONG) : KOSONG;

  const idxRes = useMemo(() => {
    if (!areaAktif) return { idx: null as Indeks | null, err: null as string | null };
    try {
      // Data mentah A1 dapat memuat entri tidak sah (mis. AHSP bersatuan kosong), dan mesin
      // A2 memvalidasi ketat AHSP yang dihitung. Indeks di sini hanya memuat AHSP terpilih
      // (seluruh HSD tetap terindeks) agar satu entri tidak sah tidak menggagalkan wilayah;
      // data mentah tidak dibuang/diubah. AHSP tidak sah tetap tampil dengan alasan di detail.
      return { idx: indeks({ ...db, ahsp: pickA ? [pickA] : [] }, areaAktif), err: null as string | null };
    } catch (e) {
      return { idx: null as Indeks | null, err: errText(e) };
    }
  }, [db, areaAktif, pickA]);
  const idx = idxRes.idx;

  const statArea = useMemo(() => {
    if (!areaAktif) return null;
    let n = 0;
    const set = new Set<string>();
    for (const o of db.harga) {
      if (o.wilayah !== areaAktif) continue;
      n++;
      set.add(o.sumber_daya);
    }
    return { n, hsd: set.size };
  }, [db, areaAktif]);

  const daftarBidang = useMemo(() => bidangAhsp(db.ahsp), [db]);
  const hasil = useMemo(() => saringAhsp(db.ahsp, q, bidang), [db, q, bidang]);
  const hal = halaman(hasil, page, AHSP_PAGE);

  const prevRes = useMemo(() => {
    if (!p || !idx || !pickA) return { prev: null as Pratinjau | null, err: null as string | null };
    try {
      return { prev: pratinjau(p, idx, pickA, pilihan), err: null as string | null };
    } catch (e) {
      return { prev: null as Pratinjau | null, err: errText(e) };
    }
  }, [p, idx, pickA, pilihan]);
  const prev = prevRes.prev;
  const ringkas = ringkasPratinjau(prev);

  const volNum = parseVolume(volume);
  const totalPekerjaan = prev?.total !== undefined && volNum !== null ? prev.total * volNum : null;
  const target = useMemo(() => targetSisip(p?.items ?? [], sel), [p, sel]);

  const ubahPilihan = (i: number, v: Pilihan | null) => {
    if (!pickA) return;
    setKonfirmasi(false);
    setPeta((m) => {
      const cur = { ...(m[pickA.id] ?? {}) };
      if (v === null) delete cur[i];
      else cur[i] = v;
      return { ...m, [pickA.id]: cur };
    });
  };

  const pakaiHsd = useMemo(() => (p && idx ? hsdTerpakai(p, idx) : []), [p, idx]);

  const editEnt = editKey ? (pakaiHsd.find((x) => x.key === editKey) ?? null) : null;
  const editNum = parseNum(editVal);
  const editLock = p && editKey ? perlindunganHarga(p, editKey) : null;

  const editPrev = useMemo(() => {
    if (!p || !editKey || editNum === null || !(editNum > 0)) return null;
    try {
      const before = compute(p).total;
      const after = compute({ ...p, priceOv: { ...(p.priceOv ?? {}), [editKey]: editNum } }).total;
      return { before, after, delta: after - before };
    } catch {
      return null;
    }
  }, [p, editKey, editNum]);

  const simpanEdit = () => {
    if (!p || !editKey || editNum === null || !(editNum > 0)) return;
    const lock = perlindunganHarga(p, editKey);
    if (lock) {
      toast(lock);
      return;
    }
    const sekarang = p.priceOv?.[editKey] ?? editEnt?.harga;
    if (sekarang !== undefined && Math.abs(sekarang - editNum) < 1e-9) {
      toast("Harga sama dengan nilai berlaku — tidak ada perubahan");
      return;
    }
    const ok = mutate(`Ubah harga HSD ${editEnt?.dasar?.uraian ?? editKey}`, (pp) => ({
      ...pp,
      priceOv: { ...(pp.priceOv ?? {}), [editKey]: editNum },
    }));
    if (!ok) {
      toast(revisionBlockStore.get().reason ?? "Harga tidak berubah");
      return;
    }
    toast(`Harga ${editEnt?.dasar?.uraian ?? editKey} → Rp ${rp(editNum)}; AHSP & RAB terkait dihitung ulang. Satu Ctrl+Z untuk mengurungkan.`);
    setEditKey(null);
    setEditVal("");
  };

  const tambahKerab = () => {
    if (!p || !idx || !pickA || !prev || !prev.siap || prev.total === undefined || volNum === null) return;
    const id = newItemId();
    const kode = prev.kode;
    let ok = false;
    try {
      ok = mutate("Tambah AHSP nasional + harga proyek", (pp) => {
        const diterapkan = terapkan(pp, idx, pickA, pilihan);
        return sisipkanItem(diterapkan, sel, { id, name: pickA.uraian, unit: pickA.satuan, ahsp: kode, qty: volNum });
      });
    } catch (e) {
      toast(`Ditolak: ${errText(e)}`);
      return;
    }
    if (!ok) {
      toast(revisionBlockStore.get().reason ?? "Tidak ada perubahan");
      return;
    }
    setKonfirmasi(false);
    selectItem(id, true);
    openPanel("doc.rab");
    toast(`AHSP ${kode} ditambahkan ke RAB (${fmt(volNum, 2)} ${pickA.satuan}) — satu Ctrl+Z membatalkan`);
  };

  // Semua hook di atas dipanggil tanpa syarat; sekarang baru boleh kembali awal.
  if (!p) {
    return (
      <div className="rnp-empty">
        <b>Tidak ada proyek aktif</b>
        <span className="muted">Buka atau buat proyek dulu untuk memakai AHSP Nasional.</span>
      </div>
    );
  }

  const renderStatus = (b: Baris) => (
    <div className="rnp-chips">
      {statusBaris(b).map((s, j) => (
        <span key={j} className={cls("chip", s.tone === "warn" ? "warn" : s.tone === "err" ? "err" : s.tone === "ok" ? "ok" : "")}>
          <IkonStatus tone={s.tone} /> {s.teks}
        </span>
      ))}
    </div>
  );

  return (
    <div className="pan rnp" data-rabp="panel">
      <div className="rnp-toolbar">
        <label>
          Wilayah HSD
          <select
            data-rabp="wilayah"
            aria-label="Wilayah HSD nasional"
            value={areaAktif}
            disabled={!db.wilayah.length}
            onChange={(e) => {
              setArea(e.target.value);
              setKonfirmasi(false);
            }}
          >
            {!db.wilayah.length && <option value="">(pustaka tanpa wilayah)</option>}
            {db.wilayah.map((w) => (
              <option key={w.kode} value={w.kode}>
                {w.kode} · {w.nama} · {w.periode}
              </option>
            ))}
          </select>
        </label>
        <span className="chip" title="Jumlah observasi harga dan HSD berharga pada wilayah terpilih">
          {statArea ? `${statArea.n} harga · ${statArea.hsd} HSD` : "tanpa harga wilayah"}
        </span>
        <label className="srch">
          <Search />
          <input
            data-rabp="cari-ahsp"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Cari AHSP: kode, uraian, bidang…"
            aria-label="Cari AHSP nasional"
          />
          {q && (
            <button type="button" className="srch-x" aria-label="Bersihkan pencarian AHSP" onClick={() => { setQ(""); setPage(0); }}>
              <X />
            </button>
          )}
        </label>
        <select
          data-rabp="bidang"
          value={bidang}
          aria-label="Saring bidang AHSP"
          onChange={(e) => {
            setBidang(e.target.value);
            setPage(0);
          }}
        >
          <option value="semua">Semua bidang</option>
          {daftarBidang.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
        <span className="rnp-count" data-rabp="jumlah-ahsp">
          {hasil.length} dari {db.ahsp.length} AHSP
        </span>
        <span style={{ flex: 1 }} />
        <span className="chip">{db.hsd.length} HSD</span>
        <span className="chip">{db.harga.length} harga</span>
        <span className="chip">{db.wilayah.length} wilayah</span>
        <span className="rnp-note">HSD nasional terpisah dari buku harga simulasi proyek.</span>
      </div>

      {idxRes.err && <div className="notice bad">{`Indeks wilayah gagal: ${idxRes.err}`}</div>}

      <div className="rnp-grid">
        <div className="rnp-col">
          <div className="rnp-listbody" data-rabp="daftar-ahsp" role={hal.rows.length ? "listbox" : undefined} aria-label={hal.rows.length ? "Daftar AHSP nasional" : undefined}>
            {hal.rows.map((a) => (
              <button
                key={a.id}
                type="button"
                role="option"
                aria-selected={a.id === pick}
                className={cls("rnp-row", a.id === pick && "sel")}
                onClick={() => {
                  setPick(a.id);
                  setHsdTerbuka(null);
                  setKonfirmasi(false);
                }}
              >
                <span className="rnp-kode">{a.kode}</span>
                <span className="rnp-nama" title={a.uraian}>
                  {a.uraian}
                </span>
                <span className="rnp-meta">
                  <span className="rnp-bidang">{a.bidang || "tanpa bidang"}</span>
                  <span>{a.komponen.length} komponen</span>
                  <span>{a.satuan || "satuan kosong"}</span>
                  <span>hlm. {a.halaman_pdf}</span>
                </span>
              </button>
            ))}
            {!hal.rows.length && (
              <div className="rnp-empty">
                <span>Tidak ada AHSP cocok.</span>
                <button className="btn sm" onClick={() => { setQ(""); setBidang("semua"); setPage(0); }}>Reset saringan</button>
              </div>
            )}
          </div>
          <div className="rnp-pager">
            <button type="button" className="tbtn" aria-label="Halaman AHSP sebelumnya" disabled={hal.page <= 0} onClick={() => setPage(hal.page - 1)}>
              <ChevronLeft />
            </button>
            <span className="rnp-note">
              Halaman {hal.page + 1}/{hal.pages} · {hal.total} AHSP
            </span>
            <span className="grow" />
            <button type="button" className="tbtn" aria-label="Halaman AHSP berikutnya" disabled={hal.page >= hal.pages - 1} onClick={() => setPage(hal.page + 1)}>
              <ChevronRight />
            </button>
          </div>
        </div>

        <div className="rnp-col">
          <div className="rnp-detail" data-rabp="detail-ahsp">
            {!pickA ? (
              <div className="rnp-empty">
                <b>Pilih AHSP</b>
                <span className="muted">Cari di kiri lalu pilih satu analisa untuk melihat komponen, HSD, harga dan subtotal.</span>
              </div>
            ) : (
              <>
                <div className="rnp-head">
                  <h3>
                    <span className="rnp-head-kode">{pickA.kode}</span> {pickA.uraian}
                  </h3>
                  <span className="chip">{pickA.satuan}</span>
                  <span className="chip">{pickA.bidang || "tanpa bidang"}</span>
                  <span className="chip" title="Halaman PDF sumber">hlm. {pickA.halaman_pdf}</span>
                  <span className="chip">{pickA.komponen.length} komponen</span>
                  <span className={cls("chip", ringkas.kosong ? "warn" : "ok")}>{`${ringkas.berharga}/${prev?.baris.length ?? pickA.komponen.length} berharga`}</span>
                  {ringkas.tinjau > 0 && <span className="chip warn">{ringkas.tinjau} perlu tinjau</span>}
                  {ringkas.siap && <span className="chip ok"><CircleCheck /> Siap</span>}
                </div>
                {prevRes.err && <div className="notice bad">{prevRes.err}</div>}
                {prev && prev.masalah.length > 0 && (
                  <div className="notice bad" data-rabp="masalah" role="alert">
                    {prev.masalah.join(" · ")}
                  </div>
                )}
                {prev && (
                  <div className="rnp-tblwrap">
                    <table className="tbl rnp-tbl" data-rabp="komponen">
                      <thead>
                        <tr>
                          <th className="num">#</th>
                          <th>Komponen</th>
                          <th>Sat</th>
                          <th className="num">Koef</th>
                          <th>HSD terpilih</th>
                          <th className="num">Harga</th>
                          <th className="num">Min–Maks</th>
                          <th className="num">Subtotal</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {prev.baris.map((b, i) => {
                          const kunci = `${pickA.id}:${i}`;
                          const manual = pilihan[i]?.harga !== undefined;
                          const sub = subtotalBaris(b);
                          const perluTinjau = !!b.masalah || b.harga === undefined || (b.min !== undefined && b.max !== undefined && b.min !== b.max);
                          return (
                            <tr key={kunci} className={cls(b.masalah && "rnp-bad", !b.masalah && perluTinjau && "rnp-review")}>
                              <td className="num muted">{i + 1}</td>
                              <td className="rnp-uraian">
                                {b.komponen.uraian}
                                {b.komponen.kode && <div className="muted small">{b.komponen.kode}</div>}
                              </td>
                              <td className="rnp-sat">{b.komponen.satuan}</td>
                              <td className="num">{b.komponen.koefisien === null ? "—" : fmt(b.komponen.koefisien, 4)}</td>
                              <td className="rnp-hsdcell">
                                <span className="rnp-hsdname" title={b.id ?? undefined}>
                                  {b.id ? (idx?.dasarById(b.id)?.uraian ?? b.id) : <em className="muted">belum dipilih</em>}
                                </span>
                                <div className="rnp-opsi">
                                  <button
                                    type="button"
                                    className="tbtn tg2"
                                    data-rabp="pilih-hsd"
                                    aria-expanded={hsdTerbuka === kunci}
                                    onClick={() => setHsdTerbuka(hsdTerbuka === kunci ? null : kunci)}
                                  >
                                    {opsiHsd(b, idx).length} opsi HSD…
                                  </button>
                                  {b.id && (
                                    <button type="button" className="tbtn tg2" title="Lepas pilihan HSD komponen ini" onClick={() => ubahPilihan(i, null)}>
                                      lepas
                                    </button>
                                  )}
                                </div>
                                {hsdTerbuka === kunci && (
                                  <PemilihHsd
                                    baris={b}
                                    idx={idx}
                                    terpilih={b.id}
                                    onPick={(id) => {
                                      ubahPilihan(i, { ...pilihan[i], id });
                                      setHsdTerbuka(null);
                                    }}
                                    onClose={() => setHsdTerbuka(null)}
                                  />
                                )}
                              </td>
                              <td className="num">
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  className={cls("ni num", manual && "dirty")}
                                  data-rabp="harga-manual"
                                  key={`${kunci}:${pilihan[i]?.harga ?? ""}:${b.harga ?? ""}`}
                                  defaultValue={b.harga !== undefined ? fmt(b.harga, 0) : ""}
                                  placeholder="harga…"
                                  aria-label={`Harga manual komponen ${i + 1}`}
                                  onKeyDown={(e) => {
                                    e.stopPropagation();
                                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                                    if (e.key === "Escape") {
                                      e.currentTarget.value = b.harga !== undefined ? fmt(b.harga, 0) : "";
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  onBlur={(e) => {
                                    const txt = e.target.value.trim();
                                    if (!txt) return;
                                    const n = parseNum(txt);
                                    if (n === null || !(n > 0)) {
                                      toast(`"${txt}" bukan harga > 0 — tidak diisi nol`);
                                      return;
                                    }
                                    ubahPilihan(i, { ...pilihan[i], harga: n });
                                  }}
                                />
                                {manual && (
                                  <button type="button" className="xbtn" title="Kembali ke harga HSD (hapus harga manual)" onClick={() => ubahPilihan(i, { id: pilihan[i]?.id })}>
                                    <X />
                                  </button>
                                )}
                                {!manual && b.harga === undefined && b.min !== undefined && b.max !== undefined && (
                                  <div className="rnp-opsi">
                                    <button type="button" className="tbtn tg2" onClick={() => ubahPilihan(i, { ...pilihan[i], harga: b.min })}>
                                      pakai min
                                    </button>
                                    <button type="button" className="tbtn tg2" onClick={() => ubahPilihan(i, { ...pilihan[i], harga: b.max })}>
                                      pakai maks
                                    </button>
                                  </div>
                                )}
                              </td>
                              <td className="num">{b.min === undefined && b.max === undefined ? "—" : `${b.min === undefined ? "?" : rp(b.min)}–${b.max === undefined ? "?" : rp(b.max)}`}</td>
                              <td className="num rnp-sub">{sub === null ? <span className="muted">belum</span> : `Rp ${rp(sub)}`}</td>
                              <td>{renderStatus(b)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {pickA && prev && (
            <div className="rnp-add" data-rabp="tambah">
              <div className="rnp-addrow">
                <label>
                  Volume pekerjaan
                  <input
                    type="text"
                    inputMode="decimal"
                    data-rabp="volume"
                    className={cls(volume.trim() !== "" && volNum === null && "bad")}
                    value={volume}
                    aria-invalid={volNum === null}
                    aria-label="Volume pekerjaan"
                    onChange={(e) => {
                      setVolume(e.target.value);
                      setKonfirmasi(false);
                    }}
                  />
                </label>
                <span className="chip">{pickA.satuan || "satuan"}</span>
                <span className="chip" title={target.label}>{target.label}</span>
                <div className="rnp-total">
                  <div className="rnp-note">Harga satuan AHSP (harga proyek)</div>
                  <b>{prev.total !== undefined ? uang(prev.total) : "—"}</b>
                  <div className="rnp-note">Volume × harga = {totalPekerjaan !== null ? uang(totalPekerjaan) : "belum lengkap"}</div>
                </div>
                <button
                  type="button"
                  className="btn sm primary"
                  data-rabp="ajukan-tambah"
                  disabled={!prev.siap || prev.total === undefined || volNum === null}
                  onClick={() => setKonfirmasi(true)}
                >
                  <Plus /> Tambah ke RAB
                </button>
              </div>
              {volNum === null && volume.trim() !== "" && <div className="rnp-note">Volume harus angka positif (contoh 2,5) — bukan 0 atau negatif.</div>}
              {!prev.siap && <div className="rnp-note">Belum siap: lengkapi harga komponen dan tinjau HSD bermasalah sebelum menambah.</div>}
              {konfirmasi && prev.siap && (
                <div className="notice rnp-confirm" role="alert" data-rabp="konfirmasi">
                  <b>Konfirmasi sekali:</b> harga proyek akan ditulis untuk {prev.baris.length} komponen AHSP <b>{prev.kode}</b> — harga satuan {uang(prev.total ?? 0)} × volume {fmt(volNum ?? 0, 2)} {pickA.satuan} = <b>{uang(totalPekerjaan ?? 0)}</b>. Harga manual/pin yang ada dipertahankan atau ditolak mesin, tidak ditimpa diam-diam.
                  <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                    <button type="button" className="btn sm primary" data-rabp="konfirmasi-tambah" onClick={tambahKerab}>
                      Ya, tambahkan & buka RAB
                    </button>
                    <button type="button" className="btn sm" onClick={() => setKonfirmasi(false)}>
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="rnp-used" data-rabp="hsd-terpakai">
        <div className="rnp-used-head">
          <button type="button" className="tbtn" aria-expanded={bukaHsd} aria-label="Buka/tutup daftar HSD terpakai" onClick={() => setBukaHsd((x) => !x)}>
            {bukaHsd ? <ChevronDown /> : <ChevronRight />}
          </button>
          <h4>HSD terpakai di proyek ini</h4>
          <span className="chip">{pakaiHsd.length}</span>
          {p.snapshotProyek && (
            <span className="chip warn">
              <Lock /> Snapshot {p.snapshotProyek.versiDatasetDipin}
            </span>
          )}
          <span className="rnp-note">Ubah satu harga → lihat dampak → simpan satu transaksi (Ctrl+Z membatalkan).</span>
        </div>
        {bukaHsd && (
          <div className="rnp-used-body">
            {pakaiHsd.length === 0 ? (
              <div className="rnp-note" style={{ padding: "2px 8px 6px" }}>
                Belum ada HSD terpakai. Setelah AHSP ditambahkan ke RAB, harga HSD-nya muncul di sini untuk diubah terpusat.
              </div>
            ) : (
              <table className="tbl rnp-used-tbl">
                <thead>
                  <tr>
                    <th>HSD</th>
                    <th>Uraian</th>
                    <th>Sat</th>
                    <th className="num">Harga berlaku</th>
                    <th className="num">AHSP</th>
                    <th className="num">Pekerjaan</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pakaiHsd.map((x) => {
                    const lock = perlindunganHarga(p, x.key);
                    const sedang = editKey === x.key;
                    return (
                      <tr key={x.key}>
                        <td className="code" title={x.key}>
                          {x.dasar?.id ?? x.key}
                          {x.wilayah && x.wilayah !== areaAktif && (
                            <i className="tg ov" title={`Resource dari wilayah ${x.wilayah}, bukan wilayah aktif ${areaAktif}`}>
                              {x.wilayah}
                            </i>
                          )}
                        </td>
                        <td>{x.dasar?.uraian ?? <span className="muted">(tanpa uraian)</span>}</td>
                        <td>{x.dasar?.satuan ?? "?"}</td>
                        <td className="num">
                          {uang(x.harga)}
                          {x.manual && <i className="tg ov" title="Harga eksplisit proyek (priceOv)">harga proyek</i>}
                        </td>
                        <td className="num">{x.ahsp.length}</td>
                        <td className="num">{x.items.length}</td>
                        <td>{lock ? <span className="chip warn">terkunci</span> : x.manual ? <span className="chip" title="Harga eksplisit proyek (priceOv)">harga proyek</span> : <span className="chip ok">ikut HSD</span>}</td>
                        <td>
                          {!sedang && (
                            <button
                              type="button"
                              className="tbtn"
                              data-rabp="ubah-hsd"
                              disabled={!!lock}
                              title={lock ?? "Ubah harga HSD ini untuk semua AHSP terkait"}
                              onClick={() => {
                                setEditKey(x.key);
                                setEditVal(x.harga !== undefined ? String(x.harga) : "");
                              }}
                            >
                              Ubah
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {editKey && editEnt && (
              <div className="rnp-edit" style={{ padding: "4px 8px" }} data-rabp="edit-hsd">
                <b>Ubah harga:</b>
                <span>{editEnt.dasar?.uraian ?? editKey}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={editVal}
                  aria-label="Harga HSD baru"
                  data-rabp="harga-hsd-baru"
                  className={cls(editVal.trim() !== "" && (editNum === null || !(editNum > 0)) && "bad")}
                  onChange={(e) => setEditVal(e.target.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Escape") {
                      setEditKey(null);
                      setEditVal("");
                    }
                  }}
                />
                {editPrev ? (
                  <span>
                    RAB {uang(editPrev.before)} → <b>{uang(editPrev.after)}</b>{" "}
                    <span className={editPrev.delta > 0 ? "rnp-delta-up" : editPrev.delta < 0 ? "rnp-delta-down" : ""}>
                      ({editPrev.delta > 0 ? "+" : ""}Rp {rp(editPrev.delta)})
                    </span>{" "}
                    · {editEnt.ahsp.length} AHSP · {editEnt.items.length} pekerjaan
                  </span>
                ) : (
                  <span className="rnp-note">Masukkan harga &gt; 0 untuk pratinjau.</span>
                )}
                <button type="button" className="btn sm primary" data-rabp="simpan-hsd" disabled={!editPrev || !!editLock} onClick={simpanEdit}>
                  Konfirmasi & simpan harga
                </button>
                <button
                  type="button"
                  className="btn sm"
                  onClick={() => {
                    setEditKey(null);
                    setEditVal("");
                  }}
                >
                  Batal
                </button>
                <span className="rnp-note">Snapshot/pin dilindungi; satu transaksi undo.</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------- Pemilih HSD per komponen ----------------

function PemilihHsd({
  baris,
  idx,
  terpilih,
  onPick,
  onClose,
}: {
  baris: Baris;
  idx: Indeks | null;
  terpilih?: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const filter = { jenis: baris.komponen.jenis, satuan: baris.komponen.satuan };
  let hasil: Dasar[];
  try {
    hasil = idx ? idx.cari(q, filter) : saringDasar(opsiHsd(baris, idx), q);
  } catch {
    hasil = saringDasar(opsiHsd(baris, idx), q);
  }
  const opsiTotal = opsiHsd(baris, idx).length;
  const h = halaman(hasil, page, HSD_PAGE);
  return (
    <div
      className="rnp-hsd"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="rnp-hsd-head">
        <label className="srch" style={{ flex: "1 1 150px" }}>
          <Search />
          <input
            autoFocus
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
            placeholder="Cari HSD: ID atau uraian…"
            aria-label="Cari HSD"
          />
        </label>
        <span className="rnp-note">
          {hasil.length} hasil · jenis {jenisLabel(baris.komponen.jenis)} · satuan {baris.komponen.satuan} · {opsiTotal} opsi setara
        </span>
        <button type="button" className="tbtn" aria-label="Tutup pemilih HSD" onClick={onClose}>
          <X />
        </button>
      </div>
      <div className="rnp-hsd-list" role="listbox" aria-label="Hasil pencarian HSD">
        {h.rows.map((d) => {
          const hw = idx ? idx.harga(d.id) : null;
          const konflik = idx ? idx.konflikHarga(d.id) : null;
          return (
            <button
              key={d.id}
              type="button"
              role="option"
              aria-selected={d.id === terpilih}
              className={cls("rnp-opt", d.id === terpilih && "on")}
              onClick={() => onPick(d.id)}
              title={`${d.id}${hw ? ` · Rp ${rp(hw.min)}${hw.max !== hw.min ? `–${rp(hw.max)}` : ""}` : ""}${konflik ? ` · ${konflik}` : ""}`}
            >
              <span className="rnp-opt-id">{d.id}</span>
              <span className="rnp-opt-nama">{d.uraian}</span>
              <span className="rnp-opt-sat">
                {jenisLabel(d.jenis)} · {d.satuan}
                {hw ? ` · Rp ${rp(hw.min)}${hw.max !== hw.min ? `–${rp(hw.max)}` : ""}` : konflik ? " · harga konflik" : " · belum ada harga wilayah"}
              </span>
            </button>
          );
        })}
        {!h.rows.length && (
          <div className="rnp-note" style={{ padding: "4px 6px" }}>
            Tidak ada HSD cocok. Harga manual tetap dapat diisi di kolom Harga.
          </div>
        )}
      </div>
      <div className="rnp-pager">
        <button type="button" className="tbtn" aria-label="Halaman HSD sebelumnya" disabled={h.page <= 0} onClick={() => setPage(h.page - 1)}>
          <ChevronLeft />
        </button>
        <span className="rnp-note">
          Halaman {h.page + 1}/{h.pages} · {h.total} HSD
        </span>
        <button type="button" className="tbtn" aria-label="Halaman HSD berikutnya" disabled={h.page >= h.pages - 1} onClick={() => setPage(h.page + 1)}>
          <ChevronRight />
        </button>
      </div>
    </div>
  );
}
