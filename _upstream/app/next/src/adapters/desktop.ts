"use client";
// Adapter desktop tipis untuk Titik Rancang Estimator NEXT (tahap N2).
// - Hanya 4 perintah IPC Tauri v2: next_ping, next_project_read, next_project_write_atomic, next_project_pick
//   (mode "save_xlsx" pada next_project_pick khusus dialog simpan Excel; proyek tetap mode "save").
// - Tanpa dependensi runtime @tauri-apps/api (memakai global window.__TAURI__ dengan withGlobalTauri: true).
// - Fallback bersih saat berjalan di browser biasa (Demo-Next.html / Next dev): isDesktop() === false.
// - Tidak pernah melakukan panggilan jaringan (fetch/XHR/WebSocket).

export interface DesktopPing {
  shell: string;
  shellVersion: string;
  adapterVersion: number;
  schemaMax: number;
  platform: string;
  offline: boolean;
}

export type PickOutcome =
  | { status: "ok"; path: string }
  | { status: "cancelled" }
  | { status: "error"; message: string }
  | { status: "unavailable"; message: string };

export type ReadOutcome =
  | { status: "ok"; path: string; content: string; bytes: number; sha256: string }
  | { status: "error"; message: string }
  | { status: "unavailable"; message: string };

export type WriteOutcome =
  | { status: "ok"; path: string; bytes: number; sha256: string; savedAtMs: number }
  | { status: "error"; message: string }
  | { status: "unavailable"; message: string };

export type PingOutcome =
  | { status: "ok"; info: DesktopPing }
  | { status: "error"; message: string }
  | { status: "unavailable"; message: string };

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface TauriGlobal {
  __TAURI__?: { core?: { invoke?: InvokeFn }; invoke?: InvokeFn };
  __TAURI_INTERNALS__?: { invoke?: InvokeFn };
}

/** Jembatan invoke Tauri (dipakai juga adapters/compute untuk next_compute); null di browser. */
export function getInvoke(): InvokeFn | null {
  if (typeof window === "undefined") return null;
  const g = window as unknown as TauriGlobal;
  const fn = g.__TAURI__?.core?.invoke ?? g.__TAURI__?.invoke ?? g.__TAURI_INTERNALS__?.invoke;
  return typeof fn === "function" ? fn : null;
}

/** True hanya bila berjalan di dalam shell Tauri yang menyediakan fungsi invoke IPC. */
export function isDesktop(): boolean {
  return getInvoke() !== null;
}

function errMsg(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "Kesalahan tidak diketahui pada jembatan desktop";
}

// ---------- SHA-256 UTF-8 (Web Crypto + fallback JS murni untuk file:// non-secure) ----------
const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Fallback(data: Uint8Array): string {
  const len = data.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(i + j * 4, false);
    for (let j = 16; j < 64; j++) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + SHA_K[j] + w[j]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, "0")).join("");
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (typeof globalThis.crypto?.subtle?.digest === "function") {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      /* jatuh ke fallback JS murni */
    }
  }
  return sha256Fallback(bytes);
}

/** Validasi ringan path di sisi frontend sebelum dipanggil (Rust tetap otoritas final). */
export function hasValidPathShape(path: string): boolean {
  if (!path || path !== path.trim()) return false;
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return false;
  }
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\");
  const isPosixAbs = path.startsWith("/");
  if (!isWinAbs && !isPosixAbs) return false;
  const parts = path.split(/[\\/]/);
  if (parts.includes("..")) return false;
  return /\.json$/i.test(parts[parts.length - 1] ?? "");
}

/** Mengambil nama berkas pendek untuk ditampilkan di indikator status/tooltip. */
export function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export async function desktopPing(): Promise<PingOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: "Aplikasi berjalan di mode browser (bukan desktop Tauri)." };
  try {
    const info = await invoke<DesktopPing>("next_ping");
    return { status: "ok", info };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}

export async function pickProjectFile(mode: "open" | "save", defaultName?: string): Promise<PickOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: "Dialog berkas OS hanya tersedia pada aplikasi desktop." };
  try {
    const res = await invoke<{ cancelled?: boolean; path?: string | null }>("next_project_pick", {
      mode,
      defaultName: defaultName ?? null,
    });
    if (res?.cancelled || !res?.path) return { status: "cancelled" };
    return { status: "ok", path: String(res.path) };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}

