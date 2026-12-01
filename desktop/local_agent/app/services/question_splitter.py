import re
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
from PIL import Image

from app.db.local_store import LocalStore, new_id


def _detect_figure_bboxes(img: Image.Image, max_boxes: int = 3) -> list[tuple[int, int, int, int]]:
    """Detect contiguous non-white graphic bands/boxes via Pillow grayscale row/column projection."""
    gray = img.convert("L")
    w, h = gray.size
    if w < 60 or h < 60:
        return []

    pixels = gray.load()
    # Find horizontal bands containing dark/non-white content (pixel < 235).
    row_counts: list[int] = []
    for y in range(h):
        cnt = 0
        for x in range(0, w, 2):
            if pixels[x, y] < 235:
                cnt += 2
        row_counts.append(cnt)

    bands: list[tuple[int, int]] = []
    in_band = False
    start_y = 0
    min_band_height = 40
    for y, cnt in enumerate(row_counts):
        if cnt >= 16 and not in_band:
            in_band = True
            start_y = y
        elif cnt < 16 and in_band:
            if y - start_y >= min_band_height:
                bands.append((start_y, y))
            in_band = False
    if in_band and (h - start_y) >= min_band_height:
        bands.append((start_y, h))

    boxes: list[tuple[int, int, int, int]] = []
    for y0, y1 in bands:
        min_x, max_x = w, 0
        for y in range(y0, y1, 2):
            for x in range(0, w, 2):
                if pixels[x, y] < 235:
                    if x < min_x:
                        min_x = x
                    if x > max_x:
                        max_x = x
        if max_x - min_x >= 40 and y1 - y0 >= 40:
            pad = 6
            boxes.append((max(0, min_x - pad), max(0, y0 - pad), min(w, max_x + pad), min(h, y1 + pad)))
        if len(boxes) >= max_boxes:
            break

    return boxes


def _split_question_stems(text: str) -> list[str]:
    pattern = re.compile(r"(?m)^(?=\s*(?:\d+[.、\)]|第\s*\d+\s*题))")
    parts = [p.strip() for p in pattern.split(text) if p.strip()]
    return parts if parts else ([text.strip()] if text.strip() else ["试卷原题"])


def _infer_question_type(stem: str) -> tuple[str, list[str]]:
    if all(opt in stem for opt in ("A.", "B.")) or all(opt in stem for opt in ("A．", "B．")):
        return "choice", ["A", "B", "C", "D"]
    if "____" in stem or "（  ）" in stem:
        return "fill_blank", []
    return "subjective", []


class QuestionSplitter:
    """Splits exam_paper materials into exam_questions and crops non-text figures to relative paths."""

    def __init__(self, store: LocalStore) -> None:
        self.store = store

    def process_exam_material(
        self,
        *,
        subject_id: str,
        material_id: str,
        chapter_id: str | None,
        source_path: Path,
        preview_pdf_path: Path,
        pages: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        figures_dir = self.store.data_dir / "subjects" / subject_id / "figures"
        figures_dir.mkdir(parents=True, exist_ok=True)

        full_text = "\n".join(str(p.get("text", "")).strip() for p in pages if str(p.get("text", "")).strip())
        stems = _split_question_stems(full_text)

        # Extract candidate page images for figure cropping.
        page_images: list[Image.Image] = []
        ext = source_path.suffix.lower()
        if ext in (".png", ".jpg", ".jpeg"):
            page_images.append(Image.open(source_path).convert("RGB"))
        elif preview_pdf_path.exists():
            pdf_doc = pdfium.PdfDocument(str(preview_pdf_path))
            try:
                for page_idx in range(min(len(pdf_doc), 5)):
                    page_images.append(pdf_doc[page_idx].render(scale=1.5).to_pil().convert("RGB"))
            finally:
                pdf_doc.close()

        cropped_rel_paths: list[str] = []
        first_qid = new_id("q")
        fig_idx = 0
        for img in page_images:
            for bbox in _detect_figure_bboxes(img):
                crop = img.crop(bbox)
                fig_name = f"{first_qid}_{fig_idx}.png"
                fig_path = figures_dir / fig_name
                crop.save(fig_path, format="PNG")
                rel_path = f"subjects/{subject_id}/figures/{fig_name}"
                cropped_rel_paths.append(rel_path)
                fig_idx += 1
            img.close()

        created: list[dict[str, Any]] = []
        for idx, stem in enumerate(stems):
            qid = first_qid if idx == 0 else new_id("q")
            qtype, options = _infer_question_type(stem)
            rel_figs = cropped_rel_paths if idx == 0 else []
            q = self.store.insert_exam_question(
                question_id=qid,
                subject_id=subject_id,
                material_id=material_id,
                chapter_id=chapter_id,
                question_type=qtype,
                stem_md=stem,
                options=options,
                figure_rel_paths=rel_figs,
            )
            created.append(q)
        return created
