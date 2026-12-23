import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.db.local_store import new_id
from app.main import create_app
from app.services.llm_router import LLMRuntimeConfig
from app.services.tutor_agent import NO_WEB_SEARCH_MESSAGE, WEB_SUPPLEMENT_BANNER
from tests.fixtures.make_samples import generate_samples

LOCAL_TOKEN = "gate3-local-token-32-bytes-hex"


def _topic_embed(texts: list[str]) -> list[list[float]]:
    """Topic-aware orthogonal 1024-dim embeddings so hits score >= 0.75 and misses score ~0.0."""
    vectors: list[list[float]] = []
    for text in texts:
        vec = [0.0] * 1024
        if any(k in text for k in ("快速排序", "分治", "quicksort")):
            vec[0] = 1.0
        elif any(k in text for k in ("红黑树", "平衡树")):
            vec[1] = 1.0
        elif any(k in text for k in ("量子计算", "拜占庭容错", "陌生题目", "背包动态规划")):
            vec[500] = 1.0
        else:
            vec[10] = 1.0
        vectors.append(vec)
    return vectors


def _setup_subject_with_slides(client: TestClient, headers: dict[str, str], data_dir: Path) -> tuple[str, str]:
    sub = client.post(
        "/local/subjects",
        headers=headers,
        json={"name": "数据结构", "book_title": "数据结构（C语言版）"},
    ).json()
    sid = sub["subject_id"]

    mat_id = new_id("mat")
    prev_rel = f"subjects/{sid}/previews/{mat_id}.pdf"
    raw_rel = f"subjects/{sid}/raw/{mat_id}.pptx"
    (data_dir / prev_rel).parent.mkdir(parents=True, exist_ok=True)
    (data_dir / raw_rel).parent.mkdir(parents=True, exist_ok=True)
    (data_dir / prev_rel).write_bytes(b"%PDF-1.4\n%slide\n")
    (data_dir / raw_rel).write_bytes(b"pptx-placeholder")

    store = client.app.state.store
    store.create_material(
        material_id=mat_id,
        subject_id=sid,
        chapter_id=None,
        filename="第05章_内部排序.pptx",
        category="slides",
        raw_rel_path=raw_rel,
        preview_rel_path=prev_rel,
        page_count=20,
    )
    chunks = [
        {"preview_page_no": 14, "content": "快速排序基于分治思想，平均时间复杂度为 O(n log n)，不稳定。"},
        {"preview_page_no": 18, "content": "红黑树通过颜色约束维持近似平衡，查找最坏时间复杂度 O(log n)。"},
    ]
    embs = _topic_embed([c["content"] for c in chunks])
    store.insert_chunks(
        subject_id=sid,
        material_id=mat_id,
        chapter_id=None,
        chunks=chunks,
        embeddings=embs,
    )
    return sid, mat_id


