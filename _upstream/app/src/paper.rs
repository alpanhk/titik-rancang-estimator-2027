use anyhow::{Result, ensure};
use lopdf::{Dictionary, Document, Object, Stream};
use std::path::Path;
pub fn normalize(src: &Path, dest: &Path, a3: bool) -> Result<()> {
    let mut doc = Document::load(src)?;
    let pages = doc.get_pages();
    ensure!(!pages.is_empty(), "PDF kosong");
    for (_, id) in pages {
        let page = doc.get_object(id)?.as_dict()?;
        let media = page.get(b"MediaBox")?.as_array()?;
        let (w, h) = (media[2].as_float()?, media[3].as_float()?);
        let (short, long) = if a3 {
            (841.89_f32, 1190.55_f32)
        } else {
            (595.28, 841.89)
        };
        let (tw, th) = if w > h { (long, short) } else { (short, long) };
        ensure!(w > 160. && h > 160., "Ukuran PDF tidak valid");
        let data = doc.get_page_content(id)?;
        let body = String::from_utf8_lossy(&data);
        let mut left = 150_f32;
        for line in body.lines() {
            if let Some(prefix) = line.trim().strip_suffix(" re") {
                let mut parts = prefix
                    .split_whitespace()
                    .rev()
                    .take(4)
                    .filter_map(|x| x.parse::<f32>().ok());
                if let (Some(_), Some(_), Some(y), Some(x)) =
                    (parts.next(), parts.next(), parts.next(), parts.next())
                {
                    if y > 40. && x > 60. {
                        left = left.min(x);
                    }
                }
            }
        }
        let origin = if (78.0..=118.0).contains(&left) {
            left + 1.
        } else {
            85.
        };
        let scale = ((tw - 128.) / (w - 127.)).min((th - 45.) / (h - 45.));
        let x = 85.04 - origin * scale;
        let y = th - h * scale - (1. - scale) * 30.;
        let mut bytes = format!("q\n{scale:.7} 0 0 {scale:.7} {x:.5} {y:.5} cm\n").into_bytes();
        bytes.extend(data);
        bytes.extend(b"\nQ\n");
        let mut stream = Stream::new(Dictionary::new(), bytes);
        stream.compress()?;
        let new_id = doc.add_object(stream);
        let p = doc.get_object_mut(id)?.as_dict_mut()?;
        let size = Object::Array(vec![0.into(), 0.into(), tw.into(), th.into()]);
        p.set("MediaBox", size.clone());
        p.set("CropBox", size);
        p.set("Contents", Object::Reference(new_id));
    }
    doc.prune_objects();
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(dest)?;
    doc.save_to(&mut f)?;
    Ok(())
}
