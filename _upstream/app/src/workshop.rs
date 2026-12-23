use super::*;
use mapping::{Candidate, Template};
use steel::{Batch, Profile};
#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(default)]
struct Library {
    templates: Vec<Template>,
    profiles: Vec<Profile>,
}
fn path() -> PathBuf {
    local().join("aturan-v1.json")
}
fn global() -> Result<Library> {
    if !path().exists() {
        return Ok(Library::default());
    }
    Ok(serde_json::from_slice(&fs::read(path())?)?)
}
fn write_global(lib: &Library) -> Result<()> {
    let tmp = local().join(format!("{}.json", id()));
    fs::write(&tmp, serde_json::to_vec_pretty(lib)?)?;
    fs::rename(tmp, path())?;
    Ok(())
}
#[derive(Default)]
pub struct State {
    rows: Vec<Candidate>,
    filter: String,
    rule: Template,
    profile: Profile,
    batch: Batch,
    segments: String,
    price: f64,
    name: String,
    analysis: String,
    search: String,
    index: Option<usize>,
    source: String,
    context: String,
    loaded: bool,
}
impl State {
    pub fn reset_model(&mut self) {
        self.rows.clear();
    }
}
fn field(ui: &mut Ui, label: &str, s: &mut String, width: f32) {
    ui.vertical(|ui| {
        ui.label(T::new(label).size(12.).color(GRAY));
        ui.add(e::TextEdit::singleline(s).desired_width(width));
    });
}
fn number(ui: &mut Ui, label: &str, x: &mut f64) {
    ui.vertical(|ui| {
        ui.label(T::new(label).size(12.).color(GRAY));
        ui.add(
            e::DragValue::new(x)
                .range(0.0..=1e12)
                .max_decimals(7)
                .speed(0.1),
        );
    });
}
fn choose(
    ui: &mut Ui,
    p: &Project,
    unit: &str,
    query: &mut String,
    analysis: &mut String,
    price: &mut f64,
) {
    ui.horizontal_wrapped(|ui| {
        field(ui, "Cari kode atau uraian AHSP", query, 205.);
        field(ui, "Kode dipilih", analysis, 110.);
        if analysis.is_empty() {
            number(ui, "Harga langsung (Rp)", price);
        }
        if let Some(a) = p
            .analyses
            .iter()
            .find(|a| a.code == *analysis && !analysis.is_empty())
        {
            ui.label(format!(
                "{} · {} / {}",
                a.name,
                rp(p.analysis_price(a)),
                a.unit
            ));
        }
    });
    if !query.is_empty() {
        for k in mapping::rank(p, query, unit).into_iter().take(5) {
            let a = &p.analyses[k];
            if ui
                .selectable_label(
                    false,
                    format!(
                        "{}   {}   ·   {} / {}",
                        a.code,
                        a.name,
                        rp(p.analysis_price(a)),
                        a.unit
                    ),
                )
                .clicked()
            {
                *analysis = a.code.clone();
                query.clear();
            }
        }
    }
}
fn insert_rule(rules: &mut Vec<Template>, r: &Template) {
    if let Some(old) = rules.iter_mut().find(|t| {
        t.name == r.name
            && t.category == r.category
            && t.type_name == r.type_name
            && t.method == r.method
            && t.level == r.level
            && t.zone == r.zone
            && t.family == r.family
            && t.material == r.material
            && t.tag == r.tag
            && t.code == r.code
            && t.phase == r.phase
    }) {
        *old = r.clone()
    } else {
        rules.push(r.clone());
    }
}
impl App {
    pub fn review_changes(&self, next: &Project, label: &str) -> bool {
        let mut changes = vec![];
        for (j, x) in next.items.iter().enumerate() {
            let old = self.p.items.get(j);
            if old != Some(x) {
                let before = old.map_or(0., Item::qty);
                let warnings = x.readings.iter().filter(|r| r.stale || r.pending()).count()
                    + x.bars.iter().filter(|b| b.stale).count();
                changes.push(format!(
                    "{}  {}   {} → {} {}   ({} perlu diperiksa)",
                    x.code,
                    x.name,
                    fmt(before),
                    fmt(x.qty()),
                    x.unit,
                    warnings
                ));
            }
        }
        let count = changes.len();
        let pages = count.div_ceil(8).max(1);
        (0..pages).all(|page| {
            let question = if page + 1 == pages {
                "Terapkan seluruh perubahan ke revisi kerja?"
            } else {
                "Lanjutkan pemeriksaan? Pembatalan mengabaikan seluruh perubahan."
            };
            confirm(&format!(
                "{label} · {}/{}\n{count} pekerjaan berubah. Total {} → {}\n{}\n\n{question}",
                page + 1,
                pages,
                rp(self.p.total()),
                rp(next.total()),
                changes[page * 8..count.min(page * 8 + 8)].join("\n")
            ))
        })
    }
    pub fn workshop(&mut self, ui: &mut Ui) {
        let mut state = std::mem::take(&mut self.ws);
        let res = if self.tab == 10 {
            self.maps(ui, &mut state)
        } else {
            self.steel_page(ui, &mut state)
        };
        self.ws = state;
        if let Err(e) = res {
            self.fail(e);
        }
    }
    fn maps(&mut self, ui: &mut Ui, w: &mut State) -> Result<()> {
        let lib = global()?;
        let Some(s) = &self.snap else {
            hint(ui, crate::locale::tr("Buka data Revit di Model Revit untuk memulai pemetaan."));
            if btn(ui, crate::locale::tr("Model Revit")) {
                self.goto(3);
            }
            return Ok(());
        };
        let mut mode = 0;
        let mut edit = None;
        ui.horizontal_wrapped(|ui| {
            if btn(ui, crate::locale::tr("Analisis model")) {
                mode = 1;
            }
            if ui
                .button(format!("Template proyek ({})", self.p.templates.len()))
                .clicked()
            {
                mode = 2;
            }
            if ui
                .button(format!("Template global ({})", lib.templates.len()))
                .clicked()
            {
                mode = 3;
            }
            e::ComboBox::from_id_salt("catalog5")
                .selected_text(crate::locale::tr("Pustaka pekerjaan"))
                .show_ui(ui, |ui| {
                    for t in mapping::catalog() {
                        if ui
                            .selectable_label(false, format!("{} / {}", t.category, t.name))
                            .clicked()
                        {
                            w.rule = t;
                        }
                    }
                });
            if ui.button(crate::locale::tr("Bersihkan")).clicked() {
                w.rows.clear();
            }
        });
        hint(
            ui,
            "Pilih pustaka lalu buka Aturan kustom dan pustaka. Batasi tipe atau material sebelum Uji aturan. Periksa material, fase, sisi, satuan, harga dan lingkup. Centang hanya pekerjaan yang memang diperlukan. Bekisting bruto perlu koreksi bidang tertutup.",
        );
        let mut save = 0;
        ui.collapsing("Aturan kustom dan pustaka", |ui| {
            ui.horizontal_wrapped(|ui| {
                field(ui, "Nama pekerjaan", &mut w.rule.name, 230.);
                field(ui, "Kategori persis", &mut w.rule.category, 140.);
                field(ui, "Family persis", &mut w.rule.family, 140.);
                field(ui, "Tipe persis", &mut w.rule.type_name, 175.);
            });
            ui.horizontal_wrapped(|ui| {
                field(ui, "Material memuat", &mut w.rule.material, 125.);
                field(ui, "Fase", &mut w.rule.phase, 100.);
                field(ui, "Kode assembly", &mut w.rule.code, 105.);
                field(ui, "Parameter 5D • TR_WBS=A01", &mut w.rule.tag, 205.);
                field(ui, "Lantai", &mut w.rule.level, 105.);
                field(ui, "Zona", &mut w.rule.zone, 105.);
                field(ui, "Kode AHSP", &mut w.rule.analysis, 105.);
            });
            ui.horizontal_wrapped(|ui| {
                let mut methods = s.rows.iter().map(|v| v.method.as_str()).collect::<Vec<_>>();
                methods.sort();
                methods.dedup();
                e::ComboBox::from_id_salt("source-method")
                    .selected_text(if w.rule.method.is_empty() {
                        "Metode"
                    } else {
                        &w.rule.method
                    })
                    .show_ui(ui, |ui| {
                        for m in methods {
                            ui.selectable_value(&mut w.rule.method, m.to_string(), m);
                        }
                    });
                ui.label(crate::locale::tr("Tebal mm • 0 = ukur langsung"));
                ui.add(
                    e::DragValue::new(&mut w.rule.thickness_mm)
                        .range(0.0..=10000.)
                        .max_decimals(3),
                );
                if ui.button(crate::locale::tr("Uji aturan")).clicked() {
                    mode = 4;
                }
                if ui.button(crate::locale::tr("Simpan di proyek")).clicked() {
                    save = 1;
                }
                if ui.button(crate::locale::tr("Simpan global")).clicked() {
                    save = 2;
                }
            });
            for (key, rules) in [("Proyek", &self.p.templates), ("Global", &lib.templates)] {
                for (i, t) in rules.iter().enumerate() {
                    ui.horizontal(|ui| {
                        if ui.small_button("Edit").clicked() {
                            w.rule = t.clone();
                        }
                        if ui.small_button(crate::locale::tr("Hapus")).clicked() {
                            edit = Some((key, i));
                        }
                        ui.label(format!(
                            "{key}   /   {}   ·   {}   ·   {}   ·   {}",
                            t.name, t.method, t.type_name, t.analysis
                        ));
                    });
                }
            }
        });
        if let Some((k, i)) = edit {
            if confirm(crate::locale::tr("Hapus aturan ini dari pustaka?")) {
                if k == "Proyek" {
                    let mut p = self.p.clone();
                    p.templates.remove(i);
                    self.commit(p, "Aturan proyek dihapus")?;
                } else {
                    let mut l = global()?;
                    l.templates.remove(i);
                    write_global(&l)?;
                }
            }
            return Ok(());
        }
        if save > 0 || mode == 4 {
            ensure!(
                !w.rule.layer_required || w.rule.thickness_mm > 0.,
                "Isi tebal lapisan dan periksa batas lantai"
            );
            ensure!(
                !w.rule.name.trim().is_empty()
                    && !w.rule.category.trim().is_empty()
                    && !w.rule.method.is_empty(),
                "Lengkapi kategori, nama dan metode"
            );
        }
        if save == 1 {
            let mut p = self.p.clone();
            insert_rule(&mut p.templates, &w.rule);
            self.commit(p, "Template proyek disimpan")?;
            return Ok(());
        }
        if save == 2 {
            let mut l = global()?;
            insert_rule(&mut l.templates, &w.rule);
            write_global(&l)?;
            self.msg("Template global disimpan di komputer ini");
            return Ok(());
        }
        if mode > 0 {
            let list = match mode {
                1 => mapping::defaults(s),
                2 => self.p.templates.clone(),
                3 => lib.templates,

                _ => vec![w.rule.clone()],
            };

            w.rows = mapping::propose(&self.p, s, &list)?;
            w.filter.clear();
            ensure!(
                !w.rows.is_empty(),
                "Tidak ada sumber cocok. Periksa lingkup, template dan metode."
            );
        }
        let mut action = 0;
        ui.horizontal_wrapped(|ui| {
            ui.add(
                e::TextEdit::singleline(&mut w.filter)
                    .hint_text(crate::locale::tr("Cari pekerjaan atau tipe"))
                    .desired_width(230.),
            );
            ui.strong(format!(
                "{} dari {} dipilih",
                w.rows.iter().filter(|v| v.selected).count(),
                w.rows.len()
            ));
            if btn(ui, crate::locale::tr("Tinjau dan terapkan")) {
                action = 1;
            }
            if ui.button(crate::locale::tr("Simpan pilihan ke proyek")).clicked() {
                action = 2;
            }
            if ui.button(crate::locale::tr("Simpan pilihan global")).clicked() {
                action = 3;
            }
        });
        let mut copy = None;
        for (i, c) in w.rows.iter_mut().enumerate().filter(|(_, v)| {
            v.template
                .name
                .to_lowercase()
                .contains(&w.filter.to_lowercase())
        }) {
            ui.push_id(i, |ui| {
                ui.separator();
                ui.horizontal_wrapped(|ui| {
                    ui.checkbox(&mut c.selected, &c.template.name);
                    ui.strong(format!(
                        "{} {}  ·  {} sumber",
                        fmt(c.quantity),
                        c.unit,
                        c.ids.len()
                    ));
                    ui.label(&c.template.method);
                    if ui.small_button(crate::locale::tr("Salin ke aturan")).clicked() {
                        copy = Some(c.template.clone());
                    }
                });
                if c.selected {
                    ui.add(e::TextEdit::singleline(&mut c.template.name).desired_width(370.));
                    choose(
                        ui,
                        &self.p,
                        &c.unit,
                        &mut c.search,
                        &mut c.template.analysis,
                        &mut c.price,
                    );
                    if c.template.analysis.is_empty() && c.price == 0. {
                        ui.colored_label(
                            WARN,
                            crate::locale::tr("Tanpa harga. Disimpan sebagai draf untuk dilengkapi."),
                        );
                    }
                    ui.collapsing("Detail sumber dan dasar pengukuran", |ui| {
                        for j in &c.ids {
                            let r = &s.rows[*j];
                            ui.label(format!(
                                "{}  {}  {}  {}  {}  {}",
                                r.element_id, r.level, r.zone, r.phase, r.material, r.basis
                            ));
                        }
                    });
                }
            });
        }
        if let Some(t) = copy {
            w.rule = t;
            self.status = "Aturan disalin. Buka Aturan kustom dan pustaka.".into();
        }
        if action == 1 {
            let p = mapping::apply(&self.p, s, &w.rows)?;
            if self.review_changes(&p, "Pratinjau pemetaan") {
                self.commit(p, "Pemetaan disetujui")?;
                w.rows.clear();
                self.goto(2);
            }
        }
        if action >= 2 {
            let mut p = self.p.clone();
            let mut l = global()?;
            ensure!(
                w.rows.iter().any(|v| v.selected),
                "Centang pekerjaan terlebih dahulu"
            );
            for c in w.rows.iter().filter(|v| v.selected) {
                insert_rule(
                    if action == 2 {
                        &mut p.templates
                    } else {
                        &mut l.templates
                    },
                    &c.template,
                );
            }
            if action == 2 {
                self.commit(p, "Template proyek disimpan")?;
            } else {
                write_global(&l)?;
                self.msg("Template global disimpan");
            }
        }
        Ok(())
    }

