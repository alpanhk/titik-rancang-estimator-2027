//! The shared formulas on Analisa 25 contain named ranges with numeric
//! suffixes (UpahBahan1). Calamine 0.31 expands these as cell addresses,
//! overflowing its column index. We only need constant factors, not moved
//! references. Read the templates verbatim; actual values still use calamine.
use super::*;
use calamine::Cell;
use quick_xml::{
    Reader as Xml,
    events::{BytesStart, Event},
};
use std::io::Read;
use zip::ZipArchive;

fn attr(tag: &BytesStart<'_>, key: &[u8]) -> Result<Option<String>> {
    let Some(a) = tag.try_get_attribute(key)? else {
        return Ok(None);
    };
    Ok(Some(
        quick_xml::escape::unescape(std::str::from_utf8(&a.value)?)?.into_owned(),
    ))
}

/// Anggaran total dekompresi teks XML per workbook (byte tak terkompresi).
/// Berkas zip luar bisa kecil tetapi mengembang raksasa (zip bomb); setiap
/// entri yang dibaca memotong anggaran ini, jadi total baca selalu terbatas.
pub(super) const XML_BUDGET_BYTES: u64 = 64 * 1024 * 1024;

/// Baca teks XML dari sumber apa pun dengan dua lapis batas: ukuran terdeklarasi
/// (dari header zip) dan jumlah byte yang benar-benar terbaca (bila header bohong).
/// Anggaran `budget` dikurangi sebesar byte yang terpakai dan tidak pernah negatif.
fn read_limited<R: Read>(
    mut src: R,
    declared: u64,
    budget: &mut u64,
    name: &str,
) -> Result<String> {
    if declared > *budget {
        anyhow::bail!(
            "Entri Excel {name} terlalu besar ({declared} byte, sisa anggaran {} byte).",
            *budget
        );
    }
    let mut text = String::new();
    src.by_ref()
        .take(*budget + 1)
        .read_to_string(&mut text)
        .with_context(|| format!("Gagal membaca entri Excel {name}."))?;
    let used = text.len() as u64;
    if used > *budget {
        anyhow::bail!(
            "Entri Excel {name} melebihi anggaran dekompresi {} byte.",
            XML_BUDGET_BYTES
        );
    }
    *budget -= used;
    Ok(text)
}

fn xml(zip: &mut ZipArchive<File>, file: &str, budget: &mut u64) -> Result<String> {
    let entry = zip.by_name(file)?;
    let declared = entry.size();
    read_limited(entry, declared, budget, file)
}

fn find(src: &str, tag: &[u8], key: &[u8], value: &str, field: &[u8]) -> Result<String> {
    let mut reader = Xml::from_str(src);
    loop {
        match reader.read_event()? {
            Event::Start(t) | Event::Empty(t)
                if t.local_name().as_ref() == tag && attr(&t, key)?.as_deref() == Some(value) =>
            {
                return attr(&t, field)?.context("Referensi lembar Excel tidak lengkap.");
            }
            Event::Eof => anyhow::bail!("Tidak menemukan hubungan Excel {value}."),
            _ => (),
        }
    }
}

pub(super) fn templates(path: &Path, sheet: &str) -> Result<Range<String>> {
    let mut zip = ZipArchive::new(File::open(path)?)?;
    let mut budget = XML_BUDGET_BYTES;
    let id = find(
        &xml(&mut zip, "xl/workbook.xml", &mut budget)?,
        b"sheet",
        b"name",
        sheet,
        b"r:id",
    )?;
    let target = find(
        &xml(&mut zip, "xl/_rels/workbook.xml.rels", &mut budget)?,
        b"Relationship",
        b"Id",
        &id,
        b"Target",
    )?;
    let file = if target.starts_with('/') {
        target[1..].to_owned()
    } else {
        format!("xl/{target}")
    };
    let src = xml(&mut zip, &file, &mut budget)?;
    let mut reader = Xml::from_str(&src);
    let mut shared = HashMap::new();
    let mut position = None;
    let mut cells = Vec::new();
    loop {
        match reader.read_event()? {
            Event::Start(t) if t.local_name().as_ref() == b"c" => {
                position = None;
                if let Some(a) = t.try_get_attribute(b"r")? {
                    let s = a.value.as_ref();
                    if let Some(&col @ (b'H' | b'I')) = s.first()
                        && let Ok(row) = std::str::from_utf8(&s[1..])?.parse::<u32>()
                        && row > 0
                    {
                        position = Some((row - 1, u32::from(col - b'A')));
                    }
                }
            }
            Event::Start(t) if position.is_some() && t.local_name().as_ref() == b"f" => {
                let formula = reader.read_text(t.name())?.into_owned();
                if let Some(si) = attr(&t, b"si")? {
                    shared.insert(si, formula.clone());
                }
                cells.push(Cell::new(position.unwrap(), formula));
            }
            Event::Empty(t) if position.is_some() && t.local_name().as_ref() == b"f" => {
                if let Some(si) = attr(&t, b"si")?
                    && let Some(formula) = shared.get(&si)
                {
                    cells.push(Cell::new(position.unwrap(), formula.clone()));
                }
            }
            Event::End(t) if t.local_name().as_ref() == b"c" => position = None,
            Event::Eof => break,
            _ => (),
        }
    }
    Ok(Range::from_sparse(cells))
}

#[cfg(test)]
mod budget_tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn baca_terbatas_mengurangi_anggaran() {
        let mut budget = 10_u64;
        let text = read_limited(Cursor::new(b"12345"), 5, &mut budget, "a.xml").unwrap();
        assert_eq!(text, "12345");
        assert_eq!(budget, 5);
    }

    #[test]
    fn deklarasi_melebihi_anggaran_ditolak() {
        let mut budget = 4_u64;
        let e = read_limited(Cursor::new(b""), 5, &mut budget, "a.xml")
            .unwrap_err()
            .to_string();
        assert!(e.contains("terlalu besar"), "{e}");
        assert_eq!(budget, 4, "anggaran tidak boleh berkurang saat ditolak");
    }

    #[test]
    fn isi_sebenarnya_melebihi_anggaran_ditolak_walau_deklarasi_bohong() {
        let mut budget = 4_u64;
        let e = read_limited(Cursor::new(b"12345678"), 1, &mut budget, "a.xml")
            .unwrap_err()
            .to_string();
        assert!(e.contains("anggaran dekompresi"), "{e}");
        assert_eq!(budget, 4, "anggaran tidak boleh berkurang saat ditolak");
    }
}
