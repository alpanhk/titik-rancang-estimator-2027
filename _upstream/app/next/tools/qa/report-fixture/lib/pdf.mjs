// Pembaca PDF independen (tanpa dependensi): xref tabel & xref stream,
// object stream, filter Flate + predictor PNG, pohon halaman, dan ekstraksi
// teks per halaman dari operator Tj/TJ/'/" dengan ToUnicode CMap.
//
// Batas: bukan renderer. Teks yang digambar sebagai vektor/gambar tidak dibaca;
// font tanpa ToUnicode didekode sebagai Latin-1 atau UTF-16BE (best effort).
import { inflateSync } from "node:zlib";

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

export const latin1 = (bytes) => Buffer.from(bytes).toString("latin1");

class Parser {
  constructor(src, pos = 0) {
    this.src = src;
    this.pos = pos;
  }
  skipWs() {
    while (this.pos < this.src.length) {
      const c = this.src.charCodeAt(this.pos);
      if (WS.has(c)) this.pos++;
      else if (c === 0x25) {
        while (this.pos < this.src.length && this.src[this.pos] !== "\n" && this.src[this.pos] !== "\r") this.pos++;
      } else break;
    }
  }
  parseNumber() {
    this.skipWs();
    const m = /^[+-]?(?:\d+\.?\d*|\.\d+)/.exec(this.src.slice(this.pos));
    if (!m) return null;
    this.pos += m[0].length;
    return Number(m[0]);
  }
  parseName() {
    if (this.src[this.pos] !== "/") return null;
    this.pos++;
    let out = "";
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      const c = this.src.charCodeAt(this.pos);
      if (WS.has(c) || DELIM.has(c)) break;
      if (ch === "#" && /^[0-9a-f]{2}$/i.test(this.src.slice(this.pos + 1, this.pos + 3))) {
        out += String.fromCharCode(parseInt(this.src.slice(this.pos + 1, this.pos + 3), 16));
        this.pos += 3;
      } else {
        out += ch;
        this.pos++;
      }
    }
    return out;
  }
  parseLiteralString() {
    if (this.src[this.pos] !== "(") return null;
    this.pos++;
    const out = [];
    let depth = 1;
    while (this.pos < this.src.length && depth > 0) {
      let ch = this.src[this.pos++];
      if (ch === "\\") {
        const n = this.src[this.pos++];
        if (n === undefined) break;
        if (n === "n") out.push(0x0a);
        else if (n === "r") out.push(0x0d);
        else if (n === "t") out.push(0x09);
        else if (n === "b") out.push(0x08);
        else if (n === "f") out.push(0x0c);
        else if (n === "\r") {
          if (this.src[this.pos] === "\n") this.pos++;
        } else if (n === "\n") {
          // baris lanjutan: tidak menghasilkan karakter
        } else if (/[0-7]/.test(n)) {
          let oct = n;
          while (oct.length < 3 && /[0-7]/.test(this.src[this.pos] ?? "")) oct += this.src[this.pos++];
          out.push(parseInt(oct, 8) & 0xff);
        } else out.push(n.charCodeAt(0) & 0xff);
      } else if (ch === "(") {
        depth++;
        out.push(0x28);
      } else if (ch === ")") {
        depth--;
        if (depth > 0) out.push(0x29);
      } else out.push(ch.charCodeAt(0) & 0xff);
    }
    return Uint8Array.from(out);
  }
  parseHexString() {
    if (this.src[this.pos] !== "<" || this.src[this.pos + 1] === "<") return null;
    const end = this.src.indexOf(">", this.pos + 1);
    if (end < 0) throw new Error("hex string PDF tidak tertutup");
    let hex = this.src.slice(this.pos + 1, end).replace(/[^0-9a-f]/gi, "");
    if (hex.length % 2) hex += "0";
    this.pos = end + 1;
    return Uint8Array.from(Buffer.from(hex, "hex"));
  }
  parseValue() {
    this.skipWs();
    const ch = this.src[this.pos];
    if (ch === undefined) throw new Error("PDF terpotong");
    if (ch === "<") {
      if (this.src[this.pos + 1] === "<") return this.parseDict();
      return this.parseHexString();
    }
    if (ch === "(") return this.parseLiteralString();
    if (ch === "[") {
      this.pos++;
      const arr = [];
      for (;;) {
        this.skipWs();
        if (this.src[this.pos] === "]") {
          this.pos++;
          return arr;
        }
        arr.push(this.parseValue());
      }
    }
    if (ch === "/") return this.parseName();
    if (/[+-.\d]/.test(ch)) {
      const n = this.parseNumber();
      const save = this.pos;
      this.skipWs();
      const m = /^(\d+)\s+R\b/.exec(this.src.slice(this.pos));
      if (m) {
        this.pos += m[0].length;
        return { __ref: n, gen: Number(m[1]) };
      }
      this.pos = save;
      return n;
    }
    const kw = /^(true|false|null)\b/.exec(this.src.slice(this.pos));
    if (kw) {
      this.pos += kw[0].length;
      return kw[1] === "true" ? true : kw[1] === "false" ? false : null;
    }
    const word = /^[A-Za-z]+/.exec(this.src.slice(this.pos));
    if (word) {
      this.pos += word[0].length;
      return { __keyword: word[0] };
    }
    throw new Error(`token PDF tak dikenal di ${this.pos}: ${JSON.stringify(this.src.slice(this.pos, this.pos + 12))}`);
  }
  parseDict() {
    if (this.src[this.pos] !== "<" || this.src[this.pos + 1] !== "<") throw new Error("bukan awal dict");
    this.pos += 2;
    const dict = {};
    for (;;) {
      this.skipWs();
      if (this.src.startsWith(">>", this.pos)) {
        this.pos += 2;
        return dict;
      }
      const key = this.parseName();
      if (key === null) throw new Error(`kunci dict bukan nama di ${this.pos}`);
      dict[key] = this.parseValue();
    }
  }
}

