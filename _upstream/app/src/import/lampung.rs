//! Impor gabungan Lampung (REKAP + RKP SELATAN/RKP TENGAH + SE47).
//! Workbook row numbers are one-based. Numeric cells are the workbook's saved
//! results; formulas are never executed, only their references are traced.
use crate::import::{Book, Sheet};
use crate::{Detail, Item, Project};
use anyhow::Result;
use calamine::Data;
use std::collections::{HashMap, HashSet};

/// Deteksi gabungan SE47 sebelum fallback harga: keempat sheet penanda ada.
pub fn is_lampung(names: &[String]) -> bool {
    ["REKAP", "RKP SELATAN", "RKP TENGAH", "SE47"]
        .iter()
        .all(|wanted| names.iter().any(|n| n.trim() == *wanted))
}

struct Rincian {
    disiplin: String,
    harga: f64,
    lembar_rekap: String,
    baris_rekap: u32,
    lembar_detail: String,
    sel_detail: String,
}

struct BarisTerukur {
    kode: String,
    uraian: String,
    satuan: String,
    volume: f64,
    harga: f64,
    subkelompok: Option<String>,
    baris: u32,
    sel_volume: String,
    sel_harga: String,
    perlu_verifikasi: bool,
}

type CacheLembar = HashMap<String, Sheet>;

fn lembar<'a>(book: &mut Book, cache: &'a mut CacheLembar, nama: &str) -> Option<&'a Sheet> {
    if !cache.contains_key(nama) {
        let s = Sheet::read(book, nama, true).ok()?;
        cache.insert(nama.to_string(), s);
    }
    cache.get(nama)
}

