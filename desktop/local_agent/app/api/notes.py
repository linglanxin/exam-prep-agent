"""Markdown writing and derived links, local-only and course-scoped."""
import json
import os
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.core.errors import AppError
from app.core.local_auth import verify_local_request
from app.core.material_organization import MARKDOWN_EXTENSIONS
from app.db.local_store import new_id, utc_now_iso
from app.db.snapshots import digest

router = APIRouter(prefix="/local/subjects/{sid}/notes", dependencies=[Depends(verify_local_request)])


class Link(BaseModel):
    offset: int = Field(ge=0)
    label: str = Field(max_length=1024)
    target: str | None = None
    anchor: str = Field("", max_length=1024)
    context: str = Field("", max_length=400)


class Index(BaseModel):
    expected_revision: str | None = None
    links: list[Link] = Field(default_factory=list, max_length=5000)
    headings: list[str] = Field(default_factory=list, max_length=5000)


class Note(Index):
    title: str = Field(min_length=1, max_length=240)
    body: str = Field(max_length=2_000_000)


def verified(db, sid, mid, revision):
    row = db.execute("""SELECT m.*,i.fingerprint,n.editable FROM active_materials m
        JOIN library_items i USING(material_id) LEFT JOIN note_index n USING(material_id)
        WHERE m.material_id=? AND m.subject_id=?""", (mid, sid)).fetchone()
    if not row or not row["filename"].lower().endswith(tuple(MARKDOWN_EXTENSIONS)):
        raise AppError(404, "NOT_FOUND", "笔记不存在")
    if row["revision_id"] != revision:
        raise AppError(409, "NOTE_CONFLICT", "笔记版本已变更，请另存副本")
    return row


def index(db, sid, mid, rev, editable, data):
    allowed = {r[0] for r in db.execute("SELECT material_id FROM materials WHERE subject_id=?", (sid,))}
    # Keep tombstones from a previous save, never resolve them by filename automatically.
    allowed.update(r[0] for r in db.execute("SELECT target FROM resource_links WHERE source=?", (mid,)))
    if any(link.target is not None and link.target not in allowed for link in data.links):
        raise AppError(400, "INVALID_REQUEST", "链接目标不在当前课程")
    if len({link.offset for link in data.links}) != len(data.links):
        raise AppError(400, "INVALID_REQUEST", "链接位置重复")
    db.execute("""INSERT INTO note_index VALUES(?,?,?,?) ON CONFLICT(material_id)
        DO UPDATE SET revision_id=excluded.revision_id,headings=excluded.headings""",
        (mid, rev, int(editable), json.dumps(data.headings, ensure_ascii=False)))
    db.execute("DELETE FROM resource_links WHERE source=?", (mid,))
    db.executemany("INSERT INTO resource_links VALUES(?,?,?,?,?,?)",
                   [(mid,l.offset,l.label,l.target,l.anchor,l.context) for l in data.links])


@router.get("")
def list_notes(sid: str, request: Request):
    store = request.app.state.store
    with store._lock:
        db = store._conn
        items = {mid: dict(material_id=mid, revision_id=rev, editable=bool(editable),
                           headings=json.loads(headings), links=[])
                 for mid, rev, editable, headings in db.execute("""SELECT n.* FROM note_index n
                 JOIN active_materials m USING(material_id,revision_id) WHERE m.subject_id=?""", (sid,))}
        for row in db.execute("""SELECT l.* FROM resource_links l JOIN active_materials m
            ON m.material_id=l.source WHERE m.subject_id=? ORDER BY l.offset""", (sid,)):
            if row["source"] in items:
                items[row["source"]]["links"].append({k: row[k] for k in row.keys() if k != "source"})
    return {"notes": list(items.values())}


