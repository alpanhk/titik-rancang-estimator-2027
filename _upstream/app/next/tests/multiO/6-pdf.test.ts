// Uji O6 PDF offline: daftar isi, bookmark, footer, pagination tanpa halaman kosong,
// dan PDF terpisah per gedung. PDF dibaca ulang secara struktural (bukan hanya header).
import { test } from "node:test";
import assert from "node:assert/strict";
import { terbilang } from "@/core/format";
import { sheetsForScope, totalsOf } from "@/domain/multiO6model";
import type { Project } from "@/domain/types";
import { buildBuildingPdfs, buildMultiPdf } from "@/panels/multiO6pdf";
import { projectOf, multiFixture, sheetA } from "./6-fixture";

const asText = (bytes: Uint8Array): string => Buffer.from(bytes).toString("latin1");

function pages(text: string): number {
  return (text.match(/\/Type \/Page\b/g) ?? []).length;
}

function streams(text: string): string[] {
  return [...text.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]);
}

function tjStrings(stream: string): string[] {
  return [...stream.matchAll(/\(((?:\\.|[^)])*)\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, "$1"));
}

test("O6-P01 PDF gabungan: halaman terhitung, footer, semua halaman berisi (tanpa halaman kosong)", () => {
  const res = buildMultiPdf(multiFixture(), "semua");
  const text = asText(res.bytes);
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.equal(pages(text), res.pageCount);
  assert.ok(res.pageCount >= 3, `TOC + isi minimal 3 halaman, ada ${res.pageCount}`);
  const ss = streams(text);
  assert.equal(ss.length, res.pageCount, "satu content stream per halaman");
  for (const [i, s] of ss.entries()) {
    assert.ok(s.trim().length > 0, `stream halaman ${i + 1} tidak kosong`);
    assert.ok(tjStrings(s).length >= 3, `halaman ${i + 1} berisi teks isi + footer, bukan halaman kosong`);
  }
  assert.ok(text.includes(`Halaman 1 / ${res.pageCount}`));
  assert.ok(text.includes(`Halaman ${res.pageCount} / ${res.pageCount}`));
});

test("O6-P02 daftar isi dan bookmark: nomor halaman TOC = halaman bookmark sebenarnya", () => {
  const res = buildMultiPdf(multiFixture(), "semua");
  const text = asText(res.bytes);
  assert.ok(text.includes("/Outlines"));
  assert.match(text, /\/Type \/Outlines/);
  assert.ok(res.tocPages >= 1);
  for (const b of res.bookmarks) assert.ok(text.includes(`/Title (${b.title})`), `judul bookmark ${b.title}`);
  const toc = tjStrings(streams(text)[0]);
  assert.equal(toc[0], "Daftar Isi");
  const pairs = toc.slice(1, 1 + res.bookmarks.length * 2);
  res.bookmarks.forEach((b, i) => {
    assert.equal(pairs[i * 2], b.title);
    assert.equal(Number(pairs[i * 2 + 1]), b.page, `TOC ${b.title} menunjuk halaman ${b.page}`);
  });
  const pageNumbers = res.bookmarks.map((b) => b.page);
  assert.deepEqual(pageNumbers, [...pageNumbers].sort((a, b) => a - b), "bookmark urut naik");
});

