import json
import sqlite3
from pathlib import Path
from typing import Any

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.local_store import LocalStore
from app.main import create_app
from tests.fixtures.make_samples import _build_two_page_text_pdf, generate_samples
from tests.test_gate2_local_agent import LOCAL_TOKEN, _create_test_client, _deterministic_embed, _poll_task


def _build_one_page_pdf() -> bytes:
    """Build a valid minimal 1-page PDF for testing slide-count mismatch detection."""
    s1 = b"BT /F1 14 Tf 72 720 Td (Single blank page) Tj ET"
    objects = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [4 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        b"4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >> endobj\n",
        f"5 0 obj << /Length {len(s1)} >> stream\n".encode("ascii") + s1 + b"\nendstream endobj\n",
    ]
    buf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(buf))
        buf.extend(obj)
    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("ascii"))
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.extend(f"trailer << /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii"))
    return bytes(buf)


def test_delete_material_cascades_db_vectors_questions_and_files(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")
    client, data_dir, headers = _create_test_client(
        tmp_path,
        llm_completion_fn=lambda _cfg, _sys, _usr, _imgs: "1. 求图中二叉树的先序遍历序列。",
    )
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "数据结构"}).json()
        sid = sub["subject_id"]

        # Upload an exam paper image so chunks + vectors + FTS5 + exam_questions + cropped figures are created.
        with samples["exam_png"].open("rb") as fp:
            up_resp = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                data={"category": "exam_paper"},
                files={"file": ("2025_exam.png", fp, "image/png")},
            )
        assert up_resp.status_code == 202
        done_task = _poll_task(client, headers, up_resp.json()["task_id"])
        assert done_task["status"] == "done"
        mid = done_task["material_ids"][0]

        mat = client.app.state.store.get_material(mid)
        assert mat is not None
        raw_abs = data_dir / mat["raw_rel_path"]
        preview_abs = data_dir / mat["preview_rel_path"]
        assert raw_abs.exists()
        assert preview_abs.exists()

        questions = client.app.state.store.list_exam_questions(sid)
        assert len(questions) >= 1
        fig_rels = json.loads(questions[0]["figure_urls_json"])
        assert len(fig_rels) >= 1
        fig_abs = data_dir / fig_rels[0]
        assert fig_abs.exists()

        conn = client.app.state.store._conn
        assert conn.execute("SELECT COUNT(*) FROM knowledge_chunks WHERE material_id = ?", (mid,)).fetchone()[0] >= 1
        assert conn.execute("SELECT COUNT(*) FROM knowledge_chunks_vec").fetchone()[0] >= 1
        assert conn.execute("SELECT COUNT(*) FROM knowledge_chunks_fts").fetchone()[0] >= 1

        # Unauthorized DELETE -> 401
        r_unauth = client.delete(f"/local/materials/{mid}")
        assert r_unauth.status_code == 401

        # Unknown ID -> 404
        r_missing = client.delete("/local/materials/mat_nonexistent", headers=headers)
        assert r_missing.status_code == 404

        # Authorized DELETE -> cascades DB + virtual tables + disk files
        r_del = client.delete(f"/local/materials/{mid}", headers=headers)
        assert r_del.status_code == 200
        del_body = r_del.json()
        assert del_body["deleted"] is True
        assert del_body["material_id"] == mid
        assert del_body["deleted_chunks"] >= 1
        assert del_body["deleted_questions"] >= 1
        assert del_body["deleted_files"] >= 3

        assert client.app.state.store.get_material(mid) is None
        assert conn.execute("SELECT COUNT(*) FROM knowledge_chunks WHERE material_id = ?", (mid,)).fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM knowledge_chunks_vec").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM knowledge_chunks_fts").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM exam_questions WHERE material_id = ?", (mid,)).fetchone()[0] == 0
        assert not raw_abs.exists()
        assert not preview_abs.exists()
        assert not fig_abs.exists()


