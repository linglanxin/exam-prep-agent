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


def test_question_splitter_filters_exam_headers_extracts_answers_and_tags(tmp_path: Path) -> None:
    from app.services.question_splitter import QuestionSplitter, is_exam_header_noise

    samples = generate_samples(tmp_path / "samples")
    client, _data_dir, headers = _create_test_client(tmp_path)
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "数据库与高数"}).json()
        sid = sub["subject_id"]
        splitter = QuestionSplitter(client.app.state.store)

        exam_text = """
某大学 2025-2026 学年第一学期期末考试试卷
学院：________  专业：________  班级：________  姓名：________  学号：________
密封线内不要答题
注意事项
1. 本试卷共 4 页，考试时间 120 分钟，闭卷考试。
2. 请将答案写在答题纸上。
题号  一  二  三  总分
得分  评卷人

一、选择题
1. 【考点：无穷小量】已知极限 $\\lim_{x \\to 0} \\frac{x - \\arctan x}{x^k} = c$，则（ ）
A. k=2, c=-1/2
B. k=2, c=1/2
C. k=3, c=-1/3
D. k=3, c=1/3

2. 已知关系模式 Student(学号, 姓名, 学院)，写出查询所有学生姓名的 SQL 语句。

参考答案
1. D。利用泰勒展开 x - arctan x ~ x^3 / 3。
2. SELECT 姓名 FROM Student;
"""
        created = splitter.process_exam_material(
            subject_id=sid,
            material_id=None,  # type: ignore[arg-type]
            chapter_id=None,
            source_path=samples["exam_png"],
            preview_pdf_path=samples["pdf"],
            pages=[{"preview_page_no": 1, "text": exam_text}],
        )

        # Must filter out cover/student metadata/instructions/section titles and keep ONLY the 2 real questions!
        assert len(created) == 2
        stems = [q["stem_md"] for q in created]
        assert not any("学号：____" in s or "密封线" in s or "注意事项" in s for s in stems)
        assert "A. k=2" in stems[0]
        assert "Student(学号, 姓名, 学院)" in stems[1]
        assert is_exam_header_noise("姓名：____ 学号：____") is True
        assert is_exam_header_noise("2. 已知关系模式 Student(学号, 姓名)，写出查询 SQL。") is False

        listed = client.get(f"/local/subjects/{sid}/questions", headers=headers).json()["questions"]
        assert len(listed) == 2
        assert listed[0]["has_cached_answer"] is True
        assert listed[0]["answer_source"] == "uploaded"
        assert "无穷小量" in listed[0]["knowledge_tags"]
        assert listed[0]["reference_answer_md"] is None  # anti-spoiler by default

        revealed = client.get(
            f"/local/subjects/{sid}/questions",
            params={"reveal_cached": "true"},
            headers=headers,
        ).json()["questions"]
        assert "x^3 / 3" in (revealed[0]["reference_answer_md"] or "")
        assert "SELECT 姓名" in (revealed[1]["reference_answer_md"] or "")


def test_quiz_explain_uploaded_first_then_ai_generated_and_delete_question(tmp_path: Path) -> None:
    reasoning_calls: list[str] = []

    def mock_reasoning(_cfg: Any, _sys: str, usr: str, _imgs: list[bytes] | None) -> str:
        reasoning_calls.append(usr)
        return json.dumps(
            {
                "reference_answer_md": "正确答案：k=3, c=1/3。由泰勒公式展开即可求得。",
                "knowledge_tags": ["高等数学", "泰勒展开"],
            },
            ensure_ascii=False,
        )

    client, _data_dir, headers = _create_test_client(tmp_path, llm_reasoning_fn=mock_reasoning)
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "高等数学"}).json()
        sid = sub["subject_id"]
        store = client.app.state.store

        # Seed Q1 with uploaded answer, Q2 without answer, and Q_noise as legacy polluted header row
        q1 = store.insert_exam_question(
            question_id="q_with_ans",
            subject_id=sid,
            material_id=None,
            chapter_id=None,
            question_type="choice",
            stem_md="已知函数连续，选出正确选项\nA. 选项A  B. 选项B",
            options=["A", "B"],
            reference_answer_md="原卷答案：A。",
        )
        q2 = store.insert_exam_question(
            question_id="q_no_ans",
            subject_id=sid,
            material_id=None,
            chapter_id=None,
            question_type="fill_blank",
            stem_md="设函数 f(x) = x^2，则 f'(2) = ____。",
            options=[],
            reference_answer_md=None,
        )
        store.insert_exam_question(
            question_id="q_legacy_noise",
            subject_id=sid,
            material_id=None,
            chapter_id=None,
            question_type="subjective",
            stem_md="姓名：________  学号：________  班级：________",
            options=[],
            reference_answer_md=None,
        )

        # Legacy noise row is automatically filtered out on listing
        listed = client.get(f"/local/subjects/{sid}/questions", headers=headers).json()["questions"]
        assert [item["question_id"] for item in listed] == ["q_with_ans", "q_no_ans"]

        # Q1 explain returns uploaded answer WITHOUT calling LLM
        exp1 = client.post(f"/local/questions/{q1['question_id']}/explain", headers=headers)
        assert exp1.status_code == 200
        assert exp1.json()["answer_source"] == "uploaded"
        assert exp1.json()["reference_answer_md"] == "原卷答案：A。"
        assert len(reasoning_calls) == 0

        # Q2 explain generates via AI when online/keyed, caches result, and second call hits cache
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "deepseek", "api_key": "sk-test-key"},
        )
        exp2 = client.post(f"/local/questions/{q2['question_id']}/explain", headers=headers)
        assert exp2.status_code == 200
        body2 = exp2.json()
        assert body2["answer_source"] == "ai_generated"
        assert "泰勒公式" in body2["reference_answer_md"]
        assert "泰勒展开" in body2["knowledge_tags"]
        assert len(reasoning_calls) == 1

        exp2_cached = client.post(f"/local/questions/{q2['question_id']}/explain", headers=headers)
        assert exp2_cached.status_code == 200
        assert len(reasoning_calls) == 1  # No extra LLM call!

        # Mastery update + delete question
        m_resp = client.patch(
            f"/local/questions/{q2['question_id']}/mastery",
            headers=headers,
            json={"mastery_level": "mastered"},
        )
        assert m_resp.status_code == 200
        assert m_resp.json()["mastery_level"] == "mastered"

        d_resp = client.delete(f"/local/questions/{q1['question_id']}", headers=headers)
        assert d_resp.status_code == 200
        assert d_resp.json()["deleted"] is True
