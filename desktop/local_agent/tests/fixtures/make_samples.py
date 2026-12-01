import stat
import zipfile
from pathlib import Path

from PIL import Image, ImageDraw
from pptx import Presentation


def _build_two_page_text_pdf(page1_text: str, page2_text: str) -> bytes:
    """Build a valid minimal 2-page PDF with extractable Helvetica text for pypdf."""
    objects: list[bytes] = []
    # 1: Catalog, 2: Pages, 3: Font, 4: Page1, 5: Stream1, 6: Page2, 7: Stream2
    s1 = f"BT /F1 14 Tf 72 720 Td ({page1_text}) Tj ET".encode("latin-1")
    s2 = f"BT /F1 14 Tf 72 720 Td ({page2_text}) Tj ET".encode("latin-1")

    objects.append(b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n")
    objects.append(b"2 0 obj << /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >> endobj\n")
    objects.append(b"3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n")
    objects.append(
        b"4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >> endobj\n"
    )
    objects.append(f"5 0 obj << /Length {len(s1)} >> stream\n".encode("ascii") + s1 + b"\nendstream endobj\n")
    objects.append(
        b"6 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >> endobj\n"
    )
    objects.append(f"7 0 obj << /Length {len(s2)} >> stream\n".encode("ascii") + s2 + b"\nendstream endobj\n")

    buf = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(buf))
        buf.extend(obj)

    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.extend(
        f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(buf)


def generate_samples(out_dir: Path) -> dict[str, Path]:
    """Generate synthetic .pptx, .pdf, exam .png, valid .zip, and malicious .zip fixtures."""
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Sample PPTX (2 slides)
    pptx_path = out_dir / "sample_slides.pptx"
    prs = Presentation()
    slide1 = prs.slides.add_slide(prs.slide_layouts[1])
    slide1.shapes.title.text = "第5章 内部排序"
    slide1.placeholders[1].text = "快速排序平均时间复杂度 O(n log n)，基于分治思想。"
    slide2 = prs.slides.add_slide(prs.slide_layouts[1])
    slide2.shapes.title.text = "归并排序与堆排序"
    slide2.placeholders[1].text = "归并排序是稳定排序，空间复杂度 O(n)。"
    prs.save(str(pptx_path))

    # 2. Sample 2-page PDF
    pdf_path = out_dir / "sample_notes.pdf"
    pdf_path.write_bytes(
        _build_two_page_text_pdf(
            "Page 1: Binary Search Tree inorder traversal produces sorted sequence",
            "Page 2: Red Black Tree guarantees O(log n) worst case search",
        )
    )

    # 3. Sample Exam Image with clear non-white figure diagram
    exam_png = out_dir / "sample_exam.png"
    img = Image.new("RGB", (600, 500), "white")
    draw = ImageDraw.Draw(img)
    draw.rectangle([80, 120, 380, 290], outline="black", width=4)
    draw.line([80, 120, 380, 290], fill="black", width=3)
    draw.ellipse([180, 160, 280, 250], outline="black", width=3)
    img.save(exam_png, format="PNG")

    # 4. Valid ZIP bundle containing macOS junk files that must be filtered cleanly
    valid_zip = out_dir / "valid_bundle.zip"
    with zipfile.ZipFile(valid_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(pptx_path, arcname="slides/lecture5.pptx")
        zf.write(pdf_path, arcname="notes/tree_notes.pdf")
        zf.writestr("__MACOSX/slides/._lecture5.pptx", b"appledouble")
        zf.writestr(".DS_Store", b"finder-meta")

    # 5. Malicious Zip Slip archive
    zipslip_zip = out_dir / "malicious_zipslip.zip"
    with zipfile.ZipFile(zipslip_zip, "w") as zf:
        zf.writestr("../../outside_evil.txt", b"pwned")

    # 6. Malicious symlink archive
    symlink_zip = out_dir / "malicious_symlink.zip"
    with zipfile.ZipFile(symlink_zip, "w") as zf:
        info = zipfile.ZipInfo("evil_link.pdf")
        info.create_system = 3  # Unix
        info.external_attr = (stat.S_IFLNK | 0o777) << 16
        zf.writestr(info, b"/etc/passwd")

    return {
        "pptx": pptx_path,
        "pdf": pdf_path,
        "exam_png": exam_png,
        "valid_zip": valid_zip,
        "zipslip_zip": zipslip_zip,
        "symlink_zip": symlink_zip,
    }


if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "generated"
    created = generate_samples(target)
    for k, v in created.items():
        print(f"{k}: {v}")