pub fn read(p: &mut Project, book: &mut Book, names: &[String]) -> Result<()> {
    p.tax = 11.0;
    p.rounding = 1.0;
    p.overhead = 0.0;
    p.profit = 0.0;
    p.smkk = 0.0;
    let mut kode_terpakai: HashSet<String> = HashSet::new();
    let mut jumlah_perlu_verifikasi: usize = 0;
    let mut cache: CacheLembar = HashMap::new();

    for (nama_sheet, lokasi, prefiks) in [
        ("RKP SELATAN", "Lampung Selatan", "SEL"),
        ("RKP TENGAH", "Lampung Tengah", "TEN"),
    ] {
        let ws = Sheet::read(book, nama_sheet, true)?;
        let mut bobot = 0.0;
        for row in 14..=40u32 {
            let uraian = ws.text(row, 'C');
            if uraian.is_empty() {
                continue;
            }
            bobot += ws.number(row, 'F').unwrap_or(0.0);
            let Some(dasar) = ws.number(row, 'D') else {
                p.warnings.push(format!(
                    "{nama_sheet} baris {row} ({uraian}): nilai dasar D kosong, baris dilewati."
                ));
                continue;
            };
            let bangunan = nama_bangunan(&uraian);
            let formula = ws.formula(row, 'D').to_string();
            let nonppn = row == 40; // E40 = D40 di berkas: di luar dasar PPN (PLN)
            let jejak = jejak_rincian(book, &mut cache, names, &formula, dasar);
            match jejak {
                Some(rincian_list) => {
                    for r in &rincian_list {
                        let dasar_item = format!("{lokasi} > {bangunan} > {}", r.disiplin);
                        let mut terukur: Option<Vec<BarisTerukur>> = None;
                        let mut penyebab = String::new();
                        if matches!(r.disiplin.as_str(), "Struktur" | "Arsitektur" | "MEP" | "Persiapan" | "SMKK") {
                            match ekspansi_disiplin(book, &mut cache, r) {
                                Ok(baris) => terukur = Some(baris),
                                Err(penyebab_gagal) => penyebab = penyebab_gagal,
                            }
                        }
                        if let Some(baris_list) = terukur {
                            for b in &baris_list {
                                let kode = kode_unik(
                                    &format!(
                                        "{prefiks}-{row}-{}-{}-{}",
                                        sufiks_disiplin(&r.disiplin),
                                        sanitasi_kode(&b.kode),
                                        b.baris
                                    ),
                                    &mut kode_terpakai,
                                );
                                let group = match &b.subkelompok {
                                    Some(sub) => format!("{dasar_item} > {sub}"),
                                    None => dasar_item.clone(),
                                };
                                if b.perlu_verifikasi {
                                    jumlah_perlu_verifikasi += 1;
                                }
                                let sumber = format!(
                                    "{nama_sheet}!D{row} → {}!E{} → {}!{}/{} · AHSP {} · {lokasi}{}{}",
                                    r.lembar_rekap,
                                    r.baris_rekap,
                                    r.lembar_detail,
                                    b.sel_volume,
                                    b.sel_harga,
                                    b.kode,
                                    if nonppn { " [NONPPN]" } else { "" },
                                    if b.perlu_verifikasi { " [PERLU VERIFIKASI]" } else { "" }
                                );
                                p.items.push(Item {
                                    id: crate::import::id(),
                                    code: kode,
                                    name: b.uraian.clone(),
                                    unit: b.satuan.clone(),
                                    group,
                                    location: format!("{} baris {}", r.lembar_detail, b.baris),
                                    analysis: String::new(),
                                    price: b.harga,
                                    source: sumber.clone(),
                                    details: vec![Detail {
                                        qty: b.volume,
                                        location: format!("{} baris {}", r.lembar_detail, b.baris),
                                        note: sumber,
                                    }],
                                    ..Default::default()
                                });
                            }
                        } else {
                            if !penyebab.is_empty() {
                                p.warnings.push(format!(
                                    "{uraian} ({nama_sheet} baris {row}, {}): ekspansi rincian gagal — {penyebab}; disiplin disimpan sebagai 1 LS harga subtotal.",
                                    r.disiplin
                                ));
                            } else {
                                p.warnings.push(format!(
                                    "{uraian} ({nama_sheet} baris {row}, {}): disiplin tidak diekspansi; disimpan sebagai 1 LS seharga subtotal Rp{:.2} dari {}; agregat dipertahankan, perlu cek manual.",
                                    r.disiplin, r.harga, r.referensi()
                                ));
                            }
                            let kode = kode_unik(
                                &format!("{prefiks}-{row}-{}", sufiks_disiplin(&r.disiplin)),
                                &mut kode_terpakai,
                            );
                            let sumber = format!(
                                "{nama_sheet}!D{row} → {}!E{} → {}{}",
                                r.lembar_rekap,
                                r.baris_rekap,
                                r.referensi(),
                                if nonppn { " [NONPPN]" } else { "" }
                            );
                            p.items.push(Item {
                                id: crate::import::id(),
                                code: kode,
                                name: format!("{uraian} — {}", r.disiplin),
                                unit: "LS".into(),
                                group: dasar_item,
                                location: format!("{} baris {}", r.lembar_rekap, r.baris_rekap),
                                analysis: String::new(),
                                price: r.harga,
                                source: sumber.clone(),
                                details: vec![Detail {
                                    qty: 1.0,
                                    location: format!("{} baris {}", r.lembar_rekap, r.baris_rekap),
                                    note: sumber,
                                }],
                                ..Default::default()
                            });
                        }
                    }
                }
                None => {
                    let mut terisi = false;
                    let mut penyebab_infra = String::new();
                    if let Some(hasil_infra) = ekspansi_infra(book, &mut cache, &formula, dasar) {
                        match hasil_infra {
                            Ok((baris_list, lembar_detail)) => {
                                for b in &baris_list {
                                    if b.perlu_verifikasi {
                                        jumlah_perlu_verifikasi += 1;
                                    }
                                    let kode = kode_unik(
                                        &format!("{prefiks}-{row}-INF-{}-{}", sanitasi_kode(&b.kode), b.baris),
                                        &mut kode_terpakai,
                                    );
                                    let dasar_item = format!("{lokasi} > {bangunan} > Infrastruktur");
                                    let group = match &b.subkelompok {
                                        Some(sub) => format!("{dasar_item} > {sub}"),
                                        None => dasar_item.clone(),
                                    };
                                    let sumber = format!(
                                        "{nama_sheet}!D{row} → {}!{}/{} · AHSP {} · {lokasi}{}",
                                        lembar_detail,
                                        b.sel_volume,
                                        b.sel_harga,
                                        b.kode,
                                        if b.perlu_verifikasi { " [PERLU VERIFIKASI]" } else { "" }
                                    );
                                    p.items.push(Item {
                                        id: crate::import::id(),
                                        code: kode,
                                        name: b.uraian.clone(),
                                        unit: b.satuan.clone(),
                                        group,
                                        location: format!("{lembar_detail} baris {}", b.baris),
                                        analysis: String::new(),
                                        price: b.harga,
                                        source: sumber.clone(),
                                        details: vec![Detail {
                                            qty: b.volume,
                                            location: format!("{lembar_detail} baris {}", b.baris),
                                            note: sumber,
                                        }],
                                        ..Default::default()
                                    });
                                }
                                terisi = true;
                            }
                            Err(penyebab) => penyebab_infra = penyebab,
                        }
                    }
                    if !terisi {
                        let kode = kode_unik(&format!("{prefiks}-{row}"), &mut kode_terpakai);
                        let mut sumber = if formula.is_empty() {
                            format!("{nama_sheet}!D{row}")
                        } else {
                            format!("{nama_sheet}!D{row} ({formula})")
                        };
                        if nonppn {
                            sumber.push_str(" [NONPPN]");
                        }
                        let jumlah_ref = parse_refs(&formula).len();
                        let alasan = if formula.contains('[') {
                            "formula mengandung tautan eksternal".to_string()
                        } else if jumlah_ref > 1 {
                            format!("formula komposit dengan {jumlah_ref} referensi")
                        } else if !penyebab_infra.is_empty() {
                            penyebab_infra.clone()
                        } else {
                            "rincian tidak terekonsiliasi ke subtotal".to_string()
                        };
                        let sumber_d = if formula.is_empty() {
                            format!("{nama_sheet}!D{row}")
                        } else {
                            format!("{nama_sheet}!D{row} ({formula})")
                        };
                        p.warnings.push(format!(
                            "{uraian} ({nama_sheet} baris {row}): disimpan sebagai paket LS Rp{dasar:.2} langsung dari {sumber_d}; {alasan}; agregat dipertahankan tanpa pemecahan, perlu cek manual."
                        ));
                        p.items.push(Item {
                            id: crate::import::id(),
                            code: kode,
                            name: uraian,
                            unit: "LS".into(),
                            group: format!("{lokasi} > {bangunan} > Paket"),
                            location: format!("{nama_sheet} baris {row}"),
                            analysis: String::new(),
                            price: dasar,
                            source: sumber.clone(),
                            details: vec![Detail {
                                qty: 1.0,
                                location: format!("{nama_sheet} baris {row}"),
                                note: sumber,
                            }],
                            ..Default::default()
                        });
                    }
                }
            }
        }
        if (bobot - 1.0).abs() > 0.001 {
            p.warnings.push(format!(
                "Bobot {lokasi}: total bobot {:.2}% tidak 100%.",
                bobot * 100.0
            ));
        }
        cache.insert(nama_sheet.to_string(), ws);
    }

    // Perbandingan dinamis terhadap nilai berkas itu sendiri (tanpa nilai tanam produksi).
    let mut e17_rekap: Option<f64> = None;
    if names.iter().any(|n| n.trim() == "REKAP") {
        let rekap = Sheet::read(book, "REKAP", false)?;
        e17_rekap = rekap.number(17, 'E');
        cache.insert("REKAP".to_string(), rekap);
    }
    let total_hitung = p.total();
    match e17_rekap {
        Some(e17) => {
            let selisih = (total_hitung - e17).abs();
            if selisih > 0.5 {
                p.warnings.push(format!(
                    "Total hasil impor Rp{total_hitung:.2} berbeda Rp{selisih:.2} dari REKAP!E17 Rp{e17:.2}."
                ));
            }
        }
        None => p.warnings.push("REKAP!E17 kosong; verifikasi total REKAP tidak dapat dilakukan.".into()),
    }
    for (nama_sheet, lokasi) in [("RKP SELATAN", "Lampung Selatan"), ("RKP TENGAH", "Lampung Tengah")] {
        let Some(e44) = cache.get(nama_sheet).and_then(|s| s.number(44, 'E')) else {
            continue;
        };
        let estimasi: f64 = p
            .items
            .iter()
            .filter(|i| i.group.starts_with(&format!("{lokasi} > ")))
            .map(|i| {
                let dasar = i.price * i.qty();
                if i.source.contains("[NONPPN]") { dasar } else { dasar * (1.0 + p.tax / 100.0) }
            })
            .sum();
        let selisih = (estimasi - e44).abs();
        if selisih > 0.5 {
            p.warnings.push(format!(
                "Total {lokasi} hasil impor Rp{estimasi:.2} berbeda Rp{selisih:.2} dari {nama_sheet}!E44 Rp{e44:.2}."
            ));
        }
    }
    if jumlah_perlu_verifikasi > 0 {
        p.warnings.push(format!(
            "{jumlah_perlu_verifikasi} baris terukur memakai uraian/satuan warisan atau kosong dan ditandai [PERLU VERIFIKASI] pada source."
        ));
    }

    let (galat, eksternal) = pindai_galat(&cache);
    if galat > 0 {
        p.warnings.push(format!(
            "Ditemukan {galat} sel galat (#REF!/error) pada lembar terkait; nilai terkait tidak dipakai."
        ));
    }
    if eksternal > 0 {
        p.warnings.push(format!(
            "Ditemukan {eksternal} referensi eksternal/rusak pada lembar terkait; hasil hitung berkas tidak dijalankan ulang."
        ));
    }
    Ok(())
}

