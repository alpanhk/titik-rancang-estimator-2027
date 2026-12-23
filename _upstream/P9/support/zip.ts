// Dipakai ulang dari P13 (QA swarm P): ../Swarm-Dinamis-OP/P/agen/P13/support/zip.ts
// Disalin ke P9/support agar bukti mandiri; isi logika tidak diubah.
// Pembaca ZIP independen untuk memeriksa berkas .xlsx (OOXML) yang dihasilkan app.
// Mendukung metode stored (0) dan deflate (8), memeriksa CRC32 sendiri.
import { inflateRawSync } from "node:zlib";

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
  /** CRC32 isi hasil dekompresi sama dengan CRC di central directory. */
  crcOk: boolean;
  method: number;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** Baca seluruh entri dari central directory; melempar bila struktur rusak. */
export function readZip(buf: Uint8Array): ZipEntry[] {
  // Cari End Of Central Directory dari belakang.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (u32(buf, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("EOCD ZIP tidak ditemukan");
  const count = u16(buf, eocd + 10);
  const cdSize = u32(buf, eocd + 12);
  const cdOff = u32(buf, eocd + 16);
  if (cdOff + cdSize > buf.length) throw new Error("central directory di luar berkas");

  const entries: ZipEntry[] = [];
  let off = cdOff;
  for (let n = 0; n < count; n++) {
    if (u32(buf, off) !== 0x02014b50) throw new Error(`signature central #${n} salah`);
    const method = u16(buf, off + 10);
    const crc = u32(buf, off + 16);
    const compSize = u32(buf, off + 20);
    const nameLen = u16(buf, off + 28);
    const extraLen = u16(buf, off + 30);
    const commentLen = u16(buf, off + 32);
    const localOff = u32(buf, off + 42);
    const name = new TextDecoder().decode(buf.subarray(off + 46, off + 46 + nameLen));
    if (u32(buf, localOff) !== 0x04034b50) throw new Error(`signature local ${name} salah`);
    const lNameLen = u16(buf, localOff + 26);
    const lExtraLen = u16(buf, localOff + 28);
    const dataOff = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataOff, dataOff + compSize);
    const bytes = method === 0 ? raw : method === 8 ? new Uint8Array(inflateRawSync(raw)) : (() => { throw new Error(`metode ZIP ${method} tidak didukung: ${name}`); })();
    entries.push({ name, bytes, crcOk: crc32(bytes) === crc, method });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
