use super::*;
pub(super) fn cover(b: &mut Book) -> Result<()> {
    let p = b.p;
    b.index.push((
        "Sampul".into(),
        "Sampul dan nilai akhir".into(),
        "Estimasi".into(),
    ));
    let s = b.wb.add_worksheet();
    s.set_name("Sampul")?
        .set_screen_gridlines(false)
        .set_column_width(0, 2)?
        .set_print_area(1, 1, 27, 4)?
        .set_paper_size(9)
        .set_print_fit_to_pages(1, 1)
        .set_print_center_horizontally(true)
        .set_print_center_vertically(true)
        .set_margins(1.18, 0.6, 0.65, 0.75, 0.25, 0.36);
    for j in 1..=4 {
        s.set_column_width(j, 21)?;
    }
    let dark = plain()
        .set_bold()
        .set_background_color(NAVY)
        .set_font_color(Color::White)
        .set_indent(1);
    band(s, 2, 1, 3, "TITIK RANCANG     /     ESTIMATOR", &dark)?;
    band(
        s,
        2,
        4,
        4,
        "DRAF INTERNAL",
        &dark.clone().set_background_color(SEA),
    )?;
    s.set_row_height(1, 35)?;
    band(
        s,
        5,
        1,
        4,
        "Rencana anggaran biaya",
        &plain().set_font_size(23).set_bold(),
    )?;
    s.set_row_height(4, 42)?;
    band(
        s,
        6,
        1,
        4,
        "Estimasi, jadwal dan administrasi pelaksanaan",
        &plain().set_font_size(13).set_font_color(SEA),
    )?;
    s.set_row_height(5, 25)?;
    for (r, j, value, h, size) in [(9, 7, &p.name, 90, 19), (10, 9, &p.address, 56, 13)] {
        let fmt = plain().set_font_size(size).set_text_wrap().set_bold();
        band(s, r, 1, 4, "", &fmt)?;
        s.write_formula_with_format(
            r - 1,
            1,
            Formula::new(format!(r#"Proyek!C{j}&"""#)).set_result(value),
            &fmt,
        )?
        .set_row_height(r - 1, h)?;
    }
    band(s, 15, 1, 4, "NILAI AKHIR", &TOT)?;
    band(s, 16, 1, 4, "", &plain())?;
    s.set_row_height(14, 25)?.set_row_height(15, 48)?;
    for (i, (label, j)) in [
        ("Nomor dokumen", 8),
        ("Pemilik", 10),
        ("Konsultan", 11),
        ("Pelaksana", 12),
        ("Periode harga", 13),
        ("Tanggal", 15),
        ("Revisi", 19),
    ]
    .iter()
    .enumerate()
    {
        let r = 19 + i as u32;
        text(s, r, 1, label)?;
        band(s, r, 2, 4, "", &TEXT)?;
        fx(s, r, 2, format!(r#"Proyek!C{j}&"""#), "")?;
        s.set_row_height(r - 1, 30)?;
    }
    for (i, name) in ["Indeks", "Rekap", "RAB", "Kurva S"].iter().enumerate() {
        jump(s, 28, i as u16 + 1, name, "B2", name)?;
    }
    s.set_row_height(27, 28)?;
    Ok(())
}
pub(super) fn project(b: &mut Book) -> Result<()> {
    let p = b.p;
    let s=b.sheet("Proyek","Identitas proyek dan dasar perhitungan","Tarif ditulis sebagai angka persen. Untuk sepuluh persen, masukkan 10. Status dan identitas mengikuti data saat ekspor.",&[25,46,29],&["Parameter","Data proyek","Keterangan"],31)?;
    for (i, (key, value)) in [
        ("Pekerjaan", &p.name),
        ("Nomor dokumen", &p.code),
        ("Lokasi / alamat", &p.address),
        ("Pemilik", &p.owner),
        ("Konsultan", &p.consultant),
        ("Kontraktor", &p.contractor),
        ("Periode harga", &p.period),
        ("Profil estimasi", &p.profile),
        ("Tanggal", &p.date),
        ("Pemeriksa", &p.reviewer),
        ("Model", &p.model),
        ("Lingkup dan catatan", &p.notes),
    ]
    .iter()
    .enumerate()
    {
        let r = row(i);
        text(s, r, 1, key)?;
        s.write_string_with_format(r - 1, 2, value.as_str(), &EDIT)?;
        line(s, r, &[(value, 38)])?;
    }
    for (i, (key, v, fmt, note)) in [
        ("Revisi", p.revision as f64, "0", "Versi saat ekspor"),
        ("Biaya umum", p.overhead, RATE, "Dari jumlah pekerjaan"),
        ("Keuntungan", p.profit, RATE, "Dari jumlah pekerjaan"),
        ("Pajak", p.tax, RATE, "Setelah biaya dan SMKK"),
        ("SMKK", p.smkk, RP, "Pagu sekaligus"),
        ("Kelipatan pembulatan", p.rounding, RP, "Nol menonaktifkan"),
        (
            "Arah pembulatan",
            p.round_down as i32 as f64,
            "0",
            "1 ke bawah, 0 terdekat",
        ),
    ]
    .iter()
    .enumerate()
    {
        let r = 19 + i as u32;
        text(s, r, 1, key)?;
        num(s, r, 2, *v, fmt, i != 0)?;
        text(s, r, 3, note)?;
        s.set_row_height(r - 1, 23)?;
    }
    text(s, 26, 1, "Sinkronisasi terakhir")?;
    text(s, 26, 2, &p.last_sync)?;
    text(s, 27, 1, "Tahun anggaran")?;
    s.write_string_with_format(26, 2, crate::print_ahsp::year(p), &EDIT)?;
    band(s, 28, 1, 3, "Pengesahan dokumen", &TOT)?;
    headers_sign(s, 29)?;
    text(s, 32, 1, "Sub kegiatan")?;
    s.write_blank(31, 2, &EDIT)?.set_print_area(1, 1, 31, 3)?;
    Ok(())
}
fn headers_sign(s: &mut Worksheet, r: u32) -> Result<()> {
    for (i, label) in ["Penyusun", "Pemeriksa", "Pemberi persetujuan"]
        .iter()
        .enumerate()
    {
        let j = i as u16 + 1;
        s.write_string_with_format(r - 1, j, *label, &plain().set_align(Center))?
            .write_blank(r, j, &TEXT)?
            .write_string_with_format(
                r + 1,
                j,
                "Nama dan tanggal",
                &NOTE.clone().set_align(Center),
            )?;
    }
    s.set_row_height(r, 58)?;
    Ok(())
}
pub(super) fn registers(b: &mut Book) -> Result<()> {
    for &(name, title, note, heads) in crate::control::REGISTERS {
        let entries =
            b.p.control
                .registers
                .get(name)
                .map(Vec::as_slice)
                .unwrap_or_default();
        let last = if entries.is_empty() {
            18
        } else {
            end(entries.len())
        };

        let s = b.sheet(
            name,
            title,
            &format!("Formulir. {note}"),
            &[15, 25, 21, 18, 32, 32, 18, 20],
            &heads,
            last,
        )?;
        for r in 7..=last {
            if let Some(entry) = entries.get((r - 7) as usize) {
                for (j, v) in entry.iter().enumerate() {
                    if name == "Perubahan" && (j == 2 || j == 4) && !v.is_empty() {
                        num(
                            s,
                            r,
                            j as u16 + 1,
                            crate::engine::num(v)?,
                            if j == 4 { RP } else { Q },
                            true,
                        )?;
                    } else {
                        text(s, r, j as u16 + 1, v)?;
                    }
                }
                let cells = entry
                    .iter()
                    .zip([12, 21, 17, 14, 27, 27, 14, 16])
                    .map(|(v, w)| (v.as_str(), w))
                    .collect::<Vec<_>>();
                line(s, r, &cells)?;
                continue;
            }
            s.set_row_height(r - 1, 38)?;
            for c in 1..=8 {
                blank(
                    s,
                    r,
                    c,
                    if name == "Perubahan" && c == 5 {
                        RP
                    } else {
                        ""
                    },
                )?;
            }
        }
    }
    let p = b.p;
    let s=b.sheet("RKS","Draf persyaratan teknis dan metode kerja","Lengkapi per kode sesuai dokumen kontrak sebelum digunakan. Isian teknis memerlukan persetujuan penanggung jawab.",&[15,35,24,37,37,31,22],&["WBS","Pekerjaan","Acuan","Persyaratan teknis","Metode pelaksanaan","Pemeriksaan mutu","Penanggung jawab"],end(p.items.len()))?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        labels(s, r, 1, &[&x.code, &x.name])?;
        for c in 3..=7 {
            blank(s, r, c, "")?;
        }
        line(s, r, &[(&x.name, 29), ("   ", 1)])?;
    }
    Ok(())
}
pub(super) fn audit(b: &mut Book) -> Result<()> {
    let p = b.p;
    let mut notes = p.inspect();
    notes.extend(p.warnings.iter().cloned());
    let e = end(p.items.len());
    let s=b.sheet("Periksa","Pemeriksaan dokumen","Pemeriksaan tabel mengikuti perubahan Excel. Temuan dari aplikasi di bagian bawah mencerminkan kondisi saat ekspor.",&[15,37,21,22,22,24],&["WBS","Pekerjaan","Volume","Harga","Alokasi jadwal","Sumber"],e+3+notes.len()as u32)?;
    for (i, x) in p.items.iter().enumerate() {
        let r = row(i);
        jump(s, r, 1, "RAB", &format!("B{r}"), &x.code)?;
        text(s, r, 2, &x.name)?;
        fx(
            s,
            r,
            3,
            format!(r#"IF(RAB!G{r}<=0,"Cek volume",Volume!M{r})"#),
            "",
        )?;
        fx(s, r, 4, format!(r#"IF(RAB!I{r}<=0,"Cek harga","")"#), "")?;
        fx(
            s,
            r,
            5,
            format!(r#"IF(ABS(Jadwal!J{r})>0.000001,"Cek alokasi","")"#),
            "",
        )?;
        fx(
            s,
            r,
            6,
            format!(r#"IF(AND(RAB!H{r}="",RAB!K{r}=""),"Isi sumber","")"#),
            "",
        )?;
        line(s, r, &[(&x.name, 31)])?;
    }
    band(s, e + 2, 1, 6, "Temuan aplikasi saat ekspor", &TOT)?;
    if notes.is_empty() {
        band(
            s,
            e + 3,
            1,
            6,
            "Tidak ada temuan dari pemeriksaan aplikasi saat ekspor.",
            &NOTE,
        )?;
    }
    for (i, note) in notes.iter().enumerate() {
        let r = e + 3 + i as u32;
        band(s, r, 1, 6, note, &TEXT)?;
        line(s, r, &[(note, 119)])?;
    }
    Ok(())
}
