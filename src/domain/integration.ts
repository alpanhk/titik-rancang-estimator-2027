// Mesin integrasi Putaran 3–6. Semua fungsi membaca Project/Computed yang sama; tidak ada total paralel.
import { activities, ahspCalc, compute, ohpPct, reportWeekOf, type Act, type Computed, type Row } from "./compute";
import { canonicalTotalsForRevision } from "./catalogProject";
import type { BbsRow, Dependency, Project } from "./types";

export const barWeightPerM = (d: number) => 0.006165 * d * d;
export const bbsLength = (r: BbsRow) => Math.max(0, r.a + r.b + r.c + r.hook + r.lap);
export const bbsWeight = (r: BbsRow) => bbsLength(r) * r.qty * barWeightPerM(r.diameter);
export const bbsTotal = (rows: BbsRow[]) => rows.reduce((s, r) => s + bbsWeight(r), 0);

export const descendants = (c: Computed, id: string): Row[] => {
  const start = c.byId.get(id);
  if (!start) return [];
  if (start.type === "item") return [start];
  const out: Row[] = [];
  for (let i = start.idx + 1; i < c.rows.length && c.rows[i].level > start.level; i++) if (c.rows[i].type === "item") out.push(c.rows[i]);
  return out;
};

export interface ActivityResources { laborOH: number; material: number; equipment: number; direct: number; items: number }
export function activityResources(p: Project, c: Computed, id: string): ActivityResources {
  let laborOH = 0, material = 0, equipment = 0, direct = 0;
  const rows = descendants(c, id);
  for (const r of rows) {
    direct += r.totalDirect;
    const calc = ahspCalc(r.ahsp, ohpPct(p), p.priceOv, p);
    if (!calc) continue;
    for (const l of calc.lines) {
      if (l.r.kind === "upah") laborOH += r.volume * l.coef;
      else if (l.r.kind === "bahan") material += r.volume * l.amount;
      else equipment += r.volume * l.amount;
    }
  }
  return { laborOH, material, equipment, direct, items: rows.length };
}

export const calendarOf = (p: Project) => p.schedule?.calendar ?? { startDate: "2026-08-03", workdays: [1,2,3,4,5,6], holidays: [] };
const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
export function weekDate(p: Project, week: number, end=false) {
  const cal = calendarOf(p);
  const d = new Date(`${cal.startDate}T00:00:00`);
  d.setDate(d.getDate() + Math.round(week*7) + (end ? 6 : 0));
  return d;
}
export const fmtDate = (d: Date) => d.toLocaleDateString("id-ID", { day:"2-digit", month:"short", year:"numeric" });
export function workdaysBetween(p: Project, start:number, end:number) {
  const cal=calendarOf(p), holidays=new Set(cal.holidays); let n=0;
  for(let d=weekDate(p,start), last=weekDate(p,end,true); d<=last; d.setDate(d.getDate()+1))
    if(cal.workdays.includes(d.getDay()) && !holidays.has(isoLocal(d))) n++;
  return n;
}
export function suggestedDurationWeeks(p:Project,c:Computed,id:string,crew:number) {
  const oh=activityResources(p,c,id).laborOH;
  if(!oh || crew<=0) return null;
  const wd=Math.max(1,calendarOf(p).workdays.length);
  return Math.max(.25, Math.ceil((oh/(crew*wd))*4)/4);
}

