//! Skenario persiapan WINDOW_PLAN untuk dual monitor, DPI, dan pemulihan.
//!
//! Semua monitor di sini SINTETIS: skenario menguji keputusan murni inti O15
//! (`normalize_monitors`, `pick_monitor`, `rebind_monitor`, `place_window`,
//! `monitor_for_bounds`, registri jendela). Tidak ada jendela GUI yang dibuka,
//! tidak ada perangkat nyata yang diubah, dan tidak ada PASS produk yang diberi.
//!
//! Nama tes berawalan `sNN_` dan dirujuk oleh `scripts/window-plan/device-matrix.json`.

use window_plan_harness::window_o15 as o15;
use o15::*;

// ---------- pembantu ----------

fn raw(name: &str, x: i32, y: i32, w: u32, h: u32, scale: f64, primary: bool) -> RawMonitor {
    RawMonitor {
        name: Some(name.into()),
        x,
        y,
        width: w,
        height: h,
        work_x: x,
        work_y: y,
        work_width: w,
        work_height: h,
        scale_factor: scale,
        primary,
    }
}

fn satu(name: &str, x: i32, y: i32, w: u32, h: u32, scale: f64) -> MonitorInfo {
    normalize_monitors(vec![raw(name, x, y, w, h, scale, true)]).remove(0)
}

/// Dua monitor berdampingan: utama 1920x1080 di (0,0), kedua 1280x1024 di (1920,0).
fn dua(scale_a: f64, scale_b: f64) -> Vec<MonitorInfo> {
    normalize_monitors(vec![
        raw("Utama", 0, 0, 1920, 1080, scale_a, true),
        raw("Kedua", 1920, 0, 1280, 1024, scale_b, false),
    ])
}

fn key(project: &str, kind: WindowKind, target: &str) -> WindowKey {
    WindowKey::new(project, kind, target).unwrap()
}

fn buka(reg: &mut WindowRegistry, project: &str, target: &str) -> WindowRecord {
    match reg.open(key(project, WindowKind::Sheet, target), None, None).unwrap() {
        OpenOutcome::Created(r) | OpenOutcome::Reused(r) => r,
    }
}

/// Jendela sepenuhnya berada di area kerja monitor.
fn di_dalam(b: Bounds, m: &MonitorInfo) -> bool {
    b.x >= m.work_x
        && b.y >= m.work_y
        && i64::from(b.x) + i64::from(b.width) <= i64::from(m.work_x) + i64::from(m.work_width)
        && i64::from(b.y) + i64::from(b.height) <= i64::from(m.work_y) + i64::from(m.work_height)
}

/// Bagian jendela yang terlihat di area kerja monitor (lebar, tinggi).
fn terlihat(b: Bounds, m: &MonitorInfo) -> (i64, i64) {
    let x1 = i64::from(b.x).max(i64::from(m.work_x));
    let y1 = i64::from(b.y).max(i64::from(m.work_y));
    let x2 = (i64::from(b.x) + i64::from(b.width))
        .min(i64::from(m.work_x) + i64::from(m.work_width));
    let y2 = (i64::from(b.y) + i64::from(b.height))
        .min(i64::from(m.work_y) + i64::from(m.work_height));
    (0.max(x2 - x1), 0.max(y2 - y1))
}

// ---------- s01..s03: matriks layar dasar ----------

#[test]
fn s01_satu_monitor_100_persen() {
    let m = satu("Utama", 0, 0, 1920, 1080, 1.0);
    assert_eq!(m.scale_factor, 1.0);
    assert!(m.primary);
    let b = place_window(&m, 960.0, 720.0, None);
    assert_eq!(b, Bounds { x: 480, y: 180, width: 960, height: 720 });
    assert!(di_dalam(b, &m));
    assert_eq!(monitor_for_bounds(&[m.clone()], b).as_deref(), Some("Utama"));
    assert_eq!(logical_to_physical(960.0, 1.0), 960);
}

