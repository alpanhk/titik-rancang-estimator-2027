"use client";
import { useState } from "react";
import { Archive, Download, FileSpreadsheet, Gauge, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { buildNextComputeRequest, summarizeViaVersioned, useVersionedSummary, type VersionedSummary } from "@/adapters/compute";
import { buildSpreadsheetMl, exportTaxMarker, rabSummaryFooterRows } from "./exportFiles";
import { isDesktop } from "@/adapters/desktop";
import { convertNextJsonCopy, type ConvertResult } from "@/adapters/n4JsonConverter";
import { assessNextExport, exportNextXlsx, pickXlsxExportPath } from "@/adapters/xlsx";
import { fmt, rp } from "@/core/format";
import { activities, projectAhsp, resourceNeeds } from "@/domain/compute";
import { bbsWeight, cashFlow, criticalPath, earnedValue, projectHealth } from "@/domain/integration";
import { exportReadiness } from "@/domain/revisionGuard";
import type { Project } from "@/domain/types";
import { appStore, openDialog, toast } from "@/state/app";
import { SCHEMA, defaultProjectFileName, exportProjectFile, loadBenchProject, projectDrafts, projectStore, recoverProjectDraft, runBench, saveProjectNowLocked, useComputed, useProject, verifyProjectPersisted } from "@/state/project";
import { openPanel } from "@/state/layout";
import { analyzePaste } from "./gridIO";
import { PustakaImpor } from "./PustakaImpor";
import type { PanelProps } from "./common";

function downloadExcel(p:Project,computed:NonNullable<ReturnType<typeof useComputed>>,sum:VersionedSummary,draft=false):boolean{
  try{
  const ev=earnedValue(p),cpm=criticalPath(p);
  const sheets=[
    {name:"RAB",widths:[6,10,12,62,12,8,12,16,18,12,10],wrapColumn:3,rows:[["No","WBS","Kode","Uraian","AHSP","Satuan","Volume","Harga satuan","Jumlah","Sumber volume","Pajak"],...computed.rows.map(r=>[r.no,r.path,r.item.code??"",r.name,r.ahsp,r.unit,r.type==="item"?r.volume:"",r.type==="item"?r.price:"",r.total,r.src,exportTaxMarker(r.item)]),[],...rabSummaryFooterRows(sum)]},
    {name:"AHSP",rows:[["Kode","Uraian","Satuan","Komponen","Koefisien"],...projectAhsp(p).flatMap(a=>a.comps.map(([id,k])=>[a.code,a.name,a.unit,id,k]))]},
    {name:"Kebutuhan",rows:[["Kode","Sumber daya","Jenis","Satuan","Kebutuhan","Nilai"],...resourceNeeds(p).map(n=>[n.r.id,n.r.name,n.r.kind,n.r.unit,n.qty,n.amount])]},
    {name:"BBS",rows:[["Pekerjaan","Mark","Diameter","Bentuk","A","B","C","Kait","Lap","Jumlah","Berat kg"],...(p.bbs??[]).map(r=>[computed.byId.get(r.itemId)?.name??r.itemId,r.mark,r.diameter,r.shape,r.a,r.b,r.c,r.hook,r.lap,r.qty,bbsWeight(r)])]},
    {name:"Jadwal",rows:[["WBS","Aktivitas","Mulai","Selesai","Progres %","Float","Kritis","RAP","Aktual"],...activities(p).map(a=>[a.row.no,a.row.name,a.start,a.end,a.prog,cpm.nodes.get(a.id)?.float??"",cpm.nodes.get(a.id)?.critical?"Ya":"",a.row.totalDirect,a.actual])]},
    {name:"Cash flow",rows:[["Minggu","Rencana","Aktual","Tagihan","Pembayaran","Bersih","Kumulatif"],...cashFlow(p).map(w=>[w.week+1,w.planned,w.actual,w.billing,w.payment,w.net,w.cumulative])]},
    {name:"EVM",rows:[["Indikator","Nilai"],["BAC",ev.bac],["PV",ev.pv],["EV",ev.ev],["AC",ev.ac],["CPI",ev.cpi],["SPI",ev.spi],["EAC",ev.eac],["ETC",ev.etc],["VAC",ev.vac]]},
  ];
  const xml=buildSpreadsheetMl(sheets);
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([xml],{type:"application/vnd.ms-excel"}));a.download=`${draft?"DRAF - ":""}${p.info.name}.xls`;document.body.appendChild(a);try{a.click();}finally{a.remove();}setTimeout(()=>URL.revokeObjectURL(a.href),2000);return true;
  }catch{return false;}
}

