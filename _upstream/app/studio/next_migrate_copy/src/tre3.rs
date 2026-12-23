//! Leg `.tre3` nyata L97 (N4 Batas B): migrasi Next JSON -> berkas `.tre3`
//! memakai `tr_estimator::engine::save(.., new=true)` kanonis (salinan W).
//!
//! Jaminan: sumber tidak pernah ditulis (SHA-256 sebelum/sesudah), berkas
//! tujuan ditulis atomik — engine save ke temp di folder sama, diverifikasi
//! baca-balik, baru diterbitkan via hardlink `create_new`-semantik. Kill /
//! disk-penuh di tengah jalan meninggalkan paling jauh temp yatim
//! (`.l97tmp-*`, dibersihkan percobaan berikut), tidak pernah tujuan parsial.
//! Bidang tak terpetakan dicatat eksplisit pada loss-report (skema L03).

use crate::{read_source_bounded, sha256_hex};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tr_estimator::{Analysis, Component, Detail, Item, Project, Resource};

#[derive(Debug)]
pub struct Tre3Outcome {
    pub dest_path: String,
    pub source_sha256: String,
    pub source_sha256_after: String,
    pub source_unchanged: bool,
    pub dest_sha256: String,
    pub revision: u64,
    pub loss_report: Value,
    pub equivalence: Value,
}

/// Titik suntik kegagalan untuk harness pemulihan (lot L97). Pemakai produksi
/// wajib memakai `SaveFaults::default()` (null semua).
#[derive(Clone, Default, Debug)]
pub struct SaveFaults {
    /// Bila terisi, mengabaikan ruang bebas OS dan memakai nilai ini (byte)
    /// pada pra-periksa disk-penuh.
    pub min_free_override: Option<u64>,
    /// Bila terisi, temp dipotong ke ukuran ini sesudah `engine::save`
    /// (simulasi tulis parsial) sebelum gerbang verifikasi temp.
    pub truncate_temp_to: Option<u64>,
    /// Bila true, berhenti seolah ter-kill sesudah temp terverifikasi,
    /// sebelum penerbitan ke tujuan akhir.
    pub crash_before_publish: bool,
}

const VALID_VOL_KINDS: [&str; 9] = ["n", "p", "pl", "plt", "trap", "keliling", "sisi2", "balok3", "faktor"];
const MONEY_TOL: f64 = 0.01;
const TEMP_PREFIX: &str = ".l97tmp-";

#[derive(Clone)]
struct ExpectedItem {
    id: String,
    unit: String,
    qty: f64,
    hsp: f64,
    nonppn: bool,
}

struct Built {
    project: Project,
    expected: Vec<ExpectedItem>,
    expected_total: f64,
    losses: Vec<Value>,
    warnings: Vec<Value>,
    blocking: bool,
    fields_checked: usize,
}

fn num(v: Option<&Value>) -> f64 {
    v.and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(0.0)
}
fn sstr<'a>(v: Option<&'a Value>) -> &'a str {
    v.and_then(Value::as_str).unwrap_or("")
}
fn contains_word(s: &str, word: &str) -> bool {
    s.match_indices(word).any(|(i, _)| {
        let sebelum = s[..i].chars().last();
        let sesudah = s[i + word.len()..].chars().next();
        let batas = |c: Option<char>| c.is_none_or(|x| !(x.is_alphanumeric() || x == '_'));
        batas(sebelum) && batas(sesudah)
    })
}
/// Token persis `[NONPPN]` pada sumber (port `Project::has_nonppn` R17).
fn has_nonppn(s: &str) -> bool {
    s.match_indices("[NONPPN]").any(|(i, _)| {
        let sebelum = s[..i].chars().last();
        let sesudah = s[i + "[NONPPN]".len()..].chars().next();
        let batas = |c: Option<char>| c.is_none_or(|x| !(x.is_alphanumeric() || x == '_'));
        batas(sebelum) && batas(sesudah)
    })
}

/// Port `volRowValue` Next (`domain/volume.ts`): nilai hilang = 0.
fn vol_value(row: &Value) -> f64 {
    let n = num(row.get("n"));
    let p = num(row.get("p"));
    let l = num(row.get("l"));
    let l2 = num(row.get("l2"));
    let t = num(row.get("t"));
    let k = num(row.get("k"));
    match sstr(row.get("kind")) {
        "n" => n,
        "p" => n * p,
        "pl" => n * p * l,
        "plt" => n * p * l * t,
        "trap" => n * p * ((l + l2) / 2.0) * t,
        "keliling" => n * 2.0 * (l + t) * p,
        "sisi2" => n * 2.0 * t * p,
        "balok3" => n * (l + 2.0 * t) * p,
        "faktor" => n * p * l * t * k,
        _ => 0.0,
    }
}

fn warn(warnings: &mut Vec<Value>, code: &str, path: &str, item: Option<&str>, msg: String) {
    let id = format!("WARN-{}", warnings.len() + 1);
    warnings.push(json!({"id": id, "code": code, "fieldPath": path,
                          "itemId": item, "message": msg}));
}