#[test]
fn s02_dua_monitor_dpi_sama() {
    let list = dua(1.0, 1.0);
    assert_eq!(list.len(), 2);
    assert_eq!(list.iter().filter(|m| m.primary).count(), 1);
    assert_eq!(pick_monitor(&list, Some("Kedua")).unwrap().id, "Kedua");
    assert_eq!(pick_monitor(&list, None).unwrap().id, "Utama");

    let kedua = &list[1];
    let b = place_window(kedua, 960.0, 720.0, None);
    // Area kerja 1280x1024: tengah = 1920 + (1280-960)/2, (1024-720)/2.
    assert_eq!(b, Bounds { x: 2080, y: 152, width: 960, height: 720 });
    assert!(di_dalam(b, kedua));
    assert_eq!(monitor_for_bounds(&list, b).as_deref(), Some("Kedua"));
}

#[test]
fn s03_dua_monitor_dpi_campuran() {
    let list = normalize_monitors(vec![
        RawMonitor { work_height: 1040, ..raw("Utama", 0, 0, 1920, 1080, 1.25, true) },
        RawMonitor { work_height: 1400, ..raw("Kedua", 1920, 0, 2560, 1440, 2.0, false) },
    ]);
    let a = &list[0];
    let b = &list[1];

    let ba = place_window(a, 960.0, 720.0, None);
    assert_eq!(ba.width, 1200); // 960 * 1.25
    assert_eq!(ba.height, 900);
    assert_eq!((ba.x, ba.y), (360, 70)); // (1920-1200)/2, (1040-900)/2
    assert!(di_dalam(ba, a));

    let bb = place_window(b, 960.0, 720.0, None);
    assert_eq!(bb.width, 1920); // 960 * 2.0
    assert_eq!(bb.height, 1400); // 1440 dijepit area kerja
    assert_eq!((bb.x, bb.y), (2240, 0));
    assert!(di_dalam(bb, b));

    // Pindah dari monitor 125% ke 200%: posisi lama tidak terlihat di monitor baru,
    // jadi jendela ditengahkan ulang (tidak dibiarkan di luar layar).
    let pindah = place_window(b, 960.0, 720.0, Some(ba));
    assert_eq!((pindah.x, pindah.y), (2240, 0));
    assert_eq!(monitor_for_bounds(&list, pindah).as_deref(), Some("Kedua"));
}

// ---------- s04..s07: pemulihan monitor dan DPI ----------

#[test]
fn s04_monitor_dilepas_jendela_dipulihkan() {
    let sebelum = dua(1.0, 1.5);
    let kedua = &sebelum[1];
    let lama = place_window(kedua, 800.0, 600.0, None);
    // 800x600 pada 150% = 1200x900; ditengahkan di area kerja 1280x1024.
    assert_eq!(lama, Bounds { x: 1960, y: 62, width: 1200, height: 900 });

    // Monitor kedua dicabut: hanya monitor utama yang tersisa.
    let sesudah = normalize_monitors(vec![raw("Utama", 0, 0, 1920, 1080, 1.0, true)]);
    assert_eq!(rebind_monitor(&sesudah, Some("Kedua")).as_deref(), Some("Utama"));
    // Id eksplisit yang hilang tetap galat jujur, bukan pindah diam-diam.
    assert!(pick_monitor(&sesudah, Some("Kedua")).is_err());
    assert_eq!(monitor_for_bounds(&sesudah, lama).as_deref(), Some("Utama"));

    let baru = place_window(&sesudah[0], 800.0, 600.0, Some(lama));
    assert!(di_dalam(baru, &sesudah[0]));
    assert_eq!((baru.x, baru.y), (560, 240)); // ditengahkan, bukan di x=1960

    // Registri: monitor lama diganti monitor yang masih ada.
    let mut reg = WindowRegistry::new();
    let rec = buka(&mut reg, "P-1", "S-1");
    reg.set_monitor(&rec.label, Some("Kedua".into()), Some(lama)).unwrap();
    let rec = reg.get(&rec.label).unwrap().clone();
    let id = rebind_monitor(&sesudah, rec.monitor_id.as_deref()).unwrap();
    let rec = reg.set_monitor(&rec.label, Some(id.clone()), Some(baru)).unwrap();
    assert_eq!(rec.monitor_id.as_deref(), Some("Utama"));
    assert_eq!(rec.bounds, Some(baru));

    // Tanpa monitor sama sekali: tidak ada id yang dapat dipakai.
    assert_eq!(rebind_monitor(&[], Some("Kedua")), None);
    assert_eq!(monitor_for_bounds(&[], baru), None);
    assert!(pick_monitor(&[], None).is_err());

    // Monitor kembali: id lama dipakai lagi bila tersedia.
    let pulih = dua(1.0, 1.5);
    assert_eq!(rebind_monitor(&pulih, Some("Kedua")).as_deref(), Some("Kedua"));
}

