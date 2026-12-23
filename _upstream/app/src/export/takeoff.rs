use super::*;
use crate::{Item, measure};
pub(super) fn audit(b: &mut Book) -> Result<()> {
    let p = b.p;
    let count = p.items.iter().map(|i| i.readings.len()).sum::<usize>();
    let s = b.sheet(
        "Register BIM",
        "Register elemen Revit",
        "Identitas asli per pengukuran. Elemen yang sama dapat dipakai untuk beberapa pekerjaan.",
        &[14, 16, 21, 18, 23, 34, 18, 15, 45, 40, 48],
        &[
            "WBS",
            "Element ID",
            "Lantai",
            "Zona",
            "Family",
            "Tipe / material",
            "Metode",
            "Satuan",
            "Unique ID",
            "Tautan",
            "Dasar ukur",
        ],
        end(count),
    )?;
    let mut r = 7;
    for i in &p.items {
        for y in &i.readings {
            labels(
                s,
                r,
                1,
                &[
                    &i.code,
                    &y.element_id,
                    &y.level,
                    &y.zone,
                    &y.family,
                    &y.label,
                    &y.method,
                    &y.unit,
                    &y.uid,
                    &y.link,
                    &y.source,
                ],
            )?;
            line(
                s,
                r,
                &[
                    (&y.source, 40),
                    (&y.label, 29),
                    (&y.uid, 38),
                    (&y.family, 18),
                ],
            )?;
            r += 1;
        }
    }
    let s=b.sheet("Validasi Volume","Rekonsiliasi dimensi dan volume model","Selisih = Revit dikurangi dimensi. Jika keputusan belum dibuat, nilai Revit hanya sementara. Tetapkan pilihan di editor pekerjaan.",&[14,15,19,12,12,12,15,15,15,22,15,10],&["WBS","Elemen","Lantai / zona","P (m)","L (m)","T (m)","Dimensi","Revit","Selisih","Keputusan","Dipakai","Sat."],end(count))?;
    let mut r = 7;
    for i in &p.items {
        for y in &i.readings {
            jump(s, r, 1, "Register BIM", &format!("B{r}"), &i.code)?;
            text(s, r, 2, &y.element_id)?;
            text(s, r, 3, &y.place())?;
            if let Some(d) = y.dimensions {
                for (k, v) in d.into_iter().enumerate() {
                    if v > 0. {
                        num(s, r, k as u16 + 4, v, Q, false)?;
                    }
                }
                cached(
                    s,
                    r,
                    7,
                    &format!("PRODUCT(E{r}:G{r})"),
                    y.calculated().unwrap(),
                    Q,
                    &TEXT,
                )?;
                cached(
                    s,
                    r,
                    9,
                    &format!("I{r}-H{r}"),
                    y.qty - y.calculated().unwrap(),
                    Q,
                    &TEXT,
                )?;
            }
            num(s, r, 8, y.qty, Q, false)?;
            let style = if y.pending() || y.stale {
                TEXT.clone()
                    .set_background_color("#FFE1B3")
                    .set_font_color("#943400")
            } else {
                TEXT.clone()
            };
            s.write_string_with_format(r - 1, 10, y.verdict(), &style)?;
            cached(
                s,
                r,
                11,
                &if y.choice == 2 {
                    format!("H{r}")
                } else {
                    format!("I{r}")
                },
                y.value(),
                Q,
                &TEXT,
            )?;
            text(s, r, 12, &i.unit)?;
            s.set_row_height(r - 1, 32)?;
            r += 1;
        }
    }
    let s = b.wb.worksheet_from_name("Rincian")?;
    let mut src = 7;
    let mut print_row = 15;
    let mut last = None;
    let mut r = 7;
    for i in &p.items {
        if last != Some(&i.group) {
            print_row += 1;
            last = Some(&i.group);
        }
        let mut manual_row = print_row;
        for g in measure::groups(i) {
            let y = &i.readings[g[0]];
            for k in &g {
                s.write_number(src - 1 + *k as u32, 10, (src + g[0] as u32) as f64)?;
            }
            manual_row += 1 + u32::from(y.conflict() && y.choice != 2);
        }
        for (k, d) in i.details.iter().enumerate() {
            if measure::manual(d, &i.unit).is_some() {
                cached(
                    s,
                    src + i.readings.len() as u32 + k as u32,
                    6,
                    &format!("'Backup Volume'!O{}", manual_row + k as u32),
                    d.qty,
                    Q,
                    &TEXT,
                )?;
            }
        }
        print_row = manual_row
            + i.details.len() as u32
            + u32::from(i.details.is_empty() && i.readings.is_empty())
            + u32::from(i.override_qty.is_some());
        for (k, y) in i.readings.iter().enumerate() {
            cached(
                s,
                src + k as u32,
                6,
                &format!("'Validasi Volume'!L{r}"),
                y.value(),
                Q,
                &TEXT,
            )?;
            jump(
                s,
                src + k as u32,
                9,
                "Validasi Volume",
                &format!("B{r}"),
                y.verdict(),
            )?;
            r += 1;
        }
        src += (i.readings.len() + i.details.len()).max(1) as u32;
    }
    s.set_column_hidden(10)?;
    super::sketch::append(b)
}
pub(super) struct Line {
    pub name: String,
    pub place: String,
    pub dims: Option<[f64; 3]>,
    pub count: f64,
    pub coef: f64,
    pub source: String,
    pub warn: bool,
}
fn sum(v: &[usize], base: u32) -> String {
    let a = base + v[0] as u32;
    let z = base + *v.last().unwrap() as u32;
    if a == z {
        format!("Rincian!G{a}")
    } else {
        format!("SUMIF(Rincian!K{a}:K{z},{a},Rincian!G{a}:G{z})")
    }
}
pub(super) fn lines(i: &Item, src: u32) -> Vec<Line> {
    let mut rows = vec![];
    for g in measure::groups(i) {
        let y = &i.readings[g[0]];
        let n = g.len() as f64;
        let actual = g.iter().map(|&k| i.readings[k].value()).sum::<f64>();
        let note = if y.dimensions.is_none() {
            "Ukur langsung"
        } else {
            y.verdict()
        };
        let label = format!("{} · {}", y.label, note);
        let diff = y.conflict() && y.choice != 2;
        let expr = if diff || y.dimensions.is_none() {
            sum(&g, src)
        } else {
            "dim".into()
        };
        let gross = y.calculated().unwrap_or(y.qty) * n;
        rows.push(Line {
            name: label,
            place: y.place(),
            dims: y.dimensions,
            count: n,
            coef: 1.,
            source: if diff { String::new() } else { expr.clone() },
            warn: y.pending() || y.stale,
        });
        if diff {
            rows.push(Line {
                name: "Koreksi geometri bersih".into(),
                place: y.place(),
                dims: None,
                count: 1.,
                coef: (actual - gross).signum(),
                source: expr,
                warn: y.pending() || y.stale,
            });
        }
    }
    for (k, v) in i.details.iter().enumerate() {
        let pos = src + i.readings.len() as u32 + k as u32;
        let dim = measure::manual(v, &i.unit);
        let (count, coef) = dim
            .map(|(_, n, c)| (n, c))
            .unwrap_or((1., if v.qty < 0. { -1. } else { 1. }));
        rows.push(Line {
            name: if v.note.is_empty() {
                "Manual".into()
            } else {
                v.note.clone()
            },
            place: v.location.clone(),
            dims: dim.map(|d| d.0),
            count,
            coef,
            source: format!("Rincian!G{pos}"),
            warn: false,
        });
    }
    if rows.is_empty() {
        rows.push(Line {
            name: "Belum diukur".into(),
            place: i.location.clone(),
            dims: None,
            count: 1.,
            coef: 1.,
            source: format!("Rincian!G{src}"),
            warn: true,
        });
    }
    rows
}
