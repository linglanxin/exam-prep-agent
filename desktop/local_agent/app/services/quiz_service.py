import base64
import json
import re
from typing import Any

from app.core.config import Settings
from app.core.errors import AppError
from app.db.local_store import LocalStore
from app.services.embedding_client import EmbeddingClient
from app.services.llm_router import LLMRouter
from app.services.tutor_agent import build_sources

VALID_MASTERY = ("unattempted", "wrong", "partial", "mastered")


def _extract_objective_key(reference_answer_md: str) -> str:
    """Extract canonical choice letters (e.g., B or AC) or trimmed answer from cached reference."""
    text = reference_answer_md.strip()
    m = re.search(r"(?:正确答案|答案|参考答案)[：:\s]*([A-Fa-f]+)", text)
    if m:
        return "".join(sorted(set(m.group(1).upper())))
    if re.fullmatch(r"[A-Fa-f]+", text):
        return "".join(sorted(set(text.upper())))
    return text.lower()


def _normalize_objective_answer(user_answer: str, question_type: str) -> str:
    cleaned = user_answer.strip()
    if question_type in ("choice", "multi_choice"):
        letters = re.findall(r"[A-Fa-f]", cleaned.upper())
        if letters:
            return "".join(sorted(set(letters)))
    return cleaned.lower()


