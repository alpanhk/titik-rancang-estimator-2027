// Pemeriksa dokumen RELEASE-SCORE dan bukti rubrik 08 (S01-S20).
// Tanpa dependensi. Memeriksa keabsahan dokumen dan bukti; TIDAK menyatakan PASS produk.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const POIN_PER_KONTROL = 5;

// Rubrik 08: 20 kontrol bernilai 5 poin. Syarat diambil apa adanya dari mandat.
export const RUBRIK = Object.freeze([
  { id: "S01", syarat: ["P0-01", "T4"], judul: "P0-01 dan T4. Reorder, preferensi serta perpindahan sheet mempertahankan hasil." },
  { id: "S02", syarat: ["P0-02"], judul: "P0-02. Satu revisi yang konsisten pada layar dan pembacaan kembali PDF/XLSX." },
  { id: "S03", syarat: ["P0-03", "Q1"], judul: "P0-03 dan Q1. Siklus, parser, batas, satuan, pembulatan serta kesetaraan angka TS/Rust." },
  { id: "S04", syarat: ["P0-04", "P1-03"], judul: "P0-04 dan P1-03. Tidak ada overwrite diam-diam atau hilangnya riwayat saat gagal." },
  { id: "S05", syarat: ["P0-05", "P1-01"], judul: "P0-05 dan P1-01. Cakupan jadwal, bobot dan Dokumen 29 terverifikasi." },
  { id: "S06", syarat: ["G0-01", "Q9"], judul: "G0-01 dan Q9. Data selamat pada seluruh pengujian native termasuk pemulihan crash." },
  { id: "S07", syarat: ["P2-01", "Q3"], judul: "P2-01 dan Q3. Kompatibilitas skema dan isolasi Multi-RAB terverifikasi." },
  { id: "S08", syarat: ["P1-04", "Q5"], judul: "P1-04 dan Q5. Identitas, propagasi HSD, harga manual, impor dan pekerjaan non-AHSP benar." },
  { id: "S09", syarat: ["P1-05", "Q2"], judul: "P1-05 dan Q2. Keyboard, aksesibilitas serta pengalaman worksheet terverifikasi." },
  { id: "S10", syarat: ["Q4", "R6"], judul: "Q4 dan R6. Workspace native, DPI, kompatibilitas dan multi-monitor terverifikasi." },
  { id: "S11", syarat: ["Q6"], judul: "Q6. Tabel bebas, parameter, perubahan kolom dan volume tetap konsisten." },
  { id: "S12", syarat: ["P1-02", "P1-06", "Q7"], judul: "P1-02, P1-06 dan Q7. Dokumen profesional, semua halaman dan keluaran benar." },
  { id: "S13", syarat: ["Q8"], judul: "Q8. Benchmark representatif memenuhi anggaran performa yang ditetapkan sebelum pengujian." },
  { id: "S14", syarat: ["P1-07", "Q10"], judul: "P1-07 dan Q10. CI dari checkout bersih dan semua skenario penerimaan wajib lulus." },
  { id: "S15", syarat: ["R1"], judul: "R1. Risiko keamanan, privasi dan dependensi ditangani dengan verifikasi." },
  { id: "S16", syarat: ["R2"], judul: "R2. Aktivasi offline, lifetime dan trial 14 hari lulus sesuai kebijakan yang disetujui." },
  { id: "S17", syarat: ["R3", "R8"], judul: "R3 dan R8. Hak distribusi, isi paket, aset dan identitas produk terverifikasi." },
  { id: "S18", syarat: ["P1-08", "R4", "R5"], judul: "P1-08, R4 dan R5. Build, installer, integritas, upgrade dan rollback terbukti." },
  { id: "S19", syarat: ["R7", "R9"], judul: "R7 dan R9. Dokumentasi teruji, beta manusia dan penerimaan pengguna tercatat." },
  { id: "S20", syarat: ["R10"], judul: "R10. Audit independen final, bukti kandidat, dukungan dan pemulihan rilis lengkap." },
]);

export const MAKS_SKOR = RUBRIK.length * POIN_PER_KONTROL;
export const STATUS_DOKUMEN = Object.freeze(["PASS", "FAIL", "BLOCKED", "NOT_RUN", "STALE"]);
const STATUS_EFEKTIF = ["PASS", "FAIL", "BLOCKED", "NOT_RUN", "STALE", "REOPENED", "INVALID"];
const KATA_SENTINEL = new Set(["", "-", "TIDAK_ADA", "BELUM_ADA", "N/A", "NA"]);

