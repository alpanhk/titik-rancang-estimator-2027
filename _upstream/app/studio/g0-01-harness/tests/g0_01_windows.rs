#![recursion_limit = "512"]
//! Skenario G0-01 pada Windows/NTFS nyata memakai kode produksi n2storage.
//!
//! Yang dibuktikan di sini: simpan, simpan-sebagai, pembatalan checksum,
//! penggantian atomik, akses ditolak, berkas rusak/terpotong, buka ulang,
//! Multi-sheet, pemeliharaan seluruh data proyek, dua penulis bersamaan dan
//! proses yang dibunuh saat menulis.
//!
//! Gagal tulis / ruang penuh tiruan / baca-balik korup diuji oleh tes unit
//! produksi di n2storage.rs (kait galat `cfg(test)`), dijalankan oleh
//! `cargo test --lib` pada crate ini.

use g0_01_harness::n2storage::{
    read_project_file, sha256_hex, validate_json_envelope, write_project_file_atomic,
};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

static SEQ: AtomicU64 = AtomicU64::new(1);

fn mk_dir(tag: &str) -> PathBuf {
    let seq = SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.subsec_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "tr-g0-01-{tag}-{}-{seq}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn hash_file(p: &Path) -> String {
    sha256_hex(&fs::read(p).unwrap())
}

fn sisa_berkas(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.contains(".tmp.") || n.contains(".bak."))
        .collect()
}

