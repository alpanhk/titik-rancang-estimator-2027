//! Pemeriksa tumpang tindih pengukuran dalam satu pekerjaan (WBS).
//!
//! Satu pemeriksa ini dipakai oleh semua jalur yang menambah atau
//! memvalidasi pengukuran: `Snapshot::attach`, `Snapshot::sync`
//! (tambahan aturan otomatis), `mapping::apply`, dan `Project::inspect`.
//!
//! Identitas elemen adalah pasangan (link, uid). ElementId saja tidak
//! dipakai sebagai bukti karena nomor itu hanya bermakna dalam satu
//! model/link, dan UID kosong tidak pernah dipasangkan. Dua pengukuran
//! hanya dianggap bertumpang tindih bila elemennya sama DAN keluarga
//! ukurnya tumpang tindih:
//! - luas: `area` dengan `material_area`
//! - volume: `volume` dengan `material_volume`, serta bacaan lapisan
//!   berketebalan (luas × tebal menjadi m³) dengan keduanya
//! - metode lain (exterior, formwork, count, length, ...) hanya
//!   bertumpang tindih dengan metode yang persis sama
//!
//! Pemeriksa ini hanya melaporkan/menolak. Ia tidak pernah menghapus,
//! merata-ratakan, memilih nilai terbesar, atau mengubah nilai sumber.
use crate::*;
use anyhow::{Result, ensure};

/// Keluarga ukur yang saling meniadakan dalam satu pekerjaan.
pub fn family(r: &Reading) -> String {
    if r.thickness_mm > 0. {
        // Bacaan lapisan: luas sumber dikalikan ketebalan menjadi volume.
        return "volume".into();
    }
    match r.method.as_str() {
        "area" | "material_area" => "area".into(),
        "volume" | "material_volume" => "volume".into(),
        other => format!("exact:{other}"),
    }
}

/// Elemen yang sama hanya bila UID terisi dan sama, pada instance link
/// yang sama. UID kosong dari sumber mana pun tidak dipasangkan.
pub fn same_element(a: &Reading, b: &Reading) -> bool {
    let (x, y) = (a.uid.trim(), b.uid.trim());
    !x.is_empty() && x == y && a.link.trim() == b.link.trim()
}

fn counted(r: &Reading) -> bool {
    r.value().is_finite() && r.value() != 0.
}

pub fn overlaps(a: &Reading, b: &Reading) -> bool {
    // Key identik ditolak oleh pemeriksaan identitas tersendiri; pasangan
    // kunci sama bukan temuan tumpang tindih antar-metode.
    if !a.key.is_empty() && a.key == b.key {
        return false;
    }
    counted(a) && counted(b) && same_element(a, b) && family(a) == family(b)
}

/// Semua pasangan indeks yang bertumpang tindih dalam satu daftar bacaan.
pub fn pairs(readings: &[Reading]) -> Vec<(usize, usize)> {
    let mut out = vec![];
    for i in 0..readings.len() {
        for j in (i + 1)..readings.len() {
            if overlaps(&readings[i], &readings[j]) {
                out.push((i, j));
            }
        }
    }
    out
}

pub fn overlaps_any(readings: &[Reading], candidate: &Reading) -> bool {
    readings.iter().any(|r| overlaps(r, candidate))
}

fn shown_id(r: &Reading) -> String {
    if !r.element_id.trim().is_empty() {
        r.element_id.clone()
    } else {
        r.uid.clone()
    }
}

pub fn describe(code: &str, a: &Reading, b: &Reading) -> String {
    format!("{} · {}", code, describe_body(a, b))
}

pub fn describe_body(a: &Reading, b: &Reading) -> String {
    format!(
        "ID {}: tumpang tindih metode {} ({} {}) dan metode {} ({} {}) pada elemen yang sama (UID {}{}). Pilih satu dasar ukur atau pisahkan ke pekerjaan (WBS) berbeda; sumber tidak dihapus.",
        shown_id(a),
        a.method,
        engine::fmt(a.value()),
        a.unit,
        b.method,
        engine::fmt(b.value()),
        b.unit,
        a.uid,
        if a.link.trim().is_empty() {
            String::new()
        } else {
            format!(" · link {}", a.link)
        }
    )
}

