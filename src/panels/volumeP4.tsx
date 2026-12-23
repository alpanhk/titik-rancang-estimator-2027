"use client";
// P4 (A4) — PANEL GRAF REFERENSI ID STABIL.
// Kontrak: P/agen/1/api.md bagian 7.3. Panel ini ADITIF: tidak mengganti panel lama.
// - ReferencePicker: pilih target (sheet/pekerjaan/rincian) yang sudah ada; ID stabil.
// - VolumeRefPanel: masalah graph, rantai dependensi baris terpilih, pratinjau sebelum
//   pelepasan referensi, dan status aman-tidaknya penghapusan.
// Semua tampilan yang murni diekspor terpisah agar dapat diuji tanpa store.
import { useState } from "react";
import { AlertTriangle, GitBranch, Link2, Search, Unlink } from "lucide-react";
import { fmt } from "@/core/format";
import type { VolRef } from "@/domain/types";
import type { VolumeIssue } from "@/domain/volumeP1";
import {
  buildRefGraph,
  detachRefsToManual,
  planDeleteRefs,
  refCandidates,
  refIssues,
  refLabel,
  refPreview,
  resolveRefValue,
  type RefCandidate,
  type ReferencePickerProps,
} from "@/domain/volumeP4";
import { getProject, mutate, setVolRows, setVolumeCell, useProject } from "@/state/project";
import { useSel } from "@/state/ui";
import type { PanelProps } from "./common";

export type { ReferencePickerProps };

const numText = (v: number) => (Number.isFinite(v) ? fmt(v, 4) : "—");

// ---------- tampilan murni (dapat diuji tanpa store) ----------

export interface RefPickerViewProps {
  candidates: RefCandidate[];
  query: string;
  onQuery: (q: string) => void;
  onPick: (c: RefCandidate) => void;
  current: string[];
  limit?: number;
}

/** Saring kandidat pemilih: pencarian pada nama/ID/sheet/pekerjaan, batasi jumlah render. */
export function filterRefCandidates(candidates: RefCandidate[], query: string, limit = 100): RefCandidate[] {
  const q = query.trim().toLowerCase();
  return candidates
    .filter((c) => !q || [c.name, c.id, c.sheetId, c.sheetName, c.itemId ?? "", c.itemName ?? ""].some((x) => x.toLowerCase().includes(q)))
    .slice(0, limit);
}

