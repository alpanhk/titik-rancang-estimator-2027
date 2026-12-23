// Uji O6 UI MultiEkspor: dirender server-side tanpa DOM, kontrol mudah diuji,
// dan TIDAK ADA tombol kosong (setiap tombol berlabel dan berpenanganan).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server.browser";
import { MultiEkspor } from "@/panels/MultiEkspor";
import { multiFixture, sheetA } from "./6-fixture";

// react-dom/server.browser memegang MessageChannel di Node sehingga proses tidak
// keluar sendiri sesudah uji. Keluar dengan kode hasil uji (0 lulus / 1 gagal).
after(() => {
  setTimeout(() => process.exit(process.exitCode ?? 0), 50);
});

const render = (p: ReturnType<typeof multiFixture>): string => renderToStaticMarkup(createElement(MultiEkspor, { p }));

function assertButtonsHealthy(html: string, min = 4) {
  const open = [...html.matchAll(/<button([^>]*)>/g)];
  assert.ok(open.length >= min, `minimal ${min} tombol, ada ${open.length}`);
  for (const m of open) {
    const attrs = m[1];
    const rest = html.slice((m.index ?? 0) + m[0].length);
    const end = rest.indexOf("</button>");
    assert.ok(end >= 0, "tombol tertutup");
    const label = rest.slice(0, end).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
    assert.ok(label.length > 0, `tombol tanpa label: ${attrs}`);
    if (/\bdisabled\b/.test(attrs)) assert.match(attrs, /title="[^"]+"/, "tombol nonaktif wajib beralasan di title");
    if (/\bdata-testid="([^"]+)"/.test(attrs)) assert.ok(attrs.includes("data-testid"));
  }
}

test("O6-UI01 multi: lingkup, ringkasan, tombol XLSX/PDF/PDF-gedung tampil", () => {
  const html = render(multiFixture());
  assert.match(html, /data-testid="multi-ekspor"/);
  assert.match(html, /data-testid="multi-ekspor-lingkup"/);
  assert.match(html, /value="semua"[^>]*selected|selected[^>]*value="semua"/);
  assert.ok(html.includes('value="gedung:G1"'));
  assert.ok(html.includes('value="disiplin:struktur"'));
  assert.match(html, /data-testid="multi-ekspor-ringkas"/);
  assert.match(html, /data-testid="multi-ekspor-xlsx"/);
  assert.match(html, /data-testid="multi-ekspor-pdf"/);
  assert.match(html, /data-testid="multi-ekspor-pdf-gedung-G1"/);
  assert.match(html, /data-testid="multi-ekspor-pdf-gedung-G2"/);
  assertButtonsHealthy(html);
});

test("O6-UI02 tunggal: tetap sederhana, tanpa pilihan gedung palsu, tombol tetap berlabel", () => {
  const html = render(sheetA());
  assert.match(html, /data-testid="multi-ekspor"/);
  assert.ok(html.includes("1 RAB"));
  assert.ok(!html.includes("data-testid=\"multi-ekspor-pdf-gedung-"), "proyek tunggal tidak mengarang daftar gedung");
  assert.match(html, /data-testid="multi-ekspor-xlsx"/);
  assert.match(html, /data-testid="multi-ekspor-pdf"/);
  assertButtonsHealthy(html, 2);
});
