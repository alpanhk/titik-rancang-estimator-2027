"use client";
// Panel pendukung: Navigator, Validasi, Catatan, Riwayat, Rekapitulasi, Informasi Proyek, Distribusi Biaya.
import { Fragment, useMemo } from "react";
import { CircleAlert, CircleCheck, FolderTree, History, Info, Redo2, Search, ShieldCheck, StickyNote, TriangleAlert, Undo2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, fmtTime, rp, terbilang } from "@/core/format";
import { usePersistScroll, useStore } from "@/core/store";
import * as M from "@/docking/model";
import { nonppnConfirmationList, useVersionedSummary } from "@/adapters/compute";
import type { VersionedSummary } from "@/adapters/compute";
import { buildingOf, sheetModels, totalsFor } from "@/domain/projectModel";
import { ancestors, resourceNeeds } from "@/domain/compute";
import type { Row } from "@/domain/compute";
import { exportReadiness } from "@/domain/revisionGuard";
import { exportBlockers, formatVolumeBlocker, validateFinal, type VolumeBlocker } from "@/domain/volumeP9";
import type { ProjectInfo } from "@/domain/types";
import { runCmd } from "@/registry/commands";
import { PANELS } from "@/registry/meta";
import { openPanel, useLayout } from "@/state/layout";
import { projectStore, setInfo, setNote, updateItem, useComputed, useProject } from "@/state/project";
import { pkey, selectItem, setUi, usePUi, useSel, useUi } from "@/state/ui";
import { enableMulti, listSheets, switchSheet } from "@/domain/multiO";
import { mutateMulti } from "@/state/project";
import { toast } from "@/state/app";
import { MultiNavigator } from "./MultiWorkspace";
import { ContextBar, Empty, SimTag, useCtxRow, type PanelProps } from "./common";
import { NumInput, TextInput } from "./estimasi";

