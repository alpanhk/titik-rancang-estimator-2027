//! `next_migrate_copy` dasar L21 — salin proyek Next JSON ke berkas BARU
//! disertai loss-report kontrak L03 (N4 dasar, Batas A/C: salinan JSON).
//!
//! Jaminan dasar lot ini: sumber tidak pernah ditulis (hash SHA-256
//! sebelum/sesudah dibuktikan sama), tujuan tidak pernah menimpa berkas
//! lama (`create_new`), dan bidang yang tak berpadanan disebut eksplisit
//! pada `lossReport[]`/`warnings[]` — tidak ada bidang hilang diam-diam.
//! Penulisan `.tre3` sesungguhnya adalah gate L21 lanjutan
//! (WAIT_EXTERNAL di laporan lot): bentuk R17 persisnya harus dibuktikan
//! terhadap mesin kanonis sebelum arah `next-to-tre3` diklaim.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub mod tre3;

pub struct MigrateOutcome {
    pub dest_path: String,
    pub source_sha256: String,
    pub source_sha256_after: String,
    pub source_unchanged: bool,
    pub loss_report: Value,
}

// ---------- SHA-256 (implementasi mandiri, tanpa dependensi eksternal) ----------
// Konstanta diturunkan matematis (H: pecahan sqrt 8 prima pertama; K: pecahan
// cbrt 64 prima pertama, diskalakan 2^32) dengan akar integer u128, agar tidak
// bergantung pada ketikan tabel konstanta dari ingatan.
fn first_primes_64() -> Vec<u32> {
    let mut primes: Vec<u32> = Vec::new();
    let mut n = 2u32;
    while primes.len() < 64 {
        if primes.iter().all(|&p| n % p != 0) { primes.push(n); }
        n += 1;
    }
    primes
}
fn isqrt_u128(n: u128) -> u128 {
    let (mut lo, mut hi) = (0u128, 1u128 << 37); // hi^2 > n untuk n < 2^73
    while lo + 1 < hi {
        let mid = (lo + hi) / 2;
        if mid * mid <= n { lo = mid; } else { hi = mid; }
    }
    lo
}
fn icbrt_u128(n: u128) -> u128 {
    let (mut lo, mut hi) = (0u128, 1u128 << 36); // hi^3 > n untuk n < 2^105
    while lo + 1 < hi {
        let mid = (lo + hi) / 2;
        if mid * mid * mid <= n { lo = mid; } else { hi = mid; }
    }
    lo
}
fn sha256_constants() -> ([u32; 8], [u32; 64]) {
    let primes = first_primes_64();
    let mut h = [0u32; 8];
    let mut k = [0u32; 64];
    for (i, &p) in primes.iter().enumerate() {
        let p = p as u128;
        if i < 8 { h[i] = isqrt_u128(p << 64) as u32; }
        k[i] = icbrt_u128(p << 96) as u32;
    }
    (h, k)
}

pub fn sha256_hex(data: &[u8]) -> String {
    let (mut h, k) = sha256_constants();
    let bitlen = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bitlen.to_be_bytes());
    for block in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[i * 4], block[i * 4 + 1], block[i * 4 + 2], block[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(k[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g; g = f; f = e; e = d.wrapping_add(t1);
            d = c; c = b; b = a; a = t1.wrapping_add(t2);
        }
        for (v, x) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) { *v = v.wrapping_add(x); }
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}

// ---------- waktu RFC3339 dasar dari SystemTime ----------
fn now_rfc3339() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let days = secs.div_euclid(86_400);
    let tod = secs.rem_euclid(86_400);
    // civil_from_days (Howard Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", tod / 3600, (tod % 3600) / 60, tod % 60)
}

fn contains_word(s: &str, word: &str) -> bool {
    s.match_indices(word).any(|(i, _)| {
        let sebelum = s[..i].chars().last();
        let sesudah = s[i + word.len()..].chars().next();
        let batas = |c: Option<char>| c.is_none_or(|x| !(x.is_alphanumeric() || x == '_'));
        batas(sebelum) && batas(sesudah)
    })
}

const VALID_VOL_KINDS: [&str; 9] = ["n", "p", "pl", "plt", "trap", "keliling", "sisi2", "balok3", "faktor"];

struct LossAcc {
    field_path: String,
    reason_code: &'static str,
    reason: String,
    impact: &'static str,
    affected: Vec<String>,
}

fn add_loss(acc: &mut Vec<LossAcc>, path: &str, code: &'static str, impact: &'static str,
            reason: String, ids: &[String]) {
    if let Some(e) = acc.iter_mut().find(|e| e.field_path == path && e.reason_code == code) {
        for id in ids { if !e.affected.contains(id) { e.affected.push(id.clone()); } }
        return;
    }
    acc.push(LossAcc { field_path: path.into(), reason_code: code, reason, impact, affected: ids.to_vec() });
}

