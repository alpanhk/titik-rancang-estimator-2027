use super::{R, err};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tr_estimator::{Project, bridge::{Row, Snapshot}, quick};

fn root() -> Result<PathBuf, String> {
    Ok(
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("Folder pengguna tidak ditemukan")?)
            .join("TitikRancang/Estimator/Revit"),
    )
}
fn session(f: &Path) -> bool {
    f.ends_with("snapshot.json")
        && f.parent().and_then(Path::parent) == root().ok().as_deref()
        && f.canonicalize()
            .ok()
            .and_then(|x| x.parent()?.parent().map(Path::to_path_buf))
            == root().ok().and_then(|d| d.canonicalize().ok())
}
fn pick_file(source: &str, file: Option<String>, model: &str) -> Result<PathBuf, String> {
    Ok(match source {
        "pick" => rfd::FileDialog::new()
            .add_filter("Snapshot Revit", &["json"])
            .pick_file()
            .ok_or("Dibatalkan")?,
        "live" => {
            std::fs::read_dir(root()?)
                .map_err(|_| "Ambil volume melalui ribbon Revit terlebih dahulu.")?
                .flatten()
                .filter_map(|d| {
                    let f = d.path().join("snapshot.json");
                    let t = f.metadata().ok()?.modified().ok()?;
                    if !session(&f)
                        || !model.is_empty() && Snapshot::load(&f).ok()?.model_id != model
                    {
                        return None;
                    }
                    Some((t, f))
                })
                .max_by_key(|x| x.0)
                .ok_or("Tidak ada data sesi yang cocok. Ambil volume melalui ribbon Revit.")?
                .1
        }
        _ => PathBuf::from(file.ok_or("Pilih sumber")?),
    })
}
/// Batas ruas edges per elemen, sama dengan produsen Revit
/// (`MeasureData.cs` mengosongkan edges bila melebihi 256 ruas).
const EDGES_MAKS_PER_ELEMEN: usize = 256;
/// Identitas elemen untuk dedup edges: `(link, uid)`, cadangan
/// `(link, element_id)` bila uid kosong, terakhir baris itu sendiri.
/// Helper selalu dipanggil untuk satu Snapshot ter-load, sehingga
/// edges tidak pernah bercampur antar model/berkas.
fn identitas_edges(r: &Row) -> (String, String) {
    if !r.uid.is_empty() {
        (r.link.clone(), r.uid.clone())
    } else if !r.element_id.is_empty() {
        (r.link.clone(), format!("id:{}", r.element_id))
    } else {
        (String::new(), format!("row:{}", r.key))
    }
}
#[derive(PartialEq, Debug)]
enum HimpunanEdges {
    Kosong,
    Valid(Vec<[f64; 6]>),
    Invalid,
}
/// Saring satu himpunan edges baris: ruas harus 6 angka finite dengan
/// ujung berbeda; ruas ganda persis dibuang (pertama dipertahankan).
/// NaN/tak-hingga/titik, atau lebih dari 256 ruas mentah, menolak
/// SELURUH himpunan itu (bukan dipotong sebagian).
fn himpunan_edges_bersih(r: &Row) -> HimpunanEdges {
    let Some(edges) = &r.edges else { return HimpunanEdges::Kosong };
    if edges.is_empty() {
        return HimpunanEdges::Kosong;
    }
    if edges.len() > EDGES_MAKS_PER_ELEMEN {
        return HimpunanEdges::Invalid;
    }
    let mut bersih: Vec<[f64; 6]> = Vec::with_capacity(edges.len());
    for seg in edges {
        let titik = seg[0] == seg[3] && seg[1] == seg[4] && seg[2] == seg[5];
        if titik || seg.iter().any(|v| !v.is_finite()) {
            return HimpunanEdges::Invalid;
        }
        if !bersih.contains(seg) {
            bersih.push(*seg);
        }
    }
    HimpunanEdges::Valid(bersih)
}
/// Edges ASLI per baris (verbatim, tanpa konversi koordinat/mesh baru)
/// dengan dedup per identitas: hanya satu baris pembawa per elemen
/// yang menerima `Some`, baris lain se-elemen `None`. Himpunan valid
/// yang berbeda untuk identitas sama dianggap konflik dan seluruh
/// edges identitas itu ditolak (`None`), bukan digabung.
fn edges_untuk_baris(rows: &[Row]) -> Vec<Option<Vec<[f64; 6]>>> {
    let mut hasil: Vec<Option<Vec<[f64; 6]>>> = vec![None; rows.len()];
    let mut kanonik: std::collections::HashMap<(String, String), (usize, Vec<[f64; 6]>)> =
        std::collections::HashMap::new();
    let mut tertolak: std::collections::HashSet<(String, String)> =
        std::collections::HashSet::new();
    for (i, r) in rows.iter().enumerate() {
        let id = identitas_edges(r);
        match himpunan_edges_bersih(r) {
            HimpunanEdges::Kosong => {}
            HimpunanEdges::Invalid => {
                tertolak.insert(id.clone());
                kanonik.remove(&id);
            }
            HimpunanEdges::Valid(set) => {
                if tertolak.contains(&id) {
                    continue;
                }
                let ada = kanonik.contains_key(&id);
                let sama = kanonik.get(&id).is_some_and(|(_, v)| *v == set);
                if !ada {
                    kanonik.insert(id, (i, set));
                } else if !sama {
                    tertolak.insert(id.clone());
                    kanonik.remove(&id);
                }
            }
        }
    }
    for (id, (i, set)) in kanonik {
        if !tertolak.contains(&id) {
            hasil[i] = Some(set);
        }
    }
    hasil
}
/// Dimensions hanya diteruskan bila 3 angka finite ≥ 0 (koordinat
/// edges boleh negatif mengikuti titik asal model; dimensi tidak).
fn dimensi_bersih(d: Option<[f64; 3]>) -> Option<[f64; 3]> {
    d.filter(|v| v.iter().all(|x| x.is_finite() && *x >= 0.))
}
/// Baris payload command `snapshot`: identitas elemen lengkap dari
/// sumber snapshot eksternal, termasuk `family`/`type_name` (dan alias
/// `type` seperti `quick_groups`) bila produsen mengirimnya — kosong
/// diteruskan kosong, tidak pernah dikarang. Angka, UID, link, dan
/// cap edges (`edges_untuk_baris`) dipertahankan persis.
fn json_baris_snapshot(r: &Row, e: &Option<Vec<[f64; 6]>>) -> Value {
    json!({"key":r.key,"label":r.reading().label,"level":r.level,"zone":r.zone,"id":r.element_id,"unit":r.unit,"qty":r.quantity,"stale":r.stale,"method":r.method,"category":r.category,"family":r.family,"type_name":r.type_name,"type":r.type_name,"uid":r.uid,"link":r.link,"material":r.material,"derived":r.key.contains("/derived/"),"dimensions":dimensi_bersih(r.dimensions),"edges":e,"workset":r.workset,"design_option":r.design_option})
}
/// Baris payload `schedule` pada command `quick_groups`: sama seperti
/// baris snapshot, dengan `group` hasil pengelompokan dan stale gabungan
/// baris+sumber. `type_name` ditambahkan sebagai alias `type` agar kedua
/// payload eksternal memakai nama yang sama bagi adapter UI.
fn json_baris_schedule(r: &Row, e: &Option<Vec<[f64; 6]>>, group: &str, stale_sumber: bool) -> Value {
    json!({
        "category":r.category,"family":r.family,"type":r.type_name,"type_name":r.type_name,"level":r.level,"zone":r.zone,
        "material":r.material,"method":r.method,"unit":r.unit,"qty":r.quantity,"id":r.element_id,
        "uid":r.uid,"link":r.link,"group":group,"key":r.key,"basis":r.basis,"stale":r.stale||stale_sumber,
        "dimensions":dimensi_bersih(r.dimensions),"edges":e,
        "workset":r.workset,"design_option":r.design_option
    })
}
/// Objek hasil command `quick_groups`: selain isi lama, sertakan
/// `path` RVT dari snapshot (sudah diverifikasi `check()` terhadap
/// proyek) dan flag `live` = berkas berada di folder sesi konektor.
/// Flag itu hanya asal berkas sesi, bukan bukti Revit sedang aktif;
/// UI tidak boleh melabelinya sebagai koneksi live tanpa bukti lain.
fn json_hasil_quick_groups(f: &Path, s: &Snapshot, element_count: usize, groups: Vec<Value>, schedule: Vec<Value>, catalog: Vec<Value>) -> Value {
    json!({"file":f,"live":session(f),"model":s.model_id,"path":s.path,"stamp":s.timestamp,"title":s.title,"scope":s.scope,"stale":s.stale,"warnings":s.warnings,"elementCount":element_count,"groups":groups,"schedule":schedule,"catalog":catalog})
}
#[tauri::command]
pub fn snapshot(source: String, file: Option<String>, model: String) -> R {
    let f = pick_file(&source, file, &model)?;
    let s = Snapshot::load(&f).map_err(err)?;
    let edges=edges_untuk_baris(&s.rows);
    let rows=s.rows.iter().zip(&edges).map(|(r,e)|json_baris_snapshot(r,e)).collect::<Vec<_>>();
    Ok(
        json!({"file":f,"live":session(&f),"model":s.model_id,"title":s.title,"path":s.path,"scope":s.scope,"stamp":s.timestamp,"stale":s.stale,"warnings":s.warnings,"rows":rows}),
    )
}
#[tauri::command]
pub fn revit_action(
    file: String,
    stamp: String,
    model: String,
    p: Value,
    op: String,
    index: usize,
    keys: Vec<String>,
    target_id: Option<String>,
) -> R {
    let f = PathBuf::from(file);
    let s = Snapshot::load(&f).map_err(err)?;
    if s.model_id != model || s.timestamp != stamp {
        return Err("Data sumber berubah. Baca ulang sebelum melanjutkan.".into());
    }
    let mut p: Project = serde_json::from_value(p).map_err(|e| e.to_string())?;
    s.check(&p).map_err(err)?;
    let lookup: std::collections::HashMap<_, _> = s
        .rows
        .iter()
        .enumerate()
        .map(|(i, r)| (&r.key, i))
        .collect();
    let rows = keys
        .iter()
        .map(|k| lookup.get(k).copied().ok_or("Elemen tidak ditemukan"))
        .collect::<Result<Vec<_>, _>>()?;
    match op.as_str() {
        "refresh" | "highlight" => {
            if !session(&f) {
                return Err("Pilih sesi konektor Revit".into());
            }
            let key = if op == "highlight" {
                Some(keys.first().ok_or("Pilih elemen")?.as_str())
            } else {
                None
            };
            s.request(&f, key).map_err(err)?;
            return Ok(Value::Null);
        }
        "attach" => {
            // Tujuan stabil berdasarkan ID bila pemanggil menyediakannya;
            // indeks hanya untuk pemanggil lama. ID yang hilang gagal
            // dengan jelas dan tidak jatuh ke pekerjaan lain.
            match target_id.as_deref().map(str::trim).filter(|t| !t.is_empty()) {
                Some(id) => s.attach_to_id(&mut p, id, &rows).map_err(err)?,
                None => s.attach(&mut p, index, &rows).map_err(err)?,
            }
        }
        "sync" => {
            if s.stale {
                return Err("Baca ulang data model di Revit".into());
            }
            s.sync(&mut p).map_err(err)?;
        }
        _ => return Err("Perintah tidak dikenal".into()),
    }
    super::state(p, None)
}
/// Uraikan `selection.json` sesi konektor (pilihan elemen saat ini di Revit).
/// Fail-closed utuh: model/stamp wajib sama persis dengan snapshot sesi yang
/// tampil; token wajib objek {link,uid} dengan uid tak kosong, tanpa pemisah
/// kanonis ('|', '/', NUL) yang dapat menyamar sebagai identitas lain; maks
/// 1024 token; ganda persis dibuang mempertahan urutan pertama.
fn parse_selection_json(text: &str, model: &str, stamp: &str) -> Result<Vec<(String, String)>, String> {
    let v: Value = serde_json::from_str(text).map_err(|_| "Berkas pilihan Revit tidak terbaca.".to_string())?;
    let obj = v.as_object().ok_or("Berkas pilihan Revit tidak berbentuk objek.")?;
    let mid = obj.get("model_id").and_then(Value::as_str).unwrap_or("");
    if mid.is_empty() || mid != model {
        return Err(format!(
            "Model pilihan berbeda ({mid}). Pilihan hanya berlaku untuk model snapshot yang tampil ({model})."
        ));
    }
    let st = obj.get("stamp").and_then(Value::as_str).unwrap_or("");
    if st.is_empty() || st != stamp {
        return Err("Stamp pilihan berbeda dari snapshot yang tampil. Muat ulang model sebelum membaca pilihan.".into());
    }
    let arr = obj
        .get("tokens")
        .and_then(Value::as_array)
        .ok_or("Berkas pilihan Revit tidak memuat daftar token.")?;
    if arr.len() > 1024 {
        return Err("Pilihan Revit terlalu banyak token. Pilih elemen yang lebih sedikit di Revit.".into());
    }
    let racun = |s: &str| s.contains('|') || s.contains('/') || s.contains('\0');
    let mut hasil: Vec<(String, String)> = Vec::new();
    for t in arr {
        let o = t.as_object().ok_or("Token pilihan Revit tidak berbentuk objek.")?;
        let uid = o.get("uid").and_then(Value::as_str).unwrap_or("").trim();
        let link = o.get("link").and_then(Value::as_str).unwrap_or("").trim();
        if uid.is_empty() || racun(uid) || racun(link) {
            return Err("Token pilihan Revit tidak valid (uid kosong atau berisi pemisah identitas).".into());
        }
        let pair = (link.to_string(), uid.to_string());
        if !hasil.contains(&pair) {
            hasil.push(pair);
        }
    }
    Ok(hasil)
}
#[tauri::command]
pub fn revit_selection(file: String, stamp: String, model: String, p: Value) -> R {
    let f = PathBuf::from(file);
    let s = Snapshot::load(&f).map_err(err)?;
    if s.model_id != model {
        return Err("Model pilihan berbeda dari snapshot yang tampil. Muat ulang model untuk dokumen yang benar.".into());
    }
    if s.timestamp != stamp {
        return Err("Stamp pilihan berbeda dari snapshot yang tampil. Muat ulang model sebelum membaca pilihan.".into());
    }
    if s.stale {
        return Err("Snapshot sesi konektor kedaluwarsa. Ambil ulang volume di Revit lalu muat ulang model.".into());
    }
    if !session(&f) {
        return Err("Pilih sesi konektor Revit terlebih dahulu. File snapshot biasa tidak membawa pilihan Revit.".into());
    }
    let project: Project = serde_json::from_value(p).map_err(|e| e.to_string())?;
    s.check(&project).map_err(err)?;
    let sel = f.with_file_name("selection.json");
    let text = std::fs::read_to_string(&sel)
        .map_err(|_| "Belum ada pilihan Revit pada sesi ini. Pilih elemen di Revit lalu coba lagi.".to_string())?;
    let tokens = parse_selection_json(&text, &s.model_id, &s.timestamp)?;
    Ok(json!({"model": s.model_id, "stamp": s.timestamp, "tokens": tokens.iter().map(|(link, uid)| json!({"link": link, "uid": uid})).collect::<Vec<_>>()}))
}
#[tauri::command]
pub fn quick_groups(source: String, file: Option<String>, p: Value) -> R {
    let project: Project = serde_json::from_value(p).map_err(|e| e.to_string())?;
    let f = pick_file(&source, file, &project.model)?;
    let s = Snapshot::load(&f).map_err(err)?;
    s.check(&project).map_err(err)?;
    let mut project=project;
    let mut catalog=Vec::new();
    if allow_ck(&project) && !s.stale {
        if let Ok(ck)=super::catalog::get("ck"){
            let known:std::collections::HashSet<_>=project.analyses.iter().map(|a|a.code.clone()).collect();
            for a in ck_ready(ck).analyses{
                if !known.contains(&a.code){
                    catalog.push(json!({"name":a.name,"code":a.code,"unit":a.unit}));
                    project.analyses.push(a);
                }
            }
        }
    }
    let mut ids=vec!["";s.rows.len()];
    let grouped=if s.stale{vec![]}else{quick::groups(&project,&s)};
    let names:std::collections::HashMap<_,_>=project.analyses.iter().map(|a|(a.code.as_str(),a.name.as_str())).collect();
    let mut layers=std::collections::HashMap::new();
    for r in &s.rows{
        if !r.stale && !r.material.is_empty(){layers.entry((&r.link,&r.uid)).or_insert_with(std::collections::BTreeSet::new).insert(r.material.as_str());}
    }
    let groups:Vec<Value>=grouped.iter().map(|g|{
        for &idx in &g.rows { ids[idx]=&g.group.id; }
        let mut item=g.group.clone();
        item.suggestions.retain(|code|names.get(code.as_str()).is_some_and(|name|verified_pair(&item.category,&item.type_name,&item.material,name)));
        let mut val=serde_json::to_value(&item).unwrap_or(Value::Null);
        let materials:std::collections::BTreeSet<_>=g.rows.iter().flat_map(|&i|{let r=&s.rows[i]; layers.get(&(&r.link,&r.uid)).into_iter().flatten()}).collect();
        if item.material.is_empty() && !materials.is_empty(){val["layers"]=json!(materials)}
        val
    }).collect();
    let edges=edges_untuk_baris(&s.rows);
    let schedule:Vec<_>=s.rows.iter().enumerate().map(|(i,r)|json_baris_schedule(r,&edges[i],ids[i],s.stale)).collect();
    Ok(json_hasil_quick_groups(&f,&s,quick::element_count(&s),groups,schedule,catalog))
}
/// Validasi mentah field opsional `keys` pada setiap choice JSON sebelum
/// konversi serde. Field absen = kelompok penuh (kompatibel lama). Bila
/// hadir, wajib array tak kosong berisi string tak kosong dan unik —
/// selain itu operasi ditolak tanpa pernah melebar ke kelompok penuh.
fn validasi_keys_choices(choices: &Value) -> Result<(), String> {
    let arr = choices
        .as_array()
        .ok_or("Pilihan harus berupa daftar kelompok.")?;
    for (i, ch) in arr.iter().enumerate() {
        let obj = ch
            .as_object()
            .ok_or_else(|| format!("Pilihan ke-{} harus berupa objek kelompok.", i + 1))?;
        let Some(keys) = obj.get("keys") else { continue };
        let label = obj
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("tanpa id");
        let gagal = |alasan: &str| {
            format!("Kunci subset tidak valid pada pilihan {label}: {alasan}")
        };
        if keys.is_null() {
            return Err(gagal(
                "keys tidak boleh null; hapus field keys untuk kelompok penuh",
            ));
        }
        let items = keys
            .as_array()
            .ok_or_else(|| gagal("keys harus berupa array kunci baris"))?;
        if items.is_empty() {
            return Err(gagal(
                "keys kosong; kirim tanpa field keys untuk kelompok penuh",
            ));
        }
        let mut seen = std::collections::HashSet::new();
        for k in items {
            let k = k.as_str().ok_or_else(|| gagal("setiap kunci harus berupa teks"))?;
            if k.trim().is_empty() {
                return Err(gagal("kunci kosong tidak boleh dikirim"));
            }
            if !seen.insert(k) {
                return Err(gagal("kunci ganda tidak boleh dikirim"));
            }
        }
    }
    Ok(())
}
#[tauri::command]
pub fn quick_preview(file: String, model: String, stamp: String, p: Value, choices: Value) -> R {
    let f = PathBuf::from(file);
    let s = Snapshot::load(&f).map_err(err)?;
    if s.model_id != model || s.timestamp != stamp {
        return Err("Data sumber berubah. Baca ulang sebelum melanjutkan.".into());
    }
    if s.stale {
        return Err("Baca ulang data model di Revit".into());
    }
    let project: Project = serde_json::from_value(p).map_err(|e| e.to_string())?;
    validasi_keys_choices(&choices)?;
    let choices: Vec<quick::Choice> = serde_json::from_value(choices).map_err(|e| e.to_string())?;
    let mut project=project;
    let imports:Vec<_>=choices.iter().map(|c|c.analysis.as_str()).filter(|code|!code.is_empty() && !project.analyses.iter().any(|a|a.code==*code)).collect();
    if !imports.is_empty(){
        let ck=ck_ready(super::catalog::get("ck")?);
        copy_ck(&mut project,&ck,&imports)?;
    }
    let next = quick::preview(&project, &s, &choices).map_err(err)?;
    super::state(next, None)
}

