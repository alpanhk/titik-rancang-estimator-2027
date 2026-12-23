"use client";
// A16 · Masukan pengguna untuk laporan 10 (biaya operasi alat) dan 11 (rincian SMKK).
// Komponen tanpa props: membaca proyek aktif dan menulis lewat mutate() sesuai konvensi aplikasi.
// Tidak ada tarif/angka bawaan; semua angka berasal dari pengguna dan divalidasi domain/alatSmkk.
import { useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, parseNum } from "@/core/format";
import {
  barisAlatBaru,
  barisSmkkBaru,
  bacaAlatSmkk,
  hitungAlatEntry,
  hitungSmkkBaris,
  komponenBaru,
  ringkasAlat,
  ringkasSmkk,
} from "@/domain/alatSmkk";
import type { AlatKomponen, AlatOperasiEntry, AlatSmkkData, KelompokKomponen, SmkkBaris } from "@/domain/alatSmkk";
import { toast } from "@/state/app";
import { mutate, useProject } from "@/state/project";
import { usePUi, useUi } from "@/state/ui";

/** Input teks dengan draf lokal: commit sekali saat blur/Enter, Escape membatalkan. */
function TextDraft({ value, onCommit, placeholder }: { value: string; onCommit: (v: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  return (
    <input
      className="ni"
      value={draft ?? value}
      placeholder={placeholder}
      onChange={(e) => {
        cancelled.current = false;
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (cancelled.current) {
          cancelled.current = false;
          setDraft(null);
          return;
        }
        if (draft === null) return;
        const t = draft;
        setDraft(null);
        if (t !== value) onCommit(t);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** Input angka dengan draf lokal: kosong = undefined (TIDAK pernah menjadi 0 diam-diam). */
function NumDraft({ value, onCommit, placeholder }: { value?: number; onCommit: (v: number | undefined) => void; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  return (
    <input
      className="ni num"
      inputMode="decimal"
      value={draft ?? (value === undefined ? "" : String(value))}
      placeholder={placeholder}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        cancelled.current = false;
        setDraft(e.target.value);
      }}
      onBlur={() => {
        if (cancelled.current) {
          cancelled.current = false;
          setDraft(null);
          return;
        }
        if (draft === null) return;
        const txt = draft;
        setDraft(null);
        if (!txt.trim()) {
          if (value !== undefined) onCommit(undefined);
          return;
        }
        const n = parseNum(txt);
        if (n === null) {
          toast(`"${txt}" bukan angka yang dikenali`);
          return;
        }
        if (n !== value) onCommit(n);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          setDraft(null);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function KomponenRow({ k, onPatch, onDelete }: { k: AlatKomponen; onPatch: (patch: Partial<AlatKomponen>) => void; onDelete: () => void }) {
  const jumlah = typeof k.koefisien === "number" && typeof k.harga === "number" ? k.koefisien * k.harga : null;
  return (
    <tr>
      <td>{k.kelompok === "kepemilikan" ? "Kepemilikan" : "Operasi"}</td>
      <td><TextDraft value={k.nama} onCommit={(v) => onPatch({ nama: v })} placeholder="uraian komponen" /></td>
      <td><TextDraft value={k.satuan} onCommit={(v) => onPatch({ satuan: v })} placeholder="satuan/jam" /></td>
      <td className="num"><NumDraft value={k.koefisien} onCommit={(v) => onPatch({ koefisien: v })} /></td>
      <td className="num"><NumDraft value={k.harga} onCommit={(v) => onPatch({ harga: v })} /></td>
      <td className="num">{jumlah === null ? "—" : fmt(jumlah, 2)}</td>
      <td><button className="xbtn" title="Hapus komponen" onClick={onDelete}><Trash2 /></button></td>
    </tr>
  );
}

const ringkasIssues = (issues: string[], max = 6): string => {
  const shown = issues.slice(0, max).join(" · ");
  return issues.length > max ? `${shown} · … (${issues.length - max} lagi)` : shown;
};

export function AlatSmkkInputs() {
  const p = useProject();
  const [tab, setTab] = usePUi<"alat" | "smkk">("a16.tab", "alat");
  const [, setLapType] = useUi("lap.type", "rab");
  if (!p) return null;
  const data = bacaAlatSmkk(p);
  const alat = ringkasAlat(data);
  const smkk = ringkasSmkk(data.smkk);

  // Baca data TERKINI di dalam transaksi mutate (bukan closure render) agar dua commit beruntun tidak saling menimpa.
  const ubahData = (label: string, fn: (d: AlatSmkkData) => AlatSmkkData) => {
    if (!mutate(label, (pp) => ({ ...pp, alatSmkk: fn(bacaAlatSmkk(pp)) }))) toast("Perubahan tidak diterapkan (proyek berubah atau ditahan revisi)");
  };
  const ubahAlat = (id: string, fn: (e: AlatOperasiEntry) => AlatOperasiEntry, label: string) =>
    ubahData(label, (d) => ({ ...d, alat: d.alat.map((e) => (e.id === id ? fn(e) : e)) }));
  const ubahKomponen = (alatId: string, kompId: string, patch: Partial<AlatKomponen>) =>
    ubahAlat(alatId, (e) => ({ ...e, komponen: e.komponen.map((k) => (k.id === kompId ? { ...k, ...patch } : k)) }), "Ubah komponen biaya alat");
  const tambahKomponen = (alatId: string, kelompok: KelompokKomponen) =>
    ubahAlat(alatId, (e) => ({ ...e, komponen: [...e.komponen, komponenBaru(kelompok)] }), "Tambah komponen biaya alat");
  const hapusKomponen = (alatId: string, kompId: string) =>
    ubahAlat(alatId, (e) => ({ ...e, komponen: e.komponen.filter((k) => k.id !== kompId) }), "Hapus komponen biaya alat");
  const ubahSmkk = (id: string, patch: Partial<SmkkBaris>) =>
    ubahData("Ubah rincian SMKK", (d) => ({ ...d, smkk: d.smkk.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));

  return (
    <div data-a16="alat-smkk-inputs" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <div className="seg">
          <button className={cls(tab === "alat" && "on")} onClick={() => setTab("alat")}>10 · Alat</button>
          <button className={cls(tab === "smkk" && "on")} onClick={() => setTab("smkk")}>11 · SMKK</button>
        </div>
        <span className="grow" />
        <button className="btn sm" onClick={() => setLapType(tab === "alat" ? "r10" : "r11")} title="Pilih laporan ini pada pratinjau Laporan">
          Tampilkan laporan
        </button>
      </div>

      {tab === "alat" ? (
        <>
          <p className="muted small">
            Masukan pengguna: rincian kepemilikan &amp; operasi alat per jam. Tidak ada tarif bawaan — kosong berarti belum diisi (bukan nol).
            Laporan 10 tetap menahan final sampai semua baris lengkap.
          </p>
          {data.alat.length === 0 && (
            <div className="notice">Belum ada peralatan. Tambah peralatan, lalu isi komponen kepemilikan/operasi dan jam pakai.</div>
          )}
          {data.alat.map((e, ei) => {
            const h = hitungAlatEntry(e);
            return (
              <div key={e.id} style={{ border: "1px solid var(--line)", borderRadius: 2, padding: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <b>Alat {ei + 1}</b>
                  <span className="muted small">{h.lengkap ? "lengkap" : `${h.issues.length} masalah`}</span>
                  <span className="grow" />
                  <button className="xbtn" title="Hapus peralatan" onClick={() => ubahData("Hapus peralatan", (d) => ({ ...d, alat: d.alat.filter((x) => x.id !== e.id) }))}>
                    <Trash2 />
                  </button>
                </div>
                <div className="frm">
                  <label>Kode alat</label>
                  <TextDraft value={e.kode} onCommit={(v) => ubahAlat(e.id, (x) => ({ ...x, kode: v }), "Ubah kode alat")} placeholder="mis. E.01" />
                  <label>Nama peralatan</label>
                  <TextDraft value={e.nama} onCommit={(v) => ubahAlat(e.id, (x) => ({ ...x, nama: v }), "Ubah nama alat")} placeholder="nama alat nyata" />
                  <label>Satuan</label>
                  <TextDraft value={e.satuan} onCommit={(v) => ubahAlat(e.id, (x) => ({ ...x, satuan: v }), "Ubah satuan alat")} placeholder="unit / jam" />
                  <label>Jam pakai</label>
                  <NumDraft value={e.jam} onCommit={(v) => ubahAlat(e.id, (x) => ({ ...x, jam: v }), "Ubah jam pakai alat")} />
                  <label>Catatan</label>
                  <TextDraft value={e.catatan ?? ""} onCommit={(v) => ubahAlat(e.id, (x) => ({ ...x, catatan: v || undefined }), "Ubah catatan alat")} placeholder="opsional" />
                </div>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Kelompok</th><th>Komponen</th><th>Satuan</th>
                      <th className="num">Koefisien</th><th className="num">Harga (Rp)</th><th className="num">Jumlah (Rp)</th><th />
                    </tr>
                  </thead>
                  <tbody>
                    {e.komponen.map((k) => (
                      <KomponenRow key={k.id} k={k} onPatch={(patch) => ubahKomponen(e.id, k.id, patch)} onDelete={() => hapusKomponen(e.id, k.id)} />
                    ))}
                    {e.komponen.length === 0 && (
                      <tr><td colSpan={7} className="muted">Belum ada komponen biaya.</td></tr>
                    )}
                  </tbody>
                  <tfoot>
                    <tr><td colSpan={5}>Subtotal kepemilikan per jam</td><td className="num">{fmt(h.kepemilikanPerJam, 2)}</td><td /></tr>
                    <tr><td colSpan={5}>Subtotal operasi per jam</td><td className="num">{fmt(h.operasiPerJam, 2)}</td><td /></tr>
                    <tr><td colSpan={5}>Total per jam</td><td className="num"><b>{fmt(h.totalPerJam, 2)}</b></td><td /></tr>
                    <tr><td colSpan={5}>Total biaya (jam pakai × total per jam)</td><td className="num"><b>{h.lengkap ? `Rp ${fmt(h.totalBiaya, 2)}` : "ditahan"}</b></td><td /></tr>
                  </tfoot>
                </table>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="btn sm" onClick={() => tambahKomponen(e.id, "kepemilikan")}><Plus /> Kepemilikan</button>
                  <button className="btn sm" onClick={() => tambahKomponen(e.id, "operasi")}><Plus /> Operasi</button>
                </div>
                {h.issues.length > 0 && <div className="notice bad small">{ringkasIssues(h.issues)}</div>}
              </div>
            );
          })}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn" onClick={() => ubahData("Tambah peralatan", (d) => ({ ...d, alat: [...d.alat, barisAlatBaru()] }))}><Plus /> Tambah peralatan</button>
          </div>
          <div className="kv">
            <span>Total per jam seluruh alat</span><b>{fmt(alat.entries.reduce((s, e) => s + e.totalPerJam, 0), 2)}</b>
            <span>Total biaya operasi alat</span><b>{alat.lengkap ? `Rp ${fmt(alat.totalBiaya, 2)}` : "ditahan sampai semua baris lengkap"}</b>
          </div>
          {alat.issues.length > 0 && <div className="notice bad small" data-a16-alat-issues>{ringkasIssues(alat.issues)}</div>}
        </>
      ) : (
        <>
          <p className="muted small">
            Masukan pengguna: rincian biaya SMKK per komponen (kategori bebas sesuai RKK/RMPK/RKPPL pengguna). Tidak ada angka bawaan;
            laporan 11 menahan final sampai semua baris lengkap dan total positif.
          </p>
          <table className="tbl">
            <thead>
              <tr>
                <th>Kategori</th><th>Uraian</th><th>Satuan</th>
                <th className="num">Koefisien</th><th className="num">Harga (Rp)</th><th className="num">Jumlah (Rp)</th><th />
              </tr>
            </thead>
            <tbody>
              {data.smkk.map((r) => {
                const h = hitungSmkkBaris(r);
                return (
                  <tr key={r.id}>
                    <td><TextDraft value={r.kategori} onCommit={(v) => ubahSmkk(r.id, { kategori: v })} placeholder="kategori" /></td>
                    <td><TextDraft value={r.uraian} onCommit={(v) => ubahSmkk(r.id, { uraian: v })} placeholder="uraian komponen" /></td>
                    <td><TextDraft value={r.satuan} onCommit={(v) => ubahSmkk(r.id, { satuan: v })} placeholder="satuan" /></td>
                    <td className="num"><NumDraft value={r.koefisien} onCommit={(v) => ubahSmkk(r.id, { koefisien: v })} /></td>
                    <td className="num"><NumDraft value={r.harga} onCommit={(v) => ubahSmkk(r.id, { harga: v })} /></td>
                    <td className="num">{h.jumlah === null ? "—" : fmt(h.jumlah, 2)}</td>
                    <td><button className="xbtn" title="Hapus baris" onClick={() => ubahData("Hapus rincian SMKK", (d) => ({ ...d, smkk: d.smkk.filter((x) => x.id !== r.id) }))}><Trash2 /></button></td>
                  </tr>
                );
              })}
              {data.smkk.length === 0 && (
                <tr><td colSpan={7} className="muted">Belum ada baris SMKK.</td></tr>
              )}
            </tbody>
            <tfoot>
              <tr><td colSpan={5}>Total SMKK</td><td className="num"><b>{smkk.lengkap ? `Rp ${fmt(smkk.total, 2)}` : "ditahan"}</b></td><td /></tr>
            </tfoot>
          </table>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button className="btn" onClick={() => ubahData("Tambah rincian SMKK", (d) => ({ ...d, smkk: [...d.smkk, barisSmkkBaru()] }))}><Plus /> Tambah baris SMKK</button>
          </div>
          {smkk.perKategori.length > 0 && (
            <div className="kv">
              {smkk.perKategori.map((k) => (
                <span key={k.kategori} style={{ display: "contents" }}>
                  <span>{k.kategori || "(tanpa kategori)"}</span><b>Rp {fmt(k.total, 2)}</b>
                </span>
              ))}
            </div>
          )}
          {smkk.issues.length > 0 && <div className="notice bad small" data-a16-smkk-issues>{ringkasIssues(smkk.issues)}</div>}
        </>
      )}
    </div>
  );
}