test("O6-P03 PDF terpisah per gedung: hanya isi gedung itu, nama berkas aman", () => {
  const all = buildBuildingPdfs(multiFixture(), "semua");
  assert.deepEqual(all.map((b) => b.name), ["Gedung Gedung Simulasi A", "Gedung Serbaguna"]);
  assert.deepEqual(all.map((b) => b.sheetCount), [3, 1]);
  const first = asText(all[0].bytes);
  assert.ok(first.startsWith("%PDF-1.4"));
  assert.ok(!first.includes("/Title (Gedung Serbaguna)"), "PDF gedung A tidak memuat bookmark gedung B");
  assert.ok(all[1].bytes[0] === 0x25);
  for (const b of all) {
    assert.ok(b.fileName.endsWith(".pdf"));
    assert.ok(!/[\\/:*?"<>|]/.test(b.fileName), `nama berkas aman: ${b.fileName}`);
    assert.equal(pages(asText(b.bytes)), b.pageCount);
  }
});

test("O6-P04 proyek tunggal pendek = tepat satu halaman (tanpa halaman ekor kosong)", () => {
  const res = buildMultiPdf(sheetA(), "semua");
  assert.equal(res.bookmarks.length, 1);
  assert.equal(res.tocPages, 0, "satu bagian tidak perlu halaman daftar isi");
  assert.equal(res.pageCount, 1);
  const text = asText(res.bytes);
  assert.equal(pages(text), 1);
  assert.ok(!text.includes("/Type /Outlines") || text.includes("/Count 1"));
});

test("O6-P05 tabel panjang: header diulang tiap halaman, halaman tetap berisi, TOC stabil", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({
    id: `L-${i}`,
    level: 1,
    type: "item" as const,
    name: `Pekerjaan panjang ${i + 1}`,
    unit: "m3",
    qty: 1,
    price: 1000 + i,
  }));
  const big = projectOf("P-PANJANG", "Proyek Panjang", [{ id: "G", level: 0, type: "group", name: "Bab Panjang" }, ...rows]);
  // Dua RAB agar daftar isi ikut diuji pada tabel panjang.
  const wrapped = {
    ...big,
    multiRab: {
      version: 1 as const,
      activeId: "R1",
      nodes: [
        { id: "R1", parentId: null, kind: "rab" as const, name: "RAB Besar" },
        { id: "R2", parentId: null, kind: "rab" as const, name: "RAB Kecil" },
      ],
      sheets: { R2: sheetA() },
    },
  };
  const res = buildMultiPdf(wrapped, "semua");
  assert.ok(res.pageCount > 3);
  const text = asText(res.bytes);
  const allTj = streams(text).flatMap(tjStrings);
  const headerCount = allTj.filter((s) => s === "Uraian").length;
  assert.ok(headerCount >= 2, "header tabel diulang pada halaman lanjutan");
  for (const s of streams(text)) assert.ok(tjStrings(s).length >= 3);
  const toc = tjStrings(streams(text)[0]);
  assert.equal(toc[0], "Daftar Isi");
  const pairs = toc.slice(1, 1 + res.bookmarks.length * 2);
  res.bookmarks.forEach((b, i) => {
    assert.equal(pairs[i * 2], b.title);
    assert.equal(Number(pairs[i * 2 + 1]), b.page);
  });
});

/** Fixture dengan sheet R2 ("Arsitektur") dihapus: node-nya masih ada di pohon. */
function multiTanpaSheetR2(): Project {
  const p = multiFixture();
  const m = p.multiRab!;
  const { R2: _dibuang, ...sheets } = m.sheets;
  void _dibuang;
  return { ...p, multiRab: { ...m, sheets } };
}

/** Fixture dengan sheet R4 dihapus: satu-satunya RAB di Gedung Serbaguna (G2). */
function multiTanpaSheetR4(): Project {
  const p = multiFixture();
  const m = p.multiRab!;
  const { R4: _dibuang, ...sheets } = m.sheets;
  void _dibuang;
  return { ...p, multiRab: { ...m, sheets } };
}

test("O6-P06 lembar rusak dalam lingkup memblokir PDF gabungan dan PDF per gedung secara utuh", () => {
  const broken = multiTanpaSheetR2();
  assert.throws(() => buildMultiPdf(broken, "semua"), /Arsitektur/, "penahan menyebut lembar");
  assert.throws(() => buildMultiPdf(broken, "gedung:G1"), /R2/);
  assert.equal(buildMultiPdf(broken, "rab:R1").bytes[0], 0x25, "satu lembar baik tetap bisa diekspor");
  assert.equal(buildBuildingPdfs(broken, "semua", "G2").length, 1, "gedung baik tidak tertahan gedung lain");
  assert.equal(buildBuildingPdfs(broken, "semua", "G2")[0].name, "Gedung Serbaguna");
  assert.throws(() => buildBuildingPdfs(broken, "semua", "G1"), /Arsitektur/);
  assert.throws(() => buildBuildingPdfs(broken, "semua"), /Arsitektur/, "tanpa onlyId seluruh panggilan gagal, bukan daftar parsial");
});

