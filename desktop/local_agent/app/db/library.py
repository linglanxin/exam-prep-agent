"""Local-only metadata, independent of the source filename and chapter hierarchy."""
import json
import re
import sqlite3
from pathlib import Path

from app.core.errors import AppError
from app.db.snapshots import digest


def install(db: sqlite3.Connection) -> None:
    db.execute("ALTER TABLE subjects ADD COLUMN semester TEXT NOT NULL DEFAULT ''")
    db.execute("""CREATE TABLE library_items(
        material_id TEXT PRIMARY KEY REFERENCES materials(material_id) ON DELETE CASCADE,
        revision_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
        source TEXT, fingerprint TEXT, folder TEXT NOT NULL DEFAULT '',
        display_name TEXT, tags_json TEXT NOT NULL DEFAULT '[]',
        favorite INTEGER NOT NULL DEFAULT 0, trashed INTEGER NOT NULL DEFAULT 0)""")
    db.execute("CREATE INDEX library_source ON library_items(source)")
    db.execute("CREATE INDEX library_hash ON library_items(fingerprint)")
    db.execute("INSERT INTO library_items(material_id) SELECT material_id FROM materials")
    db.execute("""CREATE TRIGGER library_track AFTER INSERT ON materials BEGIN
        INSERT INTO library_items(material_id) VALUES (NEW.material_id);
    END""")
    db.execute("""CREATE VIEW library AS SELECT m.*, i.revision_id, i.folder, i.display_name,
        i.tags_json, i.favorite, i.trashed FROM materials m JOIN library_items i USING(material_id)""")
    db.execute("CREATE VIEW active_materials AS SELECT * FROM library WHERE trashed=0")
    db.execute("""CREATE VIEW active_questions AS SELECT q.* FROM exam_questions q
        WHERE NOT EXISTS (SELECT 1 FROM library_items i WHERE i.material_id=q.material_id AND i.trashed=1)""")


def item(row: sqlite3.Row) -> dict:
    data = dict(row)
    data["tags"] = json.loads(data.pop("tags_json"))
    for field in ("favorite", "trashed"):
        data[field] = bool(data[field])
    return data


def backfill(root: Path, db: sqlite3.Connection) -> None:
    # Reuse verified checksums from the pre-upgrade snapshot, never guess old folder paths.
    row = db.execute("SELECT rollback_id FROM schema_migrations WHERE version=2").fetchone()
    if not row or not row[0] or not re.fullmatch("[a-f0-9]{32}", row[0]):
        return
    manifest = root / "rollback" / row[0] / "manifest.json"
    if not manifest.is_file():
        return
    hashes = json.loads(manifest.read_text(encoding="utf8"))["sha256"]
    with db:
        for mid, raw in db.execute("SELECT material_id,raw_rel_path FROM materials"):
            db.execute("UPDATE library_items SET fingerprint=? WHERE material_id=? AND fingerprint IS NULL",
                       (hashes.get(raw.replace(chr(92), "/")), mid))


def conflict(store, sid: str, source: str, checksum: str, review: bool):
    with store._lock:
        rows = store._conn.execute("""SELECT m.material_id,m.raw_rel_path,i.source,i.fingerprint
            FROM library_items i JOIN materials m USING(material_id)
            WHERE m.subject_id=? AND i.trashed=0 AND (i.source=? OR i.fingerprint=?)
            ORDER BY i.rowid DESC""", (sid, source, checksum)).fetchall()
    candidate = None
    for mid, raw, previous, fingerprint in rows:
        path = store.resolve_safe_rel_path(raw)
        if not path.is_file():
            continue
        if previous == source:
            if fingerprint == checksum and digest(path) == checksum:
                return "duplicate", mid
            if review and (not candidate or candidate[0] != "changed"):
                candidate = ("changed", mid)
        elif review and not candidate and digest(path) == checksum:
            candidate = ("matching_content", mid)
    return candidate


def check_target(store, sid, target, revision, source):
    with store._lock:
        old = store._conn.execute("""SELECT m.* FROM active_materials m JOIN library_items i USING(material_id)
            WHERE m.subject_id=? AND m.material_id=? AND i.revision_id=? AND i.source=?""",
            (sid, target, revision, source)).fetchone()
    if not old:
        raise AppError(400, "INVALID_REQUEST", "原资料已变更，请刷新后重新导入")
    return old


