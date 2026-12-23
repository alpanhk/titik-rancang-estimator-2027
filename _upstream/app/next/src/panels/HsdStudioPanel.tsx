"use client";
import { useMemo, useState } from "react";
import {
  Check, CircleAlert, Database, FileSpreadsheet, History, Lock, LockOpen, Percent, RotateCcw, Search, ShieldCheck, TriangleAlert, Upload,
} from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { EMBEDDED_DB_VERSION, PRICE_BOOKS, verifyAhspDatabaseCompleteness } from "@/data/master";
import { freezeProjectSnapshot, projectResources } from "@/domain/compute";
import {
  applyHsdUpdate,
  bulkAdjustHsdByFactor,
  currentEffectiveResourcePrice,
  diagnoseProjectHsdAndAhsp,
  parseHsdDelimitedText,
  parseHsdXlsxBytes,
  previewHsdUpdate,
  rollbackHsdSnapshot,
  setHistoricalLock,
  toggleResourceLock,
  type HsdImpactPreview,
} from "@/domain/hsdManager";
import type { HsdDatasetMeta } from "@/domain/types";
import { toast } from "@/state/app";
import { mutate, useProject } from "@/state/project";
import type { PanelProps } from "./common";

const SAMPLE_METRO_CSV = [
  "Kode;Uraian Sumber Daya;Spesifikasi;Satuan;Harga Satuan;Sumber Harga",
  "L01;Pekerja;Pekerja konstruksi umum Kota Metro;OH;115000;Simulasi SSH Kota Metro TA 2027",
  "L02;Tukang batu;Tukang pasangan batu & keramik;OH;145000;Simulasi SSH Kota Metro TA 2027",
  "L03;Tukang kayu;Tukang kayu bekisting & atap;OH;145000;Simulasi SSH Kota Metro TA 2027",
  "L04;Tukang besi;Tukang pembesian tulangan;OH;145000;Simulasi SSH Kota Metro TA 2027",
  "L07;Mandor;Mandor lapangan;OH;172000;Simulasi SSH Kota Metro TA 2027",
  "M01;Semen Portland;Semen Portland Tipe I / PCC 50 kg;zak50;73000;Survei Toko Material Metro Pusat 2027",
  "M02;Pasir beton;Pasir beton Gunung Sugih / Lampung;m³;295000;Survei Quarry Lampung 2027",
  "M03;Kerikil / split 2-3 cm;Batu pecah mesin Tanjungan Lampung;m³;330000;Survei Quarry Lampung 2027",
  "M06;Beton ready mix fc' 25 MPa;Ready mix K-300 batching plant Metro/Natar;m³;1035000;Batching Plant Lampung 2027",
  "M07;Besi beton ulir BjTS 420;Baja tulangan sirip SNI 2052;kg;12800;Distributor Besi Bandar Lampung 2027",
  "M13;Bata ringan AAC t=10 cm;Bata ringan AAC grade A;m³;765000;Distributor Lampung 2027",
  "M63;Baja profil WF / IWF SS400;Profil WF kuda-kuda aula SS400;kg;17100;Distributor Baja Lampung 2027",
].join("\n");

