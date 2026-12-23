use super::*;
fn changed(p: &Project, q: &Project) -> bool {
    if p.resources != q.resources
        || p.analyses != q.analyses
        || p.overhead != q.overhead
        || p.profit != q.profit
        || p.smkk != q.smkk
        || p.rounding != q.rounding
        || p.round_down != q.round_down
        || p.tax != q.tax
        || p.period != q.period
    {
        return true;
    }
    let before: HashMap<_, _> = p.items.iter().map(|i| (&i.id, i)).collect();
    q.items.iter().any(|i| {
        before.get(&i.id).is_none_or(|v| {
            v.price != i.price || v.analysis != i.analysis || v.unit != i.unit || v.rap != i.rap
        })
    }) || q.items.len() != p.items.len()
}
impl App {
    pub fn rate_guard(&self, p: &Project) -> Result<()> {
        ensure!(
            !self.p.rates_locked || !changed(&self.p, p),
            "Harga dikunci. Buka kunci di Data proyek sebelum mengubah tarif atau susunan pekerjaan."
        );
        Ok(())
    }
    pub fn price_panel(&mut self, ui: &mut Ui) {
        card(ui, |ui| {
            let locked = self.p.rates_locked;
            ui.horizontal_wrapped(|ui|{
 let label=match (locked,self.tools.english){(true,true)=>"Unlock rates",(false,true)=>"Lock rates",(true,false)=>"Buka kunci harga",_=>"Kunci harga"};
 if btn(ui,label)&&confirm(if locked{"Buka kunci harga proyek untuk revisi?"}else{"Kunci harga dasar, koefisien, tarif biaya dan komposisi pekerjaan? Volume dan opname masih dapat berubah."}){
 let mut p=self.p.clone();p.rates_locked=!locked;
 if let Err(err)=self.commit(p,label){self.fail(err);}
 }
 hint(ui,if self.tools.english{"Protects rates and line items against accidental edits. Quantities and progress can still change."}else{"Melindungi harga dan daftar pekerjaan dari perubahan tidak sengaja. Volume dan progres tetap dapat diperbarui."});
 });
        });
    }
}
#[test]
fn price_changes() {
    let mut p = demo();
    p.rates_locked = true;
    let mut q = p.clone();
    q.items[0].details[0].qty += 2.;
    assert!(!changed(&p, &q));
    q.resources[1].price += 1.;
    assert!(changed(&p, &q));
    q = p.clone();
    q.analyses[0].components[0].coef += 0.1;
    assert!(changed(&p, &q));
    q = p.clone();
    q.items[0].price += 1.;
    assert!(changed(&p, &q));
    q = p.clone();
    q.items.swap(0, 1);
    assert!(!changed(&p, &q));
}
