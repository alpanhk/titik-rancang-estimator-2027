use super::*;

#[test]
fn csv_prices_and_invalid_rows() -> Result<()> {
    let path = std::env::temp_dir().join(format!("{}.csv", id()));
    std::fs::write(
        &path,
        "\u{feff}Kode;Uraian;Kelompok;Satuan;Harga\nU01;Mandor;Upah;OH;Rp 135.000,75\nB01;\"Paku; beton\";Bahan;kg;23.000\n",
    )?;
    let p = load(&path)?;
    assert_eq!(p.resources.len(), 2);
    assert_eq!(p.resources[0].price, 135000.75);
    assert_eq!(p.resources[1].name, "Paku; beton");
    assert_eq!(p.resources[1].price, 23000.);
    for csv in [
        "kode,harga\nB,12\nb,10",
        "kode,harga\nK,-10",
        "kode,harga\nU,NaN",
        "kode,harga\n,9000",
    ] {
        std::fs::write(&path, csv)?;
        assert!(load(&path).is_err());
    }
    std::fs::remove_file(path)?;
    Ok(())
}

#[test]
fn csv_crlf_excel_sama_dengan_lf() -> Result<()> {
    // CSV UTF-8 khas Excel (BOM + CRLF) harus terbaca sama persis dengan LF;
    // newline di dalam isian berkutip dipertahankan sebagai \n.
    let dasar = "Kode;Uraian;Kelompok;Satuan;Harga\nU01;Mandor;Upah;OH;Rp 135.000,75\nB01;\"Paku; beton\npaku kedua\";Bahan;kg;23.000\n";
    let path = std::env::temp_dir().join(format!("{}.csv", id()));
    std::fs::write(&path, dasar)?;
    let lf = load(&path)?;
    assert_eq!(lf.resources.len(), 2);
    for varian in [
        dasar.replace('\n', "\r\n"),
        format!("\u{feff}{}", dasar.replace('\n', "\r\n")),
        format!("\u{feff}{}", dasar),
    ] {
        std::fs::write(&path, &varian)?;
        let p = load(&path)?;
        assert_eq!(p.resources.len(), lf.resources.len());
        for (a, b) in p.resources.iter().zip(&lf.resources) {
            assert_eq!(a.code, b.code);
            assert_eq!(a.name, b.name);
            assert_eq!(a.kind, b.kind);
            assert_eq!(a.unit, b.unit);
            assert_eq!(a.price, b.price);
        }
    }
    // Invalid tetap ditolak pada CRLF (tidak dilonggarkan).
    for csv in ["kode,harga\r\nB,12\r\nb,10\r\n", "kode,harga\r\nK,-10\r\n"] {
        std::fs::write(&path, csv)?;
        assert!(load(&path).is_err());
    }
    std::fs::remove_file(path)?;
    Ok(())
}

fn reference(file: &str) -> Result<Project> {
    let path =
        std::env::var_os("ESTIMATOR_REFERENCE_DIR").context("Set ESTIMATOR_REFERENCE_DIR")?;
    let p = load(&Path::new(&path).join(file))?;
    println!(
        "{file}: {} HSD, {} AHSP, {} components, {} items, {} linked. Direct {}, total {}",
        p.resources.len(),
        p.analyses.len(),
        p.analyses.iter().map(|a| a.components.len()).sum::<usize>(),
        p.items.len(),
        p.items.iter().filter(|i| !i.analysis.is_empty()).count(),
        p.direct(),
        p.total()
    );
    for w in &p.warnings {
        println!("{w}");
    }
    for a in p
        .analyses
        .iter()
        .filter(|a| a.source.contains(" Excel "))
        .take(45)
    {
        println!("{} {} {:.2}", a.code, a.source, p.analysis_price(a));
    }
    for err in p
        .inspect()
        .iter()
        .filter(|e| !e.contains("Volume harus positif"))
    {
        println!("{err}");
    }
    let codes: HashSet<_> = p.resources.iter().map(|v| &v.code).collect();
    assert_eq!(codes.len(), p.resources.len());
    assert_eq!(
        p.analyses
            .iter()
            .map(|a| &a.code)
            .collect::<HashSet<_>>()
            .len(),
        p.analyses.len()
    );
    assert!(
        p.analyses
            .iter()
            .flat_map(|a| &a.components)
            .all(|c| codes.contains(&c.code))
    );
    Ok(p)
}

