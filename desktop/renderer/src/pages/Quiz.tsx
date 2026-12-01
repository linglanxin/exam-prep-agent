import { CheckCircle2, Eye, Filter, Send } from "lucide-react";
import { useEffect, useState } from "react";
import { MarkdownMath } from "@/components/MarkdownMath";
import { ApiClientError, api, fetchLocalBlobUrl } from "@/lib/api";
import type { QuizQuestion, QuizSubmitResponse, SubjectItem } from "@/lib/types";

interface QuizProps {
  subject: SubjectItem;
  offlineMode: boolean;
}

function AuthenticatedFigure({ path }: { path: string }) {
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
    return <div className="h-24 w-40 animate-pulse rounded bg-slate-100" />;
  }
  return <img src={src} alt="题目插图" className="max-h-64 rounded-lg border border-slate-200 object-contain" />;
}

export function Quiz({ subject, offlineMode }: QuizProps) {
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [wrongOnly, setWrongOnly] = useState(false);
  const [chapterId, setChapterId] = useState("");
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [results, setResults] = useState<Record<string, QuizSubmitResponse>>({});
  const [revealed, setRevealed] = useState<Record<string, { ref: string | null; feedback: string | null }>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function loadQuestions() {
    setErrorMsg(null);
    try {
      const res = await api.listQuestions(subject.subject_id, {
        chapter_id: chapterId || undefined,
        wrong_only: wrongOnly,
        reveal_cached: false,
      });
      setQuestions(res.questions);
    } catch (err: unknown) {
      setErrorMsg(err instanceof ApiClientError ? err.message : "加载题库失败");
    }
  }

  useEffect(() => {
    void loadQuestions();
  }, [subject.subject_id, chapterId, wrongOnly]);

  async function handleSubmit(q: QuizQuestion) {
    const ans = (answers[q.question_id] || "").trim();
    if (!ans) return;
    setErrorMsg(null);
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

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-8">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{subject.name} · 防剧透刷题</h2>
          <p className="text-xs text-slate-500">默认隐藏参考答案；断网离线可做客观题本地判分并展开已缓存解析</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <Filter className="h-3.5 w-3.5" />
            <select
              value={chapterId}
              onChange={(e) => setChapterId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">全部章节</option>
              {(subject.chapters || []).map((ch) => (
                <option key={ch.chapter_id} value={ch.chapter_id}>
                  {ch.title}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={wrongOnly} onChange={(e) => setWrongOnly(e.target.checked)} />
            只看错题
          </label>
        </div>
      </div>

      {errorMsg && <div className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{errorMsg}</div>}

      {questions.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-14 text-center text-sm text-slate-500">
          当前筛选条件下暂无题目，请先在工作台上传试卷或扫描题页。
        </div>
      ) : (
        <div className="space-y-4">
          {questions.map((q, idx) => {
            const graded = results[q.question_id];
            const cached = revealed[q.question_id];
            return (
              <div key={q.question_id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-xs font-bold text-indigo-700">第 {idx + 1} 题 · {q.question_type}</span>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                    掌握度：{q.mastery_level}
                  </span>
                </div>

                <MarkdownMath content={q.stem_md} />

                {q.figure_urls.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-3">
                    {q.figure_urls.map((figUrl) => (
                      <AuthenticatedFigure key={figUrl} path={figUrl} />
                    ))}
                  </div>
                )}

                <div className="mt-4 flex items-center gap-2">
                  <input
                    type="text"
                    value={answers[q.question_id] || ""}
                    onChange={(e) => setAnswers((prev) => ({ ...prev, [q.question_id]: e.target.value }))}
                    placeholder={q.options.length ? "输入选项（如 B）" : "输入你的解答..."}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSubmit(q)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {offlineMode ? "离线客观题判分" : "提交 AI 批改"}
                  </button>
                  {q.has_cached_answer && (
                    <button
                      type="button"
                      data-testid={`reveal-cached-${q.question_id}`}
                      onClick={() => void handleRevealCached(q.question_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      离线查看已缓存解析
                    </button>
                  )}
                </div>

                {graded && (
                  <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs">
                    <div className="mb-1 flex items-center gap-1.5 font-bold text-emerald-800">
                      <CheckCircle2 className="h-4 w-4" />
                      得分：{graded.score_pct} 分（{graded.is_correct ? "正确" : "需复习"}）
                    </div>
                    <MarkdownMath content={graded.feedback_md} />
                    <div className="mt-2 border-t border-emerald-200 pt-2">
                      <p className="font-semibold text-slate-700">参考解析：</p>
                      <MarkdownMath content={graded.reference_answer_md} />
                    </div>
                  </div>
                )}

                {!graded && cached && (
                  <div
                    data-testid={`cached-answer-${q.question_id}`}
                    className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5 text-xs"
                  >
                    <p className="mb-1 font-semibold text-indigo-900">本地已缓存参考解析：</p>
                    <MarkdownMath content={cached.ref || "暂无缓存解析"} />
                    {cached.feedback && (
                      <div className="mt-2 border-t border-indigo-200 pt-2">
                        <p className="font-semibold text-slate-700">历史批改记录：</p>
                        <MarkdownMath content={cached.feedback} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
