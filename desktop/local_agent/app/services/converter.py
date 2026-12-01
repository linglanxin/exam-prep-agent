import os
import shutil
import sys
from pathlib import Path
from typing import Callable

import httpx
from PIL import Image
from pypdf import PdfReader

from app.core.config import Settings
from app.core.errors import AppError

PDFFallbackFn = Callable[[Path, Path], None]


class PreviewConverter:
    """Converts study materials into local preview PDFs under subjects/<id>/previews/."""

    def __init__(
        self,
        settings: Settings,
        pdf_fallback: PDFFallbackFn | None = None,
        allow_com: bool | None = None,
    ) -> None:
        self.settings = settings
        self._pdf_fallback = pdf_fallback
        if allow_com is None:
            allow_com = os.getenv("LOCAL_AGENT_DISABLE_COM", "") != "1"
        self._allow_com = allow_com

    def convert_to_preview_pdf(self, source_path: Path, preview_pdf_path: Path) -> int:
        preview_pdf_path.parent.mkdir(parents=True, exist_ok=True)
        ext = source_path.suffix.lower()

        if ext == ".pdf":
            shutil.copy2(source_path, preview_pdf_path)
        elif ext in (".png", ".jpg", ".jpeg"):
            with Image.open(source_path) as img:
                rgb = img.convert("RGB")
                rgb.save(preview_pdf_path, "PDF", resolution=150.0)
        elif ext in (".pptx", ".docx"):
            if not (self._allow_com and self._try_windows_com_convert(source_path, preview_pdf_path)):
                self._cloud_fallback_convert(source_path, preview_pdf_path)
        else:
            raise AppError(400, "INVALID_REQUEST", f"不支持的文件格式: {ext}")

        try:
            reader = PdfReader(str(preview_pdf_path))
            return max(1, len(reader.pages))
        except Exception:
            return 1

    @staticmethod
    def _try_windows_com_convert(source_path: Path, preview_pdf_path: Path) -> bool:
        if sys.platform != "win32":
            return False
        try:
            import pythoncom  # type: ignore
            import win32com.client  # type: ignore
        except ImportError:
            return False

        ext = source_path.suffix.lower()
        pythoncom.CoInitialize()
        try:
            if ext == ".docx":
                for prog_id in ("Word.Application", "Kwps.Application"):
                    try:
                        app = win32com.client.Dispatch(prog_id)
                        app.Visible = False
                        doc = app.Documents.Open(str(source_path.resolve()), ReadOnly=True)
                        doc.SaveAs(str(preview_pdf_path.resolve()), FileFormat=17)
                        doc.Close(False)
                        app.Quit()
                        return preview_pdf_path.exists()
                    except Exception:
                        continue
            elif ext == ".pptx":
                for prog_id in ("PowerPoint.Application", "Kwpp.Application"):
                    try:
                        app = win32com.client.Dispatch(prog_id)
                        pres = app.Presentations.Open(str(source_path.resolve()), WithWindow=False)
                        pres.SaveAs(str(preview_pdf_path.resolve()), 32)
                        pres.Close()
                        app.Quit()
                        return preview_pdf_path.exists()
                    except Exception:
                        continue
        finally:
            pythoncom.CoUninitialize()
        return False

    def _cloud_fallback_convert(self, source_path: Path, preview_pdf_path: Path) -> None:
        if self._pdf_fallback is not None:
            self._pdf_fallback(source_path, preview_pdf_path)
            return
        if not self.settings.cloud_auth_token:
            raise AppError(401, "UNAUTHORIZED", "本机无 Office/WPS COM 且未登录云端账号，无法兜底转 PDF")

        url = f"{self.settings.cloud_helper_url}/api/tools/convert-to-pdf"
        with source_path.open("rb") as fp:
            with httpx.Client(timeout=60.0) as client:
                resp = client.post(
                    url,
                    headers={"Authorization": f"Bearer {self.settings.cloud_auth_token}"},
                    files={"file": (source_path.name, fp)},
                )
        if resp.status_code >= 400:
            raise AppError(resp.status_code, "UPSTREAM_ERROR", f"云端转 PDF 失败: {resp.text}")
        preview_pdf_path.write_bytes(resp.content)
