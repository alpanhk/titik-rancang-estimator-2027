use super::*;
use crate::Reading;
use std::collections::{BTreeMap, HashSet};
fn view(all: &[&Reading], keys: &HashSet<(&str, &str)>, iso: bool) -> Result<Image> {
    let project = |x: f64, y: f64, z: f64| {
        if iso {
            ((x - y) * 0.8660254, (x + y) * 0.5 - z)
        } else {
            (x, -y)
        }
    };
    let mut bounds = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    let mut lines = vec![];
    for e in all {
        let selected = keys.contains(&(e.link.as_str(), e.uid.as_str()));
        for &[x, y, z, a, b, c] in &e.edges {
            let u = project(x, y, z);
            let v = project(a, b, c);
            for (p, q) in [u, v] {
                bounds[0] = bounds[0].min(p);
                bounds[1] = bounds[1].min(q);
                bounds[2] = bounds[2].max(p);
                bounds[3] = bounds[3].max(q);
            }
            lines.push((selected, u, v));
        }
    }
    let [l, t, r, b] = bounds;
    let scale = (830. / (r - l).max(1e-6)).min(480. / (b - t).max(1e-6));
    let mut pixels = vec![249u8; 900 * 550 * 3];
    lines.sort_by_key(|a| a.0);
    for (selected, (x, y), (a, c)) in lines {
        let n = ((x - a).abs().max((y - c).abs()) * scale)
            .ceil()
            .clamp(1., 1000.) as usize;
        let radius = if selected { 2 } else { 1 };
        for i in 0..=n {
            let q = i as f64 / n as f64;
            let px = 450 + ((x + q * (a - x) - (l + r) * 0.5) * scale).round() as i32;
            let py = 275 + ((y + q * (c - y) - (t + b) * 0.5) * scale).round() as i32;
            for dx in -radius..=radius {
                for dy in -radius..=radius {
                    if (0..900).contains(&(px + dx)) && (0..550).contains(&(py + dy)) {
                        let k = ((py + dy) * 900 + px + dx) as usize * 3;
                        pixels[k..k + 3].copy_from_slice(if selected {
                            &[0, 116, 99]
                        } else {
                            &[177, 191, 199]
                        });
                    }
                }
            }
        }
    }
    let mut data = vec![];
    {
        let mut enc = png::Encoder::new(&mut data, 900, 550);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.write_header()?.write_image_data(&pixels)?;
    }
    Ok(Image::new_from_buffer(&data)?
        .set_scale_width(0.48)
        .set_scale_height(0.48))
}
pub(super) fn append(b: &mut Book) -> Result<()> {
    let p = b.p;
    let mut by_level: BTreeMap<&str, BTreeMap<_, _>> = BTreeMap::new();
    for e in p
        .items
        .iter()
        .flat_map(|x| &x.readings)
        .filter(|e| !e.edges.is_empty() && !e.stale)
    {
        by_level
            .entry(&e.level)
            .or_default()
            .insert((&e.link, &e.uid), e);
    }
    let mut panels = vec![];
    for x in &p.items {
        let mut levels: BTreeMap<&str, HashSet<(&str, &str)>> = BTreeMap::new();
        for e in x
            .readings
            .iter()
            .filter(|e| !e.edges.is_empty() && !e.stale)
        {
            levels
                .entry(&e.level)
                .or_default()
                .insert((&e.link, &e.uid));
        }
        for (l, keys) in levels {
            panels.push((x, l, keys));
        }
    }
    if panels.is_empty() {
        return Ok(());
    }
    let s=b.sheet("Gambar Ukur","Lampiran gambar pengukuran","Hijau menunjukkan elemen pekerjaan. Abu-abu menunjukkan elemen terhubung lain di lantai yang sama. Proyeksi tepi model tanpa skala.",&[64,64],&["Denah proyeksi","Tampilan 3D"],6+panels.len() as u32*2)?;
    s.set_portrait().set_paper_size(9).set_print_scale(58);
    let mut breaks = vec![];
    for (k, (item, l, keys)) in panels.iter().enumerate() {
        let r = 7 + 2 * k as u32;
        if k > 0 && k % 4 == 0 {
            breaks.push(r - 1);
        }
        band(
            s,
            r,
            1,
            2,
            &format!(
                "{}   /   {}    ·    {}    ·    {} elemen",
                item.code,
                item.name,
                l,
                keys.len()
            ),
            &TOT,
        )?;
        s.set_row_height(r - 1, 34)?.set_row_height(r, 210)?;
        let list = by_level[l].values().copied().collect::<Vec<_>>();
        for j in 0..2 {
            s.insert_image(r, 1 + j, &view(&list, keys, j == 1)?)?;
        }
    }
    if !breaks.is_empty() {
        page_breaks_safe(s, &breaks)?;
    }
    Ok(())
}
