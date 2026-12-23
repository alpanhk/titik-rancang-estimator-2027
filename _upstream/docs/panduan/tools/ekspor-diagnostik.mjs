#!/usr/bin/env node
// Ekspor diagnostik tersaring untuk Titik Rancang Estimator 2027 (mandat R7).
//
// Tujuan: memberi dukungan teknis informasi yang cukup untuk menilai masalah
// TANPA memuat isi proyek, identitas pelanggan, harga, catatan, atau kunci
// lisensi. Prinsipnya allowlist: hanya bidang yang ditulis eksplisit di bawah
// yang keluar; nilai dari berkas masukan tidak pernah disalin apa adanya.
//
// Pemakaian:
//   node docs/panduan/tools/ekspor-diagnostik.mjs
//   node docs/panduan/tools/ekspor-diagnostik.mjs --project <berkas.json> --out <diagnostik.json>
//
// Keluar 0 bila laporan diagnostik berhasil dibuat (termasuk saat berkas proyek
// tidak terbaca), 2 untuk kesalahan pemakaian argumen.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const ALAT = "ekspor-diagnostik";
export const VERSI = "1.0";
export const PEMBERITAHUAN =
  "Diagnostik tersaring: tidak memuat isi proyek, nama/identitas pelanggan, harga, catatan, atau kunci lisensi. " +
  "Hanya metadata lingkungan, jumlah struktur, dan sidik jari berkas.";

// Bidang info proyek yang boleh DILAPORKAN KEBERADAANNYA saja (true/false).
const INFO_FIELDS = [
  "name", "lokasi", "tahun", "pemilik", "sumberHarga", "acuan",
  "overhead", "profit", "ppn", "durasi", "minggu", "luas", "lantai",
];

// Kunci proyek yang dikenal. Selain daftar ini hanya DIHITUNG, namanya tidak
// pernah ditulis karena nama kunci buatan pengguna bisa memuat data pribadi.
const PROYEK_KEYS = [
  "id", "info", "items", "notes", "sched", "prog", "act", "hasModel", "sample",
  "multiRab", "sheets", "revision", "priceTraces", "priceOv", "snapshotProyek",
  "customResources", "customAhsp", "bbs", "meta",
];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const count = (v) => (Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : null);

/** Ganti direktori rumah dan nama pengguna dengan penanda. */
export function redactPath(p, { home = os.homedir(), user = (() => { try { return os.userInfo().username; } catch { return ""; } })() } = {}) {
  if (typeof p !== "string") return "";
  let out = p;
  if (home) out = out.split(home).join("<rumah>");
  if (user && user.length >= 3) out = out.split(user).join("<pengguna>");
  out = out.replace(/\b[A-Za-z]:\\Users\\[^\\]+/gi, "<rumah>");
  return out;
}

function localeInfo() {
  try {
    const o = Intl.DateTimeFormat().resolvedOptions();
    return { locale: o.locale ?? null, zonaWaktu: o.timeZone ?? null };
  } catch {
    return { locale: null, zonaWaktu: null };
  }
}

function gitHead(root) {
  try {
    const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", timeout: 5000, windowsHide: true });
    const sha = (r.stdout ?? "").trim();
    return r.status === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

function appPackage(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "app", "next", "package.json"), "utf8"));
    return {
      nama: typeof pkg.name === "string" ? pkg.name : null,
      versi: typeof pkg.version === "string" ? pkg.version : null,
    };
  } catch {
    return { nama: null, versi: null };
  }
}

/**
 * Ringkasan lingkungan. Tidak ada path berkas, nama pengguna, atau variabel
 * lingkungan lain yang ikut.
 */
export function ringkasLingkungan({ root = process.cwd(), now = new Date() } = {}) {
  const loc = localeInfo();
  return {
    platform: process.platform,
    rilis: os.release(),
    arsitektur: process.arch,
    node: process.versions.node,
    locale: loc.locale,
    zonaWaktu: loc.zonaWaktu,
    waktu: now.toISOString(),
    aplikasi: appPackage(root),
    repo: { head: gitHead(root) },
  };
}

/**
 * Ringkasan satu berkas JSON proyek/lisensi. Nilai isi proyek tidak pernah
 * disalin; hanya bentuk, jumlah, dan keberadaan bidang yang dilaporkan.
 */