test("O6-P08 kelompok satu RAB hilang: buildBuildingPdfs menolak utuh menyebut lembar, bukan daftar parsial/kosong", () => {
  const broken = multiTanpaSheetR4();
  // Tanpa onlyId: kelompok G2 kosong tidak boleh dilewati diam-diam (daftar
  // parsial berisi G1 saja) — seluruh panggilan gagal dan menyebut R4.
  assert.throws(() => buildBuildingPdfs(broken, "semua"), /R4/, "tanpa onlyId penahan menyebut node R4");
  assert.throws(() => buildBuildingPdfs(broken, "semua"), /tidak punya sheet/, "alasan penahan menyebut sheet hilang");
  // Dengan onlyId kelompok rusak itu: bukan daftar kosong tanpa penjelasan.
  assert.throws(() => buildBuildingPdfs(broken, "semua", "G2"), /R4/);
  // Lingkup gedung/RAB/disiplin yang hanya berisi R4 yang hilang juga menolak.
  assert.throws(() => buildBuildingPdfs(broken, "gedung:G2"), /R4/);
  assert.throws(() => buildBuildingPdfs(broken, "gedung:G2", "G2"), /R4/);
  assert.throws(() => buildBuildingPdfs(broken, "rab:R4"), /R4/);
  assert.throws(() => buildBuildingPdfs(broken, "disiplin:Struktur", "G2"), /R4/);
  // PDF gabungan pada lingkup yang satu-satunya RAB-nya hilang menyebut lembar yang sama.
  assert.throws(() => buildMultiPdf(broken, "gedung:G2"), /R4/);
  assert.throws(() => buildMultiPdf(broken, "rab:R4"), /R4/);
  // Gedung baik di luar onlyId tidak tertahan kelompok kosong ini.
  assert.equal(buildBuildingPdfs(broken, "semua", "G1").length, 1);
  assert.equal(buildBuildingPdfs(broken, "semua", "G1")[0].name, "Gedung Gedung Simulasi A");
});

test("O6-P07 angka resmi PDF: dasar, selisih, total resmi (bulat) dan terbilang dari snapshot kanonis yang sama", () => {
  const p = multiFixture();
  const refs = sheetsForScope(p, "semua");
  const grand = refs.reduce((s, r) => s + (totalsOf(r.project)?.summary.bulat ?? 0), 0);
  const res = buildMultiPdf(p, "semua");
  const allTj = streams(asText(res.bytes)).flatMap(tjStrings).join(" ");
  for (const label of ["Total sebelum pembulatan", "Pembulatan (selisih)", "Total resmi setelah pembulatan (Dibulatkan)"]) {
    assert.ok(allTj.includes(label), `label ${label} tampil`);
  }
  assert.ok(allTj.includes(`Terbilang total resmi: ${terbilang(grand)}`), "terbilang sampul = Σ bulat kanonis");
  const t0 = totalsOf(refs[0].project);
  assert.ok(t0);
  assert.ok(allTj.includes(`Terbilang: ${terbilang(t0.summary.bulat)}`), "terbilang rincian lembar pertama = bulatnya");

  const perGedung = buildBuildingPdfs(p, "semua");
  const tR4 = totalsOf(refs[3].project);
  assert.ok(tR4);
  const tjGedungB = streams(asText(perGedung[1].bytes)).flatMap(tjStrings).join(" ");
  assert.ok(tjGedungB.includes(`Terbilang total resmi: ${terbilang(tR4.summary.bulat)}`), "PDF per gedung: terbilang = bulat gedung itu");
});
