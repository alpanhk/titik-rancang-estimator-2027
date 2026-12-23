//! O15 · host Tauri untuk jendela OS independen (sheet RAB dan panel).
//!
//! Lapisan tipis di atas [`crate::window_o15`] (inti murni) dan API jendela Tauri:
//! - membuat jendela WebView2 baru di luar jendela induk dengan label deterministik,
//! - mendaftar monitor/DPI, melepas jendela ke monitor lain, mengembalikan dan
//!   menutup dengan handshake dua fase yang tidak membuang edit diam-diam,
//! - mengisolasi jendela per proyek: setiap perintah wajib mencocokkan id proyek
//!   pemilik dan (lewat matriks izin) label jendela pemanggil,
//! - hanya perintah lokal sempit yang diekspos; tidak ada akses jaringan,
//!   tidak ada URL bebas, tidak ada label bebas dari frontend.
//!
//! Kontrak lengkap untuk A12: lihat `agen/4/api.md`.

use crate::window_o15 as core;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Dikirim ke jendela anak saat tutup diminta; anak wajib menyimpan dulu lalu
/// memanggil `window_o15_confirm_close`, atau `window_o15_cancel_close`.
pub const EVENT_CLOSE_REQUESTED: &str = "o15-close-requested";
/// Dikirim ke jendela utama setelah jendela anak benar-benar ditutup.
pub const EVENT_WINDOW_CLOSED: &str = "o15-window-closed";

/// Status bersama registri jendela O15. Satu registri per proses aplikasi.
#[derive(Default)]
pub struct O15State {
    registry: Mutex<core::WindowRegistry>,
}

impl O15State {
    fn lock(&self) -> std::sync::MutexGuard<'_, core::WindowRegistry> {
        // Registri tidak menyimpan data parsial saat panic; pulihkan isi apa adanya.
        self.registry.lock().unwrap_or_else(|poison| poison.into_inner())
    }
}

fn bounds_json(bounds: Option<core::Bounds>) -> Value {
    match bounds {
        Some(b) => json!({"x": b.x, "y": b.y, "width": b.width, "height": b.height}),
        None => Value::Null,
    }
}

fn monitor_json(m: &core::MonitorInfo) -> Value {
    json!({
        "id": m.id,
        "name": m.name,
        "x": m.x,
        "y": m.y,
        "width": m.width,
        "height": m.height,
        "workX": m.work_x,
        "workY": m.work_y,
        "workWidth": m.work_width,
        "workHeight": m.work_height,
        "scaleFactor": m.scale_factor,
        "primary": m.primary,
    })
}

fn record_json(r: &core::WindowRecord) -> Value {
    let (phase, token, reason) = match &r.phase {
        core::Phase::Open => ("open", Value::Null, Value::Null),
        core::Phase::CloseRequested { token, reason } => {
            ("close-requested", json!(token), json!(reason.as_str()))
        }
    };
    json!({
        "label": r.label.clone(),
        "projectId": r.key.project_id.clone(),
        "kind": r.key.kind.as_str(),
        "targetId": r.key.target_id.clone(),
        "monitorId": r.monitor_id.clone(),
        "bounds": bounds_json(r.bounds),
        "phase": phase,
        "token": token,
        "reason": reason,
    })
}

fn closed_json(r: &core::WindowRecord, reason: &str) -> Value {
    json!({
        "label": r.label.clone(),
        "projectId": r.key.project_id.clone(),
        "kind": r.key.kind.as_str(),
        "targetId": r.key.target_id.clone(),
        "reason": reason,
    })
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(core::MAIN_LABEL)
        .ok_or_else(|| "Jendela utama tidak ditemukan.".to_string())
}

/// Daftar monitor nyata dari sistem, dinormalisasi oleh inti murni.
fn monitors(app: &AppHandle) -> Result<Vec<core::MonitorInfo>, String> {
    let main = main_window(app)?;
    let primary = main
        .primary_monitor()
        .map_err(|e| format!("Gagal membaca monitor utama: {e}"))?;
    let list = main
        .available_monitors()
        .map_err(|e| format!("Gagal membaca daftar monitor: {e}"))?;
    let raw = list
        .iter()
        .map(|m| {
            let work = m.work_area();
            let is_primary = primary
                .as_ref()
                .is_some_and(|p| p.position() == m.position() && p.size() == m.size());
            core::RawMonitor {
                name: m.name().cloned(),
                x: m.position().x,
                y: m.position().y,
                width: m.size().width,
                height: m.size().height,
                work_x: work.position.x,
                work_y: work.position.y,
                work_width: work.size.width,
                work_height: work.size.height,
                scale_factor: m.scale_factor(),
                primary: is_primary,
            }
        })
        .collect();
    let out = core::normalize_monitors(raw);
    if out.is_empty() {
        return Err("Tidak ada monitor yang terbaca dari sistem.".into());
    }
    Ok(out)
}