/// Muatan sintetis yang memuat SEMUA data yang wajib dipertahankan G0-01:
/// identitas proyek, gedung, sheet, ID item, formula, volume, parameter,
/// HSD, AHSP, override, harga terlindungi, markup, pajak, catatan dan
/// riwayat revisi.
fn payload_lengkap(revisi: u64, penanda: &str) -> String {
    serde_json::json!({
        "app": "Titik Rancang Estimator NEXT",
        "schema": 8,
        "exportedAt": "2026-12-20T00:00:00.000Z",
        "project": {
            "id": "P-G0-01-UTAMA",
            "revision": revisi,
            "info": {
                "schema": 8,
                "name": format!("Gedung Gabungan {penanda}"),
                "lokasi": "Lampung Selatan",
                "tahun": 2026,
                "pemilik": "Uji Sintetis",
                "sumberHarga": "HSD Lampung Sintetis 2026",
                "acuan": "AHSP sintetis",
                "overhead": 5, "profit": 10, "ppn": 11,
                "durasi": 28, "minggu": 14, "luas": 1080, "lantai": 3,
                "priceBookId": "LAMPUNG-2026", "rounding": 1000
            },
            "items": [
                {
                    "id": "A-1", "level": 0, "type": "item", "name": "Pekerjaan aktif",
                    "unit": "m³", "qty": 2.5, "price": 1293.991,
                    "priceExpr": "=2*646.9955",
                    "vol": [{"id": "v1", "ket": "Dikurangi pintu", "kind": "n", "n": -6, "p": 0.9, "l": 2.1}],
                    "volTables": [{
                        "id": "VT-1", "name": "Dinding", "schema": 1,
                        "columns": [
                            {"id": "C-P", "name": "Panjang", "type": "number", "unit": "m", "dec": 2},
                            {"id": "C-ISI", "name": "Isi", "type": "formula", "role": "output"}
                        ],
                        "rows": [{"id": "R-1", "cells": {
                            "C-P": {"raw": "2,5", "value": 2.5},
                            "C-ISI": {"raw": "=2,5*2", "value": 5}
                        }}],
                        "outputColumnId": "C-ISI"
                    }],
                    "activeVolTableId": "VT-1",
                    "params": [{"id": "par-1", "name": "Tinggi", "value": 3.2, "unit": "m"}],
                    "analyses": [{"id": "AH-1", "code": "A.01", "name": "Beton mutu uji",
                                  "resources": [{"id": "T01", "code": "T01", "name": "Upah uji", "unit": "OH", "coef": 0.125, "price": 150000}]}],
                    "locked": true
                }
            ],
            "resources": [
                {"id": "T01", "code": "T01", "name": "Upah uji", "unit": "OH", "price": 150000, "locked": true, "manual": true}
            ],
            "analyses": [{"id": "AH-1", "code": "A.01", "name": "Beton mutu uji"}],
            "notes": {"A-1": "catatan pekerjaan"},
            "sched": {}, "prog": {}, "act": {}, "hasModel": false,
            "priceOv": {"T01": 1234.567},
            "protectedPrices": {"T01": {"locked": true, "reason": "harga kontrak"}},
            "snapshotProyek": {
                "datasetId": "HSD-SYN", "versiDatasetDipin": "2026-12",
                "priceBookId": "LAMPUNG-2026", "faktorSaatPin": 1.13, "schemaVersion": "1",
                "hargaEfektif": [{
                    "resourceId": "T01", "datasetId": "HSD-SYN", "versiDataset": "2026-12",
                    "satuan": "kg", "hargaDasarSaatPin": 1000, "faktorSaatPin": 1.13,
                    "hargaEfektif": 1130, "statusVerifikasiSaatPin": "terverifikasi"
                }],
                "dikunciPada": "2026-12-19", "hashSnapshot": "hsd-uji"
            },
            "revisionHistory": [
                {"revision": 1, "at": "2026-12-18T00:00:00Z", "note": "awal"},
                {"revision": revisi, "at": "2026-12-20T00:00:00Z", "note": penanda}
            ],
            "multiRab": {
                "version": 1,
                "activeId": "MN-1",
                "nodes": [
                    {"id": "MN-1", "parentId": null, "kind": "rab", "name": "RAB Aktif"},
                    {"id": "L1", "parentId": null, "kind": "lokasi", "name": "Lampung Selatan", "area": "3604"},
                    {"id": "G1", "parentId": "L1", "kind": "gedung", "name": "Gedung Simulasi A"},
                    {"id": "R2", "parentId": "G1", "kind": "rab", "name": "Struktur"},
                    {"id": "G2", "parentId": "L1", "kind": "gedung", "name": "Gedung Simulasi B"},
                    {"id": "R3", "parentId": "G2", "kind": "rab", "name": "Arsitektur"}
                ],
                "sheets": {
                    "R2": {
                        "id": "P-G0-01-R2",
                        "info": {"schema": 8, "name": "Gedung Simulasi A", "lokasi": "Lampung Selatan",
                                 "overhead": 5, "profit": 10, "ppn": 11, "priceBookId": "LAMPUNG-2026"},
                        "items": [{"id": "B-1", "level": 0, "type": "item", "name": "Beton",
                                   "unit": "m³", "qty": 0.30000000000000004, "price": 987654.321,
                                   "vol": [{"id": "v2", "ket": "Dikurangi bukaan", "kind": "n", "n": -1, "p": 1.8, "l": 1.5}],
                                   "volTables": [{"id": "VT-2", "name": "Kolom", "schema": 1,
                                                  "columns": [{"id": "C-A", "name": "A", "type": "number", "dec": 2},
                                                              {"id": "C-B", "name": "B", "type": "formula", "role": "output"}],
                                                  "rows": [{"id": "R-2", "cells": {"C-A": {"raw": "1,5", "value": 1.5},
                                                                                    "C-B": {"raw": "=1,5*2", "value": 3}}}],
                                                  "outputColumnId": "C-B"}],
                                   "activeVolTableId": "VT-2"}],
                        "notes": {"B-1": "catatan sheet nonaktif"}, "sched": {}, "prog": {}, "act": {},
                        "hasModel": false, "locked": true, "revision": 7
                    },
                    "R3": {
                        "id": "P-G0-01-R3",
                        "info": {"schema": 8, "name": "Gedung Simulasi B", "overhead": 3, "profit": 8, "ppn": 11},
                        "items": [{"id": "C-1", "level": 0, "type": "item", "name": "Dinding",
                                   "unit": "m²", "qty": 12.5, "price": 250000, "priceExpr": "=12,5*20000"}],
                        "notes": {}, "sched": {}, "prog": {}, "act": {}, "hasModel": false, "revision": 2
                    }
                }
            }
        }
    })
    .to_string()
}

