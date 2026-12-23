"use client";
// Panel estimasi: AHSP, volume, kalkulator bergambar, properties, database master.
import { useId, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Calculator, Database, ExternalLink, PanelTopClose, PanelTopOpen, Plus, Ruler, Search, SlidersHorizontal, Trash2, X } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, fmtKoef, parseNum } from "@/core/format";
import { usePersistScroll } from "@/core/store";
import { PRICE_SOURCE, priceBook } from "@/data/master";
import { matchEls } from "@/domain/bim";
import { activities, activityOf, ahspByCode, ahspUsage, ancestors, ohpPct, projectAhsp, projectResources } from "@/domain/compute";
import { useVersionedRows, versionedAnalysisSync } from "@/adapters/compute";
import type { Project, VolKind, VolRow, WorkItem } from "@/domain/types";
import { FIELD_LABEL, VOL_KINDS, volRowValue, volSum, type VolField } from "@/domain/volume";
import { hasActiveTableOutput } from "@/domain/volumeP1";
import { addVolRow } from "@/registry/commands";
import { openMenu, toast } from "@/state/app";
import { isPanelVisible, openPanel, useLayout } from "@/state/layout";
import { manualVolRow, mutate, setVolRows, updateItem, useComputed, useProject } from "@/state/project";
import { selectItem, setUi, usePid, useSel, useUi } from "@/state/ui";
import { ContextBar, Empty, SimTag, useCtxRow, type PanelProps } from "./common";
import { VolumeCalculator, VolumeTable } from "./volumeP2";
import { UniversalTag } from "./UniversalIdentity";

const numStr = (n: number) => String(Math.round(n * 1e6) / 1e6).replace(".", ",");

/**
 * Draf NumInput/TextInput disimpan di Document State (uiStore) dengan kunci
 * `${projectId}:draft:${draftKey}` — pola yang sama dengan draf catatan & draf sel RAB.
 * Karena itu draf:
 *  - bertahan saat panel dipindah/docking, diganti tab/workspace, ditutup-buka, bahkan dimuat ulang;
 *  - terisolasi per proyek (awalan projectId aktif selalu ikut pada kunci);
 *  - terisolasi per item/baris bila pemanggil meneruskan `draftKey` yang memuat id item & field
 *    (panel Dimensi/Volume dan Properti di berkas ini meneruskannya). Tanpa draftKey, kunci
 *    memakai id otomatis per instance: isolasi per proyek tetap berlaku, tetapi draf tidak
 *    menjamin bertahan antar-remount — pemanggil di luar berkas ini perlu meneruskan draftKey
 *    untuk jaminan penuh.
 * Semantik konfirmasi: Enter = blur (commit sekali), blur = commit, Escape = batalkan draf.
 * `cancelled` menandai Escape yang baru saja menekan blur berikutnya sebelum render sempat
 * memperbarui closure `draft`, agar draf yang dibatalkan tidak pernah ter-commit.
 */
export function NumInput({ value, onCommit, className, title, draftKey }: { value: number; onCommit: (n: number) => void; className?: string; title?: string; draftKey?: string }) {
  const pid = usePid();
  const autoKey = useId();
  const [draft, setDraft] = useUi<string | null>(`${pid}:draft:${draftKey ?? autoKey}`, null);
  const cancelled = useRef(false);
  return (
    <input
      className={cls("ni num", className, draft !== null && "dirty")}
      value={draft ?? numStr(value)}
      title={title ?? "Angka atau rumus (=2*3,5). Enter untuk konfirmasi."}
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
        const n = txt.trim() === "" ? 0 : parseNum(txt);
        if (n === null) toast(`"${txt}" bukan angka yang dikenali`);
        else if (n !== value) onCommit(n);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          setDraft(null);
        }
      }}
    />
  );
}
export function TextInput({ value, onCommit, placeholder, draftKey, label }: { value: string; onCommit: (s: string) => void; placeholder?: string; draftKey?: string; label?: string }) {
  const pid = usePid();
  const autoKey = useId();
  const [draft, setDraft] = useUi<string | null>(`${pid}:draft:${draftKey ?? autoKey}`, null);
  const cancelled = useRef(false);
  return (
    <input
      className={cls("ni", draft !== null && "dirty")}
      value={draft ?? value}
      placeholder={placeholder}
      aria-label={label}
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
        if (txt !== value) onCommit(txt);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") {
          cancelled.current = true;
          setDraft(null);
        }
      }}
    />
  );
}

// ---------- AHSP ----------
function jumpToResource(kind: "upah" | "bahan" | "alat", id: string) {
  setUi("db.tab", kind);
  setUi("db.resTab", kind);
  setUi("db.q", id);
  openPanel("tool.db");
  setTimeout(() => {
    const inp = document.querySelector<HTMLInputElement>(`input[data-db="${CSS.escape(id)}"]`);
    inp?.focus({ preventScroll: true });
    inp?.select();
  }, 60);
}

function jumpToAhspDoc(code: string) {
  setUi("ahspdoc.sel", code);
  setUi("ahspdoc.q", "");
  openPanel("doc.ahsp");
}

/**
 * Teks HSP daftar analisa dari mesin berversi (L95). Bila jalur sinkron belum tersedia,
 * tampilkan alasan eksplisit — bukan "—" tanpa arti dan bukan angka legacy:
 * tidak ditemukan ≠ belum dihitung ≠ nol nyata.
 */
