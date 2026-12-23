//! Cipta Karya per bidang, and the consolidated RAB LOG / Analisa 25 format.
use super::*;

pub(super) fn read(p: &mut Project, book: &mut Book, names: &[String], path: &Path) -> Result<()> {
    let rab = names.iter().any(|n| n == "Analisa 25") && names.iter().any(|n| n == "Harsat");
    let hsd = if rab { "Harsat" } else { "Upah & Bahan" };
    p.profile = "Konsultan".into();
    p.notes = format!(
        "Sumber impor {}.xlsx. Harga dan volume mengikuti hasil terakhir yang disimpan di Excel.",
        p.name
    );
    let mut lib = Library::default();
    lib.read_prices(&Sheet::read(book, hsd, !rab)?, rab, p);
    let master_count = p.resources.len();
    ensure!(master_count > 0, "{hsd} tidak memiliki harga numerik.");
    for name in names {
        if name == hsd || (rab && name != "Analisa 25") {
            continue;
        }
        let mut s = Sheet::read(book, name, !rab)?;
        if rab {
            s.formulas = super::formulas::templates(path, name)?;
        }
        lib.read_analyses(&s, rab, p);
    }
    if rab && names.iter().any(|n| n == "RAB LOG") {
        read_rab(book, p, names)?;
    }
    for (n, msg) in [
        (
            lib.duplicate,
            "kode AHSP ganda dipisah dengan akhiran nomor",
        ),
        (
            lib.price_errors,
            "baris komponen tanpa harga valid diberi penanda dan nilai sementara nol",
        ),
        (lib.zero, "baris komponen memiliki harga nol di sumber"),
        (
            lib.missing,
            "baris komponen tanpa koefisien numerik tidak dihitung",
        ),
        (
            lib.no_total,
            "analisis tidak memiliki hasil Excel yang valid",
        ),
        (
            lib.mismatch,
            "analisis memiliki selisih terhadap hasil tersimpan",
        ),
        (
            p.analyses.iter().filter(|a| a.unit.is_empty()).count(),
            "satuan analisis belum diketahui",
        ),
        (
            p.resources.len() - master_count,
            "harga komponen di luar daftar utama disimpan sebagai HSD tersendiri",
        ),
    ] {
        if n > 0 {
            p.warnings.push(format!("{n} {msg}."));
        }
    }
    Ok(())
}

#[derive(Default)]
struct Library {
    // Names, not L.xx identifiers alone, drive both SUMIF and VLOOKUP.
    by_name: HashMap<String, Vec<usize>>,
    codes: HashSet<String>,
    analyses: HashSet<String>,
    duplicate: usize,
    price_errors: usize,
    zero: usize,
    missing: usize,
    no_total: usize,
    mismatch: usize,
}

fn unique(base: &str, codes: &mut HashSet<String>) -> String {
    let mut candidate = base.to_owned();
    for idx in 2.. {
        if codes.insert(normalized(&candidate)) {
            break;
        }
        candidate = format!("{base}~{idx}");
    }
    candidate
}

fn generated(name: &str, unit: &str, kind: &str) -> String {
    // A stable key across imports even when the source reorders rows.
    let key = format!("{}|{}", normalized(name), unit_key(unit));
    let hash = key.bytes().fold(0x811c9dc5u32, |acc, b| {
        (acc ^ u32::from(b)).wrapping_mul(0x01000193)
    });
    let tag = match kind {
        "Upah" => "U",
        "Alat" => "A",
        _ => "B",
    };
    format!("{tag}-{hash:08X}")
}

fn unit_key(s: &str) -> String {
    let s = normalized(s).replace('²', "2").replace('³', "3");
    match s.as_str() {
        "m1" | "m'" | "m’" | "meter" => "m".into(),
        "bh" => "buah".into(),
        "ltr" => "liter".into(),
        _ => s,
    }
}

