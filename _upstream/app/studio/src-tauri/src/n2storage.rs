//! Baca/tulis berkas proyek JSON skema 6 (tunggal lama), 7 (Multi-RAB) dan
//! 8 (data volume P, tunggal atau Multi-RAB) secara atomik dengan verifikasi
//! SHA-256.
//! Tanpa ketergantungan Tauri agar dapat diuji unit secara langsung.
//!
//! Disiplin tulis atomik (N2 §5.3):
//! 1. Validasi ukuran, JSON sah, versi skema <= MAX_SCHEMA, dan amplop Multi-RAB.
//! 2. Cocokkan expected_sha256 (bila dikirim frontend) sebelum menyentuh disk.
//! 3. Tulis ke berkas sementara unik SEFOLDER (`create_new(true)`).
//! 4. `write_all` lalu `sync_all` (flush/fsync) lalu tutup handle.
//! 5. Ganti atomik (`fs::rename`); bersihkan temp bila gagal.
//! 6. Baca kembali berkas target dan bandingkan SHA-256 — hanya `Ok` bila cocok persis.
//!
//! Isi berkas tidak pernah ditulis ulang/dinormalisasi: ID, relasi, presisi,
//! formula, sheet aktif/nonaktif, harga HSD, markup, dan proteksi lolos verbatim.

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Versi skema proyek maksimum yang didukung: 6 = proyek tunggal lama,
/// 7 = Multi-RAB, 8 = data volume P (tunggal atau Multi-RAB).
/// HARUS sama dengan `VOLUME_SCHEMA` di app/next/src/domain/volumeP1.ts.
pub const MAX_SCHEMA: u64 = 8;
/// Skema khusus Multi-RAB (pohon lokasi/gedung/RAB + sheet aktif/nonaktif).
/// HARUS sama dengan `MULTI_SCHEMA` di app/next/src/domain/multiO.ts.
pub const MULTI_SCHEMA: u64 = 7;

/// Batas ukuran payload JSON proyek (64 MiB; cukup jauh di atas bench 25.000 item ~3,5 MB).
pub const MAX_PROJECT_BYTES: usize = 64 * 1024 * 1024;

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

