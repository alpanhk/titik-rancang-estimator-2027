//! Harness pemulihan 100x L97 atas SALINAN sintetis (folder kerja lot).
//!
//! Mode:
//! - `aggregate <work_root> <log_path>`: 100 percobaan (25 per kelas galat)
//!   tujuan-sudah-ada / berkas-terkunci / disk-penuh-tiruan / kill-saat-tulis.
//!   Invariant tiap percobaan: simpanan terkonfirmasi terakhir TIDAK hilang
//!   (terbaca engine kanonis sesudah pemulihan jurnal, revisi & total utuh)
//!   dan tidak ada tujuan parsial-korup yang terbit.
//! - `child-revision <tre3> <progress>`: anak loop revisi atas berkas yang
//!   SUDAH terkonfirmasi v1 (dibuat induk), untuk kelas kill-saat-tulis.
//! - `child-migrate <src.json> <out_dir> <progress> <start_k>`: anak migrasi
//!   .tre3 baru mulai nomor start_k.
//! - `demo-hash <dir>`: fixture deterministik + SHA-256 asal sebelum/sesudah.
//!
//! Metode simulasi dinyatakan apa adanya di tiap baris log; harness ini TIDAK
//! mengklaim disk fisik benar-benar penuh atau Revit/Windows hidup.
//!
//! Riwayat run-1 (evidence/harness-100x-run1.log, 75 PASS / 25 FAIL): semua
//! FAIL di kelas kill karena delay selalu kena sebelum save pertama anak
//! terkonfirmasi, sumber migrasi tertimpa nama berkas yang sama, dan
//! `engine::read` read-only gagal pada jurnal panas (trial 019/043). Run-2
//! memperbaiki ketiga hal itu: induk membuat baseline terkonfirmasi dulu,
//! sumber besar bernama lain, dan baca lewat pemulihan jurnal.

use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

// ---------- util ----------

fn sha(path: &Path) -> String {
    next_migrate_copy::sha256_hex(&std::fs::read(path).unwrap())
}

fn write_progress(path: &Path, rev: u64) {
    // Tulis temp + rename agar pembaca tak pernah melihat angka setengah.
    let tmp = path.with_extension("progress.tmp");
    std::fs::write(&tmp, rev.to_string()).unwrap();
    let _ = std::fs::remove_file(path);
    std::fs::rename(&tmp, path).unwrap();
}

fn read_progress(path: &Path) -> u64 {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0)
}

fn journal_path(tre3: &Path) -> PathBuf {
    let mut s = tre3.as_os_str().to_os_string();
    s.push("-journal");
    PathBuf::from(s)
}

/// Sumber Next sintetis: item langsung bervolume `n`. Total harapan dihitung
/// pemanggil dengan urutan yang sama: sum(2*(1000+k)), PPN 11% tanpa NONPPN.
fn synthetic_source(dir: &Path, n_items: usize, file_name: &str) -> (PathBuf, f64) {
    let mut items = Vec::new();
    let mut direct = 0f64;
    for k in 0..n_items {
        let price = 1000.0 + k as f64;
        direct += 2.0 * price;
        items.push(serde_json::json!({
            "id": format!("i{k}"), "level": 1, "type": "item",
            "name": format!("Item sintetis {k}"), "unit": "m2",
            "price": price, "source": "Harness L97",
            "vol": [{"id": format!("v{k}"), "ket": "uji", "kind": "n", "n": 2}]
        }));
    }
    let v = serde_json::json!({
        "app": "next", "schema": 6, "exportedAt": "2026-01-01T00:00:00Z",
        "generator": "Harness L97",
        "info": {"schema":6,"name":"Proyek Harness L97","lokasi":"Kota Uji","tahun":2026,
                 "pemilik":"Penguji","overhead":0,"profit":0,"ppn":11,"durasi":1,"minggu":0,
                 "luas":0,"lantai":1,"sumberHarga":"Uji","acuan":"","priceBookId":""},
        "items": items
    });
    let src = dir.join(file_name);
    std::fs::write(&src, v.to_string()).unwrap();
    (src, direct * 1.11)
}