function hspText(p: Project, code: string): { text: string; title: string } {
  const def = ahspByCode(p, code);
  const known = !!def;
  const va = versionedAnalysisSync(p, code);
  if (va.status === "ok") {
    const masalah = va.divisorZero
      ? "pembagi nol"
      : va.missing.length
        ? `komponen hilang: ${va.missing.join(", ")}`
        : (def?.comps.length ?? 0) === 0 ? "tanpa komponen" : "";
    return {
      text: masalah ? `${fmt(va.hsp, 2)}?` : fmt(va.hsp, 2),
      title: masalah
        ? `HSP belum sah: ${masalah}`
        : va.hsp === 0
          ? "HSP nol dari mesin berversi (bukan belum dihitung)"
          : `HSP kanonis · ${va.modeLabel}`,
    };
  }
  if (!known) return { text: "tidak ada", title: `Kode AHSP ${code} tidak ditemukan di database proyek` };
  const alasan = va.status === "missing" ? "Kode tidak ada pada permintaan hitung berversi" : `${va.modeLabel}: ${va.message}`;
  return { text: "belum dihitung", title: `${alasan} Nilai belum tersedia — bukan nol.` };
}

export function AhspTable({ code, pct, priceOv, firstHeadRow }: { code: string; pct: number; priceOv?: Record<string, number>; firstHeadRow?: ReactNode }) {
  const proj = useProject();
  // Details analisa dari mesin berversi (L95): komponen per satuan kanonis atas DTO yang sama
  // dengan total resmi. Prop pct legacy + priceOv tidak lagi dipakai untuk angka di sini —
  // tarif efektif & override datang dari mesin/DTO (K1); tanda tangan dipertahankan agar
  // pemanggil lama (database/laporan) tidak berubah.
  void pct; void priceOv;
  if (!proj) return null;
  const va = versionedAnalysisSync(proj, code);
  if (va.status === "missing") return <Empty icon={Calculator} title={`AHSP ${code} tidak ditemukan di database`} />;
  const resById = new Map(projectResources(proj).map((r) => [r.id, r]));
  const factor = priceBook(proj.info.priceBookId).factor;
  const engineChip = <div className="muted small" data-sb="engine" title="Sumber angka details analisa per satuan">{va.modeLabel} — details analisa berversi</div>;
  if (va.status !== "ok") {
    const a = ahspByCode(proj, code);
    return (
      <>
        {engineChip}
        <p className="calc-line" role="alert">
          {a ? <>AHSP <b>{a.code}</b> {a.name} · per {a.unit} ({a.comps.length} komponen tersimpan): </> : <>Kode AHSP <b>{code}</b>: </>}
          {va.message} Rincian komponen dan HSP belum dihitung pada mesin ini — bukan Rp0. Angka legacy tidak ditampilkan sebagai pengganti.
        </p>
      </>
    );
  }
  const sec = (kind: "upah" | "bahan" | "alat", label: string): ReactNode => {
    const ls = va.lines.filter((l) => resById.get(l.code)?.kind === kind);
    if (!ls.length) return null;
    const sum = ls.reduce((s, l) => s + l.amount, 0);
    return (
      <>
        <tr className="sec">
          <td colSpan={5}>{label}</td>
          <td className="num">{fmt(sum, 2)}</td>
        </tr>
        {ls.map((l) => {
          const r = resById.get(l.code);
          const live = r ? r.price * factor : l.unitPrice;
          const overridden = l.unitPrice !== live;
          return (
            <tr key={l.code}>
              <td className="code">
                <button type="button" className="code-lnk" title={`Buka & ubah harga dasar ${l.code} (${r?.name ?? l.code}) di Database Master`} onClick={() => jumpToResource(kind, l.code)}>
                  {l.code}
                </button>
                {overridden && <i className="tg ov" title={`Harga efektif kanonis Rp ${fmt(l.unitPrice, 0)} (master hidup Rp ${fmt(live, 0)})`}>P</i>}
              </td>
              <td>{r?.name ?? l.code}{r && <div className="uni-inline"><UniversalTag resource={r} /></div>}</td>
              <td>{r?.unit ?? ""}</td>
              <td className="num koef">{l.divisor !== 1 ? `${fmtKoef(l.coef)} ÷${fmtKoef(l.divisor)}` : fmtKoef(l.coef)}</td>
              <td className="num">{fmt(l.unitPrice, 2)}</td>
              <td className="num">{fmt(l.amount, 2)}</td>
            </tr>
          );
        })}
      </>
    );
  };
  return (
    <>
      {engineChip}
      <table className="tbl ahsp-tbl">
      <thead>
        {firstHeadRow}
        <tr>
          <th style={{ width: 46 }}>Kode</th>
          <th style={{ minWidth: 140 }}>Uraian</th>
          <th style={{ width: 48 }}>Sat</th>
          <th className="num" style={{ width: 78 }}>Koefisien</th>
          <th className="num" style={{ width: 112 }}>Harga Dasar (Rp)</th>
          <th className="num" style={{ width: 112 }}>Jumlah (Rp)</th>
        </tr>
      </thead>
      <tbody>
        {sec("upah", "A. TENAGA KERJA")}
        {sec("bahan", "B. BAHAN")}
        {sec("alat", "C. PERALATAN")}
        {va.lines.length === 0 && va.missing.length === 0 && (
          <tr className="neg">
            <td className="code">{code}</td>
            <td colSpan={4}>AHSP belum memiliki komponen — harga satuan Rp0 (galat)</td>
            <td className="num">—</td>
          </tr>
        )}
        {va.missing.map((id) => (
          <tr key={id} className="neg">
            <td className="code">{id}</td>
            <td colSpan={4}>Komponen hilang dari database — harga belum lengkap (galat)</td>
            <td className="num">—</td>
          </tr>
        ))}
        {va.divisorZero && (
          <tr className="neg">
            <td className="code">{code}</td>
            <td colSpan={4}>Pembagi komponen nol — harga tidak dapat dihitung pasti (bukan nol)</td>
            <td className="num">—</td>
          </tr>
        )}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={5}>D. Jumlah harga tenaga, bahan dan peralatan (A + B + C)</td>
          <td className="num">{fmt(va.perUnit, 2)}</td>
        </tr>
        <tr>
          <td colSpan={5}>E. Overhead analisa {fmt(va.rate, 2)}% × D (K1: tarif AHSP hanya hidup bila markup proyek 0; markup proyek diterapkan sekali di rekap RAB)</td>
          <td className="num">{fmt(va.hsp - va.perUnit, 2)}</td>
        </tr>
        <tr className="grand">
          <td colSpan={5}>F. Harga Satuan Pekerjaan per satuan (D + E)</td>
          <td className="num">{fmt(va.hsp, 2)}</td>
        </tr>
      </tfoot>
      </table>
    </>
  );
}