/// Kait galat HANYA untuk tes (`cfg(test)`, tidak ada di biner produksi) agar
/// jalur gagal tulis / ruang penuh / verifikasi baca-balik dapat diuji.
#[cfg(test)]
mod fault {
    use std::cell::Cell;
    thread_local! {
        static WRITE_LIMIT: Cell<Option<usize>> = const { Cell::new(None) };
        static READBACK_CORRUPT: Cell<bool> = const { Cell::new(false) };
    }
    pub fn set_write_limit(v: Option<usize>) { WRITE_LIMIT.with(|c| c.set(v)); }
    pub fn write_limit() -> Option<usize> { WRITE_LIMIT.with(Cell::get) }
    pub fn set_readback_corrupt(v: bool) { READBACK_CORRUPT.with(|c| c.set(v)); }
    pub fn readback_corrupt() -> bool { READBACK_CORRUPT.with(Cell::get) }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadResult {
    pub path: String,
    pub content: String,
    pub bytes: usize,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub path: String,
    pub bytes: usize,
    pub sha256: String,
    pub saved_at_ms: u64,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(digest.len() * 2);
    for &b in digest.iter() {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis().min(u64::MAX as u128) as u64)
        .unwrap_or(0)
}

/// Validasi defensif JSON & versi skema sebelum menulis atau mengembalikan bacaan.
pub fn validate_json_envelope(content: &str) -> Result<(), String> {
    if content.len() > MAX_PROJECT_BYTES {
        return Err(format!(
            "Ukuran berkas melebihi batas maksimum ({MAX_PROJECT_BYTES} byte)."
        ));
    }
    let parsed: Value =
        serde_json::from_str(content).map_err(|_| "Berkas bukan JSON yang valid.".to_string())?;
    let obj = parsed
        .as_object()
        .ok_or_else(|| "Berkas bukan objek JSON proyek yang dikenali.".to_string())?;
    let proj = obj.get("project").and_then(Value::as_object).unwrap_or(obj);
    // `null` diabaikan seperti `??` di TS; kolom yang hadir wajib angka.
    let schema_value = obj
        .get("schema")
        .filter(|v| !v.is_null())
        .or_else(|| proj.get("schema").filter(|v| !v.is_null()))
        .or_else(|| obj.get("schemaVersion").filter(|v| !v.is_null()));
    let schema_num = match schema_value {
        None => None,
        Some(Value::Number(n)) => {
            let f = n
                .as_f64()
                .ok_or_else(|| "Kolom versi skema proyek tidak valid.".to_string())?;
            // Kontrak sama dengan readSchemaVersion TS: bilangan bulat >= 0.
            if !f.is_finite() || f.fract() != 0.0 || f < 0.0 {
                return Err("Kolom versi skema proyek tidak valid.".into());
            }
            if f > MAX_SCHEMA as f64 {
                return Err(format!(
                    "Versi skema proyek ({f}) lebih baru dari yang didukung aplikasi ini ({MAX_SCHEMA})."
                ));
            }
            Some(f)
        }
        Some(_) => return Err("Kolom versi skema proyek tidak valid.".into()),
    };
    // Skema 7 = Multi-RAB: wajib amplop multiRab yang utuh. Skema 8 = data
    // volume P: boleh tunggal, boleh Multi-RAB, tetapi amplop yang hadir tetap
    // wajib utuh. Skema lama tidak boleh membawa multiRab (akan dibuang
    // diam-diam oleh aplikasi lama).
    let multi = proj.get("multiRab").filter(|v| !v.is_null());
    let schema_is = |n: u64| schema_num.is_some_and(|s| s == n as f64);
    if multi.is_some() && !schema_is(MULTI_SCHEMA) && !schema_is(MAX_SCHEMA) {
        return Err(format!(
            "Data multiRab hanya didukung pada skema {MULTI_SCHEMA} atau {MAX_SCHEMA}; skema lama akan kehilangan sheet secara diam-diam."
        ));
    }
    if multi.is_none() && schema_is(MULTI_SCHEMA) {
        return Err(format!(
            "Berkas skema {MULTI_SCHEMA} wajib berisi objek multiRab (Multi-RAB)."
        ));
    }
    if let Some(m) = multi {
        let mr = m
            .as_object()
            .ok_or_else(|| "multiRab bukan objek (Multi-RAB).".to_string())?;
        validate_multi_envelope(mr)?;
    }
    if !proj.get("items").is_some_and(Value::is_array) {
        return Err("Daftar pekerjaan (items) tidak ditemukan atau rusak.".into());
    }
    Ok(())
}

/// Amplop Multi-RAB: cukup untuk mencegah kehilangan/penghitungan ganda sheet.
/// Validasi pohon penuh (siklus, yatim, area) tetap milik lapisan TS saat membuka.
fn validate_multi_envelope(mr: &serde_json::Map<String, Value>) -> Result<(), String> {
    if mr.get("version").and_then(Value::as_f64) != Some(1.0) {
        return Err("multiRab.version tidak didukung (hanya 1).".into());
    }
    let active = mr.get("activeId").and_then(Value::as_str).unwrap_or("");
    if active.is_empty() {
        return Err("multiRab.activeId kosong atau bukan teks.".into());
    }
    if !mr.get("nodes").is_some_and(Value::is_array) {
        return Err("multiRab.nodes bukan daftar.".into());
    }
    let sheets = mr
        .get("sheets")
        .and_then(Value::as_object)
        .ok_or_else(|| "multiRab.sheets bukan objek.".to_string())?;
    if sheets.contains_key(active) {
        return Err("multiRab.sheets tidak boleh berisi sheet aktif (dihitung ganda).".into());
    }
    for (id, sheet) in sheets {
        let so = sheet
            .as_object()
            .ok_or_else(|| format!("Sheet \"{id}\" bukan objek proyek."))?;
        if so.contains_key("project") {
            return Err(format!("Sheet \"{id}\": bentuk tak dikenal (kunci project)."));
        }
        if !so.get("items").is_some_and(Value::is_array) {
            return Err(format!("Sheet \"{id}\" tidak memiliki daftar items."));
        }
        if so.contains_key("multiRab") {
            return Err(format!("Sheet \"{id}\" berisi multiRab bersarang."));
        }
    }
    Ok(())
}

pub fn read_project_file(path: &Path) -> Result<ReadResult, String> {
    let meta = fs::metadata(path).map_err(|e| format!("Berkas tidak dapat diakses: {e}"))?;
    if !meta.is_file() {
        return Err("Path tidak menunjuk ke berkas biasa.".into());
    }
    if meta.len() > MAX_PROJECT_BYTES as u64 {
        return Err(format!(
            "Ukuran berkas melebihi batas maksimum ({MAX_PROJECT_BYTES} byte)."
        ));
    }
    let raw = fs::read(path).map_err(|e| format!("Gagal membaca berkas: {e}"))?;
    if raw.len() > MAX_PROJECT_BYTES {
        return Err(format!(
            "Ukuran berkas melebihi batas maksimum ({MAX_PROJECT_BYTES} byte)."
        ));
    }
    let content =
        String::from_utf8(raw).map_err(|_| "Berkas bukan teks UTF-8 yang valid.".to_string())?;
    validate_json_envelope(&content)?;
    let sha256 = sha256_hex(content.as_bytes());
    let bytes = content.len();
    Ok(ReadResult {
        path: path.to_string_lossy().into_owned(),
        content,
        bytes,
        sha256,
    })
}

fn sibling_tmp_path(target: &Path, tanda: &str) -> Result<PathBuf, String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Folder tujuan tidak tersedia.".to_string())?;
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("proyek.trnext.json");
    let pid = std::process::id();
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    Ok(parent.join(format!(".{name}.{tanda}.{pid}.{seq}.{nanos}")))
}

fn next_temp_path(target: &Path) -> Result<PathBuf, String> {
    sibling_tmp_path(target, "tmp")
}

fn next_backup_path(target: &Path) -> Result<PathBuf, String> {
    sibling_tmp_path(target, "bak")
}