def test_converter_rejects_one_page_pdf_for_multislide_pptx_and_recovers_via_regenerate(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")
    should_return_broken = {"flag": True}

    def toggle_pdf_fallback(source_path: Path, preview_pdf_path: Path) -> None:
        if should_return_broken["flag"]:
            preview_pdf_path.write_bytes(_build_one_page_pdf())
        else:
            preview_pdf_path.write_bytes(
                _build_two_page_text_pdf(
                    f"Recovered slide 1 from {source_path.name}",
                    f"Recovered slide 2 from {source_path.name}",
                )
            )

    client, data_dir, headers = _create_test_client(
        tmp_path,
        pdf_fallback=toggle_pdf_fallback,
    )
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "操作系统"}).json()
        sid = sub["subject_id"]

        # 1. Broken 1-page PDF for 2-slide PPTX -> must NOT persist blank 1-page PDF, marks preview_failed
        with samples["pptx"].open("rb") as fp:
            up_resp = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("1.1_进程管理.pptx", fp, "application/pptx")},
            )
        assert up_resp.status_code == 202
        done_task = _poll_task(client, headers, up_resp.json()["task_id"])
        assert done_task["status"] == "done"
        mid = done_task["material_ids"][0]

        mats = client.get(f"/local/subjects/{sid}/materials", headers=headers).json()["materials"]
        assert len(mats) == 1
        assert mats[0]["status"] == "preview_failed"
        assert mats[0]["page_count"] == 0
        assert "页数异常" in (mats[0]["preview_error"] or "")
        assert not (data_dir / mats[0]["preview_rel_path"]).exists()

        # Preview stream must return 404 PREVIEW_NOT_READY with clear reason
        prev_fail = client.get(f"/local/files/preview/{mid}", headers=headers)
        assert prev_fail.status_code == 404
        assert prev_fail.json()["error_code"] == "PREVIEW_NOT_READY"

        # 2. Switch fallback to valid 2-page PDF and call POST /local/materials/{id}/regenerate-preview
        should_return_broken["flag"] = False
        regen_resp = client.post(f"/local/materials/{mid}/regenerate-preview", headers=headers)
        assert regen_resp.status_code == 200
        regen_body = regen_resp.json()
        assert regen_body["status"] == "ready"
        assert regen_body["page_count"] == 2
        assert regen_body["preview_error"] is None
        assert (data_dir / regen_body["preview_rel_path"]).exists()

        prev_ok = client.get(f"/local/files/preview/{mid}", headers=headers)
        assert prev_ok.status_code == 200
        assert prev_ok.content.startswith(b"%PDF-")


