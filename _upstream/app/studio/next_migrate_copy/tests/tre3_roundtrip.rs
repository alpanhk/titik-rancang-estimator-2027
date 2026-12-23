//! Kontrak L97: leg `.tre3` nyata next->.tre3 (engine save new=true) atas
//! fixture sintetis. Angka harapan dihitung tangan di komentar tiap tes:
//! - CAT-01: (0,1*150.000 + 0,25*140.000) * 1,10 = 55.000
//! - i2 volume: plt 2*3*2*0,5=6 + pl 1*4*2=8 -> 14 (qty 999 diabaikan, K5)
//! - direct: 750.000 + 14*55.000 + 4*100.000 = 1.920.000
//! - NONPPN (i2): 770.000 dikecualikan dari DPP -> DPP 1.150.000, PPN 11% = 126.500
//! - total: 2.046.500 (tanpa rounding pada fixture bersih)
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn case_dir(name: &str) -> PathBuf {
    let base = std::env::var_os("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("target"));
    let d = base.join("test-tmp-l97").join(name);
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn synthetic_next() -> Value {
    json!({
        "app": "next", "schema": 6, "exportedAt": "2026-01-01T00:00:00Z", "generator": "Next Putaran 6",
        "id": "P-ASAL", "projectId": "P-ASAL",
        "info": {"schema":6,"name":"Proyek Sintetis L97","lokasi":"Kota Uji","tahun":2026,
                 "pemilik":"Dinas Uji","overhead":0,"profit":0,"ppn":11,"durasi":6,"minggu":0,
                 "luas":0,"lantai":1,"sumberHarga":"Harga Uji 2026","acuan":"AHSP Uji","priceBookId":""},
        "items": [
            {"id":"g1","level":1,"type":"group","name":"Persiapan"},
            {"id":"i1","level":2,"type":"item","name":"Mobilisasi","unit":"LS","price":750000,
             "source":"Survei uji","vol":[{"id":"v1","ket":"Satu paket","kind":"n","n":1}]},
            {"id":"i2","level":2,"type":"item","name":"Pengecatan dinding NONPPN lama","unit":"m2",
             "ahsp":"CAT-01","qty":999,"source":"",
             "vol":[{"id":"v2","ket":"dinding","kind":"plt","n":2,"p":3,"l":2,"t":0.5},
                     {"id":"v3","ket":"tambah","kind":"pl","n":1,"p":4,"l":2}]},
            {"id":"i3","level":1,"type":"item","name":"Pekerjaan langsung","unit":"m2","price":100000,
             "source":"Harga uji","qty":4}
        ],
        "customResources": [
            {"id":"TK-01","kind":"upah","name":"Pekerja","unit":"OH","price":150000,"source":"Uji"},
            {"id":"BH-01","kind":"bahan","name":"Cat interior","unit":"liter","price":140000,"source":"Uji"}
        ],
        "customAhsp": [
            {"code":"CAT-01","name":"Cat interior satu sisi","unit":"m2","overhead":10,
             "comps":[["TK-01",0.1],["BH-01",0.25]]}
        ]
    })
}

fn write_src(dir: &Path, v: &Value) -> PathBuf {
    let src = dir.join("ProyekAsal.json");
    std::fs::write(&src, v.to_string()).unwrap();
    src
}

#[test]
fn migrasi_tre3_berhasil_sumber_tak_berubah_dan_setara() {
    let dir = case_dir("setara");
    let src = write_src(&dir, &synthetic_next());
    let before = std::fs::read(&src).unwrap();
    let dest = dir.join("ProyekAsal.tre3");
    let out = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest)
        .expect("migrasi .tre3 harus berhasil");
    let after = std::fs::read(&src).unwrap();
    assert_eq!(before, after, "sumber tidak boleh ditulis");
    assert!(out.source_unchanged);
    assert_eq!(out.source_sha256, out.source_sha256_after);
    assert_eq!(out.revision, 1);
    assert!(dest.exists());
    assert_eq!(out.equivalence["status"], "SETARA", "kesetaraan: {}", out.equivalence);
    assert_eq!(out.loss_report["status"], "LENGKAP", "loss: {}", out.loss_report);
}

#[test]
fn baca_balik_engine_per_item_dan_total_setara() {
    let dir = case_dir("per-item");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    let p = tr_estimator::engine::read(&dest, None).expect("engine::read harus bisa");
    assert_eq!(p.items.len(), 3, "baris group bukan Item .tre3; item={:?}",
        p.items.iter().map(|i| &i.id).collect::<Vec<_>>());
    let by_id = |id: &str| p.items.iter().find(|i| i.id == id)
        .unwrap_or_else(|| panic!("item {id} hilang"));
    let i1 = by_id("i1");
    assert_eq!(i1.unit, "LS");
    assert!((i1.qty() - 1.0).abs() < 1e-9);
    assert!((p.hsp(i1) - 750_000.0).abs() <= 0.01);
    let i2 = by_id("i2");
    assert_eq!(i2.unit, "m2");
    assert!((i2.qty() - 14.0).abs() < 1e-9, "K5: qty 999 wajib diabaikan, qty={}", i2.qty());
    assert!((p.hsp(i2) - 55_000.0).abs() <= 0.01, "hsp CAT-01={}", p.hsp(i2));
    assert!((i2.qty() * p.hsp(i2) - 770_000.0).abs() <= 0.01);
    assert!(i2.source.contains("[NONPPN]"), "token wajib di source sbg [NONPPN]: {}", i2.source);
    assert_eq!(i2.group, "Persiapan", "induk group terdekat menjadi Item.group");
    let i3 = by_id("i3");
    assert!((i3.qty() - 4.0).abs() < 1e-9);
    assert!((p.hsp(i3) - 100_000.0).abs() <= 0.01);
    assert!((p.total() - 2_046_500.0).abs() <= 0.01, "total R17={}", p.total());
    // user_version .tre3 baru wajib 3 (bentuk kanonis engine save new=true).
    let db = rusqlite::Connection::open_with_flags(
        &dest, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    let uv: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(uv, 3);
    let n: i64 = db.query_row("SELECT count(*) FROM versions", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 1);
}

#[test]
fn amplop_trnext_migrasi_tre3_total_sama() {
    // Berkas .trnext.json resmi = amplop {schema, project:{...}} (serializeProjectPayload TS).
    // build_project wajib membuka `project`; amplop tidak boleh menghasilkan proyek kosong.
    let wrapped = json!({"schema": 6, "project": synthetic_next()});
    let dir = case_dir("amplop-tre3");
    let src = write_src(&dir, &wrapped);
    let dest = dir.join("ProyekAsal.tre3");
    let out = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    assert_eq!(out.equivalence["status"], "SETARA", "kesetaraan: {}", out.equivalence);
    let p = tr_estimator::engine::read(&dest, None).unwrap();
    assert_eq!(p.items.len(), 3, "item={:?}", p.items.iter().map(|i| &i.id).collect::<Vec<_>>());
    assert!((p.total() - 2_046_500.0).abs() <= 0.01, "total amplop={}", p.total());
}

#[test]
fn divisor_tiga_elemen_dihormati() {
    // comps 3-elemen [kode, koef, divisor]: TK-01 0,1/2 x 150.000 = 7.500 (bukan 15.000).
    // CAT-01: (7.500 + 35.000) x 1,10 = 46.750; i2 = 14 x 46.750 = 654.500;
    // direct 1.804.500; DPP 1.150.000; PPN 11% = 126.500; total 1.931.000.
    let mut v = synthetic_next();
    v["customAhsp"][0]["comps"] = json!([["TK-01", 0.1, 2], ["BH-01", 0.25]]);
    let dir = case_dir("divisor");
    let src = write_src(&dir, &v);
    let dest = dir.join("ProyekAsal.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    let p = tr_estimator::engine::read(&dest, None).unwrap();
    let i2 = p.items.iter().find(|i| i.id == "i2").unwrap();
    assert!((p.hsp(i2) - 46_750.0).abs() <= 0.01, "hsp CAT-01 divisor={}", p.hsp(i2));
    assert!((p.total() - 1_931_000.0).abs() <= 0.01, "total divisor={}", p.total());
}

#[test]
fn group_dan_bidang_tak_terpetakan_tercatat_di_loss_report() {
    let dir = case_dir("loss");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    let out = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    let losses = out.loss_report["lossReport"].as_array().unwrap();
    let has = |pred: &dyn Fn(&Value) -> bool| losses.iter().any(pred);
    assert!(has(&|e| e["fieldPath"] == "items[].type/group"), "loss group: {losses:?}");
    assert!(has(&|e| e["reasonCode"] == "ROUNDTRIP_FORMULA_LOST"), "loss vol: {losses:?}");
    assert!(has(&|e| e["fieldPath"] == "(envelope)"), "loss amplop: {losses:?}");
    let warns = out.loss_report["warnings"].as_array().unwrap();
    assert!(warns.iter().any(|w| w["code"] == "TOKEN_NONPPN_RELOCATED"), "warn NONPPN: {warns:?}");
    assert!(warns.iter().any(|w| w["code"] == "MEANING_CHANGED_K5"), "warn K5: {warns:?}");
}

#[test]
fn tujuan_sudah_ada_ditolak_tanpa_timpa() {
    let dir = case_dir("sudah-ada");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    let stamped = std::fs::read(&dest).unwrap();
    let err = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap_err();
    assert!(err.contains("sudah ada"), "pesan: {err}");
    assert_eq!(std::fs::read(&dest).unwrap(), stamped, "tre3 terkonfirmasi tidak boleh tertimpa");
}

#[test]
fn fixture_komersial_status_parsial_bukti_setara_tetap_dibaca() {
    let mut v = synthetic_next();
    v["commercial"] = json!({"retentionPct":5,"opname":[{"id":"o1","week":1,"activityId":"i1","pct":50}]});
    let dir = case_dir("parsial-tre3");
    let src = write_src(&dir, &v);
    let dest = dir.join("ProyekAsal.tre3");
    let out = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    assert_eq!(out.loss_report["status"], "PARSIAL");
    let p = tr_estimator::engine::read(&dest, None).unwrap();
    assert!((p.total() - 2_046_500.0).abs() <= 0.01);
}

#[test]
fn ahsp_tak_tertanam_harga_langsung_dijaga_dan_tercatat() {
    let mut v = synthetic_next();
    v["items"][2]["ahsp"] = json!("TAK-TERTANAM");
    v["items"][2]["price"] = json!(55000);
    let dir = case_dir("ahsp-hilang");
    let src = write_src(&dir, &v);
    let dest = dir.join("ProyekAsal.tre3");
    let out = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    // Harga langsung 55.000 menjaga angka i2; kode AHSP tak tertanam tercatat.
    assert_eq!(out.equivalence["status"], "SETARA", "{}", out.equivalence);
    let codes: Vec<String> = out.loss_report["lossReport"].as_array().unwrap()
        .iter().map(|e| e["reasonCode"].as_str().unwrap_or("").into()).collect();
    assert!(codes.iter().any(|c| c == "ANALYSIS_NOT_EMBEDDED"), "codes={codes:?}");
}

#[test]
fn rounding_dari_info_terpetakan_ke_total() {
    let mut v = synthetic_next();
    v["info"]["rounding"] = json!(1000);
    v["info"]["roundDown"] = json!(true);
    let dir = case_dir("rounding");
    let src = write_src(&dir, &v);
    let dest = dir.join("ProyekAsal.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    let p = tr_estimator::engine::read(&dest, None).unwrap();
    assert!((p.total() - 2_046_000.0).abs() <= 0.01, "total bulat floor 1000: {}", p.total());
}

#[test]
fn disk_penuh_praperiksa_tanpa_artefak() {
    let dir = case_dir("disk-penuh");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    let faults = next_migrate_copy::tre3::SaveFaults {
        min_free_override: Some(0), ..Default::default()
    };
    let err = next_migrate_copy::tre3::migrate_to_tre3_with_options(&src, &dest, &faults)
        .unwrap_err();
    assert!(err.contains("DISK"), "pesan: {err}");
    assert!(!dest.exists(), "tidak boleh ada tujuan parsial");
    let names: Vec<String> = std::fs::read_dir(&dir).unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert!(!names.iter().any(|n| n.starts_with(".l97tmp")), "sisa temp: {names:?}");
}

#[test]
fn temp_terpotong_ditolak_gerbang_verifikasi_tujuan_tak_terbit() {
    let dir = case_dir("temp-terpotong");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    let faults = next_migrate_copy::tre3::SaveFaults {
        truncate_temp_to: Some(16), ..Default::default()
    };
    let err = next_migrate_copy::tre3::migrate_to_tre3_with_options(&src, &dest, &faults)
        .unwrap_err();
    assert!(err.contains("verifikasi"), "pesan: {err}");
    assert!(!dest.exists(), "temp korup tidak boleh terbit menjadi tujuan");
}

#[test]
fn kill_sebelum_terbit_temp_yatim_dibersihkan_pada_coba_ulang() {
    let dir = case_dir("kill-terbit");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    let faults = next_migrate_copy::tre3::SaveFaults {
        crash_before_publish: true, ..Default::default()
    };
    assert!(next_migrate_copy::tre3::migrate_to_tre3_with_options(&src, &dest, &faults).is_err());
    assert!(!dest.exists(), "kill sebelum terbit: tujuan akhir belum ada");
    // Coba ulang normal harus berhasil dan membersihkan temp yatim.
    let out = next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    assert_eq!(out.equivalence["status"], "SETARA");
    let names: Vec<String> = std::fs::read_dir(&dir).unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    assert!(!names.iter().any(|n| n.starts_with(".l97tmp")), "temp yatim tersisa: {names:?}");
}

#[test]
fn baca_terpulihkan_normal_dan_hilang_ditolak() {
    // Temuan harness run-1: jurnal panas pasca-kill. Jalur unit yang dapat
    // deterministik: berkas normal terbaca sesudah pemulihan no-op, berkas
    // hilang ditolak TANPA membuat berkas kosong baru. Jalur jurnal-panas
    // sesungguhnya dibuktikan harness kill (butuh proses ter-kill).
    let dir = case_dir("baca-terpulihkan");
    let src = write_src(&dir, &synthetic_next());
    let dest = dir.join("ProyekAsal.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).unwrap();
    let p = next_migrate_copy::tre3::engine_read_recovered(&dest).unwrap();
    assert!((p.total() - 2_046_500.0).abs() <= 0.01);
    let hilang = dir.join("TidakAda.tre3");
    assert!(next_migrate_copy::tre3::engine_read_recovered(&hilang).is_err());
    assert!(!hilang.exists(), "baca hilang tidak boleh membuat berkas baru");
}

#[test]
fn sumber_json_rusak_ditolak_tanpa_tre3() {
    let dir = case_dir("rusak-tre3");
    let src = dir.join("Rusak.json");
    std::fs::write(&src, "bukan json {").unwrap();
    let dest = dir.join("Rusak.tre3");
    assert!(next_migrate_copy::tre3::migrate_to_tre3(&src, &dest).is_err());
    assert!(!dest.exists());
}
