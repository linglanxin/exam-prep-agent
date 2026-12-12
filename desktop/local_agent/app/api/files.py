import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import FileResponse

from app.core.errors import AppError
from app.core.material_organization import MARKDOWN_EXTENSIONS
from app.core.local_auth import verify_local_request

files_router = APIRouter(prefix="/local/files", dependencies=[Depends(verify_local_request)])


@files_router.get("/preview/{material_id}")
def stream_material_preview(material_id: str, request: Request) -> FileResponse:
    store = request.app.state.store
    material = store.get_material(material_id)
    if not material:
        raise AppError(404, "NOT_FOUND", "课件资料不存在")

    preview = store.resolve_safe_rel_path(material["preview_rel_path"])
    if material.get("status") == "preview_failed" or not preview.exists() or preview.stat().st_size == 0:
        msg = material.get("preview_error") or "预览 PDF 尚未生成或转换失败，请点击「重试转预览」"
        raise AppError(404, "PREVIEW_NOT_READY", msg)

    if preview.suffix in MARKDOWN_EXTENSIONS:
        return FileResponse(path=preview, media_type="text/markdown", filename=material["filename"])
    return FileResponse(path=preview, media_type="application/pdf", filename=f"{material_id}.pdf")


@files_router.get("/figure/{question_id}/{idx}")
def stream_question_figure(question_id: str, idx: int, request: Request) -> FileResponse:
    store = request.app.state.store
    question = store.get_exam_question(question_id)
    if not question:
        raise AppError(404, "NOT_FOUND", "题目不存在")

    figures: list[str] = json.loads(question["figure_urls_json"])
    if idx < 0 or idx >= len(figures):
        raise AppError(404, "NOT_FOUND", "配图索引超出范围")

    fig_path = store.resolve_safe_rel_path(figures[idx])
    if not fig_path.exists():
        raise AppError(404, "NOT_FOUND", "配图文件不存在")

    media_type = "image/jpeg" if fig_path.suffix.lower() in (".jpg", ".jpeg") else "image/png"
    return FileResponse(path=fig_path, media_type=media_type, filename=fig_path.name)
