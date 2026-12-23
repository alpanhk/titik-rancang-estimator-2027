use super::*;
use calamine::Cell;

pub(super) fn csv_prices(p: &mut Project, path: &Path) -> Result<()> {
    let input = std::fs::read_to_string(path).context("Simpan daftar harga sebagai CSV UTF-8.")?;
    // CSV UTF-8 dari Excel berakhiran CRLF: normalisasi ke LF sebelum
    // dibaca agar \r tidak tersangkut pada field terakhir (termasuk header).
    // Newline di dalam isian berkutip ikut ternormalisasi menjadi \n.
    let input = input
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n");
    let mut cells = Vec::new();
    let first = input
        .lines()
        .find(|l| !l.trim().is_empty())
        .unwrap_or_default();
    let sep = if first.contains('\t') {
        b'\t'
    } else if first.contains(';') {
        b';'
    } else {
        b','
    };
    let mut reader = csv::ReaderBuilder::new()
        .delimiter(sep)
        .has_headers(false)
        .trim(csv::Trim::All)
        .from_reader(input.as_bytes());
    for record in reader.records() {
        let record = record
            .context("Jumlah kolom CSV tidak konsisten. Periksa pemisah kolom dan tanda kutip.")?;
        let line = record.position().unwrap().line() as u32;
        for (j, s) in record.iter().enumerate() {
            if !s.is_empty() {
                cells.push(Cell::new((line - 1, j as u32), Data::String(s.to_owned())));
            }
        }
    }
    if !cells.is_empty() {
        prices(p, &p.name.clone(), &Range::from_sparse(cells))?;
    }
    Ok(())
}

pub(super) fn prices(p: &mut Project, name: &str, grid: &Range<Data>) -> Result<bool> {
    let Some((start, offset)) = grid.start() else {
        return Ok(false);
    };
    for (n, row) in grid.rows().take(30).enumerate() {
        let labels: Vec<_> = row
            .iter()
            .map(|v| normalized(&v.to_string()).replace(['.', '(', ')'], ""))
            .collect();
        let col = |options: &[&str]| labels.iter().position(|s| options.contains(&s.as_str()));
        let Some(code_col) = col(&["kode", "kode hsd", "kode sumber daya", "code"]) else {
            continue;
        };
        let Some(price) = col(&[
            "harga",
            "harga satuan",
            "harga dasar",
            "harga satuan dasar",
            "harga rp",
            "harga satuan rp",
            "hsd",
            "price",
        ]) else {
            continue;
        };
        let title = col(&[
            "nama",
            "nama barang",
            "uraian",
            "uraian pekerjaan",
            "deskripsi",
            "nama sumber daya",
            "name",
        ]);
        let unit = col(&["sat", "satuan", "unit"]);
        let kind = col(&["jenis", "kategori", "kelompok", "tipe", "kind"]);
        let mut codes = HashSet::new();
        for (i, row) in grid.rows().enumerate().skip(n + 1) {
            if row.iter().all(|v| v.to_string().trim().is_empty()) {
                continue;
            }
            let get = |c: Option<usize>| {
                c.map(|c| row[c].to_string().trim().to_string())
                    .unwrap_or_default()
            };
            let code = get(Some(code_col));
            let r = start + i as u32 + 1;
            ensure!(
                !code.is_empty() && !matches!(row[code_col], Data::Error(_)),
                "{name} baris {r} tidak memiliki kode yang valid."
            );
            ensure!(
                codes.insert(normalized(&code)),
                "Kode {code} berulang pada {name} baris {r}. Periksa daftar harga."
            );
            let value = number(&row[price]).filter(|v| *v >= 0.).with_context(|| {
                format!("Harga tidak valid untuk {code} pada {name} baris {r}.")
            })?;
            let kind = match normalized(&get(kind)).as_str() {
                "tenaga" | "tenaga kerja" | "upah" | "pekerja" => "Upah",
                "alat" | "peralatan" | "sewa alat" => "Alat",
                "" | "material" | "bahan" => "Bahan",
                other => anyhow::bail!(
                    "Kelompok {other} pada baris {r} perlu diubah ke Upah, Bahan atau Alat."
                ),
            };
            let mut letter = String::new();
            let mut index = offset + price as u32 + 1;
            while index > 0 {
                index -= 1;
                letter.insert(0, (b'A' + (index % 26) as u8) as char);
                index /= 26;
            }
            let title = get(title);
            p.resources.push(Resource {
                name: if title.is_empty() {
                    code.clone()
                } else {
                    title
                },
                code,
                price: value,
                unit: get(unit),
                kind: kind.into(),
                source: format!("{name}!{letter}{r}"),
            });
        }
        return Ok(!p.resources.is_empty());
    }
    Ok(false)
}