#[cfg(test)]
mod ck_tests {
    use super::*;
    use tr_estimator::{Analysis,Component,Resource};
    fn reference()->Project{
        let mut p=Project::default();
        for (id,price) in [("a",4.),("b",8.),("c",0.)]{
            p.resources.push(Resource{code:id.into(),price,..Default::default()});
            p.analyses.push(Analysis{code:id.into(),unit:"m²".into(),components:vec![Component{code:id.into(),coef:2.,..Default::default()}],..Default::default()});
        }
        p
    }
    #[test] fn ck_rejects_partial_and_abnormal(){
        let mut p=reference();p.analyses[1].overhead=200.;
        let q=ck_ready(p);
        assert_eq!(q.analyses.len(),1);
        assert_eq!(q.analyses[0].code,"a");
    }
    #[test] fn ck_no_overwrite_or_silent_price(){
        let mut p=Project::default();
        let ck=ck_ready(reference());
        assert!(copy_ck(&mut p,&ck,&["a","bad"]).is_err());
        assert!(p.resources.is_empty() && p.analyses.is_empty());
        copy_ck(&mut p,&ck,&["a","a"]).unwrap();
        assert_eq!((p.resources.len(),p.analyses.len()),(1,1));
        assert_eq!(p.analysis_price(&p.analyses[0]),8.);
        p.rates_locked=true;
        assert!(copy_ck(&mut p,&ck,&["b"]).is_err());
    }
}


