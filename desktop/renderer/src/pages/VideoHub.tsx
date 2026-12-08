import {
  AlertTriangle,
  Award,
  BookOpen,
  Clock,
  ExternalLink,
  Flame,
  Loader2,
  Play,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Zap,
} from "lucide-react";
import { FormEvent, useEffect, useState } from "react";
import { ApiClientError, api, openExternalUrl } from "@/lib/api";
import type {
  BilibiliOverviewResponse,
  BilibiliSearchResponse,
  SubjectItem,
  VideoSectionType,
} from "@/lib/types";

export interface VideoLaunchRequest {
  section: VideoSectionType;
  topic?: string;
  nonce: number;
}

interface VideoHubProps {
  subject: SubjectItem;
  offlineMode: boolean;
  launchRequest?: VideoLaunchRequest | null;
}

function formatPlayCount(play: number): string {
  if (!play || play <= 0) return "";
  if (play >= 10000) return `${(play / 10000).toFixed(1)}万播放`;
  return `${play}播放`;
}

const TOPIC_SOURCE_LABEL: Record<"question" | "chapter" | "builtin", { text: string; badge: string }> = {
  question: { text: "真题考点", badge: "bg-ochre-50 text-ochre-700 border-ochre-200" },
  chapter: { text: "本课章节", badge: "bg-clay-50 text-clay-700 border-clay-200" },
  builtin: { text: "高频考点", badge: "bg-sunken text-ink-600 border-line" },
};

