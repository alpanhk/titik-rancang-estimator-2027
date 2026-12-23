//! `next_compute` dasar L21 — mesin hitung DTO kontrak L02 (N3).
//!
//! Kontrak: `lots/L02/kontrak/N3-DTO.md` (§2 kirim, §3 terima, §4 batas
//! struktural), putusan K1-K8, dan harapan hitung `N3-T01-T09-harapan.md`.
//! Rumus inti (tarif eksklusif K1, token `[NONPPN]` K2, pembulatan K3,
//! divisor K4, sumber volume tunggal K5, harga tanpa analisa K6, urutan
//! lokal-dulu/pertama-menang K7, faktor tidak diterapkan ulang K8)
//! diporting dari salinan R17 `src/lib.rs` (PriceIndex/Project::total) yang
//! ikut tersalin sebagai referensi di `../r17-reference/`; rumus R17 asli
//! tidak diubah. Crate ini berdiri sendiri (serde saja) agar dapat diuji
//! tanpa membangun seluruh `tr_estimator`/Tauri — pengikatan ke perintah
//! Tauri desktop adalah pekerjaan integrasi lanjutan (lihat laporan L21).
//!
//! `path` mengikuti algoritme Next `compute.ts` (grup Romawi per induk;
//! grup bersarang dipisah `.`, item di bawah induk dipisah `·`) — diverifikasi
//! terhadap sumber aktual pada lanjutan L21. Nilai `readings` memakai
//! `Reading::value` R17 (`choice==2` → produk dimensi >0). Medan hitung selain
//! yang tercantum di DTO §6 diabaikan.

#![allow(dead_code)] // medan DTO tak terpakai hitung tetap wajib ada untuk validasi strict
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

const MAX_PAYLOAD: usize = 8_388_608;
const MAX_COLLECTION: usize = 60_000;
const MAX_ROWS_PER_ITEM: usize = 1_000;

