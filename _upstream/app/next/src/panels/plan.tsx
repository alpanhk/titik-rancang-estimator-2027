"use client";
// Panel perencanaan & pengendalian (SIMULASI Putaran 1): Jadwal/Gantt + Kurva S, Pengendalian Biaya, Biaya & Progres, Timeline 4D.
import { useEffect, useMemo, useState } from "react";
import { ChartGantt, Coins, Pause, Play, SkipBack } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { usePersistScroll } from "@/core/store";
import { activities, activityOf, ancestors, sCurve } from "@/domain/compute";
import { openPanel } from "@/state/layout";
import { mutate, setProgress, useComputed, useProject } from "@/state/project";
import { toast } from "@/state/app";
import { getUi, pkey, selectItem, setUi, usePUi, useSel, useUi } from "@/state/ui";
import { elSchedule } from "./bim";
import { ContextBar, Empty, SimTag, useCtxRow, type PanelProps } from "./common";
import { NumInput } from "./estimasi";
import { scheduleCalendarValid, scheduleCoverage, scheduleReconciliation } from "@/domain/scheduleCoverage";
import { criticalPath } from "@/domain/integration";
import { evmAt } from "@/domain/evm";
import { ScheduleDraftPanel, ScheduleUndoBar } from "./control";
import { checkDuration, checkProgressPct, checkStartWeek } from "./controlValidation";
import { useVersionedSummary } from "@/adapters/compute";
import type { Project } from "@/domain/types";
import { resolveScheduleScope } from "@/domain/multiO7";
import { SCHEDULE_SCOPE_DEFAULT, SCHEDULE_SCOPE_KEY, ScheduleScopeSelect } from "./scheduleScope";
import { JadwalProyek } from "./JadwalProyek";

const W = 22;
const RH = 22;
const LEFT = 348;

/**
 * Pemetaan kegiatan pekerjaan bebas: item akar tanpa bab dapat dijadwalkan
 * sebagai aktivitas independen lewat `p.sched[itemId]`. Mulai dan durasi wajib
 * diisi pengguna — tidak ada durasi yang dikarang dari volume/AHSP.
 */