fn revision_project() -> tr_estimator::Project {
    let mut p = tr_estimator::Project {
        name: "Rev1".into(),
        address: "Uji".into(),
        tax: 11.0,
        ..Default::default()
    };
    for k in 0..600usize {
        p.items.push(tr_estimator::Item {
            id: format!("i{k}"),
            code: format!("K{k}"),
            name: format!("Item {k}"),
            unit: "m2".into(),
            price: 1000.0 + k as f64,
            source: "Uji".into(),
            details: vec![tr_estimator::Detail {
                qty: 2.0, location: String::new(), note: String::new(),
            }],
            ..Default::default()
        });
    }
    p
}

fn read_ok_total(path: &Path, expected_total: f64) -> Result<u64, String> {
    let p = next_migrate_copy::tre3::engine_read_recovered(path)?;
    if (p.total() - expected_total).abs() > 0.01 {
        return Err(format!("total {} != harapan {expected_total}", p.total()));
    }
    Ok(p.revision)
}

// ---------- mode anak ----------

fn child_revision(tre3: &Path, progress: &Path) -> i32 {
    // Berkas v1 terkonfirmasi dibuat induk; anak melanjutkan revisi.
    let mut p = match next_migrate_copy::tre3::engine_read_recovered(tre3) {
        Ok(p) => p,
        Err(_) => return 1,
    };
    let mut rev = p.revision;
    loop {
        rev += 1;
        p.name = format!("Rev{rev}");
        if tr_estimator::engine::save(tre3, &mut p, "rev", false).is_err() {
            return 1;
        }
        write_progress(progress, rev);
        std::thread::sleep(Duration::from_millis(2));
        if rev > 100_000 { return 0; }
    }
}

fn child_migrate(src: &Path, out_dir: &Path, progress: &Path, start_k: u64) -> i32 {
    let mut k: u64 = start_k;
    loop {
        let dest = out_dir.join(format!("out-{k}.tre3"));
        match next_migrate_copy::tre3::migrate_to_tre3(src, &dest) {
            Ok(_) => write_progress(progress, k),
            Err(_) => return 1,
        }
        std::thread::sleep(Duration::from_millis(1));
        k += 1;
        if k > 100_000 { return 0; }
    }
}

fn demo_hash(dir: &Path) -> i32 {
    // Fixture deterministik (isi sama tiap jalan) untuk catatan hash asal.
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).unwrap();
    let (src, expected_total) = synthetic_source(dir, 600, "SumberHash.json");
    let before = sha(&src);
    let dest = dir.join("SumberHash.tre3");
    match next_migrate_copy::tre3::migrate_to_tre3(&src, &dest) {
        Ok(out) => {
            let after = sha(&src);
            let p = next_migrate_copy::tre3::engine_read_recovered(&dest).unwrap();
            println!("sumber={}", src.display());
            println!("sha256_asal_sebelum={before}");
            println!("sha256_asal_sesudah={after}");
            println!("sumber_tidak_berubah={}", before == after && out.source_unchanged);
            println!("tujuan={}", dest.display());
            println!("sha256_tre3={}", out.dest_sha256);
            println!("revisi={}", out.revision);
            println!("kesetaraan={}", out.equivalence["status"]);
            println!("total_harapan={expected_total} total_tre3={}", p.total());
            println!("status_loss={}", out.loss_report["status"]);
            0
        }
        Err(e) => {
            eprintln!("migrasi gagal: {e}");
            1
        }
    }
}

// ---------- agregat ----------

fn kill_child(child: &mut std::process::Child) {
    let _ = child.kill();
    let _ = child.wait();
}