/// Temuan untuk `Project::inspect`: satu pesan per pasangan, memuat WBS,
/// ID elemen, dan kedua metode.
pub fn findings(p: &Project) -> Vec<String> {
    let mut out = vec![];
    for item in &p.items {
        for (i, j) in pairs(&item.readings) {
            out.push(describe(&item.code, &item.readings[i], &item.readings[j]));
        }
    }
    out
}

/// Tolak penambahan bila `extra` bertumpang tindih dengan bacaan yang
/// sudah ada pada `item` atau sesamanya. Berkas lama yang sudah memuat
/// pasangan seperti ini tidak diubah di sini; `inspect` yang melaporkannya.
pub fn ensure_no_overlap(item: &Item, extra: &[Reading]) -> Result<()> {
    let mut all: Vec<Reading> = item.readings.clone();
    let base = all.len();
    all.extend(extra.iter().cloned());
    let mut bad: Vec<String> = vec![];
    for (i, j) in pairs(&all) {
        // Pasangan lama antar-bacaan tersimpan dilaporkan inspect; jalur
        // penambahan baru hanya menolak pasangan yang melibatkan bacaan baru.
        if j < base {
            continue;
        }
        let extra_desc = describe(&item.code, &all[i], &all[j]);
        if !bad.contains(&extra_desc) {
            bad.push(extra_desc);
        }
    }
    ensure!(
        bad.is_empty(),
        "{}",
        bad.join(" ")
    );
    Ok(())
}

fn pair_key(r: &Reading, i: usize) -> String {
    if !r.key.trim().is_empty() {
        r.key.clone()
    } else {
        format!("#{}:{}:{}", i, r.uid, r.method)
    }
}

/// Kunci pasangan bertumpang tindih per indeks pekerjaan, untuk
/// membandingkan keadaan sebelum dan sesudah sinkronisasi. Pasangan
/// yang sudah ada sebelumnya (berkas lama) tetap dapat disinkronkan;
/// hanya pasangan yang *baru timbul* selama operasi yang ditolak.
pub fn pair_keys(p: &Project) -> std::collections::HashSet<(usize, String, String)> {
    let mut out = std::collections::HashSet::new();
    for (idx, item) in p.items.iter().enumerate() {
        for (i, j) in pairs(&item.readings) {
            let (a, b) = (
                pair_key(&item.readings[i], i),
                pair_key(&item.readings[j], j),
            );
            out.insert(if a <= b { (idx, a, b) } else { (idx, b, a) });
        }
    }
    out
}

/// Deskripsi pasangan pada `after` yang tidak ada pada `before`.
pub fn fresh_descriptions(
    before: &std::collections::HashSet<(usize, String, String)>,
    after: &Project,
) -> Vec<String> {
    let mut out = vec![];
    for (idx, item) in after.items.iter().enumerate() {
        for (i, j) in pairs(&item.readings) {
            let (a, b) = (
                pair_key(&item.readings[i], i),
                pair_key(&item.readings[j], j),
            );
            let key = if a <= b { (idx, a, b) } else { (idx, b, a) };
            if !before.contains(&key) {
                out.push(describe(&item.code, &item.readings[i], &item.readings[j]));
            }
        }
    }
    out
}

