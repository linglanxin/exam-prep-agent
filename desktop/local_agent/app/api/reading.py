"""Private, per-profile reading data. Stable revision keys follow archived versions."""
import json
import time
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.core.errors import AppError
from app.core.local_auth import verify_local_request

router = APIRouter(prefix="/local", dependencies=[Depends(verify_local_request)])
Reader = Annotated[str, Field(min_length=1, max_length=160)]
Unit = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class Target(BaseModel, extra="forbid"):
    reader: Reader
    revision_id: str


class Progress(Target):
    page: int | None = Field(None, ge=1)
    zoom: float | None = Field(None, ge=0.5, le=3)
    bookmarks: list[int] | None = Field(None, max_length=10000)


class MarkText(Target):
    color: Literal["amber","mint","rose","sky"] = "amber"
    note: str = Field("", max_length=4000)


class Annotation(MarkText):
    page: int = Field(ge=1)
    rotation: Literal[0, 90, 180, 270] = 0
    rects: list[tuple[Unit, Unit, Unit, Unit]] = Field(min_length=1, max_length=512)
    quote: str = Field("", max_length=32000)
    before: str = Field("", max_length=120)
    after: str = Field("", max_length=120)


def check(db, material_id, reader, revision, pages=()):
    m = db.execute("SELECT revision_id,page_count FROM active_materials WHERE material_id=?",
                   (material_id,)).fetchone()
    if not m:
        raise AppError(404, "NOT_FOUND", "资料已移除")
    if not reader.strip() or len(reader) > 160 or revision != m[0] or any(p < 1 or p > m[1] for p in pages):
        raise AppError(400, "INVALID_REQUEST", "阅读位置或资料版本无效，请重新打开资料")


@router.get("/subjects/{subject_id}/reading")
def states(subject_id: str, reader: str, request: Request):
    store = request.app.state.store
    with store._lock:
        rows = store._conn.execute("""SELECT m.material_id,r.revision_id,r.page,r.zoom,r.bookmarks,r.updated
            FROM reading_states r JOIN active_materials m USING(revision_id)
            WHERE r.reader=? AND m.subject_id=? ORDER BY r.updated DESC""", (reader, subject_id))
        return {"states": [dict(row) | {"bookmarks": json.loads(row["bookmarks"])} for row in rows]}


