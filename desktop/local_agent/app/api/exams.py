"""Local schedules use wall-clock minutes and the existing desktop reader partition."""
import sqlite3
from datetime import datetime
from typing import Annotated

from starlette.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, Request
from pydantic_core import PydanticCustomError
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

from app.core.errors import AppError
from app.core.local_auth import verify_local_request
from app.db.local_store import new_id, utc_now_iso

router = APIRouter(prefix="/local/exams", dependencies=[Depends(verify_local_request)])
Reader = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]


class Exam(BaseModel, extra="forbid", str_strip_whitespace=True):
    title: str = Field(min_length=1, max_length=160)
    subject_id: str | None = Field(None, min_length=1, max_length=160)
    exam_at: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    end_at: str | None = Field(None, pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$")
    location: str = Field("", max_length=240)
    note: str = Field("", max_length=500)

    @model_validator(mode="after")
    def check_order(self):
        if self.end_at and self.end_at <= self.exam_at:
            raise PydanticCustomError("exam_end","结束时间必须晚于开考时间")
        return self

    @field_validator("exam_at", "end_at")
    @classmethod
    def check_time(cls, value: str) -> str:
        if value is None:
            return value
        try:
            datetime.strptime(value, "%Y-%m-%dT%H:%M")
        except ValueError:
            raise PydanticCustomError("exam_time", "考试日期或时间无效") from None
        return value


class Single(Exam):
    reader: Reader


class Batch(BaseModel, extra="forbid"):
    reader: Reader
    exams: list[Exam] = Field(min_length=1, max_length=500)


def fields(db, exam):
    if exam.subject_id and not db.execute("SELECT 1 FROM subjects WHERE subject_id=?", (exam.subject_id,)).fetchone():
        raise AppError(400, "INVALID_REQUEST", "关联课程已移除，请重新选择")
    return exam.subject_id, exam.title, exam.exam_at, exam.end_at, exam.location, exam.note


def insert(db, reader, exam):
    now = utc_now_iso()
    return db.execute("""INSERT INTO exam_schedules
        (exam_id,reader,subject_id,title,exam_at,end_at,location,note,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(reader,title,exam_at) DO NOTHING RETURNING *""",
        (new_id("exam"), reader, *fields(db, exam), now, now)).fetchone()


def duplicate():
    raise AppError(400, "INVALID_REQUEST", "相同名称和时间的考试已存在")


@router.get("")
def exams(reader: Reader, request: Request):
    store = request.app.state.store
    with store._lock:
        rows = store._conn.execute("SELECT * FROM exam_schedules WHERE reader=? ORDER BY exam_at,title", (reader,))
        return {"exams": [dict(row) for row in rows]}


@router.post("")
def create(data: Single, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        row = insert(db, data.reader, data)
        if row is None:
            duplicate()
        return dict(row)


@router.post("/screenshot")
async def screenshot(request: Request):
    from app.services.exam_ocr import read_screenshot

    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 10 * 1024 * 1024:
            raise AppError(413, "FILE_TOO_LARGE", "截图不能超过 10 MB，请裁剪后重试。")
        data.extend(chunk)
    return {"text": await run_in_threadpool(read_screenshot, data)}


@router.post("/batch")
def batch(data: Batch, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        count = sum(insert(db, data.reader, exam) is not None for exam in data.exams)
        return {"added": count, "skipped": len(data.exams) - count}


@router.put("/{exam_id}")
def edit(exam_id: str, data: Single, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        try:
            row = db.execute("""UPDATE exam_schedules SET subject_id=?,title=?,exam_at=?,end_at=?,location=?,note=?,
                updated_at=? WHERE exam_id=? AND reader=? RETURNING *""",
                (*fields(db, data), utc_now_iso(), exam_id, data.reader)).fetchone()
        except sqlite3.IntegrityError:
            duplicate()
        if row is None:
            raise AppError(404, "NOT_FOUND", "考试不存在")
        return dict(row)


@router.delete("/{exam_id}")
def remove(exam_id: str, reader: Reader, request: Request):
    store = request.app.state.store
    with store._lock, store._conn as db:
        if not db.execute("DELETE FROM exam_schedules WHERE exam_id=? AND reader=?", (exam_id, reader)).rowcount:
            raise AppError(404, "NOT_FOUND", "考试不存在")
        return {"deleted": True}
