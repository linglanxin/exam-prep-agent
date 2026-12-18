"""Public references through the MediaWiki Action API. No user credentials or course metadata."""
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup

from app.db.lexical import concepts


def wikipedia(_config, question: str, *, transport=None) -> list[dict[str, str]]:
    terms = concepts(question)
    text = " ".join(terms) if terms else question.strip()
    if len(text) < 2 or len(text) > 200:
        return []
    with httpx.Client(transport=transport, timeout=8, follow_redirects=False,
                      headers={"User-Agent":"ExamPrepAgent/1.0 (https://github.com/linglanxin/exam-prep-agent)"}) as client:
        response = client.get("https://zh.wikipedia.org/w/api.php", params={
            "action":"query", "list":"search", "srsearch":text, "srlimit":5,
            "srnamespace":0, "format":"json", "variant":"zh-cn",
        })
        response.raise_for_status()
        rows = response.json()["query"]["search"]
    results = []
    for row in rows:
        title = row["title"].strip()
        snippet = BeautifulSoup(row.get("snippet",""), "html.parser").get_text().strip()
        haystack = (title + snippet).casefold()
        if not title or len(snippet)<15 or not all(t.casefold() in haystack for t in (terms or [text])):
            continue
        results.append({"title":title + " · 中文维基百科",
                        "url":"https://zh.wikipedia.org/wiki/" + quote(title.replace(" ","_"),safe=""),
                        "snippet":snippet[:900]})
    exact = [row for row in results if row["title"].split(" · ")[0].casefold()=="".join(terms or [text]).casefold()]
    return exact or [row for row in results if any(t.casefold() in row["title"].casefold() for t in (terms or [text]))]
