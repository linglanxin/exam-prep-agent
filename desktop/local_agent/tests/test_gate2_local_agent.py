import hashlib
import json
import math
import socket
import time
from pathlib import Path
from typing import Any

import httpx
from fastapi.testclient import TestClient
from pypdf import PdfReader

from app.core.config import Settings
from app.main import create_app
from tests.fixtures.make_samples import generate_samples

LOCAL_TOKEN = "test-local-token-32-bytes-hex-value"


def _deterministic_embed(texts: list[str]) -> list[list[float]]:
    vectors: list[list[float]] = []
    for text in texts:
        digest = hashlib.sha256(text.encode("utf-8")).digest()
        vec = [0.0] * 1024
        for idx in range(1024):
            vec[idx] = ((digest[idx % len(digest)] / 255.0) - 0.5)
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        vectors.append([v / norm for v in vec])
    return vectors


def _mock_pdf_fallback(source_path: Path, preview_pdf_path: Path) -> None:
    from tests.fixtures.make_samples import _build_two_page_text_pdf

    preview_pdf_path.write_bytes(
        _build_two_page_text_pdf(
            f"Converted slide 1 from {source_path.name}",
            f"Converted slide 2 from {source_path.name}",
        )
    )


def _poll_task(client: TestClient, headers: dict[str, str], task_id: str, timeout: float = 5.0) -> dict[str, Any]:
    deadline = time.time() + timeout
    while time.time() < deadline:
        resp = client.get(f"/local/tasks/{task_id}", headers=headers)
        assert resp.status_code == 200
        data = resp.json()
        if data["status"] in ("done", "failed"):
            return data
        time.sleep(0.05)
    raise AssertionError(f"task {task_id} did not finish within {timeout}s")


def _create_test_client(tmp_path: Path, **kwargs: Any) -> tuple[TestClient, Path, dict[str, str]]:
    data_dir = tmp_path / "agent_data"
    settings = Settings(
        data_dir=data_dir,
        local_api_token=LOCAL_TOKEN,
        cloud_helper_url="http://mock-cloud.local",
        cloud_auth_token="mock-jwt",
    )
    app = create_app(
        settings=settings,
        embed_fn=kwargs.pop("embed_fn", _deterministic_embed),
        pdf_fallback=kwargs.pop("pdf_fallback", _mock_pdf_fallback),
        allow_com=False,
        **kwargs,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}
    return TestClient(app), data_dir, headers


def test_gate2_local_auth_and_origin_enforcement(tmp_path: Path) -> None:
    client, _data_dir, headers = _create_test_client(tmp_path)
    with client:
        # Missing or wrong X-Local-Token -> 401
        r_no_tok = client.get("/local/health")
        assert r_no_tok.status_code == 401
        assert r_no_tok.json()["error_code"] == "INVALID_LOCAL_TOKEN"

        r_bad_tok = client.get("/local/subjects", headers={"X-Local-Token": "wrong"})
        assert r_bad_tok.status_code == 401

        r_file_no_tok = client.get("/local/files/preview/mat_missing")
        assert r_file_no_tok.status_code == 401

        r_fig_no_tok = client.get("/local/files/figure/q_missing/0")
        assert r_fig_no_tok.status_code == 401

        # Disallowed Origin -> 403
        r_bad_origin = client.get(
            "/local/health",
            headers={"X-Local-Token": LOCAL_TOKEN, "Origin": "https://evil-site.example"},
        )
        assert r_bad_origin.status_code == 403
        assert r_bad_origin.json()["error_code"] == "ORIGIN_FORBIDDEN"

        # Valid token & Origin -> 200
        r_ok = client.get("/local/health", headers=headers)
        assert r_ok.status_code == 200
        assert r_ok.json()["status"] == "ok"


