use super::R;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use tr_estimator::{Project, Resource, mapping};

fn normalized(text: &str) -> String {
    text.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn unit(text: &str) -> String {
    let key = normalized(text);
    match key.as_str() {
        "ltr" | "lt" | "l" | "liter" => "liter".into(),
        "orang hari" | "orang-hari" | "o.h." | "o.h" => "oh".into(),
        "kilogram" => "kg".into(),
        "meter" => "m".into(),
        "pcs" | "pc" => "bh".into(),
        _ => key,
    }
}

fn kind(text: &str) -> String {
    let key = normalized(text);
    match key.as_str() {
        "tenaga kerja" | "tenaga" => "upah".into(),
        "material" => "bahan".into(),
        "peralatan" => "alat".into(),
        _ => key,
    }
}

fn index(rows: &[Resource]) -> HashMap<String, Option<&Resource>> {
    let mut codes = HashMap::new();
    for row in rows {
        codes
            .entry(row.code.trim().to_lowercase())
            .and_modify(|v| *v = None)
            .or_insert(Some(row));
    }
    codes
}

fn matched<'a>(
    row: &Resource,
    incoming: &HashMap<String, Option<&'a Resource>>,
    duplicates: &HashSet<String>,
) -> Result<&'a Resource, &'static str> {
    let key = row.code.trim().to_lowercase();
    if key.is_empty() {
        return Err("Kode proyek kosong");
    }
    if duplicates.contains(&key) {
        return Err("Kode ganda pada proyek");
    }
    let next = incoming
        .get(&key)
        .ok_or("Kode tidak ada di master")?
        .ok_or("Kode ganda pada master")?;
    if row.name.trim().is_empty() || normalized(&row.name) != normalized(&next.name) {
        return Err("Nama atau spesifikasi berbeda");
    }
    if row.kind.trim().is_empty() || kind(&row.kind) != kind(&next.kind) {
        return Err("Jenis sumber daya berbeda");
    }
    if row.unit.trim().is_empty() || !mapping::same(&unit(&row.unit), &unit(&next.unit)) {
        return Err("Satuan berbeda");
    }
    if !next.price.is_finite() || next.price <= 0. {
        return Err("Harga sumber kosong, nol atau tidak valid");
    }
    Ok(next)
}

fn preview(mut p: Project, master: &Project, id: &str, selected: Option<Vec<String>>) -> R {
    if p.rates_locked {
        return Err("Harga terkunci. Buka kunci di Pengaturan proyek sebelum memperbarui.".into());
    }
    let before = p.total();
    let mut changes = Vec::new();
    let mut missing = Vec::new();
    let mut same = 0usize;
    let duplicates: HashSet<_> = index(&p.resources)
        .into_iter()
        .filter_map(|(key, val)| val.is_none().then_some(key))
        .collect();
    let incoming = index(&master.resources);
    let selected = selected.map(|rows| rows.into_iter().collect::<HashSet<_>>());
    let mut applied = 0;
    for row in &mut p.resources {
        let next = match matched(row, &incoming, &duplicates) {
            Err(reason) => {
                missing.push(json!({"code":row.code,"name":row.name,"reason":reason}));
                continue;
            }
            Ok(next) => next,
        };
        if row.price == next.price {
            same += 1;
            continue;
        }
        changes.push(json!({"code":row.code,"name":row.name,"unit":row.unit,"old":row.price,"new":next.price}));
        if selected
            .as_ref()
            .is_none_or(|keys| keys.contains(&row.code))
        {
            row.price = next.price;
            row.source = [
                master.name.as_str(),
                master.period.as_str(),
                next.source.as_str(),
                id,
            ]
            .into_iter()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
            applied += 1;
        }
    }
    if applied > 0 {
        p.approved = false
    }
    let after = p.total();
    if !after.is_finite() {
        return Err("Nilai RAB di luar batas perhitungan".into());
    }
    Ok(
        json!({"p":p,"before":before,"after":after,"changes":changes,"missing":missing,"same":same,"applied":applied}),
    )
}

#[tauri::command]
pub fn price_preview(p: Project, id: String, selected: Option<Vec<String>>) -> R {
    let master = super::catalog::get(&id)?;
    preview(p, &master, &id, selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tr_estimator::engine::demo;
    #[test]
    fn partial_updates_are_isolated() {
        let mut p = demo();
        p.freeze("Awal").unwrap();
        let mut m = p.clone();
        m.resources[0].price += 123.;
        m.resources[1].price += 1000.;
        m.resources[1].name = " CAT   INTERIOR ".into();
        m.resources[1].unit = "Ltr".into();
        m.resources[1].kind = "Material".into();
        m.resources[1].code = "bh-01".into();
        let out = preview(p.clone(), &m, "master-1", Some(vec!["BH-01".into()])).unwrap();
        let q: Project = serde_json::from_value(out["p"].clone()).unwrap();
        assert_eq!(out["changes"].as_array().unwrap().len(), 2);
        assert_eq!(q.resources[0], p.resources[0]);
        assert_eq!(q.total() - p.total(), 7500.);
        assert!(q.resources[1].source.contains("master-1"));
        assert_eq!(q.items, p.items);
        assert_eq!(q.baselines, p.baselines);
        assert_eq!(q.analyses, p.analyses);
        assert_eq!(
            preview(p.clone(), &m, "x", Some(vec![])).unwrap()["p"],
            json!(p)
        );
    }
    #[test]
    fn reject_ambiguous_incompatible_or_locked() {
        let mut p = demo();
        let mut m = p.clone();
        m.resources[1].price += 100.;
        m.resources.push(m.resources[0].clone());
        m.resources[1].unit = "kg".into();
        let out = preview(p.clone(), &m, "x", None).unwrap();
        assert_eq!(out["missing"].as_array().unwrap().len(), 2);
        assert_eq!(out["p"], json!(p));
        m.resources[1].unit = "liter".into();
        p.resources.push(p.resources[1].clone());
        assert_eq!(preview(p.clone(), &m, "x", None).unwrap()["applied"], 0);
        p.rates_locked = true;
        assert!(preview(p, &m, "x", None).is_err());
    }
}
