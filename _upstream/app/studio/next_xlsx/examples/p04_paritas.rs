//! Bukti paritas P0.4 (fix-4): fixture kontrak KONTRAK.md dihitung mesin
//! kanonis `next_compute`, diekspor ke workbook XLSX fisik via
//! `next_export_xlsx_value`, lalu dibaca balik (`next_import_xlsx_preview`).
//! Ketiga total wajib sama persis (toleransi Rp0,01).
//!
//! Angka harapan dihitung tangan di komentar, bukan dibaca dari keluaran:
//! - SYN-A: 3 x 4.000 + 0,25 x 80.000 = 32.000/m2; tarif AHSP 10% sekali;
//!   volume 10 -> 352.000. `factorMetadata` 1,13 wajib diabaikan mesin.
//! - Manual SYN-M 5.000 (`priceOv`): 35.000/m2 sesudah tarif -> 385.000.
//! - Desimal 1,25 + 1,25 = 2,5 m2 -> 88.000.
//! - Draf tak lengkap (SYN-L hilang): final ditolak; draf sadar =
//!   3 x 4.000 x 1,10 x 10 = 132.000 berlabel draft.
//!
//! Profil uji: `P04_PROFILE_DIR` bila diisi, selain itu folder temp OS.
//! Keluaran: satu baris JSON bukti di stdout (dipakai koordinasi/native/paritas.py).

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn kontrak_dto(price_ov: Value, hilangkan_upah: bool, desimal: bool) -> Value {
    let mut resources = json!([
        {"code":"SYN-M","name":"Campuran Uji T1","unit":"kg","kind":"bahan","price":4000,"source":"obs O1 maks (sintetis)"},
        {"code":"SYN-L","name":"Pelaksana Uji","unit":"OH","kind":"upah","price":80000,"source":"obs O2 (sintetis)"}]);
    if hilangkan_upah {
        resources.as_array_mut().unwrap().retain(|r| r["code"] != "SYN-L");
    }
    let mut item = json!({
        "id":"i1","level":2,"type":"item","code":"PK-01","name":"Pekerjaan sintetis SYN-A","unit":"m2",
        "analysis":"SYN-A","price":0,"priceSource":"","source":"sintetis","location":"","category":""});
    if desimal {
        item["details"] = json!([{"qty":1.25,"location":"","note":"a"},{"qty":1.25,"location":"","note":"b"}]);
        item["readings"] = json!([]);
    } else {
        item["details"] = json!([]);
        item["readings"] = json!([]);
        item["overrideQty"] = json!(10);
        item["reason"] = json!("uji-p04");
    }
    json!({
        "schemaVersion": 1, "projectId": "P-SINTETIS-P04",
        "info": {"name":"Uji P0.4","lokasi":"Sintetis","tahun":2026,"pemilik":"Sintetis","sumberHarga":"Sintetis-P0.4","acuan":"KONTRAK SYN-A"},
        "master": {"id":"SYNTH-P04","region":"A","period":"TEST-1","factorMetadata":1.13,
            "resources": resources,
            "analyses":[{"code":"SYN-A","name":"Analisa uji SYN-A","unit":"m2","overhead":10,"roundComponents":false,"group":"","source":"sintetis",
                "components":[{"code":"SYN-M","coef":3,"divisor":1},{"code":"SYN-L","coef":0.25,"divisor":1}]}]},
        "local": {"resources":[],"analyses":[]},
        "priceOv": price_ov,
        "project": {"name":"Uji P0.4","address":"Sintetis","owner":"Sintetis","period":"2026",
            "overhead":0,"profit":0,"tax":0,"rounding":0,"roundDown":true,"smkk":0,
            "items":[
                {"id":"g1","level":1,"type":"group","code":"","name":"Bab Sintetis","unit":"","analysis":"","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[]},
                item]}
    })
}

fn total_compute(dto: &Value) -> (f64, Vec<String>) {
    let resp = next_compute::next_compute(&dto.to_string());
    assert_eq!(resp["ok"], true, "next_compute harus ok: {resp}");
    let total = resp["total"].as_f64().expect("medan total");
    let errors = resp["issues"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .iter()
        .filter(|i| i["sev"] == "error")
        .map(|i| i["code"].as_str().unwrap_or("").to_string())
        .collect();
    (total, errors)
}

fn cek(label: &str, dto: &Value, dest: &Path, harap: f64) -> Value {
    let (total_compute, errors) = total_compute(dto);
    let lap = next_xlsx::next_export_xlsx_value(dto, dest, None)
        .unwrap_or_else(|e| panic!("{label}: ekspor bersih gagal: {e}"));
    let prev = next_xlsx::next_import_xlsx_preview(dest)
        .unwrap_or_else(|e| panic!("{label}: baca balik gagal: {e}"));
    for (nama, nilai) in [("compute", total_compute), ("ekspor", lap.total), ("preview", prev.total)] {
        assert!(
            (nilai - harap).abs() <= 0.01,
            "{label}: total {nama}={nilai}, harap {harap}"
        );
    }
    assert!(errors.is_empty(), "{label}: isu error tak terduga: {errors:?}");
    assert!(!lap.draft, "{label}: ekspor bersih tidak boleh berlabel draf");
    json!({
        "kasus": label,
        "file": dest.to_string_lossy(),
        "bytes": lap.bytes,
        "totalHarapan": harap,
        "totalCompute": total_compute,
        "totalExport": lap.total,
        "totalPreview": prev.total,
        "sheets": lap.sheets,
    })
}

fn main() {
    let profile: PathBuf = std::env::var_os("P04_PROFILE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::temp_dir().join("titik-rancang-p04-paritas"));
    std::fs::create_dir_all(&profile).expect("profil uji harus dapat dibuat");

    let mut kasus = Vec::new();
    kasus.push(cek(
        "baseline-352000",
        &kontrak_dto(json!({}), false, false),
        &profile.join("kontrak-352000.xlsx"),
        352_000.0,
    ));
    kasus.push(cek(
        "manual-385000",
        &kontrak_dto(json!({"SYN-M": 5000}), false, false),
        &profile.join("kontrak-385000.xlsx"),
        385_000.0,
    ));
    kasus.push(cek(
        "desimal-88000",
        &kontrak_dto(json!({}), false, true),
        &profile.join("kontrak-desimal.xlsx"),
        88_000.0,
    ));

    // Draf tak lengkap: final ditolak tanpa berkas; draf sadar terlabel.
    let draf = kontrak_dto(json!({}), true, false);
    let (total_draf_compute, errors) = total_compute(&draf);
    assert!(errors.iter().any(|c| c == "resource-missing"), "isu draf: {errors:?}");
    assert!((total_draf_compute - 132_000.0).abs() <= 0.01, "total draf compute={total_draf_compute}");
    let dest_draf = profile.join("kontrak-draf.xlsx");
    assert!(
        next_xlsx::next_export_xlsx_value(&draf, &dest_draf, None).is_err(),
        "final tak lengkap wajib ditolak gerbang ekspor"
    );
    assert!(!dest_draf.exists(), "penolakan final tidak boleh menulis berkas");
    let lap_draf = next_xlsx::next_export_xlsx_value(&draf, &dest_draf, Some(true))
        .expect("draf sadar harus boleh");
    assert!(lap_draf.draft && lap_draf.problem_count > 0, "draf wajib terlabel: {lap_draf:?}");
    assert!((lap_draf.total - total_draf_compute).abs() <= 0.01, "total draf ekspor={}", lap_draf.total);

    let bukti = json!({
        "profileDir": profile.to_string_lossy(),
        "kasus": kasus,
        "draf": {
            "file": dest_draf.to_string_lossy(),
            "bytes": lap_draf.bytes,
            "totalCompute": total_draf_compute,
            "totalExport": lap_draf.total,
            "draft": lap_draf.draft,
            "problemCount": lap_draf.problem_count,
            "isuCompute": errors,
        },
        "status": "PARITAS_OK",
    });
    println!("{bukti}");
}