fn loss(losses: &mut Vec<Value>, path: &str, code: &str, impact: &str,
        reason: String, affected: &[String]) {
    let id = format!("LOSS-{}", losses.len() + 1);
    losses.push(json!({
        "id": id, "fieldPath": path, "origin": "next", "reasonCode": code,
        "reason": reason, "affectedItemIds": affected,
        "affectedCount": affected.len(),
        "preservedAsText": code == "ROUNDTRIP_FORMULA_LOST",
        "equivalenceImpact": impact
    }));
}

fn clamp_pct(v: f64, warnings: &mut Vec<Value>, path: &str, label: &str) -> f64 {
    let c = v.clamp(0.0, 100.0);
    if c != v {
        warn(warnings, "VALUE_CLAMPED_OR_CORRECTED", path, None,
             format!("{label} {v} di-clamp ke {c} (paritas impor Next)."));
    }
    c
}

fn map_kind(kind: &str) -> String {
    match kind {
        "upah" => "Upah".into(),
        "bahan" => "Bahan".into(),
        "alat" => "Alat".into(),
        other => other.to_string(),
    }
}

fn build_project(value: &Value, source_sha: &str) -> Result<Built, String> {
    // Berkas proyek .trnext.json resmi TS adalah amplop {schema, project:{...}};
    // buka `project` bila ada, selain itu perlakukan root sebagai proyek polos.
    let root_obj = value.as_object();
    let Some(obj) = value
        .get("project")
        .and_then(Value::as_object)
        .or_else(|| root_obj)
    else {
        return Err("Sumber harus objek JSON proyek.".into());
    };
    let mut losses: Vec<Value> = Vec::new();
    let mut warnings: Vec<Value> = Vec::new();
    let mut blocking = false;

    // ---- prescan bidang tak terpetakan (sebelum decode apa pun) ----
    if obj.contains_key("commercial") {
        blocking = true;
        loss(&mut losses, "commercial", "OUT_OF_SCOPE_N6", "blocking",
            "Register komersial (opname/aktual/termin) wilayah N6; tak ada padanan .tre3 pada leg ini.".into(), &[]);
    }
    if obj.contains_key("schedule") {
        blocking = true;
        loss(&mut losses, "schedule", "OUT_OF_SCOPE_N6", "blocking",
            "Dependensi CPM penuh wilayah N6; tak dipetakan ke Baseline pada leg ini.".into(), &[]);
    }
    if obj.contains_key("bim") {
        loss(&mut losses, "bim", "GEOMETRY_NOT_STORED", "numeric-claim-excluded",
            "Geometri/snapshot BIM tidak disimpan; baris vol src=bim terbawa sebagai nilai+teks asal pada details.".into(), &[]);
    }
    if obj.contains_key("bbs") {
        loss(&mut losses, "bbs", "NO_COUNTERPART", "numeric-claim-excluded",
            "BBS belum terbukti muat utuh pada padanan .tre3 leg ini.".into(), &[]);
    }
    if obj.contains_key("notes") {
        loss(&mut losses, "notes", "NO_COUNTERPART", "numeric-claim-excluded",
            "Catatan per item Next tak punya padanan .tre3 yang terbukti pada leg ini.".into(), &[]);
    }
    for key in ["sched", "prog"] {
        if obj.contains_key(key) {
            loss(&mut losses, key, "NO_COUNTERPART", "warning-only",
                format!("{key} Next tak dipetakan ke Baseline/weekly pada leg ini.").to_string(), &[]);
        }
    }
    if obj.contains_key("act") {
        loss(&mut losses, "act", "NO_COUNTERPART", "numeric-claim-excluded",
            "Biaya aktual legacy tak dipetakan pada leg ini.".into(), &[]);
    }
    let envelope: Vec<&str> = ["app", "exportedAt", "generator", "note"].into_iter()
        .filter(|k| obj.contains_key(*k) || root_obj.is_some_and(|r| r.contains_key(*k))).collect();
    if !envelope.is_empty() {
        loss(&mut losses, "(envelope)", "IMPORT_DROPPED_FIELD", "none",
            format!("Metadata amplop ekspor hilang pada impor .tre3 resmi: {}.", envelope.join(", ")), &[]);
    }
    if obj.contains_key("id") || obj.contains_key("projectId") {
        warn(&mut warnings, "ID_REGENERATED", "id", None,
            "Id proyek Next tidak diteruskan; berkas .tre3 memakai identitas berkas/revisi sendiri.".into());
    }

    let info = obj.get("info").and_then(Value::as_object);
    let info_get = |k: &str| info.and_then(|m| m.get(k));
    let dropped_info: Vec<&str> = ["tahun", "durasi", "minggu", "luas", "lantai", "acuan", "sumberHarga"]
        .into_iter().filter(|k| info_get(k).is_some_and(|v| !v.is_null())).collect();
    if !dropped_info.is_empty() {
        loss(&mut losses, "info", "IMPORT_DROPPED_FIELD", "none",
            format!("Sub-bidang info tanpa padanan .tre3 pada leg ini: {}.", dropped_info.join(", ")), &[]);
    }
    if info_get("priceBookId").is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty()))
        || info_get("price_book_id").is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty())) {
        warn(&mut warnings, "PRICE_BOOK_FACTOR_EXTERNAL", "info.priceBookId", None,
            "Faktor buku harga berada di luar berkas; harga dipetakan TANPA faktor buku pada leg ini.".into());
    }
    if let Some(snap) = obj.get("snapshotProyek") {
        warn(&mut warnings, "SNAPSHOT_FROZEN_PRICE_APPLIED", "snapshotProyek", None,
            "Harga efektif beku snapshot diterapkan ke resources; metadata pin (dataset/versi/hash) hilang.".into());
        loss(&mut losses, "snapshotProyek", "NO_COUNTERPART", "numeric-claim-excluded",
            format!("Metadata pin snapshot tak disimpan pada leg ini (_aset={}).", snap.as_object().map(|m| m.len()).unwrap_or(0)), &[]);
    }

    // ---- tarif proyek ----
    let overhead = clamp_pct(num(info_get("overhead")), &mut warnings, "info.overhead", "Overhead");
    let profit = clamp_pct(num(info_get("profit")), &mut warnings, "info.profit", "Profit");
    let tax = clamp_pct(num(info_get("ppn").or_else(|| info_get("tax"))), &mut warnings, "info.ppn", "PPN");
    let rounding_raw = num(info_get("rounding"));
    let rounding = if rounding_raw < 0.0 { 0.0 } else { rounding_raw };
    let round_down = info_get("roundDown").and_then(Value::as_bool).unwrap_or(false);

    // ---- resources efektif (priceOv > snapshot > dasar) ----
    let price_ov: HashMap<String, f64> = obj.get("priceOv").and_then(Value::as_object)
        .map(|m| m.iter().filter_map(|(k, v)| v.as_f64().filter(|x| x.is_finite()).map(|x| (k.clone(), x))).collect())
        .unwrap_or_default();
    if !price_ov.is_empty() {
        warn(&mut warnings, "PRICE_OV_PROVENANCE", "priceOv", None,
            "Override harga proyek diterapkan ke harga efektif resources; asal-usul override hilang.".into());
    }
    let snap_map: HashMap<String, f64> = obj.get("snapshotProyek")
        .and_then(|s| s.get("hargaEfektif")).and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|e| {
            let id = e.get("resourceId").and_then(Value::as_str)?;
            let h = e.get("hargaEfektif").and_then(Value::as_f64)?;
            Some((id.to_string(), h))
        }).collect())
        .unwrap_or_default();

    let mut resources: Vec<Resource> = Vec::new();
    let mut res_price: HashMap<String, f64> = HashMap::new();
    if let Some(arr) = obj.get("customResources").and_then(Value::as_array) {
        for r in arr {
            let id_raw = sstr(r.get("id"));
            let id = if id_raw.is_empty() { sstr(r.get("code")) } else { id_raw }.to_string();
            if id.is_empty() { continue; }
            let base = num(r.get("price"));
            let eff = price_ov.get(&id).copied().or_else(|| snap_map.get(&id).copied()).unwrap_or(base);
            res_price.entry(id.clone()).or_insert(eff);
            resources.push(Resource {
                code: id,
                name: sstr(r.get("name")).into(),
                unit: sstr(r.get("unit")).into(),
                kind: map_kind(sstr(r.get("kind"))),
                price: eff,
                source: sstr(r.get("source")).into(),
            });
        }
    }

    // ---- analyses ----
    let mut analyses: Vec<Analysis> = Vec::new();
    let mut ana_index: HashMap<String, usize> = HashMap::new();
    if obj.contains_key("customAhsp") {
        warn(&mut warnings, "DIVISOR_MADE_EXPLICIT", "customAhsp", None,
            "Komponen Next tanpa divisor dinyatakan eksplisit divisor=1 pada konversi.".into());
    }
    if let Some(arr) = obj.get("customAhsp").and_then(Value::as_array) {
        for a in arr {
            let code = sstr(a.get("code")).to_string();
            if code.is_empty() { continue; }
            let mut comps: Vec<Component> = Vec::new();
            if let Some(cs) = a.get("comps").and_then(Value::as_array) {
                for c in cs {
                    if let Some(pair) = c.as_array() {
                        if let (Some(cid), Some(coef)) = (pair.first().and_then(Value::as_str), pair.get(1).and_then(Value::as_f64)) {
                            // Komponen 3-elemen [kode, koef, divisor] dihormati apa adanya
                            // (seperti snapshotAnalysis TS); tanpa divisor sah = 1.
                            let divisor = pair.get(2).and_then(Value::as_f64)
                                .filter(|d| *d > 0.0 && d.is_finite()).unwrap_or(1.0);
                            comps.push(Component { code: cid.to_string(), coef, divisor });
                        }
                    } else if let Some(cid) = c.get("code").and_then(Value::as_str) {
                        let coef = c.get("coef").and_then(Value::as_f64).unwrap_or(0.0);
                        let divisor = c.get("divisor").and_then(Value::as_f64)
                            .filter(|d| *d > 0.0 && d.is_finite()).unwrap_or(1.0);
                        comps.push(Component { code: cid.to_string(), coef, divisor });
                    }
                }
            }
            ana_index.entry(code.clone()).or_insert(analyses.len());
            analyses.push(Analysis {
                code,
                name: sstr(a.get("name")).into(),
                unit: sstr(a.get("unit")).into(),
                group: String::new(),
                round_components: a.get("roundComponents").and_then(Value::as_bool).unwrap_or(false),
                components: comps,
                overhead: num(a.get("overhead")),
                source: String::new(),
            });
        }
    }
    let analysis_rate = |a_overhead: f64| -> f64 {
        if overhead > 0.0 || profit > 0.0 { 0.0 } else { a_overhead }
    };
    let expected_hsp_ahsp = |a: &Analysis| -> f64 {
        let sum: f64 = a.components.iter().map(|c| {
            let price = res_price.get(&c.code).copied().unwrap_or(0.0);
            let div = if c.divisor > 0.0 { c.divisor } else { 1.0 };
            let v = c.coef * price / div;
            if a.round_components { (v * 100.0).round() / 100.0 } else { v }
        }).sum();
        sum * (1.0 + analysis_rate(a.overhead) / 100.0)
    };

    // ---- items ----
    let items_src = obj.get("items").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut items: Vec<Item> = Vec::new();
    let mut expected: Vec<ExpectedItem> = Vec::new();
    let mut group_stack: Vec<(i64, String)> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut group_ids: Vec<String> = Vec::new();
    let mut vol_valid_ids: Vec<String> = Vec::new();
    let mut vol_invalid_ids: Vec<String> = Vec::new();
    let mut ahsp_missing_ids: Vec<String> = Vec::new();
    let mut el_ids: Vec<String> = Vec::new();
    let mut measure_ids: Vec<String> = Vec::new();

    for (idx, it) in items_src.iter().enumerate() {
        let mut id = sstr(it.get("id")).to_string();
        if id.is_empty() {
            id = format!("item-{}", idx + 1);
            warn(&mut warnings, "ID_REGENERATED", "items[].id", None,
                format!("Item tanpa id diberi id sementara {id}."));
        }
        if !seen_ids.insert(id.clone()) {
            let mut n = 2u32;
            while seen_ids.contains(&format!("{id}#{n}")) { n += 1; }
            let renamed = format!("{id}#{n}");
            warn(&mut warnings, "ID_DUPLICATE_RENAMED", "items[].id", Some(&id),
                format!("Id ganda {id} diganti {renamed}."));
            id = renamed;
            seen_ids.insert(id.clone());
        }
        let level_raw = it.get("level").and_then(Value::as_i64).unwrap_or(1);
        let level = level_raw.clamp(0, 9);
        if level != level_raw {
            warn(&mut warnings, "VALUE_CLAMPED_OR_CORRECTED", "items[].level", Some(&id),
                format!("Level {level_raw} item {id} di-clamp ke {level}."));
        }
        group_stack.retain(|(lvl, _)| *lvl < level);
        let name = sstr(it.get("name")).to_string();
        if sstr(it.get("type")) == "group" {
            group_ids.push(id.clone());
            group_stack.push((level, name));
            continue;
        }
        let parent_group = group_stack.last().map(|(_, n)| n.clone());
        let unit = sstr(it.get("unit")).to_string();
        let loc = {
            let a = sstr(it.get("loc"));
            if !a.is_empty() { a } else { sstr(it.get("location")) }
        }.to_string();
        let cat = {
            let a = sstr(it.get("cat"));
            if !a.is_empty() { a } else { sstr(it.get("category")) }
        }.to_string();
        let group_field = match &parent_group {
            Some(g) => {
                if !cat.is_empty() && *g != cat {
                    warn(&mut warnings, "CAT_GROUP_CONFLICT", "items[].cat", Some(&id),
                        format!("Item {id}: cat '{cat}' digabung di bawah group induk '{g}'."));
                }
                g.clone()
            }
            None => cat.clone(),
        };

        // source + relokasi NONPPN (K2) + expr sebagai teks.
        let source0 = {
            let a = sstr(it.get("source"));
            if !a.is_empty() { a.to_string() } else { sstr(it.get("priceSource")).to_string() }
        };
        let mut source = source0.clone();
        if contains_word(&name, "NONPPN") && !has_nonppn(&source0) {
            source = if source.is_empty() { "[NONPPN]".into() } else { format!("{source} [NONPPN]") };
            warn(&mut warnings, "TOKEN_NONPPN_RELOCATED", "items[].name", Some(&id),
                "[NONPPN] pada source padanan R17 (K2) menggantikan token pada uraian.".into());
        }
        let price_expr = sstr(it.get("priceExpr"));
        if !price_expr.is_empty() {
            source.push_str(&format!(" priceExpr={price_expr}"));
            warn(&mut warnings, "EXPR_STORED_AS_TEXT", "items[].priceExpr", Some(&id),
                "Rumus harga disimpan sebagai teks pada source; nilai presisi adalah price.".into());
        }
        let qty_expr = sstr(it.get("qtyExpr"));
        if !qty_expr.is_empty() {
            source.push_str(&format!(" qtyExpr={qty_expr}"));
            warn(&mut warnings, "EXPR_STORED_AS_TEXT", "items[].qtyExpr", Some(&id),
                "Rumus volume disimpan sebagai teks pada source.".into());
        }
        let nonppn = has_nonppn(&source);

        // volume: vol valid -> details; selain itu qty -> override (K5).
        let vol_arr: Vec<Value> = it.get("vol").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut details: Vec<Detail> = Vec::new();
        for row in &vol_arr {
            let kind = sstr(row.get("kind"));
            if VALID_VOL_KINDS.contains(&kind) {
                if !vol_valid_ids.contains(&id) { vol_valid_ids.push(id.clone()); }
                let note = format!(
                    "vol kind={kind} ket={} n={} p={} l={} l2={} t={} k={} src={}",
                    sstr(row.get("ket")), num(row.get("n")), num(row.get("p")), num(row.get("l")),
                    num(row.get("l2")), num(row.get("t")), num(row.get("k")), sstr(row.get("src")));
                details.push(Detail { qty: vol_value(row), location: String::new(), note });
            } else if !vol_invalid_ids.contains(&id) {
                vol_invalid_ids.push(id.clone());
            }
        }
        let (override_qty, reason, qty_expected) = if !details.is_empty() {
            if it.get("qty").and_then(Value::as_f64).is_some() {
                warn(&mut warnings, "MEANING_CHANGED_K5", "items[].qty", Some(&id),
                    format!("Item {id} mengirim qty bersama vol; qty diabaikan (K5), volume dari rincian vol."));
            }
            (None, String::new(), details.iter().map(|d| d.qty).sum::<f64>())
        } else {
            match it.get("qty").and_then(Value::as_f64) {
                Some(q) => {
                    let reason = if !qty_expr.is_empty() {
                        format!("qtyExpr asal: {qty_expr}")
                    } else if !vol_arr.is_empty() {
                        "vol tak sah dibuang; qty dipakai".to_string()
                    } else { String::new() };
                    (Some(q), reason, q)
                }
                None => (None, String::new(), 0.0),
            }
        };

        // harga: AHSP tertanam menang; tak tertanam -> harga langsung dijaga.
        let ahsp_code = {
            let a = sstr(it.get("ahsp"));
            if !a.is_empty() { a.to_string() } else { sstr(it.get("analysis")).to_string() }
        };
        let direct_price = num(it.get("price"));
        let (analysis_field, hsp_expected) = if !ahsp_code.is_empty() {
            match ana_index.get(&ahsp_code) {
                Some(&ai) => (ahsp_code.clone(), expected_hsp_ahsp(&analyses[ai])),
                None => {
                    ahsp_missing_ids.push(id.clone());
                    (String::new(), direct_price)
                }
            }
        } else {
            (String::new(), direct_price)
        };

        if it.get("el").is_some() { el_ids.push(id.clone()); }
        else if it.get("measure").is_some() { measure_ids.push(id.clone()); }

        items.push(Item {
            id: id.clone(),
            code: sstr(it.get("code")).into(),
            name,
            unit: unit.clone(),
            group: group_field,
            location: loc,
            analysis: analysis_field,
            price: direct_price,
            source,
            details,
            readings: Vec::new(),
            override_qty,
            reason,
            weekly: Vec::new(),
            predecessor: String::new(),
            rap: 0.0,
            rules: Vec::new(),
            bars: Vec::new(),
        });
        expected.push(ExpectedItem { id, unit, qty: qty_expected, hsp: hsp_expected, nonppn });
    }

    if !group_ids.is_empty() {
        loss(&mut losses, "items[].type/group", "GROUP_STRUCTURE_NOT_STORED", "warning-only",
            "Baris group Next tak menjadi Item .tre3; nama group induk terdekat terbawa pada Item.group anak.".into(),
            &group_ids);
    }
    if !vol_valid_ids.is_empty() {
        loss(&mut losses, "items[].vol[].kind", "ROUNDTRIP_FORMULA_LOST", "warning-only",
            "Jenis rumus volume menjadi nilai + teks asal pada details.note; rumus per jenis tidak pulih sebagai rumus.".into(),
            &vol_valid_ids);
    }
    if !vol_invalid_ids.is_empty() {
        loss(&mut losses, "items[].vol[].kind", "IMPORT_DROPPED_FIELD", "numeric-claim-excluded",
            "Baris vol ber-kind tak sah dibuang; qty item dipakai bila ada (paritas impor Next).".into(),
            &vol_invalid_ids);
    }
    if !ahsp_missing_ids.is_empty() {
        loss(&mut losses, "items[].ahsp", "ANALYSIS_NOT_EMBEDDED", "warning-only",
            "Kode AHSP tak tertanam (customAhsp) pada berkas; harga langsung item dipertahankan, kode analisa hilang.".into(),
            &ahsp_missing_ids);
    }
    if !el_ids.is_empty() {
        loss(&mut losses, "items[].el", "BIM_FILTER_NOT_STORED", "numeric-claim-excluded",
            "Filter elemen BIM (el) tak disimpan; kuantitas vol yang ada tetap terbawa.".into(),
            &el_ids);
    }
    if !measure_ids.is_empty() {
        loss(&mut losses, "items[].measure", "IMPORT_DROPPED_FIELD", "numeric-claim-excluded",
            "measure tanpa el hilang pada impor resmi Next dan tak disimpan pada leg ini.".into(),
            &measure_ids);
    }

    // ---- total harapan (rumus R17 atas data sumber) ----
    let direct: f64 = expected.iter().map(|e| e.qty * e.hsp).sum();
    let ppn_excluded: f64 = expected.iter().filter(|e| e.nonppn).map(|e| e.qty * e.hsp).sum();
    let subtotal = direct * (1.0 + (overhead + profit) / 100.0);
    let tax_base = subtotal - ppn_excluded;
    let total_before = subtotal + tax_base * tax / 100.0;
    let expected_total = if rounding > 0.0 {
        (if round_down { (total_before / rounding).floor() } else { (total_before / rounding).round() }) * rounding
    } else { total_before };

    let exported_at = sstr(obj.get("exportedAt"));
    let date = if exported_at.len() >= 10 { exported_at[..10].to_string() } else { String::new() };
    let mut pname = sstr(info_get("name")).to_string();
    if pname.is_empty() { pname = "Proyek Impor".into(); }

    let project = Project {
        name: pname,
        address: sstr(info_get("lokasi")).into(),
        owner: sstr(info_get("pemilik")).into(),
        date,
        reviewer: "Migrasi N4 L97".into(),
        notes: format!("Migrasi next->tre3 L97 dari Next JSON sha256={source_sha}; generator baru sesi ini; smkk=0."),
        items,
        resources,
        analyses,
        overhead,
        profit,
        tax,
        smkk: 0.0,
        rounding,
        round_down,
        ..Default::default()
    };
    let fields_checked = obj.len() + items_src.len();
    Ok(Built { project, expected, expected_total, losses, warnings, blocking, fields_checked })
}

