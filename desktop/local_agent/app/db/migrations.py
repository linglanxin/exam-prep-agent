"""Versioned sidecar migrations. Each step runs in the startup transaction."""
import sqlite3
from pathlib import Path

from app.db.snapshots import snapshot
from app.db.library import install


def _initial(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        rollback_id TEXT)""")


def _reading(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE reading_states(
        reader TEXT NOT NULL, revision_id TEXT NOT NULL,
        page INTEGER NOT NULL, zoom REAL NOT NULL, bookmarks TEXT NOT NULL,
        updated INTEGER NOT NULL, PRIMARY KEY(reader,revision_id))""")
    db.execute("""CREATE TABLE annotations(id TEXT PRIMARY KEY,reader TEXT NOT NULL,
        revision_id TEXT NOT NULL, body TEXT NOT NULL)""")
    db.execute("CREATE INDEX annotations_lookup ON annotations(reader, revision_id)")
    db.execute("""CREATE TRIGGER clear_reader AFTER DELETE ON library_items BEGIN
        DELETE FROM reading_states WHERE revision_id=OLD.revision_id;
        DELETE FROM annotations WHERE revision_id=OLD.revision_id;
    END""")


def _notes(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE note_index(
        material_id TEXT PRIMARY KEY REFERENCES materials(material_id) ON DELETE CASCADE,
        revision_id TEXT NOT NULL, editable INTEGER NOT NULL, headings TEXT NOT NULL)""")
    db.execute("""CREATE TABLE resource_links(
        source TEXT REFERENCES note_index(material_id) ON DELETE CASCADE,
        offset INTEGER, label TEXT NOT NULL, target TEXT, anchor TEXT NOT NULL, context TEXT NOT NULL,
        PRIMARY KEY(source,offset))""")
    db.execute("CREATE INDEX backlinks ON resource_links(target)")


def _conversations(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE tutor_sessions(
        subject_id TEXT NOT NULL REFERENCES subjects(subject_id) ON DELETE CASCADE,
        reader TEXT NOT NULL, source TEXT NOT NULL, version INTEGER NOT NULL,
        ciphertext TEXT NOT NULL, PRIMARY KEY(subject_id,reader,source))""")


def _shelves(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE shelves(
        reader TEXT NOT NULL, material_id TEXT REFERENCES materials(material_id) ON DELETE CASCADE,
        name TEXT NOT NULL, PRIMARY KEY(reader, material_id, name))""")


def _relations(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE study_edges(
        reader TEXT NOT NULL, a TEXT REFERENCES materials(material_id) ON DELETE CASCADE,
        b TEXT REFERENCES materials(material_id) ON DELETE CASCADE,
        PRIMARY KEY(reader,a,b), CHECK(a<b))""")


def _exams(db: sqlite3.Connection) -> None:
    db.execute("""CREATE TABLE exam_schedules(
        exam_id TEXT PRIMARY KEY, reader TEXT NOT NULL,
        subject_id TEXT REFERENCES subjects(subject_id) ON DELETE SET NULL,
        title TEXT NOT NULL, exam_at TEXT NOT NULL, location TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        UNIQUE(reader,title,exam_at))""")
    db.execute("CREATE INDEX exam_calendar ON exam_schedules(reader,exam_at)")


def _exam_end_and_quiz_references(db: sqlite3.Connection) -> None:
    db.execute("ALTER TABLE exam_schedules ADD COLUMN end_at TEXT")
    db.execute("""ALTER TABLE exam_questions ADD COLUMN answer_sources_json TEXT NOT NULL DEFAULT '[]'""")
    # Old imports prefixed their notes with a normalized range. Never infer a
    # duration for manual entries; their notes and all prior data stay intact.
    import re
    for eid, start, note in db.execute("SELECT exam_id,exam_at,note FROM exam_schedules"):
        match = re.match(r"^(\d\d:\d\d)-([01]\d:[0-5]\d|2[0-3]:[0-5]\d)(?: · |$)", note)
        if match and start[11:] == match[1] and match[2] > match[1]:
            db.execute("UPDATE exam_schedules SET end_at=? WHERE exam_id=?", (start[:11]+match[2],eid))


STEPS = (_initial, install, _reading, _notes, _conversations, _shelves, _relations, _exams, _exam_end_and_quiz_references)


def prepare(root: Path, db: sqlite3.Connection) -> tuple[int, str | None]:
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    versions = [r[0] for r in db.execute(
        "SELECT version FROM schema_migrations ORDER BY version"
    )] if "schema_migrations" in tables else []
    if versions != list(range(1, len(versions) + 1)) or len(versions) > len(STEPS):
        raise ValueError("资料库迁移记录异常或版本过高，请使用匹配的客户端")
    backup = None
    if "materials" in tables and len(versions) < len(STEPS):
        backup = snapshot(root, db).name
    return len(versions), backup


def apply(db: sqlite3.Connection, current: int, backup: str | None) -> None:
    if current == len(STEPS):
        return
    with db:
        db.execute("BEGIN IMMEDIATE")
        for version, step in enumerate(STEPS[current:], current + 1):
            step(db)
            db.execute("INSERT INTO schema_migrations(version,rollback_id) VALUES (?,?)",
                       (version, backup))
        if db.execute("PRAGMA foreign_key_check").fetchone():
            raise ValueError("资料库关联校验失败")
