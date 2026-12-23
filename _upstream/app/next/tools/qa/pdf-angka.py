"""QA-only: baca ulang PDF fisik dengan PyMuPDF dan cari angka yang diharapkan.

Dipakai tools/qa/p1-01-scope.mjs untuk membuktikan angka cakupan Kurva S
benar-benar tercetak di PDF, bukan hanya ada di DOM. Format Indonesia
(titik ribuan, koma desimal) dinormalkan sebelum dibandingkan.

Pemakaian: py tools/qa/pdf-angka.py <berkas.pdf> <angka> [angka ...]
Keluaran: JSON {"pages": n, "found": {"<angka>": bool}}
"""
import json
import re
import sys

import pymupdf


def main() -> int:
    if len(sys.argv) < 3:
        print("pemakaian: pdf-angka.py <berkas.pdf> <angka> [angka ...]", file=sys.stderr)
        return 2
    pdf_path = sys.argv[1]
    expected = [float(x) for x in sys.argv[2:]]
    with pymupdf.open(pdf_path) as document:
        texts = [page.get_text() for page in document]
    raw = "\n".join(texts)
    # "100.000,00" -> "100000.00": buang titik ribuan, koma desimal jadi titik.
    normal = re.sub(r"(?<=\d)\.(?=\d{3}(?:\D|$))", "", raw).replace(",", ".")
    numbers = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", normal)]
    found = {
        str(e): any(abs(n - e) < 0.01 for n in numbers) for e in expected
    }
    print(json.dumps({"pages": len(texts), "found": found}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
