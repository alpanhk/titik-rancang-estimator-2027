"use client";
// P9 (A9) — PANEL RIWAYAT, VALIDASI & TAUTAN VOLUME.
// Kontrak: P/agen/1/api.md bagian 7.7. Panel ini ADITIF: tidak mengganti panel
// Validasi/Riwayat lama (`tool.valid`/`tool.hist`).
// - Validasi: gerbang final (blokir), masalah per kategori, detail vs RAB vs rekap,
//   laporan kompatibilitas skema.
// - Riwayat: audit perubahan dari log (sebelum/sesudah/dampak bila log membawa angka).
// - Tautan: asal angka pekerjaan, jejak relasi baris (P4), drilldown ke baris RAB.
// Semua tampilan murni diekspor terpisah agar dapat diuji tanpa store/DOM.
import { useMemo, useState } from "react";
import { CircleAlert, CircleCheck, Clock, GitBranch, History, Link2, Search, ShieldCheck, Table2, TriangleAlert } from "lucide-react";
import { fmt, fmtTime } from "@/core/format";
import { useStore } from "@/core/store";
import type { WorkItem } from "@/domain/types";
import { itemVolumeSource, type VolumeIssue } from "@/domain/volumeP1";
import { refLabel } from "@/domain/volumeP4";
import {
  auditEntries,
  compatReport,
  detailVsRabDetailed,
  exportBlockers,
  formatVolumeBlocker,
  groupIssues,
  inspectVolume,
  rekapVolumeByUnit,
  traceRow,
  validateFinal,
  type DetailVsRabDetailedRow,
  type FinalValidation,
  type RowTrace,
  type VolumeAuditEntry,
  type VolumeBlocker,
  type VolumeIssueGroup,
  type VolumeRekapRow,
} from "@/domain/volumeP9";
import { openPanel } from "@/state/layout";
import { projectStore, useProject } from "@/state/project";
import { pkey, selectItem, setUi, useSel } from "@/state/ui";

export interface VolumeValidationPanelProps {
  panelId: string;
}

const numText = (v: number) => (Number.isFinite(v) ? fmt(v, 4) : "—");
const NA_LEGEND = "— = tidak ada nilai / tidak dapat dihitung (BUKAN 0)";

// ---------- tampilan murni (dapat diuji tanpa store) ----------