impl Rincian {
    fn referensi(&self) -> String {
        format!("{}!{}", self.lembar_detail, self.sel_detail)
    }
}

/// Telusuri satu referensi subtotal D ke baris disiplin di lembar rekap tujuan.
/// Berhasil hanya bila jumlah subtotal disiplin sama dengan nilai D (rekonsiliasi).
fn jejak_rincian(
    book: &mut Book,
    cache: &mut CacheLembar,
    names: &[String],
    formula_d: &str,
    dasar: f64,
) -> Option<Vec<Rincian>> {
    let refs = parse_refs(formula_d);
    if refs.len() != 1 {
        return None;
    }
    let (lembar_rekap, _sel) = &refs[0];
    if !names.iter().any(|n| n == lembar_rekap) {
        return None;
    }
    lembar(book, cache, lembar_rekap)?;
    let mut rincian = Vec::new();
    {
        let rekap = cache.get(lembar_rekap)?;
        for row in 12..=25u32 {
            let f = rekap.formula(row, 'E');
            let detail_refs: Vec<(String, String)> = parse_refs(f)
                .into_iter()
                .filter(|(sheet, _)| sheet != lembar_rekap)
                .collect();
            if detail_refs.len() != 1 {
                continue;
            }
            let harga = rekap.number(row, 'E')?;
            let (sheet_detail, sel_detail) = &detail_refs[0];
            rincian.push(Rincian {
                disiplin: disiplin_dari(&rekap.text(row, 'D')),
                harga,
                lembar_rekap: lembar_rekap.clone(),
                baris_rekap: row,
                lembar_detail: sheet_detail.clone(),
                sel_detail: sel_detail.clone(),
            });
        }
    }
    if rincian.is_empty() {
        return None;
    }
    let total: f64 = rincian.iter().map(|r| r.harga).sum();
    let toleransi = 0.5; // absolut Rp0,50, bukan persen
    if (total - dasar).abs() > toleransi {
        return None;
    }
    Some(rincian)
}

struct Layout {
    uraian: char,
    kode: char,
    satuan: char,
    volume: char,
    harga: char,
    jumlah: char,
}
const LAYOUT_A: Layout = Layout { uraian: 'D', kode: 'E', satuan: 'F', volume: 'G', harga: 'H', jumlah: 'I' };
const LAYOUT_B: Layout = Layout { uraian: 'C', kode: 'D', satuan: 'E', volume: 'F', harga: 'G', jumlah: 'H' };

