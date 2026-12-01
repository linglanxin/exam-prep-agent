import {
  AlertTriangle,
  ClipboardCopy,
  FileUp,
  ImagePlus,
  Link2,
  Send,
  Sparkles,
  Wand2,
} from "lucide-react";
import { ClipboardEvent, DragEvent, FormEvent, useEffect, useState } from "react";
import { MarkdownMath } from "@/components/MarkdownMath";
import { PdfPreviewPane } from "@/components/PdfPreviewPane";
import { ApiClientError, api } from "@/lib/api";
import type {
  ChapterItem,
  ChatBadge,
  ChatResponse,
  CitationSource,
  LLMSettings,
  LocalTaskStatus,
  MaterialCategory,
  MaterialItem,
  SubjectItem,
} from "@/lib/types";

interface WorkspaceProps {
  subject: SubjectItem;
  offlineMode: boolean;
  llmSettings: LLMSettings | null;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  badge?: ChatBadge;
  warningBanner?: string | null;
  sources?: CitationSource[];
  webSources?: { title: string; url: string; snippet: string }[];
}

const CATEGORY_LABELS: Record<MaterialCategory, string> = {
  slides: "课件",
  textbook: "教材",
  exam_paper: "试卷",
  notes: "笔记",
};

const BADGE_META: Record<ChatBadge, { label: string; style: string }> = {
  local_slides: { label: "本校课件", style: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  web_verified_supplement: { label: "联网核实补充", style: "bg-amber-50 text-amber-800 ring-amber-200" },
  web_search: { label: "联网搜题核验", style: "bg-sky-50 text-sky-700 ring-sky-200" },
  model_derived: { label: "本校定理推演", style: "bg-indigo-50 text-indigo-700 ring-indigo-200" },
  web_search_unavailable: { label: "供应商不支持联网", style: "bg-slate-100 text-slate-700 ring-slate-300" },
};

export function Workspace({ subject, offlineMode, llmSettings }: WorkspaceProps) {
  const [materials, setMaterials] = useState<MaterialItem[]>([]);
  const [chapters, setChapters] = useState<ChapterItem[]>(subject.chapters || []);
  const [activeMaterial, setActiveMaterial] = useState<MaterialItem | null>(null);
  const [previewPage, setPreviewPage] = useState<number>(1);
  const [task, setTask] = useState<LocalTaskStatus | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [chatMode, setChatMode] = useState<"concept" | "solve_problem">("concept");
  const [query, setQuery] = useState("");
  const [pastedImageBase64, setPastedImageBase64] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [packPreview, setPackPreview] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  async function refreshMaterials() {
    try {
      const res = await api.listMaterials(subject.subject_id);
      setMaterials(res.materials);
      if (!activeMaterial && res.materials.length > 0) {
        setActiveMaterial(res.materials[0]);
        setPreviewPage(1);
      }
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void refreshMaterials();
  }, [subject.subject_id]);

  async function pollTaskUntilDone(taskId: string) {
    for (let i = 0; i < 60; i++) {
      const st = await api.getTaskStatus(taskId);
      setTask(st);
      if (st.status === "done") {
        await refreshMaterials();
        return;
      }
      if (st.status === "failed") {
        return;
      }
      await new Promise((r) => setTimeout(r, 400));
    }
  }

  async function handleFileUpload(file: File) {
    if (offlineMode) return;
    if (file.size > 50 * 1024 * 1024) {
      setErrorBanner("单文件或压缩包不能超过 50MB。");
      return;
    }
    setErrorBanner(null);
    try {
      const started = await api.uploadMaterial(subject.subject_id, file);
      setTask(started);
      await pollTaskUntilDone(started.task_id);
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "上传失败");
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (offlineMode) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void handleFileUpload(dropped);
    }
  }

  async function handleUrlImport(e: FormEvent) {
    e.preventDefault();
    if (offlineMode || !urlInput.trim()) return;
    setErrorBanner(null);
    try {
      const started = await api.importMaterialFromUrl(subject.subject_id, urlInput.trim());
      setUrlInput("");
      setTask(started);
      await pollTaskUntilDone(started.task_id);
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "公开链接导入失败");
    }
  }

  async function handleCategoryChange(materialId: string, category: MaterialCategory) {
    try {
      const updated = await api.updateMaterial(materialId, { category });
      setMaterials((prev) => prev.map((m) => (m.material_id === materialId ? updated : m)));
    } catch {
      // ignore
    }
  }

  async function handleInduceChapters() {
    setErrorBanner(null);
    try {
      const res = await api.induceChapters(subject.subject_id);
      setChapters(res.chapters);
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "归纳章节失败");
    }
  }

  function handleCitationJump(source: CitationSource) {
    const found = materials.find((m) => m.material_id === source.material_id);
    if (found) {
      setActiveMaterial(found);
    } else {
      setActiveMaterial({
        material_id: source.material_id,
        subject_id: subject.subject_id,
        chapter_id: null,
        filename: source.filename,
        category: "slides",
        preview_rel_path: "",
        page_count: source.preview_page_no,
        status: "ready",
        created_at: "",
      });
    }
    setPreviewPage(source.preview_page_no);
  }

  function handleImageFile(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPastedImageBase64(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  function handlePaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const item = Array.from(e.clipboardData.items).find((it) => it.type.startsWith("image/"));
    if (item) {
      const file = item.getAsFile();
      if (file) {
        handleImageFile(file);
      }
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    if (!query.trim() || offlineMode || sending) return;
    const text = query.trim();
    setSending(true);
    setErrorBanner(null);
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: "user", content: text }]);
    setQuery("");
    try {
      const res: ChatResponse = await api.chat(subject.subject_id, {
        mode: chatMode,
        query: text,
        image_base64: pastedImageBase64,
      });
      setPastedImageBase64(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          content: res.answer_md,
          badge: res.badge,
          warningBanner: res.warning_banner,
          sources: res.sources,
          webSources: res.web_sources,
        },
      ]);
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "提问失败");
    } finally {
      setSending(false);
    }
  }

  async function handleCopyPromptPack() {
    if (!query.trim()) {
      setErrorBanner("请先在输入框填写你的问题，再一键生成打包提示词。");
      return;
    }
    setErrorBanner(null);
    try {
      const res = await api.promptPack(subject.subject_id, { mode: chatMode, query: query.trim() });
      setPackPreview(res.prompt_text);
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(res.prompt_text);
      }
    } catch (err: unknown) {
      setErrorBanner(err instanceof ApiClientError ? err.message : "生成打包提示词失败");
    }
  }

  const canOnlineChat = !offlineMode && (llmSettings?.has_api_key ?? true);

  return (
    <div className="flex h-[calc(100vh-52px)] min-h-0 w-full overflow-hidden">
      {/* Left Column (20%): Materials, Async Upload, Chapters */}
      <aside className="flex w-1/5 min-w-[240px] flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-3">
          <p className="truncate text-sm font-bold text-slate-900">{subject.name}</p>
          <p className="text-[11px] text-slate-500">本地资料库与章节目录</p>
        </div>

        <div className="space-y-2.5 border-b border-slate-200 p-3">
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            className={`rounded-lg border border-dashed p-3 text-center text-xs ${
              offlineMode ? "border-slate-200 bg-slate-50 text-slate-400" : "border-indigo-300 bg-indigo-50/40 text-indigo-700"
            }`}
          >
            <FileUp className="mx-auto mb-1 h-4 w-4" />
            <label className={offlineMode ? "cursor-not-allowed" : "cursor-pointer font-medium"}>
              {offlineMode ? "离线模式禁止上传" : "拖拽或点击上传课件 / ≤50MB .zip"}
              <input
                type="file"
                disabled={offlineMode}
                data-testid="upload-material-input"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleFileUpload(f);
                }}
              />
            </label>
          </div>

          <form onSubmit={handleUrlImport} className="flex gap-1.5">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="url"
                disabled={offlineMode}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="导入公开 HTTP(S) 链接"
                className="w-full rounded-md border border-slate-300 py-1.5 pl-7 pr-2 text-xs disabled:bg-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={offlineMode || !urlInput.trim()}
              className="rounded-md bg-slate-800 px-2.5 text-xs font-medium text-white hover:bg-slate-900 disabled:opacity-40"
            >
              导入
            </button>
          </form>

          {task && (
            <div data-testid="async-task-progress" className="rounded-md bg-slate-50 p-2 text-[11px]">
              <div className="flex justify-between font-medium text-slate-700">
                <span>阶段：{task.stage}</span>
                <span>{task.progress_pct}%</span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className={`h-full transition-all ${task.status === "failed" ? "bg-red-500" : "bg-indigo-600"}`}
                  style={{ width: `${task.progress_pct}%` }}
                />
              </div>
              {task.error && <p className="mt-1 text-red-600">{task.error.message}</p>}
            </div>
          )}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700">章节树（{chapters.length}）</span>
            <button
              type="button"
              disabled={offlineMode}
              onClick={handleInduceChapters}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
            >
              <Wand2 className="h-3 w-3" /> 根据课件归纳章节
            </button>
          </div>
          {chapters.length > 0 && (
            <ul className="space-y-1 text-xs text-slate-600">
              {chapters.map((ch) => (
                <li key={ch.chapter_id} className="truncate rounded px-2 py-1 hover:bg-slate-50">
                  {ch.order_no}. {ch.title}
                </li>
              ))}
            </ul>
          )}

          <div className="border-t border-slate-100 pt-2">
            <p className="mb-2 text-xs font-semibold text-slate-700">资料列表（{materials.length}）</p>
            <ul className="space-y-1.5">
              {materials.map((m) => (
                <li
                  key={m.material_id}
                  className={`rounded-lg border p-2 text-xs transition ${
                    activeMaterial?.material_id === m.material_id
                      ? "border-indigo-300 bg-indigo-50/50"
                      : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveMaterial(m);
                      setPreviewPage(1);
                    }}
                    className="block w-full truncate text-left font-medium text-slate-800"
                  >
                    {m.filename}
                  </button>
                  <div className="mt-1.5 flex items-center justify-between">
                    <span className="text-[10px] text-slate-500">{m.page_count} 页</span>
                    <select
                      aria-label={`修改 ${m.filename} 分类`}
                      value={m.category}
                      onChange={(e) => void handleCategoryChange(m.material_id, e.target.value as MaterialCategory)}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-700"
                    >
                      {(Object.keys(CATEGORY_LABELS) as MaterialCategory[]).map((cat) => (
                        <option key={cat} value={cat}>
                          {CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </aside>

      {/* Middle Column (40%): PDF Preview */}
      <section className="w-2/5 min-w-0 border-r border-slate-200">
        <PdfPreviewPane
          materialId={activeMaterial?.material_id ?? null}
          filename={activeMaterial?.filename ?? null}
          targetPage={previewPage}
          onPageChange={setPreviewPage}
        />
      </section>

      {/* Right Column (40%): Tutor Chat + Mode B Prompt Pack */}
      <section className="flex w-2/5 min-w-0 flex-col bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setChatMode("concept")}
              className={`rounded-md px-3 py-1 transition ${
                chatMode === "concept" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"
              }`}
            >
              问概念
            </button>
            <button
              type="button"
              onClick={() => setChatMode("solve_problem")}
              className={`rounded-md px-3 py-1 transition ${
                chatMode === "solve_problem" ? "bg-white text-indigo-700 shadow-sm" : "text-slate-600"
              }`}
            >
              解题目
            </button>
          </div>
          <span className="text-xs text-slate-500">
            {chatMode === "concept" ? "严格本校口径 · 未命中强制联网核实" : "查本校 → 静默搜题 → 定理推演"}
          </span>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {messages.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-600">
              <div className="mb-1 flex items-center gap-1.5 font-semibold text-slate-800">
                <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                本校助教工作台
              </div>
              支持直接粘贴题目截图、KaTeX 公式渲染与结构化 <code>[S1]</code> 页码跳转。未配置 API Key 时，可点击下方「一键复制打包提示词（模式 B）」零门槛使用。
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-xl p-3.5 ${
                msg.role === "user"
                  ? "ml-10 bg-indigo-600 text-sm text-white"
                  : "mr-4 border border-slate-200 bg-slate-50/70"
              }`}
            >
              {msg.role === "user" ? (
                <p className="whitespace-pre-wrap">{msg.content}</p>
              ) : (
                <div className="space-y-2.5">
                  {msg.badge && (
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${BADGE_META[msg.badge].style}`}
                    >
                      {BADGE_META[msg.badge].label}
                    </span>
                  )}

                  {msg.warningBanner && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                      <span>{msg.warningBanner}</span>
                    </div>
                  )}

                  <MarkdownMath
                    content={msg.content}
                    sources={msg.sources || []}
                    onCitationClick={handleCitationJump}
                  />

                  {msg.webSources && msg.webSources.length > 0 && (
                    <div className="border-t border-slate-200 pt-2">
                      <p className="mb-1 text-[11px] font-semibold text-slate-600">联网核实来源：</p>
                      <ul className="space-y-1 text-xs">
                        {msg.webSources.map((w, i) => (
                          <li key={i}>
                            <a
                              href={w.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-indigo-600 underline hover:text-indigo-800"
                            >
                              {w.title || w.url}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          {packPreview && (
            <div data-testid="prompt-pack-preview" className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 text-xs">
              <div className="mb-1 flex items-center justify-between font-semibold text-indigo-900">
                <span>模式 B 打包提示词（已尝试复制到剪贴板）</span>
                <button type="button" onClick={() => setPackPreview(null)} className="text-indigo-600 underline">
                  关闭
                </button>
              </div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded bg-white p-2 text-[11px] text-slate-700">
                {packPreview}
              </pre>
            </div>
          )}
        </div>

        <form onSubmit={handleSendChat} className="border-t border-slate-200 p-3">
          {errorBanner && <div className="mb-2 rounded-md bg-red-50 px-2.5 py-1.5 text-xs text-red-700">{errorBanner}</div>}
          {pastedImageBase64 && (
            <div className="mb-2 flex items-center justify-between rounded-md bg-slate-100 px-2.5 py-1.5 text-xs text-slate-700">
              <span>已附加截图/题目照片</span>
              <button type="button" onClick={() => setPastedImageBase64(null)} className="text-red-600">
                移除
              </button>
            </div>
          )}
          <textarea
            rows={3}
            value={query}
            onPaste={handlePaste}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              offlineMode
                ? "离线模式下已暂停 AI 联网答疑，可继续查看左侧课件与中栏 PDF"
                : "输入概念或题目（支持 Ctrl+V 直接粘贴截图）..."
            }
            className="w-full resize-none rounded-lg border border-slate-300 p-2.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
          <div className="mt-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50">
                <ImagePlus className="h-3.5 w-3.5" />
                拍教材/传图
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImageFile(f);
                  }}
                />
              </label>
              <button
                type="button"
                data-testid="prompt-pack-btn"
                onClick={() => void handleCopyPromptPack()}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                一键复制打包提示词（模式 B）
              </button>
            </div>
            <button
              type="submit"
              data-testid="chat-send-btn"
              disabled={!canOnlineChat || sending || !query.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? "思考中..." : "发送"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
