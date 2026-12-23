use crate::{engine::*, *};
use anyhow::Result;
use std::{io::Write, path::Path};
mod ahsp;
mod paper;
use paper::*;
fn start(w: &mut Paper, p: &Project, title: &str) {
    w.pages.push(String::new());
    w.rect(0., 0., 595., 7., GREEN);
    w.text(
        36.,
        36.,
        9.,
        true,
        GREEN,
        "T I T I K   R A N C A N G    /    E S T I M A T O R",
    );
    w.right(
        558.,
        36.,
        9.,
        false,
        MUTE,
        &format!("DRAF    /    REV. {}    /    {}", p.revision, today()),
    );
    w.text(36., 68., 19., true, INK, title);
    for (n, s) in [&p.name, &p.address].iter().enumerate() {
        w.text(
            36.,
            87. + n as f32 * 14.,
            9.,
            false,
            MUTE,
            &s.chars().take(87).collect::<String>(),
        );
    }
    w.line(36., 797., 558., 797., 0.6, RULE);
    w.text(36., 815., 8., false, MUTE, &p.code);
    w.right(
        558.,
        815.,
        8.,
        true,
        GREEN,
        &format!("HALAMAN   {:02}", w.pages.len()),
    );
}
fn table(
    w: &mut Paper,
    p: &Project,
    title: &str,
    labels: &[&str],
    widths: &[f32],
    rows: Vec<Vec<String>>,
) {
    let mut first = true;
    let mut y = 900.;
    for row in rows {
        let lines = row
            .iter()
            .zip(widths)
            .map(|(s, width)| w.wrap(s, 8., false, *width - 9.))
            .collect::<Vec<_>>();
        let h = lines.iter().map(|l| l.len()).max().unwrap_or(1) as f32 * 10. + 11.;
        if y + h > 782. {
            if first {
                start(w, p, title);
                first = false;
                y = 119.;
            } else {
                w.pages.push(String::new());
                w.line(36., 797., 558., 797., 0.6, RULE);
                w.right(
                    558.,
                    815.,
                    8.,
                    true,
                    GREEN,
                    &format!("HALAMAN   {:02}", w.pages.len()),
                );
                y = 40.;
            }
            w.rect(36., y, 522., 24., INK);
            let mut x = 36.;
            for (l, width) in labels.iter().zip(widths) {
                w.text(x + 4., y + 15., 8., true, WHITE, l);
                x += width;
            }
            y += 24.;
        }
        let mut x = 36.;
        for (l, width) in lines.iter().zip(widths) {
            for (k, s) in l.iter().enumerate() {
                let yy = y + 13. + k as f32 * 10.;
                if s.starts_with("Rp ") {
                    w.right(x + width - 4., yy, 8., false, GREEN, s);
                } else {
                    w.text(x + 4., yy, 8., false, INK, s);
                }
            }
            x += width;
        }
        y += h;
        w.line(36., y, 558., y, 0.4, RULE);
    }
}
pub fn pdf(p: &Project, path: &Path) -> Result<()> {
    let fonts = std::path::PathBuf::from(std::env::var_os("WINDIR").unwrap_or("C:/Windows".into()))
        .join("Fonts");
    let reg = std::fs::read(fonts.join("arial.ttf"))?;
    let bold = std::fs::read(fonts.join("arialbd.ttf"))?;
    let mut w = Paper::new(&reg, &bold)?;
    start(&mut w, p, "Rencana anggaran biaya");
    w.rect(36., 141., 522., 201., INK);
    w.text(56., 175., 10., true, WHITE, "ESTIMASI BIAYA KONSTRUKSI");
    for (k, s) in w.wrap(&p.name, 19., true, 479.).iter().take(3).enumerate() {
        w.text(56., 215. + k as f32 * 23., 19., true, WHITE, s);
    }
    w.text(56., 313., 26., true, WHITE, &rp(p.total()));
    for (k, (l, v)) in [
        ("Pemilik", &p.owner),
        ("Konsultan", &p.consultant),
        ("Kontraktor", &p.contractor),
        ("Periode harga", &p.period),
        ("Profil", &p.profile),
        ("Pemeriksa", &p.reviewer),
    ]
    .iter()
    .enumerate()
    {
        let y = 381. + k as f32 * 35.;
        w.text(36., y, 10., true, GREEN, l);
        w.text(
            173.,
            y,
            10.,
            false,
            INK,
            &v.chars().take(64).collect::<String>(),
        );
        w.line(36., y + 9., 558., y + 9., 0.5, RULE);
    }
    w.text(
        36.,
        630.,
        10.,
        true,
        CLAY,
        &format!(
            "{} temuan validasi   /   {} catatan sumber",
            p.inspect().len(),
            p.warnings.len()
        ),
    );
    w.text(36., 671., 10., false, MUTE, "Disusun oleh");
    w.text(347., 671., 10., false, MUTE, "Diperiksa oleh");
    w.line(36., 754., 225., 754., 0.6, INK);
    w.line(347., 754., 535., 754., 0.6, INK);
    let mut groups = std::collections::BTreeMap::new();
    for i in &p.items {
        *groups.entry(i.group.clone()).or_insert(0.) += p.hsp(i) * i.qty();
    }
    let mut rows = groups
        .into_iter()
        .map(|(g, a)| vec![g, rp(a)])
        .collect::<Vec<_>>();
    let d = p.direct();
    let sub = d * (1. + (p.overhead + p.profit) / 100.) + p.smkk;
    let excl = p.ppn_excluded();
    let dasar = sub - excl;
    let mut rekap: Vec<(&str, f64)> = vec![
        ("Biaya langsung", d),
        ("Biaya umum", d * p.overhead / 100.),
        ("Keuntungan", d * p.profit / 100.),
        ("SMKK", p.smkk),
    ];
    if excl > 0. {
        rekap.push(("Pengecualian PPN [NONPPN]", -excl));
    }
    rekap.push(("Pajak", dasar * p.tax / 100.));
    rekap.push(("Pembulatan", p.total() - (sub + dasar * p.tax / 100.)));
    rekap.push(("Total RAB", p.total()));
    for (label, v) in rekap {
        rows.push(vec![label.into(), rp(v)]);
    }
    table(
        &mut w,
        p,
        "Rekapitulasi RAB",
        &["Kelompok", "Nilai"],
        &[362., 160.],
        rows,
    );
    table(
        &mut w,
        p,
        "Rincian pekerjaan",
        &["WBS", "Pekerjaan", "Sat.", "Volume", "HSP", "Jumlah"],
        &[52., 182., 32., 56., 95., 105.],
        p.items
            .iter()
            .map(|i| {
                vec![
                    i.code.clone(),
                    i.name.clone(),
                    i.unit.clone(),
                    fmt(i.qty()),
                    rp(p.hsp(i)),
                    rp(i.qty() * p.hsp(i)),
                ]
            })
            .collect(),
    );
    let mut rows = vec![];
    for i in &p.items {
        for d in &i.details {
            rows.push(vec![
                i.code.clone(),
                d.location.clone(),
                d.note.clone(),
                fmt(d.qty),
                i.unit.clone(),
            ]);
        }
        for r in &i.readings {
            rows.push(vec![
                i.code.clone(),
                r.level.clone(),
                format!(
                    "{} {} • {}",
                    if r.stale { "DATA LAMA" } else { "Revit" },
                    r.label,
                    r.source
                ),
                fmt(r.value()),
                i.unit.clone(),
            ]);
        }
        if i.override_qty.is_some() {
            rows.push(vec![
                i.code.clone(),
                "Pengganti".into(),
                i.reason.clone(),
                fmt(i.qty()),
                i.unit.clone(),
            ]);
        }
    }
    table(
        &mut w,
        p,
        "Backup volume",
        &["WBS", "Lokasi", "Bukti ukur", "Volume", "Sat."],
        &[55., 90., 265., 70., 42.],
        rows,
    );
    let used = ahsp::render(&mut w, p);
    table(
        &mut w,
        p,
        "Harga satuan dasar",
        &["Kode", "Sumber daya", "Sat.", "Harga", "Sumber"],
        &[76., 170., 39., 94., 143.],
        p.resources
            .iter()
            .filter(|r| used.contains(&r.code))
            .map(|r| {
                vec![
                    r.code.clone(),
                    r.name.clone(),
                    r.unit.clone(),
                    rp(r.price),
                    r.source.clone(),
                ]
            })
            .collect(),
    );
    if let Some(b) = p.baselines.last() {
        let pts = curve(b);
        start(&mut w, p, "Kurva S dan progres");
        let xy = |k: usize, v: f64| {
            (
                73. + 470. * k as f32 / pts.len().max(1) as f32,
                465. - v as f32 * 3.,
            )
        };
        for v in [0., 25., 50., 75., 100.] {
            let y = xy(0, v).1;
            w.line(73., y, 543., y, 0.5, RULE);
            w.text(36., y, 9., false, MUTE, &format!("{v}%"));
        }
        let mut last = xy(0, 0.);
        let mut actual = Some(last);
        for (k, v, a, _) in &pts {
            let pt = xy(*k, *v);
            w.line(last.0, last.1, pt.0, pt.1, 2., GREEN);
            last = pt;
            if k % pts.len().div_ceil(12) == 0 {
                w.text(pt.0 - 7., 480., 8., false, INK, &format!("M{k}"));
            }
            if let Some(v) = a {
                let pt = xy(*k, *v);
                if let Some(x) = actual {
                    w.line(x.0, x.1, pt.0, pt.1, 2., CLAY);
                }
                w.rect(pt.0 - 2., pt.1 - 2., 4., 4., CLAY);
                actual = Some(pt);
            } else {
                actual = None;
            }
        }
        w.text(70., 525., 11., true, GREEN, "Rencana kumulatif");
        w.text(282., 525., 11., true, CLAY, "Aktual disetujui");
        table(
            &mut w,
            p,
            "Progres mingguan",
            &["Minggu", "Rencana", "Aktual", "Selisih", "Prestasi"],
            &[65., 95., 105., 95., 162.],
            pts.into_iter()
                .map(|(k, v, a, t)| {
                    vec![
                        k.to_string(),
                        format!("{v:.2}%"),
                        a.map_or("-".into(), |a| format!("{a:.2}%")),
                        a.map_or("-".into(), |a| format!("{:.2} pp", a - v)),
                        if a.is_some() { rp(t) } else { "-".into() },
                    ]
                })
                .collect(),
        );
    }
    let issues = p.inspect();
    table(
        &mut w,
        p,
        "Pemeriksaan data",
        &["No.", "Catatan"],
        &[40., 482.],
        issues
            .iter()
            .chain(p.warnings.iter())
            .enumerate()
            .map(|(k, s)| vec![(k + 1).to_string(), s.clone()])
            .collect(),
    );
    w.save(path)
}
pub fn docx(p: &Project, path: &Path) -> Result<()> {
    let mut z = zip::ZipWriter::new(std::fs::File::create(path)?);
    let mut put = |name: &str, s: &str| -> Result<()> {
        z.start_file(name, zip::write::SimpleFileOptions::default())?;
        z.write_all(s.as_bytes())?;
        Ok(())
    };
    put(
        "[Content_Types].xml",
        r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#,
    )?;
    put(
        "_rels/.rels",
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#,
    )?;
    let mut xml = String::from(
        r#"<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>"#,
    );
    for (t, fields) in [
        (
            "Spesifikasi dan metode kerja",
            "Kode WBS dan lingkup|Rujukan gambar|Bahan dan standar|Tahap pelaksanaan|Pengendalian risiko|Kriteria penerimaan",
        ),
        (
            "Laporan harian",
            "Tanggal dan cuaca|Jumlah pekerja|Bahan dan alat|Volume terpasang|Kendala|Tindakan lanjutan",
        ),
        (
            "Laporan mingguan",
            "Periode|Target dan realisasi|Deviasi|Bukti pekerjaan|Rencana pemulihan",
        ),
        (
            "Laporan bulanan",
            "Periode|Nilai prestasi|Jadwal dan deviasi|Arus kas|Keputusan",
        ),
        (
            "Opname bersama",
            "Pekerjaan dan lokasi|Satuan dan volume|Perhitungan|Lampiran|Kesepakatan",
        ),
        (
            "Berita acara serah terima",
            "Tanggal dan pihak|Dasar kontrak|Hasil pemeriksaan|Kekurangan|Batas penyelesaian|Lampiran dan persetujuan",
        ),
    ] {
        if xml.contains("<w:p>") {
            xml.push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
        }
        let mut par = |s: &str, size: usize| {
            xml.push_str(&format!(r#"<w:p><w:pPr><w:spacing w:after="180"/></w:pPr><w:r><w:rPr><w:color w:val="163B48"/><w:sz w:val="{size}"/></w:rPr><w:t>{}</w:t></w:r></w:p>"#,quick_xml::escape::escape(s)));
        };
        par(
            &format!("{}   /   DRAF    •    R{}", p.code, p.revision),
            20,
        );
        par(t, 36);
        par(&p.name, 25);
        par(&p.address, 21);
        for f in fields.split('|') {
            par(f, 22);
            par(
                "_____________________________________________________________________",
                20,
            );
        }
        par(
            "Disusun oleh                                      Diperiksa oleh",
            22,
        );
    }
    xml.push_str(r#"<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="850" w:bottom="1134" w:left="1701" w:header="550" w:footer="550" w:gutter="0"/></w:sectPr></w:body></w:document>"#);
    put("word/document.xml", &xml)?;
    z.finish()?;
    Ok(())
}
pub fn pdf_ahsp(p: &Project, path: &Path) -> Result<()> {
    let fonts = std::path::PathBuf::from(std::env::var_os("WINDIR").unwrap_or("C:/Windows".into()))
        .join("Fonts");
    let reg = std::fs::read(fonts.join("calibri.ttf"))
        .or_else(|_| std::fs::read(fonts.join("arial.ttf")))?;
    let bold = std::fs::read(fonts.join("calibrib.ttf"))
        .or_else(|_| std::fs::read(fonts.join("arialbd.ttf")))?;
    let mut w = Paper::new(&reg, &bold)?;
    ahsp::render(&mut w, p);
    anyhow::ensure!(
        !w.pages.is_empty(),
        "Belum ada AHSP yang terhubung dengan RAB."
    );
    w.save(path)
}
