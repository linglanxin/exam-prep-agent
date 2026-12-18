import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { SubjectItem } from "@/lib/types";
import type { Exam } from "@/lib/exams";
import { examLimits, parseExams, preview, decodeExamFile, type Candidate } from "@/lib/examParser";

interface Props {
  subjects: SubjectItem[];
  offline: boolean;
  save: (items: Exam[]) => Promise<void>;
  close: () => void;
}
const formats = ".htm,.html,.csv,.tsv,.txt,.ics,.xls";

export default function ExamImport({ subjects, offline, save, close }: Props) {
  const modal = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Candidate[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [opened, setOpened] = useState(false);
  const portal = window.desktopBridge?.examPortal;
  useEffect(() => {
    const el = modal.current!;
    if (!el.open) el.showModal();
    return () => {
      if (el.open) el.close();
      void portal?.("close").catch(() => {});
    };
  }, [portal]);
  async function run(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^.*?Error: /, "") : "导入失败");
    } finally {
      setBusy(false);
    }
  }
  function parse(value: string) {
    void run(async () => setRows(parseExams(value, subjects)));
  }
  function update(index: number, patch: Partial<Candidate>) {
    setRows((old) => old.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }
  const selected = rows.filter((row) => row.checked);
  const invalid = selected.some(
    (row) =>
      !row.exam_at ||
      !row.title.trim() ||
      row.title.length > examLimits.title ||
      row.location.length > examLimits.location ||
      row.note.length > examLimits.note,
  );
  return (
    <dialog
      ref={modal}
      aria-label="导入考试"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      className={
        "m-auto max-h-[86vh] rounded-xl border border-line bg-paper p-5 text-sm text-ink-800 shadow-lift backdrop:bg-black/25 " +
        (rows.length ? "w-[min(1050px,94vw)]" : "w-[540px]")
      }
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-serif text-lg font-semibold">{rows.length ? "确认考试日程" : "导入考试"}</h2>
        <button aria-label="关闭导入" onClick={close}>
          <X size={18} />
        </button>
      </div>
      {!rows.length ? (
        <div className="space-y-4">
          {portal && !offline && (
            <section className="space-y-2 rounded-lg border border-line bg-raised p-3">
              <strong>从教务系统提取</strong>
              <p className="text-xs leading-5 text-ink-600">
                在临时窗口自行登录，打开考试信息查询页，再回到这里提取。只读取当前页，如有多页请先调大每页条数。关窗清除临时登录状态。
              </p>
              <input
                className="input"
                aria-label="教务网址"
                autoComplete="off"
                placeholder="输入教务系统网址"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              {/^http:\/\//i.test(url.trim()) && (
                <p className="text-xs text-cinnabar-700">
                  HTTP 连接未加密，请核对地址并优先使用学校提供的 HTTPS 或 WebVPN。
                </p>
              )}
              <div className="flex gap-2">
                <button
                  className="btn-secondary btn-sm"
                  disabled={busy || !url.trim()}
                  onClick={() =>
                    void run(async () => {
                      setOpened(false);
                      await portal("open", url.trim());
                      setOpened(true);
                    })
                  }
                >
                  {opened ? "重新打开" : "打开临时窗口"}
                </button>
                <button
                  className="btn-primary btn-sm"
                  disabled={!opened || busy}
                  onClick={() =>
                    void run(async () => {
                      const fields = await portal("extract").catch((error) => {
                        if (/教务窗口已关闭|请先打开教务系统/.test(String(error))) setOpened(false);
                        throw error;
                      });
                      if (!fields?.length) {
                        throw Error("本页未找到考试记录。请回到教务窗口，进入考试信息查询页并点击查询后再次提取。");
                      }
                      setRows(preview(fields, subjects));
                      setOpened(false);
                    })
                  }
                >
                  提取本页考试时间
                </button>
              </div>
            </section>
          )}
          <section className="space-y-2">
            <strong>粘贴表格或文本</strong>
            <textarea
              className="input min-h-24"
              aria-label="粘贴考试表格"
              placeholder="请连同表头一起复制，或每行填写课程、日期时间和地点"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                const html = e.clipboardData.getData("text/html");
                if (/<table\b/i.test(html)) {
                  e.preventDefault();
                  setText(e.clipboardData.getData("text/plain"));
                  parse(html);
                }
              }}
            />
            <div className="flex items-center gap-3">
              <button disabled={busy || !text.trim()} className="btn-primary btn-sm" onClick={() => parse(text)}>
                预览文本
              </button>
              <label className="btn-secondary btn-sm relative cursor-pointer focus-within:ring-2">
                选择文件
                <input
                  className="absolute inset-0 w-full cursor-pointer opacity-0"
                  type="file"
                  accept={formats}
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file)
                      void run(async () => {
                        if (file.size > 5 * 1024 * 1024) throw Error("导入文件不能超过 5 MB");
                        setRows(parseExams(decodeExamFile(await file.arrayBuffer(), file.name), subjects));
                      });
                  }}
                />
              </label>
            </div>
            <p className="text-xs text-ink-500">支持 HTML、CSV、TSV、ICS 和文本型 XLS。仅在本机处理。</p>
          </section>
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-ink-600">
            已识别 {rows.length} 项，默认仅选未开考项。请核对时间、地点和关联课程，重复记录会跳过。
          </p>
          <div className="max-h-[54vh] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-sunken">
                <tr>
                  {["导入", "课程", "开考时间", "地点", "备注与座位", "关联课程"].map((name) => (
                    <th className="p-2" key={name}>
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  <tr key={i} className={"border-b border-line " + (row.checked ? "" : "opacity-60")}>
                    <td className="p-2">
                      <input
                        type="checkbox"
                        aria-label={"导入第" + (i + 1) + "项"}
                        checked={row.checked}
                        onChange={(e) => update(i, { checked: e.target.checked })}
                      />
                      {row.past && <span className="block whitespace-nowrap text-ink-500">已结束</span>}
                    </td>
                    {(["title", "exam_at", "location", "note"] as const).map((key) => (
                      <td key={key} className="p-1">
                        <input
                          aria-label={key + "-" + i}
                          maxLength={examLimits[key]}
                          className="input min-w-24 !px-2 !text-xs"
                          type={key === "exam_at" ? "datetime-local" : "text"}
                          value={row[key]}
                          onChange={(e) =>
                            update(i, {
                              [key]: e.target.value,
                              ...(key === "exam_at"
                                ? { past: new Date(e.target.value).getTime() <= Date.now() }
                                : {}),
                            })
                          }
                        />
                      </td>
                    ))}
                    <td>
                      <select
                        className="input max-w-40 !text-xs"
                        aria-label={"关联课程-" + i}
                        value={row.subject_id || ""}
                        onChange={(e) => update(i, { subject_id: e.target.value || null })}
                      >
                        <option value="">暂不关联</option>
                        {subjects.map((s) => (
                          <option key={s.subject_id} value={s.subject_id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex justify-end gap-2">
            <button
              className="btn-secondary btn-sm"
              disabled={busy}
              onClick={() => {
                setRows([]);
                setError("");
              }}
            >
              返回
            </button>
            <button
              className="btn-primary btn-sm"
              disabled={busy || !selected.length || invalid}
              onClick={() =>
                void run(async () => {
                  await save(
                    selected.map(({ title, exam_at, location, note, subject_id }) => ({
                      title,
                      exam_at,
                      location,
                      note,
                      subject_id,
                    })),
                  );
                })
              }
            >
              确认导入 {selected.length} 项
            </button>
          </div>
          {invalid && <p role="alert">请检查已选行的课程、时间和字段长度。</p>}
        </>
      )}
      {error && (
        <p className="mt-3 text-xs text-cinnabar-700" role="alert">
          {error}
        </p>
      )}
    </dialog>
  );
}
