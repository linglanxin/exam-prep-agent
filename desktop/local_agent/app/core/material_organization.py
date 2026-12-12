"""Local hints from folder names, file names and document titles. Never open a supplied path."""
import re
from pathlib import Path

from app.core.errors import AppError

MARKDOWN_EXTENSIONS = {".md", ".markdown"}
_CATEGORY_WORDS = {
    "exam_paper": r"试卷|真题|模拟卷|模拟题|期[末中]考试(?!大纲|范围|复习|总结)|试题|历年卷|考试卷|exam(?!ple)|quiz",
    "syllabus": r"考纲|大纲|提纲|考试范围|考点|复习重点|syllabus|outline",
    "notes": r"笔记|总结|小结|速记|知识点|notes?|summary",
    "examples": r"例题|习题|作业|练习|题解|题库|homework|exercises?|examples?",
    "textbook": r"教材|课本|教科书|textbook|出版社",
    "slides": r"课件|讲义|幻灯片|slides?|pptx?",
}
_CHAPTER = re.compile(
    r"第\s*([零〇一二三四五六七八九十百\d]+)\s*(章|节|讲|单元|篇)|"
    r"(?:chapter|ch\.?|lecture|unit)[ _-]*(\d{1,3})(?!\d)|^(\d{1,3})(?=[.、_\s-]|$)", re.I
)
_SEPARATOR = " \t#*_-.、:：|（）()"


def folder_hints(relative_path: str | None, filename: str) -> tuple[str, ...] | None:
    if not relative_path:
        return None
    parts = relative_path.replace("\\", "/").split("/")
    if (len(parts) < 2 or len(parts) > 64 or parts[-1] != filename
            or any(p in ("", ".", "..") or ":" in p or "\0" in p or len(p) > 255 for p in parts)):
        raise AppError(400, "INVALID_REQUEST", "文件夹相对路径无效")
    # The selected root normally names the course, not a chapter.
    start = 0 if _CHAPTER.match(parts[0]) or category_hint(parts[0], exact=True) else 1
    return tuple(parts[start:-1])


def category_hint(text: str, *, exact: bool = False) -> str | None:
    match = re.fullmatch if exact else re.search
    return next((cat for cat, pattern in _CATEGORY_WORDS.items() if match(pattern, text, re.I)), None)


def local_category(filename: str, sample: str) -> str:
    path = Path(filename)
    # A note can mention an exam or contain practice questions; prioritise its own title.
    for label in (path.stem, sample.strip().split("\n", 1)[0][:100]):
        if hint := category_hint(label):
            return hint
    if path.suffix.lower() in MARKDOWN_EXTENSIONS:
        return "notes"
    return category_hint(sample[:400]) or "slides"


def chapter_key(title: str) -> str:
    """Match e.g. 第一章, 第01章 and Chapter 1 within the same parent."""
    match = _CHAPTER.match(title)
    if not match:
        return re.sub(r"[\s_-]", "", title.casefold())
    number = match[1] or match[3] or match[4]
    digits = number.translate(str.maketrans("零〇一二三四五六七八九", "00123456789"))
    if "十" in digits and "百" not in digits:
        tens, ones = digits.split("十", 1)
        digits = (tens or "1") + (ones or "0")
    return (match[2] or "章") + (digits.lstrip("0") or "0")


def folder_chapters(folders: tuple[str, ...]) -> list[str]:
    titles = [name.strip() for name in folders if name.strip() and not category_hint(name, exact=True)
              and name not in ("资料", "课程资料", "复习资料", "复习", "图片", "文档", "PDF", "其他")]
    return titles


def document_chapter(filename: str, sample: str) -> list[str]:
    heading = re.search(r"(?m)^#{1,6}[ \t]+([^\n]+)", sample[:1200])
    first_line = sample.strip().split("\n", 1)[0]
    labels = [Path(filename).stem, heading[1] if heading else first_line]
    for label in labels:
        label = label.strip(_SEPARATOR)
        if match := _CHAPTER.search(label):
            # Section filenames like 2.1 and 2.2 belong to the same chapter.
            if match[4] and re.match(r"\.\d", label[match.end():]):
                return [f"第{int(match[4])}章"]
            suffix = label[match.end():].strip(_SEPARATOR)
            if category_hint(suffix, exact=True):
                suffix = ""
            title = f"第{int(match[4])}章" if match[4] else match[0]
            return [f"{title} {suffix}".strip()[:80]]
    if heading:
        title = heading[1].strip(_SEPARATOR)
        if title and len(title) <= 80 and not category_hint(title, exact=True):
            return [title]
    return []
