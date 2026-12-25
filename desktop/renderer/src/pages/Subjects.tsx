import { ArrowUpRight, Search, BookMarked, Camera, FileText, Hash, ListChecks, PenLine, Plus, QrCode, Upload, X } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import {Shelf} from "@/components/Shelf";
import FinalsWorkspace from "@/components/FinalsWorkspace";
import { LibrarySearch } from "@/components/LibrarySearch";
import type { LibraryHit, SubjectItem } from "@/lib/types";

import {countdown,nextExam,type Schedule} from "@/lib/exams";

interface SubjectsProps {
  exams?:Schedule[];
  now?:number;
  reader:string;
  offlineMode: boolean;
  onSelectSubject: (subject: SubjectItem, hit?: LibraryHit) => void;
}

type CreateTab = "manual" | "isbn" | "scan" | "toc_photo";

const COVER_COLORS = ["bg-clay-700", "bg-[#96522F]", "bg-[#455977]", "bg-[#626C3F]", "bg-[#76455C]"];

export function Subjects({ exams=[],now=Date.now(),reader, offlineMode, onSelectSubject }: SubjectsProps) {
  const [browsing,setBrowsing]=useState(false);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [term, setTerm] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [termName, setTermName] = useState("");
  const [filter, setFilter] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [tab, setTab] = useState<CreateTab>("isbn");
  const [name, setName] = useState("");
  const [bookTitle, setBookTitle] = useState("");
  const [isbn, setIsbn] = useState("");
  const [fallbackSubjectId, setFallbackSubjectId] = useState<string | null>(null);
  const [tocFiles, setTocFiles] = useState<File[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const scannerDivId = "isbn-qr-reader";
  const scannerRef = useRef<{ stop: () => Promise<void> } | null>(null);

  async function loadSubjects() {
    try {
      const res = await api.listSubjects();
      setSubjects(res.subjects);
    } catch {
      // ignore initial load error
    }
  }

  useEffect(() => {
    void loadSubjects();
  }, []);

  useEffect(() => {
    if (!showModal || tab !== "scan") {
      if (scannerRef.current) {
        void scannerRef.current.stop().catch(() => {});
        scannerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;
        const qr = new Html5Qrcode(scannerDivId);
        scannerRef.current = qr;
        await qr.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 120 } },
          (decodedText) => {
            setIsbn(decodedText);
            setTab("isbn");
            setNotice(`已扫码识别 ISBN：${decodedText}，请点击查询建课`);
            void qr.stop().catch(() => {});
          },
          () => {}
        );
      } catch {
        if (!cancelled) {
          setNotice("未检测到可用摄像头，请切换至手动输入 ISBN 或拍目录页建课。");
        }
      }
    })();

    return () => {
      cancelled = true;
      if (scannerRef.current) {
        void scannerRef.current.stop().catch(() => {});
        scannerRef.current = null;
      }
    };
  }, [showModal, tab]);

  async function handleCreateManual(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      await api.createSubject({
        name: name.trim(),
        book_title: bookTitle.trim() || undefined,
      });
      await loadSubjects();
      setShowModal(false);
      setName("");
      setBookTitle("");
    } catch (err: unknown) {
      setNotice(err instanceof ApiClientError ? err.message : "建课失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateFromISBN(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);
    try {
      const created = await api.createSubjectFromISBN(isbn.trim(), name.trim() || undefined);
      await loadSubjects();
      if (created.needs_toc_fallback) {
        setFallbackSubjectId(created.subject_id);
        setTab("toc_photo");
        setNotice("已根据公开图书元数据建课，但未查到章节目录；请上传教材目录页照片或进入工作台根据课件归纳章节。");
      } else {
        setShowModal(false);
        setIsbn("");
        setName("");
      }
    } catch (err: unknown) {
      setNotice(err instanceof ApiClientError ? err.message : "ISBN 建课失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadTocPhoto(e: FormEvent) {
    e.preventDefault();
    if (!tocFiles.length) return;
    setSubmitting(true);
    setNotice(null);
    try {
      let sid = fallbackSubjectId;
      if (!sid) {
        const created = await api.createSubject({ name: name.trim() || "未命名课程" });
        sid = created.subject_id;
      }
      await api.uploadChaptersFromPhoto(sid, tocFiles);
      await loadSubjects();
      setShowModal(false);
      setFallbackSubjectId(null);
      setTocFiles([]);
    } catch (err: unknown) {
      setNotice(err instanceof ApiClientError ? err.message : "目录识别失败");
    } finally {
      setSubmitting(false);
    }
  }

  const filtered = subjects.filter((sub) =>
    (!term || term === (sub.semester || "未分组")) && [sub.name, sub.book_title].some((value) => (value || "").toLowerCase().includes(filter.trim().toLowerCase()))
  );

  return (
    <div className="mx-auto max-w-[1164px] px-8 py-10">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-[26px] font-semibold leading-tight text-ink-900">我的资料库</h1>
          <p className="mt-1 text-sm text-ink-500">{subjects.length ? `共 ${subjects.length} 门课程，${subjects.reduce((n, sub) => n + (sub.material_count ?? 0), 0)} 份资料` : "从一门课程开始，整理本学期的复习资料。"}</p>
        </div>
        {!!subjects.length && <select aria-label="筛选学期" value={term} onChange={e => setTerm(e.target.value)}
          className="input !h-9 !w-auto max-w-40 !text-sm">
          <option value="">全部学期</option>
          {[...new Set(subjects.map(s => s.semester || "未分组"))].sort().map(t => <option key={t}>{t}</option>)}
        </select>}
        {subjects.length > 0 && (
          <label className="relative ml-auto">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-ink-400" />
            <input aria-label="搜索课程" className="input !h-9 pl-9" placeholder="按课程或教材查找"
              type="search" value={filter} onChange={(event) => setFilter(event.target.value)} />
          </label>
        )}
        <button
          type="button"
          disabled={offlineMode}
          onClick={() => {
            setShowModal(true);
            setNotice(null);
          }}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" />
          新建课程
        </button>
      </div>

      <FinalsWorkspace key={reader} reader={reader} subjects={subjects} exams={exams} now={now} onLibraryChange={loadSubjects}/>
      {!showModal && notice && <p role="status" className="mb-3 text-sm text-ink-600">{notice}</p>}
      {subjects.length > 0 && <LibrarySearch subjects={subjects} onOpen={onSelectSubject} />}
      {!!subjects.length && <Shelf browsing={setBrowsing} reader={reader} subjects={subjects} open={onSelectSubject} refresh={loadSubjects}/>}
      {subjects.length === 0 ? (
        <div className="grid overflow-hidden rounded-xl border border-line bg-paper md:grid-cols-2">
          <div className="login-scene min-h-64 !bg-left" aria-hidden="true" />
          <div className="flex flex-col justify-center p-10">
            <BookMarked className="mb-5 h-7 w-7 text-clay-500" />
            <h2 className="text-[22px] font-bold">把一学期的资料放进课程</h2>
            <p className="mt-3 text-sm leading-7 text-ink-600">
              点击「新建课程」，手动填写课程名，或用 ISBN、教材目录建课。进入工作台后，直接拖入整个文件夹就能按章节整理课件和 Markdown 笔记。
            </p>
          </div>
        </div>
      ) : (
        <div className={browsing?"hidden":"grid grid-cols-12 gap-4"}>
          {filtered.map((sub) => {
            const exam=nextExam(exams.filter(row=>row.subject_id===sub.subject_id),now).current;
            const cover = COVER_COLORS[Array.from(sub.name).reduce((n, c) => n + c.charCodeAt(0), 0) % COVER_COLORS.length];
            return (
              <article key={sub.subject_id} className="card card-hover group col-span-12 min-w-0 p-5 md:col-span-6">
                <button type="button" onClick={() => onSelectSubject(sub)}
                  className="flex w-full min-w-0 items-center gap-5 text-left">
                <span aria-hidden="true" className={cover + " relative grid h-[108px] w-20 shrink-0 place-items-center rounded-r-md rounded-l-sm border-b-4 border-black/15 pl-1.5 font-serif text-[32px] text-white"}>
                  <span className="absolute inset-y-0 left-1.5 w-px bg-white/30" />
                  <span className="absolute right-3 top-0 h-5 w-2.5 bg-[#edc37d]" />
                  {Array.from(sub.name)[0]}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="truncate text-lg font-semibold group-hover:text-clay-600" title={sub.name}>{sub.name}</h3>
                    {exam && <span className="ml-auto shrink-0 rounded-full bg-ochre-50 px-2 py-1 text-xs tabular-nums text-ochre-700">
                      {exam.exam_at.slice(5,10).replace("-","/")} 考 · {countdown(exam.exam_at,now,exam.end_at).label}
                    </span>}
                    <ArrowUpRight size={18} className="shrink-0 text-ink-400 group-hover:text-clay-600" />
                  </div>
                  <p className="mt-1 truncate text-[13px] text-ink-500">{sub.book_title || "未关联参考教材"}</p>
                  <div className="mt-4 flex gap-5 border-t border-line-soft pt-3 text-xs tabular-nums text-ink-600">
                    <span className="flex items-center gap-1.5"><BookMarked size={14} />{sub.chapter_count ?? 0} 章</span>
                    <span className="flex items-center gap-1.5"><FileText size={14} />{sub.material_count ?? 0} 份资料</span>
                    <span className="flex items-center gap-1.5"><ListChecks size={14} />{sub.question_count ?? 0} 道题</span>
                  </div>
                </div>
                </button>
                {editing === sub.subject_id ? <form className="mt-3 flex items-center gap-2 text-xs" onSubmit={async e => {
                  e.preventDefault();
                  try {
                    const result = await api.setSemester(sub.subject_id, termName);
                    setSubjects(prev => prev.map(s => s.subject_id === sub.subject_id ? { ...s, ...result } : s));
                    setTerm(""); setEditing(null);
                  } catch { setNotice("学期保存失败"); }
                }}>
                  <input className="input !h-8 flex-1" maxLength={60} autoFocus aria-label="学期名称" value={termName}
                    placeholder="例如大三上，留空取消分组" onChange={e => setTermName(e.target.value)} />
                  <button disabled={offlineMode}>保存</button><button type="button" onClick={() => setEditing(null)}>取消</button>
                </form> : <button className="mt-3 text-xs text-ink-500 hover:text-clay-700" disabled={offlineMode}
                  onClick={() => { setEditing(sub.subject_id); setTermName(sub.semester || ""); }}>
                  {sub.semester || "未分组"} · 设置学期</button>}
              </article>
            );
          })}
          {!filtered.length && <p className="col-span-full py-12 text-center text-ink-500">没有找到匹配的课程或教材</p>}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/40 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-[540px] overflow-hidden rounded-xl border border-line bg-paper shadow-float">
            <div className="flex items-center justify-between border-b border-line-soft bg-raised/70 px-6 py-4">
              <div>
                <h3 className="font-serif text-[19px] font-semibold text-ink-900">新建课程</h3>
                <p className="mt-0.5 text-xs text-ink-500">支持 ISBN 元数据建课、教材目录页 OCR 或手动录入</p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="icon-btn"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-6 py-5">
              <div className="seg mb-4 grid w-full grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={() => setTab("scan")}
                  className={`seg-item flex items-center justify-center gap-1 !px-2 text-xs ${
                    tab === "scan" ? "seg-item-on" : ""
                  }`}
                >
                  <QrCode className="h-3.5 w-3.5" /> 扫 ISBN
                </button>
                <button
                  type="button"
                  onClick={() => setTab("isbn")}
                  className={`seg-item flex items-center justify-center gap-1 !px-2 text-xs ${
                    tab === "isbn" ? "seg-item-on" : ""
                  }`}
                >
                  <Hash className="h-3.5 w-3.5" /> 手动 ISBN
                </button>
                <button
                  type="button"
                  onClick={() => setTab("toc_photo")}
                  className={`seg-item flex items-center justify-center gap-1 !px-2 text-xs ${
                    tab === "toc_photo" ? "seg-item-on" : ""
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" /> 拍目录页
                </button>
                <button
                  type="button"
                  onClick={() => setTab("manual")}
                  className={`seg-item flex items-center justify-center gap-1 !px-2 text-xs ${
                    tab === "manual" ? "seg-item-on" : ""
                  }`}
                >
                  <PenLine className="h-3.5 w-3.5" /> 手动建课
                </button>
              </div>

              {notice && (
                <div className="mb-4 rounded-md border border-ochre-200 bg-ochre-50 px-3.5 py-2.5 text-xs leading-relaxed text-ochre-700">
                  {notice}
                </div>
              )}

              {tab === "scan" && (
                <div className="space-y-3">
                  <div
                    id={scannerDivId}
                    className="min-h-[190px] overflow-hidden rounded-lg border border-line bg-ink-900"
                  />
                  <p className="text-xs text-ink-500">将教材封底 ISBN 条形码对准摄像头，仅查询公开图书元数据与目录。</p>
                </div>
              )}

              {tab === "isbn" && (
                <form onSubmit={handleCreateFromISBN} className="space-y-3.5">
                  <div>
                    <label className="label">教材 ISBN 编码</label>
                    <input
                      type="text"
                      required
                      value={isbn}
                      onChange={(e) => setIsbn(e.target.value)}
                      placeholder="输入 10 位或 13 位 ISBN（如 9787302147510）"
                      className="input font-mono"
                    />
                  </div>
                  <div>
                    <label className="label">课程别名（选填）</label>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="课程别名（选填，留空自动使用书名）"
                      className="input"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="btn-primary w-full"
                  >
                    {submitting ? "查询中..." : "查询公开元数据并建课"}
                  </button>
                </form>
              )}

              {tab === "toc_photo" && (
                <form onSubmit={handleUploadTocPhoto} className="space-y-3.5">
                  {!fallbackSubjectId && (
                    <div>
                      <label className="label">课程名称</label>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="课程名称（如：高等数学）"
                        className="input"
                      />
                    </div>
                  )}
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-[1.5px] border-dashed border-line-strong bg-raised/70 py-7 text-xs text-ink-600 transition hover:border-clay-300 hover:bg-clay-50/40">
                    <Upload className="mb-2 h-5 w-5 text-clay-400" />
                    <span className="font-medium text-ink-700">
                      {tocFiles.length ? `已选择 ${tocFiles.length} 张目录图片` : "点击上传教材目录页照片"}
                    </span>
                    <span className="mt-0.5 text-2xs text-ink-400">支持多张目录页一并识别</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={(e) => setTocFiles(Array.from(e.target.files || []))}
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={submitting || tocFiles.length === 0}
                    className="btn-primary w-full"
                  >
                    {submitting ? "识别目录中..." : "OCR 识别并生成章节树"}
                  </button>
                </form>
              )}

              {tab === "manual" && (
                <form onSubmit={handleCreateManual} className="space-y-3.5">
                  <div>
                    <label className="label">课程名称</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="课程名称（如：操作系统）"
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="label">参考教材名（选填）</label>
                    <input
                      type="text"
                      value={bookTitle}
                      onChange={(e) => setBookTitle(e.target.value)}
                      placeholder="参考教材名（选填）"
                      className="input"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="btn-primary w-full"
                  >
                    {submitting ? "创建中..." : "创建课程"}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
