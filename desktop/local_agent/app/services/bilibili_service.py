from __future__ import annotations

import html
import json
import math
import re
from datetime import datetime, timezone
from typing import Any

import httpx

from app.core.errors import AppError
from app.db.local_store import LocalStore
from app.services.bilibili_catalog import build_bilibili_search_url, match_subject_profile
from app.services.llm_router import LLMRouter

_BVID_RE = re.compile(r"^BV[0-9A-Za-z]{10}$")
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_CACHE_TTL_SECONDS = 7 * 24 * 60 * 60
_VALID_SECTIONS = ("full_course", "exam_sprint", "micro_topic")


class _BilibiliFallbackError(Exception):
    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _strip_html(raw: str) -> str:
    return html.unescape(_HTML_TAG_RE.sub("", raw or "")).strip()


def _parse_iso_utc(raw: str) -> datetime | None:
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return None


def _is_paid_candidate(item: dict[str, Any], title: str) -> bool:
    arcurl = str(item.get("arcurl") or "").lower()
    if "/cheese/" in arcurl or "/bangumi/" in arcurl:
        return True
    if item.get("is_pay") == 1 or item.get("is_union_video") == 1 and "课" in title and "试看" in title:
        return True
    lowered = title.lower()
    return any(marker in lowered for marker in ("试看", "付费专栏", "付费课程", "买课"))


def _score_candidate(
    item: dict[str, Any],
    *,
    section: str,
    topic: str,
    preferred_ups: list[str],
) -> float:
    title = item["title"]
    author = item["author"]
    play = max(1, int(item.get("play") or 0))
    score = math.log10(play + 10) * 10.0

    for idx, up in enumerate(preferred_ups):
        up_key = up.replace("老师官方", "").strip().lower()
        if up_key and (up_key in author.lower() or up_key in title.lower()):
            score += max(20.0, 45.0 - idx * 6.0)
            break

    if section == "full_course":
        if any(k in title for k in ("全套", "全集", "全程", "完整", "合集", "P1", "精讲")):
            score += 22.0
    elif section == "exam_sprint":
        if any(k in title for k in ("不挂科", "速成", "突击", "期末", "串讲", "小时", "急救")):
            score += 24.0
    else:
        for tok in [t.strip().lower() for t in re.split(r"[\s/、，,]+", topic) if len(t.strip()) >= 2]:
            if tok in title.lower():
                score += 18.0
    return score


