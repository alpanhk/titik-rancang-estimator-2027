// Uji asap UI O7: render statis MultiKendali (tanpa DOM/WebView2) memastikan
// panel tidak melempar dan bagian utama hadir. Ini BUKAN bukti perilaku WebView2.
// Jalankan: node tests/run-report-group.mjs tests/multiO/7-ui.test.ts
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server.browser";
import { MultiKendali } from "@/panels/MultiKendali";
import { setUi } from "@/state/ui";
import type { Project, WorkItem } from "@/domain/types";

// react-dom/server.browser meninggalkan handle terbuka di Node setelah render
// statis selesai (bukan kebocoran kode panel). Tutup proses dengan kode keluar
// sebenarnya agar kegagalan uji tetap dilaporkan sebagai gagal.
after(() => {
  setImmediate(() => process.exit(process.exitCode ?? 0));
});

function proyek(id: string, harga: number): Project {
  const items: WorkItem[] = [
    { id: `${id}-G`, level: 0, type: "group", name: `Pekerjaan ${id}` },
    { id: `${id}-I`, level: 1, type: "item", name: `Item ${id}`, unit: "m2", qty: 2, price: harga },
  ];
  return {
    id,
    info: { name: `Proyek ${id}`, lokasi: "Sintetis", tahun: 2026, pemilik: "Uji", sumberHarga: "Sintetis", acuan: "Uji", overhead: 0, profit: 0, ppn: 0, durasi: 4, minggu: 2, luas: 0, lantai: 1 },
    items,
    notes: {},
    sched: { [`${id}-G`]: { start: 0, dur: 4 } },
    prog: {},
    act: {},
    hasModel: false,
    schedule: { calendar: { startDate: "2026-01-05", workdays: [1, 2, 3, 4, 5, 6], holidays: [] } },
  };
}

test("O7.18 UI: MultiKendali merender multi dan proyek tunggal tanpa melempar", () => {
  const a = proyek("PA", 100000);
  const b = proyek("PB", 300000);
  const bKontainer: Project = { ...b, id: a.id, info: { ...b.info, name: a.info.name } };
  const p: Project = {
    ...a,
    multiRab: {
      version: 1,
      activeId: "R1",
      nodes: [
        { id: "L1", parentId: null, kind: "lokasi", name: "Lampung Selatan", area: "1801" },
        { id: "G1", parentId: "L1", kind: "gedung", name: "Gedung Gedung Simulasi A" },
        { id: "R1", parentId: "G1", kind: "rab", name: "Struktur" },
        { id: "R2", parentId: "G1", kind: "rab", name: "Arsitektur" },
      ],
      sheets: { R2: bKontainer },
    },
  };
  const html = renderToStaticMarkup(createElement(MultiKendali, { p }));
  assert.match(html, /multi-kendali/);
  assert.match(html, /KENDALI MULTI-RAB/);
  assert.match(html, /multi-kendali-kurva-progres/);
  assert.match(html, /Gedung Gedung Simulasi A \/ Struktur/);
  assert.match(html, /Gedung Gedung Simulasi A \/ Arsitektur/);
  // Proyek tunggal tetap sederhana: satu sheet implisit.
  const tunggal = renderToStaticMarkup(createElement(MultiKendali, { p: proyek("PS", 50000) }));
  assert.match(tunggal, /KENDALI MULTI-RAB/);
  assert.match(tunggal, /Proyek PS/);
});

test("O7.18c UI: cakupan Kurva S Kendali memakai setelan bersama Dokumen 29", () => {
  const a = proyek("PA", 100000);
  const b = proyek("PB", 300000);
  const bKontainer: Project = { ...b, id: a.id, info: { ...b.info, name: a.info.name } };
  const p: Project = {
    ...a,
    multiRab: {
      version: 1,
      activeId: "R1",
      nodes: [
        { id: "G1", parentId: null, kind: "gedung", name: "Gedung Gedung Simulasi A" },
        { id: "R1", parentId: "G1", kind: "rab", name: "Struktur" },
        { id: "G2", parentId: null, kind: "gedung", name: "Gedung Gedung Simulasi B" },
        { id: "R2", parentId: "G2", kind: "rab", name: "Arsitektur" },
      ],
      sheets: { R2: bKontainer },
    },
  };
  setUi("lap.scheduleScope", "gedung:G2");
  try {
    const html = renderToStaticMarkup(createElement(MultiKendali, { p }));
    assert.match(html, /multi-kendali-cakupan-pilih/);
    assert.match(html, /Gedung Gedung Simulasi B \/ Arsitektur/);
    assert.doesNotMatch(html, /Gedung Gedung Simulasi A \/ Struktur/);
    assert.match(html, /1 RAB/);
  } finally {
    setUi("lap.scheduleScope", "semua");
  }
  // Cakupan lama yang gedungnya hilang ditahan dengan alasan, bukan diam-diam jadi seluruh proyek.
  setUi("lap.scheduleScope", "gedung:hilang");
  try {
    const html = renderToStaticMarkup(createElement(MultiKendali, { p }));
    assert.match(html, /multi-kendali-cakupan-error/);
    assert.match(html, /tidak ditemukan/);
  } finally {
    setUi("lap.scheduleScope", "semua");
  }
});

test("O7.18b UI: daftar pekerjaan belum terjadwal tidak dipotong permanen pada 50", () => {
  const items: WorkItem[] = [{ id: "G", level: 0, type: "group", name: "Bab" }];
  for (let i = 1; i <= 55; i++) items.push({ id: `F${i}`, level: 0, type: "item", name: `Bebas ${i}`, unit: "m2", qty: 1, price: 1000 });
  const p: Project = { ...proyek("P50", 1000), items, sched: { G: { start: 0, dur: 4 } } };
  const html = renderToStaticMarkup(createElement(MultiKendali, { p }));
  assert.match(html, /Menampilkan 50 dari 55 pekerjaan belum terjadwal/);
  assert.match(html, /Bebas 55/);
});
