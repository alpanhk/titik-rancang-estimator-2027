// Generator fixture sintetis untuk selftest pembaca PDF/XLSX.
// Semua isi deterministik (tanpa waktu acak) agar hash dapat direproduksi.
import { deflateSync } from "node:zlib";
import { writeZip } from "../lib/zip.mjs";

const enc = new TextEncoder();
const bytes = (s) => enc.encode(s);

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const L = (s) => Buffer.from(s, "latin1");

function pdfLiteral(s) {
  return `(${String(s).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")})`;
}

class PdfWriter {
  constructor() {
    this.parts = [];
    this.length = 0;
    this.offsets = new Map();
  }
  raw(buf) {
    const b = Buffer.isBuffer(buf) ? buf : L(buf);
    this.parts.push(b);
    this.length += b.length;
    return this.length;
  }
  obj(num, body) {
    this.offsets.set(num, this.length);
    this.raw(`${num} 0 obj\n`);
    this.raw(body);
    this.raw("\nendobj\n");
  }
  streamObj(num, dict, data) {
    this.offsets.set(num, this.length);
    this.raw(`${num} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`);
    this.raw(data);
    this.raw("\nendstream\nendobj\n");
  }
  finish({ root, mode = "classic" }) {
    if (mode === "classic") {
      const xref = this.length;
      const max = Math.max(...this.offsets.keys()) + 1;
      let table = "xref\n0 " + max + "\n0000000000 65535 f \n";
      for (let n = 1; n < max; n++) {
        const off = this.offsets.get(n) ?? 0;
        table += `${String(off).padStart(10, "0")} 00000 n \n`;
      }
      this.raw(table);
      this.raw(`trailer\n<< /Size ${max} /Root ${root} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    }
    return Buffer.concat(this.parts);
  }
}

/**
 * PDF klasik dengan font Helvetica dan literal string.
 * @param {{pages:string[], title?:string}} opts
 */
export function makeClassicPdf({ pages }) {
  const w = new PdfWriter();
  w.raw("%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n");
  const pageObjs = pages.map((_, i) => 3 + i);
  const contentObjs = pages.map((_, i) => 3 + pages.length + i);
  w.obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  w.obj(
    2,
    `<< /Type /Pages /Kids [${pageObjs.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} /Resources << /Font << /F1 ${3 + pages.length * 2} 0 R >> >> >>`,
  );
  pages.forEach((text, i) => {
    w.obj(pageObjs[i], `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentObjs[i]} 0 R >>`);
    const content = `BT /F1 12 Tf 72 720 Td ${pdfLiteral(text)} Tj ET`;
    w.streamObj(contentObjs[i], "", L(content));
  });
  w.obj(3 + pages.length * 2, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  return w.finish({ root: 1, mode: "classic" });
}

function toUnicodeCMap() {
  return [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
    "/CMapName /Adobe-Identity-UCS def",
    "/CMapType 2 def",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    "1 beginbfchar",
    "<0000> <0020>",
    "endbfchar",
    "1 beginbfrange",
    "<0001> <00df> <0021>",
    "endbfrange",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
}

/** Encode teks Latin-1 ke glyph code Identity-H fixture (code = charCode - 0x20). */
export function encodeFixtureText(text) {
  let hex = "";
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0) - 0x20;
    if (code < 0 || code > 0xdf) hex += "0000";
    else hex += code.toString(16).padStart(4, "0");
  }
  return hex;
}

/**
 * PDF menyerupai keluaran Chromium: xref stream + object stream + Flate +
 * ToUnicode, tiga halaman (satu halaman boleh kosong / berisi penanda UI).
 * @param {{pages:Array<{text?:string, ops?:string}>}} opts
 */
export function makeXrefStreamPdf({ pages }) {
  const w = new PdfWriter();
  w.raw("%PDF-1.5\n%\u00e2\u00e3\u00cf\u00d3\n");
  const PAGE_BASE = 3;
  const CONTENT_BASE = PAGE_BASE + pages.length;
  const FONT = CONTENT_BASE + pages.length;
  const CIDFONT = FONT + 1;
  const TOUNICODE = FONT + 2;
  const OBJSTM = FONT + 3;
  const XREF = FONT + 4;

  const kids = pages.map((_, i) => `${PAGE_BASE + i} 0 R`).join(" ");
  // 1 catalog, 2 pages, 6 font, 10 CIDFont masuk object stream
  const objStmNums = [1, 2, FONT, CIDFONT];
  const objStmObjs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} /Resources << /Font << /F1 ${FONT} 0 R >> >> >>`,
    `<< /Type /Font /Subtype /Type0 /BaseFont /AAAAAA+Fixture /Encoding /Identity-H /DescendantFonts [${CIDFONT} 0 R] /ToUnicode ${TOUNICODE} 0 R >>`,
    "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /AAAAAA+Fixture /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 600 >>",
  ];
  let header = "";
  let body = "";
  objStmNums.forEach((num, i) => {
    header += `${num} ${body.length} `;
    body += `${objStmObjs[i]}\n`;
  });
  const objStmData = deflateSync(L(header + body));

  pages.forEach((page, i) => {
    w.obj(PAGE_BASE + i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${CONTENT_BASE + i} 0 R >>`);
    const ops = page.ops ?? (page.text ? `BT /F1 12 Tf 72 720 Td <${encodeFixtureText(page.text)}> Tj ET` : "q Q");
    w.streamObj(CONTENT_BASE + i, "/Filter /FlateDecode", deflateSync(L(ops)));
  });
  w.streamObj(TOUNICODE, "", L(toUnicodeCMap()));

  const objStmOffsets = new Map();
  objStmOffsets.set(OBJSTM, w.length);
  w.raw(`${OBJSTM} 0 obj\n<< /Type /ObjStm /N ${objStmNums.length} /First ${header.length} /Length ${objStmData.length} /Filter /FlateDecode >>\nstream\n`);
  w.raw(objStmData);
  w.raw("\nendstream\nendobj\n");

  // xref stream (W [1 4 2]); entri untuk objek di object stream = tipe 2.
  const maxObj = XREF + 1;
  const rowLen = 7;
  const raw = Buffer.alloc(maxObj * rowLen);
  const put = (num, type, a, b = 0) => {
    const o = num * rowLen;
    raw[o] = type;
    raw.writeUInt32BE(a >>> 0, o + 1);
    raw.writeUInt16BE(b, o + 5);
  };
  put(0, 0, 0, 0xffff);
  objStmNums.forEach((num, index) => put(num, 2, OBJSTM, index));
  put(OBJSTM, 1, objStmOffsets.get(OBJSTM));
  for (const [num, off] of w.offsets) if (!objStmNums.includes(num) && num !== XREF && num !== OBJSTM) put(num, 1, off);
  put(XREF, 1, w.length);
  // PNG Up predictor (Predictor 12, Columns 7)
  const predicted = Buffer.alloc((rowLen + 1) * maxObj);
  let prev = Buffer.alloc(rowLen);
  for (let r = 0; r < maxObj; r++) {
    predicted[r * (rowLen + 1)] = 2;
    for (let i = 0; i < rowLen; i++) {
      const v = raw[r * rowLen + i];
      predicted[r * (rowLen + 1) + 1 + i] = (v - prev[i]) & 0xff;
    }
    prev = raw.subarray(r * rowLen, (r + 1) * rowLen);
  }
  const xrefData = deflateSync(predicted);
  const xrefOff = w.length;
  w.raw(`${XREF} 0 obj\n<< /Type /XRef /Size ${maxObj} /W [1 4 2] /Root 1 0 R /Filter /FlateDecode /DecodeParms << /Columns 7 /Predictor 12 >> /Length ${xrefData.length} >>\nstream\n`);
  w.raw(xrefData);
  w.raw(`\nendstream\nendobj\nstartxref\n${xrefOff}\n%%EOF\n`);
  return Buffer.concat(w.parts);
}

// ---------------------------------------------------------------------------
// XLSX
// ---------------------------------------------------------------------------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function sheetXml(rows) {
  const body = rows
    .map((cells, r) => {
      const rowNo = r + 1;
      const xml = cells
        .map((c, ci) => {
          if (c === null || c === undefined) return "";
          const ref = `${String.fromCharCode(65 + ci)}${rowNo}`;
          if (typeof c === "string") return `<c r="${ref}" t="inlineStr"><is><t>${esc(c)}</t></is></c>`;
          if (typeof c === "number") return `<c r="${ref}"><v>${c}</v></c>`;
          if (c.shared !== undefined) return `<c r="${ref}" t="s"><v>${c.shared}</v></c>`;
          const attrs = [`r="${ref}"`];
          if (c.style !== undefined) attrs.push(`s="${c.style}"`);
          if (c.formula !== undefined) {
            return `<c ${attrs.join(" ")}><f>${esc(c.formula)}</f><v>${c.cached}</v></c>`;
          }
          return `<c ${attrs.join(" ")}><v>${c.value}</v></c>`;
        })
        .join("");
      return `<row r="${rowNo}">${xml}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:D${rows.length}"/>${body}</worksheet>`;
}

/** XLSX sintetis: shared strings, inline string, style satuan, formula + cache. */
export function makeXlsxFixture() {
  const rows1 = [
    ["Laporan QA"],
    [{ shared: 0 }, { shared: 1 }],
    ["Beton sintetis", { value: 583000, style: 1 }, { value: 2, style: 2 }, "Rp 1.234.567,89"],
    ["Total", { formula: "SUM(B3:B3)", cached: 583000 }],
    ["PPN", { formula: "B4*0.11", cached: 64130 }],
    ["Total+Ppn", { formula: "B4+B5", cached: 647130 }],
  ];
  const rows2 = [
    [2, "m2"],
    [3, "m3"],
    [25, "%"],
    ["1.234,56", "Rp"],
  ];
  const sheet1 = sheetXml(rows1);
  const sheet2 = sheetXml(rows2);
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Laporan" sheetId="1" r:id="rId1"/><sheet name="Satuan" sheetId="2" r:id="rId2"/></sheets></workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`;
  const sharedStrings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="2" uniqueCount="2"><si><t>Pekerjaan</t></si><si><t>Jumlah</t></si></sst>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;Rp&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="0.00&quot; m2&quot;"/></numFmts><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return writeZip([
    { name: "[Content_Types].xml", bytes: bytes(contentTypes) },
    { name: "_rels/.rels", bytes: bytes(rootRels) },
    { name: "xl/workbook.xml", bytes: bytes(workbook) },
    { name: "xl/_rels/workbook.xml.rels", bytes: bytes(wbRels) },
    { name: "xl/styles.xml", bytes: bytes(styles) },
    { name: "xl/sharedStrings.xml", bytes: bytes(sharedStrings) },
    { name: "xl/worksheets/sheet1.xml", bytes: bytes(sheet1), deflate: true },
    { name: "xl/worksheets/sheet2.xml", bytes: bytes(sheet2) },
  ]);
}
