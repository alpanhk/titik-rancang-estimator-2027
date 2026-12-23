"use client";
// Panel BIM (SIMULASI): viewer isometrik sederhana, daftar elemen, properti elemen, measurement rules.
// Seluruh panel ini opsional — menutupnya tidak memengaruhi penyusunan RAB.
import { useMemo, useRef, type PointerEvent as RPE } from "react";
import { Box, Boxes, Component, Eye, Link2, RotateCcw, RotateCw, Scan } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt } from "@/core/format";
import { usePersistScroll } from "@/core/store";
import { AHSP_MAP } from "@/data/master";
import { BIM_CATS, elMatches, matchEls, measureEl, modelForProject, RULES, type BimEl } from "@/domain/bim";
import { activityOf, type Computed, type Row } from "@/domain/compute";
import type { ElFilter, Project } from "@/domain/types";
import { linkSampleModel, useComputed, useProject } from "@/state/project";
import { selectEl, selectItem, usePUi, useSel, useSelEl, useUi } from "@/state/ui";
import { ContextBar, Empty, SimTag, useCtxRow, type PanelProps } from "./common";

const CX = 12;
const CY = 7.5;
const EMPTY: Record<string, true> = {};

/** Filter elemen milik sebuah baris (pekerjaan, atau gabungan isi kelompok). */
export function filtersOf(c: Computed, row: Row | null | undefined): ElFilter[] {
  if (!row) return [];
  if (row.type === "item") return row.item.el ? [row.item.el] : [];
  const out = new Map<string, ElFilter>();
  for (let i = row.idx + 1; i < c.rows.length && c.rows[i].level > row.level; i++) {
    const f = c.rows[i].item.el;
    if (f) out.set(`${f.cat}|${f.type}|${f.level}`, f);
  }
  return [...out.values()];
}

function NoModel() {
  return (
    <Empty icon={Box} title="Proyek ini tidak memakai model BIM">
      BIM bersifat opsional. RAB, AHSP dan volume dapat disusun sepenuhnya secara manual.
      <button className="btn" onClick={linkSampleModel}>
        <Link2 /> Tautkan model contoh (simulasi)
      </button>
    </Empty>
  );
}

interface Face { e:BimEl; key:number; pts:{p:string;c:string}[] }
/** Kamera orbit ortografis: yaw bebas, enam sisi balok, painter sort berdasarkan kedalaman. */
function buildFaces(yaw:number, model:BimEl[]):{faces:Face[];box:[number,number,number,number]} {
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  const a=yaw*Math.PI/180, cos=Math.cos(a), sin=Math.sin(a);
  const project=(x:number,y:number,z:number)=>{
    const dx=x-CX,dy=y-CY, rx=dx*cos-dy*sin, ry=dx*sin+dy*cos;
    const sx=rx*10, sy=(ry*.48-z)*10;
    minX=Math.min(minX,sx);maxX=Math.max(maxX,sx);minY=Math.min(minY,sy);maxY=Math.max(maxY,sy);
    return {s:`${sx.toFixed(1)},${sy.toFixed(1)}`,depth:ry};
  };
  const defs:[number[],string][]=[[[4,5,6,7],"f-t"],[[0,1,2,3],"f-y"],[[0,1,5,4],"f-x"],[[1,2,6,5],"f-y"],[[2,3,7,6],"f-x"],[[3,0,4,7],"f-y"]];
  const faces=model.map(e=>{
    const cs=[[e.x,e.y,e.z],[e.x+e.dx,e.y,e.z],[e.x+e.dx,e.y+e.dy,e.z],[e.x,e.y+e.dy,e.z],[e.x,e.y,e.z+e.dz],[e.x+e.dx,e.y,e.z+e.dz],[e.x+e.dx,e.y+e.dy,e.z+e.dz],[e.x,e.y+e.dy,e.z+e.dz]].map(([x,y,z])=>project(x,y,z));
    const pts=defs.map(([idx,c])=>({p:idx.map(i=>cs[i].s).join(" "),c,d:idx.reduce((z,i)=>z+cs[i].depth,0)/4})).sort((x,y)=>x.d-y.d).map(({p,c})=>({p,c}));
    return {e,key:cs.reduce((z,x)=>z+x.depth,0)/8+e.z*.001,pts};
  }).sort((a,b)=>a.key-b.key);
  if(!isFinite(minX)) return {faces,box:[0,0,100,100]};
  return {faces,box:[minX-8,minY-8,maxX-minX+16,maxY-minY+16]};
}

