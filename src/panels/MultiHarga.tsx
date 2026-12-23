"use client";
// O3 MultiHarga: HSD/AHSP bersama lintas sheet dengan lingkup proyek/lokasi/gedung/sheet.
// Kontrak UI O2: satu props {p: Project}; state & transaksi diurus sendiri.
// Komitmen harga memakai SATU mutateMulti (atau mutate untuk proyek tunggal) = satu undo;
// pratinjau dampak per sheet/gedung/proyek dan konfirmasi manual terpisah ada di sini.
import { useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, Check, CircleAlert, Info, Layers, Lock, Search, ShieldCheck } from "lucide-react";
import { parseNum, rp } from "@/core/format";
import { areaOf } from "@/domain/multiO";
import {
  daftarSheetMulti, hsdTerpakaiMulti, jelaskanHarga, rencanakanHsdBersama, terapkanHsdBersama,
  type DampakSheet, type IdentitasHsd, type JenisLingkup, type LingkupHsd, type PakaiHsdMulti,
  type PratinjauHsdBersama,
} from "@/domain/multiO3";
import type { Project } from "@/domain/types";
import { mutate, mutateMulti } from "@/state/project";
import { toast } from "@/state/app";
import "./multiO3.css";

const JENIS: { v: IdentitasHsd["jenis"]; t: string }[] = [
  { v: "upah", t: "Upah / tenaga" },
  { v: "bahan", t: "Bahan / material" },
  { v: "alat", t: "Alat / peralatan" },
];

const LINGKUP: { v: JenisLingkup; t: string }[] = [
  { v: "proyek", t: "Proyek (semua sheet)" },
  { v: "lokasi", t: "Lokasi" },
  { v: "gedung", t: "Gedung" },
  { v: "sheet", t: "Sheet RAB" },
];

const IDENT_KOSONG: IdentitasHsd = {
  wilayah: "", kode: "", nama: "", jenis: "upah", satuan: "",
  sumberId: "", resourceId: "", periode: "",
};

const STATUS_LABEL: Record<DampakSheet["status"], string> = {
  berubah: "Berubah",
  siap: "Disiapkan",
  sama: "Sama",
  "manual-tertahan": "Manual tertahan",
  pin: "Terkunci pin",
  terkunci: "Terkunci",
  dikecualikan: "Dikecualikan",
  galat: "Galat",
};

const STATUS_TONE: Record<DampakSheet["status"], string> = {
  berubah: "ok",
  siap: "ok",
  sama: "netral",
  "manual-tertahan": "warn",
  pin: "warn",
  terkunci: "warn",
  dikecualikan: "netral",
  galat: "err",
};

const angka = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "—" : `Rp ${rp(n)}`);

function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`multi-harga-chip ${tone}`}>{children}</span>;
}