#[test]
fn s05_monitor_negatif_dan_portrait() {
    let list = normalize_monitors(vec![
        RawMonitor { work_height: 1040, ..raw("Utama", 0, 0, 1920, 1080, 1.0, true) },
        RawMonitor { work_height: 1880, ..raw("Kiri", -1080, 0, 1080, 1920, 1.25, false) },
        RawMonitor { work_height: 1040, ..raw("Atas", 0, -1080, 1920, 1080, 1.0, false) },
    ]);
    assert_eq!(list.len(), 3);
    let kiri = &list[1];
    let b = place_window(kiri, 960.0, 720.0, None);
    assert_eq!(b.width, 1080); // 1200 dijepit lebar area kerja
    assert_eq!(b.height, 900);
    assert_eq!(b.x, -1080);
    assert!(di_dalam(b, kiri));
    assert_eq!(monitor_for_bounds(&list, b).as_deref(), Some("Kiri"));

    let atas = &list[2];
    let c = place_window(atas, 960.0, 720.0, None);
    assert!(c.y >= -1080 && c.y + c.height as i32 <= 0);
    assert!(di_dalam(c, atas));
    assert_eq!(monitor_for_bounds(&list, c).as_deref(), Some("Atas"));
}

#[test]
fn s06_area_kerja_tidak_valid_dinormalkan() {
    let list = normalize_monitors(vec![
        // Area kerja keluar batas monitor: dijepit ke irisan yang valid.
        RawMonitor {
            work_x: 1900,
            work_y: -100,
            work_width: 1000,
            work_height: 800,
            ..raw("Utama", 1920, -200, 1600, 900, 1.0, true)
        },
        // Area kerja nol: pakai seluruh batas monitor.
        RawMonitor { work_width: 0, work_height: 0, ..raw("Kedua", 0, 0, 800, 600, 1.0, false) },
        // Monitor berukuran nol dibuang.
        raw("Rusak", 5000, 0, 0, 0, 1.0, false),
    ]);
    assert_eq!(list.len(), 2);
    assert_eq!((list[0].work_x, list[0].work_y, list[0].work_width, list[0].work_height), (1920, -100, 980, 800));
    assert_eq!((list[1].work_x, list[1].work_y, list[1].work_width, list[1].work_height), (0, 0, 800, 600));

    // Nama ganda tetap mendapat id unik; tepat satu primary meski tidak ada yang ditandai.
    let ganda = normalize_monitors(vec![
        raw("Sama", 0, 0, 800, 600, 1.0, false),
        raw("Sama", 800, 0, 800, 600, 1.0, false),
    ]);
    assert_eq!(ganda[0].id, "Sama");
    assert_eq!(ganda[1].id, "Sama-2");
    assert_eq!(ganda.iter().filter(|m| m.primary).count(), 1);
    assert!(ganda[0].primary); // monitor pertama yang memuat titik (0,0)
}