fn sel_polos(sel: &str) -> Option<(char, u32)> {
    let t = sel.trim().trim_start_matches('$');
    let huruf: String = t.chars().take_while(|c| c.is_ascii_alphabetic()).collect();
    let sisa = t.strip_prefix(&huruf)?;
    let sisa = sisa.strip_prefix('$').unwrap_or(sisa);
    let angka: usize = sisa.chars().take_while(|c| c.is_ascii_digit()).count();
    if huruf.chars().count() != 1 || angka == 0 || angka != sisa.len() {
        return None;
    }
    Some((huruf.chars().next().unwrap(), sisa[..angka].parse().ok()?))
}

/// Referensi sel polos (tanpa lembar) dari formula satu lembar, mis. `J41+J60+J53`.
fn ref_polosan(formula: &str) -> Vec<String> {
    formula
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '$' || c == ':'))
        .filter_map(|tok| {
            let t = tok.trim().trim_start_matches('$');
            let huruf_len = t.chars().take_while(|c| c.is_ascii_alphabetic()).count();
            let angka_len = t[huruf_len.min(t.len())..].chars().take_while(|c| c.is_ascii_digit()).count();
            if huruf_len == 1 && angka_len > 0 && huruf_len + angka_len == t.len() {
                Some(tok.trim().to_string())
            } else {
                None
            }
        })
        .collect()
}

/// Telusuri rantai formula satu lembar (alias sel lalu SUM rentang) menjadi rentang baris.
fn rentang_dari_sel(
    sheet: &Sheet,
    sel: &str,
    nama_sheet: &str,
    jejak: &mut Vec<String>,
    dalam: u32,
) -> Result<Vec<(u32, u32)>, String> {
    if dalam > 8 {
        return Err(format!("rantai formula {nama_sheet}!{sel} terlalu dalam"));
    }
    if jejak.iter().any(|s| s == sel) {
        return Err(format!("rantai formula {nama_sheet}!{sel} melingkar"));
    }
    jejak.push(sel.to_string());
    let Some((kolom, baris)) = sel_polos(sel) else {
        return Err(format!("koordinat {nama_sheet}!{sel} tidak dikenali"));
    };
    let f = sheet.formula(baris, kolom).trim().trim_start_matches('=').to_string();
    let fu = f.to_uppercase();
    if let Some(pos) = fu.find("SUM(") {
        let dalam_kurung = &f[pos + 4..];
        let tutup = dalam_kurung
            .find(')')
            .ok_or_else(|| format!("formula SUM tidak tertutup pada {nama_sheet}!{sel}: {f}"))?;
        let isi = &dalam_kurung[..tutup];
        let luar: String = format!("{}{}", &f[..pos], &dalam_kurung[tutup + 1..])
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        if !luar.is_empty() {
            return Err(format!("formula {nama_sheet}!{sel} bukan SUM tunggal yang aman: {f}"));
        }
        let sisi: Vec<&str> = isi.split(':').collect();
        if sisi.len() != 2 {
            return Err(format!("rentang SUM tidak dikenali pada {nama_sheet}!{sel}: {f}"));
        }
        let kiri = sisi[0].rsplit('!').next().unwrap_or(sisi[0]);
        let kanan = sisi[1].rsplit('!').next().unwrap_or(sisi[1]);
        let (kolom_a, baris_a) = sel_polos(kiri)
            .ok_or_else(|| format!("rentang SUM tidak dikenali pada {nama_sheet}!{sel}: {f}"))?;
        let (kolom_b, baris_b) = sel_polos(kanan)
            .ok_or_else(|| format!("rentang SUM tidak dikenali pada {nama_sheet}!{sel}: {f}"))?;
        if kolom_a != kolom_b || baris_a > baris_b {
            return Err(format!("rentang SUM tidak aman pada {nama_sheet}!{sel}: {f}"));
        }
        // Nilai sel SUM harus cocok dengan jumlah cache kolom jumlah pada rentangnya;
        // pemeriksaan akhir terhadap dasar dilakukan pemanggil lewat Σjumlah.
        return Ok(vec![(baris_a, baris_b)]);
    }
    let cells = ref_polosan(&f);
    if cells.is_empty() {
        return Err(format!("formula {nama_sheet}!{sel} bukan SUM/alias yang aman: {f}"));
    }
    if f.to_uppercase().contains("SUM") {
        return Err(format!("formula {nama_sheet}!{sel} bukan SUM tunggal yang aman: {f}"));
    }
    let mut hasil = Vec::new();
    for c in cells {
        let bersih = c.trim_start_matches('$').to_string();
        let anak = rentang_dari_sel(sheet, &bersih, nama_sheet, jejak, dalam + 1)?;
        for r in anak {
            if !hasil.contains(&r) {
                hasil.push(r);
            }
        }
    }
    Ok(hasil)
}

