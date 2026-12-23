//! N5 Excel desktop (lot L61): `next_export_xlsx` + `next_import_xlsx_preview`.
//!
//! - Ekspor = `tr_estimator::export::export` (salinan R17 di `../r17-reference`)
//!   apa adanya. Gerbang draf meniru persis `export_gate` di
//!   `studio/src-tauri/src/main.rs` R17: proyek kosong ditolak semua format;
//!   ada masalah -> `.xlsx`/`pdf` hanya sebagai draf terkonfirmasi sadar;
//!   format tanpa tanda DRAF jelas (`ahsp`, `print`) diblokir.
//! - Impor pratinjau = `tr_estimator::import::load` R17 (calamine): hanya
//!   nilai tersimpan yang dibaca, rumus tidak pernah dijalankan. Fungsi ini
//!   murni membaca dan tidak menulis apa pun — proyek aktif tidak tertimpa;
//!   hasil terapkan adalah keputusan pemanggil sesudah pratinjau.
//! - Tujuan ekspor yang sudah ada ditolak (tidak pernah menimpa laporan lama).
//! - Ekspor juga menerima DTO penuh `buildNextComputeRequest(...).request`
//!   (master+local+`priceOv` efektif) lewat `next_export_xlsx_value`, supaya
//!   total Excel fisik sama dengan mesin kanonis (P0.4).

