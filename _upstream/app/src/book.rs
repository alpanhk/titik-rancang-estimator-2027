use crate::{Project,export,engine::id,paper};
use anyhow::{Result,ensure,bail,Context};
use std::{path::{Path,PathBuf},fs,os::windows::process::CommandExt};
pub const PAGES_PRINT: &[&str] = &[
    "COVER EE",
    "REKAP EE",
    "RAB LOG",
    "Backup Volume",
    "Harsat",
    "ANAL PRINT",
    "Indeks",
    "BOQ",
    "Register BIM",
    "Validasi Volume",
    "Gambar Ukur",
    "Bekisting",
    "BBS",
    "Rekap Besi",
    "Jadwal",
    "Baseline",
    "Opname",
    "Prestasi",
    "Mingguan",
    "Kurva S",
    "Tenaga",
    "Bahan",
    "Pengadaan",
    "Alat",
    "RAP",
    "Arus Kas",
    "Termin",
    "Kontrol 5D",
    "Harian",
    "Gambar",
    "Material",
    "Inspeksi",
    "RFI",
    "Instruksi",
    "Ketidaksesuaian",
    "Perubahan",
    "K3",
    "Serah Terima",
    "RKS",
    "Periksa",
];
pub fn unavailable(p: &Project, n: &str) -> Option<&'static str> {
    match n {
        "COVER EE" | "REKAP EE" | "RAB LOG" | "Backup Volume" | "Harsat" | "Register BIM"
        | "Validasi Volume"
            if p.items.is_empty() =>
        {
            Some("Tambahkan pekerjaan.")
        }
        "ANAL PRINT"
            if !p.items.iter().any(|x| {
                !x.analysis.is_empty() && p.analyses.iter().any(|a| a.code == x.analysis)
            }) =>
        {
            Some("Hubungkan pekerjaan ke AHSP.")
        }
        "Gambar Ukur"
            if !p
                .items
                .iter()
                .flat_map(|x| &x.readings)
                .any(|r| !r.stale && !r.edges.is_empty()) =>
        {
            Some("Sinkronkan geometri pengukuran.")
        }
        "Bekisting"
            if !p
                .items
                .iter()
                .flat_map(|x| &x.readings)
                .any(|r| matches!(r.method.as_str(), "form4" | "form3" | "form2" | "soffit")) =>
        {
            Some("Tambahkan pengukuran bekisting.")
        }
        "BBS" | "Rekap Besi" if !p.items.iter().any(|x| !x.bars.is_empty()) => {
            Some("Tambahkan pembesian.")
        }
        "Kontrol 5D" if p.changes().is_empty() => Some("Belum ada perubahan terhadap baseline."),
        _ => None,
    }
}
pub fn booklet(p: &Project, path: &Path, names: &[&str], a3: bool) -> Result<()> {
    ensure!(
        !path.exists() && !names.is_empty(),
        "Pilih minimal satu lembar dan nama PDF yang belum digunakan."
    );
    for n in names {
        ensure!(PAGES_PRINT.contains(n), "Nama lembar tidak dikenal.");
        if let Some(msg) = unavailable(p, n) {
            bail!("{n} belum tersedia. {msg}");
        }
    }
    let out = path.with_extension(format!("{}.pdf", id()));
    let book = path.with_extension(format!("{}.xlsx", id()));
    let res = (|| -> Result<()> {
        export::export(p, &book)?;
        let result = std::process::Command::new(
            PathBuf::from(std::env::var_os("SystemRoot").context("Windows")?)
                .join("System32/WindowsPowerShell/v1.0/powershell.exe"),
        )
        .creation_flags(0x08000000)
        .env(
            "TR_BOOK",
            book.canonicalize()?
                .to_string_lossy()
                .trim_start_matches(r"\\?\"),
        )
        .env("TR_OUTPUT", std::path::absolute(&out)?)
        .env("TR_SIZE", if a3 { "8" } else { "9" })
        .env("TR_PAGES", names.join("|"))
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("booklet.ps1"),
        ])
        .output()?;
        ensure!(
            result.status.success() && out.metadata().is_ok_and(|m| m.len() > 100),
            "Periksa Microsoft Excel dan pilihan dokumen. {}",
            String::from_utf8_lossy(&result.stderr)
                .chars()
                .take(300)
                .collect::<String>()
        );
        let ready = out.with_extension("ready.pdf");
        let result = paper::normalize(&out, &ready, a3).and_then(|_| Ok(fs::rename(&ready, path)?));
        let _ = fs::remove_file(&ready);
        result?;
        Ok(())
    })();
    let _ = fs::remove_file(book);
    let _ = fs::remove_file(out);
    res
}