const objek = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const larik = Array.isArray;
const teks = (v) => typeof v === "string" && v.trim().length > 0;
const normal = (v) => String(v ?? "").trim().toLowerCase();
const petaSyarat = new Map(RUBRIK.flatMap((k) => k.syarat.map((s) => [s, k.id])));

const hexSha = (v) => /^[0-9a-f]{7,40}$/i.test(String(v ?? "").trim());
const hexHash = (v) => /^[0-9a-f]{64}$/i.test(String(v ?? "").trim());

// Menilai dokumen. Opsi: evidenceRoot (direktori acuan bukti), expectSha (kandidat
// yang diharapkan), final (gerbang akhir). Tidak pernah memberi poin parsial.
export function evaluateScore(doc, opsi = {}) {
  const { evidenceRoot = null, expectSha = null, final = false } = opsi;
  const errors = [];
  const warnings = [];
  const perKontrol = new Map();

  if (!objek(doc)) {
    return laporan(errors.concat("dokumen bukan objek JSON"), warnings, perKontrol, final, expectSha, "");
  }

  if (doc.schema !== 1) errors.push("schema harus 1");

  const build = objek(doc.build) ? doc.build : null;
  const buildSha = build && teks(build.sha) ? String(build.sha).trim() : "";
  if (!build) errors.push("build wajib ada");
  else if (!buildSha) errors.push("build.sha wajib diisi");
  else if (!hexSha(buildSha)) errors.push(`build.sha '${buildSha}' bukan SHA git yang sah`);
  if (build && build.id !== undefined && typeof build.id !== "string") errors.push("build.id harus string");

  if (expectSha && buildSha && normal(buildSha) !== normal(expectSha)) {
    errors.push(`build.sha ${buildSha} bukan kandidat yang diharapkan ${expectSha}: hasil tidak berlaku untuk build sekarang`);
  } else if (!expectSha) {
    warnings.push("build sekarang tidak dibandingkan; berikan --expect-sha untuk menolak hasil build lain");
  }

  // Penyebut tidak boleh diubah (rubrik 08: 20 kontrol x 5 poin).
  if (doc.policy !== undefined) {
    if (!objek(doc.policy)) errors.push("policy harus objek");
    else {
      if (doc.policy.points_per_control !== undefined && doc.policy.points_per_control !== POIN_PER_KONTROL) {
        errors.push(`policy.points_per_control tidak boleh diubah dari ${POIN_PER_KONTROL}`);
      }
      if (doc.policy.controls !== undefined && doc.policy.controls !== RUBRIK.length) {
        errors.push(`policy.controls tidak boleh diubah dari ${RUBRIK.length}`);
      }
      if (doc.policy.max_score !== undefined && doc.policy.max_score !== MAKS_SKOR) {
        errors.push(`policy.max_score tidak boleh diubah dari ${MAKS_SKOR}`);
      }
    }
  }

  const idDiharapkan = new Set(RUBRIK.map((r) => r.id));
  const idTerlihat = new Set();
  const kontrol = larik(doc.controls) ? doc.controls : null;
  if (!kontrol) errors.push("controls wajib berupa array");

  if (kontrol) {
    for (const [i, k] of kontrol.entries()) {
      if (!objek(k)) {
        errors.push(`controls[${i}]: entri bukan objek`);
        continue;
      }
      if (!teks(k.id)) {
        errors.push(`controls[${i}]: id kosong`);
        continue;
      }
      const id = String(k.id).trim();
      if (idTerlihat.has(id)) errors.push(`${id}: ID ganda`);
      idTerlihat.add(id);
      if (!idDiharapkan.has(id)) errors.push(`${id}: ID tidak dikenal (rubrik hanya S01-S20)`);
    }
    for (const id of idDiharapkan) if (!idTerlihat.has(id)) errors.push(`${id}: ID hilang`);
  }

  for (const [i, k] of (kontrol ?? []).entries()) {
    if (!objek(k) || !teks(k.id)) continue;
    const id = String(k.id).trim();
    const rub = RUBRIK.find((r) => r.id === id);
    const alasan = [];

    // ---------- struktur wajib tiap kontrol ----------
    if (rub) {
      if (!larik(k.requirements)) errors.push(`${id}: requirements wajib array`);
      else {
        const ada = [...new Set(k.requirements.map((x) => String(x).trim()))].sort().join(",");
        const harus = [...rub.syarat].sort().join(",");
        if (ada !== harus) {
          errors.push(`${id}: requirements harus ${rub.syarat.join(", ")} (ditemukan ${k.requirements.join(", ") || "kosong"})`);
        }
      }
    }

    const status = teks(k.status) ? String(k.status).trim() : "";
    if (!STATUS_DOKUMEN.includes(status)) {
      errors.push(`${id}: status '${k.status ?? ""}' tidak dikenal (${STATUS_DOKUMEN.join("/")})`);
    }
    const kSha = teks(k.sha) ? String(k.sha).trim() : "";
    if (!kSha) errors.push(`${id}: sha kosong`);
    else if (!hexSha(kSha)) errors.push(`${id}: sha bukan SHA git yang sah`);
    if (k.build_id !== undefined && typeof k.build_id !== "string") errors.push(`${id}: build_id harus string`);

    for (const f of ["environment", "command", "expected", "actual", "executor"]) {
      if (!teks(k[f])) errors.push(`${id}: ${f} kosong`);
    }
    if (!Number.isFinite(teks(k.checked_at) ? Date.parse(k.checked_at) : NaN)) {
      errors.push(`${id}: checked_at bukan waktu ISO yang sah`);
    }
    if (!larik(k.limitations)) errors.push(`${id}: limitations wajib array`);
    else if (k.limitations.some((x) => typeof x !== "string")) errors.push(`${id}: limitations harus daftar teks`);
    if (k.verifier !== null && k.verifier !== undefined && typeof k.verifier !== "string") {
      errors.push(`${id}: verifier harus teks atau null`);
    }
    if (!larik(k.evidence)) errors.push(`${id}: evidence wajib array`);

    // ---------- PASS: bukti, pemeriksa independen ----------
    if (status === "PASS") {
      if (!teks(k.verifier) || KATA_SENTINEL.has(normal(k.verifier))) {
        errors.push(`${id}: PASS wajib punya pemeriksa`);
      } else if (normal(k.verifier) === normal(k.executor)) {
        errors.push(`${id}: pemeriksa tidak boleh mengesahkan pekerjaan sendiri (${k.executor})`);
      }
      if (larik(k.evidence) && k.evidence.length === 0) errors.push(`${id}: bukti kosong untuk PASS`);
    }

    // ---------- hasil harus berlaku untuk build ini atau diwariskan sah ----------
    if (kSha && buildSha && normal(kSha) !== normal(buildSha)) {
      const w = objek(k.inherited) ? k.inherited : null;
      const sah = w && w.scope_identical === true && w.rechecked === true && teks(w.rechecked_by) && normal(w.rechecked_by) !== normal(k.executor);
      if (!sah) {
        alasan.push(`sha hasil ${kSha} bukan build ${buildSha}; warisan tanpa bukti cakupan identik + pemeriksaan ulang independen`);
      } else {
        warnings.push(`${id}: hasil diwariskan dari ${kSha} dengan cakupan identik dan diperiksa ulang oleh ${w.rechecked_by}`);
      }
    }

    // ---------- bukti: lokasi, hash, kesegaran ----------
    if (larik(k.evidence)) {
      for (const [j, e] of k.evidence.entries()) {
        const label = `${id}.evidence[${j}]`;
        if (!objek(e)) {
          errors.push(`${label}: bukan objek`);
          continue;
        }
        if (!teks(e.path)) {
          errors.push(`${label}: path kosong`);
          continue;
        }
        if (isAbsolute(e.path)) errors.push(`${label}: path harus relatif`);
        if (!teks(e.sha256)) {
          if (status === "PASS") errors.push(`${label}: sha256 wajib untuk PASS`);
        } else if (!hexHash(e.sha256)) {
          errors.push(`${label}: sha256 bukan hex 64`);
        }

        if (evidenceRoot) {
          const akar = resolve(evidenceRoot);
          const target = resolve(akar, e.path);
          const diDalam = target === akar || target.startsWith(akar + sep);
          if (!diDalam) {
            errors.push(`${label}: path keluar dari evidence root (${e.path})`);
          } else if (!existsSync(target) || !statSync(target).isFile()) {
            errors.push(`${label}: berkas bukti tidak ada (${e.path})`);
          } else if (teks(e.sha256)) {
            const hash = createHash("sha256").update(readFileSync(target)).digest("hex");
            if (normal(hash) !== normal(e.sha256)) {
              errors.push(`${label}: hash bukti tidak cocok (ditemukan ${hash})`);
            }
          }
        } else if (status === "PASS") {
          errors.push(`${label}: evidence root tidak diberikan; bukti tidak dapat diverifikasi`);
        }

        const eSha = teks(e.build_sha) ? String(e.build_sha).trim() : kSha;
        if (kSha && eSha && normal(eSha) !== normal(kSha)) {
          const sah = e.scope_identical === true && e.rechecked === true && teks(e.rechecked_by) && normal(e.rechecked_by) !== normal(k.executor);
          if (!sah) alasan.push(`${label}: bukti dari ${eSha} bukan ${kSha} tanpa bukti cakupan identik + pemeriksaan ulang`);
        }
      }
    }

    let efektif = status;
    let poin = 0;
    if (status === "PASS") {
      if (alasan.length) efektif = "STALE";
      else {
        efektif = "PASS";
        poin = POIN_PER_KONTROL;
      }
    }
    if (!STATUS_EFEKTIF.includes(efektif)) efektif = "INVALID";
    perKontrol.set(id, { id, status, effective: efektif, points: poin, reasons: alasan, affected_by_bugs: [] });
  }

  // ---------- bug terbuka: membuka kembali kontrol terdampak ----------
  const reopen = new Map();
  if (doc.open_bugs !== undefined && !larik(doc.open_bugs)) errors.push("open_bugs harus array");
  const idBug = new Set();
  for (const [i, b] of (larik(doc.open_bugs) ? doc.open_bugs : []).entries()) {
    if (!objek(b)) {
      errors.push(`open_bugs[${i}]: bukan objek`);
      continue;
    }
    const label = teks(b.id) ? `open_bugs[${b.id}]` : `open_bugs[${i}]`;
    if (!teks(b.id)) errors.push(`${label}: id kosong`);
    else if (idBug.has(String(b.id).trim())) errors.push(`${label}: ID bug ganda`);
    else idBug.add(String(b.id).trim());

    const statusBug = teks(b.status) ? normal(b.status) : "open";
    if (!["open", "closed"].includes(statusBug)) errors.push(`${label}: status bug harus open/closed`);
    const severity = teks(b.severity) ? normal(b.severity) : "";
    if (!["blocker", "critical", "high", "medium", "low"].includes(severity)) {
      errors.push(`${label}: severity '${b.severity ?? ""}' tidak dikenal`);
    }
    if (!larik(b.affects) || b.affects.length === 0) {
      errors.push(`${label}: affects wajib daftar ID kontrol/syarat`);
      continue;
    }
    if (statusBug === "closed") continue;
    if (!["blocker", "critical", "high"].includes(severity)) continue;

    for (const a of b.affects) {
      const target = String(a ?? "").trim();
      let ids;
      if (target === "*") ids = RUBRIK.map((r) => r.id);
      else if (idDiharapkan.has(target)) ids = [target];
      else if (petaSyarat.has(target)) ids = [petaSyarat.get(target)];
      else {
        errors.push(`${label}: affects '${target}' tidak cocok dengan kontrol atau syarat mana pun`);
        continue;
      }
      for (const id of ids) {
        if (!reopen.has(id)) reopen.set(id, []);
        reopen.get(id).push(String(b.id).trim());
      }
    }
  }

  for (const [id, daftar] of reopen) {
    const entri = perKontrol.get(id);
    if (!entri) continue;
    entri.affected_by_bugs = daftar;
    entri.reasons.push(`bug terbuka: ${daftar.join(", ")}`);
    if (entri.effective === "PASS") {
      entri.effective = "REOPENED";
      entri.points = 0;
    }
  }

  return laporan(errors, warnings, perKontrol, final, expectSha, buildSha);
}