#[test]
fn s07_skala_berubah_saat_aplikasi_terbuka() {
    let m100 = satu("HiDPI", 0, 0, 2560, 1440, 1.0);
    let b100 = place_window(&m100, 960.0, 720.0, None);
    assert_eq!(b100, Bounds { x: 800, y: 360, width: 960, height: 720 });

    let m150 = satu("HiDPI", 0, 0, 2560, 1440, 1.5);
    let b150 = place_window(&m150, 960.0, 720.0, None);
    assert_eq!(b150, Bounds { x: 560, y: 180, width: 1440, height: 1080 });

    // Posisi lama dipakai lagi bila masih terlihat, tetapi ukuran mengikuti DPI baru.
    let pakai_lama = place_window(&m150, 960.0, 720.0, Some(b100));
    assert_eq!(pakai_lama.width, 1440);
    assert_eq!(pakai_lama.height, 1080);
    assert_eq!(pakai_lama.x, 800);
    assert_eq!(pakai_lama.y, 360); // 360 > max_y 360? max_y = 1440-1080 = 360
    assert!(di_dalam(pakai_lama, &m150));

    // Skala tidak masuk akal dijinakkan.
    assert_eq!(sanitize_scale(0.0), 1.0);
    assert_eq!(sanitize_scale(f64::NAN), 1.0);
    assert_eq!(sanitize_scale(100.0), MAX_SCALE);
    assert_eq!(sanitize_scale(0.1), MIN_SCALE);
}

// ---------- s08..s09: pemulihan registri jendela ----------

#[test]
fn s08_registri_pulih_dari_tutup_terputus() {
    let mut reg = WindowRegistry::new();
    let a = buka(&mut reg, "P-1", "S-1");
    let b = buka(&mut reg, "P-1", "S-2");
    buka(&mut reg, "P-2", "S-1");
    let bounds = Bounds { x: 10, y: 20, width: 800, height: 600 };
    reg.set_monitor(&b.label, Some("Kedua".into()), Some(bounds)).unwrap();

    // Tutup fase satu: posisi tidak boleh berubah lagi.
    let t = reg.request_close(&b.label, CloseReason::Close).unwrap();
    assert!(reg.set_monitor(&b.label, None, None).is_err());
    // Batal: jendela kembali terbuka dan posisi dapat diperbarui.
    reg.cancel_close(&b.label, t.token).unwrap();
    let moved = reg.set_monitor(&b.label, Some("Utama".into()), Some(bounds)).unwrap();
    assert_eq!(moved.monitor_id.as_deref(), Some("Utama"));
    // Token lama tidak berlaku setelah batal.
    assert!(reg.confirm_close(&b.label, t.token).is_err());

    // Tutup proyek: hanya jendela proyek itu yang dibersihkan.
    let removed = reg.close_project("P-1");
    assert_eq!(removed.len(), 2);
    assert_eq!(reg.len(), 1);
    assert_eq!(reg.by_project("P-2").len(), 1);
    assert!(reg.force_close(&a.label).is_err()); // sudah dihapus

    // "Buka ulang aplikasi": registri baru, kunci sama dibuka lagi lalu monitor dipulihkan.
    let sesudah = normalize_monitors(vec![raw("Utama", 0, 0, 1920, 1080, 1.0, true)]);
    let mut reg2 = WindowRegistry::new();
    let r2 = buka(&mut reg2, "P-1", "S-1");
    assert_eq!(r2.monitor_id, None);
    let id = rebind_monitor(&sesudah, Some("Kedua")).unwrap();
    let r2 = reg2.set_monitor(&r2.label, Some(id), Some(bounds)).unwrap();
    assert_eq!(r2.monitor_id.as_deref(), Some("Utama"));
}

