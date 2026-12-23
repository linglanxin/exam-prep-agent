import json
from pathlib import Path
from typing import Any

from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Request, UploadFile, Query
from fastapi.responses import JSONResponse, StreamingResponse
from app.services.tutor_stream import stream_events
from pydantic import BaseModel, Field

from app.db import library

from app.core.errors import AppError
from app.core.material_organization import MARKDOWN_EXTENSIONS, folder_hints
from app.core.local_auth import verify_local_request
from app.services.llm_router import VALID_CATEGORIES
from app.services.url_importer import validate_public_url

router = APIRouter(prefix="/local", dependencies=[Depends(verify_local_request)])

UPLOAD_CHUNK_SIZE = 256 * 1024


class LLMSettingsPayload(BaseModel):
    provider: str = "deepseek"
    api_key: str | None = None
    base_url: str | None = None
    fast_model: str | None = None
    reasoning_model: str | None = None
    supports_web_search: bool | None = None
    test_connection: bool = False


class ChapterInput(BaseModel):
    title: str
    order_no: int | None = None
    parent_id: str | None = None


class CreateSubjectPayload(BaseModel):
    name: str
    book_title: str | None = None
    isbn: str | None = None
    chapters: list[ChapterInput] = []


class CreateSubjectISBNPayload(BaseModel):
    isbn: str
    subject_name: str | None = None


class MaterialURLPayload(BaseModel):
    url: str
    chapter_id: str | None = None


class UpdateMaterialPayload(BaseModel):
    category: str | None = None
    chapter_id: str | None = None


class RebindFiguresPayload(BaseModel):
    figure_rel_paths: list[str]


class LocalSearchPayload(BaseModel):
    query: str
    top_k: int = 6


class MaterialVersion(BaseModel):
    material_id: str
    revision_id: str


class PriorTurn(BaseModel):
    question: str = Field(max_length=500)
    answer: str = Field(max_length=900)


class PromptPackPayload(BaseModel):
    local_only: bool = False
    mode: str = "concept"
    query: str = Field(max_length=12000)
    chapter_id: str | None = None
    materials: list[MaterialVersion] | None = Field(None, max_length=50)
    page: int | None = Field(None, ge=1)
    selection: str | None = Field(None, max_length=4000)
    history: list[PriorTurn] = Field(default_factory=list, max_length=6)


class TutorChatPayload(PromptPackPayload):
    image_base64: str | None = None
    allow_web: bool = False


class StreamPayload(TutorChatPayload):
    source_id: str
    request_id: str = Field(min_length=1, max_length=100)
    session_id: str = Field(min_length=1, max_length=100)
    provider: str
    model: str


class QuestionSubmitPayload(BaseModel):
    user_answer: str
    answer_image_base64: str | None = None
    offline_local_grade: bool = False


class QuestionMasteryPayload(BaseModel):
    mastery_level: str


class BilibiliSearchPayload(BaseModel):
    section: str = "micro_topic"
    topic: str | None = None
    query: str | None = None
    refresh: bool = False


@router.get("/health")
def local_health(request: Request) -> dict[str, Any]:
    pub = request.app.state.llm_router.get_public_settings()
    return {
        "status": "ok",
        "has_api_key": pub["has_api_key"],
        "provider": pub["provider"],
    }


@router.get("/settings/llm")
def get_llm_settings(request: Request) -> dict[str, Any]:
    return request.app.state.llm_router.get_public_settings()


@router.put("/settings/llm")
def put_llm_settings(payload: LLMSettingsPayload, request: Request) -> dict[str, Any]:
    return request.app.state.llm_router.save_settings(payload.model_dump())


@router.get("/subjects")
def list_subjects(request: Request) -> dict[str, Any]:
    return {"subjects": request.app.state.store.list_subjects()}


@router.post("/subjects", status_code=201)
def create_subject(payload: CreateSubjectPayload, request: Request) -> dict[str, Any]:
    return request.app.state.store.create_subject(
        name=payload.name.strip(),
        book_title=payload.book_title,
        isbn=payload.isbn,
        chapters=[ch.model_dump() for ch in payload.chapters],
    )