function laporan(errors, warnings, perKontrol, final, expectSha, buildSha) {
  const ringkasan = Object.fromEntries(STATUS_EFEKTIF.map((s) => [s, 0]));
  let skor = 0;
  for (const e of perKontrol.values()) {
    ringkasan[e.effective] = (ringkasan[e.effective] ?? 0) + 1;
    skor += e.points;
  }
  const semuaPass = RUBRIK.every((r) => perKontrol.get(r.id)?.effective === "PASS");
  const sah = errors.length === 0;
  const siap = sah && skor === MAKS_SKOR && semuaPass;

  const gerbang = { required: final, pass: false, reasons: [] };
  if (final) {
    if (!expectSha) gerbang.reasons.push("kandidat final tidak ditentukan; jalankan dengan --expect-sha <sha kandidat>");
    if (!sah) gerbang.reasons.push(`laporan tidak sah (${errors.length} masalah)`);
    if (!siap) gerbang.reasons.push(`belum siap: skor ${skor}/${MAKS_SKOR}`);
    gerbang.pass = gerbang.reasons.length === 0;
  }

  return {
    schema: 1,
    build_sha: buildSha,
    expected_sha: expectSha ?? null,
    valid: sah,
    score: skor,
    max_score: MAKS_SKOR,
    ready: siap,
    final: gerbang,
    summary: ringkasan,
    errors,
    warnings,
    controls: [...perKontrol.values()],
  };
}

