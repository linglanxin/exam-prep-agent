import logging
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Callable

import httpx
from PIL import Image
from pptx import Presentation
from pypdf import PdfReader

from app.core.config import Settings
from app.core.errors import AppError

logger = logging.getLogger(__name__)

PDFFallbackFn = Callable[[Path, Path], None]
OFFICE_EXTENSIONS = (".pptx", ".ppt", ".docx", ".doc")


def _expected_min_pages(source_path: Path) -> int:
    if source_path.suffix.lower() == ".pptx":
        try:
            prs = Presentation(str(source_path))
            return max(1, len(prs.slides))
        except Exception as exc:
            logger.warning("Failed to inspect slide count for %s: %s", source_path.name, exc)
    return 1


def _validate_preview_pdf(source_path: Path, preview_pdf_path: Path) -> int:
    """Validate that preview_pdf_path is a non-empty valid PDF with sane page count."""
    if not preview_pdf_path.exists():
        raise ValueError("未生成预览 PDF 文件")
    size = preview_pdf_path.stat().st_size
    if size < 100:
        raise ValueError(f"生成的预览 PDF 过小或为空（{size} 字节）")
    with preview_pdf_path.open("rb") as fp:
        header = fp.read(5)
    if header != b"%PDF-":
        raise ValueError("生成的预览文件不是有效的 PDF 格式")

    try:
        reader = PdfReader(str(preview_pdf_path))
        page_count = len(reader.pages)
    except Exception as exc:
        raise ValueError(f"预览 PDF 解析失败: {exc}") from exc

    if page_count < 1:
        raise ValueError("预览 PDF 页数为 0")

    expected_min = _expected_min_pages(source_path)
    if expected_min > 1 and page_count < expected_min:
        raise ValueError(f"转换后的 PDF 页数异常（实际 {page_count} 页，原件共 {expected_min} 页）")

    return page_count