export function ringkasBerkas(raw, { home } = {}) {
  const teks = typeof raw === "string" ? raw : String(raw ?? "");
  const buf = Buffer.from(teks, "utf8");
  const dasar = {
    ukuranByte: buf.length,
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
  };
  let data;
  try {
    data = JSON.parse(teks);
  } catch {
    // JANGAN pernah menulis pesan galat JSON.parse: Node menyertakan potongan
    // isi berkas di dalam pesannya.
    return { ...dasar, status: "tidak-terbaca", galat: "JSON tidak dapat diurai" };
  }
  if (!isObj(data)) return { ...dasar, status: "bukan-objek" };

  // Berkas lisensi: cukup ketahui bahwa itu amplop lisensi. Payload, tanda
  // tangan, keyId, dan identitas pelanggan tidak dibaca sama sekali.
  if (data.format === "tr-license/1") {
    return {
      ...dasar,
      status: "berkas-lisensi",
      catatan: "Isi lisensi (payload, tanda tangan, keyId, identitas) tidak dibaca dan tidak diekspor.",
    };
  }

  const amplop = isObj(data.project) && "schema" in data;
  const proyek = amplop ? data.project : data;
  if (!isObj(proyek)) return { ...dasar, status: "bukan-proyek" };

  const info = isObj(proyek.info) ? proyek.info : {};
  const infoFieldHadir = {};
  for (const f of INFO_FIELDS) infoFieldHadir[f] = Object.prototype.hasOwnProperty.call(info, f);

  const kunci = Object.keys(proyek);
  const kunciDikenalHadir = {};
  for (const k of PROYEK_KEYS) kunciDikenalHadir[k] = kunci.includes(k);

  const multi = isObj(proyek.multiRab) ? proyek.multiRab : null;
  const nodes = multi && Array.isArray(multi.nodes) ? multi.nodes : [];
  const nodeCount = { lokasi: 0, gedung: 0, rab: 0, lain: 0 };
  for (const n of nodes) {
    const kind = isObj(n) && typeof n.kind === "string" ? n.kind : "";
    if (kind === "lokasi" || kind === "gedung" || kind === "rab") nodeCount[kind] += 1;
    else nodeCount.lain += 1;
  }

  const items = Array.isArray(proyek.items) ? proyek.items : [];
  let grup = 0;
  let item = 0;
  for (const it of items) {
    if (!isObj(it)) continue;
    if (it.type === "group") grup += 1;
    else if (it.type === "item") item += 1;
  }

  return {
    ...dasar,
    status: "ringkas",
    amplop: amplop
      ? {
          ada: true,
          adaApp: typeof data.app === "string",
          adaSchema: "schema" in data,
          adaProject: true,
        }
      : { ada: false, adaApp: false, adaSchema: false, adaProject: false },
    schema: isNum(amplop ? data.schema : proyek.schema) ? (amplop ? data.schema : proyek.schema) : null,
    versiMulti: multi && isNum(multi.version) ? multi.version : null,
    multiRab: multi
      ? { ada: true, node: nodeCount, sheet: count(multi.sheets) ?? 0 }
      : { ada: false, node: nodeCount, sheet: 0 },
    hitung: {
      pekerjaan: items.length,
      grup,
      item,
      catatan: count(proyek.notes),
      jadwal: count(proyek.sched),
      progres: count(proyek.prog),
      aktivitas: count(proyek.act),
    },
    hasModel: proyek.hasModel === true,
    infoFieldHadir,
    kunciDikenalHadir,
    kunciTakDikenal: kunci.filter((k) => !PROYEK_KEYS.includes(k)).length,
  };
}

/** Bangun laporan diagnostik lengkap (objek siap-JSON). */
export function buatDiagnostik({ root = process.cwd(), projectPath = null, now = new Date(), home } = {}) {
  const laporan = {
    alat: ALAT,
    versi: VERSI,
    dibuat: now.toISOString(),
    pemberitahuan: PEMBERITAHUAN,
    lingkungan: ringkasLingkungan({ root, now }),
  };
  if (!projectPath) return laporan;
  try {
    const raw = fs.readFileSync(projectPath, "utf8");
    laporan.proyek = ringkasBerkas(raw, { home });
  } catch (e) {
    const kode = e && typeof e === "object" && "code" in e ? String(e.code) : "GALAT";
    laporan.proyek = { status: "tidak-dapat-dibaca", galat: kode, berkas: redactPath(projectPath, { home }) };
  }
  return laporan;
}

function parseArgs(argv) {
  const out = { project: null, out: null, root: process.cwd(), help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--project" || a === "--out" || a === "--root") {
      const v = argv[i + 1];
      if (!v) throw new Error(`Nilai untuk ${a} tidak ada`);
      if (a === "--project") out.project = v;
      else if (a === "--out") out.out = v;
      else out.root = v;
      i += 1;
    } else throw new Error(`Argumen tidak dikenal: ${a}`);
  }
  return out;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`Pemakaian: node ekspor-diagnostik.mjs [--project <berkas>] [--out <berkas>] [--root <dir>]\n${e.message}`);
    process.exit(2);
  }
  if (args.help) {
    console.log("Pemakaian: node ekspor-diagnostik.mjs [--project <berkas>] [--out <berkas>] [--root <dir>]");
    return;
  }
  const laporan = buatDiagnostik({ root: args.root, projectPath: args.project });
  const teks = `${JSON.stringify(laporan, null, 2)}\n`;
  if (args.out) {
    fs.writeFileSync(args.out, teks, "utf8");
    console.log(`Diagnostik tersaring ditulis: ${redactPath(args.out)}`);
  } else {
    process.stdout.write(teks);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
