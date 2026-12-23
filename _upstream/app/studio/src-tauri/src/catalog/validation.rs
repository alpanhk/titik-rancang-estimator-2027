//! Validasi AHSP/harga pustaka master (R7). Murni membaca: fungsi di sini
//! tidak pernah mengubah harga, koefisien, atau tarif apa pun. Temuan
//! dikembalikan sebagai errors (memblokir penyimpanan master tertegas /
//! penerapan harga) dan warnings (draf tetap boleh ada, tetapi ditandai
//! apa adanya — selaras status `priceHealth.ts` di UI).
use std::collections::{HashMap, HashSet};
use tr_estimator::{mapping, Project};

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Validation {
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

impl Validation {
    pub fn is_ok(&self) -> bool {
        self.errors.is_empty()
    }
}

fn norm(s: &str) -> String {
    s.trim().to_lowercase()
}

fn blank(s: &str) -> bool {
    s.trim().is_empty()
}

/// Di luar 0–100% atau nonfinite (NaN selalu ditolak `contains`).
fn persen_invalid(x: f64) -> bool {
    !(0.0..=100.).contains(&x)
}

pub fn hitung_harga_nol(p: &Project) -> usize {
    p.resources.iter().filter(|r| r.price == 0.).count()
}

pub fn validate_master(p: &Project) -> Validation {
    periksa_master(p, None)
}

/// Revisi pustaka: baris yang persis sama dengan versi lama adalah legacy
/// draf dan field-nya tidak diperiksa ulang (perilaku `save_library`
/// lama). Kode kosong/ganda dan komponen yang kodenya hilang dari
/// pustaka baru tidak pernah dimaafkan.
pub fn validate_master_revision(p: &Project, lama: &Project) -> Validation {
    periksa_master(p, Some(lama))
}

fn periksa_master(p: &Project, lama: Option<&Project>) -> Validation {
    let mut v = Validation::default();
    if p.resources.is_empty() {
        v.errors.push("Tidak ada baris harga dasar pada sumber".into());
    }
    let revisi = lama.is_some();
    let mut kode_res = HashSet::new();
    for r in &p.resources {
        let label = if blank(&r.code) { "(tanpa kode)".to_string() } else { r.code.clone() };
        if blank(&r.code) {
            v.errors.push(format!("{label}: kode sumber daya kosong"));
        } else if !kode_res.insert(norm(&r.code)) {
            v.errors.push(format!("{}: kode sumber daya ganda", r.code.trim()));
        }
        let utuh = lama.is_some_and(|o| o.resources.iter().any(|x| x == r));
        if utuh {
            continue;
        }
        if blank(&r.name) {
            let m = format!("{label}: nama sumber daya kosong");
            if revisi { v.errors.push(m) } else { v.warnings.push(m) }
        }
        if blank(&r.unit) {
            let m = format!("{label}: satuan sumber daya kosong");
            if revisi { v.errors.push(m) } else { v.warnings.push(m) }
        }
        if blank(&r.source) {
            v.warnings.push(format!("{label}: sumber harga kosong"));
        }
        if !r.price.is_finite() || r.price < 0. {
            v.errors.push(format!("{label}: harga tidak valid ({})", r.price));
        } else if r.price == 0. {
            v.warnings.push(format!("{label}: harga nol — belum terverifikasi, bukan bukti gratis"));
        }
    }
    let kode_persis: HashSet<&str> = p.resources.iter().map(|r| r.code.as_str()).collect();
    let mut kode_ana = HashSet::new();
    for a in &p.analyses {
        let label = if blank(&a.code) { "(tanpa kode)".to_string() } else { a.code.clone() };
        if blank(&a.code) {
            v.errors.push(format!("{label}: kode AHSP kosong"));
        } else if !kode_ana.insert(norm(&a.code)) {
            v.errors.push(format!("{}: kode AHSP ganda", a.code.trim()));
        }
        let utuh = lama.is_some_and(|o| o.analyses.iter().any(|x| x == a));
        if !utuh {
            if blank(&a.name) {
                let m = format!("{label}: nama analisis kosong");
                if revisi { v.errors.push(m) } else { v.warnings.push(m) }
            }
            if blank(&a.unit) {
                let m = format!("{label}: satuan analisis kosong");
                if revisi { v.errors.push(m) } else { v.warnings.push(m) }
            }
            if blank(&a.source) {
                v.warnings.push(format!("{label}: sumber analisis kosong"));
            }
            if persen_invalid(a.overhead) {
                v.errors.push(format!("{}: tarif biaya umum+keuntungan di luar 0–100% ({})", label, a.overhead));
            }
            if a.components.is_empty() {
                v.errors.push(format!("{label}: tidak ada komponen"));
            }
        }
        for c in &a.components {
            if blank(&c.code) || !kode_persis.contains(c.code.as_str()) {
                v.errors.push(format!("{}: komponen {} tidak ditemukan persis di pustaka harga", label, c.code.trim()));
            }
            if !utuh {
                if !c.coef.is_finite() || c.coef < 0. {
                    v.errors.push(format!("{}: koefisien tidak valid pada {}", label, c.code.trim()));
                } else if c.coef == 0. {
                    v.warnings.push(format!("{}: koefisien nol pada {} — komponen tidak berkontribusi (placeholder draf)", label, c.code.trim()));
                }
                if !c.divisor.is_finite() || c.divisor < 0. {
                    v.errors.push(format!("{}: pembagi tidak valid pada {}", label, c.code.trim()));
                }
            }
        }
        let nilai = p.analysis_price(a);
        if !nilai.is_finite() {
            v.errors.push(format!("{label}: nilai AHSP tidak valid"));
        } else if nilai == 0. && !utuh {
            v.warnings.push(format!("{label}: nilai AHSP nol"));
        }
    }
    v
}

pub fn validate_project_rates(p: &Project) -> Vec<String> {
    let mut e = Vec::new();
    for (nama, x) in [("biaya umum", p.overhead), ("keuntungan", p.profit), ("pajak", p.tax)] {
        if persen_invalid(x) {
            e.push(format!("{nama}: tarif di luar 0–100% ({x})"));
        }
    }
    if !p.smkk.is_finite() || p.smkk < 0. {
        e.push("SMKK tidak valid".into());
    }
    if !p.rounding.is_finite() || p.rounding < 0. {
        e.push("Pembulatan tidak valid".into());
    }
    e
}

/// Validasi proyek terakit/terapan: tarif proyek, pekerjaan harga langsung
/// (wajib bersumber; harga langsung bukan AHSP tervalidasi), tautan AHSP
/// dan satuan, komponen terpakai (harga nol/sumber kosong = error, bukan
/// diam-diam terhitung nol), serta peringatan biaya umum ganda yang
/// dinetralkan metode eksklusif mesin (`analysis_rate`).
pub fn validate_project(p: &Project) -> Validation {
    let mut v = Validation { errors: validate_project_rates(p), warnings: Vec::new() };
    let mut seen = HashSet::new();
    for r in &p.resources {
        if blank(&r.code) {
            v.errors.push("kode sumber daya kosong".into());
        } else if !seen.insert(norm(&r.code)) {
            v.errors.push(format!("{}: kode sumber daya ganda", r.code.trim()));
        }
    }
    let mut seen = HashSet::new();
    for a in &p.analyses {
        if blank(&a.code) {
            v.errors.push("kode AHSP kosong".into());
        } else if !seen.insert(norm(&a.code)) {
            v.errors.push(format!("{}: kode AHSP ganda", a.code.trim()));
        }
    }
    let res: HashMap<&str, &tr_estimator::Resource> =
        p.resources.iter().map(|r| (r.code.as_str(), r)).collect();
    let ana: HashMap<&str, &tr_estimator::Analysis> =
        p.analyses.iter().map(|a| (a.code.as_str(), a)).collect();
    for i in &p.items {
        let label = format!("{} · {}", i.code, i.name);
        if i.analysis.is_empty() {
            if !i.price.is_finite() || i.price <= 0. {
                v.errors.push(format!("{label}: harga langsung tidak valid"));
            }
            if blank(&i.source) {
                v.errors.push(format!("{label}: harga langsung tanpa sumber — bukan AHSP tervalidasi"));
            }
            continue;
        }
        let Some(a) = ana.get(i.analysis.as_str()) else {
            v.errors.push(format!("{label}: kode AHSP {} tidak ditemukan", i.analysis));
            continue;
        };
        if blank(&i.unit) || blank(&a.unit) || !mapping::same(&a.unit, &i.unit) {
            v.errors.push(format!("{label}: satuan pekerjaan berbeda dari satuan AHSP {} ({})", a.code, a.unit));
        }
        if persen_invalid(p.analysis_rate(a)) {
            v.errors.push(format!("{label}: tarif biaya umum AHSP {} di luar 0–100%", a.code));
        } else if persen_invalid(a.overhead) {
            v.warnings.push(format!("{label}: tarif AHSP {} di luar 0–100% — saat ini dinetralkan tarif rekap, akan aktif bila tarif rekap dimatikan", a.code));
        }
        if (p.overhead > 0. || p.profit > 0.) && a.overhead.is_finite() && a.overhead > 0. {
            v.warnings.push(format!("{label}: biaya umum ganda dinetralkan — tarif rekap proyek menggantikan biaya umum AHSP {} ({}%)", a.code, a.overhead));
        }
        if a.components.is_empty() {
            v.errors.push(format!("{label}: AHSP {} tidak ada komponen", a.code));
        }
        for c in &a.components {
            if !c.coef.is_finite() || c.coef < 0. {
                v.errors.push(format!("{}: koefisien tidak valid pada {}", label, c.code.trim()));
            } else if c.coef == 0. {
                v.warnings.push(format!("{}: koefisien nol pada {} — komponen tidak berkontribusi", label, c.code.trim()));
            }
            if !c.divisor.is_finite() || c.divisor < 0. {
                v.errors.push(format!("{}: pembagi tidak valid pada {}", label, c.code.trim()));
            }
            if c.coef > 0. {
                match res.get(c.code.as_str()) {
                    None => v.errors.push(format!("{}: komponen {} tidak ditemukan persis di pustaka harga", label, c.code.trim())),
                    Some(r) => {
                        if r.price == 0. {
                            v.errors.push(format!("{}: harga {} nol — komponen terpakai tidak boleh terhitung nol diam-diam", label, r.code));
                        } else if !r.price.is_finite() || r.price < 0. {
                            v.errors.push(format!("{}: harga {} tidak valid", label, r.code));
                        }
                        if blank(&r.source) {
                            v.errors.push(format!("{}: sumber harga {} kosong", label, r.code));
                        }
                    }
                }
            }
        }
        let nilai = p.analysis_price(a);
        if !nilai.is_finite() || nilai <= 0. {
            v.errors.push(format!("{label}: nilai AHSP {} nol/tidak valid", a.code));
        }
    }
    v
}