export function DetailAhspPanel({ panelId }: PanelProps) {
  const { p, c, row } = useCtxRow(panelId);
  const ref = usePersistScroll(`ahsp:${panelId}`);
  const vresp = useVersionedRows(p);
  if (!p || !c) return null;
  const vrow = vresp.status === "ok" && row ? (vresp.byId.get(row.id) ?? null) : null;
  const usage = row?.ahsp ? ahspUsage(c, row.ahsp) : [];
  const a = row?.ahsp ? ahspByCode(p, row.ahsp) : null;
  return (
    <div className="pan">
      <ContextBar
        panelId={panelId}
        row={row}
        extra={
          a && (
            <>
              <button className="lnk" title="Satu kode AHSP dapat dipakai pada banyak pekerjaan dengan volume berbeda" onClick={(e) => openMenu(e, [{ head: `AHSP ${a.code} dipakai pada` }, ...usage.map((u) => ({ label: `${u.path}  ${u.name} — ${fmt(u.volume, 2)} ${u.unit}`, checked: u.id === row?.id, run: () => selectItem(u.id, true) }))])}>
                dipakai di {usage.length} pekerjaan
              </button>
              <button className="tbtn" title={`Buka ${a.code} pada dokumen Analisa Harga`} onClick={() => jumpToAhspDoc(a.code)}>
                <ExternalLink />
                <span className="lbl">Analisa Harga</span>
              </button>
            </>
          )
        }
      />
      <div className="pan-body" ref={ref}>
        {!row ? (
          <Empty icon={Calculator} title="Pilih pekerjaan di RAB untuk melihat analisa harganya" />
        ) : row.type === "group" ? (
          <Empty icon={Calculator} title={`Kelompok ${row.no || row.path} — ${row.name || "(tanpa nama)"}`}>
            <span>
              Subtotal: <b>{vrow ? `Rp ${fmt(vrow.amount, 0)}` : "—"}</b> · {row.nItems} pekerjaan · Bobot {vrow && vresp.status === "ok" && vresp.response.direct > 0 ? fmt((vrow.amount / vresp.response.direct) * 100, 2) : "—"}% · {vresp.modeLabel}
            </span>
            <span>Pilih salah satu pekerjaan di dalamnya untuk melihat analisa harga satuan.</span>
          </Empty>
        ) : !row.ahsp ? (
          <Empty
            icon={Calculator}
            title={
              vrow && vrow.hsp > 0 ? `Harga langsung Rp ${fmt(vrow.hsp, 2)} / ${row.unit || "sat"} (tanpa analisa)`
              : row.item.price !== undefined ? `Harga langsung tersimpan Rp ${fmt(row.item.price, 2)} / ${row.unit || "sat"} (tanpa analisa)`
              : row.item.priceExpr ? `Rumus harga tersimpan ${row.item.priceExpr} (tanpa analisa)`
              : vresp.status !== "ok" ? `Harga satuan belum diisi / belum dihitung — ${vresp.modeLabel}`
              : "Pekerjaan ini belum memiliki harga satuan"
            }
          >
            Ketik kode pada kolom Kode AHSP, atau klik ganda sebuah analisa di Database Master.
            <button className="btn" onClick={() => openPanel("tool.db")}>
              <Database /> Buka Database Master
            </button>
          </Empty>
        ) : (
          <>
            <div className="ahsp-head">
              <b>{row.ahsp}</b>
              <span>{a?.name ?? "kode AHSP tidak ditemukan"}</span>
              <em>per {a?.unit ?? row.unit}</em>
            </div>
            <AhspTable code={row.ahsp} pct={ohpPct(p)} priceOv={p.priceOv} />
            <div className="calc-line">
              {vrow ? (
                <>Jumlah harga pekerjaan = volume × HSP = {fmt(vrow.qty, 2)} {row.unit} × Rp {fmt(vrow.hsp, 2)} = <b>Rp {fmt(vrow.amount, 2)}</b> · {vresp.modeLabel}</>
              ) : (
                <>Jumlah harga pekerjaan belum tersedia — {vresp.modeLabel}{vresp.status === "loading" || vresp.status === "ok" ? "" : ` (${vresp.message})`}</>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function AhspDoc(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const [q, setQ] = useUi("ahspdoc.q", "");
  const [pick, setPick] = useUi<string>("ahspdoc.sel", "B.02");
  const [follow, setFollow] = useUi("ahspdoc.follow", true);
  const [listOpen, setListOpen] = useUi("ahspdoc.listOpen", true);
  const listRef = usePersistScroll("ahspdoc:list");
  const detRef = usePersistScroll("ahspdoc:det");
  const vresp = useVersionedRows(p);
  if (!p || !c) return null;
  const row = sel ? c.byId.get(sel) : null;
  const code = follow && row?.ahsp && !!ahspByCode(p, row.ahsp) ? row.ahsp : pick;
  const a = ahspByCode(p, code);
  const pc = ohpPct(p);
  const ql = q.trim().toLowerCase();
  const list = projectAhsp(p).filter((x) => !ql || x.code.toLowerCase().includes(ql) || x.name.toLowerCase().includes(ql));
  const count = new Map<string, number>();
  c.rows.forEach((r) => r.ahsp && count.set(r.ahsp, (count.get(r.ahsp) ?? 0) + 1));
  const usage = ahspUsage(c, code);
  return (
    <div className="pan">
      <div className="ptool">
        <button className="tbtn" data-act="ahsp-toggle-list" title={listOpen ? "Sembunyikan daftar AHSP agar rincian & koefisien memakai seluruh ruang" : "Tampilkan daftar AHSP"} onClick={() => setListOpen(!listOpen)}>
          {listOpen ? <PanelTopClose /> : <PanelTopOpen />}
          <span className="lbl">{listOpen ? "Lipat daftar" : "Daftar AHSP"}</span>
        </button>
        {listOpen && (
          <label className="srch">
            <Search />
            <input value={q} placeholder="Cari kode / uraian AHSP…" onChange={(e) => setQ(e.target.value)} />
            {q && (
              <button type="button" className="srch-x" aria-label="Bersihkan pencarian" onClick={() => setQ("")}>
                <X />
              </button>
            )}
          </label>
        )}
        <label className="chk" title="Bila aktif, analisa yang tampil mengikuti pekerjaan yang dipilih di RAB">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Ikuti pekerjaan aktif
        </label>
        <span className="grow" />
        <span className="muted">
          {projectAhsp(p).length} analisa · OHP {fmt(pc, 0)}%
        </span>
      </div>
      <div className={cls("two ahsp-split", !listOpen && "det-only")}>
        {listOpen && (
          <div className="two-a" ref={listRef} tabIndex={0} aria-label="Daftar analisa harga satuan">
            <table className="tbl hover ahsp-list">
              <thead>
                <tr>
                  <th style={{ width: 48 }}>Kode</th>
                  <th style={{ minWidth: 150 }}>Uraian Analisa</th>
                  <th style={{ width: 40 }}>Sat</th>
                  <th className="num" style={{ width: 104 }}>HSP (Rp)</th>
                  <th className="num" style={{ width: 44 }} title="Jumlah pekerjaan RAB yang memakai analisa ini">Pakai</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => {
                  const h = hspText(p, x.code);
                  return (
                    <tr
                      key={x.code}
                      className={cls(x.code === code && "sel")}
                      onClick={() => {
                        setPick(x.code);
                        if (follow && row?.ahsp !== x.code) setFollow(false);
                      }}
                    >
                      <td className="code">{x.code}</td>
                      <td>{x.name}</td>
                      <td>{x.unit}</td>
                      <td className="num" title={h.title}>{h.text}</td>
                      <td className="num">{count.get(x.code) ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="two-b" ref={detRef}>
          {a ? (
            <>
              <div className="ahsp-head">
                <b>{a.code}</b>
                <span>{a.name}</span>
                <em>per {a.unit}</em>
                <span className="grow" />
                {row?.type === "item" && row.ahsp !== a.code && (
                  <button className="btn sm" onClick={() => { if (a.comps.length === 0) { toast(`AHSP ${a.code} belum memiliki komponen — tidak diterapkan`); return; } updateItem(row.id, { ahsp: a.code, unit: row.unit || a.unit }, `Terapkan AHSP ${a.code}`); }} title={`Pakai analisa ini untuk: ${row.name}`}>
                    Terapkan ke pekerjaan aktif
                  </button>
                )}
              </div>
              <AhspTable code={a.code} pct={pc} priceOv={p.priceOv} />
              <div className="muted small ahsp-tip">Klik kode sumber daya (mis. L01/M06) untuk langsung mengubah harga dasarnya di Database Master.</div>
              <details className="ahsp-usage" open={usage.length > 0 && usage.length <= 6}>
                <summary className="sub-h">Dipakai pada {usage.length} pekerjaan RAB</summary>
                <table className="tbl hover">
                  <tbody>
                    {usage.map((u) => (
                      <tr key={u.id} className={cls(u.id === sel && "sel")} onClick={() => selectItem(u.id, true)}>
                        <td className="code" style={{ width: 70 }}>{u.path}</td>
                        <td>{u.name}</td>
                        <td className="num" style={{ width: 90 }}>{fmt(u.volume, 2)} {u.unit}</td>
                        <td className="num" style={{ width: 120 }}>{vresp.status === "ok" ? fmt(vresp.byId.get(u.id)?.amount ?? 0, 2) : "—"}</td>
                      </tr>
                    ))}
                    {!usage.length && (
                      <tr>
                        <td className="muted">Belum dipakai pada proyek ini.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </details>
            </>
          ) : (
            <Empty icon={Calculator} title="Pilih analisa pada daftar" />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------- Volume ----------
const fv = (n?: number) => fmt(n ?? 0, 2);
export function exprWith(r: VolRow) {
  const m: Record<string, number | undefined> = { n: r.n, P: r.p, L1: r.l, L2: r.l2, L: r.l, T: r.t, k: r.k };
  return VOL_KINDS[r.kind].expr.replace(/L1|L2|n|P|L|T|k/g, (t) => fv(m[t]));
}

export function Sketch({ r }: { r: VolRow }) {
  const k = r.kind;
  const lab = (x: number, y: number, t: string, anchor: "start" | "middle" | "end" = "middle") => (
    <text x={x} y={y} textAnchor={anchor} className="sk-t">
      {t}
    </text>
  );
  if (k === "trap")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        <polygon points="36,28 184,28 152,98 68,98" className="sk-f hi" />
        <line x1="36" y1="20" x2="184" y2="20" className="sk-d" />
        <line x1="68" y1="108" x2="152" y2="108" className="sk-d" />
        <line x1="196" y1="28" x2="196" y2="98" className="sk-d" />
        {lab(110, 15, `L1 = ${fv(r.l)}`)}
        {lab(110, 121, `L2 = ${fv(r.l2)}`)}
        {lab(200, 66, `T = ${fv(r.t)}`, "start")}
        {lab(110, 68, `P = ${fv(r.p)}  ·  n = ${fv(r.n)}`)}
      </svg>
    );
  if (k === "pl")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        <rect x="34" y="24" width="150" height="76" className="sk-f hi" />
        {lab(109, 116, `P = ${fv(r.p)}`)}
        {lab(30, 66, `L = ${fv(r.l)}`, "end")}
        {lab(109, 66, `n = ${fv(r.n)}`)}
      </svg>
    );
  if (k === "p")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        <line x1="24" y1="66" x2="196" y2="66" className="sk-l" />
        <line x1="24" y1="56" x2="24" y2="76" className="sk-d" />
        <line x1="196" y1="56" x2="196" y2="76" className="sk-d" />
        {lab(110, 54, `P = ${fv(r.p)}`)}
        {lab(110, 92, `n = ${fv(r.n)}`)}
      </svg>
    );
  if (k === "n")
    return (
      <svg viewBox="-30 0 280 132" className="sketch">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
          <rect key={i} x={40 + (i % 4) * 38} y={30 + Math.floor(i / 4) * 34} width="22" height="22" className="sk-f hi" />
        ))}
        {lab(110, 116, `n = ${fv(r.n)} (jumlah)`)}
      </svg>
    );
  const side = k === "keliling" || k === "sisi2" || k === "balok3";
  return (
    <svg viewBox="-30 0 280 132" className="sketch">
      <polygon points="30,52 70,26 190,26 150,52" className={cls("sk-f", !side && "hi")} />
      <polygon points="30,52 150,52 150,100 30,100" className="sk-f hi" />
      <polygon points="150,52 190,26 190,74 150,100" className={cls("sk-f", (k === "keliling" || !side) && "hi")} />
      {lab(90, 116, `P = ${fv(r.p)}`)}
      {k !== "sisi2" && lab(180, 98, `L = ${fv(r.l)}`, "start")}
      {lab(26, 80, `T = ${fv(r.t)}`, "end")}
      {lab(110, 16, k === "faktor" ? `n = ${fv(r.n)} · k = ${fv(r.k)}` : k === "balok3" ? `n = ${fv(r.n)} · bawah + 2 sisi` : k === "sisi2" ? `n = ${fv(r.n)} · 2 sisi` : k === "keliling" ? `n = ${fv(r.n)} · 4 sisi` : `n = ${fv(r.n)}`)}
    </svg>
  );
}

const FIELDS: VolField[] = ["p", "l", "l2", "t", "k"];

export function VolumePanel({ panelId }: PanelProps) {
  const { p, c, row } = useCtxRow(panelId);
  const [focusRow, setFocusRow] = useUi<string>(`vol.focus:${panelId}`, "");
  const ref = usePersistScroll(`vol:${panelId}`);
  if (!p || !c) return null;
  const rows = row?.item.vol ?? [];
  const cur = rows.find((r) => r.id === focusRow) ?? rows[0];
  // Setiap edit manual (keterangan, rumus/kind, n, dimensi p/l/l2/t/k) menandai baris
  // sebagai manual — src "bim" dibuang agar planBimSync tidak menimpanya saat sinkron.
  // (setVolRows di state/project.ts juga menjaga ini secara terpusat.)
  const patch = (id: string, pt: Partial<VolRow>, label = "Ubah rincian volume") => row && setVolRows(row.id, rows.map((r) => (r.id === id ? manualVolRow({ ...r, ...pt }) : r)), label);
  const isBim = rows.some((r) => r.src === "bim");
  return (
    <div className="pan">
      <ContextBar
        panelId={panelId}
        row={row}
        extra={
          row?.type === "item" && (
            <>
              {isBim && <SimTag>DARI MODEL · SIMULASI</SimTag>}
              <button className="tbtn" data-act="vol-add" onClick={() => addVolRow(row.id)} title="Tambah baris perhitungan">
                <Plus />
                <span className="lbl">Baris</span>
              </button>
            </>
          )
        }
      />
      <div className="pan-body" ref={ref}>
        {row?.type === "item" && <VolumeTable panelId={panelId} itemId={row.id} />}
        {!row ? (
          <Empty icon={Ruler} title="Pilih pekerjaan di RAB untuk melihat rincian volumenya" />
        ) : row.type === "group" ? (
          <Empty icon={Ruler} title="Baris ini adalah kelompok">
            Rincian volume tersedia pada tiap pekerjaan di dalamnya.
          </Empty>
        ) : !rows.length ? (
          <Empty icon={Ruler} title={`Volume diisi langsung: ${fmt(row.volume, 2)} ${row.unit}`}>
            Belum ada baris rincian. Buat rincian agar asal angka volume dapat ditelusuri (dimensi, jumlah, pengurangan bukaan).
            <button className="btn" onClick={() => addVolRow(row.id)}>
              <Plus /> Buat rincian volume
            </button>
          </Empty>
        ) : (
          <div className="vol-wrap">
            {hasActiveTableOutput(row.item) && (
              <div className="chip warn" style={{ margin: 6, whiteSpace: "normal" }} title="Aturan P1: satu keluaran aktif per pekerjaan">
                Worksheet fleksibel punya keluaran aktif: baris rincian lama di bawah TIDAK ikut dihitung (anti hitung ganda). Datanya tetap tersimpan.
              </div>
            )}
            <div className="vol-tbl">
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 22 }}>#</th>
                    <th>Keterangan</th>
                    <th style={{ width: 150 }}>Rumus</th>
                    <th className="num" style={{ width: 56 }}>n</th>
                    {FIELDS.map((f) => (
                      <th key={f} className="num" style={{ width: 58 }}>
                        {FIELD_LABEL[f]}
                      </th>
                    ))}
                    <th className="num" style={{ width: 92 }}>Hasil ({row.unit})</th>
                    <th style={{ width: 22 }} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => {
                    const K = VOL_KINDS[r.kind];
                    const val = volRowValue(r);
                    return (
                      <tr key={r.id} className={cls(cur?.id === r.id && "sel", val < 0 && "neg")} onPointerDown={() => setFocusRow(r.id)}>
                        <td className="muted">{i + 1}</td>
                        <td>
                          <TextInput value={r.ket} placeholder="keterangan / lokasi" draftKey={`vol:${row.id}:${r.id}:ket`} onCommit={(s) => patch(r.id, { ket: s })} />
                        </td>
                        <td>
                          <select className="ni" value={r.kind} title={K.expr} onChange={(e) => patch(r.id, { kind: e.target.value as VolKind }, "Ubah rumus volume")}>
                            {(Object.keys(VOL_KINDS) as VolKind[]).map((k) => (
                              <option key={k} value={k}>
                                {VOL_KINDS[k].expr}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <NumInput value={r.n} draftKey={`vol:${row.id}:${r.id}:n`} onCommit={(n) => patch(r.id, { n })} />
                        </td>
                        {FIELDS.map((f) => (
                          <td key={f}>{K.f.includes(f) ? <NumInput value={r[f] ?? 0} draftKey={`vol:${row.id}:${r.id}:${f}`} onCommit={(n) => patch(r.id, { [f]: n })} /> : <span className="na">·</span>}</td>
                        ))}
                        <td className="num b" title={`${exprWith(r)} = ${fmt(val, 3)}`}>
                          {fmt(val, 3)}
                        </td>
                        <td>
                          <button className="xbtn" title="Hapus baris" onClick={() => setVolRows(row.id, rows.filter((x) => x.id !== r.id).map(manualVolRow), "Hapus baris volume")}>
                            <Trash2 />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="grand">
                    <td colSpan={9}>
                      <span className="vol-tot-lbl">
                        Jumlah volume ({rows.length} baris) <ArrowRight className="ico-in" aria-hidden /> kolom Volume di RAB
                      </span>
                    </td>
                    <td className="num">{fmt(volSum(rows), 3)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
            {cur && (
              <div className="vol-sk">
                <Sketch r={cur} />
                <div className="sk-cap">
                  <b>{VOL_KINDS[cur.kind].label}</b>
                  <span>V = {VOL_KINDS[cur.kind].expr}</span>
                  <span>
                    = {exprWith(cur)} = <b>{fmt(volRowValue(cur), 3)}</b>
                  </span>
                  <span className="muted" style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    Satuan
                    <select className="ni" style={{ width: 52 }} value={cur.unit ?? "m"} onChange={(e) => patch(cur.id, { unit: e.target.value as VolRow["unit"] }, "Ubah satuan rincian")} title="Satuan dimensi rincian (mm/cm/m) - konversi dilakukan saat menghitung">
                      {(["mm", "cm", "m"] as const).map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                    Desimal
                    <select className="ni" style={{ width: 42 }} value={cur.dec ?? 2} onChange={(e) => patch(cur.id, { dec: Number(e.target.value) }, "Ubah desimal rincian")} title="Desimal tampilan 0-6 (nilai tetap presisi penuh)">
                      {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function CalcPanel(_: PanelProps) {
  const c = useComputed();
  const sel = useSel();
  const [st, setSt] = useUi<VolRow>("calc", { id: "calc", ket: "Galian pondasi menerus", kind: "trap", n: 1, p: 60, l: 1.2, l2: 0.8, t: 0.9, k: 1 });
  const ref = usePersistScroll("calc");
  const row = sel && c ? c.byId.get(sel) : null;
  const val = volRowValue(st);
  return (
    <div className="pan">
      <div className="pan-body pad" ref={ref}>
        <VolumeCalculator
          value={st}
          onChange={setSt}
          sketch={(r) => <Sketch r={r} />}
          applyDisabled={row?.type !== "item"}
          applyHint={row?.type === "item" ? `Pekerjaan aktif: ${row.path} ${row.name}` : "Pilih satu pekerjaan di RAB terlebih dahulu"}
          onApply={(r) => {
            if (!row || row.type !== "item") return;
            setVolRows(row.id, [...(row.item.vol ?? []), manualVolRow({ ...r, id: `${row.id}-v${Date.now().toString(36)}` })], "Tambah baris volume dari kalkulator");
            openPanel("doc.volume");
            toast(`Baris ${fmt(volRowValue(r), 3)} ditambahkan ke Lembar Volume: ${row.name}`);
          }}
        />
      </div>
    </div>
  );
}

// ---------- Properties ----------
const R = ({ k, children, title }: { k: string; children: ReactNode; title?: string }) => (
  <>
    <dt title={title}>{k}</dt>
    <dd>{children}</dd>
  </>
);

export function PropertiesPanel({ panelId }: PanelProps) {
  const { p, c, row } = useCtxRow(panelId);
  const ref = usePersistScroll(`props:${panelId}`);
  if (!p || !c) return null;
  if (!row)
    return (
      <div className="pan">
        <ContextBar panelId={panelId} row={null} />
        <Empty icon={SlidersHorizontal} title="Pilih baris di RAB untuk melihat propertinya" />
      </div>
    );
  const anc = ancestors(c, row.id);
  const els = matchEls(row.item.el);
  const actId = activityOf(p, c, row.id);
  const act = actId ? activities(p).find((a) => a.id === actId) : null;
  return (
    <div className="pan">
      <ContextBar panelId={panelId} row={row} />
      <div className="pan-body" ref={ref}>
        <dl className="props">
          <dt className="ph">Identitas</dt>
          <R k="ID internal" title="Identitas unik dan stabil; tidak berubah saat baris dipindah">
            <code>{row.id}</code>
          </R>
          <R k="Nomor">{row.path}</R>
          <R k="Jenis">{row.type === "group" ? (row.level === 0 ? "Bab" : "Sub bab") : "Pekerjaan"}</R>
          <R k="Uraian">
            <TextInput label="Uraian pekerjaan" value={row.name} draftKey={`props:${row.id}:name`} onCommit={(s) => updateItem(row.id, { name: s }, "Ubah uraian")} />
          </R>
          <R k="Struktur">{anc.length ? anc.map((a) => `${a.no} ${a.name}`).join(" › ") : "—"}</R>
          {row.type === "item" ? (
            <>
              <dt className="ph">Kuantitas dan harga</dt>
              <R k="Satuan">
                <TextInput label="Satuan pekerjaan" value={row.unit} draftKey={`props:${row.id}:unit`} onCommit={(s) => updateItem(row.id, { unit: s }, "Ubah satuan")} />
              </R>
              <R k="Kode AHSP">
                <select
                  className="ni"
                  value={row.ahsp}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next === row.ahsp) return;
                    if (!next) {
                      // Ganti mode eksplisit: jangan biarkan harga AHSP lama hilang.
                      // Harga manual/rumus yang sudah ada tidak pernah ditimpa.
                      const patch: Partial<WorkItem> = { ahsp: undefined };
                      const manual = row.item.price !== undefined || row.item.priceExpr !== undefined;
                      if (row.ahsp && !manual && Number.isFinite(row.price) && row.price > 0) patch.price = row.price;
                      const ok = mutate("Lepas AHSP → harga langsung", (pp) => ({ ...pp, items: pp.items.map((it) => (it.id === row.id ? { ...it, ...patch } : it)) }), row.id);
                      if (!ok) {
                        toast("Perubahan ditolak (revisi/sheet terkunci) — AHSP dan harga lama dipertahankan");
                        return;
                      }
                      toast(
                        manual ? "AHSP dilepas; harga manual/rumus dipertahankan"
                        : row.ahsp && patch.price !== undefined ? "AHSP dilepas; nilai HSP lama disalin ke harga langsung"
                        : row.ahsp ? "AHSP dilepas; HSP lama nol/tidak valid sehingga tidak disalin — isi harga langsung bila perlu"
                        : "AHSP dilepas",
                      );
                      return;
                    }
                    const a = ahspByCode(p, next);
                    if (a && a.comps.length === 0) {
                      toast(`AHSP ${next} belum memiliki komponen — harga lama dipertahankan`);
                      return;
                    }
                    updateItem(row.id, { ahsp: next, unit: row.unit || a?.unit, name: row.name || a?.name || "" }, `Terapkan AHSP ${next}`);
                  }}
                >
                  <option value="">(harga langsung / tanpa analisa)</option>
                  {row.ahsp && !!!ahspByCode(p, row.ahsp) && <option value={row.ahsp}>{row.ahsp} — tidak ditemukan</option>}
                  {projectAhsp(p).map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} — {a.name}
                    </option>
                  ))}
                </select>
              </R>
              <R k="Volume">
                <span className="num b">{fmt(row.volume, 3)}</span> {row.unit}
              </R>
              <R k="Sumber volume">
                <button type="button" className="lnk" onClick={() => openPanel("doc.volume")} title="Buka Lembar Volume">
                  {row.src === "bim" ? `Rincian dari model (simulasi), ${row.item.vol?.length} baris` : row.src === "rinci" ? `Rincian volume, ${row.item.vol?.length} baris` : "Input langsung"}
                </button>
              </R>
              <R k="Harga satuan">
                <span className="num b">Rp {fmt(row.price, 2)}</span>
              </R>
              <R k="Biaya langsung" title="Harga satuan sebelum overhead dan profit (dasar RAP)">
                <span className="num">Rp {fmt(row.direct, 2)}</span>
              </R>
              <R k="Jumlah harga">
                <span className="num b">Rp {fmt(row.total, 2)}</span>
              </R>
              <R k="Bobot">{c.total ? fmt((row.total / c.total) * 100, 3) : "0"}%</R>
            </>
          ) : (
            <>
              <dt className="ph">Ringkasan kelompok</dt>
              <R k="Isi">{row.nItems} pekerjaan</R>
              <R k="Jumlah harga">
                <span className="num b">Rp {fmt(row.total, 2)}</span>
              </R>
              <R k="Bobot">{c.total ? fmt((row.total / c.total) * 100, 2) : "0"}%</R>
            </>
          )}
          <dt className="ph">Keterkaitan</dt>
          <R k="Elemen model">{row.item.el ? `${els.length} elemen · ${row.item.el.cat}${row.item.el.type ? ` ${row.item.el.type}` : ""}${row.item.el.level ? ` · ${row.item.el.level}` : ""} (simulasi)` : "— (tanpa model)"}</R>
          <R k="Aktivitas">{act ? `${act.row.no} ${act.row.name} · minggu ${act.start + 1}–${act.end} · progres ${fmt(act.prog, 0)}%` : "— (belum dijadwalkan)"}</R>
          <R k="Catatan">{p.notes[row.id] ? p.notes[row.id] : "—"}</R>
          <R k="Validasi">{row.issues.length ? row.issues.map((i, n) => <div key={n} className={cls("vmsg", i.sev)}>{i.msg}</div>) : <span className="ok">Tidak ada masalah</span>}</R>
        </dl>
      </div>
    </div>
  );
}

// ---------- Database Master ----------
const DB_TABS: [string, string][] = [["ahsp", "AHSP"], ["upah", "Upah"], ["bahan", "Bahan"], ["alat", "Alat"]];
function commitPriceOvImpl(p: import("@/domain/types").Project, r: { id: string; price: number }, raw: string) {
  const t = raw.trim().replace(/\./g, "");
  const v = t === "" ? null : Number(t);
  const base = r.price;
  const next = { ...(p.priceOv ?? {}) };
  if (t === "" || v === base) delete next[r.id];
  else if (v !== null && isFinite(v) && v >= 0) next[r.id] = v;
  else {
    toast(`"${raw}" bukan angka harga — diabaikan`);
    return;
  }
  const changed = JSON.stringify(next) !== JSON.stringify(p.priceOv ?? {});
  if (changed) mutate(`Ubah harga dasar ${r.id}`, (pp) => ({ ...pp, priceOv: next }));
}

export function DatabasePanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const layout = useLayout();
  const [tab, setTab] = useUi("db.tab", "ahsp");
  const [resTab, setResTab] = useUi("db.resTab", "upah");
  const [q, setQ] = useUi("db.q", "");
  // Saat panel Analisa Harga (doc.ahsp) sudah terlihat berdampingan, sembunyikan tab daftar AHSP
  // yang duplikat dan fokuskan Database Master pada harga dasar penyusun (Upah/Bahan/Alat).
  const ahspDocVisible = isPanelVisible(layout, "doc.ahsp");
  const visibleTabs = ahspDocVisible ? DB_TABS.filter(([k]) => k !== "ahsp") : DB_TABS;
  const effTab = ahspDocVisible && tab === "ahsp" ? (resTab === "bahan" || resTab === "alat" ? resTab : "upah") : tab;
  const ref = usePersistScroll(`db:${effTab}`);
  if (!p || !c) return null;
  const pc = ohpPct(p);
  const ql = q.trim().toLowerCase();
  const row = sel ? c.byId.get(sel) : null;
  const commitPriceOv = (r: { id: string; price: number }, raw: string) => commitPriceOvImpl(p, r, raw);
  const nOv = Object.keys(p.priceOv ?? {}).length;
  const apply = (code: string) => {
    if (!row || row.type !== "item") return toast("Pilih satu pekerjaan di RAB untuk menerapkan analisa ini");
    const a = ahspByCode(p, code);
    if (a && a.comps.length === 0) return toast(`AHSP ${code} belum memiliki komponen — tidak diterapkan`);
    updateItem(row.id, { ahsp: code, unit: row.unit || a?.unit, name: row.name || a?.name || "" }, `Terapkan AHSP ${code}`);
    toast(`AHSP ${code} diterapkan ke: ${row.name || a?.name}`);
  };
  const used = new Map<string, number>();
  projectAhsp(p).forEach((a) => a.comps.forEach(([id]) => used.set(id, (used.get(id) ?? 0) + 1)));
  return (
    <div className="pan db-pan">
      <div className="ptool">
        <div className="seg">
          {visibleTabs.map(([k, t]) => (
            <button
              key={k}
              className={cls(effTab === k && "on")}
              onClick={() => {
                setTab(k);
                if (k !== "ahsp") setResTab(k);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        <label className="srch">
          <Search />
          <input value={q} placeholder={effTab === "ahsp" ? "Cari AHSP…" : "Cari harga dasar…"} onChange={(e) => setQ(e.target.value)} />
          {q && (
            <button type="button" className="srch-x" aria-label="Bersihkan pencarian" onClick={() => setQ("")}>
              <X />
            </button>
          )}
        </label>
      </div>
      <div className="pan-body" ref={ref}>
        {effTab === "ahsp" ? (
          <table className="tbl hover">
            <thead>
              <tr>
                <th style={{ width: 46 }}>Kode</th>
                <th>Uraian Analisa</th>
                <th style={{ width: 38 }}>Sat</th>
                <th className="num" style={{ width: 100 }}>HSP (Rp)</th>
              </tr>
            </thead>
            <tbody>
              {projectAhsp(p).filter((a) => !ql || a.code.toLowerCase().includes(ql) || a.name.toLowerCase().includes(ql)).map((a) => {
                const h = hspText(p, a.code);
                return (
                  <tr key={a.code} className={cls(row?.ahsp === a.code && "sel")} onDoubleClick={() => apply(a.code)} title="Klik ganda: terapkan ke pekerjaan aktif">
                    <td className="code">{a.code}</td>
                    <td>{a.name}</td>
                    <td>{a.unit}</td>
                    <td className="num" title={h.title}>{h.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="tbl hover db-res-tbl">
            <thead>
              <tr>
                <th style={{ width: 46 }}>Kode</th>
                <th>Uraian</th>
                <th style={{ width: 46 }}>Sat</th>
                <th className="num" style={{ width: 96 }}>Harga (Rp)</th>
                <th className="num col-ahsp-n" style={{ width: 48 }} title="Jumlah AHSP yang memakai sumber daya ini">AHSP</th>
              </tr>
            </thead>
            <tbody>
              {projectResources(p).filter((r) => r.kind === effTab && (!ql || r.name.toLowerCase().includes(ql) || r.id.toLowerCase().includes(ql))).map((r) => (
                <tr key={r.id}>
                  <td className="code">{r.id}{p.priceOv?.[r.id] !== undefined && <i className="tg ov" title={`Disesuaikan proyek: Rp ${fmt(r.price, 0)} (master)`}>P</i>}</td>
                  <td>{r.name}</td>
                  <td>{r.unit}</td>
                  <td className="num">
                    <input className="ni num db-price" data-db={r.id} defaultValue={fmt((p.priceOv?.[r.id] ?? r.price * priceBook(p.info.priceBookId).factor), 0)} title="Enter = simpan penyesuaian proyek · kosongkan untuk kembali ke master" onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} onBlur={(e) => commitPriceOv(r, e.target.value)} />
                  </td>
                  <td className="num col-ahsp-n">{used.get(r.id) ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="pfoot">
        {effTab === "ahsp"
          ? "Klik ganda analisa untuk menerapkannya."
          : ahspDocVisible
            ? "Harga dasar penyusun (daftar AHSP tampil di panel Analisa Harga)."
            : PRICE_SOURCE}
        {nOv > 0 && (
          <>
            <span className="chip warn">{nOv} penyesuaian harga proyek</span>
            <button className="lnk" title="Kembalikan seluruh harga dasar ke master (satu transaksi undo)" onClick={() => mutate("Pulihkan harga master", (pp) => ({ ...pp, priceOv: undefined }))}>
              pulihkan master
            </button>
          </>
        )}
        <SimTag>DATA SIMULASI</SimTag>
      </div>
    </div>
  );
}
