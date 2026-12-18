"""Chinese query terms for the existing scoped SQLite retrieval."""
import re

_FILLER = set("什么 为什么 哪些 哪个 怎样 如何 请问 请 解释 解释一下 一下 介绍 简述 说明 分析 这个 这段 这里 这些 这种 意思 含义 是 有 的 了 吗 呢 啊 是什么".split())


def concepts(query: str) -> list[str]:
    if not re.search(r"[\u4e00-\u9fff]", query) or len(query) > 256:
        return []
    try:
        import jieba
    except ImportError:
        # Retain literal/FTS search without inventing token matches.
        return []
    terms = list(dict.fromkeys(
        t for t in jieba.cut(query.casefold()) if t not in _FILLER and re.search(r"\w", t)
    ))
    # A partial match on a long question cannot establish relevance.
    if not terms or len(terms) > 8 or max(map(len, terms)) < 2:
        return []
    return terms


def refers_to_excerpt(query: str) -> bool:
    return bool(re.fullmatch(
        r"(?:请|能否|帮我|麻烦){0,3}(?:解释|讲解|说明|分析|翻译|概括|总结|推导)(?:一下|下)?"
        r"(?:这(?:个|段|句|里|部分|条|道)?|所选|选中|划选|上述|上面|选区)?"
        r"(?:的)?(?:原文|内容|文字|话|公式|定义|段落|概念|意思|题目|步骤)?"
        r"(?:的)?(?:物理意义|意义|意思|含义|推导过程)?[。？?！!]*",
        re.sub(r"\s+", "", query)
    ))
