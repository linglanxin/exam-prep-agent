import {
  BookOpenCheck,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  Filter,
  LayoutList,
  Loader2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  RotateCcw,
  Sparkles,
  SquareCheck,
  Sun,
  SunMedium,
  Tag,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { MarkdownMath } from "@/components/MarkdownMath";
import { ApiClientError, api, fetchLocalBlobUrl } from "@/lib/api";
import type { ChapterItem, CitationSource, QuizQuestion, SubjectItem } from "@/lib/types";

interface QuizProps {
  subject: SubjectItem;
  offlineMode: boolean;
  onOpenVideoTopic?: (topic: string) => void;
}

type QuizTheme = "light" | "sepia" | "dark";
type QuizViewMode = "single" | "list";

interface RevealedExplanation {
  open: boolean;
  ref: string | null;
  feedback: string | null;
  answerSource: "uploaded" | "ai_generated" | "offline_notice";
  sources: CitationSource[];
}

const QUIZ_THEME_KEY = "exam_prep_quiz_theme_v1";

const QUESTION_TYPE_LABELS: Record<QuizQuestion["question_type"], string> = {
  choice: "选择题",
  multi_choice: "多选题",
  fill_blank: "填空题",
  subjective: "解答题",
};

const MASTERY_LABELS: Record<
  QuizQuestion["mastery_level"],
  { label: string; light: string; sepia: string; dark: string }
> = {
  unattempted: {
    label: "未标记",
    light: "bg-slate-100 text-slate-600",
    sepia: "bg-[#ede5cf] text-[#6d5f49]",
    dark: "bg-slate-800 text-slate-300 border border-slate-700",
  },
  mastered: {
    label: "已掌握",
    light: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200",
    sepia: "bg-emerald-100/80 text-emerald-900 ring-1 ring-inset ring-emerald-300",
    dark: "bg-emerald-950/70 text-emerald-300 ring-1 ring-inset ring-emerald-700/70",
  },
  partial: {
    label: "部分掌握",
    light: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
    sepia: "bg-amber-100/80 text-amber-900 ring-1 ring-inset ring-amber-300",
    dark: "bg-amber-950/60 text-amber-300 ring-1 ring-inset ring-amber-700/70",
  },
  wrong: {
    label: "错题待巩固",
    light: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200",
    sepia: "bg-rose-100/80 text-rose-900 ring-1 ring-inset ring-rose-300",
    dark: "bg-rose-950/70 text-rose-300 ring-1 ring-inset ring-rose-700/70",
  },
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
    border: string;
    tagPill: string;
    optionIdle: string;
    optionActive: string;
    optionLetter: string;
    radioIdle: string;
    radioActive: string;
    footerDivider: string;
    footerBtn: string;
    answerBox: string;
    answerDivider: string;
    answerTitle: string;
    sourceChip: string;
    navBtn: string;
  }
> = {
  light: {
    root: "bg-slate-50 text-slate-900",
    bar: "border-slate-200 bg-white",
    card: "border-slate-200 bg-white text-slate-900",
    sheet: "border-slate-200 bg-white text-slate-800",
    muted: "text-slate-500",
    heading: "text-slate-900",
    input: "border-slate-300 bg-white text-slate-900 placeholder:text-slate-400",
    border: "border-slate-200",
    tagPill: "bg-slate-600 text-white",
    optionIdle: "border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-indigo-50/40",
    optionActive: "border-indigo-500 bg-indigo-50/80 text-indigo-950 ring-1 ring-indigo-300",
    optionLetter: "text-amber-700",
    radioIdle: "border-slate-400 bg-white",
    radioActive: "border-indigo-600 bg-indigo-600 text-white",
    footerDivider: "border-slate-200",
    footerBtn: "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
    answerBox: "border-indigo-200 bg-indigo-50/60 text-slate-900",
    answerDivider: "border-indigo-200/80",
    answerTitle: "text-indigo-950",
    sourceChip: "bg-white text-slate-700 ring-1 ring-slate-200",
    navBtn: "border-slate-200 bg-white text-slate-700 hover:bg-slate-100",
  },
  sepia: {
    root: "bg-[#f4efe1] text-[#3a3022]",
    bar: "border-[#e4dbc4] bg-[#faf6ea]",
    card: "border-[#e2d7bc] bg-[#fdfbf4] text-[#3a3022]",
    sheet: "border-[#e4dbc4] bg-[#faf6ea] text-[#3a3022]",
    muted: "text-[#786852]",
    heading: "text-[#2d2418]",
    input: "border-[#d8ccb0] bg-[#fffdf7] text-[#3a3022] placeholder:text-[#96866d]",
    border: "border-[#e2d7bc]",
    tagPill: "bg-[#9c8971] text-white",
    optionIdle: "border-[#e2d8be] bg-[#fffdf7] text-[#3a3022] hover:border-[#b59467] hover:bg-[#f7f0dc]",
    optionActive: "border-[#a56b2a] bg-[#f4e7ca] text-[#2d2418] ring-1 ring-[#b97e38]/50",
    optionLetter: "text-[#9c5a1e]",
    radioIdle: "border-[#8d7b63] bg-transparent",
    radioActive: "border-[#9c5a1e] bg-[#9c5a1e] text-white",
    footerDivider: "border-[#e8dec5]",
    footerBtn: "text-[#6b5a44] hover:bg-[#efe7d3] hover:text-[#2d2418]",
    answerBox: "border-[#dcc9a3] bg-[#f8f1df] text-[#3a3022]",
    answerDivider: "border-[#e2d2ae]",
    answerTitle: "text-[#4a3620]",
    sourceChip: "bg-[#fffdf6] text-[#5b4b37] ring-1 ring-[#ddd0b0]",
    navBtn: "border-[#e2d7bc] bg-[#fdfbf4] text-[#3a3022] hover:bg-[#f3ebd6]",
  },
  dark: {
    root: "bg-[#11151d] text-slate-100",
    bar: "border-slate-800 bg-[#181d27] text-slate-100",
    card: "border-slate-700/80 bg-[#1a202c] text-slate-100",
    sheet: "border-slate-800 bg-[#181d27] text-slate-100",
    muted: "text-slate-400",
    heading: "text-slate-100",
    input: "border-slate-700 bg-[#11151d] text-slate-100 placeholder:text-slate-500",
    border: "border-slate-700/80",
    tagPill: "border border-slate-600 bg-slate-700/90 text-slate-100",
    optionIdle: "border-slate-700 bg-[#141923] text-slate-100 hover:border-indigo-400/70 hover:bg-slate-800/80",
    optionActive: "border-indigo-400 bg-indigo-950/75 text-indigo-50 ring-1 ring-indigo-500/60",
    optionLetter: "text-amber-400",
    radioIdle: "border-slate-500 bg-transparent",
    radioActive: "border-indigo-500 bg-indigo-500 text-white",
    footerDivider: "border-slate-700/80",
    footerBtn: "text-slate-300 hover:bg-slate-800 hover:text-white",
    answerBox: "border-indigo-500/40 bg-[#141b2d] text-slate-100",
    answerDivider: "border-slate-700",
    answerTitle: "text-indigo-200",
    sourceChip: "bg-slate-800 text-slate-200 ring-1 ring-slate-700",
    navBtn: "border-slate-700 bg-[#1a202c] text-slate-100 hover:bg-slate-800",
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

function stripLeadingQuestionNumber(stem: string): string {
  return stem.replace(/^\s*(?:第\s*\d{1,3}\s*题|\d{1,3}\s*[.、．\)）])\s*/, "").trim();
}

function splitStemAndOptions(
  stemMd: string,
  options: string[]
): { displayStem: string; parsedOptions: Record<string, string> } {
  const parsedOptions: Record<string, string> = {};
  const cleanStem = stripLeadingQuestionNumber(stemMd);

  if (!options.length) {
    return { displayStem: cleanStem, parsedOptions };
  }

  const normalizedLetters = options.map((o) => o.trim().toUpperCase()).filter(Boolean);
  let firstOptionMatchIdx: number | null = null;

  for (let i = 0; i < normalizedLetters.length; i++) {
    const letter = normalizedLetters[i];
    const nextLetters = normalizedLetters.slice(i + 1).join("");
    const boundary = nextLetters
      ? `(?=\\s+(?:[（(]?[${nextLetters}][\\)）]?)(?:[.．、:：\\s]|$)|$)`
      : "$";
    const pattern = new RegExp(
      `(?:^|\\s)[（(]?${letter}[\\)）]?[.．、:：]\\s*(.+?)${boundary}`,
      "s"
    );
    const match = cleanStem.match(pattern);
    if (match && match[1]) {
      parsedOptions[letter] = match[1].trim();
      if (match.index !== undefined && (firstOptionMatchIdx === null || match.index < firstOptionMatchIdx)) {
        firstOptionMatchIdx = match.index;
      }
    }
  }

  // Strip the trailing option block from the top stem when options are successfully parsed so they don't duplicate.
  if (Object.keys(parsedOptions).length >= 2 && firstOptionMatchIdx !== null && firstOptionMatchIdx > 0) {
    const stemOnly = cleanStem.slice(0, firstOptionMatchIdx).trim();
    if (stemOnly.length >= 2) {
      return { displayStem: stemOnly, parsedOptions };
    }
  }

  return { displayStem: cleanStem, parsedOptions };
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
    return <div className="h-24 w-40 animate-pulse rounded bg-slate-500/20" />;
  }
  return (
    <button
      type="button"
      onClick={() => onZoom?.(src)}
      title="点击放大查看插图"
      className="group relative overflow-hidden rounded-lg border border-slate-300/60 bg-white p-1 shadow-2xs"
    >
      <img src={src} alt="题目插图" className="max-h-64 rounded object-contain" />
      <span className="absolute right-2 bottom-2 flex items-center gap-1 rounded bg-slate-900/70 px-1.5 py-0.5 text-[10px] text-white opacity-0 transition-opacity group-hover:opacity-100">
        <ZoomIn className="h-3 w-3" /> 放大
      </span>
    </button>
  );
}

export function Quiz({ subject, offlineMode, onOpenVideoTopic }: QuizProps) {
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>(subject.chapters || []);
  const [loadingQuestions, setLoadingQuestions] = useState<boolean>(true);
  const [wrongOnly, setWrongOnly] = useState(false);
  const [bookmarkedOnly, setBookmarkedOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [chapterId, setChapterId] = useState("");
  const [viewMode, setViewMode] = useState<QuizViewMode>("single");
  const [theme, setTheme] = useState<QuizTheme>(loadSavedTheme);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, RevealedExplanation>>({});
  const [explainingId, setExplainingId] = useState<string | null>(null);
  const [bookmarks, setBookmarks] = useState<Record<string, boolean>>(() => loadBookmarks(subject.subject_id));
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
    setLoadingQuestions(true);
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
    } finally {
      setLoadingQuestions(false);
    }
  }

  useEffect(() => {
    void loadQuestions();
  }, [subject.subject_id, chapterId, wrongOnly]);

  const chapterTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ch of chapters) {
      map.set(ch.chapter_id, ch.title);
    }
    return map;
  }, [chapters]);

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
      setAnswers((prev) => ({ ...prev, [q.question_id]: prev[q.question_id] === clean ? "" : clean }));
    }
  }

  async function handleToggleAnswerAndExplain(q: QuizQuestion) {
    const qid = q.question_id;
    const existing = revealed[qid];
    if (existing) {
      setRevealed((prev) => ({
        ...prev,
        [qid]: { ...existing, open: !existing.open },
      }));
      return;
    }

    setErrorMsg(null);
    if (q.has_cached_answer) {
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
            [qid]: {
              open: true,
              ref: target.reference_answer_md,
              feedback: target.last_feedback_md,
              answerSource: target.answer_source === "ai_generated" ? "ai_generated" : "uploaded",
              sources: [],
            },
          }));
        }
      } catch (err: unknown) {
        setErrorMsg(err instanceof ApiClientError ? err.message : "读取缓存解析失败");
      }
      return;
    }

    if (offlineMode) {
      setRevealed((prev) => ({
        ...prev,
        [qid]: {
          open: true,
          ref: "当前处于离线模式，本题原卷未附带自带答案；恢复联网并配置 API Key 后，点击本按钮即可由 AI 自动生成详细解析并缓存在本地。",
          feedback: null,
          answerSource: "offline_notice",
          sources: [],
        },
      }));
      return;
    }

    setExplainingId(qid);
    try {
      const res = await api.explainQuestion(qid);
      setQuestions((prev) =>
        prev.map((item) =>
          item.question_id === qid
            ? {
                ...item,
                has_cached_answer: true,
                answer_source: res.answer_source,
                knowledge_tags: res.knowledge_tags,
              }
            : item
        )
      );
      setRevealed((prev) => ({
        ...prev,
        [qid]: {
          open: true,
          ref: res.reference_answer_md,
          feedback: null,
          answerSource: res.answer_source,
          sources: res.sources || [],
        },
      }));
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "AI 生成答案与解析失败");
    } finally {
      setExplainingId(null);
    }
  }

  async function handleUpdateMastery(qid: string, mastery: QuizQuestion["mastery_level"]) {
    setErrorMsg(null);
    try {
      await api.updateQuestionMastery(qid, mastery);
      setQuestions((prev) =>
        prev.map((item) => (item.question_id === qid ? { ...item, mastery_level: mastery } : item))
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "更新掌握状态失败");
    }
  }

  async function handleDeleteQuestion(qid: string) {
    setErrorMsg(null);
    try {
      await api.deleteQuestion(qid);
      setQuestions((prev) => prev.filter((item) => item.question_id !== qid));
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "删除题目失败");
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
      if (ev.key === "Escape" && lightboxUrl) {
        setLightboxUrl(null);
        return;
      }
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
  }, [currentIdx, filteredQuestions, lightboxUrl, viewMode]);

  const palette = THEME_SURFACE[theme];
  const visibleQuestions =
    viewMode === "single"
      ? filteredQuestions[currentIdx]
        ? [filteredQuestions[currentIdx]]
        : []
      : filteredQuestions;

  function renderQuestionBlock(q: QuizQuestion, displayIdx: number) {
    const explained = revealed[q.question_id];
    const isExpanded = Boolean(explained?.open);
    const isExplaining = explainingId === q.question_id;
    const isBookmarked = Boolean(bookmarks[q.question_id]);
    const currentAns = answers[q.question_id] || "";
    const selectedLetters = new Set(currentAns.toUpperCase().replace(/[^A-F]/g, "").split("").filter(Boolean));
    const { displayStem, parsedOptions } = splitStemAndOptions(q.stem_md, q.options);
    const masteryMeta = MASTERY_LABELS[q.mastery_level];
    const isChoiceType = (q.question_type === "choice" || q.question_type === "multi_choice") && q.options.length > 0;

    const tags =
      q.knowledge_tags && q.knowledge_tags.length > 0
        ? q.knowledge_tags
        : [
            subject.name,
            ...(q.chapter_id && chapterTitleMap.get(q.chapter_id) ? [chapterTitleMap.get(q.chapter_id)!] : []),
          ].filter(Boolean);

    return (
      <section
        key={q.question_id}
        ref={(el) => {
          cardRefs.current[q.question_id] = el as HTMLDivElement | null;
        }}
        className="space-y-3"
      >
        {/* Question Header + Stem Above Card (matching reference screenshot) */}
        <div className="space-y-2 px-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className={`text-sm font-bold tabular-nums ${palette.heading}`}>{displayIdx + 1}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${palette.muted} border ${palette.border}`}
              >
                {QUESTION_TYPE_LABELS[q.question_type]}
              </span>
              {q.mastery_level !== "unattempted" && (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${masteryMeta[theme]}`}>
                  {masteryMeta.label}
                </span>
              )}
            </div>

            <button
              type="button"
              data-testid={`quiz-delete-${q.question_id}`}
              title="移除此题目（如试卷页眉误切分内容）"
              onClick={() => void handleDeleteQuestion(q.question_id)}
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition ${palette.muted} hover:text-rose-500`}
            >
              <Trash2 className="h-3 w-3" />
              移除
            </button>
          </div>

          <div className={`max-w-[76ch] text-[15px] leading-relaxed ${palette.heading}`}>
            <MarkdownMath content={displayStem} />
          </div>

          {q.figure_urls.length > 0 && (
            <div className="pt-1 flex flex-wrap gap-3">
              {q.figure_urls.map((figUrl) => (
                <AuthenticatedFigure key={figUrl} path={figUrl} onZoom={setLightboxUrl} />
              ))}
            </div>
          )}
        </div>

        {/* Rounded Card Container: Top-Right Knowledge Tags + Options/Hint + Bottom Actions */}
        <div
          data-testid={`quiz-card-${q.question_id}`}
          className={`rounded-2xl border px-6 py-5 shadow-xs transition-colors ${palette.card}`}
        >
          {/* Top-Right Knowledge Point Tag Strip */}
          <div
            data-testid={`quiz-tags-${q.question_id}`}
            className="mb-4 flex flex-wrap items-center justify-end gap-2"
          >
            {tags.map((tag, idx) =>
              onOpenVideoTopic ? (
                <button
                  key={tag}
                  type="button"
                  data-testid={`quiz-tag-video-${q.question_id}-${idx}`}
                  title={`点击查找「${tag}」的 B 站免费讲课视频`}
                  onClick={() => onOpenVideoTopic(tag)}
                  className={`group inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition hover:opacity-90 ${palette.tagPill}`}
                >
                  <Tag className="h-3 w-3" />
                  <span>{tag}</span>
                  <PlayCircle className="h-3 w-3 opacity-80 group-hover:opacity-100" />
                </button>
              ) : (
                <span
                  key={tag}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${palette.tagPill}`}
                >
                  <Tag className="h-3 w-3" />
                  {tag}
                </span>
              )
            )}
          </div>

          {/* Choice Questions: Vertical Full-Width Option Rows with Left Radio Circle & Bold Amber Letter */}
          {isChoiceType ? (
            <div className="flex flex-col gap-2.5">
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
                    className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                      isSelected ? palette.optionActive : palette.optionIdle
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-4 w-4 shrink-0 items-center justify-center ${
                        q.question_type === "multi_choice" ? "rounded" : "rounded-full"
                      } border ${isSelected ? palette.radioActive : palette.radioIdle}`}
                    >
                      {isSelected && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                    </span>
                    <span className={`shrink-0 font-bold ${palette.optionLetter}`}>{letter}.</span>
                    <span className="min-w-0 flex-1 leading-snug">
                      <MarkdownMath content={optText || `选项 ${letter}`} inline />
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className={`rounded-xl border border-dashed px-4 py-3 text-xs ${palette.border} ${palette.muted}`}>
              {q.question_type === "fill_blank"
                ? "填空题无需在软件内打字作答，建议在草稿纸上写出答案后，点击下方「查看答案与解析」核对。"
                : "计算 / 解答题建议先在草稿纸完成推导步骤，再点击下方「查看答案与解析」对照评分要点。"}
            </p>
          )}

          {/* Bottom-Center Action Row: 查看答案与解析 + 收藏 */}
          <div className={`mt-5 flex items-center justify-center gap-8 border-t pt-3.5 ${palette.footerDivider}`}>
            <button
              type="button"
              data-testid={`reveal-cached-${q.question_id}`}
              disabled={isExplaining}
              onClick={() => void handleToggleAnswerAndExplain(q)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${palette.footerBtn}`}
            >
              {isExplaining ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  AI 正在生成解析...
                </>
              ) : isExpanded ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" />
                  收起答案与解析
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  查看答案与解析
                </>
              )}
            </button>

            <button
              type="button"
              data-testid={`quiz-bookmark-${q.question_id}`}
              aria-label={isBookmarked ? "取消收藏" : "收藏本题"}
              onClick={() => toggleBookmark(q.question_id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                isBookmarked ? "text-amber-500" : palette.footerBtn
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? "fill-amber-400 text-amber-500" : ""}`} />
              {isBookmarked ? "已收藏" : "收藏"}
            </button>
          </div>

          {/* Expandable Answer & Explanation Box */}
          {isExpanded && explained && (
            <div
              data-testid={`cached-answer-${q.question_id}`}
              className={`mt-4 rounded-xl border p-4 text-xs ${palette.answerBox}`}
            >
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {explained.answerSource === "ai_generated" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-400 ring-1 ring-indigo-500/30">
                      <Sparkles className="h-3 w-3" />
                      AI 生成解析
                    </span>
                  ) : explained.answerSource === "offline_notice" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-500 ring-1 ring-amber-500/30">
                      <CircleAlert className="h-3 w-3" />
                      离线提示
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-500 ring-1 ring-emerald-500/30">
                      <BookOpenCheck className="h-3 w-3" />
                      原卷自带答案
                    </span>
                  )}
                  <span className={`font-semibold ${palette.answerTitle}`}>参考答案与解析</span>
                </div>

                {explained.answerSource !== "offline_notice" && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`quiz-mark-mastered-${q.question_id}`}
                      onClick={() => void handleUpdateMastery(q.question_id, "mastered")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                        q.mastery_level === "mastered"
                          ? "bg-emerald-600 text-white"
                          : "bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25"
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      已掌握
                    </button>
                    <button
                      type="button"
                      data-testid={`quiz-mark-wrong-${q.question_id}`}
                      onClick={() => void handleUpdateMastery(q.question_id, "wrong")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                        q.mastery_level === "wrong"
                          ? "bg-rose-600 text-white"
                          : "bg-rose-500/15 text-rose-500 hover:bg-rose-500/25"
                      }`}
                    >
                      加入错题本
                    </button>
                  </div>
                )}
              </div>

              <MarkdownMath content={explained.ref || "暂无参考解析"} />

              {explained.feedback && (
                <div className={`mt-2.5 border-t pt-2.5 ${palette.answerDivider}`}>
                  <p className={`mb-1 font-semibold ${palette.answerTitle}`}>历史学习备注：</p>
                  <MarkdownMath content={explained.feedback} />
                </div>
              )}

              {explained.sources.length > 0 && (
                <div className={`mt-2.5 border-t pt-2 ${palette.answerDivider}`}>
                  <p className={`mb-1.5 text-[11px] font-medium ${palette.muted}`}>关联本校课件参考：</p>
                  <div className="flex flex-wrap gap-1.5">
                    {explained.sources.map((src) => (
                      <span
                        key={src.chunk_id}
                        className={`rounded-md px-2 py-0.5 text-[11px] ${palette.sourceChip}`}
                      >
                        [{src.ref_id}] {src.filename} P{src.preview_page_no}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <div
      data-testid="quiz-workspace"
      className={`flex h-[calc(100vh-52px)] flex-col overflow-hidden transition-colors ${palette.root}`}
    >
      {/* Top Control & Theme Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5 ${palette.bar}`}>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="quiz-sheet-toggle"
            onClick={() => setSheetOpen((v) => !v)}
            title={sheetOpen ? "收起答题卡" : "展开答题卡"}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition ${palette.border} ${palette.footerBtn}`}
          >
            {sheetOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            答题卡
          </button>
          <div>
            <h2 className={`text-sm font-bold ${palette.heading}`}>{subject.name} · 真题刷题</h2>
            <p className={`text-[11px] tabular-nums ${palette.muted}`}>
              共 {stats.total} 题 · 已掌握 {stats.mastered} · 掌握率 {stats.accuracy}% · 收藏 {stats.bookmarked}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Switcher */}
          <div className={`flex items-center rounded-lg border p-0.5 text-xs font-medium ${palette.border}`}>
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

          {/* Reading Theme Switcher: 明亮 / 护眼 / 夜间 */}
          <div className={`flex items-center rounded-lg border p-0.5 text-xs ${palette.border}`}>
            <button
              type="button"
              data-testid="quiz-theme-light"
              onClick={() => setTheme("light")}
              title="明亮模式"
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 ${
                theme === "light" ? "bg-indigo-600 text-white" : "opacity-75 hover:opacity-100"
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
                theme === "sepia" ? "bg-amber-700 text-white" : "opacity-75 hover:opacity-100"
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
                theme === "dark" ? "bg-slate-700 text-white" : "opacity-75 hover:opacity-100"
              }`}
            >
              <Moon className="h-3.5 w-3.5" /> 夜间
            </button>
          </div>

          {/* Filters */}
          <div className="flex items-center gap-1.5 text-xs">
            <Filter className={`h-3.5 w-3.5 ${palette.muted}`} />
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
              <option value="choice">选择题</option>
              <option value="multi_choice">多选题</option>
              <option value="fill_blank">填空题</option>
              <option value="subjective">解答题</option>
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
              <span className={`text-xs font-bold ${palette.heading}`}>答题卡</span>
              <span className={`text-[11px] tabular-nums ${palette.muted}`}>
                {filteredQuestions.length} 题
              </span>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-1.5 text-[11px] tabular-nums">
              <div className="rounded-md bg-emerald-500/15 px-2 py-1 text-emerald-500">
                已掌握：{stats.mastered}
              </div>
              <div className="rounded-md bg-rose-500/15 px-2 py-1 text-rose-500">
                错题：{stats.wrong + stats.partial}
              </div>
              <div className={`rounded-md bg-slate-500/15 px-2 py-1 ${palette.muted}`}>
                未标记：{stats.unattempted}
              </div>
              <div className="rounded-md bg-amber-500/15 px-2 py-1 text-amber-500">
                收藏：{stats.bookmarked}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto">
              <div className="grid grid-cols-5 gap-1.5">
                {filteredQuestions.map((q, idx) => {
                  const isCurrent = idx === currentIdx;
                  const hasPicked = Boolean((answers[q.question_id] || "").trim());
                  const isStarred = Boolean(bookmarks[q.question_id]);

                  let tone = `${palette.border} bg-transparent`;
                  if (q.mastery_level === "mastered") {
                    tone = "border-emerald-500/60 bg-emerald-500/15 text-emerald-500 font-semibold";
                  } else if (q.mastery_level === "wrong") {
                    tone = "border-rose-500/60 bg-rose-500/15 text-rose-500 font-semibold";
                  } else if (q.mastery_level === "partial") {
                    tone = "border-amber-500/60 bg-amber-500/15 text-amber-500 font-semibold";
                  } else if (hasPicked) {
                    tone = "border-indigo-500/60 bg-indigo-500/15 text-indigo-400 font-semibold";
                  }

                  return (
                    <button
                      key={q.question_id}
                      type="button"
                      data-testid={`quiz-card-btn-${q.question_id}`}
                      onClick={() => jumpToQuestion(idx, q.question_id)}
                      className={`relative flex h-8 items-center justify-center rounded-md border text-xs tabular-nums transition ${tone} ${
                        isCurrent ? "ring-2 ring-indigo-500 ring-offset-1 ring-offset-transparent" : ""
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

            <div className={`mt-3 border-t pt-3 ${palette.border}`}>
              <button
                type="button"
                onClick={() => setAnswers({})}
                className={`flex w-full items-center justify-center gap-1 rounded-lg border px-3 py-1.5 text-[11px] transition ${palette.border} ${palette.footerBtn}`}
              >
                <RotateCcw className="h-3 w-3" />
                清空已选选项
              </button>
            </div>
          </aside>
        )}

        {/* Main Practice Viewport */}
        <main className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-4xl space-y-6">
            {errorMsg && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
                {errorMsg}
              </div>
            )}

            {loadingQuestions ? (
              <div
                className={`flex items-center justify-center gap-2 rounded-2xl border py-16 text-sm ${palette.card} ${palette.muted}`}
              >
                <Loader2 className="h-4 w-4 animate-spin" />
                正在加载题库...
              </div>
            ) : filteredQuestions.length === 0 ? (
              <div
                className={`rounded-2xl border border-dashed py-14 text-center text-sm ${palette.card} ${palette.muted}`}
              >
                当前筛选条件下暂无题目，可先在三栏工作台上传试卷，或调整章节 / 错题 / 收藏筛选。
              </div>
            ) : (
              <>
                <div className="space-y-8">
                  {visibleQuestions.map((q) => {
                    const realIdx = filteredQuestions.findIndex((item) => item.question_id === q.question_id);
                    return renderQuestionBlock(q, realIdx >= 0 ? realIdx : 0);
                  })}
                </div>

                {viewMode === "single" && filteredQuestions.length > 1 && (
                  <div className="flex items-center justify-between pt-2">
                    <button
                      type="button"
                      data-testid="quiz-prev-btn"
                      disabled={currentIdx <= 0}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                      className={`inline-flex items-center gap-1 rounded-lg border px-3.5 py-2 text-xs font-medium disabled:opacity-40 ${palette.navBtn}`}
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
                      className={`inline-flex items-center gap-1 rounded-lg border px-3.5 py-2 text-xs font-medium disabled:opacity-40 ${palette.navBtn}`}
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
