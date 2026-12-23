use crate::*;
use std::collections::{HashMap, HashSet};
pub fn used(p: &Project) -> Vec<&Analysis> {
    let mut seen = HashSet::new();
    p.items
        .iter()
        .filter(|x| !x.analysis.is_empty() && seen.insert(&x.analysis))
        .filter_map(|x| p.analyses.iter().find(|a| a.code == x.analysis))
        .collect()
}
pub struct Entry<'a> {
    pub source: u32,
    pub code: &'a str,
    pub name: &'a str,
    pub unit: &'a str,
    pub rate: f64,
    pub price: f64,
    pub cost: f64,
    pub kind: usize,
}
pub const GROUPS: [&str; 3] = ["Tenaga Kerja", "Bahan", "Peralatan"];
pub const SUMS: [&str; 3] = [
    "Jumlah Harga Tenaga Kerja, Bahan dan Peralatan",
    "Biaya Umum dan Keuntungan",
    "Harga Satuan Pekerjaan (D+E)",
];
pub fn entries<'a>(p: &'a Project, a: &'a Analysis, first: u32) -> Vec<Entry<'a>> {
    let mut map = HashMap::new();
    for r in &p.resources {
        map.entry(&r.code).or_insert(r);
    }
    a.components
        .iter()
        .enumerate()
        .map(|(i, c)| {
            let res = map.get(&c.code);
            let rate = c.coef / if c.divisor > 0. { c.divisor } else { 1. };
            let price = res.map_or(0., |r| r.price);
            let raw = c.coef * price / if c.divisor > 0. { c.divisor } else { 1. };
            Entry {
                source: first + i as u32,
                code: &c.code,
                name: res.map_or("Kode tidak ditemukan", |r| &r.name),
                unit: res.map_or("", |r| &r.unit),
                rate,
                price,
                cost: if a.round_components {
                    (raw * 100.).round() / 100.
                } else {
                    raw
                },
                kind: match res.map(|r| r.kind.as_str()) {
                    Some("Upah") => 0,
                    Some("Bahan") => 1,
                    _ => 2,
                },
            }
        })
        .collect()
}
#[test]
fn unique_in_rab_order() {
    let mut p = engine::demo();
    let mut extra = p.analyses[0].clone();
    extra.code = "TIDAK-DIPAKAI".into();
    p.analyses.insert(0, extra);
    p.items.push(p.items[1].clone());
    assert_eq!(used(&p).len(), 1);
    assert_eq!(used(&p)[0].code, p.items[1].analysis);
    p.items.clear();
    assert!(used(&p).is_empty());
}
pub fn year(p: &Project) -> String {
    p.name
        .split_whitespace()
        .rev()
        .chain(p.date.split('-'))
        .find(|s| s.len() == 4 && s.starts_with("20") && s.parse::<u16>().is_ok())
        .unwrap_or("")
        .into()
}
