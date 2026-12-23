// Uji pembaca IFC asli (web-ifc): geometri murni + integrasi berkas STEP contoh.
// Fixture tests/fixtures/contoh-struktur.ifc adalah berkas kecil buatan tangan
// (balok baja, kolom, pelat, fondasi; satuan mm) — ganti dengan ekspor Tekla/
// ArchiCAD/Revit nyata bila tersedia untuk uji tambahan.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import {
  deteksiBaja, dimensiDariKotak, kategoriDariKelas, keMeter, kotakDariVertices, kotakKeSumbuZ, ringkasKuantitas,
} from "@/bim/geometri";
import { muatIfc, muatIfcDariCallback } from "@/bim/ifc";
import { measureEl, modelForProject } from "@/domain/bim";
import type { Project } from "@/domain/types";

const dekat = (a: number, b: number, e = 0.01) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const fixture = () => new Uint8Array(readFileSync(resolve(process.cwd(), "tests/fixtures/contoh-struktur.ifc")));

test("geometri: kelas IFC → kategori estimator", () => {
  assert.equal(kategoriDariKelas("IFCBEAM"), "Balok");
  assert.equal(kategoriDariKelas("ifcslabelementedcase"), "Pelat");
  assert.equal(kategoriDariKelas("IFCFOOTING"), "Pondasi");
  assert.equal(kategoriDariKelas("IFCWALLSTANDARDCASE"), "Dinding");
  assert.equal(kategoriDariKelas("IFCDOOR"), "Lainnya");
});

test("geometri: deteksi baja lintas bahasa (steel|baja|stahl|acero)", () => {
  assert.ok(deteksiBaja("Baja ST 37"));
  assert.ok(deteksiBaja("Structural STEEL S355"));
  assert.ok(deteksiBaja("Stahl-Profil"));
  assert.ok(deteksiBaja("acero corrugado"));
  assert.ok(!deteksiBaja("beton bertulang", "CAST_IN_PLACE"));
  assert.ok(!deteksiBaja(undefined, null));
});

test("geometri: dimensi dari kotak per kategori", () => {
  const k = { min: [0, 0, 3] as [number, number, number], max: [6, 0.3, 3.5] as [number, number, number] };
  const balok = dimensiDariKotak("Balok", k);
  dekat(balok.len, 6); dekat(balok.b, 0.3); dekat(balok.h, 0.5);
  const kolom = dimensiDariKotak("Kolom", { min: [0, 0, 0] as [number, number, number], max: [0.4, 0.5, 3.4] as [number, number, number] });
  dekat(kolom.len, 3.4); dekat(kolom.b, 0.4); dekat(kolom.h, 0.5);
  const pelat = dimensiDariKotak("Pelat", { min: [0, 0, 3.65] as [number, number, number], max: [6, 5, 3.77] as [number, number, number] });
  dekat(pelat.len, 6); dekat(pelat.b, 5); dekat(pelat.h, 0.12);
});

test("geometri: kotak dari vertex dengan matriks translasi+rotasi 90°", () => {
  // Kotak lokal x:0..2, y:0..1, z:0..0.5; matriks memutar X→Y lalu geser (10,20,30).
  const verts = [0, 0, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0.5];
  const m = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 10, 20, 30, 1];
  const k = kotakDariVertices(verts, m);
  assert.ok(k);
  dekat(k.min[0], 9); dekat(k.max[0], 10);
  dekat(k.min[1], 20); dekat(k.max[1], 22);
  dekat(k.min[2], 30); dekat(k.max[2], 30.5);
  assert.equal(kotakDariVertices([]), null);
  // Kernel Y-up (x, tinggi, −y) → Z-up IFC (x, y, tinggi)
  const z = kotakKeSumbuZ({ min: [-3, 3, -0.3], max: [3, 3.5, 0] });
  dekat(z.min[1], 0); dekat(z.max[1], 0.3); dekat(z.min[2], 3); dekat(z.max[2], 3.5);
});

test("geometri: konversi satuan dan ringkasan kuantitas (Net menang atas Gross)", () => {
  dekat(keMeter(1500, "MILLI"), 1.5);
  dekat(keMeter(2.5, null), 2.5);
  dekat(keMeter(3, "CENTI"), 0.03);
  const q = ringkasKuantitas([
    { nama: "GrossVolume", jenis: "volume", nilai: 10 },
    { nama: "NetVolume", jenis: "volume", nilai: 9 },
    { nama: "Length", jenis: "panjang", nilai: 6 },
  ]);
  dekat(q.volume!, 9);
  dekat(q.panjang!, 6);
});

test("IFC asli: fixture STEP (mm) → elemen ModelElement berdimensi meter", async () => {
  const hasil = await muatIfc(fixture());
  assert.match(hasil.skema, /IFC4/);
  const perKat = (c: string) => hasil.elemen.filter((e) => e.cat === c);
  assert.equal(perKat("Balok").length, 1, JSON.stringify(hasil.elemen.map((e) => e.cat)));
  assert.equal(perKat("Kolom").length, 1);
  assert.equal(perKat("Pelat").length, 1);
  assert.equal(perKat("Pondasi").length, 1);

  const balok = perKat("Balok")[0];
  dekat(balok.len, 6, 0.02); dekat(balok.b, 0.3, 0.02); dekat(balok.h, 0.5, 0.02);
  assert.equal(balok.level, "Lantai 1");
  assert.equal(balok.material, "Baja ST 37");
  dekat(hasil.kuantitas[balok.id]?.volume!, 0.9, 0.001);

  const kolom = perKat("Kolom")[0];
  dekat(kolom.len, 3.4, 0.02); dekat(kolom.b, 0.4, 0.02); dekat(kolom.h, 0.4, 0.02);

  const pelat = perKat("Pelat")[0];
  dekat(pelat.len, 6, 0.02); dekat(pelat.b, 5, 0.02); dekat(pelat.h, 0.12, 0.02);
  dekat(hasil.kuantitas[pelat.id]?.luas!, 30, 0.01);

  const fondasi = perKat("Pondasi")[0];
  dekat(fondasi.len, 1.6, 0.02); dekat(fondasi.h, 0.4, 0.02);

  // Integrasi: modelForProject memakai elemen ini, dan QTO beton menjumlahkan
  // volume kotak yang sama dengan Qto fixture (0,9 + 0,544 + 3,6 + 1,024 m³).
  const proyek = { bim: { source: "ifc-step", revision: 1, elements: hasil.elemen } } as unknown as Project;
  const model = modelForProject(proyek);
  assert.equal(model.length, 4);
  const totalBeton = model.reduce((s, e) => s + measureEl(e, "beton"), 0);
  dekat(totalBeton, 6.068, 0.05);
});

test("IFC asli: OpenModelFromCallback membaca byte yang sama", async () => {
  const data = fixture();
  const hasil = await muatIfcDariCallback((offset, size) => data.subarray(offset, offset + size));
  assert.equal(hasil.elemen.length, 4);
  assert.ok(hasil.elemen.some((e) => e.cat === "Balok" && e.material === "Baja ST 37"));
});

test("IFC asli: berkas bukan STEP ditolak dengan pesan jelas", async () => {
  await assert.rejects(() => muatIfc(new TextEncoder().encode("bukan berkas ifc sama sekali")), /gagal membuka berkas/);
});
