//! Kontrak L02 N3 (DTO §2-§4, putusan K1-K8, harapan T01-T09) untuk next_compute dasar L21.
//! Nilai harapan dihitung tangan di lots/L02/kontrak/N3-T01-T09-harapan.md.
use serde_json::{json, Value};

fn send(req: &Value) -> Value {
    next_compute::next_compute(&req.to_string())
}
fn money(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or_else(|| panic!("medan {key} hilang: {v}"))
}
fn eqm(actual: f64, expect: f64, what: &str) {
    assert!((actual - expect).abs() <= 0.01, "{what}: dapat {actual}, harap {expect}");
}
fn has_issue(resp: &Value, code: &str) -> bool {
    resp["issues"].as_array().map(|a| a.iter().any(|i| i["code"] == code)).unwrap_or(false)
}
fn err_code(resp: &Value) -> String {
    resp["error"]["code"].as_str().unwrap_or("").to_string()
}

/// Permintaan dasar markup 0, pajak 0, tanpa pembulatan, satu item harga langsung.
fn base() -> Value {
    json!({
        "schemaVersion": 1,
        "projectId": "P-SINTETIS-01",
        "info": {"name":"Uji","lokasi":"Sintetis","tahun":2026,"pemilik":"Sintetis","sumberHarga":"Sintetis-L02","acuan":""},
        "master": {"id":"SYNTH-N3-2026","region":"Sintetis","period":"2026 (sintetis)","factorMetadata":1.0,
            "resources":[{"code":"T01","name":"Sumber uji","unit":"unit","kind":"bahan","price":1000000,"source":"sintetis"}],
            "analyses":[{"code":"AHSP-UJI","name":"AHSP uji","unit":"unit","overhead":0,"roundComponents":false,"group":"","source":"sintetis",
                "components":[{"code":"T01","coef":1,"divisor":1}]}]},
        "local": {"resources":[],"analyses":[]},
        "priceOv": {},
        "project": {"name":"Uji","address":"Sintetis","owner":"Sintetis","period":"2026",
            "overhead":0,"profit":0,"tax":0,"rounding":0,"roundDown":true,"smkk":0,
            "items":[{"id":"i1","level":1,"type":"item","code":"","name":"Pekerjaan uji","unit":"m2",
                "analysis":"","price":120000,"priceSource":"Sintetis-L02","source":"","location":"","category":"",
                "details":[],"readings":[],"overrideQty":2.5,"reason":"next-direct-qty"}]}
    })
}

#[test]
fn t01_harga_langsung() {
    let mut r = base();
    r["project"]["tax"] = json!(11);
    r["project"]["rounding"] = json!(1000);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(resp["rows"][0]["amount"].as_f64().unwrap(), 300_000.0, "amount i1");
    eqm(money(&resp, "direct"), 300_000.0, "direct");
    eqm(money(&resp, "taxAmount"), 33_000.0, "pajak");
    eqm(money(&resp, "totalBeforeRounding"), 333_000.0, "sebelum bulat");
    eqm(money(&resp, "roundingApplied"), 0.0, "koreksi bulat");
    eqm(money(&resp, "total"), 333_000.0, "total");
    assert_eq!(resp["resourceNeeds"].as_array().unwrap().len(), 0);
}

fn ahsp_dua_tarif(markup_oh: f64, markup_profit: f64) -> Value {
    let mut r = base();
    r["master"]["analyses"] = json!([
        {"code":"A","name":"A","unit":"unit","overhead":15,"roundComponents":false,"group":"","source":"sintetis","components":[{"code":"T01","coef":0.1,"divisor":1}]},
        {"code":"B","name":"B","unit":"unit","overhead":10,"roundComponents":false,"group":"","source":"sintetis","components":[{"code":"T01","coef":0.1,"divisor":1}]}
    ]);
    // Komponen: 0.1 x 1.000.000 = 100.000 per analisa.
    r["master"]["resources"] = json!([{"code":"T01","name":"R","unit":"unit","kind":"bahan","price":1000000,"source":"sintetis"}]);
    r["project"]["items"] = json!([
        {"id":"i1","level":1,"type":"item","code":"","name":"A","unit":"m2","analysis":"A","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"},
        {"id":"i2","level":1,"type":"item","code":"","name":"B","unit":"m2","analysis":"B","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"}
    ]);
    r["project"]["overhead"] = json!(markup_oh);
    r["project"]["profit"] = json!(markup_profit);
    r
}