pub fn write_project_file_atomic(
    path: &Path,
    content: &str,
    expected_sha256: Option<&str>,
) -> Result<WriteResult, String> {
    validate_json_envelope(content)?;
    let payload = content.as_bytes();
    let hash = sha256_hex(payload);
    if let Some(exp) = expected_sha256 {
        if !exp.eq_ignore_ascii_case(&hash) {
            return Err(
                "Checksum payload tidak cocok sebelum penulisan — penyimpanan dibatalkan.".into(),
            );
        }
    }
    let parent = path
        .parent()
        .ok_or_else(|| "Folder tujuan tidak tersedia.".to_string())?;
    if !parent.is_dir() {
        return Err("Folder tujuan tidak ditemukan.".into());
    }

    let tmp_path = next_temp_path(path)?;
    let write_res = (|| -> Result<(), String> {
        let mut f = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .map_err(|e| format!("Gagal membuat berkas sementara: {e}"))?;
        #[cfg(test)]
        if let Some(limit) = fault::write_limit() {
            // Simulasi ruang disk habis: hanya sebagian payload yang tertulis.
            let sebagian = &payload[..payload.len().min(limit)];
            f.write_all(sebagian)
                .map_err(|e| format!("Gagal menulis data proyek: {e}"))?;
            return Err("Gagal menulis data proyek: ruang disk penuh (simulasi tes).".into());
        }
        f.write_all(payload)
            .map_err(|e| format!("Gagal menulis data proyek: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("Gagal menyinkronkan berkas ke disk: {e}"))?;
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    // Amankan berkas lama dulu: kegagalan sesudah penggantian (rename atau
    // verifikasi baca-balik) memulihkan isi lama, bukan meninggalkan berkas
    // baru yang belum terverifikasi.
    let punya_lama = path.is_file();
    let bak_path = next_backup_path(path)?;
    if punya_lama {
        // Cadangan tanpa memindahkan berkas asal: hardlink O(1) (isi lama tetap
        // hidup setelah target diganti); bila filesystem tak mendukung, salin.
        // Dengan begitu target tidak pernah hilang walau proses mati di tengah.
        if fs::hard_link(path, &bak_path).is_err() {
            if let Err(e) = fs::copy(path, &bak_path) {
                let _ = fs::remove_file(&tmp_path);
                return Err(format!("Gagal menyiapkan cadangan berkas lama: {e}"));
            }
        }
    }
    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        if punya_lama {
            let _ = fs::remove_file(&bak_path);
        }
        return Err(format!("Gagal mengganti berkas tujuan secara atomik: {e}"));
    }

    // Baca kembali dan verifikasi hash sebelum menyatakan tersimpan.
    let verifikasi = (|| -> Result<(), String> {
        #[cfg(test)]
        if fault::readback_corrupt() {
            fs::write(path, b"korup-uji-baca-balik").map_err(|e| format!("Uji korup gagal: {e}"))?;
        }
        let readback = fs::read(path)
            .map_err(|e| format!("Verifikasi baca-balik gagal setelah menulis: {e}"))?;
        let rb_hash = sha256_hex(&readback);
        if rb_hash != hash || readback.len() != payload.len() {
            return Err(
                "Verifikasi baca-balik gagal: hash berkas di disk tidak cocok dengan data yang dikirim."
                    .into(),
            );
        }
        Ok(())
    })();
    if let Err(e) = verifikasi {
        let _ = fs::remove_file(path);
        if punya_lama {
            let _ = fs::rename(&bak_path, path);
        }
        return Err(e);
    }
    if punya_lama {
        let _ = fs::remove_file(&bak_path);
    }

    Ok(WriteResult {
        path: path.to_string_lossy().into_owned(),
        bytes: payload.len(),
        sha256: hash,
        saved_at_ms: now_ms(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_dir(tag: &str) -> PathBuf {
        let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("tr-next-n2-{tag}-{}-{seq}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn has_temp_files(dir: &Path) -> bool {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(Result::ok)
            .any(|e| e.file_name().to_string_lossy().contains(".tmp."))
    }

    #[test]
    fn sha256_matches_standard_vector() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn atomic_write_and_readback_succeeds_without_leftover_tmp() {
        let dir = mk_dir("ok");
        let file = dir.join("uji.trnext.json");
        let body = r#"{"schema":6,"project":{"items":[{"id":"1","type":"item","name":"Uji","qty":2.5,"price":120000}]}}"#;
        let expected = sha256_hex(body.as_bytes());
        let w = write_project_file_atomic(&file, body, Some(&expected)).unwrap();
        assert_eq!(w.sha256, expected);
        assert_eq!(w.bytes, body.len());
        assert!(!has_temp_files(&dir));
        let r = read_project_file(&file).unwrap();
        assert_eq!(r.content, body);
        assert_eq!(r.sha256, expected);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_schema_99_and_corrupt_json_preserving_original_n2_t04() {
        let dir = mk_dir("reject");
        let file = dir.join("asal.trnext.json");
        let orig = r#"{"schema":6,"project":{"items":[]}}"#;
        let orig_hash = sha256_hex(orig.as_bytes());
        write_project_file_atomic(&file, orig, None).unwrap();

        let schema99 = r#"{"schema":99,"project":{"items":[]}}"#;
        assert!(write_project_file_atomic(&file, schema99, None).is_err());
        assert!(write_project_file_atomic(&file, "{rusak", None).is_err());
        assert!(write_project_file_atomic(&file, orig, Some("0000")).is_err());

        let after_hash = sha256_hex(&fs::read(&file).unwrap());
        assert_eq!(orig_hash, after_hash);
        assert!(!has_temp_files(&dir));

        let bad_file = dir.join("bad99.trnext.json");
        fs::write(&bad_file, schema99).unwrap();
        assert!(read_project_file(&bad_file).is_err());

        let corrupt_file = dir.join("corrupt.trnext.json");
        fs::write(&corrupt_file, "{not-json").unwrap();
        assert!(read_project_file(&corrupt_file).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn snapshot_draf_dan_jejak_harga_lolos_verbatim_p04() {
        // Kompatibilitas snapshot terbatas (P0.4/api-3): berkas skema 6 dengan
        // snapshotProyek belum lengkap (hash kosong = draf), priceTraces,
        // revision, priceOv, customResources/customAhsp wajib lolos tulis/baca
        // UTUH byte-per-byte — storage tidak memotong atau menulis ulang isi.
        // Blokir final adalah gerbang ekspor, bukan gerbang simpan draf.
        let dir = mk_dir("snapshot-draf");
        let file = dir.join("draf.trnext.json");
        let body = r#"{"schema":6,"project":{"id":"P-UJI","revision":3,"items":[{"id":"i1","type":"item","name":"Uji","qty":1,"price":5000}],"priceOv":{"T01":5000},"snapshotProyek":{"datasetId":"SYNTH","versiDatasetDipin":"TEST-1","priceBookId":"SYNTH","faktorSaatPin":1,"schemaVersion":"1","hargaEfektif":[{"resourceId":"T01","hargaEfektif":5000}],"dikunciPada":"","hashSnapshot":""},"priceTraces":[{"resourceId":"T01","catalogVersion":"TEST-1","unit":"kg","effectiveBefore":null,"effectiveAfter":5000,"origin":"catalog","replacedOrigin":null,"reason":"uji","decidedAt":"2026-12-17T00:00:00Z","rowIds":["i1"]}],"customResources":[],"customAhsp":[]}}"#;
        let hash = sha256_hex(body.as_bytes());
        let w = write_project_file_atomic(&file, body, Some(&hash)).unwrap();
        assert_eq!(w.sha256, hash);
        let r = read_project_file(&file).unwrap();
        assert_eq!(r.content, body, "isi berkas tidak boleh ditulis ulang");
        assert!(!has_temp_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sparse_file_melebihi_64mib_ditolak_tanpa_dibaca_p04() {
        // Batas proyek 64 MiB ditegakkan dari metadata sebelum baca penuh:
        // berkas lebih besar ditolak, tidak pernah dipotong diam-diam.
        let dir = mk_dir("sparse");
        let file = dir.join("besar.trnext.json");
        {
            let f = fs::OpenOptions::new().write(true).create(true).open(&file).unwrap();
            f.set_len(MAX_PROJECT_BYTES as u64 + 1).unwrap();
        }
        let e = read_project_file(&file).unwrap_err();
        assert!(e.contains("melebihi batas maksimum"), "{e}");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn tulis_melebihi_64mib_ditolak_asal_utuh_p04() {
        let dir = mk_dir("tulis-besar");
        let file = dir.join("asal.trnext.json");
        let orig = r#"{"schema":6,"project":{"items":[]}}"#;
        let orig_hash = sha256_hex(orig.as_bytes());
        write_project_file_atomic(&file, orig, None).unwrap();
        // Payload 64 MiB+ berisi item raksasa: ditolak di validasi ukuran,
        // berkas asal tidak tersentuh dan tidak ada temp tertinggal.
        let big = format!(
            "{{\"schema\":6,\"project\":{{\"items\":[{{\"id\":\"{}\"}}]}}}}",
            "x".repeat(MAX_PROJECT_BYTES)
        );
        let e = write_project_file_atomic(&file, &big, None).unwrap_err();
        assert!(e.contains("melebihi batas maksimum"), "{e}");
        assert_eq!(sha256_hex(&fs::read(&file).unwrap()), orig_hash);
        assert!(!has_temp_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_missing_parent_directory() {
        let dir = mk_dir("noparent");
        let missing = dir.join("tidak-ada").join("uji.trnext.json");
        let body = r#"{"schema":6,"project":{"items":[]}}"#;
        assert!(write_project_file_atomic(&missing, body, None).is_err());
        assert!(!missing.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn gagal_tulis_induk_berkas_asal_utuh_e4() {
        // E4: induk tujuan adalah berkas biasa (bukan direktori) -> tulis
        // gagal beralasan, berkas penghalang tidak berubah, tak ada temp.
        let dir = mk_dir("induk-berkas");
        let penghalang = dir.join("penghalang");
        fs::write(&penghalang, "jangan berubah").unwrap();
        let target = penghalang.join("proyek.trnext.json");
        let body = r#"{"schema":6,"project":{"items":[]}}"#;
        let e = write_project_file_atomic(&target, body, None).unwrap_err();
        assert!(e.contains("Folder tujuan"), "{e}");
        assert_eq!(fs::read_to_string(&penghalang).unwrap(), "jangan berubah");
        assert!(!has_temp_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn korup_dibaca_ditolak_tulis_asal_utuh_e4() {
        // E4 korup: berkas proyek rusak (JSON troncated) ditolak saat baca,
        // dan upaya tulis balik atasnya dengan hash salah tak menimpanya.
        let dir = mk_dir("korup-e4");
        let file = dir.join("korup.trnext.json");
        fs::write(&file, "{\"schema\":6,\"project\":{\"items\":[{\"id\":\"i1\"}").unwrap();
        assert!(read_project_file(&file).is_err());
        let sebelum = fs::read(&file).unwrap();
        let body = r#"{"schema":6,"project":{"items":[]}}"#;
        assert!(write_project_file_atomic(&file, body, Some("0000")).is_err());
        assert_eq!(fs::read(&file).unwrap(), sebelum);
        assert!(!has_temp_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    fn has_backup_files(dir: &Path) -> bool {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(Result::ok)
            .any(|e| e.file_name().to_string_lossy().contains(".bak."))
    }

    #[test]
    fn ruang_penuh_tiruan_asal_utuh_tanpa_temp_j() {
        // J4: ruang terbatas disimulasikan lewat kait tes (cfg(test)):
        // sebagian payload tertulis lalu gagal. Berkas asal wajib utuh dan
        // tidak boleh ada berkas sementara/backup tertinggal.
        let dir = mk_dir("ruang-penuh");
        let file = dir.join("asal.trnext.json");
        let orig = r#"{"schema":6,"project":{"items":[]}}"#;
        write_project_file_atomic(&file, orig, None).unwrap();
        let orig_hash = sha256_hex(orig.as_bytes());
        let baru = format!(r#"{{"schema":6,"project":{{"items":[{{"id":"{}"}}]}}}}"#, "x".repeat(200));
        fault::set_write_limit(Some(40));
        let e = write_project_file_atomic(&file, &baru, None).unwrap_err();
        fault::set_write_limit(None);
        assert!(e.contains("ruang disk penuh") || e.contains("Gagal menulis"), "{e}");
        assert_eq!(sha256_hex(&fs::read(&file).unwrap()), orig_hash, "berkas asal harus utuh");
        assert!(!has_temp_files(&dir), "temp tertinggal");
        assert!(!has_backup_files(&dir), "backup tertinggal");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn verifikasi_baca_balik_gagal_memulihkan_asal_j() {
        // J4 rollback: bila verifikasi sesudah penggantian gagal, berkas asal
        // harus dipulihkan (bukan hilang karena sudah ditimpa).
        let dir = mk_dir("baca-balik");
        let file = dir.join("asal.trnext.json");
        let orig = r#"{"schema":6,"project":{"items":[]}}"#;
        write_project_file_atomic(&file, orig, None).unwrap();
        let orig_hash = sha256_hex(orig.as_bytes());
        let baru = r#"{"schema":6,"project":{"items":[{"id":"baru"}]}}"#;
        fault::set_readback_corrupt(true);
        let e = write_project_file_atomic(&file, baru, None).unwrap_err();
        fault::set_readback_corrupt(false);
        assert!(e.contains("Verifikasi baca-balik"), "{e}");
        assert_eq!(fs::read_to_string(&file).unwrap(), orig, "asal harus dipulihkan");
        assert_eq!(sha256_hex(&fs::read(&file).unwrap()), orig_hash);
        assert!(!has_temp_files(&dir), "temp tertinggal");
        assert!(!has_backup_files(&dir), "backup tertinggal");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(windows)]
    #[test]
    fn berkas_tujuan_terkunci_gagal_tanpa_kehilangan_j() {
        // J4 gagal tulis: berkas tujuan dibuka proses lain tanpa izin hapus
        // (Windows) -> penggantian ditolak, isi asal tetap utuh.
        use std::os::windows::fs::OpenOptionsExt;
        let dir = mk_dir("terkunci");
        let file = dir.join("asal.trnext.json");
        let orig = r#"{"schema":6,"project":{"items":[]}}"#;
        write_project_file_atomic(&file, orig, None).unwrap();
        let kunci = fs::OpenOptions::new().read(true).share_mode(0).open(&file).unwrap();
        let baru = r#"{"schema":6,"project":{"items":[{"id":"baru"}]}}"#;
        let e = write_project_file_atomic(&file, baru, None).unwrap_err();
        drop(kunci);
        assert!(
            e.contains("cadangan") || e.contains("mengamankan") || e.contains("mengganti"),
            "{e}"
        );
        assert_eq!(fs::read_to_string(&file).unwrap(), orig, "asal harus utuh");
        assert!(!has_temp_files(&dir), "temp tertinggal");
        assert!(!has_backup_files(&dir), "backup tertinggal");
        let _ = fs::remove_dir_all(&dir);
    }

    // ---------- Multi-RAB (skema 7) & data volume (skema 8) ----------

    /// Payload multi representatif: sheet aktif + nonaktif, n volume negatif,
    /// formula, presisi tinggi, HSD/price book, snapshot, priceOv, markup, proteksi.
    fn multi_payload() -> String {
        r#"{"app":"Titik Rancang Estimator NEXT","schema":7,"exportedAt":"2026-12-19T00:00:00.000Z","project":{"id":"P-MULTI","revision":4,"info":{"schema":7,"name":"Gedung Gedung Simulasi A","lokasi":"Lampung Selatan","tahun":2026,"pemilik":"Uji","sumberHarga":"HSD Lampung 2026","acuan":"AHSP uji","overhead":5,"profit":10,"ppn":11,"durasi":28,"minggu":14,"luas":1080,"lantai":3,"priceBookId":"LAMPUNG-2026","rounding":1000},"items":[{"id":"A-1","level":0,"type":"item","name":"Pekerjaan aktif","unit":"m³","qty":2.5,"price":1293.991,"priceExpr":"=2*646.9955","vol":[{"id":"v1","ket":"Dikurangi pintu","kind":"n","n":-6,"p":0.9,"l":2.1}]}],"notes":{"A-1":"catatan"},"sched":{},"prog":{},"act":{},"hasModel":false,"priceOv":{"T01":1234.567},"snapshotProyek":{"datasetId":"HSD-SYN","versiDatasetDipin":"2026-12","priceBookId":"LAMPUNG-2026","faktorSaatPin":1.13,"schemaVersion":"1","hargaEfektif":[{"resourceId":"T01","datasetId":"HSD-SYN","versiDataset":"2026-12","satuan":"kg","hargaDasarSaatPin":1000,"faktorSaatPin":1.13,"hargaEfektif":1130,"statusVerifikasiSaatPin":"terverifikasi"}],"dikunciPada":"2026-12-19","hashSnapshot":"hsd-uji"},"multiRab":{"version":1,"activeId":"MN-1","nodes":[{"id":"MN-1","parentId":null,"kind":"rab","name":"RAB Aktif"},{"id":"L1","parentId":null,"kind":"lokasi","name":"Lampung Selatan","area":"3604"},{"id":"G1","parentId":"L1","kind":"gedung","name":"Gedung Simulasi A"},{"id":"R2","parentId":"G1","kind":"rab","name":"Struktur"}],"sheets":{"R2":{"id":"P-MULTI","info":{"schema":7,"name":"Gedung Gedung Simulasi A","lokasi":"Lampung Selatan","overhead":5,"profit":10,"ppn":11,"priceBookId":"LAMPUNG-2026"},"items":[{"id":"B-1","level":0,"type":"item","name":"Beton","unit":"m³","qty":0.30000000000000004,"price":987654.321,"vol":[{"id":"v2","ket":"Dikurangi bukaan","kind":"n","n":-1,"p":1.8,"l":1.5}]}],"notes":{},"sched":{},"prog":{},"act":{},"hasModel":false,"locked":true}}}}}"#
            .to_string()
    }

    #[test]
    fn multi_schema_7_roundtrip_verbatim_menjaga_sheet_presisi_formula() {
        let dir = mk_dir("multi-ok");
        let file = dir.join("multi.trnext.json");
        let body = multi_payload();
        let hash = sha256_hex(body.as_bytes());
        let w = write_project_file_atomic(&file, &body, Some(&hash)).unwrap();
        assert_eq!(w.sha256, hash);
        assert_eq!(w.bytes, body.len());
        let r = read_project_file(&file).unwrap();
        assert_eq!(r.content, body, "payload multi harus lolos verbatim (tanpa normalisasi)");
        assert_eq!(r.sha256, hash);
        assert!(r.content.contains("\"n\":-6"));
        assert!(r.content.contains("\"n\":-1"));
        assert!(r.content.contains("1293.991"));
        assert!(r.content.contains("0.30000000000000004"));
        assert!(r.content.contains("\"priceExpr\":\"=2*646.9955\""));
        assert!(r.content.contains("\"sheets\""));
        assert!(r.content.contains("\"multiRab\""));
        assert!(r.content.contains("LAMPUNG-2026"));
        assert!(!has_temp_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    /// Satu tabel volume bentuk P1. Storage memperlakukan isi proyek sebagai
    /// opak; validasi bentuk tabel penuh milik lapisan TS.
    fn volume_table_json() -> Value {
        serde_json::json!([{
            "id":"VT-1","name":"Dinding","schema":1,
            "columns":[
                {"id":"C-P","name":"Panjang","type":"number","unit":"m","dec":2},
                {"id":"C-ISI","name":"Isi","type":"formula","role":"output"}
            ],
            "rows":[{"id":"R-1","cells":{"C-P":{"raw":"2,5","value":2.5},"C-ISI":{"raw":"=2,5*2","value":5}}}],
            "outputColumnId":"C-ISI"
        }])
    }

    /// Skema 8 tunggal (tanpa Multi-RAB) dengan tabel volume.
    fn single_volume_payload() -> String {
        serde_json::json!({
            "app":"Titik Rancang Estimator NEXT","schema":8,
            "exportedAt":"2026-12-19T00:00:00.000Z",
            "project":{
                "id":"P-VOL","revision":2,
                "info":{"schema":8,"name":"Gedung Volume","overhead":5,"profit":10,"ppn":11},
                "items":[{"id":"A-1","level":0,"type":"item","name":"Dinding","unit":"m2","qty":12.5,
                          "volTables":volume_table_json(),"activeVolTableId":"VT-1"}],
                "notes":{},"sched":{},"prog":{},"act":{},"hasModel":false
            }
        })
        .to_string()
    }

    /// Skema 8 Multi-RAB dengan tabel volume pada sheet aktif dan nonaktif.
    fn multi_volume_payload() -> String {
        let mut v: Value = serde_json::from_str(&multi_payload()).unwrap();
        v["schema"] = serde_json::json!(8);
        v["project"]["info"]["schema"] = serde_json::json!(8);
        v["project"]["items"][0]["volTables"] = volume_table_json();
        v["project"]["multiRab"]["sheets"]["R2"]["info"]["schema"] = serde_json::json!(8);
        v["project"]["multiRab"]["sheets"]["R2"]["items"][0]["volTables"] = volume_table_json();
        v.to_string()
    }

    #[test]
    fn gerbang_skema_6_7_8_diterima_masa_depan_dan_campuran_ditolak() {
        // Skema 6 = proyek tunggal lama.
        assert!(validate_json_envelope(r#"{"schema":6,"project":{"items":[]}}"#).is_ok());
        // Skema 7 = Multi-RAB; amplop multi wajib sah.
        assert!(validate_json_envelope(&multi_payload()).is_ok());
        // Skema 8 = data volume P: tunggal (tanpa multiRab) DITERIMA.
        assert!(validate_json_envelope(&single_volume_payload()).is_ok());
        // Skema 8 dengan Multi-RAB + tabel volume juga diterima.
        assert!(validate_json_envelope(&multi_volume_payload()).is_ok());
        // Skema masa depan (MAX_SCHEMA + 1) tetap ditolak.
        let e = validate_json_envelope(&format!(
            r#"{{"schema":{},"project":{{"items":[]}}}}"#,
            MAX_SCHEMA + 1
        ))
        .unwrap_err();
        assert!(e.contains("lebih baru"), "{e}");
        // Skema 7 tanpa multi = ditolak (bukan dibuka sebagai tunggal).
        let e = validate_json_envelope(r#"{"schema":7,"project":{"items":[]}}"#).unwrap_err();
        assert!(e.contains("multiRab"), "{e}");
        // Data multi pada skema lama = ditolak (cegah downgrade diam-diam).
        let e = validate_json_envelope(
            r#"{"schema":6,"project":{"items":[],"multiRab":{"version":1,"activeId":"A","nodes":[],"sheets":{}}}}"#,
        )
        .unwrap_err();
        assert!(e.contains("multiRab") && e.contains("7") && e.contains("8"), "{e}");
        // multiRab tanpa nomor skema juga ditolak.
        let e = validate_json_envelope(
            r#"{"project":{"items":[],"multiRab":{"version":1,"activeId":"A","nodes":[],"sheets":{}}}}"#,
        )
        .unwrap_err();
        assert!(e.contains("multiRab"), "{e}");
        // Skema 8 dengan amplop multi rusak tetap ditolak (tidak dilonggarkan).
        let mut rusak: Value = serde_json::from_str(&multi_volume_payload()).unwrap();
        rusak["project"]["multiRab"]["activeId"] = serde_json::json!("");
        let e = validate_json_envelope(&rusak.to_string()).unwrap_err();
        assert!(e.contains("activeId"), "{e}");
        // multiRab bukan objek pada skema 8 ditolak.
        let e = validate_json_envelope(r#"{"schema":8,"project":{"items":[],"multiRab":"x"}}"#)
            .unwrap_err();
        assert!(e.contains("multiRab"), "{e}");
        // Skema tidak sah: teks, boolean, negatif, pecahan.
        for bad in [
            r#"{"schema":"8","project":{"items":[]}}"#,
            r#"{"schema":true,"project":{"items":[]}}"#,
            r#"{"schema":-1,"project":{"items":[]}}"#,
            r#"{"schema":7.5,"project":{"items":[]}}"#,
        ] {
            let e = validate_json_envelope(bad).unwrap_err();
            assert!(e.contains("tidak valid"), "{bad}: {e}");
        }
        // null diabaikan seperti `??` di TS: schema proyek di bawahnya diperiksa.
        let e = validate_json_envelope(r#"{"schema":null,"project":{"schema":9,"items":[]}}"#)
            .unwrap_err();
        assert!(e.contains("lebih baru"), "{e}");
        // Konten rusak / tidak lengkap ditolak.
        assert!(validate_json_envelope("{bukan json").unwrap_err().contains("JSON"));
        assert!(validate_json_envelope(r#"{"schema":8,"project":{"id":"P"}}"#)
            .unwrap_err()
            .contains("items"));
    }

    #[test]
    fn konstanta_skema_sama_dengan_kontrak_ts() {
        // Nilai ini WAJIB sama dengan VOLUME_SCHEMA dan MULTI_SCHEMA di
        // app/next/src/domain/volumeP1.ts dan multiO.ts; tes lintas bahasa
        // (app/next/tests/schema-matrix.test.ts) memeriksa sumber keduanya.
        assert_eq!(MAX_SCHEMA, 8, "MAX_SCHEMA harus sama dengan VOLUME_SCHEMA TS");
        assert_eq!(MULTI_SCHEMA, 7, "MULTI_SCHEMA harus sama dengan MULTI_SCHEMA TS");
    }

    #[test]
    fn matriks_kontrak_skema_sama_dengan_ts() {
        // Satu sumber matriks dipakai tes TS (app/next/tests/schema-matrix.test.ts)
        // dan tes Rust ini, supaya kedua validator tidak menyimpang diam-diam.
        let raw = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../next/tests/schema-matrix.json"
        ));
        let m: Value = serde_json::from_str(raw).unwrap();
        assert_eq!(MAX_SCHEMA, m["maxSchema"].as_u64().unwrap());
        assert_eq!(MULTI_SCHEMA, m["multiSchema"].as_u64().unwrap());
        for kase in m["cases"].as_array().unwrap() {
            let nama = kase["name"].as_str().unwrap();
            let hasil = match kase.get("raw") {
                Some(Value::String(s)) => validate_json_envelope(s),
                _ => validate_json_envelope(&kase["payload"].to_string()),
            };
            match kase["expect"].as_str().unwrap() {
                "accept" => assert!(hasil.is_ok(), "kasus {nama} harus diterima: {hasil:?}"),
                "reject" => assert!(hasil.is_err(), "kasus {nama} harus ditolak"),
                lain => panic!("expect tidak dikenal: {lain}"),
            }
        }
    }

    #[test]
    fn skema_8_volume_roundtrip_verbatim() {
        let dir = mk_dir("volume-8");
        let file = dir.join("volume.trnext.json");
        for body in [single_volume_payload(), multi_volume_payload()] {
            let hash = sha256_hex(body.as_bytes());
            let w = write_project_file_atomic(&file, &body, Some(&hash)).unwrap();
            assert_eq!(w.sha256, hash);
            let r = read_project_file(&file).unwrap();
            assert_eq!(r.content, body, "payload skema 8 harus lolos verbatim");
            assert!(r.content.contains("\"volTables\""));
        }
        assert!(!has_temp_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn amplop_multi_rusak_ditolak_utuh() {
        let ubah = |f: &dyn Fn(&mut Value)| {
            let mut v: Value = serde_json::from_str(&multi_payload()).unwrap();
            f(&mut v);
            v.to_string()
        };
        let kasus: Vec<(&str, Box<dyn Fn(&mut Value)>, &str)> = vec![
            ("version", Box::new(|v: &mut Value| v["project"]["multiRab"]["version"] = serde_json::json!(2)), "version"),
            ("activeId", Box::new(|v: &mut Value| v["project"]["multiRab"]["activeId"] = serde_json::json!("")), "activeId"),
            ("nodes", Box::new(|v: &mut Value| v["project"]["multiRab"]["nodes"] = serde_json::json!({})), "nodes"),
            ("sheets", Box::new(|v: &mut Value| v["project"]["multiRab"]["sheets"] = serde_json::json!([])), "sheets"),
            ("aktif ganda", Box::new(|v: &mut Value| v["project"]["multiRab"]["sheets"]["MN-1"] = serde_json::json!({"items":[]})), "aktif"),
            ("sheet bukan objek", Box::new(|v: &mut Value| v["project"]["multiRab"]["sheets"]["R2"] = serde_json::json!("x")), "R2"),
            ("sheet tanpa items", Box::new(|v: &mut Value| v["project"]["multiRab"]["sheets"]["R2"] = serde_json::json!({"id":"P-MULTI"})), "items"),
            ("bersarang", Box::new(|v: &mut Value| v["project"]["multiRab"]["sheets"]["R2"]["multiRab"] = serde_json::json!({"version":1})), "bersarang"),
        ];
        for (nama, f, pola) in kasus {
            let e = validate_json_envelope(&ubah(&*f)).unwrap_err();
            assert!(e.contains(pola), "kasus {nama}: {e}");
        }
    }

    #[test]
    fn multi_gagal_tulis_dan_baca_balik_korup_asal_utuh() {
        let dir = mk_dir("multi-gagal");
        let file = dir.join("multi.trnext.json");
        let orig = r#"{"schema":6,"project":{"items":[]}}"#;
        write_project_file_atomic(&file, orig, None).unwrap();
        let orig_hash = sha256_hex(orig.as_bytes());
        let body = multi_payload();

        fault::set_write_limit(Some(64));
        let e = write_project_file_atomic(&file, &body, None).unwrap_err();
        fault::set_write_limit(None);
        assert!(e.contains("Gagal menulis") || e.contains("ruang disk"), "{e}");
        assert_eq!(sha256_hex(&fs::read(&file).unwrap()), orig_hash, "asal harus utuh");
        assert!(!has_temp_files(&dir));
        assert!(!has_backup_files(&dir));

        fault::set_readback_corrupt(true);
        let e = write_project_file_atomic(&file, &body, None).unwrap_err();
        fault::set_readback_corrupt(false);
        assert!(e.contains("Verifikasi baca-balik"), "{e}");
        assert_eq!(fs::read_to_string(&file).unwrap(), orig, "asal harus dipulihkan");
        assert_eq!(sha256_hex(&fs::read(&file).unwrap()), orig_hash);
        assert!(!has_temp_files(&dir));
        assert!(!has_backup_files(&dir));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn multi_berkas_rusak_ditolak_saat_baca() {
        let dir = mk_dir("multi-rusak");
        let file = dir.join("rusak.trnext.json");
        // Sheet aktif disimpan ganda -> amplop multi tidak sah.
        fs::write(
            &file,
            r#"{"schema":7,"project":{"items":[],"multiRab":{"version":1,"activeId":"A","nodes":[],"sheets":{"A":{"items":[]}}}}}"#,
        )
        .unwrap();
        assert!(read_project_file(&file).is_err());
        // JSON terpotong.
        fs::write(&file, r#"{"schema":7,"project":{"items":[],"multiRab":{"version":1"#).unwrap();
        assert!(read_project_file(&file).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
