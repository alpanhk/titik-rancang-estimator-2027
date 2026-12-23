"use client";
// Analisis Biaya: Pareto, simulasi harga, risiko Monte Carlo, TKDN, dan eskalasi — seluruh gedung, dari total resmi aplikasi.
import { useEffect, useMemo, useState } from "react";
import { ChartPie, Download, Plus, Trash2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { defaultEscalation, defaultRisk, escalation, percentile, riskProblems, simulatePrice, simulateRisk, tkdn, ZERO_PCT, type KindPct, type RiskRange, type RiskResult, type RiskSettings } from "@/domain/pro/analysis";
import { COST_KINDS, costMatrix, KIND_LABEL, pareto, resourceCosts, type CostLine, type CostMatrix, type ResourceCost } from "@/domain/pro/costMatrix";
import { projectSchedule } from "@/domain/projectModel";
import type { Project } from "@/domain/types";
import { openPanel } from "@/state/layout";
import { useProject } from "@/state/project";
import { usePUi } from "@/state/ui";
import { Empty, type PanelProps } from "../common";
import { downloadXlsx, goLine, H, juta, NumField, plain, setAnalysis, signed } from "./ui";
import "./pro.css";

export const ANALYSIS_TABS = [["pareto", "Pareto ABC"], ["simulasi", "Simulasi Harga"], ["risiko", "Risiko"], ["tkdn", "TKDN"], ["eskalasi", "Eskalasi"]] as const;
type Tab = (typeof ANALYSIS_TABS)[number][0];

export function AnalisisDoc(_: PanelProps) {
  const p = useProject();
  const [tab, setTab] = usePUi<Tab>("an.tab", "pareto");
  const m = useMemo(() => (p ? costMatrix(p) : null), [p]);
  if (!p || !m) return <Empty icon={ChartPie} title="Analisis Biaya">Buka proyek dulu.</Empty>;
  return (
    <div className="pan">
      <div className="ptool">
        <div className="seg" role="tablist" aria-label="Jenis analisis">
          {ANALYSIS_TABS.map(([id, t]) => <button key={id} role="tab" aria-selected={tab === id} className={cls(tab === id && "on")} onClick={() => setTab(id)}>{t}</button>)}
        </div>
        <span className="grow" />
        <span className="muted">Seluruh proyek · {m.lines.length} pekerjaan</span>
      </div>
      <div className="pan-body pad">
        {!(m.totals.subtotal > 0) ? <Empty icon={ChartPie} title="Belum ada nilai untuk dianalisis">Isi volume dan harga pekerjaan di RAB dulu.</Empty>
          : tab === "pareto" ? <Pareto p={p} m={m} /> : tab === "simulasi" ? <Simulasi p={p} m={m} /> : tab === "risiko" ? <Risiko p={p} m={m} /> : tab === "tkdn" ? <Tkdn p={p} m={m} /> : <Eskalasi p={p} m={m} />}
      </div>
    </div>
  );
}

/* ---------- Pareto ---------- */
function Pareto({ p, m }: { p: Project; m: CostMatrix }) {
  const [mode, setMode] = usePUi<"kerja" | "sda">("an.pareto", "kerja");
  const [only, setOnly] = usePUi<"" | "A" | "B" | "C">("an.cls", "A");
  const rows = useMemo(() => mode === "kerja" ? pareto<CostLine | ResourceCost>(m.lines, (l) => (l as CostLine).total) : pareto<CostLine | ResourceCost>(resourceCosts(m), (r) => (r as ResourceCost).gross), [m, mode]);
  const count = (c: string) => rows.filter((r) => r.cls === c).length;
  const shown = only ? rows.filter((r) => r.cls === only) : rows, area = p.info.luas;
  const isLine = (x: CostLine | ResourceCost): x is CostLine => "sheetId" in x;
  const where = (x: CostLine | ResourceCost) => (isLine(x) ? (x.buildingName === x.sheetName ? x.sheetName : `${x.buildingName} / ${x.sheetName}`) : KIND_LABEL[x.kind]);
  const top = rows.slice(0, 40), W = 720, Hh = 150, bw = (W - 40) / Math.max(1, top.length), mx = top[0]?.value ?? 1;
  return <>
    <div className="kpi-grid">
      <div><span>Nilai pekerjaan</span><b>Rp {rp(m.totals.subtotal)}</b><small>sebelum PPN</small></div>
      <div><span>Kelas A</span><b>{count("A")} dari {rows.length}</b><small>menyusun 80% nilai</small></div>
      <div><span>Biaya per m²</span><b>{area > 0 ? `Rp ${rp(m.totals.subtotal / area)}` : "—"}</b><small>{area > 0 ? `luas ${fmt(area, 0)} m², sebelum PPN` : <button className="lnk" onClick={() => openPanel("tool.info")}>Isi luas bangunan</button>}</small></div>
      <div><span>Terbesar</span><b>{fmt(rows[0]?.share ?? 0, 1)}%</b><small>{rows[0]?.item.name}</small></div>
    </div>
    <div className="pro-acts">
      <div className="seg"><button className={cls(mode === "kerja" && "on")} onClick={() => setMode("kerja")}>Pekerjaan</button><button className={cls(mode === "sda" && "on")} onClick={() => setMode("sda")}>Sumber daya</button></div>
      <div className="seg">{(["", "A", "B", "C"] as const).map((c) => <button key={c} className={cls(only === c && "on")} onClick={() => setOnly(c)}>{c ? `Kelas ${c} (${count(c)})` : "Semua"}</button>)}</div>
      <span className="grow" />
      <button className="btn sm" onClick={() => downloadXlsx(`Pareto ${mode === "kerja" ? "pekerjaan" : "sumber daya"} - ${p.info.name}`, [{ name: "Pareto", widths: [6, 60, 40, 10, 14, 20, 10, 12, 8], freeze: 3, rows: [
        [{ v: `ANALISIS PARETO — ${p.info.name}`, s: "title" }], [{ v: "Kelas A = 80% nilai pertama, B = sampai 95%, C = sisanya. Nilai sebelum PPN.", s: "sub" }],
        ["No", "Uraian", mode === "kerja" ? "Gedung / RAB" : "Jenis", "Satuan", "Kuantitas", "Nilai (Rp)", "Bobot %", "Kumulatif %", "Kelas"].map(H),
        ...rows.map((r, i) => [{ v: i + 1, s: "text" as const }, r.item.name, where(r.item), r.item.unit, { v: r.item.qty, s: "qty" as const }, r.value, r.share, r.cum, r.cls])] }])}><Download /> Excel</button>
    </div>
    <svg className="pro-svg" viewBox={`0 0 ${W} ${Hh + 18}`} role="img" aria-label={`Diagram Pareto ${top.length} teratas`}>
      {[0, 50, 80, 100].map((v) => <g key={v}><line x1={34} x2={W} y1={Hh - (v / 100) * (Hh - 8)} y2={Hh - (v / 100) * (Hh - 8)} stroke={v === 80 ? "var(--brand)" : "var(--line2)"} strokeDasharray={v === 80 ? "4 3" : undefined} /><text x={30} y={Hh - (v / 100) * (Hh - 8) + 3} textAnchor="end">{v}%</text></g>)}
      {top.map((r, i) => <rect key={i} x={36 + i * bw} width={Math.max(1, bw - 2)} y={Hh - (r.value / mx) * (Hh - 8) * 0.8} height={(r.value / mx) * (Hh - 8) * 0.8} fill={r.cls === "A" ? "var(--acc)" : r.cls === "B" ? "var(--acc3)" : "var(--line)"}><title>{`${r.item.name}: Rp ${rp(r.value)} (${fmt(r.share, 2)}%)`}</title></rect>)}
      <polyline fill="none" stroke="var(--title)" strokeWidth={1.5} points={top.map((r, i) => `${36 + (i + 0.5) * bw},${Hh - (r.cum / 100) * (Hh - 8)}`).join(" ")} />
      <text x={36} y={Hh + 14}>{top.length} teratas · batang = nilai, garis = kumulatif terhadap seluruh proyek</text>
    </svg>
    <div className="pro-scroll"><table className="tbl"><thead><tr><th className="num">No</th><th>Uraian</th><th>{mode === "kerja" ? "Gedung / RAB" : "Jenis"}</th><th className="num">Kuantitas</th><th>Sat</th><th className="num">Nilai (Rp)</th><th className="num">Bobot</th><th className="num">Kumulatif</th><th>Kelas</th></tr></thead>
      <tbody>{shown.slice(0, 500).map((r) => { const x = r.item, no = rows.indexOf(r) + 1; return <tr key={isLine(x) ? x.key : x.id}><td className="num">{no}</td><td>{isLine(x) ? <button className="pro-link" title="Buka baris ini di RAB" onClick={() => goLine(x)}>{x.name}</button> : x.name}</td><td className="muted">{where(x)}</td><td className="num">{fmt(x.qty, 2)}</td><td>{x.unit}</td><td className="num">{rp(r.value)}</td><td className="num">{fmt(r.share, 2)}%</td><td className="num">{fmt(r.cum, 1)}%</td><td><span className={`pro-cls ${r.cls}`}>{r.cls}</span></td></tr>; })}</tbody></table></div>
    {shown.length > 500 && <p className="pro-note">Menampilkan 500 dari {shown.length} baris. Unduhan Excel memuat semuanya.</p>}
  </>;
}

/* ---------- Simulasi harga ---------- */
function Simulasi({ p, m }: { p: Project; m: CostMatrix }) {
  const adj = p.analysis?.adj ?? ZERO_PCT, s = simulatePrice(m, adj);
  const [target, setTarget] = usePUi<number | null>("an.target", null);
  const set = (k: keyof KindPct, v: number | null) => setAnalysis("Ubah simulasi harga", { adj: { ...adj, [k]: v ?? 0 } });
  const res = useMemo(() => resourceCosts(m).slice(0, 15), [m]);
  const kindBase = (k: string) => m.lines.reduce((a, l) => a + l.parts.reduce((x, y) => x + (y.kind === k ? y.gross * m.taxFactor(l) : 0), 0), 0);
  const mx = res[0]?.taxed ?? 1;
  return <>
    <div className="kpi-grid">
      <div><span>Total RAB sekarang</span><b>Rp {rp(s.base)}</b><small>termasuk PPN, sebelum pembulatan</small></div>
      <div><span>Total simulasi</span><b>Rp {rp(s.total)}</b></div>
      <div><span>Selisih</span><b className={cls(s.delta > 0 && "bad", s.delta < 0 && "good")}>{signed(s.delta)}</b><small>{signed((s.delta / s.base) * 100, 2)}%</small></div>
    </div>
    <div className="pro-grid">
      <section className="pro-sec"><h3>Bagaimana jika harga berubah?</h3><p>Isi kenaikan (+) atau penurunan (−). RAB tidak diubah.</p>
        <div className="pro-scroll"><table className="tbl"><thead><tr><th>Jenis biaya</th><th className="num">Nilai sekarang</th><th className="num">Perubahan %</th><th className="num">Dampak (Rp)</th></tr></thead><tbody>
          {COST_KINDS.map((k) => <tr key={k}><td>{KIND_LABEL[k]}</td><td className="num">{rp(kindBase(k))}</td><td className="num"><NumField label={`Perubahan ${KIND_LABEL[k]}`} value={adj[k]} min={-90} max={300} onCommit={(v) => set(k, v)} /></td><td className="num">{signed(s.byKind[k])}</td></tr>)}
        </tbody></table></div>
        <div className="pro-acts"><button className="btn sm" disabled={!COST_KINDS.some((k) => adj[k])} onClick={() => setAnalysis("Reset simulasi harga", { adj: ZERO_PCT })}>Kembalikan ke 0%</button></div>
      </section>
      <section className="pro-sec"><h3>Target anggaran</h3><p>Berapa penghematan yang diperlukan agar total sesuai pagu?</p>
        <div className="pro-form"><span>Pagu termasuk PPN (Rp)</span><NumField wide label="Pagu anggaran" value={target} min={0} max={1e15} placeholder="mis. 30.000.000.000" onCommit={setTarget} /></div>
        {target !== null && target > 0 && (() => { const gap = s.total - target; return <div className={cls("notice", gap > 0 && "bad")}>{gap > 0 ? <>Melebihi pagu <b>Rp {rp(gap)}</b>. Perlu turun {fmt((gap / s.total) * 100, 2)}% merata, atau {fmt((gap / Math.max(1, s.total * 0.8)) * 100, 2)}% bila hanya pekerjaan kelas A yang dihemat.</> : <>Masih di bawah pagu <b>Rp {rp(-gap)}</b> ({fmt((-gap / target) * 100, 2)}% dari pagu).</>}</div>; })()}
      </section>
      <section className="pro-sec" style={{ gridColumn: "1 / -1" }}><h3>Paling peka terhadap harga</h3><p>Dampak pada total bila harga sumber daya ini naik 10%.</p>
        <div className="pro-scroll"><table className="tbl"><thead><tr><th>Sumber daya</th><th>Jenis</th><th className="num">Nilai (Rp)</th><th className="num">Naik 10%</th><th className="num">% total</th><th style={{ width: "24%" }}><span className="muted">Porsi</span></th></tr></thead><tbody>
          {res.map((r) => <tr key={r.id}><td>{r.name}</td><td className="muted">{KIND_LABEL[r.kind]}</td><td className="num">{rp(r.taxed)}</td><td className="num">+{rp(r.taxed / 10)}</td><td className="num">+{fmt((r.taxed / 10 / s.base) * 100, 2)}%</td><td><div className="pro-bar"><i style={{ width: `${(r.taxed / mx) * 100}%` }} /></div></td></tr>)}
        </tbody></table></div></section>
    </div>
  </>;
}

/* ---------- Risiko ---------- */
function Risiko({ p, m }: { p: Project; m: CostMatrix }) {
  const s = p.analysis?.risk ?? RISK0, bad = riskProblems(s);
  const [out, setOut] = useState<{ m: CostMatrix; s: RiskSettings; r: RiskResult; ms: number } | null>(null);
  useEffect(() => {
    if (riskProblems(s).length) return;
    // Beri kesempatan layar melukis status "menghitung" sebelum kerja berat.
    const t = setTimeout(() => { const t0 = performance.now(), r = simulateRisk(m, s); setOut({ m, s, r, ms: performance.now() - t0 }); }, 60);
    return () => clearTimeout(t);
  }, [m, s]);
  const set = (label: string, patch: Partial<RiskSettings>) => setAnalysis(label, { risk: { ...s, ...patch } });
  const r = out?.r, stale = !out || out.m !== m || out.s !== s;
  const range = (label: string, v: RiskRange, f: (x: RiskRange) => void) => <><span>{label}</span><span className="pro-pair"><NumField label={`${label} turun paling jauh`} value={v.lo} min={-90} max={0} onCommit={(x) => f({ ...v, lo: x ?? 0 })} /> s.d. <NumField label={`${label} naik paling jauh`} value={v.hi} min={0} max={300} onCommit={(x) => f({ ...v, hi: x ?? 0 })} /> %</span></>;
  return <>
    {bad.length > 0 && <div className="notice bad">{bad.join(" · ")}</div>}
    {r && <div className="kpi-grid" aria-busy={stale} style={{ opacity: stale ? 0.55 : 1 }}>
      <div><span>RAB (termasuk PPN)</span><b>Rp {rp(r.base)}</b><small>{fmt(r.overrun, 1)}% peluang terlampaui</small></div>
      <div><span>P50 · nilai tengah</span><b>Rp {rp(r.p50)}</b><small>{signed((r.p50 / r.base - 1) * 100, 2)}%</small></div>
      <div><span>P80 · anjuran anggaran</span><b>Rp {rp(r.p80)}</b><small>{signed((r.p80 / r.base - 1) * 100, 2)}%</small></div>
      <div><span>P90 · konservatif</span><b>Rp {rp(r.p90)}</b><small>{signed((r.p90 / r.base - 1) * 100, 2)}%</small></div>
      <div><span>Cadangan risiko (P80)</span><b>Rp {rp(Math.max(0, r.p80 - r.base))}</b><small>di atas RAB</small></div>
    </div>}
    <div className="pro-grid">
      <section className="pro-sec"><h3>Asumsi ketidakpastian</h3><p>Nilai bawaan hanya titik awal, bukan data pasar. Sesuaikan dengan pengalaman dan kondisi proyek Anda.</p>
        <div className="pro-form">
          {COST_KINDS.map((k) => <Row key={k}>{range(`Harga ${KIND_LABEL[k].toLowerCase().replace("harga ", "")}`, s.price[k], (x) => set(`Ubah rentang ${KIND_LABEL[k]}`, { price: { ...s.price, [k]: x } }))}</Row>)}
          {range("Volume pekerjaan", s.volume, (x) => set("Ubah rentang volume", { volume: x }))}
          <span title="0 = harga bergerak sendiri-sendiri, 1 = semua naik-turun bersama">Korelasi harga (0–1)</span><NumField label="Korelasi harga" value={s.corr} min={0} max={1} onCommit={(x) => set("Ubah korelasi", { corr: x ?? 0 })} />
          <span>Jumlah simulasi</span><NumField label="Jumlah simulasi" value={s.iterations} min={100} max={20000} onCommit={(x) => set("Ubah jumlah simulasi", { iterations: Math.round(x ?? 5000) })} />
          <span title="Benih yang sama selalu memberi hasil yang sama">Benih acak</span><NumField label="Benih acak" value={s.seed} min={0} max={4294967295} onCommit={(x) => set("Ubah benih", { seed: Math.round(x ?? 0) })} />
        </div>
        <div className="pro-acts"><button className="btn sm" onClick={() => setAnalysis("Kembalikan asumsi risiko", { risk: { ...defaultRisk(), events: s.events } })}>Kembalikan asumsi bawaan</button><span className="muted">{stale ? "Menghitung…" : `${fmt(s.iterations, 0)} simulasi · ${fmt(out!.ms, 0)} ms`}</span></div>
      </section>
      <section className="pro-sec"><h3>Sebaran biaya</h3>{r ? <Sebaran r={r} /> : <p>Menghitung…</p>}</section>
      <section className="pro-sec"><h3>Penyebab utama</h3><p>Bagian tiap faktor terhadap naik-turunnya total.</p>
        {r && <div className="pro-scroll"><table className="tbl"><tbody>{r.drivers.slice(0, 10).map((d, i) => <tr key={i}><td>{d.name}</td><td className="muted">{d.kind}</td><td className="num">{fmt(d.share, 1)}%</td><td style={{ width: "30%" }}><div className="pro-bar"><i style={{ width: `${Math.min(100, (d.share / r.drivers[0].share) * 100)}%` }} /></div></td></tr>)}</tbody></table></div>}
      </section>
      <section className="pro-sec" style={{ gridColumn: "1 / -1" }}><h3>Kejadian khusus</h3><p>Risiko yang bisa terjadi atau tidak, misalnya tanah keras atau perubahan desain. Dampak dalam rupiah, termasuk PPN.</p>
        <div className="pro-scroll"><table className="tbl"><thead><tr><th>Kejadian</th><th className="num">Peluang %</th><th className="num">Dampak minimum</th><th className="num">Paling mungkin</th><th className="num">Maksimum</th><th /></tr></thead><tbody>
          {s.events.map((e) => { const up = (patch: object) => set("Ubah kejadian risiko", { events: s.events.map((x) => (x.id === e.id ? { ...x, ...patch } : x)) }); return <tr key={e.id}>
            <td><input className="pro-txt" style={{ width: "100%" }} aria-label="Nama kejadian" defaultValue={e.name} key={e.name} onBlur={(ev) => ev.target.value !== e.name && up({ name: ev.target.value })} /></td>
            <td className="num"><NumField label="Peluang" value={e.prob} min={0} max={100} onCommit={(v) => up({ prob: v ?? 0 })} /></td>
            {(["min", "mode", "max"] as const).map((k) => <td className="num" key={k}><NumField wide label={`Dampak ${k}`} value={e[k]} min={-1e14} max={1e14} onCommit={(v) => up({ [k]: v ?? 0 })} /></td>)}
            <td><button className="xbtn" aria-label={`Hapus kejadian ${e.name}`} onClick={() => set("Hapus kejadian risiko", { events: s.events.filter((x) => x.id !== e.id) })}><Trash2 /></button></td></tr>; })}
          {!s.events.length && <tr><td colSpan={6} className="muted">Belum ada kejadian khusus.</td></tr>}
        </tbody></table></div>
        <div className="pro-acts"><button className="btn sm" onClick={() => set("Tambah kejadian risiko", { events: [...s.events, { id: `E${Date.now().toString(36)}`, name: "Kejadian baru", prob: 20, min: 0, mode: 50_000_000, max: 100_000_000 }] })}><Plus /> Tambah kejadian</button>
          {r && <button className="btn sm" disabled={stale} onClick={() => downloadXlsx(`Analisis risiko - ${p.info.name}`, [
            { name: "Ringkasan", widths: [44, 24, 14], rows: [[{ v: `ANALISIS RISIKO BIAYA — ${p.info.name}`, s: "title" }], [{ v: `${s.iterations} simulasi Monte Carlo, benih ${s.seed}, korelasi ${plain(s.corr)}. Termasuk PPN.`, s: "sub" }], ["Ukuran", "Nilai (Rp)", "Terhadap RAB %"].map(H),
              ...([["RAB", r.base], ["Rata-rata", r.mean], ["P10", r.p10], ["P50", r.p50], ["P80", r.p80], ["P90", r.p90], ["Cadangan risiko P80", Math.max(0, r.p80 - r.base)]] as [string, number][]).map(([a, b], i) => [a, b, i === 6 ? (b / r.base) * 100 : (b / r.base - 1) * 100]), ["Peluang RAB terlampaui (%)", r.overrun, null], [], ["Asumsi", "Turun %", "Naik %"].map(H), ...COST_KINDS.map((k) => [`Harga: ${KIND_LABEL[k]}`, s.price[k].lo, s.price[k].hi]), ["Volume", s.volume.lo, s.volume.hi]] },
            { name: "Persentil", widths: [12, 24], rows: [["Persentil", "Biaya (Rp)"].map(H), ...Array.from({ length: 21 }, (_, i) => [{ v: `P${i * 5}`, s: "text" as const }, percentile(r.sorted, i * 5)])] },
            { name: "Penyebab", widths: [60, 20, 14], rows: [["Faktor", "Jenis", "Bagian %"].map(H), ...r.drivers.map((d) => [d.name, d.kind, d.share])] },
          ])}><Download /> Excel</button>}</div>
      </section>
    </div>
  </>;
}
const RISK0 = defaultRisk();
const Row = ({ children }: { children: React.ReactNode }) => <>{children}</>;

function Sebaran({ r }: { r: RiskResult }) {
  const W = 420, Hh = 170, L = 6, n = 28, lo = r.sorted[0], hi = r.sorted[r.sorted.length - 1], span = hi - lo || 1;
  const bins = new Array<number>(n).fill(0);
  for (const v of r.sorted) bins[Math.min(n - 1, Math.floor(((v - lo) / span) * n))]++;
  const mx = Math.max(...bins), X = (v: number) => L + ((v - lo) / span) * (W - 2 * L), bw = (W - 2 * L) / n;
  const marks: [string, number, string][] = [["RAB", r.base, "var(--brand)"], ["P50", r.p50, "var(--muted)"], ["P80", r.p80, "var(--title)"]];
  return <svg className="pro-svg" viewBox={`0 0 ${W} ${Hh + 46}`} role="img" aria-label={`Sebaran biaya Rp ${juta(lo)} sampai Rp ${juta(hi)}`}>
    {bins.map((b, i) => <rect key={i} x={L + i * bw} width={bw - 1} y={Hh - (b / mx) * (Hh - 34)} height={(b / mx) * (Hh - 34)} fill={lo + ((i + 0.5) / n) * span <= r.p80 ? "var(--acc3)" : "var(--line)"} />)}
    <polyline fill="none" stroke="var(--acc)" strokeWidth={1.8} points={Array.from({ length: 51 }, (_, i) => `${X(percentile(r.sorted, i * 2))},${Hh - (i / 50) * (Hh - 34)}`).join(" ")} />
    {marks.map(([t, v, c], i) => v >= lo && v <= hi && <g key={t}><line x1={X(v)} x2={X(v)} y1={10 + i * 10} y2={Hh} stroke={c} strokeDasharray="3 2" /><text x={X(v) + 3} y={16 + i * 10} style={{ fill: c, fontWeight: 700 }}>{t}</text></g>)}
    <line x1={L} x2={W - L} y1={Hh} y2={Hh} stroke="var(--line)" />
    <text x={L} y={Hh + 14}>Rp {juta(lo)}</text><text x={W - L} y={Hh + 14} textAnchor="end">Rp {juta(hi)}</text>
    <text x={L} y={Hh + 32}>Batang = kekerapan · garis = peluang kumulatif (0–100%)</text>
  </svg>;
}

/* ---------- TKDN ---------- */
function Tkdn({ p, m }: { p: Project; m: CostMatrix }) {
  const map = p.analysis?.tkdn ?? EMPTY, t = useMemo(() => tkdn(m, map), [m, map]);
  const [fill, setFill] = useState<number | null>(null);
  const [only, setOnly] = usePUi<boolean>("an.tkdnKosong", false);
  const set = (id: string, v: number | null) => { const q = { ...map }; if (v === null) delete q[id]; else q[id] = v; setAnalysis("Ubah TKDN", { tkdn: q }); };
  const empty = t.rows.filter((r) => r.pct === null), rows = only ? empty : t.rows, done = t.coverage > 99.995;
  return <>
    <div className="kpi-grid">
      <div><span>TKDN gabungan</span><b>{done ? `${fmt(t.low, 2)}%` : `${fmt(t.low, 1)}% – ${fmt(t.high, 1)}%`}</b><small>{done ? "seluruh biaya sudah terisi" : "rentang sampai data lengkap"}</small></div>
      <div><span>Data terisi</span><b>{fmt(t.coverage, 1)}%</b><small>dari biaya langsung · {empty.length} belum diisi</small></div>
      <div><span>Biaya langsung</span><b>Rp {rp(t.total)}</b><small>tanpa overhead, profit, PPN</small></div>
    </div>
    <div className="pro-acts">
      <label className="chk"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Hanya yang belum diisi</label>
      <span className="pro-pair">Isi semua yang kosong: <NumField label="TKDN untuk semua yang kosong" value={fill} min={0} max={100} onCommit={setFill} /> % <button className="btn sm" disabled={fill === null || !empty.length} onClick={() => { setAnalysis("Isi TKDN massal", { tkdn: { ...map, ...Object.fromEntries(empty.map((r) => [r.r.id, fill!])) } }); setFill(null); }}>Terapkan</button></span>
      <span className="grow" />
      <button className="btn sm" onClick={() => downloadXlsx(`TKDN - ${p.info.name}`, [{ name: "TKDN", widths: [16, 56, 14, 10, 16, 20, 10, 20], freeze: 3, rows: [[{ v: `PERHITUNGAN TKDN — ${p.info.name}`, s: "title" }], [{ v: `Dasar: biaya langsung. Upah dianggap 100% (WNI) kecuali diisi lain. Data terisi ${fmt(t.coverage, 1)}%.`, s: "sub" }], ["Kode", "Sumber daya", "Jenis", "Satuan", "Kebutuhan", "Biaya (Rp)", "TKDN %", "Biaya KDN (Rp)"].map(H),
        ...t.rows.map((r, i) => [r.r.id.startsWith("langsung:") ? "" : r.r.id, r.r.name, KIND_LABEL[r.r.kind], r.r.unit, { v: r.r.qty, s: "qty" as const }, r.r.direct, { v: r.pct, s: "input" as const }, { f: `F${i + 4}*G${i + 4}/100`, v: r.kdn }]),
        [{ v: "", s: "total" }, { v: "JUMLAH", s: "total" }, { v: "", s: "total" }, { v: "", s: "total" }, { v: "", s: "total" }, { f: `SUM(F4:F${t.rows.length + 3})`, v: t.total, s: "total" }, { f: `H${t.rows.length + 4}/F${t.rows.length + 4}*100`, v: t.low, s: "total" }, { f: `SUM(H4:H${t.rows.length + 3})`, v: (t.low * t.total) / 100, s: "total" }]] }])}><Download /> Excel</button>
    </div>
    <div className="pro-scroll"><table className="tbl"><thead><tr><th>Sumber daya</th><th>Jenis</th><th className="num">Kebutuhan</th><th>Sat</th><th className="num">Biaya (Rp)</th><th className="num">Bobot</th><th className="num">TKDN %</th><th className="num">Biaya KDN (Rp)</th></tr></thead><tbody>
      {rows.slice(0, 500).map((r) => <tr key={r.r.id}><td>{r.r.name}</td><td className="muted">{KIND_LABEL[r.r.kind]}</td><td className="num">{fmt(r.r.qty, 2)}</td><td>{r.r.unit}</td><td className="num">{rp(r.r.direct)}</td><td className="num">{fmt((r.r.direct / t.total) * 100, 2)}%</td><td className="num"><NumField label={`TKDN ${r.r.name}`} value={map[r.r.id] ?? null} placeholder={r.assumed ? "100" : "isi"} min={0} max={100} onCommit={(v) => set(r.r.id, v)} /></td><td className="num">{r.pct === null ? <span className="pro-miss">belum diisi</span> : rp(r.kdn)}</td></tr>)}
      {!rows.length && <tr><td colSpan={8} className="muted">Semua sumber daya sudah memiliki nilai TKDN.</td></tr>}
    </tbody></table></div>
    <p className="pro-note">Ambil nilai TKDN dari sertifikat resmi (tkdn.kemenperin.go.id) atau SIMPK Kementerian PU. Hasil ini perhitungan mandiri, bukan sertifikat.</p>
  </>;
}
const EMPTY: Record<string, number> = {};

/* ---------- Eskalasi ---------- */
function Eskalasi({ p, m }: { p: Project; m: CostMatrix }) {
  const auto = useMemo(() => defaultEscalation(m), [m]), s = p.analysis?.escalation ?? auto;
  const sch = useMemo(() => projectSchedule(p), [p]), r = useMemo(() => escalation(s, sch), [s, sch]);
  const set = (label: string, patch: object) => setAnalysis(label, { escalation: { ...s, ...patch } });
  const comp = (id: string, patch: object) => set("Ubah komponen eskalasi", { comps: s.comps.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  return <>
    <div className="kpi-grid">
      <div><span>Faktor penyesuaian</span><b>{r.valid ? fmt(r.factor, 4) : "—"}</b><small>Hn = Ho × faktor</small></div>
      <div><span>Nilai yang disesuaikan</span><b>Rp {rp(r.affected)}</b><small>terjadwal mulai bulan ke-{s.startMonth}</small></div>
      <div><span>Tambahan biaya</span><b className={cls(r.delta > 0 && "bad", r.delta < 0 && "good")}>{r.valid ? `Rp ${signed(r.delta)}` : "—"}</b><small>sebelum PPN</small></div>
      <div><span>Durasi jadwal</span><b>{r.months} bulan</b><small>{sch.horizon} minggu</small></div>
    </div>
    {!r.valid && <div className="notice bad">Jumlah bobot harus 1,0000 (sekarang {fmt(r.coefSum, 4)}) dan semua indeks harus lebih dari 0.</div>}
    {!r.eligible && <div className="notice">Kontrak pemerintah hanya mengenal penyesuaian harga untuk tahun jamak lebih dari 18 bulan, mulai bulan ke-13 (Perpres 16/2018 pasal 37). Jadwal proyek ini {r.months} bulan, jadi hitungan di bawah berlaku sebagai simulasi atau untuk kontrak swasta yang memuat klausul eskalasi.</div>}
    {r.unscheduled > 1 && <div className="notice">Pekerjaan senilai Rp {rp(r.unscheduled)} belum dijadwalkan dan tidak ikut dihitung. <button className="lnk" onClick={() => openPanel("doc.jadwal")}>Buka Jadwal</button></div>}
    <div className="pro-grid">
      <section className="pro-sec"><h3>Bobot dan indeks harga</h3><p>Bobot awal diturunkan dari susunan biaya RAB. Isi indeks BPS sesuai bulan dasar dan bulan pelaksanaan pada kontrak.</p>
        <div className="pro-form"><span>Koefisien tetap (a): keuntungan &amp; overhead</span><NumField label="Koefisien tetap" value={s.a} min={0} max={1} onCommit={(v) => set("Ubah koefisien tetap", { a: v ?? 0 })} /><span>Berlaku mulai bulan ke-</span><NumField label="Bulan mulai" value={s.startMonth} min={1} max={240} onCommit={(v) => set("Ubah bulan mulai", { startMonth: Math.round(v ?? 13) })} /></div>
        <div className="pro-scroll"><table className="tbl"><thead><tr><th>Komponen</th><th className="num">Bobot</th><th className="num">Indeks dasar</th><th className="num">Indeks berjalan</th><th className="num">Hasil</th><th /></tr></thead><tbody>
          {s.comps.map((c) => <tr key={c.id}><td><input className="pro-txt" style={{ width: "100%", minWidth: 100 }} aria-label="Nama komponen" defaultValue={c.name} key={c.name} onBlur={(e) => e.target.value !== c.name && comp(c.id, { name: e.target.value })} /></td><td className="num"><NumField label={`Bobot ${c.name}`} value={c.coef} min={0} max={1} onCommit={(v) => comp(c.id, { coef: v ?? 0 })} /></td><td className="num"><NumField label={`Indeks dasar ${c.name}`} value={c.base} min={0.0001} max={1e6} onCommit={(v) => comp(c.id, { base: v ?? 100 })} /></td><td className="num"><NumField label={`Indeks berjalan ${c.name}`} value={c.now} min={0.0001} max={1e6} onCommit={(v) => comp(c.id, { now: v ?? 100 })} /></td><td className="num">{fmt((c.coef * c.now) / c.base, 4)}</td><td><button className="xbtn" aria-label={`Hapus ${c.name}`} onClick={() => set("Hapus komponen eskalasi", { comps: s.comps.filter((x) => x.id !== c.id) })}><Trash2 /></button></td></tr>)}
        </tbody></table></div>
        <div className="pro-acts"><button className="btn sm" onClick={() => set("Tambah komponen eskalasi", { comps: [...s.comps, { id: `K${Date.now().toString(36)}`, name: "Komponen baru", coef: 0, base: 100, now: 100 }] })}><Plus /> Komponen</button><button className="btn sm" onClick={() => setAnalysis("Hitung ulang bobot eskalasi", { escalation: auto })}>Ambil bobot dari RAB</button></div>
      </section>
      <section className="pro-sec"><h3>Per bulan</h3><div className="pro-scroll tall"><table className="tbl"><thead><tr><th className="num">Bulan</th><th className="num">Nilai pekerjaan (Rp)</th><th className="num">Penyesuaian (Rp)</th></tr></thead><tbody>{r.perMonth.map((x) => <tr key={x.month} className={cls(x.month >= s.startMonth && "pro-now")}><td className="num">{x.month}</td><td className="num">{rp(x.value)}</td><td className="num">{x.month >= s.startMonth ? signed(x.adj) : "—"}</td></tr>)}</tbody></table></div></section>
    </div>
  </>;
}
