#![windows_subsystem="windows"]
use tr_estimator::{Project,engine,reports,export};
use serde_json::{json,Value};
use std::{path::PathBuf,process::Command};
use tr_estimator::book;
mod bim;mod catalog;mod prices;mod security;mod n2security;mod n2storage;mod national;mod multi_o6;mod window_o15;mod window_o15_host;
type R=Result<Value,String>;
fn state(p:Project,path:Option<String>)->R{
 let idx=tr_estimator::PriceIndex::new(&p);
 let items=p.items.iter().map(|i|{let q=i.qty();let h=idx.hsp(i);json!({"sources":i.readings.iter().map(|r|json!({"value":r.value(),"pending":r.pending()})).collect::<Vec<_>>(),"qty":q,"hsp":h,"amount":q*h})}).collect::<Vec<_>>();
 let curve=p.baselines.last().map(engine::curve).unwrap_or_default();
 let pages=book::PAGES_PRINT.iter().map(|n|json!([n,book::unavailable(&p,n)])).collect::<Vec<_>>();
 let demand=p.demands().into_iter().map(|(k,d)|json!([k,d.total,d.incomplete])).collect::<Vec<_>>();
 let delta=p.changes().iter().map(|x|json!([x.code,x.name,x.before,x.now,x.state])).collect::<Vec<_>>();
 let session=std::env::args().nth(1).filter(|s|s=="--revit").and_then(|_|std::env::args().nth(2));
 Ok(json!({"p":p,"session":session,"pages":pages,"demand":demand,"delta":delta,"path":path,"c":{"items":items,"total":p.total(),"direct":p.direct(),"issues":p.inspect(),"curve":curve}}))
}
fn err(e:anyhow::Error)->String{format!("{e:#}")}
#[tauri::command]
fn cost_preview(p:Project)->R{
 Ok(json!(p.total()))
}
#[tauri::command]
fn load(path:Option<String>)->R{
 let p=match &path{Some(f)=>{let f=security::validate_project_path(f,&["tre3"])?;engine::read(&f,None).map_err(err)?},None=>engine::demo()};
 state(p,path)
}
#[tauri::command]
fn pick()->R{
 let f=rfd::FileDialog::new().add_filter("Proyek atau referensi Excel",&["tre3","xlsx"]).pick_file().ok_or("Dibatalkan")?;
 if f.extension().is_some_and(|e|e.eq_ignore_ascii_case("xlsx")){return state(tr_estimator::import::load(&f).map_err(err)?,None)}
 load(Some(f.display().to_string()))
}
#[tauri::command]
fn blank(name:Option<String>)->R{let title=name.map(|s|s.trim().to_string()).filter(|s|!s.is_empty()).unwrap_or_else(||"Proyek baru".into());state(Project{name:title,date:engine::today(),profile:"Konsultan".into(),..Default::default()},None)}
#[tauri::command]
fn save(path:Option<String>,p:Value)->R{
 let mut p:Project=serde_json::from_value(p).map_err(|e|e.to_string())?;
 for item in &p.items {for bar in &item.bars{bar.check().map_err(err)?;}}
 let f=match &path{Some(s)=>security::validate_project_path(s,&["tre3"])?,None=>rfd::FileDialog::new().add_filter("Proyek",&["tre3"]).set_file_name("Proyek.tre3").save_file().ok_or("Dibatalkan")?};
 if path.is_some(){let old=engine::read(&f,None).map_err(err)?;if old.rates_locked&&changed(&old,&p){return Err("Buka kunci harga sebelum mengubah tarif dan komposisi pekerjaan.".into())}}
 let cek=catalog::validation::validate_project(&p);
 if let Some(s)=security::summarize_validation(&cek.errors){if !p.warnings.contains(&s){p.warnings.push(s);}}
 p.approved=false;
 engine::save(&f,&mut p,"Studio",path.is_none()).map_err(err)?;
 state(p,Some(f.display().to_string()))
}
fn used_ahsp_count(p:&Project)->usize{
 p.items.iter().filter(|i|!i.analysis.is_empty()&&p.analyses.iter().any(|a|a.code==i.analysis)).count()
}
/// Gerbang ekspor A3: status dibaca ulang dari proyek, bukan angka kiriman klien.
/// Pesan sama maknanya dengan assessExport di studio/shellExport.ts.
fn export_gate(p:&Project,kind:&str,draft_confirmed:Option<bool>)->std::result::Result<(),String>{
 let known=matches!(kind,"xlsx"|"pdf"|"ahsp"|"print");
 if !known{return Err(format!("Jenis laporan tidak dikenal: {}. Ekspor dibatalkan.",kind));}
 if p.items.is_empty(){return Err("Proyek belum memiliki pekerjaan. Tambahkan pekerjaan sebelum ekspor; laporan biaya kosong tidak dibuat.".into());}
 if kind=="ahsp"&&used_ahsp_count(p)==0{return Err("Belum ada AHSP terpakai yang terhubung ke pekerjaan. Hubungkan pekerjaan ke AHSP sebelum mengekspor PDF AHSP.".into());}
 let mut problems=p.inspect();
 problems.extend(p.warnings.iter().cloned());
 if !problems.is_empty(){
  let can_draft=matches!(kind,"xlsx"|"pdf");
  if can_draft{
   if draft_confirmed!=Some(true){
    return Err(format!("Masih ada {} masalah yang perlu diperiksa sebelum ekspor: {}. Ekspor draf memerlukan konfirmasi sadar.",problems.len(),problems.iter().take(3).cloned().collect::<Vec<_>>().join(" • ")));
   }
  } else if kind=="print"{
   return Err(format!("Cetak jilid tidak memuat tanda DRAF yang jelas pada lembar terpilih, jadi jalur berisiko diblokir ({} masalah). Selesaikan pemeriksaan, atau ekspor draf Excel/PDF ringkas.",problems.len()));
  } else {
   return Err(format!("PDF AHSP tidak memuat tanda DRAF yang jelas, jadi jalur berisiko diblokir ({} masalah). Selesaikan pemeriksaan sebelum mengekspor PDF AHSP.",problems.len()));
  }
 }
 Ok(())
}
#[tauri::command]
fn export_file(p:Value,kind:String,draft_confirmed:Option<bool>)->R{
 let p:Project=serde_json::from_value(p).map_err(|e|e.to_string())?;
 export_gate(&p,&kind,draft_confirmed)?;
 let ext=if kind=="xlsx"{"xlsx"}else{"pdf"};
 let f=rfd::FileDialog::new().add_filter("Laporan",&[ext]).set_file_name(format!("Estimasi.{ext}")).save_file().ok_or("Dibatalkan")?;
 if f.exists(){return Err("Gunakan nama baru agar laporan lama tetap aman.".into())}
 match kind.as_str(){"xlsx"=>export::export(&p,&f),"ahsp"=>reports::pdf_ahsp(&p,&f),"pdf"=>reports::pdf(&p,&f),_=>return Err(format!("Jenis laporan tidak dikenal: {}. Ekspor dibatalkan.",kind))}.map_err(err)?;
 Ok(json!(f))
}
/// N5 Excel desktop (lot L61): ekspor .xlsx = export R17 salinan via crate
/// next_xlsx, digerbang draf export_gate di atas. Path tujuan divalidasi
/// keamanan (absolut, .xlsx); berkas yang sudah ada tidak pernah ditimpa.
#[tauri::command]
fn next_export_xlsx(project:Value,path:String,draft_confirmed:Option<bool>)->R{
 // `project` boleh DTO penuh buildNextComputeRequest(...).request (master+
 // local+priceOv efektif, P0.4) atau proyek R17 polos — pemetaan di krate.
 let dest=n2security::validate_project_path(&path,n2security::ALLOWED_XLSX_EXTS)?;
 let lap=next_xlsx::next_export_xlsx_value(&project,&dest,draft_confirmed)?;
 Ok(serde_json::to_value(lap).map_err(|e|e.to_string())?)
}
/// N5 impor pratinjau: import::load R17 baca nilai tersimpan saja (rumus
/// tidak dijalankan). Hanya ringkasan pratinjau yang kembali; proyek aktif
/// tidak disentuh dan tidak ada berkas yang ditulis perintah ini.
#[tauri::command]
fn next_import_xlsx_preview(path:String)->R{
 let src=n2security::validate_project_path(&path,n2security::ALLOWED_XLSX_EXTS)?;
 let prev=next_xlsx::next_import_xlsx_preview(&src)?;
 Ok(serde_json::to_value(prev).map_err(|e|e.to_string())?)
}
/// N3 IPC (lot L92): hitung DTO L02 via crate next_compute L21. Batas ukuran
/// shell sama dengan gerbang krate (§4, 8 MiB) diterapkan sebelum hitung;
/// validasi DTO lanjutan tetap di krate dan dikembalikan sebagai JSON ok:false.
const NEXT_COMPUTE_MAX_PAYLOAD:usize=8_388_608;
#[tauri::command]
fn next_compute(payload:Value)->R{
 let text=serde_json::to_string(&payload).map_err(|e|e.to_string())?;
 if text.len()>NEXT_COMPUTE_MAX_PAYLOAD{return Err(format!("PAYLOAD_TOO_LARGE: payload {} byte melebihi batas {NEXT_COMPUTE_MAX_PAYLOAD} byte.",text.len()));}
 Ok(::next_compute::next_compute(&text))
}
/// Folder tujuan salinan migrasi: absolut, tanpa NUL/kontrol/spasi tepi/`..`;
/// bila sudah ada wajib direktori (folder baru dibuat krate salin).
fn validate_dest_dir(raw:&str)->std::result::Result<PathBuf,String>{
 if raw.is_empty()||raw!=raw.trim()||raw.chars().any(|c|c=='\0'||c.is_control()){return Err("Folder tujuan tidak valid.".into());}
 let p=std::path::Path::new(raw);
 if !p.is_absolute(){return Err("Folder tujuan harus absolut.".into());}
 if p.components().any(|c|matches!(c,std::path::Component::ParentDir)){return Err("Folder tujuan tidak boleh mengandung segmen '..'.".into());}
 if p.exists()&&!p.is_dir(){return Err("Folder tujuan bukan direktori.".into());}
 Ok(p.to_path_buf())
}
/// N4 IPC (lot L92): salin proyek Next JSON ke berkas BARU via crate
/// next_migrate_copy L21 (sumber tak berubah, tujuan tak menimpa, loss-report).
/// Path sumber divalidasi pola n2security (absolut, .json, tanpa `..`) dan
/// ukurannya dibatasi MAX_PROJECT_BYTES n2storage sebelum baca penuh.
#[tauri::command]
fn next_migrate_copy(source_path:String,dest_dir:String)->R{
 let src=n2security::validate_project_path(&source_path,n2security::ALLOWED_PROJECT_EXTS)?;
 let dest=validate_dest_dir(&dest_dir)?;
 let meta=std::fs::metadata(&src).map_err(|e|format!("Berkas sumber tidak dapat diakses: {e}"))?;
 if !meta.is_file(){return Err("Sumber bukan berkas biasa.".into());}
 if meta.len()>n2storage::MAX_PROJECT_BYTES as u64{return Err(format!("Ukuran berkas sumber melebihi batas maksimum ({} byte).",n2storage::MAX_PROJECT_BYTES));}
 let out=::next_migrate_copy::migrate_copy(&src,&dest)?;
 Ok(json!({"destPath":out.dest_path,"sourceSha256":out.source_sha256,"sourceSha256After":out.source_sha256_after,"sourceUnchanged":out.source_unchanged,"lossReport":out.loss_report}))
}
/// N2 IPC (lot L82): empat perintah shell NEXT — ping, baca/tulis JSON atomik
/// (modul n2storage salinan teks N next/src-tauri), dan dialog berkas OS.
/// Nama/shell ping=jujur "tr_studio"; adapter frontend (desktop.ts) hanya membaca field.
#[derive(Debug,Clone,serde::Serialize)]
#[serde(rename_all="camelCase")]
struct NextPingResult{shell:&'static str,shell_version:&'static str,adapter_version:u32,schema_max:u64,platform:&'static str,offline:bool}
#[derive(Debug,Clone,serde::Serialize)]
#[serde(rename_all="camelCase")]
struct NextPickResult{cancelled:bool,path:Option<String>}
#[tauri::command]
fn next_ping()->NextPingResult{
 NextPingResult{shell:"tr_studio",shell_version:env!("CARGO_PKG_VERSION"),adapter_version:1,schema_max:n2storage::MAX_SCHEMA,platform:std::env::consts::OS,offline:true}
}
#[tauri::command]
async fn next_project_read(path:String)->Result<n2storage::ReadResult,String>{
 let valid=n2security::validate_project_path(&path,n2security::ALLOWED_PROJECT_EXTS)?;
 tauri::async_runtime::spawn_blocking(move||n2storage::read_project_file(&valid)).await.map_err(|e|format!("Gagal menjalankan tugas baca berkas: {e}"))?
}
#[tauri::command]
async fn next_project_write_atomic(path:String,content:String,expected_sha256:Option<String>)->Result<n2storage::WriteResult,String>{
 let valid=n2security::validate_project_path(&path,n2security::ALLOWED_PROJECT_EXTS)?;
 tauri::async_runtime::spawn_blocking(move||n2storage::write_project_file_atomic(&valid,&content,expected_sha256.as_deref())).await.map_err(|e|format!("Gagal menjalankan tugas tulis berkas: {e}"))?
}
#[tauri::command]
async fn next_project_pick(app:tauri::AppHandle,mode:String,default_name:Option<String>)->Result<NextPickResult,String>{
 if mode!="open"&&mode!="save"&&mode!="save_xlsx"{return Err("Mode dialog harus 'open', 'save', atau 'save_xlsx'.".into());}
 // Dialog Excel dipisah dari dialog proyek: filter, nama bawaan, dan ekstensi
 // .xlsx dikelola fungsi khusus n2security::sanitize_default_xlsx_file_name /
 // ensure_save_xlsx_extension, agar ".xlsx" tidak pernah menjadi ".xlsx.trnext.json".
 let is_xlsx=mode=="save_xlsx";
 let file_name=if is_xlsx{n2security::sanitize_default_xlsx_file_name(default_name.as_deref())}else{n2security::sanitize_default_file_name(default_name.as_deref())};
 // Ikat dialog berkas ke jendela utama: dialog yatim (rfd tanpa parent) merebut
 // foreground sendiri dan lepas asosiasi aksesibilitasnya dari jendela aplikasi.
 // Ini BUKAN pemaksaan fokus jendela aplikasi — aplikasi tidak memanggil
 // set_focus/unminimize/show; dialog hanya muncul sebagai milik jendela ini
 // saat pengguna sendiri yang memicu perintah buka/simpan.
 let parent={use tauri::Manager;app.get_webview_window("main")};
 tauri::async_runtime::spawn_blocking(move||{
  let dialog=if is_xlsx{rfd::FileDialog::new().add_filter("Workbook Excel (*.xlsx)",&["xlsx"])}else{rfd::FileDialog::new().add_filter("Proyek Estimator NEXT (*.trnext.json; *.json)",&["json"])};
  let dialog=match &parent{Some(w)=>dialog.set_parent(w),None=>dialog};
  let picked=if mode=="save"{dialog.set_file_name(&file_name).save_file().map(n2security::ensure_save_extension)}else if is_xlsx{dialog.set_file_name(&file_name).save_file().map(n2security::ensure_save_xlsx_extension)}else{dialog.pick_file()};
  match picked{Some(p)=>Ok(NextPickResult{cancelled:false,path:Some(p.to_string_lossy().into_owned())}),None=>Ok(NextPickResult{cancelled:true,path:None})}
 }).await.map_err(|e|format!("Gagal membuka dialog berkas: {e}"))?
}
/// L6/A15 PDF offline: frontend menulis PDF laporan (tanpa jaringan), shell
/// hanya meminta lokasi lewat dialog OS lalu menulis berkas .pdf BARU.
/// Path hasil dialog divalidasi ulang (absolut, .pdf, tanpa '..'), dan berkas
/// lama tidak pernah ditimpa.
fn pdf_default_name(raw:Option<&str>)->String{
 let base=raw.unwrap_or("").trim();
 let cleaned:String=base.chars().filter(|c|!c.is_control()&&!matches!(c,'/'|'\\'|':'|'*'|'?'|'"'|'<'|'>'|'|')).collect();
 let t=cleaned.trim().trim_matches('.').trim();
 if t.is_empty(){"Laporan.pdf".into()}else if t.to_ascii_lowercase().ends_with(".pdf"){t.into()}else{format!("{t}.pdf")}
}
fn pdf_extension(path:PathBuf)->PathBuf{
 if path.extension().and_then(|e|e.to_str()).is_some_and(|e|e.eq_ignore_ascii_case("pdf")){path}else{let mut os=path.into_os_string();os.push(".pdf");PathBuf::from(os)}
}
#[tauri::command]
async fn next_pdf_save(app:tauri::AppHandle,bytes:Vec<u8>,default_name:Option<String>)->Result<NextPickResult,String>{
 const MAX_PDF_BYTES:usize=64*1024*1024;
 if bytes.is_empty(){return Err("PDF kosong tidak disimpan.".into());}
 if bytes.len()>MAX_PDF_BYTES{return Err(format!("PDF {} byte melebihi batas {MAX_PDF_BYTES} byte.",bytes.len()));}
 let name=pdf_default_name(default_name.as_deref());
 let parent={use tauri::Manager;app.get_webview_window("main")};
 tauri::async_runtime::spawn_blocking(move||{
  let dialog=rfd::FileDialog::new().add_filter("PDF",&["pdf"]).set_file_name(&name);
  let dialog=match &parent{Some(w)=>dialog.set_parent(w),None=>dialog};
  let picked=dialog.save_file().ok_or("Dibatalkan")?;
  let path=pdf_extension(picked);
  let valid=n2security::validate_project_path(&path.to_string_lossy(),&["pdf"])?;
  if valid.exists(){return Err("Gunakan nama baru agar berkas lama tetap aman.".into());}
  let tmp=valid.with_extension(format!("pdf.part{}",std::process::id()));
  std::fs::write(&tmp,&bytes).map_err(|e|format!("Gagal menulis PDF: {e}"))?;
  if let Err(e)=std::fs::rename(&tmp,&valid){let _=std::fs::remove_file(&tmp);return Err(format!("Gagal menyimpan PDF: {e}"));}
  Ok(NextPickResult{cancelled:false,path:Some(valid.to_string_lossy().into_owned())})
 }).await.map_err(|e|format!("Gagal menjalankan tugas simpan PDF: {e}"))?
}
#[tauri::command]
fn advanced(path:Option<String>,page:usize)->R{
 let exe=security::sibling_exe(&std::env::current_exe().map_err(|e|e.to_string())?,"tr_estimator.exe")?;
 let mut cmd=Command::new(exe);
 cmd.arg("--page").arg(page.to_string());
 if let Some(f)=&path{cmd.arg(security::validate_project_path(f,&["tre3"])?);}
 cmd.spawn().map_err(|e|e.to_string())?;Ok(Value::Null)
}
use std::collections::HashMap;

fn changed(p: &Project, q: &Project) -> bool {
    if p.resources != q.resources
        || p.analyses != q.analyses
        || p.overhead != q.overhead
        || p.profit != q.profit
        || p.smkk != q.smkk
        || p.rounding != q.rounding
        || p.round_down != q.round_down
        || p.tax != q.tax
        || p.period != q.period
    {
        return true;
    }
    let before: HashMap<_, _> = p.items.iter().map(|i| (&i.id, i)).collect();
    q.items.iter().any(|i| {
        before.get(&i.id).is_none_or(|v| {
            v.price != i.price || v.analysis != i.analysis || v.unit != i.unit || v.rap != i.rap
        })
    }) || q.items.len() != p.items.len()
}

#[tauri::command]
fn revision(path:String,rev:Option<u64>)->R{
 let path=security::validate_project_path(&path,&["tre3"])?;
 if let Some(v)=rev{return state(engine::read(&path,Some(v)).map_err(err)?,None)}
 Ok(json!(engine::history(&path).map_err(err)?))
}
#[tauri::command]
fn action(path:Option<String>,mut p:Project,kind:String,args:Value)->R{
 match kind.as_str(){
 "freeze"=>p.freeze(args["label"].as_str().unwrap_or("")),
 "record"=>p.record(args["index"].as_u64().ok_or("Pilih pekerjaan")? as usize,args["week"].as_u64().unwrap_or(0) as usize,args["qty"].as_f64().ok_or("Isi volume")?,args["note"].as_str().unwrap_or(""),args["reviewer"].as_str().unwrap_or("")),
 _=>return Err("Perintah tidak dikenal".into())
 }.map_err(err)?;
 save(path,json!(p))
}
#[tauri::command]
async fn print_book(p:Project,pages:Vec<String>,a3:bool,draft_confirmed:Option<bool>)->R{
 export_gate(&p,"print",draft_confirmed)?;
 if pages.is_empty(){return Err("Pilih minimal satu lembar untuk dicetak.".into());}
 for n in &pages{
  if !book::PAGES_PRINT.contains(&n.as_str()){return Err(format!("Nama lembar tidak dikenal: {n}"));}
  if let Some(msg)=book::unavailable(&p,n){return Err(format!("{n} belum tersedia. {msg}"));}
 }
 tauri::async_runtime::spawn_blocking(move||{
 let f=rfd::FileDialog::new().add_filter("PDF",&["pdf"]).set_file_name("Buku RAB.pdf").save_file().ok_or("Dibatalkan")?;
 book::booklet(&p,&f,&pages.iter().map(String::as_str).collect::<Vec<_>>(),a3).map_err(err)?;
 Ok(json!(f))
 }).await.map_err(|e|e.to_string())?
}
fn main(){tauri::Builder::default()
.setup(|app|{
 use tauri::Manager;
 // O15: registri jendela OS independen (sheet RAB/panel) dikelola satu state.
 app.manage(window_o15_host::O15State::default());
 // Window13: jendela Windows wajib resize/maximize/restore/drag tepi natural.
 // tauri.conf.json sudah eksplisit; penegakan ulang di sini agar tidak bergantung pada default implisit.
 // Sengaja TANPA set_focus/show/unminimize: fokus startup normal dipertahankan.
 if let Some(w)=app.get_webview_window("main"){
  let _=w.set_decorations(true);
  let _=w.set_resizable(true);
  let _=w.set_maximizable(true);
  let _=w.set_minimizable(true);
  let _=w.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(970.0,640.0))));
 }
 Ok(())
})
.invoke_handler(tauri::generate_handler![cost_preview,catalog::library,catalog::save_library,catalog::archive_master,catalog::catalog,catalog::from_master,catalog::register_master,catalog::import_master,catalog::fetch_master,catalog::apply_rates,prices::price_preview,load,pick,blank,save,export_file,advanced,print_book,action,revision,bim::snapshot,bim::revit_action,bim::revit_selection,bim::quick_groups,bim::quick_preview,next_export_xlsx,next_import_xlsx_preview,next_ping,next_project_read,next_project_write_atomic,next_project_pick,next_pdf_save,multi_o6::next_multi_save_bytes,next_compute,next_migrate_copy,window_o15_host::window_o15_monitors,window_o15_host::window_o15_open,window_o15_host::window_o15_focus,window_o15_host::window_o15_detach,window_o15_host::window_o15_request_close,window_o15_host::window_o15_confirm_close,window_o15_host::window_o15_cancel_close,window_o15_host::window_o15_force_close,window_o15_host::window_o15_close_project,window_o15_host::window_o15_list,national::next_catalog_status,national::next_catalog_search,national::next_catalog_detail,national::next_catalog_validate_candidate,national::next_catalog_activate_candidate]).run(tauri::generate_context!()).expect("Studio");}
#[cfg(test)]
mod export_gate_tests{
 use super::*;
 use tr_estimator::engine;
 #[test]
 fn kosong_diblokir_semua_format(){
  let p=Project::default();
  for kind in ["xlsx","pdf","ahsp","print"]{
   let e=export_gate(&p,kind,Some(true)).unwrap_err();
   assert!(e.contains("belum memiliki pekerjaan"),"{kind}: {e}");
  }
 }
 #[test]
 fn jenis_tak_dikenal_ditolak(){
  let p=engine::demo();
  let e=export_gate(&p,"docx",Some(true)).unwrap_err();
  assert!(e.contains("tidak dikenal"),"{e}");
 }
 #[test]
 fn sehat_bersih_lolos_tanpa_draf(){
  let p=engine::demo();
  assert!(p.inspect().is_empty(),"demo harus bersih: {:?}",p.inspect());
  for kind in ["xlsx","pdf","ahsp","print"]{
   assert!(export_gate(&p,kind,None).is_ok(),"{kind}");
  }
 }
 #[test]
 fn peringatan_impor_perlu_konfirmasi_draf_xlsx_pdf(){
  let mut p=engine::demo();
  p.warnings.push("Baris 12 dilewati saat impor".into());
  assert!(export_gate(&p,"xlsx",None).unwrap_err().contains("konfirmasi sadar"));
  assert!(export_gate(&p,"pdf",Some(true)).is_ok());
  assert!(export_gate(&p,"xlsx",Some(true)).is_ok());
 }
 #[test]
 fn format_tanpa_tanda_draf_diblokir_saat_bermasalah(){
  let mut p=engine::demo();
  p.warnings.push("peringatan impor".into());
  let e=export_gate(&p,"ahsp",Some(true)).unwrap_err();
  assert!(e.contains("DRAF"),"{e}");
  let e=export_gate(&p,"print",Some(true)).unwrap_err();
  assert!(e.contains("Cetak jilid"),"{e}");
 }
 #[test]
 fn ahsp_tanpa_terpakai_diblokir(){
  let mut p=engine::demo();
  for i in &mut p.items{i.analysis=String::new();}
  let e=export_gate(&p,"ahsp",Some(true)).unwrap_err();
  assert!(e.contains("AHSP terpakai"),"{e}");
 }
 #[test]
 fn sumber_kedaluwarsa_menjadi_masalah_inspect(){
  let mut p=engine::demo();
  let idx=p.items.iter().position(|i|!i.readings.is_empty()).expect("demo punya reading");
  p.items[idx].readings[0].stale=true;
  assert!(!p.inspect().is_empty());
  assert!(export_gate(&p,"xlsx",None).is_err());
  assert!(export_gate(&p,"xlsx",Some(true)).is_ok());
  assert!(export_gate(&p,"print",Some(true)).is_err());
 }
}
#[cfg(test)]
mod next_ipc_tests{
 use super::*;
 // DTO contoh L02 T01 (n3_contract.rs base): harga langsung 120.000 x 2,5,
 // pajak 11%, rounding 1000 -> total 333.000.
 fn t01_payload()->Value{
  json!({
   "schemaVersion":1,"projectId":"P-SINTETIS-01",
   "info":{"name":"Uji","lokasi":"Sintetis","tahun":2026,"pemilik":"Sintetis","sumberHarga":"Sintetis-L02","acuan":""},
   "master":{"id":"SYNTH-N3-2026","region":"Sintetis","period":"2026 (sintetis)","factorMetadata":1.0,
    "resources":[{"code":"T01","name":"Sumber uji","unit":"unit","kind":"bahan","price":1000000,"source":"sintetis"}],
    "analyses":[{"code":"AHSP-UJI","name":"AHSP uji","unit":"unit","overhead":0,"roundComponents":false,"group":"","source":"sintetis","components":[{"code":"T01","coef":1,"divisor":1}]}]},
   "local":{"resources":[],"analyses":[]},"priceOv":{},
   "project":{"name":"Uji","address":"Sintetis","owner":"Sintetis","period":"2026","overhead":0,"profit":0,"tax":11,"rounding":1000,"roundDown":true,"smkk":0,
    "items":[{"id":"i1","level":1,"type":"item","code":"","name":"Pekerjaan uji","unit":"m2","analysis":"","price":120000,"priceSource":"Sintetis-L02","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":2.5,"reason":"next-direct-qty"}]}
  })
 }
 // DTO contoh L02 T02 (ahsp_dua_tarif): komponen 0,1 x 1.000.000 = 100.000/analisa.
 fn t02_payload(oh:f64,profit:f64)->Value{
  let mut r=t01_payload();
  r["project"]["tax"]=json!(0);r["project"]["rounding"]=json!(0);
  r["project"]["overhead"]=json!(oh);r["project"]["profit"]=json!(profit);
  r["master"]["analyses"]=json!([
   {"code":"A","name":"A","unit":"unit","overhead":15,"roundComponents":false,"group":"","source":"sintetis","components":[{"code":"T01","coef":0.1,"divisor":1}]},
   {"code":"B","name":"B","unit":"unit","overhead":10,"roundComponents":false,"group":"","source":"sintetis","components":[{"code":"T01","coef":0.1,"divisor":1}]}
  ]);
  r["project"]["items"]=json!([
   {"id":"i1","level":1,"type":"item","code":"","name":"A","unit":"m2","analysis":"A","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"},
   {"id":"i2","level":1,"type":"item","code":"","name":"B","unit":"m2","analysis":"B","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"}
  ]);
  r
 }
 fn eqm(actual:&Value,key:&str,expect:f64){
  let a=actual.get(key).and_then(Value::as_f64).unwrap_or_else(||panic!("medan {key} hilang: {actual}"));
  assert!((a-expect).abs()<=0.01,"{key}: dapat {a}, harap {expect}");
 }
 #[test]
 fn wiring_t01_harga_langsung_lewat_perintah(){
  let r=next_compute(t01_payload()).expect("perintah next_compute harus ada");
  assert_eq!(r["ok"],true,"resp: {r}");
  eqm(&r,"direct",300_000.0);eqm(&r,"taxAmount",33_000.0);eqm(&r,"total",333_000.0);
 }
 #[test]
 fn wiring_t02a_markup0_lewat_perintah(){
  let r=next_compute(t02_payload(0.0,0.0)).expect("perintah next_compute harus ada");
  assert_eq!(r["ok"],true,"resp: {r}");
  eqm(&r,"direct",225_000.0);eqm(&r,"total",225_000.0);
 }
 #[test]
 fn wiring_t02b_profit5_lewat_perintah(){
  let r=next_compute(t02_payload(0.0,5.0)).expect("perintah next_compute harus ada");
  eqm(&r,"direct",200_000.0);eqm(&r,"total",210_000.0);
 }
 #[test]
 fn wiring_t02c_oh10_profit5_lewat_perintah(){
  let r=next_compute(t02_payload(10.0,5.0)).expect("perintah next_compute harus ada");
  eqm(&r,"direct",200_000.0);eqm(&r,"total",230_000.0);
 }
 #[test]
 fn wiring_compute_payload_terlalu_besar_ditolak(){
  let big=Value::String("x".repeat(8_388_609));
  let e=next_compute(big).unwrap_err();
  assert!(e.contains("PAYLOAD_TOO_LARGE"),"pesan wajib PAYLOAD_TOO_LARGE: {e}");
 }
 fn tmpdir(tag:&str)->PathBuf{
  let d=std::env::temp_dir().join(format!("l92-{tag}-{}",std::process::id()));
  let _=std::fs::remove_dir_all(&d);
  std::fs::create_dir_all(&d).unwrap();d
 }
 #[test]
 fn wiring_migrate_copy_berhasil_sumber_tak_berubah(){
  let dir=tmpdir("ok");
  let src=dir.join("Proyek.json");
  std::fs::write(&src,"{\"items\":[]}").unwrap();
  let dest=dir.join("salin");
  let r=next_migrate_copy(src.to_string_lossy().into_owned(),dest.to_string_lossy().into_owned()).expect("perintah next_migrate_copy harus ada");
  assert_eq!(r["sourceUnchanged"],true,"hasil: {r}");
  assert_eq!(r["lossReport"]["status"],"LENGKAP","hasil: {r}");
  assert!(dest.join("Proyek-COPY.json").is_file(),"salinan harus ada");
  assert_eq!(std::fs::read_to_string(&src).unwrap(),"{\"items\":[]}");
  // Salinan kedua ke folder sama tidak boleh menimpa berkas lama.
  assert!(next_migrate_copy(src.to_string_lossy().into_owned(),dest.to_string_lossy().into_owned()).is_err());
  let _=std::fs::remove_dir_all(&dir);
 }
 #[test]
 fn wiring_migrate_path_jahat_ditolak(){
  let dir=tmpdir("jahat");
  let dest=dir.join("salin").to_string_lossy().into_owned();
  assert!(next_migrate_copy("relatif.json".into(),dest.clone()).is_err());
  assert!(next_migrate_copy(dir.join("jahat.exe").to_string_lossy().into_owned(),dest.clone()).is_err());
  let src=dir.join("a.json");std::fs::write(&src,"{\"items\":[]}").unwrap();
  assert!(next_migrate_copy(src.to_string_lossy().into_owned(),"relatif".into()).is_err());
  let _=std::fs::remove_dir_all(&dir);
 }
 #[test]
 fn wiring_migrate_sumber_terlalu_besar_ditolak(){
  let dir=tmpdir("besar");
  let src=dir.join("Besar.json");
  {let f=std::fs::OpenOptions::new().write(true).create(true).open(&src).unwrap();
   f.set_len((n2storage::MAX_PROJECT_BYTES+1) as u64).unwrap();}
  let dest=dir.join("salin").to_string_lossy().into_owned();
  let e=next_migrate_copy(src.to_string_lossy().into_owned(),dest).unwrap_err();
  assert!(e.contains("Ukuran"),"pesan ukuran wajib: {e}");
  let _=std::fs::remove_dir_all(&dir);
 }
}


#[cfg(test)]
mod pdf_save_tests{
 use super::*;
 #[test]
 fn nama_pdf_aman_dan_berekstensi(){
  assert_eq!(pdf_default_name(None),"Laporan.pdf");
  assert_eq!(pdf_default_name(Some("  ")),"Laporan.pdf");
  assert_eq!(pdf_default_name(Some("RAB 02.pdf")),"RAB 02.pdf");
  assert_eq!(pdf_default_name(Some("RAB:02?")),"RAB02.pdf");
  assert_eq!(pdf_default_name(Some("../jahat")),"jahat.pdf");
 }
 #[test]
 fn ekstensi_pdf_ditambahkan_tanpa_menimpa_nama(){
  assert_eq!(pdf_extension(PathBuf::from("a.pdf")),PathBuf::from("a.pdf"));
  assert_eq!(pdf_extension(PathBuf::from("a.PDF")),PathBuf::from("a.PDF"));
  assert_eq!(pdf_extension(PathBuf::from("a")),PathBuf::from("a.pdf"));
  assert_eq!(pdf_extension(PathBuf::from("a.final")),PathBuf::from("a.final.pdf"));
 }
}