fn equivalence_json(expected: &[ExpectedItem], expected_total: f64, back: &Project) -> Value {
    let mut rows: Vec<Value> = Vec::new();
    let mut all_ok = true;
    for e in expected {
        match back.items.iter().find(|i| i.id == e.id) {
            None => {
                all_ok = false;
                rows.push(json!({"id": e.id, "ok": false, "diffs": ["id hilang di .tre3"]}));
            }
            Some(it) => {
                let qty_b = it.qty();
                let hsp_b = back.hsp(it);
                let amt_e = e.qty * e.hsp;
                let amt_b = qty_b * hsp_b;
                let mut diffs: Vec<String> = Vec::new();
                if it.unit != e.unit { diffs.push(format!("unit '{}' != '{}'", it.unit, e.unit)); }
                if (qty_b - e.qty).abs() > 1e-6 { diffs.push(format!("volume {qty_b} != {}", e.qty)); }
                if (hsp_b - e.hsp).abs() > MONEY_TOL { diffs.push(format!("harga {hsp_b} != {}", e.hsp)); }
                if (amt_b - amt_e).abs() > MONEY_TOL { diffs.push(format!("jumlah {amt_b} != {amt_e}")); }
                let ok = diffs.is_empty();
                if !ok { all_ok = false; }
                rows.push(json!({
                    "id": e.id, "ok": ok, "diffs": diffs,
                    "unitSumber": e.unit, "unitTre3": it.unit,
                    "qtySumber": e.qty, "qtyTre3": qty_b,
                    "priceSumber": e.hsp, "priceTre3": hsp_b,
                    "amountSumber": amt_e, "amountTre3": amt_b
                }));
            }
        }
    }
    if back.items.len() != expected.len() {
        all_ok = false;
    }
    let total_b = back.total();
    let total_diff = total_b - expected_total;
    let total_ok = total_diff.abs() <= MONEY_TOL;
    if !total_ok { all_ok = false; }
    json!({
        "status": if all_ok { "SETARA" } else { "TIDAK_SETARA" },
        "toleransiRp": MONEY_TOL,
        "items": rows,
        "itemCountSumber": expected.len(),
        "itemCountTre3": back.items.len(),
        "totalHarapan": expected_total,
        "totalTre3": total_b,
        "totalDiff": total_diff,
        "totalOk": total_ok
    })
}