/**
 * Normalisasi path hasil dialog Excel: buang satu sufiks warisan ".trnext.json"
 * (shell lama menempelkannya pada ".xlsx"), lalu wajib berakhir ".xlsx" tunggal.
 * Mengembalikan null bila bukan path .xlsx — pemanggil wajib membatalkan ekspor.
 */
export function normalizeXlsxSavePath(path: string): string | null {
  if (!path || path !== path.trim()) return null;
  const stripped = /\.xlsx\.trnext\.json$/i.test(path) ? path.slice(0, -".trnext.json".length) : path;
  return /\.xlsx$/i.test(stripped) ? stripped : null;
}

/**
 * Dialog simpan OS KHUSUS Excel (mode "save_xlsx" pada next_project_pick).
 * Terpisah dari pickProjectFile: shell tidak boleh menempelkan ".trnext.json"
 * pada nama .xlsx. Cancel dari dialog dikembalikan apa adanya sebagai "cancelled".
 */
export async function pickExcelSaveFile(defaultName?: string): Promise<PickOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: "Dialog berkas OS hanya tersedia pada aplikasi desktop." };
  try {
    const res = await invoke<{ cancelled?: boolean; path?: string | null }>("next_project_pick", {
      mode: "save_xlsx",
      defaultName: defaultName ?? null,
    });
    if (res?.cancelled || !res?.path) return { status: "cancelled" };
    const path = normalizeXlsxSavePath(String(res.path));
    if (!path) return { status: "error", message: "Dialog memilih berkas yang bukan .xlsx — ekspor dibatalkan, tidak ada berkas yang ditulis." };
    return { status: "ok", path };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}

export async function readProjectFile(path: string): Promise<ReadOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: "Pembacaan berkas lokal hanya tersedia pada aplikasi desktop." };
  if (!hasValidPathShape(path)) {
    return { status: "error", message: "Path berkas tidak valid (harus path absolut berekstensi .json tanpa karakter kontrol atau '..')." };
  }
  try {
    const res = await invoke<{ path: string; content: string; bytes: number; sha256?: string }>("next_project_read", { path });
    if (typeof res?.content !== "string") {
      return { status: "error", message: "Respons baca berkas dari shell tidak lengkap." };
    }
    const actualHash = await sha256Hex(res.content);
    if (res.sha256 && res.sha256.toLowerCase() !== actualHash) {
      return { status: "error", message: "Verifikasi SHA-256 berkas yang dibaca tidak cocok — pembukaan dibatalkan." };
    }
    return { status: "ok", path: res.path ?? path, content: res.content, bytes: res.bytes ?? res.content.length, sha256: actualHash };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}

export async function writeProjectFileAtomic(path: string, content: string): Promise<WriteOutcome> {
  const invoke = getInvoke();
  if (!invoke) return { status: "unavailable", message: "Penulisan berkas atomik hanya tersedia pada aplikasi desktop." };
  if (!hasValidPathShape(path)) {
    return { status: "error", message: "Path tujuan tidak valid (harus path absolut berekstensi .json tanpa karakter kontrol atau '..')." };
  }
  try {
    const expectedSha256 = await sha256Hex(content);
    const res = await invoke<{ path: string; bytes: number; sha256: string; savedAtMs?: number }>("next_project_write_atomic", {
      path,
      content,
      expectedSha256,
    });
    if (!res?.sha256 || res.sha256.toLowerCase() !== expectedSha256) {
      return { status: "error", message: "Verifikasi baca-balik gagal: checksum yang dikembalikan shell tidak cocok." };
    }
    return {
      status: "ok",
      path: res.path ?? path,
      bytes: res.bytes ?? content.length,
      sha256: expectedSha256,
      savedAtMs: typeof res.savedAtMs === "number" ? res.savedAtMs : Date.now(),
    };
  } catch (e) {
    return { status: "error", message: errMsg(e) };
  }
}
