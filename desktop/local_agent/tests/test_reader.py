from tests.test_gate2_local_agent import _create_test_client, _poll_task


def test_reader_persistence_and_visibility(tmp_path):
    c, _, h = _create_test_client(tmp_path)
    with c:
        store = c.app.state.store
        sid = store.create_subject("操作系统")["subject_id"]
        course = f"/local/subjects/{sid}"
        r = c.post(course+"/materials", headers=h, files={"file": ("demo.md", b"sample")})
        mid = _poll_task(c, h, r.json()["task_id"])["material_ids"][0]
        rev = store.get_material(mid)["revision_id"]
        key = {"reader": "student", "revision_id": rev}
        url = f"/local/materials/{mid}"
        a = url + "/annotations"
        note = dict(key, page=1, rects=[[0.1, 0.3, 0.8, 0.4]], quote="sample", note="复习")
        assert c.post(a, json=note).status_code == 401
        for bad in ({"page": 2}, {"rects": [[0.8, 0, 0.5, 0.4]]}, {"revision_id": "stale"}):
            assert c.post(a, headers=h, json=note | bad).status_code == 400
        saved = c.post(a, headers=h, json=note).json()
        assert saved["note"] == "复习"
        for data in ({"bookmarks": [1, 1]}, {"zoom": 1.3}, {"page": 1}):
            assert c.put(url+"/reading", headers=h, json=key | data).is_success
    c, _, h = _create_test_client(tmp_path)
    with c:
        row, = c.get(course+"/reading?reader=student", headers=h).json()["states"]
        assert row["zoom"] == 1.3 and row["bookmarks"] == [1]
        assert c.get(a, headers=h, params=key).json()["annotations"] == [saved]
        other = key | {"reader": "second"}
        assert not c.get(a, headers=h, params=other).json()["annotations"]
        mark = a+"/"+saved["id"]
        assert c.patch(mark, headers=h, json=dict(other, note="改")).status_code == 404
        assert c.patch(mark, headers=h, json=dict(key, color="blue")).status_code == 422
        changed = c.patch(mark, headers=h, json=dict(key, color="mint", note="重点")).json()
        assert changed == {**saved, "color":"mint", "note":"重点"}
        assert c.get(a, headers=h, params=key).json()["annotations"] == [changed]
        assert c.delete(mark, headers=h, params=other).status_code == 404
        for trash, code in [(True, 404), (False, 200)]:
            c.patch(course+"/library", headers=h, json={"material_ids": [mid], "trashed": trash})
            assert c.get(a, headers=h, params=key).status_code == code
        assert c.delete(a+"/"+saved["id"], headers=h, params=key).is_success
        c.post(a, headers=h, json=note)
        assert c.delete(url, headers=h).is_success
        for table in ("annotations", "reading_states"):
            assert not c.app.state.store._conn.execute(f"SELECT 1 FROM {table}").fetchone()
