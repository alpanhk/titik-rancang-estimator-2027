"use client";
// Jadwal & Kurva-S gabungan seluruh gedung pada RAB induk. Angkanya dari domain/projectModel, sama dengan Excel dan PDF.
import { useMemo, useState, type PointerEvent as RPE } from "react";
import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Download } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { switchSheet } from "@/domain/multiO";
import { projectSchedule, withActivitySchedule, type ProjectSchedule, type SchedRow } from "@/domain/projectModel";
import type { Project } from "@/domain/types";
import { toast } from "@/state/app";
import { openPanel } from "@/state/layout";
import { multiBlockStore, mutateMulti } from "@/state/project";
import { selectItem, usePUi } from "@/state/ui";
import "./JadwalProyek.css";

const COLORS = ["#c2562d", "#2c6fbb", "#8a5a9e", "#b58900", "#3d8b4f", "#5b6b7d", "#b03a6b", "#2a8f9e"];
const LEFT = 560;

/** Ubah jadwal kegiatan di gedung mana pun dalam satu transaksi undo. */
function commit(row: SchedRow, start: number, dur: number) {
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(dur) || dur <= 0) return toast("Mulai minimal minggu 1 dan durasi harus lebih dari 0");
  if (start === row.start && dur === row.dur) return;
  if (!mutateMulti(`Jadwal ${row.buildingName}: ${row.name}`, (p) => withActivitySchedule(p, row, start, dur))) toast(multiBlockStore.get().reason ?? "Jadwal tidak dapat diubah");
}

function WeekInput({ value, min, label, onCommit }: { value: number | null; min: number; label: string; onCommit: (n: number) => void }) {
  const [d, setD] = useState<string | null>(null);
  const done = () => { if (d !== null) { const n = Number(d.replace(",", ".")); setD(null); if (d.trim() && n >= min && Number.isFinite(n)) { if (n !== value) onCommit(n); } else if (d.trim()) toast(`${label}: isi angka minimal ${min}`); } };
  return <input aria-label={label} inputMode="decimal" value={d ?? (value === null ? "" : String(value).replace(".", ","))} placeholder="–" onFocus={(e) => e.target.select()} onChange={(e) => setD(e.target.value)} onBlur={done} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setD(null); }} />;
}

