"use client";
import { useMemo, useState } from "react";
import { BookOpen, Copy, Database, Plus, Search, Trash2 } from "lucide-react";
import { cls } from "@/core/cls";
import { fmt, rp } from "@/core/format";
import { PRICE_BOOKS, priceBook } from "@/data/master";
import { ahspByCode, ahspCalc, ahspUsage, ohpPct, projectAhsp, projectResources, resourceNeeds } from "@/domain/compute";
import { activityResources, barWeightPerM, bbsLength, bbsTotal, bbsWeight, suggestedDurationWeeks } from "@/domain/integration";
import { previewPriceBookChange } from "@/domain/priceExplorer";
import { applyBbsVolume } from "@/adapters/bim";
import type { Ahsp, BbsRow, Resource } from "@/domain/types";
import { mutate, newItemId, revisionBlockStore, useComputed, useProject } from "@/state/project";
import { openPanel } from "@/state/layout";
import { selectItem, usePUi, useSel, useUi } from "@/state/ui";
import { toast } from "@/state/app";
import { ContextBar, Empty, SimTag, useCtxRow, type PanelProps } from "./common";
import { AhspTable, NumInput, TextInput } from "./estimasi";
import { matchAhspQuery } from "./gridIO";
import { UniversalTag } from "./UniversalIdentity";
import { TrHsdImportSection } from "./UniversalHsd";
import { HsdStudioPanel } from "./HsdStudioPanel";
import { reference } from "./universalReference";
import { ahspMatchesUniversalQuery, applyInternalPrice, resourceMatchesUniversalQuery, universalCoverage } from "./universalHsdView";
import { RabPustaka } from "./RabPustaka";

const uid = (p:string)=>`${p}-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random()*999)}`;

