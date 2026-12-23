//! Defensive helpers for IPC inputs (pure std, unit-testable without Tauri).
//! These only narrow what the webview may ask the Rust side to do; the
//! existing native file dialogs remain the normal path-selection flow.

use std::path::{Path, PathBuf};

/// An IPC-supplied project path must be absolute, free of surrounding
/// whitespace/NUL, and carry an allowlisted extension.
pub fn validate_project_path(raw: &str, extensions: &[&str]) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.contains('\0') || raw != raw.trim() {
        return Err("Path tidak valid.".into());
    }
    let path = Path::new(raw);
    if !path.is_absolute() || path.file_name().is_none() {
        return Err("Path harus absolut.".into());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .ok_or_else(|| "Path tidak memiliki ekstensi.".to_string())?;
    if !extensions.iter().any(|e| ext.eq_ignore_ascii_case(e)) {
        return Err("Ekstensi berkas tidak diizinkan.".into());
    }
    Ok(path.to_path_buf())
}

/// Master IDs are generated as UUIDs; accept only that exact shape so an
/// ID can never smuggle separators or traversal into a filesystem path.
pub fn validate_master_id(id: &str) -> Result<(), String> {
    let bytes = id.as_bytes();
    let err = || "ID master tidak valid".to_string();
    if bytes.len() != 36 {
        return Err(err());
    }
    for (i, &c) in bytes.iter().enumerate() {
        if matches!(i, 8 | 13 | 18 | 23) {
            if c != b'-' {
                return Err(err());
            }
        } else if !c.is_ascii_hexdigit() {
            return Err(err());
        }
    }
    Ok(())
}

/// Public HTTPS CSV URL for the master fetch feature: the original scheme/
/// suffix/token-character rules, plus a rejection of localhost and
/// private/loopback/link-local IPv4 hosts. Hostname allowlisting stays
/// the user's explicit choice in the UI.
pub fn validate_public_https_csv_url(raw: &str) -> Result<(), String> {
    let err = || "Gunakan alamat HTTPS publik yang berakhir .csv tanpa token.".to_string();
    if raw.is_empty()
        || raw.chars().any(|c| c.is_whitespace() || c.is_control())
        || !raw.starts_with("https://")
        || raw.contains('@')
        || raw.contains('?')
        || raw.contains('#')
        || !raw.ends_with(".csv")
    {
        return Err(err());
    }
    let rest = &raw["https://".len()..];
    let hostport = rest.split('/').next().unwrap_or("");
    if hostport.is_empty() {
        return Err(err());
    }
    let host = match hostport.rsplit_once(':') {
        Some((h, p)) => {
            if p.is_empty() || !p.bytes().all(|c| c.is_ascii_digit()) {
                return Err(err());
            }
            h
        }
        None => hostport,
    };
    if host.is_empty() || host.contains("..") || host.starts_with('.') {
        return Err(err());
    }
    let lower = host.to_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") {
        return Err(err());
    }
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() == 4
        && parts
            .iter()
            .all(|p| !p.is_empty() && p.bytes().all(|c| c.is_ascii_digit()))
    {
        let mut n = [0u32; 4];
        for (i, p) in parts.iter().enumerate() {
            n[i] = p.parse().map_err(|_| err())?;
        }
        let private = n[0] == 0
            || n[0] == 10
            || n[0] == 127
            || (n[0] == 192 && n[1] == 168)
            || (n[0] == 172 && (16..=31).contains(&n[1]))
            || (n[0] == 169 && n[1] == 254)
            || (n[0] == 100 && (64..=127).contains(&n[1]));
        if private {
            return Err(err());
        }
    }
    Ok(())
}

/// Returns the trimmed URL only when it is a clean public HTTPS CSV
/// reference. Sensitive values (query/fragment, credentials, private
/// hosts, non-HTTPS) must never be persisted or handed back to the UI;
/// callers drop the key instead so the user re-enters it when needed.
pub fn sanitize_url_value(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    validate_public_https_csv_url(trimmed).ok()?;
    Some(trimmed.to_string())
}