// CK is an optional, read-only reference. Never inherit project rates or items.
const CK_NOTE:&str="Referensi CK · periksa spesifikasi, tarif, lokasi dan periode.";
fn ck_ready(mut ck:Project)->Project {
    use std::collections::HashMap;
    let mut prices=HashMap::new();
    for r in &ck.resources {
        prices.entry(&r.code).and_modify(|v| *v=0.).or_insert(r.price);
    }
    let mut counts=HashMap::new();
    for a in &ck.analyses { *counts.entry(a.code.clone()).or_insert(0usize)+=1; }
    ck.analyses.retain(|a| !a.code.is_empty() && counts[&a.code]==1 && (0.0..=100.0).contains(&a.overhead)
        && !a.components.is_empty() && a.components.iter().any(|c|c.coef>0.)
        && a.components.iter().all(|c|c.coef>=0. && c.divisor>=0. && prices.get(&c.code).is_some_and(|v|v.is_finite() && *v>0.)));
    ck
}
fn allow_ck(p:&Project)->bool{
    !p.rates_locked && ((p.analyses.is_empty() && p.resources.is_empty()) || p.notes.lines().any(|s|s==CK_NOTE))
}
fn copy_ck(p:&mut Project,ck:&Project,codes:&[&str])->Result<(),String>{
    use std::collections::BTreeSet;
    if codes.is_empty(){return Ok(())}
    if !allow_ck(p){return Err("Tarif terkunci atau proyek telah memiliki basis harga sendiri.".into())}
    let mut added=Vec::new();
    let mut needed=BTreeSet::new();
    for code in codes.iter().copied().collect::<BTreeSet<_>>(){
        let a=ck.analyses.iter().find(|a|a.code==code).ok_or("Analisis CK tidak tersedia atau tidak lengkap.")?;
        if p.analyses.iter().any(|b|b.code==code){return Err("Kode analisis sudah digunakan.".into())}
        needed.extend(a.components.iter().map(|c|c.code.as_str()));
        added.push(a.clone());
    }
    let mut rates=Vec::new();
    for code in needed{
        let r=ck.resources.iter().find(|r|r.code==code).ok_or("Komponen CK tidak ditemukan.")?;
        if let Some(old)=p.resources.iter().find(|v|v.code==code){
            if old!=r{return Err(format!("Tarif {code} berbeda dari CK. Gunakan basis proyek atau harga langsung."))}
        }else{rates.push(r.clone())}
    }
    p.resources.extend(rates);
    p.analyses.extend(added);
    if !p.notes.lines().any(|s|s==CK_NOTE){if !p.notes.is_empty(){p.notes.push('\n')}p.notes.push_str(CK_NOTE)}
    Ok(())
}