fn err(code: &str, message: String) -> Value {
    json!({"ok": false, "schemaVersion": 1, "partialRowsReturned": false,
           "error": {"code": code, "message": message}})
}
fn issue(id: &str, sev: &str, code: &str, msg: String) -> Value {
    json!({"id": id, "sev": sev, "code": code, "msg": msg})
}
fn default_one() -> f64 { 1.0 }

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Request {
    #[serde(default)] schema_version: i64,
    #[serde(default)] project_id: String,
    #[serde(default)] info: Info,
    #[serde(default)] master: Master,
    #[serde(default)] local: Lib,
    #[serde(default)] price_ov: BTreeMap<String, f64>,
    #[serde(default)] project: ProjectIn,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Info {
    #[serde(default)] name: String,
    #[serde(default)] lokasi: String,
    #[serde(default)] tahun: f64,
    #[serde(default)] pemilik: String,
    #[serde(default)] sumber_harga: String,
    #[serde(default)] acuan: String,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Master {
    #[serde(default)] id: String,
    #[serde(default)] region: String,
    #[serde(default)] period: String,
    #[serde(default)] factor_metadata: f64,
    #[serde(default)] resources: Vec<ResourceIn>,
    #[serde(default)] analyses: Vec<AnalysisIn>,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Lib {
    #[serde(default)] resources: Vec<ResourceIn>,
    #[serde(default)] analyses: Vec<AnalysisIn>,
}
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ResourceIn {
    #[serde(default)] code: String,
    #[serde(default)] name: String,
    #[serde(default)] unit: String,
    #[serde(default)] kind: String,
    #[serde(default)] price: f64,
    #[serde(default)] source: String,
}
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AnalysisIn {
    #[serde(default)] code: String,
    #[serde(default)] name: String,
    #[serde(default)] unit: String,
    #[serde(default)] overhead: f64,
    #[serde(default)] round_components: bool,
    #[serde(default)] group: String,
    #[serde(default)] source: String,
    #[serde(default)] components: Vec<ComponentIn>,
}
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ComponentIn {
    #[serde(default)] code: String,
    #[serde(default)] coef: f64,
    #[serde(default = "default_one")] divisor: f64,
}
impl Default for ComponentIn {
    fn default() -> Self { Self { code: String::new(), coef: 0.0, divisor: 1.0 } }
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ProjectIn {
    #[serde(default)] name: String,
    #[serde(default)] address: String,
    #[serde(default)] owner: String,
    #[serde(default)] period: String,
    #[serde(default)] overhead: f64,
    #[serde(default)] profit: f64,
    #[serde(default)] tax: f64,
    #[serde(default)] rounding: f64,
    #[serde(default)] round_down: bool,
    #[serde(default)] smkk: f64,
    #[serde(default)] items: Vec<ItemIn>,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ItemIn {
    #[serde(default)] id: String,
    #[serde(default)] level: i64,
    #[serde(rename = "type", default)] item_type: String,
    #[serde(default)] code: String,
    #[serde(default)] name: String,
    #[serde(default)] unit: String,
    #[serde(default)] analysis: String,
    #[serde(default)] price: f64,
    #[serde(default)] price_source: String,
    #[serde(default)] source: String,
    #[serde(default)] location: String,
    #[serde(default)] category: String,
    #[serde(default)] details: Vec<DetailIn>,
    #[serde(default)] readings: Vec<ReadingIn>,
    #[serde(default)] override_qty: Option<f64>,
    #[serde(default)] reason: String,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DetailIn {
    #[serde(default)] qty: f64,
    #[serde(default)] note: String,
    #[serde(default)] location: String,
}
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReadingIn {
    #[serde(default)] key: String,
    #[serde(default)] uid: String,
    #[serde(default)] label: String,
    #[serde(default)] level: String,
    #[serde(default)] unit: String,
    #[serde(default)] qty: f64,
    #[serde(default)] source: String,
    #[serde(default)] stale: bool,
    #[serde(default)] choice: u8,
    #[serde(default)] dimensions: Option<Value>,
}

fn dangerous_key(v: &Value) -> bool {
    match v {
        Value::Object(m) => m.iter().any(|(k, val)| {
            matches!(k.as_str(), "__proto__" | "constructor" | "prototype") || dangerous_key(val)
        }),
        Value::Array(a) => a.iter().any(dangerous_key),
        _ => false,
    }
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
fn contains_word(s: &str, word: &str) -> bool {
    s.match_indices(word).any(|(i, _)| {
        let sebelum = s[..i].chars().last();
        let sesudah = s[i + word.len()..].chars().next();
        let batas = |c: Option<char>| c.is_none_or(|x| !(x.is_alphanumeric() || x == '_'));
        batas(sebelum) && batas(sesudah)
    })
}
/// Port `Reading::value`/`calculated` R17 (`measure.rs`): `choice==2` memakai
/// produk dimensi yang >0 (dimensi ≤0 disaring; tanpa dimensi jatuh ke `qty`),
/// pilihan lain memakai `qty` apa adanya.
fn reading_value(r: &ReadingIn) -> f64 {
    if r.choice == 2 {
        match &r.dimensions {
            Some(Value::Array(dims)) => dims.iter().filter_map(Value::as_f64)
                .filter(|v| *v > 0.0).product(),
            _ => r.qty,
        }
    } else {
        r.qty
    }
}
fn roman(mut n: usize) -> String {
    if n == 0 { return "0".into(); }
    let table = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),
                 (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")];
    let mut out = String::new();
    for (v, s) in table { while n >= v { out.push_str(s); n -= v; } }
    out
}

/// Entry point kontrak: JSON DTO §2 masuk, JSON respons §3 keluar.
pub fn next_compute(payload_json: &str) -> Value {
    // §4 langkah 1: batas ukuran byte UTF-8 sebelum parse.
    if payload_json.len() > MAX_PAYLOAD {
        return err("PAYLOAD_TOO_LARGE",
            format!("Payload {} byte melebihi batas {MAX_PAYLOAD} byte.", payload_json.len()));
    }
    let raw: Value = match serde_json::from_str(payload_json) {
        Ok(v) => v,
        Err(e) => return err("INVALID_REQUEST", format!("JSON tidak valid: {e}")),
    };
    let Some(obj) = raw.as_object() else {
        return err("INVALID_REQUEST", "Payload root harus berupa objek.".into());
    };
    // §4: kunci berbahaya dipindai pada objek mentah sebelum deserialisasi.
    if dangerous_key(&raw) {
        return err("DANGEROUS_KEY", "Payload memuat kunci terlarang (__proto__/constructor/prototype).".into());
    }
    match obj.get("schemaVersion").and_then(Value::as_i64) {
        Some(1) => {}
        _ => return err("UNSUPPORTED_SCHEMA", "schemaVersion wajib integer persis 1.".into()),
    }
    let req: Request = match serde_json::from_value(raw.clone()) {
        Ok(r) => r,
        Err(e) => {
            let m = e.to_string();
            let code = if m.contains("unknown field") { "INVALID_FIELD" } else { "INVALID_REQUEST" };
            return err(code, format!("Payload tidak sesuai DTO: {m}"));
        }
    };
    // §4: batas jumlah entri per koleksi.
    let p = &req.project;
    let collections: [(&str, usize); 5] = [
        ("items", p.items.len()),
        ("priceOv", req.price_ov.len()),
        ("master.resources", req.master.resources.len()),
        ("local.resources", req.local.resources.len()),
        ("master.analyses", req.master.analyses.len()),
    ];
    for (name, n) in collections {
        if n > MAX_COLLECTION {
            return err("TOO_MANY_ITEMS", format!("Koleksi {name} berisi {n} entri; batas {MAX_COLLECTION}."));
        }
    }
    if req.local.analyses.len() > MAX_COLLECTION {
        return err("TOO_MANY_ITEMS", format!("Koleksi local.analyses melebihi {MAX_COLLECTION}."));
    }
    for it in &p.items {
        if it.details.len() + it.readings.len() > MAX_ROWS_PER_ITEM {
            return err("TOO_MANY_ROWS_PER_ITEM",
                format!("Item {} melebihi {MAX_ROWS_PER_ITEM} baris rincian/bacaan.", it.id));
        }
    }
    let mut seen: HashSet<&str> = HashSet::new();
    for it in &p.items {
        if !seen.insert(it.id.as_str()) {
            return err("DUPLICATE_ID", format!("ID item ganda: {}", it.id));
        }
    }
    for a in req.local.analyses.iter().chain(req.master.analyses.iter()) {
        for c in &a.components {
            if c.divisor < 0.0 || !c.divisor.is_finite() {
                return err("INVALID_DIVISOR",
                    format!("Pembagi komponen {} pada analisa {} negatif/non-finite.", c.code, a.code));
            }
        }
    }
    if p.rounding < 0.0 || !p.rounding.is_finite() {
        return err("INVALID_ROUNDING", format!("Rounding negatif/non-finite: {}", p.rounding));
    }
    for it in &p.items {
        let has_rows = !it.details.is_empty() || !it.readings.is_empty();
        if it.override_qty.is_some() && has_rows {
            return err("VOLUME_SOURCE_CONFLICT",
                format!("Item {} mengirim overrideQty bersama rincian/bacaan.", it.id));
        }
        if it.override_qty.is_some() && it.reason.trim().is_empty() {
            return err("INVALID_OVERRIDE_REASON",
                format!("Item {} memakai overrideQty tanpa reason.", it.id));
        }
    }

    // §5 langkah 2-3: daftar efektif lokal dulu, override harga, kode ganda.
    let mut issues: Vec<Value> = Vec::new();
    let mut resources: Vec<ResourceIn> = req.local.resources.clone();
    resources.extend(req.master.resources.iter().cloned());
    let mut analyses: Vec<AnalysisIn> = req.local.analyses.clone();
    analyses.extend(req.master.analyses.iter().cloned());
    {
        let known: HashSet<String> = resources.iter().map(|r| r.code.clone()).collect();
        for (code, price) in &req.price_ov {
            if known.contains(code) {
                for r in resources.iter_mut().filter(|r| &r.code == code) { r.price = *price; }
            } else {
                issues.push(issue("", "warn", "override-unknown-resource",
                    format!("Override harga untuk kode tak dikenal diabaikan: {code}")));
            }
        }
        let dup = |codes: Vec<&str>, jenis: &str, issues: &mut Vec<Value>| {
            let mut seen2: HashSet<&str> = HashSet::new();
            let mut reported: HashSet<&str> = HashSet::new();
            for c in codes {
                if !seen2.insert(c) && reported.insert(c) {
                    issues.push(issue("", "warn", "duplicate-code",
                        format!("Kode {jenis} ganda {c}; entri pertama menang.")));
                }
            }
        };
        dup(resources.iter().map(|r| r.code.as_str()).collect(), "sumber daya", &mut issues);
        dup(analyses.iter().map(|a| a.code.as_str()).collect(), "analisa", &mut issues);
        for a in &analyses {
            if a.components.iter().any(|c| c.divisor == 0.0) {
                issues.push(issue("", "warn", "divisor-zero-treated-as-1",
                    format!("Analisa {} memakai divisor 0; dihitung sebagai 1.", a.code)));
            }
        }
    }
    let find_res = |code: &str| resources.iter().find(|r| r.code == code);
    let find_ana = |code: &str| analyses.iter().find(|a| a.code == code);
    let analysis_rate = |a: &AnalysisIn| -> f64 {
        if p.overhead > 0.0 || p.profit > 0.0 { 0.0 } else { a.overhead }
    };

    // §5 langkah 5-6: hitung baris item, lalu rekonstruksi baris grup.
    struct RowData {
        id: String, item_type: String, path: String, qty: f64, hsp: f64,
        component_direct: f64, amount: f64, lines: Value, parent_group: Option<String>,
        is_group: bool, level: i64,
    }
    let mut rows: Vec<RowData> = Vec::new();
    let mut group_stack: Vec<(i64, String, String)> = Vec::new(); // (level, id, path)
    let mut sibling_count: HashMap<String, usize> = HashMap::new();
    let mut needs: BTreeMap<String, (f64, f64)> = BTreeMap::new(); // code -> (qty, unit price)

    for it in &p.items {
        let level = it.level.max(1);
        group_stack.retain(|(lvl, _, _)| *lvl < level);
        let parent_path = group_stack.last().map(|(_, _, path)| path.clone()).unwrap_or_default();
        let parent_id = group_stack.last().map(|(_, id, _)| id.clone());
        if it.item_type == "group" {
            *sibling_count.entry(format!("G:{parent_path}")).or_insert(0) += 1;
            let n = sibling_count[&format!("G:{parent_path}")];
            let path = if parent_path.is_empty() { roman(n) } else { format!("{parent_path}.{n}") };
            group_stack.push((level, it.id.clone(), path.clone()));
            rows.push(RowData { id: it.id.clone(), item_type: "group".into(), path,
                qty: 0.0, hsp: 0.0, component_direct: 0.0, amount: 0.0, lines: json!([]),
                parent_group: parent_id, is_group: true, level });
            continue;
        }
        *sibling_count.entry(format!("I:{parent_path}")).or_insert(0) += 1;
        let n = sibling_count[&format!("I:{parent_path}")];
        let path = if parent_path.is_empty() { n.to_string() } else { format!("{parent_path}·{n}") };

        let qty = it.override_qty.unwrap_or_else(|| {
            it.details.iter().map(|d| d.qty).sum::<f64>() + it.readings.iter().map(reading_value).sum::<f64>()
        });
        let mut row_issues: Vec<Value> = Vec::new();
        if it.name.trim().is_empty() {
            row_issues.push(issue(&it.id, "warn", "name-empty", "Uraian pekerjaan belum diisi.".into()));
        }
        if it.unit.is_empty() {
            row_issues.push(issue(&it.id, "warn", "unit-empty", format!("Item {} tanpa satuan.", it.id)));
        }
        if !qty.is_finite() || qty < 0.0 {
            row_issues.push(issue(&it.id, "error", "volume-negative", format!("Item {} bervolume negatif/tidak sah: {qty}.", it.id)));
        } else if qty == 0.0 {
            row_issues.push(issue(&it.id, "warn", "volume-zero", format!("Item {} bervolume nol.", it.id)));
        }
        if contains_word(&it.name, "NONPPN") && !has_nonppn(&it.source) {
            row_issues.push(issue(&it.id, "warn", "nonppn-name-only",
                format!("Item {} hanya memuat token NONPPN pada uraian; sumber kosong sehingga tetap kena pajak (K2).", it.id)));
        }

        let (hsp, component_direct, lines) = if it.analysis.is_empty() {
            if it.price <= 0.0 || !it.price.is_finite() {
                row_issues.push(issue(&it.id, "error", "price-missing",
                    format!("Item {} harga langsung hilang/≤0.", it.id)));
            } else if it.price_source.trim().is_empty() && req.info.sumber_harga.trim().is_empty() {
                row_issues.push(issue(&it.id, "error", "price-source-missing",
                    format!("Item {} berharga tetapi tanpa sumber harga (K6).", it.id)));
            }
            (it.price, it.price * qty, json!([]))
        } else {
            match find_ana(&it.analysis) {
                None => {
                    row_issues.push(issue(&it.id, "error", "analysis-missing",
                        format!("Item {} merujuk analisa tak dikenal: {}.", it.id, it.analysis)));
                    (0.0, 0.0, json!([]))
                }
                Some(a) => {
                    if !it.unit.is_empty() && !a.unit.is_empty() && a.unit != it.unit {
                        row_issues.push(issue(&it.id, "warn", "unit-mismatch",
                            format!("Satuan pekerjaan ({}) berbeda dengan AHSP {} ({}).", it.unit, a.code, a.unit)));
                    }
                    let rate = analysis_rate(a);
                    let mut comp_sum = 0.0;
                    let mut line_arr: Vec<Value> = Vec::new();
                    // Klasifikasi per komponen mengikuti ahspCalc Next (compute.ts:51-76).
                    let mut bad_coef: Vec<&str> = Vec::new();
                    let mut bad_price: Vec<&str> = Vec::new();
                    let mut any_missing = false;
                    for c in &a.components {
                        if !(c.coef >= 0.0) { bad_coef.push(c.code.as_str()); }
                        let div = if c.divisor > 0.0 { c.divisor } else { 1.0 };
                        match find_res(&c.code) {
                            None => {
                                any_missing = true;
                                row_issues.push(issue(&it.id, "error", "resource-missing",
                                    format!("Komponen {} pada analisa {} tak dikenal.", c.code, a.code)));
                            }
                            Some(r) => {
                                if c.coef > 0.0 && !(r.price > 0.0) { bad_price.push(c.code.as_str()); }
                                let mut unit_comp = c.coef * r.price / div;
                                if a.round_components { unit_comp = (unit_comp * 100.0).round() / 100.0; }
                                comp_sum += unit_comp;
                                line_arr.push(json!({"code": c.code, "coef": c.coef, "divisor": div,
                                    "unitPrice": r.price, "amount": qty * unit_comp}));
                                let e = needs.entry(c.code.clone()).or_insert((0.0, r.price));
                                e.0 += qty * c.coef / div;
                            }
                        }
                    }
                    // Emisi isu mengikuti urutan/rantai compute.ts:177-186.
                    let empty = a.components.is_empty();
                    let all_zero = !empty && a.components.iter().all(|c| c.coef == 0.0);
                    if empty {
                        row_issues.push(issue(&it.id, "error", "analysis-empty",
                            format!("AHSP {} belum memiliki komponen — harga satuan menjadi Rp0.", a.code)));
                    }
                    if !bad_coef.is_empty() {
                        row_issues.push(issue(&it.id, "error", "bad-coef",
                            format!("Koefisien komponen tidak sah: {}.", bad_coef.join(", "))));
                    }
                    if all_zero {
                        let codes: Vec<&str> = a.components.iter().map(|c| c.code.as_str()).collect();
                        row_issues.push(issue(&it.id, "error", "all-zero-coef",
                            format!("Semua koefisien AHSP nol: {}.", codes.join(", "))));
                    }
                    if !bad_price.is_empty() {
                        row_issues.push(issue(&it.id, "error", "bad-price",
                            format!("Harga efektif komponen tidak positif: {}.", bad_price.join(", "))));
                    }
                    let hsp_val = comp_sum * (1.0 + rate / 100.0);
                    if !empty && !any_missing && bad_coef.is_empty() && !all_zero && bad_price.is_empty() && !(hsp_val > 0.0) {
                        row_issues.push(issue(&it.id, "error", "hsp-not-positive",
                            format!("Harga satuan AHSP {} tidak positif.", a.code)));
                    }
                    (hsp_val, comp_sum * qty, Value::Array(line_arr))
                }
            }
        };
        let amount = hsp * qty;
        issues.extend(row_issues);
        rows.push(RowData { id: it.id.clone(), item_type: "item".into(), path, qty, hsp,
            component_direct, amount, lines, parent_group: parent_id, is_group: false, level });
    }
    // Subtotal grup: induk selalu sebelum keturunan dalam urutan tampil,
    // jadi akumulasi terbalik menjumlahkan total anak ke induknya.
    {
        let mut idx_group: HashMap<String, usize> = HashMap::new();
        for (i, r) in rows.iter().enumerate() { if r.is_group { idx_group.insert(r.id.clone(), i); } }
        let mut tot_amt: Vec<f64> = rows.iter().map(|r| r.amount).collect();
        let mut tot_comp: Vec<f64> = rows.iter().map(|r| r.component_direct).collect();
        for i in (0..rows.len()).rev() {
            if let Some(pid) = rows[i].parent_group.clone() {
                if let Some(&pi) = idx_group.get(&pid) {
                    tot_amt[pi] += tot_amt[i];
                    tot_comp[pi] += tot_comp[i];
                }
            }
        }
        for i in 0..rows.len() {
            if rows[i].is_group { rows[i].amount = tot_amt[i]; rows[i].component_direct = tot_comp[i]; }
        }
    }

    // Grup tanpa anak langsung: info mengikuti compute.ts (hasKids).
    {
        let mut has_child: HashSet<&str> = HashSet::new();
        for r in &rows {
            if let Some(pid) = &r.parent_group { has_child.insert(pid.as_str()); }
        }
        for r in &rows {
            if r.is_group && !has_child.contains(r.id.as_str()) {
                issues.push(issue(&r.id, "info", "group-empty", "Kelompok belum berisi pekerjaan.".into()));
            }
        }
    }

    let direct: f64 = rows.iter().filter(|r| !r.is_group).map(|r| r.amount).sum();
    let component_direct_total: f64 = rows.iter().filter(|r| !r.is_group).map(|r| r.component_direct).sum();
    let markup_amount = direct * (p.overhead + p.profit) / 100.0;
    let subtotal = direct + markup_amount + p.smkk;
    let ppn_excluded: f64 = p.items.iter().filter(|it| it.item_type != "group" && has_nonppn(&it.source))
        .zip(rows.iter().filter(|r| !r.is_group)).map(|(_, r)| r.amount).sum();
    let tax_base = subtotal - ppn_excluded;
    let tax_amount = tax_base * p.tax / 100.0;
    let total_before = subtotal + tax_amount;
    let total = if p.rounding > 0.0 {
        (if p.round_down { (total_before / p.rounding).floor() } else { (total_before / p.rounding).round() }) * p.rounding
    } else { total_before };

    let rows_json: Vec<Value> = rows.iter().map(|r| json!({
        "id": r.id, "path": r.path, "type": r.item_type, "qty": r.qty, "hsp": r.hsp,
        "componentDirect": r.component_direct, "amount": r.amount, "lines": r.lines,
        "issues": issues.iter().filter(|i| i["id"] == r.id).cloned().collect::<Vec<_>>()
    })).collect();
    let needs_json: Vec<Value> = needs.iter().map(|(code, (q, price))| {
        json!({"code": code, "qty": q, "amount": q * price})
    }).collect();
    json!({
        "ok": true, "schemaVersion": 1, "masterId": req.master.id,
        "factorAppliedInCompute": 1,
        "rows": rows_json, "direct": direct, "componentDirect": component_direct_total,
        "markupAmount": markup_amount, "subtotal": subtotal, "ppnExcluded": ppn_excluded,
        "taxBase": tax_base, "taxAmount": tax_amount, "totalBeforeRounding": total_before,
        "roundingApplied": total - total_before, "total": total,
        "resourceNeeds": needs_json, "issues": issues,
        "projectId": req.project_id
    })
}
