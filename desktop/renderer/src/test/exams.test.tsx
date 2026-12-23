import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { render, fireEvent, screen, cleanup, waitFor } from "@testing-library/react";
import grid from "./grid.fixture.html?raw";
import { preview, parseScreenshot, parseExams, decodeExamFile } from "@/lib/examParser";
import { countdown, nextExam } from "@/lib/exams";
import { ExamClock } from "@/components/ExamClock";
import ExamImport from "@/components/ExamImport";
import { api, streamChat } from "@/lib/api";
import type { SubjectItem } from "@/lib/types";

const subjects = [
  { subject_id: "a", name: "合成课程甲" },
  { subject_id: "b", name: "合成乙" },
] as SubjectItem[];
const now = new Date("2027-01-01T12:00").getTime();
const table =
  "<table><tr><td>科目</td><td>考试日期</td><td>考试时间</td><td>教室</td></tr><tr><td>合成乙</td><td>2027年01月10日</td><td>10:10-12:00</td><td>模拟楼</td></tr></table>";
beforeEach(() => {
  vi.spyOn(api, "listSubjects").mockResolvedValue({ subjects });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("pairs jqGrid tables, skips placeholders and checks only future exams", () => {
  const rows = parseExams(grid, subjects, now);
  expect(rows.map((row) => row.checked)).toEqual([false, true]);
  expect(rows[1]).toMatchObject({
    title: "合成课程甲",
    subject_id: "a",
    location: "模拟楼",
    exam_at: "2027-01-10T10:10",
    note: "10:10-12:00 · 期末考试 · 座位 02 · 合成备注",
  });
  const aria =
    '<table class="ui-jqgrid-btable"><tr><td aria-describedby="tabGrid_kssj">2027年01月08日(15:40-17:30)</td><td aria-describedby="tabGrid_kcmc">合成乙</td><td aria-describedby="tabGrid_jsmc">模拟楼</td></tr></table>';
  expect(parseExams(grid + aria, subjects, now)[2]).toMatchObject({
    exam_at: "2027-01-08T15:40",
    subject_id: "b",
    location: "模拟楼",
  });
});

it("reads standard HTML, split dates, TSV, CSV, text XLS and local ICS", () => {
  const tsv = "课程\t考试时间\t地点\n合成乙\t2027-01-10 10:10-12:00\t模拟楼";
  const ics =
    "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nSUMMARY:合成乙\r\nDTSTART:20270110T101000\r\nLOCATION:模拟楼\r\nEND:VEVENT\r\nEND:VCALENDAR";
  for (const text of [
    table,
    tsv,
    'Course,Time,Room\n"合成乙","2027/01/10 10:10",模拟楼',
    ics,
    "合成乙 2027/01/10 10:10 模拟楼",
    ...[tsv, table].map((s) => decodeExamFile(new TextEncoder().encode(s).buffer, "example.xls")),
  ]) {
    expect(parseExams(text, subjects, now)[0]).toMatchObject({
      title: "合成乙",
      exam_at: "2027-01-10T10:10",
      location: "模拟楼",
    });
  }
  expect(() => decodeExamFile(new Uint8Array([208, 207, 17, 224]).buffer, "old.xls")).toThrow(/CSV/);
  expect(() => preview([{ title: "示例", time: "2027-02-30 12:00" }], [])).toThrow();
});

it("shows urgency and distinguishes known from unknown end times", () => {
  expect(countdown("2027-01-10T12:00", now).level).toBe("later");
  expect(countdown("2027-01-08T12:00", now).level).toBe("near");
  expect(countdown("2027-01-04T12:00", now).level).toBe("soon");
  expect(countdown("2027-01-02T08:30", now).label).toBe("剩 20 小时 30 分");
  expect(countdown("2027-01-01T12:30", now).label).toBe("今日 12:30");
  expect(countdown("2027-01-01T11:00", now).label).toContain("结束时间未知");
  expect(countdown("2027-01-01T09:00", new Date("2027-01-01T10:45").getTime(), "2027-01-01T10:30").ended).toBe(true);
});

it("prioritizes current course and opens its linked workspace; escape closes", async () => {
  const open = vi.fn();
  const rows = parseExams(grid + table, subjects, now).map((row, i) => ({ ...row, exam_id: String(i) }));
  rows[2].exam_at = "2027-01-03T12:00";
  const props = { now, rows, reader: "fixture", offline: true, open, failed: false, refresh: vi.fn() };
  const view = render(<ExamClock {...props} />);
  expect(screen.getByText("+1")).toBeInTheDocument();
  expect(screen.getByRole("button")).toHaveClass("bg-cinnabar-50");
  view.rerender(<ExamClock {...props} subject={subjects[0]} />);
  expect(screen.getByRole("button")).toHaveClass("bg-raised");
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByText(/已结束 \(1\)/)).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByText("期末考试日程")).toBeNull();
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(screen.getByText("合成乙").closest("button")).toBeEnabled());
  fireEvent.click(screen.getByText("合成乙"));
  expect(open).toHaveBeenCalledWith(subjects[1]);
  expect(screen.queryByText("期末考试日程")).toBeNull();
});

