use crate::*;
use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OpenFlags, params};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}
pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}
pub fn stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}
pub fn num(s: &str) -> Result<f64> {
    let s = s.trim();
    let v = s.strip_prefix('-').unwrap_or(s);
    let (int, frac) = v.split_once(',').unwrap_or((v, ""));
    let digits = |x: &str| !x.is_empty() && x.bytes().all(|c| c.is_ascii_digit());
    ensure!(
        digits(int) && (!s.contains(',') || digits(frac)),
        "Gunakan koma desimal tanpa pemisah ribuan, misalnya 150000 atau 0,25. Masukan: {s}"
    );
    let n: f64 = s.replace(',', ".").parse()?;
    ensure!(n.is_finite() && n.abs() <= 1e15, "Angka terlalu besar");
    Ok(n)
}
pub fn raw(n: f64) -> String {
    n.to_string().replace('.', ",")
}
pub fn fmt(n: f64) -> String {
    let mut s = format!("{:.4}", n.abs());
    while s.ends_with('0') {
        s.pop();
    }
    if s.ends_with('.') {
        s.pop();
    }
    let (a, b) = s.split_once('.').unwrap_or((&s, ""));
    let mut t = String::new();
    if n < 0. {
        t.push('-');
    }
    for (i, c) in a.chars().enumerate() {
        if i > 0 && (a.len() - i) % 3 == 0 {
            t.push('.');
        }
        t.push(c);
    }
    if !b.is_empty() {
        t.push(',');
        t.push_str(b);
    }
    t
}
pub fn rp(n: f64) -> String {
    format!("Rp {}", fmt((n * 100.).round() / 100.))
}
pub fn demo() -> Project {
    let mut p = Project {
        name: "Simulasi pengecatan aula".into(),
        code: "DEMO-01".into(),
        address: "Contoh pengukuran • 10 × 3 m, bukaan 1 × 2 m".into(),
        period: "Simulasi".into(),
        profile: "Konsultan".into(),
        date: today(),
        reviewer: "Tim simulasi".into(),
        ..Default::default()
    };
    for (code, name, unit, price, kind) in [
        ("TK-01", "Pekerja", "OH", 150000., "Upah"),
        ("BH-01", "Cat interior", "liter", 140000., "Bahan"),
    ] {
        p.resources.push(Resource {
            code: code.into(),
            name: name.into(),
            unit: unit.into(),
            kind: kind.into(),
            price,
            source: "Simulasi".into(),
        });
    }
    p.analyses.push(Analysis {
        code: "CAT-01".into(),
        name: "Cat interior satu sisi".into(),
        unit: "m²".into(),
        group: "Finishing".into(),
        components: vec![
            Component {
                code: "TK-01".into(),
                coef: 0.1,
                divisor: 1.,
            },
            Component {
                code: "BH-01".into(),
                coef: 0.25,
                divisor: 1.,
            },
        ],
        source: "Simulasi".into(),
        ..Default::default()
    });
    p.items.push(Item {
        id: id(),
        name: "Mobilisasi".into(),
        group: "Persiapan".into(),
        code: "1.1".into(),
        unit: "LS".into(),
        price: 750000.,
        source: "Simulasi".into(),
        weekly: vec![1., 0.],
        details: vec![Detail {
            qty: 1.,
            note: "Satu paket".into(),
            ..Default::default()
        }],
        ..Default::default()
    });
    p.items.push(Item {
        id: id(),
        name: "Pengecatan dinding".into(),
        group: "Finishing".into(),
        code: "2.1".into(),
        unit: "m²".into(),
        analysis: "CAT-01".into(),
        source: "Simulasi".into(),
        weekly: vec![15., 15.],
        details: vec![Detail {
            qty: 2.,
            location: "Koridor".into(),
            note: "Tambahan manual".into(),
        }],
        readings: vec![Reading {
            key: "demo".into(),
            qty: 28.,
            unit: "m²".into(),
            label: "Dinding contoh".into(),
            source: "Simulasi (10 × 3) - (1 × 2)".into(),
            ..Default::default()
        }],
        ..Default::default()
    });
    p.freeze("Rencana awal").unwrap();
    for (i, qty) in [(0, 1.), (1, 12.)] {
        p.record(i, 1, qty, "Simulasi", "Tim simulasi").unwrap();
    }
    p
}
impl Project {
    pub fn inspect(&self) -> Vec<String> {
        let mut e = vec![];
        let mut unique: HashSet<std::borrow::Cow<'_, str>> = HashSet::new();
        if self.name.trim().is_empty() || self.address.trim().is_empty() {
            e.push("Lengkapi nama dan alamat proyek".into());
        }
        if self.items.is_empty() {
            e.push("Belum ada pekerjaan".into());
        }
        if [self.overhead, self.profit, self.tax]
            .iter()
            .any(|x| !(0.0..=100.).contains(x))
            || self.smkk < 0.
            || self.rounding < 0.
        {
            e.push("Profil biaya tidak valid".into());
        }
        let prices: HashMap<_, _> = self.resources.iter().map(|r| (&r.code, r)).collect();
        let analyses: HashMap<_, _> = self.analyses.iter().map(|a| (&a.code, a)).collect();
        // Indeks first-win khusus pemeriksaan hsp<=0 di bawah, agar sama
        // persis dengan hsp() linear lama; peta di atas dipertahankan
        // untuk pemeriksaan satuan/harga komponen persis seperti lama.
        let indeks_harga = PriceIndex::new(self);
        if prices.len() != self.resources.len() || analyses.len() != self.analyses.len() {
            e.push("Kode pustaka ganda".into());
        }
        let mut ids = HashSet::new();
        for i in &self.items {
            let mut err = |s: &str| e.push(format!("{} · {}: {}", i.code, i.name, s));
            let kode = i.code.trim();
            // Jalur cepat persis: kode ASCII tanpa huruf kecil tidak
            // berubah oleh to_uppercase() sehingga kunci boleh pinjam
            // tanpa alokasi. Kode lain tetap dialokasikan seperti lama;
            // himpunan Cow membandingkan nilai, bukan representasi.
            let kunci: std::borrow::Cow<'_, str> =
                if kode.is_ascii() && !kode.bytes().any(|b| b.is_ascii_lowercase()) {
                    std::borrow::Cow::Borrowed(kode)
                } else {
                    std::borrow::Cow::Owned(kode.to_uppercase())
                };
            if !unique.insert(kunci) || !ids.insert(&i.id) || i.id.is_empty() {
                err("Identitas pekerjaan ganda atau kosong");
            }
            if i.name.trim().is_empty() || i.unit.trim().is_empty() || i.code.trim().is_empty() {
                err("Kode, uraian atau satuan kosong");
            }
            let qty_item = i.qty();
            if qty_item <= 0. || !qty_item.is_finite() {
                err("Volume harus positif");
            }
            if i.override_qty.is_some() && i.reason.trim().is_empty() {
                err("Alasan penggantian belum ada");
            }
            if !i.bars.is_empty()
                && (i.bars.iter().any(|b| b.check().is_err())
                    || (qty_item - i.bars.iter().map(steel::Batch::mass).sum::<f64>()).abs() > 1e-6)
            {
                err("Periksa BBS dan perubahan tulangan Revit");
            }
            let mut keys = HashSet::new();
            for r in &i.readings {
                if r.pending() {
                    let id = if !r.element_id.trim().is_empty() {
                        r.element_id.as_str()
                    } else if !r.uid.trim().is_empty() {
                        r.uid.as_str()
                    } else {
                        r.key.as_str()
                    };
                    err(&format!(
                        "Selisih dimensi dan model pada ID {} ({}): Revit bersih {} {}, hasil dimensi {}. Pilih Revit bersih atau dimensi dalam editor pekerjaan.",
                        id,
                        r.label,
                        fmt(r.qty),
                        r.unit,
                        r.calculated()
                            .map(fmt)
                            .unwrap_or_else(|| "-".into())
                    ));
                }
                if r.stale || !mapping::same(&r.unit, &i.unit) || !keys.insert(&r.key) {
                    err("Sumber tidak mutakhir, ganda atau berbeda satuan");
                    break;
                }
            }
            for (a, b) in overlap::pairs(&i.readings) {
                // err() menambahkan "WBS · nama:", describe_body memuat ID
                // dan kedua metode.
                err(&overlap::describe_body(&i.readings[a], &i.readings[b]));
            }
            if i.analysis.is_empty() {
                if i.price <= 0. || i.source.trim().is_empty() {
                    err("Lengkapi harga langsung dan sumber");
                }
            } else if let Some(a) = analyses.get(&i.analysis) {
                if !mapping::same(&a.unit, &i.unit) {
                    err("Satuan AHSP berbeda dari pekerjaan");
                }
                if !(0.0..=100.).contains(&self.analysis_rate(a)) {
                    err("Periksa biaya umum dan keuntungan AHSP di luar 0–100%");
                }
                if a.components.is_empty()
                    || a.components.iter().any(|c| {
                        c.coef < 0.
                            || c.divisor < 0.
                            || prices
                                .get(&c.code)
                                .is_none_or(|r| r.price <= 0. || r.source.trim().is_empty())
                    })
                    || indeks_harga.hsp(i) <= 0.
                {
                    err("Telusuri koefisien, HSD nol atau sumber biaya");
                }
            } else {
                err("Analisis tidak ditemukan");
            }
            if !i.weekly.is_empty()
                && ((i.weekly.iter().sum::<f64>() - qty_item).abs() > 1e-6
                    || i.weekly.iter().any(|v| *v < 0.))
            {
                err("Alokasi minggu berbeda dari volume");
            }
        }
        e
    }
    pub fn freeze(&mut self, label: &str) -> Result<()> {
        let issues = self.inspect();
        ensure!(issues.is_empty(), "{}", issues.join(" • "));
        ensure!(
            !self.reviewer.trim().is_empty() && !label.trim().is_empty(),
            "Isi nama baseline dan pemeriksa proyek"
        );
        ensure!(
            self.direct() > 0. && self.items.iter().all(|i| !i.weekly.is_empty()),
            "Lengkapi jadwal tiap item terlebih dahulu"
        );
        let items = self
            .items
            .iter()
            .map(|i| Fixed {
                id: i.id.clone(),
                code: i.code.clone(),
                name: i.name.clone(),
                unit: i.unit.clone(),
                qty: i.qty(),
                hsp: self.hsp(i),
                weekly: i.weekly.clone(),
            })
            .collect();
        self.baselines.push(Baseline {
            name: label.into(),
            date: stamp(),
            items,
            progress: vec![],
        });
        Ok(())
    }
    pub fn record(
        &mut self,
        index: usize,
        week: usize,
        qty: f64,
        note: &str,
        reviewer: &str,
    ) -> Result<()> {
        let b = self
            .baselines
            .last_mut()
            .context("Simpan baseline dahulu")?;
        let i = b.items.get(index).context("Pilih pekerjaan")?;
        ensure!(
            (1..=520).contains(&week)
                && qty >= 0.
                && !note.trim().is_empty()
                && !reviewer.trim().is_empty(),
            "Isi minggu 1-520, volume, bukti dan pemeriksa"
        );
        ensure!(
            !b.progress.iter().any(|p| p.id == i.id && p.week == week),
            "Opname minggu ini sudah tersimpan"
        );
        ensure!(
            b.progress
                .iter()
                .filter(|p| p.id == i.id)
                .map(|p| p.qty)
                .sum::<f64>()
                + qty
                <= i.qty + 1e-7,
            "Melebihi kuantitas baseline"
        );
        b.progress.push(Progress {
            id: i.id.clone(),
            week,
            qty,
            note: note.into(),
            reviewer: reviewer.into(),
        });
        Ok(())
    }
}
pub fn curve(b: &Baseline) -> Vec<(usize, f64, Option<f64>, f64)> {
    let n = b
        .items
        .iter()
        .map(|i| i.weekly.len())
        .chain(b.progress.iter().map(|p| p.week))
        .max()
        .unwrap_or(0);
    let total = b.items.iter().map(|i| i.qty * i.hsp).sum::<f64>();
    if total <= 0. {
        return vec![];
    }
    let mut plan = vec![0.; n];
    let mut act = vec![None; n];
    let prices: HashMap<_, _> = b.items.iter().map(|i| (&i.id, i.hsp)).collect();
    for i in &b.items {
        for (k, q) in i.weekly.iter().enumerate() {
            plan[k] += q * i.hsp;
        }
    }
    for p in &b.progress {
        if p.week > 0 {
            *act[p.week - 1].get_or_insert(0.) += p.qty * prices.get(&p.id).unwrap_or(&0.);
        }
    }
    let (mut s, mut t) = (0., 0.);
    (0..n)
        .map(|k| {
            s += plan[k];
            t += act[k].unwrap_or(0.);
            (k + 1, s * 100. / total, act[k].map(|_| t * 100. / total), t)
        })
        .collect()
}
pub fn read(path: &Path, rev: Option<u64>) -> Result<Project> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let (v, json): (u64, String) = db.query_row(
        "SELECT id,body FROM versions WHERE id=coalesce(?1,(SELECT max(id) FROM versions))",
        [rev],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut p: Project = serde_json::from_str(&json)?;
    p.revision = v;
    Ok(p)
}
pub fn history(path: &Path) -> Result<Vec<(u64, String, String)>> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let mut s = db.prepare("SELECT id,at,note FROM versions ORDER BY id DESC LIMIT 100")?;
    Ok(s.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}