/// Batas ukuran sumber (samakan gerbang `n2storage` 64 MiB di shell): sumber
/// lebih besar ditolak sebelum dibaca penuh, bukan dipotong diam-diam.
pub const MAX_SOURCE_BYTES: u64 = 64 * 1024 * 1024;

fn read_source_bounded(source: &Path, batal: &str) -> Result<Vec<u8>, String> {
    let meta = std::fs::metadata(source).map_err(|e| format!("Gagal membaca sumber: {e}"))?;
    if !meta.is_file() {
        return Err("Sumber bukan berkas biasa.".into());
    }
    if meta.len() > MAX_SOURCE_BYTES {
        return Err(format!(
            "Ukuran berkas sumber melebihi batas maksimum ({MAX_SOURCE_BYTES} byte); {batal}."
        ));
    }
    std::fs::read(source).map_err(|e| format!("Gagal membaca sumber: {e}"))
}

/// Salin `source` (Next JSON) ke berkas baru `<nama>-COPY.json` di `dest_dir`.
pub fn migrate_copy(source: &Path, dest_dir: &Path) -> Result<MigrateOutcome, String> {
    let bytes = read_source_bounded(source, "salinan batal")?;
    let sha_before = sha256_hex(&bytes);
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Sumber bukan JSON valid, salinan batal: {e}"))?;
    let Some(root_obj) = value.as_object() else {
        return Err("Sumber harus objek JSON proyek.".into());
    };
    // Berkas proyek .trnext.json resmi TS adalah amplop {schema, project:{...}};
    // prescan membuka `project` bila ada (seperti konverter TS), salinan tetap verbatim.
    let obj = root_obj.get("project").and_then(Value::as_object).unwrap_or(root_obj);

    // ---- prescan loss/warnings (sebelum decode apa pun yang membuang bidang) ----
    let mut losses: Vec<LossAcc> = Vec::new();
    let mut warnings: Vec<Value> = Vec::new();
    let mut warn_n = 0usize;
    let push_warn = |warnings: &mut Vec<Value>, warn_n: &mut usize, code: &str,
                         path: &str, item: Option<&str>, msg: String, before: Option<String>, after: Option<String>| {
        *warn_n += 1;
        let mut w = json!({"id": format!("WARN-{warn_n}"), "code": code, "fieldPath": path,
                           "itemId": item, "message": msg});
        if let Some(b) = before { w["before"] = json!(b); }
        if let Some(a) = after { w["after"] = json!(a); }
        warnings.push(w);
    };

    if obj.contains_key("commercial") {
        add_loss(&mut losses, "commercial", "OUT_OF_SCOPE_N6", "blocking",
            "Register komersial (opname/aktual/termin) wilayah N6; salinan dasar tidak memetakannya.".into(), &[]);
    }
    if obj.contains_key("schedule") {
        add_loss(&mut losses, "schedule", "OUT_OF_SCOPE_N6", "blocking",
            "Dependensi CPM penuh wilayah N6; salinan dasar tidak memetakannya.".into(), &[]);
    }
    if obj.contains_key("bim") {
        add_loss(&mut losses, "bim", "GEOMETRY_NOT_STORED", "numeric-claim-excluded",
            "Geometri/snapshot BIM tidak disimpan pada salinan dasar; kuantitas saja yang terbawa.".into(), &[]);
    }
    if obj.contains_key("bbs") {
        add_loss(&mut losses, "bbs", "NO_COUNTERPART", "numeric-claim-excluded",
            "BBS belum terbukti muat utuh pada padanan dasar ini.".into(), &[]);
    }
    let envelope: Vec<&str> = ["app", "exportedAt", "generator", "note"].into_iter()
        .filter(|k| obj.contains_key(*k) || root_obj.contains_key(*k)).collect();
    if !envelope.is_empty() {
        add_loss(&mut losses, "(envelope)", "IMPORT_DROPPED_FIELD", "none",
            format!("Metadata amplop ekspor hilang pada impor resmi: {}.", envelope.join(", ")), &[]);
    }
    if obj.get("priceOv").and_then(Value::as_object).is_some_and(|m| !m.is_empty()) {
        push_warn(&mut warnings, &mut warn_n, "PRICE_OV_PROVENANCE", "priceOv", None,
            "Override harga proyek kehilangan asal-usulnya bila diratakan ke harga efektif.".into(),
            Some("priceOv per sumber daya".into()), Some("harga efektif (asal override hilang)".into()));
    }
    if obj.contains_key("customAhsp") {
        push_warn(&mut warnings, &mut warn_n, "DIVISOR_MADE_EXPLICIT", "customAhsp", None,
            "Komponen Next tanpa divisor dinyatakan eksplisit divisor=1 pada konversi.".into(), None, None);
    }

    let items = obj.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut vol_valid_ids: Vec<String> = Vec::new();
    let mut vol_invalid_ids: Vec<String> = Vec::new();
    for it in &items {
        let id = it.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if let Some(name) = it.get("name").and_then(Value::as_str) {
            if contains_word(name, "NONPPN") {
                push_warn(&mut warnings, &mut warn_n, "TOKEN_NONPPN_RELOCATED", "items[].name",
                    Some(&id),
                    "Token NONPPN pada uraian wajib berpindah menjadi [NONPPN] pada source padanan R17 (K2), bukan dipindah diam-diam.".into(),
                    Some(format!("token NONPPN di name item {id}")),
                    Some("[NONPPN] di source (gate padanan .tre3)".into()));
            }
        }
        if let Some(vol) = it.get("vol").and_then(Value::as_array) {
            for row in vol {
                let kind = row.get("kind").and_then(Value::as_str).unwrap_or("");
                if VALID_VOL_KINDS.contains(&kind) {
                    if !vol_valid_ids.contains(&id) { vol_valid_ids.push(id.clone()); }
                } else if !vol_invalid_ids.contains(&id) {
                    vol_invalid_ids.push(id.clone());
                }
            }
        }
    }
    if !vol_valid_ids.is_empty() {
        add_loss(&mut losses, "items[].vol[].kind", "ROUNDTRIP_FORMULA_LOST", "warning-only",
            "Jenis rumus volume menjadi nilai + teks asal; rumus per jenis tidak pulih sebagai rumus.".into(),
            &vol_valid_ids);
    }
    if !vol_invalid_ids.is_empty() {
        add_loss(&mut losses, "items[].vol[].kind", "IMPORT_DROPPED_FIELD", "numeric-claim-excluded",
            "Baris vol ber-kind tak sah dibuang impor resmi saat ini; wajib tercatat sebelum decode.".into(),
            &vol_invalid_ids);
    }

    let loss_json: Vec<Value> = losses.iter().enumerate().map(|(i, e)| json!({
        "id": format!("LOSS-{}", i + 1),
        "fieldPath": e.field_path, "origin": "next", "reasonCode": e.reason_code,
        "reason": e.reason, "affectedItemIds": e.affected,
        "affectedCount": e.affected.len(),
        "preservedAsText": e.reason_code == "ROUNDTRIP_FORMULA_LOST",
        "equivalenceImpact": e.impact
    })).collect();
    let blocking = losses.iter().any(|e| e.impact == "blocking");
    let status = if blocking { "PARSIAL" } else { "LENGKAP" };
    let fields_checked = root_obj.len() + items.len();

    // ---- tulis berkas BARU (create_new: tidak pernah menimpa) ----
    std::fs::create_dir_all(dest_dir).map_err(|e| format!("Gagal membuat folder tujuan: {e}"))?;
    let stem = source.file_stem().and_then(|s| s.to_str()).unwrap_or("proyek").to_string();
    let dest: PathBuf = dest_dir.join(format!("{stem}-COPY.json"));
    let mut content = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    content.push('\n');
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&dest)
            .map_err(|e| format!("Tujuan tidak dapat dibuat baru (tidak menimpa): {e}"))?;
        f.write_all(content.as_bytes()).map_err(|e| format!("Gagal menulis salinan: {e}"))?;
    }
    let dest_sha = sha256_hex(&content.into_bytes());
    let after_bytes = std::fs::read(source).map_err(|e| format!("Gagal membaca ulang sumber: {e}"))?;
    let sha_after = sha256_hex(&after_bytes);
    let unchanged = sha_before == sha_after && after_bytes == bytes;

    let file_name = |p: &Path| p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let schema_rev = root_obj.get("schema").or_else(|| obj.get("schema")).map(|v| v.to_string());
    let mut report = json!({
        "schemaVersion": 1,
        "reportId": format!("L21-{stem}-COPY"),
        "generatedAt": now_rfc3339(),
        "direction": "next-to-next-copy",
        "source": {"kind": "next-json", "fileName": file_name(source), "sha256": sha_before,
                   "pathRole": "source-copy", "schemaOrRevision": schema_rev},
        "target": {"kind": "next-json", "fileName": file_name(&dest), "sha256": dest_sha,
                   "pathRole": "target-new-file", "existedBefore": false},
        "status": status,
        "lossReport": loss_json,
        "warnings": warnings,
        "summary": {"fieldsChecked": fields_checked,
                    "mappedCount": fields_checked.saturating_sub(losses.len()),
                    "lossCount": losses.len(), "warningCount": warn_n},
        "rollback": {"triggered": false, "sourceSha256Before": sha_before,
                     "sourceSha256After": sha_after, "sourceUnchanged": unchanged,
                     "partialCopyDisposition": if blocking { "tidak-ada" } else { "tidak-ada" }}
    });
    if blocking {
        report["partialReason"] = json!("Ada entri lossReport berdampak blocking; salinan ditandai PARSIAL dan tidak diklaim setara penuh.");
    }
    Ok(MigrateOutcome {
        dest_path: dest.to_string_lossy().to_string(),
        source_sha256: sha_before,
        source_sha256_after: sha_after,
        source_unchanged: unchanged,
        loss_report: report,
    })
}
