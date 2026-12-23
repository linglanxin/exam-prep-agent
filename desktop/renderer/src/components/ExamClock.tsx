import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Timer, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import type { SubjectItem } from "@/lib/types";
import { countdown, nextExam, type Exam, type Schedule } from "@/lib/exams";
import { useStudyDialog } from "./studyDialog";

const Import = lazy(() => import("./ExamImport"));
const colors = {
  later: "border-line bg-raised text-ink-700 hover:border-line-strong",
  near: "border-ochre-200 bg-ochre-50 text-ochre-700",
  soon: "border-cinnabar-200 bg-cinnabar-50 text-cinnabar-700",
};
const bar = { later: "bg-ink-300", near: "bg-ochre-500", soon: "bg-cinnabar-500" };

export function useCalendar(reader?: string) {
  const [now, setNow] = useState(Date.now);
  const [data, setData] = useState<{ reader: string; rows: Schedule[] }>();
  const [failed, setFailed] = useState(false);
  const [version, refresh] = useState(0);
  useEffect(() => {
    if (!reader) {
      setData(undefined);
      return;
    }
    let live = true;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60000);
    api
      .exams(reader)
      .then(({ exams }) => {
        if (live) {
          setData({ reader, rows: exams || [] });
          setFailed(false);
        }
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [reader, version]);
  return {
    now,
    failed,
    rows: data && data.reader === reader ? data.rows : [],
    refresh: () => refresh((n) => n + 1),
  };
}

interface Props extends ReturnType<typeof useCalendar> {
  reader: string;
  subject?: SubjectItem | null;
  offline: boolean;
  open: (subject: SubjectItem) => void;
}
export function ExamClock({ reader, subject, offline, open, now, rows, refresh, failed }: Props) {
  const [visible, setVisible] = useState(false);
  const [importing, setImporting] = useState(false);
  const [courses, setCourses] = useState<SubjectItem[]>([]);
  const [draft, setDraft] = useState<Exam & { exam_id?: string }>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const ask = useStudyDialog();
  const { current, live } = nextExam(rows, now, subject?.subject_id);
  const timing = current && countdown(current.exam_at, now, current.end_at);
  const past = rows.filter((r) => countdown(r.exam_at, now, r.end_at).ended);
  const focused = current && subject && current.subject_id === subject.subject_id;
  const extra = new Set(
    live
      .filter((r) => r !== current && (r.subject_id || r.title) !== (current.subject_id || current.title))
      .map((r) => r.subject_id || r.title),
  ).size;

  useEffect(() => {
    if (!visible) return;
    let active = true;
    api
      .listSubjects()
      .then(({ subjects }) => {
        if (active) setCourses(subjects || []);
      })
      .catch(() => {
        if (active) setNotice("暂时无法读取课程列表");
      });
    return () => {
      active = false;
    };
  }, [visible]);
  useEffect(() => {
    if (!visible || importing || busy) return;
    const outside = (e: PointerEvent) => {
      if (!host.current?.contains(e.target as Node)) setVisible(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setVisible(false);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [visible, importing, busy]);
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }
  function entry(row: Schedule) {
    const { label, level } = countdown(row.exam_at, now, row.end_at);
    const course = courses.find((s) => s.subject_id === row.subject_id);
    const at = row.exam_at;
    return (
      <div key={row.exam_id} className="group relative flex items-center gap-2 border-b border-line-soft py-3">
        <span className={"w-[3px] self-stretch rounded-full " + bar[level]} />
        <button
          type="button"
          disabled={!course}
          className="min-w-0 flex-1 text-left enabled:hover:text-clay-700"
          onClick={() => {
            if (course) {
              setVisible(false);
              open(course);
            }
          }}
        >
          <strong className="block truncate text-sm">{row.title}</strong>
          <span className="block text-xs tabular-nums text-ink-500">
            {at.slice(5, 10).replace("-", "/")} 周{"日一二三四五六"[new Date(at).getDay()]} {at.slice(11)}
          </span>
          {(row.location || row.note) && (
            <span className="mt-1 block break-words text-xs text-ink-600">
              {row.location && <span className="mr-1 rounded bg-sunken px-1">{row.location}</span>}
              {row.note}
            </span>
          )}
        </button>
        <span className={"rounded-full border px-2 py-1 text-xs font-semibold tabular-nums " + colors[level]}>
          {label}
        </span>
        <div className="absolute right-0 flex gap-1 bg-paper pointer-events-none group-hover:pointer-events-auto group-focus-within:pointer-events-auto opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
          <button
            className="rounded p-2 hover:bg-sunken"
            aria-label={"编辑" + row.title}
            onClick={() => {
              setDraft({
                exam_id: row.exam_id,
                subject_id: row.subject_id,
                title: row.title,
                exam_at: at,
                end_at: row.end_at,
                location: row.location,
                note: row.note,
              });
              setNotice("");
            }}
          >
            <Pencil size={14} />
          </button>
          <button
            className="rounded p-2 text-cinnabar-700 hover:bg-cinnabar-50"
            aria-label={"删除" + row.title}
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                if (await ask("删除考试", row.title + " · " + at.replace("T", " "), "删除")) {
                  await api.deleteExam(reader, row.exam_id);
                  refresh();
                }
              })
            }
          >
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    );
  }
  return (
    <div ref={host} className="relative">
      <button
        type="button"
        aria-expanded={visible}
        onClick={() => {
          setVisible(!visible);
          setDraft(undefined);
          setNotice("");
          if (failed) refresh();
        }}
        className={
          "inline-flex h-8 max-w-[220px] items-center gap-1.5 rounded-full border px-2.5 text-xs tabular-nums " +
          colors[timing?.level || "later"]
        }
      >
        <Timer size={13.5} className="shrink-0" />
        {current ? (
          <>
            <span className="truncate">{focused ? subject.name : current.title}</span>
            <span className="whitespace-nowrap">· {timing.label}</span>
            {!focused && extra > 0 && <span>+{extra}</span>}
          </>
        ) : (
          "考试倒计时"
        )}
      </button>
      {visible && (
        <section
          aria-label="期末考试日程"
          className="absolute right-0 top-10 max-h-[calc(100vh-70px)] overflow-auto z-50 w-[370px] rounded-xl border border-line bg-paper p-3.5 text-ink-800 shadow-lift"
        >
          <div className="flex items-center gap-2">
            <strong className="mr-auto font-serif">
              {draft ? (draft.exam_id ? "编辑考试" : "添加考试") : "期末考试日程"}
            </strong>
            {!draft && (
              <>
                <button
                  className="btn-secondary btn-sm"
                  onClick={() => {
                    setNotice("");
                    setDraft({
                      title: subject?.name || "",
                      subject_id: subject?.subject_id || null,
                      exam_at: "",
                      location: "",
                      note: "",
                    });
                  }}
                >
                  <Plus size={13} />
                  添加
                </button>
                <button className="btn-primary btn-sm" onClick={() => setImporting(true)}>
                  导入
                </button>
              </>
            )}
          </div>
          {draft ? (
            <form
              className="mt-3 space-y-2 text-xs"
              onSubmit={(e) => {
                e.preventDefault();
                const { exam_id, ...data } = draft;
                void perform(async () => {
                  await api.saveExam(reader, data, exam_id);
                  refresh();
                  setDraft(undefined);
                });
              }}
            >
              {(["title", "exam_at", "location", "note"] as const).map((key, i) => (
                <label key={key} className="block">
                  {["考试名称", "开考时间", "考场", "备注与座位"][i]}
                  <input
                    className="input mt-1"
                    required={i < 2}
                    type={i === 1 ? "datetime-local" : "text"}
                    maxLength={[160, 16, 240, 500][i]}
                    value={draft[key]}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  />
                </label>
              ))}
              <label className="block">结束时间（可选）
                <input className="input mt-1" type="datetime-local" min={draft.exam_at} value={draft.end_at || ""}
                  onChange={(e) => setDraft({...draft,end_at:e.target.value || null})} />
              </label>
              <select
                aria-label="关联课程"
                className="input"
                value={draft.subject_id || ""}
                onChange={(e) => setDraft({ ...draft, subject_id: e.target.value || null })}
              >
                <option value="">暂不关联课程</option>
                {courses.map((s) => (
                  <option key={s.subject_id} value={s.subject_id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary btn-sm" onClick={() => setDraft(undefined)}>
                  取消
                </button>
                <button disabled={busy || !draft.title.trim()} className="btn-primary btn-sm">
                  保存
                </button>
              </div>
            </form>
          ) : (
            <div className="max-h-[60vh] overflow-auto">
              {live.map(entry)}
              {!live.length && (
                <p className="py-5 text-center text-xs text-ink-500">暂无待考日程，可手动添加或导入考试表。</p>
              )}
              {!!past.length && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-ink-500">已结束 ({past.length})</summary>
                  {past.map(entry)}
                </details>
              )}
            </div>
          )}
          {(failed || notice) && (
            <p role="status" className="mt-2 text-xs text-ink-600">
              {failed ? "日程加载失败，请重新打开重试。" : notice}
            </p>
          )}
          {importing && (
            <Suspense fallback={<p>正在打开导入…</p>}>
              <Import
                subjects={courses}
                offline={offline}
                close={() => setImporting(false)}
                save={async (items) => {
                  const result = await api.importExams(reader, items);
                  refresh();
                  setNotice("已添加 " + result.added + " 项，跳过重复 " + result.skipped + " 项");
                  setImporting(false);
                }}
              />
            </Suspense>
          )}
        </section>
      )}
    </div>
  );
}
