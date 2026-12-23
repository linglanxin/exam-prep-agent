import { localMinute } from "../../../electron/examTable";

export interface Exam {
  subject_id: string | null;
  title: string;
  exam_at: string;
  end_at?: string | null;
  location: string;
  note: string;
}
export interface Schedule extends Exam {
  exam_id: string;
}
const hour = 3600000,
  day = 24 * hour;
export function countdown(at: string, now: number, end?: string | null) {
  const delta = new Date(at).getTime() - now;
  const knownEnd = end && new Date(end).getTime();
  const unknownPastDay = !knownEnd && at.slice(0,10) < localMinute(new Date(now)).slice(0,10);
  const ended = knownEnd ? now >= knownEnd : unknownPastDay;
  const level: "soon" | "near" | "later" = delta <= 3 * day ? "soon" : delta <= 7 * day ? "near" : "later";
  const minutes = Math.ceil(delta / 60000);
  const label = ended
    ? (knownEnd ? "已结束" : "已开考 · 结束时间未知")
    : delta <= 0
      ? (knownEnd ? "考试进行中" : "已开考 · 结束时间未知")
      : at.slice(0, 10) === localMinute(new Date(now)).slice(0, 10)
        ? "今日 " + at.slice(11)
        : delta < day
          ? "剩 " + Math.floor(minutes / 60) + " 小时 " + (minutes % 60) + " 分"
          : "剩 " + Math.ceil(delta / day) + " 天";
  return { label, ended, level };
}
export function nextExam(rows: Schedule[], now: number, subject?: string) {
  const live = rows
    .filter((row) => !countdown(row.exam_at, now, row.end_at).ended)
    .sort((a, b) => a.exam_at.localeCompare(b.exam_at));
  const preferred = live.filter(r=>r.subject_id===subject);
  const pool = preferred.length ? preferred : live;
  // A morning exam of unknown duration must not hide the next exam all day.
  const current = pool.find(r=>r.end_at && new Date(r.exam_at).getTime()<=now)
    ?? pool.find(r=>new Date(r.exam_at).getTime()>now) ?? pool[0];
  return {current, live};
}
