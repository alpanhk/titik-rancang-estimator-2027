"use client";
// Panel perencanaan & pengendalian (SIMULASI Putaran 1): Jadwal/Gantt + Kurva S, Pengendalian Biaya, Biaya & Progres, Timeline 4D.
import { useEffect, useMemo } from "react";
import { ChartGantt, Coins, Pause, Play, SkipBack } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { usePersistScroll } from "@/core/store";
import { activities, activityOf } from "@/domain/compute";
import { openPanel } from "@/state/layout";
import { setProgress, useComputed, useProject } from "@/state/project";
import { toast } from "@/state/app";
import { getUi, pkey, selectItem, setUi, usePUi, useSel, useUi } from "@/state/ui";
import { elSchedule } from "./bim";
import { ContextBar, Empty, SimTag, useCtxRow, type PanelProps } from "./common";
import { PilihLembar } from "./PilihLembar";
import { NumInput } from "./estimasi";

import { evmAt } from "@/domain/evm";

import { checkProgressPct } from "./controlValidation";

import type { Project } from "@/domain/types";
import { resolveScheduleScope } from "@/domain/multiO7";
import { SCHEDULE_SCOPE_DEFAULT, SCHEDULE_SCOPE_KEY, ScheduleScopeSelect } from "./scheduleScope";
import { TimeSchedule } from "./jadwal/TimeSchedule";

const W = 22;
const RH = 22;
const LEFT = 348;

/** Jadwal: satu time schedule untuk proyek tunggal maupun Multi-RAB; cakupan dipilih di bilah atas. */
export function JadwalDoc(_: PanelProps) {
  const p = useProject();
  const [scope, setScope] = useUi<string>(SCHEDULE_SCOPE_KEY, SCHEDULE_SCOPE_DEFAULT);
  if (!p) return <Empty icon={ChartGantt} title="Buka proyek untuk menyusun jadwal" />;
  const r = p.multiRab ? resolveScheduleScope(p, scope) : null;
  return (
    <div className="pan" data-testid="jadwal-doc">
      <div style={{ flex: 1, minHeight: 0 }}>
        {r?.error ? <Empty icon={ChartGantt} title="Cakupan jadwal tidak tersedia">{r.error}<button className="btn" onClick={() => setScope(SCHEDULE_SCOPE_DEFAULT)}>Tampilkan seluruh proyek</button></Empty>
          : <TimeSchedule p={p} filter={r?.onlyActive ? { sheetId: p.multiRab!.activeId } : { buildingId: r?.rootId }} awalan={p.multiRab ? <span className="ts-cakupan"><ScheduleScopeSelect p={p} value={scope} onChange={setScope} testId="jadwal-scope" /></span> : null} />}
      </div>
    </div>
  );
}