def _find_local_soffice() -> str | None:
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found
    if sys.platform == "win32":
        for candidate in (
            r"C:\Program Files\LibreOffice\program\soffice.exe",
            r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        ):
            if Path(candidate).exists():
                return candidate
    return None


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

    def convert_to_preview_pdf(
        self,
        source_path: Path,
        preview_pdf_path: Path,
        *,
        cloud_auth_token: str | None = None,
    ) -> int:
        preview_pdf_path.parent.mkdir(parents=True, exist_ok=True)
        ext = source_path.suffix.lower()

        if ext == ".pdf":
            shutil.copy2(source_path, preview_pdf_path)
            try:
                return _validate_preview_pdf(source_path, preview_pdf_path)
            except ValueError as exc:
                preview_pdf_path.unlink(missing_ok=True)
                raise AppError(422, "PREVIEW_CONVERT_FAILED", f"PDF 文件损坏或无法预览: {exc}") from exc

        if ext in (".png", ".jpg", ".jpeg"):
            try:
                with Image.open(source_path) as img:
                    rgb = img.convert("RGB")
                    rgb.save(preview_pdf_path, "PDF", resolution=150.0)
                return _validate_preview_pdf(source_path, preview_pdf_path)
            except Exception as exc:
                preview_pdf_path.unlink(missing_ok=True)
                raise AppError(422, "PREVIEW_CONVERT_FAILED", f"图片生成预览 PDF 失败: {exc}") from exc

        if ext in OFFICE_EXTENSIONS:
            preview_pdf_path.unlink(missing_ok=True)
            reasons: list[str] = []

            if self._allow_com:
                ok_com, com_err = self._try_windows_com_convert(source_path, preview_pdf_path)
                if ok_com:
                    try:
                        return _validate_preview_pdf(source_path, preview_pdf_path)
                    except ValueError as exc:
                        preview_pdf_path.unlink(missing_ok=True)
                        reasons.append(f"本机 Office/WPS COM 产物校验失败({exc})")
                elif com_err:
                    reasons.append(f"本机 Office/WPS COM: {com_err}")

                ok_lo, lo_err = self._try_local_libreoffice_convert(source_path, preview_pdf_path)
                if ok_lo:
                    try:
                        return _validate_preview_pdf(source_path, preview_pdf_path)
                    except ValueError as exc:
                        preview_pdf_path.unlink(missing_ok=True)
                        reasons.append(f"本机 LibreOffice 产物校验失败({exc})")
                elif lo_err:
                    reasons.append(f"本机 LibreOffice: {lo_err}")

            try:
                self._cloud_fallback_convert(
                    source_path,
                    preview_pdf_path,
                    cloud_auth_token=cloud_auth_token,
                )
                return _validate_preview_pdf(source_path, preview_pdf_path)
            except AppError as exc:
                preview_pdf_path.unlink(missing_ok=True)
                detail = f"{exc.message}"
                if reasons:
                    detail = f"{detail}（本地尝试：{'; '.join(reasons)}）"
                raise AppError(exc.status_code, exc.error_code, detail) from exc
            except ValueError as exc:
                preview_pdf_path.unlink(missing_ok=True)
                raise AppError(502, "PREVIEW_CONVERT_FAILED", f"云端转 PDF 产物校验失败: {exc}") from exc

        raise AppError(400, "INVALID_REQUEST", f"不支持的文件格式: {ext}")

    @staticmethod
    def _try_windows_com_convert(source_path: Path, preview_pdf_path: Path) -> tuple[bool, str | None]:
        if sys.platform != "win32":
            return False, None
        try:
            import pythoncom  # type: ignore
            import win32com.client  # type: ignore
        except ImportError:
            return False, "pywin32 未安装"

        ext = source_path.suffix.lower()
        src_abs = str(source_path.resolve())
        dst_abs = str(preview_pdf_path.resolve())
        last_err: str | None = None

        pythoncom.CoInitialize()
        try:
            if ext in (".docx", ".doc"):
                for prog_id in ("Word.Application", "Kwps.Application", "WPS.Application"):
                    app = None
                    doc = None
                    try:
                        app = win32com.client.DispatchEx(prog_id)
                        try:
                            app.Visible = False
                            app.DisplayAlerts = 0
                        except Exception:
                            pass
                        doc = app.Documents.Open(src_abs, ReadOnly=True)
                        preview_pdf_path.unlink(missing_ok=True)
                        try:
                            doc.ExportAsFixedFormat(dst_abs, 17)
                        except Exception:
                            doc.SaveAs(dst_abs, FileFormat=17)
                        if preview_pdf_path.exists():
                            _validate_preview_pdf(source_path, preview_pdf_path)
                            return True, None
                    except Exception as exc:
                        last_err = f"{prog_id}: {exc}"
                        preview_pdf_path.unlink(missing_ok=True)
                    finally:
                        if doc is not None:
                            try:
                                doc.Close(False)
                            except Exception:
                                pass
                        if app is not None:
                            try:
                                app.Quit()
                            except Exception:
                                pass

            elif ext in (".pptx", ".ppt"):
                for prog_id in ("PowerPoint.Application", "Kwpp.Application", "WPP.Application"):
                    app = None
                    pres = None
                    try:
                        app = win32com.client.DispatchEx(prog_id)
                        try:
                            app.DisplayAlerts = 1
                        except Exception:
                            pass
                        try:
                            pres = app.Presentations.Open(src_abs, ReadOnly=True, Untitled=False, WithWindow=False)
                        except Exception:
                            pres = app.Presentations.Open(src_abs, 1, 0, 0)
                        preview_pdf_path.unlink(missing_ok=True)
                        try:
                            # FixedFormatType=2 (PDF), Intent=2 (Print high-DPI vector quality)
                            pres.ExportAsFixedFormat(dst_abs, 2, 2)
                        except Exception:
                            try:
                                # 2 == ppFixedFormatTypePDF
                                pres.ExportAsFixedFormat(dst_abs, 2)
                            except Exception:
                                # 32 == ppSaveAsPDF
                                pres.SaveAs(dst_abs, 32)
                        if preview_pdf_path.exists():
                            _validate_preview_pdf(source_path, preview_pdf_path)
                            return True, None
                    except Exception as exc:
                        last_err = f"{prog_id}: {exc}"
                        preview_pdf_path.unlink(missing_ok=True)
                    finally:
                        if pres is not None:
                            try:
                                pres.Close()
                            except Exception:
                                pass
                        if app is not None:
                            try:
                                app.Quit()
                            except Exception:
                                pass
        finally:
            pythoncom.CoUninitialize()
        return False, last_err

    @staticmethod
    def _try_local_libreoffice_convert(source_path: Path, preview_pdf_path: Path) -> tuple[bool, str | None]:
        soffice = _find_local_soffice()
        if not soffice:
            return False, None
        with tempfile.TemporaryDirectory(prefix="local-lo-") as tmp:
            tmp_path = Path(tmp)
            profile_dir = tmp_path / "profile"
            out_dir = tmp_path / "out"
            profile_dir.mkdir(parents=True, exist_ok=True)
            out_dir.mkdir(parents=True, exist_ok=True)
            profile_uri = profile_dir.resolve().as_uri()
            cmd = [
                soffice,
                "--headless",
                f"-env:UserInstallation={profile_uri}",
                "--convert-to",
                "pdf",
                "--outdir",
                str(out_dir),
                str(source_path.resolve()),
            ]
            try:
                proc = subprocess.run(
                    cmd,
                    capture_output=True,
                    text=True,
                    timeout=60,
                    creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
                )
            except Exception as exc:
                return False, str(exc)

            if proc.returncode != 0:
                return False, (proc.stderr or proc.stdout or f"exit {proc.returncode}").strip()[:200]

            pdfs = list(out_dir.glob("*.pdf"))
            if not pdfs:
                return False, "LibreOffice 未输出 PDF 文件"
            shutil.copy2(pdfs[0], preview_pdf_path)
            return True, None

    def _cloud_fallback_convert(
        self,
        source_path: Path,
        preview_pdf_path: Path,
        *,
        cloud_auth_token: str | None = None,
    ) -> None:
        if self._pdf_fallback is not None:
            self._pdf_fallback(source_path, preview_pdf_path)
            return
        token = (cloud_auth_token or self.settings.cloud_auth_token or "").strip()
        if not token:
            raise AppError(
                401,
                "UNAUTHORIZED",
                "本机 Office/WPS 转 PDF 不可用且未获取到云端登录凭证，请重新登录后点击「重试转预览」",
            )

        url = f"{self.settings.cloud_helper_url}/api/tools/convert-to-pdf"
        try:
            with source_path.open("rb") as fp:
                with httpx.Client(timeout=90.0) as client:
                    resp = client.post(
                        url,
                        headers={"Authorization": f"Bearer {token}"},
                        files={"file": (source_path.name, fp)},
                    )
        except httpx.HTTPError as exc:
            raise AppError(502, "PREVIEW_CONVERT_FAILED", f"连接云端转 PDF 服务失败: {exc}") from exc

        if resp.status_code >= 400:
            err_msg = resp.text
            try:
                body = resp.json()
                if isinstance(body, dict) and body.get("message"):
                    err_msg = str(body["message"])
            except Exception:
                pass
            raise AppError(resp.status_code, "PREVIEW_CONVERT_FAILED", f"云端转 PDF 失败: {err_msg}")
        preview_pdf_path.write_bytes(resp.content)
