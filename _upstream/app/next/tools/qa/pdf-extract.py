"""QA-only independent verification across all Chromium PDF pages.

Pemakaian: pdf-extract.py <berkas.pdf> [berkas-teks-yang-diizinkan]

Bila berkas teks kedua diberikan, teks itu adalah isi laporan asli (.paper).
Setiap baris PDF yang tidak ditemukan di dalamnya dilaporkan sebagai
outsidePages: bukti ada chrome aplikasi (ribbon, Navigator, Properties,
toolbar, status bar, kontrol interaktif, elemen debug) yang ikut tercetak.
Nomor halaman bawaan dokumen ("Halaman 1 / 3") diizinkan.

Keluaran: JSON {"pages": n, "hasAmount": bool, "chromePages": [...],
"blankPages": [...], "outsidePages": {"<halaman>": ["baris", ...]}}
"""
import json
import re
import sys

import pymupdf


def normalized(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def skeleton(text: str) -> str:
    """Kerangka huruf/angka: tahan beda tanda baca dan glyph pengganti ASCII."""
    return re.sub(r"\s+", " ", re.sub(r"[^0-9A-Za-z]+", " ", text)).strip().lower()


with pymupdf.open(sys.argv[1]) as document:
    texts = [page.get_text() for page in document]
allowed = None
if len(sys.argv) > 2:
    with open(sys.argv[2], encoding="utf-8") as handle:
        allowed = skeleton(handle.read())
chrome = re.compile(r"Navigator|Database Master|Properties|Pratinjau Laporan|Cetak\s*/\s*PDF", re.I)
result = {
    "pages": len(texts),
    "hasAmount": any(re.search(r"(?<!\d)790[.\s]?000(?:,00)?(?!\d)", text) for text in texts),
    "chromePages": [i + 1 for i, text in enumerate(texts) if chrome.search(text)],
    "blankPages": [i + 1 for i, text in enumerate(texts) if not text.strip()],
}
if allowed is not None:
    outside = {}
    for i, text in enumerate(texts):
        extra = []
        for part in text.splitlines():
            line = normalized(part)
            if not line or re.fullmatch(r"Halaman \d+ / \d+", line):
                continue
            if skeleton(line) and skeleton(line) not in allowed:
                extra.append(line)
        if extra:
            outside[i + 1] = extra
    result["outsidePages"] = outside
print(json.dumps(result))
