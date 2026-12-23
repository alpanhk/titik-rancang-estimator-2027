//! Local, native Excel reports. Helpers accept **Excel row numbers**, B=1 for columns.
use crate::Project;
use anyhow::Result;
use rust_xlsxwriter::*;
use std::{
    path::Path,
    sync::{
        LazyLock,
        atomic::{AtomicUsize, Ordering},
    },
};
mod costs;
mod forms;
mod plan;
mod reference;
mod sketch;
mod structure;
mod takeoff;
use FormatAlign::{Center, Right, VerticalCenter};

const NAVY: &str = "#163B48";
const SEA: &str = "#086957";
const CLAY: &str = "#AC572E";
const RP: &str = r#""Rp" #,##0.00;[Red]("Rp" #,##0.00);"Rp" 0.00"#;
const Q: &str = r#"#,##0.00####;[Red](#,##0.00####);0.00"#;
const PCT: &str = "0.00%;[Red](0.00%);0.00%";
const RATE: &str = r#"0.00##"%""#;
fn plain() -> Format {
    Format::new()
        .set_font_name("Calibri")
        .set_font_size(10)
        .set_font_color(NAVY)
        .set_align(VerticalCenter)
}
static TEXT: LazyLock<Format> = LazyLock::new(|| {
    plain()
        .set_text_wrap()
        .set_border_bottom(FormatBorder::Hair)
        .set_border_bottom_color("#BCCED3")
});
static NOTE: LazyLock<Format> = LazyLock::new(|| {
    plain()
        .set_font_color("#4B626D")
        .set_italic()
        .set_text_wrap()
});
static EDIT: LazyLock<Format> = LazyLock::new(|| {
    TEXT.clone()
        .set_font_color("#124B99")
        .set_background_color("#FFF4D6")
});
static HEAD: LazyLock<Format> = LazyLock::new(|| {
    plain()
        .set_bold()
        .set_font_color(Color::White)
        .set_background_color(NAVY)
        .set_text_wrap()
        .set_align(Center)
        .set_border_right(FormatBorder::Thin)
        .set_border_right_color("#F1F7F6")
});
static TOT: LazyLock<Format> = LazyLock::new(|| {
    plain()
        .set_background_color("#DDEFEA")
        .set_bold()
        .set_border_top(FormatBorder::Thin)
        .set_border_top_color(SEA)
        .set_text_wrap()
});
static LINK: LazyLock<Format> = LazyLock::new(|| {
    TEXT.clone()
        .set_font_color(SEA)
        .set_underline(FormatUnderline::Single)
});
fn val(f: &Format, fmt: &str) -> Format {
    f.clone()
        .set_num_format(fmt)
        .set_align(Right)
        .unset_text_wrap()
}
fn row(i: usize) -> u32 {
    i as u32 + 7
}
fn end(len: usize) -> u32 {
    row(len.max(1)) - 1
}
fn col(c: u16) -> String {
    rust_xlsxwriter::utility::column_number_to_name(c)
}
/// Excel membatasi hyperlink per lembar kerja (65.530). Penjaga global
/// per ekspor: sesudah batas aman, tautan ditulis sebagai teks biasa
/// (data tetap utuh, hanya navigasi internal yang dilepas).
static HYPERLINKS: AtomicUsize = AtomicUsize::new(0);
const HYPERLINK_LIMIT: usize = 65000;
fn jump(s: &mut Worksheet, r: u32, c: u16, tab: &str, cell: &str, label: &str) -> Result<()> {
    if HYPERLINKS.fetch_add(1, Ordering::SeqCst) >= HYPERLINK_LIMIT {
        s.write_string_with_format(r - 1, c, label, &TEXT)?;
        return Ok(());
    }
    s.write_url_with_format(
        r - 1,
        c,
        Url::new(format!("internal:'{tab}'!{cell}")).set_text(label),
        &LINK,
    )?;
    Ok(())
}
/// Excel mengizinkan maksimal 1023 page break manual. Bila daftar jeda
/// melampaui batas, seluruh jeda manual dilewati dan paginasi menjadi
/// otomatis — tidak ada baris data yang dipotong.
fn page_breaks_safe(s: &mut Worksheet, breaks: &[u32]) -> Result<()> {
    if breaks.len() <= 1023 {
        s.set_page_breaks(breaks)?;
    }
    Ok(())
}
fn text(s: &mut Worksheet, r: u32, c: u16, t: &str) -> Result<()> {
    s.write_string_with_format(r - 1, c, t, &TEXT)?;
    Ok(())
}
fn labels(s: &mut Worksheet, r: u32, c: u16, ts: &[&str]) -> Result<()> {
    for (i, t) in ts.iter().enumerate() {
        text(s, r, c + i as u16, t)?;
    }
    Ok(())
}
fn num(s: &mut Worksheet, r: u32, c: u16, n: f64, fmt: &str, edit: bool) -> Result<()> {
    s.write_number_with_format(r - 1, c, n, &val(if edit { &EDIT } else { &TEXT }, fmt))?;
    Ok(())
}
fn fx(s: &mut Worksheet, r: u32, c: u16, formula: impl AsRef<str>, fmt: &str) -> Result<()> {
    let f = formula.as_ref();
    let mut style = if fmt.is_empty() {
        TEXT.clone()
    } else {
        val(&TEXT, fmt)
    };
    if f.contains('!') {
        style = style.set_font_color(SEA);
    }
    s.write_formula_with_format(r - 1, c, f, &style)?;
    Ok(())
}
fn cached(
    s: &mut Worksheet,
    r: u32,
    c: u16,
    formula: &str,
    n: f64,
    fmt: &str,
    style: &Format,
) -> Result<()> {
    s.write_formula_with_format(
        r - 1,
        c,
        Formula::new(formula).set_result(n.to_string()),
        &val(style, fmt),
    )?;
    Ok(())
}
/// Seperti `fx` (gaya sama, termasuk aksen tautan bila rumus mengandung `!`),
/// tetapi hasil cache rumus ditulis eksplisit setara hasil rumus — angka
/// ditulis sebagai string angka, teks sebagai teks (`t="str"` oleh pustaka)
/// — bukan placeholder 0 dari formula polos `fx`. Hasil kosong ditimpa per
/// sel sesudah tulis karena `set_result("")` diperlakukan pustaka sebagai
/// belum diatur dan jatuh ke hasil bawaan 0.
fn fx_cached(
    s: &mut Worksheet,
    r: u32,
    c: u16,
    formula: impl AsRef<str>,
    result: &str,
    fmt: &str,
) -> Result<()> {
    let f = formula.as_ref();
    let mut style = if fmt.is_empty() {
        TEXT.clone()
    } else {
        val(&TEXT, fmt)
    };
    if f.contains('!') {
        style = style.set_font_color(SEA);
    }
    s.write_formula_with_format(r - 1, c, Formula::new(f).set_result(result), &style)?;
    if result.is_empty() {
        s.set_formula_result(r - 1, c, "");
    }
    Ok(())
}
fn blank(s: &mut Worksheet, r: u32, c: u16, fmt: &str) -> Result<()> {
    let style = if fmt.is_empty() {
        EDIT.clone()
    } else {
        val(&EDIT, fmt)
    };
    s.write_blank(r - 1, c, &style)?;
    Ok(())
}
fn band(s: &mut Worksheet, r: u32, c: u16, last: u16, t: &str, fmt: &Format) -> Result<()> {
    if c == last {
        s.write_string_with_format(r - 1, c, t, fmt)?;
    } else {
        s.merge_range(r - 1, c, r - 1, last, t, fmt)?;
    }
    Ok(())
}
fn line(s: &mut Worksheet, r: u32, fields: &[(&str, usize)]) -> Result<()> {
    let h = fields
        .iter()
        .map(|(t, w)| {
            t.split('\n')
                .map(|x| x.chars().count().max(1).div_ceil(*w))
                .sum::<usize>()
        })
        .max()
        .unwrap_or(1);
    s.set_row_height(r - 1, (h * 15 + 4).clamp(19, 405) as u16)?;
    Ok(())
}
fn headers(s: &mut Worksheet, titles: &[&str]) -> Result<()> {
    s.set_row_height(5, 34)?;
    for (j, t) in titles.iter().enumerate() {
        s.write_string_with_format(5, j as u16 + 1, *t, &HEAD)?;
    }
    Ok(())
}

