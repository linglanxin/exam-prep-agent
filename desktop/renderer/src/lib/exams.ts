export interface Exam {
  subject_id: string | null;
  title: string;
  exam_at: string;
  location: string;
  note: string;
}
export interface Schedule extends Exam {
  exam_id: string;
}
const hour = 3600000,
  day = 24 * hour;
const pad = (value: number) => String(value).padStart(2, "0");
export function localMinute(date: Date) {
  return (
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    "T" +
    pad(date.getHours()) +
    ":" +
    pad(date.getMinutes())
  );
}
export function countdown(at: string, now: number) {
  const delta = new Date(at).getTime() - now;
  const ended = delta <= -2 * hour;
  const level: "soon" | "near" | "later" = delta <= 3 * day ? "soon" : delta <= 7 * day ? "near" : "later";
  const minutes = Math.ceil(delta / 60000);
  const label = ended
    ? "已结束"
    : delta <= 0
      ? "考试进行中"
      : at.slice(0, 10) === localMinute(new Date(now)).slice(0, 10)
        ? "今日 " + at.slice(11)
        : delta < day
          ? "剩 " + Math.floor(minutes / 60) + " 小时 " + (minutes % 60) + " 分"
          : "剩 " + Math.ceil(delta / day) + " 天";
  return { label, ended, level };
}
export function nextExam(rows: Schedule[], now: number, subject?: string) {
  const live = rows
    .filter((row) => !countdown(row.exam_at, now).ended)
    .sort((a, b) => a.exam_at.localeCompare(b.exam_at));
  return { current: live.find((row) => subject && row.subject_id === subject) ?? live[0], live };
}
