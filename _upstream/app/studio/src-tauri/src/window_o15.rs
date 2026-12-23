//! O15 · inti jendela OS independen untuk sheet RAB dan panel (murni, tanpa Tauri).
//!
//! Modul ini memegang seluruh keputusan yang dapat diuji tanpa menjalankan aplikasi:
//! - kunci jendela per proyek dan label deterministik yang aman untuk OS,
//! - registri jendela dengan batas aman dan siklus tutup dua fase (tidak memaksa),
//! - matriks izin minimal tiap perintah,
//! - normalisasi daftar monitor/DPI dan penempatan jendela yang selalu terlihat,
//! - kontrak query jendela anak.
//!
//! Lapisan Tauri (`window_o15_host.rs`) hanya menerjemahkan perintah IPC ke modul ini
//! dan ke API jendela Tauri; tidak ada logika kedua di sana.
//!
//! Modul ini sengaja bebas dari dependensi luar sehingga dapat diuji mandiri
//! (`rustc --test window_o15.rs`) maupun lewat `cargo test` crate shell.

use std::collections::BTreeMap;

/// Label jendela utama yang dibuat `tauri.conf.json`.
pub const MAIN_LABEL: &str = "main";
/// Prefiks label semua jendela O15 (tidak pernah bentrok dengan "main").
pub const LABEL_PREFIX: &str = "o15-";
/// Panjang maksimum id proyek / id target yang diterima dari frontend.
pub const MAX_ID_LEN: usize = 160;
/// Panjang maksimum judul jendela yang ditampilkan.
pub const MAX_TITLE_LEN: usize = 120;
/// Batas jendela O15 per proyek (mendukung seluruh jenis panel RAB, Volume, Navigator, Database, AHSP, HSD, Properti, Laporan, Validasi, Jadwal, dll.).
pub const MAX_WINDOWS_PER_PROJECT: usize = 16;
/// Batas jendela O15 total pada satu proses aplikasi.
pub const MAX_WINDOWS_TOTAL: usize = 32;
/// Skala DPI minimum/maksimum yang dianggap masuk akal (di luar itu dijepit).
pub const MIN_SCALE: f64 = 0.5;
pub const MAX_SCALE: f64 = 4.0;
/// Ukuran logis bawaan jendela independen.
pub const DEFAULT_WINDOW_W: f64 = 960.0;
pub const DEFAULT_WINDOW_H: f64 = 720.0;
/// Ukuran logis minimum jendela independen.
pub const MIN_WINDOW_W: f64 = 320.0;
pub const MIN_WINDOW_H: f64 = 240.0;
/// Bagian jendela yang wajib tetap terlihat agar tidak "hilang" di luar layar.
pub const MIN_VISIBLE_W: u32 = 120;
pub const MIN_VISIBLE_H: u32 = 40;
/// Parameter query jendela anak.
pub const QUERY_MARKER: &str = "o15";

// ---------- Identitas ----------

fn validate_ident(field: &str, raw: &str, max: usize) -> Result<String, String> {
    if raw.is_empty() {
        return Err(format!("{field} kosong."));
    }
    if raw.trim() != raw {
        return Err(format!("{field} memiliki spasi di tepi."));
    }
    if raw.chars().any(char::is_control) {
        return Err(format!("{field} mengandung karakter kontrol."));
    }
    if raw.chars().count() > max {
        return Err(format!("{field} melebihi {max} karakter."));
    }
    Ok(raw.to_string())
}

/// Jenis jendela independen: lembar RAB atau panel (termasuk panel Multi-RAB).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum WindowKind {
    Sheet,
    Panel,
}

impl WindowKind {
    pub fn as_str(self) -> &'static str {
        match self {
            WindowKind::Sheet => "sheet",
            WindowKind::Panel => "panel",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "sheet" => Ok(WindowKind::Sheet),
            "panel" => Ok(WindowKind::Panel),
            other => Err(format!("Jenis jendela '{other}' tidak dikenal (hanya 'sheet' atau 'panel').")),
        }
    }
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Kunci unik satu jendela: tepat satu proyek, satu jenis, satu target.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowKey {
    pub project_id: String,
    pub kind: WindowKind,
    pub target_id: String,
}

impl WindowKey {
    pub fn new(project_id: &str, kind: WindowKind, target_id: &str) -> Result<Self, String> {
        Ok(WindowKey {
            project_id: validate_ident("Id proyek", project_id, MAX_ID_LEN)?,
            kind,
            target_id: validate_ident("Id target", target_id, MAX_ID_LEN)?,
        })
    }

    /// Label OS deterministik dan aman (ASCII alfanumerik + tanda hubung).
    /// Tidak memuat id mentah sehingga label tidak dapat dipakai menebak data proyek.
    pub fn label(&self) -> String {
        let material = format!("{}\u{1f}{}\u{1f}{}", self.project_id, self.kind.as_str(), self.target_id);
        format!("{LABEL_PREFIX}{}-{:016x}", self.kind.as_str(), fnv1a64(material.as_bytes()))
    }
}

// ---------- Monitor dan DPI ----------

/// Data monitor mentah dari API sistem (sudah dalam piksel fisik).
#[derive(Debug, Clone, PartialEq)]
pub struct RawMonitor {
    pub name: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: u32,
    pub work_height: u32,
    pub scale_factor: f64,
    pub primary: bool,
}

/// Monitor yang sudah divalidasi: id stabil unik, area kerja valid, skala wajar.
#[derive(Debug, Clone, PartialEq)]
pub struct MonitorInfo {
    pub id: String,
    pub name: Option<String>,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: u32,
    pub work_height: u32,
    pub scale_factor: f64,
    pub primary: bool,
}

/// Piksel fisik persegi panjang (posisi + ukuran).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// Skala DPI wajar: nilai tak hingga/<=0 menjadi 1.0, selain itu dijepit [0.5, 4.0].
pub fn sanitize_scale(raw: f64) -> f64 {
    if !raw.is_finite() || raw <= 0.0 {
        return 1.0;
    }
    raw.clamp(MIN_SCALE, MAX_SCALE)
}

