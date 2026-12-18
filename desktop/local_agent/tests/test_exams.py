import sqlite3

from app.db.local_store import LocalStore
from app.db.snapshots import restore
from tests.test_gate2_local_agent import _create_test_client


def test_upgrade_v7_and_restore(tmp_path):
    root = tmp_path / "v7"
    store = LocalStore(root)
    sid = store.create_subject("合成课程")["subject_id"]
    with store._conn as db:
        db.execute("DROP TABLE exam_schedules")
        db.execute("DELETE FROM schema_migrations WHERE version=8")
    store.close()
    store = LocalStore(root)
    assert store.get_subject(sid)
    assert store._conn.execute("SELECT max(version) FROM schema_migrations").fetchone()[0] == 8
    store.close()
    snapshot, = (root/"rollback").iterdir()
    restore(snapshot, tmp_path/"restored")
    with sqlite3.connect(tmp_path/"restored/local_agent.db") as db:
        assert db.execute("SELECT max(version) FROM schema_migrations").fetchone()[0] == 7
        assert db.execute("SELECT subject_id FROM subjects").fetchone()[0] == sid


def test_offline_exams_are_scoped_and_atomic(tmp_path):
    client, _, headers = _create_test_client(tmp_path)
    with client:
        store = client.app.state.store
        sid = store.create_subject("合成课程")["subject_id"]
        path = "/local/exams"
        assert client.get(path+"?reader=test").status_code == 401
        client.headers.update(headers)
        data = dict(title="合成课程", exam_at="2027-01-10T10:10",subject_id=sid)
        row = client.post(path,json=dict(data,reader="test")).json()
        url = path+"/"+row["exam_id"]
        assert client.get(path+"?reader=b").json()["exams"] == []
        assert client.put(url,json=dict(data,reader="b")).status_code == 404
        assert client.delete(url+"?reader=b").status_code == 404
        assert client.post(path,json=dict(data,reader="test",exam_at="2027-02-30T12:00")).status_code == 422
        other = dict(data,exam_at="2026-09-10T09:00")
        assert client.post(path+"/batch",json=dict(reader="test",exams=[other,dict(data,subject_id="missing")])).status_code == 400
        assert client.post(path+"/batch",json=dict(reader="test",exams=[other,data,other])).json()==dict(added=1,skipped=2)
        assert client.put(url,json=dict(data,reader="test",location="模拟楼")).json()["location"]=="模拟楼"
        with store._conn as db:
            db.execute("DELETE FROM subjects WHERE subject_id=?", (sid,))
        rows = client.get(path+"?reader=test").json()["exams"]
        assert rows[0]["exam_at"]==other["exam_at"] and all(not r["subject_id"] for r in rows)
        assert client.delete(url+"?reader=test").is_success
        assert len(client.get(path+"?reader=test").json()["exams"])==1
