//! Uji N5-T08/T09 lot L61 pada salinan sintetis (demo R17, tmp unik).
use next_xlsx::{next_export_gate, next_export_xlsx, next_export_xlsx_value, next_import_xlsx_preview};
use std::path::{Path, PathBuf};
use tr_estimator::{engine, Project};

fn tmpdir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("next-xlsx-l61-{}-{tag}-{}", std::process::id(), {
        static N: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        N.fetch_add(1, std::sync::atomic::Ordering::SeqCst)
    }));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn demo_bermasalah() -> Project {
    let mut p = engine::demo();
    p.warnings.push("Baris 12 dilewati saat impor".into());
    p
}

// ---------- N5-T09: gerbang ekspor ----------

#[test]
fn t09_kosong_ditolak_semua_format() {
    let p = Project::default();
    for kind in ["xlsx", "pdf", "ahsp", "print"] {
        let e = next_export_gate(&p, kind, Some(true)).unwrap_err();
        assert!(e.contains("belum memiliki pekerjaan"), "{kind}: {e}");
    }
}

#[test]
fn t09_kosong_tidak_menulis_berkas_xlsx() {
    let dir = tmpdir("kosong");
    let dest = dir.join("kosong.xlsx");
    let e = next_export_xlsx(&Project::default(), &dest, Some(true)).unwrap_err();
    assert!(e.contains("belum memiliki pekerjaan"), "{e}");
    assert!(!dest.exists(), "proyek kosong tidak boleh menulis berkas");
}

#[test]
fn t09_jenis_tak_dikenal_ditolak() {
    let p = engine::demo();
    let e = next_export_gate(&p, "docx", Some(true)).unwrap_err();
    assert!(e.contains("tidak dikenal"), "{e}");
}

#[test]
fn t09_sehat_bersih_lolos_tanpa_draf_xlsx() {
    let p = engine::demo();
    assert!(p.inspect().is_empty(), "demo harus bersih: {:?}", p.inspect());
    assert!(next_export_gate(&p, "xlsx", None).is_ok());
}

#[test]
fn t09_peringatan_perlu_konfirmasi_draf_sadar() {
    let p = demo_bermasalah();
    let e = next_export_gate(&p, "xlsx", None).unwrap_err();
    assert!(e.contains("konfirmasi sadar"), "{e}");
    let e = next_export_gate(&p, "xlsx", Some(false)).unwrap_err();
    assert!(e.contains("konfirmasi sadar"), "{e}");
    assert!(next_export_gate(&p, "xlsx", Some(true)).is_ok());
    assert!(next_export_gate(&p, "pdf", Some(true)).is_ok());
}

#[test]
fn t09_format_tanpa_tanda_draf_diblokir_saat_bermasalah() {
    let p = demo_bermasalah();
    let e = next_export_gate(&p, "ahsp", Some(true)).unwrap_err();
    assert!(e.contains("DRAF"), "{e}");
    let e = next_export_gate(&p, "print", Some(true)).unwrap_err();
    assert!(e.contains("Cetak jilid"), "{e}");
    assert!(e.contains("DRAF"), "{e}");
}

#[test]
fn t09_ekspor_bermasalah_tanpa_konfirmasi_tidak_menulis() {
    let dir = tmpdir("draf-tolak");
    let dest = dir.join("draf.xlsx");
    let e = next_export_xlsx(&demo_bermasalah(), &dest, None).unwrap_err();
    assert!(e.contains("konfirmasi sadar"), "{e}");
    assert!(!dest.exists());
}

#[test]
fn t09_ahsp_tanpa_terpakai_diblokir() {
    let mut p = engine::demo();
    for i in &mut p.items {
        i.analysis = String::new();
    }
    let e = next_export_gate(&p, "ahsp", Some(true)).unwrap_err();
    assert!(e.contains("AHSP terpakai"), "{e}");
}

// ---------- N5-T08: ekspor .xlsx salinan -> impor ulang pratinjau ----------

