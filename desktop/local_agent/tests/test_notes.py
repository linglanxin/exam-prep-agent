from tests.test_gate2_local_agent import _create_test_client, _poll_task


def test_note_conflicts_index_and_visibility(tmp_path):
    client, _, h = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid, other = [store.create_subject(s)["subject_id"] for s in ["网络", "高数"]]
        course = f"/local/subjects/{sid}"
        url = course + "/notes"
        res = client.post(course+"/materials", headers=h, files={"file": ("课件.md", b"original")})
        mid = _poll_task(client,h,res.json()["task_id"])["material_ids"][0]
        data = dict(title="我的笔记", body="[[课件]] 第一版", links=[dict(offset=0,label="课件",target=mid)])
        assert client.post(url,json=data).status_code == 401
        assert client.post(f"/local/subjects/{other}/notes",headers=h,json=data).status_code == 400
        assert not store.list_materials(other)
        old = store.get_material(mid)
        assert client.put(url+"/"+mid,headers=h,json=dict(data,expected_revision=old["revision_id"])).status_code == 400
        assert client.get("/local/files/preview/"+mid,headers=h).content == b"original"
        note = client.post(url,headers=h,json=data).json()
        nid = note["material_id"]
        def graph():
            return client.get(url,headers=h).json()["notes"]
        assert graph()[0]["links"][0]["target"] == mid
        payload = dict(data,expected_revision=note["revision_id"], body="[[课件]] 第二版")
        changed = client.put(url+"/"+nid, headers=h,json=payload).json()
        assert changed["material_id"] == nid and changed["revision_id"] != note["revision_id"]
        assert client.put(url+"/"+nid,headers=h,json=payload).status_code == 409
        assert not store.search_chunks_hybrid(sid,"第一版",None)
        assert store.search_chunks_hybrid(sid,"第二版",None)
        for trashed in (True,False):
            client.patch(course+"/library",headers=h,json=dict(material_ids=[mid],trashed=trashed))
            assert graph()[0]["links"][0]["target"] == mid
        store.resolve_safe_rel_path(changed["raw_rel_path"]).write_bytes(b"external")
        payload["expected_revision"] = changed["revision_id"]
        assert client.put(url+"/"+nid,headers=h,json=payload).status_code == 409
        assert client.get("/local/files/preview/"+nid,headers=h).content == b"external"
        assert client.delete("/local/materials/"+nid,headers=h).is_success
        assert not graph()