@router.post("/subjects/from-isbn")
def create_subject_from_isbn(payload: CreateSubjectISBNPayload, request: Request) -> dict[str, Any]:
    meta = request.app.state.isbn_service.lookup_metadata(payload.isbn)
    name = (payload.subject_name or meta["book_title"] or f"课程 {meta['isbn']}").strip()
    subject = request.app.state.store.create_subject(
        name=name,
        book_title=meta["book_title"],
        isbn=meta["isbn"],
        chapters=meta["chapters"],
    )
    return {
        "subject_id": subject["subject_id"],
        "name": subject["name"],
        "book_title": subject["book_title"],
        "isbn": subject["isbn"],
        "needs_toc_fallback": meta["needs_toc_fallback"],
        "chapters": subject["chapters"],
    }


@router.post("/subjects/{subject_id}/chapters/from-photo")
async def chapters_from_photo(
    subject_id: str,
    request: Request,
    images: list[UploadFile] = File(...),
) -> dict[str, Any]:
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "学科不存在")
    raw_images = [await img.read() for img in images]
    if not raw_images:
        raise AppError(400, "INVALID_REQUEST", "请至少上传一张目录页图片")
    parsed = request.app.state.llm_router.extract_toc_from_images(raw_images)
    saved = store.replace_chapters(subject_id, parsed)
    return {"subject_id": subject_id, "chapters": saved}


@router.get("/subjects/{subject_id}/chapters")
def list_subject_chapters(subject_id: str, request: Request) -> dict[str, Any]:
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "学科不存在")
    return {"subject_id": subject_id, "chapters": store.list_chapters(subject_id)}


@router.post("/subjects/{subject_id}/chapters/induce")
def induce_chapters(subject_id: str, request: Request) -> dict[str, Any]:
    store = request.app.state.store
    subject = store.get_subject(subject_id)
    if not subject:
        raise AppError(404, "NOT_FOUND", "学科不存在")
    materials = [m for m in store.list_materials(subject_id) if not m["chapter_id"]]
    if not materials and store.list_chapters(subject_id):
        return {"subject_id": subject_id, "chapters": store.list_chapters(subject_id)}
    chunks = [c for c in store.list_chunks_for_subject(subject_id) if not c.get("chapter_id")]
    induced = request.app.state.llm_router.induce_chapters(subject["name"], materials, chunks)
    for chapter in induced:
        if title := chapter["title"].strip():
            store.ensure_chapter_path(subject_id, [title])
    saved = store.list_chapters(subject_id)
    # Auto-link unassigned materials to matching induced chapter titles so tree nodes immediately show files.
    for m in materials:
        if m.get("chapter_id"):
            continue
        stem = Path(str(m.get("filename") or "")).stem.lower()
        fname = str(m.get("filename") or "").lower()
        for ch in saved:
            ch_title = str(ch.get("title") or "").strip().lower()
            if not ch_title:
                continue
            if ch_title in fname or stem in ch_title:
                store.update_material(m["material_id"], None, ch["chapter_id"])
                break
    return {"subject_id": subject_id, "chapters": saved}


