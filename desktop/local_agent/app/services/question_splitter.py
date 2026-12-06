import re
from pathlib import Path
from typing import Any

import pypdfium2 as pdfium
from PIL import Image

from app.db.local_store import LocalStore, new_id

_SECTION_HEADING_RE = re.compile(
    r"^\s*[一二三四五六七八九十]+[、.．]\s*(?:(?:单项|多项|不定项)?选择|填空|判断|名词解释|简答|计算|解答|证明|综合|应用|分析|论述)题(?:\s*[（(][^）)]*[）)])?\s*$"
)
_ANSWER_SHEET_HEADING_RE = re.compile(
    r"(?m)^\s*(?:【?\s*(?:参考答案|标准答案|试题答案|参考答案与解析|参考答案及评分标准|答案与解析|答案解析)\s*】?)\s*[:：]?\s*$"
)
_HARD_NOISE_RE = re.compile(
    r"密封线|装订线|线内不要答题|线外不要答题|本试卷共\s*\d+\s*页|第\s*\d+\s*页\s*共\s*\d+\s*页|"
    r"评卷人|复核人|核分人|考生须知|请将答案写在答题|答题前请.*填写|考试时间\s*[:：]?\s*\d+\s*分钟|"
    r"(?:闭卷|开卷)考试|考试形式\s*[:：]|学院\s*[:：_＿\-\s]{2,}|学号\s*[:：_＿\-\s]{2,}|姓名\s*[:：_＿\-\s]{2,}|"
    r"班级\s*[:：_＿\-\s]{2,}|专业\s*[:：_＿\-\s]{2,}|座位号\s*[:：_＿\-\s]{2,}|准考证号\s*[:：_＿\-\s]{2,}"
)
_META_KEYWORDS_RE = re.compile(
    r"学号|姓名|班级|学院|系别|专业|年级|考场|座号|座位号|准考证号|任课教师|总分|得分|题号|注意事项|答题纸|答题卡|试卷"
)
_DOMAIN_QUESTION_CUE_RE = re.compile(
    r"SELECT|SQL|关系模式|学生表|查询|主码|主键|外键|范式|函数依赖|E-R|已知|下列|计算|证明|设有|试求|若\s*|"
    r"求\s*[\(（\w\u4e00-\u9fa5]"
)
_INLINE_ANSWER_RE = re.compile(
    r"(?ms)^\s*(?:【\s*(?:参考答案|标准答案|答案与解析|参考解析|答案|解析)\s*】|(?:参考答案|标准答案|答案与解析|参考解析|答案|解析)\s*[:：])\s*(.+)$"
)
_INLINE_TAG_RE = re.compile(r"【\s*(?:考点|知识点)\s*[:：]\s*([^】]+)】")
_LEADING_QNUM_RE = re.compile(r"^\s*(?:第\s*(\d{1,3})\s*题|(\d{1,3})\s*[.、．\)）])\s*")
_PAGE_FOOTER_RE = re.compile(r"^\s*(?:第\s*\d+\s*页(?:\s*共\s*\d+\s*页)?|-\s*\d+\s*-|共\s*\d+\s*页)\s*$")


def is_exam_header_noise(stem: str) -> bool:
    """Return True when a parsed block is exam header/cover/seal/scoring metadata rather than a real question."""
    text = (stem or "").strip()
    if not text:
        return True

    core = _LEADING_QNUM_RE.sub("", text).strip()
    if len(core) < 4:
        return True

    if _SECTION_HEADING_RE.match(core) or _SECTION_HEADING_RE.match(text):
        return True

    if _PAGE_FOOTER_RE.match(core):
        return True

    # Real objective choices with A/B options are genuine questions even if mentioning 学号/姓名.
    has_choices = ("A." in text and "B." in text) or ("A．" in text and "B．" in text) or ("(A)" in text and "(B)" in text)
    if has_choices:
        return False

    # Seal lines / explicit form fill blanks for student info are always header noise unless clearly a DB/SQL question.
    if _HARD_NOISE_RE.search(text):
        if _DOMAIN_QUESTION_CUE_RE.search(text) and ("关系" in text or "SQL" in text.upper() or "表" in text):
            return False
        return True

    # Multiple student/exam metadata keywords without domain question cues -> cover/header/scoring table block.
    meta_hits = len(set(_META_KEYWORDS_RE.findall(text)))
    if meta_hits >= 2 and not _DOMAIN_QUESTION_CUE_RE.search(text):
        return True

    if meta_hits >= 1 and len(core) <= 36 and not _DOMAIN_QUESTION_CUE_RE.search(text):
        if re.search(r"[:：_＿\-]", core) or any(k in core for k in ("注意事项", "评分标准", "答题纸", "答题卡", "密封线")):
            return True

    return False


