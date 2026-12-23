// QA agen 5 (P0.3): kontrak keyboard/fokus/zoom pada sumber produksi.
// Uji interaksi DOM nyata (fokus berpindah, Esc berjenjang, Ctrl+Z) dijalankan
// browser lokal terpisah oleh next/tools/qa/browser-qa.mjs — bukti koordinasi/qa.
// Berkas ini menjaga wiring kata kunci tetap ada agar regresi tertangkap di test:r2.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Bundle runner berada di folder temp: cari akar next dari cwd (diwarisi runner).
function findNextRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src/panels/RabDocument.tsx"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return join(here, "..", "..");
}
const read = (rel: string) => readFileSync(join(findNextRoot(), "src", rel), "utf8");
const rab = read("panels/RabDocument.tsx");
const paste = read("panels/PasteReview.tsx");
const commands = read("registry/commands.tsx");
const segment = (s: string, a: string, b: string) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test("QA-U1 grid: panah/Tab/Shift+Tab/Enter/F2/Page/Home/End terpasang", () => {
  for (const k of ['"ArrowDown"', '"ArrowUp"', '"ArrowLeft"', '"ArrowRight"', '"Tab"', '"Enter"', '"F2"', '"PageDown"', '"PageUp"', '"Home"', '"End"'])
    assert.ok(rab.includes(k), `RabDocument menangani ${k}`);
  assert.match(rab, /moveCol\(e\.shiftKey \? -1 : 1\)/, "Shift+Tab membalik arah Tab");
  assert.match(rab, /moveSel\(e\.shiftKey \? -1 : 1\)/, "Shift+Enter membalik arah Enter");
  assert.match(rab, /k === "F10"/, "Shift+F10 membuka menu baris tanpa mouse");
});

test("QA-U2 pemilih AHSP: panah pilih, Enter pakai kandidat, Esc tutup daftar dulu", () => {
  const seg = segment(rab, "function CellEditor", "function FormulaBar");
  assert.match(seg, /ArrowDown/, "panah bawah dalam daftar");
  assert.match(seg, /pick\(hits\[hiClamped\]\.code\)/, "Enter memakai kandidat tersorot");
  assert.match(seg, /nextAhspPickerKey\(/, "keputusan keyboard pemilih terpusat di gridIO");
  const escPop = seg.indexOf("setPopClosed(true)");
  const escCancel = seg.indexOf("cancelEdit()");
  assert.ok(escPop > 0 && escCancel > escPop, "Esc pertama menutup daftar, Esc berikut membatalkan edit");
  assert.match(seg, /searchAhsp\(p, draft\.value\)/, "pencarian bersama gridIO (master+proyek)");
  assert.match(read("panels/gridIO.ts"), /AHSP_HIT_LIMIT = 8/, "maksimal 8 hasil cepat");
});

test("QA-U3 formula bar: Enter konfirmasi, Esc batal, Tab pindah kolom", () => {
  const seg = segment(rab, "function FormulaBar", "const QUICK_FILTER");
  for (const k of ['"Enter"', '"Escape"', '"Tab"']) assert.ok(seg.includes(k), `FormulaBar menangani ${k}`);
  assert.match(seg, /commitEdit\(\)/, "konfirmasi lewat commitEdit yang sama");
});

test("QA-U4 zoom 100–150%: tombol & pintasan berhenti di 150%, label persen", () => {
  assert.match(rab, /Math\.min\(1\.5, Math\.round\(\(zoom \+ 0\.1\)/, "zoom-in berhenti 150%");
  assert.match(rab, /Math\.round\(zoom \* 100\)\}?%/, "label persen terbaca");
  assert.match(commands, /view\.zoomIn.*Math\.min\(1\.5/, "perintah Ctrl+= berhenti 150%");
  assert.match(commands, /view\.zoomReset.*Ctrl\+0/, "Ctrl+0 kembali 100%");
  assert.match(commands, /edit\.undo.*Ctrl\+Z/, "Ctrl+Z terdaftar sebagai urungkan");
});

test("QA-U5 tempel: Esc menutup tanpa ubah, Tab terperangkap, Ctrl+Enter hanya bila tanpa galat, fokus kembali ke grid", () => {
  assert.match(paste, /e\.key === "Escape"/, "Esc menutup pratinjau");
  assert.match(paste, /activeElement === first/, "trap Tab di dialog");
  assert.match(paste, /curErr/, "Ctrl+Enter dijaga baris galat");
  assert.match(paste, /prevFocus|rab-scroll/, "fokus dipulihkan ke pemanggil/grid sesudah tutup");
  assert.match(paste, /aria-modal="true"/, "dialog modal berlabel aksesibel");
});

test("QA-U6 status tidak hanya warna & kepadatan grid berganti", () => {
  assert.match(rab, /sev === "error" \? "✕" : sev === "warn" \? "!" : "✓"/, "status memakai glyph teks");
  for (const d of ["compact", "standard", "comfortable"]) assert.ok(rab.includes(d), `kepadatan ${d} tersedia`);
  assert.match(rab, /aria-label="Rencana Anggaran Biaya"/, "treegrid berlabel");
});

test("QA-U7 Ctrl+Z global lewat registry perintah (bukan handler lokal grid)", () => {
  assert.match(commands, /id: "edit\.undo"[^}]*keys: "Ctrl\+Z"/);
  assert.match(commands, /id: "edit\.redo"[^}]*keys: "Ctrl\+Y"/);
});
