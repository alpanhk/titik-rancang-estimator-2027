//! Harness gerbang G0-01 (WINDOWS DATA SAFETY).
//!
//! Modul di bawah adalah BERKAS PRODUKSI yang sama persis:
//! `app/studio/src-tauri/src/n2storage.rs`, dimasukkan lewat atribut `#[path]`
//! tanpa salinan dan tanpa perubahan. Harness hanya menambah pembungkus agar
//! tes unit produksi (termasuk kait galat `cfg(test)`) dapat dijalankan pada
//! Windows/NTFS nyata tanpa membangun shell Tauri.
//!
//! Lokasi crate ini sengaja di `app/studio/g0-01-harness` supaya
//! `include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../../next/tests/schema-matrix.json"))`
//! di dalam tes produksi menunjuk berkas matriks yang benar.

#[path = "../../src-tauri/src/n2storage.rs"]
pub mod n2storage;

// Validasi path/IPC murni std untuk jalur Simpan/Simpan Sebagai (tanpa Tauri).
#[path = "../../src-tauri/src/n2security.rs"]
pub mod n2security;
