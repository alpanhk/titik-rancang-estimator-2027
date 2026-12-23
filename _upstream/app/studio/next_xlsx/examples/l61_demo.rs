//! Contoh bukti L61: ekspor demo sintetis -> impor pratinjau + gerbang.
//! Dipakai sekali untuk evidence/ekspor-impor.log; argumen = path .xlsx tujuan.
use next_xlsx::{next_export_gate, next_export_xlsx, next_import_xlsx_preview};
use std::path::PathBuf;
use tr_estimator::{engine, Project};

fn main() {
    let dest = PathBuf::from(std::env::args().nth(1).expect("arg path .xlsx tujuan"));
    let asal = engine::demo();
    println!("TOTAL_ASAL={}", asal.total());
    println!("ITEM_ASAL={}", asal.items.len());
    let lap = next_export_xlsx(&asal, &dest, None).expect("ekspor demo");
    println!("EKSPOR path={} bytes={} total={} item={} draft={} problems={}",
        lap.path, lap.bytes, lap.total, lap.item_count, lap.draft, lap.problem_count);
    println!("LEMBAR={}", lap.sheets.join(","));
    let prev = next_import_xlsx_preview(&dest).expect("pratinjau impor");
    println!("IMPOR total={} item={} resources={} analyses={} valuesOnly={}",
        prev.total, prev.item_count, prev.resource_count, prev.analysis_count, prev.values_only);
    println!("FORMULA_POLICY={}", prev.formula_policy);
    for i in &prev.items {
        println!("ITEM code={} name={} unit={} qty={} price={} amount={}", i.code, i.name, i.unit, i.qty, i.price, i.amount);
    }

    let kosong = Project::default();
    println!("GERBANG_KOSONG_XLSX={}", next_export_gate(&kosong, "xlsx", Some(true)).unwrap_err());
    let mut bermasalah = engine::demo();
    bermasalah.warnings.push("Baris 12 dilewati saat impor".into());
    println!("GERBANG_DRAF_TANPA_KONFIRMASI={}", next_export_gate(&bermasalah, "xlsx", None).unwrap_err());
    println!("GERBANG_AHSP_TANPA_DRAF={}", next_export_gate(&bermasalah, "ahsp", Some(true)).unwrap_err());
    println!("GERBANG_PRINT_TANPA_DRAF={}", next_export_gate(&bermasalah, "print", Some(true)).unwrap_err());
    let lain = dest.with_file_name("l61-draf.xlsx");
    let _ = std::fs::remove_file(&lain);
    let draf = next_export_xlsx(&bermasalah, &lain, Some(true)).expect("draf sadar");
    println!("EKSPOR_DRAF_SADAR path={} total={} draft={} problems={}", draf.path, draf.total, draf.draft, draf.problem_count);
}