fn work_unit(name: &str) -> String {
    let s = name.to_lowercase().replace('²', "2").replace('³', "3");
    let mut words = s.split_whitespace();
    while let Some(word) = words.next() {
        let u = if word == "1" || word == "100" || word == "10" {
            words.next().unwrap_or_default()
        } else if let Some(rest) = word.strip_prefix('1') {
            rest
        } else {
            continue;
        };
        let unit = u.trim_matches(['(', ')', ',', '.']);
        if matches!(
            unit,
            "m2" | "m3"
                | "m"
                | "m1"
                | "m'"
                | "m’"
                | "kg"
                | "ton"
                | "buah"
                | "bh"
                | "unit"
                | "titik"
                | "set"
                | "ls"
                | "ha"
                | "batang"
                | "paket"
                | "pohon"
                | "lubang"
                | "liter"
                | "pasang"
                | "jam"
                | "hari"
                | "tangki"
                | "tiang"
                | "lbr"
                | "lembar"
                | "rit"
                | "meter"
        ) {
            return match unit_key(unit).as_str() {
                "m2" => "m²".into(),
                "m3" => "m³".into(),
                v => v.to_string(),
            };
        }
    }
    String::new()
}

impl Library {
    fn push(&mut self, p: &mut Project, mut price: Resource) -> String {
        if price.code.is_empty() {
            price.code = generated(&price.name, &price.unit, &price.kind);
        }
        price.code = unique(&price.code, &mut self.codes);
        let code = price.code.clone();
        self.by_name
            .entry(normalized(&price.name))
            .or_default()
            .push(p.resources.len());
        p.resources.push(price);
        code
    }

    fn read_prices(&mut self, s: &Sheet, rab: bool, p: &mut Project) {
        let (nc, pc) = if rab { ('D', 'F') } else { ('F', 'H') };
        let mut kind = "Upah";
        let mut restored = 0;
        let mut missing = Vec::new();
        let mut no_unit = 0;
        if rab && !s.text(2, nc).is_empty() {
            p.warnings.push(format!(
                "{} memuat {}. Periksa periode sebelum memakai harga.",
                s.address(2, nc),
                s.text(2, nc)
            ));
        }
        for r in (if rab { 7 } else { 8 })..=s.last() {
            let mut name = s.text(r, nc);
            match normalized(&name).as_str() {
                "jenis bahan" | "material" | "lain-lain" => kind = "Bahan",
                "jenis peralatan" | "sewa peralatan" => kind = "Alat",
                "jenis upah" | "upah" => kind = "Upah",
                _ => {}
            }
            if name.is_empty()
                && matches!(s.cell(r, nc), Data::Error(_))
                && s.formula(r, nc).starts_with('-')
            {
                name = s.formula(r, nc).trim_start_matches('-').trim().into();
                restored += 1;
            }
            if name.is_empty() {
                continue;
            }
            let unit = s.text(r, 'G');
            let Some(price) = s.number(r, pc) else {
                if !unit.is_empty() && s.number(r, if rab { 'C' } else { 'D' }).is_some() {
                    missing.push(s.address(r, pc));
                }
                continue;
            };
            if unit.is_empty() {
                no_unit += 1;
            }
            let code = if rab { String::new() } else { s.text(r, 'E') };
            let source = if code.is_empty() {
                s.address(r, pc)
            } else {
                format!("{} ({code})", s.address(r, pc))
            };
            // L.02 and L.03 refer to multiple trades. Keep the bare key
            // for their generic entries only. Other trades need stable IDs.
            let code = if kind == "Upah" {
                match normalized(&name).as_str() {
                    "pekerja" => "L.01".into(),
                    "tukang" => "L.02".into(),
                    "kepala tukang" => "L.03".into(),
                    "mandor" => "L.04".into(),
                    _ if matches!(code.as_str(), "L.02" | "L.03") => String::new(),
                    _ => code,
                }
            } else {
                code
            };
            self.push(
                p,
                Resource {
                    code,
                    name,
                    price,
                    unit,
                    kind: kind.into(),
                    source,
                },
            );
        }
        if restored > 0 {
            p.warnings.push(format!("{restored} nama HSD yang memuat #NAME? dibaca dari teks rumus bertanda minus di {}.",s.name));
        }
        if no_unit > 0 {
            p.warnings.push(format!(
                "{no_unit} HSD di {} tidak memiliki satuan.",
                s.name
            ));
        }
        if !missing.is_empty() {
            p.warnings.push(format!(
                "Harga kosong atau berupa rentang dilewati di {}.",
                missing.join(", ")
            ));
        }
    }

