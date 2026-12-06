import json
from pathlib import Path
from typing import Any

import httpx
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app

LOCAL_TOKEN = "bili-test-local-token-32-bytes"


def test_bilibili_overview_returns_three_sections_and_merges_question_tags(tmp_path: Path) -> None:
    app = create_app(
        settings=Settings(data_dir=tmp_path / "data", local_api_token=LOCAL_TOKEN),
        allow_com=False,
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sub = client.post(
            "/local/subjects",
            headers=headers,
            json={
                "name": "高等数学（上）",
                "chapters": [{"title": "第一章 函数与极限", "order_no": 1}],
            },
        ).json()
        sid = sub["subject_id"]

        client.app.state.store.insert_exam_question(
            question_id="q_math_1",
            subject_id=sid,
            material_id=None,
            chapter_id=None,
            question_type="choice",
            stem_md="已知极限...",
            options=["A", "B"],
            tags=["高等数学（上）", "等价无穷小替换"],
        )

        resp = client.get(f"/local/subjects/{sid}/videos/overview", headers=headers)
        assert resp.status_code == 200
        body = resp.json()
        assert body["matched_profile_key"] == "advanced_math"
        up_names = [u["name"] for u in body["recommended_ups"]]
        assert "宋浩老师官方" in up_names
        assert "猴博士" in up_names
        assert "蜂考" in up_names

        assert len(body["sections"]["full_course"]["presets"]) >= 2
        assert len(body["sections"]["exam_sprint"]["presets"]) >= 2
        micro_topics = [t["topic"] for t in body["sections"]["micro_topics"]["topics"]]
        assert "等价无穷小替换" in micro_topics
        assert "第一章 函数与极限" in micro_topics
        assert "无穷小量的比较" in micro_topics

        # Generic subject profile fallback still builds 3 complete sections
        sub_gen = client.post("/local/subjects", headers=headers, json={"name": "量子化学"}).json()
        gen_resp = client.get(f"/local/subjects/{sub_gen['subject_id']}/videos/overview", headers=headers)
        assert gen_resp.status_code == 200
        gen_body = gen_resp.json()
        assert gen_body["matched_profile_key"] == "generic"
        assert len(gen_body["sections"]["full_course"]["presets"]) >= 1
        assert len(gen_body["sections"]["exam_sprint"]["presets"]) >= 1


def test_bilibili_plan_b_live_filters_paid_ranks_with_llm_and_caches(tmp_path: Path) -> None:
    http_calls: list[str] = []
    llm_calls: list[str] = []

    def bili_handler(request: httpx.Request) -> httpx.Response:
        http_calls.append(request.url.path)
        if "finger/spi" in request.url.path:
            return httpx.Response(200, json={"code": 0, "data": {"b_3": "mock-buvid3"}})
        return httpx.Response(
            200,
            json={
                "code": 0,
                "data": {
                    "result": [
                        {
                            "bvid": "BV1paid00001",
                            "title": "高等数学付费专栏试看课",
                            "arcurl": "https://www.bilibili.com/cheese/play/ss123",
                            "author": "收费机构",
                            "duration": "10:00",
                            "play": 999999,
                            "is_pay": 1,
                        },
                        {
                            "bvid": "BV1songhao01",
                            "title": "<em class=\"keyword\">无穷小量的比较</em> 宋浩高数精讲",
                            "arcurl": "http://www.bilibili.com/video/BV1songhao01",
                            "author": "宋浩老师官方",
                            "duration": "32:15",
                            "play": 580000,
                            "description": "系统讲解无穷小阶的比较与等价代换",
                        },
                        {
                            "bvid": "BV1houboshi2",
                            "title": "猴博士高数极限与无穷小不挂科",
                            "arcurl": "http://www.bilibili.com/video/BV1houboshi2",
                            "author": "猴博士",
                            "duration": "18:40",
                            "play": 420000,
                            "description": "考前速成套路",
                        },
                    ]
                },
            },
        )

    def mock_fast_llm(_cfg: Any, _sys: str, usr: str, _imgs: Any) -> str:
        llm_calls.append(usr)
        # Include one hallucinated BVID (BV1fake99999) which MUST be stripped cleanly
        return json.dumps(
            {
                "picks": [
                    {"bvid": "BV1fake99999", "reason": "幻觉条目必须被过滤"},
                    {"bvid": "BV1songhao01", "reason": "宋浩老师系统精讲，适合打牢概念"},
                    {"bvid": "BV1houboshi2", "reason": "猴博士考前套路速通"},
                ]
            },
            ensure_ascii=False,
        )

    app = create_app(
        settings=Settings(data_dir=tmp_path / "data", local_api_token=LOCAL_TOKEN),
        allow_com=False,
        llm_completion_fn=mock_fast_llm,
        bilibili_transport=httpx.MockTransport(bili_handler),
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "高等数学"}).json()
        sid = sub["subject_id"]
        client.put(
            "/local/settings/llm",
            headers=headers,
            json={"provider": "deepseek", "api_key": "sk-test-deepseek-key"},
        )

        # First call -> executes Plan B live search + DeepSeek filter, ignores paid & hallucinated entries
        r1 = client.post(
            f"/local/subjects/{sid}/videos/search",
            headers=headers,
            json={"section": "micro_topic", "topic": "无穷小量的比较"},
        )
        assert r1.status_code == 200
        b1 = r1.json()
        assert b1["mode"] == "plan_b_live"
        assert b1["cached"] is False
        bvids = [v["bvid"] for v in b1["videos"]]
        assert bvids == ["BV1songhao01", "BV1houboshi2"]
        assert b1["videos"][0]["title"] == "无穷小量的比较 宋浩高数精讲"
        assert b1["videos"][0]["url"] == "https://www.bilibili.com/video/BV1songhao01"
        assert len(llm_calls) == 1

        # Second identical call -> hits SQLite cache with 0 extra HTTP / LLM requests
        prev_http_count = len(http_calls)
        r2 = client.post(
            f"/local/subjects/{sid}/videos/search",
            headers=headers,
            json={"section": "micro_topic", "topic": "无穷小量的比较"},
        )
        assert r2.status_code == 200
        b2 = r2.json()
        assert b2["mode"] == "plan_b_live"
        assert b2["cached"] is True
        assert [v["bvid"] for v in b2["videos"]] == ["BV1songhao01", "BV1houboshi2"]
        assert len(http_calls) == prev_http_count
        assert len(llm_calls) == 1