def test_x_cloud_token_forwarded_and_legacy_ppt_doc_multi_upload(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")
    captured_auth_headers: list[str] = []

    def mock_cloud_handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/tools/convert-to-pdf":
            captured_auth_headers.append(request.headers.get("Authorization", ""))
            return httpx.Response(
                200,
                content=_build_two_page_text_pdf("Legacy slide page 1", "Legacy slide page 2"),
                headers={"Content-Type": "application/pdf"},
            )
        return httpx.Response(404)

    # Patch httpx.Client inside converter to route cloud fallback requests to MockTransport
    data_dir = tmp_path / "agent_data"
    settings = Settings(
        data_dir=data_dir,
        local_api_token=LOCAL_TOKEN,
        cloud_helper_url="http://mock-cloud.local",
        cloud_auth_token="",  # Intentionally empty at startup, must be populated from X-Cloud-Token!
    )
    app = create_app(
        settings=settings,
        embed_fn=_deterministic_embed,
        allow_com=False,
    )

    transport = httpx.MockTransport(mock_cloud_handler)
    orig_client_cls = httpx.Client

    class PatchedClient(orig_client_cls):
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            kwargs.setdefault("transport", transport)
            super().__init__(*args, **kwargs)

    import app.services.converter as converter_mod

    orig_httpx_client = converter_mod.httpx.Client
    converter_mod.httpx.Client = PatchedClient  # type: ignore[misc]
    try:
        client = TestClient(app)
        headers = {
            "X-Local-Token": LOCAL_TOKEN,
            "X-Cloud-Token": "fresh-jwt-from-renderer",
            "Origin": "http://localhost:5173",
        }
        with client:
            sub = client.post("/local/subjects", headers=headers, json={"name": "计算机网络"}).json()
            sid = sub["subject_id"]

            # Upload multiple legacy/modern files sequentially: .ppt, .doc, and .pdf
            legacy_ppt_bytes = samples["pptx"].read_bytes()
            uploads = [
                ("1.1_概述.ppt", legacy_ppt_bytes, "application/vnd.ms-powerpoint"),
                ("考纲总结.doc", b"fake-doc-binary", "application/msword"),
                ("真题试卷.pdf", samples["pdf"].read_bytes(), "application/pdf"),
            ]
            created_ids: list[str] = []
            for fname, payload, mime in uploads:
                r = client.post(
                    f"/local/subjects/{sid}/materials",
                    headers=headers,
                    files={"file": (fname, payload, mime)},
                )
                assert r.status_code == 202
                t = _poll_task(client, headers, r.json()["task_id"])
                assert t["status"] == "done"
                created_ids.extend(t["material_ids"])

            assert len(created_ids) == 3
            assert captured_auth_headers == [
                "Bearer fresh-jwt-from-renderer",
                "Bearer fresh-jwt-from-renderer",
            ]

            mats = client.get(f"/local/subjects/{sid}/materials", headers=headers).json()["materials"]
            assert len(mats) == 3
            assert all(m["status"] == "ready" for m in mats)

            # Verify .ppt extracted searchable text from converted PDF
            s_resp = client.post(
                f"/local/subjects/{sid}/search",
                headers=headers,
                json={"query": "Legacy slide", "top_k": 3},
            )
            assert s_resp.status_code == 200
            assert len(s_resp.json()["hits"]) >= 1
    finally:
        converter_mod.httpx.Client = orig_httpx_client


def test_v1_schema_migration_unlocks_five_categories_and_preview_error(tmp_path: Path) -> None:
    data_dir = tmp_path / "legacy_data"
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "local_agent.db"

    # Create a v1.0.0 database with the old 4-category CHECK constraint and no preview_error column.
    conn = sqlite3.connect(str(db_path))
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute(
        """
        CREATE TABLE subjects (
            subject_id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            book_title TEXT,
            isbn TEXT,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE chapters (
            chapter_id TEXT PRIMARY KEY,
            subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            order_no INTEGER NOT NULL,
            parent_id TEXT
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE materials (
            material_id TEXT PRIMARY KEY,
            subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
            chapter_id TEXT REFERENCES chapters(chapter_id) ON DELETE SET NULL,
            filename TEXT NOT NULL,
            category TEXT NOT NULL CHECK(category IN ('slides', 'textbook', 'exam_paper', 'notes')),
            raw_rel_path TEXT NOT NULL,
            preview_rel_path TEXT NOT NULL,
            page_count INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL DEFAULT 'ready',
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        "INSERT INTO subjects VALUES ('sub_1', '高等数学', NULL, NULL, '2026-12-01T00:00:00Z')"
    )
    conn.execute(
        "INSERT INTO materials VALUES ('mat_1', 'sub_1', NULL, '笔记.pdf', 'notes', 'subjects/sub_1/raw/mat_1.pdf', 'subjects/sub_1/previews/mat_1.pdf', 5, 'ready', '2026-12-01T00:00:00Z')"
    )
    conn.commit()
    conn.close()

    store = LocalStore(data_dir)
    try:
        updated_examples = store.update_material("mat_1", "examples", None)
        assert updated_examples["category"] == "examples"
        updated_syllabus = store.update_material("mat_1", "syllabus", None)
        assert updated_syllabus["category"] == "syllabus"
        updated_err = store.update_material_preview_status(
            "mat_1",
            page_count=0,
            status="preview_failed",
            preview_error="test failure",
        )
        assert updated_err["preview_error"] == "test failure"
    finally:
        store.close()


def test_list_chapters_induce_auto_link_and_unassign_chapter(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")
    client, _data_dir, headers = _create_test_client(tmp_path)
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "算法"}).json()
        sid = sub["subject_id"]

        # Unknown subject -> 404
        r_missing = client.get("/local/subjects/sub_missing/chapters", headers=headers)
        assert r_missing.status_code == 404

        with samples["pdf"].open("rb") as fp:
            up = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("第1章_分治与递归.pdf", fp, "application/pdf")},
            )
        assert up.status_code == 202
        t = _poll_task(client, headers, up.json()["task_id"])
        mid = t["material_ids"][0]

        # Induce chapters in Mode B -> auto-links matching material
        ind_resp = client.post(f"/local/subjects/{sid}/chapters/induce", headers=headers)
        assert ind_resp.status_code == 200
        chapters = ind_resp.json()["chapters"]
        assert len(chapters) >= 1

        list_ch = client.get(f"/local/subjects/{sid}/chapters", headers=headers)
        assert list_ch.status_code == 200
        assert len(list_ch.json()["chapters"]) == len(chapters)

        mats = client.get(f"/local/subjects/{sid}/materials", headers=headers).json()["materials"]
        assert mats[0]["chapter_id"] == chapters[0]["chapter_id"]

        # Explicitly unassign chapter via PATCH {"chapter_id": null}
        patch_resp = client.patch(
            f"/local/materials/{mid}",
            headers=headers,
            json={"chapter_id": None},
        )
        assert patch_resp.status_code == 200
        assert patch_resp.json()["chapter_id"] is None
