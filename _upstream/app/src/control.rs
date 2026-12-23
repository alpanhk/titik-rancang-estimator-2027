use crate::*;
use anyhow::{Result, ensure};
use chrono::{Duration, NaiveDate};
use std::collections::BTreeMap;

#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Control {
    pub registers: BTreeMap<String, Vec<[String; 8]>>,
    pub start: String,
    pub supplies: BTreeMap<String, Supply>,
    pub cash: BTreeMap<usize, Cash>,
}
#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Supply {
    pub unit: String,
    pub stock: f64,
    pub ordered: f64,
    pub pack: f64,
    pub days: u32,
    pub supplier: String,
}
#[derive(Default, Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Cash {
    pub planned: Option<f64>,
    pub received: Option<f64>,
    pub spent: Option<f64>,
    pub proof: String,
}
#[derive(Default)]
pub struct Demand {
    pub total: f64,
    pub weekly: Vec<f64>,
    pub incomplete: bool,
}
pub struct Order {
    pub short: f64,
    pub packs: f64,
    pub week: Option<usize>,
    pub need: Option<NaiveDate>,
    pub due: Option<NaiveDate>,
}
impl Cash {
    pub fn check(&self) -> Result<()> {
        ensure!(
            self.planned.is_some() || self.received.is_some(),
            "Isi rencana atau realisasi"
        );
        ensure!(
            self.received.is_some() == self.spent.is_some(),
            "Isi kedua nilai aktual, termasuk angka nol"
        );
        ensure!(
            self.received.is_none() || !self.proof.trim().is_empty(),
            "Bukti wajib untuk realisasi"
        );
        ensure!(
            [self.planned, self.received, self.spent]
                .into_iter()
                .flatten()
                .all(|v| v.is_finite() && v >= 0.),
            "Nilai kas tidak valid"
        );
        Ok(())
    }
}
impl Supply {
    pub fn order(&self, d: &Demand, start: &str) -> Result<Order> {
        ensure!(
            [self.stock, self.ordered, self.pack]
                .iter()
                .all(|x| x.is_finite() && *x >= 0.)
                && self.pack > 0.
                && self.days <= 3650,
            "Periksa stok, pesanan, isi kemasan dan jeda"
        );
        let date = if start.trim().is_empty() {
            None
        } else {
            let v = NaiveDate::parse_from_str(start, "%Y-%m-%d")
                .map_err(|_| anyhow::anyhow!("Tanggal mulai harus YYYY-MM-DD"))?;
            ensure!(
                (1901..=9900).contains(&chrono::Datelike::year(&v)),
                "Periksa tahun mulai"
            );
            Some(v)
        };
        let available = self.stock + self.ordered;
        let short = (d.total - available).max(0.);
        let mut sum = 0.;
        let week = if d.incomplete || short <= 1e-9 {
            None
        } else {
            d.weekly
                .iter()
                .position(|q| {
                    sum += q;
                    sum > available + 1e-9
                })
                .map(|j| j + 1)
        };
        let need = week.and_then(|w| date?.checked_add_signed(Duration::weeks((w - 1) as i64)));
        let due = need.and_then(|day| day.checked_sub_signed(Duration::days(self.days as i64)));
        Ok(Order {
            short,
            packs: (short / self.pack - 1e-10).ceil().max(0.),
            week,
            need,
            due,
        })
    }
}
impl Project {
    pub fn demands(&self) -> BTreeMap<String, Demand> {
        let mut all = BTreeMap::<String, Demand>::new();
        for i in &self.items {
            if i.analysis.is_empty() {
                continue;
            }
            if let Some(a) = self.analyses.iter().find(|a| a.code == i.analysis) {
                for c in &a.components {
                    let k = c.coef / if c.divisor > 0. { c.divisor } else { 1. };
                    let d = all.entry(c.code.clone()).or_default();
                    d.total += i.qty() * k;
                    if (i.weekly.iter().sum::<f64>() - i.qty()).abs() > 1e-6
                        || i.weekly.iter().any(|v| *v < 0.)
                    {
                        d.incomplete = true
                    }
                    d.weekly.resize(d.weekly.len().max(i.weekly.len()), 0.);
                    for (v, q) in d.weekly.iter_mut().zip(&i.weekly) {
                        *v += q * k;
                    }
                }
            }
        }
        all
    }
    pub fn weeks(&self) -> usize {
        self.items
            .iter()
            .map(|i| i.weekly.len())
            .chain(self.baselines.last().into_iter().flat_map(|b| {
                b.items
                    .iter()
                    .map(|i| i.weekly.len())
                    .chain(b.progress.iter().map(|v| v.week))
            }))
            .chain(self.control.cash.keys().copied())
            .max()
            .unwrap_or(1)
            .max(1)
    }
    pub fn baseline_delta(&self) -> Option<f64> {
        let b = self.baselines.last()?;
        Some(self.direct() - b.items.iter().map(|i| i.qty * i.hsp).sum::<f64>())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed_takeoff() {
        let mut p = engine::demo();
        let data = Supply {
            stock: 2.,
            ordered: 2.,
            pack: 2.,
            days: 8,
            ..Default::default()
        };
        let d = &p.demands()["BH-01"];
        assert_eq!(d.total, 7.5);
        let o = data.order(d, "2027-01-04").unwrap();
        assert_eq!(o.week, Some(2));
        assert_eq!(o.packs, 2.);
        assert_eq!(o.due.unwrap().to_string(), "2027-01-03");
        p.items[1].details[0].qty += 2.;
        let new = data.order(&p.demands()["BH-01"], "2027-01-04").unwrap();
        assert_eq!(new.week, None);
        assert_eq!(new.short, 4.);
    }
    #[test]
    fn missing_cash() {
        let mut c = Cash {
            received: Some(0.),
            ..Default::default()
        };
        assert!(c.check().is_err());
        c.spent = Some(0.);
        assert!(c.check().is_err());
        c.proof = "Bukti".into();
        assert!(c.check().is_ok());
    }
    #[test]
    fn variance() {
        let mut p = engine::demo();
        p.freeze("Awal").unwrap();
        p.resources[1].price += 1000.;
        assert_eq!(p.baseline_delta(), Some(7500.));
        p.items.remove(0);
        assert_eq!(p.baseline_delta(), Some(-742500.));
    }
}
pub struct Change<'a> {
    pub code: &'a str,
    pub name: &'a str,
    pub before: f64,
    pub now: f64,
    pub state: &'static str,
    pub row: Option<usize>,
}
impl Project {
    pub fn changes(&self) -> Vec<Change<'_>> {
        let mut out = vec![];
        let Some(base) = self.baselines.last() else {
            return out;
        };
        let mut old = base
            .items
            .iter()
            .map(|v| (&v.id, v))
            .collect::<BTreeMap<_, _>>();
        for (k, i) in self.items.iter().enumerate() {
            let prev = old.remove(&i.id);
            let price = self.hsp(i);
            let state = match prev {
                None => "Baru",
                Some(v) if v.unit != i.unit => "Satuan berubah",
                Some(v) => match ((i.qty() - v.qty).abs() > 1e-7, (price - v.hsp).abs() > 1e-7) {
                    (true, true) => "Volume dan harga",
                    (true, false) => "Volume",
                    (false, true) => "Harga",
                    _ => "Tetap",
                },
            };
            out.push(Change {
                code: &i.code,
                name: &i.name,
                before: prev.map_or(0., |v| v.qty * v.hsp),
                now: i.qty() * price,
                state,
                row: Some(k),
            });
        }
        for i in base.items.iter().filter(|i| old.contains_key(&i.id)) {
            out.push(Change {
                code: &i.code,
                name: &i.name,
                before: i.qty * i.hsp,
                now: 0.,
                state: "Dihapus",
                row: None,
            });
        }
        out
    }
}

