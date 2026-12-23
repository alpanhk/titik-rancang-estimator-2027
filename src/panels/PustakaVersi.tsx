"use client";
// A22 · L5 koneksi versi & riwayat katalog.
//
// Dua komponen named export:
// - PustakaKoneksiVersi: status koneksi Database, cek paket pembaruan/pemulihan
//   lewat pemilih SQLite lokal, langkah validasi, riwayat versi lokal, penjelasan
//   alur TR-HSD/1 vs katalog SQLite.
// - PustakaBedaHarga: beda harga katalog vs proyek untuk rincian terpilih dan
//   ringkasan penguncian snapshot (hanya baca; tidak mengubah proyek).
//
// Privasi: hanya nama berkas yang DITAMPILKAN; path lengkap tetap di memori
// sesi selama dialog/validasi/aktivasi dan tidak pernah disimpan ke riwayat.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { CircleAlert, CircleCheck, Database, History, Info, RotateCcw, ShieldCheck, TriangleAlert } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import {
  catalogActivateCandidate,
  catalogValidateCandidate,
  type CatalogCandidateReport,
  type CatalogDetail,
  type CatalogStatus,
} from "@/adapters/national";
import { isDesktop, pickProjectFile } from "@/adapters/desktop";
import { toast } from "@/state/app";
import { useProject } from "@/state/project";
import {
  activeHistoryKeys,
  candidateCountDelta,
  catalogContextView,
  catalogRangesFor,
  compareCatalogToProject,
  historyFromActivation,
  historyFromCandidate,
  historyFromStatus,
  lockSummary,
  matchRestore,
  restoreGate,
  serializeCatalogHistory,
  validationSteps,
  versionRelation,
  versionRelationLabel,
  type CatalogHistory,
  type CatalogVersionEntry,
  type PriceCompareStatus,
  type PriceLock,
  type ProjectPriceOrigin,
  type ValidationState,
  type VersionRelation,
} from "@/domain/catalogVersion";
import { catalogHistoryServerSnapshot, catalogHistorySnapshot, clearBrowserCatalogHistory, parseHistorySnapshot, subscribeCatalogHistory, writeCatalogHistory } from "./pustakaVersiStore";

const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" && e.trim() ? e : "Kesalahan tidak diketahui");
const money = (n: number) => `Rp ${rp(n)}`;
const shortHash = (h: string | null) => (h ? `${h.slice(0, 8)}…` : "belum diketahui");
const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? "";
const fmtTime = (iso: string | null) => {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("id-ID");
  } catch {
    return iso;
  }
};
const COUNT_LABEL: Record<string, string> = { resources: "Sumber daya", observations: "Observasi", regions: "Wilayah", analyses: "Analisis" };
const HISTORY_SOURCE_LABEL: Record<CatalogVersionEntry["source"], string> = { status: "Status aktif", validasi: "Validasi berkas", aktivasi: "Aktivasi" };
const RELATION_TONE: Record<VersionRelation, string> = { sama: "draft", "lebih baru": "ok", "lebih lama": "warn", "paket berbeda": "warn", "tidak diketahui": "draft" };
const ORIGIN_LABEL: Record<ProjectPriceOrigin, string> = {
  pin: "Pin snapshot", manual: "Manual proyek", katalog: "Katalog terapan", override: "Override proyek", master: "Master", "tidak diketahui": "Tidak diketahui",
};
const LOCK_LABEL: Record<PriceLock, string> = {
  snapshot: "Terkunci snapshot", manual: "Manual (dilindungi)", katalog: "Dari katalog (lewat pratinjau)", "tidak ada": "Tidak terkunci",
};
const COMPARE_LABEL: Record<PriceCompareStatus, { label: string; tone: string }> = {
  "dalam-rentang": { label: "Dalam rentang katalog", tone: "ok" },
  "di-bawah": { label: "Di bawah rentang", tone: "warn" },
  "di-atas": { label: "Di atas rentang", tone: "warn" },
  "beda-satuan": { label: "Satuan berbeda (tidak dibandingkan)", tone: "err" },
  "tanpa-harga-proyek": { label: "Harga proyek belum ada", tone: "draft" },
  "tanpa-observasi": { label: "Tidak ada observasi wilayah/periode", tone: "draft" },
};

