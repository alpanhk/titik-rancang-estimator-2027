use crate::*;
use anyhow::{Context, Result, ensure};
use std::{collections::HashMap, fs, path::Path};
#[derive(Deserialize, Clone, Default, Debug)]
#[serde(default)]
pub struct Snapshot {
    pub schema: u8,
    pub model_id: String,
    pub title: String,
    pub path: String,
    pub scope: String,
    pub modified: bool,
    pub stale: bool,
    pub timestamp: String,
    pub warnings: Vec<String>,
    pub rows: Vec<Row>,
}
#[derive(Deserialize, Clone, Default, Debug)]
#[serde(default)]
pub struct Row {
    pub tags: std::collections::BTreeMap<String, String>,
    pub bar: Option<steel::Data>,
    pub phase: String,
    pub workset: String,
    pub design_option: String,
    pub cost_code: String,
    pub key: String,
    pub uid: String,
    pub link: String,
    pub category: String,
    pub family: String,
    pub type_name: String,
    pub level: String,
    pub material: String,
    pub method: String,
    pub unit: String,
    pub quantity: Option<f64>,
    pub basis: String,
    pub element_id: String,
    pub zone: String,
    pub dimensions: Option<[f64; 3]>,
    pub edges: Option<Vec<[f64; 6]>>,
    pub stale: bool,
}
impl Row {
    pub fn reading(&self) -> Reading {
        Reading {
            rule: Some(Box::new(Rule::from(self))),
            thickness_mm: 0.,
            key: self.key.clone(),
            uid: self.uid.clone(),
            element_id: self.element_id.clone(),
            link: self.link.clone(),
            zone: self.zone.clone(),
            family: self.family.clone(),
            method: self.method.clone(),
            dimensions: self.dimensions.filter(|d| {
                d.iter().all(|v| v.is_finite() && *v >= 0.)
                    && d.iter().filter(|v| **v > 0.).count()
                        == if mapping::same(&self.unit, "m²") {
                            2
                        } else if mapping::same(&self.unit, "m³") {
                            3
                        } else {
                            4
                        }
            }),
            choice: 0,
            edges: vec![],

            label: [
                self.category.as_str(),
                self.type_name.as_str(),
                self.material.as_str(),
                match self.method.as_str() {
                    "form2" | "form3" | "form4" | "soffit" => "Bekisting bruto",
                    "area" if self.category == "Dinding" => "Sisi dalam",
                    "area" => "Luas",
                    "exterior" => "Sisi luar",
                    "length" => "Panjang",
                    "volume" => "Volume",
                    "material_area" => "Luas lapisan",
                    "material_volume" => "Volume bahan",
                    "count" => "Jumlah",
                    "weight" => "Berat",
                    _ => &self.method,
                },
            ]
            .into_iter()
            .filter(|v| !v.is_empty())
            .collect::<Vec<_>>()
            .join(" · "),
            level: self.level.clone(),
            unit: self.unit.clone(),
            workset: self.workset.clone(),
            design_option: self.design_option.clone(),
            qty: self.quantity.unwrap_or_default(),
            source: format!("{} · {}", self.uid, self.basis),
            stale: self.stale || self.quantity.is_none(),
        }
    }
    pub fn matches(&self, filter: &str) -> bool {
        filter.is_empty()
            || self
                .tags
                .iter()
                .any(|(k, v)| format!("{k} {v}").to_lowercase().contains(filter))
            || format!(
                "{} {} {} {} {} {} {} {} {}",
                self.category,
                self.family,
                self.type_name,
                self.material,
                self.level,
                self.method,
                self.link,
                self.unit,
                self.uid
            )
            .to_lowercase()
            .contains(filter)
    }
}
impl Row {
    pub fn layer(&self, mm: f64) -> Reading {
        let mut r = self.reading();
        if mm > 0. {
            r.thickness_mm = mm;
            r.unit = "m³".into();
            r.dimensions = None;
            r.label = format!(
                "{} · {} m² × {} mm ÷ 1000",
                r.label,
                engine::fmt(r.qty),
                engine::fmt(mm)
            );
            r.source = format!(
                "{} · {} m² × {} mm ÷ 1000",
                r.source,
                engine::fmt(r.qty),
                engine::fmt(mm)
            );
            r.qty *= mm / 1000.;
        }
        r
    }
}
/// Edges yang boleh masuk memori proyek dari snapshot untuk keperluan
/// sesi ini saja (ekspor Gambar Ukur membaca `readings` in-memory;
/// syaratnya di `book.rs`): himpunan valid produsen — maksimal 256
/// ruas, semua angka finite, tak ada ruas titik, ruas ganda persis
/// dibuang. Himpunan invalid/kosong ditolak utuh (`None`) agar data
/// buruk tak meracuni gambar sesi; qty tidak terpengaruh edges.
/// Penyimpanan `.tre3` tidak bergantung pada fungsi ini: baris baru
/// ditulis `engine::save` dari salinan tersterilkan (edges kosong),
/// dan viewer UI wajib memakai payload snapshot eksternal, bukan
/// readings proyek.
fn edges_memori_bersih(edges: &[[f64; 6]]) -> Option<Vec<[f64; 6]>> {
    if edges.is_empty() || edges.len() > 256 {
        return None;
    }
    let mut bersih: Vec<[f64; 6]> = Vec::with_capacity(edges.len());
    for seg in edges {
        if seg[0] == seg[3] && seg[1] == seg[4] && seg[2] == seg[5] {
            return None;
        }
        if seg.iter().any(|v| !v.is_finite()) {
            return None;
        }
        if !bersih.contains(seg) {
            bersih.push(*seg);
        }
    }
    Some(bersih)
}
/// Batas ukuran berkas snapshot JSON dari konektor Revit (64 MiB).
pub const MAX_SNAPSHOT_BYTES: u64 = 64 * 1024 * 1024;

