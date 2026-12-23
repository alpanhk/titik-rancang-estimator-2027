use super::*;
use crate::print_ahsp::*;
// Fit to printable width even when the driver maps A4 to Letter.
// The last column absorbs Excel pixel rounding.
const HEADER: &str = "#DCE6EC";
fn grid_widths(s: &mut Worksheet, widths: &[f64], first: usize, landscape: bool) -> Result<()> {
    let pixels: u16 = if landscape { 1456 } else { 956 };
    let sum = widths[first..].iter().sum::<f64>();
    let mut left = pixels;
    for (i, width) in widths.iter().enumerate() {
        if i < first {
            s.set_column_width(i as u16, *width)?;
            continue;
        }
        let w = if i + 1 == widths.len() {
            left
        } else {
            (pixels as f64 * width / sum).round() as u16
        };
        s.set_column_width_pixels(i as u16, w)?;
        left -= w;
    }
    Ok(())
}
fn base() -> Format {
    Format::new()
        .set_font_name("Calibri")
        .set_font_size(13)
        .set_align(VerticalCenter)
}
fn cell() -> Format {
    base()
        .set_border(FormatBorder::Thin)
        .set_border_color("#86939C")
        .set_font_color("#162634")
}
fn field(s: &mut Worksheet, r: u32, c: u16, d: u16, v: &str, f: &Format) -> Result<()> {
    if d > c {
        s.merge_range(r - 1, c, r - 1, d, "", f)?;
    }
    if let Some(expr) = v.strip_prefix('=') {
        s.write_formula_with_format(r - 1, c, expr, f)?;
    } else {
        s.write_string_with_format(r - 1, c, v, f)?;
    }
    Ok(())
}
/// Penulis teks literal untuk data pengguna: tidak pernah menjadi rumus,
/// apa pun isinya. Teks yang menyerupai rumus (diawali = + - @ setelah
/// spasi, atau tab/CR) ditulis dengan quote-prefix Excel agar tampil
/// apa adanya sebagai teks.
fn field_literal(s: &mut Worksheet, r: u32, c: u16, d: u16, v: &str, f: &Format) -> Result<()> {
    if d > c {
        s.merge_range(r - 1, c, r - 1, d, "", f)?;
    }
    let berbahaya = v
        .trim_start()
        .chars()
        .next()
        .is_some_and(|ch| matches!(ch, '=' | '+' | '-' | '@'))
        || v.starts_with(['\t', '\r']);
    if berbahaya {
        s.write_string_with_format(r - 1, c, v, &f.clone().set_quote_prefix())?;
    } else {
        s.write_string_with_format(r - 1, c, v, f)?;
    }
    Ok(())
}
/// Rumus aplikasi dengan nilai cache benar sejak sebelum kalkulasi Excel.
fn field_formula_cached(
    s: &mut Worksheet,
    r: u32,
    c: u16,
    d: u16,
    expr: &str,
    cached: f64,
    f: &Format,
) -> Result<()> {
    if d > c {
        s.merge_range(r - 1, c, r - 1, d, "", f)?;
    }
    s.write_formula_with_format(
        r - 1,
        c,
        Formula::new(expr).set_result(cached.to_string()),
        f,
    )?;
    Ok(())
}
fn link(s: &mut Worksheet, r: u32, c: u16, expr: String, v: f64, f: &Format) -> Result<()> {
    s.write_formula_with_format(r - 1, c, Formula::new(expr).set_result(v.to_string()), f)?;
    Ok(())
}
pub(super) fn analysis(b: &mut Book) -> Result<()> {
    let p = b.p;
    if p.items.is_empty() || p.analyses.is_empty() {
        return Ok(());
    }
    b.index.push((
        "ANAL PRINT".into(),
        "Harga satuan pokok pekerjaan".into(),
        "Cetak".into(),
    ));
    let s = b.wb.add_worksheet();
    s.set_name("ANAL PRINT")?
        .set_screen_gridlines(false)
        .set_paper_size(9)
        .set_portrait()
        .set_print_fit_to_pages(1, 0)
        .set_print_center_horizontally(false)
        .set_footer("&R&P / &N")
        .set_margins(1.18, 0.60, 0.65, 0.75, 0.25, 0.36)
        .set_repeat_rows(6, 8)?
        .set_freeze_panes(9, 0)?;
    grid_widths(s, &[13., 42., 9., 8., 12.3, 14.6, 15.], 0, false)?;
    let title = center().set_font_size(19);
    let mid = cell().set_align(Center);
    let head = mid
        .clone()
        .set_bold()
        .set_text_wrap()
        .set_background_color(HEADER);
    let money = cell()
        .set_align(Right)
        .set_num_format("#,##0.00")
        .set_shrink();
    let body = cell().set_shrink();
    for i in 0..9 {
        s.set_row_height(i, 20.5)?;
    }
    s.set_row_height(0, 5)?
        .set_row_height(1, 27)?
        .set_row_height(5, 9)?;
    field(s, 2, 0, 6, "HARGA SATUAN POKOK PEKERJAAN", &title)?;
    field(
        s,
        3,
        0,
        6,
        r#"="TAHUN ANGGARAN "&Proyek!C27&"     "&Proyek!C13"#,
        &base().set_bold().set_shrink(),
    )?;
    field(s, 4, 0, 6, "=Proyek!C7", &base().set_shrink())?;
    field(s, 5, 0, 6, "=Proyek!C9", &base().set_shrink())?;
    for (j, v) in [
        "Kode\nAnalisa",
        "Uraian",
        "Kode",
        "Satuan",
        "Koefisien",
        "Harga\nSatuan\n(Rp)",
        "Jumlah\nHarga\n(Rp)",
    ]
    .iter()
    .enumerate()
    {
        s.merge_range(6, j as u16, 8, j as u16, *v, &head)?;
    }
    let mut r = 10;
    let mut page = 0u32;
    let mut breaks = vec![];
    let ranges = costs::analysis_rows(p);
    for (i, a) in p.analyses.iter().enumerate() {
        let lo = ranges[i].0;
        let data = entries(p, a, lo);
        let lines = |v: &str, n: usize| v.chars().count().div_ceil(n).clamp(1, 8) as u32;
        let h = lines(&a.name, 61);
        let size = h + 6 + data.iter().map(|e| lines(e.name, 29)).sum::<u32>();
        if page > 0 && page + size > if breaks.is_empty() { 34 } else { 38 } {
            breaks.push(r - 1);
            page = 0;
        }
        let code = mid
            .clone()
            .set_bold()
            .set_background_color(HEADER)
            .set_shrink();
        field_literal(s, r, 0, 0, &a.code, &code)?;
        field_literal(
            s,
            r,
            1,
            6,
            &a.name,
            &cell()
                .set_bold()
                .set_text_wrap()
                .set_background_color("#E8EFF3")
                .set_indent(1),
        )?;
        s.set_row_height(r - 1, h as f64 * 20.5)?;
        r += 1;
        page += h;
        let start = r;
        for (k, label) in GROUPS.iter().enumerate() {
            field(s, r, 0, 0, ["A", "B", "C"][k], &mid)?;
            field(s, r, 1, 1, label, &body)?;
            for j in 2..7 {
                s.write_blank(r - 1, j, &body)?;
            }
            s.set_row_height(r - 1, 20.5)?;
            r += 1;
            page += 1;
            for e in data.iter().filter(|e| e.kind == k) {
                let t = e.source;
                let ht = lines(e.name, 29);
                s.set_row_height(r - 1, 20.5 * ht as f64)?;
                page += ht;
                s.write_blank(r - 1, 0, &body)?;
                field_literal(s, r, 1, 1, e.name, &cell().set_text_wrap())?;
                field_literal(s, r, 2, 2, e.code, &mid.clone().set_shrink())?;
                field_literal(s, r, 3, 3, e.unit, &mid.clone().set_shrink())?;
                link(
                    s,
                    r,
                    4,
                    format!("AHSP!G{t}/IF(AHSP!J{t}>0,AHSP!J{t},1)"),
                    e.rate,
                    &mid.clone().set_num_format("0.000#####").set_shrink(),
                )?;
                link(s, r, 5, format!("AHSP!N{t}"), e.price, &money)?;
                link(s, r, 6, format!("AHSP!O{t}"), e.cost, &money)?;
                r += 1;
            }
        }
        let sum = data.iter().map(|e| e.cost).sum::<f64>();
        for (j, label) in SUMS.iter().enumerate() {
            s.set_row_height(r - 1, 20.5)?;
            field(s, r, 0, 0, ["D", "E", "F"][j], &mid)?;
            field(s, r, 1, if j == 1 { 4 } else { 5 }, label, &body)?;
            if j == 1 {
                link(
                    s,
                    r,
                    5,
                    format!("IF(OR(Proyek!$C$20>0,Proyek!$C$21>0),0,AHSP!H{lo})"),
                    p.analysis_rate(a),
                    &mid.clone().set_num_format(r#"0.00" % x D""#),
                )?;
            }
            let (expr, value) = match j {
                0 => (format!("SUM(G{start}:G{})", r - 1), sum),
                1 => (format!("G{}*F{r}/100", r - 1), sum * p.analysis_rate(a) / 100.),
                _ => (format!("G{}+G{}", r - 2, r - 1), p.analysis_price(a)),
            };
            link(s, r, 6, expr, value, &money)?;
            r += 1;
            page += 1;
        }
    }
    if !breaks.is_empty() {
        page_breaks_safe(s, &breaks)?;
    }
    s.set_print_area(0, 0, r - 2, 6)?;
    Ok(())
}
fn page<'a>(
    b: &'a mut Book,
    name: &str,
    title: &str,
    widths: &[f64],
    repeat: u32,
) -> Result<&'a mut Worksheet> {
    b.index
        .push((name.to_owned(), title.to_owned(), "Cetak".into()));
    let s = b.wb.add_worksheet();
    s.set_name(name)?
        .set_screen_gridlines(false)
        .set_paper_size(9)
        .set_portrait()
        .set_print_center_horizontally(false)
        .set_print_fit_to_pages(1, if repeat == 0 { 1 } else { 0 })
        .set_margins(1.18, 0.60, 0.65, 0.75, 0.25, 0.36);
    if repeat > 0 {
        let first = match name {
            "RAB LOG" => 12,
            "Backup Volume" => 11,
            "Harsat" => 3,
            _ => repeat - 1,
        };
        s.set_repeat_rows(first, repeat - 1)?
            .set_footer("&R&P / &N")
            .set_freeze_panes(repeat, 0)?;
    }
    if name == "COVER EE" {
        for (i, v) in widths.iter().enumerate() {
            s.set_column_width(i as u16, *v)?;
        }
    } else {
        let wide = name == "Backup Volume";
        if wide {
            s.set_landscape();
        }
        grid_widths(s, widths, if name == "Harsat" { 2 } else { 0 }, wide)?;
    }
    Ok(s)
}
fn center() -> Format {
    base().set_align(Center).set_bold().set_text_wrap()
}
fn meta(s: &mut Worksheet, n: u16) -> Result<()> {
    for (i, (label, j)) in [
        ("SUB KEGIATAN", 32),
        ("PEKERJAAN", 7),
        ("LOKASI", 9),
        ("PEMILIK", 10),
        ("KONSULTAN", 11),
        ("TAHUN ANGGARAN", 27),
    ]
    .iter()
    .enumerate()
    {
        let r = i as u32 + 5;
        s.set_row_height(r - 1, 21)?;
        field(s, r, 0, 3, label, &base().set_font_size(13))?;
        field(s, r, 4, 4, ":", &base())?;
        field(
            s,
            r,
            5,
            n,
            &format!("=Proyek!C{j}&\"\""),
            &base().set_font_size(13).set_shrink(),
        )?;
    }
    Ok(())
}
pub(super) fn forms(b: &mut Book) -> Result<()> {
    let p = b.p;
    if p.items.is_empty() {
        return Ok(());
    }
    let s = page(b, "COVER EE", "Sampul Engineer Estimate", &[11.; 8], 0)?;
    let bermasalah = !p.warnings.is_empty() || !p.inspect().is_empty();
    let konsultan = p.consultant.trim().to_uppercase();
    let baris12: String = if bermasalah {
        if konsultan.is_empty() {
            "DRAF UNTUK PEMERIKSAAN".into()
        } else {
            format!("DRAF UNTUK PEMERIKSAAN · {konsultan}")
        }
    } else {
        r#"=IF(Proyek!C11="","DRAF UNTUK PEMERIKSAAN",UPPER(Proyek!C11))"#.into()
    };
    for (r, h, v, size) in [
        (
            1,
            85.,
            r#"=IF(Proyek!C10="","DOKUMEN ESTIMASI BIAYA",UPPER(Proyek!C10))"#,
            19,
        ),
        (2, 80., "", 10),
        (3, 44., "ENGINEER ESTIMATE", 22),
        (4, 36., "( EE )", 19),
        (5, 65., "", 12),
        (6, 24., "PEKERJAAN", 14),
        (7, 65., "=Proyek!C7", 16),
        (8, 30., "", 12),
        (9, 24., "LOKASI", 14),
        (10, 60., "=Proyek!C9", 15),
        (11, 95., r#"="TAHUN ANGGARAN "&Proyek!C27"#, 19),
        (12, 76., baris12.as_str(), 15),
    ] {
        let mut f = center()
            .set_font_size(size)
            .set_border_left(FormatBorder::Medium)
            .set_border_right(FormatBorder::Medium);
        if r == 1 {
            f = f.set_border_top(FormatBorder::Medium);
        }
        if [1, 11, 12].contains(&r) {
            f = f.set_border_bottom(FormatBorder::Medium);
        }
        field(s, r, 0, 7, v, &f)?;
        s.set_row_height(r - 1, h)?;
    }
    s.set_print_area(0, 0, 11, 7)?;
    let mut groups: Vec<(String, Vec<usize>)> = vec![];
    for (i, x) in p.items.iter().enumerate() {
        let k = x.group.to_lowercase();
        if let Some(g) = groups.iter_mut().find(|g| g.0 == k) {
            g.1.push(i)
        } else {
            groups.push((k, vec![i]))
        }
    }
    let gray = cell()
        .set_bold()
        .set_align(Center)
        .set_background_color(HEADER)
        .set_text_wrap();
    let price = cell()
        .set_align(Right)
        .set_indent(1)
        .set_num_format("#,##0.00")
        .set_shrink();
    let mid = cell().set_align(Center).set_shrink();
    let txt = cell().set_indent(1).set_shrink();
    let s = page(
        b,
        "REKAP EE",
        "Rekapitulasi",
        &[7., 7., 7., 7., 2., 9., 9., 9., 9., 6., 9., 14.],
        0,
    )?;
    field(
        s,
        2,
        0,
        11,
        "R E K A P I T U L A S I",
        &center().set_font_size(19),
    )?;
    s.set_row_height(1, 31)?;
    meta(s, 11)?;
    for (c, d, t) in [
        (0, 0, "NO"),
        (1, 8, "URAIAN PEKERJAAN"),
        (9, 11, "JUMLAH HARGA"),
    ] {
        field(s, 12, c, d, t, &gray)?;
    }
    s.set_row_height(11, 32)?;
    let mut keys = groups.iter().map(|g| &g.0).collect::<Vec<_>>();
    keys.sort();
    let mut r = 13;
    for (i, (key, items)) in groups.iter().enumerate() {
        field(s, r, 0, 0, &format!("=ROMAN({})", i + 1), &mid)?;
        field_literal(
            s,
            r,
            1,
            8,
            &p.items[items[0]].group,
            &txt.clone().set_bold(),
        )?;
        field(s, r, 9, 9, "Rp.", &mid)?;
        let jml_group: f64 = items.iter().map(|&j| p.hsp(&p.items[j]) * p.items[j].qty()).sum();
        field_formula_cached(
            s,
            r,
            10,
            11,
            &format!("=Rekap!E{}", row(keys.iter().position(|k| *k == key).unwrap())),
            jml_group,
            &price,
        )?;
        s.set_row_height(r - 1, 24)?;
        r += 1;
    }
    let t = end(groups.len()) + 1;
    for (i, name) in [
        (0, "JUMLAH"),
        (1, "BIAYA UMUM"),
        (2, "KEUNTUNGAN"),
        (3, "SMKK"),
        (5, r#"="PAJAK "&Proyek!C22&"%""#),
        (6, "JUMLAH TOTAL"),
        (8, "DIBULATKAN"),
    ] {
        if (i == 1 && p.overhead == 0.) || (i == 2 && p.profit == 0.) || (i == 3 && p.smkk == 0.) {
            continue;
        }
        field(s, r, 0, 8, name, &txt.clone().set_bold())?;
        field(s, r, 9, 9, "Rp.", &mid)?;
        let nilai_i = match i {
            0 => p.direct(),
            1 => p.direct() * p.overhead / 100.,
            2 => p.direct() * p.profit / 100.,
            3 => p.smkk,
            5 => p.tax_base() * p.tax / 100.,
            6 => p.direct() * (1. + (p.overhead + p.profit) / 100.) + p.smkk + p.tax_base() * p.tax / 100.,
            _ => p.total(),
        };
        field_formula_cached(
            s,
            r,
            10,
            11,
            &format!("=Rekap!E{}", t + i),
            nilai_i,
            &price.clone().set_bold(),
        )?;
        s.set_row_height(r - 1, 24)?;
        r += 1;
    }
    field(s, r, 0, 2, "Terbilang", &base().set_bold())?;
    field(
        s,
        r,
        3,
        11,
        "=Terbilang!B14",
        &base().set_italic().set_bold().set_text_wrap(),
    )?;
    s.set_row_height(r - 1, 45)?;
    for (c, d, label, j) in [(0, 5, "Disetujui Oleh", 10), (6, 11, "Dibuat Oleh", 11)] {
        field(s, r + 3, c, d, label, &center())?;
        field(
            s,
            r + 4,
            c,
            d,
            &format!("=Proyek!C{j}&\"\""),
            &center().set_shrink(),
        )?;
        field(
            s,
            r + 10,
            c,
            d,
            "( ............................................... )",
            &center(),
        )?;
    }
    s.set_print_area(0, 0, r + 10, 11)?;
    let s = page(
        b,
        "RAB LOG",
        "Rencana anggaran biaya",
        &[6., 7., 7., 7., 3., 7., 9., 14., 10., 11., 18., 20.],
        15,
    )?;
    field(
        s,
        1,
        0,
        11,
        "RENCANA ANGGARAN BIAYA",
        &center().set_font_size(19),
    )?;
    s.set_row_height(0, 32)?;
    field(s, 2, 0, 11, "( R A B )", &center().set_font_size(15))?;
    s.set_row_height(1, 25)?;
    meta(s, 11)?;
    for (c, d, v) in [
        (0, 0, "NO."),
        (1, 6, "URAIAN PEKERJAAN"),
        (7, 7, "ANALISA"),
        (8, 8, "SATUAN"),
        (9, 9, "VOLUME"),
        (10, 10, "HARGA\nSATUAN\n( Rp. )"),
        (11, 11, "JUMLAH\nHARGA\n( Rp. )"),
    ] {
        s.merge_range(12, c, 14, d, v, &gray)?;
    }
    s.set_row_height(2, 6)?
        .set_row_height(3, 6)?
        .set_row_height(10, 6)?
        .set_row_height(11, 6)?
        .set_row_height(15, 5)?;
    for j in 12..15 {
        s.set_row_height(j, 20)?;
    }
    let mut breaks = vec![];
    let mut used = 248u32;
    let height =
        |x: &crate::Item| 25 + 17 * (x.name.chars().count().div_ceil(27).clamp(1, 12) as u32 - 1);
    r = 17;
    for (i, (_, items)) in groups.iter().enumerate() {
        let size = 62 + items.iter().map(|&j| height(&p.items[j])).sum::<u32>();
        if used > 0 && used + size > 820 && (size <= 820 || used > 675) {
            breaks.push(r - 1);
            used = 0;
        }
        used += 27;
        s.set_row_height(r - 1, 27)?;
        field(s, r, 0, 0, &format!("=ROMAN({})", i + 1), &mid)?;
        field_literal(
            s,
            r,
            1,
            11,
            &p.items[items[0]].group,
            &txt.clone().set_bold().set_background_color("#E4ECF1"),
        )?;
        r += 1;
        let start = r;
        for (n, &a) in items.iter().enumerate() {
            let j = row(a);
            let x = &p.items[a];
            if used + height(x) + 55 > 840 && n > 0 {
                breaks.push(r - 1);
                used = 0;
            }
            used += height(x);
            field(s, r, 0, 0, &(n + 1).to_string(), &mid)?;
            field(
                s,
                r,
                1,
                6,
                &format!("=RAB!C{j}"),
                &cell().set_text_wrap().set_indent(1),
            )?;
            field_literal(s, r, 7, 7, &x.analysis, &mid)?;
            field_literal(s, r, 8, 8, &x.unit, &mid)?;
            for (c, k) in [(9, "G"), (10, "I"), (11, "J")] {
                let nilai = match k {
                    "G" => x.qty(),
                    "I" => p.hsp(x),
                    _ => x.qty() * p.hsp(x),
                };
                field_formula_cached(
                    s,
                    r,
                    c,
                    c,
                    &format!("=RAB!{k}{j}"),
                    nilai,
                    if c == 9 { &mid } else { &price },
                )?;
            }
            s.set_row_height(r - 1, height(x) as f64)?;
            r += 1;
        }
        field(
            s,
            r,
            0,
            10,
            "JUMLAH",
            &txt.clone().set_bold().set_align(Right),
        )?;
        let jml_subtotal: f64 = items.iter().map(|&j| p.hsp(&p.items[j]) * p.items[j].qty()).sum();
        field_formula_cached(
            s,
            r,
            11,
            11,
            &format!("=SUM(L{start}:L{})", r - 1),
            jml_subtotal,
            &price.clone().set_bold(),
        )?;
        s.set_row_height(r - 1, 25)?.set_row_height(r, 6)?;
        used += 35;
        r += 2;
    }
    if !breaks.is_empty() {
        page_breaks_safe(s, &breaks)?;
    }
    s.set_row_height(r - 1, 29)?;
    field(s, r, 0, 10, "JUMLAH PEKERJAAN", &gray)?;
    field_formula_cached(
        s,
        r,
        11,
        11,
        &format!("=Rekap!E{t}"),
        p.direct(),
        &price.clone().set_bold(),
    )?;
    s.set_print_area(0, 0, r - 1, 11)?;
    Ok(())
}
pub(super) fn support(b: &mut Book) -> Result<()> {
    let p = b.p;
    if p.items.is_empty() {
        return Ok(());
    }
    let s = page(
        b,
        "Backup Volume",
        "Back up data volume",
        &[
            6., 8., 8., 8., 3., 9., 9., 24., 8., 8., 9., 9., 11., 10., 13., 14., 8.,
        ],
        13,
    )?;
    field(
        s,
        1,
        0,
        16,
        "BACK UP DATA VOLUME",
        &center()
            .set_font_size(19)
            .set_underline(FormatUnderline::Single),
    )?;
    s.set_row_height(0, 32)?;
    meta(s, 16)?;
    let volume_header = cell()
        .set_align(Center)
        .set_bold()
        .set_background_color(HEADER)
        .set_text_wrap();
    for (c, d, v) in [
        (0, 0, "NO"),
        (1, 6, "URAIAN PEKERJAAN"),
        (7, 7, "KET"),
        (8, 8, "PJG"),
        (9, 9, "LBR"),
        (10, 10, "TINGGI"),
        (11, 11, "LUAS/ISI"),
        (12, 12, "JML"),
        (13, 13, "KOEF."),
        (14, 14, "ISI"),
        (15, 15, "VOLUME"),
        (16, 16, "SAT."),
    ] {
        s.merge_range(11, c, 12, d, v, &volume_header)?;
    }
    let qty = cell().set_num_format("#,##0.00####").set_shrink();
    let volume_total = qty.clone().set_background_color("#E8EFF3").set_bold();
    s.set_row_height(11, 24)?.set_row_height(12, 20)?;
    let mut r = 15;
    let mut src = 7;
    let mut last = None;
    for (i, x) in p.items.iter().enumerate() {
        if last != Some(&x.group) {
            s.set_row_height(r - 1, 24)?;
            field_literal(
                s,
                r,
                0,
                16,
                &x.group,
                &cell().set_background_color(HEADER).set_bold(),
            )?;
            r += 1;
            last = Some(&x.group);
        }
        let rows = super::takeoff::lines(x, src);
        let mut pending = false;
        let top = r;
        for (k, v) in rows.iter().enumerate() {
            for c in 0..17 {
                s.write_blank(r - 1, c, &cell())?;
            }
            let label = if k == 0 {
                format!("{}\n{}", x.name, v.name)
            } else {
                v.name.clone()
            };
            let note = if v.warn {
                format!("{} Â· Periksa", v.place)
            } else {
                v.place.clone()
            };
            if k == 0 {
                s.write_url_with_format(
                    r - 1,
                    0,
                    Url::new(format!("internal:'Rincian'!B{src}")).set_text(&x.code),
                    &cell().set_shrink().set_align(Center),
                )?;
            }
            field_literal(s, r, 1, 6, &label, &cell().set_text_wrap())?;
            field_literal(s, r, 7, 7, &note, &cell().set_text_wrap())?;
            if let Some(d) = v.dims {
                for (j, value) in d.into_iter().enumerate() {
                    if value > 0. {
                        s.write_number_with_format(r - 1, 8 + j as u16, value, &qty)?;
                    }
                }
                field(s, r, 11, 11, &format!("=PRODUCT(I{r}:K{r})"), &qty)?;
            } else if pending {
                field(
                    s,
                    r,
                    11,
                    11,
                    &format!("=ABS(({})-O{})", v.source, r - 1),
                    &qty,
                )?;
            } else {
                field(
                    s,
                    r,
                    11,
                    11,
                    &format!("=ABS({})/{}", v.source, v.count),
                    &qty,
                )?;
            }
            s.write_number_with_format(r - 1, 12, v.count, &qty)?;
            if v.dims.is_none() {
                let expr = if pending {
                    format!("({})-O{}", v.source, r - 1)
                } else {
                    v.source.clone()
                };
                field(s, r, 13, 13, &format!("=IF(({expr})<0,-1,1)"), &qty)?;
            } else {
                s.write_number_with_format(r - 1, 13, v.coef, &qty)?;
            }
            field(s, r, 14, 14, &format!("=L{r}*M{r}*N{r}"), &qty)?;
            pending = v.source.is_empty();
            let lines = label
                .lines()
                .map(|s| s.chars().count().div_ceil(30).max(1))
                .sum::<usize>()
                .max(note.chars().count().div_ceil(17))
                .max(1);
            s.set_row_height(r - 1, (lines * 19 + 6).min(400) as f64)?;
            r += 1;
        }
        let end = r - 1;
        if x.override_qty.is_some() {
            field_literal(
                s,
                r,
                1,
                6,
                &format!("Pengganti Â· {}", x.reason),
                &cell().set_text_wrap(),
            )?;
            field(
                s,
                r,
                14,
                14,
                &format!("=Volume!J{}-SUM(O{top}:O{end})", row(i)),
                &qty,
            )?;
            s.set_row_height(r - 1, 36)?;
            r += 1;
        }
        let f = r - 1;
        field(s, f, 15, 15, &format!("=Volume!J{}", row(i)), &volume_total)?;
        s.set_row_height(13, 6)?;
        field_literal(
            s,
            f,
            16,
            16,
            &x.unit,
            &cell().set_shrink().set_align(Center),
        )?;
        src += (x.details.len() + x.readings.len()).max(1) as u32;
    }

    s.set_print_area(0, 0, r - 2, 16)?;
    let s = page(
        b,
        "Harsat",
        "Daftar harga satuan upah dan bahan",
        &[2., 2., 7., 39., 5., 21., 12., 20.],
        5,
    )?;
    field(
        s,
        1,
        3,
        7,
        "DAFTAR HARGA SATUAN UPAH DAN BAHAN",
        &center().set_font_size(19),
    )?;
    field(
        s,
        2,
        3,
        7,
        r#"="PERIODE : "&Proyek!C13"#,
        &base().set_bold(),
    )?;
    field(s, 3, 3, 7, "=Proyek!C9", &base().set_shrink())?;
    for (c, d, v) in [
        (2, 2, "NO"),
        (3, 4, "JENIS UPAH / BAHAN / ALAT"),
        (5, 5, "HARGA SATUAN\nRp."),
        (6, 6, "SATUAN"),
        (7, 7, "Keterangan"),
    ] {
        s.merge_range(
            3,
            c,
            4,
            d,
            v,
            &cell()
                .set_align(Center)
                .set_bold()
                .set_text_wrap()
                .set_background_color(HEADER),
        )?;
    }
    s.set_row_height(0, 27)?
        .set_row_height(1, 20)?
        .set_row_height(2, 21)?
        .set_row_height(3, 22)?
        .set_row_height(4, 22)?
        .set_row_height(5, 5)?;

    let mut i = 0;
    let mut r = 7;
    let used = p
        .analyses
        .iter()
        .flat_map(|a| a.components.iter().map(|c| &c.code))
        .collect::<std::collections::HashSet<_>>();
    for kind in 0..3 {
        let mut first = true;
        for (j, x) in p.resources.iter().enumerate().filter(|(_, x)| {
            used.contains(&x.code)
                && match x.kind.as_str() {
                    "Upah" => 0,
                    "Bahan" => 1,
                    _ => 2,
                } == kind
        }) {
            if first {
                field(
                    s,
                    r,
                    2,
                    7,
                    GROUPS[kind],
                    &cell().set_bold().set_background_color(HEADER),
                )?;
                s.set_row_height(r - 1, 25)?;
                first = false;
                r += 1;
            }
            i += 1;
            field(s, r, 2, 2, &i.to_string(), &cell().set_align(Center))?;
            field_literal(s, r, 3, 4, &x.name, &cell().set_text_wrap())?;
            field(
                s,
                r,
                5,
                5,
                &format!("=HSD!F{}", row(j)),
                &cell().set_num_format("#,##0.00").set_shrink(),
            )?;
            field_literal(s, r, 6, 6, &x.unit, &cell().set_align(Center).set_shrink())?;
            field_literal(s, r, 7, 7, &x.code, &cell().set_shrink())?;
            s.set_row_height(
                r - 1,
                24. + 18. * (x.name.chars().count().div_ceil(31).clamp(1, 12) - 1) as f64,
            )?;
            r += 1;
        }
    }
    s.set_print_area(0, 2, r - 2, 7)?;
    Ok(())
}

#[cfg(test)]
mod cover_draf_tests {
    use super::*;
    use calamine::{Reader, open_workbook, Xlsx};
    use std::path::PathBuf;

    fn cover_a12(p: &Project, tag: &str) -> calamine::Data {
        let path: PathBuf = std::env::temp_dir().join(format!(
            "tr560-r2-cover-{}-{}.xlsx",
            std::process::id(),
            tag
        ));
        let _ = std::fs::remove_file(&path);
        crate::export::export(p, &path).expect("ekspor workbook");
        assert!(path.metadata().expect("berkas hasil").len() > 0);
        let mut wb: Xlsx<_> = open_workbook(&path).expect("baca workbook");
        let sheet = wb
            .worksheet_range("COVER EE")
            .expect("lembar COVER EE ada");
        let cell = sheet.get((11, 0)).cloned().unwrap_or_default();
        let _ = std::fs::remove_file(&path);
        cell
    }

    #[test]
    fn bermasalah_dengan_konsultan_cover_memuat_draf_dan_konsultan() {
        let mut p = crate::engine::demo();
        p.consultant = "Konsultan Uji".into();
        p.warnings.push("peringatan impor".into());
        match cover_a12(&p, "masalah") {
            calamine::Data::String(s) => {
                assert!(s.contains("DRAF UNTUK PEMERIKSAAN"), "isi: {s}");
                assert!(s.contains("KONSULTAN UJI"), "identitas hilang: {s}");
            }
            other => panic!("COVER EE A12 harus teks DRAF statis saat bermasalah, dapat: {other:?}"),
        }
    }

    #[test]
    fn bersih_dengan_konsultan_cover_tetap_formula_lama() {
        let mut p = crate::engine::demo();
        p.consultant = "Konsultan Uji".into();
        assert!(p.inspect().is_empty() && p.warnings.is_empty());
        match cover_a12(&p, "bersih") {
            calamine::Data::String(s) => {
                panic!("keluaran bersih tidak boleh diubah menjadi teks statis: {s}")
            }
            _ => {}
        }
    }
}


