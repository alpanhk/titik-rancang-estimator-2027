use super::*;
use crate::Baseline;

pub(super) fn write(b: &mut Book) -> Result<()> {
    let p = b.p;
    let empty = Baseline::default();
    let base = p.baselines.last().unwrap_or(&empty);
    let weeks = p.weeks();
    anyhow::ensure!(weeks <= 520, "Jadwal melebihi 520 minggu.");
    matrix(b, base, weeks, false)?;
    matrix(b, base, weeks, true)?;
    progress(b, base, weeks)?;
    curve_sheet(b, base, weeks)?;
    resources(b, weeks)?;
    finance(b, weeks)?;
    let changes = p.changes();
    if !changes.is_empty() {
        let last = end(changes.len());
        let s=b.sheet("Kontrol 5D","Perubahan biaya langsung terhadap baseline terakhir","Dasar dan status mengikuti revisi saat ekspor. Nilai perubahan perlu persetujuan tersendiri. Belum termasuk tambahan dan pajak.",&[16,36,21,21,21,24],&["WBS","Pekerjaan","Baseline (Rp)","Revisi (Rp)","Selisih (Rp)","Status"],last+1)?;
        for (k, v) in changes.iter().enumerate() {
            let r = row(k);
            labels(s, r, 1, &[v.code, v.name])?;
            num(s, r, 3, v.before, RP, false)?;
            if let Some(j) = v.row {
                cached(s, r, 4, &format!("RAB!J{}", row(j)), v.now, RP, &TEXT)?;
            } else {
                num(s, r, 4, 0., RP, false)?;
            }
            cached(s, r, 5, &format!("E{r}-D{r}"), v.now - v.before, RP, &TEXT)?;
            text(s, r, 6, v.state)?;
            line(s, r, &[(v.name, 29), (v.code, 12)])?;
        }
        band(s, last + 1, 1, 2, "Total langsung", &TOT)?;
        for c in 3..=5 {
            let a = col(c);
            fx(s, last + 1, c, format!("SUM({a}7:{a}{last})"), RP)?;
        }
    }
    Ok(())
}
fn periods(s: &mut Worksheet, first: u16, n: usize) -> Result<()> {
    for k in 0..n {
        s.write_string_with_format(5, first + k as u16, format!("M{}", k + 1), &HEAD)?;
    }
    s.set_landscape()
        .set_paper_size(8)
        .set_repeat_columns(1, first - 1)?
        .set_freeze_panes(6, 3)?;
    if n > 8 {
        s.set_print_scale(77);
    }
    Ok(())
}
fn tint(s: &mut Worksheet, top: u32, left: u16, end: u32, right: u16) -> Result<()> {
    let fmt = Format::new()
        .set_background_color("#BFE6D9")
        .set_font_color("#004C43")
        .set_bold();
    let rule = ConditionalFormatCell::new()
        .set_rule(ConditionalFormatCellRule::GreaterThan(0))
        .set_format(fmt);
    s.add_conditional_format(top - 1, left, end - 1, right, &rule)?;
    Ok(())
}
fn matrix(b: &mut Book, base: &Baseline, n: usize, frozen: bool) -> Result<()> {
    let p = b.p;
    let e = end(if frozen {
        base.items.len()
    } else {
        p.items.len()
    });
    let mut widths = vec![13, 31, 10, 14, 21, 22, 12, 15, 15];
    widths.extend(vec![13; n]);
    let (name, title, note) = if frozen {
        (
            "Baseline",
            "Rencana awal dan dasar pembobotan",
            if base.items.is_empty() {
                "Belum ada baseline. Simpan rencana awal di aplikasi sebelum mencatat opname."
                    .into()
            } else {
                format!(
                    "{}    /    {}    /    Nilai, volume dan alokasi sesuai baseline terakhir.",
                    base.name, base.date
                )
            },
        )
    } else {
        ("Jadwal","Jadwal induk revisi kerja","Isikan volume per minggu. Selisih positif berarti volume belum dialokasikan. Dasar bobot adalah nilai pekerjaan sebelum tambahan.".to_string())
    };
    let s = b.sheet(
        name,
        title,
        &note,
        &widths,
        &[
            "WBS",
            "Pekerjaan",
            "Satuan",
            "Volume",
            "HSP (Rp)",
            "Nilai dasar",
            "Bobot",
            "Pendahulu",
            "Selisih",
        ],
        e + 2,
    )?;
    periods(s, 10, n)?;
    let last = col(9 + n as u16);
    let count = if frozen {
        base.items.len()
    } else {
        p.items.len()
    };
    for i in 0..count {
        let r = row(i);
        let (code, name, unit, weekly) = if frozen {
            let x = &base.items[i];
            num(s, r, 4, x.qty, Q, false)?;
            num(s, r, 5, x.hsp, RP, false)?;
            (&x.code, &x.name, &x.unit, &x.weekly)
        } else {
            let x = &p.items[i];
            fx(s, r, 4, format!("RAB!G{r}"), Q)?;
            fx(s, r, 5, format!("RAB!I{r}"), RP)?;
            text(s, r, 8, &x.predecessor)?;
            (&x.code, &x.name, &x.unit, &x.weekly)
        };
        labels(s, r, 1, &[code, name, unit])?;
        line(s, r, &[(name, 26), (code, 11)])?;
        fx(s, r, 6, format!("E{r}*F{r}"), RP)?;
        fx(s, r, 7, format!(r#"IFERROR(G{r}/G{},"")"#, e + 1), PCT)?;
        fx(s, r, 9, format!("E{r}-SUM(K{r}:{last}{r})"), Q)?;
        for k in 0..n {
            if let Some(&qty) = weekly.get(k) {
                num(
                    s,
                    r,
                    10 + k as u16,
                    qty,
                    "#,##0.00##;[Red](#,##0.00##);\"-\"",
                    !frozen,
                )?;
            } else if !frozen {
                blank(s, r, 10 + k as u16, Q)?;
            }
        }
    }
    tint(s, 7, 10, e, 9 + n as u16)?;
    band(s, e + 1, 1, 5, "Nilai dasar dan bobot", &TOT)?;
    fx(s, e + 1, 6, format!("SUM(G7:G{e})"), RP)?;
    fx(s, e + 1, 7, format!("SUM(H7:H{e})"), PCT)?;
    band(s, e + 2, 1, 9, "Bobot per minggu", &TOT)?;
    for k in 0..n {
        let j = 10 + k as u16;
        let c = col(j);
        fx(
            s,
            e + 2,
            j,
            format!(r#"IFERROR(SUMPRODUCT(F7:F{e},{c}7:{c}{e})/G{},"")"#, e + 1),
            PCT,
        )?;
    }
    Ok(())
}
fn progress(b: &mut Book, base: &Baseline, n: usize) -> Result<()> {
    let p = b.p;
    let z = end(base.progress.len());
    let e = end(base.items.len());
    let s=b.sheet("Opname","Opname bersama per pekerjaan","Data volume per periode dari baseline terakhir. Masukkan laporan baru melalui aplikasi agar ikut diperiksa dan tersimpan.",&[13,15,34,10,16,22,23,36,24],&["Minggu","WBS","Pekerjaan","Satuan","Volume","HSP awal","Prestasi (Rp)","Bukti / catatan","Pemeriksa"],z+1)?;
    for (i, a) in base.progress.iter().enumerate() {
        let r = row(i);
        num(s, r, 1, a.week as f64, "0", false)?;
        if let Some(j) = base.items.iter().position(|x| x.id == a.id) {
            let x = &base.items[j];
            labels(s, r, 2, &[&x.code, &x.name, &x.unit])?;
            line(s, r, &[(&x.name, 28), (&a.note, 30), (&a.reviewer, 20)])?;
            fx(s, r, 6, format!("Baseline!F{}", row(j)), RP)?;
        } else {
            text(s, r, 3, "Item tidak tersedia")?;
        }
        num(s, r, 5, a.qty, Q, false)?;
        fx(s, r, 7, format!("F{r}*G{r}"), RP)?;
        labels(s, r, 8, &[&a.note, &a.reviewer])?;
    }
    if base.progress.is_empty() {
        band(s, 7, 2, 4, "Belum ada opname", &NOTE)?;
    }
    let s = b.sheet(
        "Prestasi",
        "Rekap prestasi fisik",
        "Volume yang melebihi acuan perlu dicatat dalam register perubahan pekerjaan.",
        &[15, 34, 10, 16, 17, 16, 15, 22, 23, 23],
        &[
            "WBS",
            "Pekerjaan",
            "Satuan",
            "Acuan",
            "Opname",
            "Sisa",
            "Capaian",
            "HSP awal",
            "Prestasi (Rp)",
            "Pemeriksaan",
        ],
        e + 1,
    )?;
    for (i, x) in base.items.iter().enumerate() {
        let r = row(i);
        labels(s, r, 1, &[&x.code, &x.name, &x.unit])?;
        line(s, r, &[(&x.name, 29)])?;
        fx(s, r, 4, format!("Baseline!E{r}"), Q)?;
        fx(
            s,
            r,
            5,
            format!("SUMPRODUCT(--(Opname!C7:C{z}=B{r}),Opname!F7:F{z})"),
            Q,
        )?;
        fx(s, r, 6, format!("E{r}-F{r}"), Q)?;
        fx(s, r, 7, format!(r#"IFERROR(F{r}/E{r},"")"#), PCT)?;
        fx(s, r, 8, format!("Baseline!F{r}"), RP)?;
        fx(s, r, 9, format!("F{r}*I{r}"), RP)?;
        fx(s, r, 10, format!(r#"IF(G{r}<0,"Lebih dari acuan","")"#), "")?;
    }
    band(s, e + 1, 1, 8, "Nilai prestasi kumulatif", &TOT)?;
    fx(s, e + 1, 9, format!("SUM(J7:J{e})"), RP)?;
    let s=b.sheet("Mingguan","Laporan progres mingguan","Deviasi dalam poin persentase terhadap baseline terakhir. Kolom realisasi kosong berarti belum ada opname minggu tersebut.",&[13,16,16,16,16,16,16,16,19,24,28],&["Minggu","Rencana awal","Awal kum.","Aktual","Aktual kum.","Deviasi (poin)","Rencana kerja","Kerja kum.","Status","Prestasi minggu ini","Tindak lanjut"],end(n))?;
    let curve = crate::engine::curve(base);
    let mut revised = 0.;
    let direct = p.direct();
    for k in 0..n {
        let r = row(k);
        let c = col(10 + k as u16);
        num(s, r, 1, (k + 1) as f64, "0", false)?;
        if !curve.is_empty() {
            let planned = curve.get(k).or_else(|| curve.last()).unwrap().1 / 100.;
            fx(s, r, 2, format!("Baseline!{c}{}", e + 2), PCT)?;
            cached(s, r, 3, &format!("SUM(C7:C{r})"), planned, PCT, &TEXT)?;
            if let Some(actual) = curve.get(k).and_then(|v| v.2) {
                fx(
                    s,
                    r,
                    10,
                    format!("SUMIF(Opname!B7:B{z},B{r},Opname!H7:H{z})"),
                    RP,
                )?;
                fx(
                    s,
                    r,
                    4,
                    format!(r#"IFERROR(K{r}/Baseline!G{},"")"#, e + 1),
                    PCT,
                )?;
                cached(s, r, 5, &format!("SUM(E7:E{r})"), actual / 100., PCT, &TEXT)?;
                cached(
                    s,
                    r,
                    6,
                    &format!("(F{r}-D{r})*100"),
                    actual - planned * 100.,
                    "+0.00;[Red](0.00);0.00",
                    &TEXT,
                )?;
                fx(
                    s,
                    r,
                    9,
                    format!(
                        r#"IF(ROUND(G{r},6)<0,"Terlambat",IF(ROUND(G{r},6)>0,"Lebih cepat","Sesuai"))"#
                    ),
                    "",
                )?;
            } else {
                text(s, r, 9, "Belum ada data")?;
            }
        } else {
            text(s, r, 9, "Tanpa baseline")?;
        }
        if direct > 0. {
            revised += p
                .items
                .iter()
                .map(|x| x.weekly.get(k).copied().unwrap_or_default() * p.hsp(x))
                .sum::<f64>()
                / direct;
            fx(
                s,
                r,
                7,
                format!("Jadwal!{c}{}", end(p.items.len()) + 2),
                PCT,
            )?;
            cached(s, r, 8, &format!("SUM(H7:H{r})"), revised, PCT, &TEXT)?;
        }
        blank(s, r, 11, "")?;
        s.set_row_height(r - 1, 24)?;
    }
    Ok(())
}
fn curve_sheet(b: &mut Book, base: &Baseline, n: usize) -> Result<()> {
    let p = b.p;
    let rows = base.items.len() as u32;
    let panels = n.div_ceil(8);
    let last = 24 + panels as u32 * (rows + 7);
    let s=b.sheet("Kurva S","Jadwal pelaksanaan dan Kurva S","Garis utuh menunjukkan baseline. Garis putus-putus mengikuti revisi kerja. Titik menunjukkan opname. Batang di tabel memuat volume awal per minggu.",&[13,31,10,14,22,12,13,13,13,13,13,13,13,13],&[],last)?;
    s.set_paper_size(8)
        .set_landscape()
        .set_print_fit_to_pages(1, if last <= 44 { 1 } else { 0 })
        .set_freeze_panes(5, 3)?;
    if panels == 1 {
        s.set_repeat_rows(23, 23)?;
    }
    if p.direct() > 0. || rows > 0 {
        let mut ch = Chart::new(ChartType::Line);
        ch.set_width(1320).set_height(305);
        ch.y_axis()
            .set_min(0)
            .set_max(1)
            .set_major_unit(0.2)
            .set_num_format("0%")
            .set_major_gridlines_line(ChartLine::new().set_color("#DBE5E9"));
        ch.x_axis()
            .set_name("Minggu pelaksanaan")
            .set_major_gridlines(false)
            .set_position_between_ticks(false);
        ch.legend().set_position(ChartLegendPosition::Bottom);
        let latest = base
            .progress
            .iter()
            .map(|v| v.week)
            .max()
            .unwrap_or_default();
        for (name, c, count, color, dash, marker) in [
            (
                "Rencana awal",
                3,
                if rows > 0 { n } else { 0 },
                NAVY,
                ChartLineDashType::Solid,
                ChartMarkerType::Square,
            ),
            (
                "Revisi kerja",
                8,
                if p.direct() > 0. { n } else { 0 },
                SEA,
                ChartLineDashType::Dash,
                ChartMarkerType::Diamond,
            ),
            (
                "Aktual",
                5,
                latest,
                CLAY,
                ChartLineDashType::Solid,
                ChartMarkerType::Circle,
            ),
        ] {
            if count == 0 {
                continue;
            }
            let item = ch.add_series();
            item.set_name(name)
                .set_categories(("Mingguan", 6, 1, end(n) - 1, 1))
                .set_values(("Mingguan", 6, c, end(count) - 1, c))
                .set_format(
                    ChartLine::new()
                        .set_color(color)
                        .set_width(if c == 3 { 3.0 } else { 2.0 })
                        .set_dash_type(dash),
                );
            if count < 40 || c == 5 {
                item.set_marker(
                    ChartMarker::new()
                        .set_type(marker)
                        .set_size(if c == 5 { 8 } else { 5 })
                        .set_format(ChartSolidFill::new().set_color(color)),
                );
            }
        }
        s.insert_chart(5, 1, &ch)?;
    } else {
        band(
            s,
            8,
            1,
            14,
            "Dasar pembobotan belum tersedia. Periksa nilai RAB dan alokasi jadwal.",
            &NOTE,
        )?;
    }
    for panel in 0..panels {
        let top = 24 + panel as u32 * (rows + 7);
        for (j, label) in [
            "WBS",
            "Pekerjaan",
            "Satuan",
            "Volume",
            "Nilai awal",
            "Bobot",
        ]
        .iter()
        .enumerate()
        {
            s.write_string_with_format(top - 1, j as u16 + 1, *label, &HEAD)?;
        }
        s.set_row_height(top - 1, 23)?;
        for (i, x) in base.items.iter().enumerate() {
            let r = top + 1 + i as u32;
            labels(s, r, 1, &[&x.code, &x.name, &x.unit])?;
            line(s, r, &[(&x.name, 26)])?;
            for (j, k, fmt) in [(4, "E", Q), (5, "G", RP), (6, "H", PCT)] {
                fx(s, r, j, format!("Baseline!{k}{}", row(i)), fmt)?;
            }
        }
        for (i, t) in [
            "Rencana awal per minggu",
            "Rencana awal kumulatif",
            "Aktual per minggu",
            "Aktual kumulatif",
            "Deviasi dalam poin persentase",
        ]
        .iter()
        .enumerate()
        {
            band(s, top + rows + 1 + i as u32, 1, 6, t, &TOT)?;
        }
        for k in panel * 8..n.min((panel + 1) * 8) {
            let j = 7 + (k % 8) as u16;
            s.write_string_with_format(top - 1, j, format!("M{}", k + 1), &HEAD)?;
            for i in 0..rows {
                fx(
                    s,
                    top + i + 1,
                    j,
                    format!("Baseline!{}{}", col(10 + k as u16), i + 7),
                    "#,##0.00##;[Red](#,##0.00##);\"-\"",
                )?;
            }
            for (i, c) in ["C", "D", "E", "F", "G"].iter().enumerate() {
                let addr = format!("Mingguan!{c}{}", row(k));
                fx(
                    s,
                    top + rows + 1 + i as u32,
                    j,
                    format!(r#"IF({addr}="","",{addr})"#),
                    if i == 4 {
                        "+0.00;[Red](0.00);0.00"
                    } else {
                        PCT
                    },
                )?;
            }
        }
        if rows > 0 {
            tint(s, top + 1, 7, top + rows, 14)?;
        }
    }
    Ok(())
}

fn resources(b: &mut Book, n: usize) -> Result<()> {
    let p = b.p;
    let ranges = costs::analysis_rows(p);
    // Keep rows of a single resource contiguous to avoid giant SUMIF matrices.
    let mut rows = vec![vec![]; p.resources.len()];
    let map: std::collections::HashMap<_, _> = p
        .resources
        .iter()
        .enumerate()
        .rev()
        .map(|(i, x)| (&x.code, i))
        .collect();
    let analisis_map: std::collections::HashMap<&str, usize> = p
        .analyses
        .iter()
        .enumerate()
        .map(|(j, a)| (a.code.as_str(), j))
        .collect();
    for (i, x) in p.items.iter().enumerate() {
        if x.analysis.is_empty() {
            continue;
        }
        if let Some(j) = analisis_map.get(x.analysis.as_str()).copied() {
            for (k, c) in p.analyses[j].components.iter().enumerate() {
                if let Some(&m) = map.get(&c.code) {
                    rows[m].push((i, ranges[j].0 + k as u32));
                }
            }
        }
    }
    let mut w = vec![14, 30, 15, 30, 10, 16, 15, 16];
    w.extend(vec![13; n]);
    let s=b.sheet("Kebutuhan","Kebutuhan sumber daya per pekerjaan","Total berdasarkan volume RAB. Kolom mingguan mengikuti alokasi Jadwal. Harga langsung tidak memiliki uraian koefisien.",&w,&["WBS","Pekerjaan","Kode HSD","Sumber daya","Satuan","Volume RAB","Koef. efektif","Total teknis"],end(rows.iter().map(Vec::len).sum()))?;
    periods(s, 9, n)?;
    let mut r = 7;
    let mut groups = vec![];
    for (j, group) in rows.iter().enumerate() {
        let res = &p.resources[j];
        let lo = r;
        for &(i, ah) in group {
            let x = &p.items[i];
            labels(
                s,
                r,
                1,
                &[&x.code, &x.name, &res.code, &res.name, &res.unit],
            )?;
            line(s, r, &[(&x.name, 25), (&res.name, 25), (&res.code, 12)])?;
            fx(s, r, 6, format!("RAB!G{}", row(i)), Q)?;
            fx(
                s,
                r,
                7,
                format!("AHSP!G{ah}/IF(AHSP!J{ah}>0,AHSP!J{ah},1)"),
                Q,
            )?;
            fx(s, r, 8, format!("G{r}*H{r}"), Q)?;
            for k in 0..n as u16 {
                fx(
                    s,
                    r,
                    9 + k,
                    format!("Jadwal!{}{}*H{r}", col(10 + k), row(i)),
                    Q,
                )?;
            }
            r += 1;
        }
        groups.push((lo, r - 1));
    }
    if r == 7 {
        band(
            s,
            7,
            1,
            8,
            "Belum ada koefisien untuk pekerjaan yang digunakan.",
            &NOTE,
        )?;
    }
    for (kind, name, title, note) in [
        (
            "Upah",
            "Tenaga",
            "Rencana tenaga kerja",
            "Satuan OH menunjukkan orang-hari. Jumlah pekerja hadir bergantung pada hari kerja dan pengaturan regu.",
        ),
        (
            "Bahan",
            "Bahan",
            "Rencana kebutuhan bahan",
            "Jumlah teknis tidak menambahkan susut baru. Stok, kemasan dan pesanan dicatat pada Pengadaan.",
        ),
        (
            "Alat",
            "Alat",
            "Rencana kebutuhan peralatan",
            "Durasi sesuai satuan alat pada HSD. Periksa jam tersedia dan kapasitas sebelum memesan.",
        ),
    ] {
        let ids = p
            .resources
            .iter()
            .enumerate()
            .filter(|(j, x)| x.kind.eq_ignore_ascii_case(kind) && !rows[*j].is_empty())
            .map(|(i, _)| i)
            .collect::<Vec<_>>();
        let mut w = vec![15, 35, 11, 23, 17, 23, 32];
        w.extend(vec![13; n]);
        let s = b.sheet(
            name,
            title,
            note,
            &w,
            &[
                "Kode",
                "Uraian",
                "Satuan",
                "HSD (Rp)",
                "Total teknis",
                "Nilai teknis (Rp)",
                "Sumber",
            ],
            end(ids.len()),
        )?;
        periods(s, 8, n)?;
        if ids.is_empty() {
            band(
                s,
                7,
                1,
                7,
                "Belum ada sumber daya kelompok ini di HSD.",
                &NOTE,
            )?;
        }
        for (i, &j) in ids.iter().enumerate() {
            let r = row(i);
            let x = &p.resources[j];
            jump(s, r, 1, "HSD", &format!("B{}", row(j)), &x.code)?;
            labels(s, r, 2, &[&x.name, &x.unit])?;
            text(s, r, 7, &x.source)?;
            line(s, r, &[(&x.name, 30), (&x.source, 27)])?;
            fx(s, r, 4, format!("HSD!F{}", row(j)), RP)?;
            let (lo, hi) = groups[j];
            if hi < lo {
                num(s, r, 5, 0., Q, false)?;
                continue;
            }
            fx(s, r, 5, format!("SUM(Kebutuhan!I{lo}:I{hi})"), Q)?;
            fx(s, r, 6, format!("E{r}*F{r}"), RP)?;
            for k in 0..n as u16 {
                let c = col(9 + k);
                fx(s, r, 8 + k, format!("SUM(Kebutuhan!{c}{lo}:{c}{hi})"), Q)?;
            }
        }
        if kind == "Bahan" {
            let demands = p.demands();
            let s=b.sheet("Pengadaan","Rencana pengadaan bahan","Jumlah kemasan dihitung setelah mengurangi stok dan pesanan. Masukkan isi kemasan dan waktu pengiriman sesuai konfirmasi pemasok.",&[15,32,10,16,14,14,15,15,15,17,14,17,24,18],&["Kode","Bahan","Satuan","Kebutuhan","Stok","Pesanan","Kekurangan","Isi / kemasan","Kemasan","Diperlukan","Jeda (hari)","Pesan paling lambat","Pemasok","Status"],end(ids.len()))?;
            for (i, &j) in ids.iter().enumerate() {
                let r = row(i);
                let x = &p.resources[j];
                labels(s, r, 1, &[&x.code, &x.name, &x.unit])?;
                line(s, r, &[(&x.name, 27)])?;
                fx(s, r, 4, format!("Bahan!F{r}"), Q)?;
                for c in [5, 6, 8, 10, 11, 13, 14] {
                    blank(
                        s,
                        r,
                        c,
                        match c {
                            10 => "dd/mm/yyyy",
                            11 => "0",
                            13 | 14 => "",
                            _ => Q,
                        },
                    )?;
                }
                if let (Some(cfg), Some(d)) = (
                    p.control.supplies.get(&x.code).filter(|a| a.unit == x.unit),
                    demands.get(&x.code),
                ) {
                    let order = cfg.order(d, &p.control.start)?;
                    for (c, v) in [
                        (5, cfg.stock),
                        (6, cfg.ordered),
                        (8, cfg.pack),
                        (11, cfg.days as f64),
                    ] {
                        num(s, r, c, v, Q, true)?;
                    }
                    text(s, r, 13, &cfg.supplier)?;
                    if let Some(need) = order.need {
                        num(
                            s,
                            r,
                            10,
                            (need - chrono::NaiveDate::from_ymd_opt(1899, 12, 30).unwrap())
                                .num_days() as f64,
                            "dd/mm/yyyy",
                            true,
                        )?;
                    }
                    text(
                        s,
                        r,
                        14,
                        if order.packs == 0. {
                            "Cukup"
                        } else if d.incomplete {
                            "Cek jadwal"
                        } else if order.need.is_none() {
                            "Isi tanggal"
                        } else {
                            "Rencana"
                        },
                    )?;
                    line(s, r, &[(&cfg.supplier, 19), (&x.name, 27)])?;
                }
                fx(
                    s,
                    r,
                    7,
                    format!(r#"IF(COUNT(F{r}:G{r})=2,MAX(0,E{r}-F{r}-G{r}),"")"#),
                    Q,
                )?;
                fx(
                    s,
                    r,
                    9,
                    format!(r#"IF(OR(H{r}="",I{r}<=0),"",ROUNDUP(H{r}/I{r},0))"#),
                    "0",
                )?;
                fx(
                    s,
                    r,
                    12,
                    format!(r#"IF(COUNT(K{r}:L{r})=2,K{r}-L{r},"")"#),
                    "dd/mm/yyyy",
                )?;
            }
        }
    }
    Ok(())
}
fn finance(b: &mut Book, n: usize) -> Result<()> {
    let p = b.p;
    let e = end(p.items.len());
    let s=b.sheet("RAP","Anggaran pelaksanaan internal","Masukkan biaya pelaksanaan per satuan di RAB kolom M. Selisih dihitung terhadap nilai pekerjaan sebelum tambahan.",&[15,36,11,16,23,23,23,23,19],&["WBS","Pekerjaan","Satuan","Volume","RAB langsung","RAP / satuan","RAP (Rp)","Selisih (Rp)","Status"],e+1)?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        jump(s, r, 1, "RAB", &format!("M{r}"), &x.code)?;
        labels(s, r, 2, &[&x.name, &x.unit])?;
        line(s, r, &[(&x.name, 31)])?;
        fx(s, r, 4, format!("RAB!G{r}"), Q)?;
        fx(s, r, 5, format!("RAB!J{r}"), RP)?;
        fx(s, r, 6, format!(r#"IF(RAB!M{r}="","",RAB!M{r})"#), RP)?;
        fx(s, r, 7, format!(r#"IF(G{r}="","",G{r}*E{r})"#), RP)?;
        fx(s, r, 8, format!(r#"IF(H{r}="","",F{r}-H{r})"#), RP)?;
        fx(
            s,
            r,
            9,
            format!(r#"IF(G{r}="","Belum diisi",IF(I{r}<0,"Di atas RAB",""))"#),
            "",
        )?;
    }
    band(s, e + 1, 1, 4, "Total saat RAP lengkap", &TOT)?;
    fx(s, e + 1, 5, format!("SUM(F7:F{e})"), RP)?;
    for c in [7, 8] {
        let j = col(c);
        fx(
            s,
            e + 1,
            c,
            format!(r#"IF(COUNT(G7:G{e})=ROWS(G7:G{e}),SUM({j}7:{j}{e}),"")"#),
            RP,
        )?;
    }
    let s=b.sheet("Arus Kas","Arus kas dan rencana pembayaran","Rencana keluar berasal dari RAP dan alokasi volume kerja. Isi penerimaan dan pengeluaran nyata berdasarkan bukti. Nol harus ditulis eksplisit.",&[13,22,22,23,23,23,23,23,27],&["Minggu","Masuk rencana","Keluar rencana","Neto rencana","Masuk aktual","Keluar aktual","Neto aktual","Neto kumulatif","Bukti"],end(n))?;
    for k in 0..n {
        let r = row(k);
        let c = col(10 + k as u16);
        num(s, r, 1, (k + 1) as f64, "0", false)?;
        for j in [2, 5, 6, 9] {
            blank(s, r, j, if j == 9 { "" } else { RP })?;
        }
        if let Some(v) = p.control.cash.get(&(k + 1)) {
            v.check()?;
            for (j, q) in [(2, v.planned), (5, v.received), (6, v.spent)] {
                if let Some(q) = q {
                    num(s, r, j, q, RP, true)?;
                }
            }
            text(s, r, 9, &v.proof)?;
        }
        fx(
            s,
            r,
            3,
            format!(
                r#"IF(OR(RAP!H{}="",COUNTIF(Jadwal!J7:J{e},">0.000001")+COUNTIF(Jadwal!J7:J{e},"<-0.000001")>0),"",SUMPRODUCT(Jadwal!{c}7:{c}{e},RAP!G7:G{e}))"#,
                e + 1
            ),
            RP,
        )?;
        for (j, start, stop) in [(4, "C", "D"), (7, "F", "G")] {
            fx(
                s,
                r,
                j,
                format!(r#"IF(COUNT({start}{r}:{stop}{r})=2,{start}{r}-{stop}{r},"")"#),
                RP,
            )?;
        }
        fx(
            s,
            r,
            8,
            format!(r#"IF(COUNT(H7:H{r})=ROWS(H7:H{r}),SUM(H7:H{r}),"")"#),
            RP,
        )?;
        s.set_row_height(r - 1, 24)?;
        if let Some(v) = p.control.cash.get(&(k + 1)) {
            line(s, r, &[(&v.proof, 22)])?;
        }
    }
    let s=b.sheet("Termin","Draf sertifikat pembayaran berkala","Prestasi fisik menurut opname. Isi nilai tagihan, penyesuaian kontrak dan bukti sesuai dokumen aktual. Nilai kosong belum dikonfirmasi.",&[13,23,23,22,22,21,22,24,23,25],&["Minggu","Prestasi","Tagihan bruto","Uang muka","Pengembalian","Retensi","Pajak bersih ±","Tagihan neto","Diterima","Bukti / MC"],end(n))?;
    for k in 0..n {
        let r = row(k);
        num(s, r, 1, (k + 1) as f64, "0", false)?;
        for (j, src) in [
            (2, format!("Mingguan!K{r}")),
            (9, format!("'Arus Kas'!F{r}")),
        ] {
            fx(s, r, j, format!(r#"IF({src}="","",{src})"#), RP)?;
        }
        for j in [3, 4, 5, 6, 7, 10] {
            blank(s, r, j, if j == 10 { "" } else { RP })?;
        }
        fx(
            s,
            r,
            8,
            format!(r#"IF(COUNT(D{r}:H{r})=5,D{r}+E{r}-F{r}-G{r}+H{r},"")"#),
            RP,
        )?;
        s.set_row_height(r - 1, 24)?;
    }
    Ok(())
}
