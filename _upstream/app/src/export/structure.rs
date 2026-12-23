use super::*;
use crate::{engine, steel};
pub(super) fn write(b: &mut Book) -> Result<()> {
    let p = b.p;
    let n = p.items.iter().map(|x| x.bars.len()).sum::<usize>();
    let forms = p
        .items
        .iter()
        .flat_map(|x| {
            x.readings
                .iter()
                .filter(|r| matches!(r.method.as_str(), "form4" | "form3" | "form2" | "soffit"))
                .map(move |r| (x, r))
        })
        .collect::<Vec<_>>();
    if !forms.is_empty() {
        let s=b.sheet("Bekisting","Backup volume bekisting","Luas bruto. Koreksi bidang tertutup, pertemuan dan bukaan di rincian manual. Volume akhir per WBS ditampilkan sekali.",&[14,17,18,29,52,16,17],&["WBS","ID elemen","Level","Pekerjaan","Dasar ukur","Bruto (m²)","Akhir (m²)"],end(forms.len()))?;
        let mut seen = std::collections::HashSet::new();
        for (k, (item, y)) in forms.into_iter().enumerate() {
            let r = row(k);
            let basis = y
                .source
                .split_once(" · ")
                .map_or(y.source.as_str(), |(_, v)| v);
            labels(
                s,
                r,
                1,
                &[&item.code, &y.element_id, &y.level, &item.name, basis],
            )?;
            num(s, r, 6, y.value(), Q, false)?;
            if seen.insert(&item.id) {
                let j = p.items.iter().position(|x| x.id == item.id).unwrap();
                cached(s, r, 7, &format!("Volume!J{}", row(j)), item.qty(), Q, &TOT)?;
            }
            line(s, r, &[(basis, 43), (&item.name, 24)])?;
        }
    }
    if n == 0 {
        return Ok(());
    }
    let s=b.sheet("BBS","Daftar potong dan bengkok tulangan","Segmen garis tengah dalam meter sesuai input atau model. Berat bersih diteruskan ke RAB. Revisi detail melalui modul Pembesian.",&[13,14,12,18,9,30,12,10,12,13,15,18,13],&["WBS","Sumber","Tanda","Bentuk","Ø mm","Segmen (m)","Potong (m)","Jumlah","Total (m)","kg/m","Berat (kg)","Profil","Status"],end(n))?;
    let mut r = 7;
    let mut src = 7;
    let mut links = vec![];
    for i in &p.items {
        for (k, a) in i.bars.iter().enumerate() {
            let source = if a.key.is_empty() {
                "Parametrik".into()
            } else {
                format!("RVT {}", a.element)
            };
            labels(s, r, 1, &[&i.code, &source, &a.mark, &a.shape])?;
            num(s, r, 5, a.diameter, Q, false)?;
            let seg = a
                .segments
                .iter()
                .map(|v| engine::raw(*v))
                .collect::<Vec<_>>()
                .join(" + ");
            s.write_string_with_format(r - 1, 6, &seg, &TEXT.clone().set_align(Center))?;
            num(s, r, 7, a.length(), Q, false)?;
            num(s, r, 8, a.count as f64, "0", false)?;
            cached(
                s,
                r,
                9,
                &format!("H{r}*I{r}"),
                a.length() * a.count as f64,
                Q,
                &TEXT,
            )?;
            num(s, r, 10, a.unit_mass(), Q, false)?;
            cached(s, r, 11, &format!("J{r}*K{r}"), a.mass(), Q, &TOT)?;
            text(s, r, 12, &a.profile.name)?;
            text(s, r, 13, if a.stale { "Data lama" } else { "Tercatat" })?;
            line(
                s,
                r,
                &[
                    (&seg, 23),
                    (&a.profile.name, 14),
                    (&a.shape, 14),
                    (&a.mark, 9),
                    (&source, 11),
                ],
            )?;
            links.push((src + k as u32, r, a.mass()));
            r += 1;
        }
        src += (i.readings.len() + i.details.len()).max(1) as u32;
    }
    let s = b.wb.worksheet_from_name("Rincian")?;
    for (src, r, mass) in links {
        cached(s, src, 6, &format!("BBS!L{r}"), mass, Q, &TEXT)?;
        jump(s, src, 9, "BBS", &format!("B{r}"), "BBS")?;
    }
    let stats = steel::stock(p.items.iter().flat_map(|x| &x.bars).filter(|a| !a.stale))?;
    let s=b.sheet("Rekap Besi","Kebutuhan besi per diameter dan profil","Pengadaan menggunakan pendekatan best fit menurun tanpa sambungan dan tanpa lebar potong. Data lama dikecualikan. Ekspor ulang setelah revisi.",&[14,23,13,14,12,15,16,16,16,15,16,18],&["Ø mm","Profil","Stok (m)","kg/m","Potong","Total (m)","Netto (kg)","Batang potong","Sisa (m)","Cadangan %","Pesan (btg)","Beli (kg)"],end(stats.len()))?;
    for (k, a) in stats.iter().enumerate() {
        let r = row(k);
        text(s, r, 2, &a.profile.name)?;
        for (c, v) in [
            (1, a.diameter),
            (3, a.profile.stock),
            (4, a.unit),
            (5, a.pieces as f64),
            (6, a.length),
            (8, a.bars as f64),
            (10, a.profile.extra),
        ] {
            num(s, r, c, v, if c == 5 || c == 8 { "0" } else { Q }, false)?;
        }
        cached(s, r, 7, &format!("G{r}*E{r}"), a.length * a.unit, Q, &TEXT)?;
        cached(
            s,
            r,
            9,
            &format!("MAX(0,I{r}*D{r}-G{r})"),
            a.offcut(),
            Q,
            &TEXT,
        )?;
        cached(
            s,
            r,
            11,
            &format!("MAX(I{r},ROUNDUP(G{r}*(1+K{r}/100)/D{r}-1E-9,0))"),
            a.order as f64,
            "0",
            &TOT,
        )?;
        cached(
            s,
            r,
            12,
            &format!("L{r}*D{r}*E{r}"),
            a.order as f64 * a.profile.stock * a.unit,
            Q,
            &TOT,
        )?;
        s.set_row_height(r - 1, 35)?;
    }
    Ok(())
}