@router.put("/materials/{material_id}/reading")
def save(material_id: str, payload: Progress, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        pages = list(payload.bookmarks or [])
        if payload.page is not None:
            pages.append(payload.page)
        check(db, material_id, payload.reader, payload.revision_id, pages)
        marks = None if payload.bookmarks is None else json.dumps(sorted(set(payload.bookmarks)))
        db.execute("""INSERT INTO reading_states(reader,revision_id,page,zoom,bookmarks,updated)
            VALUES(?,?,coalesce(?,1),coalesce(?,1),coalesce(?,'[]'),?)
            ON CONFLICT(reader,revision_id) DO UPDATE SET page=coalesce(?,page),
            zoom=coalesce(?,zoom), bookmarks=coalesce(?,bookmarks), updated=excluded.updated""",
            (payload.reader, payload.revision_id, payload.page, payload.zoom, marks,
             time.time_ns() // 1000, payload.page, payload.zoom, marks))
    return {"saved": True}


@router.get("/materials/{material_id}/annotations")
def annotations(material_id: str, reader: str, revision_id: str, request: Request):
    store = request.app.state.store
    with store._lock:
        check(store._conn, material_id, reader, revision_id)
        rows = store._conn.execute("""SELECT id,body FROM annotations WHERE reader=? AND revision_id=?
            ORDER BY rowid""", (reader, revision_id))
        return {"annotations": [dict(id=key, **json.loads(body)) for key, body in rows]}


@router.post("/materials/{material_id}/annotations")
def annotate(material_id: str, payload: Annotation, request: Request):
    store = request.app.state.store
    body = payload.model_dump(exclude={"reader", "revision_id"})
    key = uuid4().hex
    with store._lock, store._conn as db:
        check(db, material_id, payload.reader, payload.revision_id, [payload.page])
        if any(w <= 0 or h <= 0 or x+w > 1.000001 or y+h > 1.000001 for x,y,w,h in payload.rects):
            raise AppError(400, "INVALID_REQUEST", "选区超出页面")
        db.execute("INSERT INTO annotations(id,reader,revision_id,body) VALUES(?,?,?,?)",
                   (key, payload.reader, payload.revision_id, json.dumps(body, ensure_ascii=False)))
    return dict(id=key, **body)


@router.patch("/materials/{material_id}/annotations/{annotation_id}")
def edit_annotation(material_id: str, annotation_id: str, payload: MarkText, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        check(db, material_id, payload.reader, payload.revision_id)
        key = (annotation_id, payload.reader, payload.revision_id)
        row = db.execute("SELECT body FROM annotations WHERE id=? AND reader=? AND revision_id=?", key).fetchone()
        if not row:
            raise AppError(404, "NOT_FOUND", "批注不存在")
        body = json.loads(row[0])
        body.update(payload.model_dump(exclude={"reader", "revision_id"}, exclude_unset=True))
        db.execute("UPDATE annotations SET body=? WHERE id=? AND reader=? AND revision_id=?",
                   (json.dumps(body, ensure_ascii=False), *key))
    return dict(id=annotation_id, **body)


@router.delete("/materials/{material_id}/annotations/{annotation_id}")
def remove(material_id: str, annotation_id: str, reader: str, revision_id: str, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        check(db, material_id, reader, revision_id)
        if not db.execute("DELETE FROM annotations WHERE id=? AND reader=? AND revision_id=?",
                          (annotation_id, reader, revision_id)).rowcount:
            raise AppError(404, "NOT_FOUND", "批注不存在")
    return {"deleted": True}


class Conversations(BaseModel, extra="forbid"):
    reader: Reader
    source: Reader
    version: int = Field(ge=0)
    sessions: list[dict] = Field(min_length=1)


@router.get("/subjects/{subject_id}/conversations")
def conversations(subject_id: str, reader: Reader, source: Reader, request: Request):
    store = request.app.state.store
    if not store.get_subject(subject_id):
        raise AppError(404, "NOT_FOUND", "课程不存在")
    with store._lock:
        row = store._conn.execute("""SELECT version,ciphertext FROM tutor_sessions
            WHERE subject_id=? AND reader=? AND source=?""", (subject_id, reader, source)).fetchone()
    if not row:
        return {"version": 0, "sessions": []}
    return {"version": row[0], "sessions": json.loads(request.app.state.secret_box.decrypt(row[1]))}


@router.put("/subjects/{subject_id}/conversations")
def save_conversations(subject_id: str, data: Conversations, request: Request):
    for session in data.sessions:
        if not (isinstance(session.get("id"), str) and isinstance(session.get("name"), str)
                and isinstance(session.get("messages"), list)):
            raise AppError(400, "INVALID_REQUEST", "会话格式不正确")
        for message in session["messages"]:
            if (not isinstance(message, dict) or message.get("role") not in ("user", "assistant")
                    or not isinstance(message.get("content"), str)
                    or "image_base64" in message or "attachment" in message):
                raise AppError(400, "INVALID_REQUEST", "仅保存文字会话和引用")
    store = request.app.state.store
    encrypted = request.app.state.secret_box.encrypt(json.dumps(data.sessions, ensure_ascii=False))
    key = (subject_id, data.reader, data.source)
    with store._lock, store._conn as db:
        if not store.get_subject(subject_id):
            raise AppError(404, "NOT_FOUND", "课程不存在")
        if not data.version:
            result = db.execute("INSERT OR IGNORE INTO tutor_sessions VALUES (?,?,?,1,?)", (*key, encrypted))
        else:
            result = db.execute("""UPDATE tutor_sessions SET ciphertext=?,version=version+1
                WHERE subject_id=? AND reader=? AND source=? AND version=?""", (encrypted, *key, data.version))
        if not result.rowcount:
            raise AppError(409, "INVALID_REQUEST", "会话已在其他窗口修改，请重新打开课程")
    return {"version": data.version + 1}