export interface CpmNode { id:string; dur:number; es:number; ef:number; ls:number; lf:number; float:number; critical:boolean }
export interface CpmResult { nodes:Map<string,CpmNode>; finish:number; errors:string[]; critical:string[] }
export function criticalPath(p:Project):CpmResult {
  const leaves=activities(p).filter(a=>!a.summary);
  const ids=new Set(leaves.map(a=>a.id));
  const allDeps=p.schedule?.dependencies ?? [];
  const selfDeps=allDeps.filter(d=>ids.has(d.from)&&ids.has(d.to)&&d.from===d.to);
  const deps=allDeps.filter(d=>ids.has(d.from)&&ids.has(d.to)&&d.from!==d.to);
  const dur=new Map(leaves.map(a=>[a.id,Math.max(.01,a.end-a.start)]));
  const manual=new Map(leaves.map(a=>[a.id,a.start]));
  const errors:string[]=[];
  // Aktivitas dalam siklus (termasuk dependensi diri) mempertahankan tanggal manual — ditepati di
  // hitungan maju/mundur di bawah, bukan hanya pada pesan galat (perbaikan cacat F-04 lot L05/L70).
  const cyclic=new Set<string>(selfDeps.map(d=>d.from));
  if(selfDeps.length)errors.push("Dependensi diri membentuk siklus; aktivitas siklus mempertahankan tanggal manual.");
  // Topological sort; siklus dilaporkan, bukan menyebabkan loop tak berujung.
  const indeg=new Map(leaves.map(a=>[a.id,0])); const next=new Map<string,Dependency[]>();
  deps.forEach(d=>{indeg.set(d.to,(indeg.get(d.to)??0)+1);next.set(d.from,[...(next.get(d.from)??[]),d]);});
  const q=leaves.filter(a=>!indeg.get(a.id)).map(a=>a.id); const order:string[]=[];
  while(q.length){const id=q.shift()!;order.push(id);for(const d of next.get(id)??[]){indeg.set(d.to,(indeg.get(d.to)??0)-1);if(!indeg.get(d.to))q.push(d.to);}}
  if(order.length<leaves.length){errors.push("Dependensi membentuk siklus; aktivitas siklus mempertahankan tanggal manual."); for(const a of leaves) if(!order.includes(a.id)){cyclic.add(a.id);order.push(a.id);}}
  const es=new Map<string,number>(), ef=new Map<string,number>();
  for(const id of order){
    let start=manual.get(id)??0;
    for(const d of cyclic.has(id)?[]:deps.filter(x=>x.to===id)){
      const pd=dur.get(d.from)??0, ps=es.get(d.from)??manual.get(d.from)??0, pf=ps+pd, td=dur.get(id)??0;
      const req=d.type==="FS"?pf+d.lag:d.type==="SS"?ps+d.lag:d.type==="FF"?pf+d.lag-td:ps+d.lag-td;
      start=Math.max(start,req);
    }
    es.set(id,start);ef.set(id,start+(dur.get(id)??0));
  }
  const finish=Math.max(p.info.durasi,0,...ef.values());
  const lf=new Map(leaves.map(a=>[a.id,finish])), ls=new Map<string,number>();
  for(const id of [...order].reverse()){
    let end=lf.get(id)??finish; const td=dur.get(id)??0;
    if(cyclic.has(id))end=ef.get(id)??(manual.get(id)??0)+td;
    for(const d of cyclic.has(id)?[]:deps.filter(x=>x.from===id)){
      const succLs=ls.get(d.to)??((lf.get(d.to)??finish)-(dur.get(d.to)??0));
      const succLf=lf.get(d.to)??finish;
      const req=d.type==="FS"?succLs-d.lag:d.type==="SS"?succLs-d.lag+td:d.type==="FF"?succLf-d.lag:succLf-d.lag+td;
      end=Math.min(end,req);
    }
    lf.set(id,end);ls.set(id,end-td);
  }
  const nodes=new Map<string,CpmNode>();
  for(const a of leaves){const fl=(ls.get(a.id)??0)-(es.get(a.id)??0);nodes.set(a.id,{id:a.id,dur:dur.get(a.id)??0,es:es.get(a.id)??a.start,ef:ef.get(a.id)??a.end,ls:ls.get(a.id)??a.start,lf:lf.get(a.id)??a.end,float:fl,critical:deps.length>0&&!cyclic.has(a.id)&&Math.abs(fl)<.001});}
  return {nodes,finish,errors,critical:[...nodes.values()].filter(x=>x.critical).map(x=>x.id)};
}