/// Ekspansi paket INFRA (jalan/drainase/pagar/gapura/lapangan) dari lembar detailnya.
/// Formula aktual ditelusuri: sel target -> alias I -> penjumlahan sel J -> SUM rentang I.
/// Hanya rentang SUM yang aman yang diuraikan; komposit/ambigu tetap paket. Gagal = Err(penyebab).
fn ekspansi_infra(
    book: &mut Book,
    cache: &mut CacheLembar,
    formula_d: &str,
    dasar: f64,
) -> Option<Result<(Vec<BarisTerukur>, String), String>> {
    let refs = parse_refs(formula_d);
    if refs.len() != 1 {
        return None;
    }
    let (mut nama_sheet, mut sel) = refs[0].clone();
    if formula_d.contains('[') {
        return Some(Err(format!("tautan eksternal pada formula D: {formula_d}")));
    }
    // Hop alias lintas lembar (mis. TENGAH!D90 -> INFRA!J21): hanya referensi tunggal
    // valid, tanpa tautan eksternal, maksimal 4 hop dan tanpa siklus.
    let mut dikunjungi: Vec<String> = vec![format!("{nama_sheet}!{sel}")];
    let mut hop = 0;
    while !nama_sheet.contains("INFRA") {
        if hop >= 4 {
            return Some(Err(format!(
                "rantai alias melebihi 4 hop sebelum lembar INFRA: {nama_sheet}!{sel}"
            )));
        }
        let f = {
            let Some(lembar_cur) = lembar(book, cache, &nama_sheet) else {
                return Some(Err(format!("lembar {nama_sheet} tidak terbaca")));
            };
            let Some((kolom_cur, baris_cur)) = sel_polos(&sel) else {
                return Some(Err(format!("koordinat alias {nama_sheet}!{sel} tidak dikenali")));
            };
            lembar_cur.formula(baris_cur, kolom_cur).trim().trim_start_matches('=').to_string()
        };
        if f.contains('[') {
            return Some(Err(format!("tautan eksternal pada alias {nama_sheet}!{sel}: {f}")));
        }
        let r2 = parse_refs(&f);
        if r2.len() != 1 {
            return Some(Err(format!(
                "alias {nama_sheet}!{sel} bukan referensi tunggal valid: {f}"
            )));
        }
        let (sheet2, sel2) = r2[0].clone();
        let kunci = format!("{sheet2}!{sel2}");
        if dikunjungi.contains(&kunci) {
            return Some(Err(format!("rantai alias melingkar di {kunci}")));
        }
        dikunjungi.push(kunci);
        nama_sheet = sheet2;
        sel = sel2;
        hop += 1;
    }
    let sheet = match lembar(book, cache, &nama_sheet) {
        Some(s) => s,
        None => return Some(Err(format!("lembar {nama_sheet} tidak terbaca"))),
    };
    let huruf: String = sel.chars().filter(|c| c.is_ascii_alphabetic()).collect();
    let angka: String = sel.chars().filter(|c| c.is_ascii_digit()).collect();
    let (kolom_target, baris_target) = match (huruf.chars().next(), angka.parse::<u32>()) {
        (Some(k), Ok(b)) if huruf.chars().count() == 1 => (k, b),
        _ => return Some(Err(format!("koordinat target {nama_sheet}!{sel} tidak dikenali"))),
    };
    match sheet.number(baris_target, kolom_target) {
        Some(v) if (v - dasar).abs() <= 0.5 => {}
        _ => {
            return Some(Err(format!(
                "nilai {nama_sheet}!{sel} tidak sama dengan dasar D Rp{dasar:.2}"
            )))
        }
    }
    // Telusuri formula aktual: sel target -> alias I -> penjumlahan sel J -> SUM rentang I.
    let daftar_rentang = match rentang_dari_sel(sheet, &sel, &nama_sheet, &mut Vec::new(), 0) {
        Ok(r) if !r.is_empty() => r,
        Ok(_) => return Some(Err(format!("tidak ada rentang terukur dari formula {nama_sheet}!{sel}"))),
        Err(e) => return Some(Err(e)),
    };
    let rentang_mulai = daftar_rentang.iter().map(|r| r.0).min().unwrap();
    let rentang_sampai = daftar_rentang.iter().map(|r| r.1).max().unwrap();
    let mut baris: Vec<BarisTerukur> = Vec::new();
    let mut total_jumlah = 0.0;
    let mut uraian_warisan = String::new();
    let mut satuan_warisan = String::new();
    let mut subkelompok: Option<String> = None;
    for row in rentang_mulai..=rentang_sampai {
        let kode = sheet.text(row, 'E');
        let sat_mentah = sheet.text(row, 'F');
        let vol = sheet.number(row, 'G');
        let harga = sheet.number(row, 'H');
        let jum = sheet.number(row, 'I');
        let u = sheet.text(row, 'D');
        let di_rentang = daftar_rentang.iter().any(|(a, b)| row >= *a && row <= *b);
        let kandidat = di_rentang
            && vol.is_some()
            && harga.is_some()
            && jum.is_some()
            && (!kode.trim().is_empty() || !sat_mentah.trim().is_empty())
            && (jum.unwrap() - vol.unwrap() * harga.unwrap()).abs() <= 0.5;
        if !kandidat {
            if !u.trim().is_empty() {
                uraian_warisan = u.trim().to_string();
                if !sat_mentah.trim().is_empty() {
                    satuan_warisan = sat_mentah.trim().to_string();
                }
                if vol.is_none() && harga.is_none() && sat_mentah.trim().is_empty() && subkelompok_aman(&u) {
                    subkelompok = Some(judul_id(u.trim()));
                } else if vol.is_none() && harga.is_none() && sat_mentah.trim().is_empty() {
                    // Judul panjang/tak aman: jangan warisi subkelompok lama yang salah.
                    subkelompok = None;
                }
            }
            continue;
        }
        let (vol, harga, jum) = (vol.unwrap(), harga.unwrap(), jum.unwrap());
        let perlu_verifikasi = u.trim().is_empty() || sat_mentah.trim().is_empty();
        if !u.trim().is_empty() {
            uraian_warisan = u.trim().to_string();
        }
        if !sat_mentah.trim().is_empty() {
            satuan_warisan = sat_mentah.trim().to_string();
        }
        let uraian = if u.trim().is_empty() { uraian_warisan.clone() } else { u.trim().to_string() };
        total_jumlah += jum;
        baris.push(BarisTerukur {
            kode: kode.trim().to_string(),
            uraian: if uraian.is_empty() { kode.trim().to_string() } else { uraian },
            satuan: if sat_mentah.trim().is_empty() { satuan_warisan.clone() } else { sat_mentah.trim().to_string() },
            volume: vol,
            harga,
            subkelompok: subkelompok.clone(),
            baris: row,
            sel_volume: format!("G{row}"),
            sel_harga: format!("H{row}"),
            perlu_verifikasi,
        });
    }
    if baris.is_empty() {
        return Some(Err(format!("tidak ada baris terukur pada {nama_sheet}")));
    }
    if (total_jumlah - dasar).abs() > 0.5 {
        return Some(Err(format!(
            "jumlah baris terukur selisih Rp{:.2} dari subtotal {nama_sheet}!{sel} Rp{dasar:.2}",
            (total_jumlah - dasar).abs()
        )));
    }
    Some(Ok((baris, nama_sheet)))
}

