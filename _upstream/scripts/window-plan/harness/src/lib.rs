//! Harness persiapan WINDOW_PLAN.
//!
//! Modul inti O15 (`app/studio/src-tauri/src/window_o15.rs`) disertakan apa adanya
//! lewat `#[path]`, sehingga skenario di `tests/skenario_jendela.rs` menguji kode
//! produk yang sama tanpa menyalin logika dan tanpa membangun aplikasi Tauri.
//!
//! Ini artefak persiapan: hasilnya adalah bukti logika penempatan jendela pada
//! monitor sintetis, BUKAN PASS produk dan BUKAN pengganti uji GUI Windows nyata.

#[path = "../../../../app/studio/src-tauri/src/window_o15.rs"]
pub mod window_o15;
