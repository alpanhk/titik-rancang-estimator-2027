"use client";
// Penjelajah Pustaka Harga (agen 2 · P1-B/C/D) — kontrak di koordinasi/api-2.md bagian P1.
// Membaca katalog native (status/search/detail), kebutuhan harga RAB aktif, bukti
// priceTraces proyek, dan laporan review JSON agen 3 (read-only). Panel ini TIDAK
// mengubah proyek dan tidak menyetujui kandidat; penerapan harga tetap lewat panel
// Harga Katalog (tool.catalog) dengan pratinjau + persetujuan eksplisit di sana.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, Info, Search, TriangleAlert } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import {
  catalogActivateCandidate,
  catalogDetail,
  catalogSearch,
  catalogStatus,
  catalogValidateCandidate,
  type AnalysisDetail,
  type CatalogCandidateReport,
  type CatalogDetail,
  type CatalogSearchHit,
  type CatalogStatus,
  type ResourceDetail,
} from "@/adapters/national";
import { isDesktop, pickProjectFile } from "@/adapters/desktop";
import { toast } from "@/state/app";
import {
  classifySource,
  paginate,
  parseReviewReport,
  priceNeeds,
  tracesByResource,
  type ReviewParseResult,
  type SourceClass,
} from "@/domain/priceExplorer";
import {
  coverageWarnings,
  findCoverage,
  parseCoverageReport,
  rankCoverageForProject,
  regionChangeAdvice,
  type CoverageParseResult,
} from "@/domain/coverageView";
import { applyApprovedPrices, getProject, mutate, revisionBlockStore, useProject } from "@/state/project";
import { selectItem } from "@/state/ui";
import { openPanel } from "@/state/layout";
import { ContextBar, useCtxRow, type PanelProps } from "./common";
import { LatestRequestGuard, assessResource, pickCatalogContext, requiredQtyForTarget, supplierMinQtyBlock } from "./catalogReviewModel";
import { parseSupplierQuotes, landedPriceCheck, supplierQuoteDecision, SUPPLIER_HEADER, type SupplierQuote } from "@/domain/supplierQuotes";
import { previewApply, type PriceChangeSet } from "@/domain/catalogProject";
import { compute } from "@/domain/compute";
import { PustakaBedaHarga, PustakaKoneksiVersi } from "./PustakaVersi";
import "./PustakaHarga.css";
import "./PustakaVersi.css";

const PAGE_SIZE = 8;
const SEARCH_FETCH_LIMIT = 100; // IPC dibatasi 100; halaman lokal di atasnya (paginate domain)
const SOURCE_CLASSES: SourceClass[] = ["Survei", "SSH", "HSD", "Arsip"];
const REVIEW_STATUS_ID: Record<string, string> = { held: "Ditahan", candidate: "Kandidat", rejected: "Ditolak", verified: "Terverifikasi (berkas)" };
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" && e.trim() ? e : "Kesalahan tidak diketahui");
const money = (n: number) => `Rp ${rp(n)}`;
const shortHash = (h: string) => (h.trim() ? `${h.slice(0, 8)}…` : "tanpa hash");
const kindLabel = (k?: string) => (k === "upah" ? "Tenaga (OH)" : k === "bahan" ? "Bahan" : k === "alat" ? "Alat" : k === "langsung" ? "Harga langsung" : "Harga");

