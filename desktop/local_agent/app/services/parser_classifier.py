import io
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
from docx import Document
from pptx import Presentation
from pypdf import PdfReader

from app.core.errors import AppError
from app.core.material_organization import MARKDOWN_EXTENSIONS
from app.services.llm_router import LLMRouter


def _extract_pdf_pages_text(pdf_path: Path, llm_router: LLMRouter | None) -> list[dict[str, Any]]:
    pages: list[dict[str, Any]] = []
    reader = PdfReader(str(pdf_path))
    pdf_doc = None
    try:
        for page_no, page in enumerate(reader.pages, start=1):
            txt = (page.extract_text() or "").strip()
            if not txt and llm_router is not None:
                if pdf_doc is None:
                    pdf_doc = pdfium.PdfDocument(str(pdf_path))
                if page_no - 1 < len(pdf_doc):
                    bitmap = pdf_doc[page_no - 1].render(scale=1.5)
                    pil_img = bitmap.to_pil()
                    buf = io.BytesIO()
                    pil_img.save(buf, format="PNG")
                    txt = llm_router.ocr_image(buf.getvalue()).strip()
            pages.append({"preview_page_no": page_no, "text": txt or f"[第{page_no}页]"})
    finally:
        if pdf_doc is not None:
            pdf_doc.close()
    return pages or [{"preview_page_no": 1, "text": pdf_path.stem}]


def extract_pages_text(
    source_path: Path,
    preview_pdf_path: Path,
    llm_router: LLMRouter | None,
) -> list[dict[str, Any]]:
    """Extract per-page text aligned to 1-based preview_page_no across Office, PDF, and image files."""
    ext = source_path.suffix.lower()
    pages: list[dict[str, Any]] = []

    if ext in MARKDOWN_EXTENSIONS:
        try:
            text = source_path.read_text(encoding="utf-8-sig")
        except UnicodeDecodeError as exc:
            raise AppError(400, "INVALID_REQUEST", "请将 Markdown 文件另存为 UTF-8 后重新导入") from exc
        if not text.strip() or "\x00" in text:
            raise AppError(400, "INVALID_REQUEST", "Markdown 文件为空或含有二进制内容")
        return [{"preview_page_no": 1, "text": text}]

    if ext == ".pptx":
        prs = Presentation(str(source_path))
        for page_no, slide in enumerate(prs.slides, start=1):
            parts: list[str] = []
            for shape in slide.shapes:
                if shape.has_text_frame:
                    txt = shape.text_frame.text.strip()
                    if txt:
                        parts.append(txt)
                elif shape.has_table:
                    for row in shape.table.rows:
                        row_txt = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                        if row_txt:
                            parts.append(row_txt)
            pages.append({"preview_page_no": page_no, "text": "\n".join(parts)})
        return pages or [{"preview_page_no": 1, "text": source_path.stem}]

    if ext == ".docx":
        doc = Document(str(source_path))
        paragraphs = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        joined = "\n".join(paragraphs) or source_path.stem
        total_pages = 1
        if preview_pdf_path.exists():
            try:
                reader = PdfReader(str(preview_pdf_path))
                total_pages = max(1, len(reader.pages))
            except Exception:
                total_pages = 1
        step = max(1, (len(joined) + total_pages - 1) // total_pages)
        for idx in range(total_pages):
            chunk = joined[idx * step : (idx + 1) * step].strip()
            if chunk or idx == 0:
                pages.append({"preview_page_no": idx + 1, "text": chunk or source_path.stem})
        return pages

    if ext in (".ppt", ".doc"):
        if preview_pdf_path.exists():
            try:
                return _extract_pdf_pages_text(preview_pdf_path, llm_router)
            except Exception:
                pass
        return [{"preview_page_no": 1, "text": source_path.stem}]

    if ext == ".pdf":
        return _extract_pdf_pages_text(source_path, llm_router)

    if ext in (".png", ".jpg", ".jpeg"):
        ocr_text = llm_router.ocr_image(source_path.read_bytes()).strip() if llm_router else ""
        return [{"preview_page_no": 1, "text": ocr_text or f"[图片资料] {source_path.name}"}]

    return [{"preview_page_no": 1, "text": source_path.stem}]


def chunk_pages(pages: list[dict[str, Any]], max_chars: int = 800) -> list[dict[str, Any]]:
    """Split extracted page text into searchable chunks while retaining exact preview_page_no."""
    chunks: list[dict[str, Any]] = []
    for p in pages:
        page_no = int(p["preview_page_no"])
        text = str(p["text"]).strip()
        if not text:
            continue
        if len(text) <= max_chars:
            chunks.append({"preview_page_no": page_no, "content": text})
            continue
        for start in range(0, len(text), max_chars):
            part = text[start : start + max_chars].strip()
            if part:
                chunks.append({"preview_page_no": page_no, "content": part})
    return chunks