export function exitCode(report, { final = false } = {}) {
  if (!report.valid) return 1;
  if (final) return report.final.pass ? 0 : 1;
  return 0;
}

export const USAGE = `Pemakaian: node scripts/release-score/check-score.mjs [opsi]

Opsi:
  --file <path>            Dokumen skor (default: RELEASE-SCORE.json)
  --evidence-root <dir>    Direktori acuan path bukti (default: direktori dokumen)
  --expect-sha <sha>       Kandidat yang diharapkan; tolak hasil untuk build lain
  --final                  Gerbang akhir: wajib 20 kontrol PASS sah pada kandidat
  --json                   Cetak laporan JSON lengkap
  --help                   Tampilkan bantuan

Exit: 0 = laporan sah (dan gerbang akhir lulus bila --final); 1 = tidak sah / gerbang gagal; 2 = argumen atau IO.

Aturan: 20 kontrol S01-S20 x 5 poin; hanya PASS sah bernilai 5, selain itu 0.
PASS wajib punya bukti ber-hash, pemeriksa independen, dan hasil untuk build ini
(atau warisan dengan cakupan identik yang diperiksa ulang).`;

export function main(argv = process.argv.slice(2), io = { log: console.log, error: console.error }) {
  const opsi = { file: "RELEASE-SCORE.json", evidenceRoot: null, expectSha: null, final: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const nilai = () => argv[++i];
    if (a === "--file") {
      const v = nilai();
      if (v === undefined) { io.error("--file butuh nilai."); return 2; }
      opsi.file = v;
    } else if (a === "--evidence-root") {
      const v = nilai();
      if (v === undefined) { io.error("--evidence-root butuh nilai."); return 2; }
      opsi.evidenceRoot = v;
    } else if (a === "--expect-sha") {
      const v = nilai();
      if (v === undefined) { io.error("--expect-sha butuh nilai."); return 2; }
      opsi.expectSha = v;
    } else if (a === "--final") {
      opsi.final = true;
    } else if (a === "--json") {
      opsi.json = true;
    } else if (a === "--help" || a === "-h") {
      io.log(USAGE);
      return 0;
    } else {
      io.error(`Argumen tidak dikenal: ${a}`);
      io.error(USAGE);
      return 2;
    }
  }

  let doc;
  try {
    doc = JSON.parse(readFileSync(opsi.file, "utf8"));
  } catch (err) {
    io.error(`Tidak dapat membaca ${opsi.file}: ${err.message}`);
    return 2;
  }

  const report = evaluateScore(doc, {
    evidenceRoot: opsi.evidenceRoot ?? dirname(resolve(opsi.file)),
    expectSha: opsi.expectSha,
    final: opsi.final,
  });
  if (opsi.json) io.log(JSON.stringify(report, null, 2));
  else cetakLaporan(report, opsi.final, io.log);
  return exitCode(report, { final: opsi.final });
}