export function DatabaseDoc(_: PanelProps) {
  const p=useProject(), c=useComputed(), sel=useSel();
  // Tab proyek baru dibuka pada AHSP Nasional (tab pertama); pilihan pengguna per proyek dipertahankan sesudahnya.
  const [tab,setTab]=usePUi("dbdoc.tab","nasional");
  const [q,setQ]=useUi("dbdoc.q","");
  const [pick,setPick]=useUi("dbdoc.pick","B.02");
  const [kind,setKind]=useUi("dbdoc.kind","semua");
  const [newRes,setNewRes]=useState({name:"",unit:"m³",price:0,kind:"bahan" as Resource["kind"]});
  const [pendingBookId,setPendingBookId]=useState<string|null>(null);
  if(!p||!c)return null;
  const ahsp=projectAhsp(p), resources=projectResources(p), pc=ohpPct(p), ql=q.trim().toLowerCase();
  const uRefs=reference(), uCoverage=universalCoverage(uRefs,resources);
  const current=ahspByCode(p,pick) ?? ahsp[0];
  const custom=!!current && p.customAhsp?.some(a=>a.code===current.code);
  const book=priceBook(p.info.priceBookId);
  // Gerbang pratinjau buku simulasi (fix akhir-2): ganti wilayah/periode TIDAK langsung
  // mengubah subtotal — faktor hanya bergerak sesudah jumlah/delta dilihat & disetujui.
  const pendingPreview=pendingBookId?previewPriceBookChange(p,pendingBookId):null;
  const applyPendingBook=()=>{ if(!pendingPreview)return; const b=priceBook(pendingPreview.toId); const applied=mutate("Ganti buku harga simulasi",pp=>({...pp,info:{...pp.info,priceBookId:b.id,sumberHarga:`${b.source} · ${b.region} · ${b.period}`}})); if(!applied){ toast(revisionBlockStore.get().reason??"Pergantian buku ditolak — pratinjau tetap terbuka"); return; } setPendingBookId(null); toast("Buku harga simulasi diganti — satu Ctrl+Z untuk mengembalikan"); };
  const cancelPendingBook=()=>{ setPendingBookId(null); toast("Pergantian buku dibatalkan — subtotal simulasi tidak berubah"); };
  const updateAhsp=(patch:Partial<Ahsp>,label="Ubah AHSP proyek")=>mutate(label,pp=>({...pp,customAhsp:(pp.customAhsp??[]).map(a=>a.code===current.code?{...a,...patch}:a)}));
  const clone=()=>{
    if(!current)return;
    let n=1,code=`${current.code}-P${n}`; while(ahspByCode(p,code))code=`${current.code}-P${++n}`;
    const applied=mutate(`Buat AHSP proyek ${code}`,pp=>({...pp,customAhsp:[...(pp.customAhsp??[]),{...current,code,name:`${current.name} (proyek)`,comps:current.comps.map(x=>[...x] as [string,number])}]}));
    if(!applied){ toast(revisionBlockStore.get().reason??"Pembuatan AHSP proyek ditolak — tidak ada perubahan"); return; }
    setPick(code); toast(`${code} dibuat di database proyek; master tidak berubah`);
  };
  const usage=current?ahspUsage(c,current.code):[];
  const curCalc=current?ahspCalc(current.code,pc,p.priceOv,p):null;
  const curProblems:string[]=[];
  if(curCalc?.empty)curProblems.push(`AHSP ${current?.code} belum memiliki komponen — harga satuan Rp0`);
  if(curCalc&&curCalc.missing.length)curProblems.push(`Komponen hilang: ${curCalc.missing.join(", ")}`);
  if(curCalc&&curCalc.badCoef.length)curProblems.push(`Koefisien tidak sah: ${curCalc.badCoef.join(", ")}`);
  if(curCalc?.allZeroCoef)curProblems.push(`Semua koefisien nol: ${current?.comps.map(x=>x[0]).join(", ")}`);
  if(curCalc&&curCalc.badPrice.length)curProblems.push(`Harga efektif tidak positif: ${curCalc.badPrice.join(", ")}`);
  // HSP daftar: bedakan tidak ditemukan / belum sah / nol nyata (jangan tulis 0 untuk semua).
  const hspInfo=(code:string):{text:string;title:string}=>{
    if(!ahspByCode(p,code))return{text:"tidak ada",title:`Kode AHSP ${code} tidak ditemukan di database proyek`};
    const calc=ahspCalc(code,pc,p.priceOv,p);
    if(!calc)return{text:"belum dihitung",title:"AHSP tidak dapat dihitung mesin proyek"};
    const masalah=[
      calc.empty?"tanpa komponen":"",
      calc.missing.length?`komponen hilang: ${calc.missing.join(", ")}`:"",
      calc.badCoef.length?`koefisien tidak sah: ${calc.badCoef.join(", ")}`:"",
      calc.allZeroCoef?"semua koefisien nol":"",
      calc.badPrice.length?`harga tidak positif: ${calc.badPrice.join(", ")}`:"",
    ].filter(Boolean);
    if(masalah.length)return{text:calc.total>0?`${fmt(calc.total,0)}?`:"belum",title:`HSP belum sah: ${masalah.join("; ")}`};
    return{text:fmt(calc.total,0),title:calc.total===0?"HSP nol nyata (komponen lengkap, koefisien dan harga sah)":"HSP dari mesin proyek (bukan next_compute)"};
  };
  return <div className="pan">
    <div className="ptool wrap">
      <Database/><b>Database harga</b>
      <label className="inline-lab">Wilayah / periode
        <select data-price-book aria-label="Buku harga simulasi (wilayah/periode) — perubahan menunda sampai pratinjau disetujui" value={pendingPreview?pendingPreview.toId:book.id} onChange={e=>setPendingBookId(e.target.value===book.id?null:e.target.value)}>
          {PRICE_BOOKS.map(b=><option key={b.id} value={b.id}>{b.region} · {b.period} · ×{fmt(b.factor,2)}</option>)}
        </select>
      </label>
      <span className="chip">Master baca-saja</span><span className="chip">{(p.customAhsp??[]).length} AHSP proyek</span><span className="chip">{Object.keys(p.priceOv??{}).length} override</span>
      <span className="chip" data-universal-ref={uCoverage.reference?"terpasang":"belum"} title={uCoverage.reference?"Padanan kode universal dari referensi A1 (universalOf A3)":"JSON referensi A1 belum terpasang; semua sumber daya berstatus belum dipetakan"}>{uCoverage.reference?`${uCoverage.mapped} kode universal · ${uCoverage.unmapped} belum`:"Referensi universal belum tersedia"}</span>
      <span className="grow"/><button type="button" className="tbtn" aria-label="Buka penjelajah pustaka harga" title="Kebutuhan harga RAB aktif, jelajah pustaka lokal, bukti jejak, review read-only" onClick={()=>openPanel("tool.pustaka")}><BookOpen/> Penjelajah pustaka</button><SimTag>BUKU HARGA SIMULASI</SimTag>
    </div>
    {pendingPreview&&<div className="notice" data-book-preview role="alert"><span><b>Pratinjau buku simulasi:</b> {priceBook(pendingPreview.fromId).region} ×{fmt(pendingPreview.factorFrom,2)} → {priceBook(pendingPreview.toId).region} · {priceBook(pendingPreview.toId).period} ×{fmt(pendingPreview.factorTo,2)}. Subtotal simulasi Rp{rp(pendingPreview.before)} → <b>Rp{rp(pendingPreview.after)}</b> (Δ {pendingPreview.delta>0?"+":""}Rp{rp(pendingPreview.delta)}). Harga manual ({pendingPreview.overridden} override), pin snapshot ({pendingPreview.pinned}), jejak katalog ({pendingPreview.traced}), dan harga langsung tidak berubah — hanya harga master terbuka yang ikut faktor.</span><button type="button" className="btn sm primary" data-act="book-apply" onClick={applyPendingBook}>Terapkan buku</button><button type="button" className="btn sm" data-act="book-cancel" onClick={cancelPendingBook}>Batal</button></div>}
    <div className="ptool">
      <div className="seg">{[["nasional","AHSP Nasional"],["ahsp","AHSP"],["harga","Harga dasar"],["hsd-wilayah","HSD Wilayah & Impor"],["telusur","Keterlacakan"],["hsd","HSD bersama"]].map(([k,t])=><button key={k} className={cls(tab===k&&"on")} onClick={()=>setTab(k)}>{t}</button>)}</div>
      {tab!=="nasional"&&<label className="srch"><Search/><input value={q} placeholder="Cari kode universal, ID lama / uraian…" onChange={e=>setQ(e.target.value)}/></label>}
      {tab==="harga"&&<select value={kind} onChange={e=>setKind(e.target.value)}><option value="semua">Semua</option><option value="upah">Tenaga kerja</option><option value="bahan">Material</option><option value="alat">Peralatan</option></select>}
      <span className="muted">Overhead {p.info.overhead}% + keuntungan {p.info.profit}% = {pc}%</span>
    </div>
    {tab==="nasional" ? <RabPustaka panelId={_.panelId}/> : tab==="harga" ? <div className="pan-body">
      <div className="addbar">
        <select value={newRes.kind} onChange={e=>setNewRes({...newRes,kind:e.target.value as Resource["kind"]})}><option value="upah">Tenaga</option><option value="bahan">Material</option><option value="alat">Alat</option></select>
        <input aria-label="Nama sumber daya" placeholder="Nama sumber daya proyek" value={newRes.name} onChange={e=>setNewRes({...newRes,name:e.target.value})}/>
        <input aria-label="Satuan" style={{width:64}} value={newRes.unit} onChange={e=>setNewRes({...newRes,unit:e.target.value})}/>
        <input aria-label="Harga" type="number" style={{width:110}} value={newRes.price||""} placeholder="Harga" onChange={e=>setNewRes({...newRes,price:Number(e.target.value)})}/>
        <button className="btn sm" disabled={!newRes.name.trim()||newRes.price<=0} onClick={()=>{const id=uid("CUS");mutate("Tambah sumber daya proyek",pp=>({...pp,customResources:[...(pp.customResources??[]),{id,...newRes,name:newRes.name.trim()}]}));setNewRes({...newRes,name:"",price:0});}}><Plus/> Sumber daya proyek</button>
      </div>
      <table className="tbl hover"><thead><tr><th>ID lama</th><th>Kode universal</th><th>Jenis</th><th>Uraian</th><th>Sat</th><th className="num">Master</th><th className="num">Buku harga</th><th className="num">Efektif proyek</th><th>Asal</th><th/></tr></thead><tbody>
      {resources.filter(r=>(kind==="semua"||r.kind===kind)&&(!ql||r.name.toLowerCase().includes(ql)||r.id.toLowerCase().includes(ql)||resourceMatchesUniversalQuery(r,q,uRefs))).map(r=>{
        const isCustom=p.customResources?.some(x=>x.id===r.id), bookPrice=r.price*book.factor;
        return <tr key={r.id}><td className="code">{r.id}</td><td><UniversalTag resource={r} refs={uRefs}/></td><td>{r.kind}</td><td>{r.name}</td><td>{r.unit}</td><td className="num">{fmt(r.price,0)}</td><td className="num">{fmt(bookPrice,0)}</td>
        <td><NumInput value={p.priceOv?.[r.id]??bookPrice} onCommit={v=>{let reason="";const applied=mutate(`Penyesuaian harga ${r.id}`,pp=>{const next=applyInternalPrice(pp,r.id,v,bookPrice);if(next===pp)reason="Harga tidak berubah (sama dengan nilai berlaku) atau tidak sah";return next;});if(!applied&&reason)toast(reason);}}/></td>
        <td>{p.priceOv?.[r.id]!==undefined?<span className="chip warn">override proyek</span>:isCustom?<span className="chip">proyek</span>:book.id}</td>
        <td>{isCustom&&<button className="xbtn" title="Hapus sumber daya proyek bila tidak dipakai" onClick={()=>{if(ahsp.some(a=>a.comps.some(x=>x[0]===r.id)))return toast("Masih dipakai AHSP; lepaskan komponennya dulu");mutate("Hapus sumber daya proyek",pp=>({...pp,customResources:(pp.customResources??[]).filter(x=>x.id!==r.id)}));}}><Trash2/></button>}</td></tr>})}
      </tbody></table></div>
    : tab==="telusur" ? <div className="pan-body pad">
      <div className="sub-h">Harga dapat ditelusuri tanpa membuka jendela baru</div>
      <p className="muted">Buku aktif <b>{book.region}, {book.period}</b> ({book.source}, faktor {fmt(book.factor,2)}). Override dan data custom hanya hidup di proyek ini dan ikut undo/redo serta ekspor proyek.</p>
      <table className="tbl hover"><thead><tr><th>AHSP</th><th>Uraian</th><th className="num">Dipakai</th><th className="num">HSP efektif</th><th>Komponen override</th></tr></thead><tbody>
      {ahsp.map(a=>{const u=ahspUsage(c,a.code),calc=ahspCalc(a.code,pc,p.priceOv,p);if(!u.length&&!p.customAhsp?.some(x=>x.code===a.code))return null;const h=hspInfo(a.code);return <tr key={a.code} onClick={()=>{setPick(a.code);setTab("ahsp");}}><td className="code">{a.code}</td><td>{a.name}</td><td className="num">{u.length}</td><td className="num" title={h.title}>{h.text}</td><td>{calc?.lines.filter(x=>x.overridden).map(x=>x.r.id).join(", ")||"—"}</td></tr>})}
      </tbody></table></div>
    : tab==="hsd-wilayah" ? <HsdStudioPanel panelId={_.panelId}/>
    : tab==="hsd" ? <TrHsdImportSection/>
    : <div className="two">
      <div className="two-a"><table className="tbl hover"><thead><tr><th>Kode</th><th>Analisa</th><th>Sat</th><th className="num">HSP</th><th className="num">Pakai</th></tr></thead><tbody>
        {ahsp.filter(a=>matchAhspQuery(a.code,a.name,q)||ahspMatchesUniversalQuery(resources,a.comps,q,uRefs)).map(a=>{const h=hspInfo(a.code);return <tr key={a.code} className={cls(a.code===current?.code&&"sel")} onClick={()=>setPick(a.code)}><td className="code">{a.code}{p.customAhsp?.some(x=>x.code===a.code)&&<i className="tg">P</i>}</td><td>{a.name}</td><td>{a.unit}</td><td className="num" title={h.title}>{h.text}</td><td className="num">{ahspUsage(c,a.code).length||"—"}</td></tr>})}
      </tbody></table></div>
      <div className="two-b">{current&&<>
        <div className="ahsp-head"><b>{current.code}</b>{custom?<><TextInput value={current.name} onCommit={v=>updateAhsp({name:v})}/><TextInput value={current.unit} onCommit={v=>updateAhsp({unit:v})}/></>:<><span>{current.name}</span><em>per {current.unit} · master</em></>}
          <span className="grow"/><button className="btn sm" data-act="clone-ahsp" onClick={clone}><Copy/> Salin ke proyek</button>
          {custom&&<button className="btn sm" onClick={()=>{if(usage.length)return toast(`Masih dipakai ${usage.length} pekerjaan`);mutate("Hapus AHSP proyek",pp=>({...pp,customAhsp:(pp.customAhsp??[]).filter(a=>a.code!==current.code)}));setPick("B.02");}}>Hapus</button>}
        </div>
        {curProblems.length>0&&<div className="notice" data-ahsp-issues role="alert">{curProblems.join(" · ")} — pekerjaan pemakai AHSP ini ditandai galat dan keluaran final diblokir sampai diperbaiki. Menghapus komponen terakhir dapat dipulihkan dengan undo (Ctrl+Z).</div>}
        {custom?<div className="pan-body">
          <div className="addbar"><select id="db-add-comp" defaultValue={resources[0]?.id}>{resources.map(r=><option key={r.id} value={r.id}>{r.id} · {r.name} ({r.unit})</option>)}</select>
          <button className="btn sm" onClick={()=>{const id=(document.getElementById("db-add-comp") as HTMLSelectElement).value;if(current.comps.some(x=>x[0]===id))return toast("Komponen sudah ada");updateAhsp({comps:[...current.comps,[id,1]]},"Tambah komponen AHSP");}}><Plus/> Komponen</button></div>
          <table className="tbl"><thead><tr><th>Kode</th><th>Komponen</th><th>Jenis</th><th>Sat</th><th className="num">Koefisien</th><th/></tr></thead><tbody>
          {current.comps.map(([id,coef],i)=>{const r=resources.find(x=>x.id===id);return <tr key={id} className={cls(!r&&"neg")}><td className="code">{id}{r&&<UniversalTag resource={r} refs={uRefs}/>}</td><td>{r?r.name:<span className="chip warn" data-missing-comp={id}>Referensi hilang: {id}</span>}</td><td>{r?.kind}</td><td>{r?.unit}</td><td><NumInput value={coef} onCommit={v=>updateAhsp({comps:current.comps.map((x,j)=>j===i?[x[0],Math.max(0,v)]:x)},"Ubah koefisien AHSP")}/></td><td><button className="xbtn" onClick={()=>{const last=current.comps.length===1;updateAhsp({comps:current.comps.filter((_,j)=>j!==i)},"Hapus komponen AHSP");if(last)toast("Komponen terakhir dihapus — AHSP kini kosong (galat; final diblokir). Ctrl+Z untuk memulihkan.");}}><Trash2/></button></td></tr>})}
          </tbody></table><AhspTable code={current.code} pct={pc} priceOv={p.priceOv}/>
        </div>:<AhspTable code={current.code} pct={pc} priceOv={p.priceOv}/>}
        <div className="sub-h pad-x">Satu AHSP dipakai {usage.length} pekerjaan</div>
        <table className="tbl hover"><tbody>{usage.map(u=><tr key={u.id} className={cls(u.id===sel&&"sel")} onClick={()=>{openPanel("doc.rab");selectItem(u.id,true);}}><td className="code">{u.path}</td><td>{u.name}</td><td className="num">{fmt(u.volume,2)} {u.unit}</td><td className="num">{fmt(u.total,0)}</td></tr>)}</tbody></table>
      </>}</div>
    </div>}
  </div>;
}

