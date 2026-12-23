import io
import zipfile

from app.core.errors import AppError
from tests.test_gate2_local_agent import _create_test_client, _poll_task


def upload(client, headers, sid, name, content, **fields):
    result = client.post(f"/local/subjects/{sid}/materials", headers=headers, data=fields,
                         files={"file": (name, content, "application/octet-stream")})
    assert result.status_code == 202
    return _poll_task(client, headers, result.json()["task_id"])


def test_folder_preserves_existing_chapters_and_indexes_markdown(tmp_path):
    def unavailable(_texts):
        raise AppError(503, "UPSTREAM_ERROR", "offline")

    client, root, headers = _create_test_client(tmp_path, embed_fn=unavailable)
    with client:
        sub = client.post("/local/subjects", headers=headers, json={
            "name": "算法", "chapters": [{"title": "第一章 绪论", "order_no": 1}]
        }).json()
        sid = sub["subject_id"]
        store = client.app.state.store
        first = sub["chapters"][0]["chapter_id"]
        content = "\ufeff# 分治\n\n折半查找 $O(\\log n)$\n" + "递归 " * 400
        for path, category in [
            ("复习资料/第01章/期末复习总结.MD", "notes"),
            ("复习资料/第二章 排序/快速排序/习题/题解.markdown", "examples"),
            ("复习资料/第2章/快速排序/笔记/题解.markdown", "notes"),
            ("复习资料/第3章_真题.md", "exam_paper"),
            ("复习资料/第3章_考纲.md", "syllabus"),
        ]:
            name = path.split("/")[-1]
            task = upload(client, headers, sid, name, content.encode(), relative_path=path)
            assert task["status"] == "done", task
            mid = task["material_ids"][0]
            material = store.get_material(mid)
            assert material["category"] == category
            assert material["page_count"] == 1
            preview = client.get(f"/local/files/preview/{mid}", headers=headers)
            assert preview.headers["content-type"].startswith("text/markdown")
            assert preview.content == content.encode()
            assert client.post(f"/local/materials/{mid}/regenerate-preview", headers=headers).status_code == 200
            assert (root / material["raw_rel_path"]).read_bytes() == preview.content
            if name.endswith(".MD"):
                assert material["chapter_id"] == first
                assert store.search_chunks_hybrid(sid, "折半查找", None, chapter_id=first)[0]["material_id"] == mid
        chapters = store.list_chapters(sid)
        assert [c["title"] for c in chapters] == ["第一章 绪论", "第二章 排序", "快速排序", "第3章"]
        assert chapters[2]["parent_id"] == chapters[1]["chapter_id"]
        assert sum(m["chapter_id"] == chapters[2]["chapter_id"] for m in store.list_materials(sid)) == 2
        assert client.post(f"/local/subjects/{sid}/chapters/induce", headers=headers).json()["chapters"] == chapters
        assert not list(root.rglob("*.pdf"))


def test_plain_markdown_zip_and_invalid_inputs(tmp_path):
    client, _, headers = _create_test_client(tmp_path)
    with client:
        sid = client.post("/local/subjects", headers=headers, json={"name": "操作系统"}).json()["subject_id"]
        store = client.app.state.store
        for body in (b"", b"\xff\xfe", b"a\x00b"):
            assert upload(client, headers, sid, "empty.md", body)["status"] == "failed"
        for path in ("../a.md", "/a.md", "C:\\a.md", "notes/b.md"):
            result = client.post(f"/local/subjects/{sid}/materials", headers=headers, data={"relative_path": path},
                                 files={"file": ("a.md", b"abc")})
            assert result.status_code == 400
        assert not store.list_materials(sid)
        assert upload(client, headers, sid, "a.md", b"# Intro")["status"] == "done"
        assert not store.list_chapters(sid)
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as z:
            z.writestr("review.md", "# 第五章 死锁\n\n死锁预防")
        result = upload(client, headers, sid, "docs.zip", archive.getvalue(), relative_path="课程/docs.zip")
        assert result["status"] == "done"
        assert store.list_chapters(sid)[0]["title"] == "第五章 死锁"
        assert store.get_material(result["material_ids"][0])["category"] == "notes"

def test_standalone_zip_offline_keeps_folders_skips_repeats_and_rejects_bad_batches(tmp_path):
    def zip_bytes(entries):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf,"w") as z:
            for name, body in entries:
                z.writestr(name,body)
        return buf.getvalue()
    client,_,headers = _create_test_client(tmp_path)
    with client:
        sid=client.post("/local/subjects",headers=headers,json={"name":"合成导入课"}).json()["subject_id"]
        store=client.app.state.store
        def submit(entries):
            return upload(client,headers,sid,"合集.zip",zip_bytes(entries),local_only="true",import_mode="review")
        files=[("第一章/例题.md","# 合成例题"),("第二章/摘要.md","# 合成摘要")]
        out=submit(files)
        assert out["status"]=="done" and len(out["material_ids"])==2, out
        assert len(store.list_chapters(sid)) >= 2
        assert submit(files)["stage"]=="duplicate"
        for extra, why in [(("第三章/演示.pptx","synthetic"),"离线"), (("第一章/例题.MD","duplicate"),"重名")]:
            bad=submit([*files,extra])
            assert bad["status"]=="failed" and why in bad["error"]["message"], bad
        assert len(store.list_materials(sid))==2

def test_small_zip_extraction_limits_with_normal_documents(tmp_path):
    import pytest
    from app.services.archive_importer import safe_extract_zip
    archive=tmp_path/"fixture.zip"
    with zipfile.ZipFile(archive,"w") as z:
        z.writestr("one.md","hello")
        z.writestr("two.md","world")
    for options in [{"max_files":1},{"max_bytes":6}]:
        with pytest.raises(AppError):
            safe_extract_zip(archive,tmp_path/"staging",**options)
        assert not (tmp_path/"staging").exists()