fn trial_sudah_ada(dir: &Path, src: &Path, expected_total: f64) -> Result<String, String> {
    let dest = dir.join("base.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(src, &dest)
        .map_err(|e| format!("simpan awal gagal: {e}"))?;
    let stamped = sha(&dest);
    let src_sha = sha(src);
    let err = next_migrate_copy::tre3::migrate_to_tre3(src, &dest)
        .err().ok_or("migrasi kedua ke tujuan ada harus gagal")?;
    if !err.contains("sudah ada") { return Err(format!("pesan tak tepat: {err}")); }
    if sha(&dest) != stamped { return Err("tre3 terkonfirmasi berubah".into()); }
    if sha(src) != src_sha { return Err("sumber berubah".into()); }
    let rev = read_ok_total(&dest, expected_total)?;
    Ok(format!("rev={rev} hash_tetap=ya palsu_ditolak=ya"))
}

fn trial_terkunci(dir: &Path, src: &Path, expected_total: f64) -> Result<String, String> {
    let dest = dir.join("base.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(src, &dest)
        .map_err(|e| format!("simpan awal gagal: {e}"))?;
    let stamped = sha(&dest);
    let conn = rusqlite::Connection::open(&dest).map_err(|e| e.to_string())?;
    conn.execute_batch("BEGIN IMMEDIATE;").map_err(|e| e.to_string())?;
    let mut modified = tr_estimator::engine::read(&dest, None).map_err(|e| e.to_string())?;
    modified.name = "Penulis Terkunci".into();
    let res = tr_estimator::engine::save(&dest, &mut modified, "kunci", false);
    let _ = conn.execute_batch("ROLLBACK;");
    drop(conn);
    if res.is_ok() { return Err("save saat terkunci harus gagal".into()); }
    if sha(&dest) != stamped { return Err("tre3 berubah saat terkunci".into()); }
    let p = tr_estimator::engine::read(&dest, None).map_err(|e| e.to_string())?;
    if p.name == "Penulis Terkunci" { return Err("penulis terkunci menang".into()); }
    if (p.total() - expected_total).abs() > 0.01 { return Err("total berubah".into()); }
    Ok(format!("rev={} save_tertahan=ya hash_tetap=ya", p.revision))
}

fn trial_disk(dir: &Path, src: &Path, expected_total: f64, sub: usize) -> Result<String, String> {
    let base = dir.join("base.tre3");
    next_migrate_copy::tre3::migrate_to_tre3(src, &base)
        .map_err(|e| format!("simpan awal gagal: {e}"))?;
    let stamped = sha(&base);
    let dest = dir.join("baru.tre3");
    let (label, err) = match sub % 3 {
        0 => {
            let f = next_migrate_copy::tre3::SaveFaults {
                min_free_override: Some(0), ..Default::default()
            };
            ("pra-periksa-ruang override=0",
             next_migrate_copy::tre3::migrate_to_tre3_with_options(src, &dest, &f).err())
        }
        1 => {
            let f = next_migrate_copy::tre3::SaveFaults {
                truncate_temp_to: Some(64), ..Default::default()
            };
            ("temp-terpotong 64B gerbang-verifikasi",
             next_migrate_copy::tre3::migrate_to_tre3_with_options(src, &dest, &f).err())
        }
        _ => {
            let blocker = dir.join("blokir");
            std::fs::write(&blocker, "bukan direktori").map_err(|e| e.to_string())?;
            let dest2 = blocker.join("Anak").join("baru.tre3");
            ("induk-tujuan-berkas-biasa",
             next_migrate_copy::tre3::migrate_to_tre3(src, &dest2).err())
        }
    };
    let err = err.ok_or("percobaan disk harus gagal")?;
    let dest_path = if sub % 3 == 2 {
        dir.join("blokir").join("Anak").join("baru.tre3")
    } else { dest.clone() };
    if dest_path.exists() { return Err(format!("tujuan parsial terbit: {err}")); }
    if sha(&base) != stamped { return Err("base terkonfirmasi berubah".into()); }
    let rev = read_ok_total(&base, expected_total)?;
    Ok(format!("sub={} rev_base={rev} hash_base_tetap=ya detail={label}", err))
}

fn trial_kill(dir: &Path, src: &Path, expected_total: f64, sub: usize, seed: u64) -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // Jendela kill dibuat lebar (400-1800ms): run-2 membuktikan startup anak
    // dingin menelan <=280ms sehingga kill selalu kena sebelum save pertama
    // anak terkonfirmasi. Jendela ini memberi anak kesempatan beberapa save.
    let delay = Duration::from_millis(400 + (seed * 37) % 1400);
    if sub % 2 == 0 {
        // Baseline v1 terkonfirmasi oleh induk, BARU anak loop revisi di-kill.
        let dest = dir.join("base.tre3");
        let progress = dir.join("progress.txt");
        let mut seed_p = revision_project();
        tr_estimator::engine::save(&dest, &mut seed_p, "awal", true)
            .map_err(|e| format!("seed v1 gagal: {e:#}"))?;
        write_progress(&progress, 1);
        let mut child = Command::new(&exe)
            .args(["child-revision", &dest.to_string_lossy(), &progress.to_string_lossy()])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|e| e.to_string())?;
        std::thread::sleep(delay);
        kill_child(&mut child);
        let done = read_progress(&progress);
        if done < 1 { return Err("baseline tak terkonfirmasi (done<1)".into()); }
        let journal_before = journal_path(&dest).exists();
        let p = next_migrate_copy::tre3::engine_read_recovered(&dest)
            .map_err(|e| format!("baca pasca-kill gagal (done={done}): {e}"))?;
        if p.revision != done && p.revision != done + 1 {
            return Err(format!("revisi {} di luar jendela terkonfirmasi {done}..{}", p.revision, done + 1));
        }
        if p.name != format!("Rev{}", p.revision) {
            return Err(format!("nama {} tak cocok revisi {}", p.name, p.revision));
        }
        if (p.total() - expected_total).abs() > 0.01 {
            return Err(format!("total pasca-kill {} != {expected_total}", p.total()));
        }
        Ok(format!("mode=revisi delay_ms={} terkonfirmasi={done} revisi_terbaca={} jurnal_panas_sebelum_baca={journal_before}", delay.as_millis(), p.revision))
    } else {
        // Baseline out-1 terkonfirmasi oleh induk, anak migrasi mulai k=2.
        let (big_src, big_total) = synthetic_source(dir, 1200, "SumberBesar.json");
        let big_sha_before = sha(&big_src);
        let out_dir = dir.join("out");
        std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
        let progress = dir.join("progress.txt");
        let first = out_dir.join("out-1.tre3");
        next_migrate_copy::tre3::migrate_to_tre3(&big_src, &first)
            .map_err(|e| format!("seed out-1 gagal: {e}"))?;
        write_progress(&progress, 1);
        let mut child = Command::new(&exe)
            .args(["child-migrate", &big_src.to_string_lossy(), &out_dir.to_string_lossy(),
                   &progress.to_string_lossy(), "2"])
            .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null())
            .spawn().map_err(|e| e.to_string())?;
        std::thread::sleep(delay);
        kill_child(&mut child);
        if sha(&big_src) != big_sha_before { return Err("sumber besar berubah".into()); }
        let _ = src;
        let done = read_progress(&progress);
        if done < 1 { return Err("baseline migrasi tak terkonfirmasi (done<1)".into()); }
        for j in 1..=done {
            let f = out_dir.join(format!("out-{j}.tre3"));
            read_ok_total(&f, big_total)
                .map_err(|e| format!("out-{j} tak utuh: {e}"))?;
        }
        let next_path = out_dir.join(format!("out-{}.tre3", done + 1));
        if next_path.exists() {
            // Boleh ada hanya bila UTUH (penerbitan atomik), tak boleh korup.
            read_ok_total(&next_path, big_total)
                .map_err(|e| format!("out-{} parsial terbit: {e}", done + 1))?;
        }
        let orphans = std::fs::read_dir(&out_dir).map(|rd| rd.filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".l97tmp")).count())
            .unwrap_or(0);
        // Coba ulang normal membersihkan temp yatim.
        let retry = out_dir.join("out-retry.tre3");
        next_migrate_copy::tre3::migrate_to_tre3(&big_src, &retry)
            .map_err(|e| format!("coba ulang pasca-kill gagal: {e}"))?;
        let leftovers = std::fs::read_dir(&out_dir).map(|rd| rd.filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().starts_with(".l97tmp")).count())
            .unwrap_or(0);
        if leftovers > 0 { return Err(format!("temp yatim tersisa {leftovers}")); }
        Ok(format!("mode=migrasi delay_ms={} terkonfirmasi={done} yatim_saat_kill={orphans} bersih_sesudah_retry=ya", delay.as_millis()))
    }
}

