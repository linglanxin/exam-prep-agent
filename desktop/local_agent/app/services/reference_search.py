"""Public references through the MediaWiki Action API. No user credentials or course metadata."""
import re
from urllib.parse import quote

import httpx
from bs4 import BeautifulSoup


_SKIP = frozenset("""
    对比 比较 区别 联系 概念 定义 原理 特点 方法 步骤 意义 关系 异同 差异 什么样 哪些
    difference differences between compare comparison define definition meaning
    what who where which explain why when how is are does do the of an and for in to about please can you using
    什么 如何 为什么 请问 解释 一下 介绍 说明 分析 这个 具体 详细 简述 以及 作用 工作 一个 过程 通过 可以 举例 了解 是什么
""".split())


def search_terms(question: str) -> list[str]:
    text = question[:1000].casefold()
    if re.search(r"[\u4e00-\u9fff]", text):
        try:
            import jieba
            words = jieba.cut(text)
        except ImportError:
            words = re.findall(r"\w+",text)
    else:
        words = re.findall(r"[a-z][a-z0-9+#-]*", text)
    meaningful = (
        word for word in words
        if 2 <= len(word) <= 32 and word not in _SKIP
        and re.search(r"[a-z\u4e00-\u9fff]", word)
    )
    return list(dict.fromkeys(meaningful))[:5]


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
    return _rank_results(question, terms, rows)


def _rank_results(question: str, terms: list[str], rows: list[dict]) -> list[dict[str, str]]:
    ranked = []
    # For a two-way comparison, two exact entries can cover the pair together.
    paired = {}
    compare = len(terms) == 2 and re.search(r"对比|比较|区别|异同|compare|difference", question, re.I)
    minimum = min(len(terms), max(2, (len(terms) + 1) // 2))
    for row in rows:
        title = row["title"].strip()
        snippet = BeautifulSoup(row.get("snippet", ""), "html.parser").get_text().strip()[:900]
        normalized = title.casefold()
        if len(snippet) < 15 or not any(term in normalized for term in terms):
            continue
        haystack = normalized + " " + snippet.casefold()
        matches = sum(term in haystack for term in terms)
        entry = {
            "title": title + " · 中文维基百科",
            "url": "https://zh.wikipedia.org/wiki/" + quote(title.replace(" ", "_"), safe=""),
            "snippet": snippet,
        }
        if compare:
            for term in terms:
                if normalized in (term, term + "树"):
                    paired[term] = entry
        if matches >= minimum:
            exact = "".join(normalized.split()) == "".join(terms)
            ranked.append((matches, exact, entry))
    if len(paired) == 2:
        return [paired[term] for term in terms]
    ranked.sort(key=lambda item: item[:2], reverse=True)
    exact_entries = [entry for _, exact, entry in ranked if exact]
    return exact_entries or [entry for _, _, entry in ranked]