def _detect_figure_bboxes(img: Image.Image, max_boxes: int = 3) -> list[tuple[int, int, int, int]]:
    """Detect contiguous non-white graphic bands/boxes via Pillow grayscale row/column projection."""
    gray = img.convert("L")
    w, h = gray.size
    if w < 60 or h < 60:
        return []

    pixels = gray.load()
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


def _split_answer_section(text: str) -> tuple[str, dict[int, str]]:
    """Separate trailing standalone answer key section from question body."""
    m = _ANSWER_SHEET_HEADING_RE.search(text)
    if not m:
        return text, {}

    questions_body = text[: m.start()].strip()
    answers_body = text[m.end() :].strip()
    if not questions_body or not answers_body:
        return text, {}

    answers_map: dict[int, str] = {}
    split_pattern = re.compile(r"(?m)^(?=\s*(?:(?:\d{1,3})\s*[.、．\)）]|第\s*\d{1,3}\s*题))")
    for block in split_pattern.split(answers_body):
        block = block.strip()
        if not block:
            continue
        qm = _LEADING_QNUM_RE.match(block)
        if not qm:
            continue
        qnum = int(qm.group(1) or qm.group(2))
        ans_body = _LEADING_QNUM_RE.sub("", block, count=1).strip()
        if ans_body:
            answers_map[qnum] = ans_body

    return questions_body, answers_map


def _clean_exam_lines(text: str) -> str:
    """Strip cover headers, page footers, seal lines, and scoring tables line-by-line."""
    cleaned_lines: list[str] = []
    in_notice_block = False

    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            in_notice_block = False
            cleaned_lines.append("")
            continue

        if _PAGE_FOOTER_RE.match(line):
            continue

        if re.match(r"^\s*注意事项\s*[:：]?\s*$", line):
            in_notice_block = True
            continue

        if in_notice_block:
            if _SECTION_HEADING_RE.match(line):
                in_notice_block = False
            else:
                # Skip numbered exam instructions inside 注意事项 until section heading or blank line.
                continue

        if _HARD_NOISE_RE.search(line) and not _DOMAIN_QUESTION_CUE_RE.search(line):
            continue

        # Strip scoring grids like "题号 一 二 三 四 总分" or "得分 评卷人".
        line_meta = set(_META_KEYWORDS_RE.findall(line))
        if len(line_meta) >= 2 and not _DOMAIN_QUESTION_CUE_RE.search(line) and len(line) <= 60:
            continue

        cleaned_lines.append(raw_line)

    return "\n".join(cleaned_lines)


def _infer_section_hint(line: str) -> str | None:
    if not _SECTION_HEADING_RE.match(line.strip()):
        return None
    if "多选" in line or "多项" in line:
        return "multi_choice"
    if "选择" in line or "单选" in line:
        return "choice"
    if "填空" in line:
        return "fill_blank"
    return "subjective"


def _detect_options(stem: str) -> list[str]:
    found: list[str] = []
    for letter in ("A", "B", "C", "D", "E", "F"):
        if re.search(rf"(?:^|\s|[（(]){letter}[.．、\)）]", stem):
            found.append(letter)
        elif letter in ("A", "B") and (f"{letter}." in stem or f"{letter}．" in stem):
            found.append(letter)
    if "A" in found and "B" in found:
        return found
    return []


def _infer_question_type(stem: str, section_hint: str | None = None) -> tuple[str, list[str]]:
    opts = _detect_options(stem)
    if opts:
        if section_hint == "multi_choice" or "多选" in stem:
            return "multi_choice", opts
        return "choice", opts
    if section_hint == "fill_blank" or "____" in stem or "＿＿" in stem or re.search(r"（\s*）|\(\s*\)", stem):
        # If stem contains trailing "( )" AND has choice keywords, keep subjective vs fill_blank distinction.
        if re.search(r"_{2,}|＿{2,}", stem) or section_hint == "fill_blank":
            return "fill_blank", []
        if "（  ）" in stem or "（ ）" in stem:
            return "fill_blank", []
    if section_hint in ("choice", "multi_choice"):
        return section_hint, []
    return "subjective", []