def test_gate2_async_upload_zip_slip_and_ssrf_blocking(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")

    def fake_resolver(host: str, port: int) -> list[tuple]:
        mapping = {
            "public.example.edu.cn": [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))],
            "evil-redirect.example": [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", port))],
            "internal.corp": [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", port))],
        }
        if host in mapping:
            return mapping[host]
        raise OSError("unknown host")

    pdf_bytes = samples["pdf"].read_bytes()

    def url_handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == "https://evil-redirect.example/redir":
            return httpx.Response(302, headers={"Location": "http://127.0.0.1:18765/local/health"})
        if str(request.url) == "https://public.example.edu.cn/slides/notes.pdf":
            return httpx.Response(200, content=pdf_bytes, headers={"Content-Type": "application/pdf"})
        return httpx.Response(404)

    client, _data_dir, headers = _create_test_client(
        tmp_path,
        url_resolver=fake_resolver,
        url_transport=httpx.MockTransport(url_handler),
    )
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "数据结构"}).json()
        sid = sub["subject_id"]

        # 1. Valid ZIP bundle async upload -> 202 + poll until done
        with samples["valid_zip"].open("rb") as fp:
            up_resp = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("valid_bundle.zip", fp, "application/zip")},
            )
        assert up_resp.status_code == 202
        task_id = up_resp.json()["task_id"]
        done_task = _poll_task(client, headers, task_id)
        assert done_task["status"] == "done"
        assert done_task["progress_pct"] == 100
        assert len(done_task["material_ids"]) == 2

        # 2. Malicious Zip Slip -> task fails with UNSAFE_ARCHIVE
        with samples["zipslip_zip"].open("rb") as fp:
            slip_resp = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("malicious_zipslip.zip", fp, "application/zip")},
            )
        assert slip_resp.status_code == 202
        slip_task = _poll_task(client, headers, slip_resp.json()["task_id"])
        assert slip_task["status"] == "failed"
        assert slip_task["error"]["error_code"] == "UNSAFE_ARCHIVE"

        # 3. Malicious symlink zip -> task fails with UNSAFE_ARCHIVE
        with samples["symlink_zip"].open("rb") as fp:
            sym_resp = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("malicious_symlink.zip", fp, "application/zip")},
            )
        assert sym_resp.status_code == 202
        sym_task = _poll_task(client, headers, sym_resp.json()["task_id"])
        assert sym_task["status"] == "failed"
        assert sym_task["error"]["error_code"] == "UNSAFE_ARCHIVE"

        # 4. SSRF blocked synchronously for loopback / private / link-local / file scheme
        for bad_url in (
            "http://127.0.0.1:8080/health",
            "http://169.254.169.254/latest/meta-data/",
            "http://internal.corp/secret.pdf",
            "file:///C:/Windows/win.ini",
        ):
            r_ssrf = client.post(
                f"/local/subjects/{sid}/materials/from-url",
                headers=headers,
                json={"url": bad_url},
            )
            assert r_ssrf.status_code == 400
            assert r_ssrf.json()["error_code"] == "SSRF_BLOCKED"

        # 5. Redirect to 127.0.0.1 blocked asynchronously -> SSRF_BLOCKED
        r_redir = client.post(
            f"/local/subjects/{sid}/materials/from-url",
            headers=headers,
            json={"url": "https://evil-redirect.example/redir"},
        )
        assert r_redir.status_code == 202
        redir_task = _poll_task(client, headers, r_redir.json()["task_id"])
        assert redir_task["status"] == "failed"
        assert redir_task["error"]["error_code"] == "SSRF_BLOCKED"

        # 6. Public URL succeeds asynchronously
        r_pub = client.post(
            f"/local/subjects/{sid}/materials/from-url",
            headers=headers,
            json={"url": "https://public.example.edu.cn/slides/notes.pdf"},
        )
        assert r_pub.status_code == 202
        pub_task = _poll_task(client, headers, r_pub.json()["task_id"])
        assert pub_task["status"] == "done"
        assert len(pub_task["material_ids"]) == 1


def test_gate2_vectors_preview_and_cropped_figures(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")
    client, data_dir, headers = _create_test_client(
        tmp_path,
        llm_completion_fn=lambda _cfg, _sys, _usr, _imgs: "1. 如图二叉树结构所示，求前序遍历序列。",
    )
    with client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "算法与数据结构"}).json()
        sid = sub["subject_id"]

        # Upload PDF and check 1024-dim vector storage + preview stream
        with samples["pdf"].open("rb") as fp:
            pdf_up = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("sample_notes.pdf", fp, "application/pdf")},
            )
        pdf_task = _poll_task(client, headers, pdf_up.json()["task_id"])
        assert pdf_task["status"] == "done"
        mat_id = pdf_task["material_ids"][0]

        prev_resp = client.get(f"/local/files/preview/{mat_id}", headers=headers)
        assert prev_resp.status_code == 200
        assert prev_resp.headers["content-type"].startswith("application/pdf")
        assert prev_resp.content.startswith(b"%PDF")

        # Verify 1024-dim vectors in sqlite-vec and hybrid search page_no accuracy
        vec_count = client.app.state.store._conn.execute("SELECT COUNT(*) FROM knowledge_chunks_vec").fetchone()[0]
        assert vec_count >= 2
        search_resp = client.post(
            f"/local/subjects/{sid}/search",
            headers=headers,
            json={"query": "Red Black Tree", "top_k": 3},
        )
        assert search_resp.status_code == 200
        hits = search_resp.json()["hits"]
        assert len(hits) >= 1
        assert any(h["preview_page_no"] == 2 for h in hits)

        # Upload exam image -> cropped figures stored as relative paths & served via /local/files/figure
        with samples["exam_png"].open("rb") as fp:
            exam_up = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                data={"category": "exam_paper"},
                files={"file": ("2025_midterm_exam.png", fp, "image/png")},
            )
        exam_task = _poll_task(client, headers, exam_up.json()["task_id"])
        assert exam_task["status"] == "done"

        questions = client.app.state.store.list_exam_questions(sid)
        assert len(questions) >= 1
        q0 = questions[0]
        fig_rels = json.loads(q0["figure_urls_json"])
        assert len(fig_rels) >= 1
        for rel in fig_rels:
            assert rel.startswith(f"subjects/{sid}/figures/")
            assert not Path(rel).is_absolute()
            assert (data_dir / rel).exists()

        fig_stream = client.get(f"/local/files/figure/{q0['question_id']}/0", headers=headers)
        assert fig_stream.status_code == 200
        assert fig_stream.headers["content-type"] == "image/png"
        assert fig_stream.content.startswith(b"\x89PNG")

        # Manual figure rebinding endpoint
        rebind = client.put(
            f"/local/questions/{q0['question_id']}/figures",
            headers=headers,
            json={"figure_rel_paths": [fig_rels[0]]},
        )
        assert rebind.status_code == 200
        assert rebind.json()["figure_urls"] == [f"/local/files/figure/{q0['question_id']}/0"]