#[cfg(test)]
mod match_tests {
    use super::*;
    #[test] fn ck_blocks_false_pairs(){
        for (cat,t,a) in [
           ("Jendela","Windows KM2","PC Windows Server"),
           ("Atap","Atap_Genteng","Pemasangan rangka atap genteng"),
           ("Furnitur","Queen Kamar","Kunci kamar mandi"),
           ("Dinding","WL-EX-120","Siar pasangan conblock"),
           ("Lantai","Keramik Kamar","Lantai keramik artistik 8x8 cm"),
           ("Pipa","PVC Sanitasi","pipa suling PVC"),
           ("Lampu","Downlight putih","Lampu TL 36 watt"),
           ("Tanaman","Pot hitam","Dinding batu hitam"),
        ] {assert!(!verified_pair(cat,t,"",a),"{a}");}
        assert!(verified_pair("Tanaman","Rumput","","Penanaman 1 m2 rumput"));
        assert!(verified_pair("Saniter","Shower","","Pemasangan Shower Set"));
        assert!(verified_pair("Dinding","WL-EX-120","Acian","Pemasangan 1 m2 acian"));
    }
    #[test] fn validasi_keys_choices_semua_bentuk(){
        // Absen: kompatibel lama (kelompok penuh).
        assert!(validasi_keys_choices(&json!([{"id":"g1","analysis":"","price":0}])).is_ok());
        // Valid subset.
        assert!(validasi_keys_choices(&json!([{"id":"g1","keys":["k1","k2"]}])).is_ok());
        // Campuran absen + valid dalam satu daftar.
        assert!(validasi_keys_choices(&json!([{"id":"g1"},{"id":"g2","keys":["k9"]}])).is_ok());
        // Hadir tetapi tidak valid: semua ditolak berbahasa Indonesia.
        for (label,v) in [
            ("null", json!([{"id":"g1","keys":null}])),
            ("kosong", json!([{"id":"g1","keys":[]}])),
            ("ganda", json!([{"id":"g1","keys":["k1","k1"]}])),
            ("nonstring", json!([{"id":"g1","keys":[1]}])),
            ("string kosong", json!([{"id":"g1","keys":[""]}])),
            ("spasi", json!([{"id":"g1","keys":["  "]}])),
            ("bukan array", json!([{"id":"g1","keys":"k1"}])),
            ("bukan daftar", json!({"id":"g1"})),
            ("bukan objek", json!(["g1"])),
        ] {
            let e=validasi_keys_choices(&v).expect_err(label);
            assert!(!e.is_empty(),"{label} harus berpesan kesalahan");
        }
    }
}