#[test]
fn t02a_k1_markup0_tarif_ahsp_hidup() {
    let resp = send(&ahsp_dua_tarif(0.0, 0.0));
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(money(&resp, "direct"), 225_000.0, "direct a (115rb+110rb)");
    eqm(money(&resp, "total"), 225_000.0, "total a");
}

#[test]
fn t02b_k1_profit5_tarif_mati() {
    let resp = send(&ahsp_dua_tarif(0.0, 5.0));
    eqm(money(&resp, "direct"), 200_000.0, "direct b");
    eqm(money(&resp, "markupAmount"), 10_000.0, "markup b");
    eqm(money(&resp, "total"), 210_000.0, "total b");
}

#[test]
fn t02c_k1_oh10_profit5_tarif_mati() {
    let resp = send(&ahsp_dua_tarif(10.0, 5.0));
    eqm(money(&resp, "direct"), 200_000.0, "direct c");
    eqm(money(&resp, "total"), 230_000.0, "total c");
}

#[test]
fn t05_nonppn_kanonis() {
    let mut r = base();
    r["project"]["tax"] = json!(11);
    r["project"]["items"] = json!([
        {"id":"i1","level":1,"type":"item","code":"","name":"Kena pajak","unit":"m2","analysis":"","price":100000,"priceSource":"S","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"},
        {"id":"i2","level":1,"type":"item","code":"","name":"Bebas","unit":"m2","analysis":"","price":100000,"priceSource":"S","source":"[NONPPN]","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"}
    ]);
    let resp = send(&r);
    eqm(money(&resp, "ppnExcluded"), 100_000.0, "ppnExcluded");
    eqm(money(&resp, "taxAmount"), 11_000.0, "pajak");
    eqm(money(&resp, "total"), 211_000.0, "total");
}

#[test]
fn t05b_nonppn_hanya_di_nama_diperingatkan() {
    let mut r = base();
    r["project"]["tax"] = json!(11);
    r["project"]["items"][0]["name"] = json!("Pekerjaan NONPPN lama");
    r["project"]["items"][0]["price"] = json!(100000);
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(money(&resp, "ppnExcluded"), 0.0, "ppnExcluded harus 0 (token di nama tak dihitung)");
    assert!(has_issue(&resp, "nonppn-name-only"), "isu nonppn-name-only wajib: {resp}");
}

#[test]
fn t06_pembulatan_floor() {
    let mut r = base();
    r["project"]["rounding"] = json!(1000);
    r["project"]["items"][0]["price"] = json!(100500);
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(money(&resp, "totalBeforeRounding"), 100_500.0, "sebelum bulat");
    eqm(money(&resp, "roundingApplied"), -500.0, "koreksi");
    eqm(money(&resp, "total"), 100_000.0, "total");
}

#[test]
fn t04_priceov_menang_tanpa_ubah_master() {
    let mut r = base();
    r["priceOv"] = json!({"T01": 500000});
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(resp["rows"][0]["hsp"].as_f64().unwrap(), 500_000.0, "hsp efektif override");
    eqm(resp["resourceNeeds"][0]["amount"].as_f64().unwrap(), 500_000.0, "kebutuhan override");
}

#[test]
fn t08_kebutuhan_sumber_daya() {
    let mut r = base();
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(3);
    let resp = send(&r);
    eqm(resp["resourceNeeds"][0]["qty"].as_f64().unwrap(), 3.0, "qty kebutuhan");
    eqm(resp["resourceNeeds"][0]["amount"].as_f64().unwrap(), 3_000_000.0, "nilai kebutuhan");
    eqm(resp["rows"][0]["componentDirect"].as_f64().unwrap(), 3_000_000.0, "componentDirect baris");
}

