use super::*;

type Cells = [String; 8];
const COSTS: [&str; 8] = [
    "WBS",
    "Uraian",
    "Kelompok",
    "Lokasi",
    "Sat.",
    "Volume",
    "Harga satuan",
    "RAP / sat.",
];
const RATES: [&str; 8] = [
    "Kode",
    "Nama",
    "Jenis",
    "Sumber",
    "Sat.",
    "Harga dasar",
    "",
    "",
];
const WIDTH: [f32; 8] = [102., 258., 156., 155., 62., 115., 145., 125.];
pub struct Sheet {
    rates: bool,
    rows: Vec<Cells>,
    base: Vec<Cells>,
    order: Vec<usize>,
    query: String,
    error: String,
    scale: bool,
    drag: Option<usize>,
    pending: Option<Project>,
    changed: usize,
}
fn simple(i: &Item) -> bool {
    i.readings.is_empty()
        && i.rules.is_empty()
        && i.bars.is_empty()
        && i.override_qty.is_none()
        && i.details.len() <= 1
        && i.details.first().is_none_or(|d| !d.note.contains(" = "))
}
pub fn rename_links(p: &mut Project, renames: &HashMap<String, String>) {
    for i in &mut p.items {
        if i.predecessor
            .split(';')
            .any(|v| renames.contains_key(v.trim()))
        {
            i.predecessor = i
                .predecessor
                .split(';')
                .map(|x| {
                    renames
                        .get(x.trim())
                        .map(|s| s.as_str())
                        .unwrap_or(x.trim())
                })
                .collect::<Vec<_>>()
                .join(";");
        }
    }
}
impl Sheet {
    pub fn new(p: &Project, rates: bool) -> Self {
        let rows: Vec<Cells> = if rates {
            p.resources
                .iter()
                .map(|v| {
                    [
                        v.code.clone(),
                        v.name.clone(),
                        v.kind.clone(),
                        v.source.clone(),
                        v.unit.clone(),
                        raw(v.price),
                        String::new(),
                        String::new(),
                    ]
                })
                .collect()
        } else {
            p.items
                .iter()
                .map(|i| {
                    [
                        i.code.clone(),
                        i.name.clone(),
                        i.group.clone(),
                        i.location.clone(),
                        i.unit.clone(),
                        raw(i.qty()),
                        raw(p.hsp(i)),
                        raw(i.rap),
                    ]
                })
                .collect()
        };
        Self {
            rates,
            order: (0..rows.len()).collect(),
            base: rows.clone(),
            rows,
            query: String::new(),
            error: String::new(),
            scale: false,
            drag: None,
            pending: None,
            changed: 0,
        }
    }
    fn locked(&self, p: &Project, k: usize, c: usize) -> bool {
        if self.rates {
            return p.rates_locked || !matches!(c, 1 | 3 | 5);
        }
        if p.rates_locked && matches!(c, 4 | 6 | 7) {
            return true;
        }
        let i = &p.items[k];
        match c {
            4 => {
                !simple(i)
                    || !i.analysis.is_empty()
                    || p.baselines
                        .iter()
                        .any(|b| b.items.iter().any(|v| v.id == i.id))
            }
            5 => !simple(i),
            6 => !i.analysis.is_empty(),
            _ => false,
        }
    }
    fn apply(&self, p: &Project) -> Result<Project> {
        let mut q = p.clone();
        let mut renames = HashMap::new();
        let mut codes = HashSet::new();
        for (k, (r, b)) in self.rows.iter().zip(&self.base).enumerate() {
            let txt = |j: usize| r[j].trim().to_string();
            let val = |j: usize| num(&r[j]).with_context(|| format!("{} • {}", b[0], r[j]));
            if !self.rates {
                ensure!(codes.insert(txt(0).to_uppercase()), "WBS ganda {}", txt(0));
            }
            if r == b {
                continue;
            }
            for j in 0..8 {
                ensure!(
                    r[j] == b[j] || !self.locked(p, k, j),
                    "Sel terkunci pada {}",
                    b[0]
                );
            }
            ensure!(!txt(1).is_empty(), "Nama kosong pada {}", b[0]);
            if self.rates {
                let v = &mut q.resources[k];
                v.name = txt(1);
                v.source = txt(3);
                v.price = val(5)?;
                ensure!(
                    v.price > 0. && !v.source.is_empty(),
                    "{} memerlukan harga positif dan sumber",
                    v.code
                );
                continue;
            }
            let i = &mut q.items[k];
            i.name = txt(1);
            i.group = txt(2);
            i.location = txt(3);
            if b[0] != r[0] {
                ensure!(
                    !txt(0).is_empty() && !txt(0).contains(';'),
                    "WBS tidak valid"
                );
                renames.insert(i.code.clone(), txt(0));
                i.code = txt(0);
            }
            if r[4] != b[4] {
                ensure!(!txt(4).is_empty(), "Satuan kosong");
                i.unit = txt(4);
            }
            if r[5] != b[5] {
                let qty = val(5)?;
                ensure!(qty > 0., "{} memerlukan volume positif", i.code);
                if !i.weekly.is_empty() && (i.qty() - qty).abs() > 1e-7 {
                    let sum = i.weekly.iter().sum::<f64>();
                    ensure!(
                        self.scale && sum > 0. && i.weekly.iter().all(|v| *v >= 0.),
                        "{} memiliki jadwal. Aktifkan alokasi proporsional atau ubah rincian secara terpisah.",
                        i.code
                    );
                    for v in &mut i.weekly {
                        *v = *v / sum * qty;
                    }
                }
                if i.details.is_empty() {
                    i.details.push(Detail {
                        qty,
                        note: "Input manual".into(),
                        ..Default::default()
                    });
                } else {
                    i.details[0].qty = qty;
                }
            }
            if r[6] != b[6] {
                i.price = val(6)?;
                ensure!(i.price > 0., "Harga harus positif");
                i.source = "Harga langsung • editor RAB".into();
            }
            if r[7] != b[7] {
                i.rap = val(7)?;
                ensure!(i.rap >= 0., "RAP negatif");
            }
        }
        if !self.rates {
            rename_links(&mut q, &renames);
            let mut items: Vec<_> = q.items.drain(..).map(Some).collect();
            for &idx in &self.order {
                q.items.push(items[idx].take().context("Urutan ganda")?);
            }
        }
        ensure!(q != *p, "Belum ada perubahan");
        ensure!(q.total().is_finite(), "Jumlah terlalu besar");
        Ok(q)
    }
    fn dirty(&self) -> bool {
        self.base != self.rows || self.order.iter().enumerate().any(|(j, k)| j != *k)
    }
}
impl App {
    pub fn show_sheet(&mut self, ctx: &e::Context) {
        let mut grid = self.sheet.take().unwrap();
        let mut close = false;
        e::Modal::new("sheet5d".into()).show(ctx,|ui|{
 ui.set_width((ctx.screen_rect().width()-100.).clamp(550.,1370.));
 let en=self.tools.english;
 title(ui,match(grid.rates,en){(true,true)=>"Unit price editor",(true,false)=>"Editor harga dasar",(false,true)=>"Estimate editor",_=>"Editor RAB"});
 if let Some(q)=&grid.pending{
 ui.label(format!("{}   •   {} → {}   •   Δ {}",grid.changed,rp(self.total),rp(q.total()),rp(q.total()-self.total)));
 ui.label(if en{"Review before applying. The baseline stays unchanged."}else{"Tinjau sebelum menyimpan. Baseline tetap."});
 e::ScrollArea::vertical().max_height(310.).show(ui,|ui|{
 for (j,&k) in grid.order.iter().enumerate(){
 let r=&grid.rows[k];let b=&grid.base[k];
 if j!=k||r!=b{
 ui.strong(format!("{}   •   {}",r[0],r[1]));
 if k!=j{ui.label(format!("{} → {}",k+1,j+1));}
 for c in 0..8{if r[c]!=b[c]{ui.label(format!("{}    {} → {}",locale::tr(if grid.rates{RATES[c]}else{COSTS[c]}),b[c],r[c]));}}
 }
 }
 });
 ui.horizontal(|ui|{if ui.button(if en{"Back"}else{"Kembali"}).clicked(){grid.pending=None;}
 if btn(ui,if en{"Apply revision"}else{"Terapkan revisi"}){if let Some(q)=grid.pending.take(){match self.commit(q,"Revisi tabel"){Ok(())=>{self.tools.group.clear();self.ws=Default::default();close=true},Err(e)=>grid.error=e.to_string()}}}});
 }else{
 ui.horizontal_wrapped(|ui|{
 ui.add(e::TextEdit::singleline(&mut grid.query).hint_text(if en{"Find"}else{"Cari kode atau uraian"}));
 if !grid.rates{ui.checkbox(&mut grid.scale,if en{"Rescale weekly targets"}else{"Alokasi mingguan proporsional"});}
 if btn(ui,if en{"Review changes"}else{"Tinjau perubahan"}){match grid.apply(&self.p){
 Ok(p)=>{grid.changed=grid.order.iter().enumerate().filter(|(j,k)|*j!=**k||grid.rows[**k]!=grid.base[**k]).count();grid.error.clear();grid.pending=Some(p);},Err(e)=>grid.error=format!("{e:#}")}}
 if ui.button(if en{"Cancel"}else{"Batal"}).clicked()&&(!grid.dirty()||confirm(locale::tr("Batalkan semua perubahan tabel?"))){close=true;}
 });
 hint(ui,if en{"Tab to move. Use decimal commas. Drag a row number to reorder. Linked values are locked."}else{"Tab untuk berpindah. Gunakan koma desimal tanpa pemisah ribuan. Seret nomor untuk mengurutkan. Nilai tertaut dikunci."});
 let query=grid.query.trim().to_lowercase();let list:Vec<_>=grid.order.iter().copied().filter(|k|query.is_empty()||grid.base[*k].iter().any(|s|s.to_lowercase().contains(&query))).collect();
 let mut target=None;let n=if grid.rates{6}else{8};
 e::ScrollArea::horizontal().id_salt("cellx").show(ui,|ui|{
 ui.set_min_width(WIDTH[..n].iter().sum::<f32>()+195.);
 ui.horizontal(|ui|{ui.add_sized([48.,23.],e::Label::new("No."));for j in 0..n{let h=if grid.rates{RATES[j]}else{COSTS[j]};ui.add_sized([WIDTH[j],23.],e::Label::new(T::new(crate::locale::tr(h)).strong()));}});
 e::ScrollArea::vertical().id_salt(("celly",&query)).max_height((ctx.screen_rect().height()-310.).max(170.)).show_rows(ui,32.,list.len(),|ui,range|{
 for j in range{let k=list[j];ui.push_id(k,|ui|{
 let rr=ui.horizontal(|ui|{
 let handle=ui.add_sized([48.,30.],e::Label::new((j+1).to_string()).sense(e::Sense::drag()));
 if !grid.rates&&query.is_empty()&&handle.drag_started(){grid.drag=Some(k);}
 for c in 0..n{
 if grid.locked(&self.p,k,c){ui.add_sized([WIDTH[c],30.],e::Label::new(T::new(&grid.rows[k][c]).weak()).truncate()).on_hover_text(locale::tr("Nilai tertaut • gunakan editor rincian atau AHSP"));}
 else{
 let changed=grid.rows[k][c]!=grid.base[k][c];
 let color=if changed{accent(ui)}else{ui.visuals().text_color()};
 ui.add_sized([WIDTH[c],30.],e::TextEdit::singleline(&mut grid.rows[k][c]).id_salt((k,c)).text_color(color));
 }
 }
 }).response;
 if grid.drag.is_some()&&rr.contains_pointer(){ui.painter().hline(rr.rect.x_range(),rr.rect.bottom(),(2.,accent(ui)));target=Some(j);}
 });}
 });});
 if ctx.input(|i|i.pointer.any_released()){
 if let (Some(k),Some(j))=(grid.drag.take(),target){if let Some(src)=grid.order.iter().position(|x|*x==k){grid.order.remove(src);grid.order.insert(j,k);}}
 }
 }
 if !grid.error.is_empty(){ui.colored_label(WARN,&grid.error);}
 });
        if !close {
            self.sheet = Some(grid);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edit_preserves_links() {
        let mut p = demo();
        p.items[1].predecessor = "1.1; 3.4".into();
        let mut g = Sheet::new(&p, false);
        g.rows[0][0] = "X".into();
        g.rows[0][5] = "2".into();
        assert!(g.apply(&p).is_err());
        g.scale = true;
        g.order.swap(0, 1);
        let q = g.apply(&p).unwrap();
        assert_eq!(q.items[0].predecessor, "X;3.4");
        assert_eq!(q.items[1].weekly, vec![2., 0.]);
        assert_eq!(q.baselines, p.baselines);
        g.rows[1][5] = "5".into();
        assert!(g.apply(&p).is_err());
        g.rows[1] = g.base[1].clone();
        g.rows[1][6] = "1".into();
        assert!(g.apply(&p).is_err());
    }
    #[test]
    fn prices_recalculate() {
        let p = demo();
        let mut g = Sheet::new(&p, true);
        g.rows[1][5] = "144000".into();
        let q = g.apply(&p).unwrap();
        assert_eq!(q.direct() - p.direct(), 30000.);
        assert_eq!(q.baselines, p.baselines);
        g.rows[1][5] = "0".into();
        assert!(g.apply(&p).is_err());
    }
    #[test]
    fn modal() {
        let ctx = e::Context::default();
        let mut a = App::new(&ctx);
        a.p = demo();
        a.path = None;
        for rates in [true, false] {
            a.sheet = Some(Sheet::new(&a.p, rates));
            let _ = ctx.run(Default::default(), |ctx| a.show_sheet(ctx));
        }
    }
}