fn read_bounds(win: &WebviewWindow) -> Option<core::Bounds> {
    let pos = win.outer_position().ok()?;
    let size = win.outer_size().ok()?;
    Some(core::Bounds { x: pos.x, y: pos.y, width: size.width, height: size.height })
}

/// Pasang penanganan event OS untuk satu jendela anak:
/// tombol tutup OS tidak langsung menghancurkan jendela; isi jendela diminta
/// menyimpan dulu (dua fase). Destroyed membersihkan sisa registri.
fn attach_events(app: &AppHandle, win: &WebviewWindow) {
    let app = app.clone();
    let label = win.label().to_string();
    win.on_window_event(move |event| match event {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            // Tanpa catatan registri (mis. destroy sebelumnya gagal) jangan kunci
            // jendela selamanya: biarkan OS menutupnya; Destroyed tetap membersihkan.
            let dikenal = {
                let state = app.state::<O15State>();
                let reg = state.lock();
                reg.get(&label).is_some()
            };
            if !dikenal {
                return;
            }
            api.prevent_close();
            let ticket = {
                let state = app.state::<O15State>();
                let mut reg = state.lock();
                match reg.request_close(&label, core::CloseReason::Close) {
                    Ok(t) => Some(t),
                    // Sudah ada permintaan tutup lain (mis. "return"): kirim ulang
                    // tiket yang sama agar jendela tidak menggantung tanpa jawaban.
                    Err(_) => reg.get(&label).and_then(|rec| match &rec.phase {
                        core::Phase::CloseRequested { token, reason } => Some(core::CloseTicket {
                            label: label.clone(),
                            token: *token,
                            reason: *reason,
                        }),
                        core::Phase::Open => None,
                    }),
                }
            };
            if let Some(t) = ticket {
                let token = t.token;
                let sent = app.emit_to(
                    label.as_str(),
                    EVENT_CLOSE_REQUESTED,
                    json!({"label": t.label, "token": t.token, "reason": t.reason.as_str()}),
                );
                if sent.is_err() {
                    // Anak tidak menerima permintaan: jangan biarkan jendela
                    // terkunci menunggu konfirmasi yang tidak mungkin datang.
                    let state = app.state::<O15State>();
                    let _ = state.lock().cancel_close(&label, token);
                }
            }
        }
        tauri::WindowEvent::Destroyed => {
            let state = app.state::<O15State>();
            // Jendela yang mati di luar handshake (crash/kill) tetap harus
            // dilaporkan ke jendela utama agar panel tidak tertinggal terlepas.
            let removed = {
                let mut reg = state.lock();
                reg.force_close(&label)
            };
            if let Ok(rec) = removed {
                let payload = closed_json(&rec, "destroyed");
                let _ = app.emit_to(core::MAIN_LABEL, EVENT_WINDOW_CLOSED, payload);
            }
        }
        _ => {}
    });
}

/// Daftar monitor beserta DPI dan area kerja; dapat dipanggil dari jendela mana pun.
#[tauri::command]
pub fn window_o15_monitors(app: AppHandle, caller: WebviewWindow) -> Result<Value, String> {
    core::authorize(core::HostOp::Monitors, caller.label(), None, "")?;
    let list = monitors(&app)?;
    let primary = list.iter().find(|m| m.primary).map(|m| m.id.clone());
    Ok(json!({
        "monitors": list.iter().map(monitor_json).collect::<Vec<_>>(),
        "primary": primary,
    }))
}

