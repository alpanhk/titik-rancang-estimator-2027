//! Validasi defensif untuk input IPC (pure std, dapat diuji unit tanpa Tauri).
//! Mengikuti pola `studio/src-tauri/src/security.rs` (R17), dipersempit khusus
//! untuk tahap N2: hanya berkas proyek JSON lokal (tanpa fungsi jaringan/CSV URL).

use std::path::{Component, Path, PathBuf};

/// Ekstensi berkas proyek yang diizinkan pada tahap N2.
/// Format kanonis jangka panjang (.tre3 / migrasi) ditetapkan pada tahap N4.
pub const ALLOWED_PROJECT_EXTS: &[&str] = &["json"];

/// Ekstensi berkas Excel hasil ekspor (OOXML). Dipakai dialog simpan khusus
/// Excel agar tidak pernah tertukar dengan ekstensi proyek di atas.
pub const ALLOWED_XLSX_EXTS: &[&str] = &["xlsx"];

/// Memastikan path berkas dari frontend:
/// - tidak kosong, tanpa NUL/karakter kontrol, tanpa spasi tepi,
/// - absolut (bukan relatif),
/// - tidak mengandung segmen traversal induk (`..`),
/// - memiliki nama berkas (bukan direktori akar/berakhir separator),
/// - memakai ekstensi pada daftar putih (case-insensitive).
pub fn validate_project_path(raw: &str, extensions: &[&str]) -> Result<PathBuf, String> {
    if raw.is_empty() || raw != raw.trim() {
        return Err("Path tidak valid (kosong atau memiliki spasi tepi).".into());
    }
    if raw.chars().any(|c| c == '\0' || c.is_control()) {
        return Err("Path tidak valid (mengandung karakter kontrol/NUL).".into());
    }
    let path = Path::new(raw);
    if !path.is_absolute() || path.file_name().is_none() {
        return Err("Path harus absolut dan menunjuk ke berkas.".into());
    }
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Path tidak boleh mengandung segmen '..'.".into());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .ok_or_else(|| "Path tidak memiliki ekstensi.".to_string())?;
    if !extensions.iter().any(|e| ext.eq_ignore_ascii_case(e)) {
        return Err(format!("Ekstensi berkas '.{ext}' tidak diizinkan."));
    }
    Ok(path.to_path_buf())
}

/// Membersihkan nama berkas bawaan untuk dialog Simpan OS agar tidak memuat
/// pemisah path, NUL, atau karakter ilegal Windows. Hasil dapat kosong.
fn clean_default_file_name(raw: Option<&str>) -> String {
    let base = raw.unwrap_or("").trim();
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    cleaned.trim().trim_matches('.').trim().to_string()
}

/// Membersihkan nama berkas bawaan dialog Simpan proyek agar berakhir `.trnext.json`.
pub fn sanitize_default_file_name(raw: Option<&str>) -> String {
    let trimmed = clean_default_file_name(raw);
    if trimmed.is_empty() {
        return "Proyek.trnext.json".into();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.ends_with(".trnext.json") {
        trimmed.to_string()
    } else if lower.ends_with(".json") {
        let stem = &trimmed[..trimmed.len() - 5];
        if stem.is_empty() {
            "Proyek.trnext.json".into()
        } else {
            format!("{stem}.trnext.json")
        }
    } else {
        format!("{trimmed}.trnext.json")
    }
}

/// Membersihkan nama berkas bawaan dialog Simpan Excel agar berakhir `.xlsx`
/// tunggal. Sufiks warisan ".trnext.json" dibuang, tidak pernah ditambahkan
/// di belakang ".xlsx" (akar bug "<nama>.xlsx.trnext.json").
pub fn sanitize_default_xlsx_file_name(raw: Option<&str>) -> String {
    let trimmed = clean_default_file_name(raw);
    if trimmed.is_empty() {
        return "Proyek.xlsx".into();
    }
    let lower = trimmed.to_ascii_lowercase();
    let stem: &str = if lower.ends_with(".xlsx") {
        &trimmed
    } else if lower.ends_with(".trnext.json") {
        &trimmed[..trimmed.len() - ".trnext.json".len()]
    } else if lower.ends_with(".json") {
        let stem = &trimmed[..trimmed.len() - ".json".len()];
        if stem.is_empty() {
            return "Proyek.xlsx".into();
        }
        stem
    } else {
        &trimmed
    };
    if stem.is_empty() {
        "Proyek.xlsx".into()
    } else if stem.to_ascii_lowercase().ends_with(".xlsx") {
        stem.to_string()
    } else {
        format!("{stem}.xlsx")
    }
}

/// Memastikan path hasil dialog Simpan Excel berakhir `.xlsx` tunggal:
/// nama tanpa ekstensi mendapat ".xlsx" (bukan ".trnext.json"), dan sufiks
/// warisan ".xlsx.trnext.json" dikembalikan menjadi ".xlsx".
pub fn ensure_save_xlsx_extension(path: PathBuf) -> PathBuf {
    let is_xlsx = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("xlsx"));
    if is_xlsx {
        return path;
    }
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        if name.to_ascii_lowercase().ends_with(".xlsx.trnext.json") {
            return path.with_file_name(&name[..name.len() - ".trnext.json".len()]);
        }
        path.with_file_name(format!("{name}.xlsx"))
    } else {
        path
    }
}