fn valid_work_area(r: &RawMonitor) -> (i32, i32, u32, u32) {
    let mx1 = i64::from(r.x);
    let my1 = i64::from(r.y);
    let mx2 = mx1 + i64::from(r.width);
    let my2 = my1 + i64::from(r.height);
    if r.work_width == 0 || r.work_height == 0 {
        return (r.x, r.y, r.width, r.height);
    }
    let x1 = i64::from(r.work_x).max(mx1);
    let y1 = i64::from(r.work_y).max(my1);
    let x2 = (i64::from(r.work_x) + i64::from(r.work_width)).min(mx2);
    let y2 = (i64::from(r.work_y) + i64::from(r.work_height)).min(my2);
    if x2 <= x1 || y2 <= y1 {
        (r.x, r.y, r.width, r.height)
    } else {
        (x1 as i32, y1 as i32, (x2 - x1) as u32, (y2 - y1) as u32)
    }
}

fn contains_point(m: &MonitorInfo, x: i64, y: i64) -> bool {
    let (x1, y1) = (i64::from(m.x), i64::from(m.y));
    let (x2, y2) = (x1 + i64::from(m.width), y1 + i64::from(m.height));
    x >= x1 && x < x2 && y >= y1 && y < y2
}

/// Normalisasi daftar monitor: buang monitor berukuran nol, beri id unik,
/// perbaiki area kerja yang keluar batas, dan pastikan tepat satu primary.
pub fn normalize_monitors(raw: Vec<RawMonitor>) -> Vec<MonitorInfo> {
    let mut out: Vec<MonitorInfo> = Vec::new();
    for r in raw {
        if r.width == 0 || r.height == 0 {
            continue;
        }
        let scale = sanitize_scale(r.scale_factor);
        let clean_name = r
            .name
            .as_deref()
            .map(|n| n.chars().filter(|c| !c.is_control()).collect::<String>())
            .filter(|n| !n.trim().is_empty());
        let (wx, wy, ww, wh) = valid_work_area(&r);
        let base = clean_name.clone().unwrap_or_else(|| format!("layar-{}-{}", r.x, r.y));
        let mut id = base.clone();
        let mut n = 2u32;
        while out.iter().any(|m| m.id == id) {
            id = format!("{base}-{n}");
            n += 1;
        }
        out.push(MonitorInfo {
            id,
            name: clean_name,
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            work_x: wx,
            work_y: wy,
            work_width: ww,
            work_height: wh,
            scale_factor: scale,
            primary: r.primary,
        });
    }
    if !out.is_empty() {
        let p = out
            .iter()
            .position(|m| m.primary)
            .or_else(|| out.iter().position(|m| contains_point(m, 0, 0)))
            .unwrap_or(0);
        for (i, m) in out.iter_mut().enumerate() {
            m.primary = i == p;
        }
    }
    out
}

/// Pilih monitor eksplisit; tanpa pilihan gunakan primary lalu monitor pertama.
/// Id yang tidak ada adalah galat (bukan diam-diam pindah layar).
pub fn pick_monitor<'a>(monitors: &'a [MonitorInfo], wanted: Option<&str>) -> Result<&'a MonitorInfo, String> {
    if monitors.is_empty() {
        return Err("Tidak ada monitor yang tersedia.".into());
    }
    if let Some(id) = wanted {
        return monitors
            .iter()
            .find(|m| m.id == id)
            .ok_or_else(|| format!("Monitor '{id}' tidak ditemukan (mungkin sudah dilepas)."));
    }
    Ok(monitors.iter().find(|m| m.primary).unwrap_or(&monitors[0]))
}

/// Setelah monitor dilepas: pertahankan id bila masih ada, selain itu jatuh ke
/// primary/monitor pertama. `None` hanya bila sistem tidak melaporkan monitor.
pub fn rebind_monitor(monitors: &[MonitorInfo], wanted: Option<&str>) -> Option<String> {
    if monitors.is_empty() {
        return None;
    }
    if let Some(id) = wanted {
        if monitors.iter().any(|m| m.id == id) {
            return Some(id.to_string());
        }
    }
    Some(
        monitors
            .iter()
            .find(|m| m.primary)
            .unwrap_or(&monitors[0])
            .id
            .clone(),
    )
}

/// Konversi logis -> piksel fisik dengan skala yang sudah dijinakkan.
pub fn logical_to_physical(value: f64, scale: f64) -> i32 {
    let v = if value.is_finite() { value } else { 0.0 };
    let px = v * sanitize_scale(scale);
    if px >= f64::from(i32::MAX) {
        i32::MAX
    } else if px <= f64::from(i32::MIN) {
        i32::MIN
    } else {
        px.round() as i32
    }
}

/// Konversi piksel fisik -> logis dengan skala yang sudah dijinakkan.
pub fn physical_to_logical(value: i32, scale: f64) -> f64 {
    f64::from(value) / sanitize_scale(scale)
}

fn sanitize_dim(v: f64, fallback: f64, min: f64) -> f64 {
    if !v.is_finite() || v <= 0.0 {
        fallback.clamp(min, 10_000.0)
    } else {
        v.clamp(min, 10_000.0)
    }
}

fn intersect_size(b: Bounds, x: i32, y: i32, w: u32, h: u32) -> (u32, u32) {
    let x1 = i64::from(b.x).max(i64::from(x));
    let y1 = i64::from(b.y).max(i64::from(y));
    let x2 = (i64::from(b.x) + i64::from(b.width)).min(i64::from(x) + i64::from(w));
    let y2 = (i64::from(b.y) + i64::from(b.height)).min(i64::from(y) + i64::from(h));
    if x2 <= x1 || y2 <= y1 {
        (0, 0)
    } else {
        ((x2 - x1) as u32, (y2 - y1) as u32)
    }
}

/// Tempatkan jendela berukuran fisik tertentu pada monitor: pertahankan posisi
/// lama bila masih cukup terlihat, selain itu tengahkan; selalu di dalam area kerja.
pub fn place_bounds(mon: &MonitorInfo, width: u32, height: u32, remembered: Option<Bounds>) -> Bounds {
    let w = width.clamp(1, mon.work_width.max(1));
    let h = height.clamp(1, mon.work_height.max(1));
    let max_x = mon.work_x.saturating_add(mon.work_width as i32).saturating_sub(w as i32);
    let max_y = mon.work_y.saturating_add(mon.work_height as i32).saturating_sub(h as i32);
    if let Some(r) = remembered {
        let (vw, vh) = intersect_size(r, mon.work_x, mon.work_y, mon.work_width, mon.work_height);
        if vw >= MIN_VISIBLE_W.min(w) && vh >= MIN_VISIBLE_H.min(h) {
            return Bounds {
                x: r.x.clamp(mon.work_x, max_x.max(mon.work_x)),
                y: r.y.clamp(mon.work_y, max_y.max(mon.work_y)),
                width: w,
                height: h,
            };
        }
    }
    let x = mon.work_x + ((mon.work_width - w) / 2) as i32;
    let y = mon.work_y + ((mon.work_height - h) / 2) as i32;
    Bounds {
        x: x.clamp(mon.work_x, max_x.max(mon.work_x)),
        y: y.clamp(mon.work_y, max_y.max(mon.work_y)),
        width: w,
        height: h,
    }
}