// ---------------------------------------------------------------------------
// Predictor (dipakai xref stream dan sebagian content stream)
// ---------------------------------------------------------------------------
export function applyPredictor(data, parms) {
  const predictor = Number(parms?.Predictor ?? 1);
  if (!Number.isFinite(predictor) || predictor <= 1) return data;
  const colors = Number(parms?.Colors ?? 1);
  const bpc = Number(parms?.BitsPerComponent ?? 8);
  const columns = Number(parms?.Columns ?? 1);
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8));
  const rowLen = Math.ceil((columns * colors * bpc) / 8);
  if (predictor === 2) {
    // TIFF predictor: hanya bpc 8 yang didukung
    if (bpc !== 8) throw new Error("TIFF predictor bpc≠8 tidak didukung");
    const out = Uint8Array.from(data);
    for (let row = 0; row + rowLen <= out.length; row += rowLen)
      for (let i = bpp; i < rowLen; i++) out[row + i] = (out[row + i] + out[row + i - bpp]) & 0xff;
    return out;
  }
  if (predictor < 10) throw new Error(`predictor ${predictor} tidak didukung`);
  const rows = [];
  let prev = new Uint8Array(rowLen);
  for (let p = 0; p + 1 + rowLen <= data.length; p += 1 + rowLen) {
    const filter = data[p];
    const row = Uint8Array.from(data.subarray(p + 1, p + 1 + rowLen));
    for (let i = 0; i < rowLen; i++) {
      const left = i >= bpp ? row[i - bpp] : 0;
      const up = prev[i];
      const upLeft = i >= bpp ? prev[i - bpp] : 0;
      if (filter === 0) continue;
      else if (filter === 1) row[i] = (row[i] + left) & 0xff;
      else if (filter === 2) row[i] = (row[i] + up) & 0xff;
      else if (filter === 3) row[i] = (row[i] + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) {
        const p0 = left + up - upLeft;
        const pa = Math.abs(p0 - left);
        const pb = Math.abs(p0 - up);
        const pc = Math.abs(p0 - upLeft);
        row[i] = (row[i] + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
      } else throw new Error(`filter PNG ${filter} tidak dikenal`);
    }
    rows.push(row);
    prev = row;
  }
  const out = new Uint8Array(rows.reduce((n, r) => n + r.length, 0));
  let o = 0;
  for (const r of rows) {
    out.set(r, o);
    o += r.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Dokumen PDF
// ---------------------------------------------------------------------------
export class PdfDocument {
  constructor(bytes) {
    this.bytes = bytes;
    this.src = latin1(bytes);
    this.xref = new Map();
    this.cache = new Map();
    this.trailer = {};
    this.seenXref = new Set();
    const start = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(this.src);
    if (!start) throw new Error("startxref/%%EOF tidak ditemukan");
    this.startxref = Number(start[1]);
    this.readXrefSection(this.startxref);
  }

  readXrefSection(offset) {
    if (this.seenXref.has(offset)) return;
    this.seenXref.add(offset);
    const p = new Parser(this.src, offset);
    p.skipWs();
    if (this.src.startsWith("xref", p.pos)) {
      p.pos += 4;
      for (;;) {
        p.skipWs();
        if (this.src.startsWith("trailer", p.pos)) {
          p.pos += 7;
          const trailer = p.parseValue();
          this.mergeTrailer(trailer);
          if (typeof trailer.XRefStm === "number") this.readXrefSection(trailer.XRefStm);
          if (typeof trailer.Prev === "number") this.readXrefSection(trailer.Prev);
          return;
        }
        const start = p.parseNumber();
        const count = p.parseNumber();
        if (start === null || count === null) throw new Error(`xref tabel rusak di ${p.pos}`);
        p.skipWs();
        for (let i = 0; i < count; i++) {
          const m = /^(\d{10})\s+(\d{5})\s+([nf])/.exec(this.src.slice(p.pos));
          if (!m) throw new Error(`entri xref #${start + i} rusak`);
          p.pos += m[0].length;
          p.skipWs();
          const num = start + i;
          if (m[3] === "n" && !this.xref.has(num)) this.xref.set(num, { type: 1, offset: Number(m[1]), gen: Number(m[2]) });
        }
      }
    }
    // xref stream: objek indirect di offset
    const obj = this.parseIndirectAt(offset);
    if (obj.value?.__keyword) throw new Error(`offset xref ${offset} menunjuk keyword`);
    const dict = obj.value;
    if (dict.Type !== "XRef") throw new Error(`offset ${offset} bukan xref stream (Type=${dict.Type})`);
    this.mergeTrailer(dict);
    const data = this.decodeStream({ dict, stream: obj.stream });
    const widths = this.resolve(dict.W);
    const size = Number(this.resolve(dict.Size) ?? 0);
    const index = this.resolve(dict.Index) ?? [0, size];
    const rowLen = widths.reduce((n, w) => n + Number(w), 0);
    let cursor = 0;
    for (let s = 0; s < index.length; s += 2) {
      const start = Number(index[s]);
      const count = Number(index[s + 1]);
      for (let i = 0; i < count && cursor + rowLen <= data.length; i++, cursor += rowLen) {
        const fields = [];
        let q = cursor;
        for (const w of widths) {
          let v = 0;
          for (let k = 0; k < Number(w); k++) v = v * 256 + data[q++];
          fields.push(v);
        }
        const type = widths[0] === 0 ? 1 : fields[0];
        const num = start + i;
        if (this.xref.has(num)) continue;
        if (type === 1) this.xref.set(num, { type: 1, offset: fields[1], gen: fields[2] ?? 0 });
        else if (type === 2) this.xref.set(num, { type: 2, streamNum: fields[1], index: fields[2] });
      }
    }
    if (typeof dict.XRefStm === "number") this.readXrefSection(dict.XRefStm);
    if (typeof dict.Prev === "number") this.readXrefSection(dict.Prev);
  }

  mergeTrailer(dict) {
    D: for (const [k, v] of Object.entries(dict)) {
      if (k === "Length" || k === "Filter" || k === "DecodeParms" || k === "W" || k === "Index") continue;
      if (k in this.trailer) continue D;
      this.trailer[k] = v;
    }
  }

  parseIndirectAt(offset) {
    const p = new Parser(this.src, offset);
    p.skipWs();
    const num = p.parseNumber();
    const gen = p.parseNumber();
    p.skipWs();
    const kw = /^obj\b/.exec(this.src.slice(p.pos));
    if (num === null || gen === null || !kw) throw new Error(`objek indirect tidak sah di offset ${offset}`);
    p.pos += 3;
    const value = p.parseValue();
    p.skipWs();
    let stream;
    if (this.src.startsWith("stream", p.pos)) {
      p.pos += 6;
      if (this.src[p.pos] === "\r") p.pos++;
      if (this.src[p.pos] === "\n") p.pos++;
      let len = value.Length;
      if (len && typeof len === "object" && "__ref" in len) {
        try {
          len = this.resolve(len);
        } catch {
          len = undefined;
        }
      }
      if (typeof len === "number" && len >= 0 && p.pos + len <= this.src.length) {
        stream = Uint8Array.from(Buffer.from(this.src.slice(p.pos, p.pos + len), "latin1"));
      } else {
        const end = this.src.indexOf("endstream", p.pos);
        if (end < 0) throw new Error("stream tanpa endstream");
        let stop = end;
        if (this.src[stop - 1] === "\n") stop--;
        if (this.src[stop - 1] === "\r") stop--;
        stream = Uint8Array.from(Buffer.from(this.src.slice(p.pos, stop), "latin1"));
      }
    }
    return { num, gen, value, stream };
  }

  getObject(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    const entry = this.xref.get(num);
    if (!entry) return null;
    if (entry.type === 1) {
      const obj = this.parseIndirectAt(entry.offset);
      const out = obj.stream ? { __stream: true, dict: obj.value, stream: obj.stream } : obj.value;
      this.cache.set(num, out);
      return out;
    }
    // tipe 2: di dalam object stream
    const holder = this.getObject(entry.streamNum);
    if (!holder?.__stream) throw new Error(`object stream ${entry.streamNum} tidak sah`);
    const data = this.decodeStream(holder);
    const text = latin1(data);
    const n = Number(this.resolve(holder.dict.N));
    const first = Number(this.resolve(holder.dict.First));
    const header = new Parser(text, 0);
    const pairs = [];
    for (let i = 0; i < n; i++) pairs.push([header.parseNumber(), header.parseNumber()]);
    const pair = pairs[entry.index];
    if (!pair) throw new Error(`objek ${num} tidak ada di object stream ${entry.streamNum}`);
    const p = new Parser(text, first + pair[1]);
    const value = p.parseValue();
    this.cache.set(num, value);
    return value;
  }

  resolve(v, depth = 0) {
    if (depth > 32) throw new Error("rantai referensi PDF terlalu dalam");
    if (v && typeof v === "object" && "__ref" in v) return this.resolve(this.getObject(v.__ref), depth + 1);
    return v;
  }

  decodeStream(obj) {
    const dict = obj.dict ?? obj;
    let data = obj.stream;
    if (!data) return new Uint8Array(0);
    let filters = this.resolve(dict.Filter);
    let parms = this.resolve(dict.DecodeParms);
    if (!Array.isArray(filters)) filters = filters === undefined ? [] : [filters];
    if (!Array.isArray(parms)) parms = parms === undefined ? [] : [parms];
    filters.forEach((f, i) => {
      const name = String(this.resolve(f));
      if (name === "FlateDecode" || name === "Fl") {
        data = new Uint8Array(inflateSync(data));
        const p = this.resolve(parms[i]);
        if (p) data = applyPredictor(data, p);
      } else if (name === "ASCIIHexDecode" || name === "AHx") {
        const hex = latin1(data).replace(/>.*$/s, "").replace(/[^0-9a-f]/gi, "");
        data = Uint8Array.from(Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex"));
      } else if (name === "ASCII85Decode" || name === "A85") {
        data = ascii85(data);
      } else {
        throw new Error(`filter PDF ${name} tidak didukung`);
      }
    });
    return data;
  }

  getPages() {
    const root = this.resolve(this.trailer.Root);
    if (!root?.Pages) throw new Error("katalog /Root /Pages tidak ada");
    const out = [];
    const walk = (ref, inherited, depth = 0) => {
      if (depth > 64) throw new Error("pohon halaman terlalu dalam");
      const node = this.resolve(ref);
      if (!node) return;
      const resources = node.Resources !== undefined ? this.resolve(node.Resources) : inherited.resources;
      const mediaBox = node.MediaBox !== undefined ? this.resolve(node.MediaBox) : inherited.mediaBox;
      const kids = this.resolve(node.Kids);
      if (Array.isArray(kids)) {
        for (const kid of kids) walk(kid, { resources, mediaBox }, depth + 1);
      } else {
        out.push({ ref, dict: node, resources, mediaBox });
      }
    };
    walk(root.Pages, {});
    return out;
  }

  pageContents(page) {
    const c = this.resolve(page.dict.Contents);
    const list = Array.isArray(c) ? c : c === null || c === undefined ? [] : [c];
    const chunks = [];
    for (const item of list) {
      const obj = this.resolve(item);
      if (obj?.__stream) chunks.push(this.decodeStream(obj));
      else if (obj instanceof Uint8Array) chunks.push(obj);
    }
    const total = chunks.reduce((n, ch) => n + ch.length + 1, 0);
    const out = new Uint8Array(total);
    let p = 0;
    for (const ch of chunks) {
      out.set(ch, p);
      p += ch.length;
      out[p++] = 0x0a;
    }
    return out;
  }

  pageText(page) {
    const resources = page.resources ?? {};
    return extractText(latin1(this.pageContents(page)), this, resources, 0);
  }

  textPages() {
    return this.getPages().map((p) => this.pageText(p));
  }

  structure() {
    const header = this.src.startsWith("%PDF-");
    const eof = this.src.trimEnd().endsWith("%%EOF");
    const xrefOk = this.xref.size > 0 && this.trailer.Root !== undefined && this.startxref < this.src.length;
    return { header, eof, xrefOk, startxref: this.startxref, objects: this.xref.size, encrypted: this.trailer.Encrypt !== undefined };
  }
}

function ascii85(data) {
  const text = latin1(data).replace(/^<~/, "").replace(/~>.*$/s, "").replace(/\s/g, "");
  const out = [];
  for (let i = 0; i < text.length; i += 5) {
    const chunk = text.slice(i, i + 5);
    let v = 0;
    for (let k = 0; k < 5; k++) v = v * 85 + (k < chunk.length ? chunk.charCodeAt(k) - 33 : 84);
    const bytes = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
    out.push(...bytes.slice(0, chunk.length - 1));
  }
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------
// Font + teks
// ---------------------------------------------------------------------------
function parseToUnicode(cmapText) {
  const map = new Map();
  const hexToStr = (hex) => {
    const bytes = Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex");
    let s = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    if (bytes.length === 1) s += String.fromCharCode(bytes[0]);
    return s;
  };
  for (const block of cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi)) map.set(parseInt(m[1], 16), hexToStr(m[2]));
  }
  for (const block of cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]*)>|\[([^\]]*)\])/gi)) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      if (m[3] !== undefined) {
        const base = hexToStr(m[3]);
        const last = base.length ? base.charCodeAt(base.length - 1) : 0;
        for (let code = lo; code <= hi; code++) {
          map.set(code, base.slice(0, -1) + String.fromCharCode(last + (code - lo)));
        }
      } else {
        const items = [...m[4].matchAll(/<([0-9a-f]*)>/gi)].map((x) => hexToStr(x[1]));
        for (let code = lo; code <= hi; code++) if (items[code - lo] !== undefined) map.set(code, items[code - lo]);
      }
    }
  }
  return map;
}