function cetakLaporan(r, final, log) {
  log(`RELEASE-SCORE: ${r.controls.length}/${RUBRIK.length} kontrol | skor ${r.score}/${r.max_score} | siap: ${r.ready ? "YA" : "TIDAK"}`);
  log(`Status efektif: ${STATUS_EFEKTIF.map((s) => `${s}=${r.summary[s] ?? 0}`).join(" ")}`);
  for (const c of r.controls) {
    log(`  ${c.id} ${String(c.effective).padEnd(8)} ${c.points}/${POIN_PER_KONTROL}${c.reasons.length ? `  ${c.reasons.join("; ")}` : ""}`);
  }
  for (const w of r.warnings) log(`PERINGATAN: ${w}`);
  if (r.errors.length) {
    log(`LAPORAN TIDAK SAH: ${r.errors.length} masalah`);
    for (const e of r.errors) log(`- ${e}`);
  } else {
    log(`LAPORAN SAH${r.ready ? "" : " (belum siap)"}.`);
  }
  if (final) {
    log(r.final.pass ? "GERBANG AKHIR: LULUS pada kandidat yang diuji." : `GERBANG AKHIR: TIDAK LULUS (${r.final.reasons.join("; ")}).`);
  }
}

const dijalankanLangsung =
  process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (dijalankanLangsung) process.exitCode = main();
