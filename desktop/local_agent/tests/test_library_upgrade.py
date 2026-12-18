import json
import sqlite3
from pathlib import Path

import pytest

from app.db import migrations, snapshots
from app.db.local_store import LocalStore
from tests.test_gate2_local_agent import _create_test_client, _poll_task
from tests.fixtures.make_samples import generate_samples


@pytest.fixture
def legacy(tmp_path, monkeypatch):
    samples = generate_samples(tmp_path / "samples")
    with monkeypatch.context() as m:
        # Strip additive metadata below to simulate an unversioned v1.0.6 database.
        client, root, headers = _create_test_client(tmp_path)
        with client:
            store = client.app.state.store
            sub = store.create_subject("算法", chapters=[{"title": "第一章"}])
            sid = sub["subject_id"]
            cid = sub["chapters"][0]["chapter_id"]
            ids = []
            for name, data in [("讲义.pdf", samples["pdf"].read_bytes()),
                               ("slides.pptx", samples["pptx"].read_bytes()),
                               ("笔记.md", "复习笔记".encode()), ("笔记.md", "复习笔记".encode())]:
                result = client.post(f"/local/subjects/{sid}/materials", headers=headers,
                                     data={"chapter_id": cid, "import_mode": "copy"}, files={"file": (name, data)})
                task = _poll_task(client, headers, result.json()["task_id"])
                ids.extend(task["material_ids"])
            fig = f"subjects/{sid}/figures/test.png"
            (root / fig).parent.mkdir(exist_ok=True)
            (root / fig).write_bytes(b"sample image")
            store.insert_exam_question(question_id="q", subject_id=sid, material_id=ids[0],
                                       chapter_id=cid, question_type="choice", stem_md="选择",
                                       figure_rel_paths=[fig], reference_answer_md="B")
            store.update_question_mastery("q", "wrong")
            assert len(set(ids)) == 4
    with sqlite3.connect(root / "local_agent.db") as db:
        db.executescript("DROP TABLE exam_schedules; DROP TABLE study_edges; DROP TABLE shelves; DROP TABLE tutor_sessions; DROP TABLE resource_links; DROP TABLE note_index; DROP TRIGGER clear_reader; DROP TABLE annotations; DROP TABLE reading_states; DROP VIEW active_questions; DROP VIEW active_materials; DROP VIEW library;"
                         "ALTER TABLE subjects DROP COLUMN semester; DROP TRIGGER library_track; DROP TABLE library_items; DROP TABLE schema_migrations;")
    return root, sid, ids, fig


def test_upgrade_and_rollback(legacy, tmp_path):
    root, sid, ids, fig = legacy
    key = (root / ".fernet.key").read_bytes()
    for _ in range(2):
        store = LocalStore(root)
        assert {m["material_id"] for m in store.list_materials(sid)} == set(ids)
        assert store.search_chunks_hybrid(sid, "复习笔记", None)
        assert store._conn.execute("SELECT count(*) FROM knowledge_chunks_vec").fetchone()[0] > 0
        store.close()
    backup, = (root / "rollback").iterdir()
    recovered = tmp_path / "restored"
    snapshots.restore(backup, recovered)
    assert (recovered / fig).read_bytes() == b"sample image"
    assert (recovered / ".fernet.key").read_bytes() == key
    with sqlite3.connect(recovered / "local_agent.db") as db:
        assert not db.execute("PRAGMA foreign_key_check").fetchall()
        assert not db.execute("PRAGMA table_info(schema_migrations)").fetchall()
        assert db.execute("SELECT mastery_level,reference_answer_md FROM exam_questions").fetchone() == ("wrong", "B")
        for raw, preview in db.execute("SELECT raw_rel_path,preview_rel_path FROM materials"):
            for name in [raw, preview]:
                assert (root / name).read_bytes() == (recovered / name).read_bytes()
    client, _, headers = _create_test_client(tmp_path)
    with client:
        grade = client.post("/local/questions/q/submit", headers=headers,
                            json={"user_answer": "B", "offline_local_grade": True})
        assert grade.json()["is_correct"]
        preview = client.get(f"/local/files/preview/{ids[0]}", headers=headers)
        assert preview.content.startswith(b"%PDF")
        pack = client.post(f"/local/subjects/{sid}/prompt-pack", headers=headers,
                           json={"mode": "concept", "query": "复习笔记"})
        assert pack.json()["sources"][0]["material_id"] in ids
    with pytest.raises(FileExistsError):
        snapshots.restore(backup, root)
    (backup / fig).write_bytes(b"damaged")
    with pytest.raises(ValueError, match="mismatch"):
        snapshots.restore(backup, tmp_path / "corrupt")
    assert not (tmp_path / "corrupt").exists()


def test_failure_recovery(legacy, monkeypatch):
    root, sid, ids, fig = legacy
    def fail(*args):
        raise OSError("disk full")
    with monkeypatch.context() as m:
        m.setattr(snapshots.shutil, "copyfile", fail)
        with pytest.raises(OSError):
            LocalStore(root)
    assert not list((root / "rollback").iterdir())
    with monkeypatch.context() as m:
        m.setattr(migrations, "STEPS", (*migrations.STEPS, fail))
        with pytest.raises(OSError):
            LocalStore(root)
    with sqlite3.connect(root / "local_agent.db") as db:
        assert not db.execute("PRAGMA table_info(schema_migrations)").fetchall()
    (root / fig).unlink()
    store = LocalStore(root)
    assert len(store.list_materials(sid)) == len(ids)
    backup = store._conn.execute("SELECT rollback_id FROM schema_migrations").fetchone()[0]
    store.close()
    assert json.loads((root / "rollback" / backup / "manifest.json").read_text())["missing"] == [fig]


def test_reject_path_escape(tmp_path: Path):
    for rel in ("../password", "subjects/a/../../secret", "subjects/a/raw/C:evil", "C:/absolute"):
        with pytest.raises(ValueError):
            snapshots._file(tmp_path, rel)