@router.post("/subjects/{subject_id}/materials", status_code=202)
async def upload_material(
    subject_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    chapter_id: str | None = Form(default=None),
    category: str | None = Form(default=None),
    relative_path: str | None = Form(default=None),
    local_only: bool = Form(False),
    import_mode: Literal["auto", "review", "copy", "revision"] = Form(default="auto"),
    replace_id: str | None = Form(default=None),
    expected_revision: str | None = Form(default=None),
) -> JSONResponse:
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "学科不存在")

    orig_name = Path(file.filename or "upload.bin").name
    if local_only and Path(orig_name).suffix.lower() not in {".pdf", ".zip", *MARKDOWN_EXTENSIONS}:
        raise AppError(400, "INVALID_REQUEST", "离线导入仅支持 PDF、Markdown 或包含这些资料的 ZIP")
    folders = folder_hints(relative_path, orig_name)
    if import_mode == "revision" and (not replace_id or not expected_revision or orig_name.lower().endswith(".zip")):
        raise AppError(400, "INVALID_REQUEST", "更新版本需要指定原资料和版本，不支持整包替换")
    max_bytes = request.app.state.settings.max_upload_mb * 1024 * 1024
    task_info = store.create_task(subject_id, stage="queued")
    task_id = task_info["task_id"]

    cleanup_dir = store.data_dir / "_tmp" / task_id
    cleanup_dir.mkdir(parents=True, exist_ok=True)
    staged_path = cleanup_dir / ("upload" + Path(orig_name).suffix.lower())

    written = 0
    try:
        with staged_path.open("wb") as fp:
            while True:
                chunk = await file.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                written += len(chunk)
                if written > max_bytes:
                    raise AppError(413, "FILE_TOO_LARGE", f"单文件不能超过 {request.app.state.settings.max_upload_mb}MB")
                fp.write(chunk)
    except Exception:
        import shutil

        shutil.rmtree(cleanup_dir, ignore_errors=True)
        raise

    cloud_token = (request.headers.get("X-Cloud-Token") or "").strip() or None
    background_tasks.add_task(
        request.app.state.pipeline.run_file_task,
        task_id=task_id,
        subject_id=subject_id,
        staged_path=staged_path,
        original_filename=orig_name,
        folders=folders,
        source=(relative_path or orig_name).replace(chr(92), "/"),
        local_only=local_only,
        import_mode=import_mode,
        replace_id=replace_id,
        expected_revision=expected_revision,
        chapter_id=chapter_id,
        category_override=category,
        cleanup_dir=cleanup_dir,
        cloud_auth_token=cloud_token,
    )
    return JSONResponse(status_code=202, content=task_info)


@router.post("/subjects/{subject_id}/materials/from-url", status_code=202)
def import_material_from_url(
    subject_id: str,
    payload: MaterialURLPayload,
    request: Request,
    background_tasks: BackgroundTasks,
) -> JSONResponse:
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "学科不存在")

    # Immediately enforce SSRF check on initial URL before queueing.
    safe_url = validate_public_url(payload.url, resolver=request.app.state.pipeline.url_resolver)
    task_info = store.create_task(subject_id, stage="queued")
    task_id = task_info["task_id"]
    cleanup_dir = store.data_dir / "_tmp" / task_id
    cleanup_dir.mkdir(parents=True, exist_ok=True)

    cloud_token = (request.headers.get("X-Cloud-Token") or "").strip() or None
    background_tasks.add_task(
        request.app.state.pipeline.run_url_task,
        task_id=task_id,
        subject_id=subject_id,
        url=safe_url,
        chapter_id=payload.chapter_id,
        cleanup_dir=cleanup_dir,
        cloud_auth_token=cloud_token,
    )
    return JSONResponse(status_code=202, content=task_info)


@router.get("/tasks/{task_id}")
def get_task_status(task_id: str, request: Request) -> dict[str, Any]:
    task = request.app.state.store.get_task(task_id)
    if not task:
        raise AppError(404, "NOT_FOUND", "任务不存在")
    return task


@router.get("/subjects/{subject_id}/materials")
def list_materials(subject_id: str, request: Request, trashed: bool = False) -> dict[str, Any]:
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "学科不存在")
    return {"materials": store.list_materials(subject_id, trashed)}


class SemesterPatch(BaseModel):
    semester: str = Field(max_length=60)


@router.patch("/subjects/{subject_id}/semester")
def update_semester(subject_id: str, payload: SemesterPatch, request: Request) -> dict:
    semester = payload.semester.strip()
    store = request.app.state.store
    with store._lock, store._conn as db:
        if not db.execute("UPDATE subjects SET semester=? WHERE subject_id=?", (semester, subject_id)).rowcount:
            raise AppError(404, "NOT_FOUND", "课程不存在")
    return {"semester": semester}


