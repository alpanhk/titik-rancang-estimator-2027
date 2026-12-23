//! Small, deterministic A4 writer. Identity-H CIDs are glyph IDs in embedded TrueType fonts.
//! A ToUnicode map keeps Indonesian text and engineering symbols searchable.
use anyhow::{Context, Result};
use std::{collections::BTreeMap, fmt::Write, io::Write as _, path::Path};
use ttf_parser::{Face, GlyphId};
pub const INK: &str = "0.086 0.231 0.282";
pub const GREEN: &str = "0.03 0.41 0.34";
pub const MUTE: &str = "0.29 0.39 0.43";
pub const CLAY: &str = "0.67 0.30 0.13";
pub const RULE: &str = "0.77 0.83 0.84";
pub const WHITE: &str = "1 1 1";
const H: f32 = 841.89;

struct Font<'a> {
    bytes: &'a [u8],
    face: Face<'a>,
    used: BTreeMap<u16, char>,
}
impl<'a> Font<'a> {
    fn new(bytes: &'a [u8]) -> Result<Self> {
        let face =
            Face::parse(bytes, 0).map_err(|_| anyhow::anyhow!("Font laporan tidak valid"))?;
        Ok(Self {
            bytes,
            face,
            used: BTreeMap::new(),
        })
    }
    fn glyph(&self, c: char) -> GlyphId {
        self.face
            .glyph_index(c)
            .or_else(|| self.face.glyph_index('?'))
            .unwrap_or(GlyphId(0))
    }
    fn scale(&self, n: impl Into<f32>) -> i32 {
        (n.into() * 1000. / self.face.units_per_em() as f32).round() as i32
    }
    fn width(&self, g: GlyphId) -> i32 {
        self.scale(self.face.glyph_hor_advance(g).unwrap_or_default())
    }
    fn add(&self, objects: &mut Vec<Vec<u8>>, name: &str) {
        let n = objects.len() + 1;
        let mut widths = String::new();
        let mut cmap = String::from(
            "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
        );
        let entries = self.used.iter().collect::<Vec<_>>();
        for chunk in entries.chunks(100) {
            writeln!(cmap, "{} beginbfchar", chunk.len()).unwrap();
            for &(&id, &ch) in chunk {
                write!(widths, "{id} [{}] ", self.width(GlyphId(id))).unwrap();
                write!(cmap, "<{id:04X}> <").unwrap();
                for code in ch.encode_utf16(&mut [0; 2]) {
                    write!(cmap, "{code:04X}").unwrap();
                }
                cmap.push_str(">\n");
            }
            cmap.push_str("endbfchar\n");
        }
        cmap.push_str("endcmap\nCMapName currentdict /CMap defineresource pop\nend end\n");
        let b = self.face.global_bounding_box();
        let bbox = [b.x_min, b.y_min, b.x_max, b.y_max]
            .map(|v| self.scale(v).to_string())
            .join(" ");
        let (asc, desc, cap) = (
            self.scale(self.face.ascender()),
            self.scale(self.face.descender()),
            self.scale(self.face.capital_height().unwrap_or(self.face.ascender())),
        );
        objects.push(format!("<< /Type /Font /Subtype /Type0 /BaseFont /{name} /Encoding /Identity-H /DescendantFonts [{} 0 R] /ToUnicode {} 0 R >>",n+1,n+4).into_bytes());
        objects.push(format!("<< /Type /Font /Subtype /CIDFontType2 /BaseFont /{name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /CIDToGIDMap /Identity /FontDescriptor {} 0 R /W [{widths}] >>",n+2).into_bytes());
        objects.push(format!("<< /Type /FontDescriptor /FontName /{name} /Flags 32 /FontBBox [{bbox}] /ItalicAngle 0 /Ascent {asc} /Descent {desc} /CapHeight {cap} /StemV 90 /FontFile2 {} 0 R >>",n+3).into_bytes());
        objects.push(stream(
            self.bytes,
            &format!("/Length1 {}", self.bytes.len()),
        ));
        objects.push(stream(cmap.as_bytes(), ""));
    }
}
fn stream(data: &[u8], extra: &str) -> Vec<u8> {
    let mut out = format!("<< /Length {} {extra} >>\nstream\n", data.len()).into_bytes();
    out.extend(data);
    out.extend(b"\nendstream");
    out
}