#[test]
fn t08_total_demo_adalah_2250000() {
    assert_eq!(engine::demo().total(), 2_250_000.);
}

#[test]
fn t08_ekspor_impor_pratinjau_total_pulih() {
    let dir = tmpdir("t08");
    let dest = dir.join("demo-salinan.xlsx");
    let asal = engine::demo();
    let total_asal = asal.total();
    let lap = next_export_xlsx(&asal, &dest, None).expect("ekspor demo bersih");
    assert_eq!(lap.total, total_asal);
    assert_eq!(lap.item_count, asal.items.len());
    assert!(!lap.draft);
    assert_eq!(lap.problem_count, 0);
    assert!(lap.bytes > 0);
    let mentah = std::fs::read(&dest).unwrap();
    assert_eq!(&mentah[..2], b"PK", ".xlsx adalah arsip ZIP");
    for lembar in ["Sampul", "Proyek", "HSD", "AHSP", "RAB"] {
        assert!(lap.sheets.iter().any(|s| s == lembar), "lembar {lembar} hilang: {:?}", lap.sheets);
    }

    let sebelum = std::fs::read(&dest).unwrap();
    let prev = next_import_xlsx_preview(&dest).expect("impor pratinjau ekspor sendiri");
    assert_eq!(prev.total, 2_250_000., "total pulih harus Rp2.250.000");
    assert_eq!(prev.item_count, asal.items.len());
    assert!(prev.values_only);
    assert!(prev.formula_policy.contains("nilai tersimpan"), "{}", prev.formula_policy);
    assert_eq!(prev.items.len(), prev.item_count);
    let amount: f64 = prev.items.iter().map(|i| i.amount).sum();
    assert!((amount - 2_250_000.).abs() < 0.01, "jumlah amount pratinjau {amount}");
    // Pratinjau tidak pernah menulis/ menimpa sumber.
    assert_eq!(std::fs::read(&dest).unwrap(), sebelum);
}

#[test]
fn t08_ekspor_draf_sadar_ditandai_draft() {
    let dir = tmpdir("t08-draf");
    let dest = dir.join("draf.xlsx");
    let lap = next_export_xlsx(&demo_bermasalah(), &dest, Some(true)).expect("draf sadar boleh");
    assert!(lap.draft, "proyek bermasalah harus ditandai draft");
    assert_eq!(lap.problem_count, 1);
    assert!(dest.exists());
}

#[test]
fn t08_tujuan_sudah_ada_ditolak_tidak_ditimpa() {
    let dir = tmpdir("t08-ada");
    let dest = dir.join("sudah-ada.xlsx");
    std::fs::write(&dest, b"BERISI").unwrap();
    let e = next_export_xlsx(&engine::demo(), &dest, None).unwrap_err();
    assert!(e.contains("nama baru"), "{e}");
    assert_eq!(std::fs::read(&dest).unwrap(), b"BERISI");
}

#[test]
fn t08_tujuan_bukan_xlsx_ditolak() {
    let dir = tmpdir("t08-ext");
    let dest = dir.join("salah.xls");
    let e = next_export_xlsx(&engine::demo(), &dest, None).unwrap_err();
    assert!(e.contains(".xlsx"), "{e}");
    assert!(!dest.exists());
}

