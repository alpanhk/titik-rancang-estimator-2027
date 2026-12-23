//! Kontrak L03 N4 (copy dasar + loss-report) untuk next_migrate_copy L21.
//! Arah dasar ini: next-to-next-copy (Batas A/C). Penulisan .tre3 = gate L21/WAIT_EXTERNAL.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn case_dir(name: &str) -> PathBuf {
    let d = Path::new(env!("CARGO_MANIFEST_DIR")).join("test-tmp").join(name);
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn synthetic_next() -> Value {
    json!({
        "app": "next", "schema": 6, "exportedAt": "2026-01-01T00:00:00Z", "generator": "Next Putaran 6",
        "id": "P-ASAL", "projectId": "P-ASAL",
        "info": {"schema":6,"name":"Proyek salin uji","lokasi":"Sintetis","tahun":2026,"pemilik":"S","overhead":0,"profit":0,"ppn":11,"durasi":1,"minggu":0,"luas":0,"lantai":1,"sumberHarga":"S","acuan":"","priceBookId":""},
        "items": [
            {"id":"i1","level":1,"type":"item","name":"Pekerjaan NONPPN lama","unit":"m2","ahsp":"","price":100000,"qty":1,"vol":[{"id":"v1","ket":"plat","kind":"plt","n":2,"p":3,"l":2,"t":0.5},{"id":"v2","ket":"aneh","kind":"aneh","n":1}]}
        ],
        "priceOv": {"T01": 500000},
        "commercial": {"retentionPct":5,"opname":[{"id":"o1","week":1,"activityId":"i1","pct":50}]},
        "bim": {"source":"simulasi","elements":[{"id":1,"cat":"kolom"}]}
    })
}

#[test]
fn sha256_vektor_abc() {
    assert_eq!(
        next_migrate_copy::sha256_hex(b"abc"),
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
}

#[test]
fn sha256_vektor_kosong() {
    assert_eq!(
        next_migrate_copy::sha256_hex(b""),
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    );
}

#[test]
fn salin_berkas_baru_sumber_tak_berubah() {
    let dir = case_dir("salin");
    let src = dir.join("ProyekAsal.json");
    let text = synthetic_next().to_string();
    std::fs::write(&src, &text).unwrap();
    let before = std::fs::read(&src).unwrap();
    let out = next_migrate_copy::migrate_copy(&src, &dir).expect("salin harus berhasil");
    let after = std::fs::read(&src).unwrap();
    assert_eq!(before, after, "berkas sumber tidak boleh berubah");
    assert!(out.source_unchanged);
    assert_eq!(out.source_sha256, out.source_sha256_after);
    assert_ne!(Path::new(&out.dest_path), src.as_path(), "tujuan harus berkas baru");
    let copied: Value = serde_json::from_str(&std::fs::read_to_string(&out.dest_path).unwrap()).unwrap();
    assert_eq!(copied, synthetic_next(), "isi salinan setara JSON sumber");
}

#[test]
fn salinan_kedua_ditolak_tanpa_timpa() {
    let dir = case_dir("timpa");
    let src = dir.join("ProyekAsal.json");
    std::fs::write(&src, synthetic_next().to_string()).unwrap();
    let first = next_migrate_copy::migrate_copy(&src, &dir).expect("pertama ok");
    let stamped = std::fs::read(&first.dest_path).unwrap();
    assert!(next_migrate_copy::migrate_copy(&src, &dir).is_err(), "kedua wajib ditolak");
    assert_eq!(std::fs::read(&first.dest_path).unwrap(), stamped, "salinan pertama tidak boleh tertimpa");
}

#[test]
fn komersial_memicu_status_parsial() {
    let dir = case_dir("parsial");
    let src = dir.join("ProyekAsal.json");
    std::fs::write(&src, synthetic_next().to_string()).unwrap();
    let out = next_migrate_copy::migrate_copy(&src, &dir).unwrap();
    assert_eq!(out.loss_report["status"], "PARSIAL", "laporan: {}", out.loss_report);
    let losses = out.loss_report["lossReport"].as_array().unwrap();
    assert!(losses.iter().any(|e| e["fieldPath"] == "commercial"), "entri commercial: {losses:?}");
    assert!(losses.iter().any(|e| e["reasonCode"] == "IMPORT_DROPPED_FIELD"), "vol kind aneh: {losses:?}");
    assert!(losses.iter().any(|e| e["reasonCode"] == "ROUNDTRIP_FORMULA_LOST"), "vol kind sah: {losses:?}");
}

#[test]
fn amplop_trnext_prescan_melihat_bidang_di_dalam_project() {
    // Berkas proyek .trnext.json resmi TS = amplop {schema, project:{...}}.
    // Prescan wajib membuka `project` (seperti konverter TS n4JsonConverter),
    // bukan hanya root amplop — commercial/vol di dalam project tidak boleh luput.
    let dir = case_dir("amplop");
    let src = dir.join("ProyekAmplop.json");
    let inner = synthetic_next();
    let wrapped = json!({"schema": 6, "project": inner});
    std::fs::write(&src, wrapped.to_string()).unwrap();
    let out = next_migrate_copy::migrate_copy(&src, &dir).unwrap();
    assert_eq!(out.loss_report["status"], "PARSIAL", "laporan: {}", out.loss_report);
    let losses = out.loss_report["lossReport"].as_array().unwrap();
    assert!(losses.iter().any(|e| e["fieldPath"] == "commercial"), "entri commercial: {losses:?}");
    assert!(losses.iter().any(|e| e["reasonCode"] == "IMPORT_DROPPED_FIELD"), "vol kind aneh: {losses:?}");
    assert!(losses.iter().any(|e| e["reasonCode"] == "ROUNDTRIP_FORMULA_LOST"), "vol kind sah: {losses:?}");
    // Salinan tetap verbatim utuh (amplop tidak dibongkar oleh salin dasar).
    let copied: Value = serde_json::from_str(&std::fs::read_to_string(&out.dest_path).unwrap()).unwrap();
    assert_eq!(copied, wrapped, "isi salinan harus sama persis dengan sumber amplop");
}

#[test]
fn json_rusak_ditolak_tanpa_salinan() {
    let dir = case_dir("rusak");
    let src = dir.join("Rusak.json");
    std::fs::write(&src, "bukan json {").unwrap();
    assert!(next_migrate_copy::migrate_copy(&src, &dir).is_err());
    let names: Vec<String> = std::fs::read_dir(&dir).unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
    assert!(!names.iter().any(|n| n.contains("-COPY")), "tidak boleh ada salinan: {names:?}");
}