    fn steel_page(&mut self, ui: &mut Ui, w: &mut State) -> Result<()> {
        if !w.loaded {
            w.loaded = true;
            w.name = "Pembesian".into();
            w.batch.count = 1;
        }
        let mut lib = global()?;
        title(ui, crate::locale::tr("Daftar potong dan kebutuhan batang"));
        hint(
            ui,
            "Panjang setiap segmen diukur pada garis tengah, termasuk lengkung dan kait. Gunakan detail yang sudah disetujui. Modul ini tidak menentukan desain tulangan.",
        );
        let mut picked = None;
        for (j, x) in self
            .p
            .items
            .iter()
            .enumerate()
            .filter(|(_, x)| !x.bars.is_empty())
        {
            ui.horizontal_wrapped(|ui| {
                if ui.button(crate::locale::tr("Tinjau / ubah")).clicked() {
                    picked = Some(j);
                }
                ui.strong(format!("{}  ·  {}  ·  {} kg", x.code, x.name, fmt(x.qty())));
                if x.bars.iter().any(|b| b.stale) {
                    ui.colored_label(WARN, crate::locale::tr("Data model berubah"));
                }
            });
        }
        if let Some(j) = picked {
            let x = &self.p.items[j];
            let b = &x.bars[0];
            w.index = Some(j);
            w.profile = b.profile.clone();
            w.batch = b.clone();
            w.segments = b
                .segments
                .iter()
                .map(|v| raw(*v))
                .collect::<Vec<_>>()
                .join(";");
            w.name = x.name.clone();
            w.price = x.price;
            w.analysis = x.analysis.clone();
            w.source = b.key.clone();
            w.context = x.id.clone();
            w.search.clear();
        }
        if ui.button(crate::locale::tr("Baris baru")).clicked() {
            *w = State::default();
            return Ok(());
        }
        if let Some(j) = w.index {
            ensure!(
                self.p.items.get(j).is_some_and(|v| v.id == w.context),
                "Pilih ulang baris setelah perubahan proyek"
            );
        }
        ui.separator();
        ui.horizontal_wrapped(|ui| {
            field(ui, "Uraian pekerjaan", &mut w.name, 290.);
            e::ComboBox::from_id_salt("bar-source")
                .selected_text(if w.source.is_empty() {
                    "Parametrik"
                } else {
                    "Tulangan Revit"
                })
                .show_ui(ui, |ui| {
                    if ui
                        .selectable_value(&mut w.source, String::new(), crate::locale::tr("Parametrik"))
                        .clicked()
                    {
                        w.batch.key.clear();
                        w.batch.element.clear();
                        w.batch.stale = false;
                    }
                    if let Some(s) = &self.snap {
                        for r in s.rows.iter().filter(|r| r.bar.is_some()) {
                            ui.selectable_value(
                                &mut w.source,
                                r.key.clone(),
                                format!(
                                    "ID {}  ·  {}  ·  {} m",
                                    r.element_id,
                                    r.type_name,
                                    fmt(r.quantity.unwrap_or_default())
                                ),
                            );
                        }
                    }
                });
        });
        if w.source.is_empty() {
            ui.horizontal_wrapped(|ui| {
                field(ui, "Tanda batang", &mut w.batch.mark, 100.);
                field(ui, "Bentuk", &mut w.batch.shape, 105.);
                number(ui, "Diameter (mm)", &mut w.batch.diameter);
                ui.label(crate::locale::tr("Jumlah"));
                ui.add(e::DragValue::new(&mut w.batch.count).range(1..=100000));
                field(
                    ui,
                    "Panjang segmen (m) mis. 1,2;2;1,2",
                    &mut w.segments,
                    220.,
                );
            });
        } else if let Some(r) = self
            .snap
            .as_ref()
            .and_then(|s| s.rows.iter().find(|r| r.key == w.source))
        {
            ui.label(format!(
                "Revit ID {}   /   {}   /   {}",
                r.element_id, r.type_name, r.level
            ));
        }
        ui.separator();
        title(ui, crate::locale::tr("Profil perhitungan"));
        let mut save = 0;
        ui.horizontal_wrapped(|ui| {
            e::ComboBox::from_id_salt("steelprofile")
                .selected_text(crate::locale::tr("Pilih profil"))
                .show_ui(ui, |ui| {
                    for (group, profiles) in
                        [("Proyek", &self.p.profiles), ("Global", &lib.profiles)]
                    {
                        for profile in profiles {
                            if ui
                                .selectable_label(false, format!("{} · {}", group, profile.name))
                                .clicked()
                            {
                                w.profile = profile.clone();
                            }
                        }
                    }
                    if ui.button(crate::locale::tr("Teoretis · proyek")).clicked() {
                        w.profile = Profile::default();
                        w.batch.kg_m = 0.;
                    }
                });
            field(ui, "Acuan / standar pengguna", &mut w.profile.name, 190.);
            number(ui, "Massa jenis kg/m³", &mut w.profile.density);
            number(ui, "Stok (m)", &mut w.profile.stock);
            number(ui, "Cadangan %", &mut w.profile.extra);
            if w.source.is_empty() {
                number(ui, "Kustom kg/m (0 = hitung)", &mut w.batch.kg_m);
            }
        });
        ui.horizontal_wrapped(|ui| {
            if ui.button(crate::locale::tr("Simpan profil proyek")).clicked() {
                save = 1;
            }
            if ui.button(crate::locale::tr("Simpan profil global")).clicked() {
                save = 2;
            }
        });
        if save > 0 {
            ensure!(
                !w.profile.name.trim().is_empty()
                    && w.profile.density > 0.
                    && w.profile.stock > 0.
                    && w.profile.extra <= 100.,
                "Periksa profil"
            );
            let mut p = self.p.clone();
            let list = if save == 1 {
                &mut p.profiles
            } else {
                &mut lib.profiles
            };
            list.retain(|a| a.name != w.profile.name);
            list.push(w.profile.clone());
            if save == 1 {
                self.commit(p, "Profil proyek disimpan")?;
            } else {
                write_global(&lib)?;
                self.msg("Profil global disimpan");
            }
            return Ok(());
        }
        choose(
            ui,
            &self.p,
            "kg",
            &mut w.search,
            &mut w.analysis,
            &mut w.price,
        );
        let bars = if w.source.is_empty() {
            if w.segments.trim().is_empty() {
                hint(
                    ui,
                    "Masukkan panjang potong atau pilih set tulangan dari Revit.",
                );
                return Ok(());
            }
            let mut b = w.batch.clone();
            b.profile = w.profile.clone();
            b.key.clear();
            b.element.clear();
            b.stale = false;
            b.segments = w.segments.split(';').map(num).collect::<Result<Vec<_>>>()?;
            b.check()?;
            vec![b]
        } else {
            let s = self.snap.as_ref().context("Hubungkan kembali model")?;
            s.check(&self.p)?;
            ensure!(!s.stale, "Baca ulang model");
            let r = s
                .rows
                .iter()
                .find(|r| r.key == w.source)
                .context("Elemen tidak ditemukan")?;
            Batch::from_row(r, &w.profile)?
        };
        let stats = steel::stock(bars.iter())?;
        for a in &stats {
            card(ui, |ui| {
                title(
                    ui,
                    &format!(
                        "Ø {} mm   ·   {} potong   ·   {} kg bersih",
                        fmt(a.diameter),
                        a.pieces,
                        fmt(a.length * a.unit)
                    ),
                );
                ui.label(format!("{} m   ×   {} kg/m    |    {} batang untuk potong    |    Sisa {} m    |    Pesan {} batang",fmt(a.length),fmt(a.unit),a.bars,fmt(a.offcut()),a.order));
                hint(
                    ui,
                    "Stok dikelompokkan per diameter dan profil. Cadangan hanya memengaruhi pembelian. Periksa sisa potong dan toleransi sebelum pemesanan.",
                );
            });
        }
        if btn(
            ui,
            if w.index.is_some() {
                "Tinjau revisi BBS"
            } else {
                "Tinjau dan masukkan ke RAB"
            },
        ) {
            let mut p = self.p.clone();
            if !w.source.is_empty() {
                self.snap.as_ref().unwrap().sync(&mut p)?;
            }
            steel::assign(&mut p, w.index, bars, &w.name, &w.analysis, w.price)?;
            if self.review_changes(&p, "Pembesian • berat netto") {
                self.commit(p, "BBS dan RAB disimpan")?;
                *w = State::default();
            }
        }
        Ok(())
    }
}
