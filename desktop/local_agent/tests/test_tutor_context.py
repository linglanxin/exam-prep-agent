import json

from fastapi.testclient import TestClient
from app.core.config import Settings
from app.main import create_app
from tests.test_gate3_tutor_and_quiz import LOCAL_TOKEN, _setup_subject_with_slides, _topic_embed

HEADERS = {"X-Local-Token": LOCAL_TOKEN}


def test_scoped_stream_and_lexical_recovery(tmp_path):
    prompts = []
    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN),
                     embed_fn=_topic_embed, allow_com=False,
                     llm_reasoning_fn=lambda cfg, system, user, images: prompts.append(user) or "依据 [S1] [S9]")
    with TestClient(app, headers=HEADERS) as client:
        sid, mid = _setup_subject_with_slides(client, HEADERS, tmp_path)
        url = f"/local/subjects/{sid}"
        store = app.state.store
        material = store.get_material(mid)
        version = dict(material_id=mid, revision_id=material["revision_id"])
        content = "快速排序" + "甲"*400 + "关键答案"
        store.insert_chunks(subject_id=sid, material_id=mid, chapter_id=None,
                            chunks=[dict(content=content, preview_page_no=15)], embeddings=_topic_embed([content]))
        data = dict(query="快速排序", page=15, materials=[version], selection="这是划选",
                    history=[dict(question="前文问题", answer="之前回答 [S4]")])
        settings = client.get("/local/settings/llm").json()
        assert not settings["accepts_image"] and not settings["supports_web_search"]
        stream = dict(**data, source_id=settings["source_id"], request_id="turn", session_id="session", provider="deepseek", model="deepseek-v4-pro")
        events = [json.loads(line) for line in client.post(url+"/chat/stream", json=stream).text.splitlines()]
        assert [e["type"] for e in events] == ["start","retrieval","delta","result","done"]
        assert all(e["request_id"] == "turn" for e in events)
        result = events[-2]["data"]
        assert "[S9]" not in result["answer_md"] and "关键答案" not in str(result["sources"])
        assert all(x in prompts[0] for x in ("关键答案","这是划选","前文问题"))
        assert "分治思想" not in prompts[0] and "红黑树" not in prompts[0]
        assert client.post(url+"/chat",json=dict(data,materials=[])).status_code == 400
        assert client.post(url+"/chat",json=dict(data,materials=[dict(version,revision_id="old")])).status_code == 400
        assert client.post(url+"/chat",json=dict(data,image_base64="abc")).status_code == 400
        def unavailable(texts):
            raise TimeoutError()
        app.state.embedding_client._embed_fn = unavailable
        packed = client.post(url+"/prompt-pack", json=data).json()
        assert "关键答案" in packed["prompt_text"] and packed["retrieval"] == "lexical"
        assert client.post(url+"/search", json={"query":"快速排序"}).json()["hits"]
        assert client.post(url+"/chat",json=dict(data,query="无关问题")).json()["badge"] == "web_search_unavailable"
        assert len(prompts) == 1
        mismatch = client.post(url+"/chat/stream", json=dict(stream, source_id="changed"))
        assert json.loads(mismatch.text.splitlines()[-1])["type"] == "error"
        client.put("/local/settings/llm", json={"provider":"openai","reasoning_model":"gpt-4.1"})
        assert client.get("/local/settings/llm").json()["accepts_image"]
        assert client.post(url+"/chat",json=dict(data,image_base64="not-a-png")).status_code == 400
        client.patch(url+"/library",json=dict(material_ids=[mid],trashed=True))
        assert client.post(url+"/prompt-pack",json=data).status_code == 400


def test_empty_failed_and_unapproved_search_cannot_verify(tmp_path):
    calls = []
    def search(cfg, query):
        calls.append(query)
        if "超时" in query:
            raise TimeoutError()
        return [{"title":"test", "url":"javascript:alert()", "snippet":"test"}]
    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN), allow_com=False,
                     web_search_fn=search, llm_reasoning_fn=lambda *args: "should not run")
    with TestClient(app, headers=HEADERS) as client:
        sid = app.state.store.create_subject("测试")["subject_id"]
        for text, status in [("不允许","declined"),("超时","failed"),("无来源","empty")]:
            result = client.post(f"/local/subjects/{sid}/chat",json=dict(query=text,allow_web=text!="不允许")).json()
            assert result["web_status"] == status and result["badge"] == "web_search_unavailable"
            assert "should not run" not in result["answer_md"]
        assert len(calls) == 2


def test_local_pack_no_cloud_and_no_credential_reuse(tmp_path):
    attempted = []
    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN),
                     allow_com=False, embed_fn=lambda texts: attempted.append(texts))
    with TestClient(app, headers=HEADERS) as client:
        sid = app.state.store.create_subject("课")["subject_id"]
        response = client.post(f"/local/subjects/{sid}/prompt-pack",
                               json={"query":"测试","local_only":True}, headers={"X-Cloud-Token":"fake"})
        assert response.json()["retrieval"] == "lexical" and not attempted
        url = "/local/settings/llm"
        first = client.put(url,json={"provider":"deepseek","api_key":"unit-test-only"}).json()
        assert first["has_api_key"]
        changed = client.put(url,json={"provider":"deepseek","base_url":"https://example.invalid"}).json()
        assert not changed["has_api_key"] and first["source_id"] != changed["source_id"]
        assert client.put(url,json={"provider":"deepseek","reasoning_model":"unknown"}).status_code == 400


def test_client_context_never_calls_a_provider(tmp_path):
    def forbidden(*args):
        raise AssertionError("unexpected external call")
    app = create_app(settings=Settings(data_dir=tmp_path,local_api_token=LOCAL_TOKEN),allow_com=False,
                     embed_fn=forbidden,llm_reasoning_fn=forbidden,web_search_fn=forbidden)
    with TestClient(app, headers=HEADERS) as client:
        sid, mid = _setup_subject_with_slides(client, HEADERS, tmp_path)
        url = f"/local/subjects/{sid}/client-context"
        version = app.state.store.get_material(mid)["revision_id"]
        req = dict(materials=[dict(material_id=mid,revision_id=version)],page=14,query="未知概念")
        miss = client.post(url,json=req).json()
        assert not miss["prompt"] and miss["badge"] == "web_search_unavailable"
        res = client.post(url,json=dict(req,mode="solve_problem")).json()
        assert "快速排序" in res["prompt"] and "红黑树" not in res["prompt"]
        assert res["sources"][0]["revision_id"] == version and res["badge"] == "model_derived"
        assert "_evidence" not in str(res)
        assert client.post(url,json=dict(req,materials=[])).status_code == 400
