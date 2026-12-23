// R2 · Bukti statis bahwa modul lisensi sepenuhnya offline dan tidak membawa
// rahasia: tanpa jaringan, tanpa API khusus Node, tanpa kunci privat tertanam.
// Komentar dibuang sebelum dipindai agar yang diperiksa adalah kode, bukan catatan.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Tes dibundel ke folder sementara; lokasi sumber dicari dari cwd ke atas
// (pola yang sama dengan tes repo lain), bukan dari import.meta.url.
function licenseDir(): string {
  let dir = process.cwd();
  for (;;) {
    const candidate = join(dir, "src", "domain", "license");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`src/domain/license tidak ditemukan dari ${process.cwd()}`);
    dir = parent;
  }
}

const files = readdirSync(licenseDir()).filter((f) => f.endsWith(".ts"));

/** Buang komentar baris & blok (cukup untuk berkas TS yang tertata). */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const readCode = (f: string) => stripComments(readFileSync(join(licenseDir(), f), "utf8"));

test("modul lisensi tidak memanggil jaringan", () => {
  assert.ok(files.length >= 5, `berkas modul ditemukan: ${files.join(", ")}`);
  const forbidden: Array<[RegExp, string]> = [
    [/\bfetch\s*\(/, "fetch"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\bEventSource\b/, "EventSource"],
    [/\bnavigator\.sendBeacon\b/, "sendBeacon"],
    [/["']https?:\/\//, "URL jaringan"],
  ];
  for (const file of files) {
    const code = readCode(file);
    for (const [pattern, label] of forbidden) {
      assert.equal(pattern.test(code), false, `${file} memuat ${label}`);
    }
  }
});

test("modul lisensi murni: tanpa impor Node/DOM dan tanpa akses penyimpanan langsung", () => {
  const forbidden: Array<[RegExp, string]> = [
    [/from\s+["']node:/, "impor node:"],
    [/\brequire\s*\(/, "require"],
    [/\bprocess\./, "process"],
    [/\bdocument\./, "document"],
    [/\bwindow\./, "window"],
    [/\blocalStorage\b/, "localStorage"],
    [/\bBuffer\b/, "Buffer"],
  ];
  for (const file of files) {
    const code = readCode(file);
    for (const [pattern, label] of forbidden) {
      assert.equal(pattern.test(code), false, `${file} memuat ${label}`);
    }
  }
});

test("tidak ada kunci privat atau bahan rahasia tertanam di modul lisensi", () => {
  for (const file of files) {
    const text = readFileSync(join(licenseDir(), file), "utf8");
    assert.equal(/BEGIN (RSA |EC |OPENSSH |)PRIVATE KEY/.test(text), false, `${file} memuat kunci privat`);
  }
});