#[test]
fn s09_dua_jendela_pada_monitor_yang_dilepas() {
    let sebelum = dua(1.0, 1.5);
    let sesudah = normalize_monitors(vec![raw("Utama", 0, 0, 1920, 1080, 1.0, true)]);
    let mut reg = WindowRegistry::new();
    let mut labels = Vec::new();
    for target in ["S-1", "S-2"] {
        let r = buka(&mut reg, "P-1", target);
        let b = place_window(&sebelum[1], 800.0, 600.0, None);
        reg.set_monitor(&r.label, Some("Kedua".into()), Some(b)).unwrap();
        labels.push(r.label);
    }
    for label in labels {
        let rec = reg.get(&label).unwrap().clone();
        assert_eq!(rec.monitor_id.as_deref(), Some("Kedua"));
        let id = rebind_monitor(&sesudah, rec.monitor_id.as_deref()).unwrap();
        let b = place_window(&sesudah[0], 800.0, 600.0, rec.bounds);
        let rec = reg.set_monitor(&label, Some(id), Some(b)).unwrap();
        assert_eq!(rec.monitor_id.as_deref(), Some("Utama"));
        assert!(di_dalam(rec.bounds.unwrap(), &sesudah[0]));
    }
}

// ---------- s10: izin operasi monitor ----------

#[test]
fn s10_izin_monitor_dari_jendela_anak() {
    let mut reg = WindowRegistry::new();
    let rec = buka(&mut reg, "P-1", "S-1");
    // Monitor boleh dibaca jendela mana pun.
    assert!(authorize(HostOp::Monitors, &rec.label, None, "").is_ok());
    assert!(authorize(HostOp::Monitors, MAIN_LABEL, None, "").is_ok());
    // Daftar/pindah jendela tetap hanya dari jendela utama.
    assert!(authorize(HostOp::List, &rec.label, None, "P-1").is_err());
    assert!(authorize(HostOp::Detach, &rec.label, Some(&rec), "P-1").is_err());
    assert!(authorize(HostOp::Detach, MAIN_LABEL, Some(&rec), "P-1").is_ok());
    // Label pemanggil kosong selalu ditolak.
    assert!(authorize(HostOp::Monitors, "", None, "").is_err());
}

// ---------- s11..s12: invarian matriks ----------

#[test]
fn s11_invarian_penempatan_selalu_terlihat() {
    let konfigurasi: Vec<Vec<MonitorInfo>> = vec![
        normalize_monitors(vec![RawMonitor { work_height: 728, ..raw("Layar", 0, 0, 1366, 768, 1.0, true) }]),
        normalize_monitors(vec![RawMonitor { work_height: 1040, ..raw("Layar", 0, 0, 1920, 1080, 1.25, true) }]),
        dua(1.0, 1.5),
        normalize_monitors(vec![
            RawMonitor { work_height: 1040, ..raw("Utama", 0, 0, 1920, 1080, 1.0, true) },
            RawMonitor { work_width: 1080, work_height: 1880, ..raw("Kiri", -1080, 0, 1080, 1920, 1.25, false) },
        ]),
        normalize_monitors(vec![RawMonitor { work_height: 2120, ..raw("4K", 0, 0, 3840, 2160, 2.0, true) }]),
    ];
    let ukuran = [(320.0, 240.0), (960.0, 720.0), (4000.0, 3000.0)];
    let ingatan = [
        None,
        Some(Bounds { x: 100, y: 80, width: 800, height: 600 }),
        Some(Bounds { x: 5000, y: 4000, width: 800, height: 600 }),
        Some(Bounds { x: -300, y: -50, width: 800, height: 600 }),
        Some(Bounds { x: 0, y: 0, width: 4000, height: 3000 }),
    ];
    for list in &konfigurasi {
        for m in list {
            for (lw, lh) in ukuran {
                for r in ingatan {
                    let b = place_window(m, lw, lh, r);
                    assert!(b.width >= 1 && b.height >= 1, "{:?} {b:?}", m.id);
                    assert!(di_dalam(b, m), "monitor {} keluar area: {b:?}", m.id);
                    let (vw, vh) = terlihat(b, m);
                    assert!(vw >= i64::from(MIN_VISIBLE_W.min(b.width)), "lebar terlihat {vw} {b:?}");
                    assert!(vh >= i64::from(MIN_VISIBLE_H.min(b.height)), "tinggi terlihat {vh} {b:?}");
                    // Idempoten: menempatkan ulang hasil yang sudah terlihat tidak menggeser.
                    assert_eq!(place_window(m, lw, lh, Some(b)), b);
                }
            }
        }
    }
}

