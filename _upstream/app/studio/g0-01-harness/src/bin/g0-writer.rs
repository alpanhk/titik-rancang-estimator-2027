//! Penulis proyek untuk uji lintas-proses G0-01.
//!
//! Mode:
//!   g0-writer <path> <id> <iterasi>          tulis berulang lewat jalur produksi
//!   g0-writer <path> <id> --crash-padat     tulis berkas sementara lambat lalu diam
//!
//! `--crash-padat` meniru proses yang dibunuh di tengah penulisan: berkas
//! sementara (pola nama sama dengan produksi) ditulis sebagian, data target
//! TIDAK pernah diganti. Induk tes membunuh proses ini lalu memeriksa target.

use g0_01_harness::n2storage::{sha256_hex, write_project_file_atomic};
use std::io::Write;
use std::path::PathBuf;
use std::time::Duration;

fn payload(id: &str, iterasi: usize) -> String {
    // Ukuran cukup besar agar penulisan nyata (bukan satu halaman) dan rawan
    // potong di tengah, tetap valid sebagai amplop proyek.
    let isi = format!("{id}-{iterasi}-{}", "x".repeat(256 * 1024));
    serde_json::json!({
        "schema": 6,
        "project": {
            "id": "P-G0-01",
            "items": [{"id": id, "type": "item", "name": id, "qty": iterasi as f64 + 0.25,
                       "priceExpr": "=2*1.5", "payload": isi}]
        }
    })
    .to_string()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = PathBuf::from(&args[1]);
    let id = args[2].clone();
    if args.get(3).map(String::as_str) == Some("--crash-padat") {
        let nama = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("proyek.trnext.json");
        let tmp = path.with_file_name(format!(
            ".{nama}.tmp.crash.{}.{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.subsec_nanos())
                .unwrap_or(0)
        ));
        let mut f = std::fs::File::create(&tmp).expect("buat temp");
        let body = payload(&id, 0);
        let bytes = body.as_bytes();
        // Tulis 8 potongan perlahan; induk membunuh di tengah.
        for potong in bytes.chunks(bytes.len() / 8 + 1) {
            f.write_all(potong).expect("tulis potongan");
            f.flush().expect("flush");
            std::thread::sleep(Duration::from_millis(120));
        }
        // Tidak pernah sampai sini bila dibunuh seperti yang diharapkan.
        std::fs::rename(&tmp, &path).expect("rename");
        return;
    }
    let iterasi: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(1);
    for i in 0..iterasi {
        let body = payload(&id, i);
        write_project_file_atomic(&path, &body, Some(&sha256_hex(body.as_bytes())))
            .unwrap_or_else(|e| panic!("gagal tulis {i}: {e}"));
    }
}