#[test]
fn t07_volume_dari_rincian() {
    let mut r = base();
    r["project"]["items"][0]["details"] = json!([{"qty":2,"note":"next-vol:v1:plt:a"},{"qty":4,"note":"next-vol:v2:plt:b"}]);
    r["project"]["items"][0]["overrideQty"] = Value::Null;
    let resp = send(&r);
    eqm(resp["rows"][0]["qty"].as_f64().unwrap(), 6.0, "qty rincian");
}

#[test]
fn t07_readings_qty() {
    let mut r = base();
    r["project"]["items"][0]["readings"] = json!([{"key":"i1/v1","uid":"v1","label":"lantai","level":"1","unit":"m2","qty":2.5,"source":"bim","stale":false,"choice":0,"dimensions":null}]);
    r["project"]["items"][0]["overrideQty"] = Value::Null;
    let resp = send(&r);
    eqm(resp["rows"][0]["qty"].as_f64().unwrap(), 2.5, "qty readings");
}

#[test]
fn grup_subtotal_dan_path() {
    let mut r = base();
    r["project"]["items"] = json!([
        {"id":"g1","level":1,"type":"group","code":"","name":"Grup","unit":"","analysis":"","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[]},
        {"id":"i1","level":2,"type":"item","code":"","name":"Item","unit":"m2","analysis":"","price":50000,"priceSource":"S","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":2,"reason":"t"}
    ]);
    let resp = send(&r);
    assert_eq!(resp["rows"].as_array().unwrap().len(), 2, "baris grup+item: {resp}");
    assert_eq!(resp["rows"][0]["type"], "group");
    eqm(resp["rows"][0]["amount"].as_f64().unwrap(), 100_000.0, "subtotal grup");
    assert!(!resp["rows"][1]["path"].as_str().unwrap_or("").is_empty(), "path item terisi");
}

#[test]
fn t09_payload_terlalu_besar() {
    let mut s = base().to_string();
    while s.len() <= 8_388_608 { s.push(' '); }
    let resp = next_compute::next_compute(&s);
    assert_eq!(resp["ok"], false);
    assert_eq!(err_code(&resp), "PAYLOAD_TOO_LARGE", "resp: {resp}");
}

#[test]
fn t09_kunci_berbahaya() {
    let mut r = base();
    r["priceOv"] = json!({"__proto__": 1});
    let resp = send(&r);
    assert_eq!(resp["ok"], false);
    assert_eq!(err_code(&resp), "DANGEROUS_KEY", "resp: {resp}");
}

#[test]
fn t09_id_ganda() {
    let mut r = base();
    let dup = r["project"]["items"][0].clone();
    r["project"]["items"].as_array_mut().unwrap().push(dup);
    let resp = send(&r);
    assert_eq!(resp["ok"], false);
    assert_eq!(err_code(&resp), "DUPLICATE_ID", "resp: {resp}");
}

#[test]
fn t09_skema_tidak_didukung() {
    let mut r = base();
    r["schemaVersion"] = json!(999);
    let resp = send(&r);
    assert_eq!(resp["ok"], false);
    assert_eq!(err_code(&resp), "UNSUPPORTED_SCHEMA", "resp: {resp}");
}

#[test]
fn divisor_negatif_ditolak() {
    let mut r = base();
    r["master"]["analyses"][0]["components"][0]["divisor"] = json!(-1);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    let resp = send(&r);
    assert_eq!(err_code(&resp), "INVALID_DIVISOR", "resp: {resp}");
}

#[test]
fn divisor_nol_dihitung_sebagai_satu_dengan_isu() {
    let mut r = base();
    r["master"]["analyses"][0]["components"][0]["coef"] = json!(2);
    r["master"]["analyses"][0]["components"][0]["divisor"] = json!(0);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(resp["rows"][0]["componentDirect"].as_f64().unwrap(), 2_000_000.0, "coef/1");
    assert!(has_issue(&resp, "divisor-zero-treated-as-1"), "isu divisor0: {resp}");
}

#[test]
fn rounding_negatif_ditolak() {
    let mut r = base();
    r["project"]["rounding"] = json!(-1000);
    let resp = send(&r);
    assert_eq!(err_code(&resp), "INVALID_ROUNDING", "resp: {resp}");
}

#[test]
fn override_tanpa_alasan_ditolak() {
    let mut r = base();
    r["project"]["items"][0]["reason"] = json!("");
    let resp = send(&r);
    assert_eq!(err_code(&resp), "INVALID_OVERRIDE_REASON", "resp: {resp}");
}

#[test]
fn sumber_volume_ganda_ditolak() {
    let mut r = base();
    r["project"]["items"][0]["details"] = json!([{"qty":6,"note":"x"}]);
    // overrideQty tetap terisi pada payload -> konflik struktural DTO §4.
    let resp = send(&r);
    assert_eq!(err_code(&resp), "VOLUME_SOURCE_CONFLICT", "resp: {resp}");
}

#[test]
fn k6_harga_tanpa_sumber_harga_berisu_error() {
    let mut r = base();
    r["info"]["sumberHarga"] = json!("");
    r["project"]["items"][0]["priceSource"] = json!("");
    r["project"]["items"][0]["price"] = json!(75000);
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(resp["rows"][0]["amount"].as_f64().unwrap(), 75_000.0, "amount tetap dihitung");
    assert!(has_issue(&resp, "price-source-missing"), "isu K6: {resp}");
}

#[test]
fn k7_kode_ganda_pertama_menang() {
    let mut r = base();
    r["master"]["analyses"].as_array_mut().unwrap().push(json!(
        {"code":"AHSP-UJI","name":"duplikat","unit":"unit","overhead":0,"roundComponents":false,"group":"","source":"sintetis","components":[{"code":"T01","coef":999,"divisor":1}]}));
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(resp["rows"][0]["hsp"].as_f64().unwrap(), 1_000_000.0, "analisa pertama menang");
    assert!(has_issue(&resp, "duplicate-code"), "isu duplicate-code: {resp}");
}

#[test]
fn k8_faktor_tidak_diterapkan_dua_kali() {
    let mut r = base();
    r["master"]["factorMetadata"] = json!(1.13);
    r["master"]["resources"][0]["price"] = json!(1130000);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(money(&resp, "factorAppliedInCompute"), 1.0, "factorAppliedInCompute");
    eqm(resp["rows"][0]["hsp"].as_f64().unwrap(), 1_130_000.0, "harga snapshot apa adanya");
}

#[test]
fn override_kode_tak_dikenal_diperingatkan() {
    let mut r = base();
    r["priceOv"] = json!({"TAKADA": 123});
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    assert!(has_issue(&resp, "override-unknown-resource"), "isu override: {resp}");
}

#[test]
fn k3rc_round_components() {
    let mut r = base();
    r["master"]["resources"][0]["price"] = json!(333.333);
    r["master"]["analyses"][0]["roundComponents"] = json!(true);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(resp["rows"][0]["componentDirect"].as_f64().unwrap(), 333.33, "komponen dibulatkan 2 desimal");
}

#[test]
fn medan_tak_dikenal_ditolak() {
    let mut r = base();
    r["project"]["items"][0]["medanAneh"] = json!(1);
    let resp = send(&r);
    assert_eq!(resp["ok"], false);
    assert_eq!(err_code(&resp), "INVALID_FIELD", "resp: {resp}");
}

// --- Lanjutan L21 (sesi verifikasi): paritas path & readings vs sumber aktual ---

#[test]
fn path_grup_bersarang_persis_seperti_next() {
    // Sumber: repo/next/src/domain/compute.ts:144-160 — grup bersarang memakai
    // pemisah ".", item di bawah induk memakai "·"; nomor dihitung per induk.
    let mut r = base();
    let grp = |id: &str, level: i64, name: &str| json!({
        "id": id, "level": level, "type": "group", "code": "", "name": name, "unit": "",
        "analysis": "", "price": 0, "priceSource": "", "source": "", "location": "",
        "category": "", "details": [], "readings": []});
    let itm = |id: &str, level: i64, price: i64| json!({
        "id": id, "level": level, "type": "item", "code": "", "name": id, "unit": "m2",
        "analysis": "", "price": price, "priceSource": "S", "source": "", "location": "",
        "category": "", "details": [], "readings": [], "overrideQty": 1, "reason": "t"});
    r["project"]["items"] = json!([
        grp("g1", 1, "Grup1"), itm("i1", 2, 10000),
        grp("g2", 2, "Grup2"), itm("i2", 3, 20000), itm("i3", 3, 30000),
        grp("g3", 1, "Grup3"), itm("i4", 2, 40000)
    ]);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    let paths: Vec<&str> = resp["rows"].as_array().unwrap().iter()
        .map(|row| row["path"].as_str().unwrap()).collect();
    assert_eq!(paths, vec!["I", "I·1", "I.1", "I.1·1", "I.1·2", "II", "II·1"], "path: {resp}");
    eqm(resp["rows"][2]["amount"].as_f64().unwrap(), 50_000.0, "subtotal g2");
    eqm(resp["rows"][0]["amount"].as_f64().unwrap(), 60_000.0, "subtotal g1");
    eqm(money(&resp, "direct"), 100_000.0, "direct");
}

fn reading_req(choice: i64, dims: Value, qty: f64) -> Value {
    let mut r = base();
    r["project"]["items"][0]["readings"] = json!([{
        "key": "i1/v1", "uid": "v1", "label": "lantai", "level": "1", "unit": "m2",
        "qty": qty, "source": "bim", "stale": false, "choice": choice, "dimensions": dims}]);
    r["project"]["items"][0]["overrideQty"] = Value::Null;
    r
}

#[test]
fn readings_choice2_memakai_produk_dimensi() {
    // Sumber: r17-reference measure.rs Reading::value/calculated (choice==2).
    let resp = send(&reading_req(2, json!([2, 3, 0.5]), 999.0));
    eqm(resp["rows"][0]["qty"].as_f64().unwrap(), 3.0, "produk dimensi 2x3x0.5");
}

#[test]
fn readings_choice2_dimensi_nol_disaring() {
    // calculated() menyaring dimensi <=0 sebelum produk: [10,0,2.8] -> 28.
    let resp = send(&reading_req(2, json!([10, 0, 2.8]), 999.0));
    eqm(resp["rows"][0]["qty"].as_f64().unwrap(), 28.0, "produk dimensi tersaring");
}

#[test]
fn readings_choice2_tanpa_dimensi_fallback_qty() {
    let resp = send(&reading_req(2, Value::Null, 7.0));
    eqm(resp["rows"][0]["qty"].as_f64().unwrap(), 7.0, "fallback qty");
}

#[test]
fn readings_choice1_abaikan_dimensi() {
    let resp = send(&reading_req(1, json!([2, 3, 4]), 5.0));
    eqm(resp["rows"][0]["qty"].as_f64().unwrap(), 5.0, "choice 1 memakai qty");
}

// --- Lanjutan sesi-3: paritas isu Next (compute.ts) + penjaga batas/smkk ---

#[test]
fn grup_kosong_berisu_info() {
    // compute.ts:206 — kelompok tanpa anak: info "Kelompok belum berisi pekerjaan".
    let mut r = base();
    r["project"]["items"] = json!([
        {"id":"g1","level":1,"type":"group","code":"","name":"Grup kosong","unit":"","analysis":"","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[]},
        {"id":"i1","level":1,"type":"item","code":"","name":"Item luar","unit":"m2","analysis":"","price":1000,"priceSource":"S","source":"","location":"","category":"","details":[],"readings":[],"overrideQty":1,"reason":"t"}
    ]);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    assert!(has_issue(&resp, "group-empty"), "isu group-empty wajib: {resp}");
}

#[test]
fn nama_kosong_berisu_warn() {
    // compute.ts:174 — uraian kosong: warn.
    let mut r = base();
    r["project"]["items"][0]["name"] = json!("");
    let resp = send(&r);
    assert!(has_issue(&resp, "name-empty"), "isu name-empty wajib: {resp}");
}

#[test]
fn unit_mismatch_diperingatkan() {
    // compute.ts:190 — satuan item beda dari satuan AHSP: warn (D6).
    let mut r = base();
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI"); // satuan analisa "unit"
    r["project"]["items"][0]["unit"] = json!("m2");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert!(has_issue(&resp, "unit-mismatch"), "isu unit-mismatch wajib: {resp}");
}

#[test]
fn volume_negatif_berisu_error() {
    // compute.ts:187 + DTO §2 — qty negatif diterima struktural, dilaporkan error.
    let mut r = base();
    r["project"]["items"][0]["price"] = json!(1000);
    r["project"]["items"][0]["overrideQty"] = json!(-2);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(resp["rows"][0]["amount"].as_f64().unwrap(), -2000.0, "amount negatif tetap dihitung");
    assert!(has_issue(&resp, "volume-negative"), "isu volume-negative wajib: {resp}");
}

#[test]
fn smkk_dan_pajak_port_r17() {
    // Port exclusive_cost_methods R17: oh10+profit5, smkk 10000, tax 10 -> 264000.
    let mut r = ahsp_dua_tarif(10.0, 5.0);
    r["project"]["smkk"] = json!(10000);
    r["project"]["tax"] = json!(10);
    let resp = send(&r);
    eqm(money(&resp, "subtotal"), 240_000.0, "subtotal (200rb*1,15+smkk)");
    eqm(money(&resp, "taxAmount"), 24_000.0, "pajak atas subtotal");
    eqm(money(&resp, "total"), 264_000.0, "total port R17");
}

fn massal_req(n: usize) -> String {
    let mut r = base();
    let mut items: Vec<Value> = Vec::with_capacity(n);
    for i in 0..n {
        items.push(json!({"id": format!("i{i}"), "level": 1, "type": "item", "name": "x",
            "unit": "m", "price": 1, "priceSource": "s", "overrideQty": 1, "reason": "t"}));
    }
    r["project"]["items"] = Value::Array(items);
    let s = r.to_string();
    assert!(s.len() <= 8_388_608, "payload uji {n} item harus di bawah batas byte: kini {}", s.len());
    s
}

#[test]
fn batas_60000_item_diterima() {
    let resp = next_compute::next_compute(&massal_req(60_000));
    assert_eq!(resp["ok"], true, "60000 item wajib diterima");
    eqm(money(&resp, "direct"), 60_000.0, "direct 60000x1");
}

#[test]
fn batas_60001_item_ditolak() {
    let resp = next_compute::next_compute(&massal_req(60_001));
    assert_eq!(resp["ok"], false, "resp: {resp}");
    assert_eq!(err_code(&resp), "TOO_MANY_ITEMS", "resp: {resp}");
}

// --- Lanjutan sesi-4: isu ahspCalc Next (compute.ts:51-76,177-186) ---

#[test]
fn analisa_tanpa_komponen_berisu_error() {
    let mut r = base();
    r["master"]["analyses"] = json!([{"code":"AHSP-KOSONG","name":"Kosong","unit":"unit","overhead":0,"roundComponents":false,"group":"","source":"sintetis","components":[]}]);
    r["project"]["items"][0]["analysis"] = json!("AHSP-KOSONG");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert!(has_issue(&resp, "analysis-empty"), "isu analysis-empty wajib: {resp}");
    eqm(resp["rows"][0]["hsp"].as_f64().unwrap(), 0.0, "hsp analisa kosong");
}

#[test]
fn koefisien_negatif_berisu_error() {
    let mut r = base();
    r["master"]["analyses"][0]["components"][0]["coef"] = json!(-1);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert!(has_issue(&resp, "bad-coef"), "isu bad-coef wajib: {resp}");
    assert!(!has_issue(&resp, "hsp-not-positive"), "rantai Next: hsp tak ditambah bila bad-coef ada: {resp}");
}

#[test]
fn harga_komponen_nol_berisu_error() {
    let mut r = base();
    r["master"]["resources"][0]["price"] = json!(0);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert!(has_issue(&resp, "bad-price"), "isu bad-price wajib: {resp}");
}

#[test]
fn semua_koefisien_nol_berisu_error() {
    let mut r = base();
    r["master"]["analyses"][0]["components"][0]["coef"] = json!(0);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert!(has_issue(&resp, "all-zero-coef"), "isu all-zero-coef wajib: {resp}");
    assert!(!has_issue(&resp, "hsp-not-positive"), "rantai Next: hsp tak ditambah bila all-zero: {resp}");
}

#[test]
fn hsp_tidak_positif_berisu_error() {
    let mut r = base();
    r["master"]["analyses"][0]["overhead"] = json!(-150);
    r["master"]["resources"][0]["price"] = json!(1000);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    eqm(resp["rows"][0]["hsp"].as_f64().unwrap(), -500.0, "hsp 1000*(1-150%)");
    assert!(has_issue(&resp, "hsp-not-positive"), "isu hsp-not-positive wajib: {resp}");
}

#[test]
fn komponen_hilang_berisu_error() {
    // Penjaga: perilaku lama (resource-missing) harus tetap ada.
    let mut r = base();
    r["master"]["analyses"][0]["components"][0]["code"] = json!("TAKADA");
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert!(has_issue(&resp, "resource-missing"), "isu resource-missing wajib: {resp}");
    assert!(!has_issue(&resp, "hsp-not-positive"), "rantai Next: hsp tak ditambah bila komponen hilang: {resp}");
}

// ---- P0.4 (agen 4): harga efektif native sesuai kontrak api-3 ----

#[test]
fn p04_priceov_beku_menang_faktor_buku_diabaikan() {
    // priceOv adalah harga efektif ABSOLUT (manual/pin katalog): master
    // 1.000.000 dengan factorMetadata 1,13 tidak boleh menimpa/menggandakan.
    // Komponen 1 x 5.000, qty 2 -> direct/total 10.000.
    let mut r = base();
    r["master"]["factorMetadata"] = json!(1.13);
    r["priceOv"] = json!({"T01": 5000});
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(2);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(money(&resp, "direct"), 10_000.0, "direct priceOv beku");
    eqm(money(&resp, "total"), 10_000.0, "total priceOv beku");
    eqm(money(&resp, "factorAppliedInCompute"), 1.0, "faktor mesin");
}

#[test]
fn p04_resource_lokal_menang_atas_master_kode_sama() {
    // Urutan K7: local dulu. Resource lokal T01 = 7.000 menang atas master
    // T01 = 1.000.000 untuk komponen analisa master yang sama.
    let mut r = base();
    r["local"]["resources"] = json!([{"code":"T01","name":"Lokal","unit":"unit","kind":"bahan","price":7000,"source":"lokal"}]);
    r["project"]["items"][0]["analysis"] = json!("AHSP-UJI");
    r["project"]["items"][0]["overrideQty"] = json!(1);
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(resp["rows"][0]["hsp"].as_f64().unwrap(), 7_000.0, "hsp resource lokal");
    assert!(has_issue(&resp, "duplicate-code"), "kode ganda tetap dilaporkan: {resp}");
}

#[test]
fn p04_ahsp_hilang_isu_error_draf_bukan_total_final() {
    // Draft vs final di level mesin: analisa tak dikenal menghasilkan isu
    // error analysis-missing dengan hsp 0 (gerbang final TS/Rust yang
    // memblokir), bukan sukses bersih dan bukan harga rekaan.
    let mut r = base();
    r["project"]["items"][0]["analysis"] = json!("TAK-TERDAFTAR");
    let resp = send(&r);
    assert_eq!(resp["ok"], true, "resp: {resp}");
    assert!(has_issue(&resp, "analysis-missing"), "isu analysis-missing: {resp}");
    eqm(money(&resp, "direct"), 0.0, "direct tanpa analisa = 0 terlabel isu");
}

/// Fixture kontrak KONTRAK.md §Angka acuan sintetis (fix-4): SYN-A =
/// 3 x 4.000 (rentang observasi, kebijakan maks) + 0,25 x 80.000 = 32.000/m2.
/// Tarif AHSP 10% hidup (markup proyek 0) diterapkan SEKALI; factorMetadata
/// 1,13 (buku simulasi) dinyatakan tetapi wajib diabaikan mesin; volume 10 ->
/// 352.000. Manual `priceOv` SYN-M 5.000 -> 385.000.
fn kontrak_dto(price_ov: Value, decimal_details: bool) -> Value {
    let item_qty = if decimal_details {
        json!({"details":[{"qty":1.25,"location":"","note":"a"},{"qty":1.25,"location":"","note":"b"}],"readings":[]})
    } else {
        json!({"details":[],"readings":[],"overrideQty":10,"reason":"uji-p04"})
    };
    let mut item = json!({
        "id":"i1","level":2,"type":"item","code":"PK-01","name":"Pekerjaan sintetis SYN-A","unit":"m2",
        "analysis":"SYN-A","price":0,"priceSource":"","source":"sintetis","location":"","category":""
    });
    item.as_object_mut().unwrap().extend(item_qty.as_object().unwrap().clone());
    json!({
        "schemaVersion": 1, "projectId": "P-SINTETIS-P04",
        "info": {"name":"Uji P0.4","lokasi":"Sintetis","tahun":2026,"pemilik":"Sintetis","sumberHarga":"Sintetis-P0.4","acuan":"KONTRAK SYN-A"},
        "master": {"id":"SYNTH-P04","region":"A","period":"TEST-1","factorMetadata":1.13,
            "resources":[
                {"code":"SYN-M","name":"Campuran Uji T1","unit":"kg","kind":"bahan","price":4000,"source":"obs O1 maks (sintetis)"},
                {"code":"SYN-L","name":"Pelaksana Uji","unit":"OH","kind":"upah","price":80000,"source":"obs O2 (sintetis)"}],
            "analyses":[{"code":"SYN-A","name":"Analisa uji SYN-A","unit":"m2","overhead":10,"roundComponents":false,"group":"","source":"sintetis",
                "components":[{"code":"SYN-M","coef":3,"divisor":1},{"code":"SYN-L","coef":0.25,"divisor":1}]}]},
        "local": {"resources":[],"analyses":[]},
        "priceOv": price_ov,
        "project": {"name":"Uji P0.4","address":"Sintetis","owner":"Sintetis","period":"2026",
            "overhead":0,"profit":0,"tax":0,"rounding":0,"roundDown":true,"smkk":0,
            "items":[
                {"id":"g1","level":1,"type":"group","code":"","name":"Bab Sintetis","unit":"","analysis":"","price":0,"priceSource":"","source":"","location":"","category":"","details":[],"readings":[]},
                item]}
    })
}

#[test]
fn p04_fixture_kontrak_352000_385000_dan_desimal() {
    // Baseline katalog (rentang maks 4.000): 320.000 langsung, tarif 10% sekali.
    let resp = send(&kontrak_dto(json!({}), false));
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(money(&resp, "componentDirect"), 320_000.0, "langsung sebelum tarif");
    eqm(money(&resp, "subtotal"), 352_000.0, "subtotal sesudah tarif 10% sekali");
    eqm(money(&resp, "total"), 352_000.0, "total kontrak baseline");
    eqm(money(&resp, "factorAppliedInCompute"), 1.0, "faktor buku 1,13 wajib diabaikan");
    let errors: Vec<&Value> = resp["issues"].as_array().unwrap()
        .iter().filter(|i| i["sev"] == "error").collect();
    assert!(errors.is_empty(), "fixture bersih tanpa isu error: {resp}");

    // Manual 5.000: sumber harga katalog tidak menimpa nilai manual.
    let resp = send(&kontrak_dto(json!({"SYN-M": 5000}), false));
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(money(&resp, "componentDirect"), 350_000.0, "langsung manual 5.000");
    eqm(money(&resp, "total"), 385_000.0, "total kontrak manual");

    // Kuantitas desimal via rincian: 1,25 + 1,25 = 2,5 -> 32.000 x 2,5 x 1,10.
    let resp = send(&kontrak_dto(json!({}), true));
    assert_eq!(resp["ok"], true, "resp: {resp}");
    eqm(resp["rows"][1]["qty"].as_f64().unwrap(), 2.5, "qty desimal rincian");
    eqm(money(&resp, "total"), 88_000.0, "total desimal 2,5 m2");
}

#[test]
fn p04_batas_local_analyses_60001_ditolak() {
    let mut r = base();
    let many: Vec<Value> = (0..60_001).map(|_| json!({"code":"X","name":"x","unit":"u","overhead":0,"roundComponents":false,"group":"","source":"s","components":[]})).collect();
    r["local"]["analyses"] = Value::Array(many);
    let resp = send(&r);
    assert_eq!(resp["ok"], false, "resp: {resp}");
    assert_eq!(err_code(&resp), "TOO_MANY_ITEMS", "resp: {resp}");
}