#[test]
fn s12_monitor_pemilik_batas_jendela() {
    let list = normalize_monitors(vec![
        raw("A", 0, 0, 1920, 1080, 1.0, true),
        raw("B", 1920, 0, 1280, 1024, 1.0, false),
    ]);
    // Titik tengah menentukan lebih dulu; batas x=1920 tepat masuk B.
    assert_eq!(monitor_for_bounds(&list, Bounds { x: 1909, y: 100, width: 20, height: 20 }).as_deref(), Some("A"));
    assert_eq!(monitor_for_bounds(&list, Bounds { x: 1920, y: 100, width: 20, height: 20 }).as_deref(), Some("B"));
    // Seluruhnya di luar: jatuh ke primary.
    assert_eq!(monitor_for_bounds(&list, Bounds { x: 9000, y: 9000, width: 10, height: 10 }).as_deref(), Some("A"));
    // Tengan berada di celah: irisan terbesar yang menang.
    let celah = normalize_monitors(vec![
        raw("Kiri", 0, 0, 1000, 800, 1.0, true),
        raw("Kanan", 1200, 0, 800, 800, 1.0, false),
    ]);
    let b = Bounds { x: 900, y: 100, width: 500, height: 300 };
    assert_eq!(monitor_for_bounds(&celah, b).as_deref(), Some("Kanan")); // 300*300 > 100*300
    assert_eq!(monitor_for_bounds(&[], b), None);
}

// ---------- s13..s15: DPI dan kontrol negatif ----------

#[test]
fn s13_konversi_dpi_dan_saturasi() {
    assert_eq!(logical_to_physical(960.0, 1.5), 1440);
    assert_eq!(logical_to_physical(100.0, 1.0), 100);
    assert_eq!(logical_to_physical(f64::NAN, 1.0), 0);
    assert_eq!(logical_to_physical(f64::MAX, 1.0), i32::MAX);
    assert_eq!(logical_to_physical(f64::MIN, 1.0), i32::MIN);
    assert_eq!(logical_to_physical(100.0, 0.0), 100); // skala 0 -> 1
    assert!((physical_to_logical(1440, 1.5) - 960.0).abs() < f64::EPSILON);
    assert!((physical_to_logical(100, 0.0) - 100.0).abs() < f64::EPSILON);
}

#[test]
fn s14_bolak_balik_dpi_campuran() {
    for skala in [1.0, 1.25, 1.5, 2.0] {
        for logis in [320.0, 960.0, 1234.5] {
            let fisik = logical_to_physical(logis, skala);
            let balik = physical_to_logical(fisik, skala);
            // Pembulatan ke piksel fisik utuh: galat maksimum setengah piksel fisik.
            assert!((balik - logis).abs() <= 0.5 / skala + 1e-9, "skala {skala} logis {logis} fisik {fisik} balik {balik}");
        }
    }
}

#[test]
fn s15_kontrol_negatif_harness() {
    // Bukti bahwa asersi peka: nilai yang salah memang tidak lolos.
    let m = satu("Utama", 0, 0, 1920, 1080, 1.0);
    assert_ne!(place_window(&m, 960.0, 720.0, None).x, 0);
    let sesudah = normalize_monitors(vec![raw("Utama", 0, 0, 1920, 1080, 1.0, true)]);
    assert_ne!(rebind_monitor(&sesudah, Some("Hilang")).unwrap(), "Hilang");
    let campur = dua(1.0, 2.0);
    assert_ne!(place_window(&campur[1], 960.0, 720.0, None).width, 960);
    assert_ne!(sanitize_scale(0.0), 0.0);
}