pub const REGISTERS: &[(&str, &str, &str, [&str; 8])] = &[
    (
        "Harian",
        "Laporan harian",
        "Catatan lapangan. Catat volume yang disetujui sekali saja pada opname baseline.",
        [
            "Tanggal",
            "Cuaca / jam kerja",
            "Tenaga / alat",
            "Material",
            "Kegiatan dan lokasi",
            "Kendala / tindakan",
            "Foto / bukti",
            "Pemeriksa",
        ],
    ),
    (
        "Gambar",
        "Register gambar kerja",
        "Catat nomor, revisi dan status tiap gambar sesuai dokumen yang tersedia.",
        [
            "Nomor",
            "Judul gambar",
            "Disiplin",
            "Jenis",
            "Revisi / tanggal",
            "Lokasi berkas",
            "Status",
            "Pemeriksa",
        ],
    ),
    (
        "Material",
        "Persetujuan material",
        "Isi berdasarkan usulan dan bukti persetujuan material.",
        [
            "Nomor",
            "Material / tipe",
            "Pemasok",
            "Sampel",
            "Spesifikasi dan acuan",
            "Bukti pengajuan",
            "Keputusan",
            "Pemeriksa",
        ],
    ),
    (
        "Inspeksi",
        "Rencana inspeksi dan pengujian",
        "Isi titik pemeriksaan, kriteria, metode dan bukti aktual bersama penanggung jawab.",
        [
            "WBS",
            "Pekerjaan / titik",
            "Jadwal",
            "Metode",
            "Kriteria penerimaan",
            "Hasil / bukti",
            "Tindakan",
            "Pemeriksa",
        ],
    ),
    (
        "RFI",
        "Permintaan informasi",
        "Gunakan satu nomor untuk satu permintaan dan catat bukti jawaban.",
        [
            "Nomor",
            "Pemohon / tanggal",
            "Acuan",
            "Tenggat",
            "Pertanyaan",
            "Jawaban / bukti",
            "Status",
            "Penjawab",
        ],
    ),
    (
        "Instruksi",
        "Instruksi dan rapat lapangan",
        "Rekam keputusan rapat, instruksi tertulis dan tindak lanjut yang telah diterima.",
        [
            "Nomor",
            "Tanggal / agenda",
            "Penerbit",
            "Rujukan",
            "Isi keputusan",
            "Tindak lanjut",
            "Tenggat",
            "Pelaksana",
        ],
    ),
    (
        "Ketidaksesuaian",
        "Laporan ketidaksesuaian",
        "Tutup catatan hanya setelah perbaikan diperiksa.",
        [
            "Nomor",
            "Tanggal / lokasi",
            "Rujukan",
            "Tenggat",
            "Temuan",
            "Tindakan koreksi",
            "Bukti",
            "Pemeriksa",
        ],
    ),
    (
        "Perubahan",
        "Register pekerjaan tambah dan kurang",
        "Usulan dipisahkan dari perubahan disetujui. Catatan di sini tidak mengubah RAB.",
        [
            "WBS",
            "Uraian / alasan",
            "Perubahan volume",
            "Satuan",
            "Dampak biaya (Rp)",
            "Dampak waktu",
            "Status",
            "Bukti",
        ],
    ),
    (
        "K3",
        "Register keselamatan dan lingkungan",
        "Lengkapi risiko, tindakan dan hasil inspeksi dengan penanggung jawab proyek.",
        [
            "Nomor",
            "Tanggal / lokasi",
            "Kategori",
            "Pelaksana",
            "Risiko / temuan",
            "Tindakan",
            "Bukti",
            "Pemeriksa",
        ],
    ),
    (
        "Serah Terima",
        "Pemeriksaan dan serah terima",
        "Catat sisa pekerjaan, uji fungsi, garansi, manual, gambar akhir dan berita acara.",
        [
            "Nomor",
            "Bagian / dokumen",
            "Tanggal",
            "Tahap",
            "Hasil pemeriksaan",
            "Sisa pekerjaan",
            "Bukti",
            "Penerima",
        ],
    ),
];