#[cfg(test)]
mod edges_tests {
    use super::*;
    fn seg(a: f64) -> [f64; 6] { [a, 0., 0., a + 1., 0., 0.] }
    fn baris(key: &str, link: &str, uid: &str, eid: &str, edges: Option<Vec<[f64; 6]>>) -> Row {
        Row { key: key.into(), link: link.into(), uid: uid.into(), element_id: eid.into(), edges, ..Default::default() }
    }
    #[test] fn edges_hanya_pada_pembawa_asli_tanpa_gandakan_payload() {
        // Urutan produsen: count membawa edges, area/volume null.
        let rows = vec![
            baris("k-count", "", "u1", "11", Some(vec![seg(0.), seg(2.)])),
            baris("k-area", "", "u1", "11", None),
            baris("k-volume", "", "u1", "11", None),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![Some(vec![seg(0.), seg(2.)]), None, None]);
        // Urutan terbalik: pembawa tetap baris count (indeks 2).
        let rows = vec![
            baris("k-area", "", "u1", "11", None),
            baris("k-volume", "", "u1", "11", None),
            baris("k-count", "", "u1", "11", Some(vec![seg(0.)])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![None, None, Some(vec![seg(0.)])]);
        // Koordinat negatif diteruskan verbatim (titik asal model).
        let rows = vec![baris("k", "", "u1", "11", Some(vec![[-3., -2., -1., 4., 5., 6.]]))];
        assert_eq!(edges_untuk_baris(&rows)[0], Some(vec![[-3., -2., -1., 4., 5., 6.]]));
    }
    #[test] fn dedup_himpunan_identik_dan_ruas_ganda() {
        let rows = vec![
            baris("k1", "", "u1", "11", Some(vec![seg(0.), seg(0.), seg(1.)])),
            baris("k2", "", "u1", "11", Some(vec![seg(0.), seg(1.)])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![Some(vec![seg(0.), seg(1.)]), None]);
    }
    #[test] fn konflik_berbeda_ditolak_tanpa_gabung() {
        let rows = vec![
            baris("k1", "", "u1", "11", Some(vec![seg(0.)])),
            baris("k2", "", "u1", "11", Some(vec![seg(9.)])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![None, None]);
    }
    #[test] fn nan_takhingga_dan_titik_ditolak() {
        for (label, bad) in [
            ("nan", [f64::NAN, 0., 0., 1., 0., 0.]),
            ("inf", [0., 0., 0., f64::INFINITY, 0., 0.]),
            ("titik", [1., 2., 3., 1., 2., 3.]),
        ] {
            let rows = vec![baris("k", "", "u1", "11", Some(vec![seg(0.), bad]))];
            assert_eq!(edges_untuk_baris(&rows), vec![None], "{label}");
        }
        // Baris invalid se-elemen meracuni himpunan valid saudaranya.
        let rows = vec![
            baris("k1", "", "u1", "11", Some(vec![seg(0.)])),
            baris("k2", "", "u1", "11", Some(vec![[f64::NAN, 0., 0., 1., 0., 0.]])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![None, None]);
    }
    #[test] fn isolasi_link_dan_cadangan_uid_kosong() {
        // UID sama pada link berbeda tidak bercampur.
        let rows = vec![
            baris("k1", "", "u1", "11", Some(vec![seg(0.)])),
            baris("k2", "link-a", "u1", "11", Some(vec![seg(5.)])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![Some(vec![seg(0.)]), Some(vec![seg(5.)])]);
        // UID kosong: cadangan (link, element_id).
        let rows = vec![
            baris("k1", "link-a", "", "11", Some(vec![seg(0.)])),
            baris("k2", "link-a", "", "11", None),
            baris("k3", "link-a", "", "12", Some(vec![seg(7.)])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![Some(vec![seg(0.)]), None, Some(vec![seg(7.)])]);
    }
    #[test] fn batas_256_ruas_dan_data_lama() {
        let v256: Vec<[f64; 6]> = (0..256).map(|i| seg(i as f64)).collect();
        let rows = vec![baris("k", "", "u1", "11", Some(v256.clone()))];
        assert_eq!(edges_untuk_baris(&rows), vec![Some(v256.clone())]);
        let mut v257 = v256.clone(); v257.push(seg(999.));
        let rows = vec![baris("k", "", "u1", "11", Some(v257))];
        assert_eq!(edges_untuk_baris(&rows), vec![None]);
        // Data lama: null dan kosong sama-sama tanpa geometri.
        let rows = vec![
            baris("k1", "", "u1", "11", None),
            baris("k2", "", "u2", "12", Some(vec![])),
        ];
        assert_eq!(edges_untuk_baris(&rows), vec![None, None]);
    }
    #[test] fn dimensi_bersih_menolak_nonfinite_dan_negatif() {
        assert_eq!(dimensi_bersih(Some([4., 0., 2.8])), Some([4., 0., 2.8]));
        assert_eq!(dimensi_bersih(Some([f64::NAN, 1., 1.])), None);
        assert_eq!(dimensi_bersih(Some([-1., 1., 1.])), None);
        assert_eq!(dimensi_bersih(None), None);
    }
}

