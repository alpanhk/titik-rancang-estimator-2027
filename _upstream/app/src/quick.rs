//! Pengelompokan cepat untuk alur "Ambil dari Revit" (R3).
//!
//! Mengelompokkan baris snapshot menjadi kelompok pekerjaan yang relevan
//! per kategori/tipe/level/zona/material/metode/satuan kanonik, lalu
//! membangun pekerjaan dari pilihan kelompok tanpa menulis disk.
//! Semua dihitung ulang dari snapshot dan proyek pemanggil; masukan
//! klien (qty/satuan) tidak dipercaya.
use crate::*;
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub id: String,
    pub category: String,
    pub name: String,
    pub type_name: String,
    pub level: String,
    pub zone: String,
    pub material: String,
    pub method: String,
    pub unit: String,
    pub qty: f64,
    pub count: usize,
    pub issues: Vec<String>,
    pub suggestions: Vec<String>,
    pub primary: bool,
    pub linked: bool,
    pub workset: String,
    pub design_option: String,
}

#[derive(Debug, Clone)]
pub struct QuickGroup {
    pub group: Group,
    pub keys: Vec<String>,
    pub rows: Vec<usize>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct Choice {
    pub id: String,
    pub analysis: String,
    pub price: f64,
    /// Subset kunci baris snapshot dalam kelompok ini. Kosong = kelompok
    /// penuh (kompatibel lama). Bila terisi, hanya baris berkunci itu yang
    /// dibangun; kunci harus unik, milik kelompok, dan ada di snapshot.
    pub keys: Vec<String>,
}

type Sig = (String, String, String, String, String, String, String, String, String, String);

fn eligible(r: &bridge::Row) -> bool {
    !r.stale
        && r.bar.is_none()
        && r.quantity.is_some_and(|q| q.is_finite() && q > 0.)
}

fn method_label(m: &str) -> &str {
    match m {
        "area" => "Luas",
        "exterior" => "Sisi luar",
        "material_area" => "Luas lapisan",
        "volume" => "Volume",
        "material_volume" => "Volume bahan",
        "count" => "Jumlah",
        "length" => "Panjang",
        "weight" => "Berat",
        "form2" | "form3" | "form4" => "Bekisting bruto",
        "soffit" => "Bekisting bidang bawah",
        other => other,
    }
}

fn method_family(m: &str) -> String {
    match m {
        "area" | "material_area" => "area".into(),
        "volume" | "material_volume" => "volume".into(),
        other => format!("exact:{other}"),
    }
}

/// Urutan metode utama per kategori. Metode utama kelompok ditentukan
/// dari urutan ini terhadap metode yang *tersedia* untuk kategori itu
/// pada snapshot, sehingga satu kategori hanya punya satu dasar utama
/// (mis. Lantai=area, bukan area+volume+count sekaligus).
fn preferred_primary(category: &str) -> &'static [&'static str] {
    match category {
        "Lantai" | "Atap" | "Plafon" | "Dinding" => &[
            "area", "exterior", "material_area", "volume", "count", "length", "weight",
            "material_volume",
        ],
        "Rangka struktur" | "Kolom struktur" | "Kolom arsitektur" | "Fondasi" => &[
            "volume", "material_volume", "area", "count", "length", "weight",
        ],
        "Pipa" | "Pipa fleksibel" | "Konduit" | "Conduit" | "Ducting" | "Ducting fleksibel"
        | "Tray kabel" | "Pagar tangga" => &["length", "count", "volume", "area", "weight"],
        "Pintu" | "Jendela" | "Saniter" | "Lampu" | "Titik listrik" | "Furnitur" | "Tangga"
        | "Sambungan pipa" | "Peralatan listrik" | "Peralatan mekanis" | "Kabinet" => {
            &["count", "area", "volume", "length", "weight"]
        }
        _ => &[
            "area", "volume", "length", "count", "weight", "exterior", "material_area",
            "material_volume",
        ],
    }
}

fn category_primary(category: &str, present: &BTreeSet<String>) -> Option<String> {
    preferred_primary(category)
        .iter()
        .find(|m| present.contains(**m))
        .map(|m| m.to_string())
}

fn display_name(r: &bridge::Row) -> String {
    if r.method == "material_area" {
        if r.material.trim().is_empty() {
            return format!("Lapisan {}", r.category.to_lowercase());
        }
        if r.category == "Dinding" {
            // Pekerjaan lanjutan dinding dari material baris itu sendiri;
            // sisi tidak ditebak (tidak ada keterangan dalam/luar pada material).
            let toks: Vec<String> = r
                .material
                .to_lowercase()
                .split(|c: char| !c.is_alphanumeric())
                .map(str::to_string)
                .collect();
            let layer = if toks.iter().any(|t| t.starts_with("plaster") || t.starts_with("plester")) {
                Some("Plesteran")
            } else if toks.iter().any(|t| t == "acian") {
                Some("Acian")
            } else if toks.iter().any(|t| t == "cat") {
                Some("Pengecatan")
            } else {
                None
            };
            if let Some(base) = layer {
                return if r.type_name.trim().is_empty() {
                    base.to_string()
                } else {
                    format!("{base} · {}", r.type_name)
                };
            }
        }
        return format!("Lapisan {}", r.material);
    }
    if r.method == "volume" {
        // Netral: hanya disebut beton bila material/tipe baris memang
        // memuat kata beton/concrete; selain itu "Volume <kategori>".
        let hay = format!("{} {}", r.material, r.type_name).to_lowercase();
        let base = if hay.contains("beton") || hay.contains("concrete") {
            "Beton".to_string()
        } else {
            format!("Volume {}", r.category.to_lowercase())
        };
        return if r.type_name.trim().is_empty() {
            base
        } else {
            format!("{} · {}", base, r.type_name)
        };
    }
    if r.method == "material_volume" {
        return if r.material.trim().is_empty() {
            format!("Volume bahan {}", r.category.to_lowercase())
        } else {
            format!("Bahan {}", r.material)
        };
    }
    let base = match (r.category.as_str(), r.method.as_str()) {
        ("Dinding", "area") => "Pasangan dinding".to_string(),
        ("Dinding", "exterior") => "Lapisan luar".to_string(),
        ("Lantai", "area") => "Penutup lantai".to_string(),
        ("Atap", "area") => "Penutup atap".to_string(),
        ("Plafon", "area") => "Plafon".to_string(),
        (_, "form2" | "form3" | "form4" | "soffit") => "Bekisting bruto".to_string(),
        _ if !r.category.is_empty() => format!("{} {}", r.category, method_label(&r.method)),
        _ => method_label(&r.method).to_string(),
    };
    if r.type_name.trim().is_empty() {
        base
    } else {
        format!("{} · {}", base, r.type_name)
    }
}

fn group_id(sig: &Sig, keys: &[String]) -> String {
    let mut h: u64 = 14695981039346656037;
    let mut mix = |b: u8| {
        h ^= b as u64;
        h = h.wrapping_mul(1099511628211);
    };
    for part in [
        &sig.0, &sig.1, &sig.2, &sig.3, &sig.4, &sig.5, &sig.6, &sig.7, &sig.8, &sig.9,
    ] {
        for b in part.bytes() {
            mix(b);
        }
        mix(0xff);
    }
    for k in keys {
        for b in k.bytes() {
            mix(b);
        }
        mix(0xfe);
    }
    format!("g{h:016x}")
}

/// Kanonisasi token lintas ejaan CK/grup: pengecatan->cat,
/// plesteran/plaster->plester, pembongkaran->bongkar, pemasangan/
/// pembuatan->pasang, plat/tembok/pondasi ke objek kanoniknya, dst.
fn canonical_token(t: &str) -> &str {
    match t {
        "pengecatan" | "cattembok" => "cat",
        "plesteran" | "plasteran" | "plaster" => "plester",
        "aci" => "acian",
        "pembongkaran" | "bongkaran" => "bongkar",
        "pemasangan" | "memasang" | "pembuatan" | "membuat" => "pasang",
        "pengecoran" => "beton",
        "pengikisan" | "pengerokan" => "kikis",
        "tulangan" => "pembesian",
        "galvanis" => "baja",
        "allumunium" => "aluminium",
        "upvc" => "pvc",
        "multiplex" => "multipleks",
        "exterior" | "luar" => "eksterior",
        "dalam" => "interior",
        "plat" | "pelat" | "slab" => "lantai",
        "tembok" | "partisi" => "dinding",
        "pondasi" => "fondasi",
        "langit" => "plafon",
        other => other,
    }
}

