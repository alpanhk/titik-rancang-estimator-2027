//! Read-only guidance on measurements actually received from the Revit connector.
use super::*;
use std::collections::BTreeMap;

const GUIDE: &[(&str, &str)] = &[
    (
        "Mulai dari model yang ada",
        "Gunakan kategori asli Revit. Beri nama Type yang membedakan spesifikasi. Tetapkan level dan fase. Pilih satu area kecil di Panel volume, klik Ambil volume lalu Buka estimator. Periksa lingkup dan tautan sebelum memperluas pilihan.",
    ),
    (
        "Dinding dan finishing",
        "Pasang pintu dan jendela yang benar-benar memotong dinding. Cek orientasi muka. Luas interior dan eksterior dibaca terpisah. Jika luas sudah bersih, jangan kurangi bukaan lagi. Tentukan satu sumber untuk tiap pekerjaan dan sisi. Contoh satu sisi 10 × 3 dikurangi bukaan 1 × 2 menghasilkan 28 m².",
    ),
    (
        "Lantai, plafon dan atap",
        "Bedakan tipe dan material untuk setiap spesifikasi. Jika penutup sudah dimodelkan terpisah, jangan gunakan luas elemen induk lagi untuk penutup yang sama. Tinjau bidang miring, lubang dan lapisan berbeda.",
    ),
    (
        "Struktur dan tulangan",
        "Periksa volume beton bersih pada pertemuan elemen. Bekisting turunan masih bruto. Koreksi bidang yang tidak dicetak. Di Pembesian gunakan set Rebar atau rincian manual untuk bagian yang belum dimodelkan. Jangan mengambil keduanya untuk batang yang sama.",
    ),
    (
        "Pintu, jendela dan komponen",
        "Gunakan kategori Pintu atau Jendela dan bedakan ukuran lewat Type. Cocokkan jumlah unit dengan daftar pintu. Untuk harga satu set, jangan menghitung kembali aksesori yang sudah termasuk. Anak family bertingkat bisa dilewati konektor.",
    ),
    (
        "MEP",
        "Gunakan segmen pipa, ducting, konduit dan tray menurut kategori aslinya. Bedakan ukuran dan spesifikasi. Periksa panjang segmen dan jumlah fitting terpisah. Panjang konduit tidak otomatis sama dengan panjang kabel.",
    ),
    (
        "Zona dan aturan AHSP",
        "Untuk pelaporan per zona, gunakan parameter teks instance Zona atau Zone. Gunakan satu nama yang konsisten. Di Pemetaan AHSP, uji aturan per tipe, material, level atau zona dan simpan di proyek. Satu jenis elemen dapat memiliki beberapa pekerjaan. Harga dan koefisien tetap di pustaka estimator.",
    ),
    (
        "Periksa hasil",
        "Bandingkan contoh dengan Schedule Revit pada lingkup dan satuan sama. Selidiki selisih di Backup Volume. Koreksi model di Revit, baca ulang lalu tinjau perubahan. Elemen yang tidak dikirim ke aplikasi tidak dapat dideteksi oleh pemeriksaan ini.",
    ),
];
#[derive(Default)]
pub struct Audit {
    pub zones: bool,
    pub materials: bool,
    pub results: Option<Report>,
}
#[derive(Default)]
pub struct Report {
    total: usize,
    flags: Vec<(usize, Vec<&'static str>)>,
    phases: usize,
}
fn inspect(s: &Snapshot, zones: bool, materials: bool) -> Report {
    let mut groups = BTreeMap::new();
    let mut phases = HashSet::new();
    for (k, r) in s.rows.iter().enumerate() {
        if !r.phase.is_empty() {
            phases.insert(&r.phase);
        }
        groups
            .entry((&r.link, &r.uid))
            .or_insert_with(Vec::new)
            .push(k);
    }
    let mut geometry = BTreeMap::<_, Vec<usize>>::new();
    for ids in groups.values() {
        if let Some(edges) = ids
            .iter()
            .find_map(|k| s.rows[*k].edges.as_ref())
            .filter(|e| e.len() >= 4)
        {
            let mut key = edges
                .iter()
                .map(|edge| {
                    let p = edge.map(|v| (v * 1000.).round() as i64);
                    let mut ends = [[p[0], p[1], p[2]], [p[3], p[4], p[5]]];
                    ends.sort();
                    ends
                })
                .collect::<Vec<_>>();
            key.sort();
            geometry
                .entry((&s.rows[ids[0]].category, key))
                .or_default()
                .push(ids[0]);
        }
    }
    let duplicates: HashSet<_> = geometry
        .values()
        .filter(|v| v.len() > 1)
        .flatten()
        .copied()
        .collect();
    let mut report = Report {
        total: groups.len(),
        phases: phases.len(),
        ..Default::default()
    };
    for indices in groups.values() {
        let k = indices[0];
        let a = &s.rows[k];
        let rows = || indices.iter().map(|j| &s.rows[*j]);
        let has = |method: &str| {
            rows().any(|r| r.method == method && !r.stale && r.quantity.is_some_and(|q| q > 0.))
        };
        let mut notes = vec![];
        if duplicates.contains(&k) {
            notes.push("Potensi duplikat. Tepi geometri kategori ini berimpit pada toleransi pembulatan 1 mm. Periksa fase dan tautan.");
        }
        if s.stale || rows().any(|r| r.stale) {
            notes.push("Data lama. Periksa tautan dan baca ulang lingkup di Revit.");
        }
        if a.type_name.trim().is_empty() {
            notes.push("Periksa Type untuk membedakan spesifikasi.");
        }
        if a.level.trim().is_empty() {
            notes.push("Level tidak terbaca. Periksa level atau elemen induk jika rekap per lantai diperlukan.");
        }
        if zones && a.zone.trim().is_empty() {
            notes.push("Isi teks Zona atau Zone pada instance jika akan dikelompokkan per zona.");
        }
        if materials
            && matches!(
                a.category.as_str(),
                "Dinding"
                    | "Lantai"
                    | "Plafon"
                    | "Atap"
                    | "Kolom struktur"
                    | "Rangka struktur"
                    | "Fondasi"
            )
            && !rows().any(|r| {
                !r.stale
                    && r.quantity.is_some_and(|q| q > 0.)
                    && !r.material.is_empty()
                    && !r.material.to_lowercase().starts_with("default")
                    && matches!(r.method.as_str(), "material_area" | "material_volume")
            })
        {
            notes.push("Material spesifik belum terukur. Periksa material lapisan atau gunakan aturan Type yang telah diverifikasi.");
        }
        match a.category.as_str(){
 "Dinding" if !has("area")||!has("exterior")=>notes.push("Luas salah satu sisi belum terbaca. Periksa muka, orientasi dan bukaan."),
 "Atap"|"Plafon"|"Lantai" if !has("area")=>notes.push("Luas belum terbaca. Periksa bidang atau pilih luas material yang sesuai."),
 "Kolom struktur"|"Rangka struktur"|"Fondasi" if !has("volume")=>notes.push("Volume belum terbaca. Periksa geometri dan volume material bila diperlukan."),
 "Pipa"|"Pipa fleksibel"|"Ducting"|"Ducting fleksibel"|"Konduit"|"Conduit"|"Tray kabel" if !has("length")=>notes.push("Panjang belum terbaca. Periksa segmen dan kategori asli di Revit."),
 "Tulangan" if !rows().any(|r|!r.stale&&r.method=="length"&&r.bar.as_ref().is_some_and(|b|b.error.is_empty()&&!b.cuts.is_empty()&&b.diameter>0.))=>notes.push("Data BBS belum lengkap. Periksa set tulangan atau isi rincian manual tanpa menggandakan sumber."),
 "Model generik"=>notes.push("Pastikan kategori dan dasar ukur. Jumlah instance saja belum menjelaskan luas atau volume."),
 _=>{}
 }
        if !notes.is_empty() {
            report.flags.push((k, notes));
        }
    }
    report
}
impl App {
    pub fn guidance(&mut self, ui: &mut Ui) {
        ui.collapsing("Panduan pemodelan untuk estimasi", |ui| {
            for (label, body) in GUIDE {
                ui.collapsing(*label, |ui| {
                    ui.label(*body);
                });
            }
        });
        let Some(s) = &self.snap else {
            return;
        };
        let audit = &mut self.audit;
        ui.horizontal_wrapped(|ui| {
            let run = ui.button(crate::locale::tr("Periksa kesiapan model")).clicked();
            let z = ui.checkbox(&mut audit.zones, crate::locale::tr("Rekap per zona")).changed();
            let m = ui
                .checkbox(&mut audit.materials, crate::locale::tr("Ukur per material"))
                .changed();
            if run || z || m {
                audit.results = Some(inspect(s, audit.zones, audit.materials));
            }
            if audit.results.is_some() && ui.button(crate::locale::tr("Tutup hasil")).clicked() {
                audit.results = None;
            }
        });
        let Some(res) = &audit.results else {
            return;
        };
        ui.strong(format!(
            "{} elemen terbaca   •   {} perlu ditinjau   •   {}",
            res.total,
            res.flags.len(),
            s.scope
        ));
        hint(
            ui,
            "Hanya memeriksa data yang dikirim. Bandingkan dengan Schedule Revit untuk mendeteksi elemen yang terlewat. Catatan tidak mengubah model atau RAB.",
        );
        if res.total > 0 && !s.stale {
            let score = (res.total - res.flags.len()) as f32 / res.total as f32;
            ui.add(e::ProgressBar::new(score).text(format!(
                "{:.1}% elemen tanpa catatan pada pemeriksaan terpilih",
                score * 100.
            )));
        }
        if res.phases > 1 {
            ui.colored_label(WARN,crate::locale::tr("Beberapa fase terbaca. Pilih fase yang relevan agar pekerjaan eksisting tidak ikut dihitung."));
        }
        if res.total == 0 {
            ui.colored_label(
                WARN,
                crate::locale::tr("Tidak ada elemen. Periksa pilihan, kategori, filter dan tautan."),
            );
        }
        if s.stale {
            ui.colored_label(WARN, crate::locale::tr("Data lama. Baca ulang sebelum menggunakan hasil."));
        }
        let mut request = None;
        e::ScrollArea::vertical()
            .id_salt("audit5d")
            .max_height(210.)
            .show_rows(ui, 32., res.flags.len(), |ui, range| {
                for j in range {
                    let (k, notes) = &res.flags[j];
                    let a = &s.rows[*k];
                    ui.horizontal(|ui| {
                        if ui
                            .add_enabled(
                                !s.stale && !a.stale && self.rev_file.is_some(),
                                e::Button::new(crate::locale::tr("Sorot")),
                            )
                            .clicked()
                        {
                            request = Some(*k);
                        }
                        let label = format!(
                            "{}  •  {}  {}  /  {}  —  {}",
                            a.element_id,
                            a.category,
                            a.type_name,
                            a.level,
                            notes.join("  ")
                        );
                        ui.add(e::Label::new(label.clone()).truncate())
                            .on_hover_text(label);
                    });
                }
            });
        if let (Some(k), Some(path)) = (request, &self.rev_file) {
            if let Err(err) = s.request(path, Some(&s.rows[k].key)) {
                self.fail(err);
            } else {
                self.msg("Permintaan sorot dikirim. Memerlukan sesi Revit sumber yang aktif.");
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn row(id: &str, link: &str, method: &str) -> Row {
        Row {
            category: "Dinding".into(),
            type_name: "Bata".into(),
            level: "1".into(),
            uid: id.into(),
            link: link.into(),
            method: method.into(),
            quantity: Some(28.),
            ..Default::default()
        }
    }
    #[test]
    fn optional_fields_and_links() {
        let mut s = Snapshot {
            rows: vec![
                row("a", "", "area"),
                row("a", "", "exterior"),
                row("a", "b", "area"),
            ],
            ..Default::default()
        };
        let r = inspect(&s, false, false);
        assert_eq!((r.total, r.flags.len()), (2, 1));
        assert_eq!(inspect(&s, true, false).flags.len(), 2);
        assert_eq!(inspect(&s, false, true).flags.len(), 2);
        s.stale = true;
        assert_eq!(inspect(&s, false, false).flags.len(), 2);
    }
    #[test]
    fn conduit() {
        let mut a = row("c", "", "length");
        a.category = "Konduit".into();
        let s = Snapshot {
            rows: vec![a],
            ..Default::default()
        };
        assert!(inspect(&s, false, false).flags.is_empty());
        assert!(mapping::defaults(&s).iter().any(|t| t.method == "length"));
    }
    #[test]
    fn repeated_geometry() {
        let mut a = row("a", "", "length");
        a.category = "Pipa".into();
        a.edges = Some(vec![[0., 0., 0., 1., 1., 1.]; 4]);
        let mut b = a.clone();
        b.uid = "b".into();
        let mut s = Snapshot {
            rows: vec![a, b],
            ..Default::default()
        };
        assert_eq!(inspect(&s, false, false).flags.len(), 2);
        s.rows[0].edges.as_mut().unwrap()[0][0] = 0.1;
        assert!(inspect(&s, false, false).flags.is_empty());
    }
    #[test]
    fn fixture() {
        let path = Path::new("uji/revit-steel/snapshot.json");
        if !path.exists() {
            return;
        }
        let s = Snapshot::load(path).unwrap();
        let base = inspect(&s, false, false);
        let more = inspect(&s, true, true);
        assert_eq!((base.total, base.flags.len(), more.flags.len()), (4, 1, 4));
        let ctx = e::Context::default();
        let mut app = App::new(&ctx);
        app.snap = Some(s);
        app.audit.results = Some(more);
        let _ = ctx.run(Default::default(), |ctx| {
            e::CentralPanel::default().show(ctx, |ui| app.guidance(ui));
        });
    }
}
