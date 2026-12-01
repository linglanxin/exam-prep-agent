import re
from typing import Any

import httpx

from app.core.errors import AppError


def normalize_isbn(raw: str) -> str:
    cleaned = re.sub(r"[^0-9Xx]", "", raw).upper()
    if len(cleaned) == 10 and re.fullmatch(r"\d{9}[\dX]", cleaned):
        total = sum((10 - i) * (10 if ch == "X" else int(ch)) for i, ch in enumerate(cleaned))
        if total % 11 == 0:
            return cleaned
    elif len(cleaned) == 13 and cleaned.isdigit():
        total = sum((1 if i % 2 == 0 else 3) * int(ch) for i, ch in enumerate(cleaned))
        if total % 10 == 0:
            return cleaned
    raise AppError(400, "INVALID_ISBN", "ISBN 格式不合法（仅支持有效 ISBN-10 或 ISBN-13）")


class ISBNService:
    """Queries public book metadata and TOC only (strictly no pirated ebook scraping)."""

    def __init__(self, transport: httpx.BaseTransport | None = None) -> None:
        self._transport = transport

    def lookup_metadata(self, raw_isbn: str) -> dict[str, Any]:
        isbn = normalize_isbn(raw_isbn)
        title: str | None = None
        chapters: list[dict[str, Any]] = []

        with httpx.Client(timeout=10.0, transport=self._transport) as client:
            # 1. OpenLibrary public metadata + table_of_contents
            try:
                ol_resp = client.get(
                    "https://openlibrary.org/api/books",
                    params={"bibkeys": f"ISBN:{isbn}", "format": "json", "jscmd": "data"},
                )
                if ol_resp.status_code == 200:
                    data = ol_resp.json().get(f"ISBN:{isbn}")
                    if isinstance(data, dict):
                        title = data.get("title")
                        for idx, item in enumerate(data.get("table_of_contents") or [], start=1):
                            ch_title = str(item.get("title", "")).strip()
                            if ch_title:
                                chapters.append({"title": ch_title, "order_no": idx, "parent_id": None})
            except httpx.HTTPError:
                pass

            # 2. Google Books public metadata fallback when title still missing
            if not title:
                try:
                    gb_resp = client.get(
                        "https://www.googleapis.com/books/v1/volumes",
                        params={"q": f"isbn:{isbn}"},
                    )
                    if gb_resp.status_code == 200:
                        items = gb_resp.json().get("items") or []
                        if items:
                            title = (items[0].get("volumeInfo") or {}).get("title")
                except httpx.HTTPError:
                    pass

        return {
            "isbn": isbn,
            "book_title": title,
            "chapters": chapters,
            "needs_toc_fallback": len(chapters) == 0,
        }