/// Seperti [`place_bounds`], tetapi ukuran diminta dalam piksel logis.
pub fn place_window(mon: &MonitorInfo, logical_w: f64, logical_h: f64, remembered: Option<Bounds>) -> Bounds {
    let scale = sanitize_scale(mon.scale_factor);
    let w = (sanitize_dim(logical_w, DEFAULT_WINDOW_W, MIN_WINDOW_W) * scale).round().max(1.0) as u32;
    let h = (sanitize_dim(logical_h, DEFAULT_WINDOW_H, MIN_WINDOW_H) * scale).round().max(1.0) as u32;
    place_bounds(mon, w, h, remembered)
}

/// Monitor pemilik sebuah jendela: titik tengah lebih dulu, lalu irisan terbesar,
/// terakhir primary. `None` hanya bila tidak ada monitor.
pub fn monitor_for_bounds(monitors: &[MonitorInfo], b: Bounds) -> Option<String> {
    if monitors.is_empty() {
        return None;
    }
    let cx = i64::from(b.x) + i64::from(b.width) / 2;
    let cy = i64::from(b.y) + i64::from(b.height) / 2;
    if let Some(m) = monitors.iter().find(|m| contains_point(m, cx, cy)) {
        return Some(m.id.clone());
    }
    let best = monitors
        .iter()
        .map(|m| {
            let (w, h) = intersect_size(b, m.x, m.y, m.width, m.height);
            (u64::from(w) * u64::from(h), m)
        })
        .max_by_key(|(area, _)| *area);
    match best {
        Some((area, m)) if area > 0 => Some(m.id.clone()),
        _ => Some(
            monitors
                .iter()
                .find(|m| m.primary)
                .unwrap_or(&monitors[0])
                .id
                .clone(),
        ),
    }
}

// ---------- Registri jendela ----------

/// Alasan permintaan tutup; menentukan pemulihan di jendela utama.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseReason {
    /// Pengguna menutup jendela; panel tetap tertutup.
    Close,
    /// Panel dikembalikan (re-dock) ke jendela utama.
    Return,
    /// Proyek ditutup/dipindah; semua jendela proyek dibersihkan.
    ProjectTeardown,
}

impl CloseReason {
    pub fn as_str(self) -> &'static str {
        match self {
            CloseReason::Close => "close",
            CloseReason::Return => "return",
            CloseReason::ProjectTeardown => "project-teardown",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw {
            "close" => Ok(CloseReason::Close),
            "return" => Ok(CloseReason::Return),
            "project-teardown" => Ok(CloseReason::ProjectTeardown),
            other => Err(format!("Alasan tutup '{other}' tidak dikenal.")),
        }
    }
}

/// Fase jendela: terbuka, atau menunggu konfirmasi tutup dari isi jendela.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Phase {
    Open,
    CloseRequested { token: u32, reason: CloseReason },
}

/// Catatan satu jendela yang dikelola host.
#[derive(Debug, Clone, PartialEq)]
pub struct WindowRecord {
    pub key: WindowKey,
    pub label: String,
    pub monitor_id: Option<String>,
    pub bounds: Option<Bounds>,
    pub phase: Phase,
}

/// Tiket tutup dua fase: hanya token terbaru yang boleh mengonfirmasi.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CloseTicket {
    pub label: String,
    pub token: u32,
    pub reason: CloseReason,
}

/// Hasil pembukaan: jendela baru atau jendela yang sama difokuskan ulang.
#[derive(Debug, Clone, PartialEq)]
pub enum OpenOutcome {
    Created(WindowRecord),
    Reused(WindowRecord),
}

/// Registri murni semua jendela O15. Kunci map adalah label unik.
#[derive(Debug, Default)]
pub struct WindowRegistry {
    windows: BTreeMap<String, WindowRecord>,
    next_token: u32,
}