fn is_stop(t: &str) -> bool {
    matches!(
        t,
        "dan" | "atau"
            | "di"
            | "ke"
            | "dari"
            | "dengan"
            | "untuk"
            | "yang"
            | "pada"
            | "oleh"
            | "secara"
            | "termasuk"
            | "sampai"
            | "ini"
            | "itu"
            | "per"
            | "satu"
            | "meter"
            | "tinggi"
            | "lebar"
            | "tebal"
            | "diameter"
            | "dia"
            | "uk"
            | "ukuran"
            | "volume"
            | "luas"
            | "panjang"
            | "jumlah"
            | "berat"
            | "penutup"
            | "tipe"
            | "jenis"
            | "lapis"
            | "lapisan"
            | "manual"
            | "struktur"
            | "umum"
            | "biasa"
            | "standar"
            | "kerja"
            | "pekerjaan"
            | "mm"
            | "cm"
            | "m"
            | "m2"
            | "m3"
            | "buah"
            | "unit"
            | "set"
            | "titik"
            | "kg"
            | "ton"
            | "ha"
            | "hari"
            | "batang"
            | "inch"
            | "x" | "s" | "d" | "u" | "k"
    )
}

fn has_digit(t: &str) -> bool {
    t.chars().any(|c| c.is_ascii_digit())
}

/// Objek pekerjaan kanonik dari token; dipakai sebagai filter konflik,
/// bukan sebagai bukti diskriminatif (kata kategori saja terlalu umum).
fn object_of(t: &str) -> Option<&'static str> {
    Some(match t {
        "kolom" => "kolom",
        "balok" => "balok",
        "sloof" => "sloof",
        "dinding" => "dinding",
        "lantai" => "lantai",
        "atap" => "atap",
        "plafon" => "plafon",
        "fondasi" => "fondasi",
        "tangga" => "tangga",
        "pintu" => "pintu",
        "jendela" => "jendela",
        "pagar" => "pagar",
        "jalan" => "jalan",
        "pipa" => "pipa",
        "kabel" => "kabel",
        "tiang" => "tiang",
        "jembatan" => "jembatan",
        "sumur" => "sumur",
        "talang" => "talang",
        _ => return None,
    })
}

fn canonical_tokens(texts: &[&str]) -> HashSet<String> {
    let mut out = HashSet::new();
    for text in texts {
        for raw in text.to_lowercase().split(|c: char| !c.is_alphanumeric()) {
            if raw.chars().count() < 2 || has_digit(raw) {
                continue;
            }
            out.insert(canonical_token(raw).to_string());
        }
    }
    out
}

/// Keluarga jenis pekerjaan yang saling membedakan. Bila kedua sisi
/// menyebut keluarga yang sama dengan jenis berbeda, kandidat dibuang
/// (plester vs cat, bongkar vs pasang, genteng vs rangka, PVC vs baja…).
fn kinds_of(tokens: &HashSet<String>) -> Vec<HashSet<&'static str>> {
    let has = |t: &str| tokens.contains(t);
    let pick = |words: &[&'static str]| -> HashSet<&'static str> {
        words.iter().copied().filter(|w| has(w)).collect()
    };
    vec![
        pick(&[
            "plester", "acian", "cat", "keramik", "granit", "vinyl", "pasangan", "waterproofing",
            "epoxy", "marmer", "parkit",
        ]),
        pick(&["beton", "bekisting", "pembesian"]),
        pick(&["bongkar", "pasang", "kikis"]),
        pick(&["genteng", "rangka"]),
        pick(&[
            "pvc", "ppr", "hdpe", "baja", "kayu", "aluminium", "gypsum", "seng", "tembaga",
            "kaca", "multipleks", "beton",
        ]),
        pick(&["interior", "eksterior"]),
    ]
}

fn objects_of(tokens: &HashSet<String>) -> HashSet<&'static str> {
    tokens.iter().filter_map(|t| object_of(t)).collect()
}

/// Token diskriminatif: bukti kuat pencocokan. Mengecualikan kata umum,
/// angka/ukuran, token objek, dan token arah (pasang/bongkar/kikis
/// hanya dipakai sebagai keluarga konflik F2).
fn disc_tokens(canonical: &HashSet<String>) -> HashSet<String> {
    canonical
        .iter()
        .filter(|t| {
            !is_stop(t)
                && object_of(t).is_none()
                && !matches!(t.as_str(), "pasang" | "bongkar" | "kikis")
        })
        .cloned()
        .collect()
}