/// Baca `.tre3` dengan engine kanonis sesudah pemulihan jurnal panas.
/// Temuan harness L97 run-1 (trial 019/043): kill di tengah transaksi
/// meninggalkan berkas `-journal`; `engine::read` read-only lalu gagal
/// ("hot journal ... requires write access") padahal data terkonfirmasi
/// utuh. Membuka koneksi read-write sebentar memicu rollback jurnal oleh
/// SQLite (bukan save bisnis), sesudahnya baca kanonis berjalan normal.
/// Berkas hilang ditolak sebelum membuka apa pun (buka RW akan membuat
/// berkas kosong baru); kegagalan pemulihan diabaikan dan galat baca
/// kanonis yang diteruskan.
pub fn engine_read_recovered(path: &Path) -> Result<Project, String> {
    if !path.exists() {
        return Err(format!("Berkas .tre3 tidak ada: {}", path.display()));
    }
    if let Ok(conn) = rusqlite::Connection::open(path) {
        let _ = conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0));
        drop(conn);
    }
    tr_estimator::engine::read(path, None)
        .map_err(|e| format!("Gagal membaca .tre3 dengan engine kanonis: {e:#}"))
}

pub fn verify_equivalence(source: &Path, dest: &Path) -> Result<Value, String> {
    let bytes = std::fs::read(source).map_err(|e| format!("Gagal membaca sumber: {e}"))?;
    let sha = sha256_hex(&bytes);
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Sumber bukan JSON valid: {e}"))?;
    let built = build_project(&value, &sha)?;
    let back = engine_read_recovered(dest)?;
    Ok(equivalence_json(&built.expected, built.expected_total, &back))
}