// The caller holds BEGIN IMMEDIATE. A separate reader sees the last committed
// revision, including WAL pages, without backing up a live write transaction.
fn daily_backup(path: &Path) -> Result<()> {
    use rusqlite::backup::{Backup, StepResult};
    use std::fs;
    let folder = path.with_file_name("Cadangan-5D");
    let mut name = std::ffi::OsString::from(format!("{}-", today()));
    name.push(path.file_name().context("Nama proyek tidak tersedia")?);
    let dest = folder.join(name);
    fs::create_dir_all(&folder)?;
    match fs::File::create_new(&dest) {
        Ok(file) => drop(file),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            // Never silently accept a partial backup left by a crash.
            let prior = Connection::open_with_flags(&dest, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            prior.query_row(
                "SELECT id FROM versions ORDER BY id DESC LIMIT 1",
                [],
                |r| r.get::<_, u64>(0),
            )?;
            return Ok(());
        }
        Err(e) => return Err(e.into()),
    }
    let result = (|| -> Result<()> {
        let source = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let mut target = Connection::open_with_flags(&dest, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let backup = Backup::new(&source, &mut target)?;
        ensure!(
            matches!(backup.step(-1)?, StepResult::Done),
            "Basis data sedang terkunci"
        );
        drop(backup);
        target.close().map_err(|(_, e)| e)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&dest);
    }
    result
}
/// Muatan geometri viewer (ruas edges pada readings) tidak pernah ikut
/// tersimpan ke .tre3. Di `save`, edges diambil-sementara dengan
/// `mem::take`, JSON ditulis dari proyek asli, lalu edges dipulihkan —
/// tanpa clone penuh proyek (puncak memori simpan turun pada proyek
/// besar). Data numerik hitung (qty, dimensi, pilihan), jejak objek
/// (key/uid/link/element_id/level/method/unit), dan seluruh field lain
/// dipertahankan persis. Proyek di memori pemanggil utuh sesudah save
/// (berhasil maupun gagal tulis JSON), sehingga alur snapshot konektor
/// eksternal dan ekspor sesi ini tetap utuh; baris versi lama di
/// berkas tidak disentuh.
pub fn save(path: &Path, p: &mut Project, note: &str, new: bool) -> Result<()> {
    if new && path.exists() {
        bail!("Gunakan nama berkas baru. Proyek lama dilindungi.");
    }
    if !new && !path.exists() {
        bail!("Berkas dipindahkan. Pilih Simpan sebagai.");
    }
    let mut db = if new {
        Connection::open(path)?
    } else {
        Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?
    };
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if new {
        tx.execute_batch("CREATE TABLE versions(id INTEGER PRIMARY KEY, at TEXT, note TEXT, body TEXT NOT NULL); PRAGMA user_version=3;")?;
    }
    let v: u64 = tx.query_row("SELECT coalesce(max(id),0) FROM versions", [], |r| r.get(0))?;
    ensure!(
        new || v == p.revision,
        "Ada perubahan dari sesi lain. Buka ulang atau simpan sebagai berkas baru"
    );
    let json = {
        let mut edges_ambil: Vec<Vec<[f64; 6]>> = Vec::new();
        for item in &mut p.items {
            for r in &mut item.readings {
                edges_ambil.push(std::mem::take(&mut r.edges));
            }
        }
        let hasil = serde_json::to_string(&*p);
        let mut ambil = edges_ambil.into_iter();
        for item in &mut p.items {
            for r in &mut item.readings {
                r.edges = ambil.next().unwrap_or_default();
            }
        }
        hasil?
    };
    if !new {
        let version: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        ensure!(
            version <= 3,
            "Versi proyek lebih baru. Perbarui aplikasi sebelum menyimpan."
        );
        daily_backup(path).map_err(|e| {
            anyhow::anyhow!(
                "Cadangan harian gagal. Proyek belum diubah. Periksa folder Cadangan-5D. {e:#}"
            )
        })?;
    }
    tx.execute(
        "INSERT INTO versions VALUES (?1,?2,?3,?4)",
        params![v + 1, stamp(), note, json],
    )?;
    tx.commit()?;
    p.revision = v + 1;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parser() {
        assert_eq!(num("0,25").unwrap(), 0.25);
        for s in ["0.25", "150000.00", "-", "0,1,2", "NaN"] {
            assert!(num(s).is_err());
        }
    }
    #[test]
    fn controls() {
        let mut p = demo();
        assert_eq!(p.total(), 2250000.);
        let v = curve(&p.baselines[0]);
        assert_eq!(v[0].2, Some(60.));
        assert_eq!(v[1].2, None);
        assert!(p.record(1, 1, 1., "x", "y").is_err());
        p.items[1].readings[0].qty = 34.;
        assert_eq!(p.total(), 2550000.);
        p.resources[1].price = 160000.;
        assert_eq!(p.total(), 2730000.);
        assert_eq!(curve(&p.baselines[0])[0].2, Some(60.));
        p.items[1].weekly = vec![18., 18.];
        p.analyses[0].unit = "m³".into();
        assert!(p.freeze("x").is_err());
        p.analyses[0].unit = "m²".into();
        p.resources[1].price = 0.;
        assert!(p.freeze("x").is_err());
    }
    #[test]
    fn inspect_kode_ganda_tetap_terdeteksi_lintas_huruf() {
        // Jalur cepat Cow (ASCII uppercase) tidak boleh mengubah
        // deteksi ganda lama: huruf kecil diakali upper, dan ß -> SS.
        let buat = |codes: &[&str]| {
            let mut p = demo();
            p.items = codes
                .iter()
                .enumerate()
                .map(|(k, c)| Item {
                    id: format!("id{k}"),
                    code: (*c).into(),
                    name: "X".into(),
                    unit: "LS".into(),
                    price: 1000.,
                    source: "Uji".into(),
                    details: vec![Detail { qty: 1., ..Default::default() }],
                    ..Default::default()
                })
                .collect();
            p.inspect()
        };
        let hitung = |issues: &[String]| {
            issues.iter().filter(|s| s.contains("Identitas pekerjaan ganda")).count()
        };
        assert_eq!(hitung(&buat(&["abc", "ABC"])), 1);
        assert_eq!(hitung(&buat(&["ß1", "SS1"])), 1);
        assert_eq!(hitung(&buat(&["A1", "A2"])), 0);
        assert_eq!(hitung(&buat(&["A1", "A1"])), 1);
    }
    #[test]
    fn persist() -> Result<()> {
        let mut a = demo();
        let dir = std::env::temp_dir().join(id());
        std::fs::create_dir(&dir)?;
        let path = dir.join("lama.tre3");
        let backups = dir.join("Cadangan-5D");
        save(&path, &mut a, "a", true)?;
        assert!(!backups.exists());
        Connection::open(&path)?.execute_batch("PRAGMA user_version=2;")?;
        let mut b = read(&path, None)?;
        save(&path, &mut a, "b", false)?;
        assert!(save(&path, &mut b, "c", false).is_err());
        assert_eq!(read(&path, None)?, a);
        save(&path, &mut a, "d", false)?;
        let copies = std::fs::read_dir(backups)?.collect::<std::io::Result<Vec<_>>>()?;
        assert_eq!(copies.len(), 1);
        assert_eq!(read(&copies[0].path(), None)?, b);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    fn sisipkan_edges(p: &mut Project) {
        let r = &mut p.items[1].readings[0];
        r.edges = vec![
            [1.5, 2.5, 3.5, 4.5, 5.5, 6.5],
            [7.25, 8.25, 9.25, 10.25, 11.25, 12.25],
        ];
    }

    #[test]
    fn simpan_baru_tanpa_edges_numerik_utuh() -> Result<()> {
        let dir = direktori_uji()?;
        let path = dir.join("tanpa-edges.tre3");
        let mut p = demo();
        sisipkan_edges(&mut p);
        let qty0 = p.items[1].readings[0].qty;
        let total0 = p.total();
        save(&path, &mut p, "uji edges", true)?;
        let db = Connection::open_with_flags(
            &path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        let body: String = db.query_row(
            "SELECT body FROM versions ORDER BY id DESC LIMIT 1",
            [],
            |r| r.get(0),
        )?;
        assert!(body.contains("\"edges\":[]"), "body simpan baru harus memuat edges kosong");
        assert!(
            !body.contains("1.5,2.5,3.5"),
            "koordinat edges tidak boleh tertulis di body .tre3"
        );
        let baca = read(&path, None)?;
        let r = &baca.items[1].readings[0];
        assert!(r.edges.is_empty());
        assert_eq!(r.qty, qty0);
        assert_eq!(baca.total(), total0);
        drop(db);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn revisi_tanpa_edges_dan_legacy_terbaca() -> Result<()> {
        let dir = direktori_uji()?;
        let path = dir.join("revisi-edges.tre3");
        // Legacy: JSON lama ber-edges tetap terbaca apa adanya di memori.
        let mut p: Project = serde_json::from_value(serde_json::json!({
            "name": "Legacy", "address": "Uji", "reviewer": "Uji",
            "items": [{
                "id": "item-uji", "code": "UJI", "name": "Lantai",
                "unit": "m²", "price": 100000.0, "source": "Uji",
                "readings": [{
                    "key": "k1", "uid": "u1", "element_id": "891537",
                    "method": "area", "unit": "m²", "qty": 16.7064,
                    "level": "F.F.L.2",
                    "edges": [[9.0, 9.0, 9.0, 9.0, 9.0, 9.0]]
                }]
            }]
        }))?;
        assert_eq!(p.items[0].readings[0].edges.len(), 1);
        assert!((p.items[0].qty() - 16.7064).abs() < 1e-9);
        save(&path, &mut p, "legacy simpan ulang", true)?;
        let baca = read(&path, None)?;
        assert!(baca.items[0].readings[0].edges.is_empty());
        assert!((baca.items[0].qty() - 16.7064).abs() < 1e-9);
        assert_eq!(baca.items[0].readings[0].uid, "u1");
        // Revisi berikutnya: edges baru di memori tidak ikut tertulis.
        let mut q = read(&path, None)?;
        q.items[0].readings[0].edges = vec![[3.0, 3.0, 3.0, 3.0, 3.0, 3.0]];
        save(&path, &mut q, "revisi edges", false)?;
        let akhir = read(&path, None)?;
        assert!(akhir.items[0].readings[0].edges.is_empty());
        assert!((akhir.items[0].qty() - 16.7064).abs() < 1e-9);
        assert_eq!(history(&path)?.len(), 2);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn artefak_kerja_store13_bila_diminta() -> Result<()> {
        // Bukti dekode eksternal lot Store13: hanya menulis bila
        // STORE13_OUT ditetapkan, ke path persis variabel itu.
        let Some(out) = std::env::var_os("STORE13_OUT") else {
            return Ok(());
        };
        let path = std::path::PathBuf::from(out);
        let mut p = demo();
        sisipkan_edges(&mut p);
        save(&path, &mut p, "artefak scrubbed v1", true)?;
        p.items[1].readings[0].qty += 1.;
        sisipkan_edges(&mut p);
        save(&path, &mut p, "artefak scrubbed v2", false)?;
        Ok(())
    }

    #[test]
    fn backup_failure_and_future_schema_preserve_project() -> Result<()> {
        let dir = std::env::temp_dir().join(id());
        std::fs::create_dir(&dir)?;
        let path = dir.join("proyek.tre3");
        let mut p = demo();
        save(&path, &mut p, "awal", true)?;
        let original = p.clone();
        p.name = "edit".into();
        let blocker = dir.join("Cadangan-5D");
        std::fs::write(&blocker, "x")?;
        let err = save(&path, &mut p, "edit", false).unwrap_err();
        assert!(err.to_string().contains("Cadangan harian gagal"));
        assert_eq!(p.revision, original.revision);
        assert_eq!(read(&path, None)?, original);
        std::fs::remove_file(&blocker)?;
        Connection::open(&path)?.execute_batch("PRAGMA user_version=99;")?;
        assert!(save(&path, &mut p, "edit", false).is_err());
        assert_eq!(read(&path, None)?, original);
        assert!(!blocker.exists());
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    fn direktori_uji() -> Result<std::path::PathBuf> {
        let dasar = std::env::var_os("CARGO_TARGET_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target"));
        let dir = dasar.join("test-tmp").join(id());
        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    #[test]
    fn dua_penulis_usang_ditolak_dengan_pesan_konflik() -> Result<()> {
        let dir = direktori_uji()?;
        let path = dir.join("dua-penulis.tre3");
        let mut asli = demo();
        save(&path, &mut asli, "awal", true)?;
        let mut penulis1 = read(&path, None)?;
        let mut penulis2 = read(&path, None)?;
        penulis1.name = "Penulis Satu".into();
        save(&path, &mut penulis1, "satu", false)?;
        penulis2.name = "Penulis Dua".into();
        let err = save(&path, &mut penulis2, "dua", false).unwrap_err();
        assert!(err.to_string().contains("sesi lain"), "{err}");
        assert_eq!(read(&path, None)?.name, "Penulis Satu");
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn simpan_bersamaan_tepat_satu_yang_menang() -> Result<()> {
        let dir = direktori_uji()?;
        let path = dir.join("bersamaan.tre3");
        let mut awal = demo();
        save(&path, &mut awal, "awal", true)?;
        let revisi_awal = awal.revision;
        let mut hasil = Vec::new();
        let mut pegangan = Vec::new();
        for penanda in ["Alpha", "Beta"] {
            let path2 = path.clone();
            let mut kirim = read(&path, None)?;
            kirim.name = penanda.into();
            pegangan.push(std::thread::spawn(move || {
                save(&path2, &mut kirim, "balapan", false).map(|_| kirim.name.clone())
            }));
        }
        for peg in pegangan {
            hasil.push(peg.join().unwrap());
        }
        let sukses: Vec<_> = hasil.iter().filter(|r| r.is_ok()).collect();
        assert_eq!(sukses.len(), 1, "hasil: {hasil:?}");
        let sesudah = read(&path, None)?;
        assert_eq!(sesudah.revision, revisi_awal + 1);
        assert!(["Alpha", "Beta"].contains(&sesudah.name.as_str()));
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn berkas_baca_saja_gagal_simpan_tanpa_ubah() -> Result<()> {
        let dir = direktori_uji()?;
        let path = dir.join("baca-saja.tre3");
        let mut p = demo();
        save(&path, &mut p, "awal", true)?;
        let sebelum = std::fs::read(&path)?;
        let attrib = |r: &std::path::Path, tanda: &str| -> Result<()> {
            let st = std::process::Command::new("attrib")
                .arg(tanda)
                .arg(r)
                .status()?;
            anyhow::ensure!(st.success(), "attrib {tanda} gagal");
            Ok(())
        };
        attrib(&path, "+R")?;
        let mut ubah = read(&path, None)?;
        ubah.name = "Tidak Boleh Tersimpan".into();
        let hasil = save(&path, &mut ubah, "coba", false);
        attrib(&path, "-R")?;
        assert!(hasil.is_err(), "simpan ke berkas read-only harus gagal");
        assert_eq!(std::fs::read(&path)?, sebelum);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn restore_backup_mengembalikan_versi_sebelum_simpan_hari_ini() -> Result<()> {
        let dir = direktori_uji()?;
        let path = dir.join("restore.tre3");
        let mut p = demo();
        p.name = "Awal".into();
        save(&path, &mut p, "awal", true)?;
        p.name = "Kedua".into();
        save(&path, &mut p, "kedua", false)?;
        p.name = "Ketiga".into();
        save(&path, &mut p, "ketiga", false)?;
        let folder = dir.join("Cadangan-5D");
        let salinan: Vec<_> = std::fs::read_dir(&folder)?.collect::<std::io::Result<Vec<_>>>()?;
        assert_eq!(salinan.len(), 1);
        std::fs::copy(salinan[0].path(), &path)?;
        let pulih = read(&path, None)?;
        assert_eq!(pulih.name, "Awal");
        assert_eq!(pulih.revision, 1);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    #[test]
    fn migrasi_seed_ck_buka_simpan_ulang() -> Result<()> {
        let asal = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("studio/seed/ck.tre3");
        let dir = direktori_uji()?;
        let salinan = dir.join("ck-salinan.tre3");
        std::fs::copy(&asal, &salinan)?;
        let mut p = read(&salinan, None)?;
        let (n_sumber, n_analisis, nama) = (p.resources.len(), p.analyses.len(), p.name.clone());
        assert_eq!(n_sumber, 2743);
        assert_eq!(n_analisis, 2019);
        let tujuan = dir.join("ck-migrasi.tre3");
        save(&tujuan, &mut p, "migrasi seed", true)?;
        let ulang = read(&tujuan, None)?;
        assert_eq!(ulang.resources.len(), n_sumber);
        assert_eq!(ulang.analyses.len(), n_analisis);
        assert_eq!(ulang.name, nama);
        std::fs::remove_dir_all(dir)?;
        Ok(())
    }

    /// Bench lot R16-Perf: hanya jalan bila `R16_PERF_SRC` ditetapkan
    /// (pola `artefak_kerja_store13_bila_diminta`). Membaca salinan uji,
    /// mengukur direct/total/inspect/loop-linear-lama + siklus simpan
    /// revisi, dan menulis JSON ke `R16_PERF_OUT` bila ditetapkan.
    /// `R16_PERF_REP` = ulangan ukur cepat (default 3),
    /// `R16_PERF_SAVE_REP` = ulangan simpan revisi (default 2).
    #[test]
    fn bench_r16_bila_diminta() -> Result<()> {
        let Some(src) = std::env::var_os("R16_PERF_SRC") else {
            return Ok(());
        };
        let src = std::path::PathBuf::from(src);
        let reps: u32 = std::env::var("R16_PERF_REP")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(3)
            .max(1);
        let save_reps: u32 = std::env::var("R16_PERF_SAVE_REP")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(2)
            .max(1);
        let label = std::env::var("R16_PERF_LABEL").unwrap_or_else(|_| "tanpa-label".into());
        use std::hint::black_box;
        use std::time::Instant;
        let t0 = Instant::now();
        let p = read(&src, None)?;
        let baca_ms = t0.elapsed().as_secs_f64() * 1000.;
        let total0 = p.total();
        let direct0 = p.direct();
        let mut rows: Vec<serde_json::Value> = Vec::new();
        let mut ukur = |nama: &str, n: u32, f: &mut dyn FnMut() -> f64| {
            let mut times = Vec::new();
            let mut sink = 0f64;
            for _ in 0..n {
                let t = Instant::now();
                sink += f();
                times.push(t.elapsed().as_secs_f64() * 1000.);
            }
            times.sort_by(|a, b| a.partial_cmp(b).unwrap());
            rows.push(serde_json::json!({
                "op": nama, "reps": n, "median_ms": times[times.len() / 2],
                "min_ms": times[0], "max_ms": times[times.len() - 1], "sink": sink,
            }));
        };
        ukur("direct", reps, &mut || black_box(p.direct()));
        ukur("total", reps, &mut || black_box(p.total()));
        ukur("inspect", reps.min(5), &mut || black_box(p.inspect().len() as f64));
        // Pola lama state() Tauri: per item qty() dua kali + hsp() dua kali.
        ukur("state-linear-lama", reps.min(5), &mut || {
            let mut s = 0f64;
            for i in &p.items {
                let q = i.qty();
                let h = p.hsp(i);
                s += q * h + i.qty() * p.hsp(i);
            }
            black_box(s)
        });
        // Beban sintetis AHSP-penuh (hanya bila R16_PERF_SYNTH): fixture
        // Ringkas/Lampung memakai harga langsung sehingga jalur indeks
        // AHSP tidak terukur di sana. Proyek sintetis di memori ini
        // meniru pustaka seed (2000 analisis × 2700 sumber, 5000 item
        // terhubung AHSP) — diberi label synth- di hasil, bukan klaim
        // fixture.
        if std::env::var_os("R16_PERF_SYNTH").is_some() {
            let mut s = Project::default();
            for k in 0..2700 {
                s.resources.push(Resource {
                    code: format!("R{k}"),
                    name: format!("Sumber {k}"),
                    unit: "unit".into(),
                    kind: "Bahan".into(),
                    price: 1000. + k as f64,
                    source: "Bench".into(),
                });
            }
            for k in 0..2000 {
                s.analyses.push(Analysis {
                    code: format!("A{k}"),
                    name: format!("Analisis {k}"),
                    unit: "m2".into(),
                    components: (0..5)
                        .map(|j| Component {
                            code: format!("R{}", (k * 5 + j * 37) % 2700),
                            coef: 1. + j as f64,
                            divisor: 1.,
                        })
                        .collect(),
                    ..Default::default()
                });
            }
            for k in 0..5000 {
                s.items.push(Item {
                    id: format!("item{k}"),
                    code: format!("IT{k}"),
                    name: format!("Item {k}"),
                    unit: "m2".into(),
                    analysis: format!("A{}", k % 2000),
                    override_qty: Some(2.),
                    ..Default::default()
                });
            }
            ukur("synth-direct", reps, &mut || black_box(s.direct()));
            ukur("synth-total", reps, &mut || black_box(s.total()));
            ukur("synth-state-linear-lama", 1, &mut || {
                let mut acc = 0f64;
                for i in &s.items {
                    let q = i.qty();
                    let h = s.hsp(i);
                    acc += q * h + i.qty() * s.hsp(i);
                }
                black_box(acc)
            });
            // Pola state() sesudah R16-P3: indeks dibangun sekali, qty/hsp
            // sekali per item. Baris ini hanya ada sesudah PriceIndex
            // (harness v2); baris lama di atas tetap kode & metodologi sama.
            ukur("synth-state-indeks", 1, &mut || {
                let idx = PriceIndex::new(&s);
                let mut acc = 0f64;
                for i in &s.items {
                    let q = i.qty();
                    let h = idx.hsp(i);
                    acc += q * h;
                }
                black_box(acc)
            });
        }
        // Siklus simpan revisi pada salinan di folder uji lot: nama saja
        // diubah; total & jumlah item wajib identik sesudah baca ulang.
        let dir = direktori_uji()?;
        let salinan = dir.join("bench-simpan.tre3");
        std::fs::copy(&src, &salinan)?;
        let mut q = read(&salinan, None)?;
        q.name = format!("{} R16PERF", q.name);
        let mut simpan_ms = Vec::new();
        for k in 0..save_reps {
            let t = Instant::now();
            save(&salinan, &mut q, &format!("bench{k}"), false)?;
            simpan_ms.push(t.elapsed().as_secs_f64() * 1000.);
        }
        simpan_ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let ulang = read(&salinan, None)?;
        ensure!(ulang.items.len() == p.items.len(), "jumlah item berubah sesudah simpan");
        ensure!((ulang.total() - total0).abs() < 1e-6, "total berubah sesudah simpan");
        ensure!(ulang.name == q.name, "nama tidak utuh sesudah simpan");
        let hasil = serde_json::json!({
            "label": label, "src": src.display().to_string(),
            "items": p.items.len(), "analyses": p.analyses.len(), "resources": p.resources.len(),
            "baca_ms": baca_ms, "total": total0, "direct": direct0, "rows": rows,
            "simpan": {"reps": save_reps, "median_ms": simpan_ms[simpan_ms.len() / 2], "min_ms": simpan_ms[0], "max_ms": simpan_ms[simpan_ms.len() - 1]},
            "verifikasi": {"items": ulang.items.len(), "total": ulang.total(), "revision": ulang.revision, "histori": history(&salinan)?.len(), "ukuran": std::fs::metadata(&salinan)?.len(), "salinan_simpan": salinan.display().to_string()},
        });
        if let Some(out) = std::env::var_os("R16_PERF_OUT") {
            std::fs::write(&out, serde_json::to_string_pretty(&hasil)?)?;
        }
        println!("{}", serde_json::to_string_pretty(&hasil)?);
        Ok(())
    }
}
