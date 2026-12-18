import sys

import pytest

from tests.test_folder_markdown import upload
from tests.test_gate2_local_agent import _create_test_client


def test_failed_chunk_batch_rolls_back_before_note_write(tmp_path):
    client, _, headers = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid = store.create_subject("课程")["subject_id"]
        mid = upload(client, headers, sid, "原件.md", b"ok", local_only="true")["material_ids"][0]
        with pytest.raises(KeyError):
            store.insert_chunks(subject_id=sid, material_id=mid, chapter_id=None, embeddings=None,
                                chunks=[dict(preview_page_no=1, content="partial"), {}])
        assert not store._conn.in_transaction
        for table in ("knowledge_chunks", "knowledge_chunks_fts"):
            assert not store._conn.execute(f"SELECT 1 FROM {table} WHERE content='partial'").fetchone()
        res = client.post(f"/local/subjects/{sid}/notes", headers=headers,
                          json=dict(title="测试", body="正文", links=[], headings=[]))
        assert res.is_success, res.text


def test_missing_jieba_keeps_search_pack_and_suggestions(tmp_path, monkeypatch):
    monkeypatch.setitem(sys.modules, "jieba", None)
    monkeypatch.setitem(sys.modules, "jieba.analyse", None)
    client, _, headers = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid = store.create_subject("课")["subject_id"]
        mid = upload(client, headers, sid, "算法.md", "银行家算法".encode(), local_only="true")["material_ids"][0]
        assert store.search_chunks_hybrid(sid, "银行家算法", None)
        pack = client.post(f"/local/subjects/{sid}/prompt-pack", headers=headers,
                           json=dict(query="银行家算法", mode="concept", local_only=True))
        assert pack.json()["sources"]
        res = client.get(f"/local/materials/{mid}/suggestions", headers=headers)
        assert res.json()["tags"] == []


def test_packaging_rejects_stale_mcp(tmp_path, monkeypatch):
    import build_sidecar as build

    dist = tmp_path / "dist"
    dist.mkdir()
    mcp = dist / "study_mcp.exe"
    mcp.write_bytes(b"old")
    monkeypatch.setattr(build, "ROOT", tmp_path)
    monkeypatch.setattr(build, "BUILD_DIR", tmp_path / "build")
    monkeypatch.setattr(build, "DIST_OUT", dist / "local_agent")
    monkeypatch.setattr(build, "ensure_venv", lambda: sys.executable)
    commands = []
    monkeypatch.setattr(build, "run", commands.append)
    with pytest.raises(FileNotFoundError, match="MCP"):
        build.build()
    assert not mcp.exists()
    assert {"jieba", "jieba.analyse"} <= set(commands[0])