class LibraryPatch(BaseModel, extra="forbid"):
    material_ids: list[str] = Field(min_length=1, max_length=500)
    folder: str | None = Field(None, max_length=4096)
    display_name: str | None = Field(None, max_length=255)
    tags: list[str] | None = Field(None, max_length=50)
    favorite: bool | None = None
    trashed: bool | None = None


@router.patch("/subjects/{subject_id}/library")
def patch_library(subject_id: str, payload: LibraryPatch, request: Request) -> dict:
    changes = payload.model_dump(exclude_unset=True, exclude={"material_ids"})
    return {"updated": library.update(request.app.state.store, subject_id, payload.material_ids, changes)}


@router.get("/subjects/{subject_id}/sources")
def source_manifest(subject_id: str, request: Request):
    store = request.app.state.store
    with store._lock:
        rows = store._conn.execute("""SELECT i.material_id,i.revision_id,i.source,i.fingerprint
            FROM library_items i JOIN materials m USING(material_id)
            WHERE m.subject_id=? AND i.trashed=0 AND i.source IS NOT NULL""", (subject_id,))
        return {"sources":[dict(r) for r in rows if "/" in r["source"]]}


@router.get("/library/search")
def search_library(q: str, request: Request, subject_id: str | None = None,
                   offset: int = Query(0, ge=0), limit: int = Query(80, ge=1, le=80),
                   pages: bool = False) -> dict:
    return library.search(request.app.state.store, q, subject_id, offset, limit, pages)


@router.patch("/materials/{material_id}")
def patch_material(material_id: str, payload: UpdateMaterialPayload, request: Request) -> dict[str, Any]:
    if payload.category is not None and payload.category not in VALID_CATEGORIES:
        raise AppError(400, "INVALID_REQUEST", f"非法分类: {payload.category}")
    clear_chapter = "chapter_id" in payload.model_fields_set and payload.chapter_id is None
    return request.app.state.store.update_material(
        material_id,
        payload.category,
        payload.chapter_id,
        clear_chapter=clear_chapter,
    )


@router.delete("/materials/{material_id}")
def delete_material(material_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.store.delete_material(material_id)


@router.post("/materials/{material_id}/regenerate-preview")
def regenerate_material_preview(material_id: str, request: Request) -> dict[str, Any]:
    store = request.app.state.store
    material = store.get_material(material_id)
    if not material:
        raise AppError(404, "NOT_FOUND", "资料不存在")

    raw_abs = store.resolve_safe_rel_path(material["raw_rel_path"])
    preview_abs = store.resolve_safe_rel_path(material["preview_rel_path"])
    if not raw_abs.exists():
        raise AppError(404, "NOT_FOUND", "原件文件不存在，无法重新生成预览 PDF")

    if raw_abs.suffix.lower() in MARKDOWN_EXTENSIONS:
        return material  # Native Markdown preview always reads the original.
    cloud_token = (request.headers.get("X-Cloud-Token") or "").strip() or None
    try:
        page_count = request.app.state.converter.convert_to_preview_pdf(
            raw_abs,
            preview_abs,
            cloud_auth_token=cloud_token,
        )
    except AppError as exc:
        preview_abs.unlink(missing_ok=True)
        store.update_material_preview_status(
            material_id,
            page_count=0,
            status="preview_failed",
            preview_error=exc.message,
        )
        raise
    except Exception as exc:
        preview_abs.unlink(missing_ok=True)
        msg = f"重新生成预览 PDF 失败: {exc}"
        store.update_material_preview_status(
            material_id,
            page_count=0,
            status="preview_failed",
            preview_error=msg,
        )
        raise AppError(502, "PREVIEW_CONVERT_FAILED", msg) from exc

    return store.update_material_preview_status(
        material_id,
        page_count=page_count,
        status="ready",
        preview_error=None,
    )


@router.put("/questions/{question_id}/figures")
def rebind_question_figures(question_id: str, payload: RebindFiguresPayload, request: Request) -> dict[str, Any]:
    updated = request.app.state.store.update_question_figures(question_id, payload.figure_rel_paths)
    figs = json.loads(updated["figure_urls_json"])
    return {
        "question_id": question_id,
        "figure_count": len(figs),
        "figure_urls": [f"/local/files/figure/{question_id}/{idx}" for idx in range(len(figs))],
    }


@router.post("/subjects/{subject_id}/search")
def search_subject_chunks(subject_id: str, payload: LocalSearchPayload, request: Request) -> dict[str, Any]:
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "学科不存在")
    q_vec = None
    emb_client = request.app.state.embedding_client
    token = request.headers.get("X-Cloud-Token")
    if emb_client._embed_fn is not None or token or request.app.state.settings.cloud_auth_token:
        try:
            q_vec = emb_client.embed_texts([payload.query], cloud_auth_token=token)[0]
        except (AppError, TimeoutError, ValueError, IndexError, OSError, KeyError, TypeError):
            pass
    hits = store.search_chunks_hybrid(subject_id, payload.query, q_vec, top_k=payload.top_k)
    return {"hits": hits}


