"""Windows OCR, no model downloads and no network fallback."""
import asyncio
import re
import threading

from PIL import Image

_lock = threading.Lock()


async def _read(image: Image.Image, *, table=False) -> str:
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.graphics.imaging import SoftwareBitmap, BitmapPixelFormat
    from winrt.windows.security.cryptography import CryptographicBuffer

    engine = OcrEngine.try_create_from_user_profile_languages()
    if not engine:
        if table:
            raise RuntimeError("OCR unavailable")
        return ""
    pixels = image.convert("L")
    bound = min(OcrEngine.max_image_dimension, 3200)
    if table and max(pixels.size) < bound:
        scale = min(1.7, bound / max(pixels.size))
        pixels = pixels.resize(tuple(max(1, round(size * scale)) for size in pixels.size), Image.Resampling.BICUBIC)
    else:
        pixels.thumbnail((bound,bound))
    data = CryptographicBuffer.create_from_byte_array(pixels.tobytes())
    bitmap = SoftwareBitmap.create_copy_from_buffer(data,BitmapPixelFormat.GRAY8,pixels.width,pixels.height)
    try:
        result = await engine.recognize_async(bitmap)
        if table:
            from app.services.exam_ocr import format_words
            return format_words((word.text, word.bounding_rect) for line in result.lines for word in line.words)
        text = "\n".join(line.text for line in result.lines)
        return re.sub(r"(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])", "", text).strip()
    finally:
        bitmap.close()


async def _recognize(image: Image.Image) -> str:
    try:
        return await asyncio.wait_for(_read(image), timeout=20)
    except (ImportError, OSError, RuntimeError, ValueError, AttributeError):
        return ""


def recognize(image: Image.Image) -> str:
    return asyncio.run(_recognize(image))


def scan_pages(path, numbers: list[int]) -> dict[int, str]:
    """One PDF handle and event loop per batch. Serialize PDFium, never OCR waits."""
    import pypdfium2 as pdfium
    result = {}
    with _lock:
        doc = pdfium.PdfDocument(str(path))
    try:
        with asyncio.Runner() as runner:
            for number in numbers:
                try:
                    with _lock:
                        page = doc[number-1]
                        try:
                            width, height = page.get_size()
                            # Avoid oversizing text in panoramic slides and cropped strips.
                            scale = 1.5 if width > 2 * height else 2.5
                            bitmap = page.render(scale=min(scale, 3000/max(width,height)))
                            try:
                                image = bitmap.to_pil().copy()
                            finally:
                                bitmap.close()
                        finally:
                            page.close()
                    with image:
                        result[number] = runner.run(_recognize(image))
                except Exception:
                    # Keep other pages readable if a single raster cannot be decoded.
                    result[number] = ""
    finally:
        with _lock:
            doc.close()
    return result


def scan_page(path, number: int) -> str:
    return scan_pages(path,[number])[number]
