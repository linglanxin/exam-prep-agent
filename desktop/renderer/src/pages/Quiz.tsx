import {
  Bookmark,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Filter,
  LayoutList,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Send,
  SquareCheck,
  Sun,
  SunMedium,
  X,
  ZoomIn,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MarkdownMath } from "@/components/MarkdownMath";
import { ApiClientError, api, fetchLocalBlobUrl } from "@/lib/api";
import type { ChapterItem, QuizQuestion, QuizSubmitResponse, SubjectItem } from "@/lib/types";

interface QuizProps {
  subject: SubjectItem;
  offlineMode: boolean;
}

type QuizTheme = "light" | "sepia" | "dark";
type QuizViewMode = "single" | "list";

const QUIZ_THEME_KEY = "exam_prep_quiz_theme_v1";

const QUESTION_TYPE_LABELS: Record<QuizQuestion["question_type"], string> = {
  choice: "单选题",
  multi_choice: "多选题",
  fill_blank: "填空题",
  subjective: "主观题",
};

const MASTERY_LABELS: Record<QuizQuestion["mastery_level"], { label: string; badge: string }> = {
  unattempted: { label: "未作答", badge: "bg-slate-100 text-slate-600" },
  mastered: { label: "已掌握", badge: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200" },
  partial: { label: "部分正确", badge: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200" },
  wrong: { label: "错题待巩固", badge: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200" },
};

const THEME_SURFACE: Record<
  QuizTheme,
  {
    root: string;
    bar: string;
    card: string;
    sheet: string;
    muted: string;
    heading: string;
    input: string;
    optionIdle: string;
    optionActive: string;
  }
> = {
  light: {
    root: "bg-slate-50 text-slate-900",
    bar: "border-slate-200 bg-white",
    card: "border-slate-200 bg-white",
    sheet: "border-slate-200 bg-white",
    muted: "text-slate-500",
    heading: "text-slate-900",
    input: "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400",
    optionIdle: "border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-indigo-50/40",
    optionActive: "border-indigo-500 bg-indigo-50 text-indigo-900 ring-1 ring-indigo-300",
  },
  sepia: {
    root: "bg-[#f4efe1] text-[#3a3022]",
    bar: "border-[#e4dbc4] bg-[#faf6ea]",
    card: "border-[#e4dbc4] bg-[#fdfaf1]",
    sheet: "border-[#e4dbc4] bg-[#faf6ea]",
    muted: "text-[#786852]",
    heading: "text-[#2d2418]",
    input: "border-[#d8ccb0] bg-[#fffdf7] text-[#3a3022] placeholder:text-[#96866d]",
    optionIdle: "border-[#e2d8be] bg-[#fffdf6] text-[#3a3022] hover:border-amber-500/60 hover:bg-[#f7f0dc]",
    optionActive: "border-amber-700 bg-[#f3e7c8] text-[#2d2418] ring-1 ring-amber-600/40",
  },
  dark: {
    root: "bg-[#11151d] text-slate-100",
    bar: "border-slate-800 bg-[#181d27]",
    card: "border-slate-800 bg-[#1a202c]",
    sheet: "border-slate-800 bg-[#181d27]",
    muted: "text-slate-400",
    heading: "text-slate-100",
    input: "border-slate-700 bg-[#11151d] text-slate-100 placeholder:text-slate-500",
    optionIdle: "border-slate-700 bg-[#141923] text-slate-200 hover:border-indigo-500/70 hover:bg-slate-800",
    optionActive: "border-indigo-400 bg-indigo-950/70 text-indigo-100 ring-1 ring-indigo-500/60",
  },
};

function loadSavedTheme(): QuizTheme {
  try {
    const val = localStorage.getItem(QUIZ_THEME_KEY);
    if (val === "light" || val === "sepia" || val === "dark") return val;
  } catch {
    // ignore
  }
  return "light";
}

function loadBookmarks(subjectId: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(`exam_prep_quiz_bookmarks_${subjectId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function parseOptionDisplayText(stemMd: string, options: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  if (!options.length) return result;
  for (let i = 0; i < options.length; i++) {
    const letter = options[i].trim().toUpperCase();
    const nextLetters = options
      .slice(i + 1)
      .map((o) => o.trim().toUpperCase())
      .join("");
    const boundary = nextLetters ? `(?=\\s+[${nextLetters}][\\.．、:：\\s]|$)` : "$";
    const pattern = new RegExp(`(?:^|\\s)${letter}[\\.．、:：]\\s*(.+?)${boundary}`, "s");
    const match = stemMd.match(pattern);
    if (match && match[1]) {
      result[letter] = match[1].trim();
    }
  }
  return result;
}

function AuthenticatedFigure({ path, onZoom }: { path: string; onZoom?: (url: string) => void }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    void fetchLocalBlobUrl(path, "image/png")
      .then((url) => {
        createdUrl = url;
        if (active) setSrc(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [path]);

  if (!src) {
    return <div className="h-24 w-40 animate-pulse rounded bg-slate-200/60" />;
  }
  return (
    <button
      type="button"
      onClick={() => onZoom?.(src)}
      title="点击放大查看插图"
      className="group relative overflow-hidden rounded-lg border border-slate-200/80 bg-white p-1 shadow-2xs"
    >
      <img src={src} alt="题目插图" className="max-h-64 rounded object-contain" />
      <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded bg-slate-900/65 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">
        <ZoomIn className="h-3 w-3" /> 放大
      </span>
    </button>
  );
}

export function Quiz({ subject, offlineMode }: QuizProps) {
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>(subject.chapters || []);
  const [wrongOnly, setWrongOnly] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [chapterId, setChapterId] = useState("");
  const [viewMode, setViewMode] = useState<QuizViewMode>("single");
  const [theme, setTheme] = useState<QuizTheme>(loadSavedTheme);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, QuizSubmitResponse>>({});
  const [revealed, setRevealed] = useState<Record<string, { ref: string | null; feedback: string | null }>>({});
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>(() => loadBookmarks(subject.subject_id));
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    setBookmarks(loadBookmarks(subject.subject_id));
    setChapters(subject.chapters || []);
    void api
      .listChapters(subject.subject_id)
      .then((res) => setChapters(res.chapters))
      .catch(() => {});
  }, [subject.subject_id]);

  useEffect(() => {
    try {
      localStorage.setItem(QUIZ_THEME_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(`exam_prep_quiz_bookmarks_${subject.subject_id}`, JSON.stringify(bookmarks));
    } catch {
      // ignore
    }
  }, [bookmarks, subject.subject_id]);

  async function loadQuestions() {
    setErrorMsg(null);
    try {
      const res = await api.listQuestions(subject.subject_id, {
        chapter_id: chapterId || undefined,
        wrong_only: wrongOnly,
        reveal_cached: false,
      });
      setQuestions(res.questions);
      setCurrentIdx(0);
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "加载题库失败");
    }
  }

  useEffect(() => {
    void loadQuestions();
  }, [subject.subject_id, chapterId, wrongOnly]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (typeFilter !== "all" && q.question_type !== typeFilter) return false;
      if (bookmarkedOnly && !bookmarks[q.question_id]) return false;
      return true;
    });
  }, [questions, typeFilter, bookmarkedOnly, bookmarks]);

  useEffect(() => {
    if (currentIdx >= filteredQuestions.length && filteredQuestions.length > 0) {
      setCurrentIdx(filteredQuestions.length - 1);
    }
  }, [filteredQuestions.length, currentIdx]);

  const stats = useMemo(() => {
    let mastered = 0;
    let wrong = 0;
    let partial = 0;
    let bookmarkedCount = 0;
    for (const q of questions) {
      if (q.mastery_level === "mastered") mastered += 1;
      else if (q.mastery_level === "wrong") wrong += 1;
      else if (q.mastery_level === "partial") partial += 1;
      if (bookmarks[q.question_id]) bookmarkedCount += 1;
    }
    const attempted = mastered + wrong + partial;
    const accuracy = attempted > 0 ? Math.round((mastered / attempted) * 100) : 0;
    return {
      total: questions.length,
      mastered,
      wrong,
      partial,
      unattempted: Math.max(0, questions.length - attempted),
      bookmarked: bookmarkedCount,
      accuracy,
    };
  }, [questions, bookmarks]);

  const draftPendingQuestions = useMemo(() => {
    return filteredQuestions.filter((q) => {
      const val = (answers[q.question_id] || "").trim();
      return Boolean(val) && !results[q.question_id];
    });
  }, [answers, filteredQuestions, results]);

  function toggleBookmark(qid: string) {
    setBookmarks((prev) => ({ ...prev, [qid]: !prev[qid] }));
  }

  function handleOptionPick(q: QuizQuestion, letter: string) {
    const clean = letter.trim().toUpperCase();
    if (q.question_type === "multi_choice") {
      setAnswers((prev) => {
        const current = (prev[q.question_id] || "")
          .toUpperCase()
          .replace(/[^A-F]/g, "")
          .split("")
          .filter(Boolean);
        const set = new Set(current);
        if (set.has(clean)) set.delete(clean);
        else set.add(clean);
        return { ...prev, [q.question_id]: Array.from(set).sort().join("") };
      });
    } else {
      setAnswers((prev) => ({ ...prev, [q.question_id]: clean }));
    }
  }

  async function handleSubmit(q: QuizQuestion) {
    const ans = (answers[q.question_id] || "").trim();
    if (!ans) return;
    setErrorMsg(null);
    setSubmittingId(q.question_id);
    try {
      const res = await api.submitQuestion(q.question_id, {
        user_answer: ans,
        offline_local_grade: offlineMode,
      });
      setResults((prev) => ({ ...prev, [q.question_id]: res }));
      setQuestions((prev) =>
        prev.map((item) =>
          item.question_id === q.question_id
            ? { ...item, mastery_level: res.mastery_level, has_cached_answer: true }
            : item
        )
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "提交作答失败");
    } finally {
      setSubmittingId(null);
    }
  }

  async function handleBatchSubmit() {
    if (batchSubmitting || draftPendingQuestions.length === 0) return;
    setBatchSubmitting(true);
    setErrorMsg(null);
    try {
      for (const q of draftPendingQuestions) {
        const ans = (answers[q.question_id] || "").trim();
        if (!ans) continue;
        try {
          const res = await api.submitQuestion(q.question_id, {
            user_answer: ans,
            offline_local_grade: offlineMode,
          });
          setResults((prev) => ({ ...prev, [q.question_id]: res }));
          setQuestions((prev) =>
            prev.map((item) =>
              item.question_id === q.question_id
                ? { ...item, mastery_level: res.mastery_level, has_cached_answer: true }
                : item
            )
          );
        } catch (err: unknown) {
          setErrorMsg(err instanceof ApiClientError ? err.message : "部分题目批改失败");
        }
      }
    } finally {
      setBatchSubmitting(false);
    }
  }

  async function handleRevealCached(qid: string) {
    setErrorMsg(null);
    try {
      const res = await api.listQuestions(subject.subject_id, {
        chapter_id: chapterId || undefined,
        wrong_only: wrongOnly,
        reveal_cached: true,
      });
      const target = res.questions.find((item) => item.question_id === qid);
      if (target) {
        setRevealed((prev) => ({
          ...prev,
          [qid]: { ref: target.reference_answer_md, feedback: target.last_feedback_md },
        }));
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "读取缓存解析失败");
    }
  }

  function jumpToQuestion(idx: number, qid: string) {
    setCurrentIdx(idx);
    if (viewMode === "list") {
      cardRefs.current[qid]?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
  }

  useEffect(() => {
    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (viewMode !== "single" || filteredQuestions.length === 0) return;

      const currentQ = filteredQuestions[currentIdx];
      if (!currentQ) return;

      if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        setCurrentIdx((i) => Math.max(0, i - 1));
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        setCurrentIdx((i) => Math.min(filteredQuestions.length - 1, i + 1));
      } else {
        const upper = ev.key.toUpperCase();
        if (currentQ.options.map((o) => o.trim().toUpperCase()).includes(upper)) {
          handleOptionPick(currentQ, upper);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentIdx, filteredQuestions, viewMode]);

  const palette = THEME_SURFACE[theme];
  const visibleQuestions =
    viewMode === "single"
      ? filteredQuestions[currentIdx]
        ? [filteredQuestions[currentIdx]]
        : []
      : filteredQuestions;

  function renderQuestionCard(q: QuizQuestion, displayIdx: number) {
    const graded = results[q.question_id];
    const cached = revealed[q.question_id];
    const isBookmarked = Boolean(bookmarks[q.question_id]);
    const currentAns = answers[q.question_id] || "";
    const selectedLetters = new Set(currentAns.toUpperCase().replace(/[^A-F]/g, "").split("").filter(Boolean));
    const parsedOptions = parseOptionDisplayText(q.stem_md, q.options);
    const masteryMeta = MASTERY_LABELS[q.mastery_level];

    return (
      <div
        key={q.question_id}
        ref={(el) => {
          cardRefs.current[q.question_id] = el;
        }}
        data-testid={`quiz-card-${q.question_id}`}
        className={`rounded-2xl border p-6 shadow-sm transition-colors ${palette.card}`}
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-indigo-600 px-2 py-0.5 text-xs font-bold tabular-nums text-white">
              第 {displayIdx + 1} 题
            </span>
            <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
              {QUESTION_TYPE_LABELS[q.question_type]}
            </span>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${masteryMeta.badge}`}>
              {masteryMeta.label}
            </span>
          </div>

          <button
            type="button"
            data-testid={`quiz-bookmark-${q.question_id}`}
            aria-label={isBookmarked ? "取消收藏" : "收藏本题"}
            onClick={() => toggleBookmark(q.question_id)}
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
              isBookmarked
                ? "border-amber-300 bg-amber-50 text-amber-700"
                : "border-slate-200/80 text-slate-500 hover:border-amber-300 hover:text-amber-600"
            }`}
          >
            <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? "fill-amber-400 text-amber-500" : ""}`} />
            {isBookmarked ? "已收藏" : "收藏"}
          </button>
        </div>

        <div className="max-w-[72ch] text-[15px] leading-relaxed">
          <MarkdownMath content={q.stem_md} />
        </div>

        {q.figure_urls.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-3">
            {q.figure_urls.map((figUrl) => (
              <AuthenticatedFigure key={figUrl} path={figUrl} onZoom={setLightboxUrl} />
            ))}
          </div>
        )}

        {/* Interactive Choice Buttons */}
        {q.options.length > 0 && (
          <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {q.options.map((rawOpt) => {
              const letter = rawOpt.trim().toUpperCase();
              const isSelected = selectedLetters.has(letter);
              const optText = parsedOptions[letter];
              return (
                <button
                  key={letter}
                  type="button"
                  data-testid={`quiz-option-${q.question_id}-${letter}`}
                  onClick={() => handleOptionPick(q, letter)}
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-sm transition ${
                    isSelected ? palette.optionActive : palette.optionIdle
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                      isSelected ? "bg-indigo-600 text-white" : "bg-slate-200/80 text-slate-700"
                    }`}
                  >
                    {letter}
                  </span>
                  <span className="leading-snug">{optText || `选项 ${letter}`}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Text Answer Input + Action Bar */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={currentAns}
            onChange={(e) => setAnswers((prev) => ({ ...prev, [q.question_id]: e.target.value }))}
            placeholder={
              q.options.length
                ? "点击上方选项或直接输入答案（如 B / AC）"
                : "输入你的解答（支持公式或关键步骤）..."
            }
            className={`min-w-[220px] flex-1 rounded-lg border px-3 py-2 text-sm focus:border-indigo-500 focus:outline-none ${palette.input}`}
          />
          <button
            type="button"
            data-testid={`quiz-submit-${q.question_id}`}
            disabled={!currentAns.trim() || submittingId === q.question_id}
            onClick={() => void handleSubmit(q)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-45"
          >
            <Send className="h-3.5 w-3.5" />
            {submittingId === q.question_id
              ? "批改中..."
              : offlineMode
              ? "离线客观题判分"
              : "提交 AI 批改"}
          </button>
          {q.has_cached_answer && (
            <button
              type="button"
              data-testid={`reveal-cached-${q.question_id}`}
              onClick={() => void handleRevealCached(q.question_id)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300/80 bg-white/80 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Eye className="h-3.5 w-3.5" />
              离线查看已缓存解析
            </button>
          )}
        </div>

        {/* Graded Feedback */}
        {graded && (
          <div
            className={`mt-4 rounded-xl border p-4 text-xs ${
              graded.is_correct
                ? "border-emerald-200 bg-emerald-50/70 text-slate-800"
                : "border-rose-200 bg-rose-50/70 text-slate-800"
            }`}
          >
            <div
              className={`mb-1.5 flex items-center gap-1.5 font-bold ${
                graded.is_correct ? "text-emerald-800" : "text-rose-800"
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              得分：{graded.score_pct} 分（{graded.is_correct ? "回答正确" : "需复习巩固"}）
            </div>
            <MarkdownMath content={graded.feedback_md} />
            <div className="mt-2.5 border-t border-slate-200/80 pt-2.5">
              <p className="mb-1 font-semibold text-slate-700">参考解析：</p>
              <MarkdownMath content={graded.reference_answer_md} />
            </div>
          </div>
        )}

        {/* Anti-Spoiler Cached Offline Explanation */}
        {!graded && cached && (
          <div
            data-testid={`cached-answer-${q.question_id}`}
            className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 text-xs text-slate-800"
          >
            <p className="mb-1 font-semibold text-indigo-900">本地已缓存参考解析：</p>
            <MarkdownMath content={cached.ref || "暂无缓存解析"} />
            {cached.feedback && (
              <div className="mt-2 border-t border-indigo-200 pt-2">
                <p className="mb-1 font-semibold text-slate-700">历史批改记录：</p>
                <MarkdownMath content={cached.feedback} />
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div data-testid="quiz-workspace" className={`flex h-[calc(100vh-52px)] flex-col overflow-hidden transition-colors ${palette.root}`}>
      {/* Top Control & Theme Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5 ${palette.bar}`}>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="quiz-sheet-toggle"
            onClick={() => setSheetOpen((v) => !v)}
            title={sheetOpen ? "收起答题卡" : "展开答题卡"}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300/70 px-2 py-1 text-xs font-medium hover:bg-indigo-50/40"
          >
            {sheetOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            答题卡
          </button>
          <div>
            <h2 className={`text-sm font-bold ${palette.heading}`}>{subject.name} · 真题刷题</h2>
            <p className={`text-[11px] tabular-nums ${palette.muted}`}>
              共 {stats.total} 题 · 已掌握 {stats.mastered} · 正确率 {stats.accuracy}% · 收藏 {stats.bookmarked}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Switcher */}
          <div className="flex items-center rounded-lg border border-slate-300/70 p-0.5 text-xs font-medium">
            <button
              type="button"
              data-testid="quiz-mode-single"
              onClick={() => setViewMode("single")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                viewMode === "single" ? "bg-indigo-600 text-white shadow-2xs" : "opacity-75 hover:opacity-100"
              }`}
            >
              <SquareCheck className="h-3.5 w-3.5" />
              单题专注
            </button>
            <button
              type="button"
              data-testid="quiz-mode-list"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                viewMode === "list" ? "bg-indigo-600 text-white shadow-2xs" : "opacity-75 hover:opacity-100"
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              整卷速刷
            </button>
          </div>

          {/* Reading Theme Switcher (考研杂货铺 style: 明亮 / 护眼 / 夜间) */}
          <div className="flex items-center rounded-lg border border-slate-300/70 p-0.5 text-xs">
            <button
              type="button"
              data-testid="quiz-theme-light"
              onClick={() => setTheme("light")}
              title="明亮模式"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                theme === "light" ? "bg-indigo-600 text-white" : "opacity-70 hover:opacity-100"
              }`}
            >
              <Sun className="h-3.5 w-3.5" /> 明亮
            </button>
            <button
              type="button"
              data-testid="quiz-theme-sepia"
              onClick={() => setTheme("sepia")}
              title="护眼模式"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                theme === "sepia" ? "bg-amber-700 text-white" : "opacity-70 hover:opacity-100"
              }`}
            >
              <SunMedium className="h-3.5 w-3.5" /> 护眼
            </button>
            <button
              type="button"
              data-testid="quiz-theme-dark"
              onClick={() => setTheme("dark")}
              title="夜间模式"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                theme === "dark" ? "bg-slate-700 text-white" : "opacity-70 hover:opacity-100"
              }`}
            >
              <Moon className="h-3.5 w-3.5" /> 夜间
            </button>
          </div>

          {/* Filters */}
          <div className="flex items-center gap-1.5 text-xs">
            <Filter className="h-3.5 w-3.5 opacity-60" />
            <select
              aria-label="按章节筛选"
              value={chapterId}
              onChange={(e) => setChapterId(e.target.value)}
              className={`rounded-md border px-2 py-1 text-xs ${palette.input}`}
            >
              <option value="">全部章节</option>
              {chapters.map((ch) => (
                <option key={ch.chapter_id} value={ch.chapter_id}>
                  {ch.title}
                </option>
              ))}
            </select>

            <select
              aria-label="按题型筛选"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className={`rounded-md border px-2 py-1 text-xs ${palette.input}`}
            >
              <option value="all">全部题型</option>
              <option value="choice">单选题</option>
              <option value="multi_choice">多选题</option>
              <option value="fill_blank">填空题</option>
              <option value="subjective">主观题</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center gap-1 text-xs font-medium">
            <input type="checkbox" checked={wrongOnly} onChange={(e) => setWrongOnly(e.target.checked)} />
            只看错题
          </label>
          <label className="flex cursor-pointer items-center gap-1 text-xs font-medium">
            <input
              type="checkbox"
              data-testid="quiz-filter-bookmarked"
              checked={bookmarkedOnly}
              onChange={(e) => setBookmarkedOnly(e.target.checked)}
            />
            只看收藏
          </label>
        </div>
      </div>

      {/* Body: Left Answer Sheet + Right Practice Area */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {sheetOpen && (
          <aside
            data-testid="quiz-answer-sheet"
            className={`flex w-64 shrink-0 flex-col border-r p-3.5 ${palette.sheet}`}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-bold">答题卡</span>
              <span className={`text-[11px] tabular-nums ${palette.muted}`}>
                {filteredQuestions.length} 题
              </span>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-1.5 text-[11px] tabular-nums">
              <div className="rounded-md bg-emerald-500/10 px-2 py-1 text-emerald-600">
                已掌握：{stats.mastered}
              </div>
              <div className="rounded-md bg-rose-500/10 px-2 py-1 text-rose-600">
                错题：{stats.wrong + stats.partial}
              </div>
              <div className="rounded-md bg-slate-500/10 px-2 py-1 opacity-80">
                未做：{stats.unattempted}
              </div>
              <div className="rounded-md bg-amber-500/10 px-2 py-1 text-amber-600">
                收藏：{stats.bookmarked}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              <div className="grid grid-cols-5 gap-1.5">
                {filteredQuestions.map((q, idx) => {
                  const isCurrent = idx === currentIdx;
                  const hasDraft = Boolean((answers[q.question_id] || "").trim());
                  const isStarred = Boolean(bookmarks[q.question_id]);

                  let tone = "border-slate-300/70 bg-transparent";
                  if (q.mastery_level === "mastered") {
                    tone = "border-emerald-400 bg-emerald-500/15 text-emerald-700 font-semibold";
                  } else if (q.mastery_level === "wrong") {
                    tone = "border-rose-400 bg-rose-500/15 text-rose-700 font-semibold";
                  } else if (q.mastery_level === "partial") {
                    tone = "border-amber-400 bg-amber-500/15 text-amber-700 font-semibold";
                  } else if (hasDraft) {
                    tone = "border-indigo-400 bg-indigo-500/15 text-indigo-700 font-semibold";
                  }

                  return (
                    <button
                      key={q.question_id}
                      type="button"
                      data-testid={`quiz-card-btn-${q.question_id}`}
                      onClick={() => jumpToQuestion(idx, q.question_id)}
                      className={`relative flex h-8 items-center justify-center rounded-md border text-xs tabular-nums transition ${tone} ${
                        isCurrent ? "ring-2 ring-indigo-500 ring-offset-1" : ""
                      }`}
                    >
                      {idx + 1}
                      {isStarred && (
                        <span
                          aria-hidden="true"
                          className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-400"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 space-y-1.5 border-t border-slate-200/70 pt-3">
              <button
                type="button"
                data-testid="quiz-batch-submit"
                disabled={batchSubmitting || draftPendingQuestions.length === 0}
                onClick={() => void handleBatchSubmit()}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-45"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                {batchSubmitting
                  ? "批量判分中..."
                  : `批量检查已选 (${draftPendingQuestions.length})`}
              </button>
              <button
                type="button"
                onClick={() => setAnswers({})}
                className="flex w-full items-center justify-center gap-1 rounded-lg border border-slate-300/70 px-3 py-1.5 text-[11px] opacity-80 hover:opacity-100"
              >
                <RotateCcw className="h-3 w-3" />
                清空未交作答
              </button>
            </div>
          </aside>
        )}

        {/* Main Practice Viewport */}
        <main className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-4xl space-y-5">
            {errorMsg && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {errorMsg}
              </div>
            )}

            {filteredQuestions.length === 0 ? (
              <div
                className={`rounded-2xl border border-dashed py-14 text-center text-sm ${palette.card} ${palette.muted}`}
              >
                当前筛选条件下暂无题目，可先在三栏工作台上传试卷，或调整章节 / 错题 / 收藏筛选。
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  {visibleQuestions.map((q) => {
                    const realIdx = filteredQuestions.findIndex((item) => item.question_id === q.question_id);
                    return renderQuestionCard(q, realIdx >= 0 ? realIdx : 0);
                  })}
                </div>

                {viewMode === "single" && filteredQuestions.length > 1 && (
                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      data-testid="quiz-prev-btn"
                      disabled={currentIdx <= 0}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                      className={`inline-flex items-center gap-1 rounded-lg border px-3.5 py-2 text-xs font-medium disabled:opacity-40 ${palette.card}`}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      上一题
                    </button>

                    <span className={`text-xs tabular-nums ${palette.muted}`}>
                      {currentIdx + 1} / {filteredQuestions.length} · 快捷键 A-D 选答 / ← → 切题
                    </span>

                    <button
                      type="button"
                      data-testid="quiz-next-btn"
                      disabled={currentIdx >= filteredQuestions.length - 1}
                      onClick={() => setCurrentIdx((i) => Math.min(filteredQuestions.length - 1, i + 1))}
                      className={`inline-flex items-center gap-1 rounded-lg border px-3.5 py-2 text-xs font-medium disabled:opacity-40 ${palette.card}`}
                    >
                      下一题
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      {/* Lightbox Image Zoom Modal */}
      {lightboxUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-6"
        >
          <button
            type="button"
            aria-label="关闭放大预览"
            onClick={() => setLightboxUrl(null)}
            className="absolute top-4 right-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="放大题目插图"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[90vw] rounded-xl bg-white p-2 shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
