//! Read-only import. Excel formulas are never executed. Numeric cells come
//! from the workbook's saved results. Workbook row numbers here are one-based.
use crate::{Analysis, Component, Detail, Item, Project, Resource};
use anyhow::{Context, Result, ensure};
use calamine::{Data, Range, Reader, Sheets, open_workbook_auto};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::BufReader,
    path::Path,
};
use uuid::Uuid;

mod formulas;
mod lampung;
mod references;
mod tables;
#[cfg(test)]
mod tests;

type Book = Sheets<BufReader<File>>;

/// Batas ukuran berkas impor Excel/CSV (sama dengan batas proyek NEXT, 64 MiB).
/// Diperiksa dari metadata sebelum calamine/CSV membaca isi, sehingga berkas
/// raksasa ditolak eksplisit alih-alih menghabiskan memori lebih dulu.
pub const IMPORT_MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

pub fn load(path: &Path) -> Result<Project> {
    let meta = std::fs::metadata(path)
        .with_context(|| format!("Tidak dapat membaca {}", path.display()))?;
    ensure!(
        meta.is_file(),
        "Sumber impor bukan berkas biasa: {}",
        path.display()
    );
    ensure!(
        meta.len() <= IMPORT_MAX_FILE_BYTES,
        "Berkas impor {} byte melebihi batas {} byte.",
        meta.len(),
        IMPORT_MAX_FILE_BYTES
    );
    let name = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    let mut p = Project {
        name,
        ..Project::default()
    };
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    if matches!(ext.as_str(), "csv" | "tsv") {
        tables::csv_prices(&mut p, path)?;
    } else {
        let mut book = open_workbook_auto(path)
            .with_context(|| format!("Tidak dapat membaca {}", path.display()))?;
        let names = book.sheet_names();
        let has = |s: &str| names.iter().any(|n| n == s);
        if lampung::is_lampung(&names) {
            lampung::read(&mut p, &mut book, &names)?;
        } else if has("Upah & Bahan") || (has("Analisa 25") && has("Harsat")) {
            references::read(&mut p, &mut book, &names, path)?;
        } else if has("HSD") && has("AHSP") && has("Proyek") {
            tables::native(&mut p, &mut book)?;
        } else {
            for n in names {
                let rows = book.worksheet_range(&n)?;
                if tables::prices(&mut p, &n, &rows)? {
                    break;
                }
            }
        }
    }
    ensure!(
        !p.resources.is_empty() || !p.items.is_empty() || !p.analyses.is_empty(),
        "Tidak ada data yang terbaca. Gunakan format CK, RAB LOG, ekspor Estimator, atau tabel HSD dengan kolom Kode dan Harga."
    );
    Ok(p)
}

struct Sheet {
    name: String,
    values: Range<Data>,
    formulas: Range<String>,
}

impl Sheet {
    fn read(book: &mut Book, name: &str, formulas: bool) -> Result<Self> {
        Ok(Self {
            name: name.into(),
            values: book.worksheet_range(name)?,
            formulas: if formulas {
                book.worksheet_formula(name)?
            } else {
                Range::empty()
            },
        })
    }
    fn last(&self) -> u32 {
        self.values.end().map_or(0, |(r, _)| r + 1)
    }
    fn cell(&self, row: u32, col: char) -> &Data {
        self.values
            .get_value((row.saturating_sub(1), col as u32 - 'A' as u32))
            .unwrap_or(&Data::Empty)
    }
    fn text(&self, row: u32, col: char) -> String {
        match self.cell(row, col) {
            Data::Error(_) => String::new(),
            x => x.to_string().trim().to_string(),
        }
    }
    fn formula(&self, row: u32, col: char) -> &str {
        self.formulas
            .get_value((row.saturating_sub(1), col as u32 - 'A' as u32))
            .map_or("", String::as_str)
    }
    fn number(&self, row: u32, col: char) -> Option<f64> {
        number(self.cell(row, col))
    }
    fn address(&self, row: u32, col: char) -> String {
        format!("{}!{col}{row}", self.name)
    }
}
fn number(cell: &Data) -> Option<f64> {
    match cell {
        Data::Float(x) if x.is_finite() => Some(*x),
        Data::Int(x) => Some(*x as f64),
        Data::String(s) => decimal(s),
        _ => None,
    }
}
fn decimal(input: &str) -> Option<f64> {
    let s = input.to_ascii_lowercase().replace([' ', '\u{a0}'], "");
    let s = s.strip_prefix("rp").unwrap_or(&s).trim_start_matches('.');
    let n = if s.contains(',') {
        if s.rfind('.') > s.rfind(',') {
            s.replace(',', "")
        } else {
            s.replace('.', "").replace(',', ".")
        }
    } else if s.contains('.') && !s.starts_with("0.") && s.split('.').skip(1).all(|g| g.len() == 3)
    {
        s.replace('.', "")
    } else {
        s.to_owned()
    };
    n.parse::<f64>().ok().filter(|x| x.is_finite())
}
fn normalized(s: &str) -> String {
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
fn matches_amount(a: f64, b: f64) -> bool {
    (a - b).abs() < 0.00001
}
fn id() -> String {
    Uuid::new_v4().to_string()
}