pub struct Paper<'a> {
    fonts: [Font<'a>; 2],
    pub pages: Vec<String>,
}
impl<'a> Paper<'a> {
    pub fn new(regular: &'a [u8], bold: &'a [u8]) -> Result<Self> {
        Ok(Self {
            fonts: [Font::new(regular)?, Font::new(bold)?],
            pages: vec![],
        })
    }
    fn page(&mut self) -> &mut String {
        self.pages.last_mut().unwrap()
    }
    pub fn line(&mut self, x: f32, y: f32, u: f32, v: f32, w: f32, color: &str) {
        writeln!(
            self.page(),
            "{color} RG {w} w {x:.2} {:.2} m {u:.2} {:.2} l S",
            H - y,
            H - v
        )
        .unwrap();
    }
    pub fn rect(&mut self, x: f32, y: f32, w: f32, h: f32, color: &str) {
        writeln!(
            self.page(),
            "{color} rg {x:.2} {:.2} {w:.2} {h:.2} re f",
            H - y - h
        )
        .unwrap();
    }
    pub fn width(&self, text: &str, size: f32, bold: bool) -> f32 {
        let f = &self.fonts[bold as usize];
        text.chars()
            .map(|c| f.width(f.glyph(c)) as f32)
            .sum::<f32>()
            * size
            / 1000.
    }
    pub fn text(&mut self, x: f32, y: f32, size: f32, bold: bool, color: &str, text: &str) {
        let f = &mut self.fonts[bold as usize];
        let mut hex = String::with_capacity(text.len() * 4);
        for c in text.chars() {
            let id = f.glyph(c).0;
            f.used.entry(id).or_insert(c);
            write!(hex, "{id:04X}").unwrap();
        }
        writeln!(
            self.page(),
            "{color} rg BT /F{} {size:.2} Tf {x:.2} {:.2} Td <{hex}> Tj ET",
            bold as usize,
            H - y
        )
        .unwrap();
    }
    pub fn right(&mut self, x: f32, y: f32, size: f32, bold: bool, color: &str, s: &str) {
        self.text(x - self.width(s, size, bold), y, size, bold, color, s)
    }
    pub fn wrap(&self, text: &str, size: f32, bold: bool, max: f32) -> Vec<String> {
        let mut lines = vec![];
        for para in text.split('\n') {
            let mut line = String::new();
            let mut len = 0.;
            for word in para.split_whitespace() {
                if !line.is_empty() {
                    let space = self.width(" ", size, bold);
                    if len + space + self.width(word, size, bold) > max {
                        lines.push(std::mem::take(&mut line));
                        len = 0.;
                    } else {
                        line.push(' ');
                        len += space;
                    }
                }
                for c in word.chars() {
                    let font = &self.fonts[bold as usize];
                    let width = font.width(font.glyph(c)) as f32 * size / 1000.;
                    if len + width > max {
                        lines.push(std::mem::take(&mut line));
                        len = 0.;
                    }
                    len += width;
                    line.push(c);
                }
            }
            lines.push(line);
        }
        lines
    }
    pub fn save(self, path: &Path) -> Result<()> {
        let count = self.pages.len();
        let mut objects = vec![b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(), vec![]];
        let f0 = objects.len() + 1;
        self.fonts[0].add(&mut objects, "ArialMT");
        let f1 = objects.len() + 1;
        self.fonts[1].add(&mut objects, "Arial-BoldMT");
        let mut kids = String::new();
        for page in self.pages {
            // A4, single-sided left binding. Keep the original vector content and font metrics.
            let page = format!("q 0.89 0 0 0.89 53 46 cm\n{page}\nQ");
            let id = objects.len() + 1;
            write!(kids, "{id} 0 R ").unwrap();
            objects.push(format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 {H}] /Resources << /Font << /F0 {f0} 0 R /F1 {f1} 0 R >> >> /Contents {} 0 R >>",id+1).into_bytes());
            objects.push(stream(page.as_bytes(), ""));
        }
        objects[1] = format!("<< /Type /Pages /Count {count} /Kids [{kids}] >>").into_bytes();
        let mut out = b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n".to_vec();
        let size = objects.len() + 1;
        let mut xref = format!("xref\n0 {size}\n0000000000 65535 f \n");
        for (idx, obj) in objects.into_iter().enumerate() {
            writeln!(xref, "{:010} 00000 n ", out.len()).unwrap();
            writeln!(out, "{} 0 obj", idx + 1)?;
            out.extend(obj);
            out.extend(b"\nendobj\n");
        }
        let offset = out.len();
        writeln!(
            out,
            "{xref}trailer\n<< /Size {size} /Root 1 0 R >>\nstartxref\n{offset}\n%%EOF"
        )?;
        std::fs::write(path, out).with_context(|| format!("Gagal menulis PDF {}", path.display()))
    }
}
