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
        assert settings["accepts_image"] and not settings["supports_web_search"]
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


def test_local_chinese_excerpt_followup_and_search_pages(tmp_path):
    def forbidden(*args):
        raise AssertionError("unexpected external call")

    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN), allow_com=False,
                     embed_fn=forbidden, llm_reasoning_fn=forbidden, web_search_fn=forbidden)
    with TestClient(app, headers=HEADERS) as client:
        sid, mid = _setup_subject_with_slides(client, HEADERS, tmp_path)
        store = app.state.store
        text = "银行家算法，是一种避免死锁的算法。"
        chunks = [dict(content="无关内容", preview_page_no=15) for _ in range(8)]
        chunks.append(dict(content=text, preview_page_no=15))
        chunks.extend(dict(content="全库检索", preview_page_no=n) for n in range(1, 85))
        store.insert_chunks(subject_id=sid, material_id=mid, chapter_id=None, chunks=chunks, embeddings=None)
        scope = dict(page=15, materials=[dict(material_id=mid, revision_id=store.get_material(mid)["revision_id"])])
        def ask(query, **kwargs):
            return client.post(f"/local/subjects/{sid}/client-context",
                               json={**scope, "query": query, **kwargs}).json()
        for query in ["什么是银行家算法？", "银行家算法", "避免死锁", text]:
            assert ask(query)["badge"] == "local_slides"
        result = ask("解释一下这段话", selection="银行家 算法，是一种避免死锁的算法。")
        assert result["prompt"] and result["sources"][0]["snippet"] == text
        assert not ask("解释一下这段话", selection="不存在的原文")["prompt"]
        assert not ask("解释一下这段话", selection=text, page=14)["prompt"]
        assert not ask("什么是量子纠缠？", selection=text)["prompt"]
        history = [dict(question="什么是银行家算法？", answer="旧答案")]
        assert ask("那第二步呢？", history=history)["prompt"]
        assert not ask("那第二步呢？", history=history, page=14)["prompt"]
        url = "/local/library/search"
        params = dict(q="全库检索", subject_id=sid, pages=True)
        first = client.get(url, params=params).json()
        second = client.get(url, params={**params, "offset":80}).json()
        assert first["total"] == 84 and len(first["hits"]) == 80
        assert [h["preview_page_no"] for h in second["hits"]] == [81,82,83,84]
        assert client.get(url, params={**params, "pages":False}).json()["total"] == 1


def test_image_stream_requires_explicit_flash_and_drops_metadata(tmp_path):
    import base64
    import io
    from PIL import Image
    calls = []
    def answer(cfg, system, question, images):
        calls.append((cfg.reasoning_model, images))
        return "完成"
    app = create_app(settings=Settings(data_dir=tmp_path, local_api_token=LOCAL_TOKEN),
                     allow_com=False, llm_reasoning_fn=answer)
    with TestClient(app, headers=HEADERS) as client:
        sid = app.state.store.create_subject("测试")["subject_id"]
        settings = client.get("/local/settings/llm").json()
        path = f"/local/subjects/{sid}/chat/stream"
        for kind in ("jpeg","png"):
            image=io.BytesIO()
            Image.new("RGB",(32,24)).save(image,format=kind)
            payload=dict(query="求解",mode="solve_problem",session_id="id",request_id=kind,
                         source_id=settings["source_id"],provider="deepseek",model="deepseek-flash",
                         image_base64="data:image/"+kind+";base64,"+base64.b64encode(image.getvalue()).decode())
            assert '"type": "done"' in client.post(path,json=payload).text
            assert calls[-1][0]=="deepseek-flash" and Image.open(io.BytesIO(calls[-1][1][0])).format=="PNG"
            assert '"type": "error"' in client.post(path,json=dict(payload,model="deepseek-v4-pro")).text
        assert len(calls)==2


def test_reference_search_prefers_exact_title_and_ignores_html():
    from app.services.reference_search import wikipedia
    import httpx
    def handle(request):
        assert request.url.host=="zh.wikipedia.org" and "authorization" not in request.headers
        return httpx.Response(200,json={"query":{"search":[
            {"title":"银行家算法","snippet":"<b>银行家算法</b>用于资源分配，有助于避免死锁。"},
            {"title":"无关页面","snippet":"这里并不讨论银行家算法的实际实现与应用。"}]}})
    hits=wikipedia(None,"什么是银行家算法？",transport=httpx.MockTransport(handle))
    assert len(hits)==1 and "<b>" not in hits[0]["snippet"]
