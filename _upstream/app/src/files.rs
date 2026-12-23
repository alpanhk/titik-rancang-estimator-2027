use super::*;
pub struct Merge {
    project: Project,
    changes: Vec<(bool, bool, usize, String)>,
    skipped: Vec<String>,
    query: String,
}
impl Merge {
    fn new(p: &Project, src: Project) -> Self {
        let mut changes = vec![];
        let mut skipped = vec![];
        let r: HashMap<_, _> = p.resources.iter().map(|x| (&x.code, x)).collect();
        for (j, x) in src.resources.iter().enumerate() {
            if x.price <= 0. || x.unit.trim().is_empty() {
                skipped.push(format!("{} · Harga kosong atau nol", x.code));
                continue;
            }
            let old = r.get(&x.code);
            if let Some(o) = old {
                if o.unit != x.unit {
                    skipped.push(format!(
                        "{} · Satuan lama {} / baru {}",
                        x.code, o.unit, x.unit
                    ));
                    continue;
                }
                if !x.name.is_empty()
                    && x.name.trim().to_lowercase() != o.name.trim().to_lowercase()
                {
                    skipped.push(format!("{} · Nama sumber berbeda", x.code));
                    continue;
                }
                if o.price == x.price {
                    continue;
                }
            }
            changes.push((
                true,
                false,
                j,
                format!(
                    "HSD   {}   {}   /{}     {}    →    {}",
                    x.code,
                    x.name,
                    x.unit,
                    old.map_or("Baru".into(), |v| rp(v.price)),
                    rp(x.price)
                ),
            ));
        }
        let mut valid: HashSet<&str> = p
            .resources
            .iter()
            .filter(|r| r.price > 0.)
            .map(|r| r.code.as_str())
            .collect();
        for (_, _, j, _) in &changes {
            valid.insert(&src.resources[*j].code);
        }
        let bad: HashSet<&str> = src
            .resources
            .iter()
            .filter(|x| {
                r.get(&x.code).is_some_and(|o| {
                    o.unit != x.unit || x.name.trim().to_lowercase() != o.name.trim().to_lowercase()
                })
            })
            .map(|x| x.code.as_str())
            .collect();
        let a: HashMap<_, _> = p.analyses.iter().map(|x| (&x.code, x)).collect();
        for (j, x) in src.analyses.iter().enumerate() {
            if x.components.is_empty()
                || x.components.iter().any(|c| {
                    c.coef < 0.
                        || c.divisor < 0.
                        || !valid.contains(c.code.as_str())
                        || bad.contains(c.code.as_str())
                })
            {
                skipped.push(format!(
                    "{} · Komponen belum lengkap atau konflik satuan",
                    x.code
                ));
                continue;
            }
            let old = a.get(&x.code);
            if let Some(o) = old {
                if o.unit != x.unit {
                    skipped.push(format!("{} · Satuan AHSP berbeda", x.code));
                    continue;
                }
                if o.name.trim().to_lowercase() != x.name.trim().to_lowercase() {
                    skipped.push(format!("{} · Uraian AHSP berbeda", x.code));
                    continue;
                }
                if o.components == x.components
                    && o.overhead == x.overhead
                    && o.round_components == x.round_components
                {
                    continue;
                }
            }
            changes.push((
                true,
                true,
                j,
                format!(
                    "AHSP   {}   {}   /{}     {}    →    {} komponen",
                    x.code,
                    x.name,
                    x.unit,
                    old.map_or("Baru".into(), |v| v.components.len().to_string()),
                    x.components.len()
                ),
            ));
        }
        Self {
            project: src,
            changes,
            skipped,
            query: String::new(),
        }
    }
    fn apply(&self, p: &Project) -> Result<Project> {
        let mut out = p.clone();
        let mut count = 0;
        for (active, analysis, n, _) in &self.changes {
            if !active {
                continue;
            }
            count += 1;
            if *analysis {
                let a = &self.project.analyses[*n];
                ensure!(
                    !a.components.is_empty()
                        && a.components.iter().all(|c| c.coef >= 0.
                            && c.divisor >= 0.
                            && out
                                .resources
                                .iter()
                                .any(|r| r.code == c.code && r.price > 0.)),
                    "{}: HSD tidak tersedia atau nol. Batalkan pilihan AHSP ini atau lengkapi HSD.",
                    a.code
                );
                if let Some(i) = out.analyses.iter().position(|x| x.code == a.code) {
                    out.analyses[i] = a.clone();
                } else {
                    out.analyses.push(a.clone());
                }
            } else {
                let r = &self.project.resources[*n];
                if let Some(i) = out.resources.iter().position(|x| x.code == r.code) {
                    out.resources[i] = r.clone();
                } else {
                    out.resources.push(r.clone());
                }
            }
        }
        ensure!(count > 0, "Tidak ada pembaruan terpilih");
        Ok(out)
    }
}
fn load(path: &Path) -> Result<Project> {
    if path.extension().is_some_and(|s| s == "tre3") {
        read(path, None)
    } else {
        import::load(path)
    }
}
pub fn command(mode: &str, args: &[std::ffi::OsString]) -> Result<()> {
    let path = PathBuf::from(args.get(2).context("Input")?);
    let out = PathBuf::from(args.get(3).context("Output")?);
    ensure!(!out.exists(), "Berkas tujuan sudah ada");

    let mut p = if mode == "--demo" {
        demo()
    } else {
        load(&path)?
    };
    match mode {
        "--import" => save(&out, &mut p, "Impor referensi", true)?,
        "--check" => fs::write(
            out,
            serde_json::to_vec_pretty(
                &serde_json::json!({"total":p.total(),"direct":p.direct(),"items":p.items.len(),"resources":p.resources.len(),"analyses":p.analyses.len(),"warnings":p.warnings,"issues":p.inspect()}),
            )?,
        )?,
        "--ahsp" => reports::pdf_ahsp(&p, &out)?,
        "--booklet-a3"=>studio::booklet(&p,&out,&["Arus Kas","RAB LOG","REKAP EE"],true)?,
        "--booklet"=>studio::booklet(&p,&out,&["COVER EE","REKAP EE","RAB LOG","Backup Volume","Harsat","ANAL PRINT","Kurva S","Pengadaan","Arus Kas"],false)?,
        "--pdf" => reports::pdf(&p, &out)?,
        "--docx" => reports::docx(&p, &out)?,
        "--demo" | "--export" => export::export(&p, &out)?,
        "--boq" => export::export_boq(&p, &out)?,
        _ => bail!("Perintah tidak dikenal"),
    };
    Ok(())
}
impl App {
    pub fn load_path(&mut self, path: PathBuf, merge: bool) {
        self.job(move || Ok(Work::Loaded(load(&path)?, merge)));
    }
    pub fn pick_import(&mut self, merge: bool) {
        if let Some(path) = rfd::FileDialog::new()
            .add_filter(
                "Data harga atau proyek",
                &["xlsx", "xlsm", "csv", "tsv", "tre3"],
            )
            .pick_file()
        {
            self.load_path(path, merge);
        }
    }
    pub(super) fn job(&mut self, f: impl FnOnce() -> Result<Work> + Send + 'static) {
        let (tx, rx) = mpsc::channel();
        self.busy = Some(rx);
        std::thread::spawn(move || {
            let _ = tx.send(f());
        });
    }
    pub fn merge_ui(&mut self, ctx: &e::Context) {
        let mut m = self.preview.take().unwrap();
        let mut closed = false;
        e::Modal::new("merge".into()).show(ctx,|ui|{ui.set_width(765.);title(ui,crate::locale::tr("Tinjau harga dan koefisien"));
 hint(ui,format!("{} perbedaan   /   {} dilewati    •    {} ",m.changes.len(),m.skipped.len(),m.project.name));
 ui.horizontal_wrapped(|ui|{ui.add(e::TextEdit::singleline(&mut m.query).hint_text(crate::locale::tr("Cari kode atau uraian")));
 for (t,on,a) in [("Semua",true,None),("Kosongkan",false,None),("HSD saja",true,Some(false)),("AHSP saja",true,Some(true))]{if ui.button(t).clicked(){for(ch,kind,_,_)in &mut m.changes{*ch=on&&a.is_none_or(|x|x==*kind);}}}
 });
 let q=m.query.to_lowercase();let count=m.changes.iter().filter(|x|x.0).count();let mut filtered=m.changes.iter_mut().filter(|x|q.is_empty()||x.3.to_lowercase().contains(&q)).collect::<Vec<_>>();
 e::ScrollArea::vertical().max_height(285.).show_rows(ui,30.,filtered.len(),|ui,range|{for i in range{let (b,_,_,name)=&mut *filtered[i];ui.add(e::Checkbox::new(b,name.chars().take(86).collect::<String>())).on_hover_text(name.as_str());}});
 ui.collapsing("Konflik dan catatan sumber",|ui|{e::ScrollArea::vertical().id_salt("warnings").max_height(120.).show(ui,|ui|{for x in m.skipped.iter().chain(m.project.warnings.iter()){hint(ui,x);}});});
 ui.horizontal(|ui|{if btn(ui,format!("Hitung dampak ({count})")){match m.apply(&self.p){Ok(new)=>{if confirm(&format!("RAB semula {}\nRAB baru {}\nSelisih {}\nTerapkan {} perubahan? Baseline tetap.",rp(self.total),rp(new.total()),rp(new.total()-self.total),count)){match self.commit(new,&format!("Pembaruan {count} entri dari {}",m.project.name)){Ok(())=>closed=true,Err(e)=>self.fail(e)}}},Err(e)=>self.fail(e)}}
 if ui.button(crate::locale::tr("Batal")).clicked(){closed=true;}});if self.error{ui.colored_label(WARN,&self.status);}
 });
        if !closed {
            self.preview = Some(m);
        }
    }
    pub fn write_file(&mut self, kind: usize) {
        let p = self.p.clone();
        if p.items.is_empty() {
            self.fail("Belum ada pekerjaan. Tambahkan item atau pilih proyek lain.");
            return;
        }
        if !self.issues.is_empty()
            && !confirm(&format!(
                "{} hal perlu ditinjau. Lanjutkan ekspor draf?\n{}",
                self.issues.len(),
                self.issues[0]
            ))
        {
            return;
        }
        let name = if kind == 4 {
            "ANAL-PRINT"
        } else if kind == 1 {
            "BOQ"
        } else if self.issues.is_empty() {
            "Estimasi"
        } else {
            "Draf"
        };
        let ext = match kind {
            2 | 4 => "pdf",
            3 => "docx",
            _ => "xlsx",
        };
        let f = format!(
            "{}-{}-R{}.{ext}",
            name,
            p.code
                .replace(['\\', '/', ':', '*', '?', '"', '<', '>', '|'], "-"),
            p.revision
        );
        if let Some(path) = rfd::FileDialog::new()
            .set_file_name(f)
            .add_filter("Dokumen", &[ext])
            .save_file()
        {
            self.job(move || {
                ensure!(!path.exists(), "Pilih nama baru untuk menjaga revisi lama.");
                let tmp = path.with_extension(format!("{}.xlsx", id()));
                let res = if kind == 4 {
                    reports::pdf_ahsp(&p, &tmp)
                } else if kind == 2 {
                    reports::pdf(&p, &tmp)
                } else if kind == 3 {
                    reports::docx(&p, &tmp)
                } else if kind == 1 {
                    export::export_boq(&p, &tmp)
                } else {
                    export::export(&p, &tmp)
                };
                if let Err(e) = res {
                    let _ = fs::remove_file(&tmp);
                    return Err(e);
                }
                fs::rename(&tmp, &path)?;
                Ok(Work::Written(path))
            });
        }
    }
    pub fn poll(&mut self, ctx: &e::Context) {
        if let Some(rx) = &self.busy {
            ctx.request_repaint_after(Duration::from_millis(100));
            match rx.try_recv() {
                Ok(result) => {
                    self.busy = None;
                    match result {
                        Ok(Work::Loaded(p, true)) => {
                            self.error = false;
                            self.preview = Some(Merge::new(&self.p, p));
                        }
                        Ok(Work::Loaded(p, false)) => self.replace(p, None),
                        Ok(Work::Written(f)) => {
                            self.msg(format!("Tersimpan di {}", f.display()));
                            open_doc(&f);
                        }
                        Err(e) => self.fail(format!("{e:#}")),
                    }
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.busy = None;
                    self.fail("Operasi terhenti. Proyek tetap utuh.")
                }
                _ => {}
            }
            return;
        }
        if self.rev_file.is_some() {
            ctx.request_repaint_after(Duration::from_secs(1));
        }
        if self.checked.elapsed().as_secs() < 1 || self.sheet.is_some() || self.form.is_some() || self.preview.is_some() {
            return;
        }
        self.checked = Instant::now();
        if let Some(file) = &self.rev_file {
            let key = fs::metadata(file)
                .and_then(|m| m.modified())
                .map(|d| format!("{d:?}"))
                .unwrap_or_else(|_| "missing".into());
            if self.seen == key {
                return;
            }
            self.seen = key;
            match Snapshot::load(file) {
                Ok(s) => {
                    self.audit.results=None;self.ws.reset_model();
                    self.snap = Some(s);
                    self.picks.clear();
                    if self.auto && !self.p.model.is_empty() {
                        self.sync(false);
                    } else {
                        self.refresh();
                    }
                }
                Err(e) => {
                    self.snap = None;
                    self.refresh();
                    self.fail(format!("Sumber Revit tidak tersedia: {e}"));
                }
            }
        }
    }
    fn sync(&mut self, force: bool) {
        let Some(s) = &self.snap else { return };
        let mut p = self.p.clone();
        if force && p.model == s.model_id {
            p.model_path = s.path.clone();
        }
        match s.sync(&mut p) {
            Ok(k) => {
                let before = self.total;
                let after = p.total();
                if k == 0 && !force && p.model_path == self.p.model_path {
                    self.p.last_sync = p.last_sync;
                    self.refresh();
                    return;
                }
                let note = format!("Sinkron {k} sumber  •  {} → {}", rp(before), rp(after));
                if !self.review_changes(&p, &note) {
                    self.refresh();
                    return;
                }
                if let Err(e) = self.commit(p, &note) {
                    self.fail(e);
                }
            }
            Err(e) => {
                self.refresh();
                self.fail(e);
            }
        }
    }
    pub fn documents(&mut self, ui: &mut Ui) {self.print_center(ui);
        card(ui, |ui| {
            title(ui, crate::locale::tr("Buku proyek terintegrasi"));
            hint(
                ui,
                "Cetak lembar ANAL PRINT untuk AHSP yang dipakai RAB. Setiap kode dicetak sekali. Edit koefisien di AHSP dan harga di HSD. Buku Excel juga memuat formulir EE, volume, jadwal, Kurva S dan administrasi.",
            );
            ui.horizontal_wrapped(|ui| {
                if btn(ui, crate::locale::tr("Ekspor buku Excel")) {
                    self.write_file(0);
                }
                if ui.button(crate::locale::tr("Cetak AHSP terpakai (PDF)")).clicked() {
                    self.write_file(4);
                }
                if ui.button(crate::locale::tr("Cetak PDF")).clicked() {
                    self.write_file(2);
                }
                if ui.button(crate::locale::tr("Formulir Word")).clicked() {
                    self.write_file(3);
                }
                if ui.button(crate::locale::tr("BOQ tanpa harga")).clicked() {
                    self.write_file(1);
                }
                if ui.button(crate::locale::tr("Simpan cadangan")).clicked() {
                    if let Err(e) = self.save_as() {
                        self.fail(e);
                    }
                }
            });
        });
        card(ui, |ui| {
            title(ui, crate::locale::tr("Pemeriksaan sebelum terbit"));
            if self.issues.is_empty() {
                hint(
                    ui,
                    "Validasi dasar lolos. Periksa ulang data proyek, acuan harga, ketentuan dan persetujuan.",
                );
            }
            for x in &self.issues {
                ui.colored_label(WARN, x);
            }
            if self.p.baselines.is_empty() {
                hint(
                    ui,
                    "Baseline belum ditetapkan. Kurva S aktual perlu data jadwal dan opname.",
                );
            }
            ui.separator();
            title(ui, crate::locale::tr("Catatan sumber"));
            for x in &self.p.warnings {
                hint(ui, x);
            }
        });
    }
    pub fn revit(&mut self, ui: &mut Ui) {
        self.guidance(ui);
        ui.horizontal_wrapped(|ui| {
            if btn(ui, crate::locale::tr("Pratinjau pekerjaan & AHSP")) {
                self.goto(10);
            }
            if ui.button(crate::locale::tr("Pembesian dan BBS")).clicked() {
                self.goto(11);
            }
        });
        ui.horizontal_wrapped(|ui|{
 if ui.button(crate::locale::tr("Buka data Revit")).clicked(){if let Some(f)=rfd::FileDialog::new().add_filter("Snapshot Revit",&["json"]).pick_file(){self.rev_file=Some(f);self.seen.clear();self.checked=Instant::now()-Duration::from_secs(2);}}
 if ui.checkbox(&mut self.auto,crate::locale::tr("Sinkron otomatis")).changed(){self.seen.clear();}
 if ui.button(crate::locale::tr("Baca ulang")).clicked(){self.seen.clear();if let(Some(s),Some(f))=(&self.snap,&self.rev_file){if let Err(e)=s.request(f,None){self.fail(e);}}self.sync(false);}
 if ui.button(crate::locale::tr("Tautkan ulang")).on_hover_text(crate::locale::tr("Untuk model sama yang berpindah lokasi")).clicked()&&confirm(crate::locale::tr("Konfirmasikan bahwa model dengan identitas sama ini dipindahkan atau disimpan ulang.")){self.sync(true);}
 });
        let Some(s) = &self.snap else {
            hint(
                ui,
                "Buka Revit 2027 → Titik Rancang → Panel volume. Pilih lingkup model lalu Buka estimator.",
            );
            return;
        };
        hint(
            ui,
            format!(
                "{}   /   {}   /   {}   /   {} nilai ukur   {}",
                s.title,
                s.scope,
                s.timestamp,
                s.rows.len(),
                if s.modified { "RVT belum disimpan" } else { "" }
            ),
        );
        for w in s.warnings.iter().take(3) {
            ui.colored_label(WARN, w);
        }
        if s.stale {
            ui.colored_label(WARN, crate::locale::tr("Data lama. Periksa link dan baca ulang model."));
        }
        ui.horizontal_wrapped(|ui| {
            e::ComboBox::from_id_salt("method")
                .selected_text(&self.method)
                .show_ui(ui, |ui| {
                    for (m, n) in [
                        ("area", "Luas"),
                        ("exterior", "Sisi luar"),
                        ("length", "Panjang"),
                        ("volume", "Volume"),
                        ("count", "Jumlah"),
                        ("material_area", "Luas bahan"),
                        ("material_volume", "Volume bahan"),
                        ("weight", "Berat"),
                        ("form4", "Bekisting empat sisi"),
                        ("form3", "Bekisting balok"),
                        ("form2", "Bekisting dinding"),
                        ("soffit", "Bekisting bawah"),
                    ] {
                        if ui.selectable_value(&mut self.method, m.into(), n).clicked() {
                            self.picks.clear();
                        }
                    }
                });
            ui.add(
                e::TextEdit::singleline(&mut self.search)
                    .hint_text(crate::locale::tr("Kategori, level, tipe, bahan…"))
                    .desired_width(260.),
            );
        });
        let q = self.search.to_lowercase();
        let matches: Vec<_> = s
            .rows
            .iter()
            .enumerate()
            .filter(|(_, r)| r.method == self.method && r.matches(&q))
            .collect();
        ui.horizontal_wrapped(|ui| {
            if ui
                .button(format!("Pilih {} hasil", matches.len()))
                .clicked()
            {
                self.picks = matches
                    .iter()
                    .filter(|(_, r)| !r.stale && r.quantity.is_some())
                    .map(|(j, _)| *j)
                    .collect();
            }
            if ui.button(crate::locale::tr("Bersihkan")).clicked() {
                self.picks.clear();
            }
            hint(
                ui,
                format!(
                    "{} dipilih   •   Total {}",
                    self.picks.len(),
                    fmt(self.picks.iter().filter_map(|j| s.rows[*j].quantity).sum())
                ),
            );
        });
        e::ScrollArea::vertical()
            .id_salt("model")
            .max_height(320.)
            .show_rows(ui, 32., matches.len(), |ui, range| {
                for j in range {
                    let (k, r) = matches[j];
                    let mut on = self.picks.contains(&k);
                    ui.horizontal(|ui| {
                        if ui.button(crate::locale::tr("Sorot")).clicked() {
                            if let Some(path) = &self.rev_file {
                                if let Err(err) = s.request(path, Some(&r.key)) {
                                    self.status = err.to_string();
                                    self.error = true;
                                }
                            }
                        }
                        let label = format!(
                            "{} {}    ·    {}    /    {}    /    {}    {}",
                            r.quantity.map(fmt).unwrap_or("—".into()),
                            r.unit,
                            r.category,
                            r.type_name,
                            r.level,
                            r.material
                        );
                        if ui
                            .add_enabled(
                                !r.stale && r.quantity.is_some(),
                                e::Checkbox::new(&mut on, label),
                            )
                            .on_hover_text(&r.basis)
                            .changed()
                        {
                            if on {
                                self.picks.insert(k);
                            } else {
                                self.picks.remove(&k);
                            }
                        }
                    });
                }
            });
        if self.picks.is_empty() {
            return;
        }
        ui.separator();
        e::ComboBox::from_id_salt("work")
            .width(420.)
            .selected_text(
                self.p
                    .items
                    .get(self.selected)
                    .map(|i| format!("{} · {} ({})", i.code, i.name, i.unit))
                    .unwrap_or("Pilih pekerjaan".into()),
            )
            .show_ui(ui, |ui| {
                for (j, i) in self.p.items.iter().enumerate() {
                    ui.selectable_value(
                        &mut self.selected,
                        j,
                        format!("{} · {} ({})", i.code, i.name, i.unit),
                    );
                }
            });
        ui.checkbox(&mut self.by_type,crate::locale::tr("Ikuti semua elemen sejenis pada level dan zona yang sama, termasuk elemen baru")).on_hover_text(crate::locale::tr("Mencocokkan kategori, family, tipe, level, zona, tautan, metode, material dan satuan. Berlaku pada lingkup pemindaian."));
        let mut action = 0;
        ui.horizontal_wrapped(|ui| {
            if btn(ui, crate::locale::tr("Buat pekerjaan dari pilihan")) {
                action = 1;
            }
            if ui.button(crate::locale::tr("Tambahkan ke pekerjaan")).clicked() {
                action = 2;
            }
            if ui.button(crate::locale::tr("Ganti rincian manual")).clicked() {
                action = 3;
            }
        });
        if action == 0 {
            return;
        }
        let mut p = self.p.clone();
        let mut picks = self.picks.iter().copied().collect::<Vec<_>>();
        picks.sort_unstable();
        let mut idx = self.selected;
        if action == 1 {
            let r = &s.rows[picks[0]];
            idx = p.items.len();
            p.items.push(Item {
                id: id(),
                name: format!("{} {}", r.category, r.type_name),
                code: format!("RV-{}", &id()[..6]),
                unit: r.unit.clone(),
                location: r.level.clone(),
                group: r.category.clone(),
                ..Default::default()
            });
        }
        if let Some(i) = p.items.get_mut(idx) {
            if self.by_type {
                for k in &picks {
                    let rule = Rule::from(&s.rows[*k]);
                    if !i.rules.contains(&rule) {
                        i.rules.push(rule);
                    }
                }
            }
            if !i.bars.is_empty() {
                self.fail("Kelola pekerjaan BBS melalui Pembesian");
                return;
            }
            if action == 3 {
                if !confirm(
                    crate::locale::tr("Hapus seluruh rincian manual pada pekerjaan ini dan kembali ke sumber model?"),
                ) {
                    return;
                }
                i.details.clear();
                i.override_qty = None;
            } else if action == 2
                && (!i.details.is_empty() || i.override_qty.is_some())
                && !confirm(
                    crate::locale::tr("Item sudah memiliki volume manual atau pengganti. Pastikan tidak dihitung ganda. Pertahankan rincian manual?"),
                )
            {
                return;
            }
        }
        match s.attach(&mut p, idx, &picks).and_then(|_| {
            ensure!(
                self.review_changes(&p, "Pemetaan Revit"),
                "Pemetaan dibatalkan"
            );
            self.commit(p, "Pemetaan Revit tersimpan")
        }) {
            Ok(_) => {
                self.by_type = false;
                self.selected = idx;
                self.picks.clear();
                self.goto(2);
                self.form = Some(Form::item(&self.p, Some(idx)));
            }
            Err(e) => self.fail(e),
        }
    }
}