export function VideoHub({ subject, offlineMode, launchRequest }: VideoHubProps) {
  const [overview, setOverview] = useState<BilibiliOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [activeSection, setActiveSection] = useState<VideoSectionType>(
    launchRequest?.section || "full_course"
  );
  const [selectedTopic, setSelectedTopic] = useState<string>(launchRequest?.topic || "");
  const [customQuery, setCustomQuery] = useState<string>(launchRequest?.topic || "");
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<BilibiliSearchResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function runSearch(
    section: VideoSectionType,
    opts: { topic?: string; query?: string; refresh?: boolean } = {}
  ) {
    setSearching(true);
    setErrorMsg(null);
    try {
      const res = await api.searchVideos(subject.subject_id, {
        section,
        topic: opts.topic,
        query: opts.query,
        refresh: opts.refresh,
      });
      setResult(res);
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "检索 B 站免费视频失败");
    } finally {
      setSearching(false);
    }
  }

  useEffect(() => {
    let active = true;
    setLoadingOverview(true);
    setErrorMsg(null);
    void api
      .getVideoOverview(subject.subject_id)
      .then((res) => {
        if (!active) return;
        setOverview(res);
        if (!launchRequest) {
          const firstPreset = res.sections.full_course.presets[0];
          if (firstPreset) {
            setSelectedTopic(firstPreset.label);
            void runSearch("full_course", { topic: firstPreset.label, query: firstPreset.query });
          }
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setErrorMsg(err instanceof ApiClientError ? err.message : "加载 B 站网课导航失败");
        }
      })
      .finally(() => {
        if (active) setLoadingOverview(false);
      });

    return () => {
      active = false;
    };
  }, [subject.subject_id]);

  useEffect(() => {
    if (!launchRequest) return;
    setActiveSection(launchRequest.section);
    if (launchRequest.topic) {
      setSelectedTopic(launchRequest.topic);
      setCustomQuery(launchRequest.topic);
      void runSearch(launchRequest.section, { topic: launchRequest.topic });
    } else {
      void runSearch(launchRequest.section);
    }
  }, [launchRequest?.nonce]);

  function handleTabChange(nextSection: VideoSectionType) {
    setActiveSection(nextSection);
    if (!overview) return;
    if (nextSection === "full_course") {
      const p = overview.sections.full_course.presets[0];
      setSelectedTopic(p?.label || "");
      void runSearch("full_course", { topic: p?.label, query: p?.query });
    } else if (nextSection === "exam_sprint") {
      const p = overview.sections.exam_sprint.presets[0];
      setSelectedTopic(p?.label || "");
      void runSearch("exam_sprint", { topic: p?.label, query: p?.query });
    } else {
      const firstTopic = customQuery.trim() || overview.sections.micro_topics.topics[0]?.topic || "";
      setSelectedTopic(firstTopic);
      if (firstTopic) {
        void runSearch("micro_topic", { topic: firstTopic });
      }
    }
  }

  function handleCustomTopicSubmit(e: FormEvent) {
    e.preventDefault();
    const q = customQuery.trim();
    if (!q) return;
    setActiveSection("micro_topic");
    setSelectedTopic(q);
    void runSearch("micro_topic", { topic: q, query: q });
  }

  return (
    <div data-testid="video-hub-page" className="mx-auto max-w-[1200px] space-y-6 px-8 py-8">
      {/* Header + Search + Famous UP Masters Strip */}
      <div className="card space-y-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <PlayCircle className="h-5 w-5 text-coral-500" />
              <h1 className="font-serif text-[22px] font-semibold tracking-tight text-ink-900">
                {subject.name} · B 站免费网课中心
              </h1>
              {overview && (
                <span className="pill border-coral-100 bg-coral-50 text-coral-600">
                  匹配学科：{overview.matched_profile_name}
                </span>
              )}
            </div>
            <p className="text-xs leading-relaxed text-ink-500">
              先执行 <strong className="font-semibold text-ink-700">方案 B</strong>{" "}
              本地直连 B 站接口精选免费视频（按知识点本地缓存，自动过滤付费专栏），若遇风控限流则无缝退回{" "}
              <strong className="font-semibold text-ink-700">方案 A</strong> 关键词直达。
            </p>
          </div>

          <span className="pill border-sage-200 bg-sage-50 px-2.5 text-sage-700">
            <ShieldCheck className="h-3.5 w-3.5 text-sage-600" />
            学生本机直连 B 站 · 零服务器负担
          </span>
        </div>

        {/* Header Search Bar */}
        <form onSubmit={handleCustomTopicSubmit} className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[260px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-ink-400" />
            <input
              type="text"
              data-testid="video-topic-input"
              value={customQuery}
              onChange={(e) => setCustomQuery(e.target.value)}
              placeholder="输入任意小考点或 UP 主名，如：无穷小量的比较、PV 操作..."
              className="input h-11 rounded-lg pl-10 focus:border-coral-400"
            />
          </div>
          <button
            type="submit"
            data-testid="video-topic-search-btn"
            disabled={searching || !customQuery.trim()}
            className="btn h-11 bg-coral-500 px-5 text-white shadow-card hover:bg-coral-600"
          >
            <Search className="h-4 w-4" />
            查找免费微课
          </button>
        </form>

        {overview && overview.recommended_ups.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-line-soft pt-3.5">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink-600">
              <Award className="h-3.5 w-3.5 text-ochre-500" />
              本学科高口碑 UP 主：
            </span>
            {overview.recommended_ups.map((up) => (
              <button
                key={up.name}
                type="button"
                title={up.style}
                onClick={() => {
                  const q = `${up.name.replace("老师官方", "")} ${subject.name}`;
                  setActiveSection("full_course");
                  setSelectedTopic(up.name);
                  void runSearch("full_course", { topic: up.name, query: q });
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 text-xs text-ink-700 transition hover:border-coral-200 hover:bg-coral-50 hover:text-coral-600"
              >
                <span className="font-semibold">{up.name}</span>
                <span className="rounded-sm border border-line-soft bg-raised px-1.5 py-0.5 text-[10px] text-ink-500">
                  {up.badge}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 3-Section Selector Tabs */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <button
          type="button"
          data-testid="video-tab-full_course"
          onClick={() => handleTabChange("full_course")}
          className={`card card-hover flex items-start gap-3 p-4 text-left ${
            activeSection === "full_course" ? "border-coral-400 bg-coral-50/70" : ""
          }`}
        >
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${
              activeSection === "full_course" ? "bg-coral-500 text-white" : "bg-sunken text-ink-600"
            }`}
          >
            <BookOpen className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-4 w-[3px] shrink-0 rounded-full ${
                  activeSection === "full_course" ? "bg-coral-400" : "bg-line-strong"
                }`}
              />
              <p className="font-serif text-[16px] font-semibold text-ink-900">第一板块：课程全部内容精讲</p>
            </div>
            <p className="mt-1 text-xs text-ink-500">系统全套大合集（宋浩、翁恺、王道、湖科大等）</p>
          </div>
        </button>

        <button
          type="button"
          data-testid="video-tab-exam_sprint"
          onClick={() => handleTabChange("exam_sprint")}
          className={`card card-hover flex items-start gap-3 p-4 text-left ${
            activeSection === "exam_sprint" ? "border-coral-400 bg-coral-50/70" : ""
          }`}
        >
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${
              activeSection === "exam_sprint" ? "bg-coral-500 text-white" : "bg-sunken text-ink-600"
            }`}
          >
            <Zap className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-4 w-[3px] shrink-0 rounded-full ${
                  activeSection === "exam_sprint" ? "bg-coral-400" : "bg-line-strong"
                }`}
              />
              <p className="font-serif text-[16px] font-semibold text-ink-900">第二板块：期末突击</p>
            </div>
            <p className="mt-1 text-xs text-ink-500">考前数小时速通与不挂科套路（猴博士、蜂考）</p>
          </div>
        </button>

        <button
          type="button"
          data-testid="video-tab-micro_topic"
          onClick={() => handleTabChange("micro_topic")}
          className={`card card-hover flex items-start gap-3 p-4 text-left ${
            activeSection === "micro_topic" ? "border-coral-400 bg-coral-50/70" : ""
          }`}
        >
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${
              activeSection === "micro_topic" ? "bg-coral-500 text-white" : "bg-sunken text-ink-600"
            }`}
          >
            <Flame className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-4 w-[3px] shrink-0 rounded-full ${
                  activeSection === "micro_topic" ? "bg-coral-400" : "bg-line-strong"
                }`}
              />
              <p className="font-serif text-[16px] font-semibold text-ink-900">第三板块：具体小考点</p>
            </div>
            <p className="mt-1 text-xs text-ink-500">精确突破单个高频难点（如无穷小量的比较、PV操作）</p>
          </div>
        </button>
      </div>

      {/* Section Controls + Presets */}
      {loadingOverview ? (
        <div className="card flex items-center justify-center gap-2 py-10 text-sm text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin text-coral-500" />
          正在加载学科 B 站精选课单...
        </div>
      ) : (
        overview && (
          <div className="card space-y-4 p-5">
            {activeSection === "full_course" && (
              <div>
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-4 w-[3px] rounded-full bg-coral-400" />
                  <h2 className="font-serif text-[18px] font-semibold text-ink-900">
                    {overview.sections.full_course.title}
                  </h2>
                </div>
                <p className="mt-1 pl-3 text-xs text-ink-500">{overview.sections.full_course.description}</p>
                <div className="mt-3.5 flex flex-wrap gap-2">
                  {overview.sections.full_course.presets.map((p) => {
                    const isActive = selectedTopic === p.label;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setSelectedTopic(p.label);
                          void runSearch("full_course", { topic: p.label, query: p.query });
                        }}
                        className={`pill h-8 px-3 text-xs transition ${
                          isActive
                            ? "border-coral-500 bg-coral-500 text-white shadow-card"
                            : "border-line bg-paper text-ink-700 hover:border-coral-200 hover:text-coral-600"
                        }`}
                      >
                        <Play className="h-3 w-3" />
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeSection === "exam_sprint" && (
              <div>
                <div className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-4 w-[3px] rounded-full bg-coral-400" />
                  <h2 className="font-serif text-[18px] font-semibold text-ink-900">
                    {overview.sections.exam_sprint.title}
                  </h2>
                </div>
                <p className="mt-1 pl-3 text-xs text-ink-500">{overview.sections.exam_sprint.description}</p>
                <div className="mt-3.5 flex flex-wrap gap-2">
                  {overview.sections.exam_sprint.presets.map((p) => {
                    const isActive = selectedTopic === p.label;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          setSelectedTopic(p.label);
                          void runSearch("exam_sprint", { topic: p.label, query: p.query });
                        }}
                        className={`pill h-8 px-3 text-xs transition ${
                          isActive
                            ? "border-coral-500 bg-coral-500 text-white shadow-card"
                            : "border-line bg-paper text-ink-700 hover:border-coral-200 hover:text-coral-600"
                        }`}
                      >
                        <Zap className="h-3 w-3" />
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {activeSection === "micro_topic" && (
              <div className="space-y-3.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className="h-4 w-[3px] rounded-full bg-coral-400" />
                    <h2 className="font-serif text-[18px] font-semibold text-ink-900">
                      {overview.sections.micro_topics.title}
                    </h2>
                  </div>
                  <p className="mt-1 pl-3 text-xs text-ink-500">{overview.sections.micro_topics.description}</p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {overview.sections.micro_topics.topics.map((t) => {
                    const srcMeta = TOPIC_SOURCE_LABEL[t.source];
                    const isActive = selectedTopic === t.topic;
                    return (
                      <button
                        key={`${t.source}-${t.topic}`}
                        type="button"
                        data-testid={`video-micro-topic-${t.topic}`}
                        onClick={() => {
                          setSelectedTopic(t.topic);
                          setCustomQuery(t.topic);
                          void runSearch("micro_topic", { topic: t.topic });
                        }}
                        className={`pill h-8 gap-1.5 px-3 text-xs transition ${
                          isActive
                            ? "border-coral-500 bg-coral-500 text-white shadow-card"
                            : "border-line bg-paper text-ink-700 hover:border-coral-200 hover:text-coral-600"
                        }`}
                      >
                        <Tag className={`h-3 w-3 ${isActive ? "text-paper" : "text-ink-400"}`} />
                        <span>{t.topic}</span>
                        <span
                          className={`rounded-full border px-1.5 py-px text-[10px] ${
                            isActive ? "border-paper/30 bg-paper/20 text-white" : srcMeta.badge
                          }`}
                        >
                          {srcMeta.text}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* Results Area */}
      {errorMsg && (
        <div className="rounded-lg border border-cinnabar-100 bg-cinnabar-50 px-4 py-3 text-xs text-cinnabar-600">
          {errorMsg}
        </div>
      )}

      {searching && (
        <div className="card flex items-center justify-center gap-2 py-12 text-sm text-ink-500">
          <Loader2 className="h-4 w-4 animate-spin text-coral-500" />
          正在通过方案 B 本地检索 B 站免费讲课视频...
        </div>
      )}

      {!searching && result && (
        <div className="space-y-4">
          {/* Status / Fallback Banner */}
          {result.mode === "plan_b_live" ? (
            <div
              data-testid="video-plan-b-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sage-200 bg-sage-50 px-4 py-2.5 text-xs text-sage-700"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-sage-600" />
                <span>
                  <strong className="font-semibold">方案 B · B 站免费直链</strong> · 检索关键词：「{result.query}」
                </span>
                {result.cached && (
                  <span className="pill h-5 border-sage-200 bg-raised text-[10px] text-sage-700">
                    本地缓存秒开
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {!offlineMode && (
                  <button
                    type="button"
                    onClick={() =>
                      void runSearch(result.section, {
                        topic: result.topic,
                        query: result.query,
                        refresh: true,
                      })
                    }
                    className="btn-secondary btn-sm h-7 px-2.5 text-[11px]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新直链
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void openExternalUrl(result.search_url)}
                  className="btn btn-sm h-7 bg-sage-600 px-2.5 text-[11px] text-white hover:bg-sage-700"
                >
                  <ExternalLink className="h-3 w-3" />
                  去 B 站查看更多
                </button>
              </div>
            </div>
          ) : (
            <div
              data-testid="video-plan-a-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ochre-200 bg-ochre-50 px-4 py-2.5 text-xs text-ochre-700"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-ochre-600" />
                <span>
                  {result.fallback_reason || "B 站触发风控或当前网络受限，已自动退回方案 A 关键词直达搜索。"}
                </span>
              </div>
              {!offlineMode && (
                <button
                  type="button"
                  onClick={() =>
                    void runSearch(result.section, {
                      topic: result.topic,
                      query: result.query,
                      refresh: true,
                    })
                  }
                  className="btn-secondary btn-sm h-7 px-2.5 text-[11px]"
                >
                  <RefreshCw className="h-3 w-3" />
                  重试方案 B 直链
                </button>
              )}
            </div>
          )}

          {/* Video Cards */}
          <div
            data-testid="video-result-list"
            className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-5"
          >
            {result.videos.map((v, idx) => (
              <article
                key={v.bvid || `${v.url}-${idx}`}
                className="card card-hover group flex flex-col justify-between overflow-hidden"
              >
                {/* Warm Thumbnail Stage + Duration Badge + Hover Play Overlay */}
                <div
                  onClick={() => void openExternalUrl(v.url)}
                  className="stage relative flex aspect-video cursor-pointer flex-col justify-between border-b border-line-soft p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="pill h-5 border-sage-200 bg-sage-50 px-2 text-[10px] font-semibold text-sage-700">
                      免费
                    </span>
                    {v.bvid && (
                      <span className="rounded-sm bg-paper/90 px-1.5 py-0.5 font-mono text-[10px] text-ink-500 border border-line-soft">
                        {v.bvid}
                      </span>
                    )}
                  </div>

                  {/* Center Play Icon / Hover Coral Overlay */}
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-paper/90 text-coral-500 shadow-card transition duration-200 ease-soft group-hover:scale-105 group-hover:bg-coral-500/90 group-hover:text-white group-hover:shadow-lift">
                      <Play className="ml-0.5 h-5 w-5 fill-current" />
                    </div>
                  </div>

                  <div className="flex items-end justify-between">
                    <span className="max-w-[68%] truncate rounded-sm bg-paper/85 px-2 py-0.5 text-2xs font-medium text-ink-700 border border-line-soft">
                      {v.author}
                    </span>
                    {v.duration && (
                      <span className="inline-flex items-center gap-1 rounded-sm bg-ink-900/75 px-1.5 py-0.5 font-mono text-2xs text-paper">
                        <Clock className="h-2.5 w-2.5" />
                        {v.duration}
                      </span>
                    )}
                  </div>
                </div>

                {/* Card Body */}
                <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
                  <div className="space-y-2">
                    <h3 className="line-clamp-2 text-[13.5px] font-medium leading-snug text-ink-900">
                      {v.title}
                    </h3>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-500">
                      <span className="font-medium text-ink-700">UP主：{v.author}</span>
                      {v.play > 0 && <span>· {formatPlayCount(v.play)}</span>}
                      {v.duration && <span>· {v.duration}</span>}
                    </div>

                    {v.reason && (
                      <p className="rounded border border-line-soft bg-canvas px-2.5 py-1.5 text-xs text-ink-600">
                        {v.reason}
                      </p>
                    )}
                  </div>

                  <div className="border-t border-line-soft pt-3">
                    <button
                      type="button"
                      data-testid={`open-bilibili-video-${idx}`}
                      onClick={() => void openExternalUrl(v.url)}
                      className="btn btn-sm w-full bg-coral-500 text-white shadow-card hover:bg-coral-600"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {v.is_search_link ? "打开 B 站搜索结果" : "打开 B 站观看"}
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