export function RefPickerView({ candidates, query, onQuery, onPick, current, limit = 100 }: RefPickerViewProps) {
  const filtered = filterRefCandidates(candidates, query, limit);
  return (
    <div className="p4ref-picker" data-testid="vol-ref-picker">
      <label className="p4ref-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Cari sheet / pekerjaan / rincian…"
          aria-label="Cari target referensi"
          data-testid="vol-ref-search"
        />
      </label>
      {filtered.length === 0 ? (
        <div className="muted" data-testid="vol-ref-empty">
          Tidak ada target cocok.
        </div>
      ) : (
        <ul className="p4ref-list" role="listbox" aria-label="Target referensi">
          {filtered.map((c) => {
            const dipakai = current.includes(c.id);
            return (
              <li key={c.key}>
                <button
                  type="button"
                  className="p4ref-item"
                  data-testid="vol-ref-candidate"
                  data-ref-id={c.id}
                  data-current={dipakai ? "true" : "false"}
                  aria-pressed={dipakai}
                  onClick={() => onPick(c)}
                  title={`${c.sheetName} / ${c.name}`}
                >
                  <span className="p4ref-kind">{c.kind}</span>
                  <span className="p4ref-name">{c.name}</span>
                  <span className="p4ref-where">{[c.sheetName, c.itemName].filter(Boolean).join(" / ")}</span>
                  {c.unit && <span className="p4ref-unit">{c.unit}</span>}
                  {dipakai && <span className="chip">dipakai</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function RefIssueList({ issues }: { issues: VolumeIssue[] }) {
  if (!issues.length) return <div className="muted" data-testid="vol-ref-issues-clean">Tidak ada masalah referensi.</div>;
  return (
    <ul className="p4ref-issues" data-testid="vol-ref-issues">
      {issues.map((i, n) => (
        <li key={`${i.code}-${n}`} data-sev={i.sev} data-code={i.code}>
          <b>{i.code}</b> <span>{i.msg}</span>
        </li>
      ))}
    </ul>
  );
}

export interface RefChainViewProps {
  chain: string[];
  labels: Record<string, string> | ((k: string) => string);
  value: number;
}

export function RefChainView({ chain, labels, value }: RefChainViewProps) {
  const label = typeof labels === "function" ? labels : (k: string) => labels[k] ?? k;
  return (
    <div className="p4ref-chain" data-testid="vol-ref-chain">
      <div className="p4ref-chain-head">
        <GitBranch size={14} />
        <b>Rantai dependensi</b>
        <span className="chip" data-testid="vol-ref-value">{numText(value)}</span>
      </div>
      {chain.length === 0 ? (
        <div className="muted">Tidak ada referensi.</div>
      ) : (
        <ol>
          {chain.map((k, i) => (
            <li key={`${k}-${i}`} data-ref-key={k}>
              {label(k)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export interface RefPreviewRow { rowId: string; before: number; after: number; delta: number }

export function RefPreviewView({ rows }: { rows: RefPreviewRow[] }) {
  if (!rows.length) return <div className="muted" data-testid="vol-ref-preview-empty">Tidak ada baris terdampak.</div>;
  return (
    <table className="tbl p4ref-preview" data-testid="vol-ref-preview">
      <thead>
        <tr><th>Baris</th><th>Sebelum</th><th>Sesudah</th><th>Selisih</th></tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={`${r.rowId}-${i}`} data-row-id={r.rowId}>
            <td>{r.rowId}</td>
            <td>{numText(r.before)}</td>
            <td>{numText(r.after)}</td>
            <td data-delta={r.delta}>{numText(r.delta)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------- penghubung store ----------

function activeSheetId(p: ReturnType<typeof getProject>): string {
  return p?.multiRab?.activeId ?? p?.id ?? "";
}

function candidateRef(p: NonNullable<ReturnType<typeof getProject>>, c: RefCandidate): VolRef {
  const sheetId = activeSheetId(p);
  if (c.kind === "sheet") return { kind: "sheet", id: c.id };
  const ref: VolRef = { kind: c.kind, id: c.id };
  if (c.kind === "row" && c.itemId) ref.itemId = c.itemId;
  if (c.sheetId !== sheetId) ref.sheetId = c.sheetId;
  return ref;
}

function currentRefIdsOf(p: NonNullable<ReturnType<typeof getProject>>, itemId: string, rowId?: string, columnId?: string): string[] {
  const it = p.items.find((x) => x.id === itemId);
  if (!it) return [];
  if (rowId && columnId) {
    for (const t of it.volTables ?? []) {
      const row = t.rows.find((r) => r.id === rowId);
      const col = t.columns.find((c) => c.id === columnId);
      if (!row || !col) continue;
      const out = new Set<string>(row.cells[columnId]?.refIds ?? []);
      if (col.ref) out.add(col.ref.id);
      return [...out];
    }
    return [];
  }
  if (rowId) {
    const r = (it.vol ?? []).find((x) => x.id === rowId);
    return r?.ref ? [r.ref.id] : [];
  }
  const out = new Set<string>();
  for (const r of it.vol ?? []) if (r.ref) out.add(r.ref.id);
  for (const t of it.volTables ?? [])
    for (const c of t.columns) if (c.ref) out.add(c.ref.id);
  return [...out];
}

/** Pasang referensi ke baris/sel lewat transaksi state yang ada (satu aksi = satu undo). */
function attachRef(itemId: string, rowId: string | undefined, columnId: string | undefined, ref: VolRef): boolean {
  const p = getProject();
  const it = p?.items.find((x) => x.id === itemId);
  if (!it) return false;
  if (rowId && columnId) {
    const t = (it.volTables ?? []).find((tt) => tt.rows.some((r) => r.id === rowId) && tt.columns.some((c) => c.id === columnId));
    const row = t?.rows.find((r) => r.id === rowId);
    if (!t || !row) return false;
    const cell = row.cells[columnId] ?? {};
    const refIds = [ref.id, ...(cell.refIds ?? []).filter((x) => x !== ref.id)];
    return setVolumeCell(itemId, t.id, rowId, columnId, { ...cell, refIds }, "Pasang referensi sel");
  }
  if (rowId) {
    setVolRows(itemId, (it.vol ?? []).map((r) => (r.id === rowId ? { ...r, ref } : r)), "Pasang referensi rincian");
    return true;
  }
  return false;
}

export function ReferencePicker({ itemId, rowId, columnId, onPick }: ReferencePickerProps) {
  const p = useProject();
  const [q, setQ] = useState("");
  if (!p) return null;
  const candidates = refCandidates(p);
  const current = currentRefIdsOf(p, itemId, rowId, columnId);
  return (
    <RefPickerView
      candidates={candidates}
      query={q}
      onQuery={setQ}
      current={current}
      onPick={(c) => {
        const ref = candidateRef(p, c);
        if (onPick) onPick(ref);
        else attachRef(itemId, rowId, columnId, ref);
      }}
    />
  );
}

interface RowChoice { id: string; name: string }

function rowChoicesOf(item: NonNullable<ReturnType<typeof getProject>>["items"][number]): RowChoice[] {
  const out: RowChoice[] = [];
  for (const r of item.vol ?? []) out.push({ id: r.id, name: r.ket || r.id });
  for (const t of item.volTables ?? []) for (const r of t.rows) out.push({ id: r.id, name: `${t.name} · ${r.id}` });
  return out;
}

export function VolumeRefPanel({ panelId }: PanelProps) {
  const p = useProject();
  const sel = useSel();
  const [rowId, setRowId] = useState<string | null>(null);
  if (!p) return null;
  const sheetId = p.multiRab?.activeId ?? p.id;
  const g = buildRefGraph(p);
  const issues = refIssues(p, g);
  const item = sel ? p.items.find((x) => x.id === sel) : undefined;
  const rows = item ? rowChoicesOf(item) : [];
  const chosen = rowId && rows.some((r) => r.id === rowId) ? rowId : rows[0]?.id;
  const resolved = chosen && item ? resolveRefValue(p, g, { sheetId, itemId: item.id, rowId: chosen }) : null;
  const labels: Record<string, string> = {};
  if (resolved) for (const k of resolved.chain) labels[k] = refLabel(p, k);
  const del = chosen ? planDeleteRefs(p, [chosen]) : { allowed: true, blocked: [] };
  const preview = chosen ? refPreview(p, chosen) : [];
  const detach = chosen ? detachRefsToManual(p, [chosen]) : null;
  const errs = issues.filter((i) => i.sev === "error").length;
  const warns = issues.filter((i) => i.sev === "warn").length;
  const chosenTable = item?.volTables?.find((t) => t.rows.some((r) => r.id === chosen));
  const chosenColumn = chosenTable?.columns.find((c) => c.type === "reference")?.id;
  let edges = 0;
  for (const list of g.out.values()) edges += list.length;
  return (
    <div className="pan p4ref" data-panel={panelId} data-testid="vol-ref-panel">
      <div className="ptool">
        <span className="chip"><Link2 size={12} /> Graf referensi</span>
        <span className={errs ? "chip err" : "chip ok"}>{errs} galat</span>
        <span className={warns ? "chip warn" : "chip ok"}>{warns} peringatan</span>
        <span className="grow" />
        <span className="muted">{g.nodes.size} node · {edges} sisi</span>
      </div>
      {!item ? (
        <div className="empty" data-testid="vol-ref-no-item">
          Pilih pekerjaan di RAB untuk melihat referensinya.
        </div>
      ) : (
        <>
          <div className="p4ref-rows" role="tablist" aria-label="Baris pekerjaan">
            {rows.map((r) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={r.id === chosen}
                className={r.id === chosen ? "p4ref-row sel" : "p4ref-row"}
                data-testid="vol-ref-row"
                data-row-id={r.id}
                onClick={() => setRowId(r.id)}
              >
                {r.name}
              </button>
            ))}
          </div>
          <div className="p4ref-grid">
            <section className="p4ref-sec">
              <h4>Target referensi</h4>
              <ReferencePicker itemId={item.id} rowId={chosen} columnId={chosenColumn} />
              {chosenTable && !chosenColumn && <div className="muted">Tabel ini belum punya kolom referensi; tambahkan kolom tipe referensi lewat A5/A2.</div>}
            </section>
            <section className="p4ref-sec">
              <h4>Dependensi baris</h4>
              <RefChainView chain={resolved?.chain ?? []} labels={labels} value={resolved?.value ?? Number.NaN} />
              {resolved && resolved.issues.length > 0 && <RefIssueList issues={resolved.issues} />}
              <div className="p4ref-actions">
                <button
                  type="button"
                  className="btn"
                  data-testid="vol-ref-detach"
                  disabled={!chosen || !detach || detach.blocked.length > 0 || detach.detached.length === 0}
                  title={detach && detach.blocked.length ? "Diblokir kolom referensi terkunci" : "Hapus tautan referensi; nilai manual dipertahankan"}
                  onClick={() => {
                    if (!chosen) return;
                    mutate("Putus referensi ke manual", (pp) => detachRefsToManual(pp, [chosen]).project);
                  }}
                >
                  <Unlink size={14} /> Putus ke manual
                </button>
                <span className="muted" data-testid="vol-ref-delete-status">
                  Hapus: {del.allowed ? "aman" : `diblokir (${del.blocked.length})`}
                </span>
              </div>
              <h4>Pratinjau sebelum putus</h4>
              <RefPreviewView rows={preview} />
            </section>
            <section className="p4ref-sec">
              <h4><AlertTriangle size={14} /> Masalah graph</h4>
              <RefIssueList issues={issues} />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
