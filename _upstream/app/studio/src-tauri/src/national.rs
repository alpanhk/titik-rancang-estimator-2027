//! Akses baca-saja paket katalog nasional/lokal NEXT R2 (P0.1).
//!
//! WebView hanya mengirim ID paket, filter, dan ID entitas. Lokasi berkas dan
//! SHA-256 berasal dari registry.json yang dikelola di luar WebView.
//!
//! Registri berada di `%LOCALAPPDATA%/TitikRancang/Catalogs/registry.json`:
//! `{"schemaVersion":1,"packages":[{"id":"next-r2-pilot","version":"TEST-1","file":"pilot.sqlite","sha256":"..."}]}`.

use super::{R, Value, json};
use rusqlite::Connection;
use std::path::{Path, PathBuf};

const SCHEMA_VERSION: u32 = 1;
const MAX_RESULTS: u32 = 100;

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackageEntry {
    id: String,
    version: String,
    file: String,
    sha256: String,
}

fn hash_file(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;

    let mut file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Registry {
    schema_version: u32,
    packages: Vec<PackageEntry>,
}

fn catalog_root() -> Result<PathBuf, String> {
    let local = std::env::var_os("LOCALAPPDATA")
        .ok_or("Profil lokal tidak tersedia; RAB manual tetap dapat digunakan.")?;
    Ok(PathBuf::from(local).join("TitikRancang").join("Catalogs"))
}

fn validate_package_id(id: &str) -> Result<(), String> {
    let mut bytes = id.bytes();
    if bytes.len() > 64
        || !bytes
            .next()
            .is_some_and(|byte| byte.is_ascii_alphanumeric())
        || !id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err("ID paket katalog tidak valid.".into());
    }
    Ok(())
}

fn validate_entry(entry: &PackageEntry) -> Result<(), String> {
    validate_package_id(&entry.id)?;
    if entry.version.is_empty()
        || entry.version.len() > 100
        || entry.version.chars().any(char::is_control)
        || entry.file.is_empty()
        || entry.file.len() > 250
        || entry.file != entry.file.trim()
        || entry.file.chars().any(char::is_control)
        || entry.file.contains(['/', '\\', ':'])
        || matches!(entry.file.as_str(), "." | "..")
        || Path::new(&entry.file)
            .extension()
            .and_then(|value| value.to_str())
            .is_none_or(|extension| !matches!(extension, "sqlite" | "sqlite3" | "db" | "db3"))
        || entry.sha256.len() != 64
        || !entry
            .sha256
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        return Err(format!("Registrasi paket {} tidak valid.", entry.id));
    }
    Ok(())
}

fn load_registry(root: &Path) -> Result<Vec<PackageEntry>, String> {
    let path = root.join("registry.json");
    let metadata = std::fs::metadata(&path).map_err(|_| {
        "Paket katalog belum terpasang; RAB manual tetap dapat digunakan.".to_string()
    })?;
    if !metadata.is_file() || metadata.len() > 1_048_576 {
        return Err("Registri katalog tidak valid atau terlalu besar.".into());
    }
    let bytes = std::fs::read(path)
        .map_err(|error| format!("Registri katalog tidak dapat dibaca: {error}"))?;
    let registry: Registry = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Registri katalog bukan JSON valid: {error}"))?;
    if registry.schema_version != SCHEMA_VERSION {
        return Err("Versi registri katalog tidak didukung.".into());
    }
    let mut ids = std::collections::HashSet::new();
    for entry in &registry.packages {
        validate_entry(entry)?;
        if !ids.insert(entry.id.clone()) {
            return Err(format!("ID paket katalog duplikat: {}", entry.id));
        }
    }
    Ok(registry.packages)
}

fn validate_schema(connection: &Connection, entry: &PackageEntry) -> Result<bool, String> {
    let schema_error = |message: &str| format!("Skema katalog tidak valid: {message}");
    let application_id: i32 = connection
        .query_row("PRAGMA application_id", [], |row| row.get(0))
        .map_err(|error| schema_error(&error.to_string()))?;
    let user_version: u32 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|error| schema_error(&error.to_string()))?;
    if application_id != 0x54524332 || user_version != SCHEMA_VERSION {
        return Err(schema_error("application_id atau user_version tidak cocok"));
    }
    let integrity: String = connection
        .query_row("PRAGMA integrity_check", [], |row| row.get(0))
        .map_err(|error| schema_error(&error.to_string()))?;
    if integrity != "ok" {
        return Err(schema_error("integrity_check gagal"));
    }
    let required: &[(&str, &[&str])] = &[
        (
            "catalog_metadata",
            &[
                "package_id",
                "package_version",
                "schema_version",
                "synthetic",
                "fixture_sha256",
            ],
        ),
        (
            "sources",
            &[
                "id",
                "name",
                "publisher",
                "reference",
                "published_on",
                "sha256",
                "synthetic",
                "complete",
            ],
        ),
        ("regions", &["id", "source_id", "source_locator"]),
        (
            "resources",
            &[
                "id",
                "code",
                "kind",
                "name",
                "spec",
                "unit",
                "source_id",
                "source_locator",
            ],
        ),
        (
            "observations",
            &[
                "id",
                "resource_id",
                "region_id",
                "period",
                "edition",
                "unit",
                "min_price",
                "max_price",
                "observed_on",
                "tax_included",
                "shipping_included",
                "verification_status",
                "source_id",
                "source_locator",
            ],
        ),
        (
            "analyses",
            &[
                "id",
                "code",
                "kind",
                "name",
                "unit",
                "source_id",
                "source_locator",
            ],
        ),
        (
            "analysis_components",
            &[
                "analysis_id",
                "position",
                "resource_id",
                "coefficient",
                "source_id",
                "source_locator",
            ],
        ),
    ];
    for (table, columns) in required {
        // Nama tabel hanya berasal dari daftar konstan di atas, bukan dari IPC.
        let mut statement = connection
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|error| schema_error(&error.to_string()))?;
        let names = statement
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| schema_error(&error.to_string()))?
            .collect::<Result<std::collections::HashSet<_>, _>>()
            .map_err(|error| schema_error(&error.to_string()))?;
        if names.is_empty() || columns.iter().any(|column| !names.contains(*column)) {
            return Err(schema_error(&format!(
                "tabel/kolom wajib tidak lengkap: {table}"
            )));
        }
    }
    let mut foreign = connection
        .prepare("PRAGMA foreign_key_check")
        .map_err(|error| schema_error(&error.to_string()))?;
    if foreign
        .query([])
        .map_err(|error| schema_error(&error.to_string()))?
        .next()
        .map_err(|error| schema_error(&error.to_string()))?
        .is_some()
    {
        return Err(schema_error("foreign_key_check gagal"));
    }
    let metadata: (String, String, u32, i64) = connection
        .query_row(
            "SELECT package_id, package_version, schema_version, synthetic FROM catalog_metadata WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .map_err(|error| schema_error(&error.to_string()))?;
    if metadata.0 != entry.id || metadata.1 != entry.version || metadata.2 != SCHEMA_VERSION {
        return Err(schema_error(
            "identitas paket atau versi skema tidak cocok dengan registri",
        ));
    }
    if !matches!(metadata.3, 0 | 1) {
        return Err(schema_error("flag synthetic paket tidak sah"));
    }
    let synthetic = metadata.3 == 1;
    // Paket aktual-: synthetic wajib 0; paket non-aktual tidak boleh
    // mengklaim synthetic=0 (asal-usul harus tegas, campuran ditolak).
    let is_aktual = entry.id.starts_with("aktual-");
    if is_aktual && synthetic {
        return Err(schema_error(
            "paket aktual- berflag synthetic=1 (metadata tercampur, ditolak)",
        ));
    }
    if !is_aktual && !synthetic {
        return Err(schema_error(
            "paket tanpa awalan aktual- berflag synthetic=0 (asal-usul tidak jelas, ditolak)",
        ));
    }
    if is_aktual {
        let bad_regions: u64 = connection
            .query_row(
                "SELECT COUNT(*) FROM regions WHERE NOT (length(id) = 4 AND id NOT GLOB '*[^0-9]*')",
                [],
                |row| row.get(0),
            )
            .map_err(|error| schema_error(&error.to_string()))?;
        if bad_regions > 0 {
            return Err(schema_error("id wilayah paket aktual- bukan kode resmi 4 digit"));
        }
        let bad_edition: u64 = connection
            .query_row(
                "SELECT COUNT(*) FROM observations WHERE edition <> ?1",
                [&metadata.1],
                |row| row.get(0),
            )
            .map_err(|error| schema_error(&error.to_string()))?;
        if bad_edition > 0 {
            return Err(schema_error(
                "edisi observasi paket aktual- tidak sama versi paket (usang/campur edisi)",
            ));
        }
        let bad_sha: u64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sources WHERE length(sha256) <> 64 OR sha256 GLOB '*[^0-9a-f]*'",
                [],
                |row| row.get(0),
            )
            .map_err(|error| schema_error(&error.to_string()))?;
        if bad_sha > 0 {
            return Err(schema_error("hash artefak sumber paket aktual- tidak valid"));
        }
        for sql in [
            "SELECT COUNT(*) FROM observations WHERE trim(period) = '' OR trim(source_locator) = ''",
            "SELECT COUNT(*) FROM resources WHERE trim(source_locator) = ''",
            "SELECT COUNT(*) FROM analyses WHERE trim(source_locator) = ''",
            "SELECT COUNT(*) FROM analysis_components WHERE trim(source_locator) = ''",
        ] {
            let bad: u64 = connection
                .query_row(sql, [], |row| row.get(0))
                .map_err(|error| schema_error(&error.to_string()))?;
            if bad > 0 {
                return Err(schema_error(
                    "locator sumber kosong pada paket aktual- (bukti tidak lengkap)",
                ));
            }
        }
        // Bukti3: sumber sintetis di dalam paket aktual- selalu ditolak,
        // sekalipun hash berkas cocok dengan registry.
        let bad_syn_src: u64 = connection
            .query_row("SELECT COUNT(*) FROM sources WHERE synthetic <> 0", [], |row| {
                row.get(0)
            })
            .map_err(|error| schema_error(&error.to_string()))?;
        if bad_syn_src > 0 {
            return Err(schema_error(
                "sumber sintetis dalam paket aktual- (metadata sumber bertentangan, paket ditolak)",
            ));
        }
        // Verified hanya dari sumber nyata yang complete; review dari sumber
        // tidak complete tetap boleh terbuka baca-saja (tidak ditolak di sini).
        let bad_verified: u64 = connection
            .query_row(
                "SELECT COUNT(*) FROM observations o JOIN sources s ON s.id = o.source_id \
                 WHERE o.verification_status = 'verified' AND s.complete <> 1",
                [],
                |row| row.get(0),
            )
            .map_err(|error| schema_error(&error.to_string()))?;
        if bad_verified > 0 {
            return Err(schema_error(
                "observasi verified tanpa sumber complete pada paket aktual- (paket ditolak)",
            ));
        }
    }
    // Tabel opsional region_names: bila ada wajib berbentuk (region_id, name).
    let region_names_count: u64 = connection
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'region_names'",
            [],
            |row| row.get(0),
        )
        .map_err(|error| schema_error(&error.to_string()))?;
    if region_names_count > 0 {
        let mut statement = connection
            .prepare("PRAGMA table_info(region_names)")
            .map_err(|error| schema_error(&error.to_string()))?;
        let names = statement
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|error| schema_error(&error.to_string()))?
            .collect::<Result<std::collections::HashSet<_>, _>>()
            .map_err(|error| schema_error(&error.to_string()))?;
        if !names.contains("region_id") || !names.contains("name") {
            return Err(schema_error("tabel region_names tidak berbentuk (region_id, name)"));
        }
        let rows: u64 = connection
            .query_row("SELECT COUNT(*) FROM region_names", [], |row| row.get(0))
            .map_err(|error| schema_error(&error.to_string()))?;
        if rows > 100_000 {
            return Err(schema_error("tabel region_names terlalu besar"));
        }
    }
    Ok(synthetic)
}

