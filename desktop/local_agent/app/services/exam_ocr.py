"""Recognize a screenshot in memory and reconstruct visual rows across OCR columns."""
import asyncio
import re
import unicodedata
from io import BytesIO
from statistics import median

from PIL import Image, ImageOps

from app.core.errors import AppError
from app.services import local_ocr


def format_words(words):
    boxes = sorted((r.y + r.height / 2, r.x, r.x + r.width, r.height, text.strip())
                   for text, r in words if text.strip())
    if not boxes:
        return ""
    height = median(box[3] for box in boxes)
    rows = []
    for box in boxes:
        if not rows or box[0] - rows[-1][0][0] > height * 0.72:
            rows.append([])
        rows[-1].append(box)
    lines = []
    columns = []
    for row in rows:
        cells = []
        starts = []
        right = None
        for _, x, end, _, text in sorted(row, key=lambda box: box[1]):
            if right is None or x - right > height * 1.35:
                cells.append("")
                starts.append(x)
            elif x - right > height * 0.2:
                cells[-1] += " "
            cells[-1] += text
            right = end
        cells = [normalize(cell) for cell in cells]
        if any(c in {"课程", "课程名称", "科目", "考试科目", "课程名"} for c in cells) and any(
            "时间" in c or "日期" in c for c in cells
        ):
            columns = starts
        elif columns and len(cells) < len(columns):
            # A blank seat, index or room must not shift later cells into the wrong column.
            aligned = [""] * len(columns)
            for x, cell in zip(starts, cells):
                index = min(range(len(columns)), key=lambda i: abs(columns[i] - x))
                if aligned[index]:
                    break
                aligned[index] = cell
            else:
                cells = aligned
        lines.append("\t".join(cells))
    return "\n".join(lines)


def normalize(cell):
    text = unicodedata.normalize("NFKC", cell)
    text = re.sub(r"(?<=\d)\s*[一·—–−]\s*(?=\d)", "-", text)
    text = re.sub(r"(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])", "", text)
    text = re.sub(r" *([年月日:()/.-]) *", r"\1", text)
    # OCR can split individual digits. Preserve a separator before the clock.
    text = re.sub(r"(?<=\d) +(?=\d)", "", text)
    return re.sub(r"(\d{4}[-./]\d{1,2}[-./]\d{1,2})(?=\d{2}:)", r"\1 ", text)


async def recognize(image):
    try:
        return await asyncio.wait_for(local_ocr._read(image, table=True), timeout=20)
    except (ImportError, OSError, RuntimeError, ValueError, AttributeError, TimeoutError) as exc:
        raise AppError(400, "INVALID_REQUEST", "本机 OCR 不可用，请检查 Windows 中文识别语言包或粘贴表格。") from exc


def read_screenshot(data):
    try:
        with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as source:
            if source.width * source.height > 16_000_000 or max(source.size) > 8192:
                raise AppError(413, "FILE_TOO_LARGE", "图片尺寸过大，请只截取考试表格。")
            image = ImageOps.exif_transpose(source)
            if "A" in image.getbands() or "transparency" in image.info:
                rgba = image.convert("RGBA")
                image = Image.new("RGB", rgba.size, "white")
                image.paste(rgba, mask=rgba.getchannel("A"))
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise AppError(400, "INVALID_REQUEST", "请使用有效的 PNG 或 JPG 截图。") from exc
    with image:
        return asyncio.run(recognize(image))