    fn read_analyses(&mut self, s: &Sheet, rab: bool, p: &mut Project) {
        let mut group = s.name.trim().to_string();
        let mut start = None;
        for row in 1..=s.last() {
            let tag = s.text(row, 'C');
            let name = s.text(row, 'D');
            if rab
                && tag.split('.').count() <= 2
                && tag.starts_with(|c: char| c.is_ascii_digit())
                && !name.is_empty()
                && s.text(row, 'F').is_empty()
                && s.text(row, 'G').is_empty()
                && start.is_none()
            {
                group = name.clone();
            }
            if tag == "A"
                && start.is_none()
                && s.text(row, 'G').is_empty()
                && row > 1
                && (s.text(row - 1, 'C').contains('.')
                    || normalized(&s.text(row - 1, 'D')) == "uraian")
            {
                start = Some(row);
            }
            if matches!(tag.as_str(), "F" | "E")
                && normalized(&name).starts_with("harga satuan pekerjaan")
                && let Some(first) = start.take()
            {
                self.analysis(p, s, rab, &group, first, row);
            }
        }
    }

    fn analysis(
        &mut self,
        p: &mut Project,
        s: &Sheet,
        rab: bool,
        group: &str,
        first: u32,
        end: u32,
    ) {
        if first < 2 {
            return;
        }
        let heading = if normalized(&s.text(first - 1, 'D')) == "uraian" {
            first.saturating_sub(2)
        } else {
            first - 1
        };
        let code = s.text(heading, 'C');
        let name = s.text(heading, 'D');
        let base = if code.is_empty() {
            format!("{}-{heading}", s.name.trim())
        } else {
            code
        };
        let code = unique(&base, &mut self.analyses);
        if base != code {
            self.duplicate += 1;
        }
        let total = if rab {
            'I'
        } else if !s.formula(end, 'J').is_empty() {
            'J'
        } else if !s.formula(end, 'I').is_empty() {
            'I'
        } else {
            'H'
        };
        let (unit_col, qty_col, price_col) = if total == 'H' {
            ('E', 'F', 'G')
        } else {
            ('F', 'G', 'H')
        };
        let source = format!("{}:{total}{end}", s.address(heading, 'C'));
        let unit = work_unit(&name);
        let mut a = Analysis {
            code,
            name,
            unit,
            group: group.into(),
            source,
            overhead: overhead(s, end, total, price_col),
            round_components: rab,
            ..Default::default()
        };
        let mut kind = if normalized(&s.text(first, 'D')) == "tenaga kerja" {
            "Upah"
        } else {
            "Bahan"
        };
        let mut issues = Vec::new();
        let mut sum = 0.;
        let mut rounded = 0.;
        for row in first + 1..end - 1 {
            let name = s.text(row, 'D');
            if name.is_empty() {
                continue;
            }
            let tag = s.text(row, 'C');
            if tag == "B" && s.number(row, qty_col).is_none() {
                kind = "Bahan";
                continue;
            }
            if tag == "C" && s.number(row, qty_col).is_none() {
                kind = "Alat";
                continue;
            }
            let Some(coef) = s.number(row, qty_col) else {
                if s.number(row, price_col).is_some()
                    || (!s.text(row, unit_col).is_empty() && tag.is_empty())
                {
                    self.missing += 1;
                    issues.push(format!("{qty_col}{row}"));
                }
                continue;
            };
            let unit = s.text(row, unit_col);
            let price = match s.number(row, price_col) {
                Some(0.) => {
                    self.zero += 1;
                    issues.push(format!("{price_col}{row}=0"));
                    0.
                }
                Some(v) => v,
                None => {
                    self.price_errors += 1;
                    issues.push(format!("{price_col}{row}"));
                    0.
                }
            };
            let mut category = kind;
            if unit_key(&unit) == "oh" {
                category = "Upah";
            }
            let code = if unit_col == 'F' {
                s.text(row, 'E')
            } else {
                String::new()
            };
            let res = Resource {
                code,
                name,
                unit,
                kind: category.into(),
                price,
                source: s.address(row, price_col),
            };
            let mut part = self.resolve(p, res, s.formula(row, price_col));
            part.coef = coef;
            a.components.push(part);
            sum += coef * price;
            rounded += (coef * price * 100.).round() / 100.;
        }
        if let Some(expected) = s.number(end, total) {
            let factor = 1. + a.overhead / 100.;
            let full = matches_amount(sum * factor, expected);
            let cents = matches_amount(rounded * factor, expected);
            if full != cents {
                a.round_components = cents;
            }
            if !full && !cents {
                self.mismatch += 1;
                issues.push(format!("{total}{end} Excel {expected:.2}"));
            }
        } else {
            self.no_total += 1;
            issues.push(format!("{total}{end}"));
        }
        if !issues.is_empty() {
            a.source
                .push_str(&format!(" · Periksa {}", issues.join(", ")));
        }
        p.analyses.push(a);
    }

