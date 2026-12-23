use crate::{bridge::*, *};
use anyhow::{Result, ensure};
use std::collections::{BTreeMap, HashSet};
#[derive(Default, Clone, PartialEq, Serialize, Deserialize, Debug)]
#[serde(default)]
pub struct Template {
    pub layer_required: bool,
    pub thickness_mm: f64,
    pub tag: String,
    pub name: String,
    pub category: String,
    pub family: String,
    pub type_name: String,
    pub material: String,
    pub phase: String,
    pub code: String,
    pub method: String,
    pub analysis: String,
    pub level: String,
    pub zone: String,
}
#[derive(Default, Clone)]
pub struct Candidate {
    pub template: Template,
    pub ids: Vec<usize>,
    pub quantity: f64,
    pub unit: String,
    pub selected: bool,
    pub price: f64,
    pub search: String,
}
fn contains(value: &str, keyword: &str) -> bool {
    value
        .to_lowercase()
        .contains(&keyword.trim().to_lowercase())
}
pub(crate) fn canon(v: &str) -> String {
    match v.trim().to_lowercase().as_str() {
        "m2" | "m²" => "m²".into(),
        "m3" | "m³" => "m³".into(),
        "m1" | "m¹" | "m" => "m".into(),
        "buah" | "bh" | "unit" => "bh".into(),
        a => a.to_owned(),
    }
}
pub fn same(a: &str, b: &str) -> bool {
    canon(a) == canon(b)
}
type MaterialIndex<'a> = BTreeMap<(&'a String, &'a String), Vec<&'a str>>;
impl Row {
    pub(crate) fn matches_material(&self, keyword: &str, materials: &MaterialIndex<'_>) -> bool {
        keyword.is_empty()
            || if self.material.is_empty() {
                materials
                    .get(&(&self.link, &self.uid))
                    .is_some_and(|m| m.iter().any(|v| contains(v, keyword)))
            } else {
                contains(&self.material, keyword)
            }
    }
}
impl Snapshot {
    pub(crate) fn material_index(&self) -> MaterialIndex<'_> {
        let mut materials = BTreeMap::new();
        for r in &self.rows {
            if !r.stale && !r.material.is_empty() {
                materials
                    .entry((&r.link, &r.uid))
                    .or_insert_with(Vec::new)
                    .push(r.material.as_str());
            }
        }
        materials
    }
    pub fn derive(&mut self) {
        let mut derived = vec![];
        for r in self
            .rows
            .iter()
            .filter(|r| r.method == "volume" && !r.stale && r.quantity.is_some())
        {
            let Some([l, w, h]) = r.dimensions else {
                continue;
            };
            if [l, w, h].iter().any(|n| *n <= 0. || !n.is_finite()) {
                continue;
            }
            for (method, q, label) in match r.category.as_str() {
                "Kolom struktur" | "Kolom arsitektur" | "Fondasi" => {
                    vec![("form4", 2. * (l + w) * h, "4 sisi · 2(P+L) × T")]
                }
                "Rangka struktur" => {
                    vec![("form3", (2. * h + w) * l, "2 sisi dan bawah · (2T+L) × P")]
                }
                "Lantai" => vec![("soffit", l * w, "Bidang bawah · P × L")],
                "Dinding" => vec![("form2", 2. * l * h, "2 sisi · 2P × T")],
                _ => vec![],
            } {
                let mut v = r.clone();
                v.key = format!("{}/derived/{method}", v.key);
                v.unit = "m²".into();
                v.method = method.into();
                v.quantity = Some(q);
                v.dimensions = None;
                v.basis = format!(
                    "Bekisting bruto · {label} · {} × {} × {} m. Periksa pertemuan, bidang tertutup dan bukaan.",
                    engine::fmt(l),
                    engine::fmt(w),
                    engine::fmt(h)
                );
                derived.push(v);
            }
        }
        self.rows.extend(derived);
    }
}
pub fn defaults(s: &Snapshot) -> Vec<Template> {
    let mut keys = BTreeMap::new();
    for r in &s.rows {
        if r.stale || r.quantity.is_none() || r.bar.is_some() {
            continue;
        }
        let names = match (r.category.as_str(), r.method.as_str()) {
            ("Dinding", "area") => vec![
                "Pasangan dinding",
                "Plesteran dalam",
                "Acian dalam",
                "Cat interior",
            ],
            ("Dinding", "exterior") => vec!["Plesteran luar", "Acian luar", "Cat eksterior"],
            (_, "form4" | "form3" | "form2" | "soffit") => vec!["Bekisting bruto"],
            (
                "Kolom struktur" | "Kolom arsitektur" | "Rangka struktur" | "Fondasi" | "Lantai",
                "volume",
            ) => vec!["Beton"],
            ("Lantai", "area") => vec!["Penutup lantai"],
            ("Atap", "area") => vec!["Penutup atap"],
            ("Plafon", "area") => vec!["Plafon", "Cat plafon"],
            (
                "Pipa" | "Pipa fleksibel" | "Konduit" | "Conduit" | "Ducting" | "Ducting fleksibel"
                | "Tray kabel" | "Pagar tangga",
                "length",
            ) => {
                vec![r.category.as_str()]
            }
            (_, "count")
                if !matches!(
                    r.category.as_str(),
                    "Dinding"
                        | "Lantai"
                        | "Atap"
                        | "Kolom struktur"
                        | "Fondasi"
                        | "Rangka struktur"
                        | "Pipa"
                        | "Tulangan"
                        | "Plafon"
                        | "Konduit"
                        | "Pipa fleksibel"
                        | "Ducting fleksibel"
                        | "Tray kabel"
                        | "Conduit"
                        | "Ducting"
                ) =>
            {
                vec![r.category.as_str()]
            }
            (_, "area") => vec![r.category.as_str()],
            _ => continue,
        };
        for label in names {
            let name = format!("{label} · {}", r.type_name);
            keys.entry((
                r.category.clone(),
                r.family.clone(),
                r.type_name.clone(),
                r.method.clone(),
                name.clone(),
            ))
            .or_insert_with(|| Template {
                name,
                category: r.category.clone(),
                family: r.family.clone(),
                type_name: r.type_name.clone(),
                method: r.method.clone(),
                ..Default::default()
            });
        }
    }
    keys.into_values().collect()
}
pub fn rank(p: &Project, q: &str, u: &str) -> Vec<usize> {
    let query = q.to_lowercase();
    let tokens: HashSet<_> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|v| v.len() > 1)
        .collect();
    let mut scores = vec![];
    for (i, a) in p
        .analyses
        .iter()
        .enumerate()
        .filter(|(_, a)| same(&a.unit, u))
    {
        let t = format!("{} {}", a.code, a.name).to_lowercase();
        let score = if a.code.eq_ignore_ascii_case(q) {
            10000
        } else if t.contains(&query) {
            1000
        } else {
            t.split(|c: char| !c.is_alphanumeric())
                .filter(|v| tokens.contains(v))
                .collect::<HashSet<_>>()
                .len()
        };
        if score > 0 {
            scores.push((std::cmp::Reverse(score), i));
        }
    }
    scores.sort_unstable();
    scores.into_iter().map(|x| x.1).collect()
}
pub fn propose(p: &Project, s: &Snapshot, templates: &[Template]) -> Result<Vec<Candidate>> {
    s.check(p)?;
    ensure!(!s.stale, "Baca ulang model terlebih dahulu");
    let materials = s.material_index();
    let mut by = BTreeMap::new();
    for (j, r) in s
        .rows
        .iter()
        .enumerate()
        .filter(|(_, r)| !r.stale && r.quantity.is_some_and(|v| v > 0. && v.is_finite()))
    {
        by.entry((r.category.as_str(), r.method.as_str()))
            .or_insert_with(Vec::new)
            .push(j);
    }
    let mut out = vec![];
    for t in templates {
        ensure!(
            t.thickness_mm.is_finite() && (0.0..=10000.).contains(&t.thickness_mm),
            "Periksa tebal lapisan"
        );
        ensure!(
            !t.layer_required || t.thickness_mm > 0.,
            "Isi tebal lapisan dalam mm"
        );
        let mut c = Candidate {
            template: t.clone(),
            ..Default::default()
        };
        if let Some(ids) = by.get(&(t.category.as_str(), t.method.as_str())) {
            for &j in ids {
                let r = &s.rows[j];
                if (!t.family.is_empty() && t.family != r.family)
                    || (!t.type_name.is_empty() && t.type_name != r.type_name)
                    || (!t.tag.trim().is_empty()
                        && !t.tag.split_once('=').is_some_and(|(k, v)| {
                            !v.trim().is_empty()
                                && r.tags.iter().any(|(name, value)| {
                                    name.eq_ignore_ascii_case(k.trim())
                                        && value.trim().eq_ignore_ascii_case(v.trim())
                                })
                        }))
                    || !contains(&r.phase, &t.phase)
                    || !contains(&r.cost_code, &t.code)
                    || !contains(&r.level, &t.level)
                    || !contains(&r.zone, &t.zone)
                {
                    continue;
                }
                if !r.matches_material(&t.material, &materials) {
                    continue;
                }
                if t.thickness_mm > 0. {
                    ensure!(
                        same(&r.unit, "m²"),
                        "Tebal lapisan hanya berlaku untuk sumber luas m²"
                    );
                    c.unit = "m³".into();
                    c.ids.push(j);
                    c.quantity += r.quantity.unwrap() * t.thickness_mm / 1000.;
                    continue;
                }
                if !c.unit.is_empty() && !same(&c.unit, &r.unit) {
                    continue;
                }
                c.ids.push(j);
                c.quantity += r.quantity.unwrap();
                c.unit = r.unit.clone();
            }
        }
        if !c.ids.is_empty() {
            c.search = t.name.split('·').next().unwrap_or("").trim().to_owned();
            if c.template.analysis.is_empty() {
                let code = &s.rows[c.ids[0]].cost_code;
                if !code.is_empty()
                    && c.ids.iter().all(|j| s.rows[*j].cost_code == *code)
                    && p.analyses
                        .iter()
                        .any(|a| a.code == *code && same(&a.unit, &c.unit))
                {
                    c.template.analysis = code.clone();
                }
            }
            out.push(c);
        }
    }
    Ok(out)
}
pub fn apply(p: &Project, s: &Snapshot, rows: &[Candidate]) -> Result<Project> {
    let mut next = p.clone();
    let mut count = 0;
    for c in rows.iter().filter(|v| v.selected) {
        let t = &c.template;
        ensure!(
            !t.name.trim().is_empty() && c.price.is_finite() && c.price >= 0.,
            "Periksa nama dan harga"
        );
        let mut item = Item {
            id: engine::id(),
            code: format!("RV-{}", &engine::id()[..7]),
            name: t.name.clone(),
            group: t.category.clone(),
            unit: c.unit.clone(),
            analysis: t.analysis.clone(),
            source: format!("Pemetaan Revit · {}", t.method),
            price: c.price,
            ..Default::default()
        };
        if !item.analysis.is_empty() {
            let a = p
                .analyses
                .iter()
                .find(|a| a.code == item.analysis)
                .ok_or_else(|| anyhow::anyhow!("AHSP {} tidak ada di proyek", item.analysis))?;
            ensure!(same(&a.unit, &c.unit), "Satuan AHSP berbeda");
            item.unit = a.unit.clone();
        }
        for &j in &c.ids {
            let r = s
                .rows
                .get(j)
                .ok_or_else(|| anyhow::anyhow!("Ulangi pratinjau"))?;
            ensure!(
                !r.stale
                    && r.quantity.is_some()
                    && r.method == t.method
                    && (if t.thickness_mm > 0. {
                        same(&r.unit, "m²") && same(&c.unit, "m³")
                    } else {
                        same(&r.unit, &c.unit)
                    }),
                "Sumber berubah"
            );
            ensure!(
                !next
                    .items
                    .iter()
                    .any(|x| (x.name.eq_ignore_ascii_case(&t.name)
                        || (!item.analysis.is_empty() && x.analysis == item.analysis))
                        && x.readings.iter().any(|y| y.key == r.key)),
                "Sumber sudah dihitung untuk {}. Lepas pilihan ganda.",
                t.name
            );
            let mut y = r.layer(t.thickness_mm);
            if let Some(rule) = &mut y.rule {
                rule.material_filter.clone_from(&t.material);
            }
            y.unit = item.unit.clone();
            item.readings.push(y);
        }
        // Item baru tidak boleh memuat dua dasar ukur dari elemen yang
        // sama. `apply` bekerja pada salinan, jadi penolakan di sini
        // tidak menyentuh proyek pemanggil.
        crate::overlap::ensure_clean(&item).map_err(|e| {
            anyhow::anyhow!("{} Sumber tidak ditambahkan.", e)
        })?;
        ensure!(!item.readings.is_empty(), "Pilih sumber");
        next.items.push(item);
        count += 1;
    }
    ensure!(count > 0, "Centang minimal satu rekomendasi");
    s.sync(&mut next)?;
    Ok(next)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn layer_sync() {
        let mut p = engine::demo();
        p.items.clear();
        p.baselines.clear();
        let mut s = Snapshot {
            model_id: "test".into(),
            rows: vec![Row {
                category: "Lantai".into(),
                key: "k".into(),
                uid: "a".into(),
                method: "area".into(),
                unit: "m²".into(),
                quantity: Some(48.),
                ..Default::default()
            }],
            ..Default::default()
        };
        let t = Template {
            name: "Pasir".into(),
            category: "Lantai".into(),
            method: "area".into(),
            thickness_mm: 50.,
            ..Default::default()
        };
        let mut c = propose(&p, &s, &[t]).unwrap();
        c[0].selected = true;
        let mut q = apply(&p, &s, &c).unwrap();
        assert!((q.items[0].qty() - 2.4).abs() < 1e-8);
        s.rows[0].quantity = Some(60.);
        s.sync(&mut q).unwrap();
        assert_eq!(q.items[0].qty(), 3.);
    }
    #[test]
    fn filters() {
        let mut s = Snapshot {
            model_id: "test".into(),
            ..Default::default()
        };
        s.rows.push(Row {
            key: "a".into(),
            uid: "wall".into(),
            family: "Wall".into(),
            type_name: "100".into(),
            category: "Dinding".into(),
            method: "area".into(),
            unit: "m²".into(),
            level: "Lt. 1".into(),
            cost_code: "CAT-01".into(),
            quantity: Some(6.),
            ..Default::default()
        });
        s.rows.push(Row {
            key: "b".into(),
            uid: "wall".into(),
            material: "Plester".into(),
            ..Default::default()
        });
        let mut p = engine::demo();
        p.items.clear();
        let mut t = Template {
            name: "Cat".into(),
            category: "Dinding".into(),
            family: "Wall".into(),
            method: "area".into(),
            material: "plester".into(),
            level: "1".into(),
            ..Default::default()
        };
        let mut a = propose(&p, &s, &[t.clone()]).unwrap();
        assert_eq!(a[0].template.analysis, "CAT-01");
        assert!(apply(&p, &s, &a).is_err());
        a[0].selected = true;
        let q = apply(&p, &s, &a).unwrap();
        assert_eq!(q.items[0].qty(), 6.);
        assert!(p.items.is_empty());
        let mut saved: Project = serde_json::from_slice(&serde_json::to_vec(&q).unwrap()).unwrap();
        for case in 0..6 {
            let mut revised = s.clone();
            let row = &mut revised.rows[0];
            row.quantity = Some(9.);
            match case {
                0 => {
                    row.tags.insert("TR_WBS".into(), "A01".into());
                }
                1 => row.type_name = "200".into(),
                2 => row.phase = "Baru".into(),
                3 => row.zone = "B".into(),
                4 => row.cost_code.clear(),
                _ => revised.rows[1].material = "PVC".into(),
            }
            assert_eq!(revised.sync(&mut saved).unwrap(), 1);
            assert!(saved.items[0].readings[0].stale);
            assert_eq!(saved.items[0].qty(), 6.);
            assert_eq!(revised.sync(&mut saved).unwrap(), 0);
            assert_eq!(s.sync(&mut saved).unwrap(), 1);
            assert_eq!(saved.items[0].readings, q.items[0].readings);
        }
        let mut old = serde_json::to_value(&saved).unwrap();
        old["items"][0]["readings"][0]
            .as_object_mut()
            .unwrap()
            .remove("rule");
        let mut legacy: Project = serde_json::from_value(old).unwrap();
        s.rows[0].quantity = Some(8.);
        s.sync(&mut legacy).unwrap();
        assert_eq!(legacy.items[0].qty(), 8.);
        assert!(legacy.items[0].readings[0].rule.is_none());
        t.material = "Kayu".into();
        assert!(propose(&p, &s, &[t]).unwrap().is_empty());
    }
    #[test]
    fn forms() {
        let mut s = Snapshot::default();
        for (k, cat) in ["Kolom struktur", "Rangka struktur", "Lantai", "Fondasi"]
            .iter()
            .enumerate()
        {
            s.rows.push(Row {
                key: k.to_string(),
                category: cat.to_string(),
                method: "volume".into(),
                quantity: Some(1.),
                dimensions: Some([4., 0.3, 0.5]),
                ..Default::default()
            });
        }
        s.derive();
        assert_eq!(s.rows.len(), 8);
        for (r, v) in s.rows[4..].iter().zip([4.3, 5.2, 1.2, 4.3]) {
            assert!((r.quantity.unwrap() - v).abs() < 1e-8);
        }
    }
}

