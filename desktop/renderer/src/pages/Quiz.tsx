import {
  Archive,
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
  onOpenSource?: (source: CitationSource) => void;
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
    light: "bg-sunken text-ink-600 border border-line",
    sepia: "bg-[#ede5cf] text-[#6d5f49] border border-[#ddd0b0]",
    dark: "bg-[#232733] text-[#cfc5b6] border border-[#353b4b]",
  },
  mastered: {
    label: "已掌握",
    light: "bg-sage-50 text-sage-700 border border-sage-200",
    sepia: "bg-[#e7efe0] text-[#3e5432] border border-[#c3d2b6]",
    dark: "bg-[#212f20] text-[#a7c494] border border-[#465b39]",
  },
  partial: {
    label: "部分掌握",
    light: "bg-ochre-50 text-ochre-700 border border-ochre-200",
    sepia: "bg-[#f5ebd2] text-[#7a5617] border border-[#dfc48a]",
    dark: "bg-[#302718] text-[#e5bc69] border border-[#7a5617]",
  },
  wrong: {
    label: "错题待巩固",
    light: "bg-cinnabar-50 text-cinnabar-600 border border-cinnabar-100",
    sepia: "bg-[#f6e3dc] text-[#7c2d1e] border border-[#e3b5a6]",
    dark: "bg-[#34201c] text-[#ec9c89] border border-[#7c2d1e]",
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
    segWrap: string;
    segActive: string;
    segIdle: string;
    tagVideo: string;
    tagStatic: string;
    optionIdle: string;
    optionActive: string;
    letterIdle: string;
    letterActive: string;
    draftBox: string;
    foldedBox: string;
    footerDivider: string;
    footerBtn: string;
    answerBox: string;
    answerDivider: string;
    answerTitle: string;
    sourceChip: string;
    cachedBadge: string;
    navBtn: string;
    kbd: string;
    statMastered: string;
    statWrong: string;
    statUnattempted: string;
    statBookmarked: string;
    cardMastered: string;
    cardWrong: string;
    cardPartial: string;
    cardPicked: string;
    badgeAi: string;
    badgeOffline: string;
    badgeUploaded: string;
    btnMasteredIdle: string;
    btnWrongIdle: string;
  }
