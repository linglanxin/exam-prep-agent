"""Public references through the MediaWiki Action API. No user credentials or course metadata."""
import re
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup


def search_terms(question: str) -> list[str]:
    skip = set("what who where which explain why when how is are does do the of an and for in to about please can you using 什么 如何 为什么 请问 解释 一下 介绍 说明 分析 这个 具体 详细 简述 以及 作用 工作 一个 过程 通过 可以 举例 了解 是什么".split())
    text = question[:1000].casefold()
    if re.search(r"[\u4e00-\u9fff]", text):
        try:
            import jieba
            words = jieba.cut(text)
        except ImportError:
            words = re.findall(r"\w+",text)
    else:
        words = re.findall(r"[a-z][a-z0-9+#-]*", text)
    return list(dict.fromkeys(w for w in words if 2<=len(w)<=32 and w not in skip
                              and re.search(r"[a-z\u4e00-\u9fff]",w)))[:5]


def wikipedia(_config, question: str, *, transport=None) -> list[dict[str, str]]:
    terms = search_terms(question)
    text = " ".join(terms)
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
        matches = sum(t in haystack for t in terms)
        if not title or len(snippet)<15 or matches < min(3,len(terms)) or terms[0] not in haystack:
            continue
        results.append({"title":title + " · 中文维基百科",
                        "url":"https://zh.wikipedia.org/wiki/" + quote(title.replace(" ","_"),safe=""),
                        "snippet":snippet[:900]})
    exact = [row for row in results if row["title"].split(" · ")[0].casefold()=="".join(terms or [text]).casefold()]
    return exact or [row for row in results if any(t.casefold() in row["title"].casefold() for t in (terms or [text]))]