pub fn catalog() -> Vec<Template> {
    let mut result = Vec::new();
    for (category, method, names) in [
        (
            "Dinding",
            "area",
            "Pasangan bata merah|Pasangan bata ringan|Pasangan batako|Partisi gypsum|Plesteran dalam|Acian dalam|Cat interior|Keramik dinding",
        ),
        (
            "Dinding",
            "exterior",
            "Plesteran luar|Acian luar|Cat eksterior",
        ),
        (
            "Lantai",
            "area",
            "Keramik lantai|Granit lantai|Vinyl lantai|Waterproofing lantai|Paving block",
        ),
        ("Atap", "area", "Genteng metal|Genteng beton|Atap spandek"),
        (
            "Plafon",
            "area",
            "Plafon gypsum|Plafon PVC|Plafon GRC|Cat plafon",
        ),
        ("Fondasi", "volume", "Pasangan batu kali|Beton fondasi"),
        ("Kolom struktur", "volume", "Beton kolom"),
        ("Rangka struktur", "volume", "Beton balok"),
        ("Lantai", "volume", "Beton pelat"),
        ("Pipa", "length", "Pipa PVC|Pipa PPR|Pipa HDPE"),
        ("Konduit", "length", "Pipa konduit"),
        ("Tray kabel", "length", "Tray kabel"),
        ("Saniter", "count", "Kloset|Wastafel|Floor drain"),
        ("Lampu", "count", "Lampu"),
        ("Titik listrik", "count", "Sakelar|Stop kontak"),
        ("Pintu", "count", "Pintu lengkap"),
        ("Jendela", "count", "Jendela lengkap"),
    ] {
        for name in names.split('|') {
            result.push(Template {
                category: category.into(),
                method: method.into(),
                name: name.into(),
                ..Default::default()
            });
        }
    }
    for name in [
        "Urugan pasir (isi tebal)",
        "Lantai kerja (isi tebal)",
        "Lapisan perata (isi tebal)",
    ] {
        result.push(Template {
            layer_required: true,
            name: name.into(),
            method: "area".into(),
            category: "Lantai".into(),
            ..Default::default()
        });
    }
    result
}