@router.put("/{mid}/index")
def reindex(sid: str, mid: str, payload: Index, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        row = verified(db, sid, mid, payload.expected_revision)
        index(db, sid, mid, row["revision_id"], bool(row["editable"]), payload)
    return {"saved": True}


@router.post("")
def create_note(sid: str, payload: Note, request: Request):
    return write_note(request.app.state.store, sid, None, payload)


@router.put("/{mid}")
def save_note(sid: str, mid: str, payload: Note, request: Request):
    return write_note(request.app.state.store, sid, mid, payload)


def write_note(store, sid, mid, data):
    title = data.title.strip()
    if not title or any(c in title for c in '/\\:*?"<>|[]#') or any(ord(c)<32 for c in title):
        raise AppError(400, "INVALID_REQUEST", "请使用不含路径或链接符号的标题")
    if not store.get_subject(sid):
        raise AppError(404, "NOT_FOUND", "课程不存在")
    if not title.lower().endswith(".md"):
        title += ".md"
    new = mid is None
    mid = mid or new_id("mat")
    rev = uuid4().hex
    rel = f"subjects/{sid}/raw/{mid}-{rev}.md"
    dest = store.resolve_safe_rel_path(rel)
    dest.parent.mkdir(parents=True, exist_ok=True)
    old_path = None
    created = False
    try:
        # Immutable file per save. Only switch DB pointers once file and index are ready.
        with dest.open("xb") as file:
            created = True
            file.write(data.body.encode("utf-8"))
            file.flush()
            os.fsync(file.fileno())
        with store._lock, store._conn as db:
            db.execute("BEGIN IMMEDIATE")
            chapter = None
            if new:
                db.execute("""INSERT INTO materials(material_id,subject_id,filename,category,raw_rel_path,
                    preview_rel_path,created_at) VALUES(?,?,?,'notes',?,?,?)""",
                    (mid, sid, title, rel, rel, utc_now_iso()))
            else:
                old = verified(db, sid, mid, data.expected_revision)
                if not old["editable"]:
                    raise AppError(400, "INVALID_REQUEST", "导入的资料只读，请创建副本")
                old_path = store.resolve_safe_rel_path(old["raw_rel_path"])
                if not old_path.is_file() or digest(old_path) != old["fingerprint"]:
                    raise AppError(409, "NOTE_CONFLICT", "原文件已在外部修改，请另存副本")
                chapter = old["chapter_id"]
                db.execute("UPDATE materials SET filename=?,raw_rel_path=?,preview_rel_path=? WHERE material_id=?",
                           (title, rel, rel, mid))
                db.execute("UPDATE annotations SET revision_id=? WHERE revision_id=?", (rev,old["revision_id"]))
                db.execute("UPDATE reading_states SET revision_id=? WHERE revision_id=?",
                           (rev, old["revision_id"]))
            db.execute("UPDATE library_items SET revision_id=?,fingerprint=? WHERE material_id=?",
                       (rev,digest(dest),mid))
            index(db, sid, mid, rev, True, data)
            db.execute("""DELETE FROM knowledge_chunks_fts WHERE chunk_id IN
                (SELECT chunk_id FROM knowledge_chunks WHERE material_id=?)""", (mid,))
            db.execute("DELETE FROM knowledge_chunks WHERE material_id=?", (mid,))
            for pos in range(0, len(data.body), 800):
                chunk, cid = data.body[pos:pos+800], new_id("chk")
                db.execute("""INSERT INTO knowledge_chunks(chunk_id,subject_id,material_id,chapter_id,
                    preview_page_no,content) VALUES(?,?,?,?,1,?)""", (cid,sid,mid,chapter,chunk))
                db.execute("INSERT INTO knowledge_chunks_fts(chunk_id,subject_id,content) VALUES(?,?,?)",
                           (cid,sid,chunk))
    except Exception:
        if created:
            dest.unlink(missing_ok=True)
        raise
    if old_path:
        try:
            old_path.unlink(missing_ok=True)
        except OSError:
            pass  # Another reader still has this immutable revision open.
    return store.get_material(mid)