impl Snapshot {
    pub fn load(path: &Path) -> Result<Self> {
        // Batas ukuran sebelum parse: snapshot Revit adalah JSON lokal dan tidak
        // pernah perlu melebihi batas proyek (64 MiB); berkas raksasa ditolak
        // eksplisit agar tidak menghabiskan memori saat deserialisasi.
        let meta = fs::metadata(path)
            .with_context(|| format!("Tidak dapat membaca snapshot {}", path.display()))?;
        ensure!(meta.is_file(), "Snapshot bukan berkas biasa.");
        ensure!(
            meta.len() <= MAX_SNAPSHOT_BYTES,
            "Snapshot {} byte melebihi batas {MAX_SNAPSHOT_BYTES} byte.",
            meta.len()
        );
        let mut s: Self = serde_json::from_reader(std::io::BufReader::new(fs::File::open(path)?))?;
        ensure!(
            s.schema == 1 && !s.model_id.is_empty(),
            "Versi data Revit tidak dikenal"
        );
        s.derive();
        let mut ids = std::collections::HashSet::new();
        ensure!(
            s.rows
                .iter()
                .all(|r| !r.key.is_empty() && ids.insert(&r.key)),
            "Identitas sumber ganda"
        );
        // Paritas dengan penerbit (Exchange.cs Complete): setiap kunci
        // baris wajib berprefix model_id + "/", termasuk hasil derive
        // yang mewarisi kunci induknya. Kunci asing atau kunci yang
        // hanya berawalan sama tanpa batas "/" ditolak utuh di load.
        let prefix = format!("{}/", s.model_id);
        ensure!(
            s.rows.iter().all(|r| r.key.starts_with(&prefix)),
            "Kunci sumber bukan milik model ini"
        );
        Ok(s)
    }
    pub fn check(&self, p: &Project) -> Result<()> {
        ensure!(
            p.model.is_empty() || self.model_id == p.model,
            "Model berbeda. Pilih proyek estimasi terkait."
        );
        ensure!(
            p.model_path.is_empty() || p.model_path == self.path,
            "Lokasi RVT berubah. Periksa model dan tautkan ulang."
        );
        Ok(())
    }
    pub fn request(&self, path: &Path, highlight: Option<&str>) -> Result<()> {
        let dest = path.with_file_name(if highlight.is_some() {
            "highlight.json"
        } else {
            "refresh.json"
        });
        let tmp = dest.with_extension("tmp");
        fs::write(
            &tmp,
            serde_json::to_vec(
                // Stamp snapshot terikat pada permintaan: konektor Revit menolak
                // permintaan tanpa stamp atau dengan stamp != snapshot terakhirnya,
                // agar highlight/refresh lama tidak diproses sesudah model berubah.
                &serde_json::json!({"key":highlight.unwrap_or_default(),"model_id":self.model_id,"stamp":self.timestamp}),
            )?,
        )?;
        fs::rename(tmp, dest)?;
        Ok(())
    }
    pub fn sync(&self, p: &mut Project) -> Result<usize> {
        // Atomik: kegagalan di tengah sinkron tidak meninggalkan
        // perubahan sebagian pada proyek pemanggil.
        let mut work = p.clone();
        let changed = self.sync_inner(&mut work)?;
        *p = work;
        Ok(changed)
    }
    fn sync_inner(&self, p: &mut Project) -> Result<usize> {
        self.check(p)?;
        // Keadaan konflik sebelum operasi dibandingkan dengan keadaan
        // akhir sesudah seluruh pembaruan. Konflik yang baru timbul di
        // tengah jalan (mis. bacaan nol menjadi positif setelah sinkron)
        // menolak operasi secara utuh; salinan kerja dibuang oleh `sync`.
        let before_pairs = crate::overlap::pair_keys(p);
        let lookup: HashMap<_, _> = self.rows.iter().map(|r| (&r.key, r)).collect();
        let materials = self.material_index();
        let mut changed = 0;
        // Geometri snapshot hanya untuk memori sesi ini (Gambar Ukur);
        // ia tidak pernah menjadi sumber viewer dan tidak tertulis ke
        // .tre3 karena engine::save mensterilkan edges saat menulis.
        let shapes: HashMap<_, _> = self
            .rows
            .iter()
            .filter_map(|r| {
                r.edges
                    .as_ref()
                    .and_then(|e| edges_memori_bersih(e))
                    .map(|v| ((&r.link, &r.uid), v))
            })
            .collect();
        for i in &mut p.items {
            if let Some(first) = i.bars.first().filter(|b| !b.key.is_empty()) {
                let stale = self.stale
                    || lookup
                        .get(&first.key)
                        .and_then(|r| steel::Batch::from_row(r, &first.profile).ok())
                        .is_none_or(|new| {
                            let mut old = i.bars.clone();
                            for b in &mut old {
                                b.stale = false;
                            }
                            new != old
                        });
                for bar in &mut i.bars {
                    if stale != bar.stale {
                        bar.stale = stale;
                        changed += 1;
                    }
                }
            }
            if !self.stale && !i.rules.is_empty() {
                let mut seen: std::collections::HashSet<_> =
                    i.readings.iter().map(|r| r.key.clone()).collect();
                for row in self.rows.iter().filter(|r| {
                    !r.stale
                        && r.quantity.is_some()
                        && mapping::same(&r.unit, &i.unit)
                        && i.rules.iter().any(|rule| rule.accepts(r))
                }) {
                    if seen.insert(row.key.clone()) {
                        let candidate = row.reading();
                        // Aturan otomatis tidak boleh menambahkan pengukuran
                        // kedua dari elemen yang sama dalam pekerjaan ini.
                        // Bacaan baru yang beririsan dilewati, bukan disimpan;
                        // pasangan lama yang sudah tersimpan dibiarkan dan
                        // dilaporkan Project::inspect.
                        if crate::overlap::overlaps_any(&i.readings, &candidate) {
                            continue;
                        }
                        i.readings.push(candidate);
                        changed += 1;
                    }
                }
            }
            for r in &mut i.readings {
                if r.key == "demo" {
                    continue;
                }
                let mut next = r.clone();
                if let Some(row) = lookup.get(&r.key).filter(|x| {
                    (if r.thickness_mm > 0. {
                        mapping::same(&x.unit, "m²") && mapping::same(&i.unit, "m³")
                    } else {
                        mapping::same(&x.unit, &i.unit)
                    }) && !x.stale
                        && x.quantity.is_some()
                        && r.rule.as_ref().is_none_or(|rule| {
                            rule.accepts(x) && x.matches_material(&rule.material_filter, &materials)
                        })
                }) {
                    next = row.layer(r.thickness_mm);
                    next.rule = r.rule.clone();
                    next.unit = i.unit.clone();
                    if next.qty == r.qty && next.dimensions == r.dimensions {
                        next.choice = r.choice;
                    }
                    if let Some(e) = shapes.get(&(&row.link, &row.uid)) {
                        next.edges = (*e).clone();
                    }
                } else {
                    next.stale = true
                }
                next.stale |= self.stale;
                if next != *r {
                    *r = next;
                    changed += 1;
                }
            }
            ensure!(
                i.qty() >= 0.,
                "Volume {} negatif. Tinjau koreksi sebelum sinkron.",
                i.code
            );
        }
        let fresh = crate::overlap::fresh_descriptions(&before_pairs, p);
        ensure!(
            fresh.is_empty(),
            "{}",
            fresh.join(" ")
        );
        p.model = self.model_id.clone();
        p.model_path = self.path.clone();
        p.last_sync = self.timestamp.clone();
        Ok(changed)
    }
    pub fn attach(&self, p: &mut Project, idx: usize, rows: &[usize]) -> Result<()> {
        // Atomik: penolakan atau kegagalan sinkron memulihkan proyek
        // persis seperti sebelum tautan dicoba.
        let backup = p.clone();
        if let Err(e) = self.attach_inner(p, idx, rows) {
            *p = backup;
            return Err(e);
        }
        Ok(())
    }
    /// Tautkan berdasarkan ID pekerjaan yang stabil, bukan indeks.
    /// Indeks tampilan dapat bergeser oleh filter atau urut ulang;
    /// ID tujuan yang hilang gagal dengan jelas tanpa jatuh ke
    /// pekerjaan lain.
    pub fn attach_to_id(&self, p: &mut Project, id: &str, rows: &[usize]) -> Result<()> {
        ensure!(
            !id.trim().is_empty(),
            "Pekerjaan tujuan tidak ditemukan. Pilih pekerjaan tujuan secara manual."
        );
        let idx = p
            .items
            .iter()
            .position(|i| i.id == id)
            .context("Pekerjaan tujuan tidak ditemukan. Pilih pekerjaan tujuan secara manual.")?;
        self.attach(p, idx, rows)
    }
    fn attach_inner(&self, p: &mut Project, idx: usize, rows: &[usize]) -> Result<()> {
        self.check(p)?;
        ensure!(
            !self.stale && !rows.is_empty(),
            "Sumber kosong atau tidak mutakhir"
        );
        let i = p.items.get_mut(idx).context("Pilih pekerjaan")?;
        ensure!(i.bars.is_empty(), "Kelola pekerjaan BBS melalui Pembesian");
        let mut used: std::collections::HashSet<String> =
            i.readings.iter().map(|r| r.key.clone()).collect();
        let mut add = vec![];
        for n in rows {
            let r = self.rows.get(*n).context("Baca ulang sumber")?.reading();
            ensure!(
                mapping::same(&i.unit, &r.unit) && !r.stale,
                "Satuan berbeda atau data lama"
            );
            if used.insert(r.key.clone()) {
                add.push(r);
            }
        }
        ensure!(!add.is_empty(), "Semua sumber sudah terpetakan");
        // Cegah dua dasar ukur untuk elemen yang sama dalam satu pekerjaan
        // (mis. luas elemen dan luas lapisannya). Tidak ada pengecualian
        // global; selesaikan dengan memilih satu dasar ukur atau
        // memisahkan pekerjaan (WBS).
        crate::overlap::ensure_no_overlap(i, &add)?;
        i.readings.extend(add);
        self.sync(p)?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sync_once() {
        let mut p = engine::demo();
        p.items[1].readings.clear();
        let mut s = Snapshot {
            model_id: "A".into(),
            rows: vec![Row {
                key: "wall".into(),
                unit: "m²".into(),
                quantity: Some(28.),
                ..Default::default()
            }],
            ..Default::default()
        };
        s.attach(&mut p, 1, &[0]).unwrap();
        assert_eq!(s.sync(&mut p).unwrap(), 0);
        assert_eq!(p.total(), 2250000.);
        assert!(s.attach(&mut p, 1, &[0]).is_err());
        s.rows[0].quantity = Some(34.);
        s.sync(&mut p).unwrap();
        assert_eq!(p.total(), 2550000.);
        s.rows.clear();
        s.sync(&mut p).unwrap();
        assert!(p.items[1].readings[0].stale);
        assert_eq!(p.total(), 2550000.);
        s.model_id = "B".into();
        assert!(s.sync(&mut p).is_err());
    }
    fn proyek_uji_891537() -> Project {
        let mut p = Project::default();
        p.name = "Uji".into();
        p.address = "Uji".into();
        p.reviewer = "Uji".into();
        p.items = vec![Item {
            id: "item-uji".into(),
            code: "UJI".into(),
            name: "Lantai".into(),
            unit: "m²".into(),
            price: 100000.,
            source: "Uji fiktif".into(),
            ..Default::default()
        }];
        p
    }
    fn baris_891537(key: &str, method: &str, material: &str) -> Row {
        Row {
            key: key.into(),
            uid: "uid-891537".into(),
            element_id: "891537".into(),
            category: "Lantai".into(),
            method: method.into(),
            material: material.into(),
            level: "F.F.L.2".into(),
            unit: "m²".into(),
            quantity: Some(16.7064),
            ..Default::default()
        }
    }
    #[test]
    fn overlap_891537_ditolak_dalam_satu_batch_tanpa_mengubah_proyek() {
        let s = Snapshot {
            schema: 1,
            model_id: "model-uji".into(),
            rows: vec![
                baris_891537("k-area", "area", ""),
                baris_891537("k-pasir", "material_area", "01. Pasir"),
            ],
            ..Default::default()
        };
        let mut single = proyek_uji_891537();
        s.attach(&mut single, 0, &[0]).unwrap();
        assert!((single.items[0].qty() - 16.7064).abs() < 1e-9);
        assert!((single.total() - 1670640.).abs() < 1e-6);
        assert!(
            !single
                .inspect()
                .iter()
                .any(|x| x.contains("tumpang tindih")),
            "{:?}",
            single.inspect()
        );
        let mut p = proyek_uji_891537();
        let before = p.clone();
        let err = s.attach(&mut p, 0, &[0, 1]).unwrap_err();
        assert!(
            err.to_string().contains("891537") && err.to_string().contains("tumpang tindih"),
            "{err}"
        );
        assert_eq!(p, before);
    }
    fn snapshot_uji(rows: Vec<Row>) -> Snapshot {
        Snapshot {
            schema: 1,
            model_id: "model-uji".into(),
            rows,
            ..Default::default()
        }
    }
    #[test]
    fn overlap_bertahap_dan_urutan_dibalik_ditolak() {
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        let mut p = proyek_uji_891537();
        s.attach(&mut p, 0, &[0]).unwrap();
        let before = p.clone();
        let err = s.attach(&mut p, 0, &[1]).unwrap_err();
        assert!(err.to_string().contains("tumpang tindih"), "{err}");
        assert_eq!(p, before);
        let mut q = proyek_uji_891537();
        let before_q = q.clone();
        assert!(s.attach(&mut q, 0, &[1, 0]).is_err());
        assert_eq!(q, before_q);
        // Duplikat persis dalam satu batch tidak menggandakan.
        let mut r = proyek_uji_891537();
        s.attach(&mut r, 0, &[0, 0]).unwrap();
        assert!((r.items[0].qty() - 16.7064).abs() < 1e-9);
    }
    #[test]
    fn penggunaan_sah_tidak_ditolak() {
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        // Lintas pekerjaan (dua WBS) untuk elemen yang sama sah.
        let mut p = proyek_uji_891537();
        p.items.push(Item {
            id: "item-uji-2".into(),
            code: "UJI-2".into(),
            name: "Lapisan lantai".into(),
            unit: "m²".into(),
            price: 100000.,
            source: "Uji fiktif".into(),
            ..Default::default()
        });
        s.attach(&mut p, 0, &[0]).unwrap();
        s.attach(&mut p, 1, &[1]).unwrap();
        assert!(
            !p.inspect().iter().any(|x| x.contains("tumpang tindih")),
            "{:?}",
            p.inspect()
        );
        // Dua sisi dinding (area + exterior) sah dalam satu pekerjaan.
        let wall = snapshot_uji(vec![
            baris_891537("k-dalam", "area", ""),
            baris_891537("k-luar", "exterior", ""),
        ]);
        let mut w = proyek_uji_891537();
        wall.attach(&mut w, 0, &[0, 1]).unwrap();
        assert!((w.items[0].qty() - 33.4128).abs() < 1e-9);
        // UID sama pada dua instance link berbeda sah.
        let mut linked = baris_891537("k-pasir-link", "material_area", "01. Pasir");
        linked.link = "link-2".into();
        let s2 = snapshot_uji(vec![baris_891537("k-area", "area", ""), linked]);
        let mut q = proyek_uji_891537();
        s2.attach(&mut q, 0, &[0, 1]).unwrap();
        assert!((q.items[0].qty() - 33.4128).abs() < 1e-9);
        // UID kosong tidak dipasangkan sebagai elemen yang sama.
        let mut a = baris_891537("k-area", "area", "");
        a.uid.clear();
        let mut b = baris_891537("k-pasir", "material_area", "01. Pasir");
        b.uid.clear();
        let s3 = snapshot_uji(vec![a, b]);
        let mut u = proyek_uji_891537();
        s3.attach(&mut u, 0, &[0, 1]).unwrap();
        assert!((u.items[0].qty() - 33.4128).abs() < 1e-9);
    }
    #[test]
    fn overlap_volume_ditolak() {
        let mut v = baris_891537("k-vol", "volume", "");
        v.unit = "m³".into();
        v.quantity = Some(2.);
        let mut mv = baris_891537("k-mvol", "material_volume", "Beton");
        mv.unit = "m³".into();
        mv.quantity = Some(2.);
        let s = snapshot_uji(vec![v, mv]);
        let mut p = proyek_uji_891537();
        p.items[0].unit = "m³".into();
        let before = p.clone();
        assert!(s.attach(&mut p, 0, &[0, 1]).is_err());
        assert_eq!(p, before);
    }
    #[test]
    fn legacy_terbuka_seadanya_dan_dilaporkan_tanpa_mengubah_total() {
        let legacy: Project = serde_json::from_value(serde_json::json!({
            "name": "Uji lama", "address": "Uji", "reviewer": "Uji",
            "items": [{
                "id": "item-uji", "code": "UJI", "name": "Lantai",
                "unit": "m²", "price": 100000.0, "source": "Uji fiktif",
                "weekly": [33.4128],
                "readings": [
                    {"key": "k-area", "uid": "uid-891537", "element_id": "891537",
                     "method": "area", "unit": "m²", "qty": 16.7064, "level": "F.F.L.2"},
                    {"key": "k-pasir", "uid": "uid-891537", "element_id": "891537",
                     "method": "material_area", "unit": "m²", "qty": 16.7064, "level": "F.F.L.2"}
                ]
            }]
        }))
        .unwrap();
        assert!((legacy.items[0].qty() - 33.4128).abs() < 1e-9);
        assert!((legacy.total() - 3341280.).abs() < 1e-6);
        let msgs = legacy.inspect();
        let hit = msgs
            .iter()
            .find(|x| x.contains("tumpang tindih"))
            .expect("temuan overlap legacy");
        for needle in ["UJI", "891537", "area", "material_area"] {
            assert!(hit.contains(needle), "{needle} tidak ada pada {hit}");
        }
        let mut p = legacy.clone();
        assert!(p.freeze("Dasar uji").is_err());
        assert!(p.baselines.is_empty());
        assert_eq!(p.items, legacy.items);
        // Sinkron memperbarui kuantitas sumber, tidak menghapus pasangan lama.
        let mut s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        s.rows.iter_mut().for_each(|r| r.quantity = Some(20.));
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].readings.len(), 2);
        assert!((p.items[0].qty() - 40.).abs() < 1e-9);
        assert!(
            p.inspect().iter().any(|x| x.contains("tumpang tindih")),
            "{:?}",
            p.inspect()
        );
    }
    #[test]
    fn sync_aturan_otomatis_tidak_menambah_ganda_dan_tiga_sync_stabil() {
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        let mut p = proyek_uji_891537();
        p.items[0].rules = vec![
            Rule::from(&s.rows[0]),
            Rule::from(&s.rows[1]),
        ];
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].readings.len(), 1);
        assert!((p.items[0].qty() - 16.7064).abs() < 1e-9);
        for _ in 0..3 {
            assert_eq!(s.sync(&mut p).unwrap(), 0);
        }
        assert_eq!(p.items[0].readings.len(), 1);
    }
    #[test]
    fn satuan_tidak_cocok_stale_dan_null_ditolak_atomik() {
        for (unit, qty, stale) in [
            ("m".to_string(), Some(10.), false),
            ("m³".to_string(), Some(10.), false),
            ("m²".to_string(), None, false),
            ("m²".to_string(), Some(10.), true),
        ] {
            let mut row = baris_891537("k-x", "area", "");
            row.unit = unit.clone();
            row.quantity = qty;
            row.stale = stale;
            let s = snapshot_uji(vec![row]);
            let mut p = proyek_uji_891537();
            let before = p.clone();
            assert!(s.attach(&mut p, 0, &[0]).is_err(), "unit/qty/stale {unit}");
            assert_eq!(p, before);
        }
        // kg tidak cocok dengan bh.
        let mut row = baris_891537("k-kg", "count", "");
        row.unit = "bh".into();
        let s = snapshot_uji(vec![row]);
        let mut p = proyek_uji_891537();
        p.items[0].unit = "kg".into();
        let before = p.clone();
        assert!(s.attach(&mut p, 0, &[0]).is_err());
        assert_eq!(p, before);
        // Model dan path berbeda ditolak check().
        let s = snapshot_uji(vec![baris_891537("k-area", "area", "")]);
        let mut p = proyek_uji_891537();
        p.model = "model-lain".into();
        let before = p.clone();
        assert!(s.attach(&mut p, 0, &[0]).is_err());
        assert_eq!(p, before);
        p.model.clear();
        p.model_path = "model-lain.rvt".into();
        let before = p.clone();
        assert!(s.attach(&mut p, 0, &[0]).is_err());
        assert_eq!(p, before);
    }
    #[test]
    fn attach_gagal_di_sinkron_tidak_meninggalkan_perubahan() {
        let mut row = baris_891537("k-neg", "area", "");
        row.quantity = Some(-5.);
        let s = snapshot_uji(vec![row]);
        let mut p = proyek_uji_891537();
        let before = p.clone();
        assert!(s.attach(&mut p, 0, &[0]).is_err());
        assert_eq!(p, before);
    }
    #[test]
    fn dimensi_m2_dan_m3_ejaan_lama_tetap_terbaca() {
        let mut row = baris_891537("k-area-m2", "area", "");
        row.unit = "m2".into();
        row.dimensions = Some([4., 2.8, 0.]);
        row.quantity = Some(11.2);
        let s = snapshot_uji(vec![row]);
        let mut p = proyek_uji_891537();
        s.attach(&mut p, 0, &[0]).unwrap();
        assert!(p.items[0].readings[0].dimensions.is_some());
        assert!(!p.items[0].readings[0].pending());
        let mut v = baris_891537("k-vol-m3", "volume", "");
        v.unit = "m3".into();
        v.dimensions = Some([2., 3., 4.]);
        v.quantity = Some(24.);
        let s = snapshot_uji(vec![v]);
        let mut p = proyek_uji_891537();
        p.items[0].unit = "m³".into();
        s.attach(&mut p, 0, &[0]).unwrap();
        assert!(p.items[0].readings[0].dimensions.is_some());
    }
    #[test]
    fn konflik_dimensi_374294_ditinjau_kembali_setelah_sumber_berubah() {
        let mut row = Row {
            key: "k374294".into(),
            uid: "u374294".into(),
            element_id: "374294".into(),
            category: "Dinding".into(),
            method: "volume".into(),
            unit: "m³".into(),
            quantity: Some(2.093819004),
            dimensions: Some([3.90190025, 1., 1.]),
            ..Default::default()
        };
        let mut s = snapshot_uji(vec![row.clone()]);
        let mut p = proyek_uji_891537();
        p.items[0].unit = "m³".into();
        s.attach(&mut p, 0, &[0]).unwrap();
        let r = &p.items[0].readings[0];
        assert!(r.pending());
        assert!((r.value() - 2.093819004).abs() < 1e-12);
        p.items[0].readings[0].choice = 1;
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].readings[0].choice, 1);
        // Pilihan bertahan melalui simpan/buka ulang serialisasi.
        let reopened: Project =
            serde_json::from_slice(&serde_json::to_vec(&p).unwrap()).unwrap();
        assert_eq!(reopened.items[0].readings[0].choice, 1);
        s.rows[0].quantity = Some(2.5);
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].readings[0].choice, 0);
        assert!(p.items[0].readings[0].pending());
        p.items[0].readings[0].choice = 2;
        assert!((p.items[0].readings[0].value() - 3.90190025).abs() < 1e-12);
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].readings[0].choice, 2);
        s.rows[0].dimensions = Some([4., 1., 1.]);
        s.sync(&mut p).unwrap();
        assert_eq!(p.items[0].readings[0].choice, 0);
        let _ = &mut row;
    }
    #[test]
    fn pesan_pending_memuat_id_masing_masing() {
        let mut p = proyek_uji_891537();
        for (key, id) in [("k1", "374294"), ("k2", "374295")] {
            let mut r = baris_891537(key, "volume", "").reading();
            r.element_id = id.into();
            r.uid = format!("u{id}");
            r.unit = "m³".into();
            r.qty = 2.;
            r.dimensions = Some([3., 1., 1.]);
            p.items[0].readings.push(r);
        }
        p.items[0].unit = "m³".into();
        let msgs: Vec<_> = p
            .inspect()
            .into_iter()
            .filter(|x| x.contains("Selisih dimensi"))
            .collect();
        assert_eq!(msgs.len(), 2, "{msgs:?}");
        assert!(msgs[0].contains("374294") && msgs[1].contains("374295"));
        assert_ne!(msgs[0], msgs[1]);
    }
    fn bacaan_nol(key: &str, method: &str, material: &str) -> Reading {
        let mut r = baris_891537(key, method, material).reading();
        r.qty = 0.;
        r
    }
    #[test]
    fn r2_attach_nol_ke_positif_ditolak_atomik() {
        // Repro ulasan #5: area tersimpan nol, lalu material_area positif
        // ditautkan; sync membalik nol menjadi positif sesudah pemeriksaan awal.
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        let mut p = proyek_uji_891537();
        p.items[0].readings.push(bacaan_nol("k-area", "area", ""));
        let before = p.clone();
        let err = s.attach(&mut p, 0, &[1]).unwrap_err();
        assert!(err.to_string().contains("tumpang tindih"), "{err}");
        assert_eq!(p, before);
    }
    #[test]
    fn r2_sync_langsung_nol_ke_positif_ditolak_atomik() {
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        let mut p = proyek_uji_891537();
        p.items[0].readings = vec![
            bacaan_nol("k-area", "area", ""),
            bacaan_nol("k-pasir", "material_area", "01. Pasir"),
        ];
        let before = p.clone();
        let err = s.sync(&mut p).unwrap_err();
        assert!(err.to_string().contains("tumpang tindih"), "{err}");
        assert_eq!(p, before);
    }
    #[test]
    fn r2_sync_aturan_otomatis_nol_ke_positif_ditolak_atomik() {
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        let mut p = proyek_uji_891537();
        p.items[0].readings.push(bacaan_nol("k-area", "area", ""));
        p.items[0].rules = vec![Rule::from(&s.rows[0]), Rule::from(&s.rows[1])];
        let before = p.clone();
        let err = s.sync(&mut p).unwrap_err();
        assert!(err.to_string().contains("tumpang tindih"), "{err}");
        assert_eq!(p, before);
    }
    #[test]
    fn r2_apply_yang_syncnya_memunculkan_konflik_ditolak() {
        let s = snapshot_uji(vec![
            baris_891537("k-area", "area", ""),
            baris_891537("k-pasir", "material_area", "01. Pasir"),
        ]);
        let mut p = proyek_uji_891537();
        p.items[0].readings.push(bacaan_nol("k-area", "area", ""));
        p.items[0].rules = vec![Rule::from(&s.rows[0]), Rule::from(&s.rows[1])];
        let before = p.clone();
        let c = crate::mapping::Candidate {
            template: crate::mapping::Template {
                name: "C baru".into(),
                category: "Lantai".into(),
                method: "material_area".into(),
                ..Default::default()
            },
            ids: vec![1],
            quantity: 16.7064,
            unit: "m²".into(),
            selected: true,
            price: 100000.,
            search: String::new(),
        };
        assert!(crate::mapping::apply(&p, &s, &[c]).is_err());
        assert_eq!(p, before);
    }
    fn proyek_dua_pekerjaan() -> Project {
        let mut p = proyek_uji_891537();
        p.items = vec![
            Item {
                id: "id-11".into(),
                code: "1.1".into(),
                name: "Pasir lantai".into(),
                unit: "m²".into(),
                price: 100000.,
                source: "Uji".into(),
                ..Default::default()
            },
            Item {
                id: "id-21".into(),
                code: "2.1".into(),
                name: "Lantai keramik".into(),
                unit: "m²".into(),
                price: 100000.,
                source: "Uji".into(),
                ..Default::default()
            },
        ];
        p
    }
    #[test]
    fn r2_attach_to_id_hanya_tujuan_menerima_891537() {
        // Skenario #4: route lama menunjuk 2.1, pengguna menautkan ke 1.1.
        // Pemanggil menyelesaikan ID tujuan eksplisit (1.1); hanya 1.1 berubah.
        let s = snapshot_uji(vec![baris_891537("k-area", "area", "")]);
        let mut p = proyek_dua_pekerjaan();
        s.attach_to_id(&mut p, "id-11", &[0]).unwrap();
        assert_eq!(p.items[0].readings.len(), 1);
        assert!((p.items[0].qty() - 16.7064).abs() < 1e-9);
        assert!(p.items[1].readings.is_empty());
        assert_eq!(p.items[1].qty(), 0.);
        // Urutan pekerjaan berubah: ID yang sama tetap sasaran yang sama.
        let mut q = proyek_dua_pekerjaan();
        q.items.reverse();
        s.attach_to_id(&mut q, "id-11", &[0]).unwrap();
        assert_eq!(q.items[0].code, "2.1");
        assert!(q.items[0].readings.is_empty());
        assert_eq!(q.items[1].readings.len(), 1);
        // Pekerjaan staging baru C sebagai tujuan.
        let mut r = proyek_dua_pekerjaan();
        r.items.push(Item {
            id: "id-c".into(),
            code: "3.1".into(),
            name: "Pekerjaan baru C".into(),
            unit: "m²".into(),
            price: 100000.,
            source: "Uji".into(),
            ..Default::default()
        });
        s.attach_to_id(&mut r, "id-c", &[0]).unwrap();
        assert!(r.items[0].readings.is_empty() && r.items[1].readings.is_empty());
        assert_eq!(r.items[2].readings.len(), 1);
    }
    #[test]
    fn r2_attach_to_id_hilang_gagal_jelas_tanpa_fallback() {
        let s = snapshot_uji(vec![baris_891537("k-area", "area", "")]);
        let mut p = proyek_dua_pekerjaan();
        let before = p.clone();
        for id in ["tidak-ada", "", "  "] {
            let err = s.attach_to_id(&mut p, id, &[0]).unwrap_err();
            assert!(err.to_string().contains("tidak ditemukan"), "{id}: {err}");
            assert_eq!(p, before);
        }
    }
    #[test]
    fn satuan_m2_diterima_untuk_m2() {
        let mut row = baris_891537("k-area-m2", "area", "");
        row.unit = "m2".into();
        let s = Snapshot {
            schema: 1,
            model_id: "model-uji".into(),
            rows: vec![row],
            ..Default::default()
        };
        let mut p = proyek_uji_891537();
        s.attach(&mut p, 0, &[0]).unwrap();
        assert!((p.items[0].qty() - 16.7064).abs() < 1e-9);
        assert!(
            !p.inspect()
                .iter()
                .any(|x| x.contains("berbeda satuan")),
            "{:?}",
            p.inspect()
        );
    }
    #[test]
    fn bridge13_sync_edges_valid_masuk_memori_untuk_gambar_ukur() {
        let mut row = baris_891537("k-area", "area", "");
        row.edges = Some(vec![
            [0., 0., 0., 1., 0., 0.],
            [0., 0., 0., 1., 0., 0.],
            [2., 0., 0., 3., 0., 0.],
        ]);
        let s = snapshot_uji(vec![row]);
        let mut p = proyek_uji_891537();
        s.attach(&mut p, 0, &[0]).unwrap();
        let r = &p.items[0].readings[0];
        // In-memory saja: ekspor Gambar Ukur sesi ini tetap punya geometri.
        assert_eq!(
            r.edges,
            vec![[0., 0., 0., 1., 0., 0.], [2., 0., 0., 3., 0., 0.]]
        );
        assert!((r.qty - 16.7064).abs() < 1e-9);
        assert_eq!(r.uid, "uid-891537");
        assert_eq!(r.element_id, "891537");
    }
    #[test]
    fn bridge13_sync_edges_invalid_ditolak_angka_utuh() {
        for (label, bad) in [
            (
                "nan",
                vec![[0., 0., 0., 1., 0., 0.], [f64::NAN, 0., 0., 1., 0., 0.]],
            ),
            ("titik", vec![[1., 1., 1., 1., 1., 1.]]),
            (
                "lebih256",
                (0..257)
                    .map(|i| [i as f64, 0., 0., i as f64 + 1., 0., 0.])
                    .collect::<Vec<_>>(),
            ),
        ] {
            let mut row = baris_891537("k-area", "area", "");
            row.edges = Some(bad);
            let s = snapshot_uji(vec![row]);
            let mut p = proyek_uji_891537();
            s.attach(&mut p, 0, &[0]).unwrap();
            assert!(
                p.items[0].readings[0].edges.is_empty(),
                "{label}: edges invalid tidak boleh masuk memori"
            );
            assert!((p.items[0].qty() - 16.7064).abs() < 1e-9, "{label}");
        }
        assert!(edges_memori_bersih(&[]).is_none());
        assert_eq!(
            edges_memori_bersih(&[[0., 0., 0., 1., 0., 0.], [0., 0., 0., 1., 0., 0.]]),
            Some(vec![[0., 0., 0., 1., 0., 0.]])
        );
    }
    #[test]
    fn bridge13_hasil_sync_disimpan_tanpa_edges_angka_dan_jejak_utuh() {
        let mut row = baris_891537("k-area", "area", "");
        row.edges = Some(vec![[0., 0., 0., 1., 0., 0.], [2., 0., 0., 3., 0., 0.]]);
        let s = snapshot_uji(vec![row]);
        let mut p = proyek_uji_891537();
        s.attach(&mut p, 0, &[0]).unwrap();
        assert_eq!(p.items[0].readings[0].edges.len(), 2);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir()
            .join(format!("tr-bridge13-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("hasil-sync.tre3");
        crate::engine::save(&path, &mut p, "uji bridge13", true).unwrap();
        // Proyek pemanggil tetap membawa edges memori sesudah save;
        // yang ditulis ke .tre3 adalah salinan tersterilkan engine.
        assert_eq!(p.items[0].readings[0].edges.len(), 2);
        let baca = crate::engine::read(&path, None).unwrap();
        let r = &baca.items[0].readings[0];
        assert!(r.edges.is_empty());
        assert!((baca.items[0].qty() - 16.7064).abs() < 1e-9);
        assert_eq!(r.key, "k-area");
        assert_eq!(r.uid, "uid-891537");
        assert_eq!(r.element_id, "891537");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

#[cfg(test)]
mod request15_tests {
    use super::*;
    fn snapshot_uji() -> Snapshot {
        Snapshot {
            schema: 1,
            model_id: "model-uji".into(),
            title: "Uji".into(),
            path: "C:\\Model\\Uji.rvt".into(),
            scope: "seluruh".into(),
            stale: false,
            modified: false,
            timestamp: "2026-12-15T08:00:00+07:00".into(),
            warnings: vec![],
            rows: vec![],
        }
    }
    #[test]
    fn request15_highlight_dan_refresh_membawa_stamp_snapshot() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("tr-request15-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let snap_path = dir.join("snapshot.json");
        let s = snapshot_uji();
        s.request(&snap_path, Some("k-1")).unwrap();
        let v: serde_json::Value =
            serde_json::from_reader(std::fs::File::open(dir.join("highlight.json")).unwrap()).unwrap();
        assert_eq!(v["model_id"], "model-uji");
        assert_eq!(v["key"], "k-1");
        assert_eq!(v["stamp"], "2026-12-15T08:00:00+07:00", "highlight wajib terikat stamp snapshot");
        s.request(&snap_path, None).unwrap();
        let v: serde_json::Value =
            serde_json::from_reader(std::fs::File::open(dir.join("refresh.json")).unwrap()).unwrap();
        assert_eq!(v["key"], "");
        assert_eq!(v["stamp"], "2026-12-15T08:00:00+07:00", "refresh wajib terikat stamp snapshot");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn snapshot_melebihi_batas_ukuran_ditolak_sebelum_parse() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("tr-snap-limit-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("snapshot.json");
        {
            let f = std::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .open(&p)
                .unwrap();
            f.set_len(MAX_SNAPSHOT_BYTES + 1).unwrap();
        }
        let e = Snapshot::load(&p).unwrap_err().to_string();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(e.contains("melebihi batas"), "{e}");
    }
}