class BilibiliVideoService:
    """Local-first 3-section Bilibili video recommender: Plan B live search + DeepSeek filter + Plan A fallback."""

    def __init__(
        self,
        *,
        store: LocalStore,
        llm_router: LLMRouter,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.store = store
        self.llm_router = llm_router
        self._transport = transport
        self._buvid3_cookie: str | None = None

    def get_subject_overview(self, subject_id: str) -> dict[str, Any]:
        subject = self.store.get_subject(subject_id)
        if not subject:
            raise AppError(404, "NOT_FOUND", "学科不存在")

        profile = match_subject_profile(subject["name"])
        chapters = self.store.list_chapters(subject_id)
        questions = self.store.list_exam_questions(subject_id)

        seen_topics: set[str] = set()
        micro_topics: list[dict[str, Any]] = []

        def add_topic(label: str, source: str) -> None:
            clean = label.strip()
            if not clean or len(clean) < 2:
                return
            if clean == subject["name"].strip():
                return
            norm = clean.lower()
            if norm in seen_topics:
                return
            seen_topics.add(norm)
            micro_topics.append(
                {
                    "topic": clean,
                    "source": source,
                    "search_url": build_bilibili_search_url(f"{subject['name']} {clean}"),
                }
            )

        for q in questions:
            try:
                tags = json.loads(q.get("tags_json") or "[]")
                if isinstance(tags, list):
                    for t in tags:
                        add_topic(str(t), "question")
            except json.JSONDecodeError:
                pass

        for ch in chapters:
            add_topic(str(ch.get("title") or ""), "chapter")

        for builtin_topic in profile["micro_topics"]:
            add_topic(builtin_topic, "builtin")

        full_presets = [
            {**p, "search_url": build_bilibili_search_url(p["query"])}
            for p in profile["full_course_presets"]
        ]
        sprint_presets = [
            {**p, "search_url": build_bilibili_search_url(p["query"])}
            for p in profile["exam_sprint_presets"]
        ]

        return {
            "subject_id": subject_id,
            "subject_name": subject["name"],
            "matched_profile_key": profile["key"],
            "matched_profile_name": profile["name"],
            "recommended_ups": profile["recommended_ups"],
            "sections": {
                "full_course": {
                    "title": "第一板块：课程全部内容精讲",
                    "description": "匹配 B 站系统大合集与高口碑教材同步全程课，适合打牢全章体系",
                    "presets": full_presets,
                },
                "exam_sprint": {
                    "title": "第二板块：期末突击速成",
                    "description": "精选猴博士、蜂考等数小时考前速成与不挂科高频题型串讲",
                    "presets": sprint_presets,
                },
                "micro_topics": {
                    "title": "第三板块：具体小考点精炼",
                    "description": "聚合本学科常见高频考点、章节树与刷题标签，点击直达对应免费精讲",
                    "topics": micro_topics,
                },
            },
        }

    def search_videos(
        self,
        subject_id: str,
        *,
        section: str = "micro_topic",
        topic: str | None = None,
        query: str | None = None,
        refresh: bool = False,
    ) -> dict[str, Any]:
        subject = self.store.get_subject(subject_id)
        if not subject:
            raise AppError(404, "NOT_FOUND", "学科不存在")
        if section not in _VALID_SECTIONS:
            raise AppError(400, "INVALID_REQUEST", f"不支持的视频板块: {section}")

        profile = match_subject_profile(subject["name"])
        resolved_topic, keyword = self._resolve_query(subject["name"], profile, section, topic, query)
        search_url = build_bilibili_search_url(keyword)
        cache_key = f"{subject['name'].strip().lower()}::{section}::{keyword.strip().lower()}"

        if not refresh:
            cached_row = self.store.get_video_cache(cache_key)
            if cached_row and cached_row.get("mode") == "plan_b_live":
                updated_at = _parse_iso_utc(str(cached_row.get("updated_at") or ""))
                if updated_at and (datetime.now(timezone.utc) - updated_at).total_seconds() < _CACHE_TTL_SECONDS:
                    payload = json.loads(cached_row["payload_json"])
                    payload["cached"] = True
                    return payload

        try:
            candidates = self._fetch_bilibili_live(keyword)
            if not candidates:
                raise _BilibiliFallbackError("未检出匹配的免费 B 站视频直链，已切换关键词直达搜索")
            ranked = self._rank_with_optional_llm(
                subject["name"],
                profile,
                section=section,
                topic=resolved_topic,
                candidates=candidates,
            )
            result = {
                "subject_id": subject_id,
                "section": section,
                "topic": resolved_topic,
                "query": keyword,
                "mode": "plan_b_live",
                "cached": False,
                "search_url": search_url,
                "fallback_reason": None,
                "videos": ranked,
            }
            self.store.set_video_cache(
                cache_key=cache_key,
                subject_name=subject["name"],
                section=section,
                topic=resolved_topic,
                mode="plan_b_live",
                search_url=search_url,
                payload=result,
            )
            return result
        except _BilibiliFallbackError as exc:
            fallback_cards = self._build_plan_a_cards(
                subject["name"],
                profile,
                section=section,
                topic=resolved_topic,
                keyword=keyword,
            )
            return {
                "subject_id": subject_id,
                "section": section,
                "topic": resolved_topic,
                "query": keyword,
                "mode": "plan_a_fallback",
                "cached": False,
                "search_url": search_url,
                "fallback_reason": exc.reason,
                "videos": fallback_cards,
            }

    @staticmethod
    def _resolve_query(
        subject_name: str,
        profile: dict[str, Any],
        section: str,
        topic: str | None,
        query: str | None,
    ) -> tuple[str, str]:
        custom_q = (query or "").strip()
        clean_topic = (topic or "").strip()

        if section == "full_course":
            presets = profile["full_course_presets"]
            chosen_topic = clean_topic or (presets[0]["label"] if presets else f"{subject_name} 全套")
            keyword = custom_q or (presets[0]["query"] if presets and not clean_topic else clean_topic)
            if not custom_q and presets:
                for p in presets:
                    if clean_topic and (clean_topic == p["label"] or clean_topic == p["query"]):
                        keyword = p["query"]
                        chosen_topic = p["label"]
                        break
            if subject_name.lower() not in keyword.lower() and profile["name"].lower() not in keyword.lower():
                keyword = f"{subject_name} {keyword}".strip()
            return chosen_topic, keyword

        if section == "exam_sprint":
            presets = profile["exam_sprint_presets"]
            chosen_topic = clean_topic or (presets[0]["label"] if presets else f"{subject_name} 期末突击")
            keyword = custom_q or (presets[0]["query"] if presets and not clean_topic else clean_topic)
            if not custom_q and presets:
                for p in presets:
                    if clean_topic and (clean_topic == p["label"] or clean_topic == p["query"]):
                        keyword = p["query"]
                        chosen_topic = p["label"]
                        break
            if subject_name.lower() not in keyword.lower() and profile["name"].lower() not in keyword.lower():
                keyword = f"{subject_name} {keyword}".strip()
            return chosen_topic, keyword

        # micro_topic
        chosen_topic = clean_topic or custom_q or (
            profile["micro_topics"][0] if profile["micro_topics"] else f"{subject_name} 重点考点"
        )
        keyword = custom_q or chosen_topic
        if subject_name.lower() not in keyword.lower() and profile["name"].lower() not in keyword.lower():
            keyword = f"{subject_name} {keyword}".strip()
        return chosen_topic, keyword

    def _ensure_buvid3(self, client: httpx.Client) -> None:
        if self._buvid3_cookie:
            return
        try:
            resp = client.get("https://api.bilibili.com/x/frontend/finger/spi")
            if resp.status_code == 200:
                b3 = ((resp.json() or {}).get("data") or {}).get("b_3")
                if isinstance(b3, str) and b3.strip():
                    self._buvid3_cookie = b3.strip()
        except Exception:
            pass

    def _fetch_bilibili_live(self, keyword: str) -> list[dict[str, Any]]:
        headers = {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            ),
            "Referer": "https://search.bilibili.com/",
            "Accept": "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh;q=0.9",
        }
        try:
            with httpx.Client(
                timeout=8.0,
                headers=headers,
                follow_redirects=True,
                transport=self._transport,
            ) as client:
                self._ensure_buvid3(client)
                cookies = {"buvid3": self._buvid3_cookie} if self._buvid3_cookie else None
                resp = client.get(
                    "https://api.bilibili.com/x/web-interface/search/type",
                    params={
                        "search_type": "video",
                        "keyword": keyword,
                        "order": "click",
                        "page": 1,
                        "page_size": 12,
                    },
                    cookies=cookies,
                )
        except httpx.TimeoutException as exc:
            raise _BilibiliFallbackError("连接 B 站搜索超时，已自动退回方案 A 关键词直达搜索") from exc
        except httpx.HTTPError as exc:
            raise _BilibiliFallbackError("当前网络无法直连 B 站接口，已自动退回方案 A 关键词直达搜索") from exc

        if resp.status_code in (403, 412, 429):
            raise _BilibiliFallbackError(
                f"B 站接口触发风控限流 (HTTP {resp.status_code})，已自动退回方案 A 关键词直达搜索"
            )
        if resp.status_code != 200:
            raise _BilibiliFallbackError(
                f"B 站接口响应异常 (HTTP {resp.status_code})，已自动退回方案 A 关键词直达搜索"
            )

        try:
            body = resp.json()
        except ValueError as exc:
            raise _BilibiliFallbackError("B 站返回非 JSON 风控校验页，已自动退回方案 A 关键词直达搜索") from exc

        code = body.get("code")
        if code != 0:
            raise _BilibiliFallbackError(
                f"B 站接口返回风控状态 (code={code})，已自动退回方案 A 关键词直达搜索"
            )

        raw_items = ((body.get("data") or {}).get("result")) or []
        cleaned: list[dict[str, Any]] = []
        seen_bvid: set[str] = set()
        for item in raw_items:
            if not isinstance(item, dict):
                continue
            bvid = str(item.get("bvid") or "").strip()
            if not _BVID_RE.match(bvid) or bvid in seen_bvid:
                continue
            title = _strip_html(str(item.get("title") or ""))
            if not title or _is_paid_candidate(item, title):
                continue
            seen_bvid.add(bvid)
            cleaned.append(
                {
                    "bvid": bvid,
                    "title": title,
                    "url": f"https://www.bilibili.com/video/{bvid}",
                    "author": str(item.get("author") or "B站UP主").strip(),
                    "duration": str(item.get("duration") or "").strip(),
                    "play": int(item.get("play") or 0),
                    "description": _strip_html(str(item.get("description") or ""))[:140],
                    "is_free": True,
                    "is_search_link": False,
                    "reason": "",
                }
            )
        return cleaned

    def _rank_with_optional_llm(
        self,
        subject_name: str,
        profile: dict[str, Any],
        *,
        section: str,
        topic: str,
        candidates: list[dict[str, Any]],
    ) -> list[dict[str, Any]]:
        preferred_ups = [u["name"] for u in profile["recommended_ups"]]
        scored = sorted(
            candidates,
            key=lambda c: _score_candidate(c, section=section, topic=topic, preferred_ups=preferred_ups),
            reverse=True,
        )
        shortlist = scored[:8]
        by_bvid = {c["bvid"]: c for c in shortlist}

        if self.llm_router.has_api_key() or self.llm_router._completion_fn is not None:
            section_desc = {
                "full_course": "全部课程系统精讲合集",
                "exam_sprint": "考前短时间期末突击/不挂科串讲",
                "micro_topic": f"具体小考点「{topic}」专项讲解",
            }[section]
            system_prompt = (
                f"你是大学课程《{subject_name}》学习顾问。请从候选免费 B 站视频列表中选出最适合「{section_desc}」的 1~4 个视频。"
                "严禁编造列表之外的任何 BV 号！"
                '请严格返回 JSON: {"picks": [{"bvid": "BV...", "reason": "一句话推荐理由"}]}'
            )
            lines = [
                f"- bvid={c['bvid']} | 标题={c['title']} | UP={c['author']} | 时长={c['duration']} | 播放={c['play']}"
                for c in shortlist
            ]
            try:
                raw = self.llm_router.complete_fast(system_prompt, "\n".join(lines))
                m = re.search(r"\{.*\}", raw, re.DOTALL)
                if m:
                    parsed = json.loads(m.group(0))
                    picks = parsed.get("picks") if isinstance(parsed, dict) else None
                    if isinstance(picks, list):
                        selected: list[dict[str, Any]] = []
                        seen: set[str] = set()
                        for pick in picks:
                            if not isinstance(pick, dict):
                                continue
                            bvid = str(pick.get("bvid") or "").strip()
                            if bvid in by_bvid and bvid not in seen:
                                seen.add(bvid)
                                entry = dict(by_bvid[bvid])
                                entry["reason"] = str(pick.get("reason") or "").strip() or self._default_reason(
                                    entry, preferred_ups, section
                                )
                                selected.append(entry)
                            if len(selected) >= 4:
                                break
                        if selected:
                            return selected
            except Exception:
                pass

        top = [dict(c) for c in shortlist[:4]]
        for item in top:
            item["reason"] = self._default_reason(item, preferred_ups, section)
        return top

    @staticmethod
    def _default_reason(item: dict[str, Any], preferred_ups: list[str], section: str) -> str:
        author_l = item["author"].lower()
        for up in preferred_ups:
            key = up.replace("老师官方", "").strip().lower()
            if key and key in author_l:
                return f"知名口碑 UP 主「{item['author']}」免费课程"
        if section == "full_course":
            return "播放量靠前的免费系统课程合集"
        if section == "exam_sprint":
            return "高播放期末突击与高频题型串讲"
        return "高播放针对性考点精讲"

    @staticmethod
    def _build_plan_a_cards(
        subject_name: str,
        profile: dict[str, Any],
        *,
        section: str,
        topic: str,
        keyword: str,
    ) -> list[dict[str, Any]]:
        cards: list[dict[str, Any]] = []
        seen_urls: set[str] = set()

        def push_card(title: str, q: str, author: str, reason: str) -> None:
            url = build_bilibili_search_url(q)
            if url in seen_urls:
                return
            seen_urls.add(url)
            cards.append(
                {
                    "bvid": "",
                    "title": title,
                    "url": url,
                    "author": author,
                    "duration": "搜索页直达",
                    "play": 0,
                    "description": "",
                    "is_free": True,
                    "is_search_link": True,
                    "reason": reason,
                }
            )

        if section == "full_course":
            for preset in profile["full_course_presets"][:3]:
                push_card(
                    preset["label"],
                    preset["query"],
                    preset.get("preferred_up") or "B站高播放合集",
                    "方案 A：打开 B 站按播放量排序检索全套免费大合集",
                )
        elif section == "exam_sprint":
            for preset in profile["exam_sprint_presets"][:3]:
                push_card(
                    preset["label"],
                    preset["query"],
                    preset.get("preferred_up") or "猴博士 / 蜂考等",
                    "方案 A：打开 B 站按播放量排序检索期末突击速成课",
                )
        else:
            push_card(
                f"「{topic}」高播放免费精讲（综合检索）",
                keyword,
                "B站按播放量排序",
                f"方案 A：直接前往 B 站筛选《{subject_name}》—「{topic}」播放最高免费讲解",
            )
            for up in profile["recommended_ups"][:2]:
                up_short = up["name"].replace("老师官方", "").strip()
                push_card(
                    f"{up_short} 讲「{topic}」",
                    f"{up_short} {subject_name} {topic}",
                    up["name"],
                    up["style"],
                )

        return cards
