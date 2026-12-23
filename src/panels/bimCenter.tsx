"use client";
import { useMemo, useState } from "react";
import { Box, Camera, Check, FileUp, Link2, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt } from "@/core/format";
import { validateAndApplySnapshot } from "@/adapters/n5Snapshot";
import { BIM_CATS, RULES, diffModel, elementSignature, matchEls, measureEl, modelForProject, parseIfcStep, ruleFor, validateConnector, volRowsFor } from "@/domain/bim";
import { classifyImport, exactSignature, findCandidates, planBimSync, type SyncMode } from "@/adapters/bim";
import { applySuggestionDecision, buildMappingSuggestions, externalFromSnapshotReading, type ExternalQuantity, type MappingSuggestion, type SuggestionDecision } from "@/domain/catalogSuggestions";
import { projectAhsp } from "@/domain/compute";
import type { ElFilter, Project, WorkItem } from "@/domain/types";
import { mutate, newItemId, useComputed, useProject } from "@/state/project";
import { openPanel } from "@/state/layout";
import { selectEl, selectItem, usePUi, useSel, useSelEl, useUi } from "@/state/ui";
import { toast } from "@/state/app";
import { Empty, SimTag, type PanelProps } from "./common";
import { NumInput } from "./estimasi";

function blockEnd(items:WorkItem[],i:number){let j=i+1;while(j<items.length&&items[j].level>items[i].level)j++;return j}

/** Kuantitas eksternal/simulasi dari elemen model terhubung (label asal dibedakan jelas). */
function externalsFromModel(model:ReturnType<typeof modelForProject>,source:string,revision:number):ExternalQuantity[]{
  const label=source==="simulated"?"simulasi":source;
  const prefix=`${label}:r${revision}`;
  const out:ExternalQuantity[]=[];
  for(const e of model){
    const structural=BIM_CATS.includes(e.cat);
    const isWall=/dinding|wall/i.test(e.cat);
    const vol=e.b*e.h*e.len;
    const base={category:e.cat,typeName:e.type,level:e.level,source:label};
    out.push({...base,uid:`${e.id}:volume`,method:"volume",unit:"m³",quantity:Number.isFinite(vol)&&vol>0?vol:null,evidence:`${prefix}:elem-${e.id}-volume`});
    if(structural){
      out.push({...base,uid:`${e.id}:bekisting`,method:e.cat==="Pelat"?"area":"exterior",unit:"m²",quantity:measureEl(e,"bekisting"),evidence:`${prefix}:elem-${e.id}-bekisting`});
      out.push({...base,uid:`${e.id}:besi`,method:"weight",unit:"kg",quantity:measureEl(e,"besi"),evidence:`${prefix}:elem-${e.id}-besi`});
    }
    if(isWall){
      const area=e.len>0&&e.h>0?e.len*e.h:(e.dx>0&&e.dz>0?e.dx*e.dz:null);
      out.push({...base,uid:`${e.id}:area`,method:"area",unit:"m²",quantity:area,evidence:`${prefix}:elem-${e.id}-area`});
      if(e.material)out.push({...base,uid:`${e.id}:material`,method:"material_area",unit:"m²",material:e.material,quantity:area,evidence:`${prefix}:elem-${e.id}-material`});
    }
  }
  return out;
}
function setBim(p:Project,patch:Partial<NonNullable<Project["bim"]>>){return {...p,bim:{source:"simulated" as const,revision:1,...(p.bim??{}),...patch}}}

