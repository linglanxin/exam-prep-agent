import { BookMarked, Camera, Plus, QrCode, Upload, X } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import type { SubjectItem } from "@/lib/types";

interface SubjectsProps {
  offlineMode: boolean;
  onSelectSubject: (subject: SubjectItem) => void;
}

type CreateTab = "manual" | "isbn" | "scan" | "toc_photo";

export function Subjects({ offlineMode, onSelectSubject }: SubjectsProps) {
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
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

  return (
    <div className="mx-auto max-w-6xl p-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">学科广场</h2>
          <p className="mt-0.5 text-xs text-slate-500">所有课程资料、预览 PDF 与题库均严格隔离并存储在你的本机硬盘</p>
        </div>
        <button
          type="button"
          disabled={offlineMode}
          onClick={() => {
            setShowModal(true);
            setNotice(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          新建课程
        </button>
      </div>

      {subjects.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-16 text-center">
          <BookMarked className="mx-auto mb-3 h-10 w-10 text-slate-300" />
          <p className="text-sm font-medium text-slate-700">尚未创建任何复习课程</p>
          <p className="mt-1 text-xs text-slate-500">点击右上角「+ 新建课程」，支持扫 ISBN、拍教材目录页或手动建课</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-5">
          {subjects.map((sub) => (
            <button
              key={sub.subject_id}
              type="button"
              onClick={() => onSelectSubject(sub)}
              className="group rounded-2xl border border-slate-200 bg-white p-5 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md"
            >
              <div className="flex items-start justify-between">
                <h3 className="text-base font-bold text-slate-900 group-hover:text-indigo-700">{sub.name}</h3>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  {sub.chapter_count ?? 0} 章
                </span>
              </div>
              {sub.book_title && <p className="mt-1 truncate text-xs text-slate-500">教材：{sub.book_title}</p>}
              <div className="mt-4 flex items-center gap-4 border-t border-slate-100 pt-3 text-xs text-slate-600">
                <span>课件资料：{sub.material_count ?? 0}</span>
                <span>题库题目：{sub.question_count ?? 0}</span>
              </div>
            </button>
          ))}
        </div>
      )}

      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">新建课程</h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-4 gap-1 rounded-lg bg-slate-100 p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setTab("scan")}
                className={`flex items-center justify-center gap-1 rounded-md py-1.5 ${
                  tab === "scan" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"
                }`}
              >
                <QrCode className="h-3.5 w-3.5" /> 扫 ISBN
              </button>
              <button
                type="button"
                onClick={() => setTab("isbn")}
                className={`rounded-md py-1.5 ${tab === "isbn" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"}`}
              >
                手动 ISBN
              </button>
              <button
                type="button"
                onClick={() => setTab("toc_photo")}
                className={`flex items-center justify-center gap-1 rounded-md py-1.5 ${
                  tab === "toc_photo" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"
                }`}
              >
                <Camera className="h-3.5 w-3.5" /> 拍目录页
              </button>
              <button
                type="button"
                onClick={() => setTab("manual")}
                className={`rounded-md py-1.5 ${tab === "manual" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"}`}
              >
                手动建课
              </button>
            </div>

            {notice && <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{notice}</div>}

            {tab === "scan" && (
              <div className="space-y-3">
                <div id={scannerDivId} className="min-h-[180px] rounded-lg border border-slate-200 bg-slate-50" />
                <p className="text-xs text-slate-500">将教材封底 ISBN 条形码对准摄像头，仅查询公开图书元数据与目录。</p>
              </div>
            )}

            {tab === "isbn" && (
              <form onSubmit={handleCreateFromISBN} className="space-y-3">
                <input
                  type="text"
                  required
                  value={isbn}
                  onChange={(e) => setIsbn(e.target.value)}
                  placeholder="输入 10 位或 13 位 ISBN（如 9787302147510）"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="课程别名（选填，留空自动使用书名）"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? "查询中..." : "查询公开元数据并建课"}
                </button>
              </form>
            )}

            {tab === "toc_photo" && (
              <form onSubmit={handleUploadTocPhoto} className="space-y-3">
                {!fallbackSubjectId && (
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="课程名称（如：高等数学）"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                )}
                <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 py-6 text-xs text-slate-600 hover:bg-slate-50">
                  <Upload className="mb-1.5 h-5 w-5 text-slate-400" />
                  <span>{tocFiles.length ? `已选择 ${tocFiles.length} 张目录图片` : "点击上传教材目录页照片"}</span>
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
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? "识别目录中..." : "OCR 识别并生成章节树"}
                </button>
              </form>
            )}

            {tab === "manual" && (
              <form onSubmit={handleCreateManual} className="space-y-3">
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="课程名称（如：操作系统）"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <input
                  type="text"
                  value={bookTitle}
                  onChange={(e) => setBookTitle(e.target.value)}
                  placeholder="参考教材名（选填）"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-lg bg-indigo-600 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  {submitting ? "创建中..." : "创建课程"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
