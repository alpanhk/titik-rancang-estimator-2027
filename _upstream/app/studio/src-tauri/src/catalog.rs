use super::{PathBuf, Project, R, Value, engine, err, json};
use std::fs;
pub mod validation;
fn root() -> Result<PathBuf, String> {
    let dir =
        PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("Profil Windows tidak tersedia")?)
            .join("TitikRancang/Masters");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}
fn bundled(id: &str) -> Result<PathBuf, String> {
    let name = match id {
        "ck" => "ck.tre3",
        "margorejo" => "referensi.tre3",
        _ => return Err("Referensi tidak dikenal".into()),
    };
    let dir = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .unwrap()
        .join("data");
    let f = dir.join(name);
    if f.is_file() {
        return Ok(f);
    }
    Ok(root()?
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("Programs/Titik Rancang Estimator/data")
        .join(if id == "ck" { name } else { "margorejo.tre3" }))
}
fn entry(id: &str) -> Result<PathBuf, String> {
    super::security::validate_master_id(id)?;
    Ok(root()?.join(id))
}
pub fn get(id: &str) -> Result<Project, String> {
    let mut p: Project = if matches!(id, "ck" | "margorejo") {
        engine::read(&bundled(id)?, None).map_err(err)?
    } else {
        serde_json::from_slice(&fs::read(entry(id)?.join("data.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?
    };
    p.items.clear();
    p.baselines.clear();
    Ok(p)
}
fn meta(id: &str) -> R {
    if matches!(id, "ck" | "margorejo") {
        let p = get(id)?;
        let ck = id == "ck";
        return Ok(
            json!({"id":id,"name":if ck{"Analisa CK"}else{"Margorejo"},"province":"","city":"","year":if ck{""}else{"2025"},"period":if ck{""}else{"Triwulan I"},"source":"Referensi internal · wilayah harga belum diverifikasi","prices":p.resources.len(),"analyses":p.analyses.len()}),
        );
    }
    let mut m: Value = serde_json::from_slice(&fs::read(entry(id)?.join("meta.json")).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    sanitize_meta_url(&mut m);
    Ok(m)
}
#[tauri::command]
pub fn catalog() -> R {
    let mut rows = vec![];
    for i in fs::read_dir(root()?).map_err(|e| e.to_string())?.flatten() {
        let id = i.file_name();
        if let Some(s) = id.to_str() {
            if let Ok(mut m) = meta(s) {
                m["archived"] = json!(i.path().join("archived").exists());
                rows.push(m)
            }
        }
    }
    rows.sort_by_key(|v| std::cmp::Reverse(v["added"].as_str().unwrap_or("").to_string()));
    for id in ["ck", "margorejo"] {
        if let Ok(m) = meta(id) {
            rows.push(m)
        }
    }
    Ok(json!(rows))
}
#[tauri::command]
pub fn register_master(meta: Value, p: Project) -> R {
    store_master(meta, p, false, None)
}
fn store_master(mut meta: Value, p: Project, revision: bool, lama: Option<&Project>) -> R {
    for k in ["name", "province", "city", "year", "period", "source"] {
        let s = meta[k].as_str().unwrap_or("").trim().to_owned();
        if (s.is_empty() && (!revision || matches!(k, "name" | "source"))) || s.len() > 250 {
            return Err(format!("Lengkapi data sumber ({k})"));
        }
        meta[k] = json!(s)
    }
    if !(revision && meta["year"] == "")
        && !(1900..=2200).contains(&meta["year"].as_str().unwrap().parse::<u16>().unwrap_or(0))
    {
        return Err("Periksa tahun harga".into());
    }
    if p.resources.is_empty() {
        return Err("Tidak ada baris harga dasar pada sumber".into());
    }
    let cek = match lama {
        Some(o) => validation::validate_master_revision(&p, o),
        None => validation::validate_master(&p),
    };
    if !cek.errors.is_empty() {
        return Err(format!("Master tidak valid: {}", cek.errors.join(" • ")));
    }
    let id = engine::id();
    let dir = entry(&id)?;
    meta["id"] = json!(id);
    meta["prices"] = json!(p.resources.len());
    meta["analyses"] = json!(p.analyses.len());
    meta["validated"] = json!(cek.errors.is_empty() && cek.warnings.is_empty());
    meta["validation_warnings"] = json!(cek.warnings.len());
    meta["added"] = json!(engine::stamp());
    sanitize_meta_url(&mut meta);
    let clean = Project {
        name: meta["name"].as_str().unwrap().to_owned(),
        period: scope(&meta),
        resources: p.resources,
        analyses: p.analyses,
        ..Default::default()
    };
    fs::create_dir(&dir)
        .and_then(|_| fs::write(dir.join("data.json"), json!(clean).to_string()))
        .and_then(|_| fs::write(dir.join("meta.json"), meta.to_string()))
        .map_err(|e| e.to_string())?;
    Ok(meta)
}
fn sanitize_meta_url(meta: &mut Value) {
    let clean = meta
        .get("url")
        .and_then(|v| v.as_str())
        .and_then(|u| super::security::sanitize_url_value(u));
    if let Some(obj) = meta.as_object_mut() {
        match clean {
            Some(url) => {
                obj.insert("url".into(), json!(url));
            }
            None => {
                obj.remove("url");
            }
        }
    }
}
fn scope(m: &Value) -> String {
    ["province", "city", "year", "period"]
        .iter()
        .filter_map(|k| m[*k].as_str())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ")
}
#[tauri::command]
pub fn import_master(meta: Value) -> R {
    let f = rfd::FileDialog::new()
        .add_filter("Pustaka", &["xlsx", "csv", "tsv", "tre3"])
        .pick_file()
        .ok_or("Dibatalkan")?;
    let p = if f
        .extension()
        .is_some_and(|x| x.eq_ignore_ascii_case("tre3"))
    {
        engine::read(&f, None)
    } else {
        tr_estimator::import::load(&f)
    }
    .map_err(err)?;
    register_master(meta, p)
}
#[tauri::command]
pub async fn fetch_master(meta: Value) -> R {
    use std::os::windows::process::CommandExt;
    let url = meta["url"].as_str().unwrap_or("").trim().to_owned();
    super::security::validate_public_https_csv_url(&url)?;
    let curl =
        PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows")?).join("System32/curl.exe");
    let file = std::env::temp_dir().join(format!("{}.csv", engine::id()));
    let result = (|| {
        let status = std::process::Command::new(curl)
            .creation_flags(0x08000000)
            .args([
                "-q",
                "--proto",
                "=https",
                "--fail",
                "--silent",
                "--globoff",
                "--max-time",
                "25",
                "--max-filesize",
                "10485760",
                "--output",
            ])
            .arg(&file)
            .arg(url)
            .status()
            .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Unduhan gagal. Versi lokal tetap tersedia.".into());
        }
        let p = tr_estimator::import::load(&file).map_err(err)?;
        register_master(meta, p)
    })();
    let _ = fs::remove_file(file);
    result
}
#[tauri::command]
pub fn from_master(
    basis: Option<String>,
    id: String,
    name: String,
    address: String,
    overhead: f64,
    profit: f64,
    tax: f64,
) -> R {
    if name.trim().is_empty()
        || [overhead, profit, tax]
            .iter()
            .any(|x| !(0.0..=100.).contains(x))
    {
        return Err("Lengkapi nama dan persentase 0–100".into());
    }
    let base = basis.as_deref().filter(|s| !s.is_empty()).unwrap_or(&id);
    let mut src = get(base)?;
    let mut partial = false;
    if base != id {
        src.rates_locked = false;
        let v = super::prices::price_preview(src, id.clone(), None)?;
        if v["applied"] == 0 && v["same"] == 0 {
            return Err("Tidak ada harga yang cocok".into());
        }
        partial = !v["missing"].as_array().unwrap().is_empty();
        src = serde_json::from_value(v["p"].clone()).map_err(|e| e.to_string())?;
    }
    let m = meta(&id)?;
    let mut p = Project {
        name,
        address,
        overhead,
        profit,
        tax,
        profile: "Konsultan".into(),
        date: engine::today(),
        period: format!("{}{}", if partial { "Campuran · " } else { "" }, scope(&m)),
        notes: format!(
            "Master {} · {} · {} · AHSP {}",
            m["name"], m["source"], id, base
        ),
        resources: src.resources,
        analyses: src.analyses,
        ..Default::default()
    };
    let cek = validation::validate_project(&p);
    let mut catatan = cek.errors.into_iter().chain(cek.warnings).collect::<Vec<_>>();
    let nol = validation::hitung_harga_nol(&p);
    if nol > 0 {
        catatan.push(format!("{nol} sumber daya berharga nol (belum terverifikasi) — periksa AHSP yang memakainya sebelum menghitung"));
    }
    for c in &catatan {
        if !p.warnings.contains(c) {
            p.warnings.push(c.clone());
        }
    }
    if !catatan.is_empty() {
        p.notes.push_str(&format!("\nValidasi katalog: {}", catatan.join(" • ")));
    }
    super::state(p, None)
}
#[tauri::command]
pub fn apply_rates(
    path: String,
    id: String,
    selected: Vec<String>,
    revision: u64,
    expected: f64,
) -> R {
    let file = super::security::validate_project_path(&path, &["tre3"])?;
    let old = engine::read(&file, None).map_err(err)?;
    if old.revision != revision {
        return Err("Proyek berubah. Muat ulang sebelum memperbarui.".into());
    }
    let m = meta(&id)?;
    let v = super::prices::price_preview(old.clone(), id.clone(), Some(selected))?;
    if v["applied"] == 0 || v["after"].as_f64() != Some(expected) {
        return Err("Perubahan tidak sama dengan pratinjau. Periksa kembali.".into());
    }
    let mut p: Project = serde_json::from_value(v["p"].clone()).map_err(|e| e.to_string())?;
    let cek = validation::validate_master_revision(&p, &old);
    let mut masalah = validation::validate_project_rates(&p);
    masalah.extend(cek.errors.iter().cloned());
    if !masalah.is_empty() {
        return Err(format!("Perubahan harga tidak disimpan: {}", masalah.join(" • ")));
    }
    for w in &cek.warnings {
        if !p.warnings.contains(w) {
            p.warnings.push(w.clone());
        }
    }
    let partial = v["applied"].as_u64().unwrap() as usize != v["changes"].as_array().unwrap().len()
        || !v["missing"].as_array().unwrap().is_empty();
    let label = scope(&m);
    p.period = format!(
        "{}{}",
        if partial { "Campuran · " } else { "" },
        if label.is_empty() {
            m["name"].as_str().unwrap_or("")
        } else {
            &label
        }
    );
    let note = format!(
        "HARSAT {} · {} · {} harga · {}",
        m["name"], p.period, v["applied"], id
    );
    p.notes.push_str(&format!("\n{note}"));
    let dir = file.with_file_name("Cadangan-5D");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut backup = old;
    engine::save(
        &dir.join(format!("Harga-r{revision}-{}.tre3", engine::id())),
        &mut backup,
        "Sebelum pembaruan harga",
        true,
    )
    .map_err(err)?;
    engine::save(&file, &mut p, &note, false).map_err(err)?;
    super::state(p, Some(file.display().to_string()))
}

#[tauri::command]
pub fn library(id: String) -> R {
    let p = get(&id)?;
    let rates = p
        .analyses
        .iter()
        .map(|a| p.analysis_price(a))
        .collect::<Vec<_>>();
    let cek = validation::validate_master(&p);
    let vw = cek.warnings.len();
    let vw3 = cek.warnings.iter().take(20).cloned().collect::<Vec<_>>();
    let valid = cek.is_ok() && cek.warnings.is_empty();
    let verr = cek.errors;
    Ok(json!({"p":p,"rates":rates,"validation":{"errors":verr,"warnings_count":vw,"warnings":vw3,"validated":valid}}))
}
#[tauri::command]
pub fn save_library(parent: String, mut meta: Value, p: Project) -> R {
    let old = get(&parent)?;
    if !meta.is_object() {
        return Err("Identitas tidak lengkap".into());
    }
    let m = super::catalog::meta(&parent)?;
    let cek = validation::validate_master_revision(&p, &old);
    if !cek.errors.is_empty() {
        return Err(format!("Master tidak valid: {}", cek.errors.join(" • ")));
    }
    meta["parent"] = json!(parent);
    meta["family"] = m.get("family").cloned().unwrap_or(json!(parent));
    let mut log = Vec::new();
    for r in &p.resources {
        if let Some(prev) = old.resources.iter().find(|x| x.code == r.code) {
            if prev != r {
                log.push(json!([r.code, r.name, prev.price, r.price]))
            }
        } else {
            log.push(json!([r.code, r.name, null, r.price]))
        }
    }
    for r in &old.resources {
        if !p.resources.iter().any(|x| x.code == r.code) {
            log.push(json!([r.code, r.name, r.price, null]))
        }
    }
    for a in &p.analyses {
        if old.analyses.iter().find(|x| x.code == a.code) != Some(a) {
            log.push(json!([a.code, a.name, "AHSP", "Diubah / baru"]))
        }
    }
    for a in &old.analyses {
        if !p.analyses.iter().any(|x| x.code == a.code) {
            log.push(json!([a.code, a.name, "AHSP", "Dihapus"]))
        }
    }
    meta["changes"] = json!(log);
    store_master(meta, p, true, Some(&old))
}
#[tauri::command]
pub fn archive_master(id: String, archive: bool) -> R {
    let path = entry(&id)?.join("archived");
    if archive {
        fs::write(path, b"1").map_err(|e| e.to_string())?
    } else if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?
    }
    Ok(Value::Null)
}