it("previews clipboard HTML and only writes on confirmation", async () => {
  const proto = HTMLDialogElement.prototype;
  const old = [proto.showModal, proto.close] as const;
  proto.showModal = vi.fn();
  proto.close = vi.fn();
  vi.spyOn(Date, "now").mockReturnValue(now);
  const save = vi.fn().mockResolvedValue(undefined);
  try {
    const view = render(<ExamImport save={save} close={vi.fn()} offline subjects={subjects} />);
    fireEvent.paste(screen.getByLabelText("粘贴考试表格"), { clipboardData: { getData: () => grid } });
    expect(screen.getByLabelText("导入第1项")).not.toBeChecked();
    expect(screen.getByLabelText("导入第2项")).toBeChecked();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("导入第1项"));
    await waitFor(() => expect(screen.getByText("确认导入 2 项")).toBeEnabled());
    fireEvent.click(screen.getByText("确认导入 2 项"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0][0]).toHaveLength(2);
    view.unmount();
  } finally {
    cleanup();
    [proto.showModal, proto.close] = old;
  }
});

it("adds an offline exam and closes the popover on outside click", async () => {
  const refresh = vi.fn();
  const save = vi
    .spyOn(api, "saveExam")
    .mockResolvedValue({
      exam_id: "example",
      title: "合成乙",
      subject_id: "b",
      exam_at: "2027-01-09T12:00",
      location: "",
      note: "",
    });
  render(
    <ExamClock
      reader="fixture"
      now={now}
      rows={[]}
      subject={subjects[1]}
      offline
      failed={false}
      refresh={refresh}
      open={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("考试倒计时"));
  fireEvent.click(screen.getByText("添加"));
  expect(screen.getByLabelText("考试名称")).toHaveValue("合成乙");
  fireEvent.change(screen.getByLabelText("开考时间"), { target: { value: "2027-01-09T12:00" } });
  fireEvent.click(screen.getByText("保存"));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(
    "fixture",
    expect.objectContaining({ subject_id: "b", exam_at: "2027-01-09T12:00" }),
    undefined,
  );
  fireEvent.pointerDown(document.body);
  expect(screen.queryByText("期末考试日程")).toBeNull();
});

it("clips imported fields after composing notes and preserves Unicode boundaries", () => {
  const row = {
    title: "课".repeat(161),
    location: "楼".repeat(241),
    name: "期末",
    seat: "02",
    time: "2027-01-10(10:10-12:00)",
    note: "注".repeat(500),
  };
  const [item] = preview([row], subjects, now);
  expect(item.title).toHaveLength(160);
  expect(item.location).toHaveLength(240);
  expect(item.note).toHaveLength(500);
  expect(item.note).toMatch(/^10:10-12:00 · 期末 · 座位 02 · 注/);
  const title = "课".repeat(159);
  expect(preview([{ ...row, title: title + "📚" }], [], now)[0].title).toBe(title);
});

it("allows retry without reopening the school portal and applies input limits", async () => {
  const proto = HTMLDialogElement.prototype;
  const old = [proto.showModal, proto.close] as const;
  proto.showModal = function () { this.open = true; };
  proto.close = vi.fn();
  const portal = vi.fn().mockResolvedValue(undefined).mockResolvedValueOnce(undefined).mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ title: "课".repeat(161), time: "2099-01-10 10:10", note: "注".repeat(501) }]);
  vi.stubGlobal("desktopBridge", { examPortal: portal });
  try {
    render(<ExamImport save={vi.fn()} close={vi.fn()} offline={false} subjects={subjects} />);
    fireEvent.change(screen.getByLabelText("教务网址"), { target: { value: "https://portal.invalid/" } });
    fireEvent.click(screen.getByText("打开临时窗口"));
    const extract = screen.getByText("提取本页考试时间");
    await waitFor(() => expect(extract).toBeEnabled());
    fireEvent.click(extract);
    expect(await screen.findByRole("alert")).toHaveTextContent("再次提取");
    expect(extract).toBeEnabled();
    fireEvent.click(extract);
    expect(await screen.findByText("确认导入 1 项")).toBeEnabled();
    expect(portal.mock.calls.map(([op]) => op)).toEqual(["open", "extract", "extract"]);
    for (const [key, limit] of Object.entries({ title: 160, exam_at: 16, location: 240, note: 500 })) {
      expect(screen.getByLabelText(key + "-0")).toHaveAttribute("maxlength", String(limit));
    }
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    [proto.showModal, proto.close] = old;
  }
});