export function BbsPanel({panelId}:PanelProps){
  const {p,c,row}=useCtxRow(panelId);
  if(!p||!c)return null;
  if(!row||row.type!=="item")return <div className="pan"><ContextBar panelId={panelId} row={row}/><Empty title="Pilih pekerjaan pembesian untuk membuat Bar Bending Schedule"/></div>;
  const rows=(p.bbs??[]).filter(r=>r.itemId===row.id), total=bbsTotal(rows);
  const update=(id:string,patch:Partial<BbsRow>)=>mutate("Ubah BBS",pp=>({...pp,bbs:(pp.bbs??[]).map(r=>r.id===id?{...r,...patch}:r)}),row.id);
  const add=(preset?:Partial<BbsRow>)=>mutate("Tambah batang BBS",pp=>({...pp,bbs:[...(pp.bbs??[]),{id:uid("BBS"),itemId:row.id,mark:`B${rows.length+1}`,diameter:16,shape:"Lurus + kait",a:6,b:0,c:0,hook:.3,lap:0,qty:4,...preset}]}),row.id);
  return <div className="pan"><ContextBar panelId={panelId} row={row} extra={<button className="btn sm" onClick={()=>add()}><Plus/> Batang</button>}/>
    <div className="ptool wrap"><button className="btn sm" onClick={()=>add({mark:"Sengkang",diameter:8,shape:"Sengkang tertutup",a:.26,b:.46,c:.26,hook:.12,qty:31})}>Preset sengkang</button><button className="btn sm" onClick={()=>add({mark:"Tulangan utama",diameter:16,shape:"Lurus + kait",a:6,hook:.3,qty:6})}>Preset utama</button><span className="muted" title="Satu rumus dari domain/integration.ts barWeightPerM — tidak ada rumus kedua di panel ini">Berat = panjang (m) × jumlah × kg/m · kg/m = 0,006165 × d² (integration.ts; cocok CSV teoretis ZIP, D10 0,6165 kg/m)</span><span className="grow"/><span className="muted">Total belum mengubah volume:</span><b>{fmt(total,2)} kg</b>{rows.length>0&&<span className="muted">· volume baris kini {fmt(row.volume,2)} {row.unit||""} — berubah hanya bila Terapkan ditekan</span>}
    <button className="btn sm primary" data-act="apply-bbs" disabled={!rows.length} onClick={()=>{const applied=mutate("Terapkan total BBS ke volume",pp=>{const rs=(pp.bbs??[]).filter(r=>r.itemId===row.id);if(!rs.length)return pp;const t=bbsTotal(rs);return {...pp,items:pp.items.map(it=>it.id!==row.id?it:applyBbsVolume(it,rs.length,t))};},row.id);if(!applied)toast(revisionBlockStore.get().reason??"Total BBS tidak diterapkan — volume tidak berubah");}}>Terapkan ke volume</button></div>
    <div className="pan-body">{rows.length?<table className="tbl"><thead><tr><th>Mark</th><th className="num">Ø mm</th><th className="num">kg/m</th><th>Bentuk</th>{["A","B","C","Kait","Lap"].map(x=><th className="num" key={x}>{x} m</th>)}<th className="num">Jml</th><th className="num">Panjang/btg (m)</th><th className="num">Berat kg</th><th/></tr></thead><tbody>
      {rows.map(r=><tr key={r.id}><td><TextInput value={r.mark} onCommit={v=>update(r.id,{mark:v})}/></td><td><NumInput value={r.diameter} onCommit={v=>update(r.id,{diameter:Math.max(1,v)})}/></td><td className="num" title="barWeightPerM(diameter) dari domain/integration.ts">{r.diameter>0?fmt(barWeightPerM(r.diameter),4):"—"}</td><td><select className="ni" value={r.shape} onChange={e=>update(r.id,{shape:e.target.value})}>{["Lurus","Lurus + kait","Tekuk L","Tekuk U","Sengkang tertutup","Crank"].map(x=><option key={x}>{x}</option>)}</select></td>
      {(["a","b","c","hook","lap","qty"] as const).map(k=><td key={k}><NumInput value={r[k]} onCommit={v=>update(r.id,{[k]:Math.max(0,v)})}/></td>)}
      <td className="num">{fmt(bbsLength(r),2)}</td><td className="num b">{fmt(bbsWeight(r),2)}</td><td><button className="xbtn" onClick={()=>mutate("Hapus batang BBS",pp=>({...pp,bbs:(pp.bbs??[]).filter(x=>x.id!==r.id)}),row.id)}><Trash2/></button></td></tr>)}
      </tbody><tfoot><tr className="grand"><td colSpan={12}>Total pembesian (belum mengubah volume sampai Terapkan)</td><td className="num">{fmt(total,2)} kg</td><td/></tr></tfoot></table>:<Empty title="Belum ada Bar Bending Schedule">Tambahkan batang atau gunakan preset. Total baru masuk RAB setelah Anda menekan Terapkan.</Empty>}</div>
  </div>;
}