#[test]
#[ignore = "Requires private Excel references"]
fn ck() -> Result<()> {
    let p = reference("ANALISA 2026 CK ok.xlsx")?;
    assert_eq!(p.analyses.len(), 2019);
    assert_eq!(
        p.resources
            .iter()
            .filter(|r| r.source.starts_with("Upah & Bahan!"))
            .count(),
        2572
    );
    let a = p.analyses.iter().find(|a| a.code == "1.1.1.1").unwrap();
    assert_eq!(a.components.len(), 13);
    assert!(a.components.iter().any(|c| c.divisor == 1400.));
    assert_eq!(
        p.resources.iter().find(|r| r.code == "L.01").unwrap().price,
        130000.
    );
    Ok(())
}

#[test]
#[ignore = "Requires private Excel references"]
fn rab() -> Result<()> {
    let mut p = reference("RAB AULA MARGOREJO 2026.xlsx")?;
    assert_eq!(p.items.len(), 77);
    assert_eq!(p.items.iter().filter(|i| i.details.is_empty()).count(), 4);
    assert_eq!(p.items.iter().filter(|i| i.qty() == 0.).count(), 19);
    assert_eq!(
        p.resources
            .iter()
            .filter(|r| r.source.starts_with("Harsat!"))
            .count(),
        868
    );
    assert_eq!(p.analyses.len(), 2089);
    assert!(matches_amount(p.direct(), 468079380.8417));
    assert_eq!(p.tax, 11.);
    assert_eq!(p.total(), 519568000.);
    let idx = p
        .items
        .iter()
        .position(|i| i.source.starts_with("RAB LOG!K118 "))
        .unwrap();
    assert!(matches_amount(p.hsp(&p.items[idx]), 426615.5));
    p.resources
        .iter_mut()
        .find(|r| r.name == "Pekerja")
        .unwrap()
        .price += 1000.;
    assert!(matches_amount(p.hsp(&p.items[idx]), 426834.));
    Ok(())
}

#[test]
fn berkas_impor_melebihi_batas_ditolak_sebelum_dibaca() -> Result<()> {
    let path = std::env::temp_dir().join(format!("{}.xlsx", id()));
    {
        let f = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&path)?;
        f.set_len(IMPORT_MAX_FILE_BYTES + 1)?;
    }
    let hasil = load(&path);
    std::fs::remove_file(&path)?;
    let Err(e) = hasil else {
        panic!("berkas melebihi batas harus ditolak");
    };
    let e = e.to_string();
    assert!(e.contains("melebihi batas"), "{e}");
    Ok(())
}

#[test]
fn native_roundtrip() -> Result<()> {
    let mut p = crate::engine::demo();
    p.tax = 11.;
    p.rounding = 1000.;
    p.round_down = true;
    p.analyses[0].overhead = 15.;
    p.analyses[0].round_components = true;
    p.analyses[0].components[0].divisor = 3.;
    p.items[1].rap = 17000.;
    let path = std::env::temp_dir().join(format!("{}.xlsx", id()));
    crate::export::export(&p, &path)?;
    let imported = load(&path);
    std::fs::remove_file(&path)?;
    let q = imported?;
    assert_eq!(q.items.len(), p.items.len());
    assert_eq!(q.analyses[0].components, p.analyses[0].components);
    assert_eq!(q.resources.len(), p.resources.len());
    assert_eq!(q.resources[0].price, p.resources[0].price);
    assert_eq!(q.items[1].rap, 17000.);
    assert_eq!(q.items[1].analysis, p.items[1].analysis);
    assert_eq!(q.items[1].qty(), p.items[1].qty());
    assert_eq!(q.direct(), p.direct());
    assert_eq!(q.total(), p.total());
    Ok(())
}