fn fmt_size_num(v: f64) -> String {
    if (v - v.round()).abs() < 1e-9 {
        format!("{}", v.round() as i64)
    } else {
        let s = format!("{v:.2}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/// Ekstrak tanda ukuran ternormalisasi (mm) dari teks: rantai dimensi
/// `30x30 cm` -> `300x300mm`, `tebal 15 mm` -> `15mm`, `dia. 1/2"` ->
/// `12.7mm`. Angka tanpa satuan dan tanpa konteks dia/tebal/uk bukan
/// ukuran dan diabaikan (mutu beton, slump, jumlah, dsb).
fn extract_sizes(text: &str) -> HashSet<String> {
    let lower = text.to_lowercase();
    let chars: Vec<char> = lower.chars().collect();
    let mut out = HashSet::new();
    let mut i = 0usize;
    let parse_num = |chars: &[char], mut j: usize| -> Option<(f64, usize)> {
        let start = j;
        while j < chars.len() && chars[j].is_ascii_digit() {
            j += 1;
        }
        if j == start {
            return None;
        }
        let mut value: f64 = chars[start..j].iter().collect::<String>().parse().ok()?;
        if j < chars.len() && chars[j] == '/' {
            let ds = j + 1;
            let mut k = ds;
            while k < chars.len() && chars[k].is_ascii_digit() {
                k += 1;
            }
            if k > ds {
                let den: f64 = chars[ds..k].iter().collect::<String>().parse().ok()?;
                if den != 0. {
                    value /= den;
                }
                j = k;
            }
        } else if j < chars.len() && (chars[j] == '.' || chars[j] == ',') {
            let ds = j + 1;
            let mut k = ds;
            while k < chars.len() && chars[k].is_ascii_digit() {
                k += 1;
            }
            if k > ds {
                let frac: String = std::iter::once('.').chain(chars[ds..k].iter().copied()).collect();
                if let Ok(f) = frac.parse::<f64>() {
                    value = f;
                }
                j = k;
            }
        }
        Some((value, j))
    };
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            i += 1;
            continue;
        }
        let Some((first, mut j)) = parse_num(&chars, i) else {
            i += 1;
            continue;
        };
        let mut dims = vec![first];
        loop {
            let mut k = j;
            while k < chars.len() && chars[k] == ' ' {
                k += 1;
            }
            if k < chars.len() && chars[k] == 'x' {
                let mut m = k + 1;
                while m < chars.len() && chars[m] == ' ' {
                    m += 1;
                }
                if let Some((v, nj)) = parse_num(&chars, m) {
                    dims.push(v);
                    j = nj;
                    continue;
                }
            }
            break;
        }
        let mut u = j;
        while u < chars.len() && chars[u] == ' ' {
            u += 1;
        }
        let (unit, uend): (String, usize) = if u < chars.len() && chars[u] == '"' {
            ("inch".to_string(), u + 1)
        } else {
            let us = u;
            while u < chars.len() && chars[u].is_alphabetic() {
                u += 1;
            }
            // Satuan harus berdiri sendiri (bukan awalan "m2").
            let bounded = u >= chars.len() || !chars[u].is_alphanumeric();
            (
                if bounded {
                    chars[us..u].iter().collect()
                } else {
                    String::new()
                },
                u,
            )
        };
        let factor = match unit.as_str() {
            "mm" => 1.,
            "cm" => 10.,
            "m" | "meter" => 1000.,
            "inch" => 25.4,
            _ => 0.,
        };
        if dims.len() >= 2 {
            if factor > 0. {
                out.insert(format!(
                    "{}mm",
                    dims.iter().map(|v| fmt_size_num(v * factor)).collect::<Vec<_>>().join("x")
                ));
            } else {
                out.insert(
                    dims.iter().map(|v| fmt_size_num(*v)).collect::<Vec<_>>().join("x"),
                );
            }
        } else if factor > 0. {
            out.insert(format!("{}mm", fmt_size_num(dims[0] * factor)));
        } else {
            let from = i.saturating_sub(12);
            let ctx: String = chars[from..i].iter().collect();
            if ctx.contains("dia") || ctx.contains("tebal") || ctx.contains("uk") || ctx.contains('ø') {
                out.insert(fmt_size_num(dims[0]));
            }
        }
        i = if uend > j { uend } else { j.max(i + 1) };
    }
    out
}

fn size_parts(s: &str) -> (Vec<f64>, bool) {
    let (num, has_mm) = s.strip_suffix("mm").map_or((s, false), |x| (x, true));
    (
        num.split('x')
            .filter_map(|p| p.parse::<f64>().ok())
            .collect(),
        has_mm,
    )
}

/// Ukuran cocok bila komponen sama persis, atau sisi tanpa satuan
/// dibaca sebagai cm terhadap sisi mm (`30x30` vs `300x300mm`).
/// Tanpa pasangan yang cocok pada kedua sisi, ukuran bertentangan.
fn sizes_compatible(a: &HashSet<String>, b: &HashSet<String>) -> bool {
    for x in a {
        let (xv, xmm) = size_parts(x);
        if xv.is_empty() {
            continue;
        }
        for y in b {
            let (yv, ymm) = size_parts(y);
            if xv.len() != yv.len() {
                continue;
            }
            if xv == yv {
                return true;
            }
            let fwd = xv.iter().zip(yv.iter()).all(|(p, q)| (*p * 10. - *q).abs() < 1e-9);
            let rev = xv.iter().zip(yv.iter()).all(|(p, q)| (*q * 10. - *p).abs() < 1e-9);
            if xmm != ymm && (fwd || rev) {
                return true;
            }
        }
    }
    false
}

struct Ax {
    code: String,
    name: String,
    disc: HashSet<String>,
    kinds: Vec<HashSet<&'static str>>,
    objects: HashSet<&'static str>,
    sizes: HashSet<String>,
    unit: String,
}

/// Indeks analisis terprakomputasi + indeks balik token diskriminatif,
/// dibangun sekali per panggilan groups() agar tidak ada overhead
/// pembangunan himpunan berulang per kelompok.
struct SuggestionIndex {
    axes: Vec<Ax>,
    by_token: HashMap<String, Vec<usize>>,
}

impl SuggestionIndex {
    fn new(analyses: &[Analysis]) -> Self {
        let mut axes = Vec::with_capacity(analyses.len());
        let mut by_token: HashMap<String, Vec<usize>> = HashMap::new();
        for a in analyses {
            let canonical = canonical_tokens(&[&a.name]);
            let disc = disc_tokens(&canonical);
            let ax = Ax {
                code: a.code.clone(),
                name: a.name.clone(),
                kinds: kinds_of(&canonical),
                objects: objects_of(&canonical),
                disc: disc.clone(),
                sizes: extract_sizes(&a.name),
                unit: a.unit.clone(),
            };
            let idx = axes.len();
            for t in &disc {
                by_token.entry(t.clone()).or_default().push(idx);
            }
            axes.push(ax);
        }
        Self { axes, by_token }
    }
}

/// Saran AHSP ketat dan deterministik (maks 5):
/// - kandidat hanya dari indeks balik token diskriminatif;
/// - minimal satu token diskriminatif bersama (nama generik/kategori
///   saja menghasilkan kosong);
/// - konflik keluarga jenis, objek, sisi, arah bongkar/kikis, dan
///   ukuran eksplisit yang bertentangan membuang kandidat;
/// - ukuran yang hanya ada di satu sisi tidak membuang kandidat,
///   hanya menempatkannya di tier verifikasi lebih rendah;
/// - urutan: tier (ukuran cocok > jenis cocok > diskriminatif saja),
///   lalu jumlah token diskriminatif, objek bersama, lalu kode/nama.
fn suggestion_codes(index: &SuggestionIndex, unit: &str, texts: &[&str]) -> Vec<String> {
    let canonical = canonical_tokens(texts);
    let gdisc = disc_tokens(&canonical);
    if gdisc.is_empty() {
        return vec![];
    }
    let gkinds = kinds_of(&canonical);
    let gobjects = objects_of(&canonical);
    let gsizes = extract_sizes(&texts.join(" "));
    let mut cand: Vec<usize> = vec![];
    for t in &gdisc {
        if let Some(v) = index.by_token.get(t) {
            cand.extend(v.iter().copied());
        }
    }
    cand.sort_unstable();
    cand.dedup();
    // tier, shared_disc, shared_objects, code, name
    let mut scored: Vec<(u8, usize, usize, String, String)> = vec![];
    for ci in cand {
        let a = &index.axes[ci];
        if !mapping::same(&a.unit, unit) {
            continue;
        }
        let mut conflict = false;
        let mut kind_match = 0usize;
        for (gf, af) in gkinds.iter().zip(a.kinds.iter()) {
            if !gf.is_empty() && !af.is_empty() {
                if gf.is_disjoint(af) {
                    conflict = true;
                    break;
                }
                kind_match += 1;
            }
        }
        if conflict {
            continue;
        }
        // Arah bongkar/kikis pada analisis tidak pernah cocok untuk
        // kelompok pemasangan biasa (dan sebaliknya tertangkap disjoint).
        let gdir = &gkinds[2];
        let adir = &a.kinds[2];
        if (adir.contains("bongkar") || adir.contains("kikis"))
            && !gdir.contains("bongkar")
            && !gdir.contains("kikis")
        {
            continue;
        }
        if !gobjects.is_empty()
            && !a.objects.is_empty()
            && gobjects.is_disjoint(&a.objects)
        {
            continue;
        }
        let size_match = sizes_compatible(&gsizes, &a.sizes);
        if !gsizes.is_empty() && !a.sizes.is_empty() && !size_match {
            continue;
        }
        let shared_disc = gdisc.intersection(&a.disc).count();
        if shared_disc == 0 {
            continue;
        }
        let shared_obj = gobjects.intersection(&a.objects).count();
        let tier = if size_match {
            3
        } else if kind_match > 0 {
            2
        } else {
            1
        };
        scored.push((tier, shared_disc, shared_obj, a.code.clone(), a.name.clone()));
    }
    scored.sort_by(|x, y| {
        y.0.cmp(&x.0)
            .then(y.1.cmp(&x.1))
            .then(y.2.cmp(&x.2))
            .then(x.3.cmp(&y.3))
            .then(x.4.cmp(&y.4))
    });
    let mut out: Vec<String> = vec![];
    for (_, _, _, code, _) in scored {
        if !out.contains(&code) {
            out.push(code);
        }
        if out.len() >= 5 {
            break;
        }
    }
    out
}

pub fn element_count(s: &bridge::Snapshot) -> usize {
    let mut seen: HashSet<(String, String)> = HashSet::new();
    for (i, r) in s.rows.iter().enumerate() {
        if !eligible(r) {
            continue;
        }
        let uid = r.uid.trim().to_string();
        seen.insert((
            r.link.clone(),
            if uid.is_empty() {
                format!("#{}:{}", i, r.key)
            } else {
                uid
            },
        ));
    }
    seen.len()
}

pub fn groups(p: &Project, s: &bridge::Snapshot) -> Vec<QuickGroup> {
    let mut by: BTreeMap<Sig, Vec<usize>> = BTreeMap::new();
    let mut elem_family: HashMap<(String, String, String), BTreeSet<String>> = HashMap::new();
    let mut cat_methods: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();
    let mut pending: HashMap<usize, ()> = HashMap::new();
    for (i, r) in s.rows.iter().enumerate() {
        if !eligible(r) {
            continue;
        }
        let sig: Sig = (
            r.category.clone(),
            r.family.clone(),
            r.type_name.clone(),
            r.level.clone(),
            r.zone.clone(),
            r.material.clone(),
            r.method.clone(),
            mapping::canon(&r.unit),
            r.workset.clone(),
            r.design_option.clone(),
        );
        by.entry(sig).or_default().push(i);
        cat_methods
            .entry(r.category.clone())
            .or_default()
            .insert(r.method.clone());
        elem_family
            .entry((r.link.clone(), r.uid.clone(), method_family(&r.method)))
            .or_default()
            .insert(r.method.clone());
        if r.reading().pending() {
            pending.insert(i, ());
        }
    }
    let mapped: HashSet<String> = p
        .items
        .iter()
        .flat_map(|it| it.readings.iter().map(|r| r.key.clone()))
        .collect();
    let sugg_index = SuggestionIndex::new(&p.analyses);
    let chosen_primary: HashMap<String, String> = cat_methods
        .iter()
        .filter_map(|(cat, present)| category_primary(cat, present).map(|m| (cat.clone(), m)))
        .collect();
    let mut out = vec![];
    for (sig, rows) in by {
        let first = &s.rows[rows[0]];
        let keys: Vec<String> = rows.iter().map(|&i| s.rows[i].key.clone()).collect();
        let qty: f64 = rows.iter().map(|&i| s.rows[i].quantity.unwrap_or_default()).sum();
        let name = display_name(first);
        let suggestions = suggestion_codes(
            &sugg_index,
            &sig.7,
            &[name.as_str(), sig.0.as_str(), sig.5.as_str(), sig.2.as_str()],
        );
        let is_primary = chosen_primary.get(&sig.0).is_some_and(|m| m == &sig.6);
        let mut issues = vec![];
        if sig.0 == "Dinding" && (sig.6 == "material_area" || sig.6 == "exterior") {
            issues.push(
                "Pekerjaan lapisan lanjutan di atas dasar luas dinding; pilih sendiri bila dibutuhkan, tidak dipilih otomatis."
                    .to_string(),
            );
        }
        if keys.iter().any(|k| k.contains("/derived/")) {
            issues.push(
                "Bekisting bruto turunan dari dimensi; periksa pertemuan, bidang tertutup dan bukaan."
                    .to_string(),
            );
        }
        let n_pending = rows.iter().filter(|i| pending.contains_key(i)).count();
        if n_pending > 0 {
            issues.push(format!(
                "{n_pending} elemen perlu keputusan dimensi (Revit bersih vs dimensi) di Volume."
            ));
        }
        let mut alt: BTreeSet<String> = BTreeSet::new();
        for &i in &rows {
            let r = &s.rows[i];
            if let Some(set) = elem_family.get(&(r.link.clone(), r.uid.clone(), method_family(&r.method))) {
                for m in set {
                    if m != &sig.6 {
                        alt.insert(m.clone());
                    }
                }
            }
        }
        // Isu alternatif hanya pada grup non-primary: grup utama adalah
        // dasar ukur aman untuk mode cepat, sedangkan alternatifnya yang
        // perlu peringatan agar tidak dipilih sebagai dasar yang sama.
        if !alt.is_empty() && !is_primary {
            issues.push(format!(
                "Elemen yang sama juga tersedia sebagai {}; pilih satu dasar ukur dalam pekerjaan yang sama.",
                alt.into_iter().collect::<Vec<_>>().join(", ")
            ));
        }
        let n_mapped = keys.iter().filter(|k| mapped.contains(*k)).count();
        if n_mapped > 0 && n_mapped < keys.len() {
            issues.push("Sebagian sumber sudah tertaut ke pekerjaan lain.".to_string());
        }
        // Saran kosong bukan konflik: daftar suggestions kosong dibaca UI
        // sebagai belum ada AHSP cocok (harga langsung/draf), bukan isu grup.
        out.push(QuickGroup {
            group: Group {
                id: group_id(&sig, &keys),
                category: sig.0.clone(),
                name,
                type_name: sig.2.clone(),
                level: sig.3.clone(),
                zone: sig.4.clone(),
                material: sig.5.clone(),
                method: sig.6.clone(),
                unit: sig.7.clone(),
                qty,
                count: rows.len(),
                issues,
                suggestions,
                primary: is_primary,
                linked: !keys.is_empty() && n_mapped == keys.len(),
                workset: sig.8.clone(),
                design_option: sig.9.clone(),
            },
            rows: rows.clone(),
            keys: keys.clone(),
        });
    }
    out
}

fn auto_code_base(base: &str, used: &HashSet<String>) -> String {
    let mut candidate = base.to_string();
    let mut n = 2;
    while used.contains(&candidate.to_uppercase()) {
        candidate = format!("{base}-{n}");
        n += 1;
    }
    candidate
}
fn auto_code(group_id: &str, used: &HashSet<String>) -> String {
    let base = format!(
        "RV-{}",
        group_id[1..7.min(group_id.len())].to_ascii_uppercase()
    );
    auto_code_base(&base, used)
}
/// Hash FNV-1a deterministik atas kunci terpilih terurut; identitas item
/// subset diturunkan darinya agar preview ulang atas subset yang sama
/// stabil dan subset berbeda dari kelompok yang sama tidak bertabrakan.
fn keys_hash(keys: &[String]) -> String {
    let mut sorted: Vec<&String> = keys.iter().collect();
    sorted.sort();
    let mut h: u64 = 14695981039346656037;
    for k in sorted {
        for b in k.bytes() {
            h ^= b as u64;
            h = h.wrapping_mul(1099511628211);
        }
        h ^= 0xfe;
        h = h.wrapping_mul(1099511628211);
    }
    format!("{h:016x}")
}

pub fn preview(p: &Project, s: &bridge::Snapshot, choices: &[Choice]) -> Result<Project> {
    s.check(p)?;
    ensure!(!s.stale, "Baca ulang data model di Revit terlebih dahulu");
    ensure!(!p.rates_locked, "Tarif terkunci. Buka kunci harga sebelum mengambil volume.");
    ensure!(!choices.is_empty(), "Pilih minimal satu kelompok");
    let mut seen: HashSet<String> = HashSet::new();
    for c in choices {
        ensure!(seen.insert(c.id.clone()), "Pilihan kelompok ganda: {}", c.id);
        ensure!(
            c.price.is_finite() && c.price >= 0.,
            "Harga tidak valid pada pilihan {}",
            c.id
        );
    }
    let gs = groups(p, s);
    let by_id: HashMap<String, &QuickGroup> =
        gs.iter().map(|g| (g.group.id.clone(), g)).collect();
    let analyses: HashMap<&str, &Analysis> =
        p.analyses.iter().map(|a| (a.code.as_str(), a)).collect();
    for c in choices {
        let grp = by_id
            .get(&c.id)
            .with_context(|| format!("Kelompok {} tidak ditemukan. Baca ulang sumber.", c.id))?;
        if !c.analysis.is_empty() {
            let a = analyses
                .get(c.analysis.as_str())
                .with_context(|| format!("AHSP {} tidak ada di proyek", c.analysis))?;
            ensure!(
                mapping::same(&a.unit, &grp.group.unit),
                "Satuan AHSP {} berbeda dari kelompok {}",
                c.analysis,
                grp.group.name
            );
        }
    }
    let mut next = p.clone();
    let mut existing_keys: HashSet<String> = next
        .items
        .iter()
        .flat_map(|it| it.readings.iter().map(|r| r.key.clone()))
        .collect();
    let mut used_codes: HashSet<String> = next
        .items
        .iter()
        .map(|it| it.code.trim().to_uppercase())
        .collect();
    let mut used_ids: HashSet<String> =
        next.items.iter().map(|it| it.id.clone()).collect();
    let mut added = 0usize;
    for c in choices {
        let grp = by_id[&c.id];
        // Subset per kunci baris: kosong = kelompok penuh. Kunci asing,
        // kosong, ganda, atau kedaluwarsa menolak seluruh preview.
        let subset_hash: Option<String> = if c.keys.is_empty() {
            None
        } else {
            let mut seen_keys: HashSet<&str> = HashSet::new();
            for k in &c.keys {
                ensure!(
                    !k.trim().is_empty(),
                    "Kunci baris kosong pada pilihan {}",
                    grp.group.name
                );
                ensure!(
                    seen_keys.insert(k.as_str()),
                    "Kunci baris ganda {} pada pilihan {}",
                    k,
                    grp.group.name
                );
            }
            let by_key: HashMap<&str, usize> = grp
                .rows
                .iter()
                .map(|&i| (s.rows[i].key.as_str(), i))
                .collect();
            for k in &c.keys {
                let &i = by_key.get(k.as_str()).with_context(|| {
                    format!("Kunci {} bukan milik kelompok {}", k, grp.group.name)
                })?;
                let r = &s.rows[i];
                ensure!(
                    !r.stale && r.quantity.is_some_and(|q| q.is_finite() && q > 0.),
                    "Baris kunci {} kedaluwarsa atau tanpa nilai",
                    k
                );
            }
            Some(keys_hash(&c.keys))
        };
        let sel_set: HashSet<String> = if c.keys.is_empty() {
            grp.keys.iter().cloned().collect()
        } else {
            c.keys.iter().cloned().collect()
        };
        let sel_rows: Vec<usize> = grp
            .rows
            .iter()
            .copied()
            .filter(|&i| sel_set.contains(&s.rows[i].key))
            .collect();
        let n_mapped = sel_set.iter().filter(|k| existing_keys.contains(*k)).count();
        if n_mapped == sel_set.len() && !sel_set.is_empty() {
            // Sudah tertaut penuh (untuk subset: seluruh kunci terpilih):
            // idempotent, tidak menggandakan.
            continue;
        }
        if n_mapped > 0 {
            // Sebagian tertaut tidak pernah diabaikan diam-diam: batalkan
            // seluruh preview agar pengguna menyelesaikan tautan lama.
            bail!(
                "Kelompok {} sebagian sudah tertaut ({n_mapped} dari {} sumber terpilih). Selesaikan tautan lama di Volume dahulu; pilihan tidak diabaikan sebagian.",
                grp.group.name,
                sel_set.len()
            );
        }
        let unit = if c.analysis.is_empty() {
            grp.group.unit.clone()
        } else {
            analyses[c.analysis.as_str()].unit.clone()
        };
        let location = match (grp.group.level.as_str(), grp.group.zone.as_str()) {
            ("", "") => String::new(),
            (a, "") => a.to_string(),
            ("", b) => b.to_string(),
            (a, b) => format!("{a} / {b}"),
        };
        // Identitas item unik per kegunaan: dasar deterministik dari
        // kelompok (subset: dari hash kunci terpilih), sufiks bila ID itu
        // sudah dipakai pekerjaan lain yang sah dan berbeda sumber.
        let base_id = match &subset_hash {
            Some(hash) => format!("quick-{}-{}", grp.group.id, &hash[..8]),
            None => format!("quick-{}", grp.group.id),
        };
        let mut item_id = base_id.clone();
        let mut suffix = 2usize;
        while used_ids.contains(&item_id) {
            item_id = format!("{base_id}-{suffix}");
            suffix += 1;
        }
        let code = match &subset_hash {
            Some(hash) => auto_code_base(
                &format!("RV-{}", hash[..6].to_ascii_uppercase()),
                &used_codes,
            ),
            None => auto_code(&grp.group.id, &used_codes),
        };
        let n_sumber = if subset_hash.is_some() {
            sel_rows.len()
        } else {
            grp.group.count
        };
        let mut item = Item {
            id: item_id,
            code,
            name: grp.group.name.clone(),
            group: grp.group.category.clone(),
            location,
            unit,
            analysis: c.analysis.clone(),
            price: if c.analysis.is_empty() { c.price } else { 0. },
            source: format!(
                "Ambil volume Revit · {} · {} elemen · {}",
                grp.group.method,
                n_sumber,
                s.model_id
            ),
            ..Default::default()
        };
        for &i in &sel_rows {
            let mut r = s.rows[i].reading();
            r.unit = item.unit.clone();
            item.readings.push(r);
        }
        crate::overlap::ensure_clean(&item)?;
        used_ids.insert(item.id.clone());
        used_codes.insert(item.code.trim().to_uppercase());
        for r in &item.readings {
            existing_keys.insert(r.key.clone());
        }
        next.items.push(item);
        added += 1;
    }
    if added == 0 {
        return Ok(next);
    }
    s.sync(&mut next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bridge::{Row, Snapshot};

    fn row(key: &str, cat: &str, method: &str, unit: &str, qty: f64, uid: &str) -> Row {
        Row {
            key: key.into(),
            uid: uid.into(),
            element_id: uid.into(),
            category: cat.into(),
            family: "Fam".into(),
            type_name: "Tipe A".into(),
            level: "F.F.L.2".into(),
            method: method.into(),
            unit: unit.into(),
            quantity: Some(qty),
            ..Default::default()
        }
    }
    fn snap(rows: Vec<Row>) -> Snapshot {
        Snapshot {
            schema: 1,
            model_id: "model-uji".into(),
            rows,
            ..Default::default()
        }
    }
    fn proyek() -> Project {
        let mut p = Project::default();
        p.name = "Uji".into();
        p.address = "Uji".into();
        p.reviewer = "Uji".into();
        p.analyses.push(Analysis {
            code: "SER-01".into(),
            name: "Keramik lantai".into(),
            unit: "m²".into(),
            ..Default::default()
        });
        p.analyses.push(Analysis {
            code: "CAT-01".into(),
            name: "Cat interior".into(),
            unit: "m²".into(),
            ..Default::default()
        });
        p
    }
    fn cari<'a>(gs: &'a [QuickGroup], method: &str) -> &'a QuickGroup {
        gs.iter().find(|g| g.group.method == method).expect("grup metode")
    }

    #[test]
    fn grup_891537_primary_dan_alternatif() {
        let mut pasir = row("k-pasir", "Lantai", "material_area", "m²", 16.7064, "891537");
        pasir.material = "01. Pasir".into();
        let vol = row("k-vol", "Lantai", "volume", "m³", 1.420044, "891537");
        let mut area_row = row("k-area", "Lantai", "area", "m²", 16.7064, "891537");
        area_row.type_name = "Keramik Kamar".into();
        let s = snap(vec![
            area_row,
            pasir,
            vol,
            row("k-count", "Lantai", "count", "bh", 1., "891537"),
        ]);
        let p = proyek();
        let gs = groups(&p, &s);
        let area = cari(&gs, "area");
        assert!(area.group.primary);
        assert!((area.group.qty - 16.7064).abs() < 1e-9);
        assert_eq!(area.group.count, 1);
        assert!(
            !area.group.issues.iter().any(|i| i.contains("satu dasar")),
            "grup utama harus aman tanpa isu alternatif: {:?}",
            area.group.issues
        );
        let mat = cari(&gs, "material_area");
        assert!(!mat.group.primary);
        assert!(
            mat.group.issues.iter().any(|i| i.contains("area")),
            "{:?}",
            mat.group.issues
        );
        assert!(area.group.suggestions.contains(&"SER-01".to_string()), "{:?}", area.group.suggestions);
        // Satu dasar utama per kategori Lantai: volume beton dan count
        // untuk elemen yang sama bukan primary.
        assert!(!cari(&gs, "volume").group.primary);
        assert!(!cari(&gs, "count").group.primary);
        let primaries: Vec<&str> = gs
            .iter()
            .filter(|g| g.group.primary && g.group.category == "Lantai")
            .map(|g| g.group.method.as_str())
            .collect();
        assert_eq!(primaries, vec!["area"]);
        let gs2 = groups(&p, &s);
        assert_eq!(
            gs.iter().map(|g| g.group.id.clone()).collect::<Vec<_>>(),
            gs2.iter().map(|g| g.group.id.clone()).collect::<Vec<_>>()
        );
    }

    #[test]
    fn grup_pisah_level_dan_nol_dikecualikan() {
        let mut r2 = row("k2", "Lantai", "area", "m²", 10., "e2");
        r2.level = "F.F.L.1".into();
        let zero = row("k0", "Lantai", "area", "m²", 0., "e0");
        let s = snap(vec![row("k1", "Lantai", "area", "m²", 10., "e1"), r2, zero]);
        let gs = groups(&proyek(), &s);
        let areas: Vec<_> = gs.iter().filter(|g| g.group.method == "area").collect();
        assert_eq!(areas.len(), 2);
        assert!(areas.iter().all(|g| g.group.count == 1 && (g.group.qty - 10.).abs() < 1e-9));
    }

    #[test]
    fn grup_linked_dan_pending_dimensi() {
        let mut p = proyek();
        let mut existing = row("k-area", "Lantai", "area", "m²", 16.7064, "891537").reading();
        existing.qty = 16.7064;
        p.items.push(Item {
            id: "ada".into(),
            code: "1.1".into(),
            name: "Lantai lama".into(),
            unit: "m²".into(),
            price: 100000.,
            source: "Uji".into(),
            readings: vec![existing],
            ..Default::default()
        });
        let mut wall = row("k-wall", "Dinding", "volume", "m³", 2.093819004, "374294");
        wall.dimensions = Some([3.90190025, 1., 1.]);
        let s = snap(vec![row("k-area", "Lantai", "area", "m²", 16.7064, "891537"), wall]);
        let gs = groups(&p, &s);
        assert!(cari(&gs, "area").group.linked);
        assert!(
            cari(&gs, "volume").group.issues.iter().any(|i| i.contains("dimensi")),
            "{:?}",
            cari(&gs, "volume").group.issues
        );
    }

    fn pilihan(gs: &[QuickGroup], method: &str, price: f64) -> Choice {
        Choice {
            id: cari(gs, method).group.id.clone(),
            analysis: String::new(),
            price, keys: vec![] }
    }

    #[test]
    fn r3_primary_per_kategori() {
        let s = snap(vec![
            row("a1", "Kolom struktur", "volume", "m³", 3., "k1"),
            row("a2", "Kolom struktur", "area", "m²", 9., "k1"),
            row("p1", "Pipa", "length", "m", 12., "pp1"),
            row("p2", "Pipa", "volume", "m³", 1., "pp1"),
            row("d1", "Pintu", "count", "bh", 2., "dr1"),
            row("d2", "Pintu", "area", "m²", 4., "dr1"),
            row("at1", "Atap", "volume", "m³", 2., "at"),
            row("at2", "Atap", "area", "m²", 20., "at"),
        ]);
        let gs = groups(&proyek(), &s);
        let prim = |cat: &str| -> Vec<String> {
            gs.iter()
                .filter(|g| g.group.primary && g.group.category == cat)
                .map(|g| g.group.method.clone())
                .collect()
        };
        assert_eq!(prim("Kolom struktur"), vec!["volume"]);
        assert_eq!(prim("Pipa"), vec!["length"]);
        assert_eq!(prim("Pintu"), vec!["count"]);
        assert_eq!(prim("Atap"), vec!["area"]);
    }

    #[test]
    fn r3_pilih_utama_lantai_891537_hanya_area() {
        let mut pasir = row("k-pasir", "Lantai", "material_area", "m²", 16.7064, "891537");
        pasir.material = "01. Pasir".into();
        let s = snap(vec![
            row("k-area", "Lantai", "area", "m²", 16.7064, "891537"),
            pasir,
            row("k-vol", "Lantai", "volume", "m³", 1.420044, "891537"),
            row("k-count", "Lantai", "count", "bh", 1., "891537"),
        ]);
        let p = proyek();
        let gs = groups(&p, &s);
        let utama: Vec<&QuickGroup> = gs
            .iter()
            .filter(|g| g.group.primary && g.group.category == "Lantai")
            .collect();
        assert_eq!(utama.len(), 1);
        let n = preview(&p, &s, &[pilihan(&gs, "area", 100000.)]).unwrap();
        assert_eq!(n.items.len(), 1);
        assert!((n.items[0].qty() - 16.7064).abs() < 1e-9);
        assert_eq!(n.items[0].unit, "m²");
        assert_eq!(n.items[0].readings.len(), 1);
        assert_eq!(n.items[0].readings[0].method, "area");
    }

    #[test]
    fn r3_linked_sebagian_ditolak_explisit_tak_diabaikan() {
        let mut p = proyek();
        let mut existing = row("k1", "Lantai", "area", "m²", 10., "e1").reading();
        existing.qty = 10.;
        p.items.push(Item {
            id: "ada".into(),
            code: "1.1".into(),
            name: "Sebagian lantai".into(),
            unit: "m²".into(),
            price: 100000.,
            source: "Uji".into(),
            readings: vec![existing],
            ..Default::default()
        });
        let s = snap(vec![
            row("k1", "Lantai", "area", "m²", 10., "e1"),
            row("k2", "Lantai", "area", "m²", 10., "e2"),
        ]);
        let gs = groups(&p, &s);
        let g = cari(&gs, "area");
        assert!(!g.group.linked);
        assert!(
            g.group.issues.iter().any(|i| i.contains("Sebagian")),
            "{:?}",
            g.group.issues
        );
        let before = p.clone();
        let err = preview(&p, &s, &[pilihan(&gs, "area", 1.)]).unwrap_err();
        assert!(err.to_string().contains("sebagian sudah tertaut"), "{err}");
        assert_eq!(p, before);
    }

    #[test]
    fn r3_id_item_bentrok_mendapat_sufiks_unik() {
        let s = snap(vec![row("k-area", "Lantai", "area", "m²", 16.7064, "891537")]);
        let mut p = proyek();
        let gs = groups(&p, &s);
        let base_id = format!("quick-{}", gs[0].group.id);
        p.items.push(Item {
            id: base_id.clone(),
            code: "9.9".into(),
            name: "Pekerjaan lain sah".into(),
            unit: "m²".into(),
            price: 1.,
            source: "Uji".into(),
            ..Default::default()
        });
        let n = preview(&p, &s, &[pilihan(&gs, "area", 100000.)]).unwrap();
        assert_eq!(n.items.len(), 2);
        assert_ne!(n.items[1].id, base_id);
        assert!(n.items[1].id.starts_with("quick-"));
        assert_eq!(n.items[1].readings.len(), 1);
        let ids: Vec<&str> = n.items.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids.iter().collect::<std::collections::HashSet<_>>().len(), 2);
    }

    #[test]
    fn r3_dinding_lanjutan_plester_acian_cat_dan_volume_netral() {
        let mut plester = row("w-pl", "Dinding", "material_area", "m²", 10., "w1");
        plester.material = "01. Plaster (1-4)".into();
        plester.type_name = "Bata".into();
        let mut acian = row("w-ac", "Dinding", "material_area", "m²", 10., "w1");
        acian.material = "01. Acian".into();
        acian.type_name = "Bata".into();
        let mut cat = row("w-cat", "Dinding", "material_area", "m²", 10., "w1");
        cat.material = "Cat · Interior Putih".into();
        cat.type_name = "Bata".into();
        let luar = row("w-luar", "Dinding", "exterior", "m²", 10., "w1");
        let mut kolom = row("k1", "Kolom struktur", "volume", "m³", 3., "kk1");
        kolom.type_name = "K1".into();
        let mut kolom_beton = row("k2", "Kolom struktur", "volume", "m³", 3., "kk2");
        kolom_beton.type_name = "Beton B1".into();
        let s = snap(vec![
            row("w-area", "Dinding", "area", "m²", 10., "w1"),
            plester,
            acian,
            cat,
            luar,
            kolom,
            kolom_beton,
        ]);
        let gs = groups(&proyek(), &s);
        let nama = |mat: &str| {
            gs.iter()
                .find(|g| g.group.material == mat)
                .map(|g| g.group.name.clone())
                .unwrap_or_default()
        };
        assert!(nama("01. Plaster (1-4)").starts_with("Plesteran"), "{}", nama("01. Plaster (1-4)"));
        assert!(nama("01. Acian").starts_with("Acian"), "{}", nama("01. Acian"));
        assert!(nama("Cat · Interior Putih").starts_with("Pengecatan"), "{}", nama("Cat · Interior Putih"));
        for g in gs
            .iter()
            .filter(|g| g.group.category == "Dinding" && g.group.method == "material_area")
        {
            assert!(!g.group.primary);
            assert!(
                g.group.issues.iter().any(|i| i.contains("lapisan lanjutan")),
                "{}: {:?}",
                g.group.name,
                g.group.issues
            );
        }
        let g_luar = gs.iter().find(|g| g.group.method == "exterior").unwrap();
        assert!(!g_luar.group.primary);
        assert!(g_luar.group.issues.iter().any(|i| i.contains("lapisan lanjutan")));
        // Volume kolom tanpa info material: netral, bukan "Beton".
        let g_vol = gs
            .iter()
            .find(|g| g.group.category == "Kolom struktur" && g.group.type_name == "K1")
            .unwrap();
        assert!(g_vol.group.name.starts_with("Volume kolom struktur"), "{}", g_vol.group.name);
        let g_beton = gs
            .iter()
            .find(|g| g.group.category == "Kolom struktur" && g.group.type_name == "Beton B1")
            .unwrap();
        assert!(g_beton.group.name.starts_with("Beton"), "{}", g_beton.group.name);
    }

    #[test]
    fn preview_tunggal_draf_dan_dua_kali_identik() {
        let s = snap(vec![row("k-area", "Lantai", "area", "m²", 16.7064, "891537")]);
        let p = proyek();
        let gs = groups(&p, &s);
        let choices = vec![pilihan(&gs, "area", 0.)];
        let n1 = preview(&p, &s, &choices).unwrap();
        assert_eq!(n1.items.len(), 1);
        let it = &n1.items[0];
        assert!(it.code.starts_with("RV-"), "{}", it.code);
        assert!(it.id.starts_with("quick-"), "{}", it.id);
        assert!(it.rules.is_empty());
        assert!(it.source.contains("Revit"));
        assert!((it.qty() - 16.7064).abs() < 1e-9);
        assert_eq!(it.price, 0.);
        assert!(n1.inspect().iter().any(|x| x.contains("harga langsung")), "{:?}", n1.inspect());
        let n2 = preview(&p, &s, &choices).unwrap();
        assert_eq!(n1.items, n2.items);
        // Sesudah tersimpan sebagai p baru, pilihan yang sama tidak menggandakan.
        let n3 = preview(&n1, &s, &choices).unwrap();
        assert_eq!(n3.items.len(), 1);
        assert!((n3.items[0].qty() - 16.7064).abs() < 1e-9);
    }

    #[test]
    fn preview_massal_dua_grup() {
        let s = snap(vec![
            row("k-area", "Lantai", "area", "m²", 16.7064, "891537"),
            row("k-pintu", "Pintu", "count", "bh", 2., "p1"),
        ]);
        let p = proyek();
        let gs = groups(&p, &s);
        let choices = vec![pilihan(&gs, "area", 100000.), pilihan(&gs, "count", 500000.)];
        let n = preview(&p, &s, &choices).unwrap();
        assert_eq!(n.items.len(), 2);
        assert_ne!(n.items[0].code, n.items[1].code);
    }

    #[test]
    fn preview_validasi_menolak_input_buruk() {
        let s = snap(vec![row("k-area", "Lantai", "area", "m²", 16.7064, "891537")]);
        let mut p = proyek();
        let gs = groups(&p, &s);
        let good_id = gs.first().map(|g| g.group.id.clone()).unwrap_or_default();
        // alasan salah unit: CAT-01 diubah menjadi m³
        let mut p_unit = proyek();
        p_unit.analyses[1].unit = "m³".into();
        let kasus: Vec<(Project, Snapshot, Vec<Choice>)> = vec![
            (p.clone(), s.clone(), vec![Choice { id: "tidak-ada".into(), analysis: String::new(), price: 1., keys: vec![] }]),
            (p.clone(), s.clone(), vec![
                Choice { id: good_id.clone(), analysis: String::new(), price: 1., keys: vec![] },
                Choice { id: good_id.clone(), analysis: String::new(), price: 1., keys: vec![] },
            ]),
            (p.clone(), s.clone(), vec![Choice { id: good_id.clone(), analysis: String::new(), price: -1., keys: vec![] }]),
            (p.clone(), s.clone(), vec![Choice { id: good_id.clone(), analysis: String::new(), price: f64::NAN, keys: vec![] }]),
            (p.clone(), s.clone(), vec![Choice { id: good_id.clone(), analysis: "TIDAK-ADA".into(), price: 0., keys: vec![] }]),
            (p_unit, s.clone(), vec![Choice { id: good_id.clone(), analysis: "CAT-01".into(), price: 0., keys: vec![] }]),
        ];
        for (pp, ss, ch) in kasus {
            assert!(preview(&pp, &ss, &ch).is_err());
            assert_eq!(pp.items.len(), p.items.len());
        }
        let mut stale = s.clone();
        stale.stale = true;
        assert!(preview(&p, &stale, &[Choice { id: good_id.clone(), analysis: String::new(), price: 1., keys: vec![] }]).is_err());
        p.model = "model-lain".into();
        assert!(preview(&p, &s, &[Choice { id: good_id.clone(), analysis: String::new(), price: 1., keys: vec![] }]).is_err());
        p.model.clear();
        p.rates_locked = true;
        assert!(preview(&p, &s, &[Choice { id: good_id.clone(), analysis: String::new(), price: 1., keys: vec![] }]).is_err());
    }

    #[test]
    fn preview_konflik_internal_ditolak() {
        let s = snap(vec![
            row("k-a", "Lantai", "area", "m²", 10., "e1"),
            row("k-b", "Lantai", "area", "m²", 10., "e1"),
        ]);
        let p = proyek();
        let gs = groups(&p, &s);
        assert!(preview(&p, &s, &[pilihan(&gs, "area", 1.)]).is_err());
    }

    fn proyek_ck() -> Project {
        let mut p = Project::default();
        for (code, name, unit) in [
            ("K10", "Pemasangan 1 m2 lantai keramik uk. 10x10 cm (1SP : 2PP)", "m²"),
            ("K20", "Pemasangan 1 m2 lantai keramik uk. 20x20 cm (1SP : 2PP)", "m²"),
            ("K30", "Pemasangan 1 m2 lantai keramik uk. 30x30 cm (1SP : 2PP)", "m²"),
            ("K40", "Pemasangan 1 m2 lantai keramik uk. 40x40 cm (1SP : 2PP)", "m²"),
            ("K50", "Pemasangan 1 m2 lantai keramik uk. 50x50 cm (1SP : 2PP)", "m²"),
            ("K60", "Pemasangan 1 m2 lantai keramik uk. 60x60 cm (1SP : 2PP)", "m²"),
            ("PL1", "Pemasangan 1 m2 plesteran 1SP : 1PP tebal 15 mm", "m²"),
            ("PL2", "Pemasangan 1 m2 plesteran 1SP : 2PP tebal 15 mm", "m²"),
            ("AC1", "Pemasangan 1 m2 acian", "m²"),
            ("CTI", "Pengecatan 1 m2 tembok baru Interior (1 lapis cat dasar, 2 lapis cat penutup)", "m²"),
            ("CTE", "Pengecatan 1 m2 tembok baru Ekterior (1 lapis cat dasar, 2 lapis cat penutup), eksterior", "m²"),
            ("KIK", "Pengikisan/pengerokan 1 m2 permukaan cat lama (cat minyak)", "m²"),
            ("PVC1", "Pemasangan 1 m' pipa PVC AW, dia. 1/2\" (15 mm) + Isolasi", "m"),
            ("PVG", "Pemasangan 1 m' pipa galvanis dia. 15 mm", "m"),
            ("KBL", "pemasangan 1 m' kabel UTP CAT 6 + PVC Conduit HI 20 mm2", "m"),
            ("RG", "Pemasangan 1 m2 rangka atap pelana baja ringan (canai dingin) profil C75", "m²"),
            ("GT", "Pemasangan 1 m2 rangka atap genteng keramik, kayu kelas II", "m²"),
            ("GTL", "Pembongkaran 1 m2 Penutup Atap Genteng Tanah Liat", "m²"),
            ("BT", "1 m3 beton mutu rendah f'c 20 MPa secara manual", "m³"),
            ("BK", "Pemasangan 1 m2 bekisting untuk kolom (3 kali pakai)", "m²"),
            ("PB", "Pemasangan 1 m2 panel beton pracetak 50x50x240 untuk pagar", "m²"),
            ("BN1", "Bongkaran 1 m3 pasangan bata merah secara manual", "m³"),
            ("PS3", "Pemasangan pasangan bata merah", "m³"),
        ] {
            p.analyses.push(Analysis {
                code: code.into(),
                name: name.into(),
                unit: unit.into(),
                ..Default::default()
            });
        }
        p
    }
    fn sug(unit: &str, texts: &[&str]) -> Vec<String> {
        let p = proyek_ck();
        let idx = SuggestionIndex::new(&p.analyses);
        suggestion_codes(&idx, unit, texts)
    }

    #[test]
    fn r4_keramik_ukuran_pasti_dan_tidak_diketahui() {
        let exact = sug("m²", &["Penutup lantai · Keramik 30x30", "Lantai", "", "Keramik 30x30"]);
        assert_eq!(exact, vec!["K30".to_string()], "{exact:?}");
        let nosize = sug("m²", &["Penutup lantai · Keramik Kamar", "Lantai", "", "Keramik Kamar"]);
        assert!(nosize.contains(&"K20".to_string()) && nosize.contains(&"K30".to_string()), "{nosize:?}");
        assert!(!nosize.contains(&"PL1".to_string()), "keramik vs plester: {nosize:?}");
    }

    #[test]
    fn r4_cat_interior_vs_aci_eksterior_kikis() {
        let cat = sug("m²", &["Pengecatan · Bata", "Dinding", "Cat · Interior Putih", "Bata"]);
        assert!(cat.contains(&"CTI".to_string()), "{cat:?}");
        assert!(!cat.contains(&"CTE".to_string()), "sisi bertentangan: {cat:?}");
        assert!(!cat.contains(&"AC1".to_string()), "cat vs aci: {cat:?}");
        assert!(!cat.contains(&"KIK".to_string()), "kikis cat lama: {cat:?}");
        let plester = sug("m²", &["Plesteran · Bata", "Dinding", "01. Plaster (1-4)", "Bata"]);
        assert!(plester.contains(&"PL1".to_string()) && plester.contains(&"PL2".to_string()), "{plester:?}");
        assert!(!plester.contains(&"AC1".to_string()) && !plester.contains(&"CTI".to_string()), "{plester:?}");
    }

    #[test]
    fn r4_pipa_pvc_vs_galvanis_dan_kabel() {
        let pvc = sug("m", &["Pipa · PVC", "Pipa", "PVC", "NSMTS - PVC Kolektor Shaft"]);
        assert!(pvc.contains(&"PVC1".to_string()), "{pvc:?}");
        assert!(!pvc.contains(&"PVG".to_string()), "pvc vs galvanis: {pvc:?}");
        assert!(!pvc.contains(&"KBL".to_string()), "pipa vs kabel: {pvc:?}");
        let ppr = sug("m", &["Pipa · PPR", "Pipa", "PPR", "NSMTS - PPR Air Bersih"]);
        assert!(!ppr.contains(&"PVC1".to_string()), "ppr vs pvc: {ppr:?}");
        assert!(ppr.is_empty(), "tanpa analisis PPR bukti kosong: {ppr:?}");
    }

    #[test]
    fn r4_genteng_vs_rangka_dan_bongkar() {
        let genteng = sug("m²", &["Penutup atap · Atap Genteng", "Atap", "", "Atap_Genteng"]);
        assert!(genteng.contains(&"GT".to_string()), "{genteng:?}");
        assert!(!genteng.contains(&"RG".to_string()), "genteng vs rangka baja: {genteng:?}");
        assert!(!genteng.contains(&"GTL".to_string()), "bongkaran genteng: {genteng:?}");
        let rangka = sug("m²", &["Rangka atap · Pelana", "Atap", "", "Rangka Atap Pelana"]);
        assert!(rangka.contains(&"RG".to_string()), "{rangka:?}");
        assert!(!rangka.contains(&"GTL".to_string()), "{rangka:?}");
    }

    #[test]
    fn r4_beton_vs_bekisting_dan_panel() {
        let beton = sug("m³", &["Beton · Kolom B1", "Kolom struktur", "", "Beton B1"]);
        assert!(beton.contains(&"BT".to_string()), "{beton:?}");
        let bekisting = sug("m²", &["Bekisting · Kolom", "Kolom struktur", "", "Bekisting Kolom"]);
        assert!(bekisting.contains(&"BK".to_string()), "{bekisting:?}");
        assert!(!bekisting.contains(&"PB".to_string()), "bekisting vs beton: {bekisting:?}");
    }

    #[test]
    fn r4_nama_generik_tanpa_bukti_kosong() {
        let kolom = sug("m³", &["Volume kolom struktur · Kp 12/12", "Kolom struktur", "", "Kp 12/12"]);
        assert!(kolom.is_empty(), "{kolom:?}");
        let tipe = sug("m²", &["Penutup lantai · Tipe A", "Lantai", "", "Tipe A"]);
        assert!(tipe.is_empty(), "{tipe:?}");
    }

    #[test]
    fn r4_bongkar_vs_pasang() {
        let bongkar = sug("m³", &["Bongkaran pasangan bata", "Dinding", "", "Bongkaran Pasangan Bata"]);
        assert!(bongkar.contains(&"BN1".to_string()), "{bongkar:?}");
        assert!(!bongkar.contains(&"PS3".to_string()), "bongkar vs pasang: {bongkar:?}");
    }

    #[test]
    fn r4_ranking_deterministik_maks5() {
        let texts = ["Penutup lantai · Keramik Kamar", "Lantai", "", "Keramik Kamar"];
        let a = sug("m²", &texts);
        let b = sug("m²", &texts);
        assert_eq!(a, b);
        assert_eq!(a.len(), 5, "{a:?}");
        assert_eq!(a, vec!["K10", "K20", "K30", "K40", "K50"]);
    }

    #[test]
    fn r4_ck_riil_jika_tersedia() {
        let path = std::path::Path::new("../run/Codex-R3/data/ck.tre3");
        if !path.exists() {
            return;
        }
        let ck = crate::engine::read(path, None).unwrap();
        let idx = SuggestionIndex::new(&ck.analyses);
        assert!(ck.analyses.len() > 1000);
        let pvc = suggestion_codes(
            &idx,
            "m",
            &["Pipa · PVC", "Pipa", "PVC", "NSMTS - PVC Kolektor Shaft"],
        );
        assert!(pvc.iter().any(|c| c.starts_with("5.5.4.")), "{pvc:?}");
        assert!(
            !pvc.iter().any(|c| c.starts_with("6.4.2.")),
            "pipa galvanis harus terbuang: {pvc:?}"
        );
        let keramik = suggestion_codes(
            &idx,
            "m²",
            &["Penutup lantai · Keramik 30x30", "Lantai", "", "Keramik 30x30"],
        );
        assert!(keramik.contains(&"3.9.8.2".to_string()), "{keramik:?}");
        for code in &keramik {
            let a = ck.analyses.iter().find(|a| &a.code == code).unwrap();
            assert!(a.name.contains("30x30"), "{code}: {}", a.name);
        }
        let plester = suggestion_codes(
            &idx,
            "m²",
            &["Plesteran · Bata", "Dinding", "01. Plaster (1-4)", "Bata"],
        );
        assert!(plester.contains(&"3.7.1".to_string()), "{plester:?}");
        let cat = suggestion_codes(
            &idx,
            "m²",
            &["Pengecatan · Bata", "Dinding", "Cat · Interior Putih", "Bata"],
        );
        assert!(cat.contains(&"3.8.10.1".to_string()), "{cat:?}");
        assert!(!cat.contains(&"3.8.10.2".to_string()), "eksterior tertukar: {cat:?}");
        assert!(!cat.contains(&"3.7.8".to_string()), "acian tertukar: {cat:?}");
    }

    #[test]
    fn fixture_asli_891537() {
        let path = std::path::Path::new("../fixtures/snapshot.json");
        let s = Snapshot::load(path).unwrap();
        let p = Project::default();
        let gs = groups(&p, &s);
        assert!(!gs.is_empty());
        let area_idx: Vec<usize> = s
            .rows
            .iter()
            .enumerate()
            .filter(|(_, r)| r.element_id == "891537" && r.method == "area")
            .map(|(i, _)| i)
            .collect();
        assert_eq!(area_idx.len(), 1);
        let g = gs
            .iter()
            .find(|g| g.rows.contains(&area_idx[0]))
            .expect("grup area 891537");
        assert_eq!(g.group.method, "area");
        assert_eq!(g.group.category, "Lantai");
        assert!(g.group.primary);
        assert!(g.group.qty >= 16.7064 - 1e-6, "qty {}", g.group.qty);
        let mat_key = s
            .rows
            .iter()
            .find(|r| r.element_id == "891537" && r.method == "material_area")
            .map(|r| r.key.clone())
            .unwrap();
        let gm = gs.iter().find(|g| g.keys.contains(&mat_key)).unwrap();
        assert!(!gm.group.primary);
        assert!(element_count(&s) >= 884);
        // Target snapshot penuh: seluruh luas lantai area gabungan.
        let total_lantai_area: f64 = gs
            .iter()
            .filter(|g| g.group.category == "Lantai" && g.group.method == "area")
            .map(|g| g.group.qty)
            .sum();
        assert!(
            (total_lantai_area - 370.5678).abs() < 0.01,
            "total lantai area {total_lantai_area}"
        );
        // Tepat satu metode primary per kategori kunci.
        let prim = |cat: &str| -> Vec<String> {
            let mut v: Vec<String> = gs
                .iter()
                .filter(|g| g.group.primary && g.group.category == cat)
                .map(|g| g.group.method.clone())
                .collect();
            v.dedup();
            v
        };
        assert_eq!(prim("Lantai"), vec!["area"]);
        assert_eq!(prim("Dinding"), vec!["area"]);
        assert_eq!(prim("Kolom struktur"), vec!["volume"]);
        assert_eq!(prim("Pipa"), vec!["length"]);
        assert_eq!(prim("Pintu"), vec!["count"]);
    }
}