impl WindowRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn len(&self) -> usize {
        self.windows.len()
    }

    pub fn is_empty(&self) -> bool {
        self.windows.is_empty()
    }

    fn take_token(&mut self) -> u32 {
        self.next_token = self.next_token.wrapping_add(1);
        if self.next_token == 0 {
            self.next_token = 1;
        }
        self.next_token
    }

    /// Buka jendela untuk kunci; idempoten bila jendela sama masih terbuka.
    pub fn open(
        &mut self,
        key: WindowKey,
        monitor_id: Option<String>,
        bounds: Option<Bounds>,
    ) -> Result<OpenOutcome, String> {
        let label = key.label();
        if let Some(existing) = self.windows.get(&label) {
            if existing.key != key {
                return Err("Bentrok label jendela dengan kunci lain; gunakan id yang berbeda.".into());
            }
            if matches!(existing.phase, Phase::CloseRequested { .. }) {
                return Err("Jendela sedang menutup; tunggu hingga selesai lalu buka lagi.".into());
            }
            return Ok(OpenOutcome::Reused(existing.clone()));
        }
        let per_project = self
            .windows
            .values()
            .filter(|w| w.key.project_id == key.project_id)
            .count();
        if per_project >= MAX_WINDOWS_PER_PROJECT {
            return Err(format!(
                "Batas {MAX_WINDOWS_PER_PROJECT} jendela untuk proyek ini tercapai; tutup salah satu lebih dulu."
            ));
        }
        if self.windows.len() >= MAX_WINDOWS_TOTAL {
            return Err(format!(
                "Batas {MAX_WINDOWS_TOTAL} jendela aplikasi tercapai; tutup salah satu lebih dulu."
            ));
        }
        let record = WindowRecord {
            key,
            label: label.clone(),
            monitor_id,
            bounds,
            phase: Phase::Open,
        };
        self.windows.insert(label, record.clone());
        Ok(OpenOutcome::Created(record))
    }

    pub fn get(&self, label: &str) -> Option<&WindowRecord> {
        self.windows.get(label)
    }

    /// Ambil jendela milik proyek tertentu; jendela proyek lain tidak pernah bocor.
    pub fn require(&self, label: &str, project_id: &str) -> Result<&WindowRecord, String> {
        let rec = self
            .windows
            .get(label)
            .ok_or_else(|| "Jendela tidak dikenal.".to_string())?;
        if rec.key.project_id != project_id {
            return Err("Jendela bukan milik proyek ini.".into());
        }
        Ok(rec)
    }

    pub fn by_project(&self, project_id: &str) -> Vec<&WindowRecord> {
        self.windows
            .values()
            .filter(|w| w.key.project_id == project_id)
            .collect()
    }

    /// Minta tutup (fase satu). Permintaan berulang dengan alasan sama idempoten.
    /// Token hanya diambil saat fase benar-benar berubah: permintaan yang gagal
    /// atau diulang tidak menghabiskan nomor token (tiket lama tetap sah).
    pub fn request_close(&mut self, label: &str, reason: CloseReason) -> Result<CloseTicket, String> {
        let pending = match self.windows.get(label) {
            None => return Err("Jendela tidak dikenal.".to_string()),
            Some(rec) => match &rec.phase {
                Phase::CloseRequested { token, reason } => Some((*token, *reason)),
                Phase::Open => None,
            },
        };
        if let Some((token, pending_reason)) = pending {
            if pending_reason == reason {
                return Ok(CloseTicket { label: label.to_string(), token, reason: pending_reason });
            }
            return Err("Permintaan tutup lain sedang berjalan; konfirmasi atau batalkan dulu.".into());
        }
        let token = self.take_token();
        let rec = self
            .windows
            .get_mut(label)
            .ok_or_else(|| "Jendela tidak dikenal.".to_string())?;
        rec.phase = Phase::CloseRequested { token, reason };
        Ok(CloseTicket { label: label.to_string(), token, reason })
    }

    /// Konfirmasi tutup (fase dua): hanya token yang cocok; jendela dilepas dari registri.
    pub fn confirm_close(&mut self, label: &str, token: u32) -> Result<WindowRecord, String> {
        match self.windows.get(label).map(|r| r.phase.clone()) {
            None => Err("Jendela tidak dikenal.".into()),
            Some(Phase::Open) => Err("Tidak ada permintaan tutup yang menunggu konfirmasi.".into()),
            Some(Phase::CloseRequested { token: t, .. }) if t != token => {
                Err("Token tutup tidak cocok (permintaan lama sudah diganti).".into())
            }
            Some(Phase::CloseRequested { .. }) => Ok(self.windows.remove(label).expect("sudah diperiksa ada")),
        }
    }

    /// Batalkan permintaan tutup; jendela kembali terbuka.
    pub fn cancel_close(&mut self, label: &str, token: u32) -> Result<WindowRecord, String> {
        let rec = self
            .windows
            .get_mut(label)
            .ok_or_else(|| "Jendela tidak dikenal.".to_string())?;
        match &rec.phase {
            Phase::Open => Err("Tidak ada permintaan tutup untuk dibatalkan.".into()),
            Phase::CloseRequested { token: t, .. } if *t != token => {
                Err("Token tutup tidak cocok (permintaan lama sudah diganti).".into())
            }
            Phase::CloseRequested { .. } => {
                rec.phase = Phase::Open;
                Ok(rec.clone())
            }
        }
    }

    /// Tutup paksa tanpa handshake; hanya untuk pembersihan setelah isi jendela hilang.
    pub fn force_close(&mut self, label: &str) -> Result<WindowRecord, String> {
        self.windows
            .remove(label)
            .ok_or_else(|| "Jendela tidak dikenal.".to_string())
    }

    /// Bersihkan seluruh jendela satu proyek (dipakai saat proyek ditutup).
    pub fn close_project(&mut self, project_id: &str) -> Vec<WindowRecord> {
        let labels: Vec<String> = self
            .windows
            .values()
            .filter(|w| w.key.project_id == project_id)
            .map(|w| w.label.clone())
            .collect();
        labels.iter().filter_map(|l| self.windows.remove(l)).collect()
    }

    /// Perbarui monitor/batas jendela; ditolak saat jendela sedang menutup.
    pub fn set_monitor(
        &mut self,
        label: &str,
        monitor_id: Option<String>,
        bounds: Option<Bounds>,
    ) -> Result<WindowRecord, String> {
        let rec = self
            .windows
            .get_mut(label)
            .ok_or_else(|| "Jendela tidak dikenal.".to_string())?;
        if matches!(rec.phase, Phase::CloseRequested { .. }) {
            return Err("Jendela sedang menutup; posisi tidak diubah.".into());
        }
        rec.monitor_id = monitor_id;
        rec.bounds = bounds;
        Ok(rec.clone())
    }
}

// ---------- Izin minimal ----------

/// Perintah host O15 yang diperiksa terhadap pemanggil dan kepemilikan jendela.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostOp {
    Open,
    Focus,
    Detach,
    RequestClose,
    ConfirmClose,
    CancelClose,
    ForceClose,
    CloseProject,
    List,
    Monitors,
}

impl HostOp {
    pub fn as_str(self) -> &'static str {
        match self {
            HostOp::Open => "open",
            HostOp::Focus => "focus",
            HostOp::Detach => "detach",
            HostOp::RequestClose => "request-close",
            HostOp::ConfirmClose => "confirm-close",
            HostOp::CancelClose => "cancel-close",
            HostOp::ForceClose => "force-close",
            HostOp::CloseProject => "close-project",
            HostOp::List => "list",
            HostOp::Monitors => "monitors",
        }
    }
}

