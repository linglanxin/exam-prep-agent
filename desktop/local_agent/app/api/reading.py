"""Private, per-profile reading data. Stable revision keys follow archived versions."""
import json
import time
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.core.errors import AppError
from app.db.library import detach_conflicting_restore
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


@router.get("/library/overview")
def overview(reader: Reader, request: Request):
    store = request.app.state.store
    with store._lock:
        rows = store._conn.execute("""SELECT m.subject_id,m.material_id,m.revision_id,m.filename,
            m.display_name,m.category,m.chapter_id,m.folder,m.tags_json,m.favorite,m.trashed,m.page_count,
            coalesce(r.page,1) AS preview_page_no,coalesce(r.updated,0) AS updated,
            (SELECT count(*) FROM annotations WHERE revision_id=m.revision_id AND reader=?) AS marks,
            (SELECT json_group_array(name) FROM shelves WHERE material_id=m.material_id AND reader=?) AS shelves
            FROM library m LEFT JOIN reading_states r ON r.revision_id=m.revision_id AND r.reader=?
            ORDER BY updated DESC,m.created_at DESC,m.material_id""", (reader, reader, reader))
        items = []
        for row in rows:
            item = dict(row)
            item["tags"] = json.loads(item.pop("tags_json"))
            item["shelves"] = json.loads(item["shelves"])
            items.append(item)
        return {"items": items}


class Organize(BaseModel, extra="forbid"):
    reader: Reader
    material_ids: list[str] = Field(min_length=1, max_length=500)
    action: Literal["shelf", "tag", "favorite", "restore"]
    value: str = Field("", max_length=60)
    remove: bool = False


@router.patch("/library/organize")
def organize(data: Organize, request: Request):
    store = request.app.state.store
    value = data.value.strip()
    if data.action in ("shelf","tag") and not value:
        raise AppError(400,"INVALID_REQUEST","请输入名称")
    ids = set(data.material_ids)
    with store._lock, store._conn as db:
        for mid in ids:
            row = db.execute("SELECT tags_json,trashed FROM library_items WHERE material_id=?", (mid,)).fetchone()
            if not row or bool(row[1]) != (data.action=="restore"):
                raise AppError(404,"NOT_FOUND","资料状态发生变化，请刷新后重试")
            if data.action=="shelf":
                sql = ("DELETE FROM shelves WHERE reader=? AND material_id=? AND name=?" if data.remove
                       else "INSERT OR IGNORE INTO shelves VALUES (?,?,?)")
                db.execute(sql,(data.reader,mid,value))
            elif data.action=="tag":
                tags = [t for t in json.loads(row[0]) if t!=value]
                if not data.remove:
                    tags.append(value)
                if len(tags)>50:
                    raise AppError(400,"INVALID_REQUEST","单份资料最多 50 个标签")
                db.execute("UPDATE library_items SET tags_json=? WHERE material_id=?", (json.dumps(tags),mid))
            elif data.action=="favorite":
                db.execute("UPDATE library_items SET favorite=? WHERE material_id=?", (int(not data.remove),mid))
            else:
                detach_conflicting_restore(db, mid)
                db.execute("UPDATE library_items SET trashed=0 WHERE material_id=?", (mid,))
    return {"updated":len(ids)}


class Relation(BaseModel, extra="forbid"):
    reader: Reader
    source: str
    target: str
    remove: bool = False


@router.put("/library/relations")
def relation(payload: Relation, request: Request):
    store = request.app.state.store
    a,b = sorted([payload.source,payload.target])
    with store._lock, store._conn as db:
        if db.execute("SELECT count(*) FROM active_materials WHERE material_id IN (?,?)", (a,b)).fetchone()[0]!=2:
            raise AppError(400,"INVALID_REQUEST","请选择两份有效资料")
        sql = ("DELETE FROM study_edges WHERE reader=? AND a=? AND b=?" if payload.remove
               else "INSERT OR IGNORE INTO study_edges VALUES (?,?,?)")
        db.execute(sql,(payload.reader,a,b))
    return {"saved":True}