def test_gate2_mode_b_no_key_and_isbn_fallback_and_encryption(tmp_path: Path) -> None:
    samples = generate_samples(tmp_path / "samples")

    def isbn_handler(request: httpx.Request) -> httpx.Response:
        if "openlibrary.org" in str(request.url):
            return httpx.Response(
                200,
                json={"ISBN:9787302147510": {"title": "数据结构（C语言版）"}},
            )
        return httpx.Response(200, json={"items": []})

    client, _data_dir, headers = _create_test_client(
        tmp_path,
        embed_fn=None,  # Simulate Mode B offline/no-cloud-token pure local ingestion
        isbn_transport=httpx.MockTransport(isbn_handler),
        llm_tester=lambda cfg: cfg.fast_model == "deepseek-flash" and cfg.reasoning_model == "deepseek-v4-pro",
    )
    # Remove cloud_auth_token to ensure Mode B without LLM key OR cloud token never crashes on pure-text import.
    client.app.state.settings.cloud_auth_token = ""

    with client:
        # 1. Default Mode B status: no API key, no crash
        llm_status = client.get("/local/settings/llm", headers=headers)
        assert llm_status.status_code == 200
        assert llm_status.json()["has_api_key"] is False
        assert llm_status.json()["fast_model"] == "deepseek-flash"
        assert llm_status.json()["reasoning_model"] == "deepseek-v4-pro"

        # 2. ISBN lookup returns needs_toc_fallback=True when TOC missing, then induce chapters from uploaded pptx
        isbn_resp = client.post(
            "/local/subjects/from-isbn",
            headers=headers,
            json={"isbn": "9787302147510"},
        )
        assert isbn_resp.status_code == 200
        isbn_body = isbn_resp.json()
        assert isbn_body["needs_toc_fallback"] is True
        assert isbn_body["book_title"] == "数据结构（C语言版）"
        sid = isbn_body["subject_id"]

        # Pure-text .pptx upload in Mode B (zero LLM API key) completes cleanly
        with samples["pptx"].open("rb") as fp:
            pptx_up = client.post(
                f"/local/subjects/{sid}/materials",
                headers=headers,
                files={"file": ("ch05_sort.pptx", fp, "application/pptx")},
            )
        assert pptx_up.status_code == 202
        pptx_task = _poll_task(client, headers, pptx_up.json()["task_id"])
        assert pptx_task["status"] == "done"

        # Local search in Mode B finds Chinese text from pptx via FTS5/substring fallback
        s_resp = client.post(
            f"/local/subjects/{sid}/search",
            headers=headers,
            json={"query": "快速排序", "top_k": 3},
        )
        assert s_resp.status_code == 200
        assert len(s_resp.json()["hits"]) >= 1
        assert s_resp.json()["hits"][0]["preview_page_no"] == 1

        # Induce chapters in Mode B without API key
        induce_resp = client.post(f"/local/subjects/{sid}/chapters/induce", headers=headers)
        assert induce_resp.status_code == 200
        assert len(induce_resp.json()["chapters"]) >= 1

        # 3. Saving DeepSeek API key encrypts with Fernet (plaintext never stored in SQLite)
        raw_secret = "sk-deepseek-secret-key-9999"
        put_llm = client.put(
            "/local/settings/llm",
            headers=headers,
            json={
                "provider": "deepseek",
                "api_key": raw_secret,
                "test_connection": True,
            },
        )
        assert put_llm.status_code == 200
        assert put_llm.json()["connected"] is True
        assert put_llm.json()["has_api_key"] is True
        assert put_llm.json()["api_key_masked"] == "sk-****9999"

        stored_raw = client.app.state.store.get_config("llm_settings_json")
        assert stored_raw is not None
        assert raw_secret not in stored_raw
        # Ensure preview PDF generated by fallback is valid PDF
        mats = client.get(f"/local/subjects/{sid}/materials", headers=headers).json()["materials"]
        assert len(mats) == 1
        reader = PdfReader(str(client.app.state.store.resolve_safe_rel_path(mats[0]["preview_rel_path"])))
        assert len(reader.pages) == 2