pub(super) fn native(p: &mut Project, book: &mut Book) -> Result<()> {
    let meta = Sheet::read(book, "Proyek", false)?;
    let value = |r| meta.text(r, 'C');
    let amount = |r| meta.number(r, 'C').unwrap_or_default();
    if !value(7).is_empty() {
        p.name = value(7);
    }
    p.code = value(8);
    p.address = value(9);
    p.owner = value(10);
    p.consultant = value(11);
    p.contractor = value(12);
    p.period = value(13);
    p.profile = value(14);
    p.date = value(15);
    p.reviewer = value(16);
    p.model = value(17);
    p.notes = value(18);
    p.revision = amount(19) as u64;
    p.overhead = amount(20);
    p.profit = amount(21);
    p.tax = amount(22);
    p.smkk = amount(23);
    p.rounding = amount(24);
    p.round_down = amount(25) != 0.;
    let h = Sheet::read(book, "HSD", false)?;
    for r in 7..=h.last() {
        let code = h.text(r, 'B');
        if code.is_empty() {
            continue;
        }
        let price = h
            .number(r, 'F')
            .filter(|v| *v >= 0.)
            .with_context(|| format!("Verifikasi harga {code} di HSD!F{r}."))?;
        p.resources.push(Resource {
            code,
            name: h.text(r, 'C'),
            unit: h.text(r, 'D'),
            kind: h.text(r, 'E'),
            price,
            source: provenance(&h, r, 'F', 'G'),
        });
    }
    let codes: HashSet<_> = p.resources.iter().map(|v| v.code.as_str()).collect();
    ensure!(
        codes.len() == p.resources.len(),
        "Kode HSD berulang. Periksa kolom B."
    );
    let a = Sheet::read(book, "AHSP", false)?;
    let mut lookup = HashMap::new();
    for r in 7..=a.last() {
        let code = a.text(r, 'B');
        if code.is_empty() {
            continue;
        }
        let idx = *lookup.entry(code.clone()).or_insert_with(|| {
            p.analyses.push(Analysis {
                code,
                name: a.text(r, 'C'),
                unit: a.text(r, 'D'),
                group: a.text(r, 'E'),
                overhead: a.number(r, 'H').unwrap_or_default(),
                source: provenance(&a, r, 'G', 'I'),
                round_components: a.number(r, 'K') == Some(1.),
                components: Vec::new(),
            });
            p.analyses.len() - 1
        });
        let code = a.text(r, 'F');
        if code.is_empty() {
            continue;
        }
        ensure!(
            codes.contains(code.as_str()),
            "AHSP!F{r} memakai {code} yang tidak tersedia di HSD."
        );
        let coef = a
            .number(r, 'G')
            .with_context(|| format!("Periksa koefisien AHSP!G{r}."))?;
        let divisor = a.number(r, 'J').unwrap_or_default();
        ensure!(
            coef >= 0. && divisor >= 0.,
            "Koefisien atau pembagi negatif pada AHSP baris {r}."
        );
        p.analyses[idx].components.push(Component {
            code,
            coef,
            divisor,
        });
    }
    if book.sheet_names().iter().any(|s| s == "RAB") {
        let b = Sheet::read(book, "RAB", false)?;
        for r in 7..=b.last() {
            let code = b.text(r, 'B');
            if code.is_empty() || code == "Jumlah pekerjaan" && b.text(r, 'C').is_empty() {
                continue;
            }
            let analysis = b.text(r, 'H');
            ensure!(
                analysis.is_empty() || lookup.contains_key(&analysis),
                "RAB!H{r} memakai {analysis} yang tidak tersedia di AHSP."
            );
            let qty = b.number(r, 'G').with_context(|| {
                format!("Volume RAB!G{r} tidak terbaca. Hitung ulang dan simpan di Excel.")
            })?;
            let price = b.number(r, 'L').or_else(|| b.number(r, 'I'));
            ensure!(
                !analysis.is_empty() || price.is_some(),
                "Harga RAB baris {r} tidak terbaca."
            );
            p.items.push(Item {
                id: id(),
                code,
                name: b.text(r, 'C'),
                group: b.text(r, 'D'),
                location: b.text(r, 'E'),
                unit: b.text(r, 'F'),
                analysis,
                price: price.unwrap_or_default(),
                source: provenance(&b, r, 'I', 'K'),
                details: vec![Detail {
                    qty,
                    note: b.address(r, 'G'),
                    ..Default::default()
                }],
                rap: b.number(r, 'M').unwrap_or_default(),
                ..Default::default()
            });
        }
        if !p.items.is_empty() {
            p.warnings.push("Impor Excel memakai volume total tiap baris. Rincian, hubungan model, jadwal, baseline dan progres perlu diperiksa di proyek asli.".into());
        }
    }
    Ok(())
}

fn provenance(sheet: &Sheet, row: u32, col: char, source: char) -> String {
    let s = sheet.text(row, source);
    let here = sheet.address(row, col);
    if s.is_empty() {
        here
    } else if s.starts_with(&here) {
        s
    } else {
        format!("{here} · {s}")
    }
}