export function CurveChart({ p, sch, buildings }: { p: Project; sch: ProjectSchedule; buildings: { id: string; name: string }[] }) {
  const [off, setOff] = usePUi<Record<string, true>>("jp.off", {});
  const [hover, setHover] = useState<number | null>(null);
  const per = useMemo(() => buildings.map((b) => ({ ...b, s: projectSchedule(p, { buildingId: b.id }) })), [p, buildings]);
  const W = 1000, H = 210, L = 34, B = 20, T = 8, n = sch.horizon;
  const x = (w: number) => L + (w / n) * (W - L - 8), y = (v: number) => T + (1 - Math.min(100, v) / 100) * (H - T - B);
  const line = (cum: number[]) => [0, ...cum].map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const maxW = Math.max(1e-9, ...sch.weekly), step = Math.max(1, Math.ceil(n / 18));
  const h = hover === null ? null : Math.max(1, Math.min(n, hover));
  return (
    <>
      <div className="jp-leg">
        <b style={{ color: "var(--acc)" }}>━ {buildings.length > 1 ? "Gabungan" : "Rencana"} kumulatif</b>
        {buildings.length > 1 && per.map((b, i) => (
          <button key={b.id} type="button" className={cls(off[b.id] && "off")} aria-pressed={!off[b.id]} title="Tampilkan / sembunyikan kurva gedung ini (persen terhadap gedung itu sendiri)" onClick={() => { const q = { ...off }; if (q[b.id]) delete q[b.id]; else q[b.id] = true; setOff(q); }}><i style={{ background: COLORS[i % COLORS.length] }} />{b.name}</button>
        ))}
        <span className="grow" />
        {h !== null && <span>Minggu {h}: <b>{fmt(sch.weekly[h - 1], 2)}%</b> · kumulatif <b>{fmt(sch.cumulative[h - 1], 2)}%</b> · Rp {rp((sch.total * sch.cumulative[h - 1]) / 100)}</span>}
      </div>
      <div className="jp-curve">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Kurva S rencana ${n} minggu, akhir ${fmt(sch.cumulative[n - 1] ?? 0, 1)} persen`} data-testid="jp-curve"
          onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(Math.ceil(((((e.clientX - r.left) / r.width) * W - L) / (W - L - 8)) * n)); }} onPointerLeave={() => setHover(null)}>
          {[0, 25, 50, 75, 100].map((v) => <g key={v}><line x1={L} x2={W - 8} y1={y(v)} y2={y(v)} stroke="#e1e6ec" /><text x={L - 5} y={y(v) + 3} textAnchor="end">{v}%</text></g>)}
          {sch.weekly.map((v, i) => <rect key={i} x={x(i) + 1} width={Math.max(1, x(1) - x(0) - 2)} y={y((v / maxW) * 40)} height={y(0) - y((v / maxW) * 40)} fill={h === i + 1 ? "#9ed0c9" : "#dcebe8"} />)}
          {sch.weekly.map((_, i) => (i + 1) % step === 0 || i === 0 ? <text key={i} x={x(i + 0.5)} y={H - 6} textAnchor="middle">{i + 1}</text> : null)}
          {buildings.length > 1 && per.map((b, i) => off[b.id] ? null : <polyline key={b.id} points={line(b.s.cumulative)} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="1.2" vectorEffect="non-scaling-stroke" />)}
          <polyline points={line(sch.cumulative)} fill="none" stroke="#0d6861" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          {sch.week > 0 && <><line x1={x(sch.week)} x2={x(sch.week)} y1={T} y2={H - B} stroke="#d9532f" strokeDasharray="4 3" /><circle cx={x(sch.week)} cy={y(sch.progress)} r="4" fill="#d9532f" /></>}
        </svg>
      </div>
    </>
  );
}

export function JadwalProyek({ p, buildingId }: { p: Project; buildingId?: string }) {
  const sch = useMemo(() => projectSchedule(p, { buildingId }), [p, buildingId]);
  const [closed, setClosed] = usePUi<Record<string, true>>("jp.closed", {});
  const [curve, setCurve] = usePUi<boolean>("jp.curve", true);
  const [drag, setDrag] = useState<{ key: string; start: number; dur: number } | null>(null);
  const W = sch.horizon > 80 ? 14 : 24;
  const buildings = useMemo(() => [...new Map(sch.rows.map((r) => [r.buildingId, r.buildingName])).entries()].map(([id, name]) => ({ id, name })), [sch]);
  const flip = (k: string) => { const q = { ...closed }; if (q[k]) delete q[k]; else q[k] = true; setClosed(q); };
  const allKeys = useMemo(() => [...new Set(sch.rows.flatMap((r) => [r.buildingId, r.sheetId]))], [sch]);
  const unsched = sch.rows.filter((r) => r.start === null);

  const go = (r: SchedRow) => {
    if (p.multiRab && p.multiRab.activeId !== r.sheetId && !mutateMulti("Pindah lembar", (q) => switchSheet(q, r.sheetId))) return toast(multiBlockStore.get().reason ?? "Lembar tidak dapat dibuka");
    openPanel("doc.rab"); selectItem(r.activityId, true);
  };
  const begin = (e: RPE<HTMLDivElement>, r: SchedRow) => {
    if (e.button || r.start === null) return;
    e.preventDefault();
    const el = e.currentTarget, box = el.getBoundingClientRect(), resize = e.clientX > box.right - 8, x0 = e.clientX, s0 = r.start, d0 = r.dur;
    let cur = { key: r.key, start: s0, dur: d0 };
    el.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => { const d = Math.round((ev.clientX - x0) / W); cur = resize ? { ...cur, dur: Math.max(1, d0 + d) } : { ...cur, start: Math.max(0, s0 + d) }; setDrag(cur); };
    const end = (ok: boolean) => { el.removeEventListener("pointermove", mv); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", no); window.removeEventListener("keydown", esc, true); setDrag(null); if (ok) commit(r, cur.start, cur.dur); };
    const up = () => end(true), no = () => end(false), esc = (ev: KeyboardEvent) => { if (ev.key === "Escape") { ev.stopPropagation(); no(); } };
    el.addEventListener("pointermove", mv); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", no); window.addEventListener("keydown", esc, true);
  };
  const Head = ({ rows, label, k, c }: { rows: SchedRow[]; label: string; k: string; c: "jp-b" | "jp-s" }) => {
    const on = rows.filter((r) => r.start !== null), a = Math.min(...on.map((r) => r.start!)), b = Math.max(...on.map((r) => r.start! + r.dur));
    return (
      <div className={c}>
        <div className="jp-l" style={{ left: 0 }}>
          <button type="button" className="jp-tw" style={{ paddingLeft: c === "jp-s" ? 20 : 6 }} aria-expanded={!closed[k]} title={label} onClick={() => flip(k)}>{closed[k] ? <ChevronRight /> : <ChevronDown />}<span>{label}</span></button>
          <span className="n">{rp(rows.reduce((s, r) => s + r.value, 0))}</span><span className="n">{fmt(rows.reduce((s, r) => s + r.weight, 0), 2)}</span>
          <span className="n">{on.length ? fmt(a + 1, 0) : "–"}</span><span className="n">{on.length ? fmt(b - a, 0) : "–"}</span>
        </div>
        <div className="jp-r">{on.length > 0 && <div className="jp-sum" style={{ left: a * W, width: (b - a) * W }} />}</div>
      </div>
    );
  };
  return (
    <div className="jp" data-testid="jadwal-proyek">
      <div className="ptool">
        <span className="chip ok">{buildings.length} gedung · {new Set(sch.rows.map((r) => r.sheetId)).size} RAB · {sch.rows.length} kegiatan</span>
        <span className="chip">{sch.horizon} minggu{sch.startDate ? ` · mulai ${sch.startDate}` : ""}</span>
        <span className="chip" title="Nilai sebelum PPN, sama dengan Rekapitulasi Proyek">Rp {rp(sch.total)}</span>
        {sch.week > 0 && <span className={cls("chip", sch.progress < sch.planNow ? "warn" : "ok")}>Minggu {fmt(sch.week, 0)}: rencana {fmt(sch.planNow, 1)}% · realisasi {fmt(sch.progress, 1)}%</span>}
        {unsched.length > 0 && <span className="chip warn" title={unsched.map((r) => `${r.buildingName} · ${r.sheetName} · ${r.name}`).join("\n")}>{unsched.length} belum dijadwalkan · Rp {rp(sch.unscheduled)}</span>}
        <span className="grow" />
        <button type="button" className="tbtn" title="Buka semua" aria-label="Buka semua" onClick={() => setClosed({})}><ChevronsUpDown /></button>
        <button type="button" className="tbtn" title="Lipat ke tingkat gedung" aria-label="Lipat semua" onClick={() => setClosed(Object.fromEntries(allKeys.map((k) => [k, true])))}><ChevronsDownUp /></button>
        <label className="chk"><input type="checkbox" checked={curve} onChange={(e) => setCurve(e.target.checked)} /> Kurva S</label>
        <button type="button" className="tbtn" onClick={() => openPanel("doc.exportStudio")}><Download /><span className="lbl">Ekspor</span></button>
      </div>
      <div className="jp-scroll">
        <div className="jp-grid" style={{ "--jp-left": `${LEFT}px`, "--jp-w": `${W}px` } as React.CSSProperties}>
          <div className="jp-head">
            <div className="jp-l"><span>Gedung / RAB / Kegiatan</span><span className="n">Nilai (Rp)</span><span className="n">Bobot %</span><span className="n">Mulai</span><span className="n">Durasi</span></div>
            <div className="jp-r" style={{ width: sch.horizon * W }}>{sch.weekly.map((_, i) => W > 20 || (i + 1) % 2 ? <span key={i} className="jp-wk" style={{ left: i * W, width: W }}>{i + 1}</span> : null)}</div>
          </div>
          {buildings.map((b) => {
            const br = sch.rows.filter((r) => r.buildingId === b.id);
            return [
              <Head key={b.id} rows={br} label={b.name} k={b.id} c="jp-b" />,
              ...(closed[b.id] ? [] : [...new Map(br.map((r) => [r.sheetId, r.sheetName])).entries()].flatMap(([sid, sn]) => {
                const sr = br.filter((r) => r.sheetId === sid);
                return [<Head key={`${b.id}/${sid}`} rows={sr} label={sn} k={sid} c="jp-s" />, ...(closed[sid] ? [] : sr.map((r) => {
                  const v = drag?.key === r.key ? drag : { start: r.start, dur: r.dur };
                  return (
                    <div className="jp-a" key={r.key} data-activity={r.key}>
                      <div className="jp-l">
                        <button type="button" className="jp-tw" style={{ paddingLeft: 40 }} title={`${r.no} ${r.name} — klik untuk membuka di RAB`} onClick={() => go(r)}><span>{r.no} {r.name}</span></button>
                        <span className="n">{rp(r.value)}</span><span className="n">{fmt(r.weight, 2)}</span>
                        <span><WeekInput value={v.start === null ? null : v.start + 1} min={1} label={`Minggu mulai ${r.name}`} onCommit={(n) => commit(r, n - 1, r.dur || 1)} /></span>
                        <span><WeekInput value={r.start === null ? null : v.dur} min={0.5} label={`Durasi minggu ${r.name}`} onCommit={(n) => commit(r, r.start ?? 0, n)} /></span>
                      </div>
                      <div className="jp-r">
                        {v.start === null ? <span className="jp-none">Belum dijadwalkan: isi Mulai &amp; Durasi</span>
                          : <div className="jp-bar" style={{ left: v.start * W, width: Math.max(4, v.dur * W) }} title={`${r.name}: minggu ${fmt(v.start + 1, 0)}–${fmt(v.start + v.dur, 0)} · seret untuk menggeser, tarik ujung kanan untuk durasi`} onPointerDown={(e) => begin(e, r)}><i style={{ width: `${r.prog}%` }} /></div>}
                      </div>
                    </div>
                  );
                }))];
              })),
            ];
          })}
        </div>
      </div>
      {curve && <div className="jp-foot"><CurveChart p={p} sch={sch} buildings={buildings} /></div>}
    </div>
  );
}
