from concurrent.futures import ThreadPoolExecutor

from tests.test_gate2_local_agent import _create_test_client, _poll_task, _deterministic_embed


def test_import_review(tmp_path):
    calls = []
    def embed(texts):
        calls.append(texts)
        return _deterministic_embed(texts)
    client, _, headers = _create_test_client(tmp_path, embed_fn=embed)
    with client:
        store = client.app.state.store
        sid = store.create_subject("算法")["subject_id"]
        def put(folder="第一章", content="排序", mode="review"):
            r = client.post(f"/local/subjects/{sid}/materials", headers=headers,
                            files={"file": ("笔记.md", content.encode())},
                            data={"relative_path": f"算法/{folder}/笔记.md", "import_mode": mode})
            return _poll_task(client, headers, r.json()["task_id"])
        with ThreadPoolExecutor(2) as pool:
            pair = list(pool.map(put, ["第一章"] * 2))
        assert sorted(t["stage"] for t in pair) == ["completed", "duplicate"]
        assert pair[0]["material_ids"] == pair[1]["material_ids"]
        assert put(content="堆排序")["stage"] == "changed"
        assert put(folder="第二章")["stage"] == "matching_content"
        assert len(calls) == 1
        assert put(folder="第二章", mode="copy")["stage"] == "completed"
        assert len(calls) == 2
        mid = pair[0]["material_ids"][0]
        old = store.get_material(mid)
        store.insert_exam_question(question_id="old", subject_id=sid, material_id=mid,
                                   chapter_id=old["chapter_id"], question_type="choice", stem_md="old")
        old_key = {"reader": "student", "revision_id": old["revision_id"]}
        anchor = f"/local/materials/{mid}/annotations"
        assert client.post(anchor, headers=headers, json=dict(old_key, page=1, rects=[[0,0,.3,.25]],
                                                             note="旧版批注")).is_success
        def revise():
            r = client.post(f"/local/subjects/{sid}/materials", headers=headers,
                            files={"file": ("笔记.md", "新算法".encode())},
                            data={"relative_path": "算法/第一章/笔记.md", "import_mode": "revision",
                                  "replace_id": mid, "expected_revision": old["revision_id"]})
            return _poll_task(client, headers, r.json()["task_id"])
        assert revise()["material_ids"] == [mid]
        assert revise()["status"] == "failed"
        assert store.get_material(mid)["revision_id"] != old["revision_id"]
        assert store.search_chunks_hybrid(sid, "新算法", None)[0]["material_id"] == mid
        archived, = store.list_materials(sid, True)
        assert archived["revision_id"] == old["revision_id"]
        assert not store.get_exam_question("old")
        archived_id = archived["material_id"]
        assert store._conn.execute("SELECT source FROM library_items WHERE material_id=?", (archived_id,)).fetchone()[0] is None
        # Simulate an archive created by v1.0.8.
        with store._conn as db:
            db.execute("UPDATE library_items SET source=? WHERE material_id=?", ("算法/第一章/笔记.md",archived_id))
        assert client.patch(f"/local/subjects/{sid}/library", headers=headers,
                            json={"material_ids": [archived["material_id"]], "trashed": False}).is_success
        manifest = client.get(f"/local/subjects/{sid}/sources",headers=headers).json()["sources"]
        assert [x["material_id"] for x in manifest if x["source"]=="算法/第一章/笔记.md"] == [mid]
        assert store.get_exam_question("old")["material_id"] == archived["material_id"]
        assert client.get(anchor, headers=headers, params=old_key).status_code == 400
        new_key = old_key | {"revision_id":store.get_material(mid)["revision_id"]}
        assert not client.get(anchor, headers=headers, params=new_key).json()["annotations"]
        restored = f"/local/materials/{archived['material_id']}/annotations"
        marks = client.get(restored, headers=headers, params=old_key).json()["annotations"]
        assert marks[0]["note"] == "旧版批注"
        assert client.patch(f"/local/subjects/{sid}/library", headers=headers,
                            json={"material_ids": [archived["material_id"]], "trashed": True}).is_success
        assert client.patch(f"/local/subjects/{sid}/semester", headers=headers,
                            json={"semester": "大三上"}).is_success
        assert store.list_subjects()[0]["semester"] == "大三上"
        assert {m["folder"] for m in store.list_materials(sid)} == {"算法/第一章", "算法/第二章"}
        assert len({m["revision_id"] for m in store.list_materials(sid)}) == 2


def test_library_scope_search_trash(tmp_path):
    c, _, h = _create_test_client(tmp_path)
    with c:
        store = c.app.state.store
        sid, other = [store.create_subject(name)["subject_id"] for name in ("操作系统", "网络")]
        def upload(course):
            r = c.post(f"/local/subjects/{course}/materials", headers=h,
                       files={"file": ("笔记.md", "死锁有四个必要条件。".encode())})
            return _poll_task(c, h, r.json()["task_id"])["material_ids"][0]
        mid, foreign = upload(sid), upload(other)
        store.insert_exam_question(question_id="q", subject_id=sid, material_id=mid,
                                   chapter_id=None, question_type="choice", stem_md="选择")
        def patch(ids, **changes):
            return c.patch(f"/local/subjects/{sid}/library", headers=h,
                           json={"material_ids": ids, **changes})
        assert patch([mid, foreign], favorite=True).status_code == 404
        assert not store.get_material(mid)["favorite"]
        assert patch([mid], folder="../xx").status_code == 400
        assert patch([mid], folder="重点/第三章", display_name="考点", tags=["复习"], favorite=True).is_success
        def find(q):
            return c.get("/local/library/search", headers=h, params={"q": q, "subject_id": sid}).json()["hits"]
        for query in ["死锁的必要条件是什么？", "复习", "考点", "笔记"]:
            assert find(query)[0]["material_id"] == mid
        assert patch([mid], trashed=True).is_success
        assert not find("死锁") and not store.list_materials(sid)
        assert not store.search_chunks_hybrid(sid, "死锁", None)
        assert not store.list_exam_questions(sid) and not store.get_exam_question("q")
        assert c.get("/local/files/preview/" + mid, headers=h).status_code == 404
        assert store.list_materials(sid, True)[0]["folder"] == "重点/第三章"
        assert patch([mid], trashed=False).is_success
        assert store.get_exam_question("q") and store.get_material(mid)["favorite"]
        assert store.search_chunks_hybrid(sid, "死锁", None)
        assert patch([mid], trashed=True).is_success
        assert c.delete("/local/materials/" + mid, headers=h).is_success
        assert not store.list_materials(sid, True)
        assert store.get_material(foreign)