export function HsdStudioPanel(_?: PanelProps) {
  const p = useProject();
  const [subTab, setSubTab] = useState<"update" | "locks" | "history" | "completeness">("update");
  const [provinsi, setProvinsi] = useState(p?.hsdMeta?.provinsi || "Lampung");
  const [kabKota, setKabKota] = useState(p?.hsdMeta?.kabupatenKota || "Kota Metro");
  const [tahun, setTahun] = useState<number>(p?.hsdMeta?.tahun || 2027);
  const [periode, setPeriode] = useState(p?.hsdMeta?.periode || "Semester I 2027");
  const [sumberHarga, setSumberHarga] = useState(p?.hsdMeta?.sumberHarga || "Simulasi Demonstrasi · SSH/HSD Kota Metro, Provinsi Lampung");
  const [versiDb, setVersiDb] = useState(p?.hsdMeta?.versiDatabase || EMBEDDED_DB_VERSION);
  const [statusVerif, setStatusVerif] = useState<HsdDatasetMeta["statusVerifikasi"]>(p?.hsdMeta?.statusVerifikasi || "simulasi-demo");

  const [csvText, setCsvText] = useState("");
  const [bulkKind, setBulkKind] = useState<"all" | "upah" | "bahan" | "alat">("all");
  const [bulkPct, setBulkPct] = useState<number>(3.5);
  const [preview, setPreview] = useState<HsdImpactPreview | null>(null);
  const [srcFilter, setSrcFilter] = useState("");

  const completeness = useMemo(() => verifyAhspDatabaseCompleteness(), []);
  const diag = useMemo(() => (p ? diagnoseProjectHsdAndAhsp(p) : null), [p]);

  if (!p) return null;

  const meta: HsdDatasetMeta = {
    provinsi,
    kabupatenKota: kabKota,
    tahun,
    periode,
    sumberHarga,
    versiDatabase: versiDb,
    statusVerifikasi: statusVerif,
  };

  const resources = projectResources(p).filter((r) => r.id !== "T01");
  const locked = p.lockedResources ?? {};

  const handleRunCsvPreview = (raw: string) => {
    const parsed = parseHsdDelimitedText(raw);
    if (!parsed.length) {
      toast("Data CSV/TSV kosong atau tidak memiliki baris sumber daya");
      return;
    }
    setPreview(previewHsdUpdate(p, parsed, meta));
  };

  const handleFileUpload = async (file: File) => {
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".xlsx")) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const candidates = await parseHsdXlsxBytes(buf);
      if (!candidates.length) {
        toast("Berkas Excel (.xlsx) tidak berisi baris HSD yang dapat dibaca");
        return;
      }
      setPreview(previewHsdUpdate(p, candidates, meta));
      toast(`Pratinjau impor Excel "${file.name}" (${candidates.length} baris) siap diperiksa`);
    } else {
      const txt = await file.text();
      setCsvText(txt);
      handleRunCsvPreview(txt);
      toast(`Pratinjau impor CSV "${file.name}" siap diperiksa`);
    }
  };

  const handleApplyPreview = () => {
    if (!preview) return;
    if (preview.projectHistoricalLocked) {
      toast("Proyek sedang dikunci historis — buka kunci snapshot proyek terlebih dahulu");
      return;
    }
    if (preview.acceptedCount === 0) {
      toast("Tidak ada baris valid yang dapat diterapkan");
      return;
    }
    const ok = mutate(
      `Perbarui HSD ${meta.kabupatenKota} (${preview.acceptedCount} sumber daya)`,
      (cur) => applyHsdUpdate(cur, preview),
    );
    if (ok) {
      setPreview(null);
      toast(`HSD berhasil diperbarui (${preview.acceptedCount} sumber daya) — ID sumber daya & relasi AHSP 100% utuh`);
    }
  };

  const toggleHistoricalLock = () => {
    if (p.snapshotProyek) {
      mutate("Buka kunci historis harga proyek", (cur) => {
        return setHistoricalLock(cur, null);
      });
      toast("Kunci historis proyek dibuka — harga kembali mengikuti HSD aktif");
    } else {
      const iso = new Date().toISOString();
      mutate("Kunci historis harga proyek (Snapshot Pin)", (cur) =>
        setHistoricalLock(cur, (q) => freezeProjectSnapshot(q, {
          datasetId: meta.kabupatenKota.toUpperCase().replace(/\s+/g, "-"),
          versiDatasetDipin: meta.versiDatabase,
          schemaVersion: "6",
          dikunciPada: iso,
          hashSnapshot: `PIN-${Date.now().toString(16).toUpperCase()}`,
          statusVerifikasiSaatPin: meta.statusVerifikasi,
        })),
      );
      toast("Proyek dikunci historis — pembaruan HSD tidak akan mengubah proyek ini sampai kunci dibuka");
    }
  };

  return (
    <div className="pan" data-testid="hsd-studio-panel">
      <div className="ptool wrap">
        <Database />
        <b>Manajemen HSD Wilayah &amp; Master Sumber Daya</b>
        <div className="seg">
          <button className={cls(subTab === "update" && "on")} onClick={() => setSubTab("update")}>
            Impor &amp; Update HSD
          </button>
          <button className={cls(subTab === "locks" && "on")} onClick={() => setSubTab("locks")}>
            Proteksi &amp; Sumber ({Object.keys(locked).length})
          </button>
          <button className={cls(subTab === "history" && "on")} onClick={() => setSubTab("history")}>
            Riwayat &amp; Rollback ({p.hsdHistory?.length ?? 0})
          </button>
          <button className={cls(subTab === "completeness" && "on")} onClick={() => setSubTab("completeness")}>
            Bukti Database ({completeness.ahspCount} AHSP)
          </button>
        </div>
        <span className="grow" />
        <button type="button" className={cls("btn sm", p.snapshotProyek && "primary")} onClick={toggleHistoricalLock}>
          {p.snapshotProyek ? <Lock /> : <LockOpen />}
          {p.snapshotProyek ? "Terkunci Historis (Buka)" : "Kunci Historis Proyek"}
        </button>
      </div>

      <div className="pan-body pad">
        {p.snapshotProyek && (
          <div className="notice" role="status">
            <Lock /> <b>Kunci Historis Proyek Aktif</b> sejak {p.snapshotProyek.dikunciPada.slice(0, 19).replace("T", " ")} (Versi:{" "}
            {p.snapshotProyek.versiDatasetDipin}). Pembaruan HSD ditahan agar nilai historis proyek tetap terlindungi.
          </div>
        )}

        {subTab === "update" && (
          <>
            <div className="kgrid">
              <label className="kcell">
                <span>Provinsi</span>
                <input className="ni" value={provinsi} onChange={(e) => setProvinsi(e.target.value)} />
              </label>
              <label className="kcell">
                <span>Kabupaten / Kota</span>
                <input className="ni" value={kabKota} onChange={(e) => setKabKota(e.target.value)} />
              </label>
              <label className="kcell">
                <span>Tahun &amp; Periode</span>
                <div style={{ display: "flex", gap: 4 }}>
                  <input className="ni num" style={{ width: 62 }} type="number" value={tahun} onChange={(e) => setTahun(Number(e.target.value) || 2027)} />
                  <input className="ni" value={periode} onChange={(e) => setPeriode(e.target.value)} />
                </div>
              </label>
              <label className="kcell">
                <span>Sumber Harga</span>
                <input className="ni" value={sumberHarga} onChange={(e) => setSumberHarga(e.target.value)} />
              </label>
              <label className="kcell">
                <span>Versi Database &amp; Status</span>
                <div style={{ display: "flex", gap: 4 }}>
                  <input className="ni" value={versiDb} onChange={(e) => setVersiDb(e.target.value)} />
                  <select className="ni" value={statusVerif} onChange={(e) => setStatusVerif(e.target.value as HsdDatasetMeta["statusVerifikasi"])}>
                    <option value="simulasi-demo">Simulasi Demo</option>
                    <option value="terverifikasi-aktual">Terverifikasi Aktual</option>
                    <option value="campuran">Campuran</option>
                  </select>
                </div>
              </label>
            </div>

            <div className="ptool wrap" style={{ border: "1px solid var(--line)", borderRadius: 2 }}>
              <b>1. Impor Excel (.xlsx) / CSV HSD:</b>
              <label className="btn sm" style={{ cursor: "pointer" }}>
                <Upload /> Pilih Berkas .xlsx / .csv
                <input
                  type="file"
                  accept=".xlsx,.csv,.tsv,.txt"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFileUpload(f);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  setProvinsi("Lampung");
                  setKabKota("Kota Metro");
                  setTahun(2027);
                  setPeriode("Semester I 2027");
                  setCsvText(SAMPLE_METRO_CSV);
                  handleRunCsvPreview(SAMPLE_METRO_CSV);
                }}
              >
                <FileSpreadsheet /> Muat Contoh HSD Kota Metro ( termasuk Konversi zak→kg )
              </button>
              <span className="sep" />
              <b>2. Penyesuaian Massal (%):</b>
              <select className="ni" style={{ width: 110 }} value={bulkKind} onChange={(e) => setBulkKind(e.target.value as typeof bulkKind)}>
                <option value="all">Semua SDA</option>
                <option value="upah">Tenaga (Upah)</option>
                <option value="bahan">Material (Bahan)</option>
                <option value="alat">Peralatan (Alat)</option>
              </select>
              <input
                className="ni num"
                style={{ width: 64 }}
                type="number"
                step="0.5"
                value={bulkPct}
                onChange={(e) => setBulkPct(Number(e.target.value))}
              />
              <span>%</span>
              <button
                type="button"
                className="btn sm"
                onClick={() => setPreview(bulkAdjustHsdByFactor(p, { kind: bulkKind, pctChange: bulkPct, meta }))}
              >
                <Percent /> Pratinjau Massal
              </button>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span className="muted small">
                Tempel langsung dari Microsoft Excel (ID/Kode, Uraian, Spesifikasi, Satuan, Harga) lalu klik Pratinjau Dampak:
              </span>
              <textarea
                className="ni"
                style={{ height: 74, fontFamily: "ui-monospace, Consolas, monospace", padding: 6 }}
                placeholder="Kode;Uraian;Spesifikasi;Satuan;Harga&#10;M01;Semen Portland;PCC 50kg;zak50;73000"
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
              />
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="btn sm" disabled={!csvText.trim()} onClick={() => handleRunCsvPreview(csvText)}>
                  Pratinjau Pencocokan &amp; Dampak RAB
                </button>
                {csvText && (
                  <button type="button" className="btn sm" onClick={() => { setCsvText(""); setPreview(null); }}>
                    Bersihkan
                  </button>
                )}
              </div>
            </div>

            {preview && (
              <div style={{ border: "1px solid var(--acc3)", background: "#fafdfd", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <b>Pratinjau Dampak Pembaruan HSD ({preview.meta.kabupatenKota}, {preview.meta.provinsi}):</b>
                  <span className="chip ok"><Check /> {preview.acceptedCount} cocok &amp; siap</span>
                  {preview.lockedSkippedCount > 0 && <span className="chip warn"><Lock /> {preview.lockedSkippedCount} terkunci dilindungi</span>}
                  {preview.missingPriceWarnings.length > 0 && <span className="chip err"><CircleAlert /> {preview.missingPriceWarnings.length} harga kosong/tidak sah (ditolak, bukan Rp0)</span>}
                  {preview.unmappedResources.length > 0 && <span className="chip warn"><TriangleAlert /> {preview.unmappedResources.length} belum terpetakan</span>}
                  {preview.conflicts.length > 0 && <span className="chip err"><CircleAlert /> {preview.conflicts.length} konflik/satuan</span>}
                  <span className="grow" />
                  <button type="button" className="btn sm primary" disabled={preview.acceptedCount === 0 || preview.projectHistoricalLocked} onClick={handleApplyPreview}>
                    Terapkan {preview.acceptedCount} Perubahan HSD
                  </button>
                  <button type="button" className="btn sm" onClick={() => setPreview(null)}>
                    Tutup Pratinjau
                  </button>
                </div>

                <div className="kgrid">
                  <div className="kcell">
                    <span>AHSP Terdampak</span>
                    <b>{preview.affectedAhspCodes.length} analisa</b>
                  </div>
                  <div className="kcell">
                    <span>Item Pekerjaan Terdampak</span>
                    <b>{preview.affectedRabItems} item</b>
                  </div>
                  <div className="kcell">
                    <span>RAB Aktif (Sebelum → Sesudah)</span>
                    <b>Rp {rp(preview.rabTotalBefore)} → Rp {rp(preview.rabTotalAfter)}</b>
                  </div>
                  <div className="kcell b">
                    <span>Total Konsolidasi Multi-RAB</span>
                    <b>Rp {rp(preview.multiRabTotalBefore)} → Rp {rp(preview.multiRabTotalAfter)}</b>
                  </div>
                </div>

                <div style={{ maxHeight: 230, overflow: "auto" }}>
                  <table className="tbl hover">
                    <thead>
                      <tr>
                        <th>Baris</th>
                        <th>ID Permanen</th>
                        <th>Sumber Daya</th>
                        <th>Metode Cocok</th>
                        <th>Sat</th>
                        <th className="num">Harga Lama</th>
                        <th className="num">Harga Baru</th>
                        <th className="num">Δ %</th>
                        <th className="num">AHSP</th>
                        <th>Keterangan / Validasi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.matched.map((m) => (
                        <tr key={`${m.rowNumber}-${m.resourceId ?? m.inputCode}`} className={cls(m.error && "neg")}>
                          <td className="num">{m.rowNumber}</td>
                          <td className="code">{m.resourceId ?? "—"}</td>
                          <td>{m.resourceName}</td>
                          <td>
                            <span className={cls("chip", m.error ? "err" : m.method === "locked" || m.method === "unmapped" ? "warn" : "ok")}>
                              {m.method}
                            </span>
                          </td>
                          <td>{m.canonicalUnit || m.inputUnit}</td>
                          <td className="num">{m.priceBefore !== null ? fmt(m.priceBefore, 0) : "—"}</td>
                          <td className="num">{m.priceAfter !== null ? fmt(m.priceAfter, 0) : "DITOLAK"}</td>
                          <td className="num">{m.deltaPct !== null ? `${m.deltaPct >= 0 ? "+" : ""}${fmt(m.deltaPct, 2)}%` : "—"}</td>
                          <td className="num">{m.affectedAhspCount}</td>
                          <td className="small">{m.error || m.warning || "Siap diterapkan"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {subTab === "locks" && (
          <>
            <div className="ptool">
              <label className="srch">
                <Search />
                <input value={srcFilter} placeholder="Cari ID, nama sumber daya, spesifikasi, atau sumber harga…" onChange={(e) => setSrcFilter(e.target.value)} />
              </label>
              <span className="muted small">
                Klik ikon kunci untuk melindungi harga manual sumber daya dari pembaruan massal atau impor HSD.
              </span>
            </div>
            {diag && (diag.missingResourceRefs.length > 0 || diag.invalidResourcePrices.length > 0) && (
              <div className="notice bad" role="alert">
                <b>Peringatan Integritas Harga:</b> {diag.missingResourceRefs.length} referensi sumber daya hilang ·{" "}
                {diag.invalidResourcePrices.length} harga sumber daya tidak positif (tidak pernah dihitung Rp0 diam-diam).
              </div>
            )}
            <table className="tbl hover">
              <thead>
                <tr>
                  <th>Kunci</th>
                  <th>ID Permanen</th>
                  <th>UID</th>
                  <th>Jenis</th>
                  <th>Uraian &amp; Spesifikasi</th>
                  <th>Sat</th>
                  <th className="num">Harga Efektif (Rp)</th>
                  <th>Status Verifikasi</th>
                </tr>
              </thead>
              <tbody>
                {resources
                  .filter(
                    (r) =>
                      !srcFilter.trim() ||
                      r.id.toLowerCase().includes(srcFilter.toLowerCase()) ||
                      r.name.toLowerCase().includes(srcFilter.toLowerCase()) ||
                      (r.spec ?? "").toLowerCase().includes(srcFilter.toLowerCase()) ||
                      (r.source ?? "").toLowerCase().includes(srcFilter.toLowerCase()),
                  )
                  .map((r) => {
                    const isLck = !!locked[r.id];
                    const eff = currentEffectiveResourcePrice(p, r);
                    const hasOv = p.priceOv?.[r.id] !== undefined;
                    return (
                      <tr key={r.id}>
                        <td>
                          <button
                            type="button"
                            className={cls("tbtn", isLck && "on")}
                            title={isLck ? "Terkunci (klik untuk membuka kunci)" : "Kunci harga sumber daya ini"}
                            onClick={() => mutate(`Toggle kunci harga ${r.id}`, (cur) => toggleResourceLock(cur, r.id))}
                          >
                            {isLck ? <Lock /> : <LockOpen />}
                          </button>
                        </td>
                        <td className="code">{r.id}</td>
                        <td className="small muted">{r.uid ?? r.id}</td>
                        <td>{r.kind}</td>
                        <td>
                          <b>{r.name}</b>
                          {r.spec && r.spec !== r.name && <div className="small muted">{r.spec}</div>}
                        </td>
                        <td>{r.unit}</td>
                        <td className="num">{fmt(eff, 0)}</td>
                        <td>
                          {isLck ? (
                            <span className="chip warn">Manual Terkunci</span>
                          ) : hasOv ? (
                            <span className="chip ok">HSD Proyek ({p.hsdMeta?.kabupatenKota ?? "Override"})</span>
                          ) : r.priceStatus === "terverifikasi-aktual" ? (
                            <span className="chip ok">Terverifikasi Aktual</span>
                          ) : (
                            <span className="simtag">SIMULASI DEMO</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </>
        )}

        {subTab === "history" && (
          <>
            <div className="sub-h">Riwayat Versi Pembaruan HSD &amp; Rollback Satu Klik</div>
            {!(p.hsdHistory?.length) ? (
              <p className="muted">Belum ada riwayat pembaruan HSD pada proyek ini. Setiap impor/pembaruan HSD otomatis menyimpan titik rollback.</p>
            ) : (
              <table className="tbl hover">
                <thead>
                  <tr>
                    <th>Versi</th>
                    <th>Waktu</th>
                    <th>Keterangan</th>
                    <th>Wilayah &amp; Periode</th>
                    <th className="num">Override Tersimpan</th>
                    <th>Tindakan</th>
                  </tr>
                </thead>
                <tbody>
                  {p.hsdHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="code">{h.version}</td>
                      <td>{h.createdAt.slice(0, 19).replace("T", " ")}</td>
                      <td>{h.label}</td>
                      <td>
                        {h.meta.kabupatenKota}, {h.meta.provinsi} · {h.meta.periode}
                      </td>
                      <td className="num">{Object.keys(h.priceOv).length}</td>
                      <td>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => {
                            if (mutate(`Rollback HSD ke ${h.version}`, (cur) => rollbackHsdSnapshot(cur, h.id))) {
                              toast(`HSD dikembalikan ke ${h.version} (${h.label})`);
                            }
                          }}
                        >
                          <RotateCcw /> Pulihkan (Rollback)
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="sub-h" style={{ marginTop: 8 }}>Daftar Buku Harga Wilayah Tersedia ({PRICE_BOOKS.length})</div>
            <table className="tbl">
              <thead>
                <tr>
                  <th>ID Buku</th>
                  <th>Provinsi</th>
                  <th>Kabupaten / Kota</th>
                  <th>Periode</th>
                  <th className="num">Indeks</th>
                  <th>Sumber &amp; Status</th>
                </tr>
              </thead>
              <tbody>
                {PRICE_BOOKS.map((b) => (
                  <tr key={b.id}>
                    <td className="code">{b.id}</td>
                    <td>{b.provinsi ?? "—"}</td>
                    <td>{b.kabupatenKota ?? b.region}</td>
                    <td>{b.period}</td>
                    <td className="num">×{fmt(b.factor, 2)}</td>
                    <td>{b.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {subTab === "completeness" && (
          <>
            <div className="notice" style={{ borderColor: "#a9d8be", background: "#eaf7f0" }}>
              <ShieldCheck /> <b>Verifikasi Integritas Database Tertanam Offline ({completeness.dbVersion}):</b>{" "}
              {completeness.valid ? "100% VALID — Nol ID ganda, nol komponen yatim, nol koefisien rusak." : "Ditemukan masalah integritas."}
            </div>
            <div className="kgrid">
              <div className="kcell b">
                <span>Total AHSP Tertanam</span>
                <b>{completeness.ahspCount} analisa unik</b>
              </div>
              <div className="kcell b">
                <span>Master Sumber Daya</span>
                <b>{completeness.resourceCount} sumber daya</b>
              </div>
              <div className="kcell">
                <span>Tenaga / Bahan / Alat</span>
                <b>{completeness.laborCount} / {completeness.materialCount} / {completeness.equipmentCount}</b>
              </div>
              <div className="kcell">
                <span>Relasi Komponen AHSP</span>
                <b>{completeness.totalComponentLinks} ikatan valid</b>
              </div>
              <div className="kcell">
                <span>Referensi Yatim / Hilang</span>
                <b>{completeness.orphanComponentRefs.length} (wajib 0)</b>
              </div>
              <div className="kcell">
                <span>Varian Spesifikasi Kode Serupa</span>
                <b>{completeness.similarCodeSpecVariants.length} keluarga</b>
              </div>
            </div>
            <div className="sub-h">Pelestarian Spesifikasi Berbeda pada Kode Keluarga Serupa</div>
            <table className="tbl">
              <thead>
                <tr>
                  <th>Keluarga Kode</th>
                  <th>Kode Varian</th>
                  <th>Spesifikasi Teknis yang Dipertahankan</th>
                </tr>
              </thead>
              <tbody>
                {completeness.similarCodeSpecVariants.map((v) => (
                  <tr key={v.family}>
                    <td className="code">{v.family}</td>
                    <td className="code">{v.codes.join(" · ")}</td>
                    <td>{v.specs.join("  |  ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