/** Menulis snapshot proyek lalu memverifikasi isi terbaca persis; bila gagal kunci snapshot dibersihkan. */
export function writeSnapshotVerified(p:Project):{ok:boolean;message:string;key?:string}{
  let key=`tr.snapshot.${Date.now()}`;
  try{
    // Dua snapshot pada milidetik yang sama tidak boleh saling menimpa.
    while(localStorage.getItem(key)!==null)key=`tr.snapshot.${Number(key.split(".").pop())+1}`;
    const payload=JSON.stringify({schema:SCHEMA,savedAt:Date.now(),project:p});
    localStorage.setItem(key,payload);
    if(localStorage.getItem(key)!==payload){try{localStorage.removeItem(key);}catch{/* abaikan */}return{ok:false,message:"Snapshot gagal terverifikasi: isi tersimpan tidak cocok"};}
    return{ok:true,message:"Snapshot proyek tersimpan dan terverifikasi di browser",key};
  }catch(e){
    try{localStorage.removeItem(key);}catch{/* abaikan */}
    return{ok:false,message:`Snapshot gagal${e instanceof Error?`: ${e.message}`:""} — bila kuota penuh, hapus snapshot lama lalu coba lagi`};
  }
}

export interface RestoreOutcome{ok:boolean;message:string;report?:ConvertResult}

/** Memulihkan proyek hasil konversi N4 sebagai proyek BARU; sukses hanya bila persist terverifikasi, selain itu di-rollback. */
export function restoreConvertedProject(base:Project,conv?:ConvertResult,suffix="(pemulihan)"):RestoreOutcome{
  const s0=projectStore.get();
  const np:Project={...base,info:{...base.info,name:base.info.name.endsWith(suffix)?base.info.name:`${base.info.name} ${suffix}`}};
  projectStore.set({projects:{...s0.projects,[np.id]:np},order:[np.id,...s0.order],activeId:np.id,undo:[],redo:[],savedAt:{...s0.savedAt,[np.id]:Date.now()}});
  projectStore.flush();
  if(projectStore.persistState().status!=="ok"||!verifyProjectPersisted()){
    const err=projectStore.persistState().error;
    projectStore.set({projects:s0.projects,order:s0.order,activeId:s0.activeId,savedAt:s0.savedAt,dirty:s0.dirty,undo:[],redo:[]});
    projectStore.flush();
    return{ok:false,message:`Pemulihan dibatalkan: hasil tidak dapat disimpan terverifikasi${err?` (${err})`:""}`,report:conv};
  }
  return{ok:true,message:`"${np.info.name}" dipulihkan sebagai proyek baru`,report:conv};
}

/** Pulihkan snapshot/migrasi salinan lewat konverter N4 (adapters/n4JsonConverter):
 * parse -> pre-scan loss -> validateImported -> serialize -> validateImported.
 * Loss report selalu dikembalikan untuk ditampilkan panel; tidak ada bidang hilang diam-diam. */
export function restoreSnapshotJson(raw:string|null):RestoreOutcome{
  if(!raw)return{ok:false,message:"Snapshot rusak dan tidak dipulihkan"};
  const conv=convertNextJsonCopy(raw,{sourceFileName:"snapshot.json",targetFileName:"pemulihan.json"});
  if(!conv.ok||!conv.project)return{ok:false,message:`Snapshot tidak dipulihkan: ${conv.error??"konversi N4 gagal"} (loss report ${conv.lossReport.status}: ${conv.lossReport.summary.lossCount} loss, ${conv.lossReport.summary.warningCount} warning)`,report:conv};
  return restoreConvertedProject(conv.project,conv);
}

