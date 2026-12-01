import base64
import re
from typing import Any

from app.core.config import Settings
from app.core.errors import AppError
from app.db.local_store import LocalStore
from app.services.embedding_client import EmbeddingClient
from app.services.llm_router import LLMRouter

CONCEPT_HIT_THRESHOLD = 0.45
SOLVE_LOCAL_HIT_THRESHOLD = 0.65
WEB_SUPPLEMENT_BANNER = "[⚠ 本校已导入资料未涵盖 · 以下基于联网核实补充，考试口径请以老师为准]"
NO_WEB_SEARCH_BANNER = "[⚠ 本校已导入资料未涵盖 · 当前所选 API 供应商不支持联网核实]"
NO_WEB_SEARCH_MESSAGE = "当前所选 API 供应商不支持联网核实，请切换至支持联网的模型或补充对应课件"

CITATION_PATTERN = re.compile(r"\[(S\d+)\]")


def build_sources(hits: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Convert retrieved local chunks into locked S1..S6 structured citation items."""
    sources: list[dict[str, Any]] = []
    for idx, hit in enumerate(hits[:6], start=1):
        snippet = str(hit["content"]).strip()
        if len(snippet) > 220:
            snippet = snippet[:220] + "..."
        sources.append(
            {
                "ref_id": f"S{idx}",
                "material_id": hit["material_id"],
                "filename": hit["filename"],
                "preview_page_no": int(hit["preview_page_no"]),
                "chunk_id": hit["chunk_id"],
                "snippet": snippet,
            }
        )
    return sources


def validate_and_clean_citations(answer_md: str, sources: list[dict[str, Any]]) -> str:
    """Ensure every [Sn] citation marker appearing in answer_md exists in sources."""
    valid_refs = {item["ref_id"] for item in sources}

    def _replace(match: re.Match[str]) -> str:
        ref_id = match.group(1)
        return f"[{ref_id}]" if ref_id in valid_refs else ""

    cleaned = CITATION_PATTERN.sub(_replace, answer_md)
    return re.sub(r"[ \t]{2,}", " ", cleaned).strip()


def _decode_optional_image(image_base64: str | None) -> list[bytes] | None:
    if not image_base64:
        return None
    raw = image_base64.strip()
    if "," in raw and raw.lower().startswith("data:"):
        raw = raw.split(",", 1)[1]
    try:
        return [base64.b64decode(raw)]
    except Exception as exc:
        raise AppError(400, "INVALID_REQUEST", "image_base64 解码失败") from exc


def _format_sources_context(sources: list[dict[str, Any]]) -> str:
    if not sources:
        return "(暂无命中本校课件切片)"
    lines = [
        f"[{s['ref_id']}] {s['filename']}（第 {s['preview_page_no']} 页）：{s['snippet']}"
        for s in sources
    ]
    return "\n".join(lines)


class TutorAgent:
    """Course-grounded tutor supporting concept Q&A, 3-tier problem solving, and Mode B prompt packing."""

    def __init__(
        self,
        *,
        store: LocalStore,
        settings: Settings,
        llm_router: LLMRouter,
        embedding_client: EmbeddingClient,
    ) -> None:
        self.store = store
        self.settings = settings
        self.llm_router = llm_router
        self.embedding_client = embedding_client

    def _retrieve_top6(
        self,
        subject_id: str,
        query: str,
        chapter_id: str | None = None,
    ) -> tuple[list[dict[str, Any]], float]:
        q_vec = None
        if self.embedding_client._embed_fn is not None or self.settings.cloud_auth_token:
            q_vec = self.embedding_client.embed_texts([query])[0]
        hits = self.store.search_chunks_hybrid(
            subject_id,
            query,
            q_vec,
            top_k=6,
            chapter_id=chapter_id,
        )
        top_score = float(hits[0]["score"]) if hits else 0.0
        return hits, top_score

    def chat(
        self,
        subject_id: str,
        *,
        mode: str,
        query: str,
        image_base64: str | None = None,
        chapter_id: str | None = None,
    ) -> dict[str, Any]:
        subject = self.store.get_subject(subject_id)
        if not subject:
            raise AppError(404, "NOT_FOUND", "学科不存在")
        if mode not in ("concept", "solve_problem"):
            raise AppError(400, "INVALID_REQUEST", f"不支持的对话模式: {mode}")
        if not query.strip():
            raise AppError(400, "INVALID_REQUEST", "问题内容不能为空")

        images = _decode_optional_image(image_base64)
        hits, top_score = self._retrieve_top6(subject_id, query, chapter_id=chapter_id)
        sources = build_sources(hits)

        if mode == "concept":
            return self._handle_concept(subject, query, sources, top_score, images)
        return self._handle_solve_problem(subject, query, sources, top_score, images)

    def _handle_concept(
        self,
        subject: dict[str, Any],
        query: str,
        sources: list[dict[str, Any]],
        top_score: float,
        images: list[bytes] | None,
    ) -> dict[str, Any]:
        if top_score >= CONCEPT_HIT_THRESHOLD and sources:
            system_prompt = (
                f"你是中国大学课程《{subject['name']}》的本校助教。"
                "请严格依据下方编号为 S1-S6 的本校课件切片作答，正文中只能使用 [S1]、[S2] 等引用标记，"
                "严禁在正文中编造文件名、页码或未出现在引用中的编号。"
            )
            user_prompt = f"本校课件参考：\n{_format_sources_context(sources)}\n\n学生问题：{query}"
            raw_answer = self.llm_router.complete_reasoning(system_prompt, user_prompt, images=images)
            answer_md = validate_and_clean_citations(raw_answer, sources)
            return {
                "answer_md": answer_md,
                "badge": "local_slides",
                "top_score": round(top_score, 4),
                "warning_banner": None,
                "sources": sources,
                "web_sources": [],
            }

        # Concept miss (< 0.45): strictly forbid pure model world-knowledge answering.
        if not self.llm_router.supports_web_search():
            return {
                "answer_md": NO_WEB_SEARCH_MESSAGE,
                "badge": "web_search_unavailable",
                "top_score": round(top_score, 4),
                "warning_banner": NO_WEB_SEARCH_BANNER,
                "sources": [],
                "web_sources": [],
            }

        search_terms = " ".join(filter(None, [subject.get("book_title"), subject["name"], query]))
        web_sources = self.llm_router.web_search(search_terms)
        if not web_sources:
            return {
                "answer_md": (
                    f"{WEB_SUPPLEMENT_BANNER}\n\n"
                    "已自动联网核实，但暂未检索到权威公开补充资料，建议先上传对应章节课件后再提问。"
                ),
                "badge": "web_verified_supplement",
                "top_score": round(top_score, 4),
                "warning_banner": WEB_SUPPLEMENT_BANNER,
                "sources": [],
                "web_sources": [],
            }

        web_ctx = "\n".join(
            f"- {w.get('title', '参考资料')} ({w.get('url', '')}): {w.get('snippet', '')}"
            for w in web_sources
        )
        system_prompt = (
            f"你是中国大学课程《{subject['name']}》的助教。本校已导入课件未覆盖该概念，"
            "请严格基于以下联网核实到的权威资料整理简洁准确的解答，并在结论处提醒考试口径以任课老师为准。"
        )
        user_prompt = f"联网核实资料：\n{web_ctx}\n\n学生问题：{query}"
        synthesized = self.llm_router.complete_reasoning(system_prompt, user_prompt, images=images).strip()
        if not synthesized.startswith(WEB_SUPPLEMENT_BANNER):
            synthesized = f"{WEB_SUPPLEMENT_BANNER}\n\n{synthesized}"
        return {
            "answer_md": synthesized,
            "badge": "web_verified_supplement",
            "top_score": round(top_score, 4),
            "warning_banner": WEB_SUPPLEMENT_BANNER,
            "sources": [],
            "web_sources": web_sources,
        }

    def _handle_solve_problem(
        self,
        subject: dict[str, Any],
        query: str,
        sources: list[dict[str, Any]],
        top_score: float,
        images: list[bytes] | None,
    ) -> dict[str, Any]:
        # Tier 1: direct hit in local course slides / example bank.
        if top_score >= SOLVE_LOCAL_HIT_THRESHOLD and sources:
            system_prompt = (
                f"你是课程《{subject['name']}》的解题助教。请严格参考本校课件例题 S1-S6 给出完整解答，"
                "正文仅使用 [S1]、[S2] 标记引用，且必须输出明确的最终答案。"
            )
            user_prompt = f"本校课件与例题：\n{_format_sources_context(sources)}\n\n题目：{query}"
            raw = self.llm_router.complete_reasoning(system_prompt, user_prompt, images=images)
            answer_md = validate_and_clean_citations(raw, sources)
            return {
                "answer_md": answer_md,
                "badge": "local_slides",
                "top_score": round(top_score, 4),
                "warning_banner": None,
                "sources": sources,
                "web_sources": [],
            }

        # Tier 2: silent automatic web search prioritizing public solution sites (CSDN / cnblogs).
        if self.llm_router.supports_web_search():
            search_query = f"{subject['name']} {query} 题解 site:csdn.net OR site:cnblogs.com"
            web_sources = self.llm_router.web_search(search_query)
            if web_sources:
                web_ctx = "\n".join(
                    f"- {w.get('title', '公开题解')} ({w.get('url', '')}): {w.get('snippet', '')}"
                    for w in web_sources
                )
                system_prompt = (
                    f"你是课程《{subject['name']}》的解题助教。请结合公开题解与本校课件符号体系，"
                    "核验每一步推导并给出清晰的最终答案；若引用本校课件仅使用 [S1]、[S2]。"
                )
                user_prompt = (
                    f"本校相关切片：\n{_format_sources_context(sources)}\n\n"
                    f"公开题解检索结果：\n{web_ctx}\n\n"
                    f"题目：{query}"
                )
                raw = self.llm_router.complete_reasoning(system_prompt, user_prompt, images=images)
                answer_md = validate_and_clean_citations(raw, sources)
                return {
                    "answer_md": answer_md,
                    "badge": "web_search",
                    "top_score": round(top_score, 4),
                    "warning_banner": None,
                    "sources": sources,
                    "web_sources": web_sources,
                }

        # Tier 3: theorem- and symbol-constrained derivation guaranteeing an explicit final answer.
        system_prompt = (
            f"你是课程《{subject['name']}》的解题助教。请在本校课件定理、定义与符号约束下，"
            "完成严谨分步推演，并在末尾给出明确的【最终答案】；引用本校课件仅使用 [S1]、[S2]。"
        )
        user_prompt = f"本校课件约束上下文：\n{_format_sources_context(sources)}\n\n题目：{query}"
        raw = self.llm_router.complete_reasoning(system_prompt, user_prompt, images=images)
        answer_md = validate_and_clean_citations(raw, sources)
        return {
            "answer_md": answer_md,
            "badge": "model_derived",
            "top_score": round(top_score, 4),
            "warning_banner": None,
            "sources": sources,
            "web_sources": [],
        }

    def build_prompt_pack(
        self,
        subject_id: str,
        *,
        mode: str,
        query: str,
        chapter_id: str | None = None,
    ) -> dict[str, Any]:
        """Mode B: assemble copy-ready prompt pack using local retrieval WITHOUT requiring any user LLM API key."""
        subject = self.store.get_subject(subject_id)
        if not subject:
            raise AppError(404, "NOT_FOUND", "学科不存在")
        if mode not in ("concept", "solve_problem"):
            raise AppError(400, "INVALID_REQUEST", f"不支持的对话模式: {mode}")
        if not query.strip():
            raise AppError(400, "INVALID_REQUEST", "问题内容不能为空")

        hits, _top_score = self._retrieve_top6(subject_id, query, chapter_id=chapter_id)
        sources = build_sources(hits)

        mode_hint = (
            "请以【概念问答】模式作答：严格遵循下方本校课件定义与口径，并标注引用 [S1]、[S2]。"
            if mode == "concept"
            else "请以【解题目】模式作答：结合本校课件定理与符号体系逐步推演，并给出明确最终答案。"
        )

        prompt_sections = [
            f"你是一名中国大学课程《{subject['name']}》的本校助教。{mode_hint}",
            "--- 本校命中课件原文（含页码） ---",
            _format_sources_context(sources),
            "--- 学生问题 ---",
            query.strip(),
        ]
        return {
            "prompt_text": "\n\n".join(prompt_sections),
            "sources": sources,
        }