export function ResourcePanel({panelId}:PanelProps){
  const {p,c,row}=useCtxRow(panelId); const [q,setQ]=useState(""); const [kind,setKind]=useState("semua");
  const needs=useMemo(()=>p?resourceNeeds(p):[],[p]);
  if(!p||!c)return null;
  const technical=row?activityResources(p,c,row.id):null;
  const crew=row?(p.schedule?.crew?.[row.id]??8):8;
  return <div className="pan"><ContextBar panelId={panelId} row={row}/>
    {row&&technical&&<div className="kpi-grid">
      <div><span>Pekerjaan turunan</span><b>{technical.items}</b></div><div><span>Tenaga kerja</span><b>{fmt(technical.laborOH,1)} OH</b></div>
      <div><span>Material</span><b>Rp {rp(technical.material)}</b></div><div><span>Peralatan</span><b>Rp {rp(technical.equipment)}</b></div>
      <div><span>Regu</span><NumInput value={crew} onCommit={v=>mutate("Ubah regu kerja",pp=>({...pp,schedule:{...(pp.schedule??{}),crew:{...(pp.schedule?.crew??{}),[row.id]:Math.max(1,v)}}}),row.id)}/></div>
      <div><span>Durasi teknis</span><b>{suggestedDurationWeeks(p,c,row.id,crew)?`${fmt(suggestedDurationWeeks(p,c,row.id,crew)!,2)} minggu`:"—"}</b></div>
    </div>}
    <div className="ptool"><label className="srch"><Search/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Cari kebutuhan…"/></label><select value={kind} onChange={e=>setKind(e.target.value)}><option value="semua">Semua</option><option value="upah">Tenaga kerja</option><option value="bahan">Material</option><option value="alat">Peralatan</option></select><span className="muted">Σ volume RAB × koefisien AHSP</span></div>
    <div className="pan-body"><table className="tbl"><thead><tr><th>Kode</th><th>Sumber daya</th><th>Jenis</th><th>Sat</th><th className="num">Kebutuhan</th><th className="num">Harga efektif</th><th className="num">Nilai</th></tr></thead><tbody>
    {needs.filter(n=>(kind==="semua"||n.r.kind===kind)&&(!q||n.r.name.toLowerCase().includes(q.toLowerCase())||n.r.id.toLowerCase().includes(q.toLowerCase()))).map(n=><tr key={n.r.id}><td className="code">{n.r.id}</td><td>{n.r.name}</td><td>{n.r.kind}</td><td>{n.r.unit}</td><td className="num b">{fmt(n.qty,3)}</td><td className="num">{fmt(n.qty?n.amount/n.qty:0,0)}</td><td className="num">{fmt(n.amount,0)}</td></tr>)}
    </tbody><tfoot><tr className="grand"><td colSpan={6}>Nilai kebutuhan dari AHSP</td><td className="num">Rp {rp(needs.reduce((s,n)=>s+n.amount,0))}</td></tr></tfoot></table></div>
  </div>;
}