export function BimCenterDoc(_:PanelProps){
  const p=useProject(),c=useComputed(),sel=useSel(),selEl=useSelEl();
  const [tab,setTab]=useUi("bimcenter.tab","qto");
  const [cat,setCat]=useState("Semua"),[level,setLevel]=useState("Semua"),[q,setQ]=useState("");
  const [target,setTarget]=useState("");
  const model=useMemo(()=>modelForProject(p),[p]);
  const items=p?.items;
  const rules=p?.bim?.rules;
  const proposals=useMemo(()=>{
    if(!items)return [];
    const dims=new Map<string,ElFilter>();
    model.forEach(e=>{if((cat==="Semua"||e.cat===cat)&&(level==="Semua"||e.level===level))dims.set(`${e.cat}|${e.type}|${e.level}`,{cat:e.cat,type:e.type,level:e.level})});
    return [...dims.values()].flatMap(f=>RULES.filter(r=>r.cat===f.cat).filter(r=>rules?.find(x=>x.id===r.id)?.enabled!==false).map(rule=>{
      const ov=rules?.find(x=>x.id===rule.id), els=matchEls(f,model), qty=els.reduce((s,e)=>s+measureEl(e,rule.measure,ov?.steelRatio),0), sig=exactSignature(f,rule.measure);
      return {key:sig,f,rule,ov,els,qty,existing:findCandidates(items,f,rule.measure),measure:rule.measure,ahsp:ov?.ahsp||rule.ahsp,unit:rule.unit,steelRatio:ov?.steelRatio};
    }));
  },[model,cat,level,items,rules]);
  const [sugDecisions,setSugDecisions]=usePUi<SuggestionDecision[]>("bimcenter.suggestions",[]);
  const [extText,setExtText]=useState("");
  const [extInputs,setExtInputs]=useState<ExternalQuantity[]|null>(null);
  const [extErr,setExtErr]=useState<string|null>(null);
  const modelInputs=useMemo(()=>p?externalsFromModel(model,p.bim?.source??"simulated",p.bim?.revision??1):[],[model,p]);
  const sugInputs=extInputs??modelInputs;
  const suggestions=useMemo(()=>p?buildMappingSuggestions(sugInputs,p,sugDecisions):[],[sugInputs,p,sugDecisions]);
  if(!p||!c)return null;
  const state=p.bim??{source:"simulated" as const,revision:1};
  const groups=c.rows.filter(r=>r.type==="group");
  const targetId=target||groups[0]?.id||"";
  const levels=[...new Set(model.map(e=>e.level))];
  const existing=new Map<string,WorkItem[]>();
  p.items.forEach(it=>{const k=exactSignature(it.el,it.measure);if(k)existing.set(k,[...(existing.get(k)??[]),it])});
  const duplicates=[...existing.entries()].filter(([,v])=>v.length>1);
  const syncPreview=planBimSync(p.items,proposals,"upsert");
  const ambiguousKeys=new Set(syncPreview.skipped.filter(s=>s.reason==="ambiguous").map(s=>s.proposal.key));
  const protectedKeys=new Set(syncPreview.skipped.filter(s=>s.reason==="protected").map(s=>s.proposal.key));
  const apply=(mode:SyncMode,onlyKey?:string)=>{
    const chosen=proposals.filter(x=>!onlyKey||x.key===onlyKey);
    if(!chosen.length)return;
    const plan=planBimSync(p.items,chosen,mode);
    if(!plan.updates.length&&!plan.creates.length){
      const skipped=plan.skipped.map(s=>s.reason==="protected"?"volume BBS/manual terlindungi":s.reason==="ambiguous"?"pemetaan ambigu dilewati":"belum terpetakan");
      toast(skipped.length?`Tidak ada perubahan; ${[...new Set(skipped)].join(", ")}`:"Tidak ada kuantitas yang diterapkan");
      return;
    }
    mutate(mode==="update-only"?"Perbarui kuantitas terpetakan":`Ambil kuantitas BIM (${chosen.length} aturan)`,pp=>{
      const fresh=planBimSync(pp.items,chosen,mode);
      if(!fresh.updates.length&&!fresh.creates.length)return pp;
      let items=[...pp.items];
      const updById=new Map(fresh.updates.map(u=>[u.item.id,u.proposal]));
      items=items.map(it=>{const x=updById.get(it.id);return x?{...it,el:x.f,measure:x.measure,ahsp:x.ahsp,unit:x.unit,vol:volRowsFor(x.f,x.measure,it.id,model,x.steelRatio)}:it;});
      for(const x of fresh.creates){
        const name=`${x.measure==="beton"?"Beton":x.measure==="bekisting"?"Bekisting":"Pembesian"} ${x.f.type} ${x.f.level}`;
        const id=newItemId(); const item:WorkItem={id,level:1,type:"item",name,unit:x.unit,ahsp:x.ahsp,el:x.f,measure:x.measure,vol:volRowsFor(x.f,x.measure,id,model,x.steelRatio)};
        const gi=items.findIndex(it=>it.id===targetId);
        if(gi>=0){item.level=items[gi].level+1;const end=blockEnd(items,gi);items=[...items.slice(0,end),item,...items.slice(end)];}
        else items=[...items,{id:newItemId(),level:0,type:"group",name:"PEKERJAAN BIM"},item];
      }
      return {...pp,items,bim:{...(pp.bim??state),lastSync:Date.now()}};
    });
    toast(`${plan.updates.length} diperbarui, ${plan.creates.length} dibuat, ${plan.skipped.length} dilewati aman`);
  };
  const snapshot=()=>mutate("Simpan snapshot model",pp=>setBim(pp,{snapshot:{revision:state.revision,signatures:Object.fromEntries(model.map(e=>[e.id,elementSignature(e)])),takenAt:Date.now()}}));
  const decideSuggestion=(s:MappingSuggestion,choice:"pilih"|"tolak")=>{
    setSugDecisions(applySuggestionDecision(sugDecisions,{suggestionId:s.id,ruleId:s.ruleId,projectId:s.projectId,itemId:s.itemId??null,uid:s.uid,version:s.version,evidenceKey:s.evidenceKey,quantity:s.quantity,choice,at:new Date().toISOString()}));
    toast(choice==="pilih"?`Saran ${s.ruleId} dicatat dalam cakupan proyek/pekerjaan/bukti ini — volume proyek tidak diubah; harga lewat pratinjau/sinkronisasi`:`Saran ${s.ruleId} ditolak untuk pekerjaan + bukti ini saja`);
  };
  const applyExternalJson=()=>{
    try{
      const parsed:unknown=JSON.parse(extText);
      const arr=Array.isArray(parsed)?parsed:(parsed&&typeof parsed==="object"&&Array.isArray((parsed as {rows?:unknown}).rows)?(parsed as {rows:unknown[]}).rows:null);
      if(!arr)throw new Error("JSON harus berupa array bacaan atau objek snapshot {rows:[...]}");
      const mapped=arr.map((raw,i)=>{
        if(!raw||typeof raw!=="object")throw new Error(`Bacaan ${i+1} bukan objek`);
        const r=raw as Record<string,unknown>;
        const method=String(r.method??""); const unit=String(r.unit??"");
        if(!method||!unit)throw new Error(`Bacaan ${i+1}: method dan unit wajib diisi`);
        const quantity=r.quantity===null?null:(typeof r.quantity==="number"&&Number.isFinite(r.quantity)?r.quantity:null);
        if(r.quantity!==null&&quantity===null)throw new Error(`Bacaan ${i+1}: quantity harus angka finite atau null (Periksa)`);
        if(typeof r.key==="string"&&("type_name" in r||"category" in r)){
          return externalFromSnapshotReading({key:r.key,uid:String(r.uid??`bacaan-${i+1}`),category:(r.category as string|null)??null,type_name:(r.type_name as string|null)??null,level:(r.level as string|null)??null,material:(r.material as string|null)??null,method,unit,quantity,source:typeof r.source==="string"?r.source:null,stale:r.stale===true,basis:(r.basis as string|null)??null});
        }
        return {uid:String(r.uid??`bacaan-${i+1}`),category:(r.category as string|null)??null,typeName:(r.typeName as string|null)??(r.type_name as string|null)??null,level:(r.level as string|null)??null,material:(r.material as string|null)??null,method,unit,quantity,source:typeof r.source==="string"?r.source:"revit-json",evidence:typeof r.evidence==="string"?r.evidence:(typeof r.key==="string"?r.key:`tempel-${i+1}`),version:typeof r.version==="string"?r.version:undefined,basis:(r.basis as string|null)??null,stale:r.stale===true} satisfies ExternalQuantity;
      });
      setExtInputs(mapped); setExtErr(null);
      toast(`${mapped.length} bacaan eksternal dipakai untuk saran (tanpa Revit)`);
    }catch(e){setExtErr(e instanceof Error?e.message:String(e));}
  };
  const changes=state.snapshot?diffModel(state.snapshot.signatures,model):[];
  const importFile=async(file:File)=>{
    const text=await file.text();
    const kind=classifyImport(file.name,text);
    if(kind==="step"){
      const ents=parseIfcStep(text);
      const metadataSaja=()=>mutate("Impor metadata IFC STEP",pp=>({...setBim(pp,{source:"ifc-step",fileName:file.name,ifcEntities:ents,revision:(pp.bim?.revision??1)+1}),hasModel:true}));
      try{
        const {muatIfc}=await import("@/bim/ifc");
        const h=await muatIfc(new TextEncoder().encode(text),{wasmPath:"/bim/ifc/"});
        if(h.elemen.length){
          mutate("Impor IFC asli (web-ifc)",pp=>({...setBim(pp,{source:"ifc-step",fileName:file.name,elements:h.elemen,ifcEntities:h.entitas,revision:(pp.bim?.revision??1)+1}),hasModel:true}));
          toast(`IFC ${h.skema} asli: ${h.elemen.length} elemen bergeometri terhubung${h.peringatan.length?` — ${h.peringatan[0]}`:""}`);
        }else if(ents.length){metadataSaja();toast(`${ents.length} entitas IFC dikenali (metadata); tidak ada elemen bergeometri — ${h.peringatan[0]??"periksa berkasnya"}`);}
        else return toast("Berkas STEP/IFC tidak memuat entitas model yang dikenali; impor dibatalkan");
      }catch{
        if(!ents.length)return toast("Berkas STEP/IFC tidak memuat entitas model yang dikenali; impor dibatalkan");
        metadataSaja();toast(`${ents.length} entitas IFC dikenali (metadata); geometri gagal dibaca web-ifc`);
      }
      return;
    }
    if(kind==="json"){
      let parsed:unknown; try{parsed=JSON.parse(text);}catch{return toast("Berkas JSON konektor tidak valid");}
      const isSnap=!!parsed&&typeof parsed==="object"&&!Array.isArray(parsed)&&("rows" in (parsed as Record<string,unknown>)||"model_id" in (parsed as Record<string,unknown>));
      if(isSnap){
        const ahspFor=(cat:string,m:WorkItem["measure"])=>(m?ruleFor(cat,m)?.ahsp??null:null);
        const applied=validateAndApplySnapshot(parsed,p.items,{mode:"upsert",ahspFor:(cat,m)=>ahspFor(cat,m)});
        if(!applied.ok)return toast(`Snapshot Revit ditolak (${applied.errors.length} galat): ${applied.errors.slice(0,2).map(e=>e.message).join("; ")} — tidak ada bacaan diterapkan`);
        const {validation,result}=applied;
        const periksa=validation.readings.filter(r=>r.quantity===null).length;
        mutate("Terapkan bacaan snapshot Revit (tervalidasi N5)",pp=>{
          const again=validateAndApplySnapshot(parsed,pp.items,{mode:"upsert",ahspFor:(cat,m)=>ahspFor(cat,m)});
          if(!again.ok)return pp;
          let items=again.result.items;
          for(const prop of again.result.creates){
            const name=`${prop.measure==="beton"?"Beton":prop.measure==="bekisting"?"Bekisting":"Pembesian"} ${prop.f.type??""} ${prop.f.level??""}`.trim();
            const id=newItemId(); const item:WorkItem={id,level:1,type:"item",name,unit:prop.unit,ahsp:prop.ahsp,el:prop.f,measure:prop.measure,vol:[{id:`${id}-snap`,ket:`Snapshot Revit · ${prop.f.cat}`,kind:"n",n:prop.quantity,src:"bim"}]};
            const gi=items.findIndex(x=>x.id===targetId);
            if(gi>=0){item.level=items[gi].level+1;const end=blockEnd(items,gi);items=[...items.slice(0,end),item,...items.slice(end)];}
            else items=[...items,{id:newItemId(),level:0,type:"group",name:"PEKERJAAN BIM"},item];
          }
          const rev=(pp.bim?.revision??1)+1;
          return {...pp,items,bim:{...(pp.bim??state),source:"revit-json" as const,fileName:file.name,revision:rev,lastSync:Date.now(),snapshot:{revision:rev,signatures:Object.fromEntries(validation.readings.map(r=>[r.uid,r.key])),takenAt:Date.now()}}};
        });
        toast(`Snapshot tervalidasi N5: ${validation.readings.length} bacaan aktif (${validation.staleRows.length} stale dikecualikan, ${periksa} Periksa tidak diterapkan) · ${result.applied.length} diperbarui, ${result.creates.length} dibuat, ${result.skipped.length} dilewati aman`);
        return;
      }
      try{const v=validateConnector(parsed);if(typeof v==="string")return toast(v);mutate("Impor model konektor",pp=>({...setBim(pp,{source:"revit-json",fileName:file.name,elements:v,revision:(pp.bim?.revision??1)+1}),hasModel:true}));toast(`${v.length} elemen konektor terhubung`);}catch{toast("Berkas JSON konektor tidak valid")}return;
    }
    toast("Berkas bukan JSON konektor ({/[) atau IFC STEP (ISO-10303-21) yang valid");
  };
  return <div className="pan">
    <div className="ptool wrap"><Box/><b>BIM Quantity Takeoff</b><span className="chip">{state.source} · revisi {state.revision}</span><span className="chip">{model.length} elemen</span>
      {state.source==="simulated"&&<label className="inline-lab">Revisi simulasi <select data-bim-revision value={state.revision} onChange={e=>mutate("Ganti revisi model simulasi",pp=>({...setBim(pp,{revision:Number(e.target.value)}),hasModel:true}))}>{[1,2,3].map(x=><option key={x} value={x}>R{x}</option>)}</select></label>}
      <label className="btn sm"><FileUp/> Revit JSON / IFC<input hidden type="file" accept=".json,.ifc" onChange={e=>e.target.files?.[0]&&importFile(e.target.files[0])}/></label>
      <button className="btn sm" onClick={snapshot}><Camera/> Snapshot</button><span className="grow"/><SimTag>{state.source==="simulated"?"ADAPTER SIMULASI":"KONEKTOR BERKAS"}</SimTag>
    </div>
    <div className="ptool"><div className="seg">{[["browser","Model browser"],["qto","Ambil kuantitas"],["saran","Saran pemetaan"],["rules","Measurement rules"],["changes",`Perubahan (${changes.length})`]].map(([k,t])=><button key={k} className={cls(tab===k&&"on")} onClick={()=>setTab(k)}>{t}</button>)}</div>
      <select value={cat} onChange={e=>setCat(e.target.value)}><option>Semua</option>{BIM_CATS.map(x=><option key={x}>{x}</option>)}</select>
      <select value={level} onChange={e=>setLevel(e.target.value)}><option>Semua</option>{levels.map(x=><option key={x}>{x}</option>)}</select>
      <label className="srch"><Search/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Mark / tipe / ID…"/></label>
      <button className="tbtn" onClick={()=>openPanel("tool.bim")}><Link2/><span className="lbl">Viewer 3D</span></button>
      <button className="tbtn" onClick={()=>openPanel("tool.bim3d")}><Box/><span className="lbl">3D IFC Asli</span></button>
    </div>
    {!p.hasModel?<Empty icon={Box} title="BIM opsional dan belum ditautkan">RAB manual tetap penuh. Tautkan model simulasi atau impor berkas konektor.<button className="btn primary" onClick={()=>mutate("Tautkan model simulasi",pp=>({...setBim(pp,{}),hasModel:true}))}>Tautkan model simulasi</button></Empty>
    :tab==="browser"?<div className="two"><div className="two-a">
      {BIM_CATS.map(k=><div key={k}><button className="nav-row l0" onClick={()=>setCat(k)}><span className="nm">{k}</span><span className="pc">{model.filter(e=>e.cat===k).length}</span></button>
      {[...new Set(model.filter(e=>e.cat===k).map(e=>`${e.level} · ${e.type}`))].map(x=><button key={x} className="nav-row" style={{paddingLeft:22}} onClick={()=>{setCat(k);setLevel(x.split(" · ")[0]);setQ(x.split(" · ")[1]);}}><span className="nm">{x}</span></button>)}</div>)}
    </div><div className="two-b"><table className="tbl hover"><thead><tr><th>ID</th><th>Mark</th><th>Kategori</th><th>Tipe</th><th>Level</th><th className="num">b×h×L</th><th>Pekerjaan terkait</th></tr></thead><tbody>
      {model.filter(e=>(cat==="Semua"||e.cat===cat)&&(level==="Semua"||e.level===level)&&(!q||`${e.id} ${e.mark} ${e.type}`.toLowerCase().includes(q.toLowerCase()))).slice(0,500).map(e=>{
        const rel=c.rows.filter(r=>r.type==="item"&&r.item.el&&matchEls(r.item.el,model).some(x=>x.id===e.id));
        return <tr key={e.id} className={cls(e.id===selEl&&"sel")} onClick={()=>{selectEl(e.id);if(rel[0])selectItem(rel[0].id,true);openPanel("tool.bim");}}><td className="code">{e.id}</td><td>{e.mark}</td><td>{e.cat}</td><td>{e.type}</td><td>{e.level}</td><td className="num">{fmt(e.b,2)}×{fmt(e.h,2)}×{fmt(e.len,2)}</td><td>{rel.map(r=>r.path).join(", ")||<span className="muted">belum dipetakan</span>}</td></tr>})}
    </tbody></table>{state.ifcEntities?.length?<div className="notice">IFC STEP: {state.ifcEntities.length} entitas dikenali. Geometri asli dibaca web-ifc di browser (impor berkas ini atau panel BIM 3D); bila hanya metadata yang terpasang, elemennya memang tanpa dimensi.</div>:null}</div></div>
    :tab==="saran"?<div className="pan-body">
      <div className="ptool wrap"><span className="muted">{suggestions.length} saran · {suggestions.filter(s=>s.status==="saran").length} dapat dipilih · {sugDecisions.length} keputusan tercatat (cakupan proyek + pekerjaan + elemen + versi + bukti + kuantitas). Saran tidak pernah mengganti volume manual, kuantitas lain, atau model — pilihan Anda hanya dicatat; harga tetap lewat pratinjau katalog/sinkronisasi.</span><span className="grow"/><button className="btn sm" disabled={!sugDecisions.length} onClick={()=>{setSugDecisions([]);toast("Keputusan saran direset untuk proyek ini");}}>Reset keputusan</button></div>
      <div className="pad-x">
        <label className="inline-lab" htmlFor="bim-ext-json" style={{display:"block"}}>Bacaan eksternal JSON (tanpa Revit — array bacaan atau snapshot N5 {"{rows:[...]}"})</label>
        <textarea id="bim-ext-json" className="ni" style={{width:"100%"}} rows={3} value={extText} onChange={e=>setExtText(e.target.value)} aria-label="Tempel JSON bacaan eksternal untuk saran pemetaan" placeholder='[{"uid":"W1","category":"Walls","typeName":"Dinding bata 10cm","level":"Lantai 1","method":"area","unit":"m²","quantity":40,"source":"revit-json","evidence":"EXT:r1:W1","version":"r1"}]'/>
        <div className="acts"><button className="btn sm primary" data-act="bim-ext-apply" aria-label="Pakai bacaan JSON eksternal untuk saran" onClick={applyExternalJson}><Check/> Pakai bacaan JSON</button><button className="btn sm" disabled={!extInputs} aria-label="Kembali memakai kuantitas model" onClick={()=>{setExtInputs(null);setExtErr(null);}}>Kembali ke model</button>{extInputs&&<span className="chip ok">{extInputs.length} bacaan eksternal aktif</span>}</div>
        {extErr&&<div className="notice bad" role="alert">{extErr}</div>}
        <p className="muted">quantity <b>null</b> tampil Periksa (tidak menjadi 0); field wajib per bacaan: uid, method, unit. Ubah kuantitas/versi sesudah memutuskan akan meminta tinjau ulang saran itu.</p>
      </div>
      {!sugInputs.length?<div className="notice">Tidak ada kuantitas eksternal/simulasi pada model aktif — tautkan model atau impor snapshot Revit terlebih dahulu.</div>
      :<table className="tbl hover"><thead><tr><th>Aturan</th><th>Asal</th><th>Pekerjaan</th><th className="num">Kuantitas</th><th>Satuan</th><th>Status</th><th>Alasan</th><th>Pilihan</th></tr></thead><tbody>
      {suggestions.map(s=>{const itm=s.itemId?p.items.find(x=>x.id===s.itemId):undefined;return <tr key={s.id}><td><b className="code">{s.ruleId}</b> {s.title}<div className="muted">Sumber {s.sumberNo} · WBS {s.wbs}</div><div className="muted" title={s.criteria}>Kriteria: {s.criteria}</div></td><td>{s.origin}</td><td>{itm?`${itm.name} (${itm.id})`:"Calon pekerjaan baru"}</td><td className="num b">{s.quantity===null?"— Periksa":fmt(s.quantity,3)}</td><td>{s.unit}{s.expectedUnit!==s.unit&&<span className="muted"> (diminta {s.expectedUnit})</span>}</td><td><span className={cls("chip",s.status==="saran"?"ok":s.status==="duplikat"||s.status==="stale"?"err":"warn")}>{s.status}</span></td><td className="why">{s.reason}</td><td><button className="btn sm" disabled={s.status!=="saran"} aria-label={`Pilih saran ${s.ruleId} ${s.title}`} onClick={()=>decideSuggestion(s,"pilih")}>Pilih</button> <button className="btn sm" disabled={s.status!=="saran"} aria-label={`Tolak saran ${s.ruleId} ${s.title}`} onClick={()=>decideSuggestion(s,"tolak")}>Tolak</button></td></tr>})}
      </tbody></table>}
    </div>
    :tab==="rules"?<div className="pan-body"><table className="tbl"><thead><tr><th>Aktif</th><th>Aturan</th><th>Kondisi seleksi</th><th>Besaran</th><th>Sat</th><th>AHSP tujuan</th><th className="num">Rasio besi kg/m³</th></tr></thead><tbody>
      {RULES.map(r=>{const ov=state.rules?.find(x=>x.id===r.id);const patch=(x:object)=>mutate(`Ubah ${r.id}`,pp=>setBim(pp,{rules:[...(pp.bim?.rules??[]).filter(z=>z.id!==r.id),{id:r.id,...ov,...x}]}));
      return <tr key={r.id}><td><input type="checkbox" checked={ov?.enabled!==false} onChange={e=>patch({enabled:e.target.checked})}/></td><td className="code">{r.id}</td><td>{r.cat} · semua tipe/level yang dipilih</td><td>{r.besaran}</td><td>{r.unit}</td><td><select className="ni" value={ov?.ahsp||r.ahsp} onChange={e=>patch({ahsp:e.target.value})}>{projectAhsp(p).map(a=><option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}</select></td><td>{r.measure==="besi"?<NumInput value={ov?.steelRatio??Number(r.besaran.match(/× (\\d+)/)?.[1]??120)} onCommit={v=>patch({steelRatio:v})}/>:"—"}</td></tr>})}
    </tbody></table></div>
    :tab==="changes"?<div className="pan-body pad">
      {!state.snapshot?<Empty title="Belum ada snapshot pembanding">Simpan snapshot, ganti revisi atau impor model baru, lalu perubahan elemen terdaftar di sini.<button className="btn" onClick={snapshot}>Simpan snapshot sekarang</button></Empty>
      :<><div className="kpi-grid"><div><span>Snapshot</span><b>R{state.snapshot.revision}</b></div><div><span>Aktif</span><b>R{state.revision}</b></div><div><span>Berubah</span><b>{changes.filter(x=>x.kind==="berubah").length}</b></div><div><span>Baru / hilang</span><b>{changes.filter(x=>x.kind==="baru").length} / {changes.filter(x=>x.kind==="hilang").length}</b></div><div><span>Pemetaan duplikat</span><b>{duplicates.length}</b></div></div>
      {duplicates.length>0&&<div className="notice bad"><TriangleAlert/> {duplicates.map(([k,v])=>`${k}: ${v.length} baris`).join("; ")}</div>}
      <div className="addbar"><button className="btn primary sm" disabled={!changes.length} onClick={()=>apply("update-only")}><RefreshCw/> Perbarui kuantitas terpetakan</button><span className="muted">Baris lama diperbarui berdasarkan kategori + tipe + level + besaran; volume BBS/manual terlindungi, pemetaan ambigu dilewati, dan tidak ada baris baru dibuat.</span></div>
      <table className="tbl"><thead><tr><th>Jenis</th><th>ID</th><th>Elemen</th></tr></thead><tbody>{changes.map(x=><tr key={`${x.kind}${x.id}`}><td><span className={cls("chip",x.kind!=="berubah"&&"warn")}>{x.kind}</span></td><td className="code">{x.id}</td><td>{x.label}</td></tr>)}</tbody></table></>}
    </div>
    :<>
      <div className="ptool wrap"><label className="inline-lab">Bab tujuan <select value={targetId} onChange={e=>setTarget(e.target.value)}>{groups.map(g=><option key={g.id} value={g.id}>{g.no} {g.name}</option>)}</select></label>
      <span className="muted">{proposals.length} kombinasi · {proposals.filter(x=>x.existing.length).length} sudah terpetakan · {duplicates.length} duplikat terdeteksi · {protectedKeys.size} terlindungi · {ambiguousKeys.size} ambigu</span><span className="grow"/><button className="btn primary sm" onClick={()=>apply("upsert")}><Check/> Sinkronkan hasil filter</button></div>
      <div className="pan-body"><table className="tbl hover"><thead><tr><th>Kategori</th><th>Tipe</th><th>Level</th><th>Besaran</th><th className="num">Elemen</th><th className="num">Kuantitas</th><th>Sat</th><th>AHSP</th><th>Status</th><th/></tr></thead><tbody>
      {proposals.map(x=><tr key={x.key} className={cls(x.existing.some(it=>it.id===sel)&&"sel")}><td>{x.f.cat}</td><td>{x.f.type}</td><td>{x.f.level}</td><td>{x.rule.measure} · {x.rule.besaran}</td><td className="num">{x.els.length}</td><td className="num b">{fmt(x.qty,3)}</td><td>{x.rule.unit}</td><td className="code">{x.ov?.ahsp||x.rule.ahsp}</td><td>{x.existing.length>1?<span className="chip err">duplikat {x.existing.length}</span>:ambiguousKeys.has(x.key)?<span className="chip err">ambigu — dilewati</span>:protectedKeys.has(x.key)?<span className="chip warn">terlindungi (BBS/manual)</span>:x.existing.length?<span className="chip ok">terpetakan</span>:<span className="chip warn">baru</span>}</td><td><button className="btn sm" onClick={()=>apply("upsert",x.key)}>{x.existing.length?"Perbarui":"Ambil"}</button></td></tr>)}
      </tbody></table></div>
    </>}
  </div>;
}