> = {
  light: {
    root: "bg-canvas text-ink-900",
    bar: "border-line bg-paper text-ink-900",
    card: "border-line bg-sheet text-ink-900 shadow-card",
    sheet: "border-line bg-paper text-ink-800",
    muted: "text-ink-500",
    heading: "text-ink-900",
    input: "border-line-strong bg-raised text-ink-900 placeholder:text-ink-400",
    border: "border-line",
    segWrap: "bg-sunken border-line",
    segActive: "bg-raised text-ink-900 shadow-card",
    segIdle: "text-ink-500 hover:text-ink-800",
    tagVideo: "bg-coral-50 text-coral-600 border border-coral-100 hover:bg-coral-100",
    tagStatic: "bg-sunken text-ink-600 border border-line",
    optionIdle: "border-line bg-paper text-ink-800 hover:border-clay-300 hover:bg-clay-50/40",
    optionActive: "border-clay-400 bg-clay-50 text-ink-900 ring-1 ring-clay-200",
    letterIdle: "border-line-strong bg-raised text-ink-600",
    letterActive: "border-clay-500 bg-clay-500 text-white",
    draftBox: "border-line-strong bg-canvas/70 text-ink-500",
    foldedBox: "border-line-strong bg-canvas text-ink-500",
    footerDivider: "border-line-soft",
    footerBtn: "text-ink-600 hover:bg-sunken hover:text-ink-900",
    answerBox: "border-line border-l-[3px] border-l-sage-500 bg-paper text-ink-900 shadow-card",
    answerDivider: "border-line-soft",
    answerTitle: "text-ink-900",
    sourceChip: "bg-raised text-ink-700 border border-line",
    cachedBadge: "bg-sunken text-ink-600 border border-line",
    navBtn: "border-line-strong bg-raised text-ink-700 hover:bg-sunken hover:text-ink-900",
    kbd: "border-line-strong bg-raised text-ink-600",
    statMastered: "bg-sage-50 text-sage-700 border border-sage-200",
    statWrong: "bg-cinnabar-50 text-cinnabar-600 border border-cinnabar-100",
    statUnattempted: "bg-sunken text-ink-600 border border-line",
    statBookmarked: "bg-ochre-50 text-ochre-700 border border-ochre-200",
    cardMastered: "border-sage-400 bg-sage-50 text-sage-700 font-semibold",
    cardWrong: "border-cinnabar-200 bg-cinnabar-50 text-cinnabar-600 font-semibold",
    cardPartial: "border-ochre-400 bg-ochre-50 text-ochre-700 font-semibold",
    cardPicked: "border-clay-300 bg-clay-50 text-clay-700 font-semibold",
    badgeAi: "bg-clay-50 text-clay-700 border border-clay-200",
    badgeOffline: "bg-ochre-50 text-ochre-700 border border-ochre-200",
    badgeUploaded: "bg-sage-50 text-sage-700 border border-sage-200",
    btnMasteredIdle: "bg-sage-50 text-sage-700 border border-sage-200 hover:bg-sage-100",
    btnWrongIdle: "bg-cinnabar-50 text-cinnabar-600 border border-cinnabar-100 hover:bg-cinnabar-100",
  },
  sepia: {
    root: "bg-[#f4efe1] text-[#3a3022]",
    bar: "border-[#e4dbc4] bg-[#faf6ea] text-[#3a3022]",
    card: "border-[#e2d7bc] bg-[#fdfbf4] text-[#3a3022] shadow-card",
    sheet: "border-[#e4dbc4] bg-[#faf6ea] text-[#3a3022]",
    muted: "text-[#786852]",
    heading: "text-[#2d2418]",
    input: "border-[#d8ccb0] bg-[#fffdf7] text-[#3a3022] placeholder:text-[#96866d]",
    border: "border-[#e2d7bc]",
    segWrap: "bg-[#ede5cf] border-[#ddd0b0]",
    segActive: "bg-[#fffdf7] text-[#2d2418] shadow-card",
    segIdle: "text-[#6b5a44] hover:text-[#2d2418]",
    tagVideo: "bg-[#faeae2] text-[#b5523a] border border-[#f0cfc2] hover:bg-[#f6dcd0]",
    tagStatic: "bg-[#ede5cf] text-[#5b4b37] border border-[#ddd0b0]",
    optionIdle: "border-[#e2d8be] bg-[#faf6ea] text-[#3a3022] hover:border-[#c2673f]/50 hover:bg-[#f6eedb]",
    optionActive: "border-[#c2673f] bg-[#f7e9d9] text-[#2d2418] ring-1 ring-[#d07f57]/40",
    letterIdle: "border-[#cfc09e] bg-[#fffdf7] text-[#6b5a44]",
    letterActive: "border-[#c2673f] bg-[#c2673f] text-white",
    draftBox: "border-[#d8ccb0] bg-[#f4efe1]/80 text-[#786852]",
    foldedBox: "border-[#d8ccb0] bg-[#f4efe1] text-[#786852]",
    footerDivider: "border-[#e8dec5]",
    footerBtn: "text-[#6b5a44] hover:bg-[#efe7d3] hover:text-[#2d2418]",
    answerBox: "border-[#dcc9a3] border-l-[3px] border-l-[#6f8a5c] bg-[#f8f2e2] text-[#3a3022] shadow-card",
    answerDivider: "border-[#e2d2ae]",
    answerTitle: "text-[#3a2c1c]",
    sourceChip: "bg-[#fffdf6] text-[#5b4b37] border border-[#ddd0b0]",
    cachedBadge: "bg-[#ede5cf] text-[#5b4b37] border border-[#ddd0b0]",
    navBtn: "border-[#e2d7bc] bg-[#fdfbf4] text-[#3a3022] hover:bg-[#f3ebd6]",
    kbd: "border-[#d8ccb0] bg-[#fffdf7] text-[#6b5a44]",
    statMastered: "bg-[#e7efe0] text-[#3e5432] border border-[#c3d2b6]",
    statWrong: "bg-[#f6e3dc] text-[#7c2d1e] border border-[#e3b5a6]",
    statUnattempted: "bg-[#ede5cf] text-[#6d5f49] border border-[#ddd0b0]",
    statBookmarked: "bg-[#f5ebd2] text-[#7a5617] border border-[#dfc48a]",
    cardMastered: "border-[#6f8a5c] bg-[#e7efe0] text-[#3e5432] font-semibold",
    cardWrong: "border-[#c97865] bg-[#f6e3dc] text-[#7c2d1e] font-semibold",
    cardPartial: "border-[#c08a2a] bg-[#f5ebd2] text-[#7a5617] font-semibold",
    cardPicked: "border-[#c2673f] bg-[#f7e9d9] text-[#8a4326] font-semibold",
    badgeAi: "bg-[#f7e9d9] text-[#8a4326] border border-[#e6c4aa]",
    badgeOffline: "bg-[#f5ebd2] text-[#7a5617] border border-[#dfc48a]",
    badgeUploaded: "bg-[#e7efe0] text-[#3e5432] border border-[#c3d2b6]",
    btnMasteredIdle: "bg-[#e7efe0] text-[#3e5432] border border-[#c3d2b6] hover:bg-[#dce5d3]",
    btnWrongIdle: "bg-[#f6e3dc] text-[#7c2d1e] border border-[#e3b5a6] hover:bg-[#f0d4ca]",
  },
  dark: {
    root: "bg-[#11151d] text-[#efe8dc]",
    bar: "border-[#2a2f3c] bg-[#181c25] text-[#efe8dc]",
    card: "border-[#2d3240] bg-[#1b202a] text-[#efe8dc] shadow-card",
    sheet: "border-[#2a2f3c] bg-[#181c25] text-[#efe8dc]",
    muted: "text-[#a69b8d]",
    heading: "text-[#f5efe4]",
    input: "border-[#343a49] bg-[#141821] text-[#efe8dc] placeholder:text-[#7c7266]",
    border: "border-[#2d3240]",
    segWrap: "bg-[#131720] border-[#2a2f3c]",
    segActive: "bg-[#262b38] text-[#f5efe4] shadow-card",
    segIdle: "text-[#a69b8d] hover:text-[#efe8dc]",
    tagVideo: "bg-[#33221e] text-[#f09b82] border border-[#56352c] hover:bg-[#3f2923]",
    tagStatic: "bg-[#232834] text-[#cfc5b6] border border-[#353b4b]",
    optionIdle: "border-[#2f3544] bg-[#161a23] text-[#efe8dc] hover:border-[#d07f57]/60 hover:bg-[#222734]",
    optionActive: "border-[#d07f57] bg-[#2e211a] text-[#fbf1ea] ring-1 ring-[#d07f57]/40",
    letterIdle: "border-[#41485a] bg-[#1e2330] text-[#cfc5b6]",
    letterActive: "border-[#d07f57] bg-[#c2673f] text-white",
    draftBox: "border-[#343a49] bg-[#141821] text-[#a69b8d]",
    foldedBox: "border-[#343a49] bg-[#141821] text-[#a69b8d]",
    footerDivider: "border-[#2a2f3c]",
    footerBtn: "text-[#cfc5b6] hover:bg-[#252a37] hover:text-[#f5efe4]",
    answerBox: "border-[#2f3544] border-l-[3px] border-l-[#8aa376] bg-[#171c25] text-[#efe8dc]",
    answerDivider: "border-[#2d3240]",
    answerTitle: "text-[#f5efe4]",
    sourceChip: "bg-[#232834] text-[#dfd6c7] border border-[#353b4b]",
    cachedBadge: "bg-[#232834] text-[#cfc5b6] border border-[#353b4b]",
    navBtn: "border-[#2f3544] bg-[#1b202a] text-[#efe8dc] hover:bg-[#252a37]",
    kbd: "border-[#3a4152] bg-[#232834] text-[#cfc5b6]",
    statMastered: "bg-[#212f20] text-[#a7c494] border border-[#465b39]",
    statWrong: "bg-[#34201c] text-[#ec9c89] border border-[#7c2d1e]",
    statUnattempted: "bg-[#232733] text-[#cfc5b6] border border-[#353b4b]",
    statBookmarked: "bg-[#302718] text-[#e5bc69] border border-[#7a5617]",
    cardMastered: "border-[#6f8a5c] bg-[#212f20] text-[#a7c494] font-semibold",
    cardWrong: "border-[#b8452f] bg-[#34201c] text-[#ec9c89] font-semibold",
    cardPartial: "border-[#c08a2a] bg-[#302718] text-[#e5bc69] font-semibold",
    cardPicked: "border-[#d07f57] bg-[#2e211a] text-[#ebc1a6] font-semibold",
    badgeAi: "bg-[#2e211a] text-[#ebc1a6] border border-[#6d3620]",
    badgeOffline: "bg-[#302718] text-[#e5bc69] border border-[#7a5617]",
    badgeUploaded: "bg-[#212f20] text-[#a7c494] border border-[#465b39]",
    btnMasteredIdle: "bg-[#212f20] text-[#a7c494] border border-[#465b39] hover:bg-[#2a3c29]",
    btnWrongIdle: "bg-[#34201c] text-[#ec9c89] border border-[#7c2d1e] hover:bg-[#412823]",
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
    return <div className="skeleton h-24 w-40" />;
  }
  return (
    <button
      type="button"
      onClick={() => onZoom?.(src)}
      title="点击放大查看插图"
      className="group relative overflow-hidden rounded border border-line bg-raised p-2 shadow-card"
    >
      <img src={src} alt="题目插图" className="max-h-72 rounded-sm object-contain" />
      <span className="absolute bottom-2 right-2 flex items-center gap-1 rounded-sm bg-ink-900/75 px-1.5 py-0.5 text-[10px] text-paper opacity-0 transition-opacity group-hover:opacity-100">
        <ZoomIn className="h-3 w-3" /> 放大
      </span>
    </button>
  );
}