export function MultiHarga({ p }: { p: Project }) {
  const [sumberId, setSumberId] = useState("");
  const [identitas, setIdentitas] = useState<IdentitasHsd>(IDENT_KOSONG);
  const [lingkupJenis, setLingkupJenis] = useState<JenisLingkup>("proyek");
  const [lingkupNode, setLingkupNode] = useState("");
  const [hargaTeks, setHargaTeks] = useState("");
  const [izinkanManual, setIzinkanManual] = useState(false);
  const [pratinjau, setPratinjau] = useState<PratinjauHsdBersama | null>(null);
  const [cari, setCari] = useState("");

  const daftarPakai = useMemo(() => hsdTerpakaiMulti(p), [p]);
  const sheets = useMemo(() => daftarSheetMulti(p), [p]);
  const terpilih = daftarPakai.find((x) => x.resourceId === sumberId) ?? null;
  const hargaNum = parseNum(hargaTeks);
  const sheetAktif = p.multiRab?.activeId ?? sheets[0]?.nodeId ?? "";
  const areaAktif = sheetAktif ? areaOf(p, sheetAktif) : "";

  const nodePilihan = useMemo(() => {
    if (lingkupJenis === "proyek" || !p.multiRab) return [];
    const kind = lingkupJenis === "sheet" ? "rab" : lingkupJenis;
    return (p.multiRab.nodes ?? []).filter((n) => n.kind === kind);
  }, [p, lingkupJenis]);

  const daftarTampil = useMemo(() => {
    const q = cari.trim().toLowerCase();
    if (!q) return daftarPakai;
    return daftarPakai.filter((x) =>
      [x.identitas.nama, x.identitas.kode, x.identitas.satuan, x.resourceId, x.identitas.wilayah]
        .filter(Boolean).join(" ").toLowerCase().includes(q),
    );
  }, [daftarPakai, cari]);

  const hsdScopeOf = (jenis: JenisLingkup, nodeId: string): LingkupHsd =>
    jenis === "proyek" ? { jenis } : { jenis, nodeId };

  const resetPratinjau = () => setPratinjau(null);

  const ubahIdentitas = (patch: Partial<IdentitasHsd>) => {
    setIdentitas((x) => ({ ...x, ...patch }));
    resetPratinjau();
  };

  const pilihSumber = (x: PakaiHsdMulti) => {
    setSumberId(x.resourceId);
    setIdentitas(x.identitas);
    const h = x.hargaPerSheet.find((s) => s.harga !== null)?.harga ?? null;
    setHargaTeks(h === null ? "" : String(Math.round(h)));
    setIzinkanManual(false);
    resetPratinjau();
  };

  const permintaan = () => ({
    identitas,
    harga: hargaNum ?? Number.NaN,
    lingkup: hsdScopeOf(lingkupJenis, lingkupNode),
    izinkanManual,
    at: new Date().toISOString(),
  });

  const hitung = (manualOverride?: boolean) => {
    const izin = manualOverride ?? izinkanManual;
    const hasil = rencanakanHsdBersama(p, {
      identitas, harga: hargaNum ?? Number.NaN,
      lingkup: hsdScopeOf(lingkupJenis, lingkupNode),
      izinkanManual: izin,
      at: new Date().toISOString(),
    });
    setPratinjau(hasil);
  };

  const centangManual = (v: boolean) => {
    setIzinkanManual(v);
    if (pratinjau) hitung(v);
  };

  const terapkan = () => {
    if (!pratinjau) return;
    let alasan: string | null = null;
    const fn = (pp: Project): Project => {
      const h = terapkanHsdBersama(pp, pratinjau, { izinkanManual });
      if (!h.ok) {
        alasan = h.alasan ?? "Tidak diterapkan";
        return pp;
      }
      return h.project;
    };
    const label = `HSD bersama ${identitas.kode || identitas.resourceId} = Rp ${hargaNum === null ? "-" : rp(hargaNum)}`;
    const ok = p.multiRab ? mutateMulti(label, fn) : mutate(label, fn);
    if (ok) {
      toast(`Harga bersama diterapkan (${pratinjau.daftar.filter((d) => d.status === "berubah" || d.status === "siap").length} sheet) — satu Ctrl+Z untuk mengembalikan`);
      setPratinjau(null);
    } else {
      toast(alasan ?? "Harga bersama tidak diterapkan (tidak ada perubahan)");
    }
  };

  const penjelasanLokal = useMemo(() => {
    if (!sumberId || !terpilih) return [];
    const pengecualian = new Set(terpilih.hargaPerSheet.filter((s) => s.manual || s.pin).map((s) => s.nodeId));
    return sheets
      .filter((s) => pengecualian.has(s.nodeId))
      .slice(0, 12)
      .map((s) => ({ s, j: jelaskanHarga(p, s.nodeId, sumberId) }));
  }, [p, sheets, sumberId, terpilih]);

  return (
    <section className="multi-harga" data-testid="multi-harga" aria-label="Harga bersama HSD dan AHSP lintas sheet">
      <header className="multi-harga-kepala">
        <h3><Layers size={16} /> Harga Bersama HSD / AHSP</h3>
        <p className="multi-harga-note">
          Harga yang diterapkan di satu lingkup menjadi harga proyek pada setiap sheet di bawahnya dan otomatis
          dipakai AHSP terkait. Harga manual, pin dan node terkunci tidak pernah ditimpa diam-diam.
          {!p.multiRab && " Proyek tunggal: harga berlaku untuk proyek ini."}
        </p>
      </header>

      <div className="multi-harga-isi">
        <div className="multi-harga-kiri">
          <div className="multi-harga-subjudul">
            <span>HSD terpakai ({daftarPakai.length})</span>
            <label className="multi-harga-cari">
              <Search size={13} />
              <input aria-label="Cari HSD terpakai" placeholder="Cari nama, kode, ID…" value={cari} onChange={(e) => setCari(e.target.value)} />
            </label>
          </div>
          {daftarTampil.length === 0 ? (
            <p className="multi-harga-kosong" data-testid="multi-harga-kosong">
              Belum ada HSD terpakai. Pilih AHSP / isi harga dari panel RAB atau Pustaka Harga lebih dahulu.
            </p>
          ) : (
            <div className="multi-harga-tabel-wrap">
              <table className="multi-harga-tabel" data-testid="multi-harga-daftar">
                <thead>
                  <tr><th>Sumber daya</th><th>Satuan</th><th>Sheet</th><th>Harga</th></tr>
                </thead>
                <tbody>
                  {daftarTampil.map((x) => (
                    <tr
                      key={x.resourceId}
                      className={x.resourceId === sumberId ? "pilih" : ""}
                      onClick={() => pilihSumber(x)}
                      data-testid={`multi-harga-baris-${x.resourceId}`}
                    >
                      <td>
                        <button type="button" className="multi-harga-taut" onClick={() => pilihSumber(x)}>
                          {x.identitas.nama || x.resourceId}
                        </button>
                        <div className="multi-harga-meta">
                          {x.identitas.kode && <span>{x.identitas.kode}</span>}
                          <span>{x.resourceId}</span>
                          {x.identitas.wilayah && <span>wil. {x.identitas.wilayah}</span>}
                          {x.identitas.periode && <span>{x.identitas.periode}</span>}
                          {(x.identitas.min !== undefined || x.identitas.max !== undefined) && (
                            <span>rentang {angka(x.identitas.min ?? null)}–{angka(x.identitas.max ?? null)}</span>
                          )}
                        </div>
                        {x.konflik && <div className="multi-harga-masalah"><CircleAlert size={12} /> {x.konflik}</div>}
                      </td>
                      <td>{x.identitas.satuan || "?"}</td>
                      <td>{x.sheetIds.length}</td>
                      <td>
                        {[...new Set(x.hargaPerSheet.map((s) => (s.harga === null ? "—" : rp(s.harga))))].slice(0, 3).join(" / ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {penjelasanLokal.length > 0 && (
            <div className="multi-harga-lokal" data-testid="multi-harga-override-lokal">
              <h4><Lock size={13} /> Harga lokal yang menutupi HSD bersama</h4>
              <ul>
                {penjelasanLokal.map(({ s, j }) => (
                  <li key={s.nodeId}><b>{s.nama}</b>: {j.pesan}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <form className="multi-harga-kanan" onSubmit={(e) => { e.preventDefault(); hitung(); }} aria-label="Identitas dan lingkup HSD">
          <h4>Identitas HSD</h4>
          <div className="multi-harga-bidang">
            <label htmlFor="mh-kode">Kode universal</label>
            <input id="mh-kode" value={identitas.kode} onChange={(e) => ubahIdentitas({ kode: e.target.value })} placeholder="mis. L.01" />
            <label htmlFor="mh-nama">Nama</label>
            <input id="mh-nama" value={identitas.nama} onChange={(e) => ubahIdentitas({ nama: e.target.value })} placeholder="mis. Pekerja" />
            <label htmlFor="mh-jenis">Jenis</label>
            <select id="mh-jenis" value={identitas.jenis} onChange={(e) => ubahIdentitas({ jenis: e.target.value as IdentitasHsd["jenis"] })}>
              {JENIS.map((x) => <option key={x.v} value={x.v}>{x.t}</option>)}
            </select>
            <label htmlFor="mh-satuan">Satuan</label>
            <input id="mh-satuan" value={identitas.satuan} onChange={(e) => ubahIdentitas({ satuan: e.target.value })} placeholder="mis. OH" />
            <label htmlFor="mh-sumber">ID asli sumber</label>
            <input id="mh-sumber" value={identitas.sumberId} onChange={(e) => ubahIdentitas({ sumberId: e.target.value })} placeholder="mis. tenaga:3939" />
            <label htmlFor="mh-resource">ID sumber daya proyek</label>
            <input id="mh-resource" value={identitas.resourceId} onChange={(e) => ubahIdentitas({ resourceId: e.target.value })} placeholder="mis. TRDB:1801:tenaga:3939" />
            <label htmlFor="mh-wilayah">Wilayah (4 digit)</label>
            <input id="mh-wilayah" inputMode="numeric" maxLength={4} value={identitas.wilayah} onChange={(e) => ubahIdentitas({ wilayah: e.target.value.replace(/\D/g, "").slice(0, 4) })} placeholder={areaAktif || "mis. 3374"} />
            <label htmlFor="mh-periode">Periode dokumen</label>
            <input id="mh-periode" value={identitas.periode} onChange={(e) => ubahIdentitas({ periode: e.target.value })} placeholder="mis. 2026 (kosong = belum terbukti)" />
            <label htmlFor="mh-min">Rentang min</label>
            <input id="mh-min" inputMode="numeric" value={identitas.min === undefined ? "" : String(identitas.min)} onChange={(e) => { const n = parseNum(e.target.value); ubahIdentitas({ min: e.target.value.trim() === "" ? undefined : n ?? undefined }); }} />
            <label htmlFor="mh-max">Rentang max</label>
            <input id="mh-max" inputMode="numeric" value={identitas.max === undefined ? "" : String(identitas.max)} onChange={(e) => { const n = parseNum(e.target.value); ubahIdentitas({ max: e.target.value.trim() === "" ? undefined : n ?? undefined }); }} />
          </div>

          <fieldset className="multi-harga-lingkup">
            <legend>Lingkup penerapan</legend>
            {LINGKUP.map((x) => (
              <label key={x.v} className="multi-harga-radio">
                <input
                  type="radio"
                  name="mh-lingkup"
                  value={x.v}
                  checked={lingkupJenis === x.v}
                  disabled={!p.multiRab && x.v !== "proyek"}
                  onChange={() => { setLingkupJenis(x.v); setLingkupNode(""); resetPratinjau(); }}
                /> {x.t}
              </label>
            ))}
            {lingkupJenis !== "proyek" && p.multiRab && (
              <select aria-label="Node lingkup" value={lingkupNode} onChange={(e) => { setLingkupNode(e.target.value); resetPratinjau(); }}>
                <option value="">— pilih {lingkupJenis} —</option>
                {nodePilihan.map((n) => <option key={n.id} value={n.id}>{n.name || n.id}</option>)}
              </select>
            )}
          </fieldset>

          <div className="multi-harga-harga">
            <label htmlFor="mh-harga">Harga baru (Rp)</label>
            <input
              id="mh-harga" inputMode="decimal" value={hargaTeks}
              onChange={(e) => { setHargaTeks(e.target.value); resetPratinjau(); }}
              placeholder="mis. 200000"
            />
            <span className="multi-harga-meta" aria-live="polite">
              {hargaTeks.trim() === "" ? "Belum diisi (tidak dianggap 0)" : hargaNum === null ? "Bukan angka yang dikenali" : `Rp ${rp(hargaNum)}`}
              {identitas.min !== undefined && identitas.max !== undefined && hargaNum !== null && (hargaNum < identitas.min || hargaNum > identitas.max) && (
                <span className="multi-harga-masalah"><AlertTriangle size={12} /> di luar rentang Rp {rp(identitas.min)}–{rp(identitas.max)} (tetap diterapkan apa adanya)</span>
              )}
            </span>
          </div>

          <button type="submit" className="multi-harga-tombol" data-testid="multi-harga-pratinjau-tombol">
            <ShieldCheck size={14} /> Pratinjau dampak
          </button>
        </form>
      </div>

      {pratinjau && (
        <div className="multi-harga-pratinjau" data-testid="multi-harga-pratinjau" aria-live="polite">
          <div className="multi-harga-ringkas">
            <h4>Dampak harga bersama</h4>
            <div className="multi-harga-angka">
              <div><span>Proyek sebelum</span><b>{angka(pratinjau.proyek.sebelum)}</b></div>
              <div><span>Proyek sesudah</span><b>{angka(pratinjau.proyek.sesudah)}</b></div>
              <div><span>Selisih</span><b className={pratinjau.proyek.delta > 0 ? "naik" : pratinjau.proyek.delta < 0 ? "turun" : ""}>{pratinjau.proyek.delta === 0 ? "Rp 0" : `${pratinjau.proyek.delta > 0 ? "+" : "−"}Rp ${rp(Math.abs(pratinjau.proyek.delta))}`}</b></div>
              <div><span>Sheet</span><b>{pratinjau.daftar.filter((d) => d.status === "berubah").length} berubah · {pratinjau.daftar.filter((d) => d.status === "siap").length} disiapkan</b></div>
            </div>
            {pratinjau.peringatan.length > 0 && (
              <ul className="multi-harga-daftar warn" data-testid="multi-harga-peringatan">
                {pratinjau.peringatan.map((w, i) => <li key={i}><AlertTriangle size={12} /> {w}</li>)}
              </ul>
            )}
            {pratinjau.galat.length > 0 && (
              <ul className="multi-harga-daftar err" data-testid="multi-harga-galat">
                {pratinjau.galat.map((g, i) => <li key={i}><CircleAlert size={12} /> {g}</li>)}
              </ul>
            )}
          </div>

          {pratinjau.perGedung.length > 0 && (
            <div className="multi-harga-tabel-wrap">
              <table className="multi-harga-tabel" data-testid="multi-harga-per-gedung">
                <caption>Dampak per gedung</caption>
                <thead><tr><th>Gedung</th><th>Sheet</th><th>Sebelum</th><th>Sesudah</th><th>Selisih</th></tr></thead>
                <tbody>
                  {pratinjau.perGedung.map((g) => (
                    <tr key={g.id}>
                      <td>{g.nama}</td><td>{g.sheet}</td><td>{angka(g.sebelum)}</td><td>{angka(g.sesudah)}</td>
                      <td className={g.delta > 0 ? "naik" : g.delta < 0 ? "turun" : ""}>{g.delta === 0 ? "Rp 0" : `${g.delta > 0 ? "+" : "−"}Rp ${rp(Math.abs(g.delta))}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="multi-harga-tabel-wrap">
            <table className="multi-harga-tabel" data-testid="multi-harga-per-sheet">
              <caption>Dampak per sheet</caption>
              <thead><tr><th>Sheet</th><th>Status</th><th>Harga</th><th>Total sebelum</th><th>Total sesudah</th><th>Alasan</th></tr></thead>
              <tbody>
                {pratinjau.daftar.slice(0, 200).map((d) => (
                  <tr key={d.nodeId} data-status={d.status}>
                    <td>{d.jalur}</td>
                    <td><Chip tone={STATUS_TONE[d.status]}>{STATUS_LABEL[d.status]}</Chip></td>
                    <td>{angka(d.hargaSebelum)} → {angka(d.hargaSesudah)}</td>
                    <td>{angka(d.totalSebelum)}</td>
                    <td>{angka(d.totalSesudah)}</td>
                    <td className="multi-harga-alasan">{d.alasan}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pratinjau.daftar.length > 200 && <p className="multi-harga-meta">Menampilkan 200 dari {pratinjau.daftar.length} sheet (ringkasan di atas mencakup semua).</p>}
          </div>

          {pratinjau.manualTertahan.length > 0 && (
            <label className="multi-harga-konfirmasi" data-testid="multi-harga-konfirmasi-manual">
              <input type="checkbox" checked={izinkanManual} onChange={(e) => centangManual(e.target.checked)} />
              Saya mengonfirmasi mengganti {pratinjau.manualTertahan.length} harga manual pada sheet terpilih
              ({pratinjau.manualTertahan.slice(0, 5).join(", ")}{pratinjau.manualTertahan.length > 5 ? ", …" : ""}). Konfirmasi ini terpisah dari penerapan.
            </label>
          )}

          <div className="multi-harga-aksi">
            <button
              type="button"
              className="multi-harga-tombol utama"
              data-testid="multi-harga-terapkan"
              disabled={!pratinjau.bisaTerapkan}
              onClick={terapkan}
            >
              <Check size={14} /> Terapkan {pratinjau.daftar.filter((d) => d.status === "berubah" || d.status === "siap").length} sheet (satu undo)
            </button>
            <button type="button" className="multi-harga-tombol" onClick={() => setPratinjau(null)}>Tutup pratinjau</button>
            <span className="multi-harga-meta">
              <Info size={12} /> {pratinjau.bisaTerapkan ? "Pin, kunci dan pengecualian tetap dihormati." : "Lengkapi galat atau centang konfirmasi manual untuk menerapkan."}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