    fn resolve(&mut self, p: &mut Project, mut res: Resource, formula: &str) -> Component {
        let divisor = formula
            .rsplit_once('/')
            .and_then(|(_, d)| d.parse::<f64>().ok())
            .filter(|d| d.is_finite() && *d > 0.)
            .unwrap_or(1.);
        if let Some(indices) = self.by_name.get(&normalized(&res.name)) {
            for &idx in indices {
                let v = &p.resources[idx];
                let matched = if matches_amount(v.price / divisor, res.price) {
                    divisor
                } else if matches_amount(v.price, res.price) {
                    1.
                } else {
                    continue;
                };
                if formula.is_empty() && unit_key(&v.unit) != unit_key(&res.unit) {
                    continue;
                }
                if v.price == 0. && unit_key(&v.unit) != unit_key(&res.unit) {
                    continue;
                }
                return Component {
                    code: v.code.clone(),
                    coef: 0.,
                    divisor: matched,
                };
            }
        }
        if res.price == 0. {
            res.source.push_str(" · Harga perlu diperiksa");
        }
        Component {
            code: self.push(p, res),
            coef: 0.,
            divisor: 1.,
        }
    }
}

fn overhead(s: &Sheet, end: u32, total: char, price: char) -> f64 {
    let r = end - 1;
    if let Some((_, val)) = s.formula(r, total).rsplit_once('*') {
        if let Some(pct) = val.strip_suffix('%').and_then(|v| v.parse::<f64>().ok()) {
            return pct;
        }
        if let Ok(rate) = val.parse::<f64>() {
            return rate * 100.;
        }
    }
    if let Some(rate) = s.number(r, price).filter(|v| (0.0..=1.).contains(v)) {
        return rate * 100.;
    }
    if let (Some(cost), Some(add)) = (s.number(r - 1, total), s.number(r, total))
        && cost > 0.
    {
        return (add / cost * 1e8).round() / 1e6;
    }
    s.text(r, price)
        .split_once('%')
        .and_then(|(v, _)| decimal(v.trim()))
        .unwrap_or_default()
}