export function KontrolDoc(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const ref = usePersistScroll(`kontrol:${p?.id ?? "-"}`);
  if (!p || !c) return null;
  const acts = activities(p, p.info.minggu);
  if (!acts.length)
    return (
      <div className="pan">
        <Empty icon={Coins} title="Belum ada data pengendalian">
          Buat jadwal dari WBS di dokumen Jadwal atau Planning & CPM.
        </Empty>
      </div>
    );
  const actId = activityOf(p, c, sel);
  const leaves = acts.filter((a) => !a.summary);
  const S = (f: (a: (typeof acts)[number]) => number) => leaves.reduce((s, a) => s + f(a), 0);
  const bac = S((a) => a.row.total);
  const ev = S((a) => (a.row.total * a.prog) / 100);
  const pv = S((a) => (a.row.total * a.plan) / 100);
  const evc = S((a) => (a.row.totalDirect * a.prog) / 100);
  const ac = S((a) => a.actual);
  // Strip EVM: SATU sumber dengan laporan 47 (earnedValue lewat evmAt), bukan hitungan paralel.
  // Nilai tak terukur tampil "—" (bukan fallback 1); tabel di bawah tetap basis RAB/RAP baris.
  const m = evmAt(p, p.info.minggu);
  return (
    <div className="pan">
      <div className="ptool kpi">
        <PilihLembar />
        <span>
          Nilai kontrak <b>Rp {rp(bac)}</b>
        </span>
        <span title="Budget at Completion pada basis biaya langsung/RAP (sama dengan laporan 47)">
          BAC/RAP <b>Rp {rp(m.bac)}</b>
        </span>
        <span>
          EV <b>Rp {rp(m.ev)}</b> ({m.pctCompleteMeasured === null ? "—" : `${fmt(m.pctCompleteMeasured, 1)}%`})
        </span>
        <span>
          AC <b>Rp {rp(m.ac)}</b>
        </span>
        <span title="Schedule Performance Index = EV / PV dari earnedValue (sumber sama dengan laporan 47)">
          SPI <b className={cls(m.spiMeasured !== null && m.spiMeasured < 1 ? "bad" : "good")}>{m.spiMeasured === null ? "—" : fmt(m.spiMeasured, 2)}</b>
        </span>
        <span title="Cost Performance Index = EV / AC dari earnedValue (sumber sama dengan laporan 47)">
          CPI <b className={cls(m.cpiMeasured !== null && m.cpiMeasured < 1 ? "bad" : "good")}>{m.cpiMeasured === null ? "—" : fmt(m.cpiMeasured, 2)}</b>
        </span>
        <span className="grow" />
      </div>
      <div className="pan-body" ref={ref}>
        <table className="tbl hover ctl">
          <thead>
            <tr>
              <th style={{ width: 54 }}>WBS</th>
              <th style={{ minWidth: 180 }}>Aktivitas</th>
              <th className="num" title="Total Billing — nilai RAB">Nilai Kontrak</th>
              <th className="num" title="Total Cost — biaya langsung">RAP</th>
              <th className="num">Rencana</th>
              <th className="num" title="Percentage Executed — dapat diubah">Progres %</th>
              <th className="num">Terlaksana</th>
              <th className="num" title="Balance">Sisa</th>
              <th className="num">Biaya Aktual</th>
              <th className="num" title="RAP terlaksana − biaya aktual">Varian</th>
            </tr>
          </thead>
          <tbody>
            {acts.map((a) => {
              const e = (a.row.total * a.prog) / 100;
              const vr = (a.row.totalDirect * a.prog) / 100 - a.actual;
              return (
                <tr key={a.id} className={cls(a.summary && "sum", a.id === actId && "sel")} onClick={() => selectItem(a.id, true)}>
                  <td className="code">{a.row.no}</td>
                  <td style={{ paddingLeft: 6 + a.row.level * 10 }}>{a.row.name}</td>
                  <td className="num">{rp(a.row.total)}</td>
                  <td className="num">{rp(a.row.totalDirect)}</td>
                  <td className="num">{fmt(a.plan, 0)}%</td>
                  <td className="num" onClick={(ev2) => ev2.stopPropagation()}>
                    {a.summary ? `${fmt(a.prog, 1)}%` : <NumInput value={a.prog} onCommit={(n) => { const g = checkProgressPct(n, "Progres fisik"); if (!g.ok) return toast(g.message ?? "Progres tidak sah"); setProgress(a.id, n); }} title="Progres fisik aktivitas (%)" />}
                  </td>
                  <td className="num">{rp(e)}</td>
                  <td className="num">{rp(a.row.total - e)}</td>
                  <td className="num">{rp(a.actual)}</td>
                  <td className={cls("num", vr < 0 ? "bad" : "good")}>{rp(vr)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="grand">
              <td colSpan={2}>Jumlah</td>
              <td className="num">{rp(bac)}</td>
              <td className="num">{rp(S((a) => a.row.totalDirect))}</td>
              <td className="num">{fmt((pv / (bac || 1)) * 100, 1)}%</td>
              <td className="num">{fmt((ev / (bac || 1)) * 100, 1)}%</td>
              <td className="num">{rp(ev)}</td>
              <td className="num">{rp(bac - ev)}</td>
              <td className="num">{rp(ac)}</td>
              <td className="num">{rp(evc - ac)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

const K = ({ k, v, en, b }: { k: string; v: string; en: string; b?: boolean }) => (
  <div className={cls("kcell", b && "b")} title={en}>
    <span>{k}</span>
    <b>{v}</b>
  </div>
);

export function CostPanel({ panelId }: PanelProps) {
  const { p, c, row } = useCtxRow(panelId);
  if (!p || !c) return null;
  const actId = row ? activityOf(p, c, row.id) : null;
  const act = actId ? activities(p, p.info.minggu).find((a) => a.id === actId) : null;
  const summ = row && !act ? activities(p, p.info.minggu).find((a) => a.id === row.id) : null;
  const a = act ?? summ;
  const pr = a?.prog ?? 0;
  const item = row?.type === "item";
  return (
    <div className="pan">
      <ContextBar panelId={panelId} row={row} extra={<SimTag />} />
      {!row ? (
        <Empty icon={Coins} title="Pilih pekerjaan untuk melihat kuantitas, progres dan nilainya" />
      ) : (
        <div className="pan-body pad">
          <div className="kgrid">
            {item && <K k="Volume total" v={`${fmt(row.volume, 2)} ${row.unit}`} en="Total Quantity" />}
            <K k="Progres" v={`${fmt(pr, 1)}%`} en="Percentage Executed (mengikuti aktivitas jadwal)" />
            {item && <K k="Volume terlaksana" v={`${fmt((row.volume * pr) / 100, 2)} ${row.unit}`} en="Executed Quantity" />}
            {item && <K k="Sisa volume" v={`${fmt(row.volume * (1 - pr / 100), 2)} ${row.unit}`} en="Pending Quantity" />}
            {item && <K k="Biaya satuan (RAP)" v={`Rp ${fmt(row.direct, 2)}`} en="Unit Cost" />}
            <K k="Total biaya (RAP)" v={`Rp ${rp(row.totalDirect)}`} en="Total Cost" />
            {item && <K k="Harga satuan (RAB)" v={`Rp ${fmt(row.price, 2)}`} en="Billing Price" />}
            <K k="Nilai pekerjaan (RAB)" v={`Rp ${rp(row.total)}`} en="Total Billing" b />
            <K k="Nilai terlaksana" v={`Rp ${rp((row.total * pr) / 100)}`} en="Billed to date" />
            <K k="Sisa nilai" v={`Rp ${rp(row.total * (1 - pr / 100))}`} en="Balance" />
          </div>
          <div className="muted small">
            {a ? `Aktivitas: ${a.row.no} ${a.row.name} · minggu ${a.start + 1}–${a.end} · rencana ${fmt(a.plan, 0)}% pada minggu ke-${p.info.minggu}` : "Pekerjaan ini belum terhubung ke aktivitas jadwal."}
          </div>
        </div>
      )}
    </div>
  );
}

export function TimelinePanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const [week, setWeek] = usePUi("tl.week", p?.info.minggu ?? 0);
  const [on, setOn] = useUi("tl.on", false);
  const [play, setPlay] = useUi("tl.play", false);
  const N = p?.info.durasi ?? 0;
  useEffect(() => {
    if (!play) return;
    const t = setInterval(() => {
      const w = getUi(pkey("tl.week"), 0);
      if (w >= N) setUi("tl.play", false);
      else setUi(pkey("tl.week"), w + 1);
    }, 550);
    return () => clearInterval(t);
  }, [play, N]);
  const sched = useMemo(() => (p && c ? elSchedule(p, c) : null), [p, c]);
  if (!p || !c) return null;
  const acts = activities(p).filter((a) => !a.summary);
  if (!acts.length)
    return (
      <div className="pan">
        <Empty icon={ChartGantt} title="Timeline 4D memerlukan jadwal">
          Proyek ini belum memiliki jadwal aktivitas. Buat jadwal dari struktur WBS RAB terlebih dahulu untuk mensimulasikan urutan konstruksi.
          <button className="btn primary" onClick={() => openPanel("doc.jadwal")}>
            <ChartGantt /> Buka Jadwal
          </button>
        </Empty>
      </div>
    );
  let done = 0;
  let run = 0;
  sched?.forEach((s) => {
    if (week >= s.end) done++;
    else if (week > s.start) run++;
  });
  const total = sched?.size ?? 0;
  const running = acts.filter((a) => week > a.start && week < a.end);
  return (
    <div className="pan">
      <div className="pan-body pad">
        <div className="tl">
          <button className="tbtn" title="Kembali ke awal" onClick={() => setWeek(0)}>
            <SkipBack />
          </button>
          <button
            className={cls("tbtn", play && "on")}
            data-act="tl-play"
            title="Putar / jeda simulasi urutan konstruksi"
            onClick={() => {
              if (!play && week >= N) setWeek(0);
              if (!on) setOn(true);
              setPlay(!play);
            }}
          >
            {play ? <Pause /> : <Play />}
          </button>
          <input type="range" min={0} max={N} value={week} onChange={(e) => setWeek(Number(e.target.value))} />
          <b className="tl-w">Minggu {week}</b>
        </div>
        <label className="chk">
          <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} /> Warnai Model BIM menurut status jadwal pada minggu ini
        </label>
        <div className="kv">
          <span>Elemen struktur selesai</span>
          <b>
            {done} / {total}
          </b>
          <span>Sedang dikerjakan</span>
          <b>{run}</b>
          <span>Aktivitas berjalan</span>
          <b>{running.length}</b>
        </div>
        <div className="tl-list">
          {running.map((a) => (
            <button key={a.id} className="lnk" onClick={() => selectItem(a.id, true)}>
              {a.row.no} {a.row.name}
            </button>
          ))}
        </div>
        <SimTag>SIMULASI 4D</SimTag>
      </div>
    </div>
  );
}
