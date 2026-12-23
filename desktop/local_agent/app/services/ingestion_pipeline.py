import shutil
import socket
import threading

from pathlib import Path
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import AppError
from app.core.material_organization import MARKDOWN_EXTENSIONS, category_hint, document_chapter, folder_chapters
from app.db import library
from app.db.local_store import LocalStore, new_id
from app.db.snapshots import digest
from app.services.archive_importer import safe_extract_zip
from app.services.converter import PreviewConverter
from app.core.material_organization import local_category
from app.services.embedding_client import EmbeddingClient
from app.services.llm_router import VALID_CATEGORIES, LLMRouter
from app.services.parser_classifier import chunk_pages, extract_pages_text
from app.services.question_splitter import QuestionSplitter
from app.services.url_importer import ResolverFn, download_public_url

SUPPORTED_EXTENSIONS = {".pdf", ".pptx", ".ppt", ".docx", ".doc", ".png", ".jpg", ".jpeg"} | MARKDOWN_EXTENSIONS


class IngestionPipeline:
    """Executes asynchronous upload/archive/URL material ingestion and updates local_tasks."""

    def __init__(
        self,
        *,
        store: LocalStore,
        settings: Settings,
        llm_router: LLMRouter,
        embedding_client: EmbeddingClient,
        converter: PreviewConverter,
        question_splitter: QuestionSplitter,
        url_resolver: ResolverFn = socket.getaddrinfo,
        url_transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.store = store
        self.settings = settings
        self.llm_router = llm_router
        self.embedding_client = embedding_client
        self.converter = converter
        self.question_splitter = question_splitter
        self.url_resolver = url_resolver
        self.url_transport = url_transport
        self._source_locks = [threading.Lock() for _ in range(64)]

    def run_file_task(
        self,
        *,
        task_id: str,
        subject_id: str,
        staged_path: Path,
        original_filename: str,
        chapter_id: str | None,
        category_override: str | None,
        cleanup_dir: Path,
        folders: tuple[str, ...] | None = None,
        source: str | None = None,
        local_only: bool = False,
        import_mode: str = "auto",
        replace_id: str | None = None,
        expected_revision: str | None = None,
        cloud_auth_token: str | None = None,
    ) -> None:
        try:
            self.store.update_task(task_id, status="running", progress_pct=10, stage="preparing_file")
            files_to_ingest: list[tuple[Path, str, tuple[str, ...] | None]] = []

            if staged_path.suffix.lower() == ".zip":
                self.store.update_task(task_id, status="running", progress_pct=20, stage="validating_archive")
                extract_dir = cleanup_dir / "extracted"
                extracted = safe_extract_zip(staged_path, extract_dir)
                if local_only and any(p.suffix.lower() in SUPPORTED_EXTENSIONS - ({".pdf"} | MARKDOWN_EXTENSIONS) for p in extracted):
                    raise AppError(400, "INVALID_REQUEST", "离线 ZIP 含需联网处理的课件，请只保留 PDF、Markdown 或联网导入；未导入任何资料。")
                for p in extracted:
                    if p.suffix.lower() in SUPPORTED_EXTENSIONS:
                        children = p.relative_to(extract_dir.resolve()).parts[:-1]
                        path = (*(folders or ()), *children) or None
                        files_to_ingest.append((p, p.name, path))
                if not files_to_ingest:
                    raise AppError(400, "UNSAFE_ARCHIVE", "压缩包中未包含支持的课件或图片格式")
            else:
                if staged_path.suffix.lower() not in SUPPORTED_EXTENSIONS:
                    raise AppError(400, "INVALID_REQUEST", f"不支持的文件格式: {staged_path.suffix}")
                files_to_ingest.append((staged_path, original_filename, folders))

            material_ids = []
            created = False
            stage = "completed"
            for path, name, hints in files_to_ingest:
                location = source or original_filename
                if path != staged_path:
                    location += "/" + path.relative_to(extract_dir.resolve()).as_posix()
                checksum = digest(path)
                lock = self._source_locks[hash((subject_id, location)) % len(self._source_locks)]
                with lock:
                    if import_mode == "revision":
                        old = library.check_target(self.store, subject_id, replace_id, expected_revision, location)
                        category_override = old["category"]
                        chapter_id = old["chapter_id"]
                    elif import_mode != "copy" and source is not None:
                        existing = library.conflict(self.store, subject_id, location, checksum,
                                                    import_mode == "review" and path == staged_path)
                        if existing:
                            stage, mid = existing
                            material_ids.append(mid)
                            continue
                    mid = self._ingest_file(
                        task_id=task_id, subject_id=subject_id, src_path=path, orig_name=name,
                        folders=hints, chapter_id=chapter_id, category_override=category_override,
                        cloud_auth_token=None if local_only else cloud_auth_token, local_only=local_only,
                    )
                    if import_mode == "revision":
                        try:
                            library.replace(self.store, subject_id, replace_id, expected_revision, location, mid, checksum)
                        except Exception:
                            self.store.delete_material(mid)
                            raise
                        material_ids.append(replace_id)
                        created = True
                        continue
                    with self.store._lock, self.store._conn as db:
                        db.execute("""UPDATE library_items SET source=?,fingerprint=?,folder=?
                                      WHERE material_id=?""",
                                   (location if source else None, checksum, location.rpartition("/")[0], mid))
                    material_ids.append(mid)
                    created = True
            self.store.update_task(task_id, status="done", progress_pct=100,
                                   stage="completed" if created else stage, material_ids=material_ids)
        except AppError as exc:
            self.store.update_task(task_id, status="failed", progress_pct=100, stage="failed", error=exc.to_dict())
        except Exception as exc:
            self.store.update_task(
                task_id,
                status="failed",
                progress_pct=100,
                stage="failed",
                error={"error_code": "INTERNAL_ERROR", "message": str(exc)},
            )
        finally:
            shutil.rmtree(cleanup_dir, ignore_errors=True)

    def run_url_task(
        self,
        *,
        task_id: str,
        subject_id: str,
        url: str,
        chapter_id: str | None,
        cleanup_dir: Path,
        cloud_auth_token: str | None = None,
    ) -> None:
        try:
            self.store.update_task(task_id, status="running", progress_pct=15, stage="fetching_url")
            downloaded = download_public_url(
                url,
                cleanup_dir,
                resolver=self.url_resolver,
                transport=self.url_transport,
            )
            self.run_file_task(
                task_id=task_id,
                subject_id=subject_id,
                staged_path=downloaded,
                original_filename=downloaded.name,
                chapter_id=chapter_id,
                category_override=None,
                cleanup_dir=cleanup_dir,
                cloud_auth_token=cloud_auth_token,
            )
        except AppError as exc:
            self.store.update_task(task_id, status="failed", progress_pct=100, stage="failed", error=exc.to_dict())
            shutil.rmtree(cleanup_dir, ignore_errors=True)
        except Exception as exc:
            self.store.update_task(
                task_id,
                status="failed",
                progress_pct=100,
                stage="failed",
                error={"error_code": "INTERNAL_ERROR", "message": str(exc)},
            )
            shutil.rmtree(cleanup_dir, ignore_errors=True)

    def _ingest_file(
        self,
        *,
        task_id: str,
        subject_id: str,
        src_path: Path,
        orig_name: str,
        folders: tuple[str, ...] | None,
        chapter_id: str | None,
        category_override: str | None,
        cloud_auth_token: str | None = None,
        local_only: bool = False,
    ) -> str:
        raw_dir = self.store.data_dir / "subjects" / subject_id / "raw"
        preview_dir = self.store.data_dir / "subjects" / subject_id / "previews"
        raw_dir.mkdir(parents=True, exist_ok=True)
        preview_dir.mkdir(parents=True, exist_ok=True)

        material_id = new_id("mat")
        ext = src_path.suffix.lower()
        raw_rel = f"subjects/{subject_id}/raw/{material_id}{ext}"
        markdown = ext in MARKDOWN_EXTENSIONS
        preview_rel = raw_rel if markdown else f"subjects/{subject_id}/previews/{material_id}.pdf"
        raw_abs = self.store.resolve_safe_rel_path(raw_rel)
        preview_abs = self.store.resolve_safe_rel_path(preview_rel)

        preview_status = "ready"
        preview_error: str | None = None
        if markdown:
            # Validate the staged file before storing it. A continuous note has one logical page.
            pages = extract_pages_text(src_path, preview_abs, self.llm_router)
            page_count = 1
            shutil.copy2(src_path, raw_abs)
        else:
            shutil.copy2(src_path, raw_abs)
            self.store.update_task(task_id, status="running", progress_pct=35, stage="converting_pdf")
            try:
                page_count = self.converter.convert_to_preview_pdf(
                    raw_abs, preview_abs, cloud_auth_token=cloud_auth_token,
                )
            except AppError as exc:
                preview_abs.unlink(missing_ok=True)
                preview_status = "preview_failed"
                preview_error = exc.message
                page_count = 0
            self.store.update_task(task_id, status="running", progress_pct=55, stage="parsing_text")
            pages = extract_pages_text(raw_abs, preview_abs, None if local_only else self.llm_router)

        sample_text = "\n".join(str(p["text"])[:1500] for p in pages[:3])[:1500]
        self.store.update_task(task_id, status="running", progress_pct=70, stage="classifying")
        chapters = self.store.list_chapters(subject_id)
        if local_only:
            inferred_cat, inferred_ch = local_category(orig_name, sample_text), None
        else:
            inferred_cat, inferred_ch = self.llm_router.classify_material(orig_name, sample_text, chapters)
        final_cat = inferred_cat
        final_ch = chapter_id or inferred_ch
        if folders is not None:
            for folder in reversed(folders):
                hint = category_hint(folder, exact=True)
                if hint:
                    final_cat = hint
                    break
            if not chapter_id:
                titles = folder_chapters(folders)
                if not titles and not inferred_ch:
                    titles = document_chapter(orig_name, sample_text)
                if titles:
                    final_ch = self.store.ensure_chapter_path(subject_id, titles)
        if category_override in VALID_CATEGORIES:
            final_cat = category_override

        self.store.create_material(
            material_id=material_id,
            subject_id=subject_id,
            chapter_id=final_ch,
            filename=orig_name,
            category=final_cat,
            raw_rel_path=raw_rel,
            preview_rel_path=preview_rel,
            page_count=page_count,
            status=preview_status,
            preview_error=preview_error,
        )

        chunks = chunk_pages(pages)
        if chunks:
            self.store.update_task(task_id, status="running", progress_pct=82, stage="embedding_chunks")
            embeddings = None if local_only else self._try_embed([c["content"] for c in chunks], cloud_auth_token=cloud_auth_token)
            self.store.insert_chunks(
                subject_id=subject_id,
                material_id=material_id,
                chapter_id=final_ch,
                chunks=chunks,
                embeddings=embeddings,
            )

        if not local_only and not markdown and final_cat == "exam_paper" and preview_status == "ready" and preview_abs.exists():
            self.store.update_task(task_id, status="running", progress_pct=92, stage="splitting_questions")
            self.question_splitter.process_exam_material(
                subject_id=subject_id,
                material_id=material_id,
                chapter_id=final_ch,
                source_path=raw_abs,
                preview_pdf_path=preview_abs,
                pages=pages,
            )

        return material_id

    def _try_embed(self, texts: list[str], *, cloud_auth_token: str | None = None) -> list[list[float]] | None:
        token = (cloud_auth_token or self.settings.cloud_auth_token or "").strip()
        if self.embedding_client._embed_fn is None and not token:
            # Offline / unauthenticated local fallback: skip remote embeddings while preserving FTS5 index.
            return None
        try:
            return self.embedding_client.embed_texts(texts, cloud_auth_token=cloud_auth_token)
        except AppError:
            # Preserve full-text search even when the optional vector proxy is unavailable.
            return None