@router.get("/library/relations")
def relations(reader: Reader, request: Request):
    store = request.app.state.store
    with store._lock:
        rows = store._conn.execute("""SELECT DISTINCT source,target,manual FROM (
            SELECT a AS source,b AS target,1 AS manual FROM study_edges WHERE reader=?
            UNION ALL
            SELECT l.source,l.target,0 FROM resource_links l JOIN note_index n ON l.source=n.material_id
            JOIN active_materials m ON m.material_id=n.material_id AND m.revision_id=n.revision_id
        ) JOIN active_materials a ON a.material_id=source JOIN active_materials b ON b.material_id=target""",(reader,))
        return {"edges":[dict(row) for row in rows]}


class ScanPage(BaseModel, extra="forbid"):
    revision_id: str
    page: int = Field(ge=1)


@router.post("/materials/{material_id}/local-ocr")
def index_scan(material_id: str, data: ScanPage, request: Request):
    from app.services.local_ocr import scan_page
    from app.services.parser_classifier import chunk_pages
    store = request.app.state.store
    m = store.get_material(material_id)
    if (not m or m["revision_id"]!=data.revision_id or data.page>m["page_count"]
            or not (m["preview_rel_path"] or "").endswith(".pdf")):
        raise AppError(400,"INVALID_REQUEST","请重新打开有效的 PDF 页面")
    try:
        text = scan_page(store.resolve_safe_rel_path(m["preview_rel_path"]),data.page)
    except Exception:
        text = ""
    if not text:
        raise AppError(400,"INVALID_REQUEST","未识别到文字，请检查页面和 Windows OCR 语言包")
    chunks = chunk_pages([{"preview_page_no":data.page,"text":text}])
    with store._lock:
        current=store.get_material(material_id)
        if not current or current["revision_id"]!=data.revision_id:
            raise AppError(400,"INVALID_REQUEST","资料版本已更新")
        existing={r[0] for r in store._conn.execute(
            "SELECT content FROM knowledge_chunks WHERE material_id=? AND preview_page_no=?", (material_id,data.page))}
        extra=[c for c in chunks if c["content"] not in existing]
        if extra:
            store.insert_chunks(subject_id=m["subject_id"],material_id=material_id,chapter_id=current["chapter_id"],
                                chunks=extra,embeddings=None)
    return {"text":text,"added":len(extra)}


@router.get("/materials/{material_id}/suggestions")
def suggestions(material_id: str, request: Request):
    from app.core.material_organization import local_category
    from app.db.lexical import concepts
    store = request.app.state.store
    m = store.get_material(material_id)
    if not m:
        raise AppError(404,"NOT_FOUND","资料不存在")
    with store._lock:
        sample=" ".join(x[0] for x in store._conn.execute(
            "SELECT content FROM knowledge_chunks WHERE material_id=? ORDER BY rowid LIMIT 3",(material_id,)))
        terms=concepts(m["display_name"] or m["filename"].rsplit(".",1)[0])
        candidates=store._conn.execute("""SELECT material_id,filename,display_name,tags_json FROM active_materials
                                          WHERE material_id<>? ORDER BY material_id""",(material_id,)).fetchall()
    try:
        import jieba.analyse
    except ImportError:
        keywords = []
    else:
        keywords = jieba.analyse.extract_tags(sample[:2000],topK=6)
    tags=list(dict.fromkeys(terms+keywords))
    tags=[t for t in tags if 2<=len(t)<=24 and not t.isdecimal()][:8]
    links=[]
    for mid,filename,title,labels in candidates:
        corpus=" ".join([filename,title or "",*json.loads(labels)]).casefold()
        common=[t for t in tags if t.casefold() in corpus]
        if common:
            links.append({"material_id":mid,"common":common})
    links.sort(key=lambda row:-len(row["common"]))
    return {"category":local_category(m["filename"],sample),"tags":tags,"related":links[:8]}
