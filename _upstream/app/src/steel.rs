use crate::*;
use anyhow::{Result, ensure};
use std::collections::BTreeMap;
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Data {
    pub diameter: f64,
    pub shape: String,
    pub mark: String,
    pub cuts: Vec<Vec<f64>>,
    pub error: String,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    pub name: String,
    pub density: f64,
    pub stock: f64,
    pub extra: f64,
}
impl Default for Profile {
    fn default() -> Self {
        Self {
            name: "Teoretis · proyek".into(),
            density: 7850.,
            stock: 12.,
            extra: 0.,
        }
    }
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Batch {
    pub mark: String,
    pub shape: String,
    pub diameter: f64,
    pub count: u32,
    pub segments: Vec<f64>,
    pub profile: Profile,
    pub kg_m: f64,
    pub key: String,
    pub element: String,
    pub stale: bool,
}
impl Batch {
    pub fn length(&self) -> f64 {
        self.segments.iter().sum()
    }
    pub fn unit_mass(&self) -> f64 {
        if self.kg_m > 0. {
            self.kg_m
        } else {
            self.profile.density * std::f64::consts::PI * (self.diameter / 2000.).powi(2)
        }
    }
    pub fn mass(&self) -> f64 {
        self.length() * self.count as f64 * self.unit_mass()
    }
    pub fn check(&self) -> Result<()> {
        ensure!(!self.stale, "BBS perlu dipindai dan disetujui ulang");
        ensure!(
            !self.mark.trim().is_empty()
                && !self.profile.name.trim().is_empty()
                && !self.shape.trim().is_empty(),
            "Isi tanda, bentuk dan profil"
        );
        ensure!(
            self.diameter > 0.
                && self.diameter.is_finite()
                && self.count > 0
                && self.count <= 100000
                && !self.segments.is_empty()
                && self.segments.iter().all(|x| *x > 0. && x.is_finite()),
            "Diameter, jumlah dan semua panjang harus positif"
        );
        ensure!(
            self.kg_m >= 0.
                && self.unit_mass() > 0.
                && self.profile.stock.is_finite()
                && self.profile.stock > 0.
                && (0.0..=100.).contains(&self.profile.extra)
                && self.mass().is_finite(),
            "Periksa massa jenis, kg/m, stok dan cadangan"
        );
        ensure!(
            self.length() <= self.profile.stock + 1e-8,
            "Panjang potong melebihi stok. Periksa detail dan panjang stok"
        );
        Ok(())
    }
    pub fn from_row(r: &bridge::Row, profile: &Profile) -> Result<Vec<Self>> {
        let data = r
            .bar
            .as_ref()
            .ok_or_else(|| anyhow::anyhow!("Baca ulang dengan konektor BBS"))?;
        ensure!(
            data.error.is_empty() && !r.stale && !data.cuts.is_empty(),
            "Data Revit belum valid. {}",
            data.error
        );
        let total = data.cuts.iter().flatten().sum::<f64>();
        ensure!(
            r.quantity
                .is_some_and(|q| (q - total).abs() <= 0.001f64.max(q * 0.0001)),
            "Jumlah potongan berbeda dari panjang Revit"
        );
        let mut groups = BTreeMap::new();
        for cut in &data.cuts {
            let key = cut.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
            let b = groups.entry(key).or_insert_with(|| Self {
                mark: if data.mark.is_empty() {
                    format!("R-{}", r.element_id)
                } else {
                    data.mark.clone()
                },
                shape: if data.shape.is_empty() {
                    r.type_name.clone()
                } else {
                    data.shape.clone()
                },
                diameter: data.diameter,
                segments: cut.clone(),
                profile: profile.clone(),
                key: r.key.clone(),
                element: r.element_id.clone(),
                ..Default::default()
            });
            b.count += 1;
        }
        let result: Vec<_> = groups.into_values().collect();
        for b in &result {
            b.check()?;
        }
        Ok(result)
    }
}
pub struct Stock {
    pub diameter: f64,
    pub profile: Profile,
    pub unit: f64,
    pub pieces: u64,
    pub length: f64,
    pub bars: u64,
    pub order: u64,
}
impl Stock {
    pub fn offcut(&self) -> f64 {
        (self.bars as f64 * self.profile.stock - self.length).max(0.)
    }
}
pub fn stock<'a>(list: impl Iterator<Item = &'a Batch>) -> Result<Vec<Stock>> {
    let mut groups = BTreeMap::new();
    for b in list {
        b.check()?;
        groups
            .entry((
                b.diameter.to_bits(),
                b.profile.name.clone(),
                b.unit_mass().to_bits(),
                b.profile.stock.to_bits(),
                b.profile.extra.to_bits(),
            ))
            .or_insert_with(Vec::new)
            .push(b);
    }
    let mut out = vec![];
    for (_, mut g) in groups {
        g.sort_by(|a, b| b.length().total_cmp(&a.length()));
        let first = g[0];
        let mut s = Stock {
            diameter: first.diameter,
            profile: first.profile.clone(),
            unit: first.unit_mass(),
            pieces: 0,
            length: 0.,
            bars: 0,
            order: 0,
        };
        // Best fit decreasing, in micrometres. Never split an individual cut.
        let mut bins = BTreeMap::<u64, u64>::new();
        let stock = (s.profile.stock * 1e6).round() as u64;
        for b in g {
            let len = (b.length() * 1e6).round() as u64;
            ensure!(len > 0 && len <= stock, "Panjang di luar stok");
            s.length += b.length() * b.count as f64;
            s.pieces += b.count as u64;
            for _ in 0..b.count {
                let rest = if let Some((&key, &n)) = bins.range(len..).next() {
                    if n == 1 {
                        bins.remove(&key);
                    } else {
                        bins.insert(key, n - 1);
                    }
                    key - len
                } else {
                    s.bars += 1;
                    stock - len
                };
                if rest > 0 {
                    *bins.entry(rest).or_default() += 1;
                }
            }
        }
        s.order = s
            .bars
            .max((s.length * (1. + s.profile.extra / 100.) / s.profile.stock - 1e-9).ceil() as u64);
        out.push(s);
    }
    Ok(out)
}
pub fn assign(
    p: &mut Project,
    idx: Option<usize>,
    bars: Vec<Batch>,
    name: &str,
    analysis: &str,
    price: f64,
) -> Result<()> {
    ensure!(
        !bars.is_empty() && !name.trim().is_empty(),
        "Isi uraian dan daftar potong"
    );
    for b in &bars {
        b.check()?;
    }
    for (j, i) in p.items.iter().enumerate().filter(|(j, _)| Some(*j) != idx) {
        for b in &bars {
            ensure!(
                !i.bars.iter().any(|v| if b.key.is_empty() {
                    b.mark.eq_ignore_ascii_case(&v.mark)
                } else {
                    b.key == v.key || (v.key.is_empty() && b.mark.eq_ignore_ascii_case(&v.mark))
                }),
                "Tanda atau elemen sudah dipakai di {}",
                p.items[j].code
            );
        }
        let _ = j;
    }
    ensure!(
        analysis.is_empty()
            || p.analyses
                .iter()
                .any(|a| a.code == analysis && a.unit.eq_ignore_ascii_case("kg")),
        "Pilih AHSP bersatuan kg"
    );
    ensure!(price >= 0. && price.is_finite(), "Harga tidak valid");
    let mut i = if let Some(j) = idx {
        p.items
            .get(j)
            .filter(|x| !x.bars.is_empty())
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("Pilih ulang BBS"))?
    } else {
        Item {
            id: engine::id(),
            code: format!("BS-{}", &engine::id()[..6]),
            group: "Pembesian".into(),
            ..Default::default()
        }
    };
    i.unit = p
        .analyses
        .iter()
        .find(|a| a.code == analysis)
        .map_or("kg", |a| &a.unit)
        .to_owned();
    i.name = name.into();
    i.source = "BBS · berat bersih".into();
    i.price = price;
    i.analysis = analysis.into();
    i.bars = bars;
    i.details = i
        .bars
        .iter()
        .map(|b| Detail {
            qty: b.mass(),
            location: b.element.clone(),
            note: format!(
                "BBS {} · Ø{} mm · {} × {} m · {} kg/m",
                b.mark,
                engine::fmt(b.diameter),
                b.count,
                engine::fmt(b.length()),
                engine::fmt(b.unit_mass())
            ),
        })
        .collect();
    if let Some(j) = idx {
        p.items[j] = i;
    } else {
        p.items.push(i);
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cuts() {
        let mut b = Batch {
            mark: "X".into(),
            shape: "L".into(),
            diameter: 10.,
            count: 3,
            segments: vec![2., 5.],
            kg_m: 1.,
            ..Default::default()
        };
        let a = stock([&b].into_iter()).unwrap();
        assert_eq!(a[0].bars, 3);
        assert_eq!(a[0].offcut(), 15.);
        b.segments = vec![13.];
        assert!(b.check().is_err());
    }
}
