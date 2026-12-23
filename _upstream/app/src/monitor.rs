use super::*;
use control::*;
#[derive(Default)]
pub struct Monitor {
    mode: u8,
    register: usize,
    entry: [String; 8],
    edit: Option<usize>,

    code: String,
    s: Supply,
    start: String,
    week: usize,
    c: Cash,
    rev: Option<u64>,
    filter: String,
}
fn money(ui: &mut Ui, label: &str, n: &mut Option<f64>) {
    let mut on = n.is_some();
    ui.horizontal(|ui| {
        if ui.checkbox(&mut on, label).changed() {
            *n = on.then_some(0.);
        }
        if let Some(v) = n {
            ui.add(
                e::DragValue::new(v)
                    .range(0.0..=1e16)
                    .max_decimals(2)
                    .prefix("Rp "),
            );
            ui.label(rp(*v));
        }
    });
}
impl App {
    pub fn monitor(&mut self, ui: &mut Ui) {
        let mut m = std::mem::take(&mut self.monitor);
        if m.rev != Some(self.p.revision) {
            m.rev = Some(self.p.revision);
            m.start = self.p.control.start.clone();
            m.code.clear();
            m.entry = Default::default();
            m.edit = None;
            m.week = m.week.max(1);
            m.c = self
                .p
                .control
                .cash
                .get(&m.week)
                .cloned()
                .unwrap_or_default();
        }
        ui.horizontal_wrapped(|ui| {
            for (k, label) in [
                "Perubahan biaya",
                "Pengadaan",
                "Kas mingguan",
                "Administrasi",
            ]
            .iter()
            .enumerate()
            {
                ui.selectable_value(&mut m.mode, k as u8, locale::tr(*label));
            }
            if ui.button(crate::locale::tr("Jadwal & opname")).clicked() {
                self.goto(6);
            }
            if ui.button(crate::locale::tr("Dokumen")).clicked() {
                self.goto(8);
            }
        });
        card(ui, |ui| match m.mode {
            0 => {
                title(ui, crate::locale::tr("Perbandingan dengan baseline terakhir"));
                let Some(b) = self.p.baselines.last() else {
                    hint(
                        ui,
                        "Lengkapi jadwal dan tetapkan baseline untuk membandingkan revisi. Pengadaan dan kas dapat digunakan sekarang.",
                    );
                    return;
                };
                ui.horizontal_wrapped(|ui| {
                    ui.strong(&b.name);
                    ui.label(format!(
                        "Biaya langsung saat ini  {}    •    Selisih  {}",
                        rp(self.direct),
                        rp(self.p.baseline_delta().unwrap_or_default())
                    ));
                });
                hint(
                    ui,
                    "Nilai sebelum tambahan dan pajak. Perubahan masih perlu persetujuan kontraktual.",
                );
                schedule::chart(ui, b);
                e::ScrollArea::horizontal().show(ui, |ui| {
                    e::Grid::new("changes5").striped(true).show(ui, |ui| {
                        for h in ["WBS", "Pekerjaan", "Awal", "Revisi", "Selisih", "Status"] {
                            ui.strong(locale::tr(h));
                        }
                        ui.end_row();
                        for v in self.p.changes() {
                            ui.label(v.code);
                            ui.label(v.name);
                            ui.label(rp(v.before));
                            ui.label(rp(v.now));
                            ui.label(rp(v.now - v.before));
                            ui.label(v.state);
                            ui.end_row();
                        }
                    });
                });
            }
            1 => {
                title(ui, crate::locale::tr("Pengadaan bahan berdasarkan jadwal"));
                hint(
                    ui,
                    "Masukkan stok awal dan pesanan yang dipastikan tersedia sejak awal. Jadwal pesan mengikuti minggu pertama yang belum tercukupi. Harga langsung dan BBS terpisah.",
                );
                ui.horizontal_wrapped(|ui| {
                    ui.label(crate::locale::tr("Mulai minggu 1"));
                    ui.add(
                        e::TextEdit::singleline(&mut m.start)
                            .hint_text("YYYY-MM-DD")
                            .desired_width(105.),
                    );
                    ui.label(crate::locale::tr("Cari"));
                    ui.text_edit_singleline(&mut m.filter);
                });
                let all = self.p.demands();
                let rows: Vec<_> = self
                    .p
                    .resources
                    .iter()
                    .filter(|x| {
                        x.kind.eq_ignore_ascii_case("Bahan")
                            && all.contains_key(&x.code)
                            && format!("{} {}", x.code, x.name)
                                .to_lowercase()
                                .contains(&m.filter.to_lowercase())
                    })
                    .collect();
                if rows.is_empty() {
                    hint(
                        ui,
                        "Belum ada bahan yang cocok. Periksa filter dan komponen AHSP.",
                    );
                }
                e::ScrollArea::vertical()
                    .id_salt("supplies5")
                    .max_height(190.)
                    .show(ui, |ui| {
                        for x in rows {
                            let d = &all[&x.code];
                            let s = self
                                .p
                                .control
                                .supplies
                                .get(&x.code)
                                .filter(|s| s.unit == x.unit);
                            let status = s
                                .and_then(|s| s.order(d, &self.p.control.start).ok())
                                .map(|o| {
                                    format!(
                                        "{} kemasan  •  {}",
                                        fmt(o.packs),
                                        o.due.map(|v| v.to_string()).unwrap_or_else(|| {
                                            if o.packs == 0. {
                                                "Cukup".into()
                                            } else {
                                                "Periksa jadwal".into()
                                            }
                                        })
                                    )
                                })
                                .unwrap_or_else(|| "Belum diatur".into());
                            if ui
                                .selectable_label(
                                    m.code == x.code,
                                    format!(
                                        "{}    {}    •    {} {}    •    {}",
                                        x.code,
                                        x.name,
                                        fmt(d.total),
                                        x.unit,
                                        status
                                    ),
                                )
                                .clicked()
                            {
                                m.code = x.code.clone();
                                m.s = s.cloned().unwrap_or_else(|| Supply {
                                    unit: x.unit.clone(),
                                    pack: 1.,
                                    ..Default::default()
                                });
                            }
                        }
                    });
                if let Some(d) = all.get(&m.code) {
                    ui.separator();
                    ui.strong(format!("{}   /   {} {}", m.code, fmt(d.total), m.s.unit));
                    ui.horizontal_wrapped(|ui| {
                        for (label, v) in [
                            ("Stok awal", &mut m.s.stock),
                            ("Pesanan", &mut m.s.ordered),
                            ("Isi per kemasan", &mut m.s.pack),
                        ] {
                            ui.label(locale::tr(label));
                            ui.add(e::DragValue::new(v).range(0.0..=1e12).max_decimals(6));
                        }
                    });
                    ui.horizontal_wrapped(|ui| {
                        ui.label(crate::locale::tr("Jeda hari"));
                        ui.add(e::DragValue::new(&mut m.s.days).range(0..=3650));
                        ui.label(crate::locale::tr("Pemasok"));
                        ui.text_edit_singleline(&mut m.s.supplier);
                    });
                    match m.s.order(d, &m.start) {
                        Ok(o) => {
                            ui.strong(format!(
                                "Kurang {} {}   •   {} kemasan",
                                fmt(o.short),
                                m.s.unit,
                                fmt(o.packs)
                            ));
                            if let Some(w) = o.week {
                                ui.label(format!(
                                    "Diperlukan M{w}   •   Pesan paling lambat {}",
                                    o.due
                                        .map(|x| x.to_string())
                                        .unwrap_or_else(|| "isi tanggal mulai".into())
                                ));
                            }
                            if d.incomplete {
                                ui.colored_label(WARN,crate::locale::tr("Alokasi volume belum sesuai. Tanggal pemesanan belum tersedia."));
                            }
                            if btn(ui, crate::locale::tr("Simpan pengadaan dan tanggal mulai")) {
                                let mut p = self.p.clone();
                                p.control.start = m.start.clone();
                                p.control.supplies.insert(m.code.clone(), m.s.clone());
                                if let Err(err) = self.commit(p, "Pengadaan diperbarui") {
                                    self.fail(err);
                                }
                            }
                        }
                        Err(err) => {
                            ui.colored_label(WARN, err.to_string());
                        }
                    }
                }
            }
            3 => self.register_page(ui, &mut m),
            _ => {
                title(ui, crate::locale::tr("Arus kas proyek"));
                hint(
                    ui,
                    "Centang untuk mengisi angka, termasuk nol. Aktual memerlukan nilai masuk, keluar dan nomor bukti. Satu rekap per minggu.",
                );
                let mut week = m.week;
                ui.horizontal(|ui| {
                    ui.label(crate::locale::tr("Minggu"));
                    ui.add(e::DragValue::new(&mut week).range(1..=520));
                });
                if week != m.week {
                    m.week = week;
                    m.c = self.p.control.cash.get(&week).cloned().unwrap_or_default();
                }
                money(ui, "Rencana masuk", &mut m.c.planned);
                money(ui, "Aktual masuk", &mut m.c.received);
                money(ui, "Aktual keluar", &mut m.c.spent);
                ui.horizontal(|ui| {
                    ui.label(crate::locale::tr("Bukti"));
                    ui.text_edit_singleline(&mut m.c.proof);
                });
                if btn(ui, crate::locale::tr("Simpan rekap minggu ini")) {
                    if let Err(err) = m.c.check() {
                        self.fail(err);
                    } else if !self.p.control.cash.contains_key(&m.week)
                        || confirm(crate::locale::tr("Ganti rekap minggu ini?"))
                    {
                        let mut p = self.p.clone();
                        p.control.cash.insert(m.week, m.c.clone());
                        if let Err(err) = self.commit(p, "Arus kas tersimpan") {
                            self.fail(err);
                        }
                    }
                }
                ui.separator();
                e::Grid::new("cash5").striped(true).show(ui, |ui| {
                    for label in [
                        "Minggu",
                        "Masuk rencana",
                        "Keluar RAP",
                        "Masuk aktual",
                        "Keluar aktual",
                        "Saldo kumulatif",
                    ] {
                        ui.strong(label);
                    }
                    ui.end_row();
                    let mut sum = Some(0.);
                    let complete = self.p.items.iter().all(|i| {
                        i.rap > 0. && (i.weekly.iter().sum::<f64>() - i.qty()).abs() < 1e-6
                    }) && !self.p.items.is_empty();
                    for w in 1..=self.p.weeks() {
                        let c = self.p.control.cash.get(&w).cloned().unwrap_or_default();
                        ui.label(format!("M{w}"));
                        let cost = complete.then(|| {
                            self.p
                                .items
                                .iter()
                                .map(|i| i.rap * i.weekly.get(w - 1).copied().unwrap_or_default())
                                .sum::<f64>()
                        });
                        sum = sum.and_then(|s| Some(s + c.received? - c.spent?));
                        for v in [c.planned, cost, c.received, c.spent, sum] {
                            ui.label(v.map(rp).unwrap_or_else(|| "—".into()));
                        }
                        ui.end_row();
                    }
                });
                hint(
                    ui,
                    "Saldo dihitung dari nol hanya untuk minggu yang lengkap berurutan. Lengkapi RAP dan jadwal untuk rencana pengeluaran.",
                );
            }
        });
        self.monitor = m;
    }
}