#[test]
fn simpan_buka_ulang_mempertahankan_seluruh_data() {
    let dir = mk_dir("utuh");
    let file = dir.join("proyek.trnext.json");
    let body = payload_lengkap(9, "UTUH");
    let hash = sha256_hex(body.as_bytes());
    let w = write_project_file_atomic(&file, &body, Some(&hash)).unwrap();
    assert_eq!(w.sha256, hash);
    let r = read_project_file(&file).unwrap();
    assert_eq!(r.content, body, "isi harus dibuka ulang persis");
    assert_eq!(r.sha256, hash);
    // Setiap data yang diwajibkan G0-01 hadir setelah buka ulang.
    for wajib in [
        "P-G0-01-UTAMA", "revisionHistory", "snapshotProyek", "\"analyses\"", "\"priceOv\"",
        "protectedPrices", "\"overhead\":5", "\"ppn\":11", "\"notes\"", "multiRab", "sheets",
        "Gedung Simulasi A", "Gedung Simulasi B", "priceExpr", "volTables", "\"params\"",
        "0.30000000000000004", "987654.321", "1293.991",
    ] {
        assert!(r.content.contains(wajib), "data hilang setelah buka ulang: {wajib}");
    }
    assert!(sisa_berkas(&dir).is_empty(), "sisa: {:?}", sisa_berkas(&dir));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn simpan_sebagai_menulis_tujuan_baru_tanpa_mengubah_asal() {
    let dir = mk_dir("save-as");
    let asal = dir.join("asal.trnext.json");
    let tujuan = dir.join("salinan.trnext.json");
    let a = payload_lengkap(1, "ASAL");
    let b = payload_lengkap(2, "SALINAN");
    write_project_file_atomic(&asal, &a, None).unwrap();
    let hash_asal = hash_file(&asal);
    write_project_file_atomic(&tujuan, &b, None).unwrap();
    assert_eq!(hash_file(&asal), hash_asal, "Simpan Sebagai tidak boleh mengubah asal");
    assert_eq!(read_project_file(&tujuan).unwrap().content, b);
    assert!(sisa_berkas(&dir).is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn pembatalan_checksum_salah_tidak_menyentuh_berkas() {
    let dir = mk_dir("batal");
    let file = dir.join("proyek.trnext.json");
    let a = payload_lengkap(1, "LAMA");
    write_project_file_atomic(&file, &a, None).unwrap();
    let hash_lama = hash_file(&file);
    let b = payload_lengkap(2, "BARU");
    let sha_salah = sha256_hex(a.as_bytes());
    let e = write_project_file_atomic(&file, &b, Some(&sha_salah)).unwrap_err();
    assert!(e.contains("Checksum"), "{e}");
    assert_eq!(hash_file(&file), hash_lama, "pembatalan tidak boleh mengubah berkas");
    // Tujuan yang belum ada: pembatalan tidak boleh membuat berkas.
    let baru = dir.join("belum-ada.trnext.json");
    assert!(write_project_file_atomic(&baru, &b, Some(&sha_salah)).is_err());
    assert!(!baru.exists());
    assert!(sisa_berkas(&dir).is_empty(), "sisa: {:?}", sisa_berkas(&dir));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn akses_ditolak_berkas_readonly_asal_utuh() {
    let dir = mk_dir("readonly");
    let file = dir.join("proyek.trnext.json");
    let a = payload_lengkap(1, "LAMA");
    write_project_file_atomic(&file, &a, None).unwrap();
    let hash_lama = hash_file(&file);
    let mut perm = fs::metadata(&file).unwrap().permissions();
    perm.set_readonly(true);
    fs::set_permissions(&file, perm).unwrap();
    let b = payload_lengkap(2, "BARU");
    let hasil = write_project_file_atomic(&file, &b, None);
    let mut perm = fs::metadata(&file).unwrap().permissions();
    perm.set_readonly(false);
    fs::set_permissions(&file, perm).unwrap();
    let e = hasil.unwrap_err();
    assert!(e.contains("Gagal") || e.contains("ditolak"), "{e}");
    assert_eq!(hash_file(&file), hash_lama, "berkas asal harus utuh saat akses ditolak");
    assert!(sisa_berkas(&dir).is_empty(), "sisa: {:?}", sisa_berkas(&dir));
    let _ = fs::remove_dir_all(&dir);
}

#[cfg(windows)]
#[test]
fn akses_ditolak_berkas_dikunci_proses_lain() {
    use std::os::windows::fs::OpenOptionsExt;
    let dir = mk_dir("terkunci");
    let file = dir.join("proyek.trnext.json");
    let a = payload_lengkap(1, "LAMA");
    write_project_file_atomic(&file, &a, None).unwrap();
    let hash_lama = hash_file(&file);
    let kunci = fs::OpenOptions::new().read(true).share_mode(0).open(&file).unwrap();
    let b = payload_lengkap(2, "BARU");
    let e = write_project_file_atomic(&file, &b, None).unwrap_err();
    drop(kunci);
    assert!(e.contains("Gagal") || e.contains("cadangan"), "{e}");
    assert_eq!(hash_file(&file), hash_lama);
    assert!(sisa_berkas(&dir).is_empty(), "sisa: {:?}", sisa_berkas(&dir));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn berkas_rusak_dan_terpotong_ditolak_saat_dibuka() {
    let dir = mk_dir("rusak");
    let sah = payload_lengkap(1, "SAH");
    let file_sah = dir.join("sah.trnext.json");
    write_project_file_atomic(&file_sah, &sah, None).unwrap();
    let hash_sah = hash_file(&file_sah);

    let terpotong = dir.join("terpotong.trnext.json");
    fs::write(&terpotong, &sah[..sah.len() / 2]).unwrap();
    assert!(read_project_file(&terpotong).is_err(), "JSON terpotong harus ditolak");

    let rusak = dir.join("rusak.trnext.json");
    let mut bytes = sah.clone().into_bytes();
    let pos = bytes.len() / 2;
    bytes[pos] ^= 0xff;
    fs::write(&rusak, &bytes).unwrap();
    assert!(read_project_file(&rusak).is_err(), "byte rusak harus ditolak");

    // Upaya tulis balik dengan checksum salah tidak menimpa berkas rusak.
    let sebelum = fs::read(&rusak).unwrap();
    assert!(write_project_file_atomic(&rusak, &sah, Some("0000")).is_err());
    assert_eq!(fs::read(&rusak).unwrap(), sebelum);
    assert_eq!(hash_file(&file_sah), hash_sah, "berkas sah lain tidak tersentuh");
    // Buka ulang berkas sah tetap utuh.
    assert_eq!(read_project_file(&file_sah).unwrap().content, sah);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn dua_penulis_bersamaan_tidak_menghasilkan_berkas_campuran() {
    let dir = mk_dir("dua-penulis");
    let file = dir.join("proyek.trnext.json");
    let awal = payload_lengkap(0, "AWAL");
    write_project_file_atomic(&file, &awal, None).unwrap();
    let exe = env!("CARGO_BIN_EXE_g0-writer");
    let mut anak = Vec::new();
    for id in ["W1", "W2"] {
        anak.push(
            Command::new(exe)
                .arg(&file)
                .arg(id)
                .arg("8")
                .spawn()
                .expect("spawn penulis"),
        );
    }
    let mut status = Vec::new();
    for a in anak {
        status.push(a.wait_with_output().unwrap().status);
    }
    // Hasil akhir harus salah satu payload UTUH milik penulis, bukan campuran.
    let isi = fs::read_to_string(&file).unwrap();
    let v: serde_json::Value = serde_json::from_str(&isi).expect("harus JSON utuh");
    let id = v["project"]["items"][0]["id"].as_str().unwrap();
    assert!(id == "W1" || id == "W2", "id tak dikenal: {id}");
    assert!(validate_json_envelope(&isi).is_ok());
    assert_eq!(sha256_hex(isi.as_bytes()), hash_file(&file));
    // Tidak ada sisa sementara setelah semua proses selesai.
    assert!(sisa_berkas(&dir).is_empty(), "sisa: {:?}", sisa_berkas(&dir));
    eprintln!("status penulis: {status:?}; pemenang: {id}");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn proses_dibunuh_saat_menulis_tidak_merusak_berkas_lama() {
    let dir = mk_dir("crash");
    let file = dir.join("proyek.trnext.json");
    let awal = payload_lengkap(0, "AWAL");
    write_project_file_atomic(&file, &awal, None).unwrap();
    let hash_awal = hash_file(&file);
    let exe = env!("CARGO_BIN_EXE_g0-writer");
    let mut anak = Command::new(exe)
        .arg(&file)
        .arg("CRASH")
        .arg("--crash-padat")
        .spawn()
        .expect("spawn");
    std::thread::sleep(Duration::from_millis(350));
    anak.kill().expect("kill");
    let _ = anak.wait();
    assert_eq!(hash_file(&file), hash_awal, "berkas lama tidak boleh berubah saat crash");
    assert_eq!(read_project_file(&file).unwrap().content, awal);
    // Pemulihan: penulisan berikutnya berhasil dan berkas sah.
    let baru = payload_lengkap(3, "PULIH");
    write_project_file_atomic(&file, &baru, None).unwrap();
    assert_eq!(read_project_file(&file).unwrap().content, baru);
    let _ = fs::remove_dir_all(&dir);
}