fn open_entry(root: &Path, entry: &PackageEntry) -> Result<(Connection, bool), String> {
    validate_entry(entry)?;
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("Folder katalog tidak tersedia: {error}"))?;
    let candidate = canonical_root.join(&entry.file);
    let metadata = std::fs::symlink_metadata(&candidate)
        .map_err(|_| format!("Paket katalog {} tidak ditemukan.", entry.id))?;
    if !metadata.file_type().is_file() || metadata.len() > 134_217_728 {
        return Err(format!(
            "Paket katalog {} bukan berkas biasa atau terlalu besar.",
            entry.id
        ));
    }
    let canonical = candidate
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if canonical.parent() != Some(canonical_root.as_path()) {
        return Err("Paket katalog berada di luar folder terdaftar.".into());
    }
    let actual = hash_file(&canonical)?;
    if actual != entry.sha256 {
        return Err(format!(
            "Hash paket katalog {} tidak cocok; paket ditolak.",
            entry.id
        ));
    }
    let connection =
        Connection::open_with_flags(&canonical, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| format!("Paket katalog tidak dapat dibuka baca-saja: {error}"))?;
    connection
        .busy_timeout(std::time::Duration::from_millis(250))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA query_only = ON; PRAGMA foreign_keys = ON;")
        .map_err(|error| format!("Paket katalog tidak dapat dipaksa baca-saja: {error}"))?;
    let synthetic = validate_schema(&connection, entry)?;
    Ok((connection, synthetic))
}

#[cfg(test)]
fn open_registered(root: &Path, package_id: &str) -> Result<(Connection, PackageEntry), String> {
    validate_package_id(package_id)?;
    let entries = load_registry(root)?;
    let entry = entries
        .into_iter()
        .find(|entry| entry.id == package_id)
        .ok_or_else(|| format!("Paket katalog tidak terdaftar: {package_id}"))?;
    let (connection, _) = open_entry(root, &entry)?;
    Ok((connection, entry))
}

// ---- Cache koneksi paket: hindari SHA + integrity_check per permintaan ----
// Kunci invalidasi: entri registri (sha/versi/berkas) + stat berkas
// (mtime+ukuran). Berkas berubah/rusak -> hash ulang penuh di jalur miss.
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

struct CachedPackage {
    sha256: String,
    version: String,
    file: String,
    modified: std::time::SystemTime,
    len: u64,
    synthetic: bool,
}

/// Buka koneksi baca-saja TANPA hash/integrity_check penuh (jalur cache-hit).
/// Identitas metadata tetap diperiksa murah agar stempel lama tak menelan
/// berkas yang isinya ditukar di bawah stat yang sama.
fn open_light_connection(
    canonical: &Path,
    entry: &PackageEntry,
    expected_synthetic: bool,
) -> Result<Connection, String> {
    let connection =
        Connection::open_with_flags(canonical, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| format!("Paket katalog tidak dapat dibuka baca-saja: {error}"))?;
    connection
        .busy_timeout(std::time::Duration::from_millis(250))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA query_only = ON; PRAGMA foreign_keys = ON;")
        .map_err(|error| format!("Paket katalog tidak dapat dipaksa baca-saja: {error}"))?;
    let metadata: (String, String, u32, i64) = connection
        .query_row(
            "SELECT package_id, package_version, schema_version, synthetic FROM catalog_metadata WHERE id = 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .map_err(|error| error.to_string())?;
    if metadata.0 != entry.id
        || metadata.1 != entry.version
        || metadata.2 != SCHEMA_VERSION
        || (metadata.3 == 1) != expected_synthetic
    {
        return Err("metadata paket berubah sejak validasi penuh".into());
    }
    Ok(connection)
}

struct RegistryCache {
    root: PathBuf,
    modified: std::time::SystemTime,
    len: u64,
    entries: Vec<PackageEntry>,
}

struct CacheState {
    registry: Option<RegistryCache>,
    packages: HashMap<(PathBuf, String), CachedPackage>,
}

fn national_cache() -> &'static Mutex<CacheState> {
    static CACHE: OnceLock<Mutex<CacheState>> = OnceLock::new();
    CACHE.get_or_init(|| {
        Mutex::new(CacheState {
            registry: None,
            packages: HashMap::new(),
        })
    })
}

fn lock_cache() -> std::sync::MutexGuard<'static, CacheState> {
    national_cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn load_registry_cached(root: &Path) -> Result<Vec<PackageEntry>, String> {
    let path = root.join("registry.json");
    let meta = std::fs::metadata(&path).map_err(|_| {
        "Paket katalog belum terpasang; RAB manual tetap dapat digunakan.".to_string()
    })?;
    let modified = meta
        .modified()
        .map_err(|error| format!("Registri katalog tidak dapat dibaca: {error}"))?;
    let canon_root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    {
        let cache = lock_cache();
        if let Some(reg) = &cache.registry {
            if reg.root == canon_root && reg.modified == modified && reg.len == meta.len() {
                return Ok(reg.entries.clone());
            }
        }
    }
    let entries = load_registry(root)?;
    let mut cache = lock_cache();
    cache.registry = Some(RegistryCache {
        root: canon_root,
        modified,
        len: meta.len(),
        entries: entries.clone(),
    });
    Ok(entries)
}

fn open_cached_conn(
    root: &Path,
    entry: &PackageEntry,
) -> Result<(Connection, bool), String> {
    validate_entry(entry)?;
    let canonical_root = root
        .canonicalize()
        .map_err(|error| format!("Folder katalog tidak tersedia: {error}"))?;
    let candidate = canonical_root.join(&entry.file);
    let metadata = std::fs::symlink_metadata(&candidate)
        .map_err(|_| format!("Paket katalog {} tidak ditemukan.", entry.id))?;
    if !metadata.file_type().is_file() || metadata.len() > 134_217_728 {
        return Err(format!(
            "Paket katalog {} bukan berkas biasa atau terlalu besar.",
            entry.id
        ));
    }
    let canonical = candidate
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if canonical.parent() != Some(canonical_root.as_path()) {
        return Err("Paket katalog berada di luar folder terdaftar.".into());
    }
    let modified = metadata
        .modified()
        .map_err(|error| error.to_string())?;
    let key = (canonical_root, entry.id.clone());
    let hit_synthetic: Option<bool> = {
        let cache = lock_cache();
        cache.packages.get(&key).and_then(|cached| {
            if cached.sha256 == entry.sha256
                && cached.version == entry.version
                && cached.file == entry.file
                && cached.modified == modified
                && cached.len == metadata.len()
            {
                Some(cached.synthetic)
            } else {
                None
            }
        })
    };
    if let Some(synthetic) = hit_synthetic {
        if let Ok(connection) = open_light_connection(&canonical, entry, synthetic) {
            return Ok((connection, synthetic));
        }
        // Metadata berubah di bawah stat sama: jatuh ke validasi penuh.
    }
    let (connection, synthetic) = open_entry(root, entry)?;
    let mut cache = lock_cache();
    cache.packages.insert(
        key,
        CachedPackage {
            sha256: entry.sha256.clone(),
            version: entry.version.clone(),
            file: entry.file.clone(),
            modified,
            len: metadata.len(),
            synthetic,
        },
    );
    Ok((connection, synthetic))
}

fn open_registered_cached(
    root: &Path,
    package_id: &str,
) -> Result<(Connection, PackageEntry, bool), String> {
    validate_package_id(package_id)?;
    let entries = load_registry_cached(root)?;
    let entry = entries
        .into_iter()
        .find(|entry| entry.id == package_id)
        .ok_or_else(|| format!("Paket katalog tidak terdaftar: {package_id}"))?;
    let (conn, synthetic) = open_cached_conn(root, &entry)?;
    Ok((conn, entry, synthetic))
}

fn package_status(root: &Path, entry: &PackageEntry) -> Value {
    match open_cached_conn(root, entry) {
        Ok((connection, synthetic)) => {
            let counts = ["resources", "observations", "regions", "analyses"]
                .into_iter()
                .map(|table| {
                    let count =
                        connection.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                            row.get::<_, u64>(0)
                        });
                    (table, count)
                });
            let mut values = serde_json::Map::new();
            for (table, count) in counts {
                match count {
                    Ok(count) => {
                        values.insert(table.into(), json!(count));
                    }
                    Err(error) => {
                        return json!({"id": entry.id, "version": entry.version, "available": false, "reason": format!("Skema katalog tidak valid: {error}")});
                    }
                }
            }
            let regions = connection
                .prepare("SELECT id FROM regions ORDER BY id")
                .and_then(|mut statement| {
                    let values = statement
                        .query_map([], |row| row.get::<_, String>(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    Ok(values)
                });
            let periods = connection
                .prepare("SELECT DISTINCT period FROM observations ORDER BY period")
                .and_then(|mut statement| {
                    let values = statement
                        .query_map([], |row| row.get::<_, String>(0))?
                        .collect::<Result<Vec<_>, _>>()?;
                    Ok(values)
                });
            match (regions, periods) {
                (Ok(regions), Ok(periods)) => {
                    let mut out = serde_json::Map::new();
                    out.insert("id".into(), json!(entry.id));
                    out.insert("version".into(), json!(entry.version));
                    out.insert("available".into(), json!(true));
                    out.insert("synthetic".into(), json!(synthetic));
                    out.insert("counts".into(), Value::Object(values));
                    out.insert("regions".into(), json!(regions));
                    out.insert("periods".into(), json!(periods));
                    out.insert("reason".into(), Value::Null);
                    // regionNames hanya bila tabel opsional ada (bentuk sudah
                    // divalidasi validate_schema saat koneksi dibuka).
                    let ada_region_names: u64 = connection
                        .query_row(
                            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'region_names'",
                            [],
                            |row| row.get(0),
                        )
                        .unwrap_or(0);
                    if ada_region_names > 0 {
                        if let Ok(mut statement) =
                            connection.prepare("SELECT region_id, name FROM region_names ORDER BY region_id")
                        {
                            if let Ok(pairs) = statement
                                .query_map([], |row| {
                                    Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
                                })
                                .map(|rows| rows.collect::<Result<Vec<_>, _>>())
                            {
                                if let Ok(pairs) = pairs {
                                    let mut map = serde_json::Map::new();
                                    for (kode, nama) in pairs {
                                        map.insert(kode, json!(nama));
                                    }
                                    out.insert("regionNames".into(), Value::Object(map));
                                }
                            }
                        }
                    }
                    Value::Object(out)
                }
                _ => {
                    json!({"id": entry.id, "version": entry.version, "available": false, "reason": "Skema katalog tidak valid: wilayah/periode tidak dapat dibaca"})
                }
            }
        }
        Err(reason) => {
            json!({"id": entry.id, "version": entry.version, "available": false, "reason": reason})
        }
    }
}