#[test]
fn display_control() {
    let ctx = e::Context::default();
    let mut a = App::new(&ctx);
    a.p = demo();
    a.path = None;
    a.goto(12);
    a.refresh();
    for mode in 0..4 {
        a.monitor.mode = mode;
        let _ = ctx.run(e::RawInput::default(), |ctx| {
            e::CentralPanel::default().show(ctx, |ui| a.page(ui));
        });
    }
}

impl App {
    fn register_page(&mut self, ui: &mut Ui, m: &mut Monitor) {
        let old = m.register;
        e::ComboBox::from_id_salt("register5")
            .width(290.)
            .selected_text(locale::tr(REGISTERS[old].1))
            .show_ui(ui, |ui| {
                for (k, (_, t, _, _)) in REGISTERS.iter().enumerate() {
                    ui.selectable_value(&mut m.register, k, locale::tr(*t));
                }
            });
        if old != m.register {
            m.edit = None;
            m.entry = Default::default();
        }
        let (name, _, note, fields) = REGISTERS[m.register];
        hint(ui, note);
        let entries = self
            .p
            .control
            .registers
            .get(name)
            .map(Vec::as_slice)
            .unwrap_or_default();
        ui.horizontal(|ui| {
            ui.strong(format!("{} catatan", entries.len()));
            if ui.button(crate::locale::tr("Baris baru")).clicked() {
                m.edit = None;
                m.entry = Default::default();
            }
            if name == "Perubahan" && m.edit.is_none() {
                e::ComboBox::from_id_salt("changes5d")
                    .selected_text(crate::locale::tr("Ambil selisih dari baseline"))
                    .show_ui(ui, |ui| {
                        for c in self.p.changes().into_iter().filter(|c| c.state != "Tetap") {
                            if ui
                                .selectable_label(
                                    false,
                                    format!("{}  {}  {}", c.code, c.name, rp(c.now - c.before)),
                                )
                                .clicked()
                            {
                                let current = c.row.map(|j| &self.p.items[j]);
                                let base = self.p.baselines.last().and_then(|b| {
                                    b.items.iter().find(|v| {
                                        current.map_or(v.code == c.code, |i| v.id == i.id)
                                    })
                                });
                                let unit = current
                                    .map(|v| v.unit.clone())
                                    .or_else(|| base.map(|v| v.unit.clone()))
                                    .unwrap_or_default();
                                let qty = if c.state == "Satuan berubah" {
                                    String::new()
                                } else {
                                    raw(current.map_or(0., Item::qty) - base.map_or(0., |v| v.qty))
                                };
                                m.entry = [
                                    c.code.into(),
                                    format!("{} • {}", c.name, c.state),
                                    qty,
                                    unit,
                                    raw(((c.now - c.before) * 100.).round() / 100.),
                                    String::new(),
                                    "Usulan".into(),
                                    String::new(),
                                ];
                            }
                        }
                    });
            }
        });
        e::ScrollArea::vertical()
            .max_height(115.)
            .id_salt("registerRows")
            .show(ui, |ui| {
                for (k, row) in entries.iter().enumerate() {
                    if ui
                        .selectable_label(
                            m.edit == Some(k),
                            format!("{}   •   {}   /   {}    {}", k + 1, row[0], row[1], row[6]),
                        )
                        .clicked()
                    {
                        m.edit = Some(k);
                        m.entry = row.clone();
                    }
                }
            });
        ui.separator();
        for (j, f) in fields.iter().enumerate() {
            ui.horizontal(|ui| {
                ui.add_sized([170., 23.], e::Label::new(*f));
                ui.add(
                    e::TextEdit::singleline(&mut m.entry[j]).desired_width(ui.available_width()),
                );
            });
        }
        let mut action = 0;
        ui.horizontal(|ui| {
            if btn(
                ui,
                if m.edit.is_some() {
                    "Simpan revisi"
                } else {
                    "Tambah catatan"
                },
            ) {
                action = 1;
            }
            if m.edit.is_some()
                && ui.button(crate::locale::tr("Hapus")).clicked()
                && confirm(crate::locale::tr("Hapus catatan dari revisi kerja?"))
            {
                action = 2;
            }
        });
        if action == 0 {
            return;
        }
        let result = (|| -> Result<()> {
            let mut p = self.p.clone();
            let list = p.control.registers.entry(name.into()).or_default();
            if action == 2 {
                list.remove(m.edit.context("Pilih baris")?);
            } else {
                let row = m.entry.clone().map(|v| v.trim().to_string());
                ensure!(
                    !row[0].is_empty() && row.iter().filter(|s| !s.is_empty()).count() >= 2,
                    "Isi kolom pertama dan setidaknya satu keterangan"
                );
                if name == "Perubahan" {
                    for j in [2, 4] {
                        if !row[j].is_empty() {
                            num(&row[j])?;
                        }
                    }
                }
                ensure!(
                    !list.iter().enumerate().any(|(j, v)| Some(j) != m.edit
                        && (v == &row || (name == "RFI" && v[0].eq_ignore_ascii_case(&row[0])))),
                    "Catatan atau nomor RFI sudah digunakan"
                );
                if let Some(j) = m.edit {
                    list[j] = row;
                } else {
                    list.push(row);
                }
            }
            self.commit(p, &format!("Register {name} diperbarui"))
        })();
        if let Err(err) = result {
            self.fail(err);
        }
    }
}