export function NavigatorPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const layout = useLayout();
  const [q, setQ] = useUi("nav.q", "");
  const [mode, setMode] = usePUi<"pohon" | "dokumen">("nav.unifiedMode", "pohon");
  const ref = usePersistScroll("nav");
  if (!p || !c) return null;

  const sheets = p.multiRab ? listSheets(p) : [];
  const activeSheet = sheets.find((s) => s.node.id === p.multiRab?.activeId);
  const parentBuilding = activeSheet && p.multiRab ? buildingOf(new Map(p.multiRab.nodes.map((n) => [n.id, n])), activeSheet.node.id) : undefined;

  const anc = new Set(sel ? [sel, ...ancestors(c, sel).map((a) => a.id)] : []);
  const ql = q.trim().toLowerCase();
  const groups = c.rows.filter((r) => r.type === "group" && (!ql || r.name.toLowerCase().includes(ql)));
  const nearest = sel ? ([sel, ...ancestors(c, sel).map((a) => a.id).reverse()].find((id) => c.byId.get(id)?.type === "group") ?? null) : null;

  return (
    <div className="pan" data-testid="unified-navigator-proyek">
      {/* Indikator jelas Proyek, Gedung, Lembar Kerja, dan Cakupan Hitung Aktif */}
      <div style={{ padding: "5px 8px", background: "#f2f7f6", borderBottom: "1px solid var(--line)", fontSize: 11, display: "flex", flexDirection: "column", gap: 2 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
          <b style={{ color: "var(--acc)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={p.info.name}>
            {p.info.name}
          </b>
          <span className="chip ok" style={{ height: 16, fontSize: 10 }}>
            {p.multiRab ? `${sheets.length} RAB` : "RAB Tunggal"}
          </span>
        </div>
        {p.multiRab && (
          <div className="muted" style={{ fontSize: 10, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {parentBuilding ? <>Gedung: <b>{parentBuilding.name}</b> · </> : null}
            Lembar: <b>{activeSheet?.node.name ?? "Utama"}</b>
          </div>
        )}
      </div>

      <div className="ptool" style={{ minHeight: 25 }}>
        <div className="seg" style={{ width: "100%" }}>
          <button style={{ flex: 1 }} className={cls(mode === "pohon" && "on")} onClick={() => setMode("pohon")}>
            Proyek &amp; Multi-RAB
          </button>
          <button style={{ flex: 1 }} className={cls(mode === "dokumen" && "on")} onClick={() => setMode("dokumen")}>
            Dokumen &amp; Bab
          </button>
        </div>
      </div>

      {mode === "pohon" && p.multiRab ? (
        <div className="pan-body" style={{ display: "flex", flexDirection: "column" }}>
          <button
            type="button"
            className="nav-doc"
            style={{ borderBottom: "1px solid var(--line2)", fontWeight: 600, background: "#fafcfb" }}
            onClick={() => {
              setUi("multi.rekapMode", "proyek");
              openPanel("doc.rekap");
            }}
            title="Buka Rekapitulasi Konsolidasi Seluruh Gedung & Disiplin Proyek (tanpa hitung ganda)"
          >
            <FolderTree />
            <span>Rekapitulasi Proyek</span>
            <i>konsolidasi</i>
          </button>
          <div style={{ flex: 1, minHeight: 0, overflow: "auto" }}>
            <MultiNavigator p={p} standalone inDockPanel />
          </div>
        </div>
      ) : (
        <div className="pan-body" ref={ref}>
          {mode === "pohon" && !p.multiRab && (
            <div style={{ padding: 8, borderBottom: "1px solid var(--line2)", background: "#fafbfc", display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="small muted">
                Proyek ini masih memakai lembar RAB tunggal. Aktifkan pohon <b>Multi-RAB</b> untuk mengelola banyak Gedung (Struktur, Arsitektur, MEP, Kawasan) dalam satu proyek:
              </div>
              <button
                type="button"
                className="btn sm primary"
                onClick={() => {
                  const ok = mutateMulti("Aktifkan struktur Multi-RAB pada proyek", (cur) => enableMulti(cur));
                  if (ok) toast("Struktur Multi-RAB diaktifkan — kelola gedung & disiplin langsung dari Navigator Proyek");
                }}
              >
                <FolderTree /> Aktifkan Multi-RAB (Gedung &amp; Disiplin)
              </button>
            </div>
          )}
          <div className="nav-h">Dokumen Proyek</div>
          {PANELS.filter((x) => x.kind === "doc").map((d) => (
            <button key={d.id} className={cls("nav-doc", M.isOpen(layout, d.id) && "open")} onClick={() => openPanel(d.id)} title={d.desc}>
              <d.icon />
              <span>{d.title}</span>
              {M.isOpen(layout, d.id) && <i>terbuka</i>}
            </button>
          ))}
          <div className="nav-h">
            Struktur Pekerjaan
            <label className="srch mini">
              <Search />
              <input value={q} placeholder="saring bab…" onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
          {groups.map((r) => (
            <button
              key={r.id}
              className={cls("nav-row", `l${Math.min(r.level, 2)}`, r.id === nearest && "sel", anc.has(r.id) && "anc")}
              style={{ paddingLeft: 8 + r.level * 12 }}
              onClick={() => {
                selectItem(r.id, true);
                openPanel("doc.rab");
              }}
              title={`${r.no} ${r.name} — Rp ${rp(r.total)}`}
            >
              <span className="no">{r.no}</span>
              <span className="nm">{r.name}</span>
              <span className="pc">{c.total ? fmt((r.total / c.total) * 100, 1) : "0"}%</span>
            </button>
          ))}
          {!groups.length && (
            <Empty icon={FolderTree} title={c.rows.length ? "Tidak ada bab yang cocok" : "Belum ada struktur pekerjaan"}>
              {!c.rows.length && (
                <button className="btn" onClick={() => runCmd("rab.addBab")}>
                  Tambah Bab
                </button>
              )}
            </Empty>
          )}
        </div>
      )}
    </div>
  );
}

export function ValidasiPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const ref = usePersistScroll("valid");
  const ver = useVersionedSummary(p);
  const volumeFinal = useMemo(() => (p ? validateFinal(p) : null), [p]);
  const volumeBlockers = useMemo(() => (p && volumeFinal ? exportBlockers(p, volumeFinal) : []), [p, volumeFinal]);
  if (!c) return null;
  const conf = p ? nonppnConfirmationList(p) : [];
  const verMsg = ver.status === "rejected" || ver.status === "unavailable" || ver.status === "error" ? ver.message : "";
  const n = (s: string) => c.issues.filter((i) => i.sev === s).length;
  // U09: integritas layar (compute lokal) TERPISAH dari kesiapan ekspor final
  // (mesin berversi + penahan revisi) — 0 galat layar ≠ siap ekspor.
  const verErrs = ver.status === "ok" ? ver.response.issues.filter((i) => i.sev === "error") : [];
  const readiness = exportReadiness(p!, { integrityErrors: n("error"), versionedErrors: verErrs });
  const activeSheetId = p ? (p.multiRab?.activeId ?? p.id) : "";
  const openBlocker = (b: VolumeBlocker) => {
    if (!b.itemId) {
      openPanel("tool.volaudit");
      return;
    }
    if (b.sheetId !== activeSheetId) {
      openPanel("tool.nav");
      return;
    }
    selectItem(b.itemId, true);
    if (b.tableId || b.rowId) {
      setUi(pkey("vol.focus"), {
        itemId: b.itemId,
        ...(b.tableId ? { tableId: b.tableId } : {}),
        ...(b.rowId ? { rowId: b.rowId } : {}),
        ...(b.columnId ? { columnId: b.columnId } : {}),
      });
    }
    openPanel("doc.volume");
  };
  return (
    <div className="pan">
      <div className="ptool">
        <span className="chip err">
          <CircleAlert /> {n("error")} galat RAB (lokal)
        </span>
        <span className="chip warn">
          <TriangleAlert /> {n("warn")} peringatan RAB (lokal)
        </span>
        <span className="chip">
          <Info /> {n("info")} info
        </span>
        <span className="chip" data-sb="engine" title={verMsg || ver.modeLabel}>{ver.modeLabel}</span>
        <span className="chip" data-volume-export-readiness={volumeBlockers.length ? "blocked" : "clear"} title="Lingkup volume: semua sheet/RAB proyek">
          {volumeBlockers.length ? <CircleAlert /> : <CircleCheck />} {volumeBlockers.length ? `${volumeBlockers.length} penghalang volume (lintas RAB)` : "Volume: tanpa penghalang"}
        </span>
        {ver.status === "loading" ? (
          <span className="chip" data-export-readiness>Menghitung kesiapan ekspor…</span>
        ) : readiness.exportBlocked ? (
          <span className="chip err" data-export-readiness title="Integritas layar dan kesiapan ekspor adalah dua hal berbeda — final ditahan, draf tetap boleh disimpan"><CircleAlert /> {readiness.blockers.length} penghalang ekspor final</span>
        ) : ver.status === "ok" ? (
          <span className="chip ok" data-export-readiness><CircleCheck /> Ekspor final siap dihitung</span>
        ) : (
          <span className="chip warn" data-export-readiness title={verMsg}>Kesiapan ekspor belum dapat dipastikan</span>
        )}
        {conf.length > 0 && (
          <span className="chip warn" data-nonppn-confirm-count>{conf.length} konfirmasi NONPPN</span>
        )}
        <span className="grow" />
        <span className="muted">Klik baris untuk menuju pekerjaan</span>
      </div>
      <div className="pan-body" ref={ref}>
        {readiness.exportBlocked && (
          <div className="notice bad" data-export-blockers role="alert">
            <b>Ekspor final ditahan ({readiness.blockers.length}) — integritas layar {readiness.integrityErrors} galat tidak sama dengan kesiapan ekspor.</b>{" "}
            Perbaiki daftar ini pada pekerjaan terkait lalu hitung ulang; simpan draf tetap boleh kapan pun.
            <div style={{ marginTop: 4 }}>{readiness.blockers.slice(0, 8).join("; ")}{readiness.blockers.length > 8 ? " …" : ""}</div>
          </div>
        )}
        {volumeBlockers.length > 0 && (
          <div className="notice bad" data-volume-export-blockers role="alert">
            <b>Ekspor final volume ditahan ({volumeBlockers.length}) — lintas RAB, bukan hanya RAB yang aktif.</b>{" "}
            Draf tetap boleh disimpan; perbaiki lalu ekspor ulang.
            <ul style={{ margin: "4px 0", paddingLeft: 18 }}>
              {volumeBlockers.slice(0, 8).map((b, i) => (
                <li key={`${b.sheetId}-${b.rowId ?? ""}-${b.issue.code}-${i}`} data-blocker-code={b.issue.code} data-sheet-id={b.sheetId} data-row-id={b.rowId ?? ""}>
                  <span>{formatVolumeBlocker(b)}</span>{" "}
                  <button type="button" className="btn sm" data-testid="valid-open-volume-blocker" onClick={() => openBlocker(b)}>
                    {!b.itemId ? "Buka audit" : b.sheetId === activeSheetId ? "Buka volume" : "Buka navigator"}
                  </button>
                </li>
              ))}
            </ul>
            {volumeBlockers.length > 8 ? <div className="muted">…{volumeBlockers.length - 8} penghalang lain ada di panel Audit Volume.</div> : null}
          </div>
        )}
        {conf.length > 0 && (
          <div className="notice" data-nonppn-confirm role="alert">
            <b>{conf.length} item menunggu konfirmasi NONPPN kanonis.</b> Token NONPPN hanya pada uraian lama;
            jalur wired (adapters/compute) tetap mengenakan pajak sampai token dipindah ke{" "}
            <code>Item.source [NONPPN]</code> secara sadar — tidak dipindah diam-diam.
            <table className="tbl" style={{ marginTop: 8 }}>
              <tbody>
                {conf.map((x) => (
                  <tr key={x.id}>
                    <td>{c.byId.get(x.id)?.path ?? ""}</td>
                    <td>{x.name}</td>
                    <td className="muted">{x.msg}</td>
                    <td>
                      <button
                        className="btn sm primary"
                        data-nonppn-confirm-item={x.id}
                        onClick={() => updateItem(x.id, { source: "[NONPPN]" }, "Konfirmasi NONPPN ke Item.source")}
                      >
                        Konfirmasi: pakai [NONPPN] di source
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {ver.status !== "ok" && ver.status !== "loading" && (
          <div className="notice bad" data-versioned-unavailable role="alert">
            Mesin berversi belum memberi total: {verMsg}
          </div>
        )}
        {!c.issues.length ? (
          <Empty icon={ShieldCheck} title={c.nItems ? "Tidak ada masalah data RAB (lokal)" : "Belum ada pekerjaan untuk diperiksa"} />
        ) : (
          <table className="tbl hover">
            <thead>
              <tr>
                <th style={{ width: 22 }} />
                <th style={{ width: 76 }}>No</th>
                <th>Pekerjaan</th>
                <th>Masalah</th>
              </tr>
            </thead>
            <tbody>
              {[...c.issues]
                .sort((a, b) => "ewi".indexOf(a.sev[0]) - "ewi".indexOf(b.sev[0]))
                .map((i, k) => {
                  const r = c.byId.get(i.id);
                  const colGuess = /volume|rincian/i.test(i.msg) ? "vol" : /harga|AHSP/i.test(i.msg) ? "price" : /satuan/i.test(i.msg) ? "unit" : "name";
                  return (
                    <tr key={k} className={cls(i.id === sel && "sel")} title="Klik untuk membuka jalur bab, menyorot sel, dan memilih baris" onClick={() => { openPanel("doc.rab"); selectItem(i.id, true); setUi(pkey("col"), colGuess); setUi(pkey("gsel"), { boxes: [{ a: { id: i.id, col: colGuess }, b: { id: i.id, col: colGuess } }], active: { id: i.id, col: colGuess } }); }}>
                      <td className={cls("sevc", i.sev)}>{i.sev === "error" ? <CircleAlert /> : i.sev === "warn" ? <TriangleAlert /> : <Info />}</td>
                      <td className="code">{r?.path}</td>
                      <td>{r?.name || "(tanpa uraian)"}</td>
                      <td>{i.msg}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

const NOTE_EMPTY: Record<string, string> = {};
export function CatatanPanel({ panelId }: PanelProps) {
  const { p, row } = useCtxRow(panelId);
  const [drafts, setDrafts] = usePUi<Record<string, string>>("noteDraft", NOTE_EMPTY);
  if (!p) return null;
  const saved = row ? (p.notes[row.id] ?? "") : "";
  const draft = row ? drafts[row.id] : undefined;
  const dirty = draft !== undefined && draft !== saved;
  const others = Object.keys(drafts).filter((k) => k !== row?.id && drafts[k] !== (p.notes[k] ?? "")).length;
  const drop = (id: string) => {
    const d = { ...drafts };
    delete d[id];
    setDrafts(d);
  };
  return (
    <div className="pan">
      <ContextBar
        panelId={panelId}
        row={row}
        extra={
          <>
            {dirty && <span className="chip draft">Draf belum disimpan</span>}
            {others > 0 && <span className="chip">{others} draf di pekerjaan lain</span>}
          </>
        }
      />
      {!row ? (
        <Empty icon={StickyNote} title="Pilih baris di RAB untuk menulis catatan" />
      ) : (
        <div className="note">
          <textarea
            data-note
            value={draft ?? saved}
            placeholder="Catatan pekerjaan: asumsi volume, acuan gambar, klarifikasi harga… (draf tersimpan otomatis dan tidak hilang saat panel dipindah atau browser dimuat ulang)"
            onChange={(e) => setDrafts({ ...drafts, [row.id]: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <div className="note-act">
            <button
              className="btn primary sm"
              disabled={!dirty}
              data-act="note-save"
              onClick={() => {
                setNote(row.id, draft ?? "");
                drop(row.id);
              }}
            >
              Simpan catatan
            </button>
            <button className="btn sm" disabled={!dirty} onClick={() => drop(row.id)}>
              Buang draf
            </button>
            <span className="muted">{dirty ? "Draf — belum menjadi bagian data proyek" : saved ? "Tersimpan di data proyek" : "Belum ada catatan"}</span>
          </div>
        </div>
      )}
    </div>
  );
}

export function RiwayatPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const log = useStore(projectStore, (s) => s.log);
  const nu = useStore(projectStore, (s) => s.undo.length);
  const nr = useStore(projectStore, (s) => s.redo.length);
  const ref = usePersistScroll("hist");
  if (!p || !c) return null;
  const list = log.filter((l) => l.pid === p.id);
  return (
    <div className="pan">
      <div className="ptool">
        <button className="tbtn" disabled={!nu} onClick={() => runCmd("edit.undo")}>
          <Undo2 />
          <span className="lbl">Urungkan ({nu})</span>
        </button>
        <button className="tbtn" disabled={!nr} onClick={() => runCmd("edit.redo")}>
          <Redo2 />
          <span className="lbl">Ulangi ({nr})</span>
        </button>
        <span className="grow" />
        <span className="muted">{list.length} perubahan tercatat</span>
      </div>
      <div className="pan-body" ref={ref}>
        {!list.length ? (
          <Empty icon={History} title="Belum ada perubahan data">
            Setiap perubahan uraian, volume, harga, struktur dan catatan tercatat di sini. Memindah panel atau mengganti workspace tidak tercatat karena tidak mengubah data proyek.
          </Empty>
        ) : (
          <table className="tbl hover">
            <tbody>
              {list.map((l, i) => {
                const r = l.itemId ? c.byId.get(l.itemId) : null;
                return (
                  <tr key={i} onClick={() => r && selectItem(r.id, true)}>
                    <td className="code" style={{ width: 52 }}>{fmtTime(l.t)}</td>
                    <td>{l.label}</td>
                    <td className="muted">{r ? `${r.path} ${r.name}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export interface RekapRowView {
  id: string;
  no: string;
  name: string;
  amount: number;
  /** Bobot (%) terhadap total; null bila total tidak positif (dibagi nol ditolak). */
  bobot: number | null;
}

/**
 * Model baris panel Rekap (dipisah agar dapat diuji tanpa DOM).
 * - Baris tingkat atas = `parent` null, bukan hanya level 0: proyek flat tanpa bab
 *   (item level > 0 tanpa induk) tetap tampil, tidak "RAB masih kosong" saat total nonzero.
 * - Jumlah baris kanonis dialokasikan markup proyek sekali (sama dengan canonFactor laporan 02)
 *   dan bobot memakai A (subtotal sebelum pajak), bukan biaya langsung: pembilang dan
 *   penyebut satu basis sehingga jumlah bobot 100% dan paritas dengan laporan 02/Excel.
 */
export function rekapRowsModel(
  rows: Row[],
  canonAmountOf: (id: string) => number | undefined,
  totals: VersionedSummary | null,
): RekapRowView[] {
  const top = rows.filter((r) => r.parent === null);
  const factor = totals && totals.direct > 0 ? 1 + totals.markupAmount / totals.direct : 1;
  const basis = totals?.a ?? 0;
  return top.map((r) => {
    const canon = canonAmountOf(r.id);
    const amount = canon === undefined ? r.total : canon * factor;
    return { id: r.id, no: r.type === "group" ? r.no : "—", name: r.name, amount, bobot: basis > 0 ? (amount / basis) * 100 : null };
  });
}

export function RekapDoc(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const ref = usePersistScroll("rekap");
  const ver = useVersionedSummary(p);
  const [scope, setScope] = usePUi<"aktif" | "gedung" | "proyek">("rekap.scope", p?.multiRab ? "proyek" : "aktif");
  if (!p || !c) return null;

  const multiSheets = p.multiRab ? sheetModels(p) : [];
  const nodeMap = new Map((p.multiRab?.nodes ?? []).map((n) => [n.id, n]));
  const activeNode = p.multiRab ? nodeMap.get(p.multiRab.activeId) : undefined;
  const activeBuilding = activeNode ? buildingOf(nodeMap, activeNode.id) : undefined;

  const showConsolidated = Boolean(p.multiRab && (scope === "proyek" || scope === "gedung"));
  const scopedSheets = showConsolidated
    ? multiSheets.filter((s) => scope === "proyek" || s.buildingId === activeBuilding?.id)
    : [];

  if (showConsolidated) {
    const byBld = new Map<string, { bldName: string; sheets: { id: string; name: string; nItems: number; total: number; nonPpn: number }[]; total: number; nonPpn: number }>();
    let grandSub = 0;
    let grandNonPpn = 0;
    let totalItemCount = 0;

    for (const s of scopedSheets) {
      const np = s.nonPpn, bKey = s.buildingId, bName = s.buildingName, sc = { nItems: s.c.nItems, total: s.total };
      const grp = byBld.get(bKey) ?? { bldName: bName, sheets: [], total: 0, nonPpn: 0 };
      grp.sheets.push({ id: s.sheetId, name: s.name, nItems: sc.nItems, total: sc.total, nonPpn: np });
      grp.total += sc.total;
      grp.nonPpn += np;
      byBld.set(bKey, grp);
      grandSub += sc.total;
      grandNonPpn += np;
      totalItemCount += sc.nItems;
    }

    const { dpp, ppnRate, ppn: ppnVal, total: totalAkhir, rounded: bulat } = totalsFor(p, scopedSheets);
    const maxBld = Math.max(1, ...[...byBld.values()].map((b) => b.total));

    return (
      <div className="pan" data-testid="rekap-consolidated">
        <div className="ptool">
          <div className="seg">
            <button className={cls(scope === "proyek" && "on")} onClick={() => setScope("proyek")}>Konsolidasi Proyek ({multiSheets.length} RAB)</button>
            {activeBuilding && <button className={cls(scope === "gedung" && "on")} onClick={() => setScope("gedung")}>Gedung: {activeBuilding.name}</button>}
            <button className={cls(scope === "aktif" && "on")} onClick={() => setScope("aktif")}>RAB Aktif ({activeNode?.name})</button>
          </div>
          <span className="grow" />
          <span className="chip ok">Total {totalItemCount} item · Anti Hitung Ganda</span>
          <button type="button" className="btn sm" onClick={() => openPanel("doc.exportStudio")}>Ekspor Excel &amp; PDF Jilid</button>
        </div>
        <div className="pan-body pad" ref={ref}>
          <div className="doc-h">
            <b>{scope === "proyek" ? "REKAPITULASI KONSOLIDASI PROYEK (MULTI-RAB)" : `REKAPITULASI GEDUNG — ${activeBuilding?.name?.toUpperCase()}`}</b>
            <span>{p.info.name} · {p.info.lokasi || "lokasi belum diisi"} · Tahun {p.info.tahun}</span>
          </div>
          <table className="tbl hover rekap">
            <thead>
              <tr>
                <th style={{ width: 42 }}>No</th>
                <th>Gedung / Disiplin RAB</th>
                <th className="num" style={{ width: 72 }}>Item</th>
                <th className="num" style={{ width: 165 }}>Jumlah Harga (Rp)</th>
                <th className="num" style={{ width: 68 }}>Bobot</th>
                <th style={{ width: "20%" }} />
              </tr>
            </thead>
            <tbody>
              {[...byBld.values()].map((b, bi) => (
                <Fragment key={`bf-${bi}`}>
                  <tr className="sec">
                    <td className="code">{bi + 1}</td>
                    <td><b>{b.bldName}</b></td>
                    <td className="num">{b.sheets.reduce((s, x) => s + x.nItems, 0)}</td>
                    <td className="num"><b>{fmt(b.total, 2)}</b></td>
                    <td className="num"><b>{grandSub > 0 ? `${fmt((b.total / grandSub) * 100, 2)}%` : "0%"}</b></td>
                    <td><div className="bar"><i style={{ width: `${(b.total / maxBld) * 100}%` }} /></div></td>
                  </tr>
                  {b.sheets.map((sh, si) => (
                    <tr key={sh.id} style={{ cursor: "pointer" }} title="Buka lembar RAB ini" onClick={() => { if (sh.id === p.multiRab?.activeId || mutateMulti("Pindah lembar", (cur) => switchSheet(cur, sh.id))) openPanel("doc.rab"); }}>
                      <td className="muted small">{bi + 1}.{si + 1}</td>
                      <td style={{ paddingLeft: 20 }}>{sh.name}</td>
                      <td className="num muted">{sh.nItems}</td>
                      <td className="num">{fmt(sh.total, 2)}</td>
                      <td className="num muted">{grandSub > 0 ? `${fmt((sh.total / grandSub) * 100, 2)}%` : "0%"}</td>
                      <td />
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
          <table className="tbl rekap">
            <tfoot>
              <tr><td>A. Jumlah Biaya Konstruksi Sebelum PPN</td><td className="num" style={{ width: 190 }}>{fmt(grandSub, 2)}</td></tr>
              {grandNonPpn > 0 && <tr><td>Dikurangi Komponen Non-PPN ([NONPPN])</td><td className="num">{fmt(grandNonPpn, 2)}</td></tr>}
              <tr><td>B. Dasar Pengenaan Pajak (DPP)</td><td className="num">{fmt(dpp, 2)}</td></tr>
              <tr><td>C. PPN ({ppnRate}%)</td><td className="num">{fmt(ppnVal, 2)}</td></tr>
              <tr><td>D. Total Termasuk Pajak</td><td className="num">{fmt(totalAkhir, 2)}</td></tr>
              <tr className="grand"><td><b>E. DIBULATKAN (NILAI AKHIR KONTRAK)</b></td><td className="num"><b>Rp {rp(bulat)}</b></td></tr>
            </tfoot>
          </table>
          <div className="terbilang"><b>Terbilang:</b> {terbilang(bulat)}</div>
        </div>
      </div>
    );
  }

  const sum = ver.status === "ok" ? ver.summary : null;
  const verMsg = ver.status === "rejected" || ver.status === "unavailable" || ver.status === "error" ? ver.message : "";
  const canonById = ver.status === "ok" ? new Map(ver.response.rows.map((r) => [r.id, r])) : null;
  const view = rekapRowsModel(c.rows, (id) => canonById?.get(id)?.amount, sum);
  const anc = sel ? (ancestors(c, sel)[0]?.id ?? sel) : null;
  const ppn = sum?.pajak ?? 0;
  const grand = sum?.totalAkhir ?? 0;
  const bulat = sum?.bulat ?? 0;
  const mx = Math.max(1, ...view.map((r) => r.amount));
  return (
    <div className="pan">
      {p.multiRab && (
        <div className="ptool">
          <div className="seg">
            <button className={cls(scope === "proyek" && "on")} onClick={() => setScope("proyek")}>Konsolidasi Proyek ({multiSheets.length} RAB)</button>
            {activeBuilding && <button className={cls(scope === "gedung" && "on")} onClick={() => setScope("gedung")}>Gedung: {activeBuilding.name}</button>}
            <button className={cls(scope === "aktif" && "on")} onClick={() => setScope("aktif")}>RAB Aktif ({activeNode?.name})</button>
          </div>
          <span className="grow" />
          <button type="button" className="btn sm" onClick={() => openPanel("doc.exportStudio")}>Ekspor Excel &amp; PDF Jilid</button>
        </div>
      )}
      <div className="pan-body pad" ref={ref}>
        <div className="doc-h">
          <b>REKAPITULASI RENCANA ANGGARAN BIAYA</b>
          <span>
            {p.info.name} · {p.info.lokasi || "lokasi belum diisi"} · Tahun {p.info.tahun}
          </span>
        </div>
        <table className="tbl hover rekap">
          <thead>
            <tr>
              <th style={{ width: 48 }}>No</th>
              <th>Uraian Pekerjaan</th>
              <th className="num" style={{ width: 150 }}>Jumlah Harga (Rp)</th>
              <th className="num" style={{ width: 62 }}>Bobot</th>
              <th style={{ width: "22%" }} />
            </tr>
          </thead>
          <tbody>
            {view.map((r) => (
              <tr key={r.id} className={cls(r.id === anc && "sel")} onClick={() => selectItem(r.id, true)} title="Klik untuk menuju bab ini di RAB">
                <td className="code">{r.no}</td>
                <td>{r.name}</td>
                <td className="num">{canonById ? fmt(r.amount, 2) : "—"}</td>
                <td className="num">{canonById && r.bobot !== null ? fmt(r.bobot, 2) : "—"}</td>
                <td>
                  <div className="bar">
                    <i style={{ width: `${canonById ? (r.amount / mx) * 100 : 0}%` }} />
                  </div>
                </td>
              </tr>
            ))}
            {!view.length && (
              <tr>
                <td colSpan={5} className="muted">
                  RAB masih kosong.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        {sum ? (
          <>
            <table className="tbl hover rekap">
              <tfoot>
                <tr>
                  <td colSpan={2}>A. Jumlah pekerjaan (sebelum pajak, markup proyek sekali)</td>
                  <td className="num">{fmt(sum.a, 2)}</td>
                  <td colSpan={2} />
                </tr>
                <tr>
                  <td colSpan={2}>X. Pekerjaan tidak dikenakan pajak ([NONPPN] pada Item.source)</td>
                  <td className="num">{fmt(sum.x, 2)}</td>
                  <td colSpan={2} />
                </tr>
                <tr>
                  <td colSpan={2}>B. Dasar pengenaan pajak = A − X</td>
                  <td className="num">{fmt(sum.dpp, 2)}</td>
                  <td colSpan={2} />
                </tr>
                <tr>
                  <td colSpan={2}>C. PPN {fmt(sum.ppnRate, 0)}% × B</td>
                  <td className="num">{fmt(ppn, 2)}</td>
                  <td colSpan={2} />
                </tr>
                <tr>
                  <td colSpan={2}>D. Total akhir (A + C)</td>
                  <td className="num">{fmt(grand, 2)}</td>
                  <td colSpan={2} />
                </tr>
                <tr className="grand">
                  <td colSpan={2}>E. Total sesudah pembulatan proyek kanonis</td>
                  <td className="num">{fmt(bulat, 2)}</td>
                  <td colSpan={2} className="muted">
                    koreksi {fmt(sum.pembulatan, 2)}
                  </td>
                </tr>
              </tfoot>
            </table>
            <div className="terbilang">
              <b>Terbilang:</b> {terbilang(bulat)}
            </div>
            <div className="muted small">
              {ver.modeLabel} · Biaya langsung (dasar RAP): Rp {rp(sum.rap)} · {c.nItems} pekerjaan ({sum.taxableItems} dikenakan pajak · {sum.nonTaxItems} NONPPN) · pembulatan tercantum transparan
            </div>
          </>
        ) : (
          <div className="notice bad" data-versioned-unavailable role="alert">
            {ver.status === "loading" ? "Menghitung via mesin berversi…" : `Total rekap belum tersedia dari mesin berversi: ${verMsg}`}
          </div>
        )}
      </div>
    </div>
  );
}

const INFO_TXT: [keyof ProjectInfo, string][] = [["name", "Nama proyek"], ["lokasi", "Lokasi"], ["pemilik", "Pemilik / pengguna jasa"], ["sumberHarga", "Sumber harga"], ["acuan", "Acuan AHSP"]];
const INFO_NUM: [keyof ProjectInfo, string][] = [["tahun", "Tahun anggaran"], ["overhead", "Overhead (%)"], ["profit", "Profit (%)"], ["ppn", "PPN (%)"], ["durasi", "Durasi (minggu)"], ["minggu", "Minggu berjalan"], ["luas", "Luas bangunan (m²)"], ["lantai", "Jumlah lantai"]];
export function InfoProyekPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const ref = usePersistScroll("info");
  const ver = useVersionedSummary(p);
  if (!p || !c) return null;
  const verSum = ver.status === "ok" ? ver.summary : null;
  return (
    <div className="pan">
      <div className="pan-body pad" ref={ref}>
        <div className="frm wide">
          {INFO_TXT.map(([k, l]) => (
            <span key={k} style={{ display: "contents" }}>
              <label>{l}</label>
              <TextInput value={String(p.info[k])} onCommit={(s) => setInfo({ [k]: s })} />
            </span>
          ))}
          {INFO_NUM.map(([k, l]) => (
            <span key={k} style={{ display: "contents" }} data-info={k}>
              <label>{l}</label>
              <NumInput value={Number(p.info[k])} onCommit={(n) => setInfo({ [k]: n })} />
            </span>
          ))}
        </div>
        <div className="kv">
          <span>Total RAB (sebelum pajak, mesin berversi)</span>
          <b>{verSum ? `Rp ${rp(verSum.a)}` : "—"}</b>
          <span>Biaya per m²</span>
          <b>{verSum && p.info.luas > 0 ? `Rp ${rp(verSum.a / p.info.luas)}` : "—"}</b>
          <span>Model BIM</span>
          <b>{p.hasModel ? "Model contoh tertaut (simulasi)" : "Tidak digunakan"}</b>
        </div>
        <div className="muted small">Mengubah overhead / profit langsung memperbarui harga satuan seluruh pekerjaan ber-AHSP. Harga langsung dianggap sudah termasuk overhead dan profit.</div>
      </div>
    </div>
  );
}

export function ChartPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const ref = usePersistScroll("chart");
  if (!p || !c) return null;
  const top = c.rows.filter((r) => r.level === 0 && r.type === "group");
  const anc = sel ? (ancestors(c, sel)[0]?.id ?? sel) : null;
  const mx = Math.max(1, ...top.map((r) => r.total));
  const needs = resourceNeeds(p);
  const sum = (k: string) => needs.filter((n) => n.r.kind === k).reduce((s, n) => s + n.amount, 0);
  const comp: [string, number, string][] = [["Upah", sum("upah"), "c1"], ["Bahan", sum("bahan"), "c2"], ["Alat", sum("alat"), "c3"]];
  const lain = Math.max(0, c.totalDirect - comp.reduce((s, x) => s + x[1], 0));
  comp.push(["Harga langsung", lain, "c4"]);
  const tot = c.totalDirect || 1;
  return (
    <div className="pan">
      <div className="pan-body pad" ref={ref}>
        <div className="sub-h">Komposisi biaya langsung (Σ volume × koefisien × harga dasar)</div>
        <div className="stack">
          {comp.map(([n, v, k]) => (
            <i key={n} className={k} style={{ width: `${(v / tot) * 100}%` }} title={`${n}: Rp ${rp(v)} (${fmt((v / tot) * 100, 1)}%)`} />
          ))}
        </div>
        <div className="legend">
          {comp.map(([n, v, k]) => (
            <span key={n}>
              <i className={k} />
              {n} {fmt((v / tot) * 100, 1)}%
            </span>
          ))}
        </div>
        <div className="sub-h">Distribusi biaya per bab</div>
        {top.map((r) => (
          <button key={r.id} className={cls("hbar", r.id === anc && "sel")} onClick={() => selectItem(r.id, true)} title={`${r.no} ${r.name}: Rp ${rp(r.total)}`}>
            <span className="no">{r.no}</span>
            <span className="nm">{r.name}</span>
            <span className="bar">
              <i style={{ width: `${(r.total / mx) * 100}%` }} />
            </span>
            <span className="pc">{c.total ? fmt((r.total / c.total) * 100, 1) : "0"}%</span>
          </button>
        ))}
        {!top.length && <div className="muted">Belum ada bab.</div>}
        <SimTag>DATA CONTOH</SimTag>
      </div>
    </div>
  );
}
