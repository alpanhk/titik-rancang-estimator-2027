// Pembaca .xlsx ringan. Memakai direktori pusat ZIP (bukan header lokal) sehingga berkas dengan data descriptor
// — lazim dari Google Sheets dan pustaka streaming — tetap terbaca, dan sel kosong berformat tidak menggeser kolom.
export type XCell = string | number | null;
export interface XSheet { name: string; rows: XCell[][] }

const MAX_TOTAL = 200 * 1024 * 1024;

const unesc = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const colIndex = (s: string) => [...s].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
const attr = (tag: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1];
const texts = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join("");

async function inflate(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw.slice()]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(b: Uint8Array): Promise<Map<string, () => Promise<string>>> {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength), dec = new TextDecoder();
  let e = b.length - 22;
  const stop = Math.max(0, b.length - 22 - 65535);
  while (e >= stop && d.getUint32(e, true) !== 0x06054b50) e--;
  if (e < stop || e < 0) throw new Error("Berkas bukan .xlsx yang sah (berkas .xls lama: simpan ulang sebagai .xlsx)");
  const n = d.getUint16(e + 10, true);
  let o = d.getUint32(e + 16, true), total = 0;
  const out = new Map<string, () => Promise<string>>();
  for (let i = 0; i < n; i++) {
    if (o + 46 > b.length || d.getUint32(o, true) !== 0x02014b50) throw new Error("Direktori berkas .xlsx rusak");
    const flag = d.getUint16(o + 8, true), method = d.getUint16(o + 10, true), comp = d.getUint32(o + 20, true), size = d.getUint32(o + 24, true);
    const nl = d.getUint16(o + 28, true), xl = d.getUint16(o + 30, true), cl = d.getUint16(o + 32, true), at = d.getUint32(o + 42, true);
    const name = dec.decode(b.subarray(o + 46, o + 46 + nl));
    o += 46 + nl + xl + cl;
    if (!/\.(xml|rels)$/.test(name)) continue;
    if (flag & 1) throw new Error("Berkas .xlsx terkunci kata sandi");
    if ((total += size) > MAX_TOTAL) throw new Error("Isi berkas .xlsx terlalu besar");
    out.set(name, async () => {
      const s = at + 30 + d.getUint16(at + 26, true) + d.getUint16(at + 28, true), raw = b.subarray(s, s + comp);
      return dec.decode(method === 0 ? raw : await inflate(raw));
    });
  }
  return out;
}

export async function readXlsx(bytes: Uint8Array): Promise<XSheet[]> {
  const z = await unzip(bytes);
  const get = async (n: string) => (await z.get(n)?.()) ?? "";
  const wb = await get("xl/workbook.xml"), rels = await get("xl/_rels/workbook.xml.rels");
  if (!wb) throw new Error("Berkas .xlsx tidak memuat buku kerja");
  const shared = [...(await get("xl/sharedStrings.xml")).matchAll(/<si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => texts(m[1] ?? ""));
  const target = new Map([...rels.matchAll(/<Relationship\s([^>]*)>/g)].map((m) => [attr(m[1], "Id") ?? "", attr(m[1], "Target") ?? ""]));
  const out: XSheet[] = [];
  for (const m of wb.matchAll(/<sheet\s([^>]*)>/g)) {
    const t = target.get(attr(m[1], "r:id") ?? "") ?? "", path = t.startsWith("/") ? t.slice(1) : `xl/${t}`;
    const xml = await get(path);
    if (!xml) continue;
    const rows: XCell[][] = [];
    for (const r of xml.matchAll(/<row(?:\s([^>]*?))?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const ri = attr(r[1] ?? "", "r"), at = ri ? +ri - 1 : rows.length, row: XCell[] = [];
      for (const c of (r[2] ?? "").matchAll(/<c(?:\s([^>]*?))?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = c[1] ?? "", ref = /^([A-Z]+)/.exec(attr(a, "r") ?? "")?.[1], ci = ref ? colIndex(ref) : row.length, ty = attr(a, "t"), body = c[2] ?? "";
        const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body)?.[1];
        while (row.length <= ci) row.push(null);
        row[ci] = ty === "inlineStr" ? texts(body) : v === undefined ? null : ty === "s" ? (shared[+v] ?? "") : ty === "str" ? unesc(v) : ty === "e" ? null : ty === "b" ? (v === "1" ? "TRUE" : "FALSE") : Number.isFinite(+v) ? +v : unesc(v);
      }
      if (at > 1_048_575) break;
      while (rows.length < at) rows.push([]);
      rows[at] = row;
    }
    out.push({ name: unesc(attr(m[1], "name") ?? ""), rows });
  }
  return out;
}

/** Teks bertab dengan angka format Indonesia (koma desimal, tanpa pemisah ribuan) agar 1250.125 tidak terbaca 1.250.125. */
export const gridToTsv = (rows: readonly XCell[][]) => rows
  .map((r) => r.map((c) => (typeof c === "number" ? String(+c.toFixed(10)).replace(".", ",") : String(c ?? "").replace(/[\t\r\n]+/g, " "))).join("\t")).join("\n");

/** CSV/TSV sederhana dengan kutip ganda; pemisah dideteksi dari baris pertama yang berisi. */
export function readDelimited(text: string): XCell[][] {
  const src = text.replace(/^\ufeff/, ""), first = src.split(/\r?\n/).find((l) => l.trim()) ?? "";
  const n = (c: string) => first.split(c).length, sep = n("\t") > 1 ? "\t" : n(";") >= n(",") ? ";" : ",";
  const rows: string[][] = [[]];
  let cur = "", q = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && cur === "") q = true;
    else if (c === sep) { rows[rows.length - 1].push(cur); cur = ""; }
    else if (c === "\n") { rows[rows.length - 1].push(cur); cur = ""; rows.push([]); }
    else if (c !== "\r") cur += c;
  }
  rows[rows.length - 1].push(cur);
  return rows;
}
