"use client";
import { useState, useSyncExternalStore } from "react";
import { CalendarDays, Camera, Coins, Plus, RefreshCw, Trash2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { activities, compute, progressSnapshotAt, withProgressAt, type Row } from "@/domain/compute";
import { canonicalTotalsForRevision } from "@/domain/catalogProject";
import { activityResources, calendarOf, cashFlow, criticalPath, cumulativeOpname, earnedValue, fmtDate, makeTerm, resourceHistogram, suggestedDurationWeeks, weekDate, workdaysBetween } from "@/domain/integration";
import type { Dependency, DepType, Project } from "@/domain/types";
import { snapshotTermBasis } from "@/domain/revisionGuard";
import { mutate, revisionBlockStore, setProgress, useComputed, useProject } from "@/state/project";
import { selectItem, useSel, useUi } from "@/state/ui";
import { toast } from "@/state/app";
import { Empty, type PanelProps } from "./common";
import { checkCost, checkCrew, checkDuration, checkLag, checkProgressPct, checkStartWeek, checkWeek, cyclicDependencyIds, dependencyCycle, horizonOf, indexStatus } from "./controlValidation";
import { NumInput, TextInput } from "./estimasi";

const uid=(p:string)=>`${p}-${Date.now().toString(36)}-${Math.floor(Math.random()*999)}`;
const schedule=(p:Project,patch:object)=>({...p,schedule:{...(p.schedule??{}),...patch}});
const commercial=(p:Project,patch:object)=>({...p,commercial:{...(p.commercial??{}),...patch}});

export interface ScheduleDraftOptions {
  /** Durasi seragam (minggu). Kosong = otomatis √jumlah item dibatasi 1–6 (perilaku lama). */
  durasi?: number | null;
  /** Jarak mulai terhadap akhir kegiatan sebelumnya. Bawaan −1 = tumpang tindih 1 minggu (perilaku lama). */
  lag?: number;
  /** Tulis ulang kegiatan yang sudah punya jadwal. Bawaan false = data lama dipertahankan. */
  timpa?: boolean;
  /** Tambah dependensi FS antar kegiatan baru. Bawaan false = tidak memaksakan sekuens tanpa persetujuan pengguna. */
  dependensi?: boolean;
}

export interface ScheduleDraftRow {
  id: string;
  no: string;
  name: string;
  start: number;
  dur: number;
  lama: { start: number; dur: number } | null;
  /** Baris lama dipertahankan apa adanya (tidak akan ditulis). */
  preserved: boolean;
  items: number;
  nilai: number;
}

export interface ScheduleDraft {
  rows: ScheduleDraftRow[];
  lag: number;
  durasi: number | null;
  timpa: boolean;
  dependensi: boolean;
  /** Dependensi FS baru yang akan ditambahkan bila `dependensi` dicentang. */
  dependensiBaru: number;
  horizon: number;
  errors: string[];
  warnings: string[];
  /** Minggu saat kurva rencana mencapai 100% (1-based, sama dengan label M{start+1}), null bila tak dapat dihitung. */
  kurvaPenuhMinggu: number | null;
  jumlahBaru: number;
  jumlahAda: number;
  nilaiBaru: number;
}

interface FsDependencySuggestion {
  added: { from: string; to: string }[];
  /** Pasangan yang tidak ditambahkan karena membentuk siklus. */
  blocked: number;
}

/**
 * Usulan dependensi FS berurutan antar baris draf yang akan ditulis. Kandidat
 * yang sudah ada atau yang membentuk siklus (langsung/transitif, termasuk
 * usulan sebelumnya) ditolak, sama seperti jalur tambah dependensi manual.
 */
function suggestFsDependencies(rows: readonly ScheduleDraftRow[], existing: readonly Dependency[]): FsDependencySuggestion {
  const all: Dependency[] = [...existing];
  const added: { from: string; to: string }[] = [];
  let blocked = 0;
  let prev: ScheduleDraftRow | null = null;
  for (const r of rows) {
    if (r.preserved) { prev = null; continue; }
    if (prev) {
      const from = prev.id;
      const sudah = all.some((d) => d.from === from && d.to === r.id);
      if (!sudah) {
        if (dependencyCycle(all, from, r.id)) blocked++;
        else {
          all.push({ id: `usul:${from}>${r.id}`, from, to: r.id, type: "FS", lag: 0 });
          added.push({ from, to: r.id });
        }
      }
    }
    prev = r;
  }
  return { added, blocked };
}

/**
 * Pratinjau jadwal dari WBS TANPA menulis apa pun. Bawaan sengaja sama dengan
 * perilaku lama: durasi otomatis √jumlah item (1–6 minggu) dan lag −1 minggu,
 * sehingga kegiatan berdurasi 1 minggu dapat semuanya mulai pada minggu yang
 * sama dan kurva rencana langsung penuh pada minggu berakhirnya kegiatan itu
 * (minggu 1 hanya bila mulainya minggu 1). Pratinjau menampilkan akibat itu;
 * pengguna yang memutuskan.
 */
export function draftSchedule(p: Project, opts: ScheduleDraftOptions = {}): ScheduleDraft {
  const c = compute(p);
  const groups = c.rows.filter((r) => r.type === "group");
  const leaves = groups.filter((g) => !groups.some((x) => x.parent === g.id));
  const lag = typeof opts.lag === "number" && Number.isFinite(opts.lag) ? opts.lag : -1;
  const durasi = typeof opts.durasi === "number" && Number.isFinite(opts.durasi) ? opts.durasi : null;
  const timpa = opts.timpa === true;
  const dependensi = opts.dependensi === true;
  const rows: ScheduleDraftRow[] = [];
  let cursor = 0;
  for (const g of leaves) {
    const lama = p.sched[g.id] ? { start: p.sched[g.id].start, dur: p.sched[g.id].dur } : null;
    const preserved = !!lama && !timpa;
    const dur = preserved ? lama!.dur : (durasi ?? Math.max(1, Math.min(6, Math.ceil(Math.sqrt(Math.max(1, g.nItems))))));
    const start = preserved ? lama!.start : rows.length ? cursor + lag : 0;
    rows.push({ id: g.id, no: g.no, name: g.name, start, dur, lama, preserved, items: g.nItems, nilai: g.total });
    if (Number.isFinite(start) && Number.isFinite(dur)) cursor = Math.max(cursor, start + dur);
  }
  let horizonNum = Number.isFinite(p.info.durasi) ? p.info.durasi : 0;
  for (const r of rows) if (Number.isFinite(r.start) && Number.isFinite(r.dur)) horizonNum = Math.max(horizonNum, r.start + r.dur);
  for (const s of Object.values(p.sched)) {
    if (Number.isFinite(s.start) && Number.isFinite(s.dur)) horizonNum = Math.max(horizonNum, s.start + s.dur);
  }
  const horizon = Math.max(0, Math.ceil(horizonNum));
  const errors: string[] = [];
  const warnings: string[] = [];
  const gl = checkLag(lag, horizon);
  if (!gl.ok) errors.push(gl.message ?? "Lag tidak sah");
  for (const r of rows) {
    const gs = checkStartWeek(r.start);
    const gd = checkDuration(r.dur);
    const msg = !gs.ok ? gs.message : !gd.ok ? gd.message : null;
    if (msg) (r.preserved ? warnings : errors).push(`${r.no} ${r.name}: ${msg}`);
  }
  const tertulis = rows.filter((r) => !r.preserved);
  if (rows.length && !tertulis.length) warnings.push("Semua kegiatan sudah memiliki jadwal. Centang “timpa” hanya bila memang ingin mengganti data lama.");
  // Basis kurva S yang sama dengan panel Jadwal: aktivitas daun saat ini, lalu baris
  // draf diterapkan/ditimpa dan item yang akan tersembunyi di bawah bab yang baru
  // dijadwalkan dibuang. kurvaPenuhMinggu adalah nomor minggu 1-based (sama dengan
  // label M{start+1} dan sumbu minggu kurva S), bukan asumsi minggu 1. Akhir tiap
  // segmen dihitung start + dur apa adanya agar durasi pecahan (mis. 4 × 0,5
  // minggu berakhir 2,0) tidak dilaporkan seminggu lebih lambat.
  const tertulisIds = new Set(tertulis.map((r) => r.id));
  const segmen = new Map<string, { start: number; dur: number; nilai: number }>();
  for (const a of activities(p, 0)) {
    if (a.summary || tertulisIds.has(a.id)) continue;
    let par = a.row.parent;
    let tersembunyi = false;
    while (par) {
      if (tertulisIds.has(par)) { tersembunyi = a.row.type === "item"; break; }
      par = c.byId.get(par)?.parent ?? null;
    }
    if (!tersembunyi) segmen.set(a.id, { start: a.start, dur: a.end - a.start, nilai: a.row.total });
  }
  for (const r of rows) segmen.set(r.id, { start: r.start, dur: r.dur, nilai: r.nilai });
  let kurvaPenuhMinggu: number | null = null;
  let totalBerbobot = 0;
  let akhirBerbobot = 0;
  let dapatDitentukan = true;
  for (const s of segmen.values()) {
    if (!Number.isFinite(s.start) || !Number.isFinite(s.dur)) { dapatDitentukan = false; continue; }
    totalBerbobot += s.nilai;
    if (s.nilai < 0) dapatDitentukan = false;
    if (s.nilai !== 0) akhirBerbobot = Math.max(akhirBerbobot, s.start + s.dur);
  }
  if (dapatDitentukan && totalBerbobot > 0 && akhirBerbobot > 0) kurvaPenuhMinggu = Math.ceil(akhirBerbobot);
  const seragamSatuMinggu =
    rows.length > 0 &&
    rows.every((r) => r.dur === 1 && Number.isFinite(r.start) && r.start >= 0) &&
    new Set(rows.map((r) => r.start)).size === 1;
  if (seragamSatuMinggu && kurvaPenuhMinggu !== null) {
    const mulai = (rows[0]?.start ?? 0) + 1;
    warnings.push(`Semua ${rows.length} baris draf berdurasi 1 minggu dan mulai M${mulai}; kurva rencana seluruh proyek mencapai 100% pada minggu ke-${kurvaPenuhMinggu}. Ini akibat lag/durasi atau jadwal lama yang dipertahankan, bukan progres nyata.`);
  } else if (kurvaPenuhMinggu !== null && kurvaPenuhMinggu <= 1 && !warnings.length) {
    warnings.push(`Kurva rencana mencapai 100% pada minggu ke-${kurvaPenuhMinggu}; periksa durasi dan lag sebelum menerapkan.`);
  }
  // Dependensi FS hanya dihitung sebagai usulan; tidak pernah ditambahkan tanpa
  // persetujuan, dan usulan yang membentuk siklus dengan dependensi lama/baru
  // ditahan agar invariant PlanningDoc (tanpa siklus) tetap terjaga.
  let dependensiBaru = 0;
  if (dependensi) {
    const usul = suggestFsDependencies(rows, p.schedule?.dependencies ?? []);
    dependensiBaru = usul.added.length;
    if (usul.blocked > 0) {
      warnings.push(`${usul.blocked} dependensi FS tidak akan ditambahkan karena membentuk siklus dengan dependensi yang ada. Hapus salah satu dependensi siklus lebih dulu.`);
    }
  }
  return {
    rows, lag, durasi, timpa, dependensi, dependensiBaru, horizon, errors, warnings, kurvaPenuhMinggu,
    jumlahBaru: tertulis.length,
    jumlahAda: rows.length - tertulis.length,
    nilaiBaru: tertulis.reduce((s, r) => s + r.nilai, 0),
  };
}

/**
 * Terapkan jadwal dari WBS. Hanya menulis kegiatan baru (atau yang dicentang
 * “timpa”), mempertahankan kegiatan/dependensi/kalender lama, dan menambah
 * dependensi hanya bila diminta (`dependensi`), tanpa menghapus yang sudah ada.
 * Nilai tidak sah tidak pernah ditulis.
 */
export function createSchedule(p: Project, opts: ScheduleDraftOptions = {}): Project {
  const draft = draftSchedule(p, opts);
  if (draft.errors.length) return p;
  const tertulis = draft.rows.filter((r) => !r.preserved);
  if (!tertulis.length) return p;
  const sched: Project["sched"] = { ...p.sched };
  for (const r of tertulis) sched[r.id] = { start: r.start, dur: r.dur };
  const deps: Dependency[] = [...(p.schedule?.dependencies ?? [])];
  if (draft.dependensi) {
    // Hanya dependensi yang tidak membentuk siklus; sama dengan hitungan draf.
    for (const d of suggestFsDependencies(draft.rows, deps).added) {
      deps.push({ id: uid("DEP"), from: d.from, to: d.to, type: "FS" as DepType, lag: draft.lag });
    }
  }
  const akhir = Object.values(sched).reduce((m, s) => (Number.isFinite(s.start) && Number.isFinite(s.dur) ? Math.max(m, s.start + s.dur) : m), 0);
  const durasiLama = Number.isFinite(p.info.durasi) ? p.info.durasi : 0;
  return {
    ...p,
    sched,
    info: { ...p.info, durasi: Math.max(durasiLama, akhir) },
    schedule: {
      ...(p.schedule ?? {}),
      dependencies: deps,
      calendar: p.schedule?.calendar ?? { startDate: "2026-08-03", workdays: [1, 2, 3, 4, 5, 6], holidays: [] },
    },
  };
}

/** Kunci ringkas jadwal (termasuk id proyek) untuk memastikan undo satu langkah tidak menimpa edit sesudahnya atau proyek lain. */
const jadwalKey = (p: Project): string => JSON.stringify({
  id: p.id,
  s: Object.entries(p.sched).sort(([a], [b]) => a.localeCompare(b)).map(([id, s]) => [id, s.start, s.dur]),
  d: (p.schedule?.dependencies ?? []).map((d) => `${d.from}>${d.to}:${d.type}:${d.lag}`).sort(),
  cal: p.schedule?.calendar ?? null,
  crew: p.schedule?.crew ?? null,
  baseline: p.schedule?.baseline ?? null,
  dur: p.info.durasi,
});

interface ScheduleUndo {
  sched: Project["sched"];
  schedule: Project["schedule"];
  durasi: number;
  afterKey: string;
}

/**
 * Undo satu langkah disimpan di tingkat modul, per id proyek, bukan di state
 * komponen: setelah jadwal pertama diterapkan dari empty-state, panel draf
 * langsung unmount (aktivitas menjadi ada) sehingga state lokal akan hilang dan
 * tombol batal tidak pernah tersedia. Entri tetap divalidasi dengan afterKey
 * (seluruh isi jadwal + id proyek), jadi undo tidak pernah menimpa edit
 * sesudahnya atau proyek lain.
 */
const undoStore = new Map<string, ScheduleUndo>();
const undoListeners = new Set<() => void>();
function subscribeUndo(listener: () => void): () => void {
  undoListeners.add(listener);
  return () => { undoListeners.delete(listener); };
}
function readUndo(projectId: string): ScheduleUndo | null {
  return undoStore.get(projectId) ?? null;
}
function writeUndo(projectId: string, undo: ScheduleUndo | null): void {
  if (undo) undoStore.set(projectId, undo);
  else undoStore.delete(projectId);
  for (const listener of [...undoListeners]) listener();
}

function useScheduleUndo(p: Project) {
  const undo = useSyncExternalStore(subscribeUndo, () => readUndo(p.id), () => readUndo(p.id));
  const undoValid = !!undo && jadwalKey(p) === undo.afterKey;
  const batalkan = () => {
    if (!undo || !undoValid) return;
    const u = undo;
    const ok = mutate("Batalkan pembuatan jadwal", (pp) => ({ ...pp, sched: u.sched, schedule: u.schedule, info: { ...pp.info, durasi: u.durasi } }));
    if (ok) writeUndo(p.id, null);
    else toast(revisionBlockStore.get().reason ?? "Pembatalan ditahan — jadwal tidak diubah");
  };
  return { undo, undoValid, batalkan };
}

/**
 * Tombol batal yang tetap tampil di dokumen jadwal setelah panel draf unmount.
 * Tidak menampilkan apa pun bila tidak ada penerapan yang dapat dibatalkan.
 */
export function ScheduleUndoBar({ p, testId = "jadwal-undo" }: { p: Project; testId?: string }) {
  const { undo, undoValid, batalkan } = useScheduleUndo(p);
  if (!undo) return null;
  return (
    <div className="notice" role="status" data-testid={testId} style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span>Pembuatan jadwal dari WBS dapat dibatalkan satu langkah.</span>
      <button className="btn sm" type="button" disabled={!undoValid} onClick={batalkan} title={undoValid ? "Kembalikan jadwal ke keadaan sebelum penerapan" : "Jadwal berubah setelah penerapan; undo satu langkah tidak lagi aman"}>
        Batalkan pembuatan jadwal
      </button>
      {!undoValid && <span className="muted small">Undo tidak tersedia karena jadwal sudah berubah lagi.</span>}
    </div>
  );
}

/**
 * Pratinjau + edit massal durasi/lag sebelum membuat jadwal, dengan validasi dan
 * undo satu langkah. Tidak mengarang nilai: durasi kosong = rumus bawaan, dan
 * kegiatan yang sudah ada dipertahankan kecuali pengguna mencentang “timpa”.
 */
export function ScheduleDraftPanel({ p, testId = "jadwal-draf" }: { p: Project; testId?: string }) {
  const c = useComputed();
  const [durasi, setDurasi] = useState("");
  const [lag, setLag] = useState("-1");
  const [timpa, setTimpa] = useState(false);
  const [dependensi, setDependensi] = useState(false);
  const { undo, undoValid, batalkan } = useScheduleUndo(p);
  if (!c) return null;
  const durasiNum = durasi.trim() === "" ? null : Number(durasi);
  const lagNum = lag.trim() === "" ? -1 : Number(lag);
  const durasiSalah = durasi.trim() !== "" && !(typeof durasiNum === "number" && Number.isFinite(durasiNum) && durasiNum > 0);
  const lagSalah = !Number.isFinite(lagNum);
  const draft = draftSchedule(p, {
    durasi: durasiSalah ? null : durasiNum,
    lag: lagSalah ? -1 : lagNum,
    timpa,
    dependensi,
  });
  const terapkan = () => {
    if (durasiSalah || lagSalah || draft.errors.length || draft.jumlahBaru === 0) return;
    const after = createSchedule(p, { durasi: durasiNum, lag: lagNum, timpa, dependensi });
    if (after === p) return;
    const applied = mutate("Buat jadwal dari WBS", (pp) => createSchedule(pp, { durasi: durasiNum, lag: lagNum, timpa, dependensi }));
    if (applied) writeUndo(p.id, { sched: p.sched, schedule: p.schedule, durasi: p.info.durasi, afterKey: jadwalKey(after) });
    else toast(revisionBlockStore.get().reason ?? "Jadwal tidak diterapkan — tidak ada perubahan tersimpan");
  };
  const tampil = draft.rows.slice(0, 30);
  return (
    <div className="pan-body pad" data-testid={testId} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div className="notice">
        <b>Pratinjau jadwal dari WBS</b> — {draft.rows.length} bab daun, {draft.jumlahBaru} kegiatan akan dibuat
        {draft.jumlahBaru ? ` (nilai RAB ${rp(draft.nilaiBaru)})` : ""}
        {draft.jumlahAda ? `, ${draft.jumlahAda} kegiatan lama dipertahankan` : ""}. Durasi dan lag dapat diubah massal sebelum diterapkan.
      </div>
      <div className="addbar wrap">
        <label>Durasi seragam (minggu) <input className="ni num" type="number" min={0.25} step={0.25} value={durasi} placeholder="otomatis" aria-label="Durasi seragam kegiatan" onChange={(e) => setDurasi(e.target.value)} /></label>
        <label>Lag antar kegiatan (minggu) <input className="ni num" type="number" step={0.25} value={lag} aria-label="Lag antar kegiatan" onChange={(e) => setLag(e.target.value)} /></label>
        <label className="chk"><input type="checkbox" checked={timpa} onChange={(e) => setTimpa(e.target.checked)} /> Timpa kegiatan yang sudah ada</label>
        <label className="chk"><input type="checkbox" checked={dependensi} onChange={(e) => setDependensi(e.target.checked)} /> Tambah dependensi FS antar kegiatan</label>
      </div>
      <div className="muted small">
        Durasi kosong = otomatis √jumlah item dibatasi 1–6 minggu (bawaan lama). Lag −1 = tumpang tindih satu minggu (bawaan lama), 0 = berurutan.
        {" "}Tanpa centang dependensi, kegiatan tidak dipaksa berurutan; dependensi hanya ditambahkan bila Anda menyetujuinya.
      </div>
      {durasiSalah && <div className="notice bad" role="alert">Durasi seragam harus angka lebih dari 0. Nilai tidak diubah.</div>}
      {lagSalah && <div className="notice bad" role="alert">Lag harus angka yang valid. Nilai tidak diubah.</div>}
      {draft.errors.map((m) => <div key={m} className="notice bad" role="alert">{m}</div>)}
      {draft.warnings.map((m) => <div key={m} className="notice" role="status">{m}</div>)}
      {draft.rows.length > 0 && (
        <table className="tbl hover">
          <thead><tr><th>WBS</th><th>Kegiatan</th><th className="num">Item</th><th className="num">Nilai RAB</th><th>Status</th><th className="num">Mulai</th><th className="num">Durasi</th></tr></thead>
          <tbody>
            {tampil.map((r) => (
              <tr key={r.id}>
                <td className="code">{r.no}</td>
                <td>{r.name || "(tanpa uraian)"}</td>
                <td className="num">{r.items}</td>
                <td className="num">{rp(r.nilai)}</td>
                <td>{r.preserved ? <span className="chip">dipertahankan</span> : r.lama ? <span className="chip warn">ditimpa</span> : <span className="chip ok">baru</span>}</td>
                <td className="num">M{r.start + 1}</td>
                <td className="num">{fmt(r.dur, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {draft.rows.length > tampil.length && <div className="muted small">Menampilkan {tampil.length} dari {draft.rows.length} kegiatan.</div>}
      <div className="addbar wrap">
        <button className="btn primary" type="button" disabled={durasiSalah || lagSalah || draft.errors.length > 0 || draft.jumlahBaru === 0} onClick={terapkan}>
          Buat jadwal dari WBS ({draft.jumlahBaru} kegiatan)
        </button>
        {undo && (
          <button className="btn" type="button" disabled={!undoValid} onClick={batalkan} title={undoValid ? "Kembalikan jadwal ke keadaan sebelum penerapan" : "Jadwal berubah setelah penerapan; undo satu langkah tidak lagi aman"}>
            Batalkan pembuatan jadwal
          </button>
        )}
        {undo && !undoValid && <span className="muted small">Undo tidak tersedia karena jadwal sudah berubah lagi.</span>}
        <span className="muted small">Kurva rencana penuh pada minggu ke-{draft.kurvaPenuhMinggu === null ? "—" : draft.kurvaPenuhMinggu}{draft.kurvaPenuhMinggu === null && draft.rows.length ? " (tidak dapat ditentukan dari nilai/jadwal saat ini)" : draft.kurvaPenuhMinggu !== null && draft.kurvaPenuhMinggu > draft.horizon ? ` (melebihi horizon ${draft.horizon} minggu; durasi proyek diperluas saat diterapkan)` : ""} · dependensi FS baru: {draft.dependensi ? draft.dependensiBaru : "tidak ditambahkan"}</span>
      </div>
    </div>
  );
}

export function PlanningDoc(_:PanelProps){
  const p=useProject(),c=useComputed(),sel=useSel();
  const [tab,setTab]=useUi("planning.tab","aktivitas");
  const [from,setFrom]=useState(""),[to,setTo]=useState(""),[type,setType]=useState<DepType>("FS"),[lag,setLag]=useState(0);
  if(!p||!c)return null;
  const acts=activities(p), leaves=acts.filter(a=>!a.summary), cpm=criticalPath(p), cal=calendarOf(p), hist=resourceHistogram(p);
  if(!leaves.length)return <div className="pan"><Empty icon={CalendarDays} title="Jadwal dibuat langsung dari WBS RAB">Aktivitas memakai bab/subbab daun, lalu Anda dapat mengubah durasi, regu, kalender, dan dependensi.<ScheduleDraftPanel p={p} testId="planning-jadwal-draf" /></Empty></div>;
  const deps=p.schedule?.dependencies??[];
  const horizon=horizonOf(p.info.durasi, leaves.map(a=>a.end));
  const cyclic=cyclicDependencyIds(deps);
  const actLabel=(id:string)=>{const r=c.byId.get(id);return r?`${r.no} ${r.name}`:id;};
  const cycleText=(ids:string[])=>ids.map(actLabel).join(" → ");
  const applyCpm=()=>mutate("Hitung ulang jadwal CPM",pp=>({...pp,sched:Object.fromEntries(Object.entries(pp.sched).map(([id,s])=>[id,cpm.nodes.has(id)?{...s,start:cpm.nodes.get(id)!.es}:s]))}));
  return <div className="pan">
    <ScheduleUndoBar p={p} testId="planning-jadwal-undo" />
    <div className="ptool wrap"><div className="seg">{[["aktivitas","Aktivitas & CPM"],["dependensi",`Dependensi (${deps.length})`],["kalender","Kalender"],["sumber","Sumber daya"]].map(([k,t])=><button key={k} className={cls(tab===k&&"on")} onClick={()=>setTab(k)}>{t}</button>)}</div>
      <span className="chip err">{cpm.critical.length} kritis</span><span className="chip">Selesai minggu {fmt(cpm.finish,1)}</span>{p.schedule?.baseline&&<span className="chip">Baseline {new Date(p.schedule.baseline.createdAt).toLocaleDateString("id-ID")}</span>}
      <span className="grow"/><button className="btn sm" onClick={()=>mutate("Simpan baseline",pp=>schedule(pp,{baseline:{createdAt:Date.now(),total:compute(pp).total,sched:structuredClone(pp.sched),prog:progressSnapshotAt(pp)}}))}><Camera/> Baseline</button>
      <button className="btn sm primary" onClick={applyCpm}><RefreshCw/> Hitung CPM</button></div>
    {cpm.errors.map(x=><div key={x} className="notice bad">{x}</div>)}
    {cyclic.length>0&&<div className="notice bad">Ada {cyclic.length} dependensi dalam siklus. <button className="btn sm" onClick={()=>mutate("Hapus dependensi siklus",pp=>schedule(pp,{dependencies:(pp.schedule?.dependencies??[]).filter(x=>!cyclic.includes(x.id))}))}>Hapus dependensi siklus</button></div>}
    {tab==="aktivitas"?<div className="pan-body"><table className="tbl hover"><thead><tr><th>WBS</th><th>Aktivitas</th><th>Mulai</th><th>Selesai</th><th className="num">Start mg</th><th className="num">Durasi</th><th className="num">Hari kerja</th><th className="num">Regu</th><th className="num">OH</th><th className="num">Saran durasi</th><th className="num">Float</th><th>Jalur</th><th className="num">Δ baseline</th></tr></thead><tbody>
      {leaves.map(a=>{const n=cpm.nodes.get(a.id),res=activityResources(p,c,a.id),crew=p.schedule?.crew?.[a.id]??8,base=p.schedule?.baseline?.sched[a.id];
      return <tr key={a.id} className={cls(a.id===sel&&"sel",n?.critical&&"critical-row")} onClick={()=>selectItem(a.id,true)}><td className="code">{a.row.no}</td><td>{a.row.name}</td><td>{fmtDate(weekDate(p,a.start))}</td><td>{fmtDate(weekDate(p,a.end,true))}</td>
      <td><NumInput value={a.start} onCommit={v=>{const g=checkStartWeek(v);if(!g.ok)return toast(g.message??"Nilai tidak sah");mutate("Ubah mulai aktivitas",pp=>({...pp,sched:{...pp.sched,[a.id]:{...pp.sched[a.id],start:v}}}),a.id);}}/></td>
      <td><NumInput value={a.end-a.start} onCommit={v=>{const g=checkDuration(v);if(!g.ok)return toast(g.message??"Nilai tidak sah");mutate("Ubah durasi aktivitas",pp=>({...pp,sched:{...pp.sched,[a.id]:{...pp.sched[a.id],dur:v}}}),a.id);}}/></td>
      <td className="num">{workdaysBetween(p,a.start,a.end)}</td><td><NumInput value={crew} onCommit={v=>{const g=checkCrew(v);if(!g.ok)return toast(g.message??"Nilai tidak sah");mutate("Ubah regu",pp=>schedule(pp,{crew:{...(pp.schedule?.crew??{}),[a.id]:v}}),a.id);}}/></td>
      <td className="num">{fmt(res.laborOH,0)}</td><td className="num">{suggestedDurationWeeks(p,c,a.id,crew)?fmt(suggestedDurationWeeks(p,c,a.id,crew)!,2):"—"}</td><td className="num">{n?fmt(n.float,1):"—"}</td><td>{n?.critical?<span className="chip err">kritis</span>:""}</td><td className="num">{base?fmt(a.start-base.start,1):"—"}</td></tr>})}
    </tbody></table>
      <details style={{ marginTop: 8 }} data-testid="planning-jadwal-draf-aktif">
        <summary className="muted small">Pratinjau / edit massal durasi &amp; lag jadwal dari WBS</summary>
        <ScheduleDraftPanel p={p} testId="planning-jadwal-draf-isi" />
      </details>
    </div>
    :tab==="dependensi"?<div className="pan-body pad">
      <div className="addbar wrap"><select value={from||leaves[0]?.id} onChange={e=>setFrom(e.target.value)}>{leaves.map(a=><option key={a.id} value={a.id}>{a.row.no} {a.row.name}</option>)}</select><span>→</span>
      <select value={to||leaves[1]?.id} onChange={e=>setTo(e.target.value)}>{leaves.map(a=><option key={a.id} value={a.id}>{a.row.no} {a.row.name}</option>)}</select>
      <select value={type} onChange={e=>setType(e.target.value as DepType)}>{["FS","SS","FF","SF"].map(x=><option key={x}>{x}</option>)}</select><label>Lag <input type="number" step=".25" value={lag} onChange={e=>setLag(Number(e.target.value))} style={{width:64}}/></label>
      <button className="btn primary sm" onClick={()=>{const a=from||leaves[0]?.id,b=to||leaves[1]?.id;if(!a||!b||a===b)return toast("Pilih dua aktivitas berbeda");const gl=checkLag(lag,horizon);if(!gl.ok)return toast(gl.message??"Lag tidak sah");if(deps.some(d=>d.from===a&&d.to===b&&d.type===type))return toast("Dependensi sudah ada");const cyc=dependencyCycle(deps,a,b);if(cyc)return toast(`Dependensi tidak ditambahkan: membentuk siklus ${cycleText(cyc)}. Hapus salah satu dependensi siklus dulu.`);mutate("Tambah dependensi",pp=>schedule(pp,{dependencies:[...(pp.schedule?.dependencies??[]),{id:uid("DEP"),from:a,to:b,type,lag}]}));}}><Plus/> Dependensi</button></div>
      <table className="tbl"><thead><tr><th>Dari</th><th>Jenis</th><th>Ke</th><th className="num">Lag minggu</th><th/></tr></thead><tbody>{deps.map(d=><tr key={d.id}><td>{c.byId.get(d.from)?.no} {c.byId.get(d.from)?.name}</td><td><b>{d.type}</b></td><td>{c.byId.get(d.to)?.no} {c.byId.get(d.to)?.name}</td><td><NumInput value={d.lag} onCommit={v=>{const g=checkLag(v,horizon);if(!g.ok)return toast(g.message??"Lag tidak sah");mutate("Ubah lag",pp=>schedule(pp,{dependencies:(pp.schedule?.dependencies??[]).map(x=>x.id===d.id?{...x,lag:v}:x)}));}}/></td><td><button className="xbtn" onClick={()=>mutate("Hapus dependensi",pp=>schedule(pp,{dependencies:(pp.schedule?.dependencies??[]).filter(x=>x.id!==d.id)}))}><Trash2/></button></td></tr>)}</tbody></table>
      {!deps.length&&<div className="notice">Belum ada dependensi. Jadwal manual tetap dapat dipakai; CPM akan aktif setelah hubungan ditambahkan.</div>}
    </div>
    :tab==="kalender"?<div className="pan-body pad">
      <div className="frm wide"><label>Tanggal mulai proyek</label><input type="date" value={cal.startDate} onChange={e=>mutate("Ubah kalender",pp=>schedule(pp,{calendar:{...cal,startDate:e.target.value}}))}/>
      <label>Hari kerja</label><div className="seg">{["Min","Sen","Sel","Rab","Kam","Jum","Sab"].map((d,i)=><button key={d} className={cls(cal.workdays.includes(i)&&"on")} onClick={()=>mutate("Ubah hari kerja",pp=>schedule(pp,{calendar:{...cal,workdays:cal.workdays.includes(i)?cal.workdays.filter(x=>x!==i):[...cal.workdays,i].sort()}}))}>{d}</button>)}</div>
      <label>Hari libur</label><textarea defaultValue={cal.holidays.join("\n")} rows={6} placeholder="Satu tanggal per baris: 2026-08-17" onBlur={e=>mutate("Ubah hari libur",pp=>schedule(pp,{calendar:{...cal,holidays:e.target.value.split(/\s+/).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x))}}))}/></div>
      <div className="notice">Durasi disimpan dalam minggu proyek. Kalender menentukan tanggal tampil, hari kerja aktual, dan saran durasi teknis; CPM tidak mengubah tanggal manual sampai tombol Hitung CPM ditekan.</div>
      <div className="kpi-grid">{leaves.slice(0,8).map(a=><div key={a.id}><span>{a.row.no} {a.row.name}</span><b>{fmtDate(weekDate(p,a.start))} – {fmtDate(weekDate(p,a.end,true))}</b></div>)}</div>
    </div>
    :<div className="pan-body pad"><div className="sub-h">Histogram tenaga kerja dan biaya rencana</div>
      <div className="histogram">{hist.map(w=>{const max=Math.max(1,...hist.map(x=>x.crew));return <div key={w.week} title={`Minggu ${w.week+1}: ${fmt(w.crew,1)} orang · ${fmt(w.laborOH,0)} OH · Rp ${rp(w.plannedCost)}`}><i style={{height:`${Math.max(2,w.crew/max*100)}%`}}/><span>{w.week+1}</span></div>})}</div>
      <table className="tbl"><thead><tr><th>Minggu</th><th>Tanggal</th><th className="num">OH</th><th className="num">Regu rata-rata</th><th className="num">Biaya langsung rencana</th><th className="num">Nilai RAB rencana</th></tr></thead><tbody>{hist.map(w=><tr key={w.week}><td>{w.week+1}</td><td>{fmtDate(weekDate(p,w.week))}</td><td className="num">{fmt(w.laborOH,0)}</td><td className="num">{fmt(w.crew,1)}</td><td className="num">{rp(w.plannedCost)}</td><td className="num">{rp(w.plannedValue)}</td></tr>)}</tbody></table>
    </div>}
  </div>;
}

export function CommercialDoc(_:PanelProps){
  const p=useProject(),c=useComputed(); const [tab,setTab]=useUi("commercial.tab","evm");
  const [form,setForm]=useState({week:p?.info.minggu??0,activityId:"",amount:0,pct:0,note:"",category:"Material"});
  if(!p||!c)return null;
  const leaves=activities(p,p.info.minggu).filter(a=>!a.summary), ev=earnedValue(p,p.info.minggu), flow=cashFlow(p), com=p.commercial??{};
  const horizon=horizonOf(p.info.durasi, leaves.map(a=>a.end));
  const activityId=form.activityId||leaves[0]?.id||"";
  // J-OPEN-04 / I-PF-08: KPI opname memakai basis kanonis (A) yang sama dengan laporan 35
  // dan makeTerm, bukan basis legacy pra-markup. Bila DTO gagal, tampil jujur "tidak tersedia".
  const totals = canonicalTotalsForRevision(p);
  const markupFactor = totals ? 1 + totals.markupPct / 100 : 1;
  const canonOpname = (week: number): number | null => totals
    ? cumulativeOpname(p, week, { totalOf: (r: Row) => { const cr = totals.byId.get(r.id); return cr ? cr.amount * markupFactor : r.total; } })
    : null;
  const kpiOpname = canonOpname(p.info.minggu);
  const belumDitagih = kpiOpname === null ? null
    : Math.max(0, kpiOpname - (com.terms ?? []).filter(x => x.week <= p.info.minggu).reduce((s, x) => s + x.gross, 0));
  const addActual=()=>{if(!activityId)return toast("Pilih aktivitas untuk biaya aktual");const ga=checkCost(form.amount);if(!ga.ok)return toast(ga.message??"Biaya aktual tidak sah");const gw=checkWeek(form.week,horizon,"Minggu biaya aktual");if(!gw.ok)return toast(gw.message??"Minggu tidak sah");mutate("Catat biaya aktual",pp=>commercial(pp,{actualEntries:[...(pp.commercial?.actualEntries??[]),{id:uid("AC"),week:form.week,activityId,category:form.category,amount:form.amount,note:form.note}]}));setForm({...form,amount:0,note:""});};
  const addOpname=()=>{if(!activityId)return toast("Pilih aktivitas untuk opname");const gp=checkProgressPct(form.pct,"Opname kumulatif");if(!gp.ok)return toast(gp.message??"Opname tidak sah");const gw=checkWeek(form.week,horizon,"Minggu opname");if(!gw.ok)return toast(gw.message??"Minggu tidak sah");mutate("Catat opname",pp=>withProgressAt(pp,activityId,form.pct,form.week,form.note,uid("OP")));};
  return <div className="pan">
    <div className="ptool wrap"><Coins/><b>Cost Control 5D</b><div className="seg">{[["evm","EVM & forecast"],["aktual","Biaya aktual"],["opname","Opname & termin"],["cash","Cash flow"]].map(([k,t])=><button key={k} className={cls(tab===k&&"on")} onClick={()=>setTab(k)}>{t}</button>)}</div>
    <label className="inline-lab">Status minggu <NumInput value={p.info.minggu} onCommit={v=>{const g=checkWeek(v,horizon,"Status minggu");if(!g.ok)return toast(g.message??"Minggu tidak sah");mutate("Ubah minggu status",pp=>({...pp,info:{...pp.info,minggu:v}}));}}/></label><span className="muted">EVM memakai RAP agar EV/AC sebanding</span></div>
    {tab==="evm"?<div className="pan-body pad">
      <div className="kpi-grid">{[["BAC (RAP)",`Rp ${rp(ev.bac)}`],["PV",`Rp ${rp(ev.pv)}`],["EV",`Rp ${rp(ev.ev)}`],["AC",`Rp ${rp(ev.ac)}`],["CPI",fmt(ev.cpi,2)],["SPI",fmt(ev.spi,2)],["CV",`Rp ${rp(ev.cv)}`],["SV",`Rp ${rp(ev.sv)}`],["EAC",`Rp ${rp(ev.eac)}`],["ETC",`Rp ${rp(ev.etc)}`],["VAC",`Rp ${rp(ev.vac)}`],["TCPI",fmt(ev.tcpi,2)],["Selesai",`${fmt(ev.pctComplete,1)}%`],["Terpakai",`${fmt(ev.pctSpent,1)}%`],["Forecast durasi",`${fmt(ev.forecastWeeks,1)} minggu`]].map(([k,v])=>{const idx=k==="CPI"?ev.cpi:k==="SPI"?ev.spi:null;return <div key={k}><span>{k}</span><b className={cls(idx!==null&&indexStatus(idx))}>{v}</b></div>})}</div>
      <table className="tbl hover"><thead><tr><th>WBS</th><th>Aktivitas</th><th className="num">RAP</th><th className="num">Rencana</th><th className="num">Progres</th><th className="num">EV</th><th className="num">AC</th><th className="num">Varian</th><th className="num">Opname</th></tr></thead><tbody>
      {leaves.map(a=>{const op=a.progSource==="opname"?a.prog:null;return <tr key={a.id} onClick={()=>selectItem(a.id,true)}><td className="code">{a.row.no}</td><td>{a.row.name}</td><td className="num">{rp(a.row.totalDirect)}</td><td className="num">{fmt(a.plan,0)}%</td><td><NumInput value={a.prog} onCommit={v=>{const g=checkProgressPct(v,"Progres");if(!g.ok)return toast(g.message??"Progres tidak sah");setProgress(a.id,v);}}/></td><td className="num">{rp(a.row.totalDirect*a.prog/100)}</td><td className="num">{rp(a.actual)}</td><td className={cls("num",a.row.totalDirect*a.prog/100-a.actual<0?"bad":"good")}>{rp(a.row.totalDirect*a.prog/100-a.actual)}</td><td className="num" title={op===null?"Belum ada opname <= minggu laporan; progres memakai data lama":"Opname terpilih pada minggu laporan"}>{op===null?"—":`${fmt(op,0)}%`}</td></tr>})}
      </tbody></table></div>
    :tab==="aktual"||tab==="opname"?<div className="pan-body pad">
      <div className="addbar wrap"><label>Minggu <input type="number" min={0} max={horizon} value={form.week} onChange={e=>setForm({...form,week:Number(e.target.value)})}/></label>
      <select value={activityId} onChange={e=>setForm({...form,activityId:e.target.value})}>{leaves.map(a=><option key={a.id} value={a.id}>{a.row.no} {a.row.name}</option>)}</select>
      {tab==="aktual"?<><select value={form.category} onChange={e=>setForm({...form,category:e.target.value})}>{["Tenaga kerja","Material","Peralatan","Subkontraktor","Preliminaries"].map(x=><option key={x}>{x}</option>)}</select><input type="number" placeholder="Biaya aktual" value={form.amount||""} onChange={e=>setForm({...form,amount:Number(e.target.value)})}/><button className="btn primary sm" onClick={addActual}><Plus/> Biaya aktual</button></>
      :<><label>Opname kumulatif <input type="number" min={0} max={100} value={form.pct} onChange={e=>setForm({...form,pct:Number(e.target.value)})}/>%</label><button className="btn primary sm" onClick={addOpname}><Plus/> Opname</button></>}
      <input placeholder="Catatan / nomor bukti" value={form.note} onChange={e=>setForm({...form,note:e.target.value})}/></div>
      {tab==="aktual"?<table className="tbl"><thead><tr><th>Minggu</th><th>Aktivitas</th><th>Kategori</th><th className="num">Biaya</th><th>Catatan</th><th/></tr></thead><tbody>{(com.actualEntries??[]).map(x=><tr key={x.id}><td>{x.week}</td><td>{c.byId.get(x.activityId)?.name}</td><td>{x.category}</td><td className={cls("num",x.amount<0&&"bad")} title={x.amount<0?"Entri lama bernilai negatif; data tidak diubah otomatis":undefined}>{rp(x.amount)}</td><td>{x.note}</td><td><button className="xbtn" onClick={()=>mutate("Hapus biaya aktual",pp=>commercial(pp,{actualEntries:(pp.commercial?.actualEntries??[]).filter(z=>z.id!==x.id)}))}><Trash2/></button></td></tr>)}</tbody></table>
      :<><div className="kpi-grid"><div><span>Opname kumulatif (minggu {p.info.minggu})</span><b>{kpiOpname === null ? "basis kanonis tidak tersedia" : `Rp ${rp(kpiOpname)}`}</b></div><div><span>Retensi %</span><NumInput value={com.retentionPct??5} onCommit={v=>mutate("Ubah retensi",pp=>commercial(pp,{retentionPct:v}))}/></div><div><span>Pengembalian DP %</span><NumInput value={com.downPaymentPct??0} onCommit={v=>mutate("Ubah DP",pp=>commercial(pp,{downPaymentPct:v}))}/></div><div><span>Belum ditagih</span><b>{belumDitagih === null ? "basis kanonis tidak tersedia" : `Rp ${rp(belumDitagih)}`}</b></div></div>
      <div className="addbar"><button className="btn primary sm" onClick={()=>{const gw=checkWeek(form.week,horizon,"Minggu termin");if(!gw.ok)return toast(gw.message??"Minggu tidak sah");const t=makeTerm(p,`Termin ${(com.terms??[]).length+1}`,form.week);if(t.blockers.length)return toast(t.blockers[0]);if(t.gross<=0)return toast("Belum ada opname baru untuk ditagih");const applied=mutate("Terbitkan termin",pp=>commercial(pp,{terms:[...(pp.commercial?.terms??[]),{id:t.id,name:t.name,week:t.week,gross:t.gross,retention:t.retention,downPayment:t.downPayment,previous:t.previous,net:t.net,basis:snapshotTermBasis(pp,t.week)}]}));if(!applied)toast(revisionBlockStore.get().reason??"Termin tidak terbit — tidak ada perubahan");}}>Terbitkan termin dari opname</button></div>
      <table className="tbl"><thead><tr><th>Minggu</th><th>Aktivitas opname</th><th className="num">Kumulatif</th><th>Catatan</th></tr></thead><tbody>{(com.opname??[]).map(x=><tr key={x.id}><td>{x.week}</td><td>{c.byId.get(x.activityId)?.name}</td><td className="num">{fmt(x.pct,1)}%</td><td>{x.note}</td></tr>)}</tbody></table>
      <div className="sub-h">Termin dan pembayaran</div><table className="tbl"><thead><tr><th>Termin</th><th>Minggu</th><th className="num">Bruto</th><th className="num">Retensi</th><th className="num">DP</th><th className="num">Neto</th><th className="num">Dibayar</th><th/></tr></thead><tbody>
      {(com.terms??[]).map(t=>{const paid=(com.payments??[]).filter(x=>x.termId===t.id).reduce((s,x)=>s+x.amount,0);return <tr key={t.id}><td>{t.name}</td><td>{t.week}</td><td className="num">{rp(t.gross)}</td><td className="num">{rp(t.retention)}</td><td className="num">{rp(t.downPayment)}</td><td className="num b">{rp(t.net)}</td><td className="num">{rp(paid)}</td><td><button className="btn sm" disabled={paid>=t.net} onClick={()=>{const gw=checkWeek(form.week,horizon,"Minggu pembayaran");if(!gw.ok)return toast(gw.message??"Minggu tidak sah");const applied=mutate("Catat pembayaran",pp=>commercial(pp,{payments:[...(pp.commercial?.payments??[]),{id:uid("PAY"),week:form.week,termId:t.id,amount:t.net-paid,note:"Pembayaran termin"}]}));if(!applied)toast(revisionBlockStore.get().reason??"Pembayaran tidak dicatat — tidak ada perubahan");}}>Bayar sisa</button></td></tr>})}
      </tbody></table></>}
    </div>
    :<div className="pan-body pad"><div className="sub-h">Arus kas proyek — aktual hanya berasal dari entri biaya, bukan angka turunan</div>
      <div className="histogram">{flow.map(w=>{const max=Math.max(1,...flow.map(x=>Math.max(Math.abs(x.cumulative),x.planned)));return <div key={w.week} title={`Minggu ${w.week+1} · kumulatif Rp ${rp(w.cumulative)}`}><i className={w.cumulative<0?"negbar":""} style={{height:`${Math.max(2,Math.abs(w.cumulative)/max*100)}%`}}/><span>{w.week+1}</span></div>})}</div>
      <table className="tbl"><thead><tr><th>Minggu</th><th className="num">Biaya rencana</th><th className="num">Aktual</th><th className="num">Tagihan neto</th><th className="num">Pembayaran</th><th className="num">Bersih</th><th className="num">Kumulatif</th></tr></thead><tbody>{flow.map(w=><tr key={w.week}><td>{w.week+1}</td><td className="num">{rp(w.planned)}</td><td className="num">{rp(w.actual)}</td><td className="num">{rp(w.billing)}</td><td className="num">{rp(w.payment)}</td><td className={cls("num",w.net<0?"bad":"good")}>{rp(w.net)}</td><td className={cls("num b",w.cumulative<0?"bad":"good")}>{rp(w.cumulative)}</td></tr>)}</tbody></table>
    </div>}
  </div>;
}