fn aggregate(work_root: &Path, log_path: &Path) -> i32 {
    let _ = std::fs::remove_dir_all(work_root);
    std::fs::create_dir_all(work_root).unwrap();
    if let Some(parent) = log_path.parent() { let _ = std::fs::create_dir_all(parent); }
    let mut log = std::fs::OpenOptions::new().create(true).write(true).truncate(true)
        .open(log_path).unwrap();
    let mut pass = 0u32;
    let mut fail = 0u32;
    for i in 0..100usize {
        let dir = work_root.join(format!("trial-{i:03}"));
        std::fs::create_dir_all(&dir).unwrap();
        let (src, expected_total) = synthetic_source(&dir, 600, "SumberHarness.json");
        let src_sha_before = sha(&src);
        let (mode, result) = match i % 4 {
            0 => ("tujuan-sudah-ada", trial_sudah_ada(&dir, &src, expected_total)),
            1 => ("berkas-terkunci", trial_terkunci(&dir, &src, expected_total)),
            2 => ("disk-penuh-tiruan", trial_disk(&dir, &src, expected_total, i / 4)),
            _ => ("kill-saat-tulis", trial_kill(&dir, &src, expected_total, i / 4, i as u64)),
        };
        let src_ok = sha(&src) == src_sha_before;
        let (hasil, detail) = match result {
            Ok(d) if src_ok => ("PASS", d),
            Ok(d) => ("FAIL", format!("SUMBER BERUBAH {d}")),
            Err(e) => ("FAIL", e),
        };
        if hasil == "PASS" { pass += 1; } else { fail += 1; }
        let line = format!("trial={i:03} mode={mode} hasil={hasil} sumber_tetap={src_ok} {detail}\n");
        let _ = log.write_all(line.as_bytes());
        let _ = log.flush();
        print!("{line}");
        if fail == 0 { let _ = std::fs::remove_dir_all(&dir); }
    }
    let summary = format!("RINGKASAN total=100 pass={pass} fail={fail}\n");
    let _ = log.write_all(summary.as_bytes());
    print!("{summary}");
    if fail == 0 {
        let _ = std::fs::remove_dir_all(work_root);
        0
    } else {
        1
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let code = match args.get(1).map(|s| s.as_str()) {
        Some("child-revision") => child_revision(Path::new(&args[2]), Path::new(&args[3])),
        Some("child-migrate") => child_migrate(Path::new(&args[2]), Path::new(&args[3]), Path::new(&args[4]), args[5].parse().unwrap_or(2)),
        Some("demo-hash") => demo_hash(Path::new(&args[2])),
        Some("aggregate") => aggregate(Path::new(&args[2]), Path::new(&args[3])),
        _ => {
            eprintln!("pakai: aggregate <work_root> <log> | child-revision <tre3> <progress> | child-migrate <src> <out_dir> <progress> <start> | demo-hash <dir>");
            2
        }
    };
    std::process::exit(code);
}
