//! P3 (A3) — KONTRAK EKUIVALEN RUST untuk mesin rumus aman & hitung volume.
//!
//! Status: **KONTRAK, belum disambungkan** ke `lib.rs` dan belum dikompilasi pada
//! lingkungan P3 (tugas P3 hanya TS + tes lokal; build cargo dilarang tahap ini).
//! A12 pemilik wiring: tambahkan `mod volume_p3;` bila Rust perlu menghitung jalur
//! desktop, lalu jalankan tes `kontrak_uji` (semua `#[ignore]` sampai aktif).
//!
//! Implementasi acuan (satu-satunya yang LULUS uji saat ini) ada di
//! `next/src/domain/volumeP3.ts` + `next/src/domain/volume.ts`. Bila berbeda,
//! TS + `P/agen/1/api.md` yang menang sampai A12 merevisi kontrak.
//!
//! ## Tata bahasa rumus (sama persis dengan TS)
//! - angka: `1234`, `12.5`/`12,5` (desimal titik/koma), pemisah ribuan,
//!   mode otomatis MENOLAK bentuk ambigu seperti `1,234` (pratinjau dua arti);
//! - sel `B2`, absolut `$B$2`, rentang `C3:C8`;
//! - lintas sheet `Sheet!B2`, `'Nama Sheet'!B2`, rentang `Sheet!C3:C8`;
//! - tabel terstruktur `Tabel[Kolom]` (kolom dari `sheets[Tabel]`: parameter
//!   bernama `Kolom`, atau sel berkunci `Kolom:<baris>`, atau sel `Kolom`);
//! - parameter bernama `p`, `VC-P` (bila terdaftar), `[Nama Bebas]`;
//! - operator `+ - * × / ^ %`, kurung, pembanding `= <> < > <= >=`;
//! - fungsi `SUM, ROUND, IF (malas), MIN, MAX, AVERAGE, SQRT, PI`;
//! - pemisah argumen `;` (koma juga bila mode titik desimal).
//!
//! ## Keamanan & batas
//! Tanpa `eval`, kode dari data, berkas atau jaringan; teks sel TIDAK pernah
//! dijalankan. Batas: panjang ekspresi [`VOLUME_MAX_EXPR_LEN`], kedalaman
//! [`FORMULA_MAX_DEPTH`], sel rentang [`FORMULA_MAX_RANGE_CELLS`], argumen
//! [`FORMULA_MAX_ARGS`], token [`FORMULA_MAX_TOKENS`].

#![allow(dead_code)] // Kontrak lengkap; sebagian fungsi menunggu wiring A12.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// ---------- batas (sama dengan TS) ----------

pub const VOLUME_MAX_EXPR_LEN: usize = 1000;
pub const FORMULA_MAX_DEPTH: usize = 128;
pub const FORMULA_MAX_RANGE_CELLS: usize = 100_000;
pub const FORMULA_MAX_ARGS: usize = 255;
pub const FORMULA_MAX_TOKENS: usize = 4096;

// ---------- satuan & dimensi ----------

/// Satuan dimensi masukan rincian (P1). Kosong/`M` = meter.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VolumeUnit {
    Mm,
    Cm,
    M,
}

impl Default for VolumeUnit {
    fn default() -> Self {
        Self::M
    }
}

/// Konversi dimensi ke METER: mm ÷ 1000, cm ÷ 100, m apa adanya.
pub fn convert_dimension(value: f64, from: VolumeUnit) -> f64 {
    match from {
        VolumeUnit::Mm => value / 1000.0,
        VolumeUnit::Cm => value / 100.0,
        VolumeUnit::M => value,
    }
}

/// Medan dimensi rincian.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DimField {
    P,
    L,
    L2,
    T,
    K,
}

/// Jenis rincian volume (beku, sama dengan `VolKind` TS).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VolKind {
    N,
    P,
    Pl,
    Plt,
    Trap,
    Keliling,
    Sisi2,
    Balok3,
    Faktor,
}