def test_gate3_concept_hit_with_structured_citations(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    called_models: list[str] = []

    def mock_reasoning(cfg: LLMRuntimeConfig, _sys: str, _usr: str, _imgs: list[bytes] | None) -> str:
        called_models.append(cfg.reasoning_model)
        # Intentionally include an invalid [S9] marker to verify backend citation sanitization.
        return "快速排序基于分治思想，平均时间复杂度为 $O(n \\log n)$ [S1] [S9]。"

    app = create_app(
        settings=Settings(data_dir=data_dir, local_api_token=LOCAL_TOKEN, cloud_auth_token="jwt"),
        embed_fn=_topic_embed,
        allow_com=False,
        llm_reasoning_fn=mock_reasoning,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sid, mat_id = _setup_subject_with_slides(client, headers, data_dir)
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "deepseek", "api_key": "sk-test-deepseek-key"},
        )

        resp = client.post(
            f"/local/subjects/{sid}/chat",
            headers=headers,
            json={"mode": "concept", "query": "快速排序的平均时间复杂度是多少？"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["badge"] == "local_slides"
        assert body["top_score"] >= 0.45
        assert body["warning_banner"] is None
        assert "[S1]" in body["answer_md"]
        assert "[S9]" not in body["answer_md"]
        assert called_models == ["deepseek-v4-pro"]
        assert len(body["sources"]) >= 1
        s1 = body["sources"][0]
        assert s1["ref_id"] == "S1"
        assert s1["material_id"] == mat_id
        assert s1["filename"] == "第05章_内部排序.pptx"
        assert s1["preview_page_no"] == 14


def test_gate3_concept_miss_web_verified_and_unsupported_provider(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    web_queries: list[str] = []
    reasoning_calls: list[str] = []

    def mock_web_search(_cfg: LLMRuntimeConfig, query: str) -> list[dict[str, str]]:
        web_queries.append(query)
        return [
            {
                "title": "拜占庭容错算法权威综述",
                "url": "https://example.edu.cn/pbft-overview",
                "snippet": "PBFT 在不超过 f < n/3 个恶意节点下保证一致性。",
            }
        ]

    def mock_reasoning(_cfg: LLMRuntimeConfig, _sys: str, _usr: str, _imgs: list[bytes] | None) -> str:
        reasoning_calls.append("called")
        return "根据权威公开资料，拜占庭容错（PBFT）在恶意节点数小于 n/3 时达成共识。"

    app = create_app(
        settings=Settings(data_dir=data_dir, local_api_token=LOCAL_TOKEN, cloud_auth_token="jwt"),
        embed_fn=_topic_embed,
        allow_com=False,
        llm_reasoning_fn=mock_reasoning,
        web_search_fn=mock_web_search,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sid, _ = _setup_subject_with_slides(client, headers, data_dir)

        # Case A: DeepSeek supports web search -> concept miss triggers web search + warning banner
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "deepseek", "api_key": "sk-test-deepseek-key"},
        )
        r_web = client.post(
            f"/local/subjects/{sid}/chat",
            headers=headers,
            json={"allow_web": True, "mode": "concept", "query": "拜占庭容错协议的核心容错阈值是什么？"},
        )
        assert r_web.status_code == 200
        b_web = r_web.json()
        assert b_web["badge"] == "web_verified_supplement"
        assert b_web["top_score"] < 0.45
        assert b_web["warning_banner"] == WEB_SUPPLEMENT_BANNER
        assert b_web["answer_md"].startswith(WEB_SUPPLEMENT_BANNER)
        assert len(web_queries) == 1
        assert web_queries[0] == "拜占庭容错协议的核心容错阈值是什么？"
        assert len(b_web["web_sources"]) == 1
        assert b_web["web_sources"][0]["url"] == "https://example.edu.cn/pbft-overview"

        # Case B: Provider without web search -> MUST NOT answer from world knowledge
        reasoning_calls.clear()
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "openai", "api_key": "sk-test-openai-key"},
        )
        r_no_web = client.post(
            f"/local/subjects/{sid}/chat",
            headers=headers,
            json={"mode": "concept", "query": "量子计算退相干时间如何定义？"},
        )
        assert r_no_web.status_code == 200
        b_no_web = r_no_web.json()
        assert b_no_web["badge"] == "web_search_unavailable"
        assert NO_WEB_SEARCH_MESSAGE in b_no_web["answer_md"]
        assert b_no_web["web_sources"] == []
        assert reasoning_calls == []


def test_gate3_solve_problem_three_tier_ladder(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    web_hits_toggle = {"enabled": True}
    web_calls: list[str] = []

    def mock_web_search(_cfg: LLMRuntimeConfig, query: str) -> list[dict[str, str]]:
        web_calls.append(query)
        if web_hits_toggle["enabled"]:
            return [
                {
                    "title": "0-1背包动态规划题解 - CSDN",
                    "url": "https://blog.csdn.net/example/article/details/1001",
                    "snippet": "状态转移方程 dp[j] = max(dp[j], dp[j-w[i]] + v[i])，最终最大价值为 15。",
                }
            ]
        return []

    def mock_reasoning(_cfg: LLMRuntimeConfig, _sys: str, usr: str, _imgs: list[bytes] | None) -> str:
        if "公开题解检索结果" in usr:
            return "结合公开题解与课程符号推导：最终答案为 15。"
        return "依据本校课件定理推演如下：步骤 1 -> 步骤 2。\n【最终答案】：42。"

    app = create_app(
        settings=Settings(data_dir=data_dir, local_api_token=LOCAL_TOKEN, cloud_auth_token="jwt"),
        embed_fn=_topic_embed,
        allow_com=False,
        llm_reasoning_fn=mock_reasoning,
        web_search_fn=mock_web_search,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sid, _ = _setup_subject_with_slides(client, headers, data_dir)
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "deepseek", "api_key": "sk-test-deepseek-key"},
        )

        # Tier 2: Local miss -> silent web search hit
        r_tier2 = client.post(
            f"/local/subjects/{sid}/chat",
            headers=headers,
            json={"allow_web": True, "mode": "solve_problem", "query": "求解一道背包动态规划陌生题目"},
        )
        assert r_tier2.status_code == 200
        b2 = r_tier2.json()
        assert b2["badge"] == "web_search"
        assert len(web_calls) == 1
        assert web_calls[0] == "求解一道背包动态规划陌生题目"
        assert len(b2["web_sources"]) == 1
        assert "15" in b2["answer_md"]

        # Tier 3: Local miss + empty web search -> theorem-constrained derivation with explicit answer
        web_hits_toggle["enabled"] = False
        r_tier3 = client.post(
            f"/local/subjects/{sid}/chat",
            headers=headers,
            json={"allow_web": True, "mode": "solve_problem", "query": "请推导这道陌生题目的最优解"},
        )
        assert r_tier3.status_code == 200
        b3 = r_tier3.json()
        assert b3["badge"] == "model_derived"
        assert "42" in b3["answer_md"]