/// Matriks izin minimal: jendela utama mengatur semua; jendela anak hanya boleh
/// mengonfirmasi/membatalkan tutup dirinya sendiri. Jendela proyek lain selalu ditolak.
pub fn authorize(
    op: HostOp,
    caller_label: &str,
    record: Option<&WindowRecord>,
    project_id: &str,
) -> Result<(), String> {
    if caller_label.is_empty() {
        return Err("Label jendela pemanggil kosong.".into());
    }
    if let Some(rec) = record {
        if rec.key.project_id != project_id {
            return Err("Jendela bukan milik proyek ini.".into());
        }
    } else if !matches!(op, HostOp::Open | HostOp::CloseProject | HostOp::List | HostOp::Monitors) {
        return Err("Jendela tidak dikenal.".into());
    }
    match op {
        HostOp::Open
        | HostOp::Focus
        | HostOp::Detach
        | HostOp::ForceClose
        | HostOp::CloseProject
        | HostOp::List => {
            if caller_label != MAIN_LABEL {
                return Err("Perintah ini hanya boleh dari jendela utama.".into());
            }
        }
        HostOp::RequestClose | HostOp::ConfirmClose | HostOp::CancelClose => {
            let target = record.map(|r| r.label.as_str()).unwrap_or("");
            if caller_label != MAIN_LABEL && caller_label != target {
                return Err("Hanya jendela utama atau jendela target yang boleh menutup.".into());
            }
        }
        HostOp::Monitors => {}
    }
    Ok(())
}

// ---------- Judul dan query jendela anak ----------

/// Judul aman: tanpa karakter kontrol, dipotong, dan selalu ada isi.
pub fn sanitize_title(raw: Option<&str>, kind: WindowKind, target_id: &str) -> String {
    let cleaned: String = raw.unwrap_or("").chars().filter(|c| !c.is_control()).collect();
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        let short: String = target_id.chars().take(48).collect();
        let prefix = match kind {
            WindowKind::Sheet => "RAB",
            WindowKind::Panel => "Panel",
        };
        return format!("{prefix} • {short}");
    }
    trimmed.chars().take(MAX_TITLE_LEN).collect()
}

/// Persen-encode ketat untuk nilai query (RFC 3986 unreserved dipertahankan).
pub fn percent_encode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for b in raw.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

fn hex_value(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Dekode persen dengan validasi ketat (bukan UTF-8 valid = galat).
pub fn percent_decode(raw: &str) -> Result<String, String> {
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err("Urutan persen tidak lengkap.".into());
            }
            let hi = hex_value(bytes[i + 1]).ok_or("Digit hex persen tidak valid.")?;
            let lo = hex_value(bytes[i + 2]).ok_or("Digit hex persen tidak valid.")?;
            out.push(hi * 16 + lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "Nilai query bukan UTF-8 yang valid.".into())
}

/// Query yang dibawa jendela anak: `o15=<jenis>&project=<id>&target=<id>`.
pub fn window_query(key: &WindowKey) -> String {
    format!(
        "{QUERY_MARKER}={}&project={}&target={}",
        key.kind.as_str(),
        percent_encode(&key.project_id),
        percent_encode(&key.target_id)
    )
}