class QuizService:
    """Handles anti-spoiler question listing and online/offline grading with local explanation caching."""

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

    def list_questions(
        self,
        subject_id: str,
        *,
        chapter_id: str | None = None,
        wrong_only: bool = False,
        reveal_cached: bool = False,
    ) -> list[dict[str, Any]]:
        if not self.store.get_subject(subject_id):
            raise AppError(404, "NOT_FOUND", "学科不存在")

        rows = self.store.list_exam_questions(subject_id, chapter_id=chapter_id, wrong_only=wrong_only)
        items: list[dict[str, Any]] = []
        for r in rows:
            qid = r["question_id"]
            fig_rels: list[str] = json.loads(r["figure_urls_json"])
            has_cached = bool(r["reference_answer_md"] or r["last_feedback_md"])
            items.append(
                {
                    "question_id": qid,
                    "subject_id": r["subject_id"],
                    "chapter_id": r["chapter_id"],
                    "question_type": r["question_type"],
                    "stem_md": r["stem_md"],
                    "options": json.loads(r["options_json"]),
                    "figure_urls": [f"/local/files/figure/{qid}/{idx}" for idx in range(len(fig_rels))],
                    "has_cached_answer": has_cached,
                    "reference_answer_md": r["reference_answer_md"] if reveal_cached else None,
                    "last_feedback_md": r["last_feedback_md"] if reveal_cached else None,
                    "mastery_level": r["mastery_level"],
                }
            )
        return items

    def submit_answer(
        self,
        question_id: str,
        *,
        user_answer: str,
        answer_image_base64: str | None = None,
        offline_local_grade: bool = False,
    ) -> dict[str, Any]:
        question = self.store.get_exam_question(question_id)
        if not question:
            raise AppError(404, "NOT_FOUND", "题目不存在")

        qtype = question["question_type"]
        if offline_local_grade or (
            not self.llm_router.has_api_key()
            and self.llm_router._reasoning_fn is None
            and self.llm_router._completion_fn is None
        ):
            return self._grade_offline(question, user_answer)

        # Online AI grading with question stem, cropped figures, optional answer image, and course context.
        images: list[bytes] = []
        fig_rels: list[str] = json.loads(question["figure_urls_json"])
        for rel in fig_rels:
            path = self.store.resolve_safe_rel_path(rel)
            if path.exists():
                images.append(path.read_bytes())

        if answer_image_base64:
            raw = answer_image_base64.strip()
            if "," in raw and raw.lower().startswith("data:"):
                raw = raw.split(",", 1)[1]
            try:
                images.append(base64.b64decode(raw))
            except Exception as exc:
                raise AppError(400, "INVALID_REQUEST", "answer_image_base64 解码失败") from exc

        q_vec = None
        if self.embedding_client._embed_fn is not None or self.settings.cloud_auth_token:
            q_vec = self.embedding_client.embed_texts([question["stem_md"]])[0]
        hits = self.store.search_chunks_hybrid(question["subject_id"], question["stem_md"], q_vec, top_k=3)
        sources = build_sources(hits)
        ctx_text = "\n".join(f"[{s['ref_id']}] {s['filename']} P{s['preview_page_no']}: {s['snippet']}" for s in sources)

        system_prompt = (
            "你是大学课程批改助教。请结合题干、题目配图与本校课件，批改学生作答并给出标准解析。"
            '请尽量返回 JSON: {"is_correct": true/false, "score_pct": 0-100, '
            '"mastery_level": "wrong|partial|mastered", "feedback_md": "...", "reference_answer_md": "..."}'
        )
        user_prompt = (
            f"题型：{qtype}\n题干：{question['stem_md']}\n"
            f"关联本校课件：\n{ctx_text or '(无)'}\n"
            f"学生作答：{user_answer}"
        )
        raw_reply = self.llm_router.complete_reasoning(system_prompt, user_prompt, images=images or None)

        parsed = self._parse_grading_reply(raw_reply, question.get("reference_answer_md"))
        self.store.update_question_grading(
            question_id,
            user_answer=user_answer,
            feedback_md=parsed["feedback_md"],
            reference_answer_md=parsed["reference_answer_md"],
            mastery_level=parsed["mastery_level"],
        )
        return {
            "question_id": question_id,
            "is_correct": parsed["is_correct"],
            "score_pct": parsed["score_pct"],
            "mastery_level": parsed["mastery_level"],
            "feedback_md": parsed["feedback_md"],
            "reference_answer_md": parsed["reference_answer_md"],
            "sources": sources,
        }

    def _grade_offline(self, question: dict[str, Any], user_answer: str) -> dict[str, Any]:
        cached_ref = question.get("reference_answer_md")
        qtype = question["question_type"]
        if not cached_ref:
            raise AppError(
                422,
                "VALIDATION_ERROR",
                "该题尚无本地缓存参考答案，离线模式仅支持已缓存答案的客观题本地判分",
            )
        if qtype not in ("choice", "multi_choice", "fill_blank"):
            raise AppError(
                422,
                "VALIDATION_ERROR",
                "主观题需要联网 AI 批改；离线模式下请点击“离线查看已缓存解析”自行核对",
            )

        expected = _extract_objective_key(cached_ref)
        actual = _normalize_objective_answer(user_answer, qtype)
        is_correct = bool(expected) and actual == expected
        score_pct = 100 if is_correct else 0
        mastery = "mastered" if is_correct else "wrong"
        feedback = (
            "离线本地判分：回答正确。"
            if is_correct
            else f"离线本地判分：回答有误（你的作答：{user_answer.strip()}，参考答案见下方缓存解析）。"
        )
        self.store.update_question_grading(
            question["question_id"],
            user_answer=user_answer,
            feedback_md=feedback,
            reference_answer_md=cached_ref,
            mastery_level=mastery,
        )
        return {
            "question_id": question["question_id"],
            "is_correct": is_correct,
            "score_pct": score_pct,
            "mastery_level": mastery,
            "feedback_md": feedback,
            "reference_answer_md": cached_ref,
            "sources": [],
        }

    @staticmethod
    def _parse_grading_reply(raw_reply: str, existing_ref: str | None) -> dict[str, Any]:
        match = re.search(r"\{.*\}", raw_reply, re.DOTALL)
        if match:
            try:
                data = json.loads(match.group(0))
                is_correct = bool(data.get("is_correct", False))
                score_pct = int(data.get("score_pct", 100 if is_correct else 0))
                score_pct = max(0, min(100, score_pct))
                mastery = str(data.get("mastery_level", "")).strip()
                if mastery not in VALID_MASTERY:
                    mastery = "mastered" if score_pct >= 85 else ("partial" if score_pct >= 40 else "wrong")
                feedback_md = str(data.get("feedback_md") or raw_reply).strip()
                reference_answer_md = str(data.get("reference_answer_md") or existing_ref or feedback_md).strip()
                return {
                    "is_correct": is_correct,
                    "score_pct": score_pct,
                    "mastery_level": mastery,
                    "feedback_md": feedback_md,
                    "reference_answer_md": reference_answer_md,
                }
            except (json.JSONDecodeError, ValueError, TypeError):
                pass

        return {
            "is_correct": False,
            "score_pct": 50,
            "mastery_level": "partial",
            "feedback_md": raw_reply.strip() or "已完成批改",
            "reference_answer_md": existing_ref or raw_reply.strip() or "参考解析已缓存",
        }
