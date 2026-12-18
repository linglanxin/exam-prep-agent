import asyncio
import json
import threading
from contextlib import nullcontext

import httpx
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app.core.config import Settings
from app.core.errors import AppError
from app.main import create_app
from app.services import local_ocr, parser_classifier, reference_search
from tests.test_folder_markdown import upload
from tests.test_gate2_local_agent import _create_test_client
from tests.test_tutor_context import HEADERS, LOCAL_TOKEN
from study_mcp import dispatch


def test_markdown_boundaries_revision_and_changed_file(tmp_path):
    client, _, headers = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid = store.create_subject("资料")["subject_id"]
        body = "前"*799 + "\n## 标题\n" + "中"*900 + "\n## 结尾\n"
        imported = upload(client,headers,sid,"原件.md",body.encode(),local_only="true")["material_ids"][0]
        notes = f"/local/subjects/{sid}/notes"
        payload = dict(title="笔记",body=body,links=[],headings=[])
        created = client.post(notes,headers=headers,json=payload).json()
        mid = created["material_id"]
        rev = created["revision_id"]
        path = f"/local/materials/{mid}/annotations"
        assert client.post(path, headers=headers,json=dict(reader="u",revision_id=rev,page=1,
            rects=[[0,0,.2,.2]],note="保留")).is_success
        new = client.put(notes+"/"+mid,headers=headers,json=dict(payload,expected_revision=rev)).json()
        assert client.get(path,headers=headers,params=dict(reader="u",revision_id=new["revision_id"])).json()["annotations"][0]["note"]=="保留"

        def call(key,tool,**kwargs):
            revision = store.get_material(key)["revision_id"]
            return client.post("/local/external/read",headers=headers,json=dict(subject_id=sid,
                versions={key:revision},tool=tool,arguments=dict(material_id=key,revision_id=revision,**kwargs)))
        for key in [mid, imported]:
            assert call(key,"read_page",page=1).json()["text"] == body
            assert call(key,"read_section",heading="标题").json()["text"] == "## 标题\n"+"中"*900+"\n"
        store.resolve_safe_rel_path(store.get_material(imported)["raw_rel_path"]).write_bytes(b"changed")
        assert call(imported,"read_page",page=1).status_code == 403


def test_mcp_null_and_required_parameters():
    assert dispatch("ping",None,None)=={}
    assert not dispatch("tools/call",dict(name="list_subjects",arguments=None),
                        lambda name,args:dict(ok=True,data=[]))["isError"]
    with pytest.raises(ValueError):
        dispatch("tools/call",dict(name="read_page",arguments=None),None)


def test_reference_keywords():
    for question,title in [("What is a binary search tree?", "Binary search tree"),
                           ("请详细解释银行家算法如何通过资源分配安全检查避免进程死锁以及具体实现步骤和优缺点", "银行家算法")]:
        def answer(request):
            assert len(request.url.params["srsearch"].split())<=5
            return httpx.Response(200,json={"query":{"search":[
                {"title":title,"snippet":title+" 资源分配安全检查用于避免死锁，介绍进程资源申请的详细步骤。"}]}})
        assert reference_search.wikipedia(None,question,transport=httpx.MockTransport(answer))


def test_explicit_settings_and_web_status(tmp_path,monkeypatch):
    results = []
    def search(cfg,query):
        if query=="unavailable":
            raise httpx.ConnectTimeout("timeout")
        if query=="failed":
            raise ValueError("bad response")
        if query=="empty":
            return []
        return [dict(title="test",url="https://example.org/article",snippet="snippet")]
    monkeypatch.setattr(reference_search,"wikipedia",search)
    app=create_app(settings=Settings(data_dir=tmp_path,local_api_token=LOCAL_TOKEN),
                   allow_com=False,llm_reasoning_fn=lambda *args:results.append(1) or "ok")
    with TestClient(app,headers=HEADERS) as client:
        sid=app.state.store.create_subject("课")["subject_id"]
        for status in ["unavailable","failed","empty","verified"]:
            data=client.post(f"/local/subjects/{sid}/chat",json=dict(query=status,allow_web=True)).json()
            assert data["web_status"]==status
            assert bool(data["web_sources"])==(status=="verified")
            if status=="unavailable":
                assert "无法访问中文维基百科" in data["answer_md"]
        assert results==[1]