def _extract_structured_questions(text: str) -> list[dict[str, Any]]:
    """Split exam text into cleaned, structured questions with optional inline/section answers and tags."""
    questions_body, trailing_answers = _split_answer_section(text)
    cleaned_body = _clean_exam_lines(questions_body)

    # Walk lines to remove Chinese section headers while remembering the active section type hint per block.
    lines_with_hints: list[tuple[str, str | None]] = []
    active_hint: str | None = None
    for line in cleaned_body.splitlines():
        maybe_hint = _infer_section_hint(line)
        if maybe_hint is not None:
            active_hint = maybe_hint
            continue
        lines_with_hints.append((line, active_hint))

    numbered_re = re.compile(r"^\s*(?:第\s*(\d{1,3})\s*题|(\d{1,3})\s*[.、．\)）])")
    blocks: list[tuple[str, str | None, int | None]] = []
    current_lines: list[str] = []
    current_hint: str | None = None
    current_num: int | None = None
    saw_numbered = False

    for line, hint in lines_with_hints:
        m = numbered_re.match(line)
        if m:
            if saw_numbered and current_lines:
                blocks.append(("\n".join(current_lines).strip(), current_hint, current_num))
            saw_numbered = True
            current_lines = [line]
            current_hint = hint
            current_num = int(m.group(1) or m.group(2))
        else:
            if saw_numbered or line.strip():
                current_lines.append(line)
                if current_hint is None:
                    current_hint = hint

    if current_lines:
        # If we found numbered questions in this paper, ignore unnumbered title preamble before Q1.
        if saw_numbered or blocks:
            if saw_numbered:
                blocks.append(("\n".join(current_lines).strip(), current_hint, current_num))
        else:
            whole = "\n".join(current_lines).strip()
            if whole:
                blocks.append((whole, current_hint, None))

    structured: list[dict[str, Any]] = []
    for raw_block, hint, qnum in blocks:
        if not raw_block:
            continue

        inline_tags: list[str] = []
        def _collect_tag(match: re.Match[str]) -> str:
            parts = [p.strip() for p in re.split(r"[,，、;/]", match.group(1)) if p.strip()]
            inline_tags.extend(parts)
            return ""

        block = _INLINE_TAG_RE.sub(_collect_tag, raw_block).strip()

        inline_answer: str | None = None
        ans_m = _INLINE_ANSWER_RE.search(block)
        if ans_m:
            inline_answer = ans_m.group(1).strip()
            block = block[: ans_m.start()].strip()

        # Re-check section heading lines that might remain inside block.
        stem_lines = [ln for ln in block.splitlines() if not _SECTION_HEADING_RE.match(ln.strip())]
        stem_md = "\n".join(stem_lines).strip()

        if is_exam_header_noise(stem_md):
            continue

        ref_answer = inline_answer or (trailing_answers.get(qnum) if qnum is not None else None)
        qtype, options = _infer_question_type(stem_md, section_hint=hint)
        structured.append(
            {
                "stem_md": stem_md,
                "question_type": qtype,
                "options": options,
                "reference_answer_md": ref_answer,
                "inline_tags": inline_tags,
            }
        )

    return structured


def _split_question_stems(text: str) -> list[str]:
    items = _extract_structured_questions(text)
    if items:
        return [it["stem_md"] for it in items]
    cleaned = text.strip()
    if cleaned and not is_exam_header_noise(cleaned):
        return [cleaned]
    return ["试卷原题"]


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
        parsed_questions = _extract_structured_questions(full_text)
        if not parsed_questions:
            # Preserve single fallback item when an exam image has diagrams only and no OCR text.
            parsed_questions = [
                {
                    "stem_md": "试卷原题",
                    "question_type": "subjective",
                    "options": [],
                    "reference_answer_md": None,
                    "inline_tags": [],
                }
            ]

        subject = self.store.get_subject(subject_id)
        chapters = {c["chapter_id"]: c["title"] for c in self.store.list_chapters(subject_id)}
        base_tags: list[str] = []
        if subject and subject.get("name"):
            base_tags.append(str(subject["name"]).strip())
        if chapter_id and chapter_id in chapters:
            base_tags.append(str(chapters[chapter_id]).strip())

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
        for idx, item in enumerate(parsed_questions):
            qid = first_qid if idx == 0 else new_id("q")
            rel_figs = cropped_rel_paths if idx == 0 else []
            merged_tags: list[str] = []
            for tag in [*base_tags, *item.get("inline_tags", [])]:
                clean_tag = str(tag).strip()
                if clean_tag and clean_tag not in merged_tags:
                    merged_tags.append(clean_tag)
                if len(merged_tags) >= 4:
                    break

            ref_ans = item.get("reference_answer_md")
            q = self.store.insert_exam_question(
                question_id=qid,
                subject_id=subject_id,
                material_id=material_id,
                chapter_id=chapter_id,
                question_type=item["question_type"],
                stem_md=item["stem_md"],
                options=item["options"],
                figure_rel_paths=rel_figs,
                reference_answer_md=ref_ans,
                tags=merged_tags,
                answer_source="uploaded" if ref_ans else None,
            )
            created.append(q)
        return created