/// Rumus pada sumber hanya dibaca nilainya (tersimpan), tidak dijalankan:
/// sel harga berisi formula "=999*999" dengan hasil tersimpan 42000 →
/// pratinjau wajib membaca 42000, bukan 997001.
#[test]
fn t08_formula_sumber_hanya_dibaca_nilai_tersimpan() {
    use rust_xlsxwriter::{Formula, Workbook};
    let dir = tmpdir("t08-formula");
    let path = dir.join("harga-formula.xlsx");
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.write_string(0, 0, "Kode").unwrap();
    ws.write_string(0, 1, "Nama").unwrap();
    ws.write_string(0, 2, "Satuan").unwrap();
    ws.write_string(0, 3, "Harga").unwrap();
    ws.write_string(1, 0, "BH-99").unwrap();
    ws.write_string(1, 1, "Bahan uji formula").unwrap();
    ws.write_string(1, 2, "m2").unwrap();
    ws.write_formula(1, 3, Formula::new("=999*999").set_result("42000")).unwrap();
    wb.save(&path).unwrap();

    let prev = next_import_xlsx_preview(&path).expect("pratinjau workbook formula");
    assert_eq!(prev.resources.len(), 1);
    assert_eq!(prev.resources[0].code, "BH-99");
    assert_eq!(prev.resources[0].price, 42_000., "harga wajib nilai tersimpan, rumus tidak dijalankan");
    assert!(prev.values_only);
}

