"use client";
// Panel samping Harga Katalog (agen 2 · P0.3) — kontrak di koordinasi/api-2.md.
// Nyata memanggil IPC native next_catalog_status/search/detail lewat adapters/national.ts;
// pencarian cepat dibatasi 8 hasil dan rincian hanya diambil untuk pilihan aktif (lazy).
// Panel TIDAK menulis proyek: pratinjau lewat previewApply agen 3 (model murni), commit
// lewat SATU commitCatalogDecision agen 1 (satu mutate = satu undo). Tanpa paket/desktop,
// panel degradasi jujur ke harga manual/draf — RAB manual tetap berjalan.
import { useEffect, useMemo, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Info, Search, TriangleAlert, X } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, parseNum, rp } from "@/core/format";
import {
  catalogDetail,
  catalogSearch,
  catalogStatus,
  type AnalysisDetail,
  type CatalogDetail,
  type CatalogObservation,
  type CatalogSearchHit,
  type CatalogStatus,
  type ResourceDetail,
} from "@/adapters/national";
import { getProject, revisionBlockStore, useProject } from "@/state/project";
import { toast } from "@/state/app";
import { closePanel, openPanel } from "@/state/layout";
import { useSel } from "@/state/ui";
import { commitCatalogDecision, restoreGridFocus, selectedRowIds } from "./rabActions";
import { ContextBar, useCtxRow, type PanelProps } from "./common";
import {
  assessResource,
  choiceFromAnalysis,
  choiceFromManual,
  choiceFromObservation,
  exceptionGroups,
  LatestRequestGuard,
  matchingRowIds,
  pickCatalogContext,
  pickStrictObservation,
  previewCatalogApply,
  sourceGateReason,
  type CatalogChoice,
  type CatalogPreview,
  type CatalogContext,
  type ComponentTrust,
  type SourceTrust,
} from "./catalogReviewModel";
import { projectResources } from "@/domain/compute";
import "./CatalogReview.css";

export interface CatalogReviewProps extends PanelProps {
  /** Override seleksi grid untuk pengujian/penyematan; default selectedRowIds(). */
  rowIds?: string[];
  /** Tutup panel & pulihkan fokus; default closePanel + restoreGridFocus() tertunda sesudah commit (X9). */
  onClose?: () => void;
  initialQuery?: string;
}

const SEARCH_LIMIT = 8; // delapan hasil cepat (TUGAS P0.3), rincian hanya pilihan aktif
const errText = (e: unknown) => (e instanceof Error ? e.message : typeof e === "string" && e.trim() ? e : "Kesalahan tidak diketahui");
const money = (n: number) => `Rp ${rp(n)}`;
const signed = (n: number) => `${n > 0 ? "+" : ""}${fmt(n, 0)}`;
const STATE_ID: Record<string, string> = { ready: "Siap", review: "Periksa", missing: "Belum ada harga", blocked: "Terblokir" };
const shortHash = (h: string) => (h.trim() ? `${h.slice(0, 8)}…` : "tanpa hash");

type ScopeMode = "selected" | "matching";
type CompProposal = { text: string; fromObs: boolean; note: string; trust?: ComponentTrust };