export function ValidationSummaryView({ validation }: { validation: FinalValidation }) {
  return (
    <div className="p9val-summary" data-testid="vol-p9-summary" data-blocked={validation.blocked ? "true" : "false"}>
      <span className={validation.blocked ? "chip err" : "chip ok"} data-testid="vol-p9-status">
        {validation.blocked ? <CircleAlert size={12} /> : <ShieldCheck size={12} />}
        {validation.blocked ? "Final ditahan" : "Final aman"}
      </span>
      <span className="chip err" data-testid="vol-p9-errors">
        {validation.errors.length} galat
      </span>
      <span className="chip warn" data-testid="vol-p9-warnings">
        {validation.warnings.length} peringatan
      </span>
      <span className="muted" title="Draf selalu boleh disimpan; final ditahan sampai data sah dan referensi utuh">
        draf tetap boleh disimpan
      </span>
      <span className="muted" data-testid="vol-p9-scope">
        lingkup: seluruh sheet/RAB proyek
      </span>
      {validation.reasons.length > 0 && (
        <ul className="p9val-reasons" data-testid="vol-p9-reasons">
          {validation.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface IssueGroupListProps {
  groups: VolumeIssueGroup[];
  /** Batas baris per kelompok (sisanya diringkas, tidak dibuang diam-diam). */
  limit?: number;
  /** Bila diisi, baris dengan itemId menjadi tombol drilldown ke RAB. */
  onOpenItem?: (itemId: string) => void;
}

export function IssueGroupList({ groups, limit = 50, onOpenItem }: IssueGroupListProps) {
  if (!groups.length)
    return (
      <div className="muted" data-testid="vol-p9-issues-clean">
        Tidak ada masalah data volume.
      </div>
    );
  return (
    <div className="p9val-groups" data-testid="vol-p9-issues">
      {groups.map((g) => (
        <section key={g.category} data-category={g.category} data-testid="vol-p9-group">
          <h4>
            {g.title} <span className="chip">{g.issues.length}</span>
          </h4>
          <ul>
            {g.issues.slice(0, limit).map((i, n) => (
              <li key={`${i.code}-${n}`} data-sev={i.sev} data-code={i.code}>
                {i.sev === "error" ? <CircleAlert size={12} /> : i.sev === "warn" ? <TriangleAlert size={12} /> : <Clock size={12} />}
                <b>{i.code}</b> <span>{i.msg}</span>
                {(i.sheetId || i.itemId || i.rowId) && (
                  <span className="muted">
                    {" "}
                    · {[i.sheetId, i.itemId, i.rowId].filter(Boolean).join(" / ")}
                  </span>
                )}
                {onOpenItem && i.itemId && (
                  <button type="button" className="btn sm" data-testid="vol-p9-open-item" onClick={() => onOpenItem(i.itemId as string)}>
                    Buka
                  </button>
                )}
              </li>
            ))}
            {g.issues.length > limit && <li className="muted">…{g.issues.length - limit} masalah lain tidak ditampilkan</li>}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function AuditHistoryView({ entries }: { entries: VolumeAuditEntry[] }) {
  if (!entries.length)
    return (
      <div className="muted" data-testid="vol-p9-audit-empty">
        Belum ada perubahan tercatat pada proyek ini.
      </div>
    );
  return (
    <table className="tbl" data-testid="vol-p9-audit">
      <thead>
        <tr>
          <th>Waktu</th>
          <th>Aksi</th>
          <th>Sebelum</th>
          <th>Sesudah</th>
          <th>Selisih</th>
          <th>Dampak</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e) => {
          const known = Number.isFinite(e.before) && Number.isFinite(e.after);
          return (
            <tr key={e.id} data-audit-id={e.id} data-known={known ? "true" : "false"}>
              <td className="code">{fmtTime(e.at)}</td>
              <td>
                {e.label}
                {e.itemId && <span className="muted"> · {e.itemId}</span>}
              </td>
              <td>{numText(e.before)}</td>
              <td>{numText(e.after)}</td>
              <td data-delta={Number.isFinite(e.delta) ? e.delta : ""}>{numText(e.delta)}</td>
              <td>{e.impact.length ? e.impact.join(", ") : e.rowIds.length ? e.rowIds.join(", ") : "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function TraceChainView({ trace, labels }: { trace: RowTrace | null; labels: Record<string, string> }) {
  if (!trace)
    return (
      <div className="muted" data-testid="vol-p9-trace-empty">
        Pilih baris untuk ditelusuri asal angkanya.
      </div>
    );
  return (
    <div className="p9val-trace" data-testid="vol-p9-trace" data-sheet-id={trace.sheetId} data-item-id={trace.itemId}>
      <ol>
        {trace.chain.map((k, i) => (
          <li key={`${k}-${i}`} data-ref-key={k}>
            {labels[k] ?? k}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function DetailVsRabView({ rows, onOpenItem }: { rows: DetailVsRabDetailedRow[]; onOpenItem?: (itemId: string) => void }) {
  if (!rows.length)
    return (
      <div className="muted" data-testid="vol-p9-recon-empty">
        Belum ada volume untuk direkonsiliasi.
      </div>
    );
  return (
    <div>
      <table className="tbl" data-testid="vol-p9-recon">
        <thead>
          <tr>
            <th>Sheet</th>
            <th>Pekerjaan</th>
            <th>Sat</th>
            <th>Detail</th>
            <th>RAB</th>
            <th>Selisih</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={`${r.sheetId}-${r.itemId}-${i}`} data-item-id={r.itemId} data-complete={Number.isFinite(r.delta) ? "true" : "false"}>
              <td className="muted">{r.sheetName}</td>
              <td>
                {onOpenItem ? (
                  <button type="button" className="btn sm" data-testid="vol-p9-recon-open" onClick={() => onOpenItem(r.itemId)}>
                    {r.itemName}
                  </button>
                ) : (
                  r.itemName
                )}
              </td>
              <td>{r.unit || "—"}</td>
              <td>{numText(r.detail)}</td>
              <td>{numText(r.rab)}</td>
              <td data-delta={Number.isFinite(r.delta) ? r.delta : ""}>{numText(r.delta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="muted" data-testid="vol-p9-recon-legend">
        {NA_LEGEND}
      </div>
    </div>
  );
}

export function RekapUnitView({ rows }: { rows: VolumeRekapRow[] }) {
  if (!rows.length)
    return (
      <div className="muted" data-testid="vol-p9-rekap-empty">
        Tidak ada rekap satuan.
      </div>
    );
  return (
    <table className="tbl" data-testid="vol-p9-rekap">
      <thead>
        <tr>
          <th>Satuan</th>
          <th>Pekerjaan</th>
          <th>Tidak lengkap</th>
          <th>Detail</th>
          <th>RAB</th>
          <th>Selisih</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.unit || "-"} data-unit={r.unit} data-incomplete={r.incomplete}>
            <td>{r.unit || "tanpa satuan"}</td>
            <td>{r.items}</td>
            <td>{r.incomplete}</td>
            <td>{numText(r.detail)}</td>
            <td>{numText(r.rab)}</td>
            <td>{numText(r.delta)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CompatReportView({ report }: { report: ReturnType<typeof compatReport> }) {
  return (
    <div className="p9val-compat" data-testid="vol-p9-compat" data-schema={report.schema}>
      <span className="chip" data-testid="vol-p9-compat-schema">
        skema {report.schema}
      </span>
      <span className="chip">{report.multi ? "multi-RAB" : "tunggal"}</span>
      <span className="chip">{report.volumeData ? "ada data volume P" : "tanpa data volume P"}</span>
      <span className={report.issues.length ? "chip warn" : "chip ok"}>{report.issues.length} masalah bentuk</span>
      <span className="muted">{report.schema >= 8 ? "skema 8 sengaja tidak dapat dibuka aplikasi O/lama (downgrade = penolakan eksplisit)" : "kompatibel dibaca alur lama sesuai skemanya"}</span>
    </div>
  );
}

function rowChoices(item: WorkItem): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = [];
  for (const r of item.vol ?? []) out.push({ id: r.id, name: r.ket || r.id });
  for (const t of item.volTables ?? []) for (const r of t.rows) out.push({ id: r.id, name: `${t.name} · ${r.id}` });
  return out;
}

function issueMatches(i: VolumeIssue, q: string): boolean {
  if (!q) return true;
  return [i.code, i.msg, i.sheetId ?? "", i.itemId ?? "", i.rowId ?? ""].join(" ").toLowerCase().includes(q);
}

// ---------- penghubung store ----------

type P9Tab = "validasi" | "riwayat" | "tautan";

export function VolumeValidationPanel({ panelId }: VolumeValidationPanelProps) {
  const p = useProject();
  const sel = useSel();
  const log = useStore(projectStore, (s) => s.log);
  const [tab, setTab] = useState<P9Tab>("validasi");
  const [q, setQ] = useState("");
  const [rowId, setRowId] = useState<string | null>(null);

  const final = useMemo(() => (p ? validateFinal(p) : null), [p]);
  const blockers = useMemo(() => (p && final ? exportBlockers(p, final) : []), [p, final]);
  const inspection = useMemo(() => (p ? inspectVolume(p) : null), [p]);
  const compat = useMemo(() => (p ? compatReport(p) : null), [p]);
  const recon = useMemo(() => (p ? detailVsRabDetailed(p) : []), [p]);
  const rekap = useMemo(() => (p ? rekapVolumeByUnit(p) : []), [p]);
  const entries = useMemo(() => (p ? auditEntries(log.filter((l) => l.pid === p.id)) : []), [log, p]);

  const item = p && sel ? p.items.find((x) => x.id === sel) : undefined;
  const rows = item ? rowChoices(item) : [];
  const chosen = rowId && rows.some((r) => r.id === rowId) ? rowId : rows[0]?.id;
  // Tanpa useMemo: sama seperti panel P4, graf dibangun saat panel ini dirender.
  const trace = p && chosen ? traceRow(p, chosen) : null;

  if (!p || !final || !inspection || !compat) return null;

  const query = q.trim().toLowerCase();
  const groups = groupIssues(inspection.issues.filter((i) => issueMatches(i, query)));
  const labels: Record<string, string> = {};
  if (trace) for (const k of trace.chain) labels[k] = refLabel(p, k);
  const source = item ? itemVolumeSource(item) : null;
  const openItem = (id: string) => selectItem(id, true);
  const openBlocker = (b: VolumeBlocker) => {
    const activeSheetId = p.multiRab?.activeId ?? p.id;
    // RAB lain tidak dipindah diam-diam dari panel audit; buka navigator proyek.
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
    <div className="pan" data-panel={panelId} data-testid="vol-p9-panel">
      <div className="ptool">
        <span className="chip">
          <ShieldCheck size={12} /> Audit volume
        </span>
        <button type="button" className={tab === "validasi" ? "tbtn sel" : "tbtn"} data-testid="vol-p9-tab-validasi" onClick={() => setTab("validasi")}>
          <Table2 size={14} />
          <span className="lbl">Validasi</span>
        </button>
        <button type="button" className={tab === "riwayat" ? "tbtn sel" : "tbtn"} data-testid="vol-p9-tab-riwayat" onClick={() => setTab("riwayat")}>
          <History size={14} />
          <span className="lbl">Riwayat</span>
        </button>
        <button type="button" className={tab === "tautan" ? "tbtn sel" : "tbtn"} data-testid="vol-p9-tab-tautan" onClick={() => setTab("tautan")}>
          <GitBranch size={14} />
          <span className="lbl">Tautan</span>
        </button>
        <span className="grow" />
        <span className={final.blocked ? "chip err" : "chip ok"}>{final.blocked ? "final ditahan" : "final aman"}</span>
      </div>

      {tab === "validasi" && (
        <div className="pan-body p9val">
          <ValidationSummaryView validation={final} />
          <h4>
            <ShieldCheck size={14} /> Penghalang ekspor (semua RAB)
          </h4>
          {blockers.length ? (
            <ul data-testid="vol-p9-blockers" style={{ margin: 0, paddingLeft: 18 }}>
              {blockers.slice(0, 20).map((b, i) => (
                <li key={`${b.sheetId}-${b.rowId ?? ""}-${b.issue.code}-${i}`} data-blocker-code={b.issue.code} data-sheet-id={b.sheetId} data-row-id={b.rowId ?? ""} data-column-id={b.columnId ?? ""}>
                  <span>{formatVolumeBlocker(b)}</span>{" "}
                  <button type="button" className="btn sm" data-testid="vol-p9-open-blocker" onClick={() => openBlocker(b)}>
                    {!b.itemId ? "Buka audit" : b.sheetId === (p.multiRab?.activeId ?? p.id) ? "Buka" : "Buka navigator"}
                  </button>
                </li>
              ))}
              {blockers.length > 20 ? <li className="muted">…{blockers.length - 20} penghalang lain tercakup daftar masalah di bawah.</li> : null}
            </ul>
          ) : (
            <div className="muted" data-testid="vol-p9-blockers-empty">
              Tidak ada penghalang ekspor volume.
            </div>
          )}
          <div className="p9val-search">
            <Search size={14} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari kode/pesan/sheet/pekerjaan/baris…" aria-label="Cari masalah" data-testid="vol-p9-search" />
            <span className="muted">{inspection.issues.length} masalah</span>
          </div>
          <IssueGroupList groups={groups} onOpenItem={openItem} />
          <h4>
            <Link2 size={14} /> Detail vs RAB vs rekap
          </h4>
          <DetailVsRabView rows={recon} onOpenItem={openItem} />
          <RekapUnitView rows={rekap} />
          <h4>
            <ShieldCheck size={14} /> Kompatibilitas berkas
          </h4>
          <CompatReportView report={compat} />
        </div>
      )}

      {tab === "riwayat" && (
        <div className="pan-body p9val">
          <div className="muted">
            Sumber: log proyek. Angka sebelum/sesudah hanya tampil bila tercatat; tanda pisah (—) berarti tidak diketahui, bukan 0.
          </div>
          <AuditHistoryView entries={entries} />
        </div>
      )}

      {tab === "tautan" && (
        <div className="pan-body p9val">
          {!item ? (
            <div className="empty" data-testid="vol-p9-no-item">
              Pilih pekerjaan di RAB untuk melihat asal angka dan jejak relasinya.
            </div>
          ) : (
            <>
              <div className="p9val-item">
                <b>{item.name}</b> <span className="muted">{item.unit ?? ""}</span>
                {source && (
                  <span className="chip" data-testid="vol-p9-source">
                    sumber: {source.kind}
                    {source.tableId ? ` · ${source.tableId}` : ""}
                    {source.columnId ? ` / ${source.columnId}` : ""} · {source.value === null ? "—" : fmt(source.value, 4)}
                  </span>
                )}
                {source?.ignored && (
                  <span className="chip warn">
                    diabaikan: {source.ignored.legacyRows} rincian lama · {source.ignored.inactiveTables} tabel nonaktif
                  </span>
                )}
              </div>
              <div className="p9val-rows" role="tablist" aria-label="Baris pekerjaan">
                {rows.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="tab"
                    aria-selected={r.id === chosen}
                    className={r.id === chosen ? "p4ref-row sel" : "p4ref-row"}
                    data-testid="vol-p9-row"
                    data-row-id={r.id}
                    onClick={() => setRowId(r.id)}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
              <h4>
                <GitBranch size={14} /> Jejak relasi (sumber lebih dulu)
              </h4>
              <TraceChainView trace={trace} labels={labels} />
              <div className="muted" data-testid="vol-p9-trace-legend">
                Urutan: pekerjaan → baris → target referensi. Label boleh berubah saat rename; ID tetap.
              </div>
            </>
          )}
        </div>
      )}

      <div className="muted p9val-foot" data-testid="vol-p9-legend">
        {NA_LEGEND} · Kolom tersembunyi tetap diperiksa; hapus permanen lewat dampak kolom.
      </div>
    </div>
  );
}
