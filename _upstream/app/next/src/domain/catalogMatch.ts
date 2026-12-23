type Scope = { version:string; source:string; period:string; region:string };
type Resource = { id:string; name:string; unit:string; spec:string; kind:string };
export type Observation = Scope & { id:string; resource:string; unit:string; min:number; max:number; verified?:boolean };
type Catalog = {
  version:string; resources:Resource[]; observations:Observation[];
  analyses:{code:string; components:(number|string)[][]}[];
};
type Query = Scope & {
  analysis?:string; analyses?:string[]; resource?:string; name?:string;
  expectedUnit?:string; unit?:string; spec?:string; policy?:string;
  verified?:boolean; override?:number; pin?:number;
  prices?:Record<string,{override?:number; pin?:number}>;
};
const states = ["ready","review","missing","blocked"] as const;
type State = typeof states[number];
type Decision = {
  state:State; rowIds:string[]; resourceId?:string; reason:string;
  observationId?:string; effective?:number; alternatives?:string[];
};
const positive = (n:unknown):n is number => typeof n==="number" && Number.isFinite(n) && n>0;

// ---------- normalisasi identitas sumber daya (sempit, kontrak A5 G10) ----------
// NFKC + trim + lipat spasi + case untuk nama/satuan, dan notasi satuan m3 = m³.
// TIDAK menghapus titik kode (L.01 ≠ L01), TIDAK menyamakan OH/OJ, jenis, grade,
// atau nama yang berbeda (Tukang batu ≠ Tukang besi).
export const normalizeIdentityText = (s:string):string =>
  s.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
export const normalizeIdentityUnit = (s:string):string => {
  const n = normalizeIdentityText(s);
  return n === "m3" ? "m³" : n;
};
export interface IdentityParts { kind:string; unit:string; name:string }
export const sameIdentity = (a:IdentityParts,b:IdentityParts):boolean =>
  a.kind === b.kind
  && normalizeIdentityUnit(a.unit) === normalizeIdentityUnit(b.unit)
  && normalizeIdentityText(a.name) === normalizeIdentityText(b.name);

// Ekspor tipe untuk konsumen domain (agen 2/3); perilaku resolvePrices tidak berubah.
export type CatalogState = State;
export type CatalogDecision = Decision;
export type CatalogQuery = Query;
export type CatalogScope = Scope;
export type CatalogResource = Resource;
export type CatalogDb = Catalog;

export function resolvePrices(db:Catalog,q:Query){
  // Indeks sekali per panggilan (urutan & duplikat dipertahankan — semantik sama).
  const resById = new Map<string,Resource[]>();
  for (const r of db.resources) { const l = resById.get(r.id) ?? []; l.push(r); resById.set(r.id, l); }
  const obsByRes = new Map<string,Observation[]>();
  for (const o of db.observations) { const l = obsByRes.get(o.resource) ?? []; l.push(o); obsByRes.set(o.resource, l); }
  const anaByCode = new Map<string,Catalog["analyses"]>();
  for (const a of db.analyses) { const l = anaByCode.get(a.code) ?? []; l.push(a); anaByCode.set(a.code, l); }
  const groups = new Map<string,Decision>();
  const selected = q.analyses ?? (q.analysis ? [q.analysis] : []);
  const single = !selected.length;
  function decide(id:string):Decision{
    const base = {resourceId:id,rowIds:[] as string[]};
    function stop(state:State,reason:string):Decision{return {...base,state,reason}}
    function price(value:number,reason:string):Decision{
      return positive(value) ? {...base,state:"ready",effective:value,reason} : stop("blocked","Harga tidak sah");
    }
    if(!id){
      const matches=db.resources.filter(r=>r.name===q.name && (!q.unit || r.unit===q.unit) && (!q.spec || r.spec===q.spec));
      return {...stop(matches.length?"review":"missing","Periksa identitas"),alternatives:matches.slice(0,3).map(r=>r.id)};
    }
    const resources=resById.get(id) ?? [];
    const r=resources[0];
    if(!r) return stop("missing","Sumber daya tidak ditemukan");
    if(resources.length!==1 || !r.unit || (q.spec!==undefined && q.spec!==r.spec) ||
      (q.expectedUnit ?? q.unit ?? r.unit)!==r.unit) return stop("blocked","Periksa spesifikasi atau satuan");
    const local=q.prices?.[id] ?? (single?q:{});
    if(local.override!==undefined) return price(local.override,"Manual");
    if(local.pin!==undefined) return price(local.pin,"Terkunci");
    if(db.version!==q.version || ![q.version,q.region,q.period,q.source].every(s=>s?.trim()))
      return stop("blocked","Periksa cakupan katalog");
    const candidates=(obsByRes.get(id) ?? []).filter(o=>o.region===q.region &&
      o.period===q.period && o.source===q.source && o.version===q.version);
    if(!candidates.length) return stop("missing","Harga wilayah belum tersedia");
    const valid=candidates.filter(o=>o.unit===r.unit);
    if(!valid.length) return stop("blocked","Satuan berbeda");
    if(valid.length!==1) return stop("review","Pilih observasi");
    const o=valid[0];
    if(!positive(o.min)||!positive(o.max)||o.max<o.min) return stop("blocked","Harga tidak sah");
    if(!q.verified || o.verified===false) return stop("review","Belum terverifikasi");
    if(o.min!==o.max && q.policy!=="min" && q.policy!=="max")
      return {...stop("review","Rentang harga"),observationId:o.id};
    return {...price(q.policy==="max"?o.max:o.min,"Harga wilayah"),observationId:o.id};
  }
  const rows=(single?[q.resource || q.name || ""]:selected).map(rowId=>{
    const analyses=anaByCode.get(rowId) ?? [];
    const parts=single?[[q.resource??"",1]]:analyses.length===1?analyses[0].components:[];
    let total=0;
    let complete=parts.length>0;
    for(const [id,factor] of parts){
      if(typeof id!=="string" || !positive(factor) || (!single && !id)){complete=false;continue}
      const d=groups.get(id) ?? decide(id);
      groups.set(id,d);
      if(!d.rowIds.includes(rowId)) d.rowIds.push(rowId);
      if(d.effective===undefined) complete=false;
      else total+=factor*d.effective;
    }
    return {rowId,directPerUnit:complete && positive(total)?total:null};
  });
  const decisions=[...groups.values()].sort((a,b)=>Number(a.state==="ready")-Number(b.state==="ready") || b.rowIds.length-a.rowIds.length);
  let state=states[Math.max(0,...decisions.map(d=>states.indexOf(d.state)))];
  if(state==="ready" && rows.some(r=>r.directPerUnit===null)) state="blocked";
  return {state,rows,decisions};
}