export function PustakaHarga({ panelId }: PanelProps) {
  const { p, c, row } = useCtxRow(panelId);
  const liveProject = useProject();

  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [pkgId, setPkgId] = useState("");
  const [region, setRegion] = useState("");
  const [period, setPeriod] = useState("");

  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"" | "resource" | "analysis">("");
  const [sourceFilter, setSourceFilter] = useState<"" | SourceClass>("");
  const [allHits, setAllHits] = useState<CatalogSearchHit[]>([]);
  const [page, setPage] = useState(0);
  const [hi, setHi] = useState(0);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<CatalogSearchHit | null>(null);
  const [detail, setDetail] = useState<CatalogDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchGuard = useRef(new LatestRequestGuard());
  const detailGuard = useRef(new LatestRequestGuard());

  const [reviewText, setReviewText] = useState("");
  const [review, setReview] = useState<ReviewParseResult | null>(null);
  const [reviewErr, setReviewErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [prevRegion, setPrevRegion] = useState("");
  const [covText, setCovText] = useState("");
  const [coverage, setCoverage] = useState<CoverageParseResult | null>(null);
  const [covErr, setCovErr] = useState<string | null>(null);
  const [covFilter, setCovFilter] = useState("");
  const [covPage, setCovPage] = useState(0);
  const covFileRef = useRef<HTMLInputElement>(null);

  // Penawaran pemasok (tahap D): impor CSV terpisah, pratinjau dulu, terapkan hanya manual eksplisit.
  const [suppText, setSuppText] = useState("");
  const [suppRows, setSuppRows] = useState<SupplierQuote[]>([]);
  const [suppErrors, setSuppErrors] = useState<string[]>([]);
  const [suppErr, setSuppErr] = useState<string | null>(null);
  const [suppTargets, setSuppTargets] = useState<Record<string, string>>({});
  const [suppPreview, setSuppPreview] = useState<{ quote: SupplierQuote; target: string; requiredQty: number; changeSet: PriceChangeSet; reasons: string[] } | null>(null);
  const suppFileRef = useRef<HTMLInputElement>(null);

  const todayIso = new Date().toISOString().slice(0, 10);
  const readSupplierText = (text: string) => {
    setSuppErr(null);
    setSuppPreview(null);
    try {
      const parsed = parseSupplierQuotes(text);
      setSuppRows(parsed.rows);
      setSuppErrors(parsed.errors);
    } catch (e) {
      setSuppRows([]);
      setSuppErr(`Penawaran tidak dapat dibaca: ${errText(e)}`);
    }
  };

  const makeSupplierPreview = (q: SupplierQuote) => {
    if (!liveProject) return;
    const target = suppTargets[q.id] ?? "";
    if (!target) { setSuppErr("Pilih sumber daya proyek target terlebih dahulu."); return; }
    const need = needs.find((n) => n.resourceId === target);
    if (!need || need.unit !== q.unit) { setSuppErr("Target tidak cocok satuan dengan penawaran."); return; }
    if (q.validUntil < todayIso) { setSuppErr(`Penawaran ${q.id} kedaluwarsa (${q.validUntil}) — tidak dapat diterapkan.`); return; }
    const landed = landedPriceCheck(q);
    if (!landed.ok || landed.landed === null) { setSuppErr(`Biaya sampai lokasi belum lengkap: ${landed.reason}`); return; }
    // Kuantitas kebutuhan target (volume × koefisien) diteruskan ke keputusan domain;
    // di bawah minQty penawaran tidak ditawarkan untuk diterapkan (tahap D REV-D4 sisi panel).
    const requiredQty = requiredQtyForTarget(liveProject, need.rowIds, target);
    const minBlock = supplierMinQtyBlock(q, requiredQty);
    if (minBlock) { setSuppPreview(null); setSuppErr(minBlock); return; }
    const decisionArgs = { targetResourceId: target, rowIds: need.rowIds, requiredQty } as unknown as Parameters<typeof supplierQuoteDecision>[1];
    const decision = supplierQuoteDecision(q, decisionArgs);
    if (!decision) { setSuppErr("Penawaran tidak dapat dipetakan (biaya belum lengkap)."); return; }
    setSuppErr(null);
    const changeSet = previewApply(liveProject, need.rowIds, [decision], {
      context: { region: q.region, period: q.date },
      resources: [{ id: target, name: need.title, unit: q.unit, kind: need.kind === "langsung" ? undefined : need.kind }],
    });
    const reasons: string[] = [];
    for (const d of changeSet.decisions) if (d.state !== "ready") reasons.push(`${d.resourceId}: ${d.reason}`);
    if (!changeSet.complete && !reasons.length) {
      const cand = compute({ ...liveProject, priceOv: { ...(liveProject.priceOv ?? {}), [target]: landed.landed } });
      for (const id of changeSet.affectedRowIds) for (const i of cand.byId.get(id)?.issues ?? []) if (i.sev === "error") reasons.push(`Masih bermasalah: ${i.msg}`);
      if (!reasons.length) reasons.push("Pratinjau belum lengkap (draf) — periksa baris terdampak");
    }
    setSuppPreview({ quote: q, target, requiredQty, changeSet, reasons });
  };

  const applySupplierPreview = () => {
    if (!suppPreview) return;
    const blockAtBefore = revisionBlockStore.get().at;
    const r = applyApprovedPrices(suppPreview.changeSet);
    const blockNow = revisionBlockStore.get();
    if (!r.ok || blockNow.at > blockAtBefore) {
      const reason = !r.ok ? (r.reason ?? "Penerapan ditolak") : (blockNow.reason ?? "Penerapan ditolak guard revisi");
      toast(reason);
      setSuppErr(reason);
      return; // pratinjau tetap terbuka; tidak ada sukses palsu
    }
    toast(`Penawaran ${suppPreview.quote.id} diterapkan ke ${suppPreview.target} — satu Ctrl+Z untuk mengurungkan`);
    setSuppPreview(null);
  };

  const downloadSupplierTemplate = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([SUPPLIER_HEADER.join(";") + "\n"], { type: "text/csv;charset=utf-8" }));
    a.download = "penawaran-pemasok-template.csv";
    document.body.appendChild(a);
    try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  };

  // Impor database harga (tahap C): pilih berkas → validasi baca-saja → konfirmasi aktivasi terpisah.
  const [candPath, setCandPath] = useState("");
  const [candReport, setCandReport] = useState<CatalogCandidateReport | null>(null);
  const [candBusy, setCandBusy] = useState(false);
  const [candErr, setCandErr] = useState<string | null>(null);
  const [confirmActivate, setConfirmActivate] = useState(false);

  const refreshStatus = useCallback(async (): Promise<CatalogStatus | null> => {
    try {
      const s = await catalogStatus();
      setStatus(s);
      setStatusErr(null);
      return s;
    } catch (e) {
      setStatusErr(errText(e));
      return null;
    }
  }, []);

  const pickCandidate = async () => {
    setCandErr(null);
    if (!isDesktop()) {
      setCandErr("Impor paket hanya di aplikasi desktop — di browser gunakan harga manual atau lanjut draf.");
      return;
    }
    const picked = await pickProjectFile("open", "paket.sqlite");
    if (picked.status === "cancelled") return;
    if (picked.status !== "ok") { setCandErr(picked.message); return; }
    setCandPath(picked.path);
    setConfirmActivate(false);
    setCandBusy(true);
    try {
      const report = await catalogValidateCandidate(picked.path);
      setCandReport(report);
    } catch (e) {
      setCandReport(null);
      setCandErr(`Validasi paket gagal: ${errText(e)}`);
    } finally {
      setCandBusy(false);
    }
  };

  const activateCandidate = async () => {
    if (!candReport?.layakAktif || !candPath) return;
    setCandBusy(true);
    setCandErr(null);
    try {
      const res = await catalogActivateCandidate(candPath, candReport.sha256, true);
      toast(`Paket ${res.packageId} versi ${res.version} diaktifkan${res.replaced ? " (menggantikan versi sebelumnya)" : ""} — harga RAB tidak berubah oleh aktivasi ini`);
      setCandReport(null);
      setCandPath("");
      setConfirmActivate(false);
      const s2 = await refreshStatus();
      if (s2) {
        const pick = pickCatalogContext(s2.packages, getProject()?.info);
        if (pick.packageId) setPkgId(pick.packageId);
      }
    } catch (e) {
      setCandErr(`Aktivasi ditolak/gagal: ${errText(e)} — paket aktif sebelumnya tidak berubah`);
    } finally {
      setCandBusy(false);
    }
  };

  const downloadTemplate = () => {
    const text = [
      "PETUNJUK IMPOR DATABASE HARGA — Titik Rancang Estimator NEXT",
      "",
      "Paket yang dapat diimpor adalah berkas SQLite skema v1 katalog (tools/catalog/schema.sql):",
      "- catalog_metadata: package_id diawali aktual- untuk data produksi; synthetic=1 hanya paket uji terisolasi.",
      "- Tabel wajib: sources, regions, resources, observations, analyses, analysis_components.",
      "- Setiap observasi membawa wilayah, periode, edisi paket, satuan, rentang min–maks; PPN/ongkir tak diketahui = NULL (jangan isi 0).",
      "- Sertakan jejak sumber nyata (hash SHA-256 artefak + locator) pada setiap sumber; data sintetis hanya untuk pengujian terisolasi dan tidak masuk produk.",
      "",
      "Alur di aplikasi: Impor database harga → pilih berkas → periksa laporan diterima/ditolak → konfirmasi aktivasi terpisah.",
      "Aktivasi tidak mengubah harga RAB; penerapan harga tetap lewat pratinjau panel harga katalog.",
    ].join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    a.download = "petunjuk-impor-database-harga.txt";
    document.body.appendChild(a);
    try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  };

  const pkg = status?.packages.find((x) => x.id === pkgId) ?? null;
  const needs = liveProject ? priceNeeds(liveProject) : [];
  const traces = liveProject ? tracesByResource(liveProject) : [];
  const visibleTraces = sourceFilter ? traces.filter((t) => classifySource({ id: t.latest.source }) === sourceFilter || sourceFilter === classifySource({ id: t.resourceId })) : traces;

  const rankedCoverage = useMemo(() => {
    if (!coverage) return [];
    const q = covFilter.trim().toLowerCase();
    const filtered = q ? coverage.regions.filter((r) => r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)) : coverage.regions;
    return rankCoverageForProject(filtered, liveProject);
  }, [coverage, covFilter, liveProject]);
  const covPageData = paginate(rankedCoverage, covPage, PAGE_SIZE);
  const covForRegion = coverage ? findCoverage(coverage.regions, region) : null;
  const covAdvice = covForRegion ? regionChangeAdvice(covForRegion, prevRegion) : null;
  const covWarnings = covForRegion ? coverageWarnings(covForRegion) : [];

  const contextReady = !!pkgId && !!region && !!period;
  const pageData = paginate(contextReady ? allHits : [], page, PAGE_SIZE);
  const pageHits = pageData.pageItems;

  // -- status paket (sekali) --
  useEffect(() => {
    let dead = false;
    catalogStatus()
      .then((s) => {
        if (dead) return;
        setStatus(s);
        // Sadar konteks (bukti3): tanpa kecocokan unik dengan nama proyek, paket/
        // wilayah/periode tidak dipilih otomatis — pengguna memilih secara eksplisit.
        const ctxPick = pickCatalogContext(s.packages, getProject()?.info);
        if (ctxPick.packageId) setPkgId(ctxPick.packageId);
        if (ctxPick.region) setRegion((r) => r || ctxPick.region);
        if (ctxPick.period) setPeriod((r) => r || ctxPick.period);
      })
      .catch((e) => { if (!dead) setStatusErr(errText(e)); });
    return () => { dead = true; };
  }, []);

  // -- pencarian IPC terbatas (100), halaman lokal; respons usang dibuang guard --
  useEffect(() => {
    if (!pkgId || !region || !period) return; // wilayah+periode wajib dipilih sadar (hasil lama disembunyikan render)
    const token = searchGuard.current.begin();
    const t = setTimeout(() => {
      catalogSearch(pkgId, query, {
        region,
        period,
        kind: kindFilter || undefined,
        limit: SEARCH_FETCH_LIMIT,
      })
        .then((h) => {
          if (!searchGuard.current.isCurrent(token)) return;
          setAllHits(h);
          setPage(0);
          setHi(0);
          setSearchErr(null);
        })
        .catch((e) => { if (searchGuard.current.isCurrent(token)) setSearchErr(errText(e)); });
    }, 250);
    return () => clearTimeout(t);
  }, [query, pkgId, region, period, kindFilter]);

  const pick = (hit: CatalogSearchHit) => {
    setPicked(hit);
    setDetail(null);
    setDetailErr(null);
    const token = detailGuard.current.begin();
    setDetailBusy(true);
    catalogDetail(pkgId, hit.kind, hit.id)
      .then((d) => { if (detailGuard.current.isCurrent(token)) setDetail(d); })
      .catch((e) => { if (detailGuard.current.isCurrent(token)) setDetailErr(errText(e)); })
      .finally(() => { if (detailGuard.current.isCurrent(token)) setDetailBusy(false); });
  };

  const assessment = useMemo(() => {
    if (!detail || detail.kind !== "resource") return null;
    return assessResource(detail as ResourceDetail, { version: pkg?.version ?? "", region, period });
  }, [detail, pkg?.version, region, period]);

  const readReviewText = (text: string) => {
    setReviewErr(null);
    try {
      const parsedJson: unknown = JSON.parse(text);
      setReview(parseReviewReport(parsedJson));
    } catch (e) {
      setReview(null);
      setReviewErr(`JSON tidak valid: ${errText(e)} — tidak ada entri yang dibaca`);
    }
  };

  const readCoverageText = (text: string) => {
    setCovErr(null);
    setCovPage(0);
    try {
      const parsedJson: unknown = JSON.parse(text);
      setCoverage(parseCoverageReport(parsedJson));
    } catch (e) {
      setCoverage(null);
      setCovErr(`JSON tidak valid: ${errText(e)} — tidak ada wilayah yang dibaca`);
    }
  };

  const onRootKey = (e: React.KeyboardEvent) => {
    const inSearch = (e.target as HTMLElement)?.closest?.("[data-pz-search]");
    if (!inSearch || !pageHits.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(pageHits.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter" && (e.target as HTMLElement).closest?.("[data-pz-search]")) {
      e.preventDefault();
      if (pageHits[hi]) pick(pageHits[hi]); // Enter membuka rincian pilihan — bukan penerapan harga
    } else if (e.key === "PageDown") { e.preventDefault(); setPage((pg) => Math.min(pageData.pages - 1, pg + 1)); setHi(0); }
    else if (e.key === "PageUp") { e.preventDefault(); setPage((pg) => Math.max(0, pg - 1)); setHi(0); }
  };

  const detailSourceClass = detail ? classifySource(detail.source) : null;
  const resourceDetail = detail?.kind === "resource" ? (detail as ResourceDetail) : null;
  const analysisDetail = detail?.kind === "analysis" ? (detail as AnalysisDetail) : null;
  const visibleReviewEntries = review && sourceFilter
    ? review.entries.filter((en) => classifySource({ source: en.source, id: en.id }) === sourceFilter)
    : review?.entries ?? [];

  return (
    <div className="pan pz" onKeyDown={onRootKey}>
      <ContextBar panelId={panelId} row={row} />
      <div className="ptool wrap">
        <label className="inline-lab">
          Paket
          <select
            aria-label="Paket pustaka"
            value={pkgId}
            disabled={!status?.packages.length}
            onChange={(e) => {
              setPkgId(e.target.value);
              setRegion(""); // paket baru: wilayah/periode wajib dipilih sadar
              setPeriod("");
              setPicked(null); setDetail(null); // cache rincian paket lama dibuang
            }}
          >
            {status?.packages.map((x) => <option key={x.id} value={x.id}>{x.id} · {x.version}{x.available ? "" : " (tidak tersedia)"}</option>)}
            {!status?.packages.length && <option value="">— belum ada paket —</option>}
          </select>
        </label>
        <select aria-label="Wilayah pustaka" value={region} disabled={!pkg?.regions?.length} onChange={(e) => { setPrevRegion(region); setRegion(e.target.value); setPicked(null); setDetail(null); }}>
          {!region && <option value="">— pilih wilayah —</option>}
          {(pkg?.regions?.length ? pkg.regions : region ? [region] : []).map((r) => <option key={r} value={r}>{pkg?.regionNames?.[r] ? `${r} — ${pkg.regionNames[r]}` : r}</option>)}
        </select>
        <select aria-label="Periode pustaka" value={period} disabled={!pkg?.periods?.length} onChange={(e) => { setPeriod(e.target.value); setPicked(null); setDetail(null); }}>
          {!period && <option value="">— pilih periode —</option>}
          {(pkg?.periods?.length ? pkg.periods : period ? [period] : []).map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        {pkg?.available ? <span className="chip ok"><CircleCheck /> Pustaka tersedia</span> : <span className="chip draft">Offline / tanpa paket</span>}
        {pkg?.synthetic && <span className="chip warn">Paket sintetis (uji) — tidak mengisi harga produksi</span>}
      </div>

      <div className="pz-body">
        {covAdvice && (
          <div className="pz-note warn" role="alert">
            <TriangleAlert />
            <span>{covAdvice}</span>
          </div>
        )}
        {statusErr && (
          <div className="pz-note warn" role="alert">
            <TriangleAlert />
            <span><b>Pustaka native tidak tersedia:</b> {statusErr}. Kebutuhan RAB, bukti jejak, dan impor review di bawah tetap terbaca.</span>
          </div>
        )}
        {status && !status.available && !statusErr && (
          <div className="pz-note warn" role="alert"><TriangleAlert /><span>{status.reason ?? "Tidak ada paket pustaka yang lolos pemeriksaan."}</span></div>
        )}

        <div className="pz-sec">
          <div className="sub-h">Impor database harga</div>
          <div className="pz-row">
            <div className="main">
              <div className="t">{pkg ? `${pkg.id} · versi ${pkg.version}` : "Belum ada paket aktif"}</div>
              <div className="s">Pilih berkas paket lokal → periksa laporan validasi → konfirmasi aktivasi terpisah. Aktivasi tidak mengubah harga RAB; penerapan harga tetap lewat pratinjau panel harga katalog.</div>
              {candPath && <div className="s">Berkas pilihan: {candPath.split(/[\\/]/).pop()}</div>}
            </div>
            <button type="button" className="btn sm primary" data-act="import-catalog" aria-label="Impor database harga" disabled={candBusy} onClick={() => void pickCandidate()}>Impor database harga…</button>
            <button type="button" className="btn sm" aria-label="Unduh petunjuk dan templat keterangan impor" onClick={downloadTemplate}>Petunjuk & templat</button>
            {candReport && <button type="button" className="btn sm" aria-label="Batalkan pilihan paket" onClick={() => { setCandReport(null); setCandPath(""); setConfirmActivate(false); }}>Batal</button>}
          </div>
          {candBusy && <div className="pz-note"><Info /><span>Memproses paket…</span></div>}
          {candErr && <div className="pz-note warn" role="alert"><CircleAlert /><span>{candErr}</span></div>}
          {candReport && (
            <div className="pz-detail">
              <table className="tbl">
                <thead><tr><th>Paket kandidat</th><th className="num">Diterima</th><th>Keterangan</th></tr></thead>
                <tbody>
                  <tr><td>{candReport.fileName} · {fmt(candReport.bytes / 1024, 1)} KB</td><td className="num">{candReport.layakAktif ? "Layak aktif" : "Ditolak"}</td><td className="muted">SHA-256 {shortHash(candReport.sha256)} · hash cocok: {candReport.hashCocok ? "ya" : "tidak"}</td></tr>
                  <tr><td>Identitas paket</td><td className="num">{candReport.packageId ?? "—"}</td><td className="muted">versi {candReport.version ?? "—"} · {candReport.synthetic === null ? "sintetik tidak diketahui" : candReport.synthetic ? "SINTETIS (uji)" : "non-sintetis"}</td></tr>
                  {([["Sumber daya", candReport.counts.resources], ["Observasi", candReport.counts.observations], ["Wilayah", candReport.counts.regions], ["Analisis", candReport.counts.analyses], ["Komponen analisis", candReport.counts.analysis_components], ["Sumber bukti", candReport.counts.sources]] as const).map(([label, n]) => (
                    <tr key={label}><td>{label}</td><td className="num">{fmt(n, 0)}</td><td className="muted" /></tr>
                  ))}
                  <tr><td>Duplikat observasi</td><td className="num">{fmt(candReport.duplikatObservasi, 0)}</td><td className="muted">Baris tanpa satuan: {fmt(candReport.barisUnitKosong, 0)}</td></tr>
                </tbody>
              </table>
              {candReport.alasan.length > 0 && (
                <div className="pz-note warn" style={{ margin: 8 }} role="alert"><CircleAlert /><span><b>Ditolak/tidak layak:</b> {candReport.alasan.join("; ")}</span></div>
              )}
              {!confirmActivate ? (
                <div className="cat-actions" style={{ display: "flex", gap: 6, alignItems: "center", padding: "6px 8px", borderTop: "1px solid var(--line2)", background: "var(--panel2)", flexWrap: "wrap" }}>
                  <span className="muted">Aktivasi adalah langkah terpisah dari penerapan harga ke RAB.</span>
                  <span className="grow" />
                  <button type="button" className="btn sm primary" disabled={!candReport.layakAktif || candBusy} aria-label="Periksa aktivasi paket" title={candReport.layakAktif ? "Lanjut ke konfirmasi aktivasi" : "Paket belum layak aktif — perbaiki alasan di atas"} onClick={() => setConfirmActivate(true)}>Periksa aktivasi</button>
                </div>
              ) : (
                <div className="pz-note warn" style={{ margin: 8 }} role="alert">
                  <TriangleAlert />
                  <span><b>Aktifkan paket {candReport.packageId} versi {candReport.version}?</b> Paket aktif dengan ID sama akan digantikan; harga RAB yang sudah ada tidak berubah oleh aktivasi ini.</span>
                  <button type="button" className="btn sm" aria-label="Batalkan aktivasi" disabled={candBusy} onClick={() => setConfirmActivate(false)}>Batal</button>
                  <button type="button" className="btn sm primary" aria-label="Ya, aktifkan paket" disabled={candBusy} onClick={() => void activateCandidate()}>Ya, aktifkan paket</button>
                </div>
              )}
            </div>
          )}
        </div>

        <PustakaKoneksiVersi
          packageId={pkgId}
          region={region}
          period={period}
          status={status}
          onActivated={(id) => {
            setPkgId(id);
            setRegion(""); // paket berubah: wilayah/periode wajib dipilih ulang secara sadar
            setPeriod("");
            setPicked(null);
            setDetail(null);
            void refreshStatus();
          }}
        />

        <div className="pz-sec">
          <div className="sub-h">Kebutuhan harga dari RAB aktif {needs.length > 0 && <span className="chip warn">{needs.length} kelompok</span>}</div>
          {needs.length === 0 ? (
            <div className="pz-note"><CircleCheck /><span>Tidak ada kebutuhan harga tak terpenuhi pada RAB aktif saat ini.</span></div>
          ) : needs.map((n) => (
            <div className="pz-row" key={n.key}>
              <span className={cls("chip", n.kind === "upah" && "warn")}>{kindLabel(n.kind)}</span>
              <div className="main">
                <div className="t">{n.title}{n.unit ? ` (${n.unit})` : ""}</div>
                <div className="s">{n.reason} · {n.rowIds.length} pekerjaan · kebutuhan {fmt(n.totalQty, 2)} {n.unit ?? ""}</div>
              </div>
              <button type="button" className="btn sm" aria-label={`Cari kebutuhan ${n.title} di pustaka`} onClick={() => { setQuery(n.resourceId ?? n.title); searchRef.current?.focus({ preventScroll: true }); }}>Cari di pustaka</button>
              <button type="button" className="btn sm" aria-label={`Lihat ${n.title} di RAB`} onClick={() => { if (n.rowIds[0]) selectItem(n.rowIds[0], true); }}>Lihat baris</button>
            </div>
          ))}
        </div>

        <div className="pz-sec">
          <div className="sub-h">Penjelajah pustaka</div>
          <div className="pz-search" data-pz-search>
            <label className="srch">
              <Search />
              <input
                ref={searchRef}
                data-pz-search-input
                aria-label="Cari sumber daya atau analisis di pustaka"
                placeholder="Kode / nama / spesifikasi… (↑↓ pilih · Enter rincian)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
          </div>
          <div className="pz-srcbar">
            <div className="seg" role="group" aria-label="Jenis entitas">
              <button type="button" aria-pressed={kindFilter === ""} className={cls(kindFilter === "" && "on")} onClick={() => setKindFilter("")}>Semua</button>
              <button type="button" aria-pressed={kindFilter === "resource"} className={cls(kindFilter === "resource" && "on")} onClick={() => setKindFilter("resource")}>Sumber daya</button>
              <button type="button" aria-pressed={kindFilter === "analysis"} className={cls(kindFilter === "analysis" && "on")} onClick={() => setKindFilter("analysis")}>Analisis</button>
            </div>
            <span className="muted">Sumber:</span>
            <div className="seg" role="group" aria-label="Kelas sumber bukti">
              <button type="button" aria-pressed={sourceFilter === ""} className={cls(sourceFilter === "" && "on")} onClick={() => setSourceFilter("")}>Semua</button>
              {SOURCE_CLASSES.map((scl) => (
                <button key={scl} type="button" aria-pressed={sourceFilter === scl} className={cls(sourceFilter === scl && "on")} onClick={() => setSourceFilter(scl)}>{scl}</button>
              ))}
            </div>
          </div>
          {sourceFilter && (
            <div className="pz-note"><Info /><span>Filter sumber <b>{sourceFilter}</b> menyaring bukti jejak & laporan review; pada hasil pustaka kelas sumber terlihat setelah rincian dibuka (hasil pencarian belum menampilkan label sumber).</span></div>
          )}
          {searchErr && <div className="pz-note warn" role="alert"><CircleAlert /><span>{searchErr}</span></div>}
          {pageHits.map((h, i) => (
            <button
              key={`${h.kind}:${h.id}`}
              type="button"
              className={cls("pz-hit", i === hi && "on", picked?.id === h.id && picked?.kind === h.kind && "on")}
              aria-label={`${h.kind === "resource" ? "Sumber daya" : "Analisis"} ${h.code} ${h.name}`}
              onMouseEnter={() => setHi(i)}
              onClick={() => pick(h)}
            >
              <span><span className="chip">{h.kind === "resource" ? "Sumber daya" : "Analisis"}</span> <span className="code">{h.code}</span> {h.name}</span>
              <span className="meta">{h.spec ? `${h.spec} · ` : ""}satuan {h.unit}{h.resourceKind ? ` · ${h.resourceKind}` : ""}{h.analysisKind ? ` · ${h.analysisKind}` : ""}</span>
            </button>
          ))}
          {pkgId && !contextReady && (
            <div className="pz-note"><Info /><span>Pilih wilayah dan periode secara sadar terlebih dahulu — pencarian tidak berjalan tanpa keduanya.</span></div>
          )}
          {contextReady && !pageHits.length && !searchErr && (
            <div className="pz-note"><Info /><span>Tidak ada hasil untuk “{query}” pada {region} · {period}. Hasil katalog tidak pernah diganti harga wilayah lain.</span></div>
          )}
          <div className="pz-pager">
            <button type="button" className="btn sm" aria-label="Halaman sebelumnya" disabled={pageData.page <= 0} onClick={() => { setPage(pageData.page - 1); setHi(0); }}><ChevronLeft /> Sebelumnya</button>
            <span aria-live="polite">Halaman {pageData.page + 1} dari {pageData.pages} · {pageData.total} hasil (dibatasi {SEARCH_FETCH_LIMIT} pertama — persempit filter bila perlu)</span>
            <button type="button" className="btn sm" aria-label="Halaman berikutnya" disabled={pageData.page >= pageData.pages - 1} onClick={() => { setPage(pageData.page + 1); setHi(0); }}>Berikutnya <ChevronRight /></button>
          </div>

          {detailBusy && <div className="pz-note"><Info /><span>Memuat rincian pilihan aktif…</span></div>}
          {detailErr && <div className="pz-note warn" role="alert"><CircleAlert /><span>{detailErr}</span></div>}
          {detail && (
            <div className="pz-detail">
              <div className="pz-detail-h">
                <b>{detail.code}</b><span>{detail.name}</span>
                {detail.kind === "resource"
                  ? <span className="muted">{detail.resourceKind} · {detail.spec} · satuan {detail.unit}</span>
                  : <span className="muted">{detail.analysisKind} · per {detail.unit}</span>}
                <span className="chip">{detailSourceClass}</span>
                <span className="muted small" title={detail.source.sha256}>Sumber {detail.source.id} · SHA-256 {shortHash(detail.source.sha256)}{detail.source.synthetic ? " · SINTETIS" : ""}{detail.source.complete ? "" : " · sumber belum lengkap"}</span>
                {sourceFilter && detailSourceClass !== sourceFilter && <span className="chip warn">Di luar filter sumber aktif ({sourceFilter})</span>}
                {assessment && <span className={cls("chip", assessment.state === "ready" ? "ok" : assessment.state === "review" ? "warn" : "err")}>{assessment.state === "ready" ? "Siap" : assessment.state === "review" ? "Periksa" : assessment.state === "missing" ? "Belum ada harga" : "Terblokir"}: {assessment.reason}</span>}
              </div>
              {resourceDetail && (
                <table className="tbl">
                  <thead><tr><th>Observasi</th><th>Wilayah</th><th>Periode</th><th>Edisi</th><th>Sat</th><th className="num">Harga (min–maks)</th><th>Verifikasi</th><th>Pajak</th><th>Ongkir</th></tr></thead>
                  <tbody>
                    {resourceDetail.observations.map((o) => (
                      <tr key={o.id}>
                        <td className="code" title={`Locator: ${o.sourceLocator}`}>{o.id}</td><td>{pkg?.regionNames?.[o.region] ? `${o.region} — ${pkg.regionNames[o.region]}` : o.region}</td><td>{o.period}</td><td>{o.edition}</td><td>{o.unit}</td>
                        <td className="num">{o.minPrice === o.maxPrice ? money(o.minPrice) : `${money(o.minPrice)}–${money(o.maxPrice)}`}</td>
                        <td>{o.verificationStatus === "verified" ? "Terverifikasi" : "Belum terverifikasi"}</td>
                        <td>{o.taxIncluded === null ? "Tidak diketahui" : o.taxIncluded ? "Termasuk" : "Tidak termasuk"}</td>
                        <td>{o.shippingIncluded === null ? "Tidak diketahui" : o.shippingIncluded ? "Termasuk" : "Tidak termasuk"}</td>
                      </tr>
                    ))}
                    {!resourceDetail.observations.length && <tr><td colSpan={9} className="muted">Belum ada observasi harga pada rincian ini.</td></tr>}
                  </tbody>
                </table>
              )}
              {analysisDetail && (
                <table className="tbl">
                  <thead><tr><th>#</th><th>Komponen</th><th>Jenis</th><th>Sat</th><th className="num">Koefisien</th></tr></thead>
                  <tbody>
                    {analysisDetail.components.map((k) => (
                      <tr key={k.position}>
                        <td className="muted">{k.position + 1}</td>
                        <td><span className="code">{k.resourceCode}</span> {k.resourceName} <span className="muted">· {k.resourceSpec}</span></td>
                        <td>{k.resourceKind}</td><td>{k.resourceUnit}</td><td className="num">{fmt(k.coefficient, 4)}</td>
                      </tr>
                    ))}
                    {!analysisDetail.components.length && <tr><td colSpan={5} className="muted">Analisis tanpa komponen.</td></tr>}
                  </tbody>
                </table>
              )}
              <div className="pz-detail-h" style={{ borderTop: "1px solid var(--line2)", borderBottom: "none" }}>
                <span className="muted">Membuka panel harga tidak mengubah RAB — harga hanya diterapkan lewat pratinjau di sana.</span>
                <span className="grow" />
                <button
                  type="button"
                  className="btn primary"
                  aria-label="Buka panel harga katalog untuk baris terpilih"
                  onClick={() => { openPanel("tool.catalog"); }}
                >
                  Periksa di panel harga
                </button>
              </div>
            </div>
          )}
        </div>

        <PustakaBedaHarga detail={detail} region={region} period={period} />

        <div className="pz-sec">
          <div className="sub-h">Bukti harga terpakai di proyek ini {traces.length > 0 && <span className="chip ok">{traces.length} sumber daya</span>}</div>
          {visibleTraces.length === 0 ? (
            <div className="pz-note"><Info /><span>{traces.length ? `Tidak ada jejak pada kelas sumber ${sourceFilter}.` : "Belum ada harga katalog/manual terapan yang tercatat di proyek ini."}</span></div>
          ) : visibleTraces.map((g) => (
            <div className="pz-row" key={g.resourceId}>
              <div className="main">
                <div className="t">{g.resourceId} — {g.latest.effectiveBefore === null ? "harga lama tidak tercatat" : money(g.latest.effectiveBefore)} → {money(g.latest.effectiveAfter)} /{g.latest.unit}</div>
                <div className="s">
                  {g.latest.origin === "catalog" ? "Katalog" : g.latest.origin === "manual" ? "Manual" : "Terkunci"}
                  {g.latest.replacedOrigin ? ` · menggantikan ${g.latest.replacedOrigin}` : ""} · versi {g.latest.catalogVersion || "—"}
                  {g.latest.observationId ? ` · observasi ${g.latest.observationId}` : ""} · {g.latest.decidedAt || "waktu tak tercatat"} · {g.latest.rowIds.length} baris
                  {g.traces.length > 1 ? ` · ${g.traces.length - 1} jejak sebelumnya` : ""}
                </div>
              </div>
              <span className="chip">{classifySource({ id: g.latest.source })}</span>
              {!!g.latest.rowIds[0] && (
                <button type="button" className="btn sm" aria-label={`Lihat baris bukti ${g.resourceId} di RAB`} onClick={() => selectItem(g.latest.rowIds[0], true)}>Lihat baris</button>
              )}
            </div>
          ))}
        </div>

        <div className="pz-sec">
          <div className="sub-h">Penawaran pemasok (CSV khusus, terpisah dari paket database)</div>
          <div className="pz-note" role="note">
            <Info />
            <span>Penawaran belum terverifikasi <b>tidak diterapkan otomatis</b>. Pilih target kebutuhan proyek, periksa pratinjau dampak, lalu terapkan secara eksplisit (satu Ctrl+Z). Harga manual/pin yang ada dilindungi pratinjau domain.</span>
          </div>
          <div className="pz-search">
            <input ref={suppFileRef} type="file" accept=".csv,text/csv" aria-label="Pilih berkas penawaran pemasok CSV" className="muted" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try { readSupplierText(await f.text()); }
              catch (err) { setSuppRows([]); setSuppErr(`Berkas tidak dapat dibaca: ${errText(err)}`); }
              e.target.value = "";
            }} />
            <button type="button" className="btn sm" disabled={!suppText.trim()} onClick={() => readSupplierText(suppText)}>Baca teks CSV</button>
            <button type="button" className="btn sm" aria-label="Unduh templat kosong penawaran pemasok" onClick={downloadSupplierTemplate}>Templat kosong</button>
          </div>
          <textarea
            className="pz-review-ta"
            aria-label="Tempel teks CSV penawaran pemasok"
            placeholder={`${SUPPLIER_HEADER.join(";")}\nQ1;PT Sumber;SURAT-001;2026-01-05;2026-03-05;1872;Semen Portland;50kg;kg;12500;100;true;`}
            value={suppText}
            onChange={(e) => setSuppText(e.target.value)}
          />
          {suppErr && <div className="pz-note warn" role="alert"><CircleAlert /><span>{suppErr}</span></div>}
          {suppErrors.length > 0 && (
            <div className="pz-note warn" role="alert"><CircleAlert /><span><b>Ditolak per baris:</b> {suppErrors.join("; ")}</span></div>
          )}
          {suppRows.length > 0 && (
            <table className="tbl">
              <thead><tr><th>Penawaran</th><th>Pemasok / bukti</th><th className="num">Harga</th><th>Wilayah</th><th>Berlaku s.d.</th><th>Status</th><th>Target proyek (satuan cocok)</th><th /></tr></thead>
              <tbody>
                {suppRows.map((q) => {
                  const expired = q.validUntil < todayIso;
                  const landed = landedPriceCheck(q);
                  const costComplete = landed.ok;
                  const targets = needs.filter((n) => n.resourceId && n.unit === q.unit);
                  return (
                    <tr key={q.id}>
                      <td><span className="code">{q.id}</span> {q.description} <span className="muted">· {q.spec} · {q.unit} · min {fmt(q.minQty, 0)}</span></td>
                      <td>{q.supplier}<div className="muted small">{q.evidence} · {q.date}</div></td>
                      <td className="num">{money(q.price)}</td>
                      <td>{pkg?.regionNames?.[q.region] ? `${q.region} — ${pkg.regionNames[q.region]}` : q.region}</td>
                      <td>{q.validUntil}</td>
                      <td>
                        {expired ? <span className="chip err">Kedaluwarsa</span> : <span className="chip ok">Berlaku</span>}{" "}
                        <span className={cls("chip", costComplete ? "ok" : "warn")} title={costComplete ? "Pajak dan ongkir diketahui" : "Pajak/ongkir belum diketahui — tidak disimpulkan nol"}>{costComplete ? "Biaya diketahui" : "Biaya belum lengkap"}</span>
                        <div className="muted small">PPN {q.taxIncluded === null ? "tidak diketahui" : q.taxIncluded ? "termasuk" : "tidak termasuk"} · ongkir {q.deliveryIncluded === null ? "tidak diketahui" : q.deliveryIncluded ? "termasuk" : "tidak termasuk"}</div>
                      </td>
                      <td>
                        <select
                          aria-label={`Target sumber daya proyek untuk penawaran ${q.id}`}
                          value={suppTargets[q.id] ?? ""}
                          onChange={(e) => setSuppTargets((s) => ({ ...s, [q.id]: e.target.value }))}
                        >
                          <option value="">— pilih kebutuhan —</option>
                          {targets.map((n) => <option key={n.key} value={n.resourceId}>{n.resourceId} — {n.title} ({n.unit})</option>)}
                        </select>
                        {!targets.length && <div className="muted small">Tidak ada kebutuhan aktif bersatuan {q.unit}</div>}
                      </td>
                      <td>
                        <button type="button" className="btn sm" aria-label={`Pratinjau penawaran ${q.id}`} disabled={expired || !(suppTargets[q.id] ?? "")} title={expired ? "Penawaran kedaluwarsa" : "Buat pratinjau dampak harga"} onClick={() => makeSupplierPreview(q)}>Pratinjau</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {suppPreview && (
            <div className="pz-detail" data-supp-preview>
              <div className="pz-detail-h">
                <b>Pratinjau penawaran {suppPreview.quote.id}</b>
                <span className="muted">{suppPreview.quote.supplier} · bukti {suppPreview.quote.evidence} · berlaku s.d. {suppPreview.quote.validUntil}</span>
                {suppPreview.changeSet.complete ? <span className="chip ok"><CircleCheck /> Siap diterapkan</span> : <span className="chip draft">DRAF — belum lengkap/ditahan</span>}
              </div>
              <div className="kv" style={{ padding: "6px 8px" }}>
                <span>Subtotal sebelum</span><b className="num">{money(suppPreview.changeSet.before)}</b>
                <span>Subtotal sesudah</span><b className="num">{suppPreview.changeSet.after === null ? "— (draf)" : money(suppPreview.changeSet.after)}</b>
                <span>Selisih</span><b className="num">{suppPreview.changeSet.after === null ? "—" : `${suppPreview.changeSet.after - suppPreview.changeSet.before > 0 ? "+" : ""}${fmt(suppPreview.changeSet.after - suppPreview.changeSet.before, 0)}`}</b>
                <span>Target</span><b>{suppPreview.target} · {suppPreview.changeSet.affectedRowIds.length} pekerjaan</b>
                <span>Kebutuhan vs minimum</span><b className="num">{suppPreview.requiredQty} {suppPreview.quote.unit} ≥ minQty {suppPreview.quote.minQty} {suppPreview.quote.unit}</b>
              </div>
              {suppPreview.changeSet.outOfScopeRowIds.length > 0 && (
                <div className="pz-note warn" style={{ margin: "0 8px 6px" }}><TriangleAlert /><span>Ditahan: ikut mengubah baris di luar target ({suppPreview.changeSet.outOfScopeRowIds.join(", ")}) — perluas cakupan secara eksplisit di panel harga katalog.</span></div>
              )}
              {suppPreview.reasons.length > 0 && (
                <div className="pz-note warn" style={{ margin: "0 8px 6px" }} role="alert"><CircleAlert /><span>{suppPreview.reasons.join(" ")}</span></div>
              )}
              <div style={{ display: "flex", gap: 6, padding: "6px 8px", borderTop: "1px solid var(--line2)", background: "var(--panel2)", flexWrap: "wrap" }}>
                <button type="button" className="btn sm" onClick={() => setSuppPreview(null)}>Batal</button>
                <span className="grow" />
                <span className="muted">Satu persetujuan di sini · satu Ctrl+Z</span>
                <button type="button" className="btn sm primary" data-act="supp-apply" disabled={!suppPreview.changeSet.complete || suppPreview.changeSet.after === suppPreview.changeSet.before} title={suppPreview.changeSet.complete ? "Terapkan penawaran sebagai harga manual proyek" : "Belum dapat diterapkan — periksa alasan di atas"} onClick={applySupplierPreview}>Terapkan penawaran</button>
              </div>
            </div>
          )}
        </div>

        <div className="pz-sec">
          <div className="sub-h">Ringkasan cakupan wilayah</div>
          <div className="pz-note warn" role="note">
            <TriangleAlert />
            <span>Angka cakupan hanya ringkasan administratif — <b>bukan bukti harga tersedia</b> dan tidak pernah menjadi harga. “—” berarti belum diketahui, bukan nol. Sumber tak terverifikasi tidak boleh menjadi harga.</span>
          </div>
          <div className="pz-search">
            <input ref={covFileRef} type="file" accept=".json,application/json" aria-label="Pilih berkas ringkasan cakupan JSON" className="muted" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try { readCoverageText(await f.text()); }
              catch (err) { setCoverage(null); setCovErr(`Berkas tidak dapat dibaca: ${errText(err)}`); }
              e.target.value = "";
            }} />
            <button type="button" className="btn sm" disabled={!covText.trim()} onClick={() => readCoverageText(covText)}>Baca teks JSON</button>
          </div>
          <textarea
            className="pz-review-ta"
            aria-label="Tempel teks ringkasan cakupan JSON"
            placeholder='{"schema":"r2-coverage/1","regions":[…]}'
            value={covText}
            onChange={(e) => setCovText(e.target.value)}
          />
          {covErr && <div className="pz-note warn" role="alert"><CircleAlert /><span>{covErr}</span></div>}
          {coverage && (
            <>
              <div className="pz-note">
                <Info />
                <span>{coverage.regions.length} wilayah sah dari {coverage.total} · {coverage.duplicates.length} duplikat · {coverage.errors.length} catatan/galat. Urutan memprioritaskan wilayah konteks proyek aktif ({liveProject?.info.lokasi || "lokasi tak tercatat"}).</span>
              </div>
              {coverage.errors.length > 0 && (
                <div className="pz-note warn"><CircleAlert /><span>{coverage.errors.join("; ")}</span></div>
              )}
              <label className="srch" style={{ maxWidth: 280 }}>
                <Search />
                <input aria-label="Saring wilayah cakupan" placeholder="Saring kode / nama wilayah…" value={covFilter} onChange={(e) => { setCovFilter(e.target.value); setCovPage(0); }} />
              </label>
              <table className="tbl">
                <thead><tr><th>Kode</th><th>Wilayah</th><th className="num">Resmi</th><th className="num">Pasar</th><th className="num">Lengkap</th><th className="num">Hilang</th><th className="num">Kedalu-warsa</th></tr></thead>
                <tbody>
                  {covPageData.pageItems.map((r) => (
                    <tr key={r.code}>
                      <td className="code">{r.code}</td><td>{r.name}</td>
                      <td className="num">{r.official === null ? "—" : fmt(r.official, 0)}</td>
                      <td className="num">{r.market === null ? "—" : fmt(r.market, 0)}</td>
                      <td className="num">{r.complete === null ? "—" : fmt(r.complete, 0)}</td>
                      <td className="num">{r.missing === null ? "—" : fmt(r.missing, 0)}</td>
                      <td className="num">{r.stale === null ? "—" : fmt(r.stale, 0)}</td>
                    </tr>
                  ))}
                  {!covPageData.pageItems.length && <tr><td colSpan={7} className="muted">Tidak ada wilayah cocok dengan saringan ini.</td></tr>}
                </tbody>
              </table>
              <div className="pz-pager">
                <button type="button" className="btn sm" aria-label="Halaman cakupan sebelumnya" disabled={covPageData.page <= 0} onClick={() => setCovPage(covPageData.page - 1)}><ChevronLeft /> Sebelumnya</button>
                <span aria-live="polite">Halaman {covPageData.page + 1} dari {covPageData.pages} · {covPageData.total} wilayah tampil</span>
                <button type="button" className="btn sm" aria-label="Halaman cakupan berikutnya" disabled={covPageData.page >= covPageData.pages - 1} onClick={() => setCovPage(covPageData.page + 1)}>Berikutnya <ChevronRight /></button>
              </div>
              {covForRegion && covWarnings.length > 0 && (
                <div className="pz-note warn"><TriangleAlert /><span>Wilayah pustaka terpilih ({covForRegion.code}): {covWarnings.join(" ")}</span></div>
              )}
            </>
          )}
        </div>

        <div className="pz-sec">
          <div className="sub-h">Tinjauan padanan harga (hanya baca)</div>
          <div className="pz-note warn" role="note">
            <TriangleAlert />
            <span><b>Hanya baca:</b> berkas ini tidak menyetujui kandidat dan tidak mengubah proyek. Keputusan tetap lewat panel harga katalog.</span>
          </div>
          <div className="pz-search">
            <input ref={fileRef} type="file" accept=".json,application/json" aria-label="Pilih berkas laporan review JSON" className="muted" onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try { readReviewText(await f.text()); }
              catch (err) { setReview(null); setReviewErr(`Berkas tidak dapat dibaca: ${errText(err)}`); }
              e.target.value = "";
            }} />
            <button type="button" className="btn sm" disabled={!reviewText.trim()} onClick={() => readReviewText(reviewText)}>Baca teks JSON</button>
          </div>
          <textarea
            className="pz-review-ta"
            aria-label="Tempel teks laporan review JSON (read-only)"
            placeholder='{"schema":"r2-review/1","entries":[…]}'
            value={reviewText}
            onChange={(e) => setReviewText(e.target.value)}
          />
          {reviewErr && <div className="pz-note warn" role="alert"><CircleAlert /><span>{reviewErr}</span></div>}
          {review && (
            <>
              <div className="pz-note">
                <Info />
                <span>{review.entries.length} entri sah dari {review.total} · {review.duplicates.length} duplikat · {review.errors.length} catatan/galat. {sourceFilter ? `Menampilkan kelas ${sourceFilter}: ${visibleReviewEntries.length}.` : ""}</span>
              </div>
              {review.errors.length > 0 && (
                <div className="pz-note warn"><CircleAlert /><span>{review.errors.join("; ")}</span></div>
              )}
              <table className="tbl">
                <thead><tr><th>Label</th><th>Jenis</th><th>Status (berkas)</th><th>Wilayah/Satuan/Sumber</th><th>Halaman</th><th>Alasan</th></tr></thead>
                <tbody>
                  {visibleReviewEntries.map((en) => (
                    <tr key={en.id}>
                      <td>{en.label} <span className="muted">({en.id})</span></td>
                      <td>{en.kind}</td>
                      <td><span className={cls("chip", en.status === "verified" ? "ok" : en.status === "candidate" ? "warn" : en.status === "held" ? "draft" : "err")}>{REVIEW_STATUS_ID[en.status] ?? en.status}</span></td>
                      <td className="muted">{[en.region, en.unit, en.source].filter(Boolean).join(" · ") || "—"}{en.source ? ` · ${classifySource({ source: en.source })}` : ""}</td>
                      <td>{en.page ?? "—"}</td>
                      <td className="muted">{en.reason}</td>
                    </tr>
                  ))}
                  {!visibleReviewEntries.length && <tr><td colSpan={6} className="muted">Tidak ada entri yang tampil pada filter ini.</td></tr>}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>

      <div className="pfoot">
        <Info />
        <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
          Penjelajah hanya membaca · Enter membuka rincian pilihan · harga diterapkan hanya lewat pratinjau panel katalog
        </span>
      </div>
    </div>
  );
}
