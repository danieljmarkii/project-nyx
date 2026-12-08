"""Writes the synthetic PDF fixtures render-pdf-page's tests read.

No real person, pet, vet or clinic. Rerun to regenerate; the tests pin what each
file must do, not its bytes. Needs reportlab, pypdf, Pillow and pypdfium2.

    python3 make_fixtures.py supabase/functions/render-pdf-page/fixtures

Numbers follow the PDF support brief's fixture list
(docs/research/2026-12-visit-summary-pdf-support.md §8).
"""
import io
import os
import sys

import pypdfium2 as pdfium
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.annotations import FreeText
from pypdf.generic import BooleanObject, NameObject, NumberObject, TextStringObject
from reportlab.lib.pagesizes import landscape, letter
from reportlab.pdfgen import canvas

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)


def write(name, data):
    with open(os.path.join(OUT, name), "wb") as f:
        f.write(data)


def lab(pages):
    """A digital lab result: a 48 row results table in 7 pt type per page."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter, invariant=1)
    for p in range(pages):
        c.setFont("Helvetica-Bold", 14)
        c.drawString(54, 740, f"Synthetic Lab, chemistry panel, page {p + 1} of {pages}")
        c.setFont("Helvetica", 9)
        c.drawString(54, 722, "Patient TESTPET-0001, canine, collected 2026-01-02")
        c.setFont("Helvetica", 7)
        y = 700
        for r in range(48):
            c.drawString(54, y, f"ANALYTE-{p:02d}-{r:02d}")
            c.drawString(220, y, f"{r * 1.7 + 3.2:.1f}")
            c.drawString(300, y, "mg/dL")
            c.drawString(380, y, f"{r:.1f} to {r + 9:.1f}")
            y -= 13
        c.showPage()
    c.save()
    return buf.getvalue()


# 1 · digital lab result, 2 pages, small print
lab2 = lab(2)
write("f01-lab-2p.pdf", lab2)

# 2 · the same lab result as a scan: 150 dpi greyscale, skewed 0.6°, no text layer
doc = pdfium.PdfDocument(lab2)
scans = []
for i in range(len(doc)):
    img = doc[i].render(scale=150 / 72).to_pil().convert("L")
    scans.append(img.rotate(0.6, expand=False, fillcolor=255))
buf = io.BytesIO()
scans[0].save(buf, format="PDF", save_all=True, append_images=scans[1:], resolution=150, quality=70)
write("f02-scan-2p.pdf", buf.getvalue())

# 6 · password protected: a user password is needed to open it (AES-256 and RC4)
for alg, name in (("AES-256", "f06-locked-aes.pdf"), ("RC4-128", "f06-locked-rc4.pdf")):
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(lab2)))
    w.encrypt(user_password="synthetic-pass", owner_password="synthetic-owner", algorithm=alg)
    b = io.BytesIO()
    w.write(b)
    write(name, b.getvalue())

# 6, its neighbour · an owner password only: any viewer opens it without asking
w = PdfWriter(clone_from=PdfReader(io.BytesIO(lab2)))
w.encrypt(user_password="", owner_password="synthetic-owner", algorithm="AES-256")
b = io.BytesIO()
w.write(b)
write("f06-owner-only.pdf", b.getvalue())

# 11 · corrupt: the lab file cut off at a third of its length, and a %PDF- header over noise
write("f11-truncated.pdf", lab2[: len(lab2) // 3])
write("f11-garbage.pdf", b"%PDF-1.7\n" + bytes((i * 37 + 11) % 251 for i in range(4096)))

# 11 · zero pages: a well formed PDF whose page tree is empty
w = PdfWriter()
b = io.BytesIO()
w.write(b)
write("f11-zero-pages.pdf", b.getvalue())

# 12 · a portrait page carrying /Rotate 90, and a landscape page
w = PdfWriter(clone_from=PdfReader(io.BytesIO(lab(1))))
w.pages[0][NameObject("/Rotate")] = NumberObject(90)
b = io.BytesIO()
w.write(b)
write("f12-rotated.pdf", b.getvalue())

buf = io.BytesIO()
c = canvas.Canvas(buf, pagesize=landscape(letter), invariant=1)
c.setFont("Helvetica-Bold", 14)
c.drawString(54, 560, "Synthetic Lab, landscape summary sheet")
c.setFont("Helvetica", 9)
for r in range(30):
    c.drawString(54, 530 - r * 16, f"ROW-{r:02d}  value {r * 2.5:.1f}")
c.showPage()
c.save()
write("f12-landscape.pdf", buf.getvalue())

# 10, the form part · a filled text field whose value has no appearance stream.
# Only a renderer with forms on draws the value (the spike's R5); the test pins it.
buf = io.BytesIO()
c = canvas.Canvas(buf, pagesize=letter, invariant=1)
c.setFont("Helvetica", 12)
c.drawString(54, 740, "Synthetic form: weight field below")
c.acroForm.textfield(name="weight", x=54, y=640, width=300, height=40, value="", borderWidth=0, fontSize=20)
c.showPage()
c.save()
r = PdfReader(io.BytesIO(buf.getvalue()))
w = PdfWriter(clone_from=r)
for a in w.pages[0]["/Annots"]:
    field = a.get_object()
    field[NameObject("/V")] = TextStringObject("WEIGHT 21.4 KG")
    if "/AP" in field:
        del field["/AP"]
w._root_object["/AcroForm"][NameObject("/NeedAppearances")] = BooleanObject(True)
b = io.BytesIO()
w.write(b)
write("f10-form-value.pdf", b.getvalue())

# 10, the comment part · a sticky note whose text no renderer draws (the spike's R6)
buf = io.BytesIO()
c = canvas.Canvas(buf, pagesize=letter, invariant=1)
c.setFont("Helvetica", 12)
c.drawString(54, 740, "Synthetic page with a sticky note")
c.textAnnotation("Recheck the weight in two weeks", Rect=(300, 700, 320, 720), addtopage=1, name="note1")
c.showPage()
c.save()
write("f10-sticky-note.pdf", buf.getvalue())

# 10, the note part · a FreeText note, drawn only with annotations on (the spike's R8)
buf = io.BytesIO()
c = canvas.Canvas(buf, pagesize=letter, invariant=1)
c.setFont("Helvetica", 12)
c.drawString(54, 740, "Synthetic page with a typed note")
c.showPage()
c.save()
w = PdfWriter(clone_from=PdfReader(io.BytesIO(buf.getvalue())))
w.add_annotation(
    page_number=0,
    annotation=FreeText(
        text="RECHECK 2 WEEKS", rect=(54, 600, 354, 660), font="Helvetica", font_size="24pt",
        font_color="000000", border_color="000000", background_color="ffffff",
    ),
)
b = io.BytesIO()
w.write(b)
write("f10-freetext-note.pdf", b.getvalue())

# not a PDF at all: a JPEG's bytes, to pin the byte sniff
img = Image.new("L", (64, 64), 200)
b = io.BytesIO()
img.save(b, format="JPEG")
write("not-a-pdf.jpg.pdf", b.getvalue())

print("\n".join(sorted(os.listdir(OUT))))
