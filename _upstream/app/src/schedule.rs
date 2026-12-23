use super::*;
pub fn chart(ui: &mut Ui, b: &Baseline) {
    let data = curve(b);
    if data.is_empty() {
        return;
    }
    ui.horizontal_wrapped(|ui| {
        ui.colored_label(GREEN, crate::locale::tr("━  Rencana"));
        ui.colored_label(WARN, crate::locale::tr("●  Aktual"));
        hint(ui, &b.name);
    });
    let (r, _) = ui.allocate_exact_size(e::vec2(ui.available_width(), 183.), e::Sense::hover());
    let pos = |w: usize, p: f64| {
        e::pos2(
            r.left() + 36. + (r.width() - 50.) * w as f32 / data.len() as f32,
            r.bottom() - 22. - (p as f32 / 100.) * (r.height() - 32.),
        )
    };
    for i in [0., 25., 50., 75., 100.] {
        let start = pos(0, i);
        ui.painter()
            .line_segment([start, pos(data.len(), i)], (1., C::from_gray(224)));
        ui.painter().text(
            start - e::vec2(5., 0.),
            e::Align2::RIGHT_CENTER,
            format!("{i}%"),
            e::FontId::proportional(11.),
            GRAY,
        );
    }
    let mut prev = pos(0, 0.);
    let mut last = Some(prev);
    for (w, p, a, _) in &data {
        let end = pos(*w, *p);
        ui.painter().line_segment([prev, end], (2.5, GREEN));
        prev = end;
        if let Some(av) = a {
            let point = pos(*w, *av);
            if let Some(o) = last {
                ui.painter().line_segment([o, point], (2., WARN));
            }
            ui.painter().circle_filled(point, 3.5, WARN);
            last = Some(point);
        } else {
            last = None;
        }
        if *w % data.len().div_ceil(7) == 0 || *w == data.len() {
            ui.painter().text(
                pos(*w, 0.) + e::vec2(0., 4.),
                e::Align2::CENTER_TOP,
                format!("M{w}"),
                e::FontId::proportional(12.),
                GRAY,
            );
        }
    }
    if let Some((w, p, Some(v), _)) = data.iter().rev().find(|v| v.2.is_some()) {
        ui.strong(format!(
            "M{w}   •   Aktual {v:.2}%   •   Deviasi {:+.2} poin",
            v - p
        ));
    }
}
fn timeline(p: &Project) -> Result<Vec<(usize, usize, bool)>> {
    let by: HashMap<_, _> = p
        .items
        .iter()
        .enumerate()
        .map(|(n, i)| (i.code.as_str(), n))
        .collect();
    let n = p.items.len();
    let mut after = vec![vec![]; n];
    let mut pending = vec![0usize; n];
    let mut start = vec![0usize; n];
    let mut duration = vec![1usize; n];
    for (idx, i) in p.items.iter().enumerate() {
        duration[idx] = i.weekly.iter().filter(|q| **q > 0.).count().max(1);
        for pred in i
            .predecessor
            .split(';')
            .map(str::trim)
            .filter(|x| !x.is_empty())
        {
            let k = *by
                .get(pred)
                .with_context(|| format!("WBS {pred} tidak tersedia"))?;
            after[k].push(idx);
            pending[idx] += 1;
        }
    }
    let mut q: Vec<usize> = (0..n).filter(|k| pending[*k] == 0).collect();
    let mut order = vec![];
    let mut max = 0;
    while let Some(i) = q.pop() {
        order.push(i);
        max = max.max(start[i] + duration[i]);
        for &j in &after[i] {
            start[j] = start[j].max(start[i] + duration[i]);
            pending[j] -= 1;
            if pending[j] == 0 {
                q.push(j);
            }
        }
    }
    ensure!(order.len() == n, "Ketergantungan WBS melingkar");
    ensure!(max <= 520, "Durasi melebihi 520 minggu");
    let mut late = vec![max; n];
    for &idx in order.iter().rev() {
        late[idx] = after[idx].iter().map(|j| late[*j]).min().unwrap_or(max) - duration[idx];
    }
    Ok((0..n)
        .map(|j| (start[j], duration[j], start[j] == late[j]))
        .collect())
}
fn spread(i: &mut Item, n: usize, offset: usize) {
    let mut a = vec![0.; offset];
    let q = i.qty();
    let part = (q / n as f64 * 1e6).floor() / 1e6;
    a.extend(vec![part; n - 1]);
    a.push(q - part * (n - 1) as f64);
    i.weekly = a;
}
impl App {
    pub fn planning(&mut self, ui: &mut Ui) {
        card(ui, |ui| {
            title(ui, crate::locale::tr("Rencana dan alokasi"));
            ui.horizontal_wrapped(|ui|{ui.label(crate::locale::tr("Durasi (minggu)"));ui.add(e::TextEdit::singleline(&mut self.weeks).desired_width(56.));
 if ui.button(crate::locale::tr("Bagi rata")).clicked()&&confirm(crate::locale::tr("Ganti seluruh target mingguan revisi kerja? Baseline tetap.")){if let Ok(n @ 1..=520)=self.weeks.parse::<usize>(){let mut p=self.p.clone();for i in &mut p.items{spread(i,n,0);}if let Err(err)=self.commit(p,"Distribusi rata"){self.fail(err);}}else{self.fail("Isi 1 sampai 520 minggu");}}
 if ui.button(crate::locale::tr("Susun sesuai WBS")).clicked()&&confirm(crate::locale::tr("Jadwalkan ulang dari minggu pertama berdasarkan WBS pendahulu dan durasi aktif?")){match timeline(&self.p){Ok(t)=>{let mut p=self.p.clone();for(i,(s,n,_))in p.items.iter_mut().zip(t){spread(i,n,s);}if let Err(e)=self.commit(p,"Jadwal berdasarkan pendahulu"){self.fail(e);}},Err(e)=>self.fail(e)}}
 if btn(ui,crate::locale::tr("Tetapkan baseline")){if self.issues.is_empty(){self.form=Some(Form::base(self.p.baselines.len()+1));}else{self.fail(format!("{} masalah. {}",self.issues.len(),self.issues[0]));}}
 });
            hint(
                ui,
                "Klik WBS untuk mengubah target per minggu. Hubungan selesai ke mulai, pisahkan pendahulu dengan titik koma. Warna jingga menandai jalur kritis teoretis.",
            );
            let t = timeline(&self.p);
            if let Err(err) = &t {
                ui.colored_label(WARN, err.to_string());
            }
            let n = self
                .p
                .items
                .iter()
                .map(|i| i.weekly.len())
                .max()
                .unwrap_or_default();
            e::ScrollArea::both()
                .id_salt("gantt")
                .max_height(255.)
                .show(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.add_sized([250., 21.], e::Label::new(crate::locale::tr("Pekerjaan")));
                        for w in 1..=n {
                            ui.add_sized([46., 21.], e::Label::new(format!("M{w}")));
                        }
                    });
                    for (k, i) in self.p.items.iter().enumerate() {
                        ui.horizontal(|ui| {
                            if ui
                                .add_sized(
                                    [250., 27.],
                                    e::Button::new(format!("{}   {}", i.code, i.name)).truncate(),
                                )
                                .on_hover_text(&i.name)
                                .clicked()
                            {
                                self.form = Some(Form::item(&self.p, Some(k)));
                            }
                            let color = if t.as_ref().is_ok_and(|d| d[k].2) {
                                WARN
                            } else {
                                GREEN
                            };
                            for v in &i.weekly {
                                let (r, res) =
                                    ui.allocate_exact_size(e::vec2(46., 22.), e::Sense::hover());
                                ui.painter()
                                    .rect_filled(r, 2., if *v > 0. { color } else { BG });
                                if *v > 0. {
                                    ui.painter().text(
                                        r.center(),
                                        e::Align2::CENTER_CENTER,
                                        format!("{:.2}", v),
                                        e::FontId::proportional(11.),
                                        C::WHITE,
                                    );
                                }
                                res.on_hover_text(format!("{} {}", fmt(*v), i.unit));
                            }
                        });
                    }
                });
        });
        if !self.p.baselines.is_empty() {
            card(ui, |ui| {
                ui.horizontal_wrapped(|ui| {
                    e::ComboBox::from_id_salt("baseline")
                        .selected_text(&self.p.baselines[self.b_index].name)
                        .show_ui(ui, |ui| {
                            for (k, b) in self.p.baselines.iter().enumerate() {
                                ui.selectable_value(
                                    &mut self.b_index,
                                    k,
                                    format!("{} • {}", b.name, b.date),
                                );
                            }
                        });
                    if self.b_index + 1 == self.p.baselines.len() && btn(ui, crate::locale::tr("+ Opname periode")) {
                        self.form = Some(Form::actual(self.p.baselines.last().unwrap()));
                    }
                    hint(ui, crate::locale::tr("Ekspor selalu memakai baseline terbaru."));
                });
                let b = &self.p.baselines[self.b_index];
                chart(ui, b);
                e::Grid::new("curve").striped(true).show(ui, |ui| {
                    for s in ["Minggu", "Rencana", "Aktual", "Deviasi", "Prestasi"] {
                        ui.strong(s);
                    }
                    ui.end_row();
                    for (k, p, a, v) in curve(b) {
                        ui.label(format!("M{k}"));
                        ui.label(format!("{p:.2}%"));
                        if let Some(act) = a {
                            ui.label(format!("{act:.2}%"));
                            ui.label(format!("{:+.2} pp", act - p));
                            ui.label(rp(v));
                        } else {
                            ui.label(crate::locale::tr("Belum dilaporkan"));
                        }
                        ui.end_row();
                    }
                });
            });
        }
    }
}
#[test]
fn dependencies() {
    let mut p = demo();
    p.items[1].predecessor = "1.1".into();
    assert_eq!(timeline(&p).unwrap()[1], (1, 2, true));
    p.items[0].predecessor = "2.1".into();
    assert!(timeline(&p).is_err());
}
