use super::*;
use crate::print_ahsp::*;
const BLACK: &str = "0 0 0";
const X: [f32; 8] = [45., 105., 286., 340., 373., 423., 486., 550.];
fn grid(w: &mut Paper, y: f32, h: f32, cells: &[(usize, usize, String)], bold: bool) {
    for (a, b, t) in cells {
        let l = X[*a];
        let r = X[*b];
        w.line(l, y, l, y + h, 0.45, BLACK);
        let lines = t.lines().count().max(1);
        for (i, v) in t.lines().enumerate() {
            let f = 8f32.min(8. * (r - l - 5.) / w.width(v, 8., bold).max(1.));
            let width = w.width(v, f, bold);
            let x = if *a == 1 {
                l + 3.
            } else if *a >= 5 && !bold {
                r - 3. - width
            } else {
                (l + r - width) / 2.
            };
            w.text(
                x,
                y + (h - lines as f32 * 10.) / 2. + 8. + 10. * i as f32,
                f,
                bold,
                BLACK,
                v,
            );
        }
    }
    w.line(X[7], y, X[7], y + h, 0.45, BLACK);
    for v in [y, y + h] {
        w.line(X[0], v, X[7], v, 0.4, BLACK);
    }
}
fn header(w: &mut Paper, p: &Project, first: bool) -> f32 {
    w.pages.push(String::new());
    w.right(550., 815., 8., true, MUTE, &format!("{:02}", w.pages.len()));
    if first {
        let caption = format!("TAHUN ANGGARAN {}    {}", year(p), p.period);
        for (i, t) in [
            "HARGA SATUAN POKOK PEKERJAAN",
            &caption,
            &p.name,
            &p.address,
        ]
        .into_iter()
        .enumerate()
        {
            let f = 9f32.min(9. * 505. / w.width(t, 9., i < 2).max(1.));
            w.text(45., 51. + i as f32 * 15., f, i < 2, BLACK, t);
        }
    }
    let top = if first { 104. } else { 42. };
    grid(
        w,
        top,
        36.,
        &[
            "Kode\nAnalisa",
            "Uraian",
            "Kode",
            "Satuan",
            "Koefisien",
            "Harga\nSatuan\n(Rp)",
            "Jumlah\nHarga\n(Rp)",
        ]
        .iter()
        .enumerate()
        .map(|(i, t)| (i, i + 1, t.to_string()))
        .collect::<Vec<_>>(),
        true,
    );
    top + 36.
}
pub(super) fn render(w: &mut Paper, p: &Project) -> std::collections::HashSet<String> {
    let mut used = std::collections::HashSet::new();
    let first_page = w.pages.len();
    let mut y = 900.;
    for a in used_analyses(p) {
        let data = entries(p, a, 0);
        let h = 15. * (data.len() + 7) as f32;
        if y + h > 790. {
            y = header(w, p, w.pages.len() == first_page);
        }
        let title = vec![(0, 1, a.code.clone()), (1, 7, a.name.clone())];
        w.rect(45., y, 60., 15., "0.84 0.84 0.84");
        grid(w, y, 15., &title, true);
        y += 15.;
        for (k, name) in GROUPS.iter().enumerate() {
            if y + 30. > 790. {
                y = header(w, p, w.pages.len() == first_page);
                grid(w, y, 15., &title, true);
                y += 15.;
            }
            let mut labels = [["A", "B", "C"][k], name, "", "", "", "", ""]
                .iter()
                .enumerate()
                .map(|(i, t)| (i, i + 1, t.to_string()))
                .collect::<Vec<_>>();
            grid(w, y, 15., &labels, false);
            y += 15.;
            for e in data.iter().filter(|e| e.kind == k) {
                if y + 15. > 790. {
                    y = header(w, p, w.pages.len() == first_page);
                    grid(w, y, 15., &title, true);
                    y += 15.;
                }
                used.insert(e.code.to_owned());
                labels = [
                    String::new(),
                    e.name.into(),
                    e.code.into(),
                    e.unit.into(),
                    format!("{:.8}", e.rate)
                        .trim_end_matches('0')
                        .trim_end_matches('.')
                        .replace('.', ","),
                    fmt((e.price * 100.).round() / 100.),
                    fmt((e.cost * 100.).round() / 100.),
                ]
                .into_iter()
                .enumerate()
                .map(|(i, t)| (i, i + 1, t))
                .collect();
                grid(w, y, 15., &labels, false);
                y += 15.;
            }
        }
        let d = data.iter().map(|e| e.cost).sum::<f64>();
        if y + 45. > 790. {
            y = header(w, p, w.pages.len() == first_page);
            grid(w, y, 15., &title, true);
            y += 15.;
        }
        for (i, n) in [d, d * p.analysis_rate(a) / 100., p.analysis_price(a)]
            .iter()
            .enumerate()
        {
            let mut v = vec![
                (0, 1, ["D", "E", "F"][i].into()),
                (1, if i == 1 { 5 } else { 6 }, SUMS[i].into()),
            ];
            if i == 1 {
                v.push((5, 6, format!("{} % x D", fmt(p.analysis_rate(a)))));
            }
            v.push((6, 7, fmt((n * 100.).round() / 100.)));
            grid(w, y, 15., &v, false);
            y += 15.;
        }
    }
    used
}
use crate::print_ahsp::used as used_analyses;
