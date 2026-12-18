import io
import json
import sqlite3
from contextlib import closing

from pypdf import PdfWriter

from app.core.crypto import SecretBox
from app.db.snapshots import restore, snapshot
from tests.test_folder_markdown import upload
from tests.test_gate2_local_agent import _create_test_client


def test_conversations_are_scoped_versioned_and_recoverable(tmp_path):
    client, root, headers = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid = store.create_subject("算法")["subject_id"]
        path = f"/local/subjects/{sid}/conversations"
        params = dict(reader="u1", source="codex-cli")
        sessions = [dict(id="id", name="算法", messages=[dict(role="user", content="银行家算法")])]
        payload = dict(**params, sessions=sessions, version=0)
        assert client.get(path, params=params).status_code == 401
        assert client.put(path, headers=headers, json=payload).json()["version"] == 1
        assert client.put(path, headers=headers, json=payload).status_code == 409
        assert client.get(path, headers=headers, params=params).json()["sessions"] == sessions
        for override in [dict(reader="u2"), dict(source="api")]:
            assert client.get(path, headers=headers, params={**params, **override}).json()["sessions"] == []
        dest = tmp_path / "restored"
        restore(snapshot(root, store._conn), dest)
        with closing(sqlite3.connect(dest / "local_agent.db")) as db:
            cipher = db.execute("SELECT ciphertext FROM tutor_sessions").fetchone()[0]
            assert "银行家算法" not in cipher
            assert json.loads(SecretBox(dest).decrypt(cipher)) == sessions


def test_offline_import_skips_remote_work(tmp_path, monkeypatch):
    calls = []
    def forbidden(*args, **kwargs):
        calls.append(True)
        raise AssertionError("provider called")
    client, _, headers = _create_test_client(tmp_path, embed_fn=forbidden)
    with client:
        state = client.app.state
        for method in ("ocr_image", "classify_material"):
            monkeypatch.setattr(state.llm_router, method, forbidden)
        monkeypatch.setattr(state.question_splitter, "process_exam_material", forbidden)
        sid = state.store.create_subject("系统")["subject_id"]
        pdf = io.BytesIO()
        writer = PdfWriter()
        writer.add_blank_page(width=300, height=300)
        writer.write(pdf)
        for name, data in [("笔记.md", "死锁".encode()), ("试卷.pdf", pdf.getvalue())]:
            assert upload(client, headers, sid, name, data, local_only="true")["material_ids"]
        assert not calls
        assert client.post(f"/local/subjects/{sid}/materials", headers=headers, data={"local_only":"true"},
                           files={"file": ("archive.zip", b"no")}).status_code == 400


def test_cross_subject_shelves(tmp_path):
    client, _, headers = _create_test_client(tmp_path)
    with client:
        ids = []
        for name in ("数学","物理"):
            sid=client.app.state.store.create_subject(name)["subject_id"]
            ids.extend(upload(client,headers,sid,"test.md",b"note",local_only="true")["material_ids"])
        graph="/local/library/relations"
        pair=dict(reader="a",source=ids[0],target=ids[1])
        assert client.put(graph,headers=headers,json=pair).is_success
        assert len(client.get(graph,headers=headers,params=dict(reader="a")).json()["edges"])==1
        assert not client.get(graph,headers=headers,params=dict(reader="b")).json()["edges"]
        assert client.put(graph,headers=headers,json=dict(pair,remove=True)).is_success
        assert not client.get(graph,headers=headers,params=dict(reader="a")).json()["edges"]
        url="/local/library/organize"
        data=dict(reader="a",material_ids=ids,action="shelf",value="考前")
        assert client.patch(url,headers=headers,json=data).json()["updated"]==2
        assert client.patch(url,headers=headers,json=dict(data,action="tag",material_ids=ids+["missing"])).status_code==404
        for reader, expected in [("a",["考前"]),("b",[])]:
            items=client.get("/local/library/overview",headers=headers,params=dict(reader=reader)).json()["items"]
            assert len(items)==2 and all(m["shelves"]==expected and not m["tags"] for m in items)


def test_recognize_and_relate_without_provider(tmp_path,monkeypatch):
    from app.services import local_ocr
    client, _, headers = _create_test_client(tmp_path)
    with client:
        sid = client.app.state.store.create_subject("操作系统")["subject_id"]
        pdf = io.BytesIO()
        writer = PdfWriter()
        writer.add_blank_page(width=300,height=300)
        writer.write(pdf)
        mid=upload(client,headers,sid,"复习资料.pdf",pdf.getvalue(),local_only="true")["material_ids"][0]
        other=upload(client,headers,sid,"银行家算法.md",b"demo",local_only="true")["material_ids"][0]
        rev=client.app.state.store.get_material(mid)["revision_id"]
        monkeypatch.setattr(local_ocr,"scan_page",lambda *_:"银行家算法避免死锁")
        path=f"/local/materials/{mid}"
        for count in (1,0):
            assert client.post(path+"/local-ocr",headers=headers,json=dict(page=1,revision_id=rev)).json()["added"]==count
        assert client.post(path+"/local-ocr",headers=headers,json=dict(page=2,revision_id=rev)).status_code==400
        result=client.get(path+"/suggestions",headers=headers).json()
        assert "算法" in result["tags"] and other in [i["material_id"] for i in result["related"]]
        assert client.app.state.store.search_chunks_hybrid(sid,"什么是银行家算法？",None)