export function Quiz({ subject, offlineMode, onOpenVideoTopic, onOpenSource }: QuizProps) {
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
              sources: target.sources || [],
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
    const chapterName = q.chapter_id ? chapterTitleMap.get(q.chapter_id) : null;

    const tags =
      q.knowledge_tags && q.knowledge_tags.length > 0
        ? q.knowledge_tags
        : [subject.name, ...(chapterName ? [chapterName] : [])].filter(Boolean);

    return (
      <section
        key={q.question_id}
        ref={(el) => {
          cardRefs.current[q.question_id] = el as HTMLDivElement | null;
        }}
        className="space-y-3"
      >
        {/* Question Meta Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={`font-serif text-[15px] font-semibold tabular-nums ${palette.heading}`}>
              第 {displayIdx + 1} / {filteredQuestions.length} 题
            </span>
            {chapterName && <span className={palette.muted}>· {chapterName}</span>}
            <span className={`pill h-5 px-2 text-[11px] ${palette.border} ${palette.muted}`}>
              {QUESTION_TYPE_LABELS[q.question_type]}
            </span>
            {q.mastery_level !== "unattempted" && (
              <span className={`pill h-5 px-2 text-[11px] ${masteryMeta[theme]}`}>{masteryMeta.label}</span>
            )}
          </div>

          <button
            type="button"
            data-testid={`quiz-delete-${q.question_id}`}
            title="移除此题目（如试卷页眉误切分内容）"
            onClick={() => void handleDeleteQuestion(q.question_id)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] transition ${palette.muted} hover:text-cinnabar-500`}
          >
            <Trash2 className="h-3 w-3" />
            移除
          </button>
        </div>

        {/* Exam Paper Sheet Card */}
        <div
          data-testid={`quiz-card-${q.question_id}`}
          className={`rounded-lg border p-6 transition-colors ${palette.card}`}
        >
          {/* Top-Right Knowledge Point Tags (Coral B站微课 Pills) */}
          <div
            data-testid={`quiz-tags-${q.question_id}`}
            className="mb-4 flex flex-wrap items-center justify-end gap-1.5"
          >
            {tags.map((tag, idx) =>
              onOpenVideoTopic ? (
                <button
                  key={tag}
                  type="button"
                  data-testid={`quiz-tag-video-${q.question_id}-${idx}`}
                  title={`点击查找「${tag}」的 B 站免费讲课视频`}
                  onClick={() => onOpenVideoTopic(tag)}
                  className={`pill h-6 gap-1 px-2.5 text-[11px] transition ${palette.tagVideo}`}
                >
                  <Tag className="h-3 w-3" />
                  <span>{tag}</span>
                  <PlayCircle className="h-3 w-3" />
                </button>
              ) : (
                <span key={tag} className={`pill h-6 gap-1 px-2.5 text-[11px] ${palette.tagStatic}`}>
                  <Tag className="h-3 w-3" />
                  {tag}
                </span>
              )
            )}
          </div>

          {/* Crisp Exam Stem */}
          <div className={`max-w-[74ch] text-[15px] leading-[1.78] ${palette.heading}`}>
            <MarkdownMath content={displayStem} />
          </div>

          {q.figure_urls.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-3">
              {q.figure_urls.map((figUrl) => (
                <AuthenticatedFigure key={figUrl} path={figUrl} onZoom={setLightboxUrl} />
              ))}
            </div>
          )}

          {/* Choice Options with Warm Letter Circles or Draft Paper Guidance */}
          <div className="mt-5">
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
                      className={`flex w-full cursor-pointer items-center gap-3.5 rounded-lg border px-4 py-3 text-left text-sm transition duration-150 ease-soft ${
                        isSelected ? palette.optionActive : palette.optionIdle
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-7 w-7 shrink-0 items-center justify-center ${
                          q.question_type === "multi_choice" ? "rounded-md" : "rounded-full"
                        } border text-[13px] font-semibold transition ${
                          isSelected ? palette.letterActive : palette.letterIdle
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="min-w-0 flex-1 leading-relaxed">
                        <MarkdownMath content={optText || `选项 ${letter}`} inline />
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className={`rounded-lg border border-dashed px-4 py-3 text-xs leading-relaxed ${palette.draftBox}`}>
                {q.question_type === "fill_blank"
                  ? "填空题无需在软件内打字作答，建议在草稿纸上写出答案后，点击下方「查看答案与解析」核对。"
                  : "计算 / 解答题建议先在草稿纸完成推导步骤，再点击下方「查看答案与解析」对照评分要点。"}
              </p>
            )}
          </div>

          {/* Folded-Paper Hidden Answer Curtain */}
          {!isExpanded && (
            <div
              className={`mt-5 flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-5 py-4 text-center ${palette.foldedBox}`}
            >
              <EyeOff className="h-4 w-4 opacity-75" />
              <p className="text-xs">先独立作答，答案已折叠</p>
            </div>
          )}

          {/* Action Row: 查看答案与解析 + 收藏 */}
          <div className={`mt-4 flex items-center justify-between gap-4 border-t pt-3.5 ${palette.footerDivider}`}>
            <button
              type="button"
              data-testid={`reveal-cached-${q.question_id}`}
              disabled={isExplaining}
              onClick={() => void handleToggleAnswerAndExplain(q)}
              className={`inline-flex h-8 items-center gap-1.5 rounded border px-3 text-xs font-medium transition disabled:opacity-50 ${palette.navBtn}`}
            >
              {isExplaining ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-clay-500" />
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
              className={`inline-flex h-8 items-center gap-1.5 rounded px-3 text-xs font-medium transition ${
                isBookmarked ? "text-ochre-600" : palette.footerBtn
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${isBookmarked ? "fill-ochre-400 text-ochre-500" : ""}`} />
              {isBookmarked ? "已收藏" : "收藏"}
            </button>
          </div>

          {/* Expanded Answer & Explanation Panel (Sage Left Bar) */}
          {isExpanded && explained && (
            <div
              data-testid={`cached-answer-${q.question_id}`}
              className={`mt-4 rounded-lg border p-5 text-[13.5px] ${palette.answerBox}`}
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {explained.answerSource === "ai_generated" ? (
                    <span className={`pill h-6 px-2 text-[11px] font-semibold ${palette.badgeAi}`}>
                      <Sparkles className="h-3 w-3" />
                      AI 生成解析
                    </span>
                  ) : explained.answerSource === "offline_notice" ? (
                    <span className={`pill h-6 px-2 text-[11px] font-semibold ${palette.badgeOffline}`}>
                      <CircleAlert className="h-3 w-3" />
                      离线提示
                    </span>
                  ) : (
                    <span className={`pill h-6 px-2 text-[11px] font-semibold ${palette.badgeUploaded}`}>
                      <BookOpenCheck className="h-3 w-3" />
                      原卷自带答案
                    </span>
                  )}

                  {q.has_cached_answer && explained.answerSource !== "offline_notice" && (
                    <span className={`pill h-6 px-2 text-[11px] ${palette.cachedBadge}`}>
                      <Archive className="h-3 w-3" />
                      离线缓存
                    </span>
                  )}

                  <span className={`text-xs font-semibold ${palette.answerTitle}`}>参考答案与解析</span>
                </div>

                {explained.answerSource !== "offline_notice" && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`quiz-mark-mastered-${q.question_id}`}
                      onClick={() => void handleUpdateMastery(q.question_id, "mastered")}
                      className={`inline-flex h-7 items-center gap-1 rounded px-2.5 text-[11px] font-medium transition ${
                        q.mastery_level === "mastered"
                          ? "bg-sage-600 text-white"
                          : palette.btnMasteredIdle
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      已掌握
                    </button>
                    <button
                      type="button"
                      data-testid={`quiz-mark-wrong-${q.question_id}`}
                      onClick={() => void handleUpdateMastery(q.question_id, "wrong")}
                      className={`inline-flex h-7 items-center gap-1 rounded px-2.5 text-[11px] font-medium transition ${
                        q.mastery_level === "wrong"
                          ? "bg-cinnabar-500 text-white"
                          : palette.btnWrongIdle
                      }`}
                    >
                      加入错题本
                    </button>
                  </div>
                )}
              </div>

              <MarkdownMath content={explained.ref || "暂无参考解析"} />

              {explained.feedback && (
                <div className={`mt-3 border-t pt-3 ${palette.answerDivider}`}>
                  <p className={`mb-1 text-xs font-semibold ${palette.answerTitle}`}>历史学习备注：</p>
                  <MarkdownMath content={explained.feedback} />
                </div>
              )}

              {explained.sources.length > 0 && (
                <div className={`mt-3 border-t pt-3 ${palette.answerDivider}`}>
                  <p className={`mb-1.5 text-[11px] font-medium ${palette.muted}`}>关联本校课件参考：</p>
                  <div className="flex flex-wrap gap-1.5">
                    {explained.sources.map((src) => (
                      <button type="button" disabled={!onOpenSource} onClick={() => onOpenSource?.(src)}
                        aria-label={`打开 ${src.filename} 第 ${src.preview_page_no} 页`}
                        key={src.chunk_id}
                        className={`rounded-full px-2.5 py-0.5 text-[11px] ${palette.sourceChip}`}
                      >
                        [{src.ref_id}] {src.filename} P{src.preview_page_no}
                      </button>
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
      className={`flex h-full flex-col overflow-hidden transition-colors ${palette.root}`}
    >
      {/* Top Control & Reading Theme Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5 ${palette.bar}`}>
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="quiz-sheet-toggle"
            onClick={() => setSheetOpen((v) => !v)}
            title={sheetOpen ? "收起答题卡" : "展开答题卡"}
            className={`inline-flex h-8 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition ${palette.navBtn}`}
          >
            {sheetOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            答题卡
          </button>
          <div>
            <h2 className={`font-serif text-[16px] font-semibold leading-tight ${palette.heading}`}>
              {subject.name} · 真题刷题
            </h2>
            <p className={`text-[11px] tabular-nums ${palette.muted}`}>
              共 {stats.total} 题 · 已掌握 {stats.mastered} · 掌握率 {stats.accuracy}% · 收藏 {stats.bookmarked}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* View Mode Switcher */}
          <div className={`inline-flex items-center rounded-md border p-0.5 text-xs font-medium ${palette.segWrap}`}>
            <button
              type="button"
              data-testid="quiz-mode-single"
              onClick={() => setViewMode("single")}
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 transition ${
                viewMode === "single" ? palette.segActive : palette.segIdle
              }`}
            >
              <SquareCheck className="h-3.5 w-3.5" />
              单题专注
            </button>
            <button
              type="button"
              data-testid="quiz-mode-list"
              onClick={() => setViewMode("list")}
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 transition ${
                viewMode === "list" ? palette.segActive : palette.segIdle
              }`}
            >
              <LayoutList className="h-3.5 w-3.5" />
              整卷速刷
            </button>
          </div>

          {/* Reading Theme Switcher: 明亮 / 护眼 / 夜间 */}
          <div className={`inline-flex items-center rounded-md border p-0.5 text-xs font-medium ${palette.segWrap}`}>
            <button
              type="button"
              data-testid="quiz-theme-light"
              onClick={() => setTheme("light")}
              title="明亮模式"
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 transition ${
                theme === "light" ? "bg-clay-500 text-white shadow-card" : palette.segIdle
              }`}
            >
              <Sun className="h-3.5 w-3.5" /> 明亮
            </button>
            <button
              type="button"
              data-testid="quiz-theme-sepia"
              onClick={() => setTheme("sepia")}
              title="护眼模式"
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 transition ${
                theme === "sepia" ? "bg-ochre-600 text-white shadow-card" : palette.segIdle
              }`}
            >
              <SunMedium className="h-3.5 w-3.5" /> 护眼
            </button>
            <button
              type="button"
              data-testid="quiz-theme-dark"
              onClick={() => setTheme("dark")}
              title="夜间模式"
              className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 transition ${
                theme === "dark" ? "bg-ink-900 text-paper shadow-card" : palette.segIdle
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
              className={`h-8 rounded border px-2 text-xs ${palette.input}`}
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
              className={`h-8 rounded border px-2 text-xs ${palette.input}`}
            >
              <option value="all">全部题型</option>
              <option value="choice">选择题</option>
              <option value="multi_choice">多选题</option>
              <option value="fill_blank">填空题</option>
              <option value="subjective">解答题</option>
            </select>
          </div>

          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
            <input
              type="checkbox"
              checked={wrongOnly}
              onChange={(e) => setWrongOnly(e.target.checked)}
              className="accent-clay-500"
            />
            只看错题
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium">
            <input
              type="checkbox"
              data-testid="quiz-filter-bookmarked"
              checked={bookmarkedOnly}
              onChange={(e) => setBookmarkedOnly(e.target.checked)}
              className="accent-clay-500"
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
            className={`flex w-60 shrink-0 flex-col border-r p-3.5 ${palette.sheet}`}
          >
            <div className="mb-3 flex items-center justify-between">
              <span className={`text-xs font-semibold ${palette.heading}`}>答题卡</span>
              <span className={`text-2xs tabular-nums ${palette.muted}`}>{filteredQuestions.length} 题</span>
            </div>

            <div className="mb-3 grid grid-cols-2 gap-1.5 text-2xs tabular-nums">
              <div className={`rounded px-2 py-1 ${palette.statMastered}`}>已掌握：{stats.mastered}</div>
              <div className={`rounded px-2 py-1 ${palette.statWrong}`}>错题：{stats.wrong + stats.partial}</div>
              <div className={`rounded px-2 py-1 ${palette.statUnattempted}`}>未标记：{stats.unattempted}</div>
              <div className={`rounded px-2 py-1 ${palette.statBookmarked}`}>收藏：{stats.bookmarked}</div>
            </div>

            <div className="flex-1 overflow-y-auto pr-0.5">
              <div className="grid grid-cols-5 gap-1.5">
                {filteredQuestions.map((q, idx) => {
                  const isCurrent = idx === currentIdx;
                  const hasPicked = Boolean((answers[q.question_id] || "").trim());
                  const isStarred = Boolean(bookmarks[q.question_id]);

                  let tone = `${palette.border} bg-transparent`;
                  if (q.mastery_level === "mastered") {
                    tone = palette.cardMastered;
                  } else if (q.mastery_level === "wrong") {
                    tone = palette.cardWrong;
                  } else if (q.mastery_level === "partial") {
                    tone = palette.cardPartial;
                  } else if (hasPicked) {
                    tone = palette.cardPicked;
                  }

                  return (
                    <button
                      key={q.question_id}
                      type="button"
                      data-testid={`quiz-card-btn-${q.question_id}`}
                      onClick={() => jumpToQuestion(idx, q.question_id)}
                      className={`relative flex h-8 items-center justify-center rounded border text-xs tabular-nums transition ${tone} ${
                        isCurrent ? "ring-2 ring-clay-500 ring-offset-1 ring-offset-transparent" : ""
                      }`}
                    >
                      {idx + 1}
                      {isStarred && (
                        <span
                          aria-hidden="true"
                          className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-ochre-400"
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
                className={`flex w-full items-center justify-center gap-1 rounded border px-3 py-1.5 text-[11px] font-medium transition ${palette.navBtn}`}
              >
                <RotateCcw className="h-3 w-3" />
                清空已选选项
              </button>
            </div>
          </aside>
        )}

        {/* Main Practice Viewport */}
        <main className="flex-1 overflow-y-auto px-6 py-7">
          <div className="mx-auto max-w-[780px] space-y-6">
            {errorMsg && (
              <div className="rounded-lg border border-cinnabar-100 bg-cinnabar-50 px-3.5 py-2.5 text-xs text-cinnabar-600">
                {errorMsg}
              </div>
            )}

            {loadingQuestions ? (
              <div className={`flex items-center justify-center gap-2 rounded-lg border py-16 text-sm ${palette.card} ${palette.muted}`}>
                <Loader2 className="h-4 w-4 animate-spin text-clay-500" />
                正在加载题库...
              </div>
            ) : filteredQuestions.length === 0 ? (
              <div className={`rounded-lg border border-dashed py-14 text-center text-sm ${palette.card} ${palette.muted}`}>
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
                      className={`inline-flex h-9 items-center gap-1 rounded border px-3.5 text-xs font-medium transition disabled:opacity-40 ${palette.navBtn}`}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      上一题
                    </button>

                    <div className={`flex items-center gap-1.5 text-xs tabular-nums ${palette.muted}`}>
                      <span>
                        {currentIdx + 1} / {filteredQuestions.length}
                      </span>
                      <span>·</span>
                      <kbd className={`rounded-sm border px-1.5 py-0.5 font-mono text-2xs ${palette.kbd}`}>A-D</kbd>
                      <span>选答</span>
                      <kbd className={`rounded-sm border px-1.5 py-0.5 font-mono text-2xs ${palette.kbd}`}>←</kbd>
                      <kbd className={`rounded-sm border px-1.5 py-0.5 font-mono text-2xs ${palette.kbd}`}>→</kbd>
                      <span>切题</span>
                    </div>

                    <button
                      type="button"
                      data-testid="quiz-next-btn"
                      disabled={currentIdx >= filteredQuestions.length - 1}
                      onClick={() => setCurrentIdx((i) => Math.min(filteredQuestions.length - 1, i + 1))}
                      className={`inline-flex h-9 items-center gap-1 rounded border px-3.5 text-xs font-medium transition disabled:opacity-40 ${palette.navBtn}`}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/75 p-6 backdrop-blur-[2px]"
        >
          <button
            type="button"
            aria-label="关闭放大预览"
            onClick={() => setLightboxUrl(null)}
            className="absolute right-4 top-4 rounded-full bg-paper/20 p-2 text-paper transition hover:bg-paper/30"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="放大题目插图"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[90vw] rounded-xl border border-line bg-sheet p-2 shadow-float"
          />
        </div>
      )}
    </div>
  );
}
