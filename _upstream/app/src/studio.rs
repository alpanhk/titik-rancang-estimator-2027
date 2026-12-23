use super::*;
pub use tr_estimator::book::{booklet,PAGES_PRINT,unavailable};
#[derive(Default)]
pub struct Tools {
    pub dark: bool,
    pub english: bool,
    pub a3: bool,
    pub pages: Vec<usize>,
    pub paste: String,
    pub undo: Vec<Project>,
    pub redo: Vec<Project>,
    pub group: String,
}
fn preset(reasons: &[Option<&str>], range: std::ops::Range<usize>) -> Vec<usize> {
    range.filter(|&i| reasons[i].is_none()).collect()
}
#[test]
fn print_availability() -> Result<()> {
    use calamine::{Reader, open_workbook_auto};
    let mut p = demo();
    for empty in [false, true] {
        if empty {
            p.items.clear();
        }
        let path = std::env::temp_dir().join(format!("{}.xlsx", id()));
        export::export(&p, &path)?;
        let names = open_workbook_auto(&path)?.sheet_names();
        fs::remove_file(path)?;
        let reasons: Vec<_> = PAGES_PRINT.iter().map(|n| unavailable(&p, n)).collect();
        assert_eq!(preset(&reasons, 0..6).is_empty(), empty);
        for (i, n) in PAGES_PRINT.iter().enumerate() {
            assert_eq!(
                reasons[i].is_none(),
                names.iter().any(|v| v == n),
                "{n} empty={empty}"
            );
        }
    }
    Ok(())
}
fn import_rows(p: &Project, data: &str) -> Result<Project> {
    let mut next = p.clone();
    let mut seen: HashSet<_> = p
        .items
        .iter()
        .map(|i| i.code.trim().to_uppercase())
        .collect();
    for (j, line) in data.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let c: Vec<_> = line.split('\t').map(str::trim).collect();
        ensure!(
            c.len() == 6 && c[..4].iter().all(|s| !s.is_empty()),
            "Baris {} harus berisi enam kolom",
            j + 1
        );
        ensure!(seen.insert(c[0].to_uppercase()), "WBS {} sudah ada", c[0]);
        let qty = num(c[4])?;
        let price = num(c[5])?;
        ensure!(qty > 0. && price > 0., "Periksa angka baris {}", j + 1);
        next.items.push(Item {
            id: id(),
            code: c[0].into(),
            group: c[1].into(),
            name: c[2].into(),
            unit: c[3].into(),
            details: vec![Detail {
                qty,
                note: "Salinan Excel".into(),
                ..Default::default()
            }],
            price,
            source: "Tempel manual".into(),
            ..Default::default()
        });
    }
    ensure!(next.items.len() > p.items.len(), "Belum ada baris");
    Ok(next)
}
impl App {
    pub fn print_center(&mut self, ui: &mut Ui) {
        card(ui, |ui| {
            title(ui, crate::locale::tr("Pusat cetak • PDF gabungan"));
            hint(
                ui,
                "Memerlukan Microsoft Excel desktop. Gunakan Naik atau Turun untuk mengatur urutan. Arahkan kursor ke lembar nonaktif untuk melihat alasannya. Margin kiri 30 mm. PDF otomatis dibuka untuk pratinjau dan cetak.",
            );
            let reasons: Vec<_> = PAGES_PRINT
                .iter()
                .map(|n| unavailable(&self.p, n))
                .collect();
            let selected = &mut self.tools.pages;
            selected.retain(|&i| reasons[i].is_none());
            ui.horizontal_wrapped(|ui| {
                for (label, range) in [
                    ("Paket estimasi", 0..6),
                    ("Pelaksanaan", 14..27),
                    ("Semua tersedia", 0..reasons.len()),
                ] {
                    let list = preset(&reasons, range);
                    if ui
                        .add_enabled(!list.is_empty(), e::Button::new(locale::tr(label)))
                        .on_disabled_hover_text("Tambahkan pekerjaan terlebih dahulu.")
                        .clicked()
                    {
                        *selected = list;
                    }
                }
                if ui.button(crate::locale::tr("Kosongkan")).clicked() {
                    selected.clear();
                }
                ui.selectable_value(&mut self.tools.a3, false, "A4");
                ui.selectable_value(&mut self.tools.a3, true, "A3");
            });
            e::ScrollArea::vertical()
                .id_salt("print-options")
                .max_height(155.)
                .show(ui, |ui| {
                    let cols = if ui.available_width() < 600. { 2 } else { 4 };
                    e::Grid::new("book-grid").num_columns(cols).show(ui, |ui| {
                        for (j, n) in PAGES_PRINT.iter().enumerate() {
                            let mut yes = selected.contains(&j);
                            if ui
                                .add_enabled(reasons[j].is_none(), e::Checkbox::new(&mut yes, *n))
                                .on_disabled_hover_text(reasons[j].unwrap_or_default())
                                .changed()
                            {
                                if yes {
                                    let at = if selected.is_sorted() {
                                        selected.partition_point(|&v| v < j)
                                    } else {
                                        selected.len()
                                    };
                                    selected.insert(at, j);
                                } else {
                                    selected.retain(|&v| v != j);
                                }
                            }
                            if j % cols == cols - 1 {
                                ui.end_row();
                            }
                        }
                    });
                });
            ui.separator();
            if selected.is_empty() {
                hint(ui, "Pilih minimal satu lembar untuk membuat PDF.");
                return;
            }
            ui.strong(crate::locale::tr("Urutan cetak"));
            e::ScrollArea::vertical()
                .id_salt("print-order")
                .max_height(125.)
                .show(ui, |ui| {
                    let mut action = None;
                    for (i, &j) in selected.iter().enumerate() {
                        ui.horizontal(|ui| {
                            if ui.add_enabled(i > 0, e::Button::new(crate::locale::tr("Naik"))).clicked() {
                                action = Some((i, i - 1));
                            }
                            if ui
                                .add_enabled(i + 1 < selected.len(), e::Button::new(crate::locale::tr("Turun")))
                                .clicked()
                            {
                                action = Some((i, i + 1));
                            }
                            ui.label(format!("{}. {}", i + 1, PAGES_PRINT[j]));
                        });
                    }
                    if let Some((i, j)) = action {
                        selected.swap(i, j);
                    }
                });
            if btn(ui, format!("Buat PDF  •  {} lembar kerja", selected.len())) {
                let pages: Vec<_> = selected.iter().map(|&i| PAGES_PRINT[i]).collect();
                if !self.issues.is_empty()
                    && !confirm(crate::locale::tr("Ada catatan pemeriksaan. Buat PDF untuk ditinjau?"))
                {
                    return;
                }
                if let Some(path) = rfd::FileDialog::new()
                    .add_filter("PDF", &["pdf"])
                    .set_file_name("Buku-5D.pdf")
                    .save_file()
                {
                    let p = self.p.clone();
                    let a3 = self.tools.a3;
                    self.job(move || {
                        booklet(&p, &path, &pages, a3)?;
                        Ok(Work::Written(path))
                    });
                }
            }
        });
    }
    pub fn paste_rows(&mut self, ui: &mut Ui) {
        ui.collapsing("Tempel baris dari Excel",|ui|{
 hint(ui,crate::locale::tr("WBS  /  Kelompok  /  Uraian  /  Satuan  /  Volume  /  Harga langsung. Tanpa judul dan pemisah ribuan. Gunakan koma desimal."));
 ui.add(e::TextEdit::multiline(&mut self.tools.paste).desired_rows(3).desired_width(f32::INFINITY));
 if btn(ui,crate::locale::tr("Tinjau baris baru")){
 match import_rows(&self.p,&self.tools.paste){Err(e)=>self.fail(e),Ok(p)=>{if self.review_changes(&p,"Impor pekerjaan manual"){match self.commit(p,"Tempel Excel"){Ok(_)=>self.tools.paste.clear(),Err(e)=>self.fail(e)}}}}
 }
 });
    }
    pub fn history_move(&mut self, back: bool) {
        let mut a = std::mem::take(&mut self.tools.undo);
        let mut b = std::mem::take(&mut self.tools.redo);
        let (src, dst) = if back {
            (&mut a, &mut b)
        } else {
            (&mut b, &mut a)
        };
        if let Some(p) = src.last() {
            let old = self.p.clone();
            match self.commit(
                p.clone(),
                if back {
                    "Urungkan perubahan"
                } else {
                    "Ulangi perubahan"
                },
            ) {
                Ok(_) => {
                    src.pop();
                    dst.push(old);
                    self.ws = Default::default();
                }
                Err(e) => self.fail(e),
            }
        }
        self.tools.undo = a;
        self.tools.redo = b;
    }
}
#[test]
fn paste_test() {
    let p = demo();
    let row = "99\tPersiapan\tUji\tm²\t2,5\t10000";
    assert_eq!(import_rows(&p, row).unwrap().direct() - p.direct(), 25000.);
    assert!(import_rows(&p, &format!("{row}\n{row}")).is_err());
}

#[test]
fn history_and_layout() {
    let ctx = e::Context::default();
    let mut app = App::new(&ctx);
    app.path = None;
    app.p = demo();
    app.refresh();
    let mut q = app.p.clone();
    q.name = "Revisi".into();
    app.commit(q, "test").unwrap();
    app.history_move(true);
    assert_eq!(app.p.name, demo().name);
    app.history_move(false);
    assert_eq!(app.p.name, "Revisi");
    for d in [false, true] {
        if d {
            ctx.set_visuals(e::Visuals::dark());
        }
        app.tools.dark = d;
        app.tools.english = d;
        for tab in [0, 2, 8] {
            app.goto(tab);
            let _ = ctx.run(e::RawInput::default(), |ctx| {
                app.sidebar(ctx);
                app.toolbar(ctx);
                e::CentralPanel::default().show(ctx, |ui| app.page(ui));
            });
        }
    }
}