/** Peta elemen → jendela waktu aktivitas (dari pekerjaan beton yang bertautan). */
export function elSchedule(p: Project, c: Computed): Map<number, { start: number; end: number }> {
  const m = new Map<number, { start: number; end: number }>();
  c.rows.forEach((r) => {
    if (r.type !== "item" || !r.item.el || r.item.measure !== "beton") return;
    const a = activityOf(p, c, r.id);
    const s = a ? p.sched[a] : null;
    if (s) matchEls(r.item.el, modelForProject(p)).forEach((e) => m.set(e.id, { start: s.start, end: s.start + s.dur }));
  });
  return m;
}

export function BimViewerPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const selEl = useSelEl();
  const [rot, setRot] = useUi("bim.yaw", -35);
  const [iso, setIso] = useUi("bim.iso", false);
  const [hidden, setHidden] = useUi<Record<string, true>>("bim.hidden", EMPTY);
  const [view, setView] = useUi<{ z: number; x: number; y: number }>("bim.view", { z: 1, x: 0, y: 0 });
  const [tlOn] = useUi("tl.on", false);
  const [week] = usePUi("tl.week", p?.info.minggu ?? 0);
  const svgRef = useRef<SVGSVGElement>(null);
  const model = useMemo(()=>modelForProject(p),[p]);
  const geo = useMemo(() => buildFaces(rot, model), [rot, model]);
  const row = sel && c ? c.byId.get(sel) : null;
  const filters = useMemo(() => (c ? filtersOf(c, row) : []), [c, row]);
  const sched = useMemo(() => (p && c && tlOn ? elSchedule(p, c) : null), [p, c, tlOn]);
  if (!p || !c) return null;
  if (!p.hasModel)
    return (
      <div className="pan">
        <NoModel />
      </div>
    );
  const hasHi = filters.length > 0;
  let nHi = 0;
  const [bx, by, bw, bh] = geo.box;
  const vw = bw / view.z;
  const vh = bh / view.z;
  const vb = `${bx + (bw - vw) / 2 + view.x} ${by + (bh - vh) / 2 + view.y} ${vw} ${vh}`;
  const pick = (e: BimEl) => {
    selectEl(e.id);
    const cur = row?.type === "item" && !!row.item.el && matchEls(row.item.el,model).some(x=>x.id===e.id);
    if (cur) return;
    const t = c.rows.find((r) => r.type === "item" && r.item.measure === "beton" && !!r.item.el && matchEls(r.item.el,model).some(x=>x.id===e.id)) ?? c.rows.find((r) => r.type === "item" && !!r.item.el && matchEls(r.item.el,model).some(x=>x.id===e.id));
    if (t) selectItem(t.id, true);
  };
  const pan = (ev: RPE) => {
    if (ev.button !== 0 || (ev.target as Element).closest("[data-el]")) return;
    const svg = svgRef.current;
    if (!svg || !svg.clientWidth) return;
    const k = vw / svg.clientWidth;
    const s = { x: ev.clientX, y: ev.clientY, vx: view.x, vy: view.y };
    const move = (m: PointerEvent) => svg.setAttribute("viewBox", `${bx + (bw - vw) / 2 + s.vx - (m.clientX - s.x) * k} ${by + (bh - vh) / 2 + s.vy - (m.clientY - s.y) * k} ${vw} ${vh}`);
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
    const up = (m: PointerEvent) => {
      cleanup();
      setView({ ...view, x: s.vx - (m.clientX - s.x) * k, y: s.vy - (m.clientY - s.y) * k });
    };
    const cancel = () => {
      cleanup();
      svg.setAttribute("viewBox", `${bx + (bw - vw) / 2 + s.vx} ${by + (bh - vh) / 2 + s.vy} ${vw} ${vh}`);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  };
  const els = geo.faces.map((f) => {
    const e = f.e;
    if (hidden[e.cat]) return null;
    const hi = hasHi && filters.some((x) => matchEls(x,model).some(z=>z.id===e.id));
    if (hi) nHi++;
    if (iso && hasHi && !hi) return null;
    let st = "";
    if (sched) {
      const s = sched.get(e.id);
      st = !s || week <= s.start ? "t-wait" : week >= s.end ? "t-done" : "t-run";
    }
    return (
      <g key={e.id} data-el={e.id} className={cls("el", `cat-${e.cat}`, hi && "hi", hasHi && !hi && "dim", e.id === selEl && "pick", st)} onClick={() => pick(e)}>
        <title>{`${e.mark} · ${e.type} · ${e.level} (ID ${e.id})`}</title>
        {f.pts.map((x,i)=><polygon key={i} className={x.c} points={x.p}/>)}
      </g>
    );
  });
  return (
    <div className="pan bimv">
      <div className="ptool">
        {[...new Set(model.map(e=>e.cat))].map((k) => (
          <button
            key={k}
            className={cls("tbtn tg2", !hidden[k] && "on")}
            title={`Tampilkan / sembunyikan ${k}`}
            onClick={() => {
              const h = { ...hidden };
              if (h[k]) delete h[k];
              else h[k] = true;
              setHidden(h);
            }}
          >
            <span className="lbl">{k}</span>
          </button>
        ))}
        <span className="grow" />
        <button className={cls("tbtn", iso && "on")} title="Isolasi: hanya tampilkan elemen milik pekerjaan aktif" onClick={() => setIso(!iso)}>
          <Eye />
        </button>
        <button className="tbtn" title="Putar kiri" onClick={() => setRot((rot - 15 + 360) % 360)}>
          <RotateCcw />
        </button>
        <button className="tbtn" title="Putar kanan" onClick={() => setRot((rot + 15) % 360)}>
          <RotateCw />
        </button>
        <button className="tbtn" title="Paskan ke jendela" onClick={() => setView({ z: 1, x: 0, y: 0 })}>
          <Scan />
        </button>
      </div>
      <div className="bim-stage">
        <svg
          ref={svgRef}
          viewBox={vb}
          preserveAspectRatio="xMidYMid meet"
          onPointerDown={pan}
          onWheel={(e) => setView({ ...view, z: Math.max(0.6, Math.min(6, view.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) })}
        >
          {els}
        </svg>
        <div className="bim-tag">
          <SimTag>{p.bim?.source==="revit-json"?"MODEL KONEKTOR JSON":p.bim?.source==="ifc-step"?"IFC METADATA + MODEL ADAPTER":"MODEL SIMULASI"} · R{p.bim?.revision??1} · orbit {rot}°</SimTag>
        </div>
        <div className="bim-info">
          {sched ? (
            <span className="lg">
              <i className="t-done" /> selesai <i className="t-run" /> berjalan <i className="t-wait" /> belum · minggu ke-{week}
            </span>
          ) : hasHi ? (
            <span>
              <b>{nHi}</b> elemen disorot · {row?.name}
            </span>
          ) : (
            <span>{row ? "Pekerjaan aktif tidak bertautan dengan elemen model" : `${model.length} elemen`} · klik elemen untuk menuju pekerjaannya</span>
          )}
        </div>
      </div>
    </div>
  );
}

export function ElemenPanel({ panelId }: PanelProps) {
  const { p, c, row } = useCtxRow(panelId);
  const selEl = useSelEl();
  const [all, setAll] = useUi("els.all", false);
  const ref = usePersistScroll(`els:${panelId}`);
  const filters = useMemo(() => (c ? filtersOf(c, row) : []), [c, row]);
  if (!p || !c) return null;
  if (!p.hasModel)
    return (
      <div className="pan">
        <NoModel />
      </div>
    );
  const model=modelForProject(p);
  const linked = filters.length > 0;
  const list = linked && !all ? model.filter((e) => filters.some((f) => matchEls(f,model).some(x=>x.id===e.id))) : model;
  const m = row?.type === "item" && linked ? row.item.measure : undefined;
  const total = m ? list.reduce((s, e) => s + measureEl(e, m), 0) : 0;
  return (
    <div className="pan">
      <ContextBar
        panelId={panelId}
        row={row}
        extra={
          <label className="chk">
            <input type="checkbox" checked={all || !linked} disabled={!linked} onChange={(e) => setAll(e.target.checked)} /> semua
          </label>
        }
      />
      <div className="pan-body" ref={ref}>
        <table className="tbl hover">
          <thead>
            <tr>
              <th style={{ width: 58 }}>ID</th>
              <th>Mark</th>
              <th>Tipe</th>
              <th>Level</th>
              <th className="num" style={{ width: 50 }}>L (m)</th>
              {m && !all && <th className="num" style={{ width: 84 }}>Kuantitas ({row?.unit})</th>}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 400).map((e) => (
              <tr key={e.id} className={cls(e.id === selEl && "sel")} onClick={() => selectEl(e.id)}>
                <td className="code">{e.id}</td>
                <td>{e.mark}</td>
                <td>{e.type}</td>
                <td>{e.level}</td>
                <td className="num">{fmt(e.len, 2)}</td>
                {m && !all && <td className="num">{fmt(measureEl(e, m), 3)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pfoot">
        <Boxes /> {list.length} elemen{linked && !all ? " terkait pekerjaan ini" : ""}
        {m && !all && (
          <>
            {" "}
            · Σ kuantitas <b>{fmt(total, 3)}</b> {row?.unit} = volume RAB
          </>
        )}
        <span className="grow" />
        <SimTag />
      </div>
    </div>
  );
}

export function PropElemenPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const selEl = useSelEl();
  const ref = usePersistScroll("elprop");
  if (!p || !c) return null;
  if (!p.hasModel)
    return (
      <div className="pan">
        <NoModel />
      </div>
    );
  const e = selEl ? modelForProject(p).find(x=>x.id===selEl) ?? null : null;
  if (!e)
    return (
      <div className="pan">
        <Empty icon={Component} title="Belum ada elemen dipilih">
          Klik elemen pada Model BIM atau baris pada Daftar Elemen.
        </Empty>
      </div>
    );
  const contrib = c.rows.filter((r) => r.type === "item" && r.item.measure && !!r.item.el && matchEls(r.item.el,modelForProject(p)).some(x=>x.id===e.id));
  return (
    <div className="pan">
      <div className="pan-body" ref={ref}>
        <dl className="props">
          <dt className="ph">
            Elemen <SimTag />
          </dt>
          <dt>ElementId</dt>
          <dd>
            <code>{e.id}</code>
          </dd>
          <dt>Mark</dt>
          <dd>{e.mark}</dd>
          <dt>Kategori</dt>
          <dd>{e.cat}</dd>
          <dt>Tipe</dt>
          <dd>{e.type}</dd>
          <dt>Level</dt>
          <dd>{e.level}</dd>
          <dt className="ph">Dimensi</dt>
          <dt>b × h</dt>
          <dd>
            {fmt(e.b, 2)} × {fmt(e.h, 2)} m
          </dd>
          <dt>Panjang / tinggi</dt>
          <dd>{fmt(e.len, 2)} m</dd>
          <dt>Elevasi dasar</dt>
          <dd>{fmt(e.z, 2)} m</dd>
        </dl>
        <div className="sub-h pad-x">Kontribusi kuantitas — satu elemen menghasilkan {contrib.length} pekerjaan</div>
        <table className="tbl hover">
          <tbody>
            {contrib.map((r) => (
              <tr key={r.id} className={cls(r.id === sel && "sel")} onClick={() => selectItem(r.id, true)}>
                <td className="code" style={{ width: 64 }}>{r.path}</td>
                <td>{r.name}</td>
                <td className="num" style={{ width: 96 }}>
                  {fmt(measureEl(e, r.item.measure ?? "beton"), 3)} {r.unit}
                </td>
              </tr>
            ))}
            {!contrib.length && (
              <tr>
                <td className="muted">Elemen ini belum dipetakan ke pekerjaan.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RulesPanel(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const ref = usePersistScroll("rules");
  if (!p || !c) return null;
  const row = sel ? c.byId.get(sel) : null;
  const cnt = (cat: string, m: string) => c.rows.filter((r) => r.item.el?.cat === cat && r.item.measure === m);
  return (
    <div className="pan">
      <div className="pan-body" ref={ref}>
        <table className="tbl hover">
          <thead>
            <tr>
              <th style={{ width: 50 }}>Aturan</th>
              <th>Kategori elemen</th>
              <th>Besaran yang diukur</th>
              <th style={{ width: 40 }}>Sat</th>
              <th>Pekerjaan tujuan → AHSP</th>
              <th className="num" style={{ width: 56 }}>Dipakai</th>
            </tr>
          </thead>
          <tbody>
            {RULES.map((r) => {
              const used = cnt(r.cat, r.measure);
              const on = row?.item.el?.cat === r.cat && row.item.measure === r.measure;
              return (
                <tr key={r.id} className={cls(on && "sel")} onClick={() => used[0] && selectItem(used[0].id, true)} title={used.length ? "Klik untuk menuju pekerjaan pertama yang memakai aturan ini" : ""}>
                  <td className="code">{r.id}</td>
                  <td>{r.cat}</td>
                  <td>{r.besaran}</td>
                  <td>{r.unit}</td>
                  <td>
                    {r.measure === "beton" ? "Beton" : r.measure === "bekisting" ? "Bekisting" : "Pembesian"} → <span className="code">{r.ahsp}</span> {AHSP_MAP.get(r.ahsp)?.name}
                  </td>
                  <td className="num">{used.length || "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="pfoot">
        Satu elemen balok → beton (m³), bekisting (m²), pembesian (kg). Editor aturan dijadwalkan pada Putaran 4. <span className="grow" />
        <SimTag />
      </div>
    </div>
  );
}