/// Ekspansi satu disiplin menjadi baris-baris terukur lembar detailnya.
/// Hanya berhasil bila tiap baris kandidat konsisten (jumlah = volume × harga)
/// dan total jumlah cocok dengan subtotal disiplin dalam Rp0,50 absolut.
fn ekspansi_disiplin(
    book: &mut Book,
    cache: &mut CacheLembar,
    rincian: &Rincian,
) -> Result<Vec<BarisTerukur>, String> {
    let sheet = lembar(book, cache, &rincian.lembar_detail)
        .ok_or_else(|| format!("lembar detail {} tidak terbaca", rincian.lembar_detail))?;
    // Header sebenarnya per layout: kumpulkan semua baris URAIAN, utamakan bukti
    // label VOLUME/HARGA di sekitarnya, lalu pakai blok terakhir (rincian setelah
    // rekap). Layout tanpa header dikecualikan — tidak pernah default ke baris 1.
    let terakhir_lembar = sheet.last();
    let mut header: [Option<u32>; 2] = [None, None];
    for (i, l) in [&LAYOUT_A, &LAYOUT_B].iter().enumerate() {
        let mut kandidat_header: Vec<u32> = Vec::new();
        for row in 1..=terakhir_lembar {
            if sheet.text(row, l.uraian).to_uppercase().contains("URAIAN") {
                kandidat_header.push(row);
            }
        }
        let dengan_bukti: Vec<u32> = kandidat_header
            .iter()
            .cloned()
            .filter(|&h| {
                ((h.saturating_sub(1))..=(h + 3).min(terakhir_lembar)).any(|r| {
                    sheet.text(r, l.volume).to_uppercase().contains("VOL")
                        || sheet.text(r, l.harga).to_uppercase().contains("HARGA")
                })
            })
            .collect();
        let pilihan = if dengan_bukti.is_empty() { &kandidat_header } else { &dengan_bukti };
        if let Some(&h) = pilihan.last() {
            header[i] = Some(h + 1);
        }
    }
    if header.iter().all(|h| h.is_none()) {
        return Err(format!(
            "header volume/harga tidak ditemukan pada {}",
            rincian.lembar_detail
        ));
    }
    let mulai = [header[0].unwrap_or(u32::MAX), header[1].unwrap_or(u32::MAX)]
        .into_iter()
        .min()
        .unwrap();
    let terakhir = sheet.last();
    let mut baris: Vec<BarisTerukur> = Vec::new();
    let mut uraian_warisan = ["".to_string(), "".to_string()];
    let mut satuan_warisan = ["".to_string(), "".to_string()];
    let mut subkelompok_warisan: [Option<String>; 2] = [None, None];
    let mut total_jumlah = 0.0;
    for row in mulai..=terakhir {
        let mut kandidat_layout: Vec<usize> = Vec::new();
        for (li, l) in [&LAYOUT_A, &LAYOUT_B].iter().enumerate() {
            let Some(h0) = header[li] else { continue };
            if row < h0 {
                continue;
            }
            let kode = sheet.text(row, l.kode);
            let sat = sheet.text(row, l.satuan);
            let vol = sheet.number(row, l.volume);
            let harga = sheet.number(row, l.harga);
            let jum = sheet.number(row, l.jumlah);
            // Kandidat hanya bila konsisten jumlah = volume × harga; angka penomoran
            // tidak pernah lolos syarat ini sehingga tidak memicu ambiguitas.
            if vol.is_some()
                && harga.is_some()
                && jum.is_some()
                && (!kode.trim().is_empty() || !sat.trim().is_empty())
                && (jum.unwrap() - vol.unwrap() * harga.unwrap()).abs() <= 0.5
            {
                kandidat_layout.push(li);
            }
        }
        if kandidat_layout.is_empty() {
            // Baris judul/subbagian: perbarui warisan uraian/satuan/subkelompok per layout.
            for (li, l) in [&LAYOUT_A, &LAYOUT_B].iter().enumerate() {
                let Some(h0) = header[li] else { continue };
                if row < h0 {
                    continue;
                }
                let u = sheet.text(row, l.uraian);
                if !u.trim().is_empty() {
                    uraian_warisan[li] = u.trim().to_string();
                    let sat = sheet.text(row, l.satuan);
                    if !sat.trim().is_empty() {
                        satuan_warisan[li] = sat.trim().to_string();
                    }
                    if sheet.number(row, l.volume).is_none()
                        && sheet.number(row, l.harga).is_none()
                        && sat.trim().is_empty()
                        && subkelompok_aman(&u)
                    {
                        subkelompok_warisan[li] = Some(judul_id(u.trim()));
                    } else if sheet.number(row, l.volume).is_none()
                        && sheet.number(row, l.harga).is_none()
                        && sat.trim().is_empty()
                    {
                        // Judul panjang/tak aman: jangan warisi subkelompok lama yang salah.
                        subkelompok_warisan[li] = None;
                    }
                }
            }
            continue;
        }
        if kandidat_layout.len() > 1 {
            return Err(format!("{} baris {} ambigu pada kedua layout", rincian.lembar_detail, row));
        }
        let li = kandidat_layout[0];
        let l = if li == 0 { &LAYOUT_A } else { &LAYOUT_B };
        let kode = sheet.text(row, l.kode);
        let sat_mentah = sheet.text(row, l.satuan);
        let vol = sheet.number(row, l.volume).unwrap();
        let harga = sheet.number(row, l.harga).unwrap();
        let jum = sheet.number(row, l.jumlah).unwrap();
        if (jum - vol * harga).abs() > 0.5 {
            return Err(format!(
                "{} baris {} jumlah {jum:.2} tidak sama dengan volume×harga {:.2}",
                rincian.lembar_detail,
                row,
                vol * harga
            ));
        }
        let u = sheet.text(row, l.uraian);
        // Kosong pada uraian/satuan berarti warisan judul terdekat dipakai atau tetap kosong — jangan mengarang.
        let perlu_verifikasi = u.trim().is_empty() || sat_mentah.trim().is_empty();
        if !u.trim().is_empty() {
            uraian_warisan[li] = u.trim().to_string();
        }
        if !sat_mentah.trim().is_empty() {
            satuan_warisan[li] = sat_mentah.trim().to_string();
        }
        let uraian = if u.trim().is_empty() { uraian_warisan[li].clone() } else { u.trim().to_string() };
        let satuan = if sat_mentah.trim().is_empty() {
            // Tanpa contoh satuan sebelumnya tetap kosong (ditandai perlu verifikasi), tidak ditebak.
            satuan_warisan[li].clone()
        } else {
            sat_mentah.trim().to_string()
        };
        total_jumlah += jum;
        baris.push(BarisTerukur {
            kode: kode.trim().to_string(),
            uraian: if uraian.is_empty() { kode.trim().to_string() } else { uraian },
            satuan,
            volume: vol,
            harga,
            subkelompok: subkelompok_warisan[li].clone(),
            baris: row,
            sel_volume: format!("{}{}", l.volume, row),
            sel_harga: format!("{}{}", l.harga, row),
            perlu_verifikasi,
        });
    }
    if baris.is_empty() {
        return Err(format!("tidak ada baris terukur pada {}", rincian.lembar_detail));
    }
    let selisih = total_jumlah - rincian.harga;
    if selisih.abs() > 0.5 {
        return Err(format!(
            "jumlah baris terukur selisih Rp{:.2} dari subtotal disiplin Rp{:.2} pada {}",
            selisih.abs(),
            rincian.harga,
            rincian.lembar_detail
        ));
    }
    Ok(baris)
}