/// Medan wajib per jenis (cermin `VOL_KINDS[kind].f` di `domain/volume.ts`).
pub fn required_fields(kind: VolKind) -> &'static [DimField] {
    match kind {
        VolKind::N => &[],
        VolKind::P => &[DimField::P],
        VolKind::Pl => &[DimField::P, DimField::L],
        VolKind::Plt => &[DimField::P, DimField::L, DimField::T],
        VolKind::Trap => &[DimField::P, DimField::L, DimField::L2, DimField::T],
        VolKind::Keliling => &[DimField::P, DimField::L, DimField::T],
        VolKind::Sisi2 => &[DimField::P, DimField::T],
        VolKind::Balok3 => &[DimField::P, DimField::L, DimField::T],
        VolKind::Faktor => &[DimField::P, DimField::L, DimField::T, DimField::K],
    }
}

// ---------- model masuk (cermin minimal P1) ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolRef {
    pub kind: String, // "row" | "item" | "sheet"
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sheet_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub factor: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub op: Option<String>, // "tambah" | "kurang"
}

/// Satu baris rincian lama (VolRow TS) — medan P1 dipertahankan.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolRow {
    pub id: String,
    #[serde(default)]
    pub ket: String,
    pub kind: VolKind,
    pub n: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub p: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub l: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub l2: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub t: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub k: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub src: Option<String>, // "bim"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<VolumeUnit>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dec: Option<u32>,
    #[serde(rename = "ref", default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<VolRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tpl: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IssueSeverity {
    Error,
    Warn,
    Info,
}

/// Cermin `VolumeIssue` P1 (`volumeP1.ts`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeIssue {
    pub code: String,
    pub sev: IssueSeverity,
    pub msg: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sheet_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row_id: Option<String>,
}

// ---------- hasil hitung baris ----------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeRowResult {
    pub row_id: String,
    pub kind: VolKind,
    pub unit: String,
    /// Presisi penuh; 0 bila baris tidak sah (baris itu TIDAK ikut total).
    pub value: f64,
    /// Dimensi setelah konversi meter (k = faktor, tidak dikonversi).
    pub fields: BTreeMap<String, f64>,
    pub issues: Vec<VolumeIssue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeResult {
    pub rows: Vec<VolumeRowResult>,
    pub gross: f64,
    pub deductions: f64,
    pub net: f64,
    pub issues: Vec<VolumeIssue>,
}

/// Kontrak `rowVolume` TS. Aturan: konversi sebelum kali; dimensi wajib kosong =
/// galat (bukan 0); n boleh negatif, p/l/l2/t/k negatif ditolak; satuan tak dikenal
/// ditolak; k adalah rasio sehingga TIDAK dikonversi.
pub fn row_volume(row: &VolRow, item_unit: Option<&str>) -> VolumeRowResult {
    let _ = (row, item_unit);
    unimplemented!("kontrak P3: implementasi Rust menunggu wiring A12; acuan TS volumeP3.rowVolume")
}

/// Kontrak `computeVolumeRows` TS: gross = Σ positif, deductions = |Σ negatif|,
/// net = gross − deductions; baris ber-galat error dikeluarkan dari total.
pub fn compute_volume_rows(rows: &[VolRow], item_unit: Option<&str>) -> VolumeResult {
    let _ = (rows, item_unit);
    unimplemented!("kontrak P3: implementasi Rust menunggu wiring A12; acuan TS volumeP3.computeVolumeRows")
}

// ---------- rumus ----------

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum CellValue {
    Num(f64),
    Text(String),
}

/// Cermin `FormulaContext` TS. Konteks dianggap TETAP setelah dipakai.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FormulaContext {
    #[serde(default)]
    pub cells: BTreeMap<String, CellValue>,
    #[serde(default)]
    pub params: BTreeMap<String, f64>,
    #[serde(default)]
    pub sheets: BTreeMap<String, FormulaContext>,
    /// `None` = otomatis (tolak ambiguitas); `Some(true)` = koma desimal;
    /// `Some(false)` = titik desimal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decimal_comma: Option<bool>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum FormulaOutcome {
    Ok(f64),
    Err(String),
}