/// DTO penuh `buildNextComputeRequest(...).request` (P0.4): ekspor Excel fisik
/// wajib memakai resources/analyses master+local dan `priceOv` efektif, sama
/// seperti total mesin kanonis — bukan hanya sub-objek `.project`.
/// Hitungan tangan: komponen 0,1 x priceOv beku 500.000 = 50.000/unit;
/// qty override 10 -> 500.000. Markup 0, pajak 0, rounding 0.
#[test]
fn dto_penuh_total_excel_sama_dengan_mesins() {
    use serde_json::json;
    let dir = tmpdir("dto-penuh");
    let dest = dir.join("dto.xlsx");
    let dto = json!({
        "schemaVersion": 1, "projectId": "P-SINTETIS-01",
        "info": {"name":"Uji","lokasi":"Sintetis","tahun":2026,"pemilik":"Sintetis","sumberHarga":"Sintetis","acuan":""},
        "master": {"id":"SYNTH","region":"A","period":"2026","factorMetadata":1.13,
            "resources":[{"code":"T01","name":"Bahan uji","unit":"kg","kind":"bahan","price":1000000,"source":"sintetis"}],
            "analyses":[{"code":"AHSP-UJI","name":"AHSP uji","unit":"m2","overhead":0,"roundComponents":false,"group":"","source":"sintetis",
                "components":[{"code":"T01","coef":0.1,"divisor":1}]}]},
        "local": {"resources":[],"analyses":[]},
        "priceOv": {"T01": 500000},
        "project": {"name":"Uji","address":"Sintetis","owner":"Sintetis","period":"2026",
            "overhead":0,"profit":0,"tax":0,"rounding":0,"roundDown":true,"smkk":0,
            "items":[
                {"id":"g1","level":1,"type":"group","code":"","name":"Bab uji","unit":"","analysis":"","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[]},
                {"id":"i1","level":2,"type":"item","code":"PK-01","name":"Pekerjaan uji","unit":"m2",
                 "analysis":"AHSP-UJI","price":0,"priceSource":"","source":"sintetis","location":"","category":"",
                 "details":[],"readings":[],"overrideQty":10,"reason":"next-direct-qty"}]}
    });
    let lap = next_export_xlsx_value(&dto, &dest, None).expect("ekspor DTO penuh harus berhasil");
    assert!((lap.total - 500_000.).abs() <= 0.01, "total ekspor={} (priceOv beku wajib menang, faktor 1,13 tidak diterapkan)", lap.total);
    assert_eq!(lap.item_count, 1, "baris group bukan item ekspor");
    assert!(!lap.draft, "DTO sintetis bersih harus tanpa draf: {lap:?}");
    // Berkas fisik terbaca kembali dengan total sama (paritas layar/mesin/Excel fisik).
    let prev = next_import_xlsx_preview(&dest).expect("pratinjau ekspor DTO");
    assert!((prev.total - 500_000.).abs() <= 0.01, "total fisik={}", prev.total);
}

#[test]
fn dto_penuh_ahsp_hilang_diblokir_final_draf_boleh() {
    use serde_json::json;
    let dir = tmpdir("dto-hilang");
    let dto = json!({
        "schemaVersion": 1, "projectId": "P-SINTETIS-02",
        "info": {"name":"Uji","lokasi":"Sintetis","tahun":2026,"pemilik":"Sintetis","sumberHarga":"Sintetis","acuan":""},
        "master": {"id":"SYNTH","region":"A","period":"2026","factorMetadata":1,
            "resources":[],"analyses":[]},
        "local": {"resources":[],"analyses":[]},
        "priceOv": {},
        "project": {"name":"Uji","address":"Sintetis","owner":"Sintetis","period":"2026",
            "overhead":0,"profit":0,"tax":0,"rounding":0,"roundDown":true,"smkk":0,
            "items":[{"id":"i1","level":1,"type":"item","code":"","name":"Tanpa analisa","unit":"m2",
                 "analysis":"TAK-ADA","price":0,"priceSource":"","source":"","location":"","category":"",
                 "details":[],"readings":[],"overrideQty":1,"reason":"uji"}]}
    });
    // Tanpa konfirmasi sadar: gerbang final menolak (draft vs final).
    let dest = dir.join("final.xlsx");
    assert!(next_export_xlsx_value(&dto, &dest, None).is_err(), "final bermasalah wajib ditolak");
    assert!(!dest.exists());
    // Sebagai draf sadar: boleh, ditandai draft.
    let lap = next_export_xlsx_value(&dto, &dest, Some(true)).expect("draf sadar boleh");
    assert!(lap.draft && lap.problem_count > 0, "{lap:?}");
}

/// Fixture kontrak KONTRAK.md (fix-4) — sama dengan next_compute:
/// SYN-A 3 x 4.000 + 0,25 x 80.000 = 32.000/m2, tarif AHSP 10% sekali,
/// volume 10 -> 352.000; manual SYN-M 5.000 -> 385.000. factorMetadata 1,13
/// wajib diabaikan. `hilangkan_upah` untuk kasus draf tak lengkap.
fn kontrak_dto_xlsx(price_ov: serde_json::Value, hilangkan_upah: bool, desimal: bool) -> serde_json::Value {
    use serde_json::json;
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

fn xlsx_ada_sel_angka(path: &Path, target: f64) -> bool {
    use calamine::Reader;
    let mut book = calamine::open_workbook_auto(path).expect("workbook terbaca calamine");
    for name in book.sheet_names().to_vec() {
        if let Ok(range) = book.worksheet_range(&name) {
            for cell in range.used_cells() {
                if let calamine::Data::Float(v) = cell.2 {
                    if (v - target).abs() <= 0.01 { return true; }
                }
            }
        }
    }
    false
}

#[test]
fn fixture_kontrak_xlsx_fisik_352000_385000_desimal_draf() {
    use serde_json::json;
    let dir = tmpdir("kontrak");

    // Baseline: total ekspor = total mesin 352.000; fisik terbaca balik sama.
    let dest = dir.join("kontrak-352000.xlsx");
    let lap = next_export_xlsx_value(&kontrak_dto_xlsx(json!({}), false, false), &dest, None)
        .expect("ekspor baseline harus bersih");
    assert!((lap.total - 352_000.).abs() <= 0.01, "total baseline={}", lap.total);
    assert!(!lap.draft, "baseline bersih tanpa draf: {lap:?}");
    assert_eq!(lap.item_count, 1);
    assert!(xlsx_ada_sel_angka(&dest, 352_000.), "sel total 352000 wajib ada di workbook fisik");
    assert!(xlsx_ada_sel_angka(&dest, 35_200.), "sel HSP 35200 wajib ada di workbook fisik");
    let prev = next_import_xlsx_preview(&dest).expect("pratinjau baseline");
    assert!((prev.total - 352_000.).abs() <= 0.01, "total baca-balik={}", prev.total);

    // Manual 5.000 menang atas harga katalog; hasil 385.000 end-to-end.
    let dest2 = dir.join("kontrak-385000.xlsx");
    let lap2 = next_export_xlsx_value(&kontrak_dto_xlsx(json!({"SYN-M": 5000}), false, false), &dest2, None)
        .expect("ekspor manual harus bersih");
    assert!((lap2.total - 385_000.).abs() <= 0.01, "total manual={}", lap2.total);
    assert!(xlsx_ada_sel_angka(&dest2, 385_000.), "sel total 385000 wajib ada");
    let prev2 = next_import_xlsx_preview(&dest2).expect("pratinjau manual");
    assert!((prev2.total - 385_000.).abs() <= 0.01, "total baca-balik manual={}", prev2.total);

    // Kuantitas desimal 2,5 m2 via rincian -> 88.000 di ekspor dan baca-balik.
    let dest3 = dir.join("kontrak-desimal.xlsx");
    let lap3 = next_export_xlsx_value(&kontrak_dto_xlsx(json!({}), false, true), &dest3, None)
        .expect("ekspor desimal harus bersih");
    assert!((lap3.total - 88_000.).abs() <= 0.01, "total desimal={}", lap3.total);
    let prev3 = next_import_xlsx_preview(&dest3).expect("pratinjau desimal");
    assert!((prev3.total - 88_000.).abs() <= 0.01, "total baca-balik desimal={}", prev3.total);

    // Draf tak lengkap: SYN-L hilang -> final ditolak tanpa berkas; draf sadar
    // boleh dengan total parsial terlabel draft (3 x 4.000 x 1,10 x 10 = 132.000).
    let draf = kontrak_dto_xlsx(json!({}), true, false);
    let dest4 = dir.join("kontrak-draf.xlsx");
    assert!(next_export_xlsx_value(&draf, &dest4, None).is_err(), "final tak lengkap wajib ditolak");
    assert!(!dest4.exists());
    let lap4 = next_export_xlsx_value(&draf, &dest4, Some(true)).expect("draf sadar boleh");
    assert!(lap4.draft && lap4.problem_count > 0, "{lap4:?}");
    assert!((lap4.total - 132_000.).abs() <= 0.01, "total draf parsial={}", lap4.total);
}

#[test]
fn e4_ekspor_gagal_tulis_induk_berkas_dan_tanpa_timpa() {
    let dir = tmpdir("e4-gagal-tulis");
    // Induk tujuan adalah berkas biasa: ekspor harus gagal, tak ada berkas lahir.
    let penghalang = dir.join("penghalang");
    std::fs::write(&penghalang, "jangan berubah").unwrap();
    let dest = penghalang.join("hasil.xlsx");
    let e = next_export_xlsx(&engine::demo(), &dest, None).unwrap_err();
    assert!(!dest.exists(), "ekspor gagal tidak boleh meninggalkan berkas: {e}");
    assert_eq!(std::fs::read_to_string(&penghalang).unwrap(), "jangan berubah");

    // Korup sebagai sumber impor pratinjau: ditolak, bukan total rekaan.
    let korup = dir.join("korup.xlsx");
    std::fs::write(&korup, b"bukan zip sama sekali").unwrap();
    assert!(next_import_xlsx_preview(&korup).is_err());
}

#[test]
fn t08_pratinjau_menolak_ekstensi_selain_xlsx_dan_berkas_hilang() {
    let dir = tmpdir("t08-tolak");
    let csv = dir.join("tabel.csv");
    std::fs::write(&csv, "Kode,Harga\nA,1\n").unwrap();
    let e = next_import_xlsx_preview(&csv).unwrap_err();
    assert!(e.contains(".xlsx"), "{e}");
    let hilang = dir.join("hilang.xlsx");
    let e = next_import_xlsx_preview(&hilang).unwrap_err();
    assert!(e.contains("tidak ditemukan"), "{e}");
    let _ = Path::new(&csv);
}