/// Baca query jendela anak. `Ok(None)` = bukan jendela O15 (jendela utama biasa).
pub fn parse_window_query(raw: &str) -> Result<Option<WindowKey>, String> {
    let raw = raw.trim().trim_start_matches('?');
    if raw.is_empty() {
        return Ok(None);
    }
    let mut marker: Option<&str> = None;
    let mut project: Option<&str> = None;
    let mut target: Option<&str> = None;
    for part in raw.split('&') {
        if part.is_empty() {
            continue;
        }
        let (k, v) = part.split_once('=').ok_or_else(|| format!("Bagian query '{part}' tanpa '='."))?;
        match k {
            QUERY_MARKER => {
                if marker.replace(v).is_some() {
                    return Err("Parameter o15 ganda.".into());
                }
            }
            "project" => {
                if project.replace(v).is_some() {
                    return Err("Parameter project ganda.".into());
                }
            }
            "target" => {
                if target.replace(v).is_some() {
                    return Err("Parameter target ganda.".into());
                }
            }
            _ => {}
        }
    }
    match (marker, project, target) {
        // Tanpa penanda O15 tetapi membawa parameter jendela = query rusak, bukan
        // jendela utama biasa. Sama ketatnya dengan pembaca frontend (windowO15.ts).
        (None, Some(_), _) | (None, _, Some(_)) => {
            Err("Query jendela O15 tidak lengkap (butuh o15, project, target).".into())
        }
        (None, None, None) => Ok(None),
        (Some(kind), Some(p), Some(t)) => {
            let kind = WindowKind::parse(kind)?;
            let project = percent_decode(p)?;
            let target = percent_decode(t)?;
            Ok(Some(WindowKey::new(&project, kind, &target)?))
        }
        _ => Err("Query jendela O15 tidak lengkap (butuh o15, project, target).".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(name: &str, x: i32, y: i32, w: u32, h: u32, scale: f64, primary: bool) -> RawMonitor {
        RawMonitor {
            name: Some(name.into()),
            x,
            y,
            width: w,
            height: h,
            work_x: x,
            work_y: y,
            work_width: w,
            work_height: h,
            scale_factor: scale,
            primary,
        }
    }

    fn key(project: &str, kind: WindowKind, target: &str) -> WindowKey {
        WindowKey::new(project, kind, target).unwrap()
    }

    fn open(reg: &mut WindowRegistry, project: &str, target: &str) -> WindowRecord {
        match reg
            .open(key(project, WindowKind::Sheet, target), None, None)
            .unwrap()
        {
            OpenOutcome::Created(r) => r,
            OpenOutcome::Reused(r) => r,
        }
    }

    // ----- identitas & label -----

    #[test]
    fn ident_ditolak_kosong_spasi_tepi_kontrol_panjang() {
        assert!(validate_ident("Id", "abc", MAX_ID_LEN).is_ok());
        assert!(validate_ident("Id", "", MAX_ID_LEN).is_err());
        assert!(validate_ident("Id", " abc", MAX_ID_LEN).is_err());
        assert!(validate_ident("Id", "abc ", MAX_ID_LEN).is_err());
        assert!(validate_ident("Id", "a\0b", MAX_ID_LEN).is_err());
        assert!(validate_ident("Id", &"x".repeat(MAX_ID_LEN + 1), MAX_ID_LEN).is_err());
        assert!(validate_ident("Id", &"x".repeat(MAX_ID_LEN), MAX_ID_LEN).is_ok());
    }

    #[test]
    fn kind_parse_ketat() {
        assert_eq!(WindowKind::parse("sheet").unwrap(), WindowKind::Sheet);
        assert_eq!(WindowKind::parse("panel").unwrap(), WindowKind::Panel);
        assert!(WindowKind::parse("Sheet").is_err());
        assert!(WindowKind::parse("").is_err());
    }

    #[test]
    fn label_deterministik_aman_dan_beda_per_kunci() {
        let a = key("P-1", WindowKind::Sheet, "MN-R1");
        let b = key("P-1", WindowKind::Sheet, "MN-R1");
        let c = key("P-1", WindowKind::Sheet, "MN-R2");
        let d = key("P-2", WindowKind::Sheet, "MN-R1");
        assert_eq!(a.label(), b.label());
        assert_ne!(a.label(), c.label());
        assert_ne!(a.label(), d.label());
        assert!(a.label().starts_with("o15-sheet-"));
        assert!(a.label().chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'));
        let p = key("P-1", WindowKind::Panel, "doc.rab");
        assert!(p.label().starts_with("o15-panel-"));
    }

    #[test]
    fn key_menolak_id_tidak_valid() {
        assert!(WindowKey::new("", WindowKind::Sheet, "x").is_err());
        assert!(WindowKey::new("p", WindowKind::Sheet, " x").is_err());
    }

    // ----- registri -----

    #[test]
    fn buka_idempoten_dan_reuse_jendela_sama() {
        let mut reg = WindowRegistry::new();
        let r1 = open(&mut reg, "P-1", "S-1");
        let r2 = open(&mut reg, "P-1", "S-1");
        assert_eq!(r1.label, r2.label);
        assert_eq!(reg.len(), 1);
    }

    #[test]
    fn batas_per_proyek_dan_total_dihormati() {
        let mut reg = WindowRegistry::new();
        for i in 0..MAX_WINDOWS_PER_PROJECT {
            open(&mut reg, "P-1", &format!("S-{i}"));
        }
        let err = reg
            .open(key("P-1", WindowKind::Sheet, "S-bonus"), None, None)
            .unwrap_err();
        assert!(err.contains("Batas"), "{err}");
        // Proyek lain masih boleh membuka.
        open(&mut reg, "P-2", "S-1");
        // Isi sampai batas total.
        for p in 2..=4 {
            for i in 0..MAX_WINDOWS_PER_PROJECT {
                let project = format!("P-{p}");
                let target = format!("S-{i}");
                if reg
                    .open(key(&project, WindowKind::Sheet, &target), None, None)
                    .is_err()
                {
                    break;
                }
            }
        }
        assert_eq!(reg.len(), MAX_WINDOWS_TOTAL);
        let err = reg
            .open(key("P-9", WindowKind::Panel, "doc.rab"), None, None)
            .unwrap_err();
        assert!(err.contains("Batas"), "{err}");
    }

    #[test]
    fn isolasi_proyek_pada_require() {
        let mut reg = WindowRegistry::new();
        let r = open(&mut reg, "P-1", "S-1");
        assert!(reg.require(&r.label, "P-1").is_ok());
        let err = reg.require(&r.label, "P-2").unwrap_err();
        assert!(err.contains("bukan milik proyek"), "{err}");
        assert!(reg.require("o15-sheet-tidakada", "P-1").is_err());
        assert_eq!(reg.by_project("P-1").len(), 1);
        assert!(reg.by_project("P-2").is_empty());
    }

    #[test]
    fn tutup_dua_fase_token_dan_idempoten() {
        let mut reg = WindowRegistry::new();
        let r = open(&mut reg, "P-1", "S-1");
        let t1 = reg.request_close(&r.label, CloseReason::Close).unwrap();
        assert_eq!(t1.token, 1);
        // Permintaan ulang alasan sama mengembalikan token yang sama.
        let t1b = reg.request_close(&r.label, CloseReason::Close).unwrap();
        assert_eq!(t1, t1b);
        // Alasan berbeda ditolak selama permintaan berjalan.
        assert!(reg.request_close(&r.label, CloseReason::Return).is_err());
        // Token salah tidak boleh menutup.
        assert!(reg.confirm_close(&r.label, t1.token + 1).is_err());
        assert_eq!(reg.len(), 1);
        let rec = reg.confirm_close(&r.label, t1.token).unwrap();
        assert!(matches!(rec.phase, Phase::CloseRequested { .. }));
        assert!(reg.is_empty());
        // Konfirmasi ulang tidak berhasil.
        assert!(reg.confirm_close(&r.label, t1.token).is_err());
    }

    #[test]
    fn batal_tutup_mengembalikan_jendela_dan_token_baru() {
        let mut reg = WindowRegistry::new();
        let r = open(&mut reg, "P-1", "S-1");
        let t1 = reg.request_close(&r.label, CloseReason::Return).unwrap();
        reg.cancel_close(&r.label, t1.token).unwrap();
        assert!(matches!(reg.get(&r.label).unwrap().phase, Phase::Open));
        // Konfirmasi token lama setelah batal harus gagal.
        assert!(reg.confirm_close(&r.label, t1.token).is_err());
        let t2 = reg.request_close(&r.label, CloseReason::Close).unwrap();
        assert_ne!(t1.token, t2.token);
    }

    #[test]
    fn tutup_paksa_dan_tutup_proyek() {
        let mut reg = WindowRegistry::new();
        let a = open(&mut reg, "P-1", "S-1");
        let b = open(&mut reg, "P-1", "S-2");
        open(&mut reg, "P-2", "S-1");
        reg.request_close(&b.label, CloseReason::Close).unwrap();
        assert!(reg.force_close(&a.label).is_ok());
        assert!(reg.force_close(&a.label).is_err());
        let removed = reg.close_project("P-1");
        assert_eq!(removed.len(), 1); // b masih menunggu konfirmasi
        assert_eq!(removed[0].label, b.label);
        assert_eq!(reg.len(), 1);
        assert!(reg.close_project("P-2").len() == 1);
        assert!(reg.close_project("P-2").is_empty());
    }

    #[test]
    fn set_monitor_ditolak_saat_menutup() {
        let mut reg = WindowRegistry::new();
        let r = open(&mut reg, "P-1", "S-1");
        let b = Bounds { x: 10, y: 20, width: 800, height: 600 };
        let rec = reg.set_monitor(&r.label, Some("layar-1".into()), Some(b)).unwrap();
        assert_eq!(rec.monitor_id.as_deref(), Some("layar-1"));
        assert_eq!(rec.bounds, Some(b));
        reg.request_close(&r.label, CloseReason::Close).unwrap();
        assert!(reg.set_monitor(&r.label, None, None).is_err());
    }

    // ----- monitor & DPI -----

    #[test]
    fn skala_dijinakkan() {
        assert_eq!(sanitize_scale(1.5), 1.5);
        assert_eq!(sanitize_scale(f64::NAN), 1.0);
        assert_eq!(sanitize_scale(f64::INFINITY), 1.0);
        assert_eq!(sanitize_scale(0.0), 1.0);
        assert_eq!(sanitize_scale(-2.0), 1.0);
        assert_eq!(sanitize_scale(0.1), MIN_SCALE);
        assert_eq!(sanitize_scale(100.0), MAX_SCALE);
    }

    #[test]
    fn normalisasi_monitor_id_unik_primary_tunggal_dan_kerja_valid() {
        let list = normalize_monitors(vec![
            RawMonitor { work_width: 0, work_height: 0, ..raw("Utama", 0, 0, 1920, 1080, 1.25, true) },
            raw("Utama", 1920, 0, 1280, 1024, 1.0, true),
            raw("", 5000, 0, 0, 0, 1.0, false),
            RawMonitor { work_x: -500, work_y: -500, ..raw("Kedua", 1920, -200, 1600, 900, 1.5, false) },
        ]);
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].id, "Utama");
        assert_eq!(list[1].id, "Utama-2");
        assert_eq!(list[1].name.as_deref(), Some("Utama"));
        assert_eq!(list[2].id, "Kedua");
        assert_eq!(list.iter().filter(|m| m.primary).count(), 1);
        assert!(list[0].primary);
        assert_eq!(list[0].work_width, 1920);
        assert_eq!(list[2].work_x, 1920);
        assert_eq!(list[2].work_width, 1600);
    }

    #[test]
    fn primary_fallback_ke_monitor_yang_memuat_titik_nol() {
        let list = normalize_monitors(vec![
            raw("Kanan", 1920, 0, 1280, 1024, 1.0, false),
            raw("Kiri", -1280, 0, 1280, 1024, 1.0, false),
        ]);
        assert_eq!(list.iter().position(|m| m.primary), Some(0));
        let list2 = normalize_monitors(vec![
            raw("Kanan", 1200, 0, 800, 600, 1.0, false),
            raw("Kiri", 0, 0, 1200, 900, 1.0, false),
        ]);
        assert_eq!(list2.iter().position(|m| m.primary), Some(1));
    }

    #[test]
    fn pilih_monitor_eksplisit_atau_primary() {
        let list = normalize_monitors(vec![
            raw("A", 0, 0, 1920, 1080, 1.0, true),
            raw("B", 1920, 0, 1280, 1024, 1.0, false),
        ]);
        assert_eq!(pick_monitor(&list, Some("B")).unwrap().id, "B");
        assert_eq!(pick_monitor(&list, None).unwrap().id, "A");
        assert!(pick_monitor(&list, Some("Z")).is_err());
        assert!(pick_monitor(&[], None).is_err());
    }

    #[test]
    fn rebind_monitor_saat_monitor_hilang() {
        let list = normalize_monitors(vec![raw("A", 0, 0, 1920, 1080, 1.0, true)]);
        assert_eq!(rebind_monitor(&list, Some("A")).as_deref(), Some("A"));
        assert_eq!(rebind_monitor(&list, Some("Hilang")).as_deref(), Some("A"));
        assert_eq!(rebind_monitor(&[], Some("A")), None);
    }

    #[test]
    fn tempat_jendela_tengah_dan_di_dalam_area_kerja() {
        let mon = normalize_monitors(vec![RawMonitor {
            work_width: 1920,
            work_height: 1040,
            ..raw("A", 0, 0, 1920, 1080, 1.0, true)
        }])
        .remove(0);
        let b = place_window(&mon, 960.0, 720.0, None);
        assert_eq!(b, Bounds { x: 480, y: 160, width: 960, height: 720 });
        // Di monitor kedua bertingkat.
        let mon2 = normalize_monitors(vec![
            raw("A", 0, 0, 1920, 1080, 1.0, true),
            RawMonitor { work_x: 1920, work_y: 100, work_width: 1280, work_height: 920, ..raw("B", 1920, 0, 1280, 1024, 1.0, false) },
        ])
        .remove(1);
        let b2 = place_window(&mon2, 800.0, 600.0, None);
        assert_eq!(b2.x, 1920 + 240);
        assert_eq!(b2.y, 100 + 160);
    }

    #[test]
    fn tempat_jendela_menghormati_dpi_dan_membatasi_ke_area_kerja() {
        let mon = normalize_monitors(vec![raw("HiDPI", 0, 0, 1920, 1080, 1.5, true)]).remove(0);
        let b = place_window(&mon, 1200.0, 800.0, None);
        assert_eq!(b.width, 1800);
        assert_eq!(b.height, 1080); // 1200 > area kerja -> dijepit tinggi penuh
        assert_eq!(b.x, 60);
        assert_eq!(b.y, 0);
        // Skala gila dijepit, bukan membengkak.
        let mon2 = normalize_monitors(vec![raw("Gila", 0, 0, 1000, 800, 100.0, true)]).remove(0);
        assert_eq!(mon2.scale_factor, MAX_SCALE);
        let b2 = place_window(&mon2, 960.0, 720.0, None);
        assert!(b2.width <= 1000 && b2.height <= 800);
    }

    #[test]
    fn tempat_jendela_mempertahankan_posisi_lama_yang_terlihat() {
        let mon = normalize_monitors(vec![raw("A", 0, 0, 1920, 1080, 1.0, true)]).remove(0);
        let remembered = Some(Bounds { x: 100, y: 80, width: 800, height: 600 });
        let b = place_window(&mon, 960.0, 720.0, remembered);
        assert_eq!((b.x, b.y), (100, 80));
        // Posisi di luar layar -> ditengahkan kembali.
        let off = Some(Bounds { x: 5000, y: 4000, width: 800, height: 600 });
        let c = place_window(&mon, 960.0, 720.0, off);
        assert_eq!((c.x, c.y), (480, 180));
        // Sebagian terlihat -> posisi dijepit ke dalam area kerja.
        let edge = Some(Bounds { x: -300, y: -50, width: 800, height: 600 });
        let d = place_window(&mon, 960.0, 720.0, edge);
        assert!(d.x >= 0 && d.y >= 0);
    }

    #[test]
    fn monitor_untuk_batas_jendela() {
        let list = normalize_monitors(vec![
            raw("A", 0, 0, 1920, 1080, 1.0, true),
            raw("B", 1920, 0, 1280, 1024, 1.0, false),
        ]);
        assert_eq!(monitor_for_bounds(&list, Bounds { x: 100, y: 100, width: 400, height: 300 }).as_deref(), Some("A"));
        assert_eq!(monitor_for_bounds(&list, Bounds { x: 2000, y: 100, width: 400, height: 300 }).as_deref(), Some("B"));
        // Seluruhnya di luar -> primary.
        assert_eq!(monitor_for_bounds(&list, Bounds { x: 9000, y: 9000, width: 10, height: 10 }).as_deref(), Some("A"));
        assert_eq!(monitor_for_bounds(&[], Bounds { x: 0, y: 0, width: 1, height: 1 }), None);
    }

    #[test]
    fn konversi_logis_fisik_bolak_balik() {
        assert_eq!(logical_to_physical(960.0, 1.5), 1440);
        assert_eq!(logical_to_physical(100.0, 1.0), 100);
        assert_eq!(logical_to_physical(f64::NAN, 1.0), 0);
        assert!((physical_to_logical(1440, 1.5) - 960.0).abs() < f64::EPSILON);
        assert!((physical_to_logical(100, 0.0) - 100.0).abs() < f64::EPSILON); // skala 0 -> 1
    }

    // ----- izin -----

    #[test]
    fn izin_minimal_per_operasi() {
        let mut reg = WindowRegistry::new();
        let rec = open(&mut reg, "P-1", "S-1");
        // Open hanya dari main.
        assert!(authorize(HostOp::Open, MAIN_LABEL, None, "P-1").is_ok());
        assert!(authorize(HostOp::Open, &rec.label, None, "P-1").is_err());
        // Fokus/detach hanya dari main.
        assert!(authorize(HostOp::Focus, MAIN_LABEL, Some(&rec), "P-1").is_ok());
        assert!(authorize(HostOp::Focus, &rec.label, Some(&rec), "P-1").is_err());
        // Tutup boleh dari main atau jendela target sendiri.
        assert!(authorize(HostOp::RequestClose, MAIN_LABEL, Some(&rec), "P-1").is_ok());
        assert!(authorize(HostOp::RequestClose, &rec.label, Some(&rec), "P-1").is_ok());
        assert!(authorize(HostOp::RequestClose, "o15-sheet-lain", Some(&rec), "P-1").is_err());
        // Proyek lain selalu ditolak, termasuk dari main.
        assert!(authorize(HostOp::RequestClose, MAIN_LABEL, Some(&rec), "P-2").is_err());
        // Monitor boleh dibaca jendela mana pun; daftar/teardown hanya main.
        assert!(authorize(HostOp::Monitors, &rec.label, None, "").is_ok());
        assert!(authorize(HostOp::List, &rec.label, None, "P-1").is_err());
        assert!(authorize(HostOp::List, MAIN_LABEL, None, "P-1").is_ok());
        assert!(authorize(HostOp::CloseProject, MAIN_LABEL, None, "P-1").is_ok());
        // Operasi berjendela tanpa record ditolak.
        assert!(authorize(HostOp::Focus, MAIN_LABEL, None, "P-1").is_err());
    }

    // ----- judul & query -----

    #[test]
    fn judul_aman_dan_selalu_berisi() {
        assert_eq!(sanitize_title(None, WindowKind::Sheet, "MN-R1"), "RAB • MN-R1");
        assert_eq!(sanitize_title(Some("  "), WindowKind::Panel, "doc.rab"), "Panel • doc.rab");
        assert_eq!(sanitize_title(Some("RAB\nGedung\tA"), WindowKind::Sheet, "x"), "RABGedungA");
        let long = "x".repeat(MAX_TITLE_LEN + 50);
        assert_eq!(sanitize_title(Some(&long), WindowKind::Sheet, "x").chars().count(), MAX_TITLE_LEN);
    }

    #[test]
    fn persen_encode_decode_ketat() {
        let sample = "RAB Gedung & 50% = \"A/B\" • ünïcode";
        let enc = percent_encode(sample);
        assert!(!enc.contains(' '));
        assert!(!enc.contains('&'));
        assert!(!enc.contains('='));
        assert!(!enc.contains('%') || enc.matches('%').count() >= 2);
        assert_eq!(percent_decode(&enc).unwrap(), sample);
        assert!(percent_decode("%").is_err());
        assert!(percent_decode("%2").is_err());
        assert!(percent_decode("%ZZ").is_err());
        assert!(percent_decode("%FF").is_err()); // bukan UTF-8 valid
        assert_eq!(percent_decode("polos").unwrap(), "polos");
    }

    #[test]
    fn query_jendela_anak_roundtrip() {
        let k = key("P-1 & khusus", WindowKind::Panel, "panel:rab/harga • ü");
        let q = window_query(&k);
        assert!(q.starts_with("o15=panel&project="));
        assert_eq!(parse_window_query(&q).unwrap(), Some(k.clone()));
        assert_eq!(parse_window_query(&format!("?{q}")).unwrap(), Some(k.clone()));
        // Parameter asing diabaikan; urutan bebas.
        let acak = format!("target={}&x=1&o15={}&project={}", percent_encode("panel:rab/harga • ü"), "panel", percent_encode("P-1 & khusus"));
        assert_eq!(parse_window_query(&acak).unwrap(), Some(k));
    }

    #[test]
    fn query_bukan_o15_atau_tidak_lengkap() {
        assert_eq!(parse_window_query("").unwrap(), None);
        assert_eq!(parse_window_query("?x=1&y=2").unwrap(), None);
        assert!(parse_window_query("o15=sheet&project=p").is_err());
        assert!(parse_window_query("o15=sheet&project=p&target=t&o15=panel").is_err());
        assert!(parse_window_query("o15=sheet&project=p&project=q&target=t").is_err());
        assert!(parse_window_query("o15=bukan&project=p&target=t").is_err());
        assert!(parse_window_query("o15=sheet&project=p&target=t&rusak").is_err());
    }
}