def test_sse_stop_requires_explicit_completion(tmp_path,monkeypatch):
    app=create_app(settings=Settings(data_dir=tmp_path,local_api_token=LOCAL_TOKEN),allow_com=False)
    with TestClient(app):
        router=app.state.llm_router
        cfg=router.load_runtime_config()
        cfg.api_key="fixture"
        for finish in ["stop",None,"length"]:
            event={"choices":[{"delta":{"content":"正文"},"finish_reason":finish}]}
            data="data: \n\ndata: "+json.dumps(event)+"\n"
            monkeypatch.setattr(httpx,"stream",lambda *a,**kw:nullcontext(httpx.Response(
                200,text=data,request=httpx.Request("POST","https://example.org"))))
            def stream():
                return router.stream_reasoning(cfg,"system","user",None,lambda _:None,threading.Event())
            if finish=="stop":
                assert stream()=="正文"
            else:
                with pytest.raises(AppError):
                    stream()


def test_ocr_reuses_pdf_and_loop(tmp_path,monkeypatch):
    import pypdfium2 as pdfium
    pdf=tmp_path/"scan.pdf"
    writer=PdfWriter()
    for _ in range(3):
        writer.add_blank_page(width=120,height=160)
    writer.write(pdf)
    loops=[]
    opens=[]
    original=pdfium.PdfDocument
    def count(*args):
        opens.append(1)
        return original(*args)
    async def recognize(image):
        loops.append(asyncio.get_running_loop())
        assert not local_ocr._lock.locked()
        return "扫描"
    monkeypatch.setattr(pdfium,"PdfDocument",count)
    monkeypatch.setattr(local_ocr,"_read",recognize)
    pages=parser_classifier._extract_pdf_pages_text(pdf,None)
    assert [p["text"] for p in pages]==["扫描"]*3
    assert len(opens)==len(set(loops))==1


def test_reference_comparisons_reject_generic_hits_and_rank_specific_titles():
    def search(query, rows):
        def reply(request):
            return httpx.Response(200, json={"query":{"search":[
                {"title":title,"snippet":snippet} for title,snippet in rows]}})
        return [r["title"].split(" · ")[0] for r in reference_search.wikipedia(
            None, query, transport=httpx.MockTransport(reply))]

    assert search("在操作系统中详细对比一下进程和线程的概念与区别", [
        ("操作系统","操作系统的概念与特点，可从多个角度对比其区别。"),
        ("进程","进程与线程的区别，资源分配与调度的单位不同。"),
        ("线程","操作系统中线程与进程的调度方式以及资源分配。")
    ]) == ["线程","进程"]
    assert search("请对比红黑树和AVL树的区别", [
        ("红黑树","红黑树是一种能够保持平衡的二叉搜索树。"),
        ("AVL树","AVL树是一种高度平衡的二叉搜索树。")
    ]) == ["红黑树","AVL树"]


def test_markdown_io_unlocked_and_revalidated(tmp_path, monkeypatch):
    from app.api import external
    client, _, headers = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid = store.create_subject("资料")["subject_id"]
        mid = upload(client, headers, sid, "原件.md", ("示例"*30000).encode(), local_only="true")["material_ids"][0]
        rev = store.get_material(mid)["revision_id"]
        def read():
            return client.post("/local/external/read",headers=headers,json=dict(subject_id=sid,
                versions={mid:rev},tool="read_page",arguments=dict(material_id=mid,revision_id=rev,page=1)))
        result = read().json()
        assert result["truncated"] and result["text"] == "示例"*2000
        original = external.markdown_text
        def revoke(*args):
            assert not store._lock._is_owned()
            text = original(*args)
            with store._lock, store._conn as db:
                db.execute("UPDATE library_items SET trashed=1 WHERE material_id=?", (mid,))
            return text
        monkeypatch.setattr(external, "markdown_text", revoke)
        assert read().status_code == 403