def replace(store, sid, target, revision, source, draft, checksum):
    # Both physical files remain untouched. Swap the content, index and quiz ownership atomically.
    with store._lock, store._conn as db:
        db.execute("BEGIN IMMEDIATE")
        old = check_target(store, sid, target, revision, source)
        new = store.get_material(draft)
        if not new or new["status"] != "ready" or old["category"] != new["category"]:
            raise AppError(400, "INVALID_REQUEST", "新版本预览失败或分类已修改，原资料已保留")
        for mid, content in [(draft, old), (target, new)]:
            db.execute("""UPDATE materials SET raw_rel_path=?,preview_rel_path=?,page_count=?,
                status=?,preview_error=?,chapter_id=? WHERE material_id=?""",
                (content["raw_rel_path"], content["preview_rel_path"], content["page_count"],
                 content["status"], content["preview_error"], old["chapter_id"], mid))
        for table in ("knowledge_chunks", "exam_questions"):
            db.execute(f"""UPDATE {table} SET material_id=CASE WHEN material_id=? THEN ? ELSE ? END,
                chapter_id=? WHERE material_id IN (?,?)""",
                (target, draft, target, old["chapter_id"], target, draft))
        db.execute("""UPDATE library_items SET trashed=1, revision_id=lower(hex(randomblob(16))),
            display_name=?,folder=?,tags_json=?,source=?,
            fingerprint=(SELECT fingerprint FROM library_items WHERE material_id=?) WHERE material_id=?""",
            ("旧版 · " + (old["display_name"] or old["filename"]), old["folder"],
             old["tags_json"], None, target, draft))
        db.execute("UPDATE library_items SET revision_id=?,fingerprint=? WHERE material_id=?",
                   (new["revision_id"], checksum, target))
        db.execute("UPDATE library_items SET revision_id=? WHERE material_id=?", (revision, draft))


def detach_conflicting_restore(db, mid):
    # Older archives may still claim the live folder path. Keep the active owner.
    db.execute("""UPDATE library_items SET source=NULL WHERE material_id=? AND trashed=1
        AND EXISTS(SELECT 1 FROM library_items i JOIN materials m USING(material_id)
                   WHERE i.source=library_items.source AND i.trashed=0 AND
                   m.subject_id=(SELECT subject_id FROM materials WHERE material_id=?))""", (mid,mid))


def update(store, sid: str, ids: list[str], changes: dict) -> int:
    if not changes or any(v is None for v in changes.values()):
        raise AppError(400, "INVALID_REQUEST", "请选择要修改的属性")
    fields = {}
    for key, value in changes.items():
        if key == "folder":
            parts = value.split("/") if value else []
            if len(parts) > 64 or any(not seg.strip() or seg.strip() in (".", "..")
                                      or len(seg) > 255 or any(c in seg for c in (chr(92), ":", chr(0)))
                                      for seg in parts):
                raise AppError(400, "INVALID_REQUEST", "文件夹名称无效")
            fields[key] = "/".join(seg.strip() for seg in parts)
        elif key == "display_name":
            fields[key] = value.strip() or None
        elif key == "tags":
            fields["tags_json"] = json.dumps(list(dict.fromkeys(t.strip() for t in value if t.strip())),
                                             ensure_ascii=False)
        elif key in ("favorite", "trashed"):
            fields[key] = int(value)
        else:
            raise AppError(400, "INVALID_REQUEST", "不支持的属性")
    ids = list(dict.fromkeys(ids))
    sql = ", ".join(f"{k}=?" for k in fields)
    with store._lock, store._conn as db:
        count = 0
        for mid in ids:
            if fields.get("trashed") == 0:
                detach_conflicting_restore(db, mid)
            count += db.execute(f"""UPDATE library_items SET {sql} WHERE material_id=? AND
                EXISTS(SELECT 1 FROM materials m WHERE m.material_id=library_items.material_id AND m.subject_id=?)""",
                (*fields.values(), mid, sid)).rowcount
        if count != len(ids):
            raise AppError(404, "NOT_FOUND", "资料不属于该课程或已删除")
    return count


def search(store, query: str, sid: str | None, offset: int = 0, limit: int = 80, pages: bool = False) -> dict:
    text = query.strip().casefold()
    if not text:
        raise AppError(400, "INVALID_REQUEST", "请输入关键词")
    terms = [t for t in re.split(r"什么是|有哪些|是什么|如何|请解释|[的了呢？?，,\s]+", text) if len(t) >= 2]
    hits = {}
    metadata = {}
    body_matches = set()
    with store._lock:
        rows = store._conn.execute("""SELECT m.subject_id,m.material_id,m.filename,m.display_name,
            m.tags_json,m.folder,k.preview_page_no,k.content
            FROM active_materials m LEFT JOIN knowledge_chunks k USING(material_id)
            WHERE (? IS NULL OR m.subject_id=?) ORDER BY m.created_at DESC, m.material_id, k.preview_page_no, k.rowid""", (sid, sid))
        for course, mid, filename, title, tags, folder, page, body in rows:
            meta = " ".join([filename, title or "", folder, *json.loads(tags)]).casefold()
            content = (body or "").casefold()
            pos = content.find(text)
            score = 4 * (text in meta) + 2 * (pos >= 0)
            if not score and terms and all(t in meta or t in content for t in terms):
                score = 1
                pos = max(0, content.find(terms[0]))
            if not score:
                continue
            body_hit = pos >= 0 and (text in content or any(t in content for t in terms))
            if body_hit:
                body_matches.add(mid)
            target = metadata if pages and not body_hit else hits
            key = (mid, page) if pages and body_hit else mid
            if score > target.get(key, (0,))[0]:
                begin = max(0, pos - 36)
                target[key] = (score, dict(subject_id=course, material_id=mid, filename=title or filename,
                                         preview_page_no=page or 1, snippet=(body or "")[begin:begin + 120]))
    hits.update((mid, value) for mid, value in metadata.items() if mid not in body_matches)
    ranked = sorted(hits.values(), key=lambda pair: -pair[0])
    return {"total": len(ranked), "hits": [hit for _, hit in ranked[offset:offset + limit]]}