def test_bilibili_rate_limit_412_falls_back_to_plan_a(tmp_path: Path) -> None:
    def blocked_handler(request: httpx.Request) -> httpx.Response:
        if "finger/spi" in request.url.path:
            return httpx.Response(200, json={"code": 0, "data": {"b_3": "x"}})
        return httpx.Response(412, text="Precondition Failed")

    app = create_app(
        settings=Settings(data_dir=tmp_path / "data", local_api_token=LOCAL_TOKEN),
        allow_com=False,
        bilibili_transport=httpx.MockTransport(blocked_handler),
    )
    headers = {"X-Local-Token": LOCAL_TOKEN, "Origin": "http://localhost:5173"}

    with TestClient(app) as client:
        sub = client.post("/local/subjects", headers=headers, json={"name": "C语言"}).json()
        sid = sub["subject_id"]

        r = client.post(
            f"/local/subjects/{sid}/videos/search",
            headers=headers,
            json={"section": "exam_sprint"},
        )
        assert r.status_code == 200
        body = r.json()
        assert body["mode"] == "plan_a_fallback"
        assert "412" in (body["fallback_reason"] or "")
        assert body["search_url"].startswith("https://search.bilibili.com/video?")
        assert len(body["videos"]) >= 2
        assert all(v["is_search_link"] is True and v["is_free"] is True for v in body["videos"])
        assert all(v["url"].startswith("https://search.bilibili.com/video?") for v in body["videos"])