export interface WeekLoad { week:number; laborOH:number; crew:number; plannedCost:number; plannedValue:number }
/** Override basis per baris (kanonis laporan): default = totalDirect/total legacy apa adanya. */
export interface BasisOverrides { directOf?: (row: Row) => number; totalOf?: (row: Row) => number }
export function resourceHistogram(p:Project, opts?: BasisOverrides):WeekLoad[] {
  const c=compute(p), leaves=activities(p).filter(a=>!a.summary), n=Math.max(1,Math.ceil(Math.max(p.info.durasi,...leaves.map(a=>a.end))));
  const out:Array<WeekLoad>=Array.from({length:n},(_,week)=>({week,laborOH:0,crew:0,plannedCost:0,plannedValue:0}));
  const wd=Math.max(1,calendarOf(p).workdays.length);
  for(const a of leaves){
    const res=activityResources(p,c,a.id), dur=Math.max(.01,a.end-a.start);
    for(let w=Math.floor(a.start);w<Math.ceil(a.end)&&w<n;w++){
      const overlap=Math.max(0,Math.min(a.end,w+1)-Math.max(a.start,w));
      out[w].laborOH+=res.laborOH*overlap/dur;
      out[w].plannedCost+=(opts?.directOf ? opts.directOf(a.row) : a.row.totalDirect)*overlap/dur;
      out[w].plannedValue+=(opts?.totalOf ? opts.totalOf(a.row) : a.row.total)*overlap/dur;
      out[w].crew=out[w].laborOH/wd;
    }
  }
  return out;
}

const cumulativeAt=(acts:Act[],week:number,value:(a:Act)=>number)=>acts.reduce((s,a)=>s+value(a)*Math.max(0,Math.min(1,(week-a.start)/Math.max(.01,a.end-a.start))),0);
export interface Evm { bac:number; rap:number; pv:number; ev:number; ac:number; cpi:number; spi:number; cv:number; sv:number; eac:number; etc:number; vac:number; tcpi:number; forecastWeeks:number; pctComplete:number; pctSpent:number }
export function earnedValue(p:Project, week?:number, opts?: BasisOverrides):Evm {
  week=reportWeekOf(p,week);
  const c=compute(p), leaves=activities(p,week).filter(a=>!a.summary);
  const directOf = opts?.directOf ?? ((r: Row) => r.totalDirect);
  // EVM memakai RAP agar EV dan AC berada pada basis biaya yang sama.
  const rapLeaves=leaves.reduce((s,a)=>s+directOf(a.row),0);
  const rap=rapLeaves || (opts?.directOf ? c.rows.filter(r=>r.type==="item").reduce((s,r)=>s+directOf(r),0) : c.totalDirect);
  const bac=rap;
  const pv=cumulativeAt(leaves,week,a=>directOf(a.row));
  const ev=leaves.reduce((s,a)=>s+directOf(a.row)*a.prog/100,0);
  const ac=leaves.reduce((s,a)=>s+a.actual,0);
  const cpi=ac?ev/ac:1, spi=pv?ev/pv:1;
  const eac=cpi>0?bac/cpi:bac, etc=Math.max(0,eac-ac);
  return {bac,rap,pv,ev,ac,cpi,spi,cv:ev-ac,sv:ev-pv,eac,etc,vac:bac-eac,tcpi:bac-ac!==0?(bac-ev)/(bac-ac):0,forecastWeeks:spi>0?p.info.durasi/spi:p.info.durasi,pctComplete:bac?ev/bac*100:0,pctSpent:bac?ac/bac*100:0};
}

