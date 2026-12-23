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
        db.execute("ALTER TABLE exam_questions DROP COLUMN answer_sources_json")
        db.execute("DELETE FROM schema_migrations WHERE version>=8")
    store.close()
    store = LocalStore(root)
    assert store.get_subject(sid)
    assert store._conn.execute("SELECT max(version) FROM schema_migrations").fetchone()[0] == 9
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
        assert client.post(path,json=dict(data,reader="test",end_at="2027-01-10T09:30")).status_code == 422
        assert client.put(url,json=dict(data,reader="test",end_at="2027-01-10T12:00")).json()["end_at"] == "2027-01-10T12:00"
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


def test_screenshot_local_preview_only(tmp_path, monkeypatch):
    from io import BytesIO
    from PIL import Image
    from app.services import local_ocr

    async def fake(image, *, table):
        assert table and image.size == (64, 32)
        return "课程名称\t考试时间\n课程甲\t2027-01-10(10:10-12:00)"

    monkeypatch.setattr(local_ocr, "_read", fake)
    client, _, headers = _create_test_client(tmp_path)
    path = "/local/exams/screenshot"
    with client:
        assert client.post(path, content=b"x").status_code == 401
        client.headers.update(headers)
        assert client.post(path, content=b"invalid").status_code == 400
        assert client.post(path, content=b"x" * (10 * 1024 * 1024 + 1)).status_code == 413
        for fmt in ("JPEG", "PNG"):
            buf = BytesIO()
            Image.new("RGB", (64, 32)).save(buf, fmt)
            response = client.post(path, content=buf.getvalue())
            assert response.status_code == 200 and "课程甲" in response.json()["text"]
        assert client.get("/local/exams?reader=test").json() == {"exams": []}

        async def missing(*args, **kwargs):
            raise ImportError()

        monkeypatch.setattr(local_ocr, "_read", missing)
        assert client.post(path, content=buf.getvalue()).json()["error_code"] == "INVALID_REQUEST"


def test_screenshot_reassembles_columns_and_preserves_empty_cells():
    from types import SimpleNamespace
    from app.services.exam_ocr import format_words

    def word(text, x, y):
        return text, SimpleNamespace(x=x, y=y, width=40, height=16)

    text = format_words([
        word("课程名称", 0, 0), word("线 性 代 数", 0, 30), word("合成乙", 0, 60),
        word("时间", 120, 0), word("2027 一 01 一 10 （ 10 ： 10 一 12 ： 00 ）", 120, 32),
        word("2027 · 01 · 12 1 5 ： 40", 120, 60),
        word("地点", 400, 0), word("模拟楼", 400, 61),
        word("座位号", 600, 0), word("1 2", 600, 31),
    ])
    assert text.splitlines()[1:] == ["线性代数\t2027-01-10(10:10-12:00)\t\t12", "合成乙\t2027-01-12 15:40\t模拟楼\t"]

def test_v8_upgrade_recovers_only_unambiguous_old_end_times(tmp_path):
    root=tmp_path/"upgrade"
    store=LocalStore(root)
    with store._conn as db:
        db.execute("ALTER TABLE exam_schedules DROP COLUMN end_at")
        db.execute("ALTER TABLE exam_questions DROP COLUMN answer_sources_json")
        db.execute("DELETE FROM schema_migrations WHERE version=9")
        for key,note in [("known","09:00-10:30 · 期末"),("unknown","复习从 09:00-10:30")]:
            db.execute("INSERT INTO exam_schedules(exam_id,reader,title,exam_at,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                       (key,"fixture",key,"2027-01-01T09:00",note,"t","t"))
    store.close()
    store=LocalStore(root)
    assert dict(store._conn.execute("SELECT exam_id,end_at FROM exam_schedules"))=={"known":"2027-01-01T10:30","unknown":None}
    store.close()