/// Tolak seluruh daftar bacaan bila ada pasangan yang bertumpang tindih.
/// Dipakai untuk pekerjaan baru yang seluruh bacaannya baru (mis.
/// `mapping::apply`), berbeda dengan `ensure_no_overlap` yang hanya
/// memeriksa pasangan melibatkan bacaan tambahan.
pub fn ensure_clean(item: &Item) -> Result<()> {
    let bad: Vec<String> = pairs(&item.readings)
        .iter()
        .map(|(i, j)| describe(&item.code, &item.readings[*i], &item.readings[*j]))
        .collect();
    ensure!(bad.is_empty(), "{}", bad.join(" "));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(key: &str, uid: &str, method: &str, qty: f64, unit: &str) -> Reading {
        Reading {
            key: key.into(),
            uid: uid.into(),
            element_id: "891537".into(),
            link: String::new(),
            method: method.into(),
            unit: unit.into(),
            qty,
            ..Default::default()
        }
    }

    #[test]
    fn keluarga_yang_dihormati_tidak_dipasangkan() {
        let area = reading("a", "u1", "area", 10., "m²");
        // Dua sisi dinding sah: area dengan exterior.
        assert!(!overlaps(&area, &reading("b", "u1", "exterior", 10., "m²")));
        // Bekisting turunan adalah ukur berbeda dari luas elemen.
        assert!(!overlaps(&area, &reading("b", "u1", "form2", 20., "m²")));
        // Volume dengan luas tidak sejenis.
        assert!(!overlaps(&area, &reading("b", "u1", "volume", 3., "m³")));
        // UID kosong tidak pernah dipasangkan, walau ElementId sama.
        assert!(!overlaps(
            &reading("a", "", "area", 10., "m²"),
            &reading("b", "", "material_area", 10., "m²")
        ));
        // UID sama pada instance link berbeda adalah elemen berbeda.
        let mut linked = reading("b", "u1", "material_area", 10., "m²");
        linked.link = "link-2".into();
        assert!(!overlaps(&area, &linked));
        // ElementId sama tetapi UID berbeda bukan bukti elemen sama.
        assert!(!overlaps(&area, &reading("b", "u2", "material_area", 10., "m²")));
        // Key identik adalah urusan pemeriksaan identitas, bukan pasangan ini.
        assert!(!overlaps(&area, &reading("a", "u1", "material_area", 10., "m²")));
    }

    #[test]
    fn pasangan_luas_dan_volume_terdeteksi() {
        assert!(overlaps(
            &reading("a", "u1", "area", 16.7064, "m²"),
            &reading("b", "u1", "material_area", 16.7064, "m²")
        ));
        assert!(overlaps(
            &reading("a", "u1", "volume", 2., "m³"),
            &reading("b", "u1", "material_volume", 2., "m³")
        ));
        // Lapisan berketebalan (m² × mm) setara volume terhadap sumber volume.
        let mut layer = reading("a", "u1", "area", 2., "m³");
        layer.thickness_mm = 50.;
        assert!(overlaps(&layer, &reading("b", "u1", "volume", 2., "m³")));
        assert!(overlaps(
            &layer,
            &reading("b", "u1", "material_volume", 2., "m³")
        ));
        // Metode persis sama pada elemen sama juga menggandakan.
        assert!(overlaps(
            &reading("a", "u1", "count", 1., "bh"),
            &reading("b", "u1", "count", 1., "bh")
        ));
    }

    #[test]
    fn r2_nilai_efektif_dimensi_yang_dihitung() {
        // qty 0 dengan pilihan dimensi (choice=2) bernilai dimensi: terhitung.
        let mut decided = reading("a", "u1", "area", 0., "m²");
        decided.choice = 2;
        decided.dimensions = Some([2., 3., 0.]);
        assert!(overlaps(
            &decided,
            &reading("b", "u1", "material_area", 6., "m²")
        ));
        // qty 0 belum diputuskan (choice=0): belum terhitung walau dimensi ada.
        let mut pending = reading("a", "u1", "area", 0., "m²");
        pending.dimensions = Some([2., 3., 0.]);
        assert!(!overlaps(
            &pending,
            &reading("b", "u1", "material_area", 6., "m²")
        ));
    }

    #[test]
    fn r2_pasangan_baru_dibandingkan_dengan_sebelum() {
        let mut p = Project::default();
        let zero = reading("a", "u1", "area", 0., "m²");
        p.items = vec![Item {
            code: "UJI".into(),
            readings: vec![zero, reading("b", "u1", "material_area", 16.7064, "m²")],
            ..Default::default()
        }];
        let before = pair_keys(&p);
        assert!(before.is_empty());
        p.items[0].readings[0].qty = 16.7064;
        let fresh = fresh_descriptions(&before, &p);
        assert_eq!(fresh.len(), 1, "{fresh:?}");
        assert!(fresh[0].contains("UJI") && fresh[0].contains("tumpang tindih"));
        // Pasangan lama yang sudah positif bukan kondisi baru.
        let before2 = pair_keys(&p);
        p.items[0].readings[0].qty = 20.;
        assert!(fresh_descriptions(&before2, &p).is_empty());
    }
}