#[cfg(windows)]
fn free_bytes(dir: &Path) -> u64 {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "C" {
        fn GetDiskFreeSpaceW(root_path_name: *const u16, sectors_per_cluster: *mut u32,
                             bytes_per_sector: *mut u32, free_clusters: *mut u32,
                             total_clusters: *mut u32) -> i32;
    }
    let root: Vec<u16> = dir.as_os_str().encode_wide().chain([0]).collect();
    let (mut spc, mut bps, mut free_clusters, mut total) = (0u32, 0u32, 0u32, 0u32);
    let ok = unsafe { GetDiskFreeSpaceW(root.as_ptr(), &mut spc, &mut bps, &mut free_clusters, &mut total) };
    if ok != 0 && bps > 0 && spc > 0 {
        (free_clusters as u64) * (spc as u64) * (bps as u64)
    } else { u64::MAX }
}
#[cfg(not(windows))]
fn free_bytes(_dir: &Path) -> u64 { u64::MAX }

fn cleanup_stale_temps(parent: &Path) {
    if let Ok(rd) = std::fs::read_dir(parent) {
        for e in rd.flatten() {
            if e.file_name().to_string_lossy().starts_with(TEMP_PREFIX) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Simpan `.tre3` BARU secara atomik: engine save ke temp -> verifikasi
/// baca-balik temp -> hardlink terbit ke tujuan. Mengembalikan (revisi, sha256 tujuan).
fn save_new_atomic(project: &mut Project, dest: &Path, faults: &SaveFaults,
                   expected_total: f64) -> Result<(u64, String), String> {
    if dest.exists() {
        return Err(format!("Tujuan sudah ada, tidak ditimpa: {}", dest.display()));
    }
    let parent: PathBuf = dest.parent()
        .map(|p| if p.as_os_str().is_empty() { PathBuf::from(".") } else { p.to_path_buf() })
        .unwrap_or_else(|| PathBuf::from("."));
    std::fs::create_dir_all(&parent)
        .map_err(|e| format!("Gagal membuat folder tujuan: {e}"))?;
    cleanup_stale_temps(&parent);

    let est_body = serde_json::to_string(&*project).map(|s| s.len() as u64).unwrap_or(0);
    let required = est_body.saturating_mul(2).saturating_add(65_536);
    let free = faults.min_free_override.unwrap_or_else(|| free_bytes(&parent));
    if free < required {
        return Err(format!(
            "DISK_RISK: ruang bebas {free} byte < kebutuhan perkiraan {required} byte; tidak ada berkas dibuat."));
    }

    let n = TEMP_COUNTER.fetch_add(1, Ordering::SeqCst);
    let temp = parent.join(format!("{TEMP_PREFIX}{}-{}-{n}.tre3", std::process::id(), dest
        .file_stem().and_then(|s| s.to_str()).unwrap_or("tre3")));
    let cleanup_temp = |p: &Path| { let _ = std::fs::remove_file(p); };

    if let Err(e) = tr_estimator::engine::save(&temp, project, "Migrasi N4 L97 next-to-tre3", true) {
        cleanup_temp(&temp);
        return Err(format!("engine::save(new=true) ke temp gagal: {e:#}"));
    }
    if let Some(tn) = faults.truncate_temp_to {
        if let Ok(f) = std::fs::OpenOptions::new().write(true).open(&temp) {
            let _ = f.set_len(tn);
        }
    }
    // Gerbang verifikasi temp: temp korup/parsial tidak pernah terbit.
    let verified = match engine_read_recovered(&temp) {
        Ok(back) => back.revision == project.revision
            && back.items.len() == project.items.len()
            && (back.total() - expected_total).abs() <= MONEY_TOL,
        Err(_) => false,
    };
    if !verified {
        cleanup_temp(&temp);
        return Err("verifikasi temp .tre3 gagal; tujuan tidak diterbitkan".into());
    }
    if faults.crash_before_publish {
        // Simulasi kill: temp yatim ditinggalkan; percobaan berikut membersihkannya.
        return Err("CRASH_SIMULATED: berhenti sebelum penerbitan (suntik harness)".into());
    }
    if let Ok(f) = std::fs::File::open(&temp) { let _ = f.sync_all(); }
    match std::fs::hard_link(&temp, dest) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            cleanup_temp(&temp);
            return Err(format!("Tujuan sudah ada, tidak ditimpa: {}", dest.display()));
        }
        Err(e) => {
            cleanup_temp(&temp);
            return Err(format!("Penerbitan atomik gagal: {e}"));
        }
    }
    cleanup_temp(&temp);
    let dest_sha = sha256_hex(&std::fs::read(dest)
        .map_err(|e| format!("Gagal membaca tujuan terbit: {e}"))?);
    Ok((project.revision, dest_sha))
}

pub fn migrate_to_tre3(source: &Path, dest: &Path) -> Result<Tre3Outcome, String> {
    migrate_to_tre3_with_options(source, dest, &SaveFaults::default())
}

pub fn migrate_to_tre3_with_options(
    source: &Path,
    dest: &Path,
    faults: &SaveFaults,
) -> Result<Tre3Outcome, String> {
    if dest.exists() {
        return Err(format!("Tujuan sudah ada, tidak ditimpa: {}", dest.display()));
    }
    let bytes = read_source_bounded(source, "migrasi batal")?;
    let sha_before = sha256_hex(&bytes);
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Sumber bukan JSON valid, migrasi batal: {e}"))?;
    let mut built = build_project(&value, &sha_before)?;
    let expected_total = built.expected_total;
    let status = if built.blocking { "PARSIAL" } else { "LENGKAP" }.to_string();

    let (revision, dest_sha) = save_new_atomic(&mut built.project, dest, faults, expected_total)?;

    let back = engine_read_recovered(dest)?;
    let equivalence = equivalence_json(&built.expected, expected_total, &back);

    let after_bytes = std::fs::read(source).map_err(|e| format!("Gagal membaca ulang sumber: {e}"))?;
    let sha_after = sha256_hex(&after_bytes);
    let unchanged = sha_before == sha_after && after_bytes == bytes;

    let stem = source.file_stem().and_then(|s| s.to_str()).unwrap_or("proyek").to_string();
    let file_name = |p: &Path| p.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
    let schema_rev = value.get("schema").map(|v| v.to_string());
    let warning_count = built.warnings.len();
    let loss_count = built.losses.len();
    let mapped = built.fields_checked.saturating_sub(loss_count);
    let mut report = json!({
        "schemaVersion": 1,
        "reportId": format!("L97-{stem}-tre3"),
        "direction": "next-to-tre3",
        "source": {"kind": "next-json", "fileName": file_name(source), "sha256": sha_before,
                   "pathRole": "source-copy", "schemaOrRevision": schema_rev},
        "target": {"kind": "tre3", "fileName": file_name(dest), "sha256": dest_sha,
                   "pathRole": "target-new-file", "existedBefore": false,
                   "userVersion": 3, "revision": revision},
        "status": status,
        "lossReport": built.losses,
        "warnings": built.warnings,
        "summary": {"fieldsChecked": built.fields_checked, "mappedCount": mapped,
                    "lossCount": loss_count, "warningCount": warning_count},
        "equivalenceStatus": equivalence["status"],
        "rollback": {"triggered": false, "sourceSha256Before": sha_before,
                     "sourceSha256After": sha_after, "sourceUnchanged": unchanged,
                     "partialCopyDisposition": "tidak-ada"}
    });
    if built.blocking {
        report["partialReason"] = json!("Ada entri lossReport berdampak blocking; berkas .tre3 ditandai PARSIAL dan tidak diklaim setara penuh pada dimensi yang hilang.");
    }
    Ok(Tre3Outcome {
        dest_path: dest.to_string_lossy().to_string(),
        source_sha256: sha_before,
        source_sha256_after: sha_after,
        source_unchanged: unchanged,
        dest_sha256: dest_sha,
        revision,
        loss_report: report,
        equivalence,
    })
}