/// The estimator executable must be a regular file sitting directly in
/// the GUI executable's own folder (canonical parent must match), so a
/// planted link/junction in a portable folder cannot redirect the spawn.
pub fn sibling_exe(current_exe: &Path, expected_name: &str) -> Result<PathBuf, String> {
    let err_name = || "Nama program tidak valid.".to_string();
    if expected_name.is_empty()
        || expected_name.contains('/')
        || expected_name.contains('\\')
        || !expected_name.to_lowercase().ends_with(".exe")
        || Path::new(expected_name)
            .file_name()
            .map(|n| !n.to_string_lossy().eq_ignore_ascii_case(expected_name))
            .unwrap_or(true)
    {
        return Err(err_name());
    }
    let dir = current_exe
        .parent()
        .ok_or_else(|| "Folder program tidak tersedia.".to_string())?;
    let candidate = dir.join(expected_name);
    if !candidate.is_file() {
        return Err("Program pendamping tidak ditemukan.".into());
    }
    let canon_dir = dir.canonicalize().map_err(|e| e.to_string())?;
    let canon = candidate.canonicalize().map_err(|e| e.to_string())?;
    if canon.parent() != Some(canon_dir.as_path()) {
        return Err("Program pendamping berada di luar folder aplikasi.".into());
    }
    Ok(canon)
}

/// One-line summary of project validation errors for the save path:
/// surfaced as a single persisted warning so drafts stay saveable
/// (never blocks) without flooding warnings on large projects.
pub fn summarize_validation(errors: &[String]) -> Option<String> {
    if errors.is_empty() {
        return None;
    }
    let shown = errors
        .iter()
        .take(3)
        .cloned()
        .collect::<Vec<_>>()
        .join(" • ");
    Some(format!(
        "Validasi proyek: {} masalah — periksa sebelum ekspor/cetak ({shown})",
        errors.len()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_path_requires_absolute_allowlisted_ext() {
        assert!(validate_project_path(r"C:\QA\Proyek.tre3", &["tre3"]).is_ok());
        assert!(validate_project_path(r"C:\QA\Proyek.TRE3", &["tre3"]).is_ok());
        assert!(validate_project_path("Proyek.tre3", &["tre3"]).is_err());
        assert!(validate_project_path(r"C:\QA\Ref.xlsx", &["tre3"]).is_err());
        assert!(validate_project_path("", &["tre3"]).is_err());
    }

    #[test]
    fn master_id_requires_uuid_shape() {
        assert!(validate_master_id("01234567-89ab-cdef-0123-456789abcdef").is_ok());
        assert!(validate_master_id(&"-".repeat(36)).is_err());
        assert!(validate_master_id(&"a".repeat(36)).is_err());
        assert!(validate_master_id("ck").is_err());
    }

    #[test]
    fn csv_url_rejects_private_hosts() {
        assert!(validate_public_https_csv_url("https://example.com/x.csv").is_ok());
        assert!(validate_public_https_csv_url("https://192.168.1.5/x.csv").is_err());
        assert!(validate_public_https_csv_url("https://localhost/x.csv").is_err());
        assert!(validate_public_https_csv_url("http://example.com/x.csv").is_err());
    }

    #[test]
    fn sanitize_url_keeps_clean_drops_sensitive() {
        assert_eq!(
            sanitize_url_value("https://example.com/data/prices.csv").as_deref(),
            Some("https://example.com/data/prices.csv")
        );
        assert!(sanitize_url_value("  https://example.com/x.csv ").is_some());
        assert!(sanitize_url_value("https://example.com/x.csv?token=rahasia").is_none());
        assert!(sanitize_url_value("https://example.com/x.csv#frag").is_none());
        assert!(sanitize_url_value("https://user:pass@example.com/x.csv").is_none());
        assert!(sanitize_url_value("https://192.168.1.5/x.csv").is_none());
        assert!(sanitize_url_value("http://example.com/x.csv").is_none());
        assert!(sanitize_url_value("").is_none());
    }

    #[test]
    fn summary_is_capped_and_optional() {
        assert!(summarize_validation(&[]).is_none());
        let many: Vec<String> = (1..=5).map(|i| format!("ERR{i}")).collect();
        let s = summarize_validation(&many).unwrap();
        assert!(s.contains("5 masalah") && s.contains("ERR3") && !s.contains("ERR4"));
    }

    #[test]
    fn sibling_exe_must_sit_in_same_folder() {
        let base = std::env::temp_dir().join(format!("a8r6i-unit-{}", std::process::id()));
        let bin = base.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("tr_estimator.exe"), b"fake").unwrap();
        let current = bin.join("tr_studio.exe");
        let got = sibling_exe(&current, "tr_estimator.exe");
        let missing = sibling_exe(&current, "missing.exe");
        let _ = std::fs::remove_dir_all(&base);
        assert!(got.is_ok());
        assert!(missing.is_err());
    }
}