/// Buka (atau fokuskan ulang) jendela independen untuk satu sheet RAB / panel.
/// Hanya boleh dari jendela utama; target dan proyek divalidasi inti murni.
#[tauri::command]
pub fn window_o15_open(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    kind: String,
    target_id: String,
    title: Option<String>,
    monitor_id: Option<String>,
) -> Result<Value, String> {
    let kind = core::WindowKind::parse(&kind)?;
    let key = core::WindowKey::new(&project_id, kind, &target_id)?;
    core::authorize(core::HostOp::Open, caller.label(), None, &key.project_id)?;
    let list = monitors(&app)?;
    let mon = core::pick_monitor(&list, monitor_id.as_deref())?.clone();
    let outcome = state.lock().open(key.clone(), Some(mon.id.clone()), None)?;
    let record = match outcome {
        core::OpenOutcome::Reused(r) => {
            if let Some(w) = app.get_webview_window(&r.label) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            return Ok(json!({
                "label": r.label,
                "reused": true,
                "monitorId": r.monitor_id,
                "bounds": bounds_json(r.bounds),
            }));
        }
        core::OpenOutcome::Created(r) => r,
    };
    let scale = mon.scale_factor;
    let placed = core::place_window(&mon, core::DEFAULT_WINDOW_W, core::DEFAULT_WINDOW_H, None);
    let url = WebviewUrl::App(format!("index.html?{}", core::window_query(&key)).into());
    let built = WebviewWindowBuilder::new(&app, record.label.as_str(), url)
        .title(core::sanitize_title(title.as_deref(), kind, &key.target_id))
        .inner_size(placed.width as f64 / scale, placed.height as f64 / scale)
        .min_inner_size(core::MIN_WINDOW_W, core::MIN_WINDOW_H)
        .position(placed.x as f64 / scale, placed.y as f64 / scale)
        .resizable(true)
        .build();
    let win = match built {
        Ok(w) => w,
        Err(e) => {
            let _ = state.lock().force_close(&record.label);
            return Err(format!("Gagal membuat jendela independen: {e}"));
        }
    };
    attach_events(&app, &win);
    let actual = read_bounds(&win).or(Some(placed));
    let updated = state.lock().set_monitor(&record.label, Some(mon.id), actual);
    let rec = match updated {
        Ok(r) => r,
        Err(_) => record,
    };
    Ok(json!({
        "label": rec.label,
        "reused": false,
        "monitorId": rec.monitor_id,
        "bounds": bounds_json(rec.bounds),
    }))
}

/// Fokuskan jendela anak milik proyek (hanya dari jendela utama).
#[tauri::command]
pub fn window_o15_focus(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    label: String,
) -> Result<Value, String> {
    let rec = state.lock().require(&label, &project_id)?.clone();
    core::authorize(core::HostOp::Focus, caller.label(), Some(&rec), &project_id)?;
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| "Jendela tidak ditemukan di sistem.".to_string())?;
    let _ = win.unminimize();
    win.set_focus().map_err(|e| format!("Gagal memfokuskan jendela: {e}"))?;
    Ok(json!({"label": label}))
}

/// Lepas jendela ke monitor lain (atau pindahkan kembali ke monitor tertentu),
/// dengan penempatan yang selalu terlihat dan pembaruan registri.
#[tauri::command]
pub fn window_o15_detach(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    label: String,
    monitor_id: String,
) -> Result<Value, String> {
    let rec = state.lock().require(&label, &project_id)?.clone();
    core::authorize(core::HostOp::Detach, caller.label(), Some(&rec), &project_id)?;
    let list = monitors(&app)?;
    let mon = core::pick_monitor(&list, Some(&monitor_id))?.clone();
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| "Jendela tidak ditemukan di sistem.".to_string())?;
    let size = win
        .outer_size()
        .map_err(|e| format!("Gagal membaca ukuran jendela: {e}"))?;
    let placed = core::place_bounds(&mon, size.width, size.height, None);
    win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
        placed.x, placed.y,
    )))
    .map_err(|e| format!("Gagal memindahkan jendela: {e}"))?;
    win.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
        placed.width,
        placed.height,
    )))
    .map_err(|e| format!("Gagal mengubah ukuran jendela: {e}"))?;
    let actual = read_bounds(&win).or(Some(placed));
    let rec = state.lock().set_monitor(&label, Some(mon.id), actual)?;
    Ok(json!({
        "label": rec.label,
        "monitorId": rec.monitor_id,
        "bounds": bounds_json(rec.bounds),
    }))
}

