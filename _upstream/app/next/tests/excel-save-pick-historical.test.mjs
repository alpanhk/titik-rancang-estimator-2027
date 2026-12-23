// KONTRAK SHELL HISTORIS - dipisahkan dari excel-save-pick.test.mjs (Q10-KONTRAK).
//
// XLSX-PICK-07 membaca `app/next/src-tauri/src/security.rs` dan `main.rs`, shell
// tahap N2 yang tidak ada di checkout ini. Shell kanonis sekarang
// `app/studio/src-tauri` (n2security.rs / n2storage.rs / main.rs); kontraknya
// diuji terpisah di tests/security-r1.test.ts dan tests/schema-matrix.test.ts.
//
// Nama tes dan assertion dipertahankan persis; tidak ada target yang dipindahkan.
// Berkas ini sengaja TIDAK dijalankan `npm run test:r2`:
//
//   node --test tests/excel-save-pick-historical.test.mjs   (bukti historis)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const nextRoot = process.env.TR_NEXT_ROOT
  ? resolve(process.env.TR_NEXT_ROOT)
  : resolve(dirname(fileURLToPath(import.meta.url)), "..");

const src = (rel) => readFileSync(join(nextRoot, rel), "utf8");

test("XLSX-PICK-07 shell Rust: fungsi khusus xlsx ada, fungsi proyek utuh", () => {
  const sec = src("src-tauri/src/security.rs");
  const main = src("src-tauri/src/main.rs");
  for (const fn of ["sanitize_default_xlsx_file_name", "ensure_save_xlsx_extension", "sanitize_default_file_name", "ensure_save_extension"]) {
    assert.ok(sec.includes(`pub fn ${fn}`), `security.rs kehilangan fungsi ${fn}`);
  }
  assert.ok(main.includes("save_xlsx"), "main.rs belum menangani mode save_xlsx");
  assert.ok(main.includes("ensure_save_xlsx_extension"), "main.rs belum memakai ensure_save_xlsx_extension");
  assert.ok(main.includes('add_filter("Workbook Excel (*.xlsx)", &["xlsx"])'), "filter dialog Excel harus *.xlsx");
  assert.ok(main.includes("ensure_save_extension"), "jalur proyek save harus tetap memakai ensure_save_extension");
});