struct Book<'a> {
    p: &'a Project,
    wb: Workbook,
    index: Vec<(String, String, String)>,
    section: &'static str,
    public: bool,
}
impl<'a> Book<'a> {
    fn sheet(
        &mut self,
        name: &str,
        title: &str,
        note: &str,
        widths: &[u16],
        heads: &[&str],
        last: u32,
    ) -> Result<&mut Worksheet> {
        let p = self.p;
        let n = widths.len() as u16;
        let total = widths.iter().sum::<u16>();
        let color = match self.section {
            "Pelaksanaan" => SEA,
            "Administrasi" => CLAY,
            _ => NAVY,
        };
        self.index
            .push((name.into(), title.into(), self.section.into()));
        let s = self.wb.add_worksheet();
        s.set_name(name)?
            .set_screen_gridlines(false)
            .set_margins(1.18, 0.6, 0.65, 0.75, 0.25, 0.36)
            .set_print_center_horizontally(true)
            .set_print_fit_to_pages(1, if last <= 26 { 1 } else { 0 })
            .set_paper_size(if total > 150 { 8 } else { 9 })
            .set_print_area(1, 1, last.max(7) - 1, n)?
            .set_freeze_panes(6, if total > 148 { 3 } else { 0 })?
            .set_zoom(if total > 165 { 85 } else { 95 })
            .set_column_width(0, 2)?;
        if !heads.is_empty() {
            s.set_repeat_rows(5, 5)?;
        }
        if total > 100 {
            s.set_landscape();
        }
        for (j, w) in widths.iter().enumerate() {
            s.set_column_width(j as u16 + 1, *w)?;
        }
        s.set_row_height(1, 31)?
            .set_row_height(2, 46)?
            .set_row_height(3, 6)?
            .set_row_height(4, 30)?;
        let f = plain()
            .set_font_size(14)
            .set_bold()
            .set_border_bottom(FormatBorder::Thin)
            .set_border_bottom_color(color);
        band(s, 2, 1, n, title, &f)?;
        if self.public {
            text(s, 3, 1, "BOQ")?;
        } else {
            jump(s, 3, 1, "Indeks", "B2", "Indeks")?;
        }
        let meta = if self.public {
            format!("{}    /    {}", p.name, p.address)
        } else {
            format!(
                "{}    /    {}    /    Rev. {}\n{}",
                p.name, p.code, p.revision, p.address
            )
        };
        band(s, 3, 2, n, &meta, &plain().set_bold().set_text_wrap())?;
        if !self.public {
            s.write_formula_with_format(
                2,
                2,
                Formula::new(r#"Proyek!C7&"    /    "&Proyek!C8&"    /    Rev. "&Proyek!C19&CHAR(10)&Proyek!C9"#)
                    .set_result(meta),
                &plain().set_bold().set_text_wrap(),
            )?;
        }
        band(s, 5, 1, n, note, &NOTE)?;
        headers(s, heads)?;
        s.set_footer("&R&P / &N");
        Ok(s)
    }
}
/// Private combined workbook. All formulas resolve inside this file.
pub fn export(p: &Project, path: &Path) -> Result<()> {
    HYPERLINKS.store(0, Ordering::SeqCst);
    let mut print;
    let p = if p.items.is_empty() {
        p
    } else {
        print = p.clone();
        print.analyses = crate::print_ahsp::used(p).into_iter().cloned().collect();
        &print
    };
    let mut b = Book {
        p,
        wb: Workbook::new(),
        index: vec![],
        section: "Estimasi",
        public: false,
    };
    reference::forms(&mut b)?;
    reference::support(&mut b)?;
    reference::analysis(&mut b)?;
    forms::cover(&mut b)?;
    b.sheet(
        "Indeks",
        "Daftar isi",
        "Pilih nama lembar untuk membuka dokumen. Tautan Indeks di kiri atas membawa Anda kembali.",
        &[13, 23, 49, 18],
        &["Nomor", "Lembar", "Dokumen", "Buku"],
        50,
    )?;
    forms::project(&mut b)?;
    costs::write(&mut b)?;
    if !p.items.is_empty() {
        takeoff::audit(&mut b)?;
        structure::write(&mut b)?;
    }

    b.section = "Pelaksanaan";
    plan::write(&mut b)?;
    b.section = "Administrasi";
    forms::registers(&mut b)?;
    forms::audit(&mut b)?;
    let s = b.wb.worksheet_from_name("Indeks")?;
    for (i, (name, title, section)) in b.index.iter().enumerate() {
        let r = row(i);
        num(s, r, 1, (i + 1) as f64, "00", false)?;
        jump(s, r, 2, name, "B2", name)?;
        text(s, r, 3, title)?;
        text(s, r, 4, section)?;
        line(s, r, &[(title, 45)])?;
    }
    s.set_print_area(1, 1, end(b.index.len()) - 1, 4)?
        .set_print_fit_to_pages(1, 1)
        .set_paper_size(9)
        .set_portrait();
    b.wb.save(path)?;
    Ok(())
}
/// Construct a new workbook from the tender allowlist, never redact the private one.
pub fn export_boq(p: &Project, path: &Path) -> Result<()> {
    HYPERLINKS.store(0, Ordering::SeqCst);
    let mut b = Book {
        p,
        wb: Workbook::new(),
        index: vec![],
        section: "Estimasi",
        public: true,
    };
    boq(&mut b)?;
    b.wb.save(path)?;
    Ok(())
}
fn boq(b: &mut Book) -> Result<()> {
    let p = b.p;
    let public = b.public;
    let s = b.sheet(
        "BOQ",
        "Daftar kuantitas pekerjaan",
        if public {
            "Dokumen penawaran. Volume sesuai revisi saat ekspor."
        } else {
            "Untuk penawaran, gunakan ekspor khusus BOQ. Buku internal ini memuat nilai biaya."
        },
        &[14, 42, 20, 10, 15],
        &["WBS", "Pekerjaan", "Lokasi", "Satuan", "Volume"],
        end(p.items.len()),
    )?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        labels(s, r, 1, &[&x.code, &x.name, &x.location, &x.unit])?;
        line(s, r, &[(&x.name, 36), (&x.location, 17)])?;
        if public {
            num(s, r, 5, x.qty(), Q, false)?;
        } else {
            cached(s, r, 5, &format!("RAB!G{r}"), x.qty(), Q, &TEXT)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use calamine::{DataType, Reader, Xlsx, open_workbook};
    #[test]
    fn workbook_contract() -> Result<()> {
        let folder = std::env::var_os("TR_XLSX_TEST_DIR").map(std::path::PathBuf::from);
        let keep = folder.is_some();
        let root =
            folder.unwrap_or_else(|| std::env::temp_dir().join(uuid::Uuid::new_v4().to_string()));
        std::fs::create_dir_all(&root)?;
        let mut project = crate::engine::demo();
        let path = root.join("test.xlsx");
        export(&project, &path)?;
        let mut f: Xlsx<_> = open_workbook(&path)?;
        assert!(f.sheet_names().len() >= 30);
        assert_eq!(
            f.worksheet_range("Sampul")?
                .get_value((15, 1))
                .and_then(DataType::as_f64),
            Some(2250000.)
        );
        assert_eq!(
            f.worksheet_range("RAB")?
                .get_value((7, 6))
                .and_then(DataType::as_f64),
            Some(30.)
        );
        assert_eq!(
            f.worksheet_range("RAB")?
                .get_value((7, 8))
                .and_then(DataType::as_f64),
            Some(50000.)
        );
        drop(f);
        project.items[1].readings[0].qty = 34.;
        project.resources[1].price = 160000.;
        project.items[1].weekly = vec![18., 18.];
        let path2 = root.join("revised.xlsx");
        export(&project, &path2)?;
        let mut f: Xlsx<_> = open_workbook(&path2)?;
        assert_eq!(
            f.worksheet_range("Sampul")?
                .get_value((15, 1))
                .and_then(DataType::as_f64),
            Some(2730000.)
        );
        assert_eq!(
            f.worksheet_range("Baseline")?
                .get_value((7, 4))
                .and_then(DataType::as_f64),
            Some(30.)
        );
        drop(f);
        let path3 = root.join("tender.xlsx");
        project.notes = "PRIVATE_TEST".into();
        export_boq(&project, &path3)?;
        let mut f: Xlsx<_> = open_workbook(&path3)?;
        assert_eq!(f.sheet_names(), vec!["BOQ"]);
        assert!(f.worksheet_formula("BOQ")?.is_empty());
        assert!(!format!("{:?}", f.worksheet_range("BOQ")?).contains("PRIVATE_TEST"));
        drop(f);
        if keep {
            export(&Project::default(), &root.join("empty.xlsx"))?;
            project.items[1].details.push(crate::Detail {
                qty: -1.,
                ..Default::default()
            });
            project.items[1].override_qty = Some(35.5);
            project.items[1].reason = "Uji".into();
            project.analyses[0].round_components = true;
            project.analyses[0].components[0].divisor = 7.;
            project.overhead = 5.;
            project.profit = 1.;
            project.tax = 10.;
            project.rounding = 1000.;
            project.round_down = true;
            project.smkk = 10000.;
            println!("rounded {}", project.total());
            export(&project, &root.join("rounded.xlsx"))?;
            let mut large = crate::engine::demo();
            large.baselines.clear();
            let mut item = large.items[1].clone();
            item.name="Pengecatan dinding interior ruang administrasi lantai dasar dan pekerjaan persiapan bidang termasuk pengamplasan sesuai lembar spesifikasi teknis proyek".into();
            item.weekly = vec![30. / 52.; 52];
            large.items = (0..500)
                .map(|i| crate::Item {
                    id: format!("id{i}"),
                    code: format!("P.{i}"),
                    ..item.clone()
                })
                .collect();
            large.freeze("Uji panjang")?;
            large.record(0, 1, 0., "Uji", "Uji")?;
            export(&large, &root.join("large.xlsx"))?;
        } else {
            for file in [path, path2, path3] {
                std::fs::remove_file(file)?;
            }
            std::fs::remove_dir(root)?;
        }
        Ok(())
    }
}
