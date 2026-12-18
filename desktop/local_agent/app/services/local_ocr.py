"""Windows OCR, no model downloads and no network fallback."""
import asyncio
import re
import threading

from PIL import Image

_lock = threading.Lock()


async def _read(image: Image.Image) -> str:
    from winrt.windows.media.ocr import OcrEngine
    from winrt.windows.graphics.imaging import SoftwareBitmap, BitmapPixelFormat
    from winrt.windows.security.cryptography import CryptographicBuffer

    engine = OcrEngine.try_create_from_user_profile_languages()
    if not engine:
        return ""
    pixels = image.convert("L")
    bound = min(OcrEngine.max_image_dimension, 3200)
    pixels.thumbnail((bound,bound))
    data = CryptographicBuffer.create_from_byte_array(pixels.tobytes())
    bitmap = SoftwareBitmap.create_copy_from_buffer(data,BitmapPixelFormat.GRAY8,pixels.width,pixels.height)
    try:
        result = await engine.recognize_async(bitmap)
        text = "\n".join(line.text for line in result.lines)
        return re.sub(r"(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])", "", text).strip()
    finally:
        bitmap.close()


def recognize(image: Image.Image) -> str:
    try:
        with _lock:
            return asyncio.run(asyncio.wait_for(_read(image),timeout=20))
    except (ImportError, OSError, RuntimeError, ValueError, AttributeError):
        return ""


def scan_page(path, number: int) -> str:
    import pypdfium2 as pdfium
    with _lock:
        doc = pdfium.PdfDocument(str(path))
        try:
            page = doc[number-1]
            scale = min(2.5, 3000/max(page.get_size()))
            bitmap = page.render(scale=scale)
            image = bitmap.to_pil().copy()
        finally:
            doc.close()
    return recognize(image)