fn read_rab(book: &mut Book, p: &mut Project, names: &[String]) -> Result<()> {
    let s = Sheet::read(book, "RAB LOG", true)?;
    let mut group = String::new();
    let mut location = String::new();
    let mut section = 0;
    let mut index = 0;
    let mut blank = Vec::new();
    let mut zeros = 0;
    let mut units = HashMap::<String, String>::new();
    let mut input = String::new();
    if names.iter().any(|n| n == "Input Data") {
        input = Sheet::read(book, "Input Data", false)?.text(12, 'D');
    }
    let mut check = None;
    if names.iter().any(|n| n == "REKAP") {
        let meta = Sheet::read(book, "REKAP", true)?;
        let title = meta.text(6, 'F');
        if !title.is_empty() && title != "-" {
            p.name = title;
        }
        p.period = Sheet::read(book, "Harsat", false)?
            .text(2, 'D')
            .replace("PERIODE : ", "");
        if p.period.is_empty() {
            p.period = meta.text(10, 'F');
        }
        p.address = [7, 8, 9]
            .map(|r| meta.text(r, 'F'))
            .into_iter()
            .filter(|s| !s.is_empty() && s != "-")
            .collect::<Vec<_>>()
            .join(", ");
        if !input.is_empty() && normalized(&input) != normalized(&p.name) {
            p.warnings.push(format!("Periksa identitas proyek. Input Data!D12 memuat “{input}”. Nama yang dipakai “{}”.",p.name));
        }
        if (15..=26).any(|r| matches!(meta.cell(r, 'O'), Data::Error(_))) {
            p.warnings.push("Kolom TKDN pada REKAP berisi galat Excel. Impor memakai jumlah harga reguler kolom L.".into());
        }
        if let (Some(direct), Some(tax)) = (meta.number(26, 'L'), meta.number(27, 'L'))
            && direct > 0.
        {
            p.tax = (tax / direct * 1e8).round() / 1e6;
        }
        let f = meta.formula(29, 'L').to_uppercase();
        if f.starts_with("ROUND")
            && let Some((_, power)) = f.rsplit_once(",-")
            && let Ok(k) = power.trim_end_matches(')').parse::<i32>()
            && (0..=12).contains(&k)
        {
            p.round_down = f.starts_with("ROUNDDOWN");
            p.rounding = 10f64.powi(k);
        }
        check = Some((meta.number(26, 'L'), meta.number(29, 'L')));
    }
    for row in 1..=s.last() {
        let header = s.text(row, 'A');
        let key = s.text(row, 'B');
        let mut name = s.text(row, 'C');
        if name == "-" || name.is_empty() {
            name = s.text(row, 'D');
        }
        let unit = s.text(row, 'I');
        if !header.is_empty() && !key.is_empty() && name.is_empty() && unit.is_empty() {
            section += 1;
            index = 0;
            group = key;
            location.clear();
            continue;
        }
        if section == 0 || name.is_empty() {
            continue;
        }
        if unit.is_empty() {
            if s.number(row, 'B').is_some() {
                location = name;
            }
            continue;
        }
        if s.number(row, 'B').is_some() {
            location.clear();
        }
        let price = s.number(row, 'K').with_context(|| {
            format!("Harga RAB LOG!K{row} tidak tersedia. Hitung ulang dan simpan workbook.")
        })?;
        let mut source = s.address(row, 'K');
        let formula = s.formula(row, 'K');
        let ref_code = s.text(row, 'H');
        if !formula.is_empty() {
            source.push_str(&format!(" · {formula}"));
        }
        if !ref_code.is_empty() {
            source.push_str(&format!(" · {ref_code}"));
        }
        let mut analysis = String::new();
        if let Some(a) = p
            .analyses
            .iter()
            .find(|a| a.code.eq_ignore_ascii_case(&ref_code))
        {
            if !formula.is_empty() && matches_amount(price, p.analysis_price(a)) {
                analysis = a.code.clone();
                units.entry(analysis.clone()).or_insert(unit.clone());
            } else {
                p.warnings.push(format!("RAB LOG!K{row} memakai harga langsung {price}, kode {ref_code} tetap tercatat di sumber."));
            }
        } else if formula.contains("Analisa 25") || ref_code.contains('.') {
            p.warnings.push(format!("RAB LOG!K{row} memakai hasil tersimpan dari {formula}. Periksa apakah sel rujukan merupakan HSP lengkap."));
        }
        let mut details = Vec::new();
        if let Some(qty) = s.number(row, 'J') {
            if qty == 0. {
                zeros += 1;
            }
            let mut note = s.address(row, 'J');
            let volume = s.formula(row, 'J');
            if !volume.is_empty() {
                note.push_str(&format!(" · {volume}"));
            }
            details.push(Detail {
                qty,
                note,
                location: location.clone(),
            });
        } else {
            ensure!(
                matches!(s.cell(row, 'J'), Data::Empty)
                    || s.text(row, 'J').is_empty() && !matches!(s.cell(row, 'J'), Data::Error(_)),
                "Volume tidak valid pada RAB LOG!J{row}."
            );
            blank.push(format!("J{row}"));
            source.push_str(&format!(" · J{row} kosong"));
        }
        index += 1;
        p.items.push(Item {
            id: id(),
            code: format!("{section:02}.{index:02}"),
            name,
            unit,
            group: group.clone(),
            location: location.clone(),
            analysis,
            price,
            source,
            details,
            ..Default::default()
        });
    }
    for a in &mut p.analyses {
        if let Some(unit) = units.get(&a.code) {
            a.unit = unit.clone();
        }
    }
    if !blank.is_empty() {
        p.warnings.push(format!(
            "Volume kosong di RAB LOG {} dibiarkan tanpa rincian.",
            blank.join(", ")
        ));
    }
    if zeros > 0 {
        p.warnings
            .push(format!("{zeros} pekerjaan memiliki volume nol di RAB LOG."));
    }
    if let Some((direct, total)) = check {
        for (r, expected, actual) in [(26, direct, p.direct()), (29, total, p.total())] {
            if let Some(v) = expected
                && !matches_amount(v, actual)
            {
                p.warnings.push(format!(
                    "REKAP!L{r} memuat {v:.2}. Hasil impor {actual:.2}. Periksa perbedaannya."
                ));
            }
        }
    }
    ensure!(
        !p.items.is_empty(),
        "RAB LOG tidak memiliki baris pekerjaan yang dapat dibaca."
    );
    Ok(())
}
