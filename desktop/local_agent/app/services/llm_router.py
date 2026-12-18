import base64
import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any, Callable

import httpx

from app.core.crypto import SecretBox
from app.core.errors import AppError
from app.core.material_organization import local_category
from app.db.local_store import LocalStore

PROVIDER_DEFAULTS: dict[str, dict[str, Any]] = {
    "deepseek": {
        "base_url": "https://api.deepseek.com",
        "fast_model": "deepseek-flash",
        "reasoning_model": "deepseek-v4-pro",
        "supports_web_search": True,
    },
    "openai": {
        "base_url": "https://api.openai.com/v1",
        "fast_model": "gpt-4o-mini",
        "reasoning_model": "gpt-4o",
        "supports_web_search": False,
    },
    "anthropic": {
        "base_url": "https://api.anthropic.com",
        "fast_model": "claude-3-5-haiku-latest",
        "reasoning_model": "claude-3-7-sonnet-latest",
        "supports_web_search": False,
    },
    "gemini": {
        "base_url": "https://generativelanguage.googleapis.com",
        "fast_model": "gemini-2.5-flash",
        "reasoning_model": "gemini-2.5-pro",
        "supports_web_search": True,
    },
    "custom_openai": {
        "base_url": "",
        "fast_model": "",
        "reasoning_model": "",
        "supports_web_search": False,
    },
}

VALID_CATEGORIES = ("textbook", "slides", "exam_paper", "examples", "syllabus", "notes")


def mask_api_key(api_key: str) -> str | None:
    if not api_key:
        return None
    if len(api_key) <= 8:
        return "****"
    return f"{api_key[:3]}****{api_key[-4:]}"


@dataclass
class LLMRuntimeConfig:
    provider: str
    api_key: str
    base_url: str
    fast_model: str
    reasoning_model: str
    supports_web_search: bool


