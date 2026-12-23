use serde::{Deserialize, Serialize};
use std::collections::HashMap;
macro_rules! model{($n:ident {$($k:ident:$t:ty),*$(,)?})=>{#[derive(Debug,Clone,Default,Serialize,Deserialize,PartialEq)] #[serde(default)] pub struct $n {$(pub $k:$t),*}}}
model!(Resource {
    code: String,
    name: String,
    unit: String,
    kind: String,
    price: f64,
    source: String
});
model!(Component {
    code: String,
    coef: f64,
    divisor: f64
});
model!(Analysis{code:String,name:String,unit:String,group:String,round_components:bool,components:Vec<Component>,overhead:f64,source:String});
model!(Detail {
    qty: f64,
    location: String,
    note: String
});
model!(Reading {
    rule: Option<Box<Rule>>,
    thickness_mm:f64,
    key: String,
    label: String,
    level: String,
    unit: String,
    qty: f64,
    source: String,
    stale: bool,
    uid:String,element_id:String,link:String,family:String,zone:String,method:String,dimensions:Option<[f64;3]>,choice:u8,edges:Vec<[f64;6]>,workset:String,design_option:String
});
model!(Item{id:String,code:String,name:String,unit:String,group:String,location:String,analysis:String,price:f64,source:String,details:Vec<Detail>,readings:Vec<Reading>,override_qty:Option<f64>,reason:String,weekly:Vec<f64>,predecessor:String,rap:f64,rules:Vec<Rule>,bars:Vec<steel::Batch>});
model!(Fixed{id:String,code:String,name:String,unit:String,qty:f64,hsp:f64,weekly:Vec<f64>});
model!(Progress {
    id: String,
    week: usize,
    qty: f64,
    note: String,
    reviewer: String
});
model!(Baseline{name:String,date:String,items:Vec<Fixed>,progress:Vec<Progress>});
pub mod control;
model!(Project{rates_locked:bool,control:control::Control,templates:Vec<mapping::Template>,profiles:Vec<steel::Profile>,name:String,code:String,address:String,owner:String,consultant:String,contractor:String,period:String,profile:String,date:String,reviewer:String,items:Vec<Item>,resources:Vec<Resource>,analyses:Vec<Analysis>,overhead:f64,profit:f64,tax:f64,smkk:f64,rounding:f64,round_down:bool,model_path:String,last_sync:String,approved:bool,baselines:Vec<Baseline>,warnings:Vec<String>,model:String,notes:String,revision:u64});
impl Item {
    pub fn qty(&self) -> f64 {
        self.override_qty.unwrap_or_else(|| {
            self.details.iter().map(|d| d.qty).sum::<f64>()
                + self.readings.iter().map(Reading::value).sum::<f64>()
        })
    }
}
/// Indeks harga sekali bangun untuk agregat massal (direct/total/inspect
/// dan snapshot state). Peta mempertahankan entri PERTAMA per kode
/// (`entry().or_insert`), sehingga hasil identik dengan pencarian linear
/// lama (`find`) — termasuk pada kode pustaka ganda, yang tetap
/// dilaporkan `inspect`. Rumus harga di sini wajib sama dengan
/// `Project::hsp`/`analysis_price`; dijaga uji
/// `indeks_harga_identik_dengan_linear`.
pub struct PriceIndex<'a> {
    project: &'a Project,
    analyses: HashMap<&'a str, &'a Analysis>,
    resources: HashMap<&'a str, &'a Resource>,
}
impl<'a> PriceIndex<'a> {
    pub fn new(project: &'a Project) -> Self {
        let mut analyses = HashMap::with_capacity(project.analyses.len());
        for a in &project.analyses {
            analyses.entry(a.code.as_str()).or_insert(a);
        }
        let mut resources = HashMap::with_capacity(project.resources.len());
        for r in &project.resources {
            resources.entry(r.code.as_str()).or_insert(r);
        }
        Self {
            project,
            analyses,
            resources,
        }
    }
    #[inline]
    pub fn hsp(&self, i: &Item) -> f64 {
        if i.analysis.is_empty() {
            i.price
        } else {
            self.analyses
                .get(i.analysis.as_str())
                .map(|a| self.analysis_price(a))
                .unwrap_or_default()
        }
    }
    #[inline]
    pub fn analysis_price(&self, a: &Analysis) -> f64 {
        a.components
            .iter()
            .map(|c| {
                self.resources.get(c.code.as_str()).map(|r| {
                    let v = c.coef * r.price / if c.divisor > 0. { c.divisor } else { 1. };
                    if a.round_components {
                        (v * 100.).round() / 100.
                    } else {
                        v
                    }
                })
                .unwrap_or_default()
            })
            .sum::<f64>()
            * (1. + self.project.analysis_rate(a) / 100.)
    }
}
impl Project {
    pub fn hsp(&self, i: &Item) -> f64 {
        if i.analysis.is_empty() {
            i.price
        } else {
            self.analyses
                .iter()
                .find(|a| a.code == i.analysis)
                .map(|a| self.analysis_price(a))
                .unwrap_or_default()
        }
    }
    /// Positive recap rates replace the combined AHSP allowance. Keep the
    /// source percentages intact for switching back to the reference method.
    pub fn analysis_rate(&self, a: &Analysis) -> f64 {
        if self.overhead > 0. || self.profit > 0. { 0. } else { a.overhead }
    }
    pub fn analysis_price(&self, a: &Analysis) -> f64 {
        a.components
            .iter()
            .map(|c| {
                self.resources
                    .iter()
                    .find(|r| r.code == c.code)
                    .map(|r| {
                        let v = c.coef * r.price / if c.divisor > 0. { c.divisor } else { 1. };
                        if a.round_components {
                            (v * 100.).round() / 100.
                        } else {
                            v
                        }
                    })
                    .unwrap_or_default()
            })
            .sum::<f64>()
            * (1. + self.analysis_rate(a) / 100.)
    }
    pub fn direct(&self) -> f64 {
        let idx = PriceIndex::new(self);
        self.items.iter().map(|i| idx.hsp(i) * i.qty()).sum()
    }
    /// Satu lintasan: biaya langsung dan bagian [NONPPN], urutan jumlah
    /// sama persis dengan `direct()` + `ppn_excluded()` lama.
    fn direct_dan_ppn(&self, idx: &PriceIndex) -> (f64, f64) {
        let (mut d, mut x) = (0f64, 0f64);
        for i in &self.items {
            let v = idx.hsp(i) * i.qty();
            d += v;
            if Self::has_nonppn(i) {
                x += v;
            }
        }
        (d, x)
    }
    /// Token pengecualian PPN persis `[NONPPN]` pada `Item.source`, dengan batas:
    /// kurung buka tidak didahului huruf/angka/garis bawah dan kurung tutup tidak
    /// diikuti huruf/angka/garis bawah. Huruf besar persis.
    pub fn has_nonppn(item: &Item) -> bool {
        let sumber = item.source.as_str();
        sumber.match_indices("[NONPPN]").any(|(i, _)| {
            let sebelum = sumber[..i].chars().last();
            let sesudah = sumber[i + "[NONPPN]".len()..].chars().next();
            let batas = |c: Option<char>| c.is_none_or(|x| !(x.is_alphanumeric() || x == '_'));
            batas(sebelum) && batas(sesudah)
        })
    }
    /// Jumlah harga × volume item bertoken `[NONPPN]` (tetap bagian biaya langsung).
    pub fn ppn_excluded(&self) -> f64 {
        let idx = PriceIndex::new(self);
        self.items
            .iter()
            .filter(|i| Self::has_nonppn(i))
            .map(|i| idx.hsp(i) * i.qty())
            .sum()
    }
    /// Dasar pajak: markup + SMKK dikurangi pengecualian [NONPPN].
    pub fn tax_base(&self) -> f64 {
        let idx = PriceIndex::new(self);
        let (direct, ppn) = self.direct_dan_ppn(&idx);
        direct * (1. + (self.profit + self.overhead) / 100.) + self.smkk - ppn
    }
    pub fn total(&self) -> f64 {
        // Pengecualian hanya mengurangi dasar pajak; biaya item bertoken tetap
        // di dalam subtotal. Pajak = tax_base × tax%, total = subtotal + pajak.
        // Direkt dan [NONPPN] dihitung satu lintasan (dulu direct() dua kali
        // lewat tax_base); rumus dan urutan jumlah tidak berubah.
        let idx = PriceIndex::new(self);
        let (direct, ppn) = self.direct_dan_ppn(&idx);
        let sub = direct * (1. + (self.profit + self.overhead) / 100.) + self.smkk;
        let dasar = direct * (1. + (self.profit + self.overhead) / 100.) + self.smkk - ppn;
        let t = sub + dasar * self.tax / 100.;
        if self.rounding > 0. {
            (if self.round_down {
                (t / self.rounding).floor()
            } else {
                (t / self.rounding).round()
            }) * self.rounding
        } else {
            t
        }
    }
}
model!(Rule {
    phase: Option<String>,
    cost_code: Option<String>,
    tags: Option<std::collections::BTreeMap<String,String>>,
    material_filter: String,
    category: String,
    family: String,
    type_name: String,
    method: String,
    unit: String,
    material: String,
    link: String,
    level: String,
    zone: String,
    workset: Option<String>,
    design_option: Option<String>
});
pub mod export;
pub mod import;
pub mod mapping;
pub mod measure;
pub mod overlap;
pub mod quick;
pub mod steel;

pub mod bridge;
pub mod engine;
mod print_ahsp;
pub mod reports;
mod paper;
pub mod book;

#[test]
fn exclusive_cost_methods() {
    let mut p = Project::default();
    p.resources.push(Resource{code:"R".into(),price:100000.,..Default::default()});
    for (code,rate) in [("A",15.),("B",10.)] {
        p.analyses.push(Analysis{code:code.into(),overhead:rate,components:vec![Component{code:"R".into(),coef:1.,..Default::default()}],..Default::default()});
        p.items.push(Item{analysis:code.into(),override_qty:Some(1.),..Default::default()});
    }
    assert_eq!(p.total().round(),225000.);
    p.profit=5.;
    assert_eq!(p.total().round(),210000.);
    p.overhead=10.;
    assert_eq!(p.direct(),200000.);
    assert_eq!(p.total().round(),230000.);
    p.smkk=10000.;
    p.tax=10.;
    assert_eq!(p.total().round(),264000.);
    p.profit=0.;
    p.overhead=0.;
    assert_eq!(p.direct().round(),225000.);
}

#[test]
fn indeks_harga_identik_dengan_linear() {
    // Kode ganda: entri pertama yang menang (semantik find lama) wajib sama.
    let mut p = Project::default();
    p.resources = vec![
        Resource { code: "R1".into(), price: 100., ..Default::default() },
        Resource { code: "R1".into(), price: 999., ..Default::default() },
        Resource { code: "R2".into(), price: 50., ..Default::default() },
    ];
    p.analyses = vec![
        Analysis {
            code: "A1".into(),
            overhead: 10.,
            components: vec![
                Component { code: "R1".into(), coef: 2., ..Default::default() },
                Component { code: "R2".into(), coef: 1., divisor: 2., ..Default::default() },
            ],
            ..Default::default()
        },
        Analysis {
            code: "A1".into(),
            overhead: 99.,
            components: vec![Component { code: "R1".into(), coef: 100., ..Default::default() }],
            ..Default::default()
        },
        Analysis {
            code: "A2".into(),
            components: vec![Component { code: "HILANG".into(), coef: 5., ..Default::default() }],
            ..Default::default()
        },
    ];
    p.items = vec![
        Item { analysis: "A1".into(), override_qty: Some(3.), ..Default::default() },
        Item { analysis: "A2".into(), override_qty: Some(2.), ..Default::default() },
        Item { analysis: "TAKADA".into(), override_qty: Some(1.), ..Default::default() },
        Item { price: 700., source: "x [NONPPN] y".into(), override_qty: Some(4.), ..Default::default() },
        Item { price: 10., source: "[NONPPNX".into(), override_qty: Some(1.), ..Default::default() },
    ];
    p.tax = 10.;
    let idx = PriceIndex::new(&p);
    for i in &p.items {
        assert_eq!(idx.hsp(i), p.hsp(i), "hsp beda untuk item {}", i.code);
    }
    for a in &p.analyses {
        assert_eq!(idx.analysis_price(a), p.analysis_price(a), "harga beda untuk {}", a.code);
    }
    // Referensi linear langsung (rumus lama) untuk agregat.
    let direct_linear: f64 = p.items.iter().map(|i| p.hsp(i) * i.qty()).sum();
    let ppn_linear: f64 = p.items.iter().filter(|i| Project::has_nonppn(i)).map(|i| p.hsp(i) * i.qty()).sum();
    assert_eq!(p.direct(), direct_linear);
    assert_eq!(p.ppn_excluded(), ppn_linear);
    let dasar_linear = direct_linear * (1. + (p.profit + p.overhead) / 100.) + p.smkk - ppn_linear;
    assert_eq!(p.tax_base(), dasar_linear);
    let total_linear = (direct_linear * (1. + (p.profit + p.overhead) / 100.) + p.smkk) + dasar_linear * p.tax / 100.;
    assert_eq!(p.total(), total_linear);
}
