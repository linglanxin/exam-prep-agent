import json
import secrets
import sqlite3
import struct
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import sqlite_vec

from app.db import library, migrations

from app.core.errors import AppError
from app.core.material_organization import chapter_key

EMBEDDING_DIM = 1024


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(8)}"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def serialize_f32(vector: list[float]) -> bytes:
    if len(vector) != EMBEDDING_DIM:
        raise AppError(500, "INTERNAL_ERROR", f"向量维度必须为 {EMBEDDING_DIM}，实际为 {len(vector)}")
    return struct.pack(f"<{EMBEDDING_DIM}f", *vector)


class LocalStore:
    """SQLite + sqlite-vec (1024-dim cosine) + FTS5 local persistence store."""

    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir.resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.data_dir / "local_agent.db"
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.enable_load_extension(True)
        try:
            sqlite_vec.load(self._conn)
        finally:
            self._conn.enable_load_extension(False)
        try:
            current, backup = migrations.prepare(self.data_dir, self._conn)
            self._init_schema()
            migrations.apply(self._conn, current, backup)
            if current < 2 and backup:
                library.backfill(self.data_dir, self._conn)
        except Exception:
            self._conn.close()
            raise

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._conn.execute("PRAGMA busy_timeout=5000;")

            ddl = [
                """
                CREATE TABLE IF NOT EXISTS local_config (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS subjects (
                    subject_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    book_title TEXT,
                    isbn TEXT,
                    created_at TEXT NOT NULL
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS chapters (
                    chapter_id TEXT PRIMARY KEY,
                    subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    order_no INTEGER NOT NULL,
                    parent_id TEXT
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS materials (
                    material_id TEXT PRIMARY KEY,
                    subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
                    chapter_id TEXT REFERENCES chapters(chapter_id) ON DELETE SET NULL,
                    filename TEXT NOT NULL,
                    category TEXT NOT NULL CHECK(category IN ('textbook', 'slides', 'exam_paper', 'examples', 'syllabus', 'notes')),
                    raw_rel_path TEXT NOT NULL,
                    preview_rel_path TEXT NOT NULL,
                    page_count INTEGER NOT NULL DEFAULT 1,
                    status TEXT NOT NULL DEFAULT 'ready',
                    preview_error TEXT,
                    created_at TEXT NOT NULL
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS knowledge_chunks (
                    rowid INTEGER PRIMARY KEY AUTOINCREMENT,
                    chunk_id TEXT NOT NULL UNIQUE,
                    subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
                    material_id TEXT NOT NULL REFERENCES materials(material_id) ON DELETE CASCADE,
                    chapter_id TEXT REFERENCES chapters(chapter_id) ON DELETE SET NULL,
                    preview_page_no INTEGER NOT NULL,
                    content TEXT NOT NULL,
                    has_embedding INTEGER NOT NULL DEFAULT 0
                )
                """,
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_vec USING vec0(
                    chunk_rowid INTEGER PRIMARY KEY,
                    embedding float[1024] distance_metric=cosine
                )
                """,
                """
                CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
                    chunk_id UNINDEXED,
                    subject_id UNINDEXED,
                    content,
                    tokenize='unicode61'
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS exam_questions (
                    question_id TEXT PRIMARY KEY,
                    subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
                    material_id TEXT REFERENCES materials(material_id) ON DELETE SET NULL,
                    chapter_id TEXT REFERENCES chapters(chapter_id) ON DELETE SET NULL,
                    question_type TEXT NOT NULL CHECK(question_type IN ('choice', 'multi_choice', 'fill_blank', 'subjective')),
                    stem_md TEXT NOT NULL,
                    options_json TEXT NOT NULL DEFAULT '[]',
                    figure_urls_json TEXT NOT NULL DEFAULT '[]',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    answer_source TEXT,
                    reference_answer_md TEXT,
                    last_feedback_md TEXT,
                    last_user_answer TEXT,
                    mastery_level TEXT NOT NULL DEFAULT 'unattempted'
                        CHECK(mastery_level IN ('unattempted', 'wrong', 'partial', 'mastered')),
                    created_at TEXT NOT NULL
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS local_tasks (
                    task_id TEXT PRIMARY KEY,
                    subject_id TEXT NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'done', 'failed')),
                    progress_pct INTEGER NOT NULL DEFAULT 0,
                    stage TEXT NOT NULL,
                    material_ids_json TEXT NOT NULL DEFAULT '[]',
                    error_json TEXT,
                    updated_at TEXT NOT NULL
                )
                """,
                """
                CREATE TABLE IF NOT EXISTS bilibili_video_cache (
                    cache_key TEXT PRIMARY KEY,
                    subject_name TEXT NOT NULL,
                    section TEXT NOT NULL,
                    topic TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    search_url TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """,
            ]
            for stmt in ddl:
                self._conn.execute(stmt)
            cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(exam_questions)").fetchall()}
            if "last_user_answer" not in cols:
                self._conn.execute("ALTER TABLE exam_questions ADD COLUMN last_user_answer TEXT")
            if "tags_json" not in cols:
                self._conn.execute("ALTER TABLE exam_questions ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'")
            if "answer_source" not in cols:
                self._conn.execute("ALTER TABLE exam_questions ADD COLUMN answer_source TEXT")
            self._migrate_materials_schema_if_needed()
            self._conn.commit()

    def _migrate_materials_schema_if_needed(self) -> None:
        row = self._conn.execute(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'materials'"
        ).fetchone()
        if not row or not row["sql"]:
            return
        ddl_sql = str(row["sql"])
        mat_cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(materials)").fetchall()}
        needs_rebuild = "'examples'" not in ddl_sql or "'syllabus'" not in ddl_sql
        if needs_rebuild:
            has_preview_error = "preview_error" in mat_cols
            self._conn.commit()
            self._conn.execute("PRAGMA foreign_keys=OFF;")
            try:
                self._conn.execute("BEGIN IMMEDIATE;")
                self._conn.execute(
                    """
                    CREATE TABLE materials_new (
                        material_id TEXT PRIMARY KEY,
                        subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
                        chapter_id TEXT REFERENCES chapters(chapter_id) ON DELETE SET NULL,
                        filename TEXT NOT NULL,
                        category TEXT NOT NULL CHECK(category IN ('textbook', 'slides', 'exam_paper', 'examples', 'syllabus', 'notes')),
                        raw_rel_path TEXT NOT NULL,
                        preview_rel_path TEXT NOT NULL,
                        page_count INTEGER NOT NULL DEFAULT 1,
                        status TEXT NOT NULL DEFAULT 'ready',
                        preview_error TEXT,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                if has_preview_error:
                    self._conn.execute(
                        """
                        INSERT INTO materials_new (
                            material_id, subject_id, chapter_id, filename, category,
                            raw_rel_path, preview_rel_path, page_count, status, preview_error, created_at
                        )
                        SELECT material_id, subject_id, chapter_id, filename, category,
                               raw_rel_path, preview_rel_path, page_count, status, preview_error, created_at
                        FROM materials
                        """
                    )
                else:
                    self._conn.execute(
                        """
                        INSERT INTO materials_new (
                            material_id, subject_id, chapter_id, filename, category,
                            raw_rel_path, preview_rel_path, page_count, status, preview_error, created_at
                        )
                        SELECT material_id, subject_id, chapter_id, filename, category,
                               raw_rel_path, preview_rel_path, page_count, status, NULL, created_at
                        FROM materials
                        """
                    )
                self._conn.execute("DROP TABLE materials")
                self._conn.execute("ALTER TABLE materials_new RENAME TO materials")
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
            finally:
                self._conn.execute("PRAGMA foreign_keys=ON;")
        elif "preview_error" not in mat_cols:
            self._conn.execute("ALTER TABLE materials ADD COLUMN preview_error TEXT")

    def resolve_safe_rel_path(self, rel_path: str) -> Path:
        """Resolve a stored relative path and verify it stays strictly inside data_dir."""
        rel = Path(rel_path)
        if rel.is_absolute():
            raise AppError(400, "INVALID_REQUEST", "不允许使用绝对路径")
        resolved = (self.data_dir / rel).resolve()
        if not resolved.is_relative_to(self.data_dir):
            raise AppError(403, "ORIGIN_FORBIDDEN", "路径越界访问被拒绝")
        return resolved

    # --- Config ---
    def get_config(self, key: str) -> str | None:
        with self._lock:
            row = self._conn.execute("SELECT value FROM local_config WHERE key = ?", (key,)).fetchone()
            return str(row["value"]) if row else None

    def set_config(self, key: str, value: str) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO local_config (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (key, value, utc_now_iso()),
            )
            self._conn.commit()

    # --- Subjects & Chapters ---
    def create_subject(
        self,
        name: str,
        book_title: str | None = None,
        isbn: str | None = None,
        chapters: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        subject_id = new_id("sub")
        created_at = utc_now_iso()
        with self._lock:
            self._conn.execute(
                "INSERT INTO subjects (subject_id, name, book_title, isbn, created_at) VALUES (?, ?, ?, ?, ?)",
                (subject_id, name, book_title, isbn, created_at),
            )
            created_chapters: list[dict[str, Any]] = []
            for idx, ch in enumerate(chapters or [], start=1):
                cid = new_id("ch")
                order_no = int(ch.get("order_no") or idx)
                title = str(ch["title"]).strip()
                parent_id = ch.get("parent_id")
                self._conn.execute(
                    "INSERT INTO chapters (chapter_id, subject_id, title, order_no, parent_id) VALUES (?, ?, ?, ?, ?)",
                    (cid, subject_id, title, order_no, parent_id),
                )
                created_chapters.append(
                    {
                        "chapter_id": cid,
                        "title": title,
                        "order_no": order_no,
                        "parent_id": parent_id,
                    }
                )
            self._conn.commit()
        return {
            "subject_id": subject_id,
            "name": name,
            "book_title": book_title,
            "isbn": isbn,
            "chapters": created_chapters,
            "created_at": created_at,
        }

    def get_subject(self, subject_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM subjects WHERE subject_id = ?", (subject_id,)).fetchone()
            return dict(row) if row else None

    def list_subjects(self) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT s.*,
                    (SELECT COUNT(*) FROM chapters c WHERE c.subject_id = s.subject_id) AS chapter_count,
                    (SELECT COUNT(*) FROM active_materials m WHERE m.subject_id = s.subject_id) AS material_count,
                    (SELECT COUNT(*) FROM active_questions q WHERE q.subject_id = s.subject_id) AS question_count
                FROM subjects s
                ORDER BY s.created_at DESC
                """
            ).fetchall()
            return [dict(r) for r in rows]

    def replace_chapters(self, subject_id: str, chapters: list[dict[str, Any]]) -> list[dict[str, Any]]:
        with self._lock:
            if not self.get_subject(subject_id):
                raise AppError(404, "NOT_FOUND", "学科不存在")
            self._conn.execute("DELETE FROM chapters WHERE subject_id = ?", (subject_id,))
            out: list[dict[str, Any]] = []
            for idx, ch in enumerate(chapters, start=1):
                cid = new_id("ch")
                order_no = int(ch.get("order_no") or idx)
                title = str(ch["title"]).strip()
                parent_id = ch.get("parent_id")
                self._conn.execute(
                    "INSERT INTO chapters (chapter_id, subject_id, title, order_no, parent_id) VALUES (?, ?, ?, ?, ?)",
                    (cid, subject_id, title, order_no, parent_id),
                )
                out.append(
                    {
                        "chapter_id": cid,
                        "title": title,
                        "order_no": order_no,
                        "parent_id": parent_id,
                    }
                )
            self._conn.commit()
            return out

    def list_chapters(self, subject_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT chapter_id, title, order_no, parent_id FROM chapters WHERE subject_id = ? ORDER BY order_no ASC",
                (subject_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def ensure_chapter_path(self, subject_id: str, titles: list[str]) -> str | None:
        """Append missing nodes without replacing existing IDs, associations or manual order."""
        parent = None
        with self._lock, self._conn:
            chapters = self.list_chapters(subject_id)
            order_no = max((ch["order_no"] for ch in chapters), default=0)
            for title in titles:
                key = chapter_key(title)
                existing = next((ch for ch in chapters if ch["parent_id"] == parent
                                 and chapter_key(ch["title"]) == key), None)
                if existing:
                    parent = existing["chapter_id"]
                    continue
                cid = new_id("ch")
                order_no += 1
                self._conn.execute(
                    "INSERT INTO chapters (chapter_id, subject_id, title, order_no, parent_id) VALUES (?, ?, ?, ?, ?)",
                    (cid, subject_id, title, order_no, parent),
                )
                parent = cid
        return parent

    # --- Tasks ---
    def create_task(self, subject_id: str, stage: str = "queued") -> dict[str, Any]:
        task_id = new_id("task")
        now = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO local_tasks (task_id, subject_id, status, progress_pct, stage, material_ids_json, error_json, updated_at)
                VALUES (?, ?, 'pending', 0, ?, '[]', NULL, ?)
                """,
                (task_id, subject_id, stage, now),
            )
            self._conn.commit()
        return {"task_id": task_id, "status": "pending", "progress_pct": 0, "stage": stage}

    def update_task(
        self,
        task_id: str,
        *,
        status: str,
        progress_pct: int,
        stage: str,
        material_ids: list[str] | None = None,
        error: dict[str, Any] | None = None,
    ) -> None:
        with self._lock:
            existing = self._conn.execute("SELECT material_ids_json FROM local_tasks WHERE task_id = ?", (task_id,)).fetchone()
            if not existing:
                return
            mats_json = existing["material_ids_json"] if material_ids is None else json.dumps(material_ids)
            err_json = json.dumps(error, ensure_ascii=False) if error is not None else None
            self._conn.execute(
                """
                UPDATE local_tasks
                SET status = ?, progress_pct = ?, stage = ?, material_ids_json = ?, error_json = ?, updated_at = ?
                WHERE task_id = ?
                """,
                (status, progress_pct, stage, mats_json, err_json, utc_now_iso(), task_id),
            )
            self._conn.commit()

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM local_tasks WHERE task_id = ?", (task_id,)).fetchone()
            if not row:
                return None
            return {
                "task_id": row["task_id"],
                "status": row["status"],
                "progress_pct": row["progress_pct"],
                "stage": row["stage"],
                "material_ids": json.loads(row["material_ids_json"]),
                "error": json.loads(row["error_json"]) if row["error_json"] else None,
            }

    # --- Materials & Chunks ---
    def create_material(
        self,
        *,
        material_id: str,
        subject_id: str,
        chapter_id: str | None,
        filename: str,
        category: str,
        raw_rel_path: str,
        preview_rel_path: str,
        page_count: int,
        status: str = "ready",
        preview_error: str | None = None,
    ) -> dict[str, Any]:
        created_at = utc_now_iso()
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO materials (
                    material_id, subject_id, chapter_id, filename, category,
                    raw_rel_path, preview_rel_path, page_count, status, preview_error, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    material_id,
                    subject_id,
                    chapter_id,
                    filename,
                    category,
                    raw_rel_path,
                    preview_rel_path,
                    page_count,
                    status,
                    preview_error,
                    created_at,
                ),
            )
            self._conn.commit()
        return self.get_material(material_id)  # type: ignore[return-value]

    def get_material(self, material_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM active_materials WHERE material_id = ?", (material_id,)).fetchone()
            return library.item(row) if row else None

    def list_materials(self, subject_id: str, trashed: bool = False) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM library WHERE subject_id = ? AND trashed = ? ORDER BY created_at DESC",
                (subject_id, int(trashed)),
            ).fetchall()
            return [library.item(r) for r in rows]

    def update_material(
        self,
        material_id: str,
        category: str | None,
        chapter_id: str | None,
        *,
        clear_chapter: bool = False,
    ) -> dict[str, Any]:
        with self._lock:
            current = self.get_material(material_id)
            if not current:
                raise AppError(404, "NOT_FOUND", "资料不存在")
            new_cat = category if category is not None else current["category"]
            if clear_chapter:
                new_ch = None
            else:
                new_ch = chapter_id if chapter_id is not None else current["chapter_id"]
            self._conn.execute(
                "UPDATE materials SET category = ?, chapter_id = ? WHERE material_id = ?",
                (new_cat, new_ch, material_id),
            )
            if new_ch != current["chapter_id"]:
                for table in ("knowledge_chunks", "exam_questions"):
                    self._conn.execute(f"UPDATE {table} SET chapter_id = ? WHERE material_id = ?", (new_ch, material_id))
            self._conn.commit()
            return self.get_material(material_id)  # type: ignore[return-value]

    def update_material_preview_status(
        self,
        material_id: str,
        *,
        page_count: int,
        status: str,
        preview_error: str | None,
    ) -> dict[str, Any]:
        with self._lock:
            if not self.get_material(material_id):
                raise AppError(404, "NOT_FOUND", "资料不存在")
            self._conn.execute(
                "UPDATE materials SET page_count = ?, status = ?, preview_error = ? WHERE material_id = ?",
                (page_count, status, preview_error, material_id),
            )
            self._conn.commit()
            return self.get_material(material_id)  # type: ignore[return-value]

    def delete_material(self, material_id: str) -> dict[str, Any]:
        with self._lock:
            material = self._conn.execute("SELECT * FROM materials WHERE material_id=?", (material_id,)).fetchone()
            if not material:
                raise AppError(404, "NOT_FOUND", "资料不存在")

            material = dict(material)
            chunk_rows = self._conn.execute(
                "SELECT rowid, chunk_id FROM knowledge_chunks WHERE material_id = ?",
                (material_id,),
            ).fetchall()
            for r in chunk_rows:
                self._conn.execute("DELETE FROM knowledge_chunks_vec WHERE chunk_rowid = ?", (r["rowid"],))
                self._conn.execute("DELETE FROM knowledge_chunks_fts WHERE chunk_id = ?", (r["chunk_id"],))
            self._conn.execute("DELETE FROM knowledge_chunks WHERE material_id = ?", (material_id,))

            q_rows = self._conn.execute(
                "SELECT question_id, figure_urls_json FROM exam_questions WHERE material_id = ?",
                (material_id,),
            ).fetchall()
            candidate_figures: set[str] = set()
            for qr in q_rows:
                try:
                    figs = json.loads(qr["figure_urls_json"] or "[]")
                    if isinstance(figs, list):
                        for rel in figs:
                            if isinstance(rel, str) and rel.strip():
                                candidate_figures.add(rel.strip())
                except json.JSONDecodeError:
                    pass

            self._conn.execute("DELETE FROM exam_questions WHERE material_id = ?", (material_id,))
            self._conn.execute("DELETE FROM materials WHERE material_id = ?", (material_id,))

            # Only unlink figure files not still referenced by another remaining question.
            still_referenced: set[str] = set()
            if candidate_figures:
                rem_rows = self._conn.execute("SELECT figure_urls_json FROM exam_questions").fetchall()
                for rr in rem_rows:
                    try:
                        figs = json.loads(rr["figure_urls_json"] or "[]")
                        if isinstance(figs, list):
                            for rel in figs:
                                if isinstance(rel, str):
                                    still_referenced.add(rel.strip())
                    except json.JSONDecodeError:
                        pass

            self._conn.commit()

        files_to_remove: list[str] = []
        for key in ("raw_rel_path", "preview_rel_path"):
            rel = material.get(key)
            if isinstance(rel, str) and rel.strip():
                files_to_remove.append(rel.strip())
        for fig_rel in sorted(candidate_figures - still_referenced):
            files_to_remove.append(fig_rel)

        deleted_files = 0
        for rel_path in files_to_remove:
            try:
                abs_path = self.resolve_safe_rel_path(rel_path)
                if abs_path.exists() and abs_path.is_file():
                    abs_path.unlink(missing_ok=True)
                    deleted_files += 1
            except Exception:
                pass

        return {
            "deleted": True,
            "material_id": material_id,
            "deleted_chunks": len(chunk_rows),
            "deleted_questions": len(q_rows),
            "deleted_files": deleted_files,
        }

    def insert_chunks(
        self,
        *,
        subject_id: str,
        material_id: str,
        chapter_id: str | None,
        chunks: list[dict[str, Any]],
        embeddings: list[list[float]] | None,
    ) -> list[str]:
        chunk_ids: list[str] = []
        with self._lock:
            for idx, item in enumerate(chunks):
                cid = new_id("chk")
                has_vec = 1 if (embeddings is not None and idx < len(embeddings)) else 0
                cur = self._conn.execute(
                    """
                    INSERT INTO knowledge_chunks (
                        chunk_id, subject_id, material_id, chapter_id, preview_page_no, content, has_embedding
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        cid,
                        subject_id,
                        material_id,
                        chapter_id,
                        int(item["preview_page_no"]),
                        str(item["content"]),
                        has_vec,
                    ),
                )
                rowid = cur.lastrowid
                if has_vec and embeddings is not None:
                    self._conn.execute(
                        "INSERT INTO knowledge_chunks_vec (chunk_rowid, embedding) VALUES (?, ?)",
                        (rowid, serialize_f32(embeddings[idx])),
                    )
                self._conn.execute(
                    "INSERT INTO knowledge_chunks_fts (chunk_id, subject_id, content) VALUES (?, ?, ?)",
                    (cid, subject_id, str(item["content"])),
                )
                chunk_ids.append(cid)
            self._conn.commit()
        return chunk_ids

    def list_chunks_for_subject(self, subject_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT kc.*, m.filename
                FROM knowledge_chunks kc
                JOIN active_materials m ON m.material_id = kc.material_id
                WHERE kc.subject_id = ?
                ORDER BY kc.rowid ASC
                """,
                (subject_id,),
            ).fetchall()
            return [dict(r) for r in rows]

    def search_chunks_hybrid(
        self,
        subject_id: str,
        query_text: str,
        query_embedding: list[float] | None,
        top_k: int = 6,
        chapter_id: str | None = None,
        materials: list[dict] | None = None,
        page: int | None = None,
        excerpt: str = "",
    ) -> list[dict[str, Any]]:
        """Hybrid subject-scoped retrieval combining sqlite-vec cosine similarity and FTS5/lexical match."""
        from app.db.lexical import concepts
        keywords = concepts(query_text)
        scores: dict[str, float] = {}
        records: dict[str, dict[str, Any]] = {}

        where = "kc.subject_id = ? AND m.subject_id = ?"
        params = [subject_id, subject_id]
        if chapter_id:
            where += " AND kc.chapter_id = ?"
            params.append(chapter_id)
        if materials is not None:
            where += " AND (" + " OR ".join("(kc.material_id=? AND m.revision_id=?)" for _ in materials) + ")"
            for item in materials:
                params.extend((item["material_id"], item["revision_id"]))
        if page is not None:
            where += " AND kc.preview_page_no=?"
            params.append(page)

        with self._lock:
            if query_embedding is not None:
                vec_rows = self._conn.execute(
                    f"""
                    SELECT kc.chunk_id, kc.material_id, kc.chapter_id, kc.preview_page_no, kc.content, m.filename, m.revision_id, vec_distance_cosine(v.embedding, ?) AS distance
                    FROM knowledge_chunks_vec v
                    JOIN knowledge_chunks kc ON kc.rowid = v.chunk_rowid
                    JOIN active_materials m ON m.material_id = kc.material_id
                    WHERE {where}
                    ORDER BY distance ASC LIMIT ?
                    """,
                    (serialize_f32(query_embedding), *params, top_k),
                ).fetchall()
                for r in vec_rows:
                    cid = r["chunk_id"]
                    cosine_sim = max(0.0, min(1.0, 1.0 - float(r["distance"])))
                    scores[cid] = max(scores.get(cid, 0.0), cosine_sim * 0.75)
                    records[cid] = dict(r)

            terms = [t for t in query_text.strip().split() if t]
            if terms:
                safe_query = " OR ".join(f'"{t.replace(chr(34), "")}"' for t in terms[:8])
                try:
                    fts_rows = self._conn.execute(
                        f"""
                        SELECT kc.chunk_id, kc.material_id, kc.chapter_id, kc.preview_page_no, kc.content, m.filename, m.revision_id
                        FROM knowledge_chunks_fts f
                        JOIN knowledge_chunks kc ON kc.chunk_id = f.chunk_id
                        JOIN active_materials m ON m.material_id = kc.material_id
                        WHERE knowledge_chunks_fts MATCH ? AND {where}
                        LIMIT ?
                        """,
                        (safe_query, *params, top_k * 2),
                    ).fetchall()
                    for r in fts_rows:
                        cid = r["chunk_id"]
                        scores[cid] = min(1.0, scores.get(cid, 0.0) + 0.25)
                        records.setdefault(cid, dict(r))
                except sqlite3.OperationalError:
                    pass

            # Substring fallback for CJK phrases without spaces when FTS tokenization misses.
            if query_text.strip():
                like_rows = self._conn.execute(
                    f"""
                    SELECT kc.chunk_id, kc.material_id, kc.chapter_id, kc.preview_page_no, kc.content, m.filename, m.revision_id
                    FROM knowledge_chunks kc
                    JOIN active_materials m ON m.material_id = kc.material_id
                    WHERE {where} AND instr(lower(kc.content), lower(?)) > 0
                    LIMIT ?
                    """,
                    (*params, query_text.strip(), top_k),
                ).fetchall()
                for r in like_rows:
                    cid = r["chunk_id"]
                    scores[cid] = min(1.0, scores.get(cid, 0.0) + 0.30)
                    records.setdefault(cid, dict(r))

            # Require every significant term in the same scoped chunk. SQLite's
            # default FTS tokenizer cannot find a term inside a Chinese sentence.
            if keywords:
                clause = " AND ".join("instr(lower(kc.content), ?) > 0" for _ in keywords)
                for row in self._conn.execute(f"""
                    SELECT kc.chunk_id,kc.material_id,kc.chapter_id,kc.preview_page_no,
                           kc.content,m.filename,m.revision_id
                    FROM knowledge_chunks kc JOIN active_materials m USING(material_id)
                    WHERE {where} AND {clause}
                    ORDER BY instr(lower(kc.content), ?) = 0, kc.rowid LIMIT ?
                """, (*params, *keywords, "".join(keywords), top_k)):
                    cid = row["chunk_id"]
                    scores[cid] = max(scores.get(cid, 0.0), 0.55)
                    records.setdefault(cid, dict(row))

            # Include page context even when lexical ranking misses, without increasing confidence.
            if page is not None:
                for row in self._conn.execute(f"""
                    SELECT kc.chunk_id,kc.material_id,kc.chapter_id,kc.preview_page_no,kc.content,
                           m.filename,m.revision_id
                    FROM knowledge_chunks kc JOIN active_materials m USING(material_id)
                    WHERE {where} ORDER BY kc.rowid LIMIT ?
                """, (*params, -1 if excerpt else top_k)):
                    cid = row["chunk_id"]
                    if excerpt and excerpt in "".join(row["content"].split()):
                        records[cid] = dict(row)
                        scores[cid] = max(0.55, scores.get(cid, 0.0))
                        break
                    if len(records) < top_k:
                        records.setdefault(cid, dict(row))
                        scores.setdefault(cid, 0.0)

        ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)[:top_k]
        results: list[dict[str, Any]] = []
        for cid, score in ranked:
            item = dict(records[cid])
            item["score"] = round(float(score), 4)
            results.append(item)
        return results

    # --- Exam Questions ---
    def insert_exam_question(
        self,
        *,
        question_id: str,
        subject_id: str,
        material_id: str | None,
        chapter_id: str | None,
        question_type: str,
        stem_md: str,
        options: list[str] | None = None,
        figure_rel_paths: list[str] | None = None,
        reference_answer_md: str | None = None,
        tags: list[str] | None = None,
        answer_source: str | None = None,
    ) -> dict[str, Any]:
        created_at = utc_now_iso()
        resolved_source = answer_source if answer_source is not None else ("uploaded" if reference_answer_md else None)
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO exam_questions (
                    question_id, subject_id, material_id, chapter_id, question_type,
                    stem_md, options_json, figure_urls_json, tags_json, answer_source, reference_answer_md, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    question_id,
                    subject_id,
                    material_id,
                    chapter_id,
                    question_type,
                    stem_md,
                    json.dumps(options or [], ensure_ascii=False),
                    json.dumps(figure_rel_paths or [], ensure_ascii=False),
                    json.dumps(tags or [], ensure_ascii=False),
                    resolved_source,
                    reference_answer_md,
                    created_at,
                ),
            )
            self._conn.commit()
        return self.get_exam_question(question_id)  # type: ignore[return-value]

    def get_exam_question(self, question_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM active_questions WHERE question_id = ?", (question_id,)).fetchone()
            return dict(row) if row else None

    def list_exam_questions(
        self,
        subject_id: str,
        *,
        chapter_id: str | None = None,
        wrong_only: bool = False,
    ) -> list[dict[str, Any]]:
        query = "SELECT * FROM active_questions WHERE subject_id = ?"
        params: list[Any] = [subject_id]
        if chapter_id:
            query += " AND chapter_id = ?"
            params.append(chapter_id)
        if wrong_only:
            query += " AND mastery_level IN ('wrong', 'partial')"
        query += " ORDER BY created_at ASC"
        with self._lock:
            rows = self._conn.execute(query, params).fetchall()
            return [dict(r) for r in rows]

    def update_question_grading(
        self,
        question_id: str,
        *,
        user_answer: str,
        feedback_md: str,
        reference_answer_md: str | None,
        mastery_level: str,
    ) -> dict[str, Any]:
        with self._lock:
            current = self.get_exam_question(question_id)
            if not current:
                raise AppError(404, "NOT_FOUND", "题目不存在")
            final_ref = reference_answer_md if reference_answer_md is not None else current["reference_answer_md"]
            self._conn.execute(
                """
                UPDATE exam_questions
                SET last_user_answer = ?, last_feedback_md = ?, reference_answer_md = ?, mastery_level = ?
                WHERE question_id = ?
                """,
                (user_answer, feedback_md, final_ref, mastery_level, question_id),
            )
            self._conn.commit()
            return self.get_exam_question(question_id)  # type: ignore[return-value]

    def update_question_figures(self, question_id: str, figure_rel_paths: list[str]) -> dict[str, Any]:
        for rel in figure_rel_paths:
            self.resolve_safe_rel_path(rel)
        with self._lock:
            if not self.get_exam_question(question_id):
                raise AppError(404, "NOT_FOUND", "题目不存在")
            self._conn.execute(
                "UPDATE exam_questions SET figure_urls_json = ? WHERE question_id = ?",
                (json.dumps(figure_rel_paths, ensure_ascii=False), question_id),
            )
            self._conn.commit()
            return self.get_exam_question(question_id)  # type: ignore[return-value]

    def save_question_explanation(
        self,
        question_id: str,
        *,
        reference_answer_md: str,
        answer_source: str,
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            current = self.get_exam_question(question_id)
            if not current:
                raise AppError(404, "NOT_FOUND", "题目不存在")
            next_tags_json = (
                json.dumps(tags, ensure_ascii=False)
                if tags is not None
                else (current.get("tags_json") or "[]")
            )
            self._conn.execute(
                """
                UPDATE exam_questions
                SET reference_answer_md = ?, answer_source = ?, tags_json = ?
                WHERE question_id = ?
                """,
                (reference_answer_md, answer_source, next_tags_json, question_id),
            )
            self._conn.commit()
            return self.get_exam_question(question_id)  # type: ignore[return-value]

    def update_question_mastery(self, question_id: str, mastery_level: str) -> dict[str, Any]:
        if mastery_level not in ("unattempted", "wrong", "partial", "mastered"):
            raise AppError(422, "VALIDATION_ERROR", f"非法掌握状态: {mastery_level}")
        with self._lock:
            if not self.get_exam_question(question_id):
                raise AppError(404, "NOT_FOUND", "题目不存在")
            self._conn.execute(
                "UPDATE exam_questions SET mastery_level = ? WHERE question_id = ?",
                (mastery_level, question_id),
            )
            self._conn.commit()
            return self.get_exam_question(question_id)  # type: ignore[return-value]

    def delete_exam_question(self, question_id: str) -> dict[str, Any]:
        with self._lock:
            question = self.get_exam_question(question_id)
            if not question:
                raise AppError(404, "NOT_FOUND", "题目不存在")
            candidate_figures: set[str] = set()
            try:
                figs = json.loads(question.get("figure_urls_json") or "[]")
                if isinstance(figs, list):
                    for rel in figs:
                        if isinstance(rel, str) and rel.strip():
                            candidate_figures.add(rel.strip())
            except json.JSONDecodeError:
                pass

            self._conn.execute("DELETE FROM exam_questions WHERE question_id = ?", (question_id,))

            still_referenced: set[str] = set()
            if candidate_figures:
                rem_rows = self._conn.execute("SELECT figure_urls_json FROM exam_questions").fetchall()
                for rr in rem_rows:
                    try:
                        figs = json.loads(rr["figure_urls_json"] or "[]")
                        if isinstance(figs, list):
                            for rel in figs:
                                if isinstance(rel, str):
                                    still_referenced.add(rel.strip())
                    except json.JSONDecodeError:
                        pass
            self._conn.commit()

        for rel_path in sorted(candidate_figures - still_referenced):
            try:
                abs_path = self.resolve_safe_rel_path(rel_path)
                if abs_path.exists() and abs_path.is_file():
                    abs_path.unlink(missing_ok=True)
            except Exception:
                pass

        return {"deleted": True, "question_id": question_id}

    # --- Bilibili Video Cache ---
    def get_video_cache(self, cache_key: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM bilibili_video_cache WHERE cache_key = ?",
                (cache_key,),
            ).fetchone()
            return dict(row) if row else None

    def set_video_cache(
        self,
        *,
        cache_key: str,
        subject_name: str,
        section: str,
        topic: str,
        mode: str,
        search_url: str,
        payload: dict[str, Any],
    ) -> None:
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO bilibili_video_cache (
                    cache_key, subject_name, section, topic, mode, search_url, payload_json, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    subject_name = excluded.subject_name,
                    section = excluded.section,
                    topic = excluded.topic,
                    mode = excluded.mode,
                    search_url = excluded.search_url,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (
                    cache_key,
                    subject_name,
                    section,
                    topic,
                    mode,
                    search_url,
                    json.dumps(payload, ensure_ascii=False),
                    utc_now_iso(),
                ),
            )
            self._conn.commit()