use calamine::{Reader, Sheets};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use tr_estimator::{Analysis, Component, Detail, Item, Project, Reading, Resource};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub path: String,
    pub bytes: u64,
    pub sheets: Vec<String>,
    pub total: f64,
    pub item_count: usize,
    pub draft: bool,
    pub problem_count: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewItem {
    pub code: String,
    pub name: String,
    pub unit: String,
    pub qty: f64,
    pub price: f64,
    pub amount: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResource {
    pub code: String,
    pub name: String,
    pub unit: String,
    pub kind: String,
    pub price: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub source_path: String,
    pub project_name: String,
    pub project_code: String,
    pub item_count: usize,
    pub resource_count: usize,
    pub analysis_count: usize,
    pub total: f64,
    pub warnings: Vec<String>,
    pub items: Vec<PreviewItem>,
    pub resources: Vec<PreviewResource>,
    pub values_only: bool,
    pub formula_policy: String,
}

fn used_ahsp_count(p: &Project) -> usize {
    p.items
        .iter()
        .filter(|i| !i.analysis.is_empty() && p.analyses.iter().any(|a| a.code == i.analysis))
        .count()
}

/// Masalah ekspor = `inspect()` proyek + `warnings` tersimpan (sama
/// persis dengan `export_gate` R17 di studio/src-tauri/src/main.rs:58-59).
pub fn export_problems(p: &Project) -> Vec<String> {
    let mut problems = p.inspect();
    problems.extend(p.warnings.iter().cloned());
    problems
}

/// Gerbang ekspor Next — cermin `export_gate` R17 (studio/src-tauri/src/main.rs).
/// Status dibaca ulang dari proyek, bukan angka kiriman klien.
pub fn next_export_gate(p: &Project, kind: &str, draft_confirmed: Option<bool>) -> Result<(), String> {
    let known = matches!(kind, "xlsx" | "pdf" | "ahsp" | "print");
    if !known {
        return Err(format!("Jenis laporan tidak dikenal: {}. Ekspor dibatalkan.", kind));
    }
    if p.items.is_empty() {
        return Err(
            "Proyek belum memiliki pekerjaan. Tambahkan pekerjaan sebelum ekspor; laporan biaya kosong tidak dibuat."
                .into(),
        );
    }
    if kind == "ahsp" && used_ahsp_count(p) == 0 {
        return Err(
            "Belum ada AHSP terpakai yang terhubung ke pekerjaan. Hubungkan pekerjaan ke AHSP sebelum mengekspor PDF AHSP."
                .into(),
        );
    }
    let problems = export_problems(p);
    if !problems.is_empty() {
        let can_draft = matches!(kind, "xlsx" | "pdf");
        if can_draft {
            if draft_confirmed != Some(true) {
                return Err(format!(
                    "Masih ada {} masalah yang perlu diperiksa sebelum ekspor: {}. Ekspor draf memerlukan konfirmasi sadar.",
                    problems.len(),
                    problems.iter().take(3).cloned().collect::<Vec<_>>().join(" • ")
                ));
            }
        } else if kind == "print" {
            return Err(format!(
                "Cetak jilid tidak memuat tanda DRAF yang jelas pada lembar terpilih, jadi jalur berisiko diblokir ({} masalah). Selesaikan pemeriksaan, atau ekspor draf Excel/PDF ringkas.",
                problems.len()
            ));
        } else {
            return Err(format!(
                "PDF AHSP tidak memuat tanda DRAF yang jelas, jadi jalur berisiko diblokir ({} masalah). Selesaikan pemeriksaan sebelum mengekspor PDF AHSP.",
                problems.len()
            ));
        }
    }
    Ok(())
}

fn dto_str<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}
fn dto_num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(0.0)
}
fn dto_bool(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// Bangun `Project` R17 untuk ekspor dari nilai JSON kiriman pemanggil.
///
/// Dua bentuk diterima:
/// - **DTO penuh** `buildNextComputeRequest(...)` (P0.4, bentuk kanonis):
///   `{schemaVersion, info, master, local, priceOv, project}`. Resources/
///   analyses digabung **lokal dulu, master kemudian** (entri pertama menang,
///   sama seperti `next_compute`), lalu `priceOv` efektif diterapkan ke
///   resources — harga beku proyek, faktor buku **tidak** diterapkan lagi di
///   sini. Baris group DTO menjadi induk `Item.group` anak terdekat
///   (bukan baris ekspor), sama seperti leg `.tre3`.
/// - **Proyek R17 polos** (bentuk lama): didekode apa adanya.
pub fn project_from_next_value(v: &Value) -> Result<Project, String> {
    let Some(root) = v.as_object() else {
        return Err("Proyek ekspor harus berupa objek JSON.".into());
    };
    let is_dto = root.contains_key("master")
        || root.contains_key("local")
        || root.contains_key("priceOv");
    let Some(proj) = root.get("project").and_then(Value::as_object) else {
        if is_dto {
            return Err("DTO next_compute tidak memuat objek project.".into());
        }
        return serde_json::from_value(v.clone()).map_err(|e| e.to_string());
    };
    if !is_dto {
        // Amplop berkas .trnext.json {project:{...}} tanpa master/local:
        // perlakukan isi project sebagai proyek polos.
        return serde_json::from_value(Value::Object(proj.clone())).map_err(|e| e.to_string());
    }

    let proj_v = Value::Object(proj.clone());
    let info = root.get("info").cloned().unwrap_or(Value::Null);

    let mut resources: Vec<Resource> = Vec::new();
    for lib_key in ["local", "master"] {
        if let Some(arr) = root
            .get(lib_key)
            .and_then(|l| l.get("resources"))
            .and_then(Value::as_array)
        {
            for r in arr {
                resources.push(Resource {
                    code: dto_str(r, "code").into(),
                    name: dto_str(r, "name").into(),
                    unit: dto_str(r, "unit").into(),
                    kind: dto_str(r, "kind").into(),
                    price: dto_num(r, "price"),
                    source: dto_str(r, "source").into(),
                });
            }
        }
    }
    if let Some(ov) = root.get("priceOv").and_then(Value::as_object) {
        for (code, price) in ov {
            if let Some(price) = price.as_f64().filter(|x| x.is_finite()) {
                for r in resources.iter_mut().filter(|r| &r.code == code) {
                    r.price = price;
                }
            }
        }
    }

    let mut analyses: Vec<Analysis> = Vec::new();
    for lib_key in ["local", "master"] {
        if let Some(arr) = root
            .get(lib_key)
            .and_then(|l| l.get("analyses"))
            .and_then(Value::as_array)
        {
            for a in arr {
                let components = a
                    .get("components")
                    .and_then(Value::as_array)
                    .map(|cs| {
                        cs.iter()
                            .map(|c| Component {
                                code: dto_str(c, "code").into(),
                                coef: dto_num(c, "coef"),
                                divisor: {
                                    let d = dto_num(c, "divisor");
                                    if d > 0.0 { d } else { 1.0 }
                                },
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                analyses.push(Analysis {
                    code: dto_str(a, "code").into(),
                    name: dto_str(a, "name").into(),
                    unit: dto_str(a, "unit").into(),
                    group: dto_str(a, "group").into(),
                    round_components: dto_bool(a, "roundComponents") || dto_bool(a, "round_components"),
                    components,
                    overhead: dto_num(a, "overhead"),
                    source: dto_str(a, "source").into(),
                });
            }
        }
    }

    let mut items: Vec<Item> = Vec::new();
    let mut group_stack: Vec<(i64, String)> = Vec::new();
    if let Some(arr) = proj_v.get("items").and_then(Value::as_array) {
        for it in arr {
            let level = it.get("level").and_then(Value::as_i64).unwrap_or(1);
            group_stack.retain(|(lvl, _)| *lvl < level);
            let name = dto_str(it, "name").to_string();
            if dto_str(it, "type") == "group" {
                group_stack.push((level, name));
                continue;
            }
            let category = dto_str(it, "category");
            let group = group_stack
                .last()
                .map(|(_, n)| n.clone())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| category.to_string());
            let source_raw = dto_str(it, "source");
            let source = if !source_raw.is_empty() {
                source_raw.to_string()
            } else {
                dto_str(it, "priceSource").to_string()
            };
            let details = it
                .get("details")
                .and_then(Value::as_array)
                .map(|ds| {
                    ds.iter()
                        .map(|d| Detail {
                            qty: dto_num(d, "qty"),
                            location: dto_str(d, "location").into(),
                            note: dto_str(d, "note").into(),
                        })
                        .collect()
                })
                .unwrap_or_default();
            let readings = it
                .get("readings")
                .and_then(Value::as_array)
                .map(|rs| {
                    rs.iter()
                        .map(|r| {
                            let dimensions = r
                                .get("dimensions")
                                .and_then(Value::as_array)
                                .filter(|a| !a.is_empty())
                                .map(|a| {
                                    let mut dims = [0.0_f64; 3];
                                    for (i, d) in a.iter().take(3).enumerate() {
                                        dims[i] = d.as_f64().filter(|x| x.is_finite()).unwrap_or(0.0);
                                    }
                                    dims
                                });
                            Reading {
                                key: dto_str(r, "key").into(),
                                label: dto_str(r, "label").into(),
                                level: dto_str(r, "level").into(),
                                unit: dto_str(r, "unit").into(),
                                qty: dto_num(r, "qty"),
                                source: dto_str(r, "source").into(),
                                stale: dto_bool(r, "stale"),
                                uid: dto_str(r, "uid").into(),
                                dimensions,
                                choice: r.get("choice").and_then(Value::as_u64).unwrap_or(0) as u8,
                                ..Default::default()
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let analysis = {
                let a = dto_str(it, "analysis");
                if !a.is_empty() { a } else { dto_str(it, "ahsp") }
            };
            items.push(Item {
                id: dto_str(it, "id").into(),
                code: dto_str(it, "code").into(),
                name,
                unit: dto_str(it, "unit").into(),
                group,
                location: {
                    let loc = dto_str(it, "location");
                    if !loc.is_empty() { loc } else { dto_str(it, "loc") }.to_string()
                },
                analysis: analysis.to_string(),
                price: dto_num(it, "price"),
                source,
                details,
                readings,
                override_qty: it
                    .get("overrideQty")
                    .and_then(Value::as_f64)
                    .filter(|x| x.is_finite())
                    .or_else(|| it.get("override_qty").and_then(Value::as_f64).filter(|x| x.is_finite())),
                reason: dto_str(it, "reason").into(),
                ..Default::default()
            });
        }
    }

    let pick = |key: &str, info_key: &str| -> String {
        let v = dto_str(&proj_v, key);
        if !v.is_empty() { v.to_string() } else { dto_str(&info, info_key).to_string() }
    };
    Ok(Project {
        name: pick("name", "name"),
        address: pick("address", "lokasi"),
        owner: pick("owner", "pemilik"),
        period: dto_str(&proj_v, "period").into(),
        items,
        resources,
        analyses,
        overhead: dto_num(&proj_v, "overhead"),
        profit: dto_num(&proj_v, "profit"),
        tax: dto_num(&proj_v, "tax"),
        smkk: dto_num(&proj_v, "smkk"),
        rounding: dto_num(&proj_v, "rounding"),
        round_down: proj_v
            .get("roundDown")
            .and_then(Value::as_bool)
            .or_else(|| proj_v.get("round_down").and_then(Value::as_bool))
            .unwrap_or(false),
        ..Default::default()
    })
}

/// Ekspor `.xlsx` dari nilai JSON pemanggil (DTO penuh atau proyek polos).
/// Gerbang draf dibaca ulang dari proyek hasil pemetaan di atas dan tetap
/// otoritas Rust — angka dari klien tidak dipercaya.
pub fn next_export_xlsx_value(
    v: &Value,
    dest: &Path,
    draft_confirmed: Option<bool>,
) -> Result<ExportReport, String> {
    let p = project_from_next_value(v)?;
    next_export_xlsx(&p, dest, draft_confirmed)
}

/// Ekspor `.xlsx` desktop = `export::export` R17 salinan, digerbang draf.
/// Tujuan wajib berekstensi `.xlsx`, foldernya ada, dan belum ada berkasnya.
pub fn next_export_xlsx(
    p: &Project,
    dest: &Path,
    draft_confirmed: Option<bool>,
) -> Result<ExportReport, String> {
    next_export_gate(p, "xlsx", draft_confirmed)?;
    let ext_ok = dest
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("xlsx"));
    if !ext_ok {
        return Err(format!(
            "Tujuan ekspor harus berekstensi .xlsx: {}",
            dest.display()
        ));
    }
    if dest.exists() {
        return Err("Gunakan nama baru agar laporan lama tetap aman.".into());
    }
    if let Some(parent) = dest.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            return Err(format!("Folder tujuan tidak ditemukan: {}", parent.display()));
        }
    }
    if let Err(e) = tr_estimator::export::export(p, dest) {
        let _ = std::fs::remove_file(dest);
        return Err(format!("{e:#}"));
    }
    let bytes = std::fs::metadata(dest)
        .map_err(|e| format!("Berkas ekspor tidak terbaca kembali: {e}"))?
        .len();
    let sheets = {
        let book: Sheets<BufReader<File>> = calamine::open_workbook_auto(dest)
            .map_err(|e| format!("Berkas ekspor bukan workbook yang terbaca: {e}"))?;
        book.sheet_names()
    };
    let problems = export_problems(p);
    Ok(ExportReport {
        path: dest.display().to_string(),
        bytes,
        sheets,
        total: p.total(),
        item_count: p.items.len(),
        draft: !problems.is_empty(),
        problem_count: problems.len(),
    })
}

/// Impor `.xlsx` pratinjau: `import::load` R17 baca-nilai-saja -> ringkasan
/// untuk pratinjau. Tidak menulis berkas apa pun dan tidak menerima proyek
/// aktif, sehingga tidak mungkin menimpa pekerjaan yang sedang dibuka.
pub fn next_import_xlsx_preview(path: &Path) -> Result<ImportPreview, String> {
    let ext_ok = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("xlsx"));
    if !ext_ok {
        return Err(format!(
            "Impor pratinjau Next hanya menerima berkas .xlsx: {}",
            path.display()
        ));
    }
    if !path.exists() {
        return Err(format!("Berkas tidak ditemukan: {}", path.display()));
    }
    let p = tr_estimator::import::load(path).map_err(|e| format!("{e:#}"))?;
    let idx = tr_estimator::PriceIndex::new(&p);
    let items = p
        .items
        .iter()
        .map(|i| {
            let qty = i.qty();
            let price = idx.hsp(i);
            PreviewItem {
                code: i.code.clone(),
                name: i.name.clone(),
                unit: i.unit.clone(),
                qty,
                price,
                amount: qty * price,
            }
        })
        .collect::<Vec<_>>();
    let resources = p
        .resources
        .iter()
        .map(|r| PreviewResource {
            code: r.code.clone(),
            name: r.name.clone(),
            unit: r.unit.clone(),
            kind: r.kind.clone(),
            price: r.price,
        })
        .collect::<Vec<_>>();
    Ok(ImportPreview {
        source_path: path.display().to_string(),
        project_name: p.name.clone(),
        project_code: p.code.clone(),
        item_count: p.items.len(),
        resource_count: p.resources.len(),
        analysis_count: p.analyses.len(),
        total: p.total(),
        warnings: p.warnings.clone(),
        items,
        resources,
        values_only: true,
        formula_policy:
            "nilai tersimpan saja (calamine via import::load R17; rumus tidak pernah dijalankan)"
                .into(),
    })
}