def test_gate3_mode_b_prompt_pack_without_api_key(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    app = create_app(
        settings=Settings(data_dir=data_dir, local_api_token=LOCAL_TOKEN, cloud_auth_token="jwt"),
        embed_fn=_topic_embed,
        allow_com=False,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sid, _ = _setup_subject_with_slides(client, headers, data_dir)
        # Confirm NO LLM API key is configured
        assert client.get("/local/settings/llm", headers=headers).json()["has_api_key"] is False

        resp = client.post(
            f"/local/subjects/{sid}/prompt-pack",
            headers=headers,
            json={"mode": "concept", "query": "快速排序是否稳定？"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert "本校助教" in body["prompt_text"]
        assert "第05章_内部排序.pptx" in body["prompt_text"]
        assert "第 14 页" in body["prompt_text"]
        assert "快速排序是否稳定？" in body["prompt_text"]
        assert len(body["sources"]) >= 1
        assert body["sources"][0]["preview_page_no"] == 14


def test_quiz_explain_and_submit_hide_evidence(tmp_path):
    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN),
                     embed_fn=_topic_embed, allow_com=False,
                     llm_reasoning_fn=lambda *_: '{"reference_answer_md":"排序","feedback_md":"排序"}')
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}
    with TestClient(app) as client:
        sid, _ = _setup_subject_with_slides(client, headers, tmp_path)
        app.state.store.insert_exam_question(
            question_id="q_private", subject_id=sid, material_id=None, chapter_id=None,
            question_type="choice", stem_md="快速排序", figure_rel_paths=[], reference_answer_md=None)
        for action, payload in [("explain", {}), ("submit", {"user_answer": "B"})]:
            res = client.post("/local/questions/q_private/" + action, headers=headers, json=payload)
            assert res.is_success, res.text
            sources = res.json()["sources"]
            assert sources and all("snippet" in s and "_evidence" not in s for s in sources)


def test_gate3_quiz_anti_spoiler_and_offline_cached_loop(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    samples = generate_samples(tmp_path / "samples")
    received_images_count: list[int] = []

    def mock_grading(_cfg: LLMRuntimeConfig, _sys: str, _usr: str, imgs: list[bytes] | None) -> str:
        received_images_count.append(len(imgs or []))
        return json.dumps(
            {
                "is_correct": True,
                "score_pct": 100,
                "mastery_level": "mastered",
                "feedback_md": "回答正确，快速排序不稳定。",
                "reference_answer_md": "正确答案：B。快速排序平均 O(n log n) 且不稳定。",
            },
            ensure_ascii=False,
        )

    app = create_app(
        settings=Settings(data_dir=data_dir, local_api_token=LOCAL_TOKEN, cloud_auth_token="jwt"),
        embed_fn=_topic_embed,
        allow_com=False,
        llm_reasoning_fn=mock_grading,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sid, _ = _setup_subject_with_slides(client, headers, data_dir)
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "deepseek", "api_key": "sk-test-deepseek-key"},
        )

        # Seed a choice question with a cropped figure stored as a relative path.
        fig_rel = f"subjects/{sid}/figures/q_demo_0.png"
        fig_abs = data_dir / fig_rel
        fig_abs.parent.mkdir(parents=True, exist_ok=True)
        fig_abs.write_bytes(samples["exam_png"].read_bytes())

        q = client.app.state.store.insert_exam_question(
            question_id="q_demo",
            subject_id=sid,
            material_id=None,
            chapter_id=None,
            question_type="choice",
            stem_md="下列平均时间复杂度 O(n log n) 且不稳定的排序算法是（ ）\nA. 归并  B. 快速  C. 插入",
            options=["A", "B", "C"],
            figure_rel_paths=[fig_rel],
            reference_answer_md=None,
        )
        qid = q["question_id"]

        # Online submit: sends cropped figure bytes to Vision + caches reference_answer_md & mastery_level
        sub_resp = client.post(
            f"/local/questions/{qid}/submit",
            headers=headers,
            json={"user_answer": "B"},
        )
        assert sub_resp.status_code == 200
        sub_body = sub_resp.json()
        assert sub_body["is_correct"] is True
        assert sub_body["mastery_level"] == "mastered"
        assert "正确答案：B" in sub_body["reference_answer_md"]
        assert received_images_count == [1]

        # Default GET /questions hides reference_answer_md & last_feedback_md (anti-spoiler)
        q_hidden = client.get(f"/local/subjects/{sid}/questions", headers=headers)
        assert q_hidden.status_code == 200
        item_hidden = q_hidden.json()["questions"][0]
        assert item_hidden["has_cached_answer"] is True
        assert item_hidden["reference_answer_md"] is None
        assert item_hidden["last_feedback_md"] is None
        assert item_hidden["figure_urls"] == [f"/local/files/figure/{qid}/0"]

        # GET /questions?reveal_cached=true reveals cached explanation offline
        q_revealed = client.get(
            f"/local/subjects/{sid}/questions",
            params={"reveal_cached": "true"},
            headers=headers,
        )
        assert q_revealed.status_code == 200
        item_rev = q_revealed.json()["questions"][0]
        assert "正确答案：B" in item_rev["reference_answer_md"]
        assert item_rev["last_feedback_md"] == "回答正确，快速排序不稳定。"

        # Offline local objective grading works without calling LLM
        received_images_count.clear()
        off_wrong = client.post(
            f"/local/questions/{qid}/submit",
            headers=headers,
            json={"user_answer": "A", "offline_local_grade": True},
        )
        assert off_wrong.status_code == 200
        assert off_wrong.json()["is_correct"] is False
        assert off_wrong.json()["mastery_level"] == "wrong"
        assert received_images_count == []

        # wrong_only=true filter returns the missed question
        q_wrong = client.get(
            f"/local/subjects/{sid}/questions",
            params={"wrong_only": "true"},
            headers=headers,
        )
        assert len(q_wrong.json()["questions"]) == 1

def test_blank_quiz_reply_does_not_cache_and_retry_keeps_citation(tmp_path):
    replies = iter(["", '{"knowledge_tags":["标签"]}', '{"reference_answer_md":"测试解析"}'])
    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN),
                     embed_fn=_topic_embed, allow_com=False, llm_reasoning_fn=lambda *_: next(replies))
    headers = {"X-Local-Token":LOCAL_TOKEN, "Origin":"http://localhost:5173"}
    with TestClient(app) as client:
        sid, _ = _setup_subject_with_slides(client,headers,tmp_path)
        app.state.store.insert_exam_question(question_id="q_retry",subject_id=sid,material_id=None,chapter_id=None,
            question_type="choice",stem_md="快速排序",figure_rel_paths=[],reference_answer_md=None)
        path = "/local/questions/q_retry/explain"
        for _ in range(2):
            bad = client.post(path,headers=headers,json={})
            assert bad.status_code == 502 and not app.state.store.get_exam_question("q_retry")["reference_answer_md"]
        good = client.post(path,headers=headers,json={}).json()
        again = client.post(path,headers=headers,json={}).json()
        assert again["sources"] and again["sources"][0]["material_id"]==good["sources"][0]["material_id"]
        rows=client.get(f"/local/subjects/{sid}/questions?reveal_cached=true",headers=headers).json()["questions"]
        assert next(q for q in rows if q["question_id"]=="q_retry")["sources"]==again["sources"]