function StepIcon({ state }: { state: ValidationState }) {
  if (state === "ok") return <CircleCheck />;
  if (state === "fail") return <CircleAlert />;
  if (state === "warn") return <TriangleAlert />;
  return <Info />;
}

function listPreview(codes: string[], max = 8): string {
  if (!codes.length) return "—";
  return codes.length <= max ? codes.join(", ") : `${codes.slice(0, max).join(", ")} … (+${codes.length - max})`;
}

// =====================================================================
// Koneksi Database + cek versi + riwayat
// =====================================================================

export interface PustakaKoneksiVersiProps {
  /** Paket aktif yang sedang dipilih di panel induk. */
  packageId: string;
  /** Wilayah terpilih di panel induk. */
  region: string;
  /** Periode terpilih di panel induk. */
  period: string;
  /** Status katalog native (null = belum termuat / tidak tersedia). */
  status: CatalogStatus | null;
  /** Dipanggil SESUDAH aktivasi berhasil agar induk memuat ulang status & pemilihnya. */
  onActivated: (packageId: string) => void;
}

export function PustakaKoneksiVersi({ packageId, region, period, status, onActivated }: PustakaKoneksiVersiProps) {
  // Riwayat = sistem eksternal (localStorage) yang dilanggan, bukan state salinan.
  const historyRaw = useSyncExternalStore(subscribeCatalogHistory, catalogHistorySnapshot, catalogHistoryServerSnapshot);
  const parsedHistory = useMemo(() => parseHistorySnapshot(historyRaw), [historyRaw]);
  const history = parsedHistory.history;
  const [writeErrors, setWriteErrors] = useState<string[]>([]);

  const [checkKind, setCheckKind] = useState<"pembaruan" | "pemulihan">("pembaruan");
  const [restoreTarget, setRestoreTarget] = useState<CatalogVersionEntry | null>(null);
  const [pickedPath, setPickedPath] = useState("");
  const [pickedName, setPickedName] = useState("");
  const [report, setReport] = useState<CatalogCandidateReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirmActivate, setConfirmActivate] = useState(false);
  const [ackDifferentSha, setAckDifferentSha] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // Paket aktif yang terlihat dicatat tanpa SHA (efek menulis sistem eksternal,
  // bukan menyalin state). Entri ber-SHA yang sudah ada tidak ditimpa.
  useEffect(() => {
    if (!status) return;
    const cur = parseHistorySnapshot(catalogHistorySnapshot());
    const next = historyFromStatus(cur.history, status, new Date().toISOString());
    if (serializeCatalogHistory(next) !== serializeCatalogHistory(cur.history)) writeCatalogHistory(next);
  }, [status]);

  const recordHistory = (next: CatalogHistory) => {
    const saved = writeCatalogHistory(next);
    if (saved.ok) setWriteErrors([]);
    else setWriteErrors((prev) => (prev.includes(saved.message) ? prev : [...prev, saved.message]));
  };

  const activePkg = status?.packages.find((x) => x.id === packageId) ?? null;
  const ctx = catalogContextView(status, packageId, region, period);
  const registered = status?.packages.length ?? 0;
  const availableCount = status?.packages.filter((x) => x.available).length ?? 0;

  const relation = report ? versionRelation(activePkg ? { packageId: activePkg.id, version: activePkg.version } : null, { packageId: report.packageId, version: report.version }) : null;
  const deltas = report ? candidateCountDelta(activePkg, report) : [];
  const steps = report ? validationSteps(report, { expectedHash: checkKind === "pemulihan" ? restoreTarget?.sha256 ?? null : null }) : [];
  const restoreMatch = report && restoreTarget ? matchRestore(history, restoreTarget, report) : null;
  const gate = restoreMatch ? restoreGate(restoreMatch, ackDifferentSha) : null;
  const activeKeys = activeHistoryKeys(status);

  const resetCheck = () => {
    setReport(null);
    setPickedPath("");
    setPickedName("");
    setRestoreTarget(null);
    setConfirmActivate(false);
    setAckDifferentSha(false);
    setErr(null);
  };

  const pickAndValidate = async (target: CatalogVersionEntry | null) => {
    setErr(null);
    setConfirmActivate(false);
    setAckDifferentSha(false);
    if (!isDesktop()) {
      setErr("Pemeriksaan paket hanya di aplikasi desktop (IPC katalog) — di browser gunakan harga manual atau lanjut draf.");
      return;
    }
    const picked = await pickProjectFile("open", "paket.sqlite");
    if (picked.status === "cancelled") return;
    if (picked.status !== "ok") {
      setErr(picked.message);
      return;
    }
    setPickedPath(picked.path);
    setPickedName(baseName(picked.path));
    setCheckKind(target ? "pemulihan" : "pembaruan");
    setRestoreTarget(target);
    setBusy(true);
    try {
      const rep = await catalogValidateCandidate(picked.path, target?.sha256 ?? undefined);
      setReport(rep);
      const sameId = rep.packageId ? status?.packages.find((x) => x.id === rep.packageId) : null;
      const cur = parseHistorySnapshot(catalogHistorySnapshot()).history;
      recordHistory(historyFromCandidate(cur, rep, new Date().toISOString(), { regions: sameId?.regions, periods: sameId?.periods }));
    } catch (e) {
      setReport(null);
      setErr(`Validasi paket gagal: ${errText(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const activate = async () => {
    if (!report || !pickedPath || busy) return;
    if (gate && !gate.allowed) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await catalogActivateCandidate(pickedPath, report.sha256, true);
      toast(`Paket ${res.packageId} versi ${res.version} diaktifkan${res.replaced ? " (menggantikan versi sebelumnya)" : ""} — harga RAB tidak berubah oleh aktivasi ini`);
      const now = new Date().toISOString();
      const cur = parseHistorySnapshot(catalogHistorySnapshot()).history;
      recordHistory(historyFromActivation(historyFromStatus(cur, status, now), res, now));
      const id = res.packageId;
      resetCheck();
      onActivated(id);
    } catch (e) {
      setErr(`Aktivasi ditolak/gagal: ${errText(e)} — paket aktif sebelumnya tidak berubah`);
    } finally {
      setBusy(false);
    }
  };

  const activateAllowed = !!report?.layakAktif && (!gate || gate.allowed);

  return (
    <>
      {/* ---------- koneksi Database ---------- */}
      <div className="pz-sec" data-pv="koneksi">
        <div className="sub-h">Koneksi Database <Database /></div>
        <div className="pv-grid">
          <div className="pv-card">
            <span className="pv-k">Mode koneksi</span>
            <span className="pv-v">{isDesktop() ? "Desktop · IPC native" : "Browser · tanpa paket katalog"}</span>
            <span className="pv-s">{isDesktop() ? "Perintah katalog lewat shell Tauri (baca-saja)." : "Katalog SQLite hanya dapat dibaca di aplikasi desktop; RAB manual tetap jalan."}</span>
          </div>
          <div className="pv-card">
            <span className="pv-k">Paket terdaftar</span>
            <span className="pv-v">{registered} paket · {availableCount} tersedia</span>
            <span className="pv-s">{status?.reason ?? (registered ? "Registry katalog terbaca." : "Belum ada paket katalog terdaftar.")}</span>
          </div>
          <div className="pv-card">
            <span className="pv-k">Paket dipilih</span>
            <span className="pv-v">{ctx?.version ? `${ctx.packageId} · versi ${ctx.version}` : (packageId || "Belum ada paket")}</span>
            <span className="pv-s">
              {ctx?.available ? "Tersedia & lolos pemeriksaan." : (ctx?.reason ?? "Status paket belum termuat.")}
              {ctx?.synthetic === true ? " · SINTETIS (uji)" : ctx?.synthetic === false ? " · non-sintetis" : ""}
            </span>
          </div>
          <div className="pv-card">
            <span className="pv-k">Wilayah · Periode</span>
            <span className="pv-v">{region || "—"} · {period || "—"}</span>
            <span className="pv-s">
              Tersedia: {ctx?.regions.length ?? 0} wilayah · {ctx?.periods.length ?? 0} periode. {ctx?.regions.length ? listPreview(ctx.regions, 5) : ""}
            </span>
          </div>
          {(ctx?.counts.length ?? 0) > 0 && (
            <div className="pv-card">
              <span className="pv-k">Isi paket aktif</span>
              <span className="pv-v">{(ctx?.counts ?? []).map((c) => `${COUNT_LABEL[c.key] ?? c.key} ${fmt(c.value, 0)}`).join(" · ")}</span>
              <span className="pv-s">Angka isi katalog, bukan harga dan bukan bukti cakupan harga.</span>
            </div>
          )}
        </div>
        {!!status?.packages.length && (
          <table className="tbl">
            <thead><tr><th>Paket</th><th>Versi</th><th>Tersedia</th><th className="num">Wilayah</th><th className="num">Periode</th><th>Jenis</th><th>Alasan</th></tr></thead>
            <tbody>
              {status.packages.map((pkg) => (
                <tr key={pkg.id}>
                  <td className="code">{pkg.id}</td>
                  <td>{pkg.version}</td>
                  <td>{pkg.available ? <span className="chip ok">Ya</span> : <span className="chip err">Tidak</span>}</td>
                  <td className="num">{pkg.regions?.length ?? 0}</td>
                  <td className="num">{pkg.periods?.length ?? 0}</td>
                  <td>{pkg.synthetic === true ? "Sintetis (uji)" : pkg.synthetic === false ? "Non-sintetis" : "Tidak diketahui"}</td>
                  <td className="muted">{pkg.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* ---------- cek paket pembaruan / pemulihan ---------- */}
      <div className="pz-sec" data-pv="pembaruan">
        <div className="sub-h">Cek paket pembaruan</div>
        <div className="pz-note">
          <Info />
          <span>
            Pilih berkas SQLite lokal lalu periksa laporan validasi <b>baca-saja</b>. Tidak ada yang diaktifkan otomatis dan
            harga RAB tidak berubah. Pemilih memakai dialog berkas sistem; bila penyaring dialog menyembunyikan berkas,
            ketik nama berkas <span className="code">.sqlite</span> pada dialog. Hanya nama berkas ditampilkan, path tidak disimpan.
          </span>
        </div>
        <div className="pz-search">
          <button type="button" className="btn sm primary" data-act="pv-cek-pembaruan" aria-label="Cek paket pembaruan dari berkas SQLite lokal" disabled={busy} onClick={() => void pickAndValidate(null)}>
            Cek paket pembaruan…
          </button>
          {report && <button type="button" className="btn sm" aria-label="Tutup laporan validasi paket" onClick={resetCheck}>Tutup laporan</button>}
          {pickedName && <span className="muted">Berkas pilihan: {pickedName}</span>}
        </div>
        {busy && <div className="pz-note"><Info /><span>Memvalidasi paket… (baca-saja)</span></div>}
        {err && <div className="pz-note warn" role="alert"><CircleAlert /><span>{err}</span></div>}

        {report && (
          <div className="pz-detail" data-pv="laporan-validasi">
            <div className="pz-detail-h">
              <b>Laporan validasi kandidat</b>
              <span className="muted">{report.fileName || pickedName} · {fmt(report.bytes / 1024, 1)} KB · SHA-256 {shortHash(report.sha256)}</span>
              {report.layakAktif
                ? <span className="chip ok"><CircleCheck /> Layak aktif</span>
                : <span className="chip err"><CircleAlert /> Tidak layak</span>}
              {report.synthetic === true
                ? <span className="chip warn">Sintetis (uji)</span>
                : report.synthetic === false
                  ? <span className="chip">Non-sintetis</span>
                  : <span className="chip draft">Sintetis tidak diketahui</span>}
              {relation && <span className={cls("chip", RELATION_TONE[relation])}>{versionRelationLabel(relation)}</span>}
              {checkKind === "pemulihan" && <span className="chip">Mode pemulihan riwayat</span>}
            </div>

            <div className="pv-steps" data-pv="langkah-validasi">
              {steps.map((s) => (
                <div key={s.key} className={cls("pv-step", `is-${s.state}`)} data-step={s.key} data-state={s.state}>
                  <StepIcon state={s.state} />
                  <div className="main">
                    <div className="t">{s.label}</div>
                    <div className="s">{s.detail}</div>
                  </div>
                </div>
              ))}
            </div>

            <div className="pv-grid" style={{ padding: "0 8px 6px" }}>
              <div className="pv-card">
                <span className="pv-k">Paket aktif sekarang</span>
                <span className="pv-v">{activePkg ? `${activePkg.id} · ${activePkg.version}` : "Belum ada paket aktif"}</span>
                <span className="pv-s">{activePkg ? `${activePkg.available ? "Tersedia" : "Tidak tersedia"} · ${activePkg.regions?.length ?? 0} wilayah · ${activePkg.periods?.length ?? 0} periode` : "Katalog kosong sah; RAB manual tetap jalan."}</span>
              </div>
              <div className="pv-card">
                <span className="pv-k">Paket kandidat</span>
                <span className="pv-v">{report.packageId ?? "ID tidak terbaca"} · {report.version ?? "versi tidak terbaca"}</span>
                <span className="pv-s">{versionRelationLabel(relation ?? "tidak diketahui")}</span>
              </div>
              <div className="pv-card">
                <span className="pv-k">Wilayah/periode kandidat</span>
                <span className="pv-v">Diperiksa setelah aktivasi</span>
                <span className="pv-s">Validasi native mengembalikan agregat, bukan daftar wilayah/periode. Tidak ditebak dari isi berkas.</span>
              </div>
            </div>

            <table className="tbl">
              <thead><tr><th>Beda isi paket</th><th className="num">Aktif</th><th className="num">Kandidat</th><th className="num">Selisih</th></tr></thead>
              <tbody>
                {deltas.map((d) => (
                  <tr key={d.key}>
                    <td>{d.label}</td>
                    <td className="num">{d.before === null ? "tidak dilaporkan" : fmt(d.before, 0)}</td>
                    <td className="num">{fmt(d.after, 0)}</td>
                    <td className="num">{d.delta === null ? "—" : `${d.delta > 0 ? "+" : ""}${fmt(d.delta, 0)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="pz-note">
              <Info />
              <span>
                Ini <b>beda isi (agregat)</b>, bukan beda harga per baris. Harga kandidat tidak dibaca UI sebelum aktivasi;
                sesudah aktivasi bandingkan harga katalog aktif dengan harga proyek di bagian “Beda harga & penguncian snapshot”.
              </span>
            </div>

            {report.alasan.length > 0 && (
              <div className="pz-note warn" role="alert"><CircleAlert /><span><b>Alasan native:</b> {report.alasan.join("; ")}</span></div>
            )}

            {restoreMatch && (
              <div className={cls("pz-note", restoreMatch.level === "sha" ? "" : "warn")} data-pv="pemulihan" role="note">
                {restoreMatch.level === "sha" ? <CircleCheck /> : <TriangleAlert />}
                <span>
                  <b>Pemulihan riwayat {restoreTarget?.packageId} versi {restoreTarget?.version}:</b> {restoreMatch.reason}.
                  {gate && !gate.allowed ? ` ${gate.reason}.` : ""}
                </span>
                {restoreMatch.level === "identitas" && (
                  <label className="pv-ack">
                    <input type="checkbox" checked={ackDifferentSha} onChange={(e) => setAckDifferentSha(e.target.checked)} />
                    Saya mengakui berkas berbeda dari catatan riwayat
                  </label>
                )}
              </div>
            )}

            {!confirmActivate ? (
              <div className="pv-actions">
                <span className="muted">Aktivasi adalah langkah terpisah; harga RAB tidak disentuh.</span>
                <span className="grow" />
                <button
                  type="button"
                  className="btn sm primary"
                  data-act="pv-periksa-aktivasi"
                  aria-label="Periksa aktivasi paket kandidat"
                  disabled={!activateAllowed || busy}
                  title={!report.layakAktif ? "Paket belum layak aktif" : gate && !gate.allowed ? gate.reason : "Lanjut ke konfirmasi aktivasi"}
                  onClick={() => setConfirmActivate(true)}
                >
                  Periksa aktivasi
                </button>
              </div>
            ) : (
              <div className="pz-note warn" role="alert" data-pv="konfirmasi-aktivasi">
                <TriangleAlert />
                <span>
                  <b>Aktifkan paket {report.packageId} versi {report.version}?</b> Paket aktif dengan ID sama akan digantikan.
                  Harga RAB yang ada <b>tidak berubah</b> oleh aktivasi ini; penerapan harga tetap lewat pratinjau panel harga katalog.
                </span>
                <button type="button" className="btn sm" aria-label="Batalkan aktivasi paket (koneksi versi)" disabled={busy} onClick={() => setConfirmActivate(false)}>Batal</button>
                <button type="button" className="btn sm primary" data-act="pv-aktifkan" aria-label="Ya, aktifkan paket (koneksi versi)" disabled={busy || !activateAllowed} onClick={() => void activate()}>Ya, aktifkan paket</button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ---------- riwayat versi lokal ---------- */}
      <div className="pz-sec" data-pv="riwayat">
        <div className="sub-h">Riwayat versi lokal <History /> <span className="chip">{history.entries.length}</span></div>
        <div className="pz-note">
          <Info />
          <span>
            Menyimpan metadata paket saja (ID, versi, SHA-256, wilayah, periode, jumlah) di penyimpanan lokal browser.
            <b> Tidak ada path/ nama berkas/ rahasia</b> yang disimpan. Pemulihan selalu meminta berkas SQLite lagi lalu
            memvalidasinya ulang; tidak ada pemulihan diam-diam.
          </span>
        </div>
        {[...parsedHistory.errors, ...writeErrors].map((e, i) => <div key={i} className="pz-note warn" role="alert"><CircleAlert /><span>{e}</span></div>)}
        {history.entries.length === 0 ? (
          <div className="pz-note"><Info /><span>Belum ada riwayat. Paket aktif dan paket yang divalidasi akan tercatat di sini.</span></div>
        ) : (
          <table className="tbl">
            <thead><tr><th>Paket · versi</th><th>SHA-256</th><th>Wilayah/periode</th><th>Catatan dari</th><th>Tercatat</th><th>Status</th><th /></tr></thead>
            <tbody>
              {history.entries.map((e) => {
                const key = `${e.packageId}\u0000${e.version}`;
                const isActive = activeKeys.has(key);
                return (
                  <tr key={`${key}\u0000${e.sha256 ?? ""}`}>
                    <td><span className="code">{e.packageId}</span> · {e.version}</td>
                    <td className="muted" title={e.sha256 ?? ""}>{shortHash(e.sha256)}</td>
                    <td>{e.regions.length} wilayah · {e.periods.length} periode</td>
                    <td>{HISTORY_SOURCE_LABEL[e.source]}</td>
                    <td>{fmtTime(e.recordedAt)}</td>
                    <td>{isActive ? <span className="chip ok" title="Dicocokkan dari ID+versi; registry status tidak memberi SHA">aktif</span> : <span className="chip draft">tidak aktif</span>}</td>
                    <td>
                      <button type="button" className="btn sm" data-act="pv-pulihkan" aria-label={`Pulihkan paket ${e.packageId} versi ${e.version}`} disabled={busy} onClick={() => void pickAndValidate(e)}>
                        <RotateCcw /> Pulihkan…
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="pz-search">
          {confirmClear ? (
            <>
              <span className="muted">Kosongkan seluruh riwayat versi lokal?</span>
              <button type="button" className="btn sm" onClick={() => setConfirmClear(false)}>Batal</button>
              <button
                type="button"
                className="btn sm"
                data-act="pv-kosongkan-riwayat"
                onClick={() => {
                  const res = clearBrowserCatalogHistory();
                  setWriteErrors(res.ok ? [] : (prev) => [...prev, res.message]);
                  setConfirmClear(false);
                }}
              >
                Ya, kosongkan
              </button>
            </>
          ) : (
            <button type="button" className="btn sm" aria-label="Kosongkan riwayat versi lokal" disabled={!history.entries.length} onClick={() => setConfirmClear(true)}>Kosongkan riwayat</button>
          )}
        </div>
      </div>

      {/* ---------- penjelasan alur harga ---------- */}
      <div className="pz-sec" data-pv="alur-harga">
        <div className="sub-h">Alur harga: TR-HSD/1 proyek vs katalog SQLite resmi</div>
        <div className="pv-grid">
          <div className="pv-card">
            <span className="pv-k">Katalog SQLite resmi (Database)</span>
            <span className="pv-s">
              Paket harga baca-saja dari registry katalog. Pencarian/rincian di panel ini. Harga masuk ke RAB
              hanya per keputusan lewat panel harga katalog dengan pratinjau + persetujuan. Mengaktifkan paket
              hanya mengganti sumber baca — bukan harga RAB.
            </span>
          </div>
          <div className="pv-card">
            <span className="pv-k">TR-HSD/1 (harga proyek)</span>
            <span className="pv-s">
              Dokumen harga proyek eksplisit (format TR-HSD/1) yang diimpor di panel Database proyek melalui
              pratinjau mesin harga A3: area/periode dicek, satu transaksi dengan jejak, manual dan pin dilindungi.
            </span>
          </div>
          <div className="pv-card">
            <span className="pv-k">Tidak ada sinkronisasi diam-diam</span>
            <span className="pv-s">
              Katalog SQLite dan TR-HSD/1 tidak saling memperbarui otomatis. Snapshot/pin mengunci harga proyek lama;
              pembaruan katalog atau berkas harga tidak menimpa harga terkunci tanpa keputusan eksplisit pengguna.
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

// =====================================================================
// Beda harga katalog vs proyek + penguncian snapshot
// =====================================================================

export interface PustakaBedaHargaProps {
  /** Rincian katalog yang sedang dibuka di penjelajah (null = belum ada). */
  detail: CatalogDetail | null;
  region: string;
  period: string;
}

export function PustakaBedaHarga({ detail, region, period }: PustakaBedaHargaProps) {
  const project = useProject();
  const locks = lockSummary(project);
  const resource = detail?.kind === "resource" ? detail : null;
  const comparison = resource ? compareCatalogToProject(project, resource.id, resource.observations, { region, period }) : null;
  const ranges = resource ? catalogRangesFor(resource.observations, { region, period }) : [];
  const statusChip = comparison ? COMPARE_LABEL[comparison.status] : null;

  return (
    <div className="pz-sec" data-pv="beda-harga">
      <div className="sub-h">Beda harga & penguncian snapshot <ShieldCheck /></div>
      <div className="pz-note">
        <Info />
        <span>
          Hanya baca. Pin snapshot dan harga manual tidak tertimpa pembaruan katalog; penerapan harga tetap lewat
          pratinjau + persetujuan di panel harga katalog. Panel ini tidak mengubah RAB.
        </span>
      </div>
      <div className="pv-grid">
        <div className="pv-card">
          <span className="pv-k">Pin snapshot</span>
          <span className="pv-v">{locks.pinned} sumber daya terkunci</span>
          <span className="pv-s">{locks.snapshotAt ? `${locks.datasetId ?? "dataset ?"} · versi ${locks.versiDataset ?? "?"} · dikunci ${fmtTime(locks.snapshotAt)}` : "Proyek belum memiliki snapshot pin."}</span>
        </div>
        <div className="pv-card">
          <span className="pv-k">Override manual proyek</span>
          <span className="pv-v">{locks.overridden}</span>
          <span className="pv-s">Harga di priceOv (manual/katalog terapan) — dilindungi dari penimpaan diam-diam.</span>
        </div>
        <div className="pv-card">
          <span className="pv-k">Sumber daya berjejak harga</span>
          <span className="pv-v">{locks.traced}</span>
          <span className="pv-s">Jejak priceTraces: asal, versi katalog, dan baris terdampak tersimpan di proyek.</span>
        </div>
      </div>

      {!project ? (
        <div className="pz-note"><Info /><span>Buka proyek untuk membandingkan harga proyek dengan katalog.</span></div>
      ) : resource && comparison ? (
        <div className="pz-detail" data-pv="banding-harga">
          <div className="pz-detail-h">
            <b>{resource.code}</b>
            <span>{resource.name}</span>
            <span className="muted">satuan {resource.unit} · {region || "wilayah belum dipilih"} · {period || "periode belum dipilih"}</span>
            {statusChip && <span className={cls("chip", statusChip.tone)}>{statusChip.label}</span>}
          </div>
          <table className="tbl">
            <thead><tr><th>Sisi</th><th className="num">Harga</th><th>Asal</th><th>Keterangan</th></tr></thead>
            <tbody>
              <tr>
                <td>Proyek</td>
                <td className="num">{comparison.project.value === null ? "—" : `${money(comparison.project.value)} /${comparison.project.unit || "?"}`}</td>
                <td><span className="chip">{ORIGIN_LABEL[comparison.project.origin]}</span> <span className={cls("chip", comparison.project.lock === "snapshot" ? "warn" : comparison.project.lock === "manual" ? "warn" : "draft")}>{LOCK_LABEL[comparison.project.lock]}</span></td>
                <td className="muted">{comparison.project.detail}</td>
              </tr>
              {ranges.map((r) => (
                <tr key={r.unit}>
                  <td>Katalog ({r.unit})</td>
                  <td className="num">{r.min === r.max ? money(r.min) : `${money(r.min)}–${money(r.max)}`}</td>
                  <td><span className="chip draft">{r.count} observasi</span></td>
                  <td className="muted">Rentang min–maks pada wilayah/periode terpilih; bukan harga tunggal.</td>
                </tr>
              ))}
              <tr>
                <td>Selisih proyek</td>
                <td className="num">{comparison.diffMin === null ? "—" : `${comparison.diffMin > 0 ? "+" : ""}${fmt(comparison.diffMin, 0)}`} / {comparison.diffMax === null ? "—" : `${comparison.diffMax > 0 ? "+" : ""}${fmt(comparison.diffMax, 0)}`}</td>
                <td colSpan={2} className="muted">{comparison.reason} (selisih terhadap batas bawah / batas atas)</td>
              </tr>
            </tbody>
          </table>
          {comparison.project.lock !== "tidak ada" && (
            <div className="pz-note warn">
              <TriangleAlert />
              <span>
                {comparison.project.lock === "snapshot"
                  ? "Sumber daya ini terkunci snapshot proyek: pembaruan katalog tidak mengubah RAB lama."
                  : comparison.project.lock === "manual"
                    ? "Harga manual proyek dilindungi: katalog tidak menimpanya tanpa keputusan eksplisit."
                    : "Harga berasal dari katalog sebelumnya: pembaruan hanya lewat pratinjau + persetujuan, tidak otomatis."}
              </span>
            </div>
          )}
        </div>
      ) : detail?.kind === "analysis" ? (
        <div className="pz-note"><Info /><span>Analisis katalog dipilih: bandingkan komponennya per sumber daya lewat pencarian sumber daya. Panel ini tidak menerapkan harga.</span></div>
      ) : (
        <div className="pz-note"><Info /><span>Pilih sumber daya di penjelajah pustaka untuk membandingkan harga katalog dengan harga proyek pada wilayah/periode terpilih.</span></div>
      )}
    </div>
  );
}