/// Kontrak `evaluateFormula` TS: parser turun-tangan, tanpa eval/kode dari data.
/// Galat selalu pesan teks (tidak pernah NaN/Infinity diam-diam).
pub fn evaluate_formula(expr: &str, ctx: &FormulaContext) -> FormulaOutcome {
    let _ = (expr, ctx);
    unimplemented!("kontrak P3: implementasi Rust menunggu wiring A12; acuan TS volumeP3.evaluateFormula")
}

/// Cermin minimal sel tabel fleksibel untuk kontrak.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeCell {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<CellValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dec: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ref_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub msg: Option<String>,
}

/// Cermin minimal kolom tabel fleksibel.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VolumeColumn {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String, // number|text|choice|percent|unit|formula|reference|bim
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dec: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub options: Option<Vec<String>>,
}

/// Kontrak `evaluateTableCell` TS: `raw` SELALU dipertahankan; hasil di `value`,
/// status di `status`/`msg`; kosong ≠ nol (sel kosong tidak ditimpa).
pub fn evaluate_table_cell(cell: &VolumeCell, column: &VolumeColumn, ctx: &FormulaContext) -> VolumeCell {
    let _ = (cell, column, ctx);
    unimplemented!("kontrak P3: implementasi Rust menunggu wiring A12; acuan TS volumeP3.evaluateTableCell")
}

// =====================================================================================
// Vektor paritas: nilai yang WAJIB sama antara TS dan Rust setelah A12 menyambungkan.
// Semua tes di-ignore sampai jalur desktop Rust aktif.
// =====================================================================================

#[cfg(test)]
mod kontrak_uji {
    use super::*;

    #[test]
    #[ignore = "kontrak P3: aktif setelah A12 menyambungkan mesin Rust"]
    fn konversi_dan_medan_wajib() {
        assert_eq!(convert_dimension(1000.0, VolumeUnit::Mm), 1.0);
        assert_eq!(convert_dimension(250.0, VolumeUnit::Cm), 2.5);
        assert_eq!(convert_dimension(3.0, VolumeUnit::M), 3.0);
        assert_eq!(required_fields(VolKind::Trap), [DimField::P, DimField::L, DimField::L2, DimField::T].as_slice());
        assert!(required_fields(VolKind::N).is_empty());
    }

    #[test]
    #[ignore = "kontrak P3: aktif setelah A12 menyambungkan mesin Rust"]
    fn rumus_bukti_a3() {
        let mut cells = BTreeMap::new();
        for (k, v) in [
            ("B2", 4.0),
            ("C2", 0.0),
            ("B3", 2.0),
            ("C3", 1.0),
            ("C4", 2.0),
            ("C5", 3.0),
            ("C6", 4.0),
            ("C7", 5.0),
            ("C8", 6.0),
            ("D5", 5.0),
            ("D2", 1.2345),
            ("E2", 2.0),
        ] {
            cells.insert(k.to_string(), CellValue::Num(v));
        }
        let ctx = FormulaContext { cells, ..Default::default() };
        // 2*2*21 − 5 = 79
        assert_eq!(evaluate_formula("=2*B3*SUM(C3:C8)-D5", &ctx), FormulaOutcome::Ok(79.0));
        // ROUND((4+0)/2*1,2345*2; 3) → ROUND(4,938; 3)
        assert_eq!(evaluate_formula("=ROUND((B2+C2)/2*D2*E2;3)", &ctx), FormulaOutcome::Ok(4.938));
        assert_eq!(evaluate_formula("1/0", &ctx), FormulaOutcome::Err("pembagian dengan nol".into()));
    }

    #[test]
    #[ignore = "kontrak P3: aktif setelah A12 menyambungkan mesin Rust"]
    fn hitung_bukti_a3() {
        let dinding = VolRow {
            id: "VR-1".into(),
            ket: "Dinding".into(),
            kind: VolKind::Pl,
            n: 1.0,
            p: Some(10.0),
            l: Some(3.5),
            l2: None,
            t: None,
            k: None,
            src: None,
            unit: Some(VolumeUnit::M),
            dec: None,
            reference: None,
            tpl: None,
        };
        let r = row_volume(&dinding, Some("m²"));
        assert!((r.value - 35.0).abs() < 1e-12);
    }
}