class LLMRouter:
    """Multi-provider BYOK router with Fernet-encrypted key persistence and Mode B safe fallback."""

    CONFIG_KEY = "llm_settings_json"

    def __init__(
        self,
        store: LocalStore,
        secret_box: SecretBox,
        tester: Callable[[LLMRuntimeConfig], bool] | None = None,
        completion_fn: Callable[[LLMRuntimeConfig, str, str, list[bytes] | None], str] | None = None,
        reasoning_fn: Callable[[LLMRuntimeConfig, str, str, list[bytes] | None], str] | None = None,
        web_search_fn: Callable[[LLMRuntimeConfig, str], list[dict[str, str]]] | None = None,
    ) -> None:
        self.store = store
        self.secret_box = secret_box
        self._tester = tester
        self._completion_fn = completion_fn
        self._reasoning_fn = reasoning_fn
        self._web_search_fn = web_search_fn

    def has_api_key(self) -> bool:
        return bool(self.load_runtime_config().api_key)

    def supports_web_search(self) -> bool:
        return self._web_search_fn is not None and self.load_runtime_config().supports_web_search

    def load_runtime_config(self) -> LLMRuntimeConfig:
        raw = self.store.get_config(self.CONFIG_KEY)
        if not raw:
            d = PROVIDER_DEFAULTS["deepseek"]
            return LLMRuntimeConfig(
                provider="deepseek",
                api_key="",
                base_url=d["base_url"],
                fast_model=d["fast_model"],
                reasoning_model=d["reasoning_model"],
                supports_web_search=bool(d["supports_web_search"]),
            )
        data = json.loads(raw)
        provider = data.get("provider", "deepseek")
        defaults = PROVIDER_DEFAULTS.get(provider, PROVIDER_DEFAULTS["deepseek"])
        enc_key = data.get("api_key_enc", "")
        api_key = self.secret_box.decrypt(enc_key) if enc_key else ""
        return LLMRuntimeConfig(
            provider=provider,
            api_key=api_key,
            base_url=data.get("base_url") or defaults["base_url"],
            fast_model=data.get("fast_model") or defaults["fast_model"],
            reasoning_model=data.get("reasoning_model") or defaults["reasoning_model"],
            supports_web_search=bool(data.get("supports_web_search", defaults["supports_web_search"])),
        )

    @staticmethod
    def source_id(cfg):
        return hashlib.sha256(f"{cfg.provider}\n{cfg.base_url}\n{cfg.reasoning_model}".encode()).hexdigest()

    @staticmethod
    def accepts_image(cfg):
        if cfg.provider == "deepseek":
            return cfg.base_url.rstrip("/") in ("https://api.deepseek.com", "https://api.deepseek.com/v1")
        return (cfg.provider == "openai" and cfg.base_url.rstrip("/") == PROVIDER_DEFAULTS["openai"]["base_url"]
                and cfg.reasoning_model in {"gpt-4.1", "gpt-4o"})

    def get_public_settings(self) -> dict[str, Any]:
        cfg = self.load_runtime_config()
        return {
            "has_api_key": bool(cfg.api_key),
            "source_id": self.source_id(cfg),
            "accepts_image": self.accepts_image(cfg),
            "provider": cfg.provider,
            "base_url": cfg.base_url,
            "fast_model": cfg.fast_model,
            "reasoning_model": cfg.reasoning_model,
            "supports_web_search": self.supports_web_search(),
            "api_key_masked": mask_api_key(cfg.api_key),
        }

    def save_settings(self, payload: dict[str, Any]) -> dict[str, Any]:
        provider = str(payload.get("provider", "deepseek")).strip()
        if provider not in PROVIDER_DEFAULTS:
            raise AppError(400, "INVALID_REQUEST", f"不支持的供应商: {provider}")

        defaults = PROVIDER_DEFAULTS[provider]
        existing = self.load_runtime_config()
        raw_key = payload.get("api_key")
        api_key = raw_key.strip() if isinstance(raw_key, str) and raw_key.strip() else existing.api_key

        base_url = (payload.get("base_url") or defaults["base_url"]).strip()
        if not raw_key or not str(raw_key).strip():
            if (provider, base_url) != (existing.provider, existing.base_url):
                api_key = ""
        if provider == "custom_openai" and not base_url:
            raise AppError(400, "INVALID_REQUEST", "custom_openai 必须填写 base_url")

        fast_model = (payload.get("fast_model") or defaults["fast_model"]).strip()
        reasoning_model = (payload.get("reasoning_model") or defaults["reasoning_model"]).strip()
        if provider == "deepseek" and not {fast_model, reasoning_model} <= {"deepseek-flash", "deepseek-v4-pro"}:
            raise AppError(400, "INVALID_REQUEST", "请使用受支持的 DeepSeek 模型")
        raw_web = payload.get("supports_web_search")
        supports_web = bool(defaults["supports_web_search"] if raw_web is None else raw_web)

        runtime = LLMRuntimeConfig(
            provider=provider,
            api_key=api_key,
            base_url=base_url,
            fast_model=fast_model,
            reasoning_model=reasoning_model,
            supports_web_search=supports_web,
        )

        connected = False
        if payload.get("test_connection") and api_key:
            connected = self.test_connectivity(runtime)

        stored = {
            "provider": runtime.provider,
            "api_key_enc": self.secret_box.encrypt(runtime.api_key) if runtime.api_key else "",
            "base_url": runtime.base_url,
            "fast_model": runtime.fast_model,
            "reasoning_model": runtime.reasoning_model,
            "supports_web_search": runtime.supports_web_search,
        }
        self.store.set_config(self.CONFIG_KEY, json.dumps(stored, ensure_ascii=False))

        return {
            "saved": True,
            "connected": connected,
            "has_api_key": bool(runtime.api_key),
            "base_url": runtime.base_url,
            "source_id": self.source_id(runtime),
            "accepts_image": self.accepts_image(runtime),
            "provider": runtime.provider,
            "fast_model": runtime.fast_model,
            "reasoning_model": runtime.reasoning_model,
            "supports_web_search": self.supports_web_search(),
            "api_key_masked": mask_api_key(runtime.api_key),
        }

    def test_connectivity(self, runtime: LLMRuntimeConfig) -> bool:
        if not runtime.api_key:
            return False
        if self._tester is not None:
            return bool(self._tester(runtime))
        try:
            if runtime.provider in ("deepseek", "openai", "custom_openai"):
                url = f"{runtime.base_url.rstrip('/')}/models"
                with httpx.Client(timeout=10.0) as client:
                    resp = client.get(url, headers={"Authorization": f"Bearer {runtime.api_key}"})
                    if resp.status_code < 400:
                        return True
                    chat_url = f"{runtime.base_url.rstrip('/')}/chat/completions"
                    resp2 = client.post(
                        chat_url,
                        headers={"Authorization": f"Bearer {runtime.api_key}"},
                        json={"model": runtime.fast_model, "messages": [{"role": "user", "content": "ping"}], "max_tokens": 1},
                    )
                    if resp2.status_code < 400:
                        return True
            elif runtime.provider == "anthropic":
                with httpx.Client(timeout=10.0) as client:
                    resp = client.post(
                        f"{runtime.base_url.rstrip('/')}/v1/messages",
                        headers={"x-api-key": runtime.api_key, "anthropic-version": "2023-06-01"},
                        json={"model": runtime.fast_model, "max_tokens": 1, "messages": [{"role": "user", "content": "ping"}]},
                    )
                    if resp.status_code < 400:
                        return True
            elif runtime.provider == "gemini":
                with httpx.Client(timeout=10.0) as client:
                    resp = client.get(
                        f"{runtime.base_url.rstrip('/')}/v1beta/models",
                        params={"key": runtime.api_key},
                    )
                    if resp.status_code < 400:
                        return True
        except httpx.HTTPError as exc:
            raise AppError(502, "UPSTREAM_ERROR", f"模型连通性测试失败: {exc}") from exc
        raise AppError(502, "UPSTREAM_ERROR", "模型接口认证失败或不可达")

    def complete_fast(self, system_prompt: str, user_prompt: str, images: list[bytes] | None = None) -> str:
        cfg = self.load_runtime_config()
        if not cfg.api_key and self._completion_fn is None:
            return ""
        if self._completion_fn is not None:
            return self._completion_fn(cfg, system_prompt, user_prompt, images)

        if cfg.provider in ("deepseek", "openai", "custom_openai"):
            return self._call_openai_compat(cfg, cfg.fast_model, system_prompt, user_prompt, images, temperature=0.1)
        return ""

    def stream_reasoning(self, cfg, system_prompt, user_prompt, images, emit, cancelled):
        if cancelled.is_set():
            raise InterruptedError()
        if self._reasoning_fn or self._completion_fn or cfg.provider not in ("deepseek", "openai", "custom_openai"):
            answer = self.complete_reasoning(system_prompt, user_prompt, images)
            emit(answer)
            return answer
        if not cfg.api_key:
            raise AppError(400, "NO_API_KEY_CONFIGURED", "请先配置 API Key 或使用复制提示词")
        payload = {"model": cfg.reasoning_model, "stream": True, "messages": [
            {"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}]}
        parts = []
        if images:
            data = base64.b64encode(images[0]).decode("ascii")
            payload["messages"][1]["content"] = [
                {"type": "text", "text": user_prompt},
                {"type": "image_url", "image_url": {"url": "data:image/png;base64," + data}},
            ]
        stopped = False
        with httpx.stream("POST", cfg.base_url.rstrip("/") + "/chat/completions",
                          headers={"Authorization": f"Bearer {cfg.api_key}"}, json=payload, timeout=60.0) as resp:
            resp.raise_for_status()
            for line in resp.iter_lines():
                if cancelled.is_set():
                    raise InterruptedError()
                if not line.startswith("data:"):
                    continue
                value = line[5:].strip()
                if not value:
                    continue
                if value == "[DONE]":
                    if parts:
                        return "".join(parts)
                    break
                data = json.loads(value)
                if data.get("error"):
                    raise AppError(502, "UPSTREAM_ERROR", "回答流返回错误")
                for choice in data.get("choices", [])[:1]:
                    if choice.get("finish_reason") in ("length", "content_filter"):
                        raise AppError(502, "UPSTREAM_ERROR", "回答被截断，未完成")
                    stopped = choice.get("finish_reason") == "stop"
                    text = choice.get("delta", {}).get("content")
                    if text:
                        parts.append(text)
                        emit(text)
        if stopped and parts and not cancelled.is_set():
            return "".join(parts)
        raise AppError(502, "UPSTREAM_ERROR", "回答流异常结束，未完成")

    def complete_reasoning(
        self,
        system_prompt: str,
        user_prompt: str,
        images: list[bytes] | None = None,
    ) -> str:
        """Invoke the configured primary reasoning model (default deepseek-v4-pro)."""
        cfg = self.load_runtime_config()
        if not cfg.api_key and self._reasoning_fn is None and self._completion_fn is None:
            raise AppError(400, "NO_API_KEY_CONFIGURED", "未配置模型 API Key，请先在设置页配置或使用模式 B 打包提示词")

        if self._reasoning_fn is not None:
            return self._reasoning_fn(cfg, system_prompt, user_prompt, images)
        if self._completion_fn is not None:
            return self._completion_fn(cfg, system_prompt, user_prompt, images)

        if cfg.provider in ("deepseek", "openai", "custom_openai"):
            return self._call_openai_compat(
                cfg,
                cfg.reasoning_model,
                system_prompt,
                user_prompt,
                images,
                temperature=0.2,
            )
        if cfg.provider == "anthropic":
            with httpx.Client(timeout=60.0) as client:
                resp = client.post(
                    f"{cfg.base_url.rstrip('/')}/v1/messages",
                    headers={"x-api-key": cfg.api_key, "anthropic-version": "2023-06-01"},
                    json={
                        "model": cfg.reasoning_model,
                        "max_tokens": 2048,
                        "system": system_prompt,
                        "messages": [{"role": "user", "content": user_prompt}],
                    },
                )
                resp.raise_for_status()
                blocks = resp.json().get("content") or []
                return "\n".join(b.get("text", "") for b in blocks if b.get("type") == "text")
        if cfg.provider == "gemini":
            with httpx.Client(timeout=60.0) as client:
                resp = client.post(
                    f"{cfg.base_url.rstrip('/')}/v1beta/models/{cfg.reasoning_model}:generateContent",
                    params={"key": cfg.api_key},
                    json={"contents": [{"parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}]},
                )
                resp.raise_for_status()
                cands = resp.json().get("candidates") or []
                if cands:
                    parts = (cands[0].get("content") or {}).get("parts") or []
                    return "\n".join(p.get("text", "") for p in parts if "text" in p)
        raise AppError(502, "UPSTREAM_ERROR", f"当前供应商 {cfg.provider} 推理调用失败")

    def web_search(self, query: str) -> list[dict[str, str]]:
        """Execute provider web search when supported; returns normalized [{title, url, snippet}]."""
        cfg = self.load_runtime_config()
        if not cfg.supports_web_search:
            return []
        if self._web_search_fn is not None:
            return self._web_search_fn(cfg, query)
        # Generated URLs from completions are never evidence of a search.
        return []

    @staticmethod
    def _call_openai_compat(
        cfg: LLMRuntimeConfig,
        model: str,
        system_prompt: str,
        user_prompt: str,
        images: list[bytes] | None,
        *,
        temperature: float,
    ) -> str:
        content: Any = user_prompt
        if images:
            content = [{"type": "text", "text": user_prompt}] + [
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:image/png;base64,{base64.b64encode(img).decode('ascii')}"},
                }
                for img in images
            ]
        with httpx.Client(timeout=60.0) as client:
            resp = client.post(
                f"{cfg.base_url.rstrip('/')}/chat/completions",
                headers={"Authorization": f"Bearer {cfg.api_key}"},
                json={
                    "model": model,
                    "messages": [
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": content},
                    ],
                    "temperature": temperature,
                },
            )
            resp.raise_for_status()
            return resp.json()["choices"][0]["message"]["content"]

    def classify_material(self, filename: str, sample_text: str, chapters: list[dict[str, Any]]) -> tuple[str, str | None]:
        """Classify material into 6 categories and match a chapter_id (Mode B heuristic if no API key)."""
        cfg = self.load_runtime_config()
        if cfg.api_key or self._completion_fn is not None:
            chapter_desc = "\n".join(f"- {ch['chapter_id']}: {ch['title']}" for ch in chapters) or "(暂无章节)"
            prompt = (
                f"文件名: {filename}\n"
                f"可选章节:\n{chapter_desc}\n"
                f"正文片段:\n{sample_text[:1500]}\n\n"
                '请严格输出 JSON: {"category": "textbook|slides|exam_paper|examples|syllabus|notes", "chapter_id": "<id或null>"}'
            )
            try:
                raw = self.complete_fast("你是大学课程资料分类助手，课程总结归为 notes，只输出合法 JSON。", prompt)
            except AppError:
                raw = ""
            match = re.search(r"\{.*\}", raw, re.DOTALL)
            if match:
                try:
                    parsed = json.loads(match.group(0))
                    cat = parsed.get("category") if isinstance(parsed, dict) else None
                    cid = parsed.get("chapter_id") if isinstance(parsed, dict) else None
                    valid_cids = {ch["chapter_id"] for ch in chapters}
                    if cat in VALID_CATEGORIES:
                        return cat, cid if isinstance(cid, str) and cid in valid_cids else None
                except json.JSONDecodeError:
                    pass

        category = local_category(filename, sample_text)
        matched_cid = None
        for ch in chapters:
            if ch["title"] and ch["title"] in (filename + " " + sample_text[:600]):
                matched_cid = ch["chapter_id"]
                break
        return category, matched_cid

    def ocr_image(self, image_bytes: bytes) -> str:
        cfg = self.load_runtime_config()
        if not cfg.api_key and self._completion_fn is None:
            return ""
        return self.complete_fast(
            "请准确提取图片中的课程文字与公式（Markdown + LaTeX），不要编造。",
            "识别此页面内容：",
            images=[image_bytes],
        )

    def extract_toc_from_images(self, images_bytes: list[bytes]) -> list[dict[str, Any]]:
        cfg = self.load_runtime_config()
        if not cfg.api_key and self._completion_fn is None:
            raise AppError(422, "VALIDATION_ERROR", "未配置模型 API Key，请先配置 Key 或使用手动建课/课件归纳章节")
        raw = self.complete_fast(
            "你是教材目录识别助手，请提取图片中的章节目录，只输出 JSON 数组：[{\"title\":\"第1章 ...\",\"order_no\":1}]。",
            "请识别这些教材目录页：",
            images=images_bytes,
        )
        match = re.search(r"\[.*\]", raw, re.DOTALL)
        if not match:
            raise AppError(422, "VALIDATION_ERROR", "未能从目录图片中解析出章节结构")
        try:
            items = json.loads(match.group(0))
        except json.JSONDecodeError as exc:
            raise AppError(422, "VALIDATION_ERROR", "目录解析结果格式无效") from exc
        chapters: list[dict[str, Any]] = []
        for idx, item in enumerate(items, start=1):
            title = str(item.get("title", "")).strip()
            if title:
                chapters.append({"title": title, "order_no": int(item.get("order_no") or idx), "parent_id": None})
        if not chapters:
            raise AppError(422, "VALIDATION_ERROR", "目录图片未包含有效章节")
        return chapters

    def induce_chapters(self, subject_name: str, materials: list[dict[str, Any]], chunks: list[dict[str, Any]]) -> list[dict[str, Any]]:
        cfg = self.load_runtime_config()
        if cfg.api_key or self._completion_fn is not None:
            summary = "\n".join(f"- {m['filename']}" for m in materials[:30])
            snippets = "\n".join(f"- {c['content'][:160]}" for c in chunks[:20])
            raw = self.complete_fast(
                "你是课程知识结构归纳助手，请根据已上传课件归纳章节树，只输出 JSON 数组：[{\"title\":\"...\",\"order_no\":1}]。",
                f"课程: {subject_name}\n文件:\n{summary}\n片段:\n{snippets}",
            )
            match = re.search(r"\[.*\]", raw, re.DOTALL)
            if match:
                try:
                    items = json.loads(match.group(0))
                    out = [
                        {"title": str(it["title"]).strip(), "order_no": int(it.get("order_no") or i), "parent_id": None}
                        for i, it in enumerate(items, start=1)
                        if str(it.get("title", "")).strip()
                    ]
                    if out:
                        return out
                except (json.JSONDecodeError, KeyError):
                    pass

        # Mode B deterministic heuristic induction from filenames & headings.
        titles: list[str] = []
        seen: set[str] = set()
        for m in materials:
            stem = re.sub(r"\.[^.]+$", "", m["filename"]).strip()
            if stem and stem not in seen:
                seen.add(stem)
                titles.append(stem)
        if not titles:
            titles = ["第1章 课程导论"]
        return [{"title": t, "order_no": idx, "parent_id": None} for idx, t in enumerate(titles, start=1)]