@router.post("/subjects/{subject_id}/chat")
def tutor_chat(subject_id: str, payload: TutorChatPayload, request: Request) -> dict[str, Any]:
    return request.app.state.tutor_agent.chat(
        subject_id, **payload.model_dump(), cloud_token=request.headers.get("X-Cloud-Token")
    )


@router.post("/subjects/{subject_id}/chat/stream")
def stream_chat(subject_id: str, payload: StreamPayload, request: Request):
    events = stream_events(request.app.state.tutor_agent, subject_id, payload.model_dump(),
                           request.headers.get("X-Cloud-Token"))
    return StreamingResponse(events, media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})


@router.post("/subjects/{subject_id}/client-context")
def client_context(subject_id: str, payload: PromptPackPayload, request: Request):
    return request.app.state.tutor_agent.client_context(subject_id, **payload.model_dump())


@router.post("/subjects/{subject_id}/prompt-pack")
def tutor_prompt_pack(subject_id: str, payload: PromptPackPayload, request: Request) -> dict[str, Any]:
    return request.app.state.tutor_agent.build_prompt_pack(
        subject_id, **payload.model_dump(), cloud_token=request.headers.get("X-Cloud-Token")
    )


@router.get("/subjects/{subject_id}/questions")
def list_subject_questions(
    subject_id: str,
    request: Request,
    chapter_id: str | None = None,
    wrong_only: bool = False,
    reveal_cached: bool = False,
) -> dict[str, Any]:
    items = request.app.state.quiz_service.list_questions(
        subject_id,
        chapter_id=chapter_id,
        wrong_only=wrong_only,
        reveal_cached=reveal_cached,
    )
    return {"questions": items}


@router.post("/questions/{question_id}/submit")
def submit_question_answer(
    question_id: str,
    payload: QuestionSubmitPayload,
    request: Request,
) -> dict[str, Any]:
    return request.app.state.quiz_service.submit_answer(
        question_id,
        user_answer=payload.user_answer,
        answer_image_base64=payload.answer_image_base64,
        offline_local_grade=payload.offline_local_grade,
    )


@router.post("/questions/{question_id}/explain")
def explain_question(question_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.quiz_service.explain_question(question_id)


@router.patch("/questions/{question_id}/mastery")
def update_question_mastery(
    question_id: str,
    payload: QuestionMasteryPayload,
    request: Request,
) -> dict[str, Any]:
    return request.app.state.quiz_service.update_mastery(question_id, payload.mastery_level)


@router.delete("/questions/{question_id}")
def delete_question(question_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.store.delete_exam_question(question_id)


@router.get("/subjects/{subject_id}/videos/overview")
def get_subject_videos_overview(subject_id: str, request: Request) -> dict[str, Any]:
    return request.app.state.bilibili_service.get_subject_overview(subject_id)


@router.post("/subjects/{subject_id}/videos/search")
def search_subject_videos(
    subject_id: str,
    payload: BilibiliSearchPayload,
    request: Request,
) -> dict[str, Any]:
    return request.app.state.bilibili_service.search_videos(
        subject_id,
        section=payload.section,
        topic=payload.topic,
        query=payload.query,
        refresh=payload.refresh,
    )