fn subkelompok_aman(teks_asli: &str) -> bool {
    let t = teks_asli.trim();
    !t.is_empty() && !t.contains('\n') && !t.contains('>') && t.chars().count() <= 60
}

fn sanitasi_kode(kode: &str) -> String {
    let bersih: String = kode.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_uppercase();
    if bersih.is_empty() { "X".into() } else { bersih }
}

/// Ambil semua referensi `Lembar!Sel` dari sebuah formula (sel tanpa $).
fn parse_refs(formula: &str) -> Vec<(String, String)> {
    let mut hasil = Vec::new();
    let bytes = formula.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\'' {
            let mut j = i + 1;
            let mut nama = String::new();
            while j < bytes.len() {
                if bytes[j] == b'\'' {
                    if j + 1 < bytes.len() && bytes[j + 1] == b'\'' {
                        nama.push('\'');
                        j += 2;
                    } else {
                        break;
                    }
                } else {
                    nama.push(bytes[j] as char);
                    j += 1;
                }
            }
            if j + 1 < bytes.len() && bytes[j] == b'\'' && bytes[j + 1] == b'!' {
                if let Some((sel, len)) = baca_sel(&formula[j + 2..]) {
                    hasil.push((nama, sel));
                    i = j + 2 + len;
                    continue;
                }
            }
            i = j + 1;
        } else if bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_' {
            let mulai = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            if i < bytes.len() && bytes[i] == b'!' {
                if let Some((sel, len)) = baca_sel(&formula[i + 1..]) {
                    hasil.push((formula[mulai..i].to_string(), sel));
                    i += 1 + len;
                    continue;
                }
            }
        } else {
            i += 1;
        }
    }
    hasil
}

fn baca_sel(s: &str) -> Option<(String, usize)> {
    let t = s.trim_start_matches('$');
    let huruf: usize = t.chars().take_while(|c| c.is_ascii_alphabetic()).count();
    if huruf == 0 {
        return None;
    }
    let mut len = s.len() - t.len() + huruf;
    let sisa = &t[huruf..];
    let sisa = sisa.strip_prefix('$').map_or(sisa, |x| {
        len += 1;
        x
    });
    let angka: usize = sisa.chars().take_while(|c| c.is_ascii_digit()).count();
    if angka == 0 {
        return None;
    }
    Some((format!("{}{}", &t[..huruf], &sisa[..angka]).to_uppercase(), len + angka))
}

