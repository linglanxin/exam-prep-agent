"""Private bridge endpoint. Only Electron supplies a grant, never MCP arguments."""
import codecs
import hashlib
import json
import re
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field

from app.core.errors import AppError
from app.core.local_auth import verify_local_request

router = APIRouter(dependencies=[Depends(verify_local_request)])


class Position(BaseModel):
    material_id: str
    revision_id: str
    page: int = Field(ge=1)


class Read(BaseModel):
    subject_id: str
    versions: dict[str, str] = Field(min_length=1, max_length=30)
    position: Position | None = None
    tool: Literal["list_subjects", "list_materials", "search_materials", "read_page",
                  "read_section", "get_current_page", "list_backlinks"]
    arguments: dict


class Arguments(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    subject_id: str | None = None
    material_id: str | None = None
    revision_id: str | None = None
    query: str | None = Field(None, max_length=120)
    page: int | None = Field(None, ge=1)
    heading: str | None = Field(None, max_length=240)


def deny():
    raise AppError(403, "MCP_SCOPE_DENIED", "未授权、版本已变化或定位不可用")


def markdown_snapshot(db, mid, sid, revision):
    row = db.execute("""SELECT m.raw_rel_path,i.fingerprint FROM active_materials m
        JOIN library_items i USING(material_id) WHERE m.material_id=? AND m.subject_id=?
        AND m.revision_id=? AND m.category!='exam_paper'""",(mid,sid,revision)).fetchone()
    if not row or not row[1]:
        deny()
    return tuple(row)


def markdown_text(store, snapshot, heading):
    # Verify every byte. Page reads only need a UTF-8 prefix of 4001 characters.
    relative_path, fingerprint = snapshot
    digest = hashlib.sha256()
    total = 0
    data = bytearray()
    try:
        with store.resolve_safe_rel_path(relative_path).open("rb") as handle:
            while chunk := handle.read(65536):
                total += len(chunk)
                if total > 50 * 1024 * 1024:
                    deny()
                digest.update(chunk)
                if heading or not data:
                    data.extend(chunk)
        if digest.hexdigest() != fingerprint:
            deny()
        if heading:
            return section(data.decode("utf-8-sig"), heading)
        return codecs.getincrementaldecoder("utf-8-sig")().decode(data)[:4001]
    except (OSError, UnicodeError):
        deny()


def section(body, title):
    # Only unambiguous ATX headings outside fenced blocks.
    matches, fence = [], ""
    for m in re.finditer(r"(?m)^ {0,3}(`{3,}|~{3,}|#{1,6}(?=[ \t]))(.*)$", body):
        token = m[1]
        if fence:
            if token.startswith(fence) and not m[2].strip():
                fence = ""
        elif token[0] != "#":
            fence = token
        else:
            matches.append((m.start(), len(token), m[2].strip()))
    hits = [(pos, level) for pos, level, label in matches if title == label]
    if len(hits) != 1:
        deny()
    start, depth = hits[0]
    end = next((pos for pos, level, _ in matches if pos > start and level <= depth), len(body))
    return body[start:end][:4000]


@router.post("/local/external/read")
def read(payload: Read, request: Request):
    store = request.app.state.store
    tool, sid = payload.tool, payload.subject_id
    try:
        args = Arguments.model_validate(payload.arguments)
    except ValueError:
        deny()
    fields = {"list_subjects": set(), "list_materials": {"subject_id"},
              "search_materials": {"query", "subject_id", "material_id"},
              "read_page": {"material_id", "revision_id", "page"},
              "read_section": {"material_id", "revision_id", "heading"},
              "list_backlinks": {"material_id", "revision_id"}, "get_current_page": set()}
    if set(payload.arguments) - fields[tool] or args.subject_id not in (None, sid):
        deny()
    with store._lock:
        db = store._conn
        rows = db.execute("""SELECT material_id,revision_id,COALESCE(display_name,filename) AS title,
            category,page_count,filename FROM active_materials WHERE subject_id=? AND category!='exam_paper'
            AND material_id IN (SELECT value FROM json_each(?))""",
            (sid, json.dumps(list(payload.versions)))).fetchall()
        items = {row["material_id"]: dict(row) for row in rows
                 if payload.versions.get(row["material_id"]) == row["revision_id"]}
        if not items or (args.material_id is not None and args.material_id not in items):
            deny()
        if tool == "list_subjects":
            name = db.execute("SELECT name FROM subjects WHERE subject_id=?", (sid,)).fetchone()[0]
            return [{"subject_id": sid, "name": name[:200]}]
        if tool == "list_materials":
            return [{k: v for k, v in item.items() if k != "filename"} for item in items.values()]
        if tool == "search_materials":
            if not args.query or not args.query.strip():
                deny()
            needle, hits = args.query.strip().casefold(), []
            for mid in ([args.material_id] if args.material_id else items):
                for page, body in db.execute("""SELECT preview_page_no,content FROM knowledge_chunks
                        WHERE material_id=? AND subject_id=? ORDER BY rowid""", (mid, sid)):
                    pos = body.casefold().find(needle)
                    if pos >= 0:
                        hits.append(dict(material_id=mid, revision_id=items[mid]["revision_id"],
                                         page=page, snippet=body[max(0,pos-80):pos+240]))
                        if len(hits) == 8:
                            return hits
            return hits
        location = payload.position if tool == "get_current_page" else args
        if not location or location.material_id not in items:
            deny()
        mid = location.material_id
        item = items[mid]
        if location.revision_id != item["revision_id"]:
            deny()
        result = dict(material_id=mid, revision_id=location.revision_id)
        if tool == "list_backlinks":
            links = db.execute("""SELECT l.source,l.context,n.revision_id FROM resource_links l
                JOIN note_index n ON n.material_id=l.source WHERE target=? ORDER BY l.offset""", (mid,))
            found = []
            for src, context, rev in links:
                if src in items and items[src]["revision_id"] == rev:
                    found.append(dict(material_id=src, revision_id=rev, snippet=context[:300]))
                    if len(found) == 8:
                        break
            return found
        markdown = item["filename"].lower().endswith((".md", ".markdown"))
        page = location.page
        if tool == "read_section":
            if not args.heading or not markdown:
                deny()
        elif not page or page > max(1, item["page_count"] or 1):
            deny()
        if not markdown:
            rows = db.execute("""SELECT content FROM knowledge_chunks WHERE material_id=? AND subject_id=?
                                AND preview_page_no=? ORDER BY rowid LIMIT 12""", (mid,sid,page))
            text = "\n".join(r[0] for r in rows)
            return dict(result, page=page, text=text[:4000], truncated=len(text)>4000)
        snapshot = markdown_snapshot(db, mid, sid, location.revision_id)

    text = markdown_text(store, snapshot, args.heading)
    with store._lock:
        if markdown_snapshot(db, mid, sid, location.revision_id) != snapshot:
            deny()
    if tool == "read_section":
        return dict(result, text=text)
    return dict(result, page=page, text=text[:4000], truncated=len(text)>4000)