/// Memastikan path hasil dialog Simpan berakhir `.trnext.json` bila pengguna
/// mengetik nama tanpa ekstensi `.json`.
pub fn ensure_save_extension(path: PathBuf) -> PathBuf {
    let is_json = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("json"));
    if is_json {
        return path;
    }
    if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
        path.with_file_name(format!("{name}.trnext.json"))
    } else {
        path
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn abs_sample(rel: &str) -> String {
        std::env::temp_dir().join(rel).to_string_lossy().into_owned()
    }

    #[test]
    fn accepts_valid_absolute_json_paths() {
        assert!(validate_project_path(&abs_sample("Proyek.trnext.json"), ALLOWED_PROJECT_EXTS).is_ok());
        assert!(validate_project_path(&abs_sample("PROYEK.JSON"), ALLOWED_PROJECT_EXTS).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn accepts_windows_drive_paths() {
        assert!(validate_project_path(r"C:\QA\Proyek.trnext.json", ALLOWED_PROJECT_EXTS).is_ok());
        assert!(validate_project_path(r"D:\Estimasi\gedung.JSON", ALLOWED_PROJECT_EXTS).is_ok());
        assert!(validate_project_path(r"C:\QA\jahat.exe", ALLOWED_PROJECT_EXTS).is_err());
    }

    #[test]
    fn rejects_invalid_paths_n2_t05() {
        assert!(validate_project_path("", ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path("Proyek.trnext.json", ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path(&abs_sample("malware.exe"), ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path(&abs_sample("proyek.tre3"), ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path(&abs_sample("tanpa-ekstensi"), ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path(&format!("{}\0.json", abs_sample("a")), ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path(&format!(" {}", abs_sample("a.json")), ALLOWED_PROJECT_EXTS).is_err());
        assert!(validate_project_path(&format!("{} ", abs_sample("a.json")), ALLOWED_PROJECT_EXTS).is_err());
        let traversal = std::env::temp_dir()
            .join("sub")
            .join("..")
            .join("a.json")
            .to_string_lossy()
            .into_owned();
        assert!(validate_project_path(&traversal, ALLOWED_PROJECT_EXTS).is_err());
    }

    #[test]
    fn sanitizes_default_file_names() {
        assert_eq!(sanitize_default_file_name(None), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("   ")), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("Gedung A")), "Gedung A.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("Gedung.trnext.json")), "Gedung.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("../a:b\\c*?.json")), "abc.trnext.json");
    }

    #[test]
    fn sanitizes_default_xlsx_file_names() {
        assert_eq!(sanitize_default_xlsx_file_name(None), "Proyek.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("   ")), "Proyek.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("RAB")), "RAB.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("RAB.xlsx")), "RAB.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("RAB.XLSX")), "RAB.XLSX");
        assert_eq!(sanitize_default_xlsx_file_name(Some("RAB.xlsx.trnext.json")), "RAB.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("RAB.trnext.json")), "RAB.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("RAB.json")), "RAB.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("../a:b\\c*?.xlsx")), "abc.xlsx");
    }

    #[test]
    fn ensures_save_xlsx_extension_single() {
        let name_of = |p: &PathBuf| p.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(name_of(&ensure_save_xlsx_extension(PathBuf::from("RAB.xlsx"))), "RAB.xlsx");
        assert_eq!(name_of(&ensure_save_xlsx_extension(PathBuf::from("RAB"))), "RAB.xlsx");
        assert_eq!(
            name_of(&ensure_save_xlsx_extension(PathBuf::from("RAB.xlsx.trnext.json"))),
            "RAB.xlsx"
        );
        // Proyek tetap tidak berubah oleh fungsi xlsx, dan sebaliknya.
        assert_eq!(name_of(&ensure_save_extension(PathBuf::from("Uji"))), "Uji.trnext.json");
        assert_eq!(name_of(&ensure_save_extension(PathBuf::from("Uji.json"))), "Uji.json");
    }

    // L108: asersi L106 diterjemahkan ke desain mode eksplisit SprintFinal
    // (`save_xlsx` di main.rs), menggantikan jenis-dari-ekstensi
    // `save_kind_from_default_name`. Hasil akhir yang dijamin sama; dua
    // penyesuaian disengaja: nama bawaan xlsx kosong = "Proyek.xlsx"
    // (SprintFinal, bukan "Ekspor.xlsx" L106), dan ".xlsx.trnext.json"
    // dibuang menjadi ".xlsx" tunggal (bukan ditambah ".xlsx" di belakang).
    fn file_name_of(p: &PathBuf) -> String {
        p.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string()
    }

    #[test]
    fn l108_mode_eksplisit_dari_nama() {
        // Xlsx eksplisit: nama .xlsx (case-insensitive, spasi tepi) tetap.
        assert_eq!(sanitize_default_xlsx_file_name(Some("Draf.xlsx")), "Draf.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("Draf.XLSX")), "Draf.XLSX");
        assert_eq!(sanitize_default_xlsx_file_name(Some("  Draf.xlsx  ")), "Draf.xlsx");
        // Proyek eksplisit: perilaku lama persis.
        assert_eq!(sanitize_default_file_name(Some("Proyek.trnext.json")), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("Proyek.json")), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("Proyek")), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(None), "Proyek.trnext.json");
    }

    #[test]
    fn l108_xlsx_tetap_xlsx_tidak_ditambah_trnext_json() {
        assert_eq!(sanitize_default_xlsx_file_name(Some("Draf.xlsx")), "Draf.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(Some("Draf.XLSX")), "Draf.XLSX");
        assert_eq!(file_name_of(&ensure_save_xlsx_extension(PathBuf::from("Draf.xlsx"))), "Draf.xlsx");
        assert_eq!(file_name_of(&ensure_save_xlsx_extension(PathBuf::from("Draf.XLSX"))), "Draf.XLSX");
    }

    #[test]
    fn l108_nama_polos_xlsx_diberi_xlsx() {
        assert_eq!(sanitize_default_xlsx_file_name(Some("Draf")), "Draf.xlsx");
        assert_eq!(sanitize_default_xlsx_file_name(None), "Proyek.xlsx");
        assert_eq!(file_name_of(&ensure_save_xlsx_extension(PathBuf::from("Draf"))), "Draf.xlsx");
        // Sufiks warisan dibuang: hasil akhir .xlsx tunggal.
        assert_eq!(
            file_name_of(&ensure_save_xlsx_extension(PathBuf::from("Draf.xlsx.trnext.json"))),
            "Draf.xlsx"
        );
    }

    #[test]
    fn l108_json_tetap_trnext_json() {
        assert_eq!(sanitize_default_file_name(Some("Proyek")), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("Proyek.json")), "Proyek.trnext.json");
        assert_eq!(sanitize_default_file_name(Some("Proyek.trnext.json")), "Proyek.trnext.json");
        assert_eq!(file_name_of(&ensure_save_extension(PathBuf::from("Proyek"))), "Proyek.trnext.json");
        assert_eq!(file_name_of(&ensure_save_extension(PathBuf::from("Proyek.json"))), "Proyek.json");
        assert_eq!(
            file_name_of(&ensure_save_extension(PathBuf::from("Proyek.trnext.json"))),
            "Proyek.trnext.json"
        );
    }

    #[test]
    fn l108_batal_tetap_batal() {
        // Pola `.map(ensure_...)` sama seperti di main.rs: None tetap None.
        assert_eq!(Option::<PathBuf>::None.map(ensure_save_xlsx_extension), None);
        assert_eq!(Option::<PathBuf>::None.map(ensure_save_extension), None);
        assert_eq!(
            Some(PathBuf::from("Draf")).map(ensure_save_xlsx_extension).map(|p| file_name_of(&p)),
            Some("Draf.xlsx".to_string())
        );
    }

    #[test]
    fn l108_filter_per_mode() {
        // String filter dialog kini inline di main.rs per mode; konstanta
        // ekstensi yang menjadi sumber filter tetap persis.
        assert_eq!(ALLOWED_XLSX_EXTS, &["xlsx"][..]);
        assert_eq!(ALLOWED_PROJECT_EXTS, &["json"][..]);
    }
}