#[cfg(test)]
mod payload13_tests {
    use super::*;
    fn baris_payload() -> Row {
        Row {
            key: "model-uji/host/1/count".into(),
            uid: "uid-uji".into(),
            link: "link-uji".into(),
            element_id: "891537".into(),
            category: "Lantai".into(),
            family: "Famili Uji".into(),
            type_name: "Tipe Uji".into(),
            level: "F.F.L.2".into(),
            zone: "Z1".into(),
            material: "Beton".into(),
            method: "count".into(),
            unit: "bh".into(),
            quantity: Some(3.),
            basis: "uji".into(),
            workset: "WS".into(),
            design_option: "DO".into(),
            dimensions: Some([1., 2., 0.]),
            edges: Some(vec![[0., 0., 0., 1., 0., 0.]]),
            ..Default::default()
        }
    }
    #[test] fn baris_snapshot_memuat_family_type_dan_identitas() {
        let r = baris_payload();
        let e = Some(vec![[0., 0., 0., 1., 0., 0.]]);
        let v = json_baris_snapshot(&r, &e);
        assert_eq!(v["family"], "Famili Uji");
        assert_eq!(v["type_name"], "Tipe Uji");
        assert_eq!(v["type"], "Tipe Uji");
        assert_eq!(v["id"], "891537");
        assert_eq!(v["uid"], "uid-uji");
        assert_eq!(v["link"], "link-uji");
        assert_eq!(v["qty"], json!(3.));
        assert_eq!(v["category"], "Lantai");
        assert_eq!(v["derived"], false);
        assert_eq!(v["edges"].as_array().map(|a| a.len()), Some(1));
        assert_eq!(v["dimensions"], json!([1., 2., 0.]));
    }
    #[test] fn baris_snapshot_kosong_jujur_dan_derived() {
        let mut r = baris_payload();
        r.family.clear();
        r.type_name.clear();
        r.key = "model-uji/derived/1/area".into();
        let v = json_baris_snapshot(&r, &None);
        assert_eq!(v["family"], "");
        assert_eq!(v["type_name"], "");
        assert_eq!(v["type"], "");
        assert_eq!(v["derived"], true);
        assert!(v["edges"].is_null());
    }
    #[test] fn baris_schedule_memuat_family_type_name_dan_group() {
        let r = baris_payload();
        let e = Some(vec![[0., 0., 0., 1., 0., 0.]]);
        let v = json_baris_schedule(&r, &e, "GRP-1", false);
        assert_eq!(v["family"], "Famili Uji");
        assert_eq!(v["type"], "Tipe Uji");
        assert_eq!(v["type_name"], "Tipe Uji");
        assert_eq!(v["group"], "GRP-1");
        assert_eq!(v["stale"], false);
        assert_eq!(json_baris_schedule(&r, &e, "GRP-1", true)["stale"], true);
    }
    #[test] fn hasil_quick_groups_memuat_path_dan_flag_sesi() {
        let s = Snapshot {
            schema: 1,
            model_id: "model-uji".into(),
            title: "Judul Uji".into(),
            path: "C:\\Model\\Uji.rvt".into(),
            scope: "seluruh".into(),
            timestamp: "2026-12-14T00:00:00+07:00".into(),
            warnings: vec!["w".into()],
            rows: vec![],
            ..Default::default()
        };
        let v = json_hasil_quick_groups(Path::new("snapshot.json"), &s, 7, vec![json!({"id": "g1"})], vec![json!({"key": "k"})], vec![]);
        assert_eq!(v["path"], "C:\\Model\\Uji.rvt");
        // Path relatif tak-ada bukan berkas sesi: flag wajib bool false,
        // kunci tetap hadir agar konsumen membedakan "bukan sesi" dari
        // "tidak dilaporkan".
        assert_eq!(v["live"], false);
        assert_eq!(v["model"], "model-uji");
        assert_eq!(v["stamp"], "2026-12-14T00:00:00+07:00");
        assert_eq!(v["title"], "Judul Uji");
        assert_eq!(v["file"], "snapshot.json");
        assert_eq!(v["elementCount"], 7);
    }
}


