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
  question: { text: "真题考点", badge: "bg-amber-50 text-amber-800 ring-amber-200" },
  chapter: { text: "本课章节", badge: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  builtin: { text: "高频考点", badge: "bg-slate-100 text-slate-700 ring-slate-200" },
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
    <div data-testid="video-hub-page" className="mx-auto max-w-6xl space-y-5 p-6">
      {/* Header + Famous UP Masters Strip */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <PlayCircle className="h-5 w-5 text-pink-600" />
              <h1 className="text-lg font-bold text-slate-900">{subject.name} · B 站免费网课中心</h1>
              {overview && (
                <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">
                  匹配学科：{overview.matched_profile_name}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              先执行 <strong>方案 B</strong> 本地直连 B 站接口精选免费视频（按知识点本地缓存，自动过滤付费专栏），若遇风控限流则无缝退回{" "}
              <strong>方案 A</strong> 关键词直达。
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            学生本机直连 B 站 · 零服务器负担
          </span>
        </div>

        {overview && overview.recommended_ups.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3.5">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600">
              <Award className="h-3.5 w-3.5 text-amber-500" />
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
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 transition hover:border-pink-300 hover:bg-pink-50/50 hover:text-pink-700"
              >
                <span className="font-semibold">{up.name}</span>
                <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200/80">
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
          className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
            activeSection === "full_course"
              ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-300"
              : "border-slate-200 bg-white hover:border-slate-300"
          }`}
        >
          <div className="rounded-lg bg-indigo-600 p-2 text-white">
            <BookOpen className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">第一板块：课程全部内容精讲</p>
            <p className="mt-0.5 text-xs text-slate-500">系统全套大合集（宋浩、翁恺、王道、湖科大等）</p>
          </div>
        </button>

        <button
          type="button"
          data-testid="video-tab-exam_sprint"
          onClick={() => handleTabChange("exam_sprint")}
          className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
            activeSection === "exam_sprint"
              ? "border-amber-500 bg-amber-50/70 ring-1 ring-amber-300"
              : "border-slate-200 bg-white hover:border-slate-300"
          }`}
        >
          <div className="rounded-lg bg-amber-600 p-2 text-white">
            <Zap className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">第二板块：期末突击</p>
            <p className="mt-0.5 text-xs text-slate-500">考前数小时速通与不挂科套路（猴博士、蜂考）</p>
          </div>
        </button>

        <button
          type="button"
          data-testid="video-tab-micro_topic"
          onClick={() => handleTabChange("micro_topic")}
          className={`flex items-start gap-3 rounded-xl border p-4 text-left transition ${
            activeSection === "micro_topic"
              ? "border-pink-500 bg-pink-50/60 ring-1 ring-pink-300"
              : "border-slate-200 bg-white hover:border-slate-300"
          }`}
        >
          <div className="rounded-lg bg-pink-600 p-2 text-white">
            <Flame className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">第三板块：具体小考点</p>
            <p className="mt-0.5 text-xs text-slate-500">精确突破单个高频难点（如无穷小量的比较、PV操作）</p>
          </div>
        </button>
      </div>

      {/* Section Controls + Presets */}
      {loadingOverview ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载学科 B 站精选课单...
        </div>
      ) : (
        overview && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
            {activeSection === "full_course" && (
              <div>
                <h2 className="text-sm font-bold text-slate-900">{overview.sections.full_course.title}</h2>
                <p className="mt-0.5 text-xs text-slate-500">{overview.sections.full_course.description}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {overview.sections.full_course.presets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setSelectedTopic(p.label);
                        void runSearch("full_course", { topic: p.label, query: p.query });
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        selectedTopic === p.label
                          ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Play className="h-3 w-3" />
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeSection === "exam_sprint" && (
              <div>
                <h2 className="text-sm font-bold text-slate-900">{overview.sections.exam_sprint.title}</h2>
                <p className="mt-0.5 text-xs text-slate-500">{overview.sections.exam_sprint.description}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {overview.sections.exam_sprint.presets.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setSelectedTopic(p.label);
                        void runSearch("exam_sprint", { topic: p.label, query: p.query });
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        selectedTopic === p.label
                          ? "border-amber-500 bg-amber-50 text-amber-800"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <Zap className="h-3 w-3" />
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {activeSection === "micro_topic" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">{overview.sections.micro_topics.title}</h2>
                    <p className="mt-0.5 text-xs text-slate-500">{overview.sections.micro_topics.description}</p>
                  </div>
                  <form onSubmit={handleCustomTopicSubmit} className="flex w-full max-w-sm gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        data-testid="video-topic-input"
                        value={customQuery}
                        onChange={(e) => setCustomQuery(e.target.value)}
                        placeholder="输入任意小考点，如：无穷小量的比较"
                        className="w-full rounded-lg border border-slate-300 py-1.5 pl-8 pr-2.5 text-xs focus:border-indigo-500 focus:outline-none"
                      />
                    </div>
                    <button
                      type="submit"
                      data-testid="video-topic-search-btn"
                      disabled={searching || !customQuery.trim()}
                      className="rounded-lg bg-pink-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-pink-700 disabled:opacity-45"
                    >
                      查找视频
                    </button>
                  </form>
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
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition ${
                          isActive
                            ? "border-pink-500 bg-pink-50 font-semibold text-pink-800 ring-1 ring-pink-200"
                            : "border-slate-200 bg-white text-slate-700 hover:border-pink-300 hover:bg-pink-50/40"
                        }`}
                      >
                        <Tag className="h-3 w-3 text-slate-400" />
                        <span>{t.topic}</span>
                        <span className={`rounded-full px-1.5 py-0.2 text-[10px] ring-1 ring-inset ${srcMeta.badge}`}>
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
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}

      {searching && (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-pink-600" />
          正在通过方案 B 本地检索 B 站免费讲课视频...
        </div>
      )}

      {!searching && result && (
        <div className="space-y-3">
          {/* Status / Fallback Banner */}
          {result.mode === "plan_b_live" ? (
            <div
              data-testid="video-plan-b-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs text-emerald-900"
            >
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-emerald-600" />
                <span>
                  <strong>方案 B · B 站免费直链</strong> · 检索关键词：「{result.query}」
                </span>
                {result.cached && (
                  <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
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
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100/60"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新直链
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void openExternalUrl(result.search_url)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                >
                  <ExternalLink className="h-3 w-3" />
                  去 B 站查看更多
                </button>
              </div>
            </div>
          ) : (
            <div
              data-testid="video-plan-a-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900"
            >
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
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
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                >
                  <RefreshCw className="h-3 w-3" />
                  重试方案 B 直链
                </button>
              )}
            </div>
          )}

          {/* Video Cards */}
          <div data-testid="video-result-list" className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {result.videos.map((v, idx) => (
              <div
                key={v.bvid || `${v.url}-${idx}`}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-pink-300"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-bold leading-snug text-slate-900">{v.title}</h3>
                    <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                      免费
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">UP主：{v.author}</span>
                    {v.duration && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {v.duration}
                      </span>
                    )}
                    {v.play > 0 && <span>{formatPlayCount(v.play)}</span>}
                    {v.bvid && <span className="font-mono text-[11px] text-slate-400">{v.bvid}</span>}
                  </div>

                  {v.reason && (
                    <p className="rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600">{v.reason}</p>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-end border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    data-testid={`open-bilibili-video-${idx}`}
                    onClick={() => void openExternalUrl(v.url)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-pink-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-pink-700"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    {v.is_search_link ? "打开 B 站搜索结果" : "打开 B 站观看"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