function JadwalkanBebas({ p }: { p: Project }) {
  const c = useComputed();
  const [draft, setDraft] = useState<Record<string, { start: string; dur: string }>>({});
  if (!c) return null;
  const bebas = c.rows.filter((r) => r.type === "item" && r.parent === null && !p.sched[r.id]);
  if (!bebas.length) return null;
  const ubah = (id: string, patch: Partial<{ start: string; dur: string }>) =>
    setDraft((d) => ({ ...d, [id]: { start: d[id]?.start ?? "", dur: d[id]?.dur ?? "", ...patch } }));
  const jadwalkan = (id: string) => {
    const d = draft[id];
    if (!d || d.start.trim() === "" || d.dur.trim() === "") return toast("Isi mulai dan durasi eksplisit lebih dulu");
    const start = Number(d.start);
    const dur = Number(d.dur);
    const gs = checkStartWeek(start);
    if (!gs.ok) return toast(gs.message ?? "Mulai tidak sah");
    const gd = checkDuration(dur);
    if (!gd.ok) return toast(gd.message ?? "Durasi tidak sah");
    mutate("Jadwalkan pekerjaan bebas", (pp) => ({
      ...pp,
      sched: { ...pp.sched, [id]: { start, dur } },
      info: { ...pp.info, durasi: Math.max(pp.info.durasi, start + dur) },
    }), id);
  };
  return (
    <div className="pan-body pad" data-testid="jadwal-pekerjaan-bebas">
      <div className="notice">
        <b>{bebas.length} pekerjaan bebas</b> (tanpa bab) belum masuk jadwal. Jadwalkan sebagai aktivitas sendiri; durasi tidak dibuat otomatis dari volume atau AHSP.
      </div>
      <table className="tbl">
        <thead><tr><th>Pekerjaan bebas</th><th className="num">Biaya langsung</th><th className="num">Mulai (minggu)</th><th className="num">Durasi (minggu)</th><th /></tr></thead>
        <tbody>
          {bebas.map((r) => (
            <tr key={r.id}>
              <td>{r.no} {r.name || "(tanpa uraian)"}</td>
              <td className="num">{rp(r.totalDirect)}</td>
              <td className="num"><input className="ni num" type="number" min={0} step={1} value={draft[r.id]?.start ?? ""} placeholder="-" aria-label={`Mulai pekerjaan bebas ${r.name}`} onChange={(e) => ubah(r.id, { start: e.target.value })} /></td>
              <td className="num"><input className="ni num" type="number" min={1} step={1} value={draft[r.id]?.dur ?? ""} placeholder="-" aria-label={`Durasi pekerjaan bebas ${r.name}`} onChange={(e) => ubah(r.id, { dur: e.target.value })} /></td>
              <td><button className="btn sm primary" type="button" onClick={() => jadwalkan(r.id)}>Jadwalkan</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** RAB induk: bawaan seluruh gedung; rincian Gantt/CPM satu lembar tetap tersedia lewat cakupan "RAB aktif". */
export function JadwalDoc(props: PanelProps) {
  const p = useProject();
  const [scope, setScope] = useUi<string>(SCHEDULE_SCOPE_KEY, SCHEDULE_SCOPE_DEFAULT);
  if (!p?.multiRab) return <JadwalSheetDoc {...props} />;
  const r = resolveScheduleScope(p, scope);
  return (
    <div className="pan" data-testid="jadwal-doc">
      <div className="ptool"><b>Jadwal &amp; Kurva S</b><div style={{ width: 300 }}><ScheduleScopeSelect p={p} value={scope} onChange={setScope} testId="jadwal-scope" /></div><span className="muted">{r.label}</span></div>
      <div style={{ flex: 1, minHeight: 0 }}>
        {r.error ? <Empty icon={ChartGantt} title="Cakupan jadwal tidak tersedia">{r.error}</Empty> : r.onlyActive ? <JadwalSheetDoc {...props} /> : <JadwalProyek p={p} buildingId={r.rootId} />}
      </div>
    </div>
  );
}

function JadwalSheetDoc(_: PanelProps) {
  const p = useProject();
  const c = useComputed();
  const sel = useSel();
  const [kurva, setKurva] = useUi("jadwal.kurva", true);
  const ref = usePersistScroll(`jadwal:${p?.id ?? "-"}`);
  const ver = useVersionedSummary(p);
  if (!p || !c) return null;
  const acts = activities(p, p.info.minggu);
  // Sama dengan analyzeSheet MultiKendali: tanggal mulai kosong = kalender bawaan (sah),
  // ISO = sah, selain itu tidak sah sehingga item tidak dianggap terjadwal.
  // Tanggal tersimpan pengguna hanya dibaca untuk validasi dan ditampilkan apa adanya.
  const rawStart = p.schedule?.calendar?.startDate;
  const calendarValid = scheduleCalendarValid(p);
  const coverage = scheduleCoverage(p, acts, c, calendarValid);
  const recon = scheduleReconciliation(p, { acts, c, calendarValid, status: ver.status === "ok" ? ver.summary : undefined });
  const sisaTidakTerjelaskan = recon.selisih - recon.coverage.unscheduledContract;
  const statusSumber = ver.status === "ok"
    ? "Status memakai ringkasan kanonis."
    : ver.status === "loading"
      ? "Ringkasan kanonis dimuat; sementara memakai summarize()."
      : `Ringkasan kanonis tidak tersedia (${ver.message}); sementara memakai summarize().`;
  if (!acts.length)
    return (
      <div className="pan">
        <Empty icon={ChartGantt} title="Proyek ini belum memiliki jadwal">
          RAB aktif: {coverage.unscheduledItems.length} pekerjaan belum terjadwal ({rp(coverage.unscheduled)} biaya langsung; {rp(coverage.unscheduledContract)} nilai RAB sebelum PPN). Basis biaya langsung seluruh item {rp(coverage.budget)} dan basis nilai RAB A seluruh item {rp(coverage.contract)}; jadwal bernilai {rp(recon.activityContract)} terhadap status A {rp(recon.status.a)} sehingga belum dapat dinyatakan setara.
          {!calendarValid && (<div className="notice bad" role="status">Tanggal mulai kalender jadwal tidak sah{rawStart ? ` (tersimpan: “${rawStart}”)` : ""}; tanggal tersimpan tidak diubah. Perbaiki tanggal mulai kalender itu sendiri — sampai sah, cakupan jadwal ditahan 0 dan nominal yang sama tidak dianggap setara.</div>)}
          {coverage.budget <= 0 && coverage.contract <= 0 && " Persentase cakupan tidak dihitung karena dasar pembagi tidak positif; itu bukan cakupan 0% yang setara."}
          {" "}Aktivitas dibuat dari bab/subbab daun pada RAB, lengkap dengan dependensi awal yang dapat Anda sunting di Planning &amp; CPM. Pekerjaan bebas tanpa bab dijadwalkan terpisah di bawah.
          <ScheduleDraftPanel p={p} testId="jadwal-buat-draf" />
        </Empty>
        <JadwalkanBebas p={p} />
      </div>
    );
  const N = p.info.durasi;
  const actId = activityOf(p, c, sel);
  const anc = new Set(sel ? [sel, ...ancestors(c, sel).map((a) => a.id)] : []);
  const curve = sCurve(p, p.info.minggu);
  const leaves = acts.filter((a) => !a.summary);
  const tot = leaves.reduce((s, a) => s + a.row.total, 0) || 1;
  const real = leaves.reduce((s, a) => s + a.row.total * a.prog, 0) / tot;
  const plan = curve[Math.min(N, p.info.minggu)] ?? 0;
  const H = acts.length * RH;
  const cpm=criticalPath(p); const index=new Map(acts.map((a,i)=>[a.id,i]));
  const leavesValid = leaves.filter((a) => Number.isFinite(a.start) && a.start >= 0 && Number.isFinite(a.end) && a.end > a.start);
  const validIds = new Set(leavesValid.map((a) => a.id));
  const leavesTidakSah = leaves.length - leavesValid.length;
  const nilaiValid = leavesValid.reduce((s, a) => s + a.row.total, 0);
  const nilaiTidakSah = leaves.reduce((s, a) => s + (validIds.has(a.id) ? 0 : a.row.total), 0);
  // Klaim "serentak 100%" hanya bila SEMUA daun sah, mulai sama, durasi 1 minggu,
  // berbobot, dan kurva rencana di minggu aktual memang mencapai 100%. Minggu acuan
  // 1-based sama dengan kontrol jadwal (M{start+1}), bukan selalu M1.
  const mingguSerentak = leavesValid.length > 1 ? Math.ceil(leavesValid[0].end) : null;
  const kurvaSerentak = mingguSerentak !== null && mingguSerentak <= N ? curve[mingguSerentak] : undefined;
  const seragamSatuMinggu =
    leavesValid.length > 1 &&
    leavesTidakSah === 0 &&
    nilaiValid > 0 &&
    leavesValid.every((a) => a.start === leavesValid[0].start && Math.abs(a.end - a.start - 1) < 1e-9);
  const serentak =
    seragamSatuMinggu &&
    typeof kurvaSerentak === "number" &&
    Number.isFinite(kurvaSerentak) &&
    kurvaSerentak >= 100 - 1e-6;
  return (
    <div className="pan">
      <div className="ptool">
        <span className="chip">Minggu ke-{p.info.minggu} dari {N}</span>
        <span className="chip">Rencana {fmt(plan, 1)}%</span>
        <span className={cls("chip", real < plan ? "warn" : "ok")}>
          Realisasi {fmt(real, 1)}% ({real - plan >= 0 ? "+" : ""}
          {fmt(real - plan, 1)})
        </span>
        <label className="chk">
          <input type="checkbox" checked={kurva} onChange={(e) => setKurva(e.target.checked)} /> Kurva S
        </label>
        <span className="grow" />
        <span className="chip err">{cpm.critical.length} jalur kritis</span><span className="muted">Kurva S linear per aktivitas</span>
      </div>
      <ScheduleUndoBar p={p} testId="jadwal-undo" />
      <div className="ptool" role="status">RAB aktif · biaya langsung terjadwal {rp(coverage.scheduled)} dari {rp(coverage.budget)} · cakupan {recon.persenCakupanLangsung !== null ? fmt(recon.persenCakupanLangsung, 1) : "—"}% · {coverage.unscheduledItems.length} pekerjaan belum terjadwal{!calendarValid ? " · kalender tidak sah — cakupan ditahan sampai tanggal mulai kalender diperbaiki" : ""}. Lihat Multi-RAB → Kendali untuk rincian lintas RAB.</div>
      {serentak && (
        <div className="notice" role="status" data-testid="jadwal-serentak">
          Semua {leavesValid.length} kegiatan berdurasi 1 minggu dan mulai M{leavesValid[0].start + 1}; kurva S rencana mencapai {fmt(kurvaSerentak ?? 0, 1)}% pada minggu ke-{mingguSerentak} (bobot RAB {rp(nilaiValid)}). Ini bawaan lag/durasi, bukan progres nyata; ubah durasi atau lag massal lewat pratinjau di Planning &amp; CPM sebelum menyimpulkan jadwal.
        </div>
      )}
      {seragamSatuMinggu && !serentak && (
        <div className="notice" role="status" data-testid="jadwal-serentak-tidak-tentu">
          Semua {leavesValid.length} kegiatan berdurasi 1 minggu dan mulai M{leavesValid[0].start + 1}, tetapi {typeof kurvaSerentak === "number" && Number.isFinite(kurvaSerentak)
            ? `kurva S pada minggu ke-${mingguSerentak} baru ${fmt(kurvaSerentak, 1)}%`
            : `kurva S pada minggu ke-${mingguSerentak ?? "—"} tidak dapat dihitung pada horizon ${N} minggu`}; kesimpulan 100% tidak ditampilkan. Periksa durasi proyek, data kegiatan, dan bobot RAB sebelum menyimpulkan jadwal.
        </div>
      )}
      {leavesTidakSah > 0 && nilaiTidakSah !== 0 && (
        <div className="notice" role="status" data-testid="jadwal-nilai-tidak-sah">
          {leavesTidakSah} kegiatan daun tidak sah (mulai/akhir tidak terhingga, mulai negatif, atau akhir ≤ mulai) dengan nilai RAB {rp(nilaiTidakSah)} tidak dihitung dalam kurva rencana. Kesimpulan “semua kegiatan serentak 100%” tidak ditampilkan sampai jadwalnya sah.
        </div>
      )}
      <details className="ptool" open={recon.perluPerhatian} data-testid="jadwal-rekonsiliasi">
        <summary>
          Rekonsiliasi jadwal ↔ status RAB: jadwal {rp(recon.activityContract)} vs status A {rp(recon.status.a)} · {recon.setara ? "setara" : recon.nominalSama ? "nominal sama, belum dapat dinyatakan setara" : `selisih ${rp(recon.selisih)}`} · PPN dan pembulatan terpisah
        </summary>
        <div className="muted small" style={{ margin: "4px 0" }}>
          Dokumen: RAB aktif {p.info.name || "(tanpa nama)"} · lingkup: {calendarValid
            ? `${recon.activityCount} kegiatan daun sah; ${recon.jumlahItemTerjadwal} dari ${recon.jumlahItem} item tercakup`
            : `${recon.activityCount} kegiatan daun sah menurut minggu relatif, tetapi ${recon.jumlahItemTerjadwal} dari ${recon.jumlahItem} item tercakup karena kalender tidak sah`}{recon.activityInvalid ? ` · ${recon.activityInvalid} kegiatan tidak sah` : ""} · kalender: {calendarValid ? (rawStart ? `sah (${rawStart})` : "bawaan — tanggal mulai kosong") : `tidak sah (tersimpan: “${rawStart ?? ""}”; tidak diubah)`} · basis nilai RAB sebelum PPN; biaya langsung/RAP terpisah.
          {` ${statusSumber}`}
        </div>
        <table className="tbl">
          <thead><tr><th>Dasar angka</th><th className="num">Nilai (Rp)</th><th>Catatan</th></tr></thead>
          <tbody>
            <tr><td>Status RAB A (sebelum PPN)</td><td className="num">{rp(recon.status.a)}</td><td>nilai kontrak seluruh item</td></tr>
            <tr><td>Jumlah nilai item RAB</td><td className="num">{rp(recon.coverage.contract)}</td><td>selisih status {rp(recon.selisihStatus)}</td></tr>
            <tr><td>Jadwal: nilai kegiatan daun sah</td><td className="num">{rp(recon.activityContract)}</td><td>{calendarValid ? `${recon.activityCount} kegiatan daun sah` : `${recon.activityCount} kegiatan daun sah menurut minggu relatif — bukan cakupan karena kalender tidak sah`}</td></tr>
            <tr><td>Nilai item tercakup jadwal</td><td className="num">{rp(recon.coverage.scheduledContract)}</td><td>selisih kegiatan {rp(recon.selisihKegiatan)}</td></tr>
            <tr><td>Cakupan jadwal (biaya langsung RAP)</td><td className="num">{recon.persenCakupanLangsung !== null ? `${fmt(recon.persenCakupanLangsung, 1)}%` : "—"}</td><td>terjadwal {rp(recon.coverage.scheduled)} dari {rp(recon.coverage.budget)} biaya langsung{recon.persenCakupanLangsung === null ? "; dasar pembagi tidak positif — persen tidak dihitung, bukan 0%" : ""}</td></tr>
            <tr><td>Cakupan jadwal (nilai RAB A)</td><td className="num">{recon.persenCakupanKontrak !== null ? `${fmt(recon.persenCakupanKontrak, 1)}%` : "—"}</td><td>terjadwal {rp(recon.coverage.scheduledContract)} dari {rp(recon.coverage.contract)} nilai RAB sebelum PPN{recon.persenCakupanKontrak === null ? "; dasar pembagi tidak positif — persen tidak dihitung, bukan 0%" : ""}</td></tr>
            <tr className="grand"><td>Selisih status − jadwal</td><td className="num">{rp(recon.selisih)}</td><td>{recon.setara ? "setara" : recon.nominalSama ? "nominal sama, tetapi validitas/cakupan/basis belum terpenuhi; lihat peringatan" : recon.terjelaskan ? "dijelaskan item belum terjadwal" : "tidak sepenuhnya dijelaskan"}</td></tr>
            <tr><td>Sisa setelah item belum terjadwal</td><td className="num">{rp(sisaTidakTerjelaskan)}</td><td>{!calendarValid ? "timbul karena cakupan digerbang kalender tidak sah (0 tercakup), sedangkan kegiatan daun tetap dijumlahkan menurut minggu relatif; lihat selisih kegiatan dan peringatan" : recon.terjelaskan ? "dijelaskan item belum tercakup" : Math.abs(sisaTidakTerjelaskan) <= 0.01 ? "0, tetapi ada selisih lain yang saling menutup; lihat peringatan" : "belum dijelaskan; periksa dokumen berbeda, kegiatan ganda, atau baris tak terpetakan"}</td></tr>
            <tr><td>Item belum tercakup jadwal</td><td className="num">{rp(recon.coverage.unscheduledContract)}</td><td>{recon.coverage.unscheduledItems.length} item</td></tr>
            <tr><td>Biaya langsung status (RAP)</td><td className="num">{rp(recon.status.rap)}</td><td>markup {rp(recon.markup)}</td></tr>
            <tr><td>Biaya langsung kegiatan</td><td className="num">{rp(recon.activityDirect)}</td><td>item tercakup {rp(recon.coverage.scheduled)}</td></tr>
            <tr><td>PPN status ({fmt(recon.status.ppnRate, 2)}%)</td><td className="num">{rp(recon.status.pajak)}</td><td>di luar nilai jadwal</td></tr>
            <tr><td>Nilai NONPPN status (X)</td><td className="num">{rp(recon.status.x)}</td><td>DPP {rp(recon.status.dpp)} · bukan nilai jadwal</td></tr>
            <tr><td>Total akhir status</td><td className="num">{rp(recon.status.totalAkhir)}</td><td>setelah PPN</td></tr>
            <tr><td>Pembulatan status</td><td className="num">{rp(recon.status.pembulatan)}</td><td>dibulatkan {rp(recon.status.bulat)}</td></tr>
            <tr><td>Status E setelah pembulatan</td><td className="num">{rp(recon.status.bulat)}</td><td>angka akhir yang biasa dikutip; bukan basis nilai jadwal</td></tr>
          </tbody>
        </table>
        {recon.warnings.map((w) => <div key={w} className={cls("notice", recon.perluPerhatian ? "bad" : undefined)} role="status">{w}</div>)}
      </details>
      {coverage.unscheduledItems.length > 0 && (
        <details className="ptool">
          <summary>{coverage.unscheduledItems.length} pekerjaan belum terjadwal · {rp(coverage.unscheduled)} biaya langsung</summary>
          <ul>{coverage.unscheduledItems.map((i) => <li key={i.itemId}>{i.name} — {rp(i.amount)} biaya langsung · {rp(i.contract)} nilai RAB ({i.reason})</li>)}</ul>
        </details>
      )}
      <JadwalkanBebas p={p} />
      <div className="gantt" ref={ref}>
        <div className="g-inner" style={{ width: LEFT + N * W }}>
          <div className="g-row g-head">
            <div className="g-left">
              <span className="w-no">WBS</span>
              <span className="w-nm">Aktivitas (dari struktur RAB)</span>
              <span className="w-n">Mulai</span>
              <span className="w-n">Durasi</span>
              <span className="w-n">Prog.</span>
            </div>
            <div className="g-weeks">
              {Array.from({ length: N }, (_x, i) => (
                <span key={i} style={{ width: W }} className={cls(i === p.info.minggu - 1 && "now")}>
                  {i + 1}
                </span>
              ))}
            </div>
          </div>
          <div className="g-body" style={{ height: H }}>
            {acts.map((a) => (
              <div key={a.id} className={cls("g-row", a.summary && "sum", a.id === actId && "sel", a.summary && anc.has(a.id) && "anc")} data-act={a.id} onClick={() => selectItem(a.id, true)} title={`${a.row.no} ${a.row.name} · minggu ${a.start + 1}–${a.end} · progres ${fmt(a.prog, 0)}% (rencana ${fmt(a.plan, 0)}%)`}>
                <div className="g-left">
                  <span className="w-no">{a.row.no}</span>
                  <span className="w-nm" style={{ paddingLeft: a.row.level * 10 }}>
                    {a.row.name}
                  </span>
                  <span className="w-n">M{a.start + 1}</span>
                  <span className="w-n">{a.end - a.start}</span>
                  <span className="w-n">{fmt(a.prog, 0)}%</span>
                </div>
                <div className="g-area" style={{ width: N * W }}>
                  {p.schedule?.baseline?.sched[a.id]&&<div className="g-baseline" style={{left:p.schedule.baseline.sched[a.id].start*W,width:p.schedule.baseline.sched[a.id].dur*W}}/>}
                  <div className={cls("g-bar", a.prog < a.plan - 0.5 && "late", cpm.nodes.get(a.id)?.critical&&"critical")} style={{ left: a.start * W, width: (a.end - a.start) * W }}>
                    <i style={{ width: `${a.prog}%` }} />
                  </div>
                </div>
              </div>
            ))}
            <svg className="g-deps" style={{left:LEFT}} width={N*W} height={H} viewBox={`0 0 ${N*W} ${H}`}>
              {(p.schedule?.dependencies??[]).map(d=>{const a=acts.find(x=>x.id===d.from),b=acts.find(x=>x.id===d.to);if(!a||!b)return null;const x1=(d.type==="SS"||d.type==="SF"?a.start:a.end)*W,x2=(d.type==="FF"||d.type==="SF"?b.end:b.start)*W,y1=(index.get(a.id)!+.5)*RH,y2=(index.get(b.id)!+.5)*RH;return <g key={d.id}><path d={`M ${x1} ${y1} C ${x1+10} ${y1}, ${x2-10} ${y2}, ${x2} ${y2}`}/><circle cx={x2} cy={y2} r="2"/></g>})}
            </svg>
            <div className="g-now" style={{ left: LEFT + p.info.minggu * W }} title={`Minggu berjalan: ${p.info.minggu}`} />
            {kurva && (
              <svg className="g-curve" style={{ left: LEFT }} width={N * W} height={H} viewBox={`0 0 ${N * W} ${H}`}>
                <polyline points={curve.map((v, t) => `${t * W},${H - (v / 100) * (H - 6) - 3}`).join(" ")} />
                <circle cx={p.info.minggu * W} cy={H - (real / 100) * (H - 6) - 3} r="4" />
                <text x={p.info.minggu * W + 7} y={H - (real / 100) * (H - 6)}>
                  realisasi {fmt(real, 1)}%
                </text>
                <text x={N * W - 4} y={12} textAnchor="end">
                  100%
                </text>
              </svg>
            )}
          </div>
        </div>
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
        <SimTag>PROGRES &amp; BIAYA AKTUAL CONTOH</SimTag>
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