#[cfg(test)]
mod selection15_tests {
    use super::*;
    const M: &str = "model-uji";
    const S: &str = "2026-12-15T08:00:00+07:00";
    #[test]
    fn selection15_valid_dan_dedup() {
        let t = r#"{"model_id":"model-uji","stamp":"2026-12-15T08:00:00+07:00","tokens":[{"link":"","uid":"u1"},{"link":"linkA","uid":"u2"},{"link":"","uid":"u1"}]}"#;
        assert_eq!(
            parse_selection_json(t, M, S).unwrap(),
            vec![("".to_string(), "u1".to_string()), ("linkA".to_string(), "u2".to_string())]
        );
        // Daftar kosong sah (pemanggil menerima 'empty' jujur).
        assert!(parse_selection_json(r#"{"model_id":"model-uji","stamp":"2026-12-15T08:00:00+07:00","tokens":[]}"#, M, S).unwrap().is_empty());
    }
    #[test]
    fn selection15_model_dan_stamp_tolak() {
        for (label, t) in [
            ("model lain", r#"{"model_id":"model-lain","stamp":"2026-12-15T08:00:00+07:00","tokens":[]}"#),
            ("stamp lama", r#"{"model_id":"model-uji","stamp":"2026-12-15T07:00:00+07:00","tokens":[]}"#),
            ("model kosong", r#"{"model_id":"","stamp":"2026-12-15T08:00:00+07:00","tokens":[]}"#),
            ("stamp hilang", r#"{"model_id":"model-uji","tokens":[]}"#),
        ] {
            let e = parse_selection_json(t, M, S).unwrap_err();
            assert!(!e.is_empty(), "{label}");
        }
        let m = parse_selection_json(r#"{"model_id":"x","stamp":"2026-12-15T08:00:00+07:00","tokens":[]}"#, M, S).unwrap_err();
        assert!(m.contains("Model pilihan berbeda"), "{m}");
        let st = parse_selection_json(r#"{"model_id":"model-uji","stamp":"y","tokens":[]}"#, M, S).unwrap_err();
        assert!(st.contains("Stamp pilihan berbeda"), "{st}");
    }
    #[test]
    fn selection15_token_rusak_ditolak_utuh() {
        for (label, toks) in [
            ("uid kosong", r#"[{"link":"","uid":""}]"#),
            ("uid spasi", r#"[{"uid":"  "}]"#),
            ("uid berpipa", r#"[{"uid":"a|b"}]"#),
            ("uid berslash", r#"[{"uid":"a/b"}]"#),
            ("link berpipa", r#"[{"link":"a|b","uid":"u"}]"#),
            ("bukan objek", r#"["u1"]"#),
            ("uid bukan teks", r#"[{"uid":123}]"#),
        ] {
            let t = format!(r#"{{"model_id":"model-uji","stamp":"{S}","tokens":{toks}}}"#);
            assert!(parse_selection_json(&t, M, S).is_err(), "{label}");
        }
        assert!(parse_selection_json(r#"{"model_id":"model-uji","stamp":"2026-12-15T08:00:00+07:00"}"#, M, S).is_err(), "tokens hilang");
        assert!(parse_selection_json(&format!(r#"{{"model_id":"model-uji","stamp":"{S}","tokens":{{}}}}"#), M, S).is_err(), "tokens bukan array");
        let banyak = (0..1025).map(|i| format!(r#"{{"uid":"u{i}"}}"#)).collect::<Vec<_>>().join(",");
        let t = format!(r#"{{"model_id":"model-uji","stamp":"{S}","tokens":[{banyak}]}}"#);
        assert!(parse_selection_json(&t, M, S).is_err(), ">1024 ditolak");
        assert!(parse_selection_json("bukan json", M, S).is_err());
    }
}


fn verified_pair(category:&str,kind:&str,material:&str,analysis:&str)->bool {
    let a=analysis.to_lowercase();
    let t=if material.is_empty(){kind}else{material}.to_lowercase().replace('_'," ");
    if ["bongkar","kikis","perawatan","pemeliharaan","pembersihan","pengujian","penyiraman","pengecatan ulang"].iter().any(|w|a.contains(w)){return false}
    if a.contains("artistik") && !t.contains("artistik"){return false}
    if t.contains("rumput") {return a.contains("penanaman")&&a.contains("rumput")}
    if t.contains("shower") {return a.contains("shower")&&!a.contains("pintu")&&!a.contains("kaca")}
    if t.contains("acian") {return a.contains("acian")&&!a.contains("plester")}
    if t.contains("plaster")||t.contains("plester"){
        return a.contains("plesteran") && (1..=6).any(|i|(t.contains(&format!("1-{i}"))||t.contains(&format!("1:{i}")))&&a.contains(&format!(": {i}pp")))
    }
    if t.contains("keramik") {
        return matches!(category,"Lantai"|"Dinding") && a.contains(&category.to_lowercase()) && a.contains("keramik")
          && !a.contains("border") && !a.contains("bongkar") && !a.contains("rangka")
          && t.split_whitespace().any(|s|s.contains('x') && s.as_bytes().first().is_some_and(u8::is_ascii_digit) && a.split_whitespace().any(|v|v==s))
    }
    if t.contains("genteng")||t.contains("genting"){
        return a.contains("penutup atap") && a.contains("genteng")&&!a.contains("rangka")
    }
    if t.contains("bata merah"){return a.contains("dinding bata merah")&&!a.contains("siar")}
    if t.contains("pipa") || category=="Pipa"{
        return ["ppr","pvc","hdpe"].iter().any(|m|t.contains(m)&&a.contains(m)) && a.contains("pipa") && !a.contains("suling")
         && t.split_whitespace().any(|v|v.ends_with("mm")&&v.as_bytes().first().is_some_and(u8::is_ascii_digit)&&a.split_whitespace().any(|x|x==v))
    }
    if t.contains("cat tembok") {return a.contains("cat tembok")&&!a.contains("ulang")}
    if t.contains("beton") && a.contains("beton") && !a.contains("bekisting"){
        return t.split_whitespace().any(|v|v.starts_with("k-")&&v.len()>3&&a.split_whitespace().any(|x|x==v))
    }
    let words:Vec<_>=t.split_whitespace().collect();
    words.len()>=2 && t.len()>=9 && a==t
}