/** Kumulatif opname pada minggu laporan (default p.info.minggu, bukan semua data): progres terpadu termasuk fallback legacy. */
export function cumulativeOpname(p:Project, week?:number, opts?: BasisOverrides) {
  week=reportWeekOf(p,week);
  const leaves=activities(p,week).filter(a=>!a.summary);
  const totalOf = opts?.totalOf ?? ((r: Row) => r.total);
  return leaves.reduce((s,a)=>s+totalOf(a.row)*a.prog/100,0);
}
export interface CashWeek {week:number;planned:number;actual:number;billing:number;payment:number;net:number;cumulative:number}
export function cashFlow(p:Project, opts?: BasisOverrides):CashWeek[] {
  const leaves=activities(p).filter(a=>!a.summary);
  // Horizon diperpanjang juga oleh minggu termin & biaya aktual: entri di luar horizon lama hilang
  // senyap dari baris mana pun (cacat terbukti F-10 lot L05, dibuktikan uji N6-T10 lot L70).
  const n=Math.max(1,Math.ceil(Math.max(p.info.durasi,...leaves.map(a=>a.end),...(p.commercial?.payments??[]).map(x=>x.week+1),...(p.commercial?.terms??[]).map(x=>x.week+1),...(p.commercial?.actualEntries??[]).map(x=>x.week+1))));
  let cumulative=0;
  return Array.from({length:n},(_,week)=>{
    const planned=leaves.reduce((s,a)=>{const ov=Math.max(0,Math.min(a.end,week+1)-Math.max(a.start,week));return s+(opts?.directOf ? opts.directOf(a.row) : a.row.totalDirect)*ov/Math.max(.01,a.end-a.start);},0);
    const entries=(p.commercial?.actualEntries??[]).filter(x=>x.week===week).reduce((s,x)=>s+x.amount,0);
    const actual=entries;
    const billing=(p.commercial?.terms??[]).filter(x=>x.week===week).reduce((s,x)=>s+x.net,0);
    const payment=(p.commercial?.payments??[]).filter(x=>x.week===week).reduce((s,x)=>s+x.amount,0);
    const net=payment-actual; cumulative+=net;
    return {week,planned,actual,billing,payment,net,cumulative};
  });
}
export interface TermDraft {
  id: string; name: string; week: number;
  gross: number; retention: number; downPayment: number; previous: number; net: number;
  cumulative: number; contract: number;
  /** Alasan termin ditahan; kosong bila draf dapat diterbitkan (HITUNGAN 5.1). */
  blockers: string[];
}
export function makeTerm(p:Project,name:string,week:number): TermDraft {
  week=reportWeekOf(p,week);
  const id=`TRM-${Date.now().toString(36)}`;
  const previous=(p.commercial?.terms??[]).filter(x=>isFinite(x.week)&&x.week<=week).reduce((s,x)=>s+x.gross,0);
  const totals=canonicalTotalsForRevision(p);
  if (!totals) {
    // HITUNGAN 5.1: kegagalan DTO tampil sebagai penahan beralasan yang dapat dibaca
    // pengguna, bukan angka legacy. Nilai uang nol agar UI lama (gross<=0) tidak
    // menerbitkan termin; alasan tersedia di blockers untuk panel.
    return {
      id, name, week, gross: 0, retention: 0, downPayment: 0, previous, net: 0, cumulative: 0, contract: 0,
      blockers: ["Basis kanonis proyek tidak tersedia (permintaan next_compute gagal divalidasi/dihitung) — termin ditahan; periksa data proyek lalu coba lagi."],
    };
  }
  // Basis tagihan = opname kanonis (A) yang sama dengan kontrak dan laporan pengendalian
  // (G5 36 memakai sum.a).
  const markupFactor=1+totals.markupPct/100;
  const totalOf=(r:Row):number => { const cr=totals.byId.get(r.id); return cr ? cr.amount*markupFactor : r.total; };
  const gross=cumulativeOpname(p,week,{totalOf}), retentionPct=p.commercial?.retentionPct??5, dpPct=p.commercial?.downPaymentPct??0;
  const contract=totals.summary.a;
  // gross pada term disimpan inkremental; retensi dan pengembalian DP dari nilai inkremental.
  const current=Math.max(0,gross-previous), retention=current*retentionPct/100, downPayment=current*dpPct/100;
  return {id,name,week,gross:current,retention,downPayment,previous,net:current-retention-downPayment, cumulative:gross, contract, blockers:[]};
}
export function projectHealth(p:Project) {
  const c=compute(p), ev=earnedValue(p), cpm=criticalPath(p);
  return {errors:c.issues.filter(x=>x.sev==="error").length,warnings:c.issues.filter(x=>x.sev==="warn").length,items:c.nItems,critical:cpm.critical.length,deps:p.schedule?.dependencies?.length??0,cpi:ev.cpi,spi:ev.spi,complete:ev.pctComplete};
}