/// Minta tutup fase satu: jendela anak diberi kesempatan menyimpan.
/// `reason` "close" (default) atau "return" (kembalikan panel ke induk).
#[tauri::command]
pub fn window_o15_request_close(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    label: String,
    reason: Option<String>,
) -> Result<Value, String> {
    let reason = match reason.as_deref() {
        None => core::CloseReason::Close,
        Some(r) => core::CloseReason::parse(r)?,
    };
    if reason == core::CloseReason::ProjectTeardown {
        return Err("Alasan project-teardown hanya lewat window_o15_close_project.".into());
    }
    let rec = state.lock().require(&label, &project_id)?.clone();
    core::authorize(core::HostOp::RequestClose, caller.label(), Some(&rec), &project_id)?;
    let ticket = state.lock().request_close(&label, reason)?;
    if let Err(e) = app.emit_to(
        label.as_str(),
        EVENT_CLOSE_REQUESTED,
        json!({"label": ticket.label, "token": ticket.token, "reason": ticket.reason.as_str()}),
    ) {
        // Event gagal terkirim: batalkan tiket agar jendela tidak terkunci
        // "menunggu konfirmasi" yang tidak pernah sampai ke isinya.
        let _ = state.lock().cancel_close(&label, ticket.token);
        return Err(format!("Gagal mengirim permintaan tutup ke jendela: {e}"));
    }
    Ok(json!({"label": ticket.label, "token": ticket.token, "reason": ticket.reason.as_str()}))
}

/// Konfirmasi tutup fase dua: token wajib cocok, lalu jendela OS dihancurkan.
#[tauri::command]
pub fn window_o15_confirm_close(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    label: String,
    token: u32,
) -> Result<Value, String> {
    let rec = state.lock().require(&label, &project_id)?.clone();
    core::authorize(core::HostOp::ConfirmClose, caller.label(), Some(&rec), &project_id)?;
    let closed = state.lock().confirm_close(&label, token)?;
    let reason = match &closed.phase {
        core::Phase::CloseRequested { reason, .. } => reason.as_str(),
        core::Phase::Open => "close",
    };
    if let Some(win) = app.get_webview_window(&label) {
        win.destroy()
            .map_err(|e| format!("Gagal menutup jendela: {e}"))?;
    }
    let payload = closed_json(&closed, reason);
    let _ = app.emit_to(core::MAIN_LABEL, EVENT_WINDOW_CLOSED, payload.clone());
    Ok(payload)
}

/// Batalkan permintaan tutup; isi jendela tetap hidup.
#[tauri::command]
pub fn window_o15_cancel_close(
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    label: String,
    token: u32,
) -> Result<Value, String> {
    let rec = state.lock().require(&label, &project_id)?.clone();
    core::authorize(core::HostOp::CancelClose, caller.label(), Some(&rec), &project_id)?;
    let rec = state.lock().cancel_close(&label, token)?;
    Ok(json!({"label": rec.label}))
}

/// Tutup paksa tanpa handshake (hanya jendela utama; dipakai bila isi jendela
/// macet). Bukan jalur normal: dapat kehilangan edit yang belum disimpan.
#[tauri::command]
pub fn window_o15_force_close(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
    label: String,
) -> Result<Value, String> {
    let rec = state.lock().require(&label, &project_id)?.clone();
    core::authorize(core::HostOp::ForceClose, caller.label(), Some(&rec), &project_id)?;
    let removed = state.lock().force_close(&label)?;
    if let Some(win) = app.get_webview_window(&label) {
        win.destroy()
            .map_err(|e| format!("Gagal menutup jendela: {e}"))?;
    }
    let payload = closed_json(&removed, "forced");
    let _ = app.emit_to(core::MAIN_LABEL, EVENT_WINDOW_CLOSED, payload.clone());
    Ok(payload)
}

/// Tutup seluruh jendela milik satu proyek (saat proyek ditutup/dipindah).
/// Hanya jendela utama; mengembalikan jumlah dan daftar yang ditutup.
#[tauri::command]
pub fn window_o15_close_project(
    app: AppHandle,
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
) -> Result<Value, String> {
    core::authorize(core::HostOp::CloseProject, caller.label(), None, &project_id)?;
    let removed = state.lock().close_project(&project_id);
    let mut payloads = Vec::with_capacity(removed.len());
    for rec in removed {
        if let Some(win) = app.get_webview_window(&rec.label) {
            let _ = win.destroy();
        }
        let payload = closed_json(&rec, core::CloseReason::ProjectTeardown.as_str());
        let _ = app.emit_to(core::MAIN_LABEL, EVENT_WINDOW_CLOSED, payload.clone());
        payloads.push(payload);
    }
    Ok(json!({"closed": payloads.len(), "windows": payloads}))
}

/// Daftar jendela O15 milik proyek (hanya dari jendela utama).
#[tauri::command]
pub fn window_o15_list(
    state: State<'_, O15State>,
    caller: WebviewWindow,
    project_id: String,
) -> Result<Value, String> {
    core::authorize(core::HostOp::List, caller.label(), None, &project_id)?;
    let reg = state.lock();
    Ok(Value::Array(reg.by_project(&project_id).into_iter().map(record_json).collect()))
}