export function CatalogReview(props: CatalogReviewProps) {
  const { panelId } = props;
  const { p, c, row } = useCtxRow(panelId);
  const liveProject = useProject();
  const selTick = useSel(); // render ulang saat seleksi grid berubah

  const [status, setStatus] = useState<CatalogStatus | null>(null);
  const [statusErr, setStatusErr] = useState<string | null>(null);
  const [pkgId, setPkgId] = useState("");
  const [region, setRegion] = useState("");
  const [period, setPeriod] = useState("");

  const [query, setQuery] = useState(props.initialQuery ?? "");
  const [hits, setHits] = useState<CatalogSearchHit[]>([]);
  const [hi, setHi] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<CatalogSearchHit | null>(null);
  const [detail, setDetail] = useState<CatalogDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchGuard = useRef(new LatestRequestGuard());
  const detailGuard = useRef(new LatestRequestGuard());

  const [policy, setPolicy] = useState<"" | "min" | "max">("");
  const [replaceExisting, setReplaceExisting] = useState(false);
  const [manualText, setManualText] = useState("");
  const [directText, setDirectText] = useState("");
  const [tab, setTab] = useState<"hasil" | "manual">("hasil");
  const [compProps, setCompProps] = useState<Record<string, CompProposal>>({});
  const [localErr, setLocalErr] = useState<string | null>(null);
  const [mapTarget, setMapTarget] = useState(""); // "" = ID katalog apa adanya; diisi = ID proyek terpilih

  const [scopeMode, setScopeMode] = useState<ScopeMode>("selected");
  const [preview, setPreview] = useState<CatalogPreview | null>(null);
  const [previewChoice, setPreviewChoice] = useState<CatalogChoice | null>(null);
  const [previewScope, setPreviewScope] = useState<string[]>([]);

  const pkg = status?.packages.find((x) => x.id === pkgId) ?? null;
  const contextReady = !!pkgId && !!region && !!period;
  const shownHits = contextReady ? hits : [];
  const regionLabel = (code: string) => (pkg?.regionNames?.[code] ? `${code} — ${pkg.regionNames[code]}` : code);
  const trustOf = (src: { synthetic: boolean; complete: boolean; sha256: string }): SourceTrust => ({
    synthetic: src.synthetic, complete: src.complete, sha256: src.sha256,
  });
  const ctx: CatalogContext = useMemo(
    () => ({ packageId: pkgId, version: pkg?.version ?? "", region, period }),
    [pkgId, pkg?.version, region, period],
  );

  // -- cakupan baris: seleksi grid agen 1, jatuh ke baris konteks panel --
  const scopeIds = useMemo<string[]>(() => {
    void selTick;
    const cur = liveProject ?? p;
    if (!cur) return [];
    const raw = props.rowIds?.length ? props.rowIds : [...selectedRowIds(), ...(row && row.type === "item" ? [row.id] : [])];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of raw) {
      if (seen.has(id)) continue;
      seen.add(id);
      const it = cur.items.find((x) => x.id === id);
      if (it?.type === "item") out.push(id);
    }
    return out;
  }, [liveProject, p, row, props.rowIds, selTick]);

  const groups = useMemo(() => (p ? exceptionGroups(p, scopeIds) : []), [p, scopeIds]);

  const doClose = () => {
    if (props.onClose) props.onClose();
    else {
      closePanel(panelId);
      // Fokus sinkron di sini kalah oleh unmount panel saat React commit (X9: activeElement -> BODY).
      // restoreGridFocus menunda ke frame berikut dan tidak mencuri fokus panel lain.
      restoreGridFocus();
    }
  };

  // Saat dibuka (termasuk dibuka ulang): fokus ke pencarian, kecuali pengguna sedang mengetik
  // di input panel lain — jangan curi fokus dari sana.
  useEffect(() => {
    const ae = document.activeElement as HTMLElement | null;
    const typingElsewhere =
      !!ae && ae !== document.body && ae !== document.documentElement && ae.isConnected &&
      (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
      !ae.closest?.(".cat");
    if (!typingElsewhere) searchRef.current?.focus({ preventScroll: true });
  }, []);

  // -- status paket native (sekali saat panel dibuka) --
  useEffect(() => {
    let dead = false;
    catalogStatus()
      .then((s) => {
        if (dead) return;
        setStatus(s);
        // Sadar konteks (bukti3): jangan auto-pilih paket/wilayah pertama bila nama
        // proyek tidak cocok secara unik; ambigu ditolak kosong (pengguna memilih).
        const ctxPick = pickCatalogContext(s.packages, getProject()?.info);
        if (ctxPick.packageId) setPkgId(ctxPick.packageId);
        if (ctxPick.region) setRegion((r) => r || ctxPick.region);
        if (ctxPick.period) setPeriod((r) => r || ctxPick.period);
      })
      .catch((e) => { if (!dead) setStatusErr(errText(e)); });
    return () => { dead = true; };
  }, []);

  // -- pencarian cepat 8 hasil (debounce), rincian tidak diambil di sini --
  useEffect(() => {
    if (!pkgId || !region || !period) return; // wilayah+periode wajib dipilih sadar — tanpa itu tak mencari (hasil lama disembunyikan render)
    const token = searchGuard.current.begin();
    const t = setTimeout(() => {
      catalogSearch(pkgId, query, { region, period, limit: SEARCH_LIMIT })
        .then((h) => {
          if (!searchGuard.current.isCurrent(token)) return; // respons usang: jangan timpa query terbaru
          setHits(h);
          setHi(0);
          setListOpen(true);
          setSearchErr(null);
        })
        .catch((e) => { if (searchGuard.current.isCurrent(token)) setSearchErr(errText(e)); });
    }, 250);
    return () => clearTimeout(t);
  }, [query, pkgId, region, period]);

  const pick = (hit: CatalogSearchHit) => {
    setPicked(hit);
    setListOpen(false);
    setDetail(null);
    setDetailErr(null);
    setLocalErr(null);
    setPolicy("");
    setMapTarget("");
    setCompProps({});
    setPreview(null);
    setPreviewChoice(null);
    const token = detailGuard.current.begin();
    setDetailBusy(true);
    catalogDetail(pkgId, hit.kind, hit.id)
      .then((d) => { if (detailGuard.current.isCurrent(token)) setDetail(d); })
      .catch((e) => { if (detailGuard.current.isCurrent(token)) setDetailErr(errText(e)); })
      .finally(() => { if (detailGuard.current.isCurrent(token)) setDetailBusy(false); });
  };

  // -- usulan harga komponen analisis (lazy per komponen aktif) --
  useEffect(() => {
    if (!detail || detail.kind !== "analysis" || !pkgId) return;
    let dead = false;
    const ad = detail as AnalysisDetail;
    Promise.all(
      ad.components.map(async (comp) => {
        try {
          const rd = (await catalogDetail(pkgId, "resource", comp.resourceId)) as ResourceDetail;
          // Ketat (aktual): bukan find pertama — hanya satu kandidat terverifikasi
          // dari sumber lengkap non-sintetis yang boleh diusulkan; ambigu = kosong.
          const trust: SourceTrust = { synthetic: rd.source.synthetic, complete: rd.source.complete, sha256: rd.source.sha256 };
          const pickedStrict = pickStrictObservation(rd.observations, { region, period, unit: comp.resourceUnit }, trust);
          const obs = pickedStrict.candidate;
          if (!obs) return [comp.resourceId, { text: "", fromObs: false, note: pickedStrict.reason } as CompProposal] as const;
          const text = obs.minPrice === obs.maxPrice ? String(obs.minPrice) : "";
          return [comp.resourceId, { text, fromObs: true, trust: { ...trust, verified: true }, note: obs.minPrice === obs.maxPrice ? `Observasi terverifikasi ${obs.id} (edisi ${obs.edition}): ${money(obs.minPrice)}/${comp.resourceUnit}` : `Rentang terverifikasi ${obs.id} (edisi ${obs.edition}): ${money(obs.minPrice)}–${money(obs.maxPrice)} — isi harga pilihan Anda` }] as const;
        } catch (e) {
          return [comp.resourceId, { text: "", fromObs: false, note: `Rincian komponen gagal: ${errText(e)}` }] as const;
        }
      }),
    ).then((pairs) => { if (!dead) setCompProps(Object.fromEntries(pairs)); });
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, pkgId, region, period]);

  const assessment = useMemo(() => {
    if (!detail || detail.kind !== "resource") return null;
    return assessResource(detail, { version: ctx.version, region, period });
  }, [detail, ctx.version, region, period]);

  const effectiveScope = (choice: CatalogChoice, mode: ScopeMode): string[] => {
    if (!p || mode !== "matching" || choice.kind === "direct") return scopeIds;
    // Perluasan eksplisit: pilihan pengguna SELALU termasuk, ditambah semua yang cocok.
    const m = matchingRowIds(p, choice);
    return [...new Set([...scopeIds, ...m])];
  };

  const makePreview = (choice: CatalogChoice, mode: ScopeMode = scopeMode) => {
    if (!p) return;
    setLocalErr(null);
    const ids = effectiveScope(choice, mode);
    const pr = previewCatalogApply(p, ids, choice);
    setPreview(pr);
    setPreviewChoice(choice);
    setPreviewScope(ids);
  };

  const clearPreview = () => {
    setPreview(null);
    setPreviewChoice(null);
    setPreviewScope([]);
  };

  const applyPreview = () => {
    const pr = preview;
    if (!p || !pr?.complete || !previewChoice) return;
    const shownFp = pr.changeSet?.fingerprint ?? pr.fingerprint;
    const blockAtBefore = revisionBlockStore.get().at;
    const res = commitCatalogDecision({
      projectId: p.id,
      label: "Terapkan harga katalog",
      decisions: [{ rowIds: previewScope }],
      apply: (cur) => {
        const fresh = previewCatalogApply(cur, previewScope, previewChoice);
        if (!fresh.complete || !fresh.candidate)
          throw new Error(fresh.reasons.join("; ") || "Pratinjau belum lengkap — tidak diterapkan");
        const freshFp = fresh.changeSet?.fingerprint ?? fresh.fingerprint;
        if (freshFp && shownFp && freshFp !== shownFp)
          throw new Error("Pratinjau basi — proyek berubah sejak pratinjau dibuat. Buat pratinjau ulang sebelum menerapkan.");
        return fresh.candidate;
      },
    });
    // commitCatalogDecision di agen 1 tidak melihat hasil mutate; bila guard revisi
    // menolak di dalam mutate, commit tetap tampak ok — verifikasi di sini: hanya
    // tutup/lapor sukses bila tidak ada penolakan guard baru selama commit.
    const blockNow = revisionBlockStore.get();
    if (res.ok && blockNow.at > blockAtBefore) {
      const reason = blockNow.reason ?? "Perubahan ditolak guard revisi";
      setLocalErr(reason);
      toast(reason);
      return; // fokus tetap di panel; pratinjau tidak ditutup paksa
    }
    if (res.ok) {
      toast(`Harga diterapkan pada ${res.appliedRowIds.length} pekerjaan — satu Ctrl+Z untuk mengurungkan`);
      doClose();
    } else {
      toast(res.reason ?? "Penerapan ditolak");
      setLocalErr(res.reason ?? "Penerapan ditolak");
    }
  };

  const onRootKey = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      if (preview?.complete) { e.preventDefault(); applyPreview(); }
      return;
    }
    if (e.key === "Escape") {
      if (listOpen) { setListOpen(false); searchRef.current?.focus({ preventScroll: true }); }
      else if (preview) clearPreview();
      else doClose();
      e.preventDefault();
      return;
    }
    const inSearch = (e.target as HTMLElement)?.closest?.("[data-cat-search]") || (e.target as HTMLElement)?.closest?.("[data-cat-hits]");
    if (!inSearch || !shownHits.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setListOpen(true); setHi((h) => Math.min(shownHits.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter" && (e.target as HTMLElement).closest?.("[data-cat-search]")) {
      e.preventDefault();
      if (shownHits[hi]) pick(shownHits[hi]); // Enter memilih kandidat — bukan persetujuan massal
    }
  };

  const mappedResource = (rd: ResourceDetail) =>
    mapTarget ? projectResources(p).find((r) => r.id === mapTarget) : undefined;

  const pickObservation = (obs: CatalogObservation) => {
    if (!detail || detail.kind !== "resource") return;
    const mapped = mappedResource(detail);
    const built = choiceFromObservation({
      packageId: ctx.packageId, version: ctx.version, region, period,
      resource: {
        resourceId: mapped?.id ?? detail.id,
        name: mapped?.name ?? detail.name,
        unit: mapped?.unit ?? detail.unit,
        resourceKind: mapped?.kind ?? detail.resourceKind,
        spec: mapped ? undefined : detail.spec,
      },
      observation: obs,
      policy: policy || undefined,
      replaceExisting,
      trust: trustOf(detail.source),
    });
    if (!built.ok) { setLocalErr(built.reason); return; }
    makePreview(built.choice);
  };

  const submitManualResource = () => {
    if (!detail || detail.kind !== "resource") return;
    const v = parseNum(manualText);
    if (v === null) { setLocalErr("Harga manual tidak valid — tidak ditulis sebagai nol"); return; }
    const mapped = mappedResource(detail);
    const built = choiceFromManual({
      resourceId: mapped?.id ?? detail.id, name: mapped?.name ?? detail.name, unit: mapped?.unit ?? detail.unit,
      kind: mapped?.kind ?? detail.resourceKind, spec: mapped ? undefined : detail.spec,
      effective: v, replaceExisting, ctx: { ...ctx, source: detail.source.id },
    });
    if (!built.ok) { setLocalErr(built.reason); return; }
    makePreview(built.choice);
  };

  const submitDirect = () => {
    const v = parseNum(directText);
    if (v === null) { setLocalErr("Harga langsung tidak valid — tidak ditulis sebagai nol"); return; }
    const built = choiceFromManual({ effective: v });
    if (!built.ok) { setLocalErr(built.reason); return; }
    makePreview(built.choice);
  };

  const submitAnalysis = () => {
    if (!detail || detail.kind !== "analysis") return;
    const ad = detail as AnalysisDetail;
    const prices: Record<string, number> = {};
    const origins: Record<string, "catalog" | "manual"> = {};
    const trusts: Record<string, ComponentTrust> = {};
    for (const comp of ad.components) {
      const prop = compProps[comp.resourceId];
      const v = prop ? parseNum(prop.text) : null;
      if (v !== null) prices[comp.resourceId] = v;
      origins[comp.resourceId] = prop?.fromObs ? "catalog" : "manual";
      if (prop?.fromObs && prop.trust) trusts[comp.resourceId] = prop.trust;
      else if (prop?.fromObs) delete origins[comp.resourceId]; // katalog tanpa trust bukti → builder menolak aman
    }
    const built = choiceFromAnalysis(ad, prices, { ctx: { ...ctx, source: ad.source.id }, replaceExisting, origins, trusts });
    if (!built.ok) { setLocalErr(built.reason); return; }
    makePreview(built.choice);
  };

  if (!p || !c) {
    return (
      <div className="pan cat">
        <ContextBar panelId={panelId} row={row} />
        <div className="cat-body"><div className="cat-note"><Info /><span>Tidak ada proyek aktif — buka proyek di RAB terlebih dahulu. Harga manual tetap dapat dipakai di sana.</span></div></div>
      </div>
    );
  }

  const resourceDetail = detail?.kind === "resource" ? detail : null;
  const analysisDetail = detail?.kind === "analysis" ? detail : null;
  const compBusy = !!analysisDetail && analysisDetail.components.some((c) => !compProps[c.resourceId]);
  const matchingObs = resourceDetail ? resourceDetail.observations.filter((o) => o.region === region && o.period === period) : [];
  const scopeNames = scopeIds.map((id) => c.byId.get(id)).filter(Boolean);

  return (
    <div className="pan cat" onKeyDown={onRootKey}>
      <ContextBar panelId={panelId} row={row} extra={<button type="button" className="xbtn" aria-label="Tutup panel harga katalog" title="Tutup (Esc)" onClick={doClose}><X /></button>} />

      <div className="ptool wrap">
        <label className="inline-lab">
          Paket
          <select
            aria-label="Paket katalog"
            value={pkgId}
            disabled={!status?.packages.length}
            onChange={(e) => {
              setPkgId(e.target.value);
              setRegion(""); // paket baru: wilayah/periode wajib dipilih sadar, bukan otomatis pertama
              setPeriod("");
              setPicked(null); setDetail(null); setCompProps({}); clearPreview();
            }}
          >
            {status?.packages.map((x) => (
              <option key={x.id} value={x.id}>{x.id} · {x.version}{x.available ? "" : " (tidak tersedia)"}</option>
            ))}
            {!status?.packages.length && <option value="">— belum ada paket —</option>}
          </select>
        </label>
        <select aria-label="Wilayah katalog" value={region} disabled={!pkg?.regions?.length} onChange={(e) => { setRegion(e.target.value); setCompProps({}); setDetail(null); setPicked(null); clearPreview(); }}>
          {!region && <option value="">— pilih wilayah —</option>}
          {(pkg?.regions?.length ? pkg.regions : region ? [region] : []).map((r) => <option key={r} value={r}>{regionLabel(r)}</option>)}
        </select>
        <select aria-label="Periode katalog" value={period} disabled={!pkg?.periods?.length} onChange={(e) => { setPeriod(e.target.value); setCompProps({}); setDetail(null); setPicked(null); clearPreview(); }}>
          {!period && <option value="">— pilih periode —</option>}
          {(pkg?.periods?.length ? pkg.periods : period ? [period] : []).map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
        {pkg?.available ? <span className="chip ok"><CircleCheck /> Katalog tersedia</span> : <span className="chip draft">Draf / manual</span>}
        {pkg?.synthetic && <span className="chip warn">Paket sintetis (uji) — tidak mengisi harga produksi</span>}
      </div>

      <div className="cat-body">
        {statusErr && (
          <div className="cat-note warn" role="alert">
            <TriangleAlert />
            <span><b>Katalog native tidak tersedia:</b> {statusErr}. RAB manual tetap berjalan — gunakan tab <b>Manual</b> atau lanjut sebagai draf.{" "}
              <button type="button" className="lnk" data-act="open-catalog-import" onClick={() => openPanel("tool.pustaka")}>Impor database harga…</button></span>
          </div>
        )}
        {status && !status.available && !statusErr && (
          <div className="cat-note warn" role="alert">
            <TriangleAlert />
            <span>{status.reason ?? "Tidak ada paket katalog yang lolos pemeriksaan."} RAB manual tetap dapat dipakai.{" "}
              <button type="button" className="lnk" data-act="open-catalog-import" onClick={() => openPanel("tool.pustaka")}>Impor database harga…</button></span>
          </div>
        )}

        <div className="cat-sec">
          <div className="sub-h">Cakupan pekerjaan</div>
          <div className="scope-row">
            <div className="seg" role="group" aria-label="Cakupan penerapan">
              <button type="button" className={cls(scopeMode === "selected" && "on")} onClick={() => { setScopeMode("selected"); if (previewChoice) makePreview(previewChoice, "selected"); }}>Baris terpilih</button>
              <button type="button" className={cls(scopeMode === "matching" && "on")} onClick={() => { setScopeMode("matching"); if (previewChoice) makePreview(previewChoice, "matching"); }}>Semua yang cocok</button>
            </div>
            <span className="muted">{scopeIds.length} pekerjaan terpilih</span>
          </div>
          <div className="scope-names" title={scopeNames.map((r) => `${r!.path} ${r!.name}`).join("\n")}>
            {scopeNames.length ? scopeNames.map((r) => `${r!.path}`).join(" · ") : "Belum ada pekerjaan dipilih — pilih baris di RAB"}
          </div>
        </div>

        {groups.length > 0 && (
          <div className="cat-sec">
            <div className="sub-h">Perlu diperiksa ({groups.length} kelompok) — satu keputusan untuk pengulangan identik</div>
            {groups.slice(0, 5).map((g) => (
              <div className="cat-exc" key={g.key}>
                <TriangleAlert className="warn" />
                <button
                  type="button"
                  className="t"
                  title={`${g.reason} — ${g.rowIds.length} pekerjaan`}
                  onClick={() => {
                    if (g.key === "harga-langsung") setTab("manual");
                    else { setTab("hasil"); setQuery(g.resourceId ?? g.ahspCode ?? g.title); searchRef.current?.focus({ preventScroll: true }); }
                  }}
                >
                  {g.title}{g.unit ? ` (${g.unit})` : ""}
                </button>
                <span className="chip warn">{g.rowIds.length} pekerjaan</span>
              </div>
            ))}
          </div>
        )}

        <div className="cat-sec">
          <div className="seg" role="tablist" aria-label="Sumber harga">
            <button type="button" role="tab" aria-selected={tab === "hasil"} className={cls(tab === "hasil" && "on")} onClick={() => setTab("hasil")}>Katalog</button>
            <button type="button" role="tab" aria-selected={tab === "manual"} className={cls(tab === "manual" && "on")} onClick={() => setTab("manual")}>Manual</button>
          </div>

          {tab === "hasil" ? (
            <>
              <div className="cat-searchrow" data-cat-search>
                <label className="srch">
                  <Search />
                  <input
                    ref={searchRef}
                    data-cat-search-input
                    aria-label="Cari sumber daya atau analisis katalog"
                    placeholder="Kode / nama / spesifikasi… (↑↓ pilih · Enter rincian)"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setListOpen(true); }}
                    onFocus={() => setListOpen(true)}
                  />
                </label>
                {query && <button type="button" className="xbtn" aria-label="Hapus kata pencarian" onClick={() => { setQuery(""); searchRef.current?.focus({ preventScroll: true }); }}><X /></button>}
              </div>
              {searchErr && <div className="cat-note warn" role="alert"><TriangleAlert /><span>{searchErr}</span></div>}
              {listOpen && shownHits.length > 0 && (
                <div className="cat-hits" data-cat-hits role="listbox" aria-label="Hasil katalog (8 tercepat)">
                  {shownHits.map((h, i) => (
                    <button
                      key={`${h.kind}:${h.id}`}
                      type="button"
                      role="option"
                      aria-selected={i === hi}
                      className={cls("cat-hit", i === hi && "on")}
                      onMouseEnter={() => setHi(i)}
                      onClick={() => pick(h)}
                    >
                      <span className="cat-hit-t">
                        <span className="chip">{h.kind === "resource" ? "Sumber daya" : "Analisis"}</span>
                        <span className="code">{h.code}</span>
                        <span className="nm">{h.name}</span>
                      </span>
                      <span className="meta">{h.spec ? `${h.spec} · ` : ""}satuan {h.unit}{h.resourceKind ? ` · ${h.resourceKind}` : ""}{h.analysisKind ? ` · ${h.analysisKind}` : ""}</span>
                    </button>
                  ))}
                </div>
              )}
              {listOpen && !contextReady && pkgId && (
                <div className="cat-note"><Info /><span>Pilih wilayah dan periode secara sadar terlebih dahulu — pencarian tidak berjalan tanpa keduanya.</span></div>
              )}
              {listOpen && contextReady && !shownHits.length && !searchErr && (
                <div className="cat-note"><Info /><span>Tidak ada hasil katalog untuk “{query}” pada {region} · {period}. Coba kata lain, atau gunakan harga manual.</span></div>
              )}

              {detailBusy && <div className="cat-note"><Info /><span>Memuat rincian pilihan aktif…</span></div>}
              {detailErr && <div className="cat-note warn" role="alert"><CircleAlert /><span>{detailErr}</span></div>}

              {picked?.kind === "resource" && resourceDetail && (
                <div className="cat-detail">
                  <div className="cat-detail-h">
                    <b>{resourceDetail.code}</b><span>{resourceDetail.name}</span>
                    <span className="muted">{resourceDetail.resourceKind} · {resourceDetail.spec} · satuan {resourceDetail.unit}</span>
                    <span className="muted small" title={resourceDetail.source.sha256}>Acuan: {resourceDetail.source.name || resourceDetail.source.id}{resourceDetail.source.publisher ? ` · ${resourceDetail.source.publisher}` : ""}{resourceDetail.source.reference ? ` · ${resourceDetail.source.reference}` : ""} · locator {resourceDetail.sourceLocator} · SHA-256 {shortHash(resourceDetail.source.sha256)}{resourceDetail.source.synthetic ? " · SINTETIS (uji)" : ""}{resourceDetail.source.complete ? "" : " · sumber belum lengkap"}</span>
                    {assessment && <span className={cls("chip", assessment.state === "ready" ? "ok" : assessment.state === "review" ? "warn" : assessment.state === "missing" ? "" : "err")}>{STATE_ID[assessment.state]}: {assessment.reason}</span>}
                  </div>
                  <div className="cat-obs">
                    {matchingObs.length === 0 && <div className="cat-note"><Info /><span>Belum ada observasi untuk {region || "wilayah ini"}{period ? ` · ${period}` : ""}. Harga wilayah lain tidak disalin.</span></div>}
                    {matchingObs.map((o: CatalogObservation) => {
                      const range = o.minPrice !== o.maxPrice;
                      const gate = o.verificationStatus !== "verified"
                        ? "Observasi belum terverifikasi — hanya baca"
                        : sourceGateReason(trustOf(resourceDetail.source));
                      const fillable = !gate;
                      const effectivePicked = range && policy ? (policy === "max" ? o.maxPrice : o.minPrice) : o.minPrice;
                      return (
                        <div className="cat-obs-r" key={o.id}>
                          <span className="muted">{o.id} · edisi {o.edition} · locator {o.sourceLocator} · {o.verificationStatus === "verified" ? "terverifikasi" : "belum terverifikasi"}</span>
                          <span className="muted small">PPN {o.taxIncluded === null ? "tidak diketahui" : o.taxIncluded ? "termasuk" : "tidak termasuk"} · ongkir {o.shippingIncluded === null ? "tidak diketahui" : o.shippingIncluded ? "termasuk" : "tidak termasuk"}</span>
                          {range && policy === "" && <span className="muted">rentang — pilih kebijakan (min/maks dibandingkan apa adanya):</span>}
                          {range && (
                            <>
                              <button type="button" className={cls("btn sm", policy === "min" && "primary")} onClick={() => setPolicy("min")}>{money(o.minPrice)} (min)</button>
                              <button type="button" className={cls("btn sm", policy === "max" && "primary")} onClick={() => setPolicy("max")}>{money(o.maxPrice)} (maks)</button>
                            </>
                          )}
                          <span className="pr">{range ? `${money(o.minPrice)}–${money(o.maxPrice)}` : money(o.minPrice)} /{o.unit}{range && policy ? ` · efektif terpilih ${money(effectivePicked)}` : ""}</span>
                          {fillable ? (
                            <button type="button" className="btn sm" disabled={range && !policy} title={range && !policy ? "Pilih minimum/maksimum dulu — rentang tidak ditebak" : "Buat pratinjau harga ini"} onClick={() => pickObservation(o)}>Pratinjau</button>
                          ) : (
                            <span className="chip" title={gate ?? undefined}>Hanya baca</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <label className="chk" style={{ padding: "5px 8px" }}>
                    Petakan ke sumber daya proyek:
                    <select
                      aria-label="Petakan ke sumber daya proyek (satuan harus cocok)"
                      value={mapTarget || resourceDetail.id}
                      onChange={(e) => { setMapTarget(e.target.value === resourceDetail.id ? "" : e.target.value); clearPreview(); }}
                    >
                      <option value={resourceDetail.id}>{resourceDetail.id} — ID katalog sama ({resourceDetail.unit})</option>
                      {projectResources(p).filter((r) => r.unit === resourceDetail.unit && r.id !== resourceDetail.id).map((r) => (
                        <option key={r.id} value={r.id}>{r.id} — {r.name} ({r.unit})</option>
                      ))}
                    </select>
                  </label>
                  <label className="chk" style={{ padding: "5px 8px" }}>
                    <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                    Gantikan harga manual/terkunci bila ada (pilihan eksplisit)
                  </label>
                </div>
              )}

              {picked?.kind === "analysis" && analysisDetail && (
                <div className="cat-detail">
                  <div className="cat-detail-h">
                    <b>{analysisDetail.code}</b><span>{analysisDetail.name}</span>
                    <span className="muted">{analysisDetail.analysisKind} · per {analysisDetail.unit}</span>
                    <span className="muted small" title={analysisDetail.source.sha256}>Acuan: {analysisDetail.source.name || analysisDetail.source.id}{analysisDetail.source.publisher ? ` · ${analysisDetail.source.publisher}` : ""}{analysisDetail.source.reference ? ` · ${analysisDetail.source.reference}` : ""} · locator {analysisDetail.sourceLocator} · SHA-256 {shortHash(analysisDetail.source.sha256)}{analysisDetail.source.synthetic ? " · SINTETIS (uji)" : ""}{analysisDetail.source.complete ? "" : " · sumber belum lengkap"}</span>
                    {compBusy && <span className="muted">memuat usulan komponen…</span>}
                  </div>
                  <div>
                    {analysisDetail.components.map((comp) => {
                      const prop = compProps[comp.resourceId];
                      return (
                        <div className="cat-comp" key={comp.resourceId}>
                          <span>
                            <span className="code">{comp.resourceCode}</span> {comp.resourceName}
                            <span className="muted"> · {comp.resourceSpec} · {comp.resourceUnit} · ×{fmt(comp.coefficient, 4)}</span>
                            <div className="muted small">{prop?.note ?? "…"}</div>
                          </span>
                          <input
                            className="cat-price num"
                            aria-label={`Harga ${comp.resourceName} (${comp.resourceUnit})`}
                            inputMode="decimal"
                            placeholder="Harga /satuan"
                            value={prop?.text ?? ""}
                            onChange={(e) => setCompProps((s) => ({ ...s, [comp.resourceId]: { text: e.target.value, fromObs: false, note: s[comp.resourceId]?.note ?? "" } }))}
                          />
                          <span className="muted">/{comp.resourceUnit}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="cat-detail-h" style={{ borderTop: "1px solid var(--line2)", borderBottom: "none" }}>
                    <label className="chk">
                      <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                      Gantikan harga manual/terkunci bila ada
                    </label>
                    <span className="grow" />
                    <button type="button" className="btn sm primary" disabled={compBusy} onClick={submitAnalysis}>Buat pratinjau analisis</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="cat-manual">
              {resourceDetail ? (
                <>
                  <div className="cat-note"><Info /><span>Manual untuk sumber daya terpilih <b>{resourceDetail.code} — {resourceDetail.name}</b> (satuan {resourceDetail.unit} terkunci oleh katalog). Harga ditulis sebagai override proyek.</span></div>
                  <div className="row">
                    <label htmlFor="cat-manual-price">Harga /{resourceDetail.unit} (Rp)</label>
                    <input id="cat-manual-price" className="cat-price num" inputMode="decimal" placeholder="mis. 4.000" value={manualText} onChange={(e) => setManualText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitManualResource(); } }} />
                    <button type="button" className="btn primary" onClick={submitManualResource}>Buat pratinjau</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="cat-note"><Info /><span>Harga langsung untuk baris terpilih <b>tanpa AHSP dikenal</b> (satuan mengikuti baris; kode AHSP asing tidak menghalangi). Baris ber-AHSP dikenal atau ber-rumus harga ditolak dengan alasan di pratinjau.</span></div>
                  <div className="row">
                    <label htmlFor="cat-direct-price">Harga satuan langsung (Rp)</label>
                    <input id="cat-direct-price" className="cat-price num" inputMode="decimal" placeholder="mis. 75.000" value={directText} onChange={(e) => setDirectText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submitDirect(); } }} />
                    <button type="button" className="btn primary" onClick={submitDirect}>Buat pratinjau</button>
                  </div>
                </>
              )}
              <label className="chk">
                <input type="checkbox" checked={replaceExisting} onChange={(e) => setReplaceExisting(e.target.checked)} />
                Gantikan harga manual/terkunci bila ada (khusus sumber daya)
              </label>
            </div>
          )}

          {localErr && <div className="cat-note warn" role="alert"><CircleAlert /><span>{localErr}</span></div>}

          {preview && (
            <div className="cat-prev" aria-label="Pratinjau dampak harga">
              <div className="cat-prev-h">
                <b>Pratinjau dampak</b>
                {preview.complete ? <span className="chip ok"><CircleCheck /> Siap diterapkan</span> : <span className="chip draft">DRAF — belum lengkap</span>}
                <span className="muted">{preview.summary}</span>
              </div>
              <div className="tot">
                <span className="k">Subtotal sebelum (sebelum PPN)</span><span className="v">{money(preview.beforeTotal)}</span>
                <span className="k">Subtotal sesudah</span><span className="v">{preview.afterTotal === null ? "— (draf)" : money(preview.afterTotal)}</span>
                <span className="k">Selisih</span><span className="v">{preview.delta === null ? "—" : `${money(preview.delta)} (${signed(preview.delta)})`}</span>
                <span className="k">Pekerjaan terdampak</span><span className="v">{preview.affectedRowIds.length}</span>
                <span className="k">Sumber</span><span className="v" style={{ fontWeight: 400 }}>{preview.changeSet ? `${preview.changeSet.catalogVersion || "manual proyek"} · ${preview.changeSet.context.source ?? ""}` : "manual proyek"}</span>
                {preview.changeSet && preview.changeSet.decisions.some((d) => d.replacedOrigin && d.effective !== undefined && d.effectiveBefore !== null && d.effective !== d.effectiveBefore) && (
                  <>
                    <span className="k">Menggantikan</span>
                    <span className="v" style={{ fontWeight: 400 }}>{preview.changeSet.decisions.filter((d) => d.replacedOrigin && d.effective !== undefined && d.effectiveBefore !== null && d.effective !== d.effectiveBefore).map((d) => `${d.resourceId} (${d.replacedOrigin === "manual" ? "manual" : d.replacedOrigin === "pin" ? "terkunci" : "katalog"} ${money(d.effectiveBefore ?? 0)} → ${money(d.effective ?? 0)})`).join("; ")}</span>
                  </>
                )}
              </div>
              {preview.outOfScopeRowIds.length > 0 && (
                <div className="cat-note warn" style={{ margin: "6px 8px 0" }} role="alert">
                  <TriangleAlert />
                  <span>
                    <b>Ditahan:</b> di luar pilihan ikut berubah — {preview.outOfScopeRowIds.map((id) => { const r = c.byId.get(id); return r ? `${r.path} ${r.name}` : id; }).join("; ")}. Harga sumber daya berlaku se-proyek dan tidak diterapkan senyap.{" "}
                    <button type="button" className="lnk" data-act="cat-expand-scope" onClick={() => { setScopeMode("matching"); if (previewChoice) makePreview(previewChoice, "matching"); }}>
                      Perluas ke semua yang cocok
                    </button>{" "}
                    atau lanjut sebagai draf.
                  </span>
                </div>
              )}
              <table className="tbl">
                <thead><tr><th>Pekerjaan</th><th className="num">Lama (Rp)</th><th className="num">Baru (Rp)</th><th className="num">Selisih</th><th>Galat tersisa</th></tr></thead>
                <tbody>
                  {preview.rows.map((r) => (
                    <tr key={r.rowId}>
                      <td>{r.name} <span className="muted">({r.unit})</span></td>
                      <td className="num">{money(r.before)}</td>
                      <td className="num">{r.after === null ? "—" : money(r.after)}</td>
                      <td className="num">{r.delta === null ? "—" : signed(r.delta)}</td>
                      <td className="muted">{r.errors.join("; ") || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.reasons.length > 0 && (
                <div className="cat-reasons" role="alert">
                  {preview.reasons.map((r, i) => <div className="r" key={i}><CircleAlert /><span>{r}</span></div>)}
                </div>
              )}
              <div className="cat-actions">
                <button type="button" className="btn" onClick={() => { clearPreview(); toast("Pratinjau dibatalkan — RAB tidak berubah dan tetap dapat disunting sebagai draf"); }}>
                  Lanjut sebagai draf
                </button>
                <span className="grow" />
                <span className="muted">Satu persetujuan · satu Ctrl+Z</span>
                <button
                  type="button"
                  className="btn primary"
                  disabled={!preview.complete}
                  title={preview.complete ? "Terapkan sebagai satu transaksi (Ctrl+Enter)" : "Belum dapat diterapkan: pratinjau belum lengkap / masih bermasalah — draf tetap dapat disimpan"}
                  onClick={applyPreview}
                >
                  <CircleCheck /> Terapkan
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="pfoot">
        <Info />
        <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
          Pencarian tidak mengubah proyek · Enter memilih kandidat · Ctrl+Enter menerapkan hanya setelah pratinjau lengkap · Esc menutup berjenjang
        </span>
      </div>
    </div>
  );
}
