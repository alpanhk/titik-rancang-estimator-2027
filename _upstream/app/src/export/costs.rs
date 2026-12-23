use super::*;
use std::collections::{BTreeMap, HashMap};
pub(super) fn write(b: &mut Book) -> Result<()> {
    let p = b.p;
    let mut groups: BTreeMap<String, u32> = BTreeMap::new();
    for (i, x) in p.items.iter().enumerate() {
        groups.entry(x.group.to_lowercase()).or_insert(row(i));
    }
    let mut grup_jumlah: BTreeMap<String, f64> = BTreeMap::new();
    for x in &p.items {
        *grup_jumlah.entry(x.group.to_lowercase()).or_insert(0.) += p.hsp(x) * x.qty();
    }
    let t = end(groups.len()) + 1;
    let s=b.sheet("Rekap","Rekapitulasi anggaran biaya","Nilai per kelompok sebelum biaya tambahan. Biaya umum dan keuntungan dihitung dari jumlah pekerjaan.",&[14,35,18,27],&["Urutan","Kelompok / komponen","Porsi / tarif","Jumlah (Rp)"],t+12)?;
    for (i, &src) in groups.values().enumerate() {
        let r = row(i);
        num(s, r, 1, (i + 1) as f64, "00", false)?;
        let g = &p.items[(src - 7) as usize].group;
        text(s, r, 2, if g.is_empty() { "Tanpa kelompok" } else { g })?;
        line(s, r, &[(g, 30)])?;
        let gj = grup_jumlah.get(&g.to_lowercase()).copied().unwrap_or(0.);
        let porsi = if p.direct() > 0. { gj / p.direct() } else { 0. };
        cached(s, r, 3, &format!(r#"IFERROR(E{r}/E{t},"")"#), porsi, PCT, &TEXT)?;
        let e = end(p.items.len());
        cached(
            s,
            r,
            4,
            &format!("SUMPRODUCT(--(RAB!D7:D{e}=RAB!D{src}),RAB!J7:J{e})"),
            grup_jumlah.get(&g.to_lowercase()).copied().unwrap_or(0.),
            RP,
            &TEXT,
        )?;
    }
    let e_rab = end(p.items.len());
for (i,(label,f)) in [
("Jumlah pekerjaan",format!("SUM(E7:E{})",t-1)),
("Biaya umum",format!("E{t}*D{}/100",t+1)),
("Keuntungan",format!("E{t}*D{}/100",t+2)),
("Penerapan SMKK","SMKK!F7".into()),
("Dasar pengenaan pajak",format!("SUM(E{t}:E{})-SUMPRODUCT(RAB!N7:N{e_rab},RAB!J7:J{e_rab})",t+3)),
("Pajak",format!("E{}*D{}/100",t+4,t+5)),
("Sebelum pembulatan",format!("SUM(E{t}:E{})+E{}",t+3,t+5)),
("Selisih pembulatan",format!("E{}-E{}",t+8,t+6)),
("Nilai akhir",format!("IF(Proyek!C24>0,IF(Proyek!C25=1,INT(E{}/Proyek!C24),ROUND(E{}/Proyek!C24,0))*Proyek!C24,E{})",t+6,t+6,t+6)),
].iter().enumerate(){
let r=t+i as u32;
let st=if [0,4,6,8].contains(&i){&*TOT}else{&*TEXT};
s.set_row_height(r-1,24)?;
band(s,r,1,2,label,st)?;
if [1,2,5].contains(&i){let tarif=match i{1=>p.overhead,2=>p.profit,_=>p.tax};cached(s,r,3,&format!("Proyek!C{}",match i{1=>20,2=>21,_=>22}),tarif,RATE,&TEXT)?;}else{s.write_blank(r-1,3,st)?;}
let nilai=match i{0=>p.direct(),1=>p.direct()*p.overhead/100.,2=>p.direct()*p.profit/100.,3=>p.smkk,4=>p.tax_base(),5=>p.tax_base()*p.tax/100.,6=>(p.direct()*(1.+(p.overhead+p.profit)/100.)+p.smkk)+p.tax_base()*p.tax/100.,7=>p.total()-((p.direct()*(1.+(p.overhead+p.profit)/100.)+p.smkk)+p.tax_base()*p.tax/100.),_=>p.total()};cached(s,r,4,f,nilai,RP,st)?;
}
    band(s, t + 10, 1, 4, "Terbilang dalam rupiah penuh", &NOTE)?;
    band(s, t + 11, 1, 4, "", &TEXT)?;
    s.write_formula_with_format(t + 10, 1, "Terbilang!B14", &TEXT.clone().set_bold())?
        .set_row_height(t + 10, 58)?;
    let cover = b.wb.worksheet_from_name("Sampul")?;
    cached(
        cover,
        16,
        1,
        &format!("Rekap!E{}", t + 8),
        p.total(),
        RP,
        &plain().set_font_size(20).set_bold().set_font_color(SEA),
    )?;
    rab(b)?;
    wbs_recap(b, t)?;
    audit_register(b)?;
    tkdn(b)?;
    boq(b)?;
    volume(b)?;
    prices(b)?;
    spelling(b, t + 8)?;
    let s=b.sheet("SMKK","Biaya penerapan SMKK","Anggaran tunggal dari profil proyek. Rincian alokasi di bawah digunakan untuk mencocokkan pagu, tanpa penambahan kedua.",&[15,36,12,15,23,24,30],&["Kode","Kebutuhan","Satuan","Volume","Jumlah (Rp)","Harga satuan","Dasar / bukti"],21)?;
    labels(s, 7, 1, &["SMKK", "Pagu keselamatan konstruksi", "LS"])?;
    num(s, 7, 4, 1., "0", false)?;
    fx(s, 7, 5, "E7*G7", RP)?;
    fx(s, 7, 6, "Proyek!C23", RP)?;
    text(s, 7, 7, "Profil proyek")?;
    band(
        s,
        9,
        1,
        7,
        "Rincian alokasi untuk diisi sesuai lingkup proyek",
        &TOT,
    )?;
    for r in 10..20 {
        for c in [1, 2, 3, 4, 6, 7] {
            blank(
                s,
                r,
                c,
                match c {
                    4 => Q,
                    6 => RP,
                    _ => "",
                },
            )?;
        }
        s.set_row_height(r - 1, 25)?;
        fx(
            s,
            r,
            5,
            format!(r#"IF(COUNT(E{r},G{r})<2,"",E{r}*G{r})"#),
            RP,
        )?;
    }
    band(s, 20, 1, 4, "Jumlah rincian", &TOT)?;
    fx(s, 20, 5, "SUM(F10:F19)", RP)?;
    band(s, 21, 1, 4, "Sisa pagu", &TOT)?;
    fx(s, 21, 5, "F7-F20", RP)?;
    Ok(())
}
fn rab(b: &mut Book) -> Result<()> {
    let p = b.p;
    let e = end(p.items.len());
    let analisis_idx: HashMap<&str, usize> = p
        .analyses
        .iter()
        .enumerate()
        .map(|(j, a)| (a.code.as_str(), j))
        .collect();
    let s=b.sheet("RAB","Rencana anggaran biaya","Pilih WBS untuk menelusuri volume. Harga langsung dan RAP per satuan dapat diisi di kolom L dan M. Kolom N adalah flag [NONPPN] numerik (1/0) menurut semantik mesin yang sama dengan dasar pajak. Angka menggunakan presisi penuh.",&[13,37,20,19,9,15,16,21,23,25,21,21,12],&["WBS","Pekerjaan","Kelompok","Lokasi","Satuan","Volume","Kode AHSP","HSP (Rp)","Jumlah (Rp)","Sumber","Harga langsung","RAP / satuan","NONPPN (1/0)"],e+1)?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        jump(s, r, 1, "Volume", &format!("B{r}"), &x.code)?;
        labels(s, r, 2, &[&x.name, &x.group, &x.location, &x.unit])?;
        cached(s, r, 6, &format!("Volume!J{r}"), x.qty(), Q, &TEXT)?;
        let price = if x.analysis.is_empty() {
            text(s, r, 7, "")?;
            num(s, r, 11, x.price, RP, true)?;
            format!("L{r}")
        } else if let Some(j) = analisis_idx.get(x.analysis.as_str()).copied() {
            jump(s, r, 7, "HSP", &format!("B{}", row(j)), &x.analysis)?;
            format!("HSP!I{}", row(j))
        } else {
            text(s, r, 7, &x.analysis)?;
            "0".to_string()
        };
        cached(s, r, 8, &price, p.hsp(x), RP, &TEXT)?;
        cached(
            s,
            r,
            9,
            &format!("G{r}*I{r}"),
            x.qty() * p.hsp(x),
            RP,
            &TEXT,
        )?;
        text(s, r, 10, &x.source)?;
        num(
            s,
            r,
            13,
            if crate::Project::has_nonppn(x) { 1. } else { 0. },
            "0",
            false,
        )?;
        if x.rap != 0. {
            num(s, r, 12, x.rap, RP, true)?;
        } else {
            blank(s, r, 12, RP)?;
        }
        line(
            s,
            r,
            &[
                (&x.name, 31),
                (&x.code, 11),
                (&x.group, 16),
                (&x.location, 16),
                (&x.analysis, 13),
                (&x.source, 21),
            ],
        )?;
    }
    band(s, e + 1, 1, 8, "Jumlah pekerjaan", &TOT)?;
    cached(s, e + 1, 9, &format!("SUM(J7:J{e})"), p.direct(), RP, &TOT)?;
    s.set_row_height(e, 25)?;
    Ok(())
}
fn volume(b: &mut Book) -> Result<()> {
    let p = b.p;
    let cnt = p
        .items
        .iter()
        .map(|x| (x.details.len() + x.readings.len()).max(1))
        .sum();
    let s=b.sheet("Rincian","Bukti perhitungan volume","Kuantitas manual bertanda negatif mengurangi volume. Nilai model berasal dari pembacaan elemen. Data lama perlu disinkronkan.",&[14,32,14,22,12,17,37,41,18],&["WBS","Pekerjaan","Sumber","Lokasi / level","Satuan","Kuantitas","Catatan / metode","Identitas elemen","Status"],end(cnt))?;
    let mut r = 7;
    let mut ranges = vec![];
    for x in &p.items {
        let start = r;
        for y in &x.readings {
            labels(s, r, 1, &[&x.code, &x.name, "Revit", &y.level, &y.unit])?;
            num(s, r, 6, y.value(), Q, false)?;
            let label = format!("{}  {}", y.label, y.source);
            labels(
                s,
                r,
                7,
                &[
                    &label,
                    &y.key,
                    if y.stale {
                        "Data lama"
                    } else if y.unit != x.unit {
                        "Cek satuan"
                    } else {
                        "Model"
                    },
                ],
            )?;
            line(
                s,
                r,
                &[(&x.name, 27), (&label, 32), (&y.key, 35), (&y.level, 18)],
            )?;
            r += 1;
        }
        for y in &x.details {
            labels(s, r, 1, &[&x.code, &x.name, "Manual", &y.location, &x.unit])?;
            num(s, r, 6, y.qty, Q, true)?;
            text(s, r, 7, &y.note)?;
            line(s, r, &[(&x.name, 27), (&y.note, 31), (&y.location, 18)])?;
            r += 1;
        }
        if r == start {
            labels(s, r, 1, &[&x.code, &x.name, "Manual", &x.location, &x.unit])?;
            blank(s, r, 6, Q)?;
            text(s, r, 9, "Belum diisi")?;
            line(s, r, &[(&x.name, 27)])?;
            r += 1;
        }
        ranges.push((start, r - 1));
    }
    let s=b.sheet("Volume","Backup volume pekerjaan","Pilih WBS untuk melihat bukti. Angka pengganti, termasuk nol, mengesampingkan hasil ukur sampai sel dikosongkan.",&[14,35,11,16,16,16,16,16,16,16,33,22],&["WBS","Pekerjaan","Satuan","Revit","Tambahan","Pengurangan","Hasil ukur","Pengganti","Dipakai","Selisih","Alasan pengganti","Status"],end(p.items.len()))?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        let (lo, hi) = ranges[i];
        jump(s, r, 1, "Rincian", &format!("B{lo}"), &x.code)?;
        labels(s, r, 2, &[&x.name, &x.unit])?;
        let q = format!("Rincian!G{lo}:G{hi}");
        let m = format!("Rincian!D{lo}:D{hi}");
        fx(s, r, 4, format!(r#"SUMIF({m},"Revit",{q})"#), Q)?;
        fx(s, r, 5, format!(r#"SUMIFS({q},{m},"Manual",{q},">0")"#), Q)?;
        fx(s, r, 6, format!(r#"-SUMIFS({q},{m},"Manual",{q},"<0")"#), Q)?;
        fx(s, r, 7, format!("E{r}+F{r}-G{r}"), Q)?;
        if let Some(v) = x.override_qty {
            num(s, r, 8, v, Q, true)?;
        } else {
            blank(s, r, 8, Q)?;
        }
        cached(
            s,
            r,
            9,
            &format!(r#"IF(I{r}="",H{r},I{r})"#),
            x.qty(),
            Q,
            &TOT,
        )?;
        fx(s, r, 10, format!("J{r}-H{r}"), Q)?;
        s.write_string_with_format(r - 1, 11, &x.reason, &EDIT)?;
        fx(
            s,
            r,
            12,
            format!(
                r#"IF(J{r}<0,"Negatif",IF(I{r}="",IF(COUNT({q})=0,"Tanpa sumber","Hasil ukur"),IF(L{r}="","Isi alasan","Pengganti")))"#
            ),
            "",
        )?;
        line(s, r, &[(&x.name, 30), (&x.reason, 28)])?;
    }
    Ok(())
}

pub(super) fn analysis_rows(p: &Project) -> Vec<(u32, u32)> {
    let mut r = 7;
    p.analyses
        .iter()
        .map(|a| {
            let lo = r;
            r += a.components.len().max(1) as u32;
            (lo, r - 1)
        })
        .collect()
}
fn prices(b: &mut Book) -> Result<()> {
    let p = b.p;
    let ranges = analysis_rows(p);
    let s=b.sheet("HSP","Daftar harga satuan pekerjaan","Pilih kode untuk membuka analisis. Tarif AHSP otomatis nonaktif bila biaya umum atau keuntungan di rekap lebih dari nol.",&[16,39,10,22,22,22,15,23,31],&["Kode","Pekerjaan","Satuan","Upah","Bahan","Alat / lain","Tambahan","HSP (Rp)","Acuan"],end(p.analyses.len()))?;
    for (i, a) in p.analyses.iter().enumerate() {
        let r = row(i);
        let (lo, hi) = ranges[i];
        jump(s, r, 1, "AHSP", &format!("B{lo}"), &a.code)?;
        labels(s, r, 2, &[&a.name, &a.unit])?;
        let mut per_kind = [0.; 2];
        let mut total_comp = 0.;
        for c in &a.components {
            if let Some(res) = p.resources.iter().find(|res| res.code == c.code) {
                let div = if c.divisor > 0. { c.divisor } else { 1. };
                let mut v = c.coef * res.price / div;
                if a.round_components {
                    v = (v * 100.).round() / 100.;
                }
                total_comp += v;
                match res.kind.as_str() {
                    "Upah" => per_kind[0] += v,
                    "Bahan" => per_kind[1] += v,
                    _ => {}
                }
            }
        }
        for (j, kind) in ["Upah", "Bahan"].iter().enumerate() {
            cached(
                s,
                r,
                4 + j as u16,
                &format!(r#"SUMIF(AHSP!L{lo}:L{hi},"{kind}",AHSP!O{lo}:O{hi})"#),
                per_kind[j],
                RP,
                &TEXT,
            )?;
        }
        cached(
            s,
            r,
            6,
            &format!("SUM(AHSP!O{lo}:O{hi})-E{r}-F{r}"),
            total_comp - per_kind[0] - per_kind[1],
            RP,
            &TEXT,
        )?;
        cached(
            s,
            r,
            7,
            &format!("IF(OR(Proyek!$C$20>0,Proyek!$C$21>0),0,AHSP!H{lo})"),
            if p.overhead > 0. || p.profit > 0. { 0. } else { a.overhead },
            RATE,
            &TEXT,
        )?;
        cached(
            s,
            r,
            8,
            &format!("SUM(E{r}:G{r})*(1+H{r}/100)"),
            p.analysis_price(a),
            RP,
            &TOT,
        )?;
        text(s, r, 9, &a.source)?;
        line(s, r, &[(&a.name, 33), (&a.source, 26), (&a.code, 13)])?;
    }
    let last = ranges.last().map(|x| x.1).unwrap_or(7);
    let s=b.sheet("AHSP","Analisis harga satuan pekerjaan","Tambahan per kode di baris pertama. Pembagi kosong atau nol berlaku sebagai satu. Pembulatan 1 berarti dua desimal per komponen.",&[15,32,9,19,15,14,13,25,12,11,13,26,21,22,10],&["Kode","Pekerjaan","Satuan","Kelompok","Kode HSD","Koefisien","Tambahan %","Sumber","Pembagi","Bulat 1/0","Jenis","Komponen","HSD (Rp)","Jumlah (Rp)","Sat. HSD"],last)?;
    let mut map = HashMap::new();
    for (i, x) in p.resources.iter().enumerate() {
        map.entry(&x.code).or_insert(row(i));
    }
    for (i, a) in p.analyses.iter().enumerate() {
        let (lo, hi) = ranges[i];
        for r in lo..=hi {
            labels(s, r, 1, &[&a.code, &a.name, &a.unit, &a.group])?;
            if r == lo {
                num(s, r, 7, a.overhead, RATE, true)?;
                num(s, r, 10, a.round_components as i32 as f64, "0", true)?;
            } else {
                cached(s, r, 7, &format!("H{lo}"), a.overhead, RATE, &TEXT)?;
                cached(
                    s,
                    r,
                    10,
                    &format!("K{lo}"),
                    a.round_components as i32 as f64,
                    "0",
                    &TEXT,
                )?;
            }
            text(s, r, 8, &a.source)?;
            let Some(c) = a.components.get((r - lo) as usize) else {
                text(s, r, 12, "Tanpa komponen")?;
                continue;
            };
            num(s, r, 6, c.coef, Q, true)?;
            num(s, r, 9, c.divisor, Q, true)?;
            let mut label = "Kode tidak ditemukan";
            let mut jumlah = 0.;
            if let Some(&h) = map.get(&c.code) {
                jump(s, r, 5, "HSD", &format!("B{h}"), &c.code)?;
                let res = &p.resources[(h - 7) as usize];
                label = &res.name;
                let div = if c.divisor > 0. { c.divisor } else { 1. };
                jumlah = c.coef * res.price / div;
                if a.round_components {
                    jumlah = (jumlah * 100.).round() / 100.;
                }
                let harga = res.price.to_string();
                for (j, k, hasil) in [
                    (11, "E", res.kind.as_str()),
                    (12, "C", res.name.as_str()),
                    (13, "F", harga.as_str()),
                    (15, "D", res.unit.as_str()),
                ] {
                    fx_cached(
                        s,
                        r,
                        j,
                        format!("HSD!{k}{h}"),
                        hasil,
                        if j == 13 { RP } else { "" },
                    )?;
                }
            } else {
                text(s, r, 5, &c.code)?;
                text(s, r, 12, label)?;
            }
            let raw = format!("G{r}*N{r}/IF(J{r}>0,J{r},1)");
            fx_cached(s, r, 14, format!("IF(K{r}=1,ROUND({raw},2),{raw})"), &jumlah.to_string(), RP)?;
            line(
                s,
                r,
                &[
                    (&a.name, 27),
                    (&a.source, 21),
                    (&a.group, 15),
                    (label, 21),
                    (&a.code, 12),
                    (&c.code, 12),
                ],
            )?;
        }
    }
    let s=b.sheet("HSD","Harga satuan dasar","Harga per satuan tenaga kerja, bahan dan peralatan. Perubahan harga diterapkan pada seluruh analisis terkait.",&[17,42,11,15,23,39,22],&["Kode","Uraian","Satuan","Kelompok","Harga (Rp)","Sumber","Pemeriksaan"],end(p.resources.len()))?;
    for (i, x) in p.resources.iter().enumerate() {
        let r = row(i);
        labels(s, r, 1, &[&x.code, &x.name, &x.unit, &x.kind])?;
        num(s, r, 5, x.price, RP, true)?;
        text(s, r, 6, &x.source)?;
        let hasil = if x.price <= 0. {
            "Cek harga"
        } else if x.source.is_empty() {
            "Isi sumber"
        } else {
            ""
        };
        fx_cached(
            s,
            r,
            7,
            format!(r#"IF(F{r}<=0,"Cek harga",IF(G{r}="","Isi sumber",""))"#),
            hasil,
            "",
        )?;
        line(s, r, &[(&x.name, 36), (&x.source, 33), (&x.code, 14)])?;
    }
    Ok(())
}
fn wbs_segments(group: &str) -> Vec<String> {
    if group.trim().is_empty() {
        return vec!["Tanpa kelompok".into()];
    }
    group
        .split(" > ")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}
fn wbs_recap(b: &mut Book, t: u32) -> Result<()> {
    let p = b.p;
    let e = end(p.items.len());
    // Satu lintasan O(N x kedalaman): item langsung per jalur penuh
    // (urutan asli dipertahankan), sekaligus kunci semua awalan.
    let mut direct: BTreeMap<Vec<String>, Vec<usize>> = BTreeMap::new();
    let mut semua_awalan: std::collections::BTreeSet<Vec<String>> = Default::default();
    for (i, x) in p.items.iter().enumerate() {
        let seg = wbs_segments(&x.group);
        for d in 1..seg.len() {
            semua_awalan.insert(seg[..d].to_vec());
        }
        direct.entry(seg).or_default().push(i);
    }
    let internal: Vec<Vec<String>> = semua_awalan.into_iter().collect();
    let nrows = (p.items.len() + direct.len() + internal.len() + 12) as u32;
    let s = b.sheet(
        "Rekap WBS",
        "Rekap WBS multi tingkat per jalur kelompok",
        "Subtotal hanya menjumlahkan baris rincian pekerjaan pada lembar ini yang merujuk ke RAB, sehingga tidak ada hitung ganda. Item bertanda [NONPPN] pada sumber RAB dikeluarkan dari dasar pajak di bagian bawah dan tetap masuk total.",
        &[10, 54, 12, 16, 20, 36],
        &["Tingkat", "Jalur WBS / pekerjaan", "Satuan", "Volume", "Jumlah (Rp)", "Keterangan"],
        row(nrows as usize),
    )?;
    if p.items.is_empty() {
        return Ok(());
    }
    let mut item_row: HashMap<usize, u32> = HashMap::new();
    // Rentang + jumlah cached per awalan, diisi dari daun saat diterbitkan.
    let mut rentang: HashMap<Vec<String>, (u32, u32)> = HashMap::new();
    let mut jumlah_awalan: HashMap<Vec<String>, f64> = HashMap::new();
    let mut cur = 7u32;
    for (leaf, here) in direct.iter() {
        for &i in here.iter() {
            let x = &p.items[i];
            let rr = row(i);
            num(s, cur, 1, leaf.len() as f64, "0", false)?;
            text(s, cur, 2, &format!("{} · {}", x.code, x.name))?;
            text(s, cur, 3, &x.unit)?;
            cached(s, cur, 4, &format!("RAB!G{rr}"), x.qty(), Q, &TEXT)?;
            cached(s, cur, 5, &format!("RAB!J{rr}"), x.qty() * p.hsp(x), RP, &TEXT)?;
            text(s, cur, 6, &x.location)?;
            line(s, cur, &[(&x.name, 40)])?;
            item_row.insert(i, cur);
            cur += 1;
        }
        let (a, bb) = (item_row[&here[0]], item_row[here.last().unwrap()]);
        num(s, cur, 1, leaf.len() as f64, "0", false)?;
        text(s, cur, 2, &format!("Subtotal {}", leaf.last().unwrap()))?;
        let f_leaf = format!("SUBTOTAL(109,F{a}:F{bb})");
        let jumlah_leaf: f64 = here.iter().map(|&i| p.hsp(&p.items[i]) * p.items[i].qty()).sum();
        cached(s, cur, 5, &f_leaf, jumlah_leaf, RP, &TOT)?;
        text(s, cur, 6, &leaf.join(" > "))?;
        // Daun ini ikut masuk rentang + jumlah setiap awalan leluhurnya,
        // termasuk item langsung pada jalur induk (bila ada) — tepat sekali.
        for d in 1..=leaf.len() {
            let kunci = leaf[..d].to_vec();
            let ent = rentang.entry(kunci.clone()).or_insert((a, a));
            ent.0 = ent.0.min(a);
            ent.1 = ent.1.max(bb);
            *jumlah_awalan.entry(kunci).or_insert(0.) += jumlah_leaf;
        }
        cur += 1;
    }
    for pre in &internal {
        let (a, bb) = rentang[pre];
        // SUBTOTAL(109) mengabaikan hasil SUBTOTAL lain dalam rentang,
        // sehingga satu rentang utuh aman untuk cabang mana pun tanpa
        // daftar argumen panjang (batas 255 argumen Excel) dan tanpa
        // hitung ganda dari baris subtotal daun.
        let formula = format!("SUBTOTAL(109,F{a}:F{bb})");
        num(s, cur, 1, pre.len() as f64, "0", false)?;
        text(s, cur, 2, &format!("Subtotal {}", pre.last().unwrap()))?;
        cached(s, cur, 5, &formula, jumlah_awalan[pre], RP, &TOT)?;
        text(s, cur, 6, &pre.join(" > "))?;
        cur += 1;
    }
    // TOTAL langsung dari jumlah RAB: satu rentang, tanpa batas argumen
    // SUM dan tanpa risiko menjumlahkan subtotal dua kali.
    let total_formula = format!("SUM(RAB!J7:J{e})");
    text(s, cur, 2, "TOTAL")?;
    cached(s, cur, 5, &total_formula, p.direct(), RP, &TOT)?;
    let total_row = cur;
    cur += 1;
    let nonppn_fx = format!("SUMPRODUCT(RAB!N7:N{e},RAB!J7:J{e})");
    let excl_wbs = p.ppn_excluded();
    let baris_pajak: [(String, String, f64); 4] = [
        (
            "Jumlah pekerjaan (dari TOTAL di atas)".into(),
            format!("F{total_row}"),
            p.direct(),
        ),
        (
            "Dikurangi item [NONPPN]".into(),
            nonppn_fx,
            excl_wbs,
        ),
        (
            "Dasar pengenaan pajak rekap ini (sebelum biaya umum, keuntungan, dan SMKK)".into(),
            format!("F{}-F{}", total_row + 1, total_row + 2),
            p.direct() - excl_wbs,
        ),
        (
            "Pajak rekap ini".into(),
            format!("F{}*Rekap!D{}/100", total_row + 3, t + 5),
            (p.direct() - excl_wbs) * p.tax / 100.,
        ),
    ];
    for (label, formula, nilai) in &baris_pajak {
        text(s, cur, 2, label)?;
        cached(s, cur, 5, formula, *nilai, RP, &TEXT)?;
        cur += 1;
    }
    band(
        s,
        cur,
        2,
        6,
        "Dasar resmi pada lembar Rekap juga mengecualikan [NONPPN] dari dasar pajak dan mencakup biaya umum, keuntungan, serta SMKK.",
        &NOTE,
    )?;
    Ok(())
}
fn tkdn(b: &mut Book) -> Result<()> {
    let p = b.p;
    let first = 7u32;
    let last = end(p.items.len());
    let sum_row = last + 1;
    let akhir = sum_row + 6;
    let s = b.sheet(
        "TKDN",
        "TKDN — lembar kerja manual (belum diverifikasi)",
        "Isi sendiri persentase KDN/KLN dan bukti asal per baris. Kolom masukan kosong berarti belum ada data — bukan nol. Lembar ini tidak menyatakan kepatuhan atau sertifikasi TKDN.",
        &[13, 32, 20, 34, 19, 14, 13, 28, 13, 19, 19, 27],
        &["Kode WBS", "Kelompok", "Lokasi", "Uraian", "Jumlah dasar tertaut RAB (Rp)", "Bobot thd total biaya langsung", "% KDN manual (%)", "Bukti asal KDN/KLN (diisi manual)", "% KLN manual (%)", "Nilai KDN (Rp)", "Nilai KLN (Rp)", "Status"],
        akhir,
    )?;
    let direct = p.direct();
    // Hasil formula kosong harus tetap kosong (bukan cache 0) pada lembar ini.
    s.set_formula_result_default("");
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        let jumlah = p.hsp(x) * x.qty();
        text(s, r, 1, &x.code)?;
        text(s, r, 2, if x.group.trim().is_empty() { "Tanpa kelompok" } else { &x.group })?;
        text(s, r, 3, &x.location)?;
        text(s, r, 4, &x.name)?;
        cached(s, r, 5, &format!("RAB!J{r}"), jumlah, RP, &TEXT)?;
        cached(s, r, 6, &format!("IF($F${sum_row}=0,0,F{r}/$F${sum_row})"), if direct > 0. { jumlah / direct } else { 0. }, PCT, &TEXT)?;
        blank(s, r, 7, "0.00")?;
        blank(s, r, 8, "")?;
        blank(s, r, 9, "0.00")?;
        s.write_formula_with_format(r - 1, 10, Formula::new(format!("IF(H{r}=\"\",\"\",F{r}*H{r}/100)")).set_result(""), &val(&TEXT, RP))?;
        s.write_formula_with_format(r - 1, 11, Formula::new(format!("IF(J{r}=\"\",\"\",F{r}*J{r}/100)")).set_result(""), &val(&TEXT, RP))?;
        s.write_formula_with_format(r - 1, 12, Formula::new(format!("IF(H{r}=\"\",\"Belum diisi\",IF(I{r}=\"\",\"Belum lengkap — bukti kosong\",\"Terisi — belum diverifikasi\"))")).set_result("Belum diisi"), &TEXT)?;
    }
    let validasi = DataValidation::new()
        .allow_decimal_number(DataValidationRule::Between(0., 100.))
        .set_input_title("Persentase manual")?
        .set_input_message("Isi antara 0 dan 100. Kosongkan bila belum ada data — kosong bukan nol.")?
        .set_error_title("Di luar rentang 0-100")?
        .set_error_message("Masukkan persentase antara 0 dan 100, atau kosongkan sel.")?;
    s.add_data_validation(first - 1, 7, last - 1, 7, &validasi)?;
    s.add_data_validation(first - 1, 9, last - 1, 9, &validasi)?;
    let ringkasan: [(String, String, f64, &str); 5] = [
        ("Total biaya langsung (dasar tertaut RAB)".into(), format!("SUM(F{first}:F{last})"), direct, RP),
        ("Dasar tercakup %KDN (Rp)".into(), format!("SUMPRODUCT(--(H{first}:H{last}<>\"\"),F{first}:F{last})"), 0., RP),
        ("Bobot tercakup".into(), format!("IF(F{sum_row}=0,0,F{}/F{sum_row})", sum_row + 1), 0., PCT),
        ("Nilai KDN total (Rp)".into(), format!("SUM(K{first}:K{last})"), 0., RP),
        ("Nilai KLN total (Rp)".into(), format!("SUM(L{first}:L{last})"), 0., RP),
    ];
    for (k, (label, formula, nilai, fmt)) in ringkasan.iter().enumerate() {
        let r = sum_row + k as u32;
        let gaya = if k == 0 { &TOT } else { &TEXT };
        band(s, r, 1, 4, label, gaya)?;
        cached(s, r, 5, formula, *nilai, fmt, gaya)?;
    }
    let r = sum_row + 5;
    band(s, r, 1, 4, "%KDN tertimbang atas dasar tercakup (%)", &TEXT)?;
    s.write_formula_with_format(r - 1, 5, Formula::new(format!("IF(F{}=0,\"\",F{}/F{}*100)", sum_row + 1, sum_row + 3, sum_row + 1)).set_result(""), &val(&TEXT, RATE))?;
    let r = sum_row + 6;
    band(s, r, 1, 12, "", &NOTE)?;
    s.write_formula_with_format(r - 1, 1, Formula::new(format!("IF(COUNT(H{first}:H{last})=0,\"Belum ada data KDN/KLN terisi — semua baris belum diverifikasi.\",IF(COUNT(H{first}:H{last})<ROWS(H{first}:H{last}),\"Belum lengkap: baru \"&COUNT(H{first}:H{last})&\" dari \"&ROWS(H{first}:H{last})&\" baris terisi %KDN. Status tetap belum diverifikasi.\",\"Semua baris terisi %KDN — tetap belum diverifikasi; periksa bukti sebelum menyatakan kepatuhan.\"))")).set_result("Belum ada data KDN/KLN terisi — semua baris belum diverifikasi."), &TEXT.clone().set_bold())?
        .set_row_height(r - 1, 58)?;
    Ok(())
}
fn sel_asal(source: &str) -> String {
    for tok in source.split_whitespace() {
        let t = tok.trim_matches(|c: char| "[](),;".contains(c));
        if t.contains('!') && t.chars().any(|c| c.is_ascii_digit()) {
            return t.to_string();
        }
    }
    source.trim().to_string()
}
fn audit_register(b: &mut Book) -> Result<()> {
    let p = b.p;
    let s = b.sheet(
        "Register Audit Harga",
        "Register audit harga per pekerjaan",
        "Harga apa adanya dari RAB (harga langsung atau HSP AHSP). Sel asal diambil dari teks sumber item. Status TKDN belum diverifikasi untuk semua baris — tidak ada nilai yang direka.",
        &[6, 12, 34, 30, 16, 8, 13, 16, 18, 20, 20, 18],
        &[
            "No", "Kode WBS", "Uraian", "Jalur WBS", "Lokasi", "Sat", "Volume", "Harga satuan",
            "Jumlah", "Kode AHSP / Sumber", "Sel asal", "Status TKDN",
        ],
        end(p.items.len()),
    )?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        num(s, r, 1, (i + 1) as f64, "0", false)?;
        labels(s, r, 2, &[&x.code, &x.name, &x.group, &x.location, &x.unit])?;
        cached(s, r, 7, &format!("RAB!G{r}"), x.qty(), Q, &TEXT)?;
        cached(
            s,
            r,
            8,
            &if x.analysis.is_empty() {
                format!("RAB!L{r}")
            } else {
                format!("RAB!I{r}")
            },
            p.hsp(x),
            RP,
            &TEXT,
        )?;
        cached(s, r, 9, &format!("RAB!J{r}"), x.qty() * p.hsp(x), RP, &TEXT)?;
        text(
            s,
            r,
            10,
            if x.analysis.is_empty() {
                "harga langsung"
            } else {
                &x.analysis
            },
        )?;
        text(s, r, 11, &sel_asal(&x.source))?;
        text(s, r, 12, "belum diverifikasi")?;
        line(s, r, &[(&x.name, 28), (&x.group, 24), (&x.source, 18)])?;
    }
    Ok(())
}
fn spelling(b: &mut Book, total: u32) -> Result<()> {
    let s=b.sheet("Terbilang","Terbilang nilai akhir","Bilangan bulat terdekat dalam rupiah. Berlaku untuk nilai nonnegatif di bawah satu kuadriliun.",&[16,13,13,13,14,14,38],&["Satuan","Kelompok","Ratusan","Sisa","Puluhan","Satuan","Sebutan"],15)?;
    let words = r#""","satu","dua","tiga","empat","lima","enam","tujuh","delapan","sembilan""#;
    for (i, suffix) in ["triliun", "miliar", "juta", "ribu", ""].iter().enumerate() {
        let r = row(i);
        let factor = 1000u64.pow(4 - i as u32);
        text(s, r, 1, if i == 4 { "rupiah" } else { suffix })?;
        fx(
            s,
            r,
            2,
            format!("MOD(INT(ROUND(Rekap!E{total},0)/{factor}),1000)"),
            "0",
        )?;
        for (j, f) in [
            (3, format!("INT(C{r}/100)")),
            (4, format!("MOD(C{r},100)")),
            (5, format!("INT(E{r}/10)")),
            (6, format!("MOD(E{r},10)")),
        ] {
            fx(s, r, j, f, "0")?;
        }
        let hundred =
            format!(r#"IF(D{r}=0,"",IF(D{r}=1,"seratus ",CHOOSE(D{r}+1,{words})&" ratus "))"#);
        let units = format!("CHOOSE(G{r}+1,{words})");
        let lower = format!(
            r#"IF(E{r}=10,"sepuluh",IF(E{r}=11,"sebelas",IF(F{r}=1,{units}&" belas",IF(F{r}>1,CHOOSE(F{r}+1,{words})&" puluh ","")&{units})))"#
        );
        let val = format!(r#"TRIM({hundred}&{lower}&" {suffix}")"#);
        let val = if i == 3 {
            format!(r#"IF(C{r}=1,"seribu",{val})"#)
        } else {
            val
        };
        fx(s, r, 7, format!(r#"IF(C{r}=0,"",{val})"#), "")?;
        s.set_row_height(r - 1, 34)?;
    }
    band(s, 14, 1, 7, "", &TOT)?;
    s.write_formula_with_format(13,1,Formula::new(format!(r#"IF(OR(Rekap!E{total}<0,ROUND(Rekap!E{total},0)>=1E15),"Periksa nilai",IF(ROUND(Rekap!E{total},0)=0,"Nol rupiah",TRIM(H7&" "&H8&" "&H9&" "&H10&" "&H11&" rupiah")))"#)),&TOT)?.set_row_height(13,65)?;
    Ok(())
}
