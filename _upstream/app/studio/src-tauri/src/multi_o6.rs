//! O6 MultiEkspor — simpan byte hasil ekspor Multi-RAB (.xlsx/.pdf) lewat dialog OS.
//!
//! Terdaftar di `main.rs` (A12): `mod multi_o6;` dan
//! `multi_o6::next_multi_save_bytes` pada `tauri::generate_handler![...]`.
//! UI MultiEkspor memanggil `invoke("next_multi_save_bytes", ...)` untuk .xlsx dan
//! memakai fallback unduhan WebView bila perintah tidak tersedia; .pdf memakai
//! `next_pdf_save` yang sudah ada.
//!
//! Sifat keamanan: ekstensi dibatasi xlsx/pdf, path divalidasi n2security,
//! berkas lama TIDAK pernah ditimpa (tulis .part lalu rename), byte kosong ditolak.

use super::{json, Value};
use std::path::PathBuf;
use tauri::Manager;

const MAX_BYTES: usize = 256 * 1024 * 1024;

fn ext_allowed(raw: &str) -> Option<&'static str> {
    match raw.trim().trim_start_matches('.').to_ascii_lowercase().as_str() {
        "xlsx" => Some("xlsx"),
        "pdf" => Some("pdf"),
        _ => None,
    }
}

fn clean_default_name(raw: Option<&str>, ext: &str) -> String {
    let base = raw.unwrap_or("").trim();
    let cleaned: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let t = cleaned.trim().trim_matches('.').trim();
    let suffix = format!(".{ext}");
    if t.is_empty() {
        format!("Ekspor Multi RAB.{ext}")
    } else if t.to_ascii_lowercase().ends_with(&suffix) {
        t.to_string()
    } else {
        format!("{t}{suffix}")
    }
}

fn ensure_ext(path: PathBuf, ext: &str) -> PathBuf {
    if path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case(ext)) {
        path
    } else {
        let mut os = path.into_os_string();
        os.push(format!(".{ext}"));
        PathBuf::from(os)
    }
}

/// Simpan byte ekspor ke path pilihan pengguna. Mengembalikan
/// `{ "cancelled": false, "path": "..." }` atau galasan teks bila batal/gagal.
#[tauri::command]
pub async fn next_multi_save_bytes(
    app: tauri::AppHandle,
    bytes: Vec<u8>,
    default_name: Option<String>,
    ext: String,
) -> Result<Value, String> {
    let ext = ext_allowed(&ext).ok_or("Jenis berkas hanya xlsx atau pdf.")?;
    if bytes.is_empty() {
        return Err("Berkas kosong tidak disimpan.".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err(format!("Berkas {} byte melebihi batas {} byte.", bytes.len(), MAX_BYTES));
    }
    let name = clean_default_name(default_name.as_deref(), ext);
    let parent = app.get_webview_window("main");
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = rfd::FileDialog::new()
            .add_filter(ext.to_ascii_uppercase(), &[ext])
            .set_file_name(&name);
        let dialog = match &parent {
            Some(w) => dialog.set_parent(w),
            None => dialog,
        };
        let picked = dialog.save_file().ok_or("Dibatalkan")?;
        let path = ensure_ext(picked, ext);
        let valid = crate::n2security::validate_project_path(&path.to_string_lossy(), &[ext])?;
        if valid.exists() {
            return Err("Gunakan nama baru agar berkas lama tetap aman.".into());
        }
        let tmp = valid.with_extension(format!("{ext}.part{}", std::process::id()));
        std::fs::write(&tmp, &bytes).map_err(|e| format!("Gagal menulis berkas: {e}"))?;
        if let Err(e) = std::fs::rename(&tmp, &valid) {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("Gagal menyimpan berkas: {e}"));
        }
        Ok(json!({ "cancelled": false, "path": valid.to_string_lossy() }))
    })
    .await
    .map_err(|e| format!("Gagal menjalankan tugas simpan: {e}"))?
}
