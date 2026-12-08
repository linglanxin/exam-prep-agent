import { BookMarked, Camera, FileText, Hash, ListChecks, PenLine, Plus, QrCode, Upload, X } from "lucide-react";
import { FormEvent, useEffect, useRef, useState } from "react";
import { ApiClientError, api } from "@/lib/api";
import type { SubjectItem } from "@/lib/types";

interface SubjectsProps {
  offlineMode: boolean;
  onSelectSubject: (subject: SubjectItem) => void;
}

type CreateTab = "manual" | "isbn" | "scan" | "toc_photo";

const SHELF_TINTS = [
  {
    bar: "bg-clay-500",
    cover: "bg-clay-100/75",
    glyph: "text-clay-800/65",
    pill: "border-clay-200 bg-paper/90 text-clay-800",
  },
  {
    bar: "bg-ochre-500",
    cover: "bg-ochre-100/75",
    glyph: "text-ochre-700/65",
    pill: "border-ochre-200 bg-paper/90 text-ochre-700",
  },
  {
    bar: "bg-sage-500",
    cover: "bg-sage-100/80",
    glyph: "text-sage-700/65",
    pill: "border-sage-200 bg-paper/90 text-sage-700",
  },
  {
    bar: "bg-plum-500",
    cover: "bg-plum-100/80",
    glyph: "text-plum-700/65",
    pill: "border-plum-100 bg-paper/90 text-plum-700",
  },
  {
    bar: "bg-coral-500",
    cover: "bg-coral-100/75",
    glyph: "text-coral-600/65",
    pill: "border-coral-200 bg-paper/90 text-coral-600",
  },
];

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
    <div className="mx-auto max-w-[1200px] px-8 py-8">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-[26px] font-semibold leading-tight text-ink-900">学科广场</h1>
          <p className="mt-1 text-sm text-ink-500">所有课程资料、预览 PDF 与题库均严格隔离并存储在你的本机硬盘</p>
        </div>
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

      {subjects.length === 0 ? (
        <div className="card border-dashed border-line-strong bg-paper/70 py-16 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-clay-50 text-clay-500">
            <BookMarked className="h-6 w-6" />
          </div>
          <p className="font-serif text-[18px] font-semibold text-ink-800">尚未创建任何复习课程</p>
          <p className="mt-1.5 text-xs text-ink-500">
            点击右上角「+ 新建课程」，支持扫 ISBN、拍教材目录页或手动建课
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(268px,1fr))] gap-5">
          {subjects.map((sub, idx) => {
            const tint = SHELF_TINTS[idx % SHELF_TINTS.length];
            const firstChar = (sub.name || "课").trim().slice(0, 1);
            return (
              <button
                key={sub.subject_id}
                type="button"
                onClick={() => onSelectSubject(sub)}
                className="card card-hover group relative flex cursor-pointer flex-col overflow-hidden p-5 text-left"
              >
                <div className={`-mx-5 -mt-5 h-1 ${tint.bar}`} />
                <div
                  className={`-mx-5 mb-4 flex h-24 items-end justify-between border-b border-line-soft px-5 pb-3 ${tint.cover}`}
                >
                  <span className={`select-none font-serif text-[42px] font-semibold leading-none ${tint.glyph}`}>
                    {firstChar}
                  </span>
                  <span className={`pill h-5 px-2 ${tint.pill}`}>
                    {sub.chapter_count ?? 0} 章
                  </span>
                </div>

                <h3 className="font-serif text-[18px] font-semibold leading-snug text-ink-900 transition-colors group-hover:text-clay-700">
                  {sub.name}
                </h3>

                {sub.book_title ? (
                  <p className="mt-1 truncate text-xs text-ink-500" title={sub.book_title}>
                    教材：{sub.book_title}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-ink-400">未关联参考教材</p>
                )}

                <div className="mt-auto pt-4">
                  <div className="flex items-center gap-4 border-t border-line-soft pt-3 text-xs text-ink-600">
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <FileText className="h-3.5 w-3.5 text-ink-400" />
                      课件资料：{sub.material_count ?? 0}
                    </span>
                    <span className="inline-flex items-center gap-1 tabular-nums">
                      <ListChecks className="h-3.5 w-3.5 text-ink-400" />
                      题库题目：{sub.question_count ?? 0}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}

          <button
            type="button"
            disabled={offlineMode}
            onClick={() => {
              setShowModal(true);
              setNotice(null);
            }}
            className="flex min-h-[216px] flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line-strong bg-transparent p-5 text-ink-500 transition duration-200 ease-soft hover:border-clay-300 hover:bg-clay-50/50 hover:text-clay-600 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-full border border-line-strong bg-paper/80">
              <Plus className="h-5 w-5" />
            </span>
            <span className="font-serif text-[15px] font-medium">新建一门复习课程</span>
            <span className="text-2xs text-ink-400">扫 ISBN · 拍目录页 · 手动建课</span>
          </button>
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
