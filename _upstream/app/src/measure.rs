use crate::*;
impl From<&bridge::Row> for Rule {
    fn from(r: &bridge::Row) -> Self {
        Self {
            phase: Some(r.phase.clone()),
            cost_code: Some(r.cost_code.clone()),
            tags: Some(
                r.tags
                    .iter()
                    .filter(|(k, _)| k.as_str() != "TR_Notes")
                    .map(|(k, v)| (k.clone(), v.clone()))
                    .collect(),
            ),
            material_filter: String::new(),
            category: r.category.clone(),
            family: r.family.clone(),
            type_name: r.type_name.clone(),
            method: r.method.clone(),
            unit: r.unit.clone(),
            material: r.material.clone(),
            link: r.link.clone(),
            level: r.level.clone(),
            zone: r.zone.clone(),
            workset: Some(r.workset.clone()),
            design_option: Some(r.design_option.clone()),
        }
    }
}
impl Rule {
    pub fn accepts(&self, r: &bridge::Row) -> bool {
        self.category == r.category
            && self.family == r.family
            && self.type_name == r.type_name
            && self.method == r.method
            && mapping::same(&self.unit, &r.unit)
            && self.material == r.material
            && self.link == r.link
            && self.level == r.level
            && self.zone == r.zone
            && self.phase.as_ref().is_none_or(|v| v == &r.phase)
            && self.workset.as_ref().is_none_or(|v| v == &r.workset)
            && self.design_option.as_ref().is_none_or(|v| v == &r.design_option)
            && self.cost_code.as_ref().is_none_or(|v| v == &r.cost_code)
            && self.tags.as_ref().is_none_or(|v| {
                v.iter().all(|(k, val)| r.tags.get(k) == Some(val))
                    && r.tags.keys().all(|k| k == "TR_Notes" || v.contains_key(k))
            })
    }
}
impl Reading {
    pub fn calculated(&self) -> Option<f64> {
        self.dimensions
            .map(|v| v.iter().filter(|v| **v > 0.).product())
    }
    pub fn conflict(&self) -> bool {
        self.calculated()
            .is_some_and(|q| (q - self.qty).abs() > 1e-6 * q.abs().max(1.))
    }
    pub fn pending(&self) -> bool {
        self.conflict() && !matches!(self.choice, 1 | 2)
    }
    pub fn value(&self) -> f64 {
        if self.choice == 2 {
            self.calculated().unwrap_or(self.qty)
        } else {
            self.qty
        }
    }
    pub fn verdict(&self) -> &'static str {
        if self.stale {
            "Data lama"
        } else if self.pending() {
            "Perlu keputusan"
        } else if self.choice == 2 {
            "Dimensi"
        } else if self.choice == 1 {
            "Revit bersih"
        } else if self.dimensions.is_some() {
            "Sesuai"
        } else {
            "Langsung"
        }
    }
    pub fn place(&self) -> String {
        [self.level.as_str(), self.zone.as_str()]
            .into_iter()
            .filter(|x| !x.is_empty())
            .collect::<Vec<_>>()
            .join(" / ")
    }
}
pub fn groups(item: &Item) -> Vec<Vec<usize>> {
    let mut groups: Vec<Vec<usize>> = vec![];
    let mut seen = std::collections::HashMap::new();
    for (k, r) in item.readings.iter().enumerate() {
        let id = (
            &r.level,
            &r.zone,
            &r.link,
            &r.family,
            &r.label,
            &r.method,
            r.dimensions.map(|d| d.map(f64::to_bits)),
            (r.qty * 1e8).round().to_bits(),
            r.choice,
            r.stale,
        );
        let i = *seen.entry(id).or_insert_with(|| {
            groups.push(vec![]);
            groups.len() - 1
        });
        groups[i].push(k);
    }
    groups
}
pub fn manual(d: &Detail, u: &str) -> Option<([f64; 3], f64, f64)> {
    let (v, _) = d.note.split_once(" = ")?;
    let args = v
        .split('*')
        .map(engine::num)
        .collect::<anyhow::Result<Vec<_>>>()
        .ok()?;
    let n = match u.to_lowercase().as_str() {
        "m3" | "m³" => 3,
        "m²" | "m2" => 2,
        "m" | "m1" => 1,
        _ => return None,
    };
    if !(n..=n + 2).contains(&args.len()) || (args.iter().product::<f64>() - d.qty).abs() > 1e-8 {
        return None;
    }
    let mut dim = [0.; 3];
    for (j, x) in args[..n].iter().enumerate() {
        dim[j] = x.abs();
    }
    let count = args.get(n).copied().unwrap_or(1.).abs();
    if count.fract() != 0. || dim[..n].contains(&0.) {
        return None;
    }
    Some((
        dim,
        count,
        args.get(n + 1).copied().unwrap_or(1.).abs() * d.qty.signum(),
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reconciliation() {
        let mut p = Project::default();
        let mut s = bridge::Snapshot {
            model_id: "m".into(),
            ..Default::default()
        };
        for j in 0..3 {
            s.rows.push(bridge::Row {
                key: j.to_string(),
                unit: "m²".into(),
                method: "area".into(),
                dimensions: Some([10., 0., 2.8]),
                quantity: Some(if j == 2 { 25. } else { 28. }),
                ..Default::default()
            });
        }
        let i = Item {
            unit: "m²".into(),
            rules: vec![Rule::from(&s.rows[0])],
            ..Default::default()
        };
        p.items = vec![i.clone(), i];
        s.sync(&mut p).unwrap();
        assert_eq!(groups(&p.items[0]), vec![vec![0, 1], vec![2]]);
        assert_eq!(p.items[1].qty(), 81.);
        assert!(p.items[0].readings[2].pending());
        p.items[0].readings[2].choice = 2;
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].qty(), 84.);
        assert_eq!(p.items[1].qty(), 81.);
        s.rows[2].quantity = Some(22.);
        s.sync(&mut p).unwrap();
        assert!(p.items[0].readings[2].pending());
        assert_eq!(p.items[0].qty(), 78.);
    }
}