fn judul_id(teks_asli: &str) -> String {
    let mut hasil = String::new();
    let mut baru = true;
    for c in teks_asli.chars() {
        if c.is_alphabetic() {
            if baru {
                hasil.extend(c.to_uppercase());
            } else {
                hasil.extend(c.to_lowercase());
            }
            baru = false;
        } else {
            hasil.push(c);
            baru = true;
        }
    }
    hasil
}

/// Nama bangunan dari uraian C: buang awalan PEKERJAAN (BANGUNAN), judul Indonesia.
fn nama_bangunan(uraian: &str) -> String {
    let atas = uraian.trim().to_uppercase();
    let bersih = atas
        .strip_prefix("PEKERJAAN BANGUNAN ")
        .or_else(|| atas.strip_prefix("PEKERJAAN "))
        .unwrap_or(&atas)
        .trim();
    judul_id(bersih)
}

fn disiplin_dari(uraian: &str) -> String {
    let atas = uraian.trim().to_uppercase();
    if atas.contains("STRUKTUR") {
        "Struktur".into()
    } else if atas.contains("ARSITEKTUR") {
        "Arsitektur".into()
    } else if atas.contains("MEP") {
        "MEP".into()
    } else if atas.contains("PERSIAPAN") {
        "Persiapan".into()
    } else if atas.contains("SMKK") || atas.contains("KESELAMATAN KONSTRUKSI") {
        "SMKK".into()
    } else {
        let bersih = atas
            .strip_prefix("PEKERJAAN ")
            .unwrap_or(&atas)
            .trim()
            .to_string();
        judul_id(&bersih)
    }
}

fn sufiks_disiplin(disiplin: &str) -> String {
    match disiplin {
        "Struktur" => "STR".into(),
        "Arsitektur" => "ARS".into(),
        "MEP" => "MEP".into(),
        "Persiapan" => "PER".into(),
        "SMKK" => "SMK".into(),
        other => {
            let bersih: String = other.chars().filter(|c| c.is_alphanumeric()).take(3).collect::<String>().to_uppercase();
            if bersih.is_empty() { "PAK".into() } else { bersih }
        }
    }
}

fn kode_unik(base: &str, terpakai: &mut HashSet<String>) -> String {
    if terpakai.insert(base.to_string()) {
        return base.to_string();
    }
    let mut n = 2;
    loop {
        let kandidat = format!("{base}-{n}");
        if terpakai.insert(kandidat.clone()) {
            return kandidat;
        }
        n += 1;
    }
}

/// Hitung sel galat dan referensi eksternal/rusak pada lembar yang dipindai.
fn pindai_galat(cache: &CacheLembar) -> (usize, usize) {
    let mut galat = 0;
    let mut eksternal = 0;
    for sheet in cache.values() {
        let terakhir = sheet.last().min(60);
        for row in 1..=terakhir {
            for col in 'A'..='Z' {
                if matches!(sheet.cell(row, col), Data::Error(_)) {
                    galat += 1;
                }
                let f = sheet.formula(row, col);
                if f.contains("#REF!") || f.contains('[') {
                    eksternal += 1;
                }
            }
        }
    }
    (galat, eksternal)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_ref_tunggal_dan_ganda() {
        assert_eq!(
            parse_refs("'(S) VIII. REKAP SG'!$F$18"),
            vec![("(S) VIII. REKAP SG".into(), "F18".into())]
        );
        assert_eq!(parse_refs("'RKP SELATAN'!E44"), vec![("RKP SELATAN".into(), "E44".into())]);
        assert_eq!(parse_refs("D14*1.11"), Vec::<(String, String)>::new());
        assert_eq!(parse_refs("SUM(E13:E41)").len(), 0);
        let ganda = parse_refs("'(S) A'!$J$16+'(S) UTILITAS MEP'!$I$10");
        assert_eq!(ganda.len(), 2);
    }

    #[test]
    fn nama_bangunan_dan_disiplin() {
        assert_eq!(nama_bangunan("PEKERJAAN BANGUNAN SERBAGUNA"), "Serbaguna");
        assert_eq!(nama_bangunan("PEKERJAAN BANGUNAN ASRAMA SISWA - 1"), "Asrama Siswa - 1");
        assert_eq!(nama_bangunan("LAND DEVELOPMENT KAWASAN FULL"), "Land Development Kawasan Full");
        assert_eq!(disiplin_dari("PEKERJAAN STRUKTUR"), "Struktur");
        assert_eq!(disiplin_dari("PEKERJAAN ARSITEKTUR GEDUNG SERBAGUNA"), "Arsitektur");
        assert_eq!(disiplin_dari("PEKERJAAN MEP GEDUNG SERBAGUNA"), "MEP");
    }

    #[test]
    fn kode_unik_stabil() {
        let mut terpakai = HashSet::new();
        assert_eq!(kode_unik("SEL-16-STR", &mut terpakai), "SEL-16-STR");
        assert_eq!(kode_unik("SEL-16-STR", &mut terpakai), "SEL-16-STR-2");
    }

    #[test]
    fn sanitasi_dan_subkelompok_aman() {
        assert_eq!(sanitasi_kode("3.6.4.2"), "3642");
        assert_eq!(sanitasi_kode("C.3.1.1"), "C311");
        assert_eq!(sanitasi_kode("2.2.1.1.4a"), "22114A");
        assert!(subkelompok_aman("PEKERJAAN TANAH"));
        assert!(!subkelompok_aman("Judul > rusak"));
        assert!(!subkelompok_aman(""));
    }
}
