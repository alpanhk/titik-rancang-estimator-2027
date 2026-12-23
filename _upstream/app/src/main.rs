#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use anyhow::{Context as _, Result, bail, ensure};
use eframe::egui::{self as e, Color32 as C, RichText as T, Ui};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::mpsc,
    time::{Duration, Instant},
};
use tr_estimator::{bridge::*, engine::*, *};
mod edit;
mod files;
mod schedule;
mod workshop;
mod monitor;
mod studio;
mod grid;
mod lock;
mod locale;

const EN:[&str;13]=["Overview","Project","Estimate","Revit model","Unit prices","Rate analysis","Schedule","Resources","Print center","History","Rate mapping","Reinforcement","5D control"];
fn surface(dark:bool)->C{if dark{C::from_rgb(32,48,58)}else{C::WHITE}}
fn accent(ui:&Ui)->C{if ui.visuals().dark_mode{TEAL}else{GREEN}}

mod readiness;
use edit::*;
const INK: C = C::from_rgb(20, 49, 62);
const GREEN: C = C::from_rgb(0, 106, 91);
const TEAL: C = C::from_rgb(103, 225, 196);
const GRAY: C = C::from_rgb(85, 108, 119);
const WARN: C = C::from_rgb(205, 100, 45);
const BG: C = C::from_rgb(243, 247, 248);
const PAGES: [&str; 13] = [
    "Ringkasan",
    "Data proyek",
    "RAB & volume",
    "Model Revit",
    "Harga dasar",
    "Analisis harga",
    "Jadwal & progres",
    "Kebutuhan",
    "Dokumen",
    "Riwayat",
    "Pemetaan AHSP",
    "Pembesian",
    "Kontrol 5D",
];
fn title(ui: &mut Ui, s: impl Into<String>) {
    ui.label(T::new(s).size(20.).strong().color(ui.visuals().text_color()));
}
fn hint(ui: &mut Ui, s: impl Into<String>) {
    ui.label(T::new(s).size(13.).color(if ui.visuals().dark_mode{C::LIGHT_GRAY}else{GRAY}));
}
fn btn(ui: &mut Ui, s: impl Into<String>) -> bool {
    ui.add(
        e::Button::new(T::new(s).color(C::WHITE).strong())
            .fill(GREEN)
            .min_size(e::vec2(0., 32.)),
    )
    .clicked()
}
fn card(ui: &mut Ui, f: impl FnOnce(&mut Ui)) {
    e::Frame::new()
        .fill(surface(ui.visuals().dark_mode))
        .inner_margin(15)
        .corner_radius(8)
        .stroke(e::Stroke::new(1_f32, C::from_rgb(218, 228, 230)))
        .show(ui, |ui| {
            ui.set_min_width(ui.available_width());
            f(ui);
        });
}
fn confirm(text: &str) -> bool {
    rfd::MessageDialog::new()
        .set_title("Titik Rancang Estimator")
        .set_description(text)
        .set_buttons(rfd::MessageButtons::YesNo)
        .show()
        == rfd::MessageDialogResult::Yes
}
fn local() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
        .join("TitikRancang/Estimator")
}
fn seed() -> PathBuf {
    std::env::current_exe()
        .unwrap()
        .parent()
        .unwrap()
        .join("data")
}
fn open_doc(path: &Path) {
    let _ = std::process::Command::new("explorer.exe").arg(path).spawn();
}
enum Work {
    Loaded(Project, bool),
    Written(PathBuf),
}
struct App {
    sheet:Option<grid::Sheet>,
    tools:studio::Tools,
    audit:readiness::Audit,
    monitor:monitor::Monitor,
    ws: workshop::State,
    p: Project,
    path: Option<PathBuf>,
    tab: usize,
    search: String,
    status: String,
    error: bool,
    total: f64,
    issues: Vec<String>,
    direct: f64,
    prices: Vec<f64>,
    lines: Vec<Vec<String>>,
    by_type: bool,
    selected: usize,
    form: Option<Form>,
    busy: Option<mpsc::Receiver<Result<Work>>>,
    preview: Option<files::Merge>,
    rev_file: Option<PathBuf>,
    snap: Option<Snapshot>,
    seen: String,
    checked: Instant,
    auto: bool,
    method: String,
    picks: HashSet<usize>,
    weeks: String,
    b_index: usize,
    history: Vec<(u64, String, String)>,
    unsaved: bool,
}
fn configure(ctx: &e::Context) {
    let mut f = e::FontDefinitions::default();
    if let Ok(b) = fs::read("C:/Windows/Fonts/segoeui.ttf") {
        f.font_data
            .insert("Segoe".into(), e::FontData::from_owned(b).into());
        f.families
            .get_mut(&e::FontFamily::Proportional)
            .unwrap()
            .insert(0, "Segoe".into());
        ctx.set_fonts(f);
    }
    ctx.set_visuals(e::Visuals::light());
    ctx.style_mut(|s| {
        s.spacing.item_spacing = e::vec2(9., 8.);
        s.spacing.button_padding = e::vec2(11., 6.);
        s.spacing.interact_size.y = 30.;
        s.visuals.override_text_color = Some(INK);
        s.visuals.selection.bg_fill = C::from_rgb(176, 231, 218);
        s.visuals.selection.stroke.color = INK;
        s.visuals.widgets.inactive.bg_fill = C::from_rgb(226, 236, 239);
        s.visuals.widgets.inactive.weak_bg_fill = C::from_rgb(226, 236, 239);
        s.visuals.widgets.inactive.bg_stroke = e::Stroke::new(1_f32, C::from_rgb(200, 216, 222));
        for key in [e::TextStyle::Body, e::TextStyle::Button] {
            s.text_styles.insert(key, e::FontId::proportional(15.));
        }
    });
}
impl App {
    fn new(ctx: &e::Context) -> Self {
        configure(ctx);
        let _ = fs::create_dir_all(local());
        let args: Vec<_> = std::env::args_os().collect();
        let rv = args
            .get(1)
            .filter(|a| *a == "--revit")
            .and_then(|_| args.get(2))
            .map(PathBuf::from);
        let requested_page = args.get(1).filter(|a| *a == "--page")
            .and_then(|_| args.get(2)).and_then(|v| v.to_str())
            .and_then(|v| v.parse::<usize>().ok()).filter(|n| *n < PAGES.len());
        let last = if requested_page.is_some() {
            args.get(3).map(PathBuf::from)
        } else if rv.is_none() {
            args.get(1).map(PathBuf::from)
        } else {
            None
        }
        .or_else(|| {
            if requested_page.is_some() { return None; }
            fs::read_to_string(local().join("last.txt"))
                .ok()
                .map(PathBuf::from)
        });
        let path = last.filter(|p| p.is_file() && p.extension().is_some_and(|s| s == "tre3"));
        let mut status = "Proyek simulasi  •  Buka proyek Anda atau buat proyek baru".to_string();
        let mut file = None;
        let mut p = if rv.is_some() {
            Project {
                name: "Estimasi dari Revit".into(),
                code: "TR-01".into(),
                date: today(),
                profile: "Konsultan".into(),
                ..Default::default()
            }
        } else {
            demo()
        };
        if let Some(path) = path {
            match read(&path, None) {
                Ok(v) => {
                    p = v;
                    file = Some(path);
                    status = "Proyek dibuka".into()
                }
                Err(e) => status = format!("Gagal membuka proyek: {e}. Data asli tidak diubah."),
            }
        }
        let mut a = Self {
            sheet:None,
            tools:Default::default(),
            audit:Default::default(),monitor:Default::default(),ws: Default::default(),
            p,
            path: file,
            tab: requested_page.unwrap_or(if rv.is_some() { 3 } else { 0 }),
            search: String::new(),
            status,
            error: false,
            total: 0.,
            issues: vec![],
            direct: 0.,
            prices: vec![],
            lines: vec![],
            by_type: false,
            selected: 0,
            form: None,
            busy: None,
            preview: None,
            rev_file: rv,
            snap: None,
            seen: String::new(),
            checked: Instant::now() - Duration::from_secs(5),
            auto: true,
            method: "area".into(),
            picks: HashSet::new(),
            weeks: "12".into(),
            b_index: 0,
            history: vec![],
            unsaved: false,
        };
        if let Ok(buf)=fs::read(local().join("display.json")){
         if let Ok((dark,en))=serde_json::from_slice::<(bool,bool)>(&buf){a.tools.dark=dark;a.tools.english=en;if dark{ctx.set_visuals(e::Visuals::dark());}}
        }
        a.refresh();
        a
    }
    fn refresh(&mut self) {
        self.direct = self.p.direct();
        self.total = self.p.total();
        self.issues = self.p.inspect();
        if !self.p.model.is_empty()
            && self.snap.as_ref().is_none_or(|s| {
                s.check(&self.p).is_err() || self.p.last_sync != s.timestamp || s.stale
            })
        {
            self.issues
                .push("Model Revit belum terhubung atau perlu dibaca ulang".into());
        }
        let indeks_harga = PriceIndex::new(&self.p);
        self.prices = self.p.items.iter().map(|i| indeks_harga.hsp(i)).collect();
        self.b_index = self.p.baselines.len().saturating_sub(1);
        self.selected = self.selected.min(self.p.items.len().saturating_sub(1));
        self.history = self
            .path
            .as_ref()
            .and_then(|p| history(p).ok())
            .unwrap_or_default();
        self.rows();
    }
    fn rows(&mut self) {
        self.lines = match self.tab {
            2 => self
                .p
                .items
                .iter()
                .enumerate()
                .map(|(k, i)| {
                    vec![
                        i.code.clone(),
                        i.name.clone(),
                        i.unit.clone(),
                        fmt(i.qty()),
                        rp(self.prices[k]),
                        rp(self.prices[k] * i.qty()),
                        if i.override_qty.is_some() {
                            "Pengganti"
                        } else if i.readings.is_empty() {
                            "Manual"
                        } else if i.details.is_empty() {
                            "Revit"
                        } else {
                            "Gabungan"
                        }
                        .into(),
                        i.group.clone(),
                        i.location.clone(),
                        i.analysis.clone(),
                    ]
                })
                .collect(),
            4 => self
                .p
                .resources
                .iter()
                .map(|r| {
                    vec![
                        r.code.clone(),
                        r.name.clone(),
                        r.kind.clone(),
                        r.unit.clone(),
                        rp(r.price),
                        r.source.clone(),
                    ]
                })
                .collect(),
            5 => self
                .p
                .analyses
                .iter()
                .map(|a| {
                    vec![
                        a.code.clone(),
                        a.name.clone(),
                        a.unit.clone(),
                        rp(self.p.analysis_price(a)),
                        a.components.len().to_string(),
                        a.group.clone(),
                        a.source.clone(),
                    ]
                })
                .collect(),
            7 => {
                let mut totals = HashMap::<&str, f64>::new();
                for i in &self.p.items {
                    if let Some(a) = self.p.analyses.iter().find(|a| a.code == i.analysis) {
                        for c in &a.components {
                            *totals.entry(&c.code).or_default() +=
                                i.qty() * c.coef / if c.divisor > 0. { c.divisor } else { 1. };
                        }
                    }
                }
                self.p
                    .resources
                    .iter()
                    .filter_map(|r| {
                        totals.get(r.code.as_str()).map(|qty| {
                            vec![
                                r.code.clone(),
                                r.name.clone(),
                                r.kind.clone(),
                                r.unit.clone(),
                                fmt(*qty),
                                rp(r.price),
                                rp(r.price * qty),
                            ]
                        })
                    })
                    .collect()
            }
            _ => vec![],
        };
    }
    fn goto(&mut self, t: usize) {
        self.tab = t;
        self.search.clear();
        self.rows();
    }
    fn msg(&mut self, s: impl Into<String>) {
        self.status = s.into();
        self.error = false;
    }
    fn fail(&mut self, s: impl std::fmt::Display) {
        self.status = s.to_string();
        self.error = true;
    }
    fn commit(&mut self, mut p: Project, note: &str) -> Result<()> {
        self.rate_guard(&p)?;
        p.approved = false;
        p.revision = self.p.revision;
        if let Some(path) = &self.path {
            save(path, &mut p, note, false)?;
        } else {
            p.revision += 1;
            self.unsaved = true;
        }
        self.tools.redo.clear();
        self.tools.undo.push(std::mem::replace(&mut self.p,p));
        if self.tools.undo.len()>10{self.tools.undo.remove(0);}
        self.refresh();
        self.msg(note);
        Ok(())
    }
    fn safe(&self) -> bool {
        !self.unsaved || confirm(crate::locale::tr("Proyek ini belum disimpan. Tinggalkan perubahan dan lanjutkan?"))
    }
    fn replace(&mut self, p: Project, path: Option<PathBuf>) {
        self.tools.pages.clear();self.tools.undo.clear();self.tools.redo.clear();self.tools.paste.clear();self.tools.group.clear();self.monitor=Default::default();self.ws = Default::default();
        self.p = p;
        self.path = path;
        self.unsaved = self.path.is_none();
        self.selected = 0;
        self.picks.clear();
        self.seen.clear();
        self.tab = 0;
        self.search.clear();
        self.refresh();
        self.remember();
        self.msg("Proyek dimuat. Periksa data dan catatan sumber.");
    }
    fn remember(&self) {
        if let Some(path) = &self.path {
            let _ = fs::write(local().join("last.txt"), path.to_string_lossy().as_bytes());
        }
    }
    fn save_as(&mut self) -> Result<()> {
        if let Some(path) = rfd::FileDialog::new()
            .set_file_name(format!("{}-R{}.tre3", self.p.code, self.p.revision))
            .add_filter("Proyek Titik Rancang", &["tre3"])
            .save_file()
        {
            save(&path, &mut self.p, "Simpan salinan proyek", true)?;
            self.path = Some(path);
            self.remember();
            self.unsaved = false;
            self.refresh();
            self.msg("Tersimpan. Perubahan berikutnya otomatis menjadi revisi baru.");
        }
        Ok(())
    }
    fn sidebar(&mut self, ctx: &e::Context) {
        e::SidePanel::left("nav")
            .exact_width(205.)
            .resizable(false)
            .frame(e::Frame::new().fill(INK).inner_margin(14))
            .show(ctx, |ui| {
                ui.add_space(12.);
                ui.horizontal(|ui| {
                    let (r, _) = ui.allocate_exact_size(e::vec2(31., 32.), e::Sense::hover());
                    let o = r.min;
                    for (j, h) in [16., 26., 32.].iter().enumerate() {
                        ui.painter().rect_filled(
                            e::Rect::from_min_size(
                                o + e::vec2(j as f32 * 10., 32. - *h),
                                e::vec2(7., *h),
                            ),
                            1.,
                            if j == 2 { TEAL } else { C::WHITE },
                        );
                    }
                    ui.vertical(|ui| {
                        ui.label(T::new("TITIK RANCANG").strong().color(C::WHITE).size(16.));
                        ui.label(T::new("5D    /    04").size(11.).color(TEAL));
                    });
                });
                ui.add_space(17.);
                for (k, name) in (if self.tools.english{EN}else{PAGES}).iter().enumerate() {
                    if [0, 2, 6, 10].contains(&k) {
                        ui.add_space(8.);
                        ui.label(
                            T::new(crate::locale::tr(match k {
                                0 => "PROYEK",
                                2 => "ESTIMASI",
                                10 => "PENGUKURAN",
                                _ => "PELAKSANAAN",
                            }))
                            .size(11.)
                            .color(C::from_rgb(165, 193, 202)),
                        );
                    }
                    let active = self.tab == k;
                    let (r, response) =
                        ui.allocate_exact_size(e::vec2(177., 28.), e::Sense::click());
                    if active || response.hovered() {
                        ui.painter().rect_filled(
                            r,
                            5.,
                            if active {
                                GREEN
                            } else {
                                C::from_rgb(32, 72, 86)
                            },
                        );
                    }
                    for (x, t, f, col) in [
                        (10., format!("{:02}", k + 1), 12., TEAL),
                        (37., name.to_string(), 15., C::WHITE),
                    ] {
                        ui.painter().text(
                            e::pos2(r.left() + x, r.center().y),
                            e::Align2::LEFT_CENTER,
                            t,
                            e::FontId::proportional(f),
                            col,
                        );
                    }
                    if response
                        .on_hover_cursor(e::CursorIcon::PointingHand)
                        .clicked()
                    {
                        self.goto(k);
                    }
                }
                ui.with_layout(e::Layout::bottom_up(e::Align::Min), |ui| {
                    ui.label(
                        T::new("Lokal    /    SQLite    /    v4.0.0")
                            .size(12.)
                            .color(TEAL),
                    );
                });
            });
    }
    fn toolbar(&mut self, ctx: &e::Context) {
        e::TopBottomPanel::top("tools")
            .frame(e::Frame::new().fill(surface(self.tools.dark)).inner_margin(13))
            .show(ctx, |ui| {
                ui.horizontal_wrapped(|ui| {
                    if ui.button(crate::locale::tr("Baru")).clicked() && self.safe() {
                        self.form = Some(Form::project(
                            &Project {
                                profile: "Konsultan".into(),
                                date: today(),
                                code: "TR-001".into(),
                                ..Default::default()
                            },
                            true,
                        ));
                    }
                    if ui.button(crate::locale::tr("Buka")).clicked() && self.safe() {
                        if let Some(f) = rfd::FileDialog::new()
                            .add_filter("Proyek Estimator", &["tre3"])
                            .pick_file()
                        {
                            match read(&f, None) {
                                Ok(p) => self.replace(p, Some(f)),
                                Err(e) => self.fail(e),
                            }
                        }
                    }
                    if ui
                        .button(if self.path.is_some() {
                            crate::locale::tr("Simpan sebagai")
                        } else {
                            crate::locale::tr("Simpan proyek")
                        })
                        .clicked()
                    {
                        if let Err(err) = self.save_as() {
                            self.fail(err);
                        }
                    }
                    ui.separator();
                    if ui
                        .button(crate::locale::tr("Impor Excel"))
                        .on_hover_text(crate::locale::tr("Buka sebagai proyek baru"))
                        .clicked()
                        && self.safe()
                    {
                        self.pick_import(false);
                    }
                    if ui.button(crate::locale::tr("Perbarui harga & AHSP")).clicked() {
                        self.pick_import(true);
                    }
                    if ui.add_enabled(!self.tools.undo.is_empty(),e::Button::new(if self.tools.english{"Undo"}else{"Urungkan"})).clicked(){self.history_move(true);}
                    if ui.add_enabled(!self.tools.redo.is_empty(),e::Button::new(if self.tools.english{"Redo"}else{"Ulangi"})).clicked(){self.history_move(false);}
                    if ui.button(if self.tools.english{"ID"}else{"EN"}).on_hover_text("Bahasa antarmuka / Interface language").clicked(){self.tools.english=!self.tools.english;}
                    if ui.button(if self.tools.dark{crate::locale::tr("Terang")}else{crate::locale::tr("Gelap")}).clicked(){self.tools.dark=!self.tools.dark;if self.tools.dark{ctx.set_visuals(e::Visuals::dark());}else{configure(ctx);}}
                    if btn(ui, crate::locale::tr("Ekspor Excel")) {
                        self.write_file(0);
                    }
                });
            });
        e::TopBottomPanel::bottom("status")
            .frame(e::Frame::new().fill(surface(self.tools.dark)).inner_margin(9))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label(
                        T::new(if self.path.is_some() {
                            crate::locale::tr("Tersimpan")
                        } else if self.unsaved {
                            crate::locale::tr("Belum disimpan")
                        } else {
                            locale::tr("Sesi lokal")
                        })
                        .strong()
                        .color(if self.unsaved { WARN } else { GREEN }),
                    )
                    .on_hover_text(
                        self.path
                            .as_ref()
                            .map(|p| p.display().to_string())
                            .unwrap_or_default(),
                    );
                    ui.separator();
                    ui.add(
                        e::Label::new(T::new(locale::tr(&self.status)).color(if self.error {
                            WARN
                        } else {
                            INK
                        }))
                        .truncate(),
                    )
                    .on_hover_text(&self.status);
                });
            });
    }
    fn home(&mut self, ui: &mut Ui) {
        let p = &self.p;
        ui.columns(3, |cols| {
            for (k, (head, val, sub)) in [
                (
                    "NILAI RAB",
                    rp(self.total),
                    format!("{} {}", p.items.len(),locale::tr("pekerjaan")),
                ),
                (
                    "BIAYA LANGSUNG",
                    rp(self.direct),
                    format!("{} {}", p.analyses.len(),locale::tr("analisis harga")),
                ),
                (
                    "PERLU TINJAU",
                    self.issues.len().to_string(),
                    format!("{} {}", p.warnings.len(),locale::tr("catatan impor")),
                ),
            ]
            .into_iter()
            .enumerate()
            {
                card(&mut cols[k], |ui| {
                    hint(ui, locale::tr(head));
                    ui.label(
                        T::new(val)
                            .size(if ui.available_width() < 260. {
                                18.
                            } else {
                                23.
                            })
                            .strong()
                            .color(if k == 2 && !self.issues.is_empty() {
                                WARN
                            } else {
                                accent(ui)
                            }),
                    );
                    hint(ui, sub);
                });
            }
        });
        ui.add_space(7.);
        ui.horizontal_wrapped(|ui| {
            if btn(ui, crate::locale::tr("+ Tambah pekerjaan")) {
                self.form = Some(Form::item(&self.p, None));
            }
            if btn(ui,crate::locale::tr("Kontrol 5D")){self.goto(12);}
            if ui.button(crate::locale::tr("Susun jadwal")).clicked() {
                self.goto(6);
            }
            if ui.button(crate::locale::tr("Tinjau dokumen")).clicked() {
                self.goto(8);
            }
            if seed().join("margorejo.tre3").exists()
                && ui.button(crate::locale::tr("Buka contoh Margorejo")).clicked()
                && self.safe()
            {
                self.load_path(seed().join("margorejo.tre3"), false);
            }
            if seed().join("ck.tre3").exists() && ui.button(crate::locale::tr("Pustaka CK 2026")).clicked() {
                self.load_path(seed().join("ck.tre3"), true);
            }
        });
        if let Some((w,c))=self.p.control.cash.iter().rev().find(|(_,c)|c.received.is_some()&&c.spent.is_some()){
        card(ui,|ui|{ui.horizontal_wrapped(|ui|{ui.strong(format!("Kas aktual   /   M{w}"));ui.label(format!("Masuk {}    Keluar {}    Neto {}",rp(c.received.unwrap()),rp(c.spent.unwrap()),rp(c.received.unwrap()-c.spent.unwrap())));});});}
        ui.add_space(4.);
        ui.columns(2, |cols| {
            card(&mut cols[0], |ui| {
                title(ui, crate::locale::tr("Biaya per kelompok"));
                let mut group = std::collections::BTreeMap::new();
                for (i, h) in self.p.items.iter().zip(&self.prices) {
                    *group.entry(i.group.as_str()).or_insert(0.) += h * i.qty();
                }
                let mut list = group.into_iter().collect::<Vec<_>>();
                list.sort_by(|a, b| b.1.total_cmp(&a.1));
                let max = list.first().map_or(1., |v| v.1.max(1.));
                if list.is_empty() {
                    hint(
                        ui,
                        crate::locale::tr("Tambahkan item manual atau petakan elemen Revit ke pekerjaan."),
                    );
                }
                for (k, v) in list.iter().take(8) {
                    ui.add_space(3.);
                    ui.horizontal(|ui| {
                        ui.add_sized(
                            [ui.available_width() * 0.50, 19.],
                            e::Label::new(if k.is_empty() { "Umum" } else { k }).truncate(),
                        )
                        .on_hover_text(*k);
                        ui.with_layout(e::Layout::right_to_left(e::Align::Center), |ui| {
                            ui.label(T::new(rp(*v)).strong());
                        });
                    });
                    ui.add(
                        e::ProgressBar::new((v / max) as f32)
                            .fill(GREEN)
                            .desired_height(6.),
                    );
                }
            });
            card(&mut cols[1], |ui| {
                title(ui, crate::locale::tr("Progres kumulatif"));
                if let Some(b) = self.p.baselines.last() {
                    schedule::chart(ui, b);
                } else {
                    hint(
                        ui,
                        crate::locale::tr("Alokasikan volume dan simpan rencana awal untuk menampilkan Kurva S."),
                    );
                }
                ui.separator();
                title(ui, crate::locale::tr("Pemeriksaan"));
                if self.issues.is_empty() {
                    hint(
                        ui,
                        "Tidak ada konflik dasar. Verifikasi sumber dan lingkup sebelum terbit.",
                    );
                }
                for t in self.issues.iter().take(4) {
                    ui.colored_label(WARN, t);
                }
                if ui.button(crate::locale::tr("Lihat semua catatan")).clicked() {
                    self.goto(8);
                }
            });
        });
    }
    fn table(&mut self, ui: &mut Ui) {
        let tab = self.tab;
        if self.p.rates_locked{hint(ui,if self.tools.english{"Rates locked • see Project"}else{"Harga terkunci • buka Data proyek untuk mengubahnya"});}
        ui.horizontal_wrapped(|ui| {
            ui.add(
                e::TextEdit::singleline(&mut self.search)
                    .desired_width(220.)
                    .hint_text(crate::locale::tr("Cari kode, uraian, kelompok…")),
            );
            if tab != 7
                && btn(
                    ui,
                    match tab {
                        2 => crate::locale::tr("+ Pekerjaan"),
                        4 => crate::locale::tr("+ Harga"),
                        _ => crate::locale::tr("+ Analisis"),
                    },
                )
            {
                self.form = Some(Form::row(&self.p, tab, None));
            }
            if (tab==2||tab==4)&&btn(ui,if self.tools.english{"Edit cells"}else{"Edit per sel"}){self.sheet=Some(grid::Sheet::new(&self.p,tab==4));}
            if tab==2{
            e::ComboBox::from_id_salt("grp").selected_text(if self.tools.group.is_empty(){"Semua kelompok"}else{&self.tools.group}).show_ui(ui,|ui|{
            ui.selectable_value(&mut self.tools.group,String::new(),crate::locale::tr("Semua kelompok"));
            for g in self.p.items.iter().map(|i|&i.group).collect::<std::collections::BTreeSet<_>>(){ui.selectable_value(&mut self.tools.group,g.clone(),g);}});
            }
            if tab == 2 && ui.button(crate::locale::tr("Tambah dari Revit")).clicked() {
                self.goto(3);
            }
            if tab == 4 && ui.button(crate::locale::tr("Impor pembaruan")).clicked() {
                self.pick_import(true);
            }
            hint(ui, format!("{} baris", self.lines.len()));
        });
        if self.tab != tab {
            return;
        }
        if tab==2{self.paste_rows(ui);}
        let columns: &[(&str, f32)] = match tab {
            2 => &[
                ("WBS", 81.),
                ("Uraian pekerjaan", 252.),
                ("Sat.", 57.),
                ("Volume", 92.),
                ("HSP", 132.),
                ("Jumlah", 153.),
                ("Asal", 98.),
                ("Kelompok", 195.),
                ("Lokasi", 160.),
                ("AHSP", 125.),
            ],
            4 => &[
                ("Kode", 134.),
                ("Sumber daya", 290.),
                ("Jenis", 94.),
                ("Sat.", 65.),
                ("Harga dasar", 143.),
                ("Acuan", 300.),
            ],
            5 => &[
                ("Kode", 140.),
                ("Analisis pekerjaan", 325.),
                ("Sat.", 65.),
                ("Harga satuan", 141.),
                ("Komponen", 90.),
                ("Kelompok", 160.),
                ("Acuan", 260.),
            ],
            _ => &[
                ("Kode", 116.),
                ("Sumber daya", 255.),
                ("Jenis", 88.),
                ("Sat.", 62.),
                ("Kebutuhan", 105.),
                ("Harga", 117.),
                ("Biaya", 140.),
            ],
        };
        if tab == 7 {
            hint(
                ui,
                crate::locale::tr("Berdasarkan koefisien × volume pekerjaan. Harga borongan tanpa rincian tidak diuraikan."),
            );
        } else {
            hint(
                ui,
                "Klik baris untuk membuka rincian. Geser tabel ke kanan untuk melihat kolom lanjutan.",
            );
        }
        let q = self.search.to_lowercase();
        let list: Vec<_> = self
            .lines
            .iter()
            .enumerate()
            .filter(|(_,r)|tab!=2||self.tools.group.is_empty()||r[7]==self.tools.group)
            .filter(|(_, r)| q.is_empty() || r.iter().any(|s| s.to_lowercase().contains(&q)))
            .collect();
        if list.is_empty() {
            hint(ui, crate::locale::tr("Tidak ada data yang sesuai."));
            return;
        }
        let mut chosen = None;
        let ht = ui.available_height().max(255.);
        e::ScrollArea::horizontal()
            .id_salt(("table", tab))
            .show(ui, |ui| {
                let width = columns.iter().map(|v| v.1).sum::<f32>() + 9. * columns.len() as f32;
                ui.set_min_width(width);
                ui.spacing_mut().item_spacing.y = 0.;
                ui.horizontal(|ui| {
                    for (name, w) in columns {
                        ui.add_sized(
                            [*w, 35.],
                            e::Label::new(T::new(if self.tools.english&&*name=="Jumlah"{"Amount"}else{locale::tr(*name)}).strong().color(accent(ui))).truncate(),
                        );
                    }
                });
                e::ScrollArea::vertical()
                    .id_salt((tab, &q))
                    .max_height(ht - 65.)
                    .show_rows(ui, 36., list.len(), |ui, range| {
                        for k in range {
                            let (index, row) = list[k];
                            let (r, res) =
                                ui.allocate_exact_size(e::vec2(width, 36.), e::Sense::click());
                            let hover = res.hovered();
                            ui.painter().rect_filled(
                                r,
                                0.,
                                if hover {
                                    if self.tools.dark{GREEN}else{C::from_rgb(216, 240, 236)}
                                } else if k % 2 == 0 {
                                    surface(self.tools.dark)
                                } else {
                                    if self.tools.dark{INK}else{BG}
                                },
                            );
                            if res.clicked() {
                                chosen = Some(index);
                            }
                            let mut x = r.left();
                            for (s, (_, w)) in row.iter().zip(columns) {
                                let align = s.starts_with("Rp ") || s.parse::<f64>().is_ok();
                                let rect =
                                    e::Rect::from_min_size(e::pos2(x, r.top()), e::vec2(*w, 36.));
                                ui.painter()
                                    .with_clip_rect(rect.intersect(ui.clip_rect()))
                                    .text(
                                        e::pos2(
                                            if align { x + w - 5. } else { x + 5. },
                                            r.center().y,
                                        ),
                                        if align {
                                            e::Align2::RIGHT_CENTER
                                        } else {
                                            e::Align2::LEFT_CENTER
                                        },
                                        s,
                                        e::FontId::proportional(14.),
                                        if s.starts_with("Rp ") { accent(ui) } else {ui.visuals().text_color()},
                                    );
                                x += w + 9.;
                            }
                            if hover {
                                res.on_hover_text(row.join("   •   "));
                            }
                        }
                    });
            });
        if let Some(i) = chosen {
            if tab != 7 {
                if tab == 2 {
                    self.selected = i;
                }
                self.form = Some(Form::row(&self.p, tab, Some(i)));
            }
        }
    }
    fn page(&mut self, ui: &mut Ui) {
        ui.horizontal(|ui| {
            ui.label(T::new(if self.tools.english{EN[self.tab]}else{PAGES[self.tab]}).strong().size(25.));
            ui.separator();
            ui.add(
                e::Label::new(
                    T::new(format!(
                        "{}   /   {}   /   R{}",
                        self.p.code, self.p.name, self.p.revision
                    ))
                    .color(if ui.visuals().dark_mode{C::LIGHT_GRAY}else{GRAY}),
                )
                .truncate(),
            );
        });
        ui.add_space(5.);
        if [2, 4, 5, 7].contains(&self.tab) {
            self.table(ui);
            return;
        }
        e::ScrollArea::vertical().id_salt(("page",self.tab)).auto_shrink([false,false]).show(ui,|ui|{ui.set_min_width(ui.available_width().max(580.));match self.tab{
 0=> self.home(ui),
 1=>{self.price_panel(ui);card(ui,|ui|{title(ui,&self.p.name);for (k,v) in [("Alamat",&self.p.address),("Pemilik",&self.p.owner),("Konsultan",&self.p.consultant),("Kontraktor",&self.p.contractor),("Pemeriksa",&self.p.reviewer),("Periode harga",&self.p.period),("Profil",&self.p.profile),("Catatan",&self.p.notes)]{ui.horizontal(|ui|{ui.add_sized([140.,25.],e::Label::new(T::new(crate::locale::tr(k)).color(if ui.visuals().dark_mode{C::LIGHT_GRAY}else{GRAY})));ui.label(v);});}
 if btn(ui,crate::locale::tr("Ubah identitas & biaya")){self.form=Some(Form::project(&self.p,false));}});
 card(ui,|ui|{title(ui,crate::locale::tr("Rekap anggaran"));let p=&self.p;let sub=self.direct*(1.+(p.overhead+p.profit)/100.)+p.smkk;let excl=p.ppn_excluded();let dasar=sub-excl;let mut baris=vec![("Biaya langsung",self.direct),("Biaya umum",self.direct*p.overhead/100.),("Keuntungan",self.direct*p.profit/100.),("SMKK",p.smkk)];if excl>0.{baris.push(("Pengecualian PPN",-excl));}baris.push(("Pajak",dasar*p.tax/100.));baris.push(("Pembulatan",self.total-(sub+dasar*p.tax/100.)));baris.push(("Total",self.total));for(n,v)in baris{ui.horizontal(|ui|{ui.add_sized([165.,20.],e::Label::new(crate::locale::tr(n)));ui.strong(rp(v));});}});}
 12=>self.monitor(ui),10|11=>self.workshop(ui),3=>self.revit(ui),6=>self.planning(ui),8=>self.documents(ui),
 9=>{hint(ui,crate::locale::tr("Pemulihan membuat revisi baru. Berkas lama tetap tersimpan. Gunakan Simpan sebagai untuk cadangan terpisah."));let mut restore=None;
 for(v,d,n)in &self.history{ui.horizontal(|ui|{if ui.button(format!("Buka R{v}")).clicked(){restore=Some(*v);}ui.label(d);ui.label(n);});}
 if self.path.is_none(){hint(ui,crate::locale::tr("Simpan proyek untuk mulai mencatat riwayat."));}
 if let (Some(v),Some(path))=(restore,&self.path){if confirm(crate::locale::tr("Pulihkan isi revisi terpilih sebagai revisi baru?")){if let Err(e)=read(path,Some(v)).and_then(|p|self.commit(p,&format!("Pulihkan R{v}"))){self.fail(e);}}}}
 _=>{} }});
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &e::Context, _: &mut eframe::Frame) {
        if ctx.input(|i| i.viewport().close_requested())
            && (self.sheet.is_some() || (self.unsaved && !self.safe()) || self.busy.is_some())
        {
            ctx.send_viewport_cmd(e::ViewportCommand::CancelClose);
        }
        locale::set_english(self.tools.english);
        let pref=(self.tools.dark,self.tools.english);
        self.poll(ctx);
        self.sidebar(ctx);
        self.toolbar(ctx);
        if pref!=(self.tools.dark,self.tools.english){
        let _=fs::write(local().join("display.json"),serde_json::to_vec(&(self.tools.dark,self.tools.english)).unwrap());ctx.request_repaint();
        }
        e::CentralPanel::default()
            .frame(e::Frame::new().inner_margin(19).fill(if self.tools.dark{C::from_rgb(18,30,38)}else{BG}))
            .show(ctx, |ui| {
                self.page(ui);
            });
        if self.busy.is_some() {
            e::Modal::new("wait".into()).show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.spinner();
                    ui.label(crate::locale::tr("Memproses data lokal…"));
                });
            });
        }
        if self.sheet.is_some(){self.show_sheet(ctx);}
        if self.form.is_some() {
            self.edit(ctx);
        }
        if self.preview.is_some() {
            self.merge_ui(ctx);
        }
    }
}
fn main() {
    if let Err(err) = run() {
        let _ = fs::write(local().join("startup.log"), format!("{err:#}"));
        if cfg!(debug_assertions) {
            eprintln!("{err:#}");
        } else if std::env::args_os().len() < 2 {
            rfd::MessageDialog::new()
                .set_title("Estimator")
                .set_description(err.to_string())
                .show();
        }
        std::process::exit(1);
    }
}
fn run() -> Result<()> {
    let args: Vec<_> = std::env::args_os().collect();
    if let Some(mode) = args
        .get(1)
        .and_then(|x| x.to_str())
        .filter(|s| s.starts_with("--") && *s != "--revit" && *s != "--page")
    {
        return files::command(mode, &args);
    }
    let mut opts = eframe::NativeOptions::default();
    opts.viewport = e::ViewportBuilder::default()
        .with_inner_size([1350., 855.])
        .with_min_inner_size([980., 690.]);
    eframe::run_native(
        "Titik Rancang Estimator",
        opts,
        Box::new(|cc| Ok(Box::new(App::new(&cc.egui_ctx)))),
    )
    .map_err(|e| anyhow::anyhow!("{e}"))
}