fn status_at(root: &Path) -> Value {
    match load_registry_cached(root) {
        Err(reason) => {
            json!({"schemaVersion": SCHEMA_VERSION, "available": false, "packages": [], "reason": reason})
        }
        Ok(entries) => {
            let packages = entries
                .iter()
                .map(|entry| package_status(root, entry))
                .collect::<Vec<_>>();
            let available = packages.iter().any(|package| package["available"] == true);
            let reason = if available || packages.is_empty() {
                if packages.is_empty() {
                    Some("Belum ada paket katalog terdaftar.")
                } else {
                    None
                }
            } else {
                Some("Tidak ada paket katalog yang lolos pemeriksaan.")
            };
            json!({"schemaVersion": SCHEMA_VERSION, "available": available, "packages": packages, "reason": reason})
        }
    }
}

fn clean_filter<'a>(value: Option<&'a str>, label: &str) -> Result<Option<&'a str>, String> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if value.len() > 100 || value.chars().any(char::is_control) {
        return Err(format!("{label} tidak valid."));
    }
    Ok(Some(value))
}

fn escape_like(query: &str) -> String {
    let mut escaped = String::with_capacity(query.len());
    for character in query.chars() {
        if matches!(character, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(character);
    }
    escaped
}

fn search_at(
    root: &Path,
    package_id: &str,
    query: &str,
    region: Option<&str>,
    period: Option<&str>,
    kind: Option<&str>,
    limit: Option<u32>,
) -> Result<Vec<Value>, String> {
    let query = query.trim();
    if query.len() > 200 || query.chars().any(char::is_control) {
        return Err("Kata pencarian katalog tidak valid.".into());
    }
    let region = clean_filter(region, "Wilayah")?.unwrap_or("");
    let period = clean_filter(period, "Periode")?.unwrap_or("");
    let kind = clean_filter(kind, "Jenis entitas")?.unwrap_or("");
    if !kind.is_empty() && !matches!(kind, "resource" | "analysis") {
        return Err("Jenis entitas harus resource atau analysis.".into());
    }
    let limit = limit.unwrap_or(50).clamp(1, MAX_RESULTS) as i64;
    let like = format!("%{}%", escape_like(query));
    let (connection, _, _) = open_registered_cached(root, package_id)?;
    let mut statement = connection
        .prepare(
            r#"SELECT entity_kind, id, code, name, spec, unit, resource_kind, analysis_kind
            FROM (
                SELECT 'resource' AS entity_kind, r.id, r.code, r.name, r.spec, r.unit,
                    r.kind AS resource_kind, NULL AS analysis_kind
                FROM resources AS r
                WHERE (?1 = '' OR r.code LIKE ?2 ESCAPE '\' OR r.name LIKE ?2 ESCAPE '\' OR r.spec LIKE ?2 ESCAPE '\')
                  AND ((?3 = '' AND ?4 = '') OR EXISTS (
                    SELECT 1 FROM observations AS o
                    WHERE o.resource_id = r.id
                      AND (?3 = '' OR o.region_id = ?3)
                      AND (?4 = '' OR o.period = ?4)
                  ))
                UNION ALL
                SELECT 'analysis', a.id, a.code, a.name, NULL, a.unit, NULL, a.kind
                FROM analyses AS a
                WHERE (?1 = '' OR a.code LIKE ?2 ESCAPE '\' OR a.name LIKE ?2 ESCAPE '\')
                  AND ((?3 = '' AND ?4 = '') OR EXISTS (
                    SELECT 1 FROM analysis_components AS ac
                    JOIN observations AS o ON o.resource_id = ac.resource_id
                    WHERE ac.analysis_id = a.id
                      AND (?3 = '' OR o.region_id = ?3)
                      AND (?4 = '' OR o.period = ?4)
                  ))
            )
            WHERE (?5 = '' OR entity_kind = ?5)
            ORDER BY entity_kind, code, id
            LIMIT ?6"#,
        )
        .map_err(|error| error.to_string())?;
    let rows = statement
        .query_map(
            rusqlite::params![query, like, region, period, kind, limit],
            |row| {
                Ok(json!({
                    "kind": row.get::<_, String>(0)?,
                    "id": row.get::<_, String>(1)?,
                    "code": row.get::<_, String>(2)?,
                    "name": row.get::<_, String>(3)?,
                    "spec": row.get::<_, Option<String>>(4)?,
                    "unit": row.get::<_, String>(5)?,
                    "resourceKind": row.get::<_, Option<String>>(6)?,
                    "analysisKind": row.get::<_, Option<String>>(7)?,
                }))
            },
        )
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(rows)
}

fn source_json(connection: &Connection, id: &str) -> Result<Value, String> {
    connection
        .query_row(
            "SELECT id, name, publisher, reference, published_on, accessed_on, sha256, synthetic, complete, notes FROM sources WHERE id = ?1",
            [id],
            |row| {
                Ok(json!({
                    "id": row.get::<_, String>(0)?,
                    "name": row.get::<_, String>(1)?,
                    "publisher": row.get::<_, Option<String>>(2)?,
                    "reference": row.get::<_, Option<String>>(3)?,
                    "publishedOn": row.get::<_, Option<String>>(4)?,
                    "accessedOn": row.get::<_, Option<String>>(5)?,
                    "sha256": row.get::<_, String>(6)?,
                    "synthetic": row.get::<_, bool>(7)?,
                    "complete": row.get::<_, bool>(8)?,
                    "notes": row.get::<_, String>(9)?,
                }))
            },
        )
        .map_err(|error| format!("Jejak sumber tidak dapat dibaca: {error}"))
}

fn resource_detail(connection: &Connection, id: &str) -> Result<Value, String> {
    use rusqlite::OptionalExtension;
    let resource = connection
        .query_row(
            "SELECT id, code, kind, name, spec, unit, source_id, source_locator FROM resources WHERE id = ?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?, row.get::<_, String>(4)?, row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?, row.get::<_, String>(7)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("Sumber daya katalog tidak ditemukan.")?;
    let source = source_json(connection, &resource.6)?;
    let mut statement = connection
        .prepare(
            "SELECT id, region_id, period, edition, unit, min_price, max_price, observed_on, tax_included, shipping_included, verification_status, source_id, source_locator FROM observations WHERE resource_id = ?1 ORDER BY region_id, period, id",
        )
        .map_err(|error| error.to_string())?;
    let observations = statement
        .query_map([id], |row| {
            Ok(json!({
                "id": row.get::<_, String>(0)?,
                "region": row.get::<_, String>(1)?,
                "period": row.get::<_, String>(2)?,
                "edition": row.get::<_, String>(3)?,
                "unit": row.get::<_, String>(4)?,
                "minPrice": row.get::<_, f64>(5)?,
                "maxPrice": row.get::<_, f64>(6)?,
                "observedOn": row.get::<_, Option<String>>(7)?,
                "taxIncluded": row.get::<_, Option<bool>>(8)?,
                "shippingIncluded": row.get::<_, Option<bool>>(9)?,
                "verificationStatus": row.get::<_, String>(10)?,
                "sourceId": row.get::<_, String>(11)?,
                "sourceLocator": row.get::<_, String>(12)?,
            }))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(json!({
        "kind": "resource",
        "id": resource.0,
        "code": resource.1,
        "resourceKind": resource.2,
        "name": resource.3,
        "spec": resource.4,
        "unit": resource.5,
        "sourceLocator": resource.7,
        "source": source,
        "observations": observations,
    }))
}

fn analysis_detail(connection: &Connection, id: &str) -> Result<Value, String> {
    use rusqlite::OptionalExtension;
    let analysis = connection
        .query_row(
            "SELECT id, code, kind, name, unit, source_id, source_locator FROM analyses WHERE id = ?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?, row.get::<_, String>(4)?, row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                ))
            },
        )
        .optional()
        .map_err(|error| error.to_string())?
        .ok_or("Analisis katalog tidak ditemukan.")?;
    let source = source_json(connection, &analysis.5)?;
    let mut statement = connection
        .prepare(
            "SELECT ac.position, ac.resource_id, ac.coefficient, ac.source_id, ac.source_locator, r.code, r.kind, r.name, r.spec, r.unit FROM analysis_components AS ac JOIN resources AS r ON r.id = ac.resource_id WHERE ac.analysis_id = ?1 ORDER BY ac.position",
        )
        .map_err(|error| error.to_string())?;
    let components = statement
        .query_map([id], |row| {
            Ok(json!({
                "position": row.get::<_, u32>(0)?,
                "resourceId": row.get::<_, String>(1)?,
                "coefficient": row.get::<_, f64>(2)?,
                "sourceId": row.get::<_, String>(3)?,
                "sourceLocator": row.get::<_, String>(4)?,
                "resourceCode": row.get::<_, String>(5)?,
                "resourceKind": row.get::<_, String>(6)?,
                "resourceName": row.get::<_, String>(7)?,
                "resourceSpec": row.get::<_, String>(8)?,
                "resourceUnit": row.get::<_, String>(9)?,
            }))
        })
        .map_err(|error| error.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    Ok(json!({
        "kind": "analysis",
        "id": analysis.0,
        "code": analysis.1,
        "analysisKind": analysis.2,
        "name": analysis.3,
        "unit": analysis.4,
        "sourceLocator": analysis.6,
        "source": source,
        "components": components,
    }))
}

fn detail_at(root: &Path, package_id: &str, kind: &str, id: &str) -> Result<Value, String> {
    if id.is_empty() || id.len() > 250 || id.chars().any(char::is_control) {
        return Err("ID entitas katalog tidak valid.".into());
    }
    let (connection, _, _) = open_registered_cached(root, package_id)?;
    match kind {
        "resource" => resource_detail(&connection, id),
        "analysis" => analysis_detail(&connection, id),
        _ => Err("Jenis entitas harus resource atau analysis.".into()),
    }
}

// ---- Impor kandidat (AB-4): validasi pra-aktivasi + aktivasi atomik ----
// Berkas sumber pengguna hanya dibaca (hash + koneksi read-only); aktivasi
// menyalin ke folder katalog melalui berkas sementara lalu rename, dengan
// rollback ke paket+registry sebelumnya bila langkah mana pun gagal.

use std::sync::atomic::{AtomicU64, Ordering};

static ACT_SEQ: AtomicU64 = AtomicU64::new(1);

fn kandidat_path_check(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Path paket kandidat harus absolut.".into());
    }
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e, "sqlite" | "sqlite3" | "db"));
    if !ext_ok {
        return Err("Ekstensi berkas paket kandidat harus .sqlite/.sqlite3/.db.".into());
    }
    // Tolak symlink/junction di segmen mana pun dari path yang diberikan.
    for anc in path.ancestors() {
        if let Ok(m) = std::fs::symlink_metadata(anc) {
            if m.file_type().is_symlink() {
                return Err(format!(
                    "Path paket kandidat melewati tautan simbolik/junction: {}",
                    anc.display()
                ));
            }
        }
    }
    let metadata = std::fs::symlink_metadata(path)
        .map_err(|_| "Berkas paket kandidat tidak ditemukan.".to_string())?;
    if !metadata.file_type().is_file() || metadata.len() > 134_217_728 {
        return Err("Berkas paket kandidat bukan berkas biasa atau terlalu besar.".into());
    }
    path.canonicalize().map_err(|e| e.to_string())
}

fn buka_baca_saja(canonical: &Path) -> Result<Connection, String> {
    let connection =
        Connection::open_with_flags(canonical, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|error| format!("Paket tidak dapat dibuka baca-saja: {error}"))?;
    connection
        .busy_timeout(std::time::Duration::from_millis(250))
        .map_err(|error| error.to_string())?;
    connection
        .execute_batch("PRAGMA query_only = ON; PRAGMA foreign_keys = ON;")
        .map_err(|error| format!("Paket tidak dapat dipaksa baca-saja: {error}"))?;
    Ok(connection)
}

/// Validasi pra-aktivasi satu berkas paket pilihan pengguna. Kegagalan isi
/// dilaporkan sebagai `layakAktif:false` + alasan (bukan Err), agar alur C
/// dapat menampilkannya; Err hanya untuk path/IO yang tidak aman.
fn validate_candidate_at(
    path: &Path,
    expected_sha256: Option<&str>,
) -> Result<Value, String> {
    let canonical = kandidat_path_check(path)?;
    let sha256 = hash_file(&canonical)?;
    let bytes = std::fs::metadata(&canonical)
        .map(|m| m.len())
        .unwrap_or(0);
    let file_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let mut alasan: Vec<String> = Vec::new();
    let hash_cocok = expected_sha256
        .map(|exp| exp.eq_ignore_ascii_case(&sha256))
        .unwrap_or(true);
    if !hash_cocok {
        alasan.push("hash berkas tidak cocok dengan yang diharapkan".into());
    }
    let mut package_id = Value::Null;
    let mut version = Value::Null;
    let mut synthetic = Value::Null;
    let mut counts = serde_json::Map::new();
    for t in ["resources", "observations", "regions", "analyses", "analysis_components", "sources"] {
        counts.insert(t.into(), json!(0));
    }
    let mut duplikat_observasi: u64 = 0;
    let mut baris_unit_kosong: u64 = 0;
    match buka_baca_saja(&canonical) {
        Err(e) => alasan.push(format!("paket tidak dapat dibuka: {e}")),
        Ok(connection) => {
            let meta: Result<(String, String, u32, i64), String> = connection
                .query_row(
                    "SELECT package_id, package_version, schema_version, synthetic FROM catalog_metadata WHERE id = 1",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .map_err(|e| e.to_string());
            match meta {
                Err(e) => alasan.push(format!("struktur paket tidak valid: {e}")),
                Ok((pid, pver, _sver, psyn)) => {
                    package_id = json!(pid);
                    version = json!(pver);
                    synthetic = json!(psyn == 1);
                    let entry = PackageEntry {
                        id: pid,
                        version: pver,
                        file: file_name.clone(),
                        sha256: sha256.clone(),
                    };
                    if let Err(e) = validate_package_id(&entry.id) {
                        alasan.push(e);
                    } else if let Err(e) = validate_schema(&connection, &entry) {
                        alasan.push(e);
                    } else {
                        for t in ["resources", "observations", "regions", "analyses", "analysis_components", "sources"] {
                            if let Ok(n) = connection.query_row(
                                &format!("SELECT COUNT(*) FROM {t}"),
                                [],
                                |row| row.get::<_, u64>(0),
                            ) {
                                counts.insert(t.into(), json!(n));
                            }
                        }
                        duplikat_observasi = connection
                            .query_row(
                                "SELECT COUNT(*) FROM (SELECT 1 FROM observations GROUP BY resource_id, region_id, period, edition, unit HAVING COUNT(*) > 1)",
                                [],
                                |row| row.get(0),
                            )
                            .unwrap_or(0);
                        if duplikat_observasi > 0 {
                            alasan.push(format!(
                                "duplikat observasi: {duplikat_observasi} kelompok kunci ganda"
                            ));
                        }
                        baris_unit_kosong = connection
                            .query_row(
                                "SELECT (SELECT COUNT(*) FROM resources WHERE trim(unit) = '') + (SELECT COUNT(*) FROM observations WHERE trim(unit) = '')",
                                [],
                                |row| row.get(0),
                            )
                            .unwrap_or(0);
                        if baris_unit_kosong > 0 {
                            alasan.push(format!(
                                "baris tanpa satuan: {baris_unit_kosong}"
                            ));
                        }
                    }
                }
            }
        }
    }
    let layak = alasan.is_empty();
    Ok(json!({
        "fileName": file_name,
        "bytes": bytes,
        "sha256": sha256,
        "hashCocok": hash_cocok,
        "packageId": package_id,
        "version": version,
        "synthetic": synthetic,
        "counts": Value::Object(counts),
        "duplikatObservasi": duplikat_observasi,
        "barisUnitKosong": baris_unit_kosong,
        "layakAktif": layak,
        "alasan": alasan,
    }))
}

fn tulis_registry_atomik(root: &Path, entries: &[PackageEntry]) -> Result<(), String> {
    let seq = ACT_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = root.join(format!(".registry.tmp-{}-{seq}", std::process::id()));
    let body = json!({
        "schemaVersion": SCHEMA_VERSION,
        "packages": entries.iter().map(|e| json!({
            "id": e.id, "version": e.version, "file": e.file, "sha256": e.sha256,
        })).collect::<Vec<_>>(),
    });
    {
        let mut f = std::fs::File::create_new(&tmp)
            .map_err(|e| format!("Gagal membuat registry sementara: {e}"))?;
        use std::io::Write;
        let tulis = f
            .write_all(serde_json::to_vec_pretty(&body).map_err(|e| e.to_string())?.as_slice())
            .map_err(|e| format!("Gagal menulis registry sementara: {e}"))
            .and_then(|_| f.sync_all().map_err(|e| e.to_string()));
        if let Err(e) = tulis {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
    }
    std::fs::rename(&tmp, root.join("registry.json")).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Gagal memasang registry secara atomik: {e}")
    })
}

/// Aktivasi kandidat ter-validasi ke folder katalog root: salin sementara,
/// hash salinan, rename paket+registry; gagal di tengah -> pulihkan versi
/// sebelumnya (atau tetap kosong bila belum pernah ada paket aktif).
fn activate_candidate_at(
    root: &Path,
    path: &Path,
    expected_sha256: Option<&str>,
    confirm: bool,
) -> Result<Value, String> {
    if !confirm {
        return Err("Aktivasi paket memerlukan konfirmasi eksplisit.".into());
    }
    let report = validate_candidate_at(path, expected_sha256)?;
    if report["layakAktif"] != true {
        let alasan: Vec<String> = report["alasan"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();
        return Err(format!(
            "Paket kandidat tidak layak aktif: {}",
            alasan.join("; ")
        ));
    }
    let package_id = report["packageId"]
        .as_str()
        .ok_or("ID paket kandidat tidak terbaca.")?
        .to_string();
    validate_package_id(&package_id)?;
    let version = report["version"].as_str().unwrap_or("").to_string();
    let sha256 = report["sha256"].as_str().unwrap_or("").to_string();
    let canonical = kandidat_path_check(path)?;
    let final_name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    std::fs::create_dir_all(root)
        .map_err(|e| format!("Folder katalog tidak dapat dibuat: {e}"))?;
    let entries_lama: Vec<PackageEntry> = match load_registry(root) {
        Ok(v) => v,
        Err(e) if e.contains("belum terpasang") => Vec::new(),
        Err(e) => return Err(e),
    };
    if entries_lama.iter().any(|e| e.id != package_id && e.file == final_name) {
        return Err(format!(
            "Nama berkas {final_name} sudah dipakai paket lain ({}) di katalog aktif.",
            entries_lama
                .iter()
                .find(|e| e.file == final_name)
                .map(|e| e.id.as_str())
                .unwrap_or("?")
        ));
    }
    let diganti = entries_lama.iter().any(|e| e.id == package_id);
    let registry_backup: Option<Vec<u8>> =
        std::fs::read(root.join("registry.json")).ok();
    let seq = ACT_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let tmp_file = root.join(format!(".{final_name}.tmp-{pid}-{seq}"));
    let backup_file = root.join(format!(".{final_name}.bak-{pid}-{seq}"));
    let final_path = root.join(&final_name);
    let rollback = |root: &Path, final_path: &Path, backup: &Path, reg_bak: &Option<Vec<u8>>| {
        if std::fs::rename(backup, final_path).is_err() {
            let _ = std::fs::remove_file(final_path);
        }
        match reg_bak {
            Some(bytes) => {
                let _ = std::fs::write(root.join("registry.json"), bytes);
            }
            None => {
                let _ = std::fs::remove_file(root.join("registry.json"));
            }
        }
    };
    // 1) Salin kandidat ke berkas sementara sefolder, verifikasi hashnya.
    {
        let mut dst = std::fs::File::create_new(&tmp_file)
            .map_err(|e| format!("Gagal membuat salinan sementara paket: {e}"))?;
        let mut src = std::fs::File::open(&canonical)
            .map_err(|e| format!("Gagal membaca paket kandidat: {e}"))?;
        std::io::copy(&mut src, &mut dst)
            .map_err(|e| format!("Gagal menyalin paket kandidat: {e}"))?;
        dst.sync_all().map_err(|e| e.to_string())?;
    }
    if hash_file(&tmp_file)? != sha256 {
        let _ = std::fs::remove_file(&tmp_file);
        return Err("Hash salinan sementara paket tidak cocok; aktivasi dibatalkan.".into());
    }
    let punya_lama = final_path.is_file();
    if punya_lama {
        std::fs::rename(&final_path, &backup_file)
            .map_err(|e| format!("Gagal mengamankan paket lama: {e}"))?;
    }
    if let Err(e) = std::fs::rename(&tmp_file, &final_path) {
        if punya_lama {
            let _ = std::fs::rename(&backup_file, &final_path);
        }
        return Err(format!("Gagal memasang paket secara atomik: {e}"));
    }
    // 2) Registry baru (ganti id sama / tambah), lalu validasi ulang penuh.
    let mut entries_baru: Vec<PackageEntry> = entries_lama
        .iter()
        .filter(|e| e.id != package_id)
        .cloned()
        .collect();
    entries_baru.push(PackageEntry {
        id: package_id.clone(),
        version: version.clone(),
        file: final_name.clone(),
        sha256: sha256.clone(),
    });
    if let Err(e) = tulis_registry_atomik(root, &entries_baru) {
        rollback(root, &final_path, &backup_file, &registry_backup);
        return Err(format!("Aktivasi gagal pada registry, versi sebelumnya dipulihkan: {e}"));
    }
    let entry_baru = entries_baru.last().cloned().unwrap();
    if let Err(e) = open_cached_conn(root, &entry_baru) {
        rollback(root, &final_path, &backup_file, &registry_backup);
        return Err(format!(
            "Validasi sesudah aktivasi gagal, versi sebelumnya dipulihkan: {e}"
        ));
    }
    if punya_lama {
        let _ = std::fs::remove_file(&backup_file);
    }
    Ok(json!({
        "activated": true,
        "packageId": package_id,
        "version": version,
        "file": final_name,
        "sha256": sha256,
        "replaced": diganti,
        "counts": report["counts"],
    }))
}

#[tauri::command]
pub fn next_catalog_status() -> R {
    match catalog_root() {
        Ok(root) => Ok(status_at(&root)),
        Err(reason) => Ok(
            json!({"schemaVersion": SCHEMA_VERSION, "available": false, "packages": [], "reason": reason}),
        ),
    }
}

#[tauri::command]
pub fn next_catalog_search(
    package_id: String,
    query: String,
    region: Option<String>,
    period: Option<String>,
    kind: Option<String>,
    limit: Option<u32>,
) -> R {
    let root = catalog_root()?;
    Ok(json!(search_at(
        &root,
        &package_id,
        &query,
        region.as_deref(),
        period.as_deref(),
        kind.as_deref(),
        limit,
    )?))
}

#[tauri::command]
pub fn next_catalog_detail(package_id: String, kind: String, id: String) -> R {
    let root = catalog_root()?;
    detail_at(&root, &package_id, &kind, &id)
}

/// Validasi pra-aktivasi berkas paket pilihan pengguna (baca-saja; sumber
/// tidak diubah). Kegagalan isi berada di `layakAktif:false` + `alasan`.
#[tauri::command]
pub fn next_catalog_validate_candidate(
    path: String,
    expected_sha256: Option<String>,
) -> R {
    let valid = super::n2security::validate_project_path(&path, &["sqlite", "sqlite3", "db"])?;
    validate_candidate_at(&valid, expected_sha256.as_deref())
}

/// Aktivasi kandidat ter-validasi ke katalog aktif secara atomik; wajib
/// `confirm:true` dari alur konfirmasi (tahap C). Gagal -> rollback.
#[tauri::command]
pub fn next_catalog_activate_candidate(
    path: String,
    expected_sha256: Option<String>,
    confirm: bool,
) -> R {
    let root = catalog_root()?;
    let valid = super::n2security::validate_project_path(&path, &["sqlite", "sqlite3", "db"])?;
    activate_candidate_at(&root, &valid, expected_sha256.as_deref(), confirm)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;
    use std::fs;
    use std::io::Write;
    use std::process::Command;
    use std::sync::atomic::{AtomicU64, Ordering};

    const SCHEMA: &str = include_str!("../../../tools/catalog/schema.sql");
    static NEXT_DIR: AtomicU64 = AtomicU64::new(0);

    fn tempdir(tag: &str) -> PathBuf {
        let sequence = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "next-r2-national-{tag}-{}-{sequence}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }

    fn register(root: &Path, entry: &PackageEntry) {
        let registry = json!({"schemaVersion": SCHEMA_VERSION, "packages": [entry_json(entry)]});
        fs::write(
            root.join("registry.json"),
            serde_json::to_vec_pretty(&registry).unwrap(),
        )
        .unwrap();
    }

    fn entry_json(entry: &PackageEntry) -> Value {
        json!({
            "id": entry.id,
            "version": entry.version,
            "file": entry.file,
            "sha256": entry.sha256,
        })
    }

    fn package(root: &Path, extra_resources: u32) -> PackageEntry {
        let file = root.join("pilot.sqlite");
        let connection = Connection::open(&file).unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection
            .execute_batch("PRAGMA application_id = 1414677298; PRAGMA user_version = 1;")
            .unwrap();
        connection
            .execute(
                "INSERT INTO catalog_metadata VALUES (1, 'next-r2-pilot', 'TEST-1', 1, 1, ?1)",
                ["0".repeat(64)],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO sources VALUES ('SRC-PILOT', 'Sintetis', NULL, NULL, NULL, NULL, ?1, 1, 0, 'uji')",
                ["0".repeat(64)],
            )
            .unwrap();
        for region in ["A", "B"] {
            connection
                .execute(
                    "INSERT INTO regions VALUES (?1, 'SRC-PILOT', 'regions')",
                    [region],
                )
                .unwrap();
        }
        let resources = [
            ("SYN-M", "KODE-BERSAMA", "bahan", "Campuran Uji", "T1", "kg"),
            ("SYN-L", "SYN-L", "upah", "Pelaksana Uji", "L1", "OH"),
            ("SYN-B", "KODE-BERSAMA", "bahan", "Campuran Uji", "T2", "kg"),
        ];
        for resource in resources {
            connection
                .execute(
                    "INSERT INTO resources VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'SRC-PILOT', 'resources')",
                    params![resource.0, resource.1, resource.2, resource.3, resource.4, resource.5],
                )
                .unwrap();
        }
        for index in 0..extra_resources {
            connection
                .execute(
                    "INSERT INTO resources VALUES (?1, ?1, 'bahan', ?2, 'T', 'kg', 'SRC-PILOT', 'extra')",
                    params![format!("EXTRA-{index:03}"), format!("Tambahan {index:03}")],
                )
                .unwrap();
        }
        let observations = [
            ("O1", "SYN-M", "A", "kg", 3500.0, 4000.0),
            ("O2", "SYN-L", "A", "OH", 80000.0, 80000.0),
            ("O3", "SYN-L", "B", "OJ", 10000.0, 10000.0),
            ("O4", "SYN-B", "A", "kg", 4300.0, 5200.0),
        ];
        for observation in observations {
            connection
                .execute(
                    "INSERT INTO observations VALUES (?1, ?2, ?3, 'TEST-1', 'TEST-1', ?4, ?5, ?6, NULL, NULL, NULL, 'unverified', 'SRC-PILOT', 'observations')",
                    params![observation.0, observation.1, observation.2, observation.3, observation.4, observation.5],
                )
                .unwrap();
        }
        for code in ["SYN-A", "SYN-B", "SYN-C"] {
            connection
                .execute(
                    "INSERT INTO analyses VALUES (?1, ?2, 'AHSP', ?2, 'm2', 'SRC-PILOT', 'analyses')",
                    params![format!("AHSP:{code}"), code],
                )
                .unwrap();
        }
        let components = [
            ("AHSP:SYN-A", 0, "SYN-M", 3.0),
            ("AHSP:SYN-A", 1, "SYN-L", 0.25),
            ("AHSP:SYN-B", 0, "SYN-M", 1.5),
            ("AHSP:SYN-B", 1, "SYN-L", 0.1),
            ("AHSP:SYN-C", 0, "SYN-B", 2.0),
        ];
        for component in components {
            connection
                .execute(
                    "INSERT INTO analysis_components VALUES (?1, ?2, ?3, ?4, 'SRC-PILOT', 'components')",
                    params![component.0, component.1, component.2, component.3],
                )
                .unwrap();
        }
        connection.close().unwrap();
        let entry = PackageEntry {
            id: "next-r2-pilot".into(),
            version: "TEST-1".into(),
            file: "pilot.sqlite".into(),
            sha256: String::new(),
        };
        entry
    }

    fn hashed_package(root: &Path, extra_resources: u32) -> PackageEntry {
        let mut entry = package(root, extra_resources);
        entry.sha256 = super::hash_file(&root.join(&entry.file)).unwrap();
        register(root, &entry);
        entry
    }

    fn build_python_package(root: &Path) {
        let repo = std::env::var_os("NEXT_R2_REPO")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../.."));
        let python = std::env::var_os("NEXT_R2_PYTHON")
            .unwrap_or_else(|| if cfg!(windows) { "python" } else { "python3" }.into());
        let output = Command::new(python)
            .arg(repo.join("tools/catalog/build_pilot.py"))
            .arg(root.join("pilot.sqlite"))
            .arg("--fixture")
            .arg(repo.join("next/tests/r2/mapping-cases.json"))
            .arg("--manifest")
            .arg(root.join("manifest.json"))
            .arg("--registry")
            .arg(root.join("registry.json"))
            .output()
            .expect("builder Python harus dapat dijalankan untuk uji integrasi P0.1");
        assert!(
            output.status.success(),
            "builder Python gagal\nstdout: {}\nstderr: {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn python_package_roundtrip_and_missing_file_degrade() {
        let root = tempdir("python-roundtrip");
        build_python_package(&root);
        let status = status_at(&root);
        assert_eq!(status["available"], true, "{status}");
        assert_eq!(status["packages"][0]["counts"]["resources"], 3);
        assert_eq!(status["packages"][0]["counts"]["observations"], 4);
        assert_eq!(status["packages"][0]["counts"]["regions"], 2);
        assert_eq!(status["packages"][0]["counts"]["analyses"], 3);

        let resources = search_at(
            &root,
            "next-r2-pilot",
            "Campuran",
            Some("A"),
            Some("TEST-1"),
            Some("resource"),
            None,
        )
        .unwrap();
        assert_eq!(resources.len(), 2, "{resources:?}");
        let analyses = search_at(
            &root,
            "next-r2-pilot",
            "SYN-A",
            None,
            None,
            Some("analysis"),
            None,
        )
        .unwrap();
        assert_eq!(analyses.len(), 1);
        assert_eq!(analyses[0]["id"], "AHSP:SYN-A");

        let analysis = detail_at(&root, "next-r2-pilot", "analysis", "AHSP:SYN-A").unwrap();
        assert_eq!(analysis["components"].as_array().unwrap().len(), 2);
        assert_eq!(analysis["components"][0]["resourceId"], "SYN-M");
        assert_eq!(analysis["components"][0]["coefficient"], 3.0);
        let resource = detail_at(&root, "next-r2-pilot", "resource", "SYN-M").unwrap();
        assert_eq!(resource["observations"][0]["id"], "O1");
        assert_eq!(resource["observations"][0]["minPrice"], 3500.0);
        assert_eq!(resource["observations"][0]["maxPrice"], 4000.0);
        assert_eq!(resource["source"]["complete"], false);

        fs::remove_file(root.join("pilot.sqlite")).unwrap();
        assert_eq!(status_at(&root)["available"], false);
        assert!(search_at(&root, "next-r2-pilot", "", None, None, None, None).is_err());
        assert!(detail_at(&root, "next-r2-pilot", "resource", "SYN-M").is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn python_package_corruption_is_rejected() {
        let root = tempdir("python-corrupt");
        build_python_package(&root);
        fs::OpenOptions::new()
            .append(true)
            .open(root.join("pilot.sqlite"))
            .unwrap()
            .write_all(b"rusak")
            .unwrap();
        let error = open_registered(&root, "next-r2-pilot").unwrap_err();
        assert!(error.contains("Hash"), "{error}");
        assert_eq!(status_at(&root)["available"], false);
        assert!(search_at(&root, "next-r2-pilot", "", None, None, None, None).is_err());
        assert!(detail_at(&root, "next-r2-pilot", "analysis", "AHSP:SYN-A").is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn status_search_and_detail_expose_synthetic_catalog() {
        let root = tempdir("ok");
        hashed_package(&root, 0);
        let status = status_at(&root);
        assert_eq!(status["available"], true, "{status}");
        assert_eq!(status["packages"][0]["counts"]["resources"], 3);
        assert_eq!(status["packages"][0]["counts"]["observations"], 4);
        assert_eq!(status["packages"][0]["counts"]["regions"], 2);
        assert_eq!(status["packages"][0]["counts"]["analyses"], 3);

        let results = search_at(
            &root,
            "next-r2-pilot",
            "Campuran",
            None,
            None,
            Some("resource"),
            None,
        )
        .unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0]["code"], "KODE-BERSAMA");
        assert_ne!(results[0]["id"], results[1]["id"]);
        assert!(
            search_at(
                &root,
                "next-r2-pilot",
                "SYN-M",
                Some("B"),
                Some("TEST-1"),
                Some("resource"),
                None
            )
            .unwrap()
            .is_empty()
        );
        let regional = search_at(
            &root,
            "next-r2-pilot",
            "SYN-L",
            Some("B"),
            Some("TEST-1"),
            Some("resource"),
            None,
        )
        .unwrap();
        assert_eq!(regional.len(), 1);
        assert_eq!(regional[0]["id"], "SYN-L");
        let detail = detail_at(&root, "next-r2-pilot", "analysis", "AHSP:SYN-A").unwrap();
        assert_eq!(detail["components"].as_array().unwrap().len(), 2);
        assert_eq!(detail["components"][0]["resourceId"], "SYN-M");
        let resource = detail_at(&root, "next-r2-pilot", "resource", "SYN-M").unwrap();
        assert_eq!(resource["observations"].as_array().unwrap().len(), 1);
        assert_eq!(resource["observations"][0]["maxPrice"], 4000.0);
        assert_eq!(resource["source"]["complete"], false);
        assert_eq!(resource["source"]["synthetic"], true);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn changed_hash_is_rejected_and_status_degrades() {
        let root = tempdir("hash");
        hashed_package(&root, 0);
        fs::OpenOptions::new()
            .append(true)
            .open(root.join("pilot.sqlite"))
            .unwrap()
            .write_all(b"rusak")
            .unwrap();
        let error = open_registered(&root, "next-r2-pilot").unwrap_err();
        assert!(error.contains("Hash"), "{error}");
        assert_eq!(status_at(&root)["available"], false);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn wrong_schema_is_rejected_even_with_matching_hash() {
        let root = tempdir("schema");
        let mut entry = hashed_package(&root, 0);
        Connection::open(root.join("pilot.sqlite"))
            .unwrap()
            .execute_batch("DROP TABLE observations;")
            .unwrap();
        entry.sha256 = super::hash_file(&root.join(&entry.file)).unwrap();
        register(&root, &entry);
        let error = open_registered(&root, "next-r2-pilot").unwrap_err();
        assert!(error.contains("Skema"), "{error}");
        assert_eq!(status_at(&root)["available"], false);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn missing_package_is_non_fatal_and_never_creates_a_database() {
        let root = tempdir("missing");
        assert_eq!(status_at(&root)["available"], false);
        assert!(search_at(&root, "next-r2-pilot", "", None, None, None, None).is_err());
        assert!(!root.join("pilot.sqlite").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn connection_is_read_only_and_frontend_text_is_not_sql_or_path() {
        let root = tempdir("readonly");
        hashed_package(&root, 0);
        let (connection, _) = open_registered(&root, "next-r2-pilot").unwrap();
        assert!(connection.execute("DELETE FROM resources", []).is_err());
        drop(connection);
        let attack = "%'; DROP TABLE resources; --";
        assert!(
            search_at(&root, "next-r2-pilot", attack, None, None, None, None)
                .unwrap()
                .is_empty()
        );
        assert!(open_registered(&root, "../pilot").is_err());
        assert!(detail_at(&root, "next-r2-pilot", "resource", "x' OR 1=1 --").is_err());
        assert_eq!(status_at(&root)["packages"][0]["counts"]["resources"], 3);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn search_is_capped_at_one_hundred_results() {
        let root = tempdir("limit");
        hashed_package(&root, 105);
        let results = search_at(
            &root,
            "next-r2-pilot",
            "",
            None,
            None,
            Some("resource"),
            Some(1000),
        )
        .unwrap();
        assert_eq!(results.len(), MAX_RESULTS as usize);
        let _ = fs::remove_dir_all(root);
    }

    // ---- Aktual (gelombang aktual-4): synthetic, regionNames, penegakan metadata, cache ----

    fn aktual_package(
        root: &Path,
        id: &str,
        synthetic: i32,
        region_id: &str,
        edition: &str,
        with_region_names: bool,
    ) -> PackageEntry {
        let file = root.join("aktual.sqlite");
        let connection = Connection::open(&file).unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection
            .execute_batch("PRAGMA application_id = 1414677298; PRAGMA user_version = 1;")
            .unwrap();
        connection
            .execute(
                "INSERT INTO catalog_metadata VALUES (1, ?1, '2026-12-17', 1, ?2, ?3)",
                params![id, synthetic, "a".repeat(64)],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO sources VALUES ('SRC-AKTUAL', 'Sumber Aktual Uji', NULL, 'ref-uji', NULL, NULL, ?1, ?2, 1, 'uji aktual')",
                params!["a".repeat(64), synthetic],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO regions VALUES (?1, 'SRC-AKTUAL', 'regions')",
                [region_id],
            )
            .unwrap();
        if with_region_names {
            connection
                .execute_batch(
                    "CREATE TABLE region_names (region_id TEXT PRIMARY KEY, name TEXT NOT NULL);",
                )
                .unwrap();
            connection
                .execute(
                    "INSERT INTO region_names VALUES (?1, 'Wilayah Uji')",
                    [region_id],
                )
                .unwrap();
        }
        connection
            .execute(
                "INSERT INTO resources VALUES ('AKT-M', 'AKT-M', 'bahan', 'Material Aktual Uji', 'T1', 'kg', 'SRC-AKTUAL', 'resources')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO observations VALUES ('OA1', 'AKT-M', ?1, '2026-12', ?2, 'kg', 4000.0, 4000.0, NULL, NULL, NULL, 'verified', 'SRC-AKTUAL', 'observations')",
                params![region_id, edition],
            )
            .unwrap();
        connection.close().unwrap();
        let mut entry = PackageEntry {
            id: id.into(),
            version: "2026-12-17".into(),
            file: "aktual.sqlite".into(),
            sha256: String::new(),
        };
        entry.sha256 = super::hash_file(&file).unwrap();
        register(root, &entry);
        entry
    }

    #[test]
    fn aktual_status_exposes_synthetic_and_region_names() {
        let root = tempdir("synthetic-flag");
        hashed_package(&root, 0);
        let status = status_at(&root);
        assert_eq!(status["packages"][0]["synthetic"], true, "{status}");
        assert!(status["packages"][0].get("regionNames").is_none(), "{status}");
        let _ = fs::remove_dir_all(root);

        let root = tempdir("aktual-ok");
        aktual_package(&root, "aktual-uji", 0, "1101", "2026-12-17", true);
        let status = status_at(&root);
        assert_eq!(status["available"], true, "{status}");
        assert_eq!(status["packages"][0]["synthetic"], false, "{status}");
        assert_eq!(status["packages"][0]["regionNames"]["1101"], "Wilayah Uji", "{status}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn aktual_metadata_mixed_or_incomplete_is_rejected() {
        // aktual- tetapi synthetic=1 (campuran palsu) wajib ditolak.
        let root = tempdir("aktual-mixed");
        aktual_package(&root, "aktual-uji", 1, "1101", "2026-12-17", false);
        let status = status_at(&root);
        assert_eq!(status["available"], false, "{status}");
        assert!(status["packages"][0]["reason"].as_str().unwrap().contains("aktual"), "{status}");
        let _ = fs::remove_dir_all(root);

        // synthetic=0 tanpa awalan aktual- juga ambigu asal-usulnya: tolak.
        let root = tempdir("nonaktual-real");
        aktual_package(&root, "next-r2-pilot", 0, "1101", "2026-12-17", false);
        let status = status_at(&root);
        assert_eq!(status["available"], false, "{status}");
        let _ = fs::remove_dir_all(root);

        // ID wilayah bukan kode resmi 4 digit: tolak untuk paket aktual-.
        let root = tempdir("aktual-region");
        aktual_package(&root, "aktual-uji", 0, "AB", "2026-12-17", false);
        assert_eq!(status_at(&root)["available"], false);
        let _ = fs::remove_dir_all(root);

        // Edisi observasi tidak sama versi paket: tolak (usang/campur edisi).
        let root = tempdir("aktual-edisi");
        aktual_package(&root, "aktual-uji", 0, "1101", "LAIN", false);
        assert_eq!(status_at(&root)["available"], false);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn cache_detects_tamper_and_recovers() {
        let root = tempdir("cache-tamper");
        hashed_package(&root, 20);
        let file = root.join("pilot.sqlite");
        let asli = fs::read(&file).unwrap();
        assert!(search_at(&root, "next-r2-pilot", "Campuran", None, None, Some("resource"), None).is_ok());
        fs::OpenOptions::new().append(true).open(&file).unwrap().write_all(b"rusak").unwrap();
        assert!(search_at(&root, "next-r2-pilot", "Campuran", None, None, Some("resource"), None).is_err());
        let status = status_at(&root);
        assert_eq!(status["available"], false, "{status}");
        assert!(status["packages"][0]["reason"].as_str().unwrap().contains("Hash"), "{status}");
        fs::write(&file, &asli).unwrap();
        assert!(search_at(&root, "next-r2-pilot", "Campuran", None, None, Some("resource"), None).is_ok());
        assert_eq!(status_at(&root)["available"], true);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn search_p95_warm_100_within_300ms() {
        let root = tempdir("p95");
        hashed_package(&root, 200);
        for _ in 0..5 {
            search_at(&root, "next-r2-pilot", "", None, None, Some("resource"), Some(100)).unwrap();
        }
        let mut durasi: Vec<std::time::Duration> = Vec::new();
        for _ in 0..100 {
            let t0 = std::time::Instant::now();
            let hasil = search_at(&root, "next-r2-pilot", "", None, None, Some("resource"), Some(100)).unwrap();
            assert_eq!(hasil.len(), 100);
            durasi.push(t0.elapsed());
        }
        durasi.sort();
        let p95 = durasi[94];
        println!("p95 search hangat 100x: {p95:?} (maks {})", durasi[99].as_millis());
        assert!(p95 <= std::time::Duration::from_millis(300), "p95 {p95:?} melebihi 300 ms");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn validasi_v1_from_env() {
        // Validasi paket aktual nyata (validasi-4): NEXT_AKTUAL_CATALOGS wajib
        // diarahkan ke folder Catalogs berisi registry.json. Hanya agregat
        // yang dicetak (id versi hitungan selisih p95) — tanpa baris data.
        let Ok(root) = std::env::var("NEXT_AKTUAL_CATALOGS") else { return };
        let root = Path::new(&root);
        let status = status_at(root);
        assert_eq!(status["schemaVersion"], SCHEMA_VERSION);
        let packages = status["packages"].as_array().cloned().unwrap_or_default();
        println!("VALIDASI paketTotal={}", packages.len());
        let mut p95_hasil: Vec<(String, u128, u128, u128)> = Vec::new();
        let mut otoritatif_total = 0u32;
        let mut otoritatif_tersedia = 0u32;
        let mut ditolak_sumber = 0u32;
        for pkg in &packages {
            let id = pkg["id"].as_str().unwrap_or("").to_string();
            let available = pkg["available"] == true;
            println!(
                "VALIDASI paket={} available={} synthetic={} regions={} resources={} obs={} analyses={}",
                id,
                available,
                pkg["synthetic"],
                pkg["counts"]["regions"],
                pkg["counts"]["resources"],
                pkg["counts"]["observations"],
                pkg["counts"]["analyses"]
            );
            let kode_paket = id.strip_prefix("aktual-").unwrap_or("");
            let otoritatif = matches!(kode_paket, "1802" | "1872" | "3374");
            if otoritatif {
                otoritatif_total += 1;
            }
            if !available {
                let alasan = pkg["reason"].as_str().unwrap_or("");
                if alasan.contains("sumber") || alasan.contains("sintetis") || alasan.contains("complete") {
                    ditolak_sumber += 1;
                }
                println!(
                    "VALIDASI-DITOLAK paket={} otoritatif={} alasanSumber={}",
                    id,
                    otoritatif,
                    alasan.contains("sumber") || alasan.contains("sintetis") || alasan.contains("complete")
                );
                continue;
            }
            if otoritatif {
                otoritatif_tersedia += 1;
            }
            let regions: Vec<String> = pkg["regions"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect();
            let periods: Vec<String> = pkg["periods"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect();
            let version = pkg["version"].as_str().unwrap_or("").to_string();
            // Search nyata + detail sampel: cocokkan ID/unit/edisi/wilayah/periode.
            let hits = search_at(root, &id, "", None, None, Some("resource"), Some(100))
                .expect("search resource paket harus jalan");
            let mut unit_mismatch = 0u32;
            let mut unit_kasus = 0u32;
            let mut edition_mismatch = 0u32;
            let mut region_mismatch = 0u32;
            let mut period_mismatch = 0u32;
            let mut locator_kosong = 0u32;
            let mut status_set = std::collections::BTreeSet::new();
            let mut dicek = 0u32;
            for hit in hits.iter().take(25) {
                let rid = hit["id"].as_str().unwrap_or("");
                if rid.is_empty() || hit["unit"].as_str().is_none_or(|u| u.is_empty()) {
                    unit_mismatch += 1;
                    continue;
                }
                let detail = detail_at(root, &id, "resource", rid).expect("detail resource harus ada");
                dicek += 1;
                assert_eq!(detail["id"], *rid);
                let unit_res = detail["unit"].as_str().unwrap_or("");
                for obs in detail["observations"].as_array().cloned().unwrap_or_default() {
                    if obs["unit"] != unit_res {
                        unit_mismatch += 1;
                        let beda_kapital = obs["unit"]
                            .as_str()
                            .is_some_and(|u| u.eq_ignore_ascii_case(unit_res));
                        if beda_kapital {
                            unit_kasus += 1;
                        }
                    }
                    if obs["edition"] != version {
                        edition_mismatch += 1;
                    }
                    if !regions.iter().any(|r| Some(r.as_str()) == obs["region"].as_str()) {
                        region_mismatch += 1;
                    }
                    if !periods.iter().any(|p| Some(p.as_str()) == obs["period"].as_str()) {
                        period_mismatch += 1;
                    }
                    if obs["sourceLocator"].as_str().is_none_or(|s| s.trim().is_empty()) {
                        locator_kosong += 1;
                    }
                    if let Some(s) = obs["verificationStatus"].as_str() {
                        status_set.insert(s.to_string());
                    }
                }
            }
            // Analisis/tautan komponen bila ada di paket ini.
            let ana_hits = search_at(root, &id, "", None, None, Some("analysis"), Some(5))
                .expect("search analysis paket harus jalan");
            let (mut komponen_cek, mut komponen_hilang) = (0u32, 0u32);
            for hit in ana_hits.iter().take(3) {
                let aid = hit["id"].as_str().unwrap_or("");
                if let Ok(detail) = detail_at(root, &id, "analysis", aid) {
                    for comp in detail["components"].as_array().cloned().unwrap_or_default() {
                        komponen_cek += 1;
                        let rid = comp["resourceId"].as_str().unwrap_or("");
                        if detail_at(root, &id, "resource", rid).is_err() {
                            komponen_hilang += 1;
                        }
                    }
                }
            }
            println!(
                "VALIDASI-CEK paket={} dicek={} unitMismatch={} unitKasus={} editionMismatch={} regionMismatch={} periodMismatch={} locatorKosong={} statusVerifikasi={} komponenCek={} komponenHilang={}",
                id,
                dicek,
                unit_mismatch,
                unit_kasus,
                edition_mismatch,
                region_mismatch,
                period_mismatch,
                locator_kosong,
                status_set.into_iter().collect::<Vec<_>>().join(","),
                komponen_cek,
                komponen_hilang
            );
            assert_eq!(unit_mismatch - unit_kasus, 0, "unit observasi beda nilai (bukan sekadar kapital) pada {id}");
            assert_eq!(edition_mismatch, 0, "edisi observasi tak cocok pada {id}");
            assert_eq!(region_mismatch, 0, "wilayah observasi tak cocok pada {id}");
            assert_eq!(period_mismatch, 0, "periode observasi tak cocok pada {id}");
            assert_eq!(locator_kosong, 0, "locator sumber kosong pada {id}");
            assert_eq!(komponen_hilang, 0, "komponen analisis hilang pada {id}");
            // p95 hangat untuk wilayah otoritatif 1802/1872/3374.
            let kode = id.strip_prefix("aktual-").unwrap_or("");
            if matches!(kode, "1802" | "1872" | "3374") {
                for _ in 0..5 {
                    search_at(root, &id, "", None, None, Some("resource"), Some(100)).unwrap();
                }
                let mut durasi: Vec<std::time::Duration> = Vec::new();
                for _ in 0..100 {
                    let t0 = std::time::Instant::now();
                    search_at(root, &id, "", None, None, Some("resource"), Some(100)).unwrap();
                    durasi.push(t0.elapsed());
                }
                durasi.sort();
                let (p95, median, maks) = (durasi[94], durasi[49], durasi[99]);
                println!(
                    "VALIDASI-P95 wilayah={} p95ms={} medianms={} maxms={}",
                    kode,
                    p95.as_millis(),
                    median.as_millis(),
                    maks.as_millis()
                );
                p95_hasil.push((kode.to_string(), p95.as_millis(), median.as_millis(), maks.as_millis()));
            }
        }
        println!(
            "VALIDASI-RINGKASAN otoritatifTotal={} otoritatifTersedia={} ditolakSumber={} p95Terukur={}",
            otoritatif_total,
            otoritatif_tersedia,
            ditolak_sumber,
            p95_hasil.len()
        );
        assert_eq!(
            p95_hasil.len() as u32,
            otoritatif_tersedia,
            "p95 wajib terukur untuk setiap wilayah otoritatif yang tersedia: {p95_hasil:?}"
        );
        for (_, p95, _, _) in &p95_hasil {
            assert!(*p95 <= 300, "p95 {p95} ms melebihi target 300 ms");
        }
    }

    fn aktual_package_src(
        root: &Path,
        src_synthetic: i32,
        src_complete: i32,
        obs_status: &str,
    ) -> PackageEntry {
        // Varian helper aktual dengan flag sumber & status observasi bebas,
        // untuk bukti penolakan bukti campur (bukti3-4).
        let file = root.join("aktual.sqlite");
        let connection = Connection::open(&file).unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection
            .execute_batch("PRAGMA application_id = 1414677298; PRAGMA user_version = 1;")
            .unwrap();
        connection
            .execute(
                "INSERT INTO catalog_metadata VALUES (1, 'aktual-uji', '2026-12-17', 1, 0, ?1)",
                ["a".repeat(64)],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO sources VALUES ('SRC-AKTUAL', 'Sumber Uji', NULL, 'ref-uji', NULL, NULL, ?1, ?2, ?3, 'uji')",
                params!["a".repeat(64), src_synthetic, src_complete],
            )
            .unwrap();
        connection
            .execute("INSERT INTO regions VALUES ('1101', 'SRC-AKTUAL', 'regions')", [])
            .unwrap();
        connection
            .execute(
                "INSERT INTO resources VALUES ('AKT-M', 'AKT-M', 'bahan', 'Material Uji', 'T1', 'kg', 'SRC-AKTUAL', 'resources')",
                [],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO observations VALUES ('OA1', 'AKT-M', '1101', '2026-12', '2026-12-17', 'kg', 4000.0, 4000.0, NULL, NULL, NULL, ?1, 'SRC-AKTUAL', 'observations')",
                [obs_status],
            )
            .unwrap();
        connection.close().unwrap();
        let mut entry = PackageEntry {
            id: "aktual-uji".into(),
            version: "2026-12-17".into(),
            file: "aktual.sqlite".into(),
            sha256: String::new(),
        };
        entry.sha256 = super::hash_file(&file).unwrap();
        register(root, &entry);
        entry
    }

    #[test]
    fn aktual_synthetic_source_and_verified_incomplete_rejected() {
        // Sumber sintetis dalam paket aktual- (metadata paket synthetic=0,
        // hash registry benar) tetap wajib ditolak di awal buka.
        let root = tempdir("aktual-src-syn");
        aktual_package_src(&root, 1, 1, "verified");
        let status = status_at(&root);
        assert_eq!(status["available"], false, "{status}");
        assert!(status["packages"][0]["reason"].as_str().unwrap().contains("sintetis"), "{status}");
        let _ = fs::remove_dir_all(root);

        // Verified dari sumber nyata tapi tidak complete: tolak.
        let root = tempdir("aktual-verified-incomplete");
        aktual_package_src(&root, 0, 0, "verified");
        let status = status_at(&root);
        assert_eq!(status["available"], false, "{status}");
        assert!(status["packages"][0]["reason"].as_str().unwrap().contains("complete"), "{status}");
        let _ = fs::remove_dir_all(root);

        // Review riil dari sumber nyata tidak complete: tetap terbuka baca-saja.
        let root = tempdir("aktual-review-ok");
        aktual_package_src(&root, 0, 0, "review");
        let status = status_at(&root);
        assert_eq!(status["available"], true, "{status}");
        let detail = detail_at(&root, "aktual-uji", "resource", "AKT-M").unwrap();
        assert_eq!(detail["observations"][0]["verificationStatus"], "review");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn aktual_tamper_mixed_evidence_rejected_despite_new_registry_hash() {
        // Tamper bukti (sumber jadi sintetis) lalu registry diperbarui ke
        // hash baru yang cocok: penolakan harus tetap terjadi (bukan hash).
        let root = tempdir("aktual-tamper-campur");
        let mut entry = aktual_package_src(&root, 0, 1, "verified");
        assert_eq!(status_at(&root)["available"], true);
        let file = root.join("aktual.sqlite");
        {
            let connection = Connection::open(&file).unwrap();
            connection
                .execute("UPDATE sources SET synthetic = 1 WHERE id = 'SRC-AKTUAL'", [])
                .unwrap();
            connection.close().unwrap();
        }
        entry.sha256 = super::hash_file(&file).unwrap();
        register(&root, &entry);
        let status = status_at(&root);
        assert_eq!(status["available"], false, "{status}");
        assert!(status["packages"][0]["reason"].as_str().unwrap().contains("sintetis"), "{status}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn aktual_package_swap_and_rollback() {
        // Ganti paket di tengah pakai (berkas+registry baru, hash cocok):
        // cache wajib membaca isi baru; rollback ke salinan lama wajib persis.
        let root_a = tempdir("swap-a");
        aktual_package_src(&root_a, 0, 1, "verified");
        let cari = |root: &Path| -> String {
            let hits = search_at(root, "aktual-uji", "Material", None, None, Some("resource"), None).unwrap();
            hits.first().and_then(|h| h["name"].as_str()).unwrap_or("").to_string()
        };
        assert_eq!(cari(&root_a), "Material Uji");
        let file_a = fs::read(root_a.join("aktual.sqlite")).unwrap();
        let reg_a = fs::read(root_a.join("registry.json")).unwrap();

        let root_b = tempdir("swap-b");
        let mut entry_b = aktual_package_src(&root_b, 0, 1, "verified");
        {
            let connection = Connection::open(root_b.join("aktual.sqlite")).unwrap();
            connection
                .execute("UPDATE resources SET name = 'Material Baru' WHERE id = 'AKT-M'", [])
                .unwrap();
            connection.close().unwrap();
        }
        entry_b.sha256 = super::hash_file(&root_b.join("aktual.sqlite")).unwrap();
        register(&root_b, &entry_b);

        fs::copy(root_b.join("aktual.sqlite"), root_a.join("aktual.sqlite")).unwrap();
        fs::copy(root_b.join("registry.json"), root_a.join("registry.json")).unwrap();
        assert_eq!(cari(&root_a), "Material Baru", "swap paket harus terbaca sesudah cache");

        fs::write(root_a.join("aktual.sqlite"), &file_a).unwrap();
        fs::write(root_a.join("registry.json"), &reg_a).unwrap();
        assert_eq!(cari(&root_a), "Material Uji", "rollback ke paket lama harus persis");

        let _ = fs::remove_dir_all(&root_a);
        let _ = fs::remove_dir_all(&root_b);
    }

    #[test]
    fn aktual_search_region_period_valid_and_invalid() {
        let root = tempdir("aktual-region-period");
        aktual_package_src(&root, 0, 1, "verified");
        let cocok = search_at(&root, "aktual-uji", "", Some("1101"), Some("2026-12"), Some("resource"), None).unwrap();
        assert!(!cocok.is_empty(), "wilayah/periode sah harus menghasilkan hit");
        let salah_wilayah = search_at(&root, "aktual-uji", "", Some("9999"), None, Some("resource"), None).unwrap();
        assert!(salah_wilayah.is_empty(), "wilayah tak dikenal harus kosong, bukan hit lain");
        let salah_periode = search_at(&root, "aktual-uji", "", None, Some("1999-01"), Some("resource"), None).unwrap();
        assert!(salah_periode.is_empty(), "periode tak dikenal harus kosong");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn corrupt_one_package_other_still_available() {
        // Satu paket rusak tidak menjatuhkan katalog lama lainnya (rollback parsial).
        let root = tempdir("parsial-rusak");
        let mut entry_pilot = package(&root, 0);
        entry_pilot.sha256 = super::hash_file(&root.join(&entry_pilot.file)).unwrap();
        let entry_aktual = aktual_package_src(&root, 0, 1, "verified");
        let registry = json!({"schemaVersion": SCHEMA_VERSION, "packages": [entry_json(&entry_pilot), entry_json(&entry_aktual)]});
        fs::write(root.join("registry.json"), serde_json::to_vec_pretty(&registry).unwrap()).unwrap();
        assert_eq!(status_at(&root)["available"], true);
        fs::OpenOptions::new().append(true).open(root.join("aktual.sqlite")).unwrap().write_all(b"rusak").unwrap();
        let status = status_at(&root);
        let st_aktual = status["packages"].as_array().unwrap().iter().find(|p| p["id"] == "aktual-uji").unwrap();
        let st_pilot = status["packages"].as_array().unwrap().iter().find(|p| p["id"] == "next-r2-pilot").unwrap();
        assert_eq!(st_aktual["available"], false, "{status}");
        assert_eq!(st_pilot["available"], true, "{status}");
        assert!(search_at(&root, "next-r2-pilot", "Campuran", None, None, Some("resource"), None).is_ok());
        let _ = fs::remove_dir_all(root);
    }

    fn kandidat_file(root: &Path) -> PathBuf {
        // Berkas kandidat valid dari helper aktual (sumber asli tak boleh berubah).
        aktual_package_src(root, 0, 1, "verified");
        root.join("aktual.sqlite")
    }

    #[test]
    fn kandidat_validasi_sukses_kosong_rusak_duplikat_versi() {
        let root = tempdir("kandidat-ok");
        let kandidat = kandidat_file(&root);
        let sha_sebelum = super::hash_file(&kandidat).unwrap();
        let lap = validate_candidate_at(&kandidat, Some(&sha_sebelum)).unwrap();
        assert_eq!(lap["layakAktif"], true, "{lap}");
        assert_eq!(lap["packageId"], "aktual-uji");
        assert_eq!(lap["counts"]["resources"], 1);
        assert_eq!(super::hash_file(&kandidat).unwrap(), sha_sebelum, "berkas sumber tidak boleh berubah");

        // Hash diharapkan salah -> tidak layak dengan alasan hash.
        let lap = validate_candidate_at(&kandidat, Some(&"0".repeat(64))).unwrap();
        assert_eq!(lap["layakAktif"], false);
        assert!(lap["alasan"].to_string().contains("hash"), "{lap}");

        // Byte rusak (potong) -> tidak layak.
        let rusak = root.join("rusak.sqlite");
        let mut isi = fs::read(&kandidat).unwrap();
        isi.truncate(120);
        fs::write(&rusak, &isi).unwrap();
        let lap = validate_candidate_at(&rusak, None).unwrap();
        assert_eq!(lap["layakAktif"], false, "{lap}");
        let _ = fs::remove_dir_all(root);

        // Duplikat kunci observasi -> tidak layak.
        let root = tempdir("kandidat-dup");
        let kandidat = kandidat_file(&root);
        {
            let connection = Connection::open(&kandidat).unwrap();
            connection
                .execute(
                    "INSERT INTO observations VALUES ('OA2', 'AKT-M', '1101', '2026-12', '2026-12-17', 'kg', 4000.0, 4000.0, NULL, NULL, NULL, 'verified', 'SRC-AKTUAL', 'observations')",
                    [],
                )
                .unwrap();
            connection.close().unwrap();
        }
        let lap = validate_candidate_at(&kandidat, None).unwrap();
        assert_eq!(lap["layakAktif"], false, "{lap}");
        assert!(lap["alasan"].to_string().contains("duplikat"), "{lap}");
        let _ = fs::remove_dir_all(root);

        // Versi skema tak kompatibel -> tidak layak.
        let root = tempdir("kandidat-versi");
        let kandidat = kandidat_file(&root);
        {
            let connection = Connection::open(&kandidat).unwrap();
            connection.execute_batch("PRAGMA user_version = 99;").unwrap();
            connection.close().unwrap();
        }
        let lap = validate_candidate_at(&kandidat, None).unwrap();
        assert_eq!(lap["layakAktif"], false, "{lap}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn kandidat_kosong_layak_aktif() {
        // Katalog kosong sah: skema+metadata saja, nol baris harga.
        let root = tempdir("kandidat-kosong");
        let file = root.join("kosong.sqlite");
        let connection = Connection::open(&file).unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        connection
            .execute_batch("PRAGMA application_id = 1414677298; PRAGMA user_version = 1;")
            .unwrap();
        connection
            .execute(
                "INSERT INTO catalog_metadata VALUES (1, 'uji-kosong', '2026-12-17', 1, 1, ?1)",
                ["a".repeat(64)],
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO sources VALUES ('SRC-KOSONG', 'Sumber Uji', NULL, NULL, NULL, NULL, ?1, 1, 0, 'uji')",
                ["a".repeat(64)],
            )
            .unwrap();
        connection.close().unwrap();
        let lap = validate_candidate_at(&file, None).unwrap();
        assert_eq!(lap["layakAktif"], true, "{lap}");
        assert_eq!(lap["counts"]["resources"], 0);
        assert_eq!(lap["counts"]["observations"], 0);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn kandidat_aktivasi_atomik_idempoten_dan_rollback() {
        let sumber = tempdir("aktivasi-sumber");
        let kandidat = kandidat_file(&sumber);
        let sha_kandidat = super::hash_file(&kandidat).unwrap();
        let profil = tempdir("aktivasi-profil");
        let root = profil.join("Catalogs");
        fs::create_dir_all(&root).unwrap();

        // Tanpa konfirmasi eksplisit: wajib menolak, tak ada yang aktif.
        assert!(activate_candidate_at(&root, &kandidat, Some(&sha_kandidat), false).is_err());
        assert_eq!(status_at(&root)["available"], false);

        // Aktivasi pertama: sukses, sumber tak berubah, status/search jalan.
        let hasil = activate_candidate_at(&root, &kandidat, Some(&sha_kandidat), true).unwrap();
        assert_eq!(hasil["activated"], true, "{hasil}");
        assert_eq!(super::hash_file(&kandidat).unwrap(), sha_kandidat);
        assert_eq!(status_at(&root)["available"], true);
        assert!(!search_at(&root, "aktual-uji", "Material", None, None, Some("resource"), None).unwrap().is_empty());

        // Impor ulang identik: tetap satu entri registry (tidak mengganda).
        activate_candidate_at(&root, &kandidat, Some(&sha_kandidat), true).unwrap();
        let entries = load_registry(&root).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].id, "aktual-uji");

        // Aktivasi kandidat rusak ditolak; versi aktif lama tetap utuh.
        let rusak = sumber.join("rusak.sqlite");
        let mut isi = fs::read(&kandidat).unwrap();
        isi.truncate(120);
        fs::write(&rusak, &isi).unwrap();
        assert!(activate_candidate_at(&root, &rusak, None, true).is_err());
        assert_eq!(status_at(&root)["available"], true);
        assert!(!search_at(&root, "aktual-uji", "Material", None, None, Some("resource"), None).unwrap().is_empty());
        assert_eq!(load_registry(&root).unwrap().len(), 1);

        let _ = fs::remove_dir_all(&sumber);
        let _ = fs::remove_dir_all(&profil);
    }

    #[test]
    fn kandidat_aktivasi_gagal_registry_memulihkan_paket_dan_registry() {
        // J4: pemutusan TEPAT sesudah paket baru terpasang dan sebelum registry
        // selesai. Registry dibuat tidak dapat diganti (read-only) sehingga
        // tulis_registry_atomik gagal; rollback wajib memulihkan paket+registry.
        let sumber = tempdir("rollback-reg-sumber");
        let kandidat = kandidat_file(&sumber);
        let sha_kandidat = super::hash_file(&kandidat).unwrap();
        let profil = tempdir("rollback-reg-profil");
        let root = profil.join("Catalogs");
        fs::create_dir_all(&root).unwrap();
        activate_candidate_at(&root, &kandidat, Some(&sha_kandidat), true).unwrap();
        let registry_path = root.join("registry.json");
        let registry_awal = fs::read(&registry_path).unwrap();
        let paket_final = root.join("aktual.sqlite");
        let hash_paket = super::hash_file(&paket_final).unwrap();

        let mut perm = fs::metadata(&registry_path).unwrap().permissions();
        perm.set_readonly(true);
        fs::set_permissions(&registry_path, perm).unwrap();
        let e = activate_candidate_at(&root, &kandidat, Some(&sha_kandidat), true).unwrap_err();
        let mut perm = fs::metadata(&registry_path).unwrap().permissions();
        perm.set_readonly(false);
        fs::set_permissions(&registry_path, perm).unwrap();

        assert!(e.contains("registry"), "{e}");
        assert_eq!(fs::read(&registry_path).unwrap(), registry_awal, "registry lama harus utuh");
        assert_eq!(super::hash_file(&paket_final).unwrap(), hash_paket, "paket lama harus dipulihkan");
        assert_eq!(status_at(&root)["available"], true);
        assert!(!search_at(&root, "aktual-uji", "Material", None, None, Some("resource"), None)
            .unwrap()
            .is_empty());
        let sisa: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains(".tmp") || n.contains(".bak"))
            .collect();
        assert!(sisa.is_empty(), "berkas sementara/backup tertinggal: {sisa:?}");
        let _ = fs::remove_dir_all(&sumber);
        let _ = fs::remove_dir_all(&profil);
    }

    #[test]
    fn aktual_smoke_from_env() {
        // Repro paket aktual asli: set NEXT_AKTUAL_CATALOGS ke folder Catalogs
        // berisi registry.json, lalu tes ini mencetak agregat status saja.
        let Ok(root) = std::env::var("NEXT_AKTUAL_CATALOGS") else { return };
        let status = status_at(Path::new(&root));
        println!("schemaVersion={}", status["schemaVersion"]);
        for pkg in status["packages"].as_array().cloned().unwrap_or_default() {
            println!(
                "paket id={} version={} available={} synthetic={} counts={}",
                pkg["id"], pkg["version"], pkg["available"], pkg["synthetic"], pkg["counts"]
            );
        }
        assert_eq!(status["schemaVersion"], SCHEMA_VERSION);
    }
}
