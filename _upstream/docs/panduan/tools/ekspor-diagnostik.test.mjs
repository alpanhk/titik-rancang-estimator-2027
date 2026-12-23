// Uji ekspor diagnostik tersaring (mandat R7).
// Dijalankan tanpa dependensi: node --test docs/panduan/tools/ekspor-diagnostik.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buatDiagnostik, ringkasBerkas, ringkasLingkungan } from "./ekspor-diagnostik.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, "ekspor-diagnostik.mjs");

// Penanda rahasia: tidak satu pun boleh muncul di keluaran diagnostik.
const MARK = {
  pelanggan: "Budi Santoso Rahasia",
  proyek: "Gedung Rahasia Klien",
  lisensi: "SECRET-LICENSE-KEY-123",
  harga: "987654321",
  catatan: "CATATAN-PRIBADI-JANGAN-KELUAR",
  kunciAneh: "NAMA-KUNCI-PRIBADI",
};

function proyekContoh() {
  return {
    app: "Titik Rancang Estimator NEXT",
    schema: 7,
    exportedAt: "2026-12-19T00:00:00.000Z",
    generator: "contoh",
    note: "catatan amplop",
    project: {
      id: "P-RAHASIA-1",
      info: { name: MARK.proyek, lokasi: "Kota Rahasia", pemilik: MARK.pelanggan, tahun: 2026, overhead: 5, profit: 10, ppn: 11 },
      items: [
        { id: "G1", level: 0, type: "group", name: "PEKERJAAN RAHASIA" },
        { id: "I1", level: 1, type: "item", name: "Pekerjaan rahasia", unit: "m3", price: 987654321 },
        { id: "I2", level: 1, type: "item", name: "Pekerjaan rahasia dua", unit: "m2", ahsp: "X.01" },
      ],
      notes: { I1: MARK.catatan },
      sched: { G1: { start: 0, dur: 3 } },
      prog: { I1: 50 },
      act: {},
      hasModel: false,
      multiRab: {
        version: 1,
        activeId: "R-1",
        nodes: [
          { id: "L1", parentId: null, kind: "lokasi", name: "Lokasi Rahasia" },
          { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Rahasia" },
          { id: "R-1", parentId: "G1", kind: "rab", name: "RAB Rahasia" },
          { id: "R-2", parentId: "G1", kind: "rab", name: "RAB Rahasia 2" },
        ],
        sheets: {
          "R-1": { id: "S1", info: { name: MARK.proyek }, items: [] },
          "R-2": { id: "S1", info: { name: MARK.proyek }, items: [] },
        },
      },
      [MARK.kunciAneh]: { rahasia: true },
    },
  };
}

function semuaTeks(obj) {
  return JSON.stringify(obj);
}

test("proyek sintetis: tidak ada isi proyek, identitas, harga, catatan, atau kunci yang bocor", () => {
  const ringkas = ringkasBerkas(JSON.stringify(proyekContoh()));
  const teks = semuaTeks(ringkas);
  for (const [label, nilai] of Object.entries(MARK)) {
    assert.ok(!teks.includes(nilai), `penanda ${label} bocor: ${nilai}`);
  }
  assert.equal(ringkas.status, "ringkas");
  assert.equal(ringkas.schema, 7);
  assert.equal(ringkas.hitung.pekerjaan, 3);
  assert.equal(ringkas.hitung.grup, 1);
  assert.equal(ringkas.hitung.item, 2);
  assert.equal(ringkas.hitung.catatan, 1);
  assert.equal(ringkas.hitung.jadwal, 1);
  assert.equal(ringkas.hitung.progres, 1);
  assert.equal(ringkas.multiRab.ada, true);
  assert.equal(ringkas.multiRab.node.lokasi, 1);
  assert.equal(ringkas.multiRab.node.gedung, 1);
  assert.equal(ringkas.multiRab.node.rab, 2);
  assert.equal(ringkas.multiRab.sheet, 2);
  assert.equal(ringkas.kunciTakDikenal, 1, "kunci tak dikenal hanya dihitung");
  assert.equal(ringkas.infoFieldHadir.name, true);
  assert.equal(ringkas.infoFieldHadir.pemilik, true);
  assert.equal(ringkas.infoFieldHadir.acuan, false);
});

test("bidang info hanya dilaporkan keberadaannya, bukan nilainya", () => {
  const ringkas = ringkasBerkas(JSON.stringify(proyekContoh()));
  assert.equal(typeof ringkas.infoFieldHadir.name, "boolean");
  assert.ok(!Object.values(ringkas.infoFieldHadir).some((v) => typeof v === "string"));
});

test("berkas lisensi: payload, tanda tangan, keyId dan identitas tidak dibaca", () => {
  const lisensi = {
    format: "tr-license/1",
    keyId: "KUNCI-RAHASIA",
    payload: Buffer.from(JSON.stringify({ customer: { name: MARK.pelanggan } })).toString("base64url"),
    signature: "tanda-tangan-rahasia",
  };
  const ringkas = ringkasBerkas(JSON.stringify(lisensi));
  const teks = semuaTeks(ringkas);
  assert.equal(ringkas.status, "berkas-lisensi");
  for (const nilai of [MARK.pelanggan, "KUNCI-RAHASIA", "tanda-tangan-rahasia", lisensi.payload]) {
    assert.ok(!teks.includes(nilai), `isi lisensi bocor: ${nilai}`);
  }
});

test("JSON rusak: pesan parser yang memuat potongan isi tidak diteruskan", () => {
  const rusak = `{"project": {"info": {"name": "${MARK.proyek}"`;
  const ringkas = ringkasBerkas(rusak);
  const teks = semuaTeks(ringkas);
  assert.equal(ringkas.status, "tidak-terbaca");
  assert.ok(!teks.includes(MARK.proyek), "potongan isi dari pesan JSON.parse bocor");
  assert.ok(ringkas.sha256 && ringkas.ukuranByte > 0);
});

test("lingkungan: tidak memuat path kerja, nama pengguna, atau variabel lingkungan", () => {
  const env = ringkasLingkungan({ root: process.cwd() });
  const teks = semuaTeks(env);
  assert.ok(!teks.includes(process.cwd()), "path kerja bocor");
  const user = (() => { try { return os.userInfo().username; } catch { return ""; } })();
  if (user.length >= 3) assert.ok(!teks.includes(user), "nama pengguna bocor");
  assert.equal(env.platform, process.platform);
  assert.equal(typeof env.node, "string");
});

test("CLI: --project dan --out menghasilkan berkas diagnostik tanpa rahasia (exit 0)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diag-r7-"));
  try {
    const proyek = path.join(dir, "proyek.trnext.json");
    const keluar = path.join(dir, "diagnostik.json");
    fs.writeFileSync(proyek, JSON.stringify(proyekContoh()), "utf8");
    const r = spawnSync(process.execPath, [SCRIPT, "--project", proyek, "--out", keluar], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const teks = fs.readFileSync(keluar, "utf8");
    for (const nilai of Object.values(MARK)) assert.ok(!teks.includes(nilai), `penanda bocor lewat CLI: ${nilai}`);
    const laporan = JSON.parse(teks);
    assert.equal(laporan.alat, "ekspor-diagnostik");
    assert.equal(laporan.proyek.status, "ringkas");
    assert.equal(laporan.proyek.schema, 7);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: argumen tidak dikenal keluar 2", () => {
  const r = spawnSync(process.execPath, [SCRIPT, "--tidak-ada"], { encoding: "utf8" });
  assert.equal(r.status, 2);
});

test("buatDiagnostik tanpa proyek tetap memberi laporan lingkungan yang sah", () => {
  const laporan = buatDiagnostik({ root: process.cwd() });
  assert.equal(laporan.alat, "ekspor-diagnostik");
  assert.equal(laporan.proyek, undefined);
  assert.match(laporan.pemberitahuan, /tidak memuat isi proyek/i);
});