function LossReportView({rep}:{rep:ConvertResult}){
  const losses=rep.lossReport.lossReport.slice(0,6);
  return <div className="notice" data-loss-report>
    <b>Loss report N4</b> · status {rep.lossReport.status} · kesetaraan {rep.equivalenceReport.verdict} · {rep.lossReport.summary.lossCount} loss · {rep.lossReport.summary.warningCount} warning · sumber tak berubah: {String(rep.rollback.sourceUnchanged)}
    {rep.error&&<div>Galat: {rep.error}</div>}
    {losses.length>0&&<table className="tbl" style={{marginTop:6}}><tbody>{losses.map(e=><tr key={e.id}><td className="code">{e.fieldPath}</td><td>{e.reasonCode}</td><td className="muted">{e.reason}</td></tr>)}</tbody></table>}
    {rep.lossReport.lossReport.length>losses.length&&<div className="muted">…dan {rep.lossReport.lossReport.length-losses.length} loss lain (lihat laporan lengkap hasil konversi).</div>}
  </div>;
}

export function DataCenterDoc(_:PanelProps){
  const p=useProject(),c=useComputed(); const [tick,setTick]=useState(0); const [bench,setBench]=useState<string>("");
  const ver=useVersionedSummary(p);
  const [mig,setMig]=useState<{result:ConvertResult;fileName:string}|null>(null);
  const [restoreReport,setRestoreReport]=useState<ConvertResult|null>(null);
  const [pustakaOpen,setPustakaOpen]=useState(false);
  if(!p||!c)return null;
  const health=projectHealth(p);
  const verSum=ver.status==="ok"?ver.summary:null;
  const verMsg=ver.status==="rejected"||ver.status==="unavailable"||ver.status==="error"?ver.message:"";
  const finalErrs=ver.status==="ok"?ver.response.issues.filter(i=>i.sev==="error").map(i=>({id:i.id,msg:i.msg})):[];
  const readiness=exportReadiness(p,{integrityErrors:health.errors,versionedErrors:finalErrs});
  const snaps=(()=>{try{return Object.keys(localStorage).filter(k=>k.startsWith("tr.snapshot.")).sort().reverse();}catch{return[] as string[];}})();
  const snapSize=(k:string)=>{try{return localStorage.getItem(k)?.length??0;}catch{return 0;}};
  // Draf darurat dari konflik tab yang belum diputuskan (lihat core/store).
  const draf=projectDrafts();
  void tick;
  const snapshot=()=>{const r=writeSnapshotVerified(p);if(r.ok)setTick(x=>x+1);toast(r.message);};
  const restore=(k:string)=>{let raw:string|null=null;try{raw=localStorage.getItem(k);}catch{/* dilaporkan oleh restoreSnapshotJson */}const r=restoreSnapshotJson(raw);if(r.report)setRestoreReport(r.report);if(r.ok)setTick(x=>x+1);toast(r.message);};
  const migrateFile=async(file:File)=>{const text=await file.text();const conv=convertNextJsonCopy(text,{sourceFileName:file.name,targetFileName:`${file.name.replace(/\.json$/i,"")}-salinan.json`});setMig({result:conv,fileName:file.name});setRestoreReport(conv);toast(conv.ok?`Migrasi salinan N4 selesai: ${conv.lossReport.status} · ${conv.lossReport.summary.lossCount} loss ditampilkan di bawah`:`Migrasi salinan gagal: ${conv.error??"konversi N4 gagal"} — loss report ditampilkan di bawah`);};
  const applyMigration=()=>{if(!mig?.result.project)return;const r=restoreConvertedProject(mig.result.project,mig.result,"(hasil migrasi)");setRestoreReport(r.report??mig.result);if(r.ok)setTick(x=>x+1);toast(r.message);};
  const exportDesktopXlsx=async()=>{
    const picked=await pickXlsxExportPath(`${p.info.name.replace(/[^\w\- ]+/g,"").trim()||"Proyek"}.xlsx`);
    if(picked.status==="cancelled")return toast("Ekspor .xlsx dibatalkan — tidak ada berkas yang ditulis");
    if(picked.status!=="ok")return toast(`Ekspor .xlsx gagal: ${picked.message}`);
    const out=await summarizeViaVersioned(p,{mode:"desktop"});
    if(out.status!=="ok"){const m=out.status==="rejected"||out.status==="unavailable"||out.status==="error"?out.message:"";return toast(`Ekspor .xlsx dibatalkan — mesin berversi belum memberi hasil (tidak memakai hitungan TS diam-diam): ${m}`);}
    const problems=out.response.issues.filter(i=>i.sev==="error").map(i=>`${i.id}: ${i.msg}`);
    const usedAhsp=new Set(p.items.filter(i=>i.type==="item"&&i.ahsp).map(i=>i.ahsp)).size;
    // Kirim DTO penuh (master+local+priceOv efektif): ekspor Rust memetakannya
    // ke proyek ekspor agar total Excel fisik = mesin kanonis (P0.4/api-4).
    const dtoProject=buildNextComputeRequest(p).request;
    const run=async(draft:boolean)=>{const r=await exportNextXlsx(picked.path,dtoProject,draft);toast(r.status==="ok"?`Workbook .xlsx diekspor ke ${r.report.path} (${r.report.sheets.length} lembar · total Rp ${rp(r.report.total)})`:`Ekspor .xlsx gagal: ${r.message}`);};
    const assess=assessNextExport({kind:"xlsx",itemCount:p.items.filter(i=>i.type==="item").length,usedAhspCount:usedAhsp,problems,draftConfirmed:false});
    if(assess.level==="blocked")return toast(assess.blockers.join(" "));
    if(assess.level==="draft-confirm")return openDialog({title:"Ekspor Draf .xlsx",message:`Ada ${problems.length} masalah data pada mesin berversi. Workbook tetap dapat dibuat sebagai DRAF berlabel — lanjutkan?`,okLabel:"Ekspor sebagai draf",onOk:()=>{void run(true);}});
    void run(false);
  };
  const importCsv=async(file:File)=>{let text=await file.text();if(!text.includes("\t")&&text.includes(";"))text=text.replace(/;/g,"\t");const a=analyzePaste(text,p);appStore.set({paste:a});openPanel("doc.rab");};
  return <div className="pan"><div className="pan-body pad">
    <div className="kpi-grid">
      <div><span>Integritas proyek (layar)</span><b className={health.errors?"bad":"good"}>{health.errors} galat · {health.warnings} peringatan</b></div><div><span>Kesiapan ekspor final</span><b className={readiness.exportBlocked?"bad":"good"} data-export-readiness title={readiness.blockers.join("; ")}>{readiness.exportBlocked?`${readiness.blockers.length} penghalang — final ditahan (draf boleh)`:"Siap dihitung"}</b></div>
      <div><span>Pekerjaan</span><b>{health.items}</b></div><div><span>Total akhir (mesin berversi)</span><b title={verMsg||ver.modeLabel}>{ver.modeLabel}</b><b>{verSum?`Rp ${rp(verSum.totalAkhir)}`:"—"}</b></div>
      <div><span>CPM</span><b>{health.critical} kritis · {health.deps} dependensi</b></div><div><span>CPI / SPI</span><b>{fmt(health.cpi,2)} / {fmt(health.spi,2)}</b></div><div><span>Selesai</span><b>{fmt(health.complete,1)}%</b></div>
    </div>
    <div className="data-grid">
      <section><h3><ShieldCheck/> Penyimpanan dan pemulihan</h3><p>Simpan memverifikasi penulisan. Snapshot adalah salinan mandiri; pemulihan selalu membuat proyek baru agar data aktif tidak tertimpa.</p>
        <div className="acts"><button className="btn" onClick={()=>{void saveProjectNowLocked().then(r=>toast(r.message));}}>Simpan & verifikasi</button><button className="btn" onClick={snapshot}><Archive/> Buat snapshot</button><button className="btn" onClick={()=>toast(exportProjectFile()?`Berkas proyek diekspor: ${defaultProjectFileName(p)} (terunduh di folder Unduhan browser)`:"Ekspor gagal: berkas tidak dapat dibuat/diunduh browser")}><Download/> Ekspor proyek JSON</button>
        <label className="btn"><Upload/> Impor proyek<input hidden type="file" accept=".json" onChange={e=>{const input=document.getElementById("tr-import-file") as HTMLInputElement;if(e.target.files?.[0]&&input){const dt=new DataTransfer();dt.items.add(e.target.files[0]);input.files=dt.files;input.dispatchEvent(new Event("change",{bubbles:true}));}}}/></label></div>
        <table className="tbl"><tbody>{snaps.map(k=><tr key={k}><td>{new Date(Number(k.split(".").pop())).toLocaleString("id-ID")}</td><td className="num">{Math.round(snapSize(k)/1024)} KB</td><td><button className="btn sm" onClick={()=>restore(k)}><RotateCcw/> Pulihkan (N4)</button></td><td><button className="xbtn" onClick={()=>{localStorage.removeItem(k);setTick(x=>x+1);}}><Trash2/></button></td></tr>)}</tbody></table>
        {draf.length>0&&<table className="tbl" data-drafts><tbody>{draf.map(d=><tr key={d.key}><td>Draf darurat · {new Date(d.at).toLocaleString("id-ID")}</td><td className="num">{Math.round(d.local.length/1024)} KB</td><td><button className="btn sm" onClick={()=>{const r=recoverProjectDraft(d.key);toast(r.message);setTick(x=>x+1);}}><RotateCcw/> Pulihkan draf</button></td></tr>)}</tbody></table>}
        <div className="acts" style={{marginTop:8}}>
          <label className="btn"><Upload/> Migrasi salinan JSON (N4)<input hidden type="file" accept=".json" onChange={e=>{if(e.target.files?.[0])void migrateFile(e.target.files[0]);}}/></label>
          {mig?.result.ok&&mig.result.project&&<button className="btn primary" onClick={applyMigration}><RotateCcw/> Pulihkan hasil migrasi {mig.fileName} sebagai proyek baru</button>}
        </div>
        <p className="muted">Pemulihan snapshot dan migrasi salinan melewati konverter N4 (loss report di bawah selalu ditampilkan; bidang hilang tercatat, tidak dibuang diam-diam).</p>
        {restoreReport&&<LossReportView rep={restoreReport}/>}
      </section>
      <section><h3><FileSpreadsheet/> Excel dan laporan</h3><p>Workbook berisi RAB, AHSP, kebutuhan, BBS, jadwal, cash flow, dan EVM dengan angka numerik di versi browser (.xls); ekspor desktop (.xlsx) memuat RAB/AHSP/kebutuhan/BBS sedangkan lembar jadwal, opname, termin, arus kas dan serah terima masih templat kosong (data NEXT dokumen itu dibaca dari laporan PDF). Total dari mesin berversi (<b>{ver.modeLabel}</b>){isDesktop()?", ekspor .xlsx biner lewat adapters/xlsx (next_export_xlsx)":", browser memakai SpreadsheetML .xls (bukan .xlsx biner)"}. Impor CSV/TSV melewati pratinjau validasi yang sama dengan tempel Excel.</p>
        {ver.status!=="ok"&&ver.status!=="loading"&&<p className="notice bad" data-versioned-unavailable role="alert">Mesin berversi belum memberi hasil ekspor: {verMsg}</p>}
        {readiness.exportBlocked&&<p className="notice" data-final-blocked role="alert">Keluaran final (Excel/CSV/cetak-PDF) diblokir — {readiness.blockers.length} penghalang: {readiness.blockers.slice(0,8).join("; ")}{readiness.blockers.length>8?" …":""} Integritas layar ({health.errors} galat) berbeda dari kesiapan ekspor ini. Perbaiki daftar di atas pada pekerjaan terkait; draf, snapshot, dan ekspor JSON tetap dapat disimpan kapan pun.</p>}
        <div className="acts"><button className="btn primary" onClick={()=>{if(isDesktop()){void exportDesktopXlsx();return;}if(ver.status!=="ok")return toast(ver.status==="loading"?"Menghitung via mesin berversi…":verMsg);const runBrowser=(draft:boolean)=>{const fname=`${draft?"DRAF - ":""}${p.info.name}.xls`;toast(downloadExcel(p,c,verSum??ver.summary,draft)?`Workbook Excel (.xls SpreadsheetML) terunduh: ${fname} (folder Unduhan browser)`:"Ekspor Excel gagal — tidak ada berkas ditulis, coba lagi");};if(readiness.exportBlocked)return openDialog({title:"Ekspor draf .xls",message:`Ada ${readiness.blockers.length} penghalang ekspor final: ${readiness.blockers.slice(0,3).join("; ")}. Workbook tetap dapat dibuat sebagai DRAF berlabel — lanjutkan?`,okLabel:"Ekspor sebagai draf",onOk:()=>runBrowser(true)});runBrowser(false);}}><FileSpreadsheet/> {isDesktop()?"Workbook Excel (.xlsx desktop)":"Workbook Excel (.xls browser)"}</button><label className="btn"><Upload/> Impor CSV/TSV<input hidden type="file" accept=".csv,.tsv,.txt" onChange={e=>e.target.files?.[0]&&importCsv(e.target.files[0])}/></label><button className="btn" onClick={()=>openPanel("doc.laporan")}>Pratinjau PDF / cetak</button></div>
      </section>
      <section><h3><Upload/> Pustaka dan cadangan Arena (P1-D)</h3><p>Pratinjau CSV templat estimator (Kode;Uraian;Satuan;Harga;Sumber) dan cadangan <b>trdb-proyek/2</b> — laporan perubahan, kehilangan, jenis tak didukung, dan duplikat tampil sebelum satu konfirmasi. Hasil selalu menjadi <b>proyek salinan baru</b>; proyek aktif dan harga manual/pin tidak berubah diam-diam.</p>
        <div className="acts"><button className="btn primary" data-act="open-pustaka-impor" onClick={()=>setPustakaOpen(true)}><Upload/> Impor pustaka / cadangan…</button></div>
      </section>
      <section><h3><Gauge/> Performa proyek besar</h3><p>Benchmark membuat dan menghitung proyek sintetis nyata di browser ini. Muat 25.000 untuk menguji virtualisasi, gulir, dan edit; proyek uji terpisah dari data Anda.</p>
        <div className="acts">{[1000,5000,10000,25000].map(n=><button key={n} className="btn" onClick={()=>{const t=performance.now();const r=runBench(n);setBench(`${n.toLocaleString("id-ID")} pekerjaan · ${r.items} baris · bangun ${r.buildMs} ms · hitung ${r.firstComputeMs} ms · hitung ulang ${r.recomputeMs} ms · ${r.sizeKB} KB · total ${Math.round(performance.now()-t)} ms`);}}>{n.toLocaleString("id-ID")}</button>)}
        <button className="btn primary" onClick={()=>{loadBenchProject(25000);openPanel("doc.rab");}}>Muat 25.000 pekerjaan</button></div>
        {bench&&<div className="notice" data-bench-result>{bench}</div>}
      </section>
      <section><h3>Batas jujur versi browser</h3><p>Koneksi langsung ke Revit yang sedang terbuka dan berkas biner XLSX/PDF native memerlukan adapter desktop. Aplikasi ini menerima JSON konektor dan IFC STEP asli (web-ifc: geometri kotak pembatas + kuantitas Qto), lalu menjalankan QTO/CPM/EVM yang sama di atas elemen yang terhubung; berkas .rvt asli belum tersedia.</p></section>
    </div>
    {pustakaOpen&&<PustakaImpor onClose={()=>setPustakaOpen(false)}/>}
  </div></div>;
}