it("accepts OCR tables and plain lines but never guesses a missing exam date", () => {
  const rows = parseScreenshot("课程名称\t考试日期\t时间\t地点\t座位号\n合成乙\t2027年1月10日\t10:10-12:00\t模拟楼\t12", subjects, now);
  expect(rows[0]).toMatchObject({ title: "合成乙", subject_id: "b", location: "模拟楼", note: "10:10-12:00 · 座位 12" });
  expect(parseScreenshot("合成乙2027-01-10(10:10-12:00)模拟楼", subjects, now)[0].exam_at).toBe("2027-01-10T10:10");
  expect(() => parseScreenshot("合成乙 01-10 10:10", subjects, now)).toThrow();
});

it("pastes screenshots offline, allows corrections and requires confirmation before saving", async () => {
  const proto = HTMLDialogElement.prototype;
  const old = [proto.showModal, proto.close] as const;
  proto.showModal = vi.fn();
  proto.close = vi.fn();
  vi.spyOn(Date, "now").mockReturnValue(now);
  const revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: () => "blob:fixture", revokeObjectURL: revoke }));
  const recognize = vi.spyOn(api, "recognizeExams").mockResolvedValue({ text: "合成乙 时间待定" });
  const save = vi.fn().mockResolvedValue(undefined);
  try {
    render(<ExamImport save={save} close={vi.fn()} offline subjects={subjects} />);
    const file = new File(["fixture"], "exam.png", { type: "image/png" });
    fireEvent.paste(screen.getByRole("dialog", { hidden: true }), { clipboardData: { files: [file], getData: () => "" } });
    expect(await screen.findByLabelText("修正识别文字")).toHaveValue("合成乙 时间待定");
    expect(recognize).toHaveBeenCalledWith(file);
    fireEvent.change(screen.getByLabelText("修正识别文字"), { target: {value: "合成乙 2027-01-10 10:10 模拟楼"} });
    fireEvent.click(screen.getByText("重新预览"));
    expect(await screen.findByAltText("考试截图原图")).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("确认导入 1 项"));
    await waitFor(() => expect(save).toHaveBeenCalledWith([expect.objectContaining({ title:"合成乙", subject_id:"b" })]));
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    [proto.showModal, proto.close] = old;
  }
  expect(revoke).toHaveBeenCalledWith("blob:fixture");
});

it("keeps OCR rows with ambiguous or missing start times unchecked", () => {
  const rows = parseScreenshot("课程名称\t考试日期\t时间\n甲\t2027-01-10\t1O:10-12:00\n乙\t2027-01-10\t09:00-10:30\n丙\t\t", subjects, now);
  expect(rows.map(r => r.checked)).toEqual([false,true,false]);
  expect(rows[0].exam_at).toBe("");
  expect(rows[0].reviewText).toContain("1O:10");
  expect(rows[1].end_at).toBe("2027-01-10T10:30");
});

it("finishes a split UTF-8 stream with no trailing newline and rejects empty model results", async () => {
  const payload={request_id:"r",session_id:"s"};
  const arr=(content:string,suffix="")=>new TextEncoder().encode([
    {type:"delta",text:"引用"},{type:"result",data:{answer_md:content}},{type:"done"}
  ].map(e=>JSON.stringify({...payload,...e})).join("\n")+suffix);
  const run=(body:Uint8Array, cb: (text:string)=>void = ()=>{})=>{
    const stream = new ReadableStream({start(c){for(const byte of body)c.enqueue(Uint8Array.of(byte));c.close();}});
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(stream)));
    return streamChat("合成课",payload,new AbortController().signal,cb);
  };
  try {
    const emit=vi.fn();
    await expect(run(arr("答案"),emit)).resolves.toMatchObject({answer_md:"答案"});
    expect(emit).toHaveBeenCalledWith("引用");
    await expect(run(arr("  ","\n"))).rejects.toThrow("未返回正文");
  } finally { vi.unstubAllGlobals(); }
});

it("does not let an unknown end hide the next exam on the same day",()=>{
  const row={subject_id:null,title:"甲",location:"",note:"",exam_at:"2027-01-01T09:00",exam_id:"a"};
  const future={...row,exam_id:"b",exam_at:"2027-01-01T14:00"};
  expect(nextExam([row,future],now).current.exam_id).toBe("b");
});