function fontDecoder(doc, fontDict) {
  const dict = doc.resolve(fontDict) ?? {};
  const type0 = String(doc.resolve(dict.Subtype)) === "Type0";
  let map = null;
  const tu = doc.resolve(dict.ToUnicode);
  if (tu?.__stream) {
    try {
      map = parseToUnicode(latin1(doc.decodeStream(tu)));
    } catch {
      map = null;
    }
  }
  const bytesPerCode = type0 ? 2 : 1;
  return (bytes) => {
    let out = "";
    if (map) {
      if (bytesPerCode === 2) {
        for (let i = 0; i + 1 < bytes.length; i += 2) out += map.get((bytes[i] << 8) | bytes[i + 1]) ?? "";
        if (bytes.length % 2) out += map.get(bytes[bytes.length - 1]) ?? "";
      } else {
        for (const b of bytes) out += map.get(b) ?? String.fromCharCode(b);
      }
      return out;
    }
    if (bytesPerCode === 2) {
      for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      return out;
    }
    return latin1(bytes);
  };
}

function extractText(content, doc, resources, depth) {
  if (depth > 8) return "";
  const fontDict = doc.resolve(resources?.Font) ?? {};
  const fonts = new Map();
  const decoderFor = (name) => {
    if (!fonts.has(name)) fonts.set(name, fontDecoder(doc, fontDict[name]));
    return fonts.get(name);
  };
  let decoder = fontDecoder(doc, undefined);
  let out = "";
  let x = 0;
  let y = 0;
  let lastX = null;
  let lastY = null;
  let fontSize = 12;
  let leading = 0;
  const operands = [];
  const newline = () => {
    if (out && !out.endsWith("\n")) out += "\n";
    lastX = null;
    lastY = null;
  };
  const show = (bytes) => {
    if (!bytes) return;
    if (lastY !== null && Math.abs(y - lastY) > 1) newline();
    else if (lastX !== null && x - lastX > fontSize * 0.3 && out && !/\s$/.test(out)) out += " ";
    const text = decoder(bytes);
    out += text;
    lastX = x + text.length * fontSize * 0.5;
    lastY = y;
  };
  const p = new Parser(content, 0);
  while (p.pos < content.length) {
    p.skipWs();
    if (p.pos >= content.length) break;
    const ch = content[p.pos];
    if (ch === "(" || ch === "<" || ch === "[" || ch === "/" || /[+-.\d]/.test(ch)) {
      if (ch === "[") {
        p.pos++;
        const arr = [];
        for (;;) {
          p.skipWs();
          if (content[p.pos] === "]") {
            p.pos++;
            break;
          }
          arr.push(p.parseValue());
        }
        operands.push(arr);
      } else {
        operands.push(p.parseValue());
      }
      continue;
    }
    const word = /^[A-Za-z'"*]+/.exec(content.slice(p.pos));
    if (!word) {
      p.pos++;
      continue;
    }
    p.pos += word[0].length;
    const op = word[0];
    if (op === "ID") {
      // inline image: lewati data biner sampai EI
      const end = /\sEI\b/g;
      end.lastIndex = p.pos;
      const m = end.exec(content);
      p.pos = m ? m.index + m[0].length : content.length;
      operands.length = 0;
      continue;
    }
    if (op === "Tf") {
      const name = operands[0];
      fontSize = Number(operands[1]) || fontSize;
      decoder = decoderFor(name);
    } else if (op === "Tj") {
      show(operands[operands.length - 1]);
    } else if (op === "TJ") {
      const arr = operands[operands.length - 1] ?? [];
      for (const item of arr) {
        if (typeof item === "number") {
          if (item <= -180 && out && !/\s$/.test(out)) out += " ";
        } else if (item instanceof Uint8Array) {
          show(item);
        }
      }
    } else if (op === "'" || op === '"') {
      if (op === '"') leading = Number(operands[0]) || leading;
      newline();
      show(operands[operands.length - 1]);
    } else if (op === "Td" || op === "TD") {
      const tx = Number(operands[0]) || 0;
      const ty = Number(operands[1]) || 0;
      if (op === "TD") leading = -ty;
      x += tx;
      y += ty;
    } else if (op === "Tm") {
      x = Number(operands[4]) || 0;
      y = Number(operands[5]) || 0;
    } else if (op === "T*") {
      y -= leading;
      newline();
    } else if (op === "BT") {
      x = 0;
      y = 0;
    } else if (op === "Do") {
      const name = operands[operands.length - 1];
      const xo = doc.resolve((doc.resolve(resources?.XObject) ?? {})[name]);
      if (xo?.__stream && String(doc.resolve(xo.dict.Subtype)) === "Form") {
        const sub = extractText(latin1(doc.decodeStream(xo)), doc, doc.resolve(xo.dict.Resources) ?? resources, depth + 1);
        if (sub) {
          if (out && !out.endsWith("\n")) out += "\n";
          out += sub;
          lastX = null;
          lastY = null;
        }
      }
    }
    operands.length = 0;
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Teks per halaman dari byte PDF. */
export function pdfTextPages(bytes) {
  return new PdfDocument(bytes).textPages();
}

/** Struktur ringkas PDF. */
export function pdfStructure(bytes) {
  const doc = new PdfDocument(bytes);
  return { ...doc.structure(), pages: doc.getPages().length };
}
