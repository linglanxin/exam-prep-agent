import Papa from "papaparse";
import ICAL from "ical.js";
import { examRows, examStart, localMinute, type ExamFields } from "../../../electron/examTable";
import type { Exam } from "./exams";
import type { SubjectItem } from "./types";

export interface Candidate extends Exam {
  checked: boolean;
  past: boolean;
  reviewText?: string;
}
export const examLimits = { title: 160, exam_at: 16, location: 240, note: 500 } as const;

function clip(text: string, limit: number) {
  // Keep a UTF-16 boundary cut from leaving an unpaired surrogate in the JSON request.
  return text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
}

const sizeLimit = 5 * 1024 * 1024;
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s·()【】\-_]/g, "");
function matchCourse(title: string, subjects: SubjectItem[]) {
  const key = normalize(title);
  const exact = subjects.filter((s) => normalize(s.name) === key);
  const near = exact.length
    ? exact
    : subjects.filter((s) => {
        const name = normalize(s.name);
        return Math.min(name.length, key.length) >= 2 && (name.includes(key) || key.includes(name));
      });
  return near.length === 1 ? near[0].subject_id : null;
}

export function preview(fields: ExamFields[], subjects: SubjectItem[], now = Date.now(), keepIncomplete = false): Candidate[] {
  if (fields.length > 500) throw Error("一次最多导入 500 条考试");
  const result: Candidate[] = [];
  for (const row of fields) {
    const parsed = examStart(row);
    if (!parsed) {
      if (keepIncomplete) {
        const title = clip((row.title || row.name || "").trim(), examLimits.title);
        result.push({title, exam_at:"", location:clip(row.location || "",examLimits.location), note:clip(row.note || "",examLimits.note),
          subject_id:matchCourse(title,subjects), checked:false, past:false, reviewText:[row.title,row.date,row.time,row.location].filter(Boolean).join(" ") || "未识别到开考时间"});
      }
      continue;
    }
    const { title, at, times, value } = parsed;
    const note = [
      times.length > 1 ? times.slice(0, 2).join("-") : "",
      row.name !== title ? row.name : "",
      row.seat ? "座位 " + row.seat : "",
      row.note,
    ]
      .filter(Boolean)
      .join(" · ");
    const past = value.getTime() <= now;
    result.push({
      title: clip(title, examLimits.title),
      exam_at: at,
      ...(row.end_at && row.end_at > at ? {end_at: row.end_at} : times[1] ? {end_at: at.slice(0,11)+times[1]} : {}),
      location: clip(row.location?.trim() || "", examLimits.location),
      note: clip(note, examLimits.note),
      subject_id: matchCourse(title, subjects),
      checked: !past,
      past,
    });
  }
  if (!result.length) throw Error("没有识别到完整的课程和开考时间。请复制含表头的考试表格，或手动添加。");
  return result;
}

// Keep recognized text inert. A screenshot is never interpreted as HTML or a calendar.
export function parseScreenshot(text: string, subjects: SubjectItem[], now = Date.now()) {
  const matrix = text.split(/\r?\n/).filter((line) => line.trim()).map((line) => line.split("\t"));
  if (matrix.length > 501) throw Error("一次最多导入 500 条考试");
  const rows = examRows(null, matrix, true);
  if (rows.length) return preview(rows, subjects, now, true);
  const plain: ExamFields[] = [];
  let recognizedDate = false;
  for (const cells of matrix) {
    const line = cells.join(" ").normalize("NFKC").trim().slice(0, 2048);
    const match = line.match(/^(.+?)\s*(\d{4}[年./-]\d{1,2}[月./-]\d{1,2}日?\s*[(]?\s*\d{1,2}:\d{2}(?:\s*[-~至—.]\s*\d{1,2}:\d{2})?\)?)(.*)$/);
    if (!match) {
      const dated = line.match(/^(.+?)\s*(\d{4}[年./-].*)$/);
      if (dated) {plain.push({title:dated[1].trim(), time:dated[2]});recognizedDate=true;}
      else plain.push({title:line});
      continue;
    }
    const title = match[1].replace(/^\d+[.、]?\s+|^课程(?:名称)?[:：]\s*/g, "").trim();
    const location = match[3].replace(/^\s*(?:考场|地点|教室)[:：]?/, "").trim();
    if (title && !/^\d+$/.test(title)) {plain.push({title, time: match[2], location});recognizedDate=true;}
  }
  if (!recognizedDate || !plain.length) throw Error("未识别到完整日程。请在下方修正文字，每行填写课程、完整日期和开考时间。");
  return preview(plain, subjects, now, true);
}

function calendar(text: string): ExamFields[] {
  const calendar = new ICAL.Component(ICAL.parse(text));
  return calendar.getAllSubcomponents("vevent").flatMap((component) => {
    const event = new ICAL.Event(component);
    if (!event.startDate || event.startDate.isDate || component.getFirstPropertyValue("status") === "CANCELLED")
      return [];
    const at = localMinute(event.startDate.toJSDate());
    const end = component.hasProperty("dtend") ? localMinute(event.endDate.toJSDate()) : "";
    return [
      {
        title: event.summary,
        date: at.slice(0, 10),
        time: at.slice(11),
        end_at: end,
        location: event.location,
      },
    ];
  });
}

export function parseExams(text: string, subjects: SubjectItem[], now = Date.now()) {
  if (text.length > sizeLimit) throw Error("导入内容不能超过 5 MB");
  text = text.replace(/^\uFEFF/, "").trim();
  let rows: ExamFields[];
  if (/^BEGIN:VCALENDAR/im.test(text)) {
    try {
      rows = calendar(text);
    } catch {
      throw Error("无法解析日历，请检查 ICS 文件");
    }
  } else if (/<table\b/i.test(text)) {
    const template = document.createElement("template");
    template.innerHTML = text;
    rows = examRows(template.content);
  } else {
    const data = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimitersToGuess: ["\t", ",", ";"] }).data;
    rows = examRows(null, data);
    if (!rows.length) {
      rows = text.split(/\r?\n/).flatMap((line) => {
        const match = line.match(
          /^(.+?)[\s,，;]+(\d{4}[年./-]\d{1,2}[月./-]\d{1,2}日?.*?\d{1,2}[:：]\d{2}(?:\s*[-~至—]\s*\d{1,2}[:：]\d{2})?[)）]?)[\s,，;]*(.*)$/,
        );
        return match ? [{ title: match[1], time: match[2], location: match[3] }] : [];
      });
    }
  }
  return preview(rows, subjects, now);
}

export function decodeExamFile(data: ArrayBuffer, filename: string) {
  if (data.byteLength > sizeLimit) throw Error("导入文件不能超过 5 MB");
  const bytes = new Uint8Array(data);
  const utf16 =
    bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "";
  if (
    /\.xls$/i.test(filename) &&
    !utf16 &&
    ((bytes[0] === 0xd0 && bytes[1] === 0xcf) ||
      (bytes[0] === 9 && bytes[1] === 8) ||
      (bytes[0] === 80 && bytes[1] === 75) ||
      bytes.includes(0))
  ) {
    throw Error("不支持二进制 XLS，请另存为 CSV 或使用教务页提取、粘贴表格。");
  }
  try {
    return new TextDecoder(utf16 || "utf-8", { fatal: true }).decode(data);
  } catch {
    return new TextDecoder("gb18030").decode(data);
  }
}
