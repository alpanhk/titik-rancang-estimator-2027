use super::*;
pub struct Form {
    kind: usize,
    index: Option<usize>,
    fields: Vec<(&'static str, String)>,
    parts: Vec<[String; 3]>,
    query: String,
    err: String,
    decisions: HashMap<String, u8>,
    clear_rules: bool,
    unlink: HashSet<String>,
}
impl Form {
    fn blank(kind: usize, index: Option<usize>, fields: Vec<(&'static str, String)>) -> Self {
        Self {
            kind,
            index,
            fields,
            parts: vec![],
            query: String::new(),
            err: String::new(),
            decisions: HashMap::new(),
            clear_rules: false,
            unlink: HashSet::new(),
        }
    }
    fn s(&self, n: usize) -> &str {
        self.fields[n].1.trim()
    }
    fn n(&self, n: usize) -> Result<f64> {
        num(self.s(n))
    }
    pub fn project(p: &Project, new: bool) -> Self {
        Self::blank(
            1,
            if new { None } else { Some(0) },
            vec![
                ("Kode", p.code.clone()),
                ("Nama proyek", p.name.clone()),
                ("Alamat proyek", p.address.clone()),
                ("Pemilik", p.owner.clone()),
                ("Konsultan", p.consultant.clone()),
                ("Kontraktor", p.contractor.clone()),
                ("Periode harga", p.period.clone()),
                ("Tanggal mulai", p.date.clone()),
                ("Profil", p.profile.clone()),
                ("Pemeriksa", p.reviewer.clone()),
                ("Biaya umum rekap (%)", raw(p.overhead)),
                ("Keuntungan rekap (%)", raw(p.profit)),
                ("Pajak (%)", raw(p.tax)),
                ("SMKK (Rp)", raw(p.smkk)),
                ("Kelipatan pembulatan", raw(p.rounding)),
                (
                    "Metode",
                    if p.round_down { "Ke bawah" } else { "Terdekat" }.into(),
                ),
                ("Catatan / acuan", p.notes.clone()),
            ],
        )
    }
    pub fn row(p: &Project, t: usize, i: Option<usize>) -> Self {
        match t {
            4 => {
                let r = i
                    .map(|k| p.resources[k].clone())
                    .unwrap_or_else(|| Resource {
                        kind: "Bahan".into(),
                        ..Default::default()
                    });
                Self::blank(
                    4,
                    i,
                    vec![
                        ("Kode HSD", r.code),
                        ("Nama sumber daya", r.name),
                        ("Satuan", r.unit),
                        ("Jenis", r.kind),
                        ("Harga (Rp)", raw(r.price)),
                        ("Sumber", r.source),
                    ],
                )
            }
            5 => {
                let a = i.map(|k| p.analyses[k].clone()).unwrap_or_default();
                let mut f = Self::blank(
                    5,
                    i,
                    vec![
                        ("Kode AHSP", a.code),
                        ("Nama pekerjaan", a.name),
                        ("Satuan", a.unit),
                        ("Kelompok", a.group),
                        ("Biaya umum dan keuntungan (%)", raw(a.overhead)),
                        ("Sumber", a.source),
                        (
                            "Pembulatan komponen",
                            if a.round_components {
                                "2 desimal"
                            } else {
                                "Penuh"
                            }
                            .into(),
                        ),
                    ],
                );
                f.parts = a
                    .components
                    .iter()
                    .map(|c| {
                        [
                            c.code.clone(),
                            raw(c.coef),
                            raw(if c.divisor > 0. { c.divisor } else { 1. }),
                        ]
                    })
                    .collect();
                f
            }
            _ => Self::item(p, i),
        }
    }
    pub fn item(p: &Project, index: Option<usize>) -> Self {
        let i = index.map(|k| p.items[k].clone()).unwrap_or_else(|| Item {
            code: format!("P-{:03}", p.items.len() + 1),
            unit: "LS".into(),
            group: "Umum".into(),
            source: "Input manual".into(),
            ..Default::default()
        });
        let mut f = Self::blank(
            2,
            index,
            vec![
                ("Kode WBS", i.code),
                ("Uraian", i.name),
                ("Satuan", i.unit),
                ("Kelompok", i.group),
                ("Lokasi", i.location),
                ("Kode AHSP", i.analysis),
                ("Harga langsung", raw(i.price)),
                ("Sumber harga", i.source),
                ("RAP per satuan", raw(i.rap)),
                (
                    "Volume pengganti",
                    i.override_qty.map(raw).unwrap_or_default(),
                ),
                ("Alasan penggantian", i.reason),
                (
                    "Target per minggu",
                    i.weekly
                        .iter()
                        .copied()
                        .map(raw)
                        .collect::<Vec<_>>()
                        .join(";"),
                ),
                ("WBS pendahulu", i.predecessor),
            ],
        );
        f.parts = i
            .details
            .iter()
            .map(|d| {
                if let Some((expr, rest)) = d.note.split_once(" = ") {
                    if expr.contains('*')
                        && expr
                            .split('*')
                            .try_fold(1., |v, x| num(x).map(|f| v * f))
                            .is_ok_and(|v| (v - d.qty).abs() < 1e-8)
                    {
                        return [
                            expr.into(),
                            d.location.clone(),
                            rest.split_once(" · ").map_or("", |t| t.1).into(),
                        ];
                    }
                }
                [raw(d.qty), d.location.clone(), d.note.clone()]
            })
            .collect();
        if index.is_none() {
            f.parts.push(["1".into(), "".into(), "Input manual".into()]);
        }
        f
    }
    pub fn actual(b: &Baseline) -> Self {
        Self::blank(
            6,
            None,
            vec![
                (
                    "Kode WBS",
                    b.items.first().map(|v| v.code.clone()).unwrap_or_default(),
                ),
                ("Minggu", String::new()),
                ("Volume periode", String::new()),
                ("Bukti ukur", String::new()),
                ("Pemeriksa", String::new()),
            ],
        )
    }
    pub fn base(n: usize) -> Self {
        Self::blank(7, None, vec![("Baseline", format!("Rencana {n}"))])
    }
    fn update(&self, p: &mut Project) -> Result<()> {
        let idx = self.index;
        let get = |k| self.s(k).to_owned();
        let mut code = get(0);
        ensure!(!code.is_empty(), "Isi kode / nama");
        match self.kind {
            1 => {
                if idx.is_none() {
                    *p = Project::default();
                }
                p.code = code;
                p.name = get(1);
                ensure!(!p.name.is_empty(), "Isi nama proyek");
                p.address = get(2);
                p.owner = get(3);
                p.consultant = get(4);
                p.contractor = get(5);
                p.period = get(6);
                p.date = get(7);
                p.profile = get(8);
                p.reviewer = get(9);
                p.overhead = self.n(10)?;
                p.profit = self.n(11)?;
                p.tax = self.n(12)?;
                p.smkk = self.n(13)?;
                p.rounding = self.n(14)?;
                p.round_down = self.s(15) == "Ke bawah";
                p.notes = get(16);
                ensure!(
                    [p.tax, p.overhead, p.profit]
                        .iter()
                        .all(|n| (0.0..=100.).contains(n))
                        && p.smkk >= 0.
                        && p.rounding >= 0.,
                    "Periksa tarif dan pembulatan"
                );
            }
            2 => {
                ensure!(
                    !p.items
                        .iter()
                        .enumerate()
                        .any(|(j, i)| Some(j) != idx && i.code.eq_ignore_ascii_case(&code)),
                    "Kode WBS dipakai"
                );
                let mut i = idx.map(|j| p.items[j].clone()).unwrap_or_else(|| Item {
                    id: id(),
                    ..Default::default()
                });
                if !i.bars.is_empty() {
                    ensure!(
                        get(2) == i.unit
                            && self.s(9).is_empty()
                            && self.parts.len() == i.details.len()
                            && self
                                .parts
                                .iter()
                                .zip(&i.details)
                                .all(|(a, b)| a[0] == raw(b.qty)
                                    && a[1] == b.location
                                    && a[2] == b.note),
                        "Ubah volume melalui Pembesian agar BBS tetap terhubung"
                    );
                }
                i.code = code;
                i.name = get(1);
                i.unit = get(2);
                i.group = get(3);
                i.location = get(4);
                i.analysis = get(5);
                i.price = self.n(6)?;
                i.source = get(7);
                i.rap = self.n(8)?;
                ensure!(
                    !i.name.is_empty() && !i.unit.is_empty() && i.price >= 0. && i.rap >= 0.,
                    "Periksa nama, satuan dan harga"
                );
                if !i.analysis.is_empty() {
                    ensure!(
                        p.analyses
                            .iter()
                            .any(|a| a.code == i.analysis && mapping::same(&a.unit,&i.unit)),
                        "Kode atau satuan AHSP tidak sesuai"
                    );
                }
                if self.clear_rules {
                    i.rules.clear();
                }
                ensure!(
                    self.unlink.is_empty() || i.rules.is_empty(),
                    "Matikan aturan otomatis sebelum melepas sumber"
                );
                for r in &mut i.readings {
                    if let Some(v) = self.decisions.get(&r.key) {
                        r.choice = *v;
                    }
                }
                i.readings.retain(|r| !self.unlink.contains(&r.key));
                ensure!(
                    i.readings.iter().all(|r| r.unit == i.unit),
                    "Satuan tidak cocok dengan model"
                );
                i.override_qty = if self.s(9).is_empty() {
                    None
                } else {
                    Some(self.n(9)?)
                };
                i.reason = get(10);
                ensure!(
                    i.override_qty.is_none() || !i.reason.is_empty(),
                    "Isi alasan penggantian"
                );
                i.predecessor = get(12);
                i.details = self
                    .parts
                    .iter()
                    .map(|r| {
                        let qty = r[0].split('*').try_fold(1., |a, b| num(b).map(|v| a * v))?;
                        ensure!(
                            qty.is_finite() && qty.abs() < 1e15,
                            "Kuantitas di luar batas"
                        );
                        Ok(Detail {
                            qty,
                            location: r[1].clone(),
                            note: if r[0].contains('*') {
                                format!("{} = {} · {}", r[0], fmt(qty), r[2])
                            } else {
                                r[2].clone()
                            },
                        })
                    })
                    .collect::<Result<_>>()?;
                ensure!(i.qty() >= 0., "Volume akhir negatif");
                i.weekly = self
                    .s(11)
                    .split(';')
                    .filter(|s| !s.trim().is_empty())
                    .map(num)
                    .collect::<Result<_>>()?;
                ensure!(
                    i.weekly.len() <= 520 && i.weekly.iter().all(|q| *q >= 0.),
                    "Periksa alokasi minggu"
                );
                if let Some(j) = idx {
                    let old = p.items[j].code.clone();
                    if i.code!=old{ensure!(!i.code.contains(';'),"WBS tidak boleh memuat titik koma");grid::rename_links(p,&HashMap::from([(old,i.code.clone())]));}
                    p.items[j] = i;
                } else {
                    p.items.push(i);
                }
            }
            4 => {
                if let Some(k) = idx {
                    code = p.resources[k].code.clone();
                    ensure!(
                        self.s(2) == p.resources[k].unit
                            || !p
                                .analyses
                                .iter()
                                .any(|a| a.components.iter().any(|c| c.code == code)),
                        "Satuan HSD yang sudah dipakai tidak boleh diubah"
                    );
                } else {
                    ensure!(
                        !p.resources
                            .iter()
                            .any(|r| r.code.eq_ignore_ascii_case(&code)),
                        "Kode HSD dipakai"
                    );
                }
                let r = Resource {
                    code,
                    name: get(1),
                    unit: get(2),
                    kind: get(3),
                    price: self.n(4)?,
                    source: get(5),
                };
                ensure!(
                    !r.name.is_empty()
                        && !r.unit.is_empty()
                        && !r.source.is_empty()
                        && r.price > 0.,
                    "Lengkapi nama, satuan, harga positif dan sumber"
                );
                if let Some(k) = idx {
                    p.resources[k] = r;
                } else {
                    p.resources.push(r);
                }
            }
            5 => {
                if let Some(k) = idx {
                    code = p.analyses[k].code.clone();
                    ensure!(
                        !p.items
                            .iter()
                            .any(|i| i.analysis == code && i.unit != self.s(2)),
                        "Satuan AHSP berbeda dari pekerjaan terkait"
                    );
                } else {
                    ensure!(
                        !p.analyses
                            .iter()
                            .any(|a| a.code.eq_ignore_ascii_case(&code)),
                        "Kode AHSP dipakai"
                    );
                }
                let mut a = Analysis {
                    code,
                    name: get(1),
                    unit: get(2),
                    group: get(3),
                    overhead: self.n(4)?,
                    source: get(5),
                    round_components: get(6) == "2 desimal",
                    ..Default::default()
                };
                ensure!(
                    !a.name.is_empty()
                        && !a.unit.is_empty()
                        && !self.parts.is_empty()
                        && (0.0..=100.).contains(&a.overhead),
                    "Periksa nama, satuan, tarif dan komponen"
                );
                for [key, coef, div] in &self.parts {
                    let c = Component {
                        code: key.trim().into(),
                        coef: num(coef)?,
                        divisor: num(div)?,
                    };
                    ensure!(
                        c.coef > 0.
                            && c.divisor > 0.
                            && p.resources.iter().any(|r| r.code == c.code && r.price > 0.),
                        "Periksa harga, kode dan koefisien {}",
                        key
                    );
                    a.components.push(c);
                }
                if let Some(k) = idx {
                    p.analyses[k] = a;
                } else {
                    p.analyses.push(a);
                }
            }
            6 => {
                let k = p
                    .baselines
                    .last()
                    .context("Belum ada baseline")?
                    .items
                    .iter()
                    .position(|i| i.code == code)
                    .context("WBS tidak ditemukan")?;
                p.record(k, self.s(1).parse()?, self.n(2)?, self.s(3), self.s(4))?;
            }
            _ => p.freeze(&code)?,
        }
        Ok(())
    }
}
impl App {
    pub fn edit(&mut self, ctx: &e::Context) {
        let mut f = self.form.take().unwrap();
        let t = f.kind;
        let mut close = false;
        e::Modal::new("editor".into()).show(ctx,|ui|{
 ui.set_width(735.);
 title(ui,match t{1=>crate::locale::tr("Identitas dan profil biaya"),2=>crate::locale::tr("Pekerjaan dan bukti volume"),4=>crate::locale::tr("Harga satuan dasar"),5=>crate::locale::tr("Analisis harga satuan"),6=>crate::locale::tr("Opname mingguan"),_=>crate::locale::tr("Simpan baseline")});
 hint(ui,crate::locale::tr("Desimal memakai koma, tanpa titik ribuan. Contoh 0,25 dan 150000."));
 e::ScrollArea::vertical().id_salt("entry").max_height((ctx.screen_rect().height()-220.).max(325.)).show(ui,|ui|{
 ui.set_width(710.);
 e::Grid::new("fields").num_columns(2).min_col_width(180.).show(ui,|ui|{for(n,(k,v)) in f.fields.iter_mut().enumerate(){
 ui.label(crate::locale::tr(*k));let choices:&[&str]=match *k{"Jenis"=>&["Upah","Bahan","Alat"],"Profil"=>&["Konsultan","Kontraktor","Pemerintah","Kustom"],"Metode"=>&["Ke bawah","Terdekat"],"Pembulatan komponen"=>&["Penuh","2 desimal"],_=>&[]};
 if !choices.is_empty(){e::ComboBox::from_id_salt(k.to_string()).selected_text(crate::locale::tr(&*v)).show_ui(ui,|ui|{for ch in choices{ui.selectable_value(v,ch.to_string(),crate::locale::tr(*ch));}});}
 else{ui.add_enabled(!(n==0&&f.index.is_some()&&(t==4||t==5)),e::TextEdit::singleline(v).desired_width(492.).hint_text(match *k{"Kode AHSP"=>crate::locale::tr("Kosongkan jika memakai harga langsung"),"Volume pengganti"=>crate::locale::tr("Kosongkan untuk menjumlahkan sumber"),"Target per minggu"=>crate::locale::tr("Contoh 0;15;15"),"WBS pendahulu"=>crate::locale::tr("Contoh 1.1, atau kosong"),"Tanggal mulai"=>"YYYY-MM-DD",_=>""}));}ui.end_row();}});
 if t==2||t==5{
 ui.separator();let choose=t==2;
 ui.add(e::TextEdit::singleline(&mut f.query).hint_text(if choose{crate::locale::tr("Cari dan pilih AHSP untuk pekerjaan…")}else{crate::locale::tr("Cari sumber daya untuk ditambahkan…")}).desired_width(610.));
 if !f.query.is_empty(){let q=f.query.to_lowercase();let mut picked=false;
 if choose{for a in self.p.analyses.iter().filter(|a|format!("{} {}",a.code,a.name).to_lowercase().contains(&q)).take(7){if ui.button(format!("{}  ·  {}  /  {}",a.code,a.name,a.unit)).clicked(){f.fields[5].1=a.code.clone();f.fields[2].1=a.unit.clone();if f.fields[1].1.is_empty(){f.fields[1].1=a.name.clone();}picked=true;}}}
 else{for r in self.p.resources.iter().filter(|r|format!("{} {}",r.code,r.name).to_lowercase().contains(&q)).take(7){if ui.button(format!("{}  ·  {}  /  {}  ·  {}",r.code,r.name,r.unit,rp(r.price))).clicked(){f.parts.push([r.code.clone(),"1".into(),"1".into()]);picked=true;}}}
 if picked{f.query.clear();}}
 if choose{if let Some(i)=f.index.map(|j|&self.p.items[j]){
 if !i.rules.is_empty(){ui.checkbox(&mut f.clear_rules,format!("Matikan {} aturan otomatis dan pertahankan sumber saat ini",i.rules.len()));}
 for r in &i.readings{
 if r.conflict(){ui.horizontal_wrapped(|ui|{
 ui.colored_label(WARN,format!("ID {}  •  Selisih {} {}",r.element_id,fmt(r.qty-r.calculated().unwrap()),r.unit));
 let choice=f.decisions.entry(r.key.clone()).or_insert(r.choice);
 ui.selectable_value(choice,1,format!("Revit {}",fmt(r.qty)));
 ui.selectable_value(choice,2,format!("Dimensi {}",fmt(r.calculated().unwrap())));
 });}
 ui.horizontal(|ui|{ui.label(format!("{} {}  {} · {}",fmt(r.value()),r.unit,r.label,r.level)).on_hover_text(&r.source);if r.stale{ui.colored_label(WARN,crate::locale::tr("Perlu tinjau"));}
 if ui.button(crate::locale::tr("Sorot")).clicked(){if let(Some(s),Some(path))=(&self.snap,&self.rev_file){if let Err(e)=s.request(path,Some(&r.key)){f.err=e.to_string();}}else{f.err="Hubungkan model terlebih dahulu".into();}}
 let mut remove=f.unlink.contains(&r.key);if ui.checkbox(&mut remove,crate::locale::tr("Lepas")).changed(){if remove{f.unlink.insert(r.key.clone());}else{f.unlink.remove(&r.key);}}});}
 }hint(ui,crate::locale::tr("Rincian manual  /  volume atau dimensi (3*4*2), lokasi, bukti ukur. m² = P*L, m³ = P*L*T. Tambahkan *jumlah*koefisien jika diperlukan. Minus untuk pengurangan."));}
 else{hint(ui,crate::locale::tr("Kode HSD  /  koefisien  /  pembagi konversi. Nilai standar pembagi adalah 1."));}
 let mut remove=None;let mut subtotal=0.;
 for(k,part)in f.parts.iter_mut().enumerate(){ui.push_id(k,|ui|{ui.horizontal(|ui|{for(n,v)in part.iter_mut().enumerate(){ui.add(e::TextEdit::singleline(v).desired_width(if choose{[130.,155.,279.][n]}else{[275.,120.,120.][n]}));}
 if ui.button(crate::locale::tr("Hapus")).clicked(){remove=Some(k);}});
 if !choose{if let Some(r)=self.p.resources.iter().find(|r|r.code==part[0]){let amount=r.price*num(&part[1]).unwrap_or_default()/num(&part[2]).unwrap_or(1.).max(0.0000001);subtotal+=amount;hint(ui,format!("{}   ·   {}/{}    =    {}",r.name,rp(r.price),r.unit,rp(amount)));}}});}
 if let Some(j)=remove{f.parts.remove(j);}
 if ui.button(if choose{"+ Rincian manual"}else{"+ Komponen HSD"}).clicked(){f.parts.push(if choose{["".into(),"".into(),"".into()]}else{["".into(),"1".into(),"1".into()]});}
 if !choose{ui.strong(format!("Perkiraan HSP   {}",rp(subtotal*(1.+f.n(4).unwrap_or_default()/100.))));}
 }
 });
 if !f.err.is_empty(){ui.colored_label(WARN,&f.err);}
 ui.separator();ui.horizontal(|ui|{
 if btn(ui,crate::locale::tr("Simpan")){let mut p=self.p.clone();
 let result=f.update(&mut p).and_then(|_|{if t==1&&f.index.is_none(){self.replace(p,None);Ok(())}else{if t==2&&f.index.is_none(){self.selected=p.items.len()-1;}
 self.commit(p,&format!("{} · {}",match t{1=>"Data proyek",2=>"Pekerjaan",4=>"Harga",5=>"Analisis",6=>"Opname",_=>"Baseline"},f.s(0)))}});match result{Ok(_)=>close=true,Err(e)=>f.err=e.to_string()}}
 if ui.button(crate::locale::tr("Batal")).clicked(){close=true;}
 if let Some(idx)=f.index.filter(|_|matches!(t,2|4|5)){if ui.button(crate::locale::tr("Hapus baris")).clicked()&&confirm(crate::locale::tr("Hapus baris ini? Riwayat proyek tersimpan tetap tersedia.")){let mut p=self.p.clone();
 let ok=match t{2=>{if p.items.iter().any(|row|row.predecessor.split(';').any(|v|v.trim()==p.items[idx].code))||p.baselines.iter().any(|b|b.items.iter().any(|i|i.id==p.items[idx].id)){false}else{p.items.remove(idx);true}},
 4=>{if p.analyses.iter().any(|a|a.components.iter().any(|c|c.code==p.resources[idx].code)){false}else{p.resources.remove(idx);true}},
 _=>{if p.items.iter().any(|i|i.analysis==p.analyses[idx].code){false}else{p.analyses.remove(idx);true}}};
 if ok{match self.commit(p,"Hapus baris"){Ok(_)=>close=true,Err(e)=>f.err=e.to_string()}}else{f.err="Baris masih dirujuk pekerjaan, AHSP, atau baseline.".into();}}}
 });});
        if !close {
            self.form = Some(f);
        }
    }
}
